import { AGENT_THREAD, MS } from '@rusuban/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import { loadBrain } from '../../brain/models.ts';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { ensureTimer } from '../../core/timers.ts';
import { onDrain, onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { items } from '../../db/schema.ts';
import type { Item } from '../items/store.ts';
import {
  ensureAgentThread,
  hasNote,
  isRepeat,
  postItemNote,
  postNote,
  relatedItems,
  writeItemNote,
} from './notes.ts';

/**
 * The agent thread's first day: a welcome note that says what lands here, then notes for what
 * already needs the owner (the last few days), so the thread starts with their real life, not
 * an empty screen. Each runs once.
 */

const WELCOMED = 'agent.thread.welcomed';
const BACKFILLED = 'agent.thread.backfilled';
const BACKFILL_DAYS = 3;
const BACKFILL_MAX = 8;

const TRIAL_ENDING_BEFORE_MS = 2 * MS.hour;

export function ensureAgentThreadAtBoot(db: Db, config: Config): void {
  ensureAgentThread(db);
  const cloud = config.MODE === 'cloud';
  const trial = cloud && config.WORKSPACE_KIND !== 'kept';
  // A Cloud trial's ending note, two hours before (once; a kept agent never ends).
  if (trial && config.TRIAL_ENDS_AT)
    ensureTimer(db, {
      kind: 'trial.ending',
      dueAt: Math.max(clock.now(), config.TRIAL_ENDS_AT - TRIAL_ENDING_BEFORE_MS),
      payload: { endsAt: config.TRIAL_ENDS_AT },
    });
  if (getSetting<boolean>(db, WELCOMED)) return;
  // A warm Cloud workspace isn't anyone's yet: it says hello once it is (after the hub restarts it).
  if (trial && !config.TRIAL_ENDS_AT) return;
  postNote(
    db,
    cloud && config.TRY_INBOX && config.TRY_CODE
      ? `I'm Rusuban, your own agent on its own computer${trial ? ' for the next 24 hours' : ''}. Try me: forward an email to ${config.TRY_INBOX} with ${config.TRY_CODE} in the subject (a bill, a booking, anything you'd hand an assistant) and I'll tell you here what matters and get the next step ready. Or ask me below to research something, watch a price or look up a site. Nothing leaves without your OK.`
      : "I'm Rusuban, your agent on its own computer. I read what you connect, tell you here what matters, and get the next step ready on my own: the reply, the claim, the research. Nothing leaves without your OK. Ask me anything below, or try a starter.",
    { kind: 'welcome', title: 'Rusuban', actions: ['ask'] },
  );
  setSetting(db, WELCOMED, true);
}

onTimer('trial.ending', async (timer, { db, config }) => {
  const endsAt = Number((timer.payload as { endsAt?: number }).endsAt);
  // Kept since (the hub restarts it as kept): it no longer ends.
  if (config.WORKSPACE_KIND === 'kept' || !endsAt || endsAt < clock.now()) return undefined;
  // In the visitor's own time (their browser's zone, passed in when the trial started).
  const at = new Date(endsAt).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: config.OWNER_TIMEZONE,
  });
  postNote(
    db,
    `This trial ends at ${at}, and everything in it is deleted then. Keep this agent with your email to stay: it stops ending and you can sign in anywhere.`,
    { kind: 'welcome', title: 'Trial ending', href: '/keep', actions: ['open'], tone: 'needs' },
  );
  return undefined;
});

onDrain('notes-backfill', async (ctx) => {
  if (getSetting<boolean>(ctx.db, BACKFILLED)) return 0;
  // A Cloud workspace starts with no mail of its owner's: nothing to look back on.
  if (ctx.config.MODE === 'cloud') {
    setSetting(ctx.db, BACKFILLED, true);
    return 0;
  }
  const brain = await loadBrain(ctx.db, ctx.config, ctx.log);
  if (!brain) return 0;
  const recent = ctx.db
    .select()
    .from(items)
    .where(
      and(
        eq(items.bucket, 'needs_you'),
        eq(items.status, 'open'),
        gt(items.occurredAt, clock.now() - BACKFILL_DAYS * MS.day),
      ),
    )
    .orderBy(desc(items.occurredAt))
    .limit(BACKFILL_MAX)
    .all()
    .reverse() as Item[];
  let n = 0;
  // Marked finished only after the loop: a restart halfway resumes, and items already noted
  // (by triage, or before the restart) are skipped.
  for (const item of recent) {
    if (hasNote(ctx.db, item.id) || isRepeat(ctx.db, item)) continue;
    const related = relatedItems(ctx.db, item);
    let written = await writeItemNote(brain.fast, item, 'needs_you', related);
    if (!written && brain.fastBackup)
      written = await writeItemNote(brain.fastBackup, item, 'needs_you', related);
    if (!written) continue;
    if (hasNote(ctx.db, item.id)) continue; // triage got there while this one was written
    postItemNote(ctx.db, item, 'needs_you', written);
    n++;
  }
  setSetting(ctx.db, BACKFILLED, true);
  if (n === 0 && recent.length === 0)
    postNote(
      ctx.db,
      'Nothing needs you from the last few days. I will post here as things come in.',
      {
        kind: 'brief',
        title: 'All clear',
      },
    );
  return n;
});

export const AGENT_THREAD_ID = AGENT_THREAD.id;
