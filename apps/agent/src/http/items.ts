import { MS } from '@rusuban/shared';
import { desc } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { activeConditions } from '../core/graph.ts';
import { getSetting } from '../core/settings.ts';
import { briefs } from '../db/schema.ts';
import { brandLogo } from '../modules/brands/logos.ts';
import { briefTimeAndZone, buildBrief } from '../modules/items/brief.ts';
import type { AgentInbox } from '../modules/items/sources.ts';
import {
  getItem,
  openItems,
  pendingCount,
  pollStatuses,
  setItemState,
  upcomingEvents,
  waitingItems,
} from '../modules/items/store.ts';
import { learnSender } from '../modules/items/triage.ts';
import { preparing } from '../modules/notes/prep.ts';
import type { AppEnv, Deps } from './context.ts';

const HIDE_DAYS = 30;
/** Inbox lists (and Clear all) cover this many items per bucket. */
const INBOX_MAX = 500;
const LIST_DEFAULT = 50;
const moveBody = z.object({ bucket: z.enum(['needs_you', 'can_wait', 'ignore']) });
const bulkBody = z.object({
  ids: z.array(z.string().min(1).max(200)).min(1).max(INBOX_MAX),
  // undo brings back only what is still done: a later Hide, Snooze or Done elsewhere stands.
  action: z.enum(['done', 'undo']),
});
const BUCKET_WORDS = { needs_you: 'Needs you', can_wait: 'Can wait', ignore: 'Ignore' } as const;
const snoozeBody = z.object({
  hours: z
    .number()
    .int()
    .min(1)
    .max(24 * 14),
});

/** Needs-you items, the brief and today's calendar for Home. */
export function itemRoutes({ db, config }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/items', (c) => {
    const asked = c.req.query('bucket');
    const limit = Math.min(Number(c.req.query('limit')) || LIST_DEFAULT, INBOX_MAX);
    if (asked === 'waiting') return c.json({ items: waitingItems(db, limit) });
    const bucket = asked === 'can_wait' || asked === 'ignore' ? asked : 'needs_you';
    return c.json({ items: openItems(db, bucket, limit) });
  });

  app.get('/preparing', (c) => c.json({ items: preparing(db) }));

  /** A few items by id in one request (the emails a note connects to). Missing ones are left out. */
  app.get('/items-by-id', (c) => {
    const ids = (c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 20);
    return c.json({ items: ids.map((id) => getItem(db, id)).filter(Boolean) });
  });

  app.get('/items/:id', (c) => {
    const row = getItem(db, c.req.param('id'));
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  app.get('/brief', (c) => {
    const { tz, time } = briefTimeAndZone(db, config.OWNER_TIMEZONE);
    const last = db.select().from(briefs).orderBy(desc(briefs.id)).limit(1).get() ?? null;
    return c.json({
      live: buildBrief(db, tz),
      last,
      time,
      timezone: tz,
      sources: pollStatuses(db),
      pending: pendingCount(db),
    });
  });

  app.get('/calendar/next', (c) => {
    const now = clock.now();
    return c.json({ items: upcomingEvents(db, now - 15 * MS.minute, now + 36 * MS.hour) });
  });

  // The logo of a service a note or row is about (GitHub, Coinbase…), cached on the agent.
  app.get('/brand-logo/:slug', async (c) => {
    const svg = await brandLogo(config.DATA_DIR, c.req.param('slug'));
    if (!svg) return c.json({ error: 'not_found' }, 404);
    return c.body(new Uint8Array(svg), 200, {
      'content-type': 'image/svg+xml',
      'cache-control': 'private, max-age=604800',
    });
  });

  /** What can't happen right now, why, and the fix (rendered where each one matters). */
  app.get('/conditions', async (c) =>
    c.json({ items: await activeConditions(db, config, (m) => console.log(m)) }),
  );

  app.get('/inbox', (c) =>
    c.json({ inbox: getSetting<AgentInbox>(db, 'agentmail.inbox') ?? null }),
  );

  app.post('/items/:id/hide', (c) => {
    const row = setItemState(db, c.req.param('id'), {
      status: 'hidden',
      hiddenUntil: clock.now() + HIDE_DAYS * MS.day,
    });
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  /** The owner corrects triage ("this can wait"); the item moves and Activity says who moved it. */
  app.post('/items/:id/move', async (c) => {
    const parsed = moveBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const row = setItemState(db, c.req.param('id'), { bucket: parsed.data.bucket, status: 'open' });
    if (!row) return c.json({ error: 'not_found' }, 404);
    // The owner sorted it: that sender's next mail lands in the same place.
    learnSender(db, row, parsed.data.bucket);
    recordActivity(db, {
      kind: 'item_moved',
      title: `Moved "${row.title.slice(0, 80)}" to ${BUCKET_WORDS[parsed.data.bucket]}`,
      startedBy: 'you',
      outcome: 'done',
      detail: { itemId: row.id, bucket: parsed.data.bucket },
    });
    return c.json(row);
  });

  app.post('/items/:id/snooze', async (c) => {
    const parsed = snoozeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const row = setItemState(db, c.req.param('id'), {
      status: 'snoozed',
      snoozedUntil: clock.now() + parsed.data.hours * MS.hour,
    });
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  /** Clear many at once (Inbox "Clear all") or bring them back (its Undo). One activity row. */
  app.post('/items/bulk', async (c) => {
    const parsed = bulkBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const { ids, action } = parsed.data;
    let n = 0;
    for (const id of ids) {
      if (action === 'undo' && getItem(db, id)?.status !== 'done') continue;
      if (setItemState(db, id, { status: action === 'done' ? 'done' : 'open' })) n++;
    }
    if (n)
      recordActivity(db, {
        kind: 'items_cleared',
        title:
          action === 'done'
            ? `Cleared ${n} item${n === 1 ? '' : 's'} from Inbox`
            : `Brought back ${n} item${n === 1 ? '' : 's'}`,
        startedBy: 'you',
        outcome: 'done',
        detail: { count: n, action },
      });
    return c.json({ changed: n });
  });

  app.post('/items/:id/done', (c) => {
    const row = setItemState(db, c.req.param('id'), { status: 'done' });
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
