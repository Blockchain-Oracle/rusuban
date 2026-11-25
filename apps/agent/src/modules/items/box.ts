import { POLL_MINUTES } from '@rusuban/shared';
import { getSetting, setSetting } from '../../core/settings.ts';
import { onTimer, type WorkerContext } from '../../core/worker.ts';
import { clip, minutes, toMs, withPoll } from './sources.ts';
import { upsertItem } from './store.ts';

/**
 * Box poller (PLAN S04, every 60 min): what other people did that may need the owner — shared a
 * folder, commented, assigned a task, uploaded into a shared folder — read from the user event
 * stream (`/2.0/events`, resumed from the stored stream position). The agent's own uploads (the
 * ledger, case evidence) are made as the owner, so they are skipped like any owner event.
 */

const PAGE = 100;
const MAX_PAGES = 5;

/** Event types worth a look, with how the row reads. Everything else is skipped. */
const EVENT_TITLE: Record<string, (who: string, what: string) => string> = {
  COLLAB_INVITE_COLLABORATOR: (who, what) => `${who} invited you to ${what}`,
  COLLAB_ADD_COLLABORATOR: (who, what) => `${who} shared ${what} with you`,
  COMMENT_CREATE: (who, what) => `${who} commented on ${what}`,
  TASK_ASSIGNMENT_CREATE: (who, what) => `${who} gave you a task on ${what}`,
  ITEM_SHARED: (who, what) => `${who} shared ${what}`,
  ITEM_UPLOAD: (who, what) => `${who} uploaded ${what}`,
};

interface BoxEvent {
  event_id: string;
  event_type: string;
  created_at?: string;
  created_by?: { id?: string; name?: string; login?: string };
  source?: {
    type?: string;
    id?: string;
    name?: string;
    message?: string;
    item?: { type?: string; id?: string; name?: string };
  } | null;
}

export function boxItem(e: BoxEvent, ownerId: string) {
  const title = EVENT_TITLE[e.event_type];
  if (!title || !e.created_by || e.created_by.id === ownerId) return null;
  const target = e.source?.item ?? e.source;
  const what = target?.name ? `"${target.name}"` : 'an item';
  const who = e.created_by.name || e.created_by.login || 'Someone';
  const kind = target?.type === 'folder' ? 'folder' : 'file';
  return {
    source: 'box' as const,
    externalId: e.event_id,
    url: target?.id ? `https://app.box.com/${kind}/${target.id}` : null,
    title: title(who, what),
    sender: who,
    senderAddress: e.created_by.login?.toLowerCase() ?? null,
    preview: e.source?.message ? clip(e.source.message, 280) : null,
    occurredAt: toMs(e.created_at),
    detail: { type: e.event_type, text: clip(e.source?.message ?? ''), target: target?.id ?? null },
  };
}

export async function pollBox(ctx: WorkerContext): Promise<void> {
  const { db } = ctx;
  await withPoll(
    ctx,
    'box',
    (_c, gw) => gw.has('box'),
    async (gw) => {
      const me = await gw.json<{ id: string }>('box', '/2.0/users/me?fields=id', { retries: 1 });
      const stored = getSetting<string>(db, 'poll.box.position');
      if (!stored) {
        // First run: start the stream from now; history before setup isn't news.
        const head = await gw.json<{ next_stream_position: string | number }>(
          'box',
          '/2.0/events?stream_position=now',
          { retries: 1 },
        );
        setSetting(db, 'poll.box.position', String(head.next_stream_position));
        return;
      }
      let position: string = stored;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res: {
          entries?: BoxEvent[];
          next_stream_position: string | number;
          chunk_size?: number;
        } = await gw.json(
          'box',
          `/2.0/events?stream_type=all&limit=${PAGE}&stream_position=${encodeURIComponent(position)}`,
          { retries: 1 },
        );
        for (const e of res.entries ?? []) {
          const item = boxItem(e, me.id);
          if (item) upsertItem(db, item);
        }
        position = String(res.next_stream_position);
        setSetting(db, 'poll.box.position', position);
        if ((res.chunk_size ?? res.entries?.length ?? 0) < PAGE) break;
      }
    },
  );
}

onTimer('poll.box', async (_t, ctx) => {
  await pollBox(ctx);
  return minutes(POLL_MINUTES.box);
});
