import { POLL_MINUTES } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { clock } from '../../core/clock.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { offNow } from '../../core/sources.ts';
import { onTimer, type WorkerContext } from '../../core/worker.ts';
import { clip, minutes, toMs, withPoll } from './sources.ts';
import { upsertItem } from './store.ts';

/**
 * Slack poller (PLAN S04, every 15 min): messages that mention the owner and direct messages to
 * them, found with `search.messages` through the Slack connector (methods are called as
 * `/<method>`). The connector's scopes cannot read DM history directly; search covers both.
 */

const FIRST_LOOKBACK_S = 2 * 24 * 3600;
const PER_PAGE = 100; // Slack's maximum for search.messages
const MAX_PAGES = 3;

interface SlackMatch {
  iid?: string;
  ts: string;
  text?: string;
  user?: string;
  username?: string;
  permalink?: string;
  channel?: { id: string; name?: string; is_im?: boolean; is_mpim?: boolean };
}

async function slack<T>(gw: GatewayClient, method: string, params: Record<string, string>) {
  if (offNow('slack')) throw new Error('Slack is disconnected in Rusuban (Connections)');
  const res = await gw.json<T & { ok: boolean; error?: string }>(
    'slack',
    `/${method}?${new URLSearchParams(params)}`,
    { retries: 1 },
  );
  // Slack answers 200 with ok:false on errors (missing_scope, not_authed, …).
  if (!res.ok) throw new Error(`slack ${method}: ${res.error ?? 'not ok'}`);
  return res;
}

/** Search queries for what needs the owner: mentions by id, and DMs. */
export const slackQueries = (userId: string, afterDay: string) => [
  `<@${userId}> after:${afterDay}`,
  `to:me after:${afterDay}`,
];

export async function pollSlack(ctx: WorkerContext): Promise<void> {
  const { db } = ctx;
  await withPoll(
    ctx,
    'slack',
    (_c, gw) => gw.has('slack'),
    async (gw) => {
      const me = await slack<{ user_id: string }>(gw, 'auth.test', {});
      const cursor =
        getSetting<number>(db, 'poll.slack.after') ??
        Math.floor(clock.now() / 1000) - FIRST_LOOKBACK_S;
      // `after:` is day-granular and exclusive, so ask from the day before and filter on ts.
      const afterDay = new Date((cursor - 24 * 3600) * 1000).toISOString().slice(0, 10);
      let newest = cursor;
      const matches: SlackMatch[] = [];
      for (const query of slackQueries(me.user_id, afterDay)) {
        for (let page = 1; page <= MAX_PAGES; page++) {
          const res = await slack<{
            messages?: { matches?: SlackMatch[]; paging?: { pages?: number } };
          }>(gw, 'search.messages', {
            query,
            sort: 'timestamp',
            sort_dir: 'desc',
            count: String(PER_PAGE),
            page: String(page),
          });
          const found = res.messages?.matches ?? [];
          matches.push(...found);
          // Newest first: once a page reaches back past the cursor, older pages hold nothing new.
          const oldest = Number(found.at(-1)?.ts ?? 0);
          if (page >= (res.messages?.paging?.pages ?? 1) || oldest <= cursor) break;
        }
      }
      for (const m of matches) {
        const ts = Number(m.ts);
        if (!(ts > cursor) || m.user === me.user_id || !m.channel) continue;
        newest = Math.max(newest, Math.floor(ts));
        const dm = Boolean(m.channel.is_im || m.channel.is_mpim);
        upsertItem(db, {
          source: 'slack',
          externalId: `${m.channel.id}:${m.ts}`,
          url: m.permalink ?? null,
          title: dm ? 'Direct message' : `#${m.channel.name ?? m.channel.id}`,
          sender: m.username ?? m.user ?? null,
          senderAddress: null,
          preview: clip(m.text, 280),
          occurredAt: toMs(ts),
          detail: { text: clip(m.text), channel: m.channel.id, ts: m.ts, dm },
        });
      }
      setSetting(db, 'poll.slack.after', newest);
    },
  );
}

onTimer('poll.slack', async (_t, ctx) => {
  await pollSlack(ctx);
  return minutes(POLL_MINUTES.slack);
});
