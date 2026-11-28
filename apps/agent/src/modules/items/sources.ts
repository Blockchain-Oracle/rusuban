import { MS, POLL_MINUTES } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { ownerAddress } from '../../approvals/targets.ts';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { gateway } from '../../core/gateway.ts';
import { isCloud } from '../../core/mode.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { onTimer, type WorkerContext } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { composioExecute } from '../../integrations/composio.ts';
import { markPoll, markVanished, upsertItem } from './store.ts';

/**
 * Pollers: Gmail 15 min, Calendar 30 min, Drive 60 min, AgentMail 5 min, all riding
 * the 5-minute tick. Each keeps a cursor so the next run starts where the last one stopped, and
 * records whether it could check its source (the brief's "couldn't check" line).
 */

const OVERLAP_S = 10 * 60;
const FIRST_LOOKBACK_MS = 2 * MS.day;
const MAX_PAGES = 4;
const TEXT_LIMIT = 4_000;
export const clip = (s: unknown, n = TEXT_LIMIT) => String(s ?? '').slice(0, n);

const ADDRESS = /<([^>]+)>/;
export function splitSender(raw: unknown): { name: string; address: string } {
  const s = String(raw ?? '').trim();
  const address = (s.match(ADDRESS)?.[1] ?? s).toLowerCase();
  const name = s.replace(ADDRESS, '').replace(/"/g, '').trim() || address;
  return { name, address };
}

export function toMs(v: unknown): number {
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? clock.now() : t;
}

export async function withPoll(
  ctx: WorkerContext,
  source: string,
  needs: (config: Config, gw: GatewayClient) => boolean,
  run: (gw: GatewayClient) => Promise<void>,
): Promise<void> {
  const gw = await gateway(ctx.db, ctx.log);
  if (!gw || !needs(ctx.config, gw)) return;
  try {
    await run(gw);
    markPoll(ctx.db, source, true);
  } catch (err) {
    markPoll(ctx.db, source, false, String(err));
    ctx.log(`[poll] ${source}: ${String(err)}`);
  }
}

// ── Gmail ───────────────────────────────────────────────────────────────────

interface GmailMessage {
  messageId: string;
  threadId?: string;
  messageTimestamp?: string;
  sender?: string;
  to?: string;
  subject?: string;
  messageText?: string;
  preview?: { body?: string; subject?: string };
  labelIds?: string[];
  display_url?: string;
  attachmentList?: unknown[];
}

interface GmailResume {
  cursor: number;
  newest: number;
  pageToken: string;
}

export async function pollGmail(ctx: WorkerContext): Promise<void> {
  const { db, config } = ctx;
  await withPoll(
    ctx,
    'gmail',
    (c, gw) => Boolean(c.COMPOSIO_ACCOUNTS.gmail) && gw.has('composio'),
    async (gw) => {
      const owner = await ownerAddress({ gw, config });
      // A run that hit the page cap left a page token: carry on from it with the same query and
      // only move the cursor once every page was read.
      const resume = getSetting<GmailResume>(db, 'poll.gmail.resume');
      const cursor =
        resume?.cursor ??
        getSetting<number>(db, 'poll.gmail.after') ??
        Math.floor((clock.now() - FIRST_LOOKBACK_MS) / 1000);
      let newest = resume?.newest ?? cursor;
      let pageToken: string | undefined = resume?.pageToken;
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await composioExecute<{ messages?: GmailMessage[]; nextPageToken?: string }>(
          gw,
          config,
          {
            slug: 'GMAIL_FETCH_EMAILS',
            toolkit: 'gmail',
            retries: 1,
            args: {
              query: `in:inbox after:${cursor - OVERLAP_S}`,
              max_results: 50,
              verbose: true,
              include_payload: false,
              ...(pageToken ? { page_token: pageToken } : {}),
            },
          },
        );
        for (const m of data?.messages ?? []) {
          const at = toMs(m.messageTimestamp);
          newest = Math.max(newest, Math.floor(at / 1000));
          const from = splitSender(m.sender);
          if (owner && from.address === owner) continue; // the owner's own mail is not news
          upsertItem(db, {
            source: 'gmail',
            externalId: m.messageId,
            threadId: m.threadId ?? null,
            url: m.display_url ?? null,
            title: m.subject || m.preview?.subject || '(no subject)',
            sender: from.name,
            senderAddress: from.address,
            preview: clip(m.preview?.body ?? m.messageText, 280),
            occurredAt: at,
            detail: {
              text: clip(m.messageText),
              to: m.to ?? null,
              labels: m.labelIds ?? [],
              attachments: m.attachmentList?.length ?? 0,
            },
          });
        }
        pageToken = data?.nextPageToken;
        if (!pageToken) break;
      }
      if (pageToken) {
        setSetting(db, 'poll.gmail.resume', { cursor, newest, pageToken });
        return;
      }
      setSetting(db, 'poll.gmail.resume', null);
      setSetting(db, 'poll.gmail.after', newest);
    },
  );
}

// ── Google Calendar ─────────────────────────────────────────────────────────

interface CalendarEvent {
  id: string;
  summary?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
  organizer?: { email?: string; self?: boolean };
  htmlLink?: string;
  hangoutLink?: string;
  location?: string;
  description?: string;
}

const CAL_AHEAD_MS = 36 * MS.hour;
const CAL_MAX_RESULTS = 100;

export async function pollCalendar(ctx: WorkerContext): Promise<void> {
  const { db, config } = ctx;
  await withPoll(
    ctx,
    'calendar',
    (c, gw) => Boolean(c.COMPOSIO_ACCOUNTS.googlecalendar) && gw.has('composio'),
    async (gw) => {
      const now = clock.now();
      const data = await composioExecute<{ items?: CalendarEvent[]; nextPageToken?: string }>(
        gw,
        config,
        {
          slug: 'GOOGLECALENDAR_EVENTS_LIST',
          toolkit: 'googlecalendar',
          retries: 1,
          args: {
            calendarId: 'primary',
            timeMin: new Date(now - MS.hour).toISOString(),
            timeMax: new Date(now + CAL_AHEAD_MS).toISOString(),
            singleEvents: true,
            orderBy: 'startTime',
            maxResults: CAL_MAX_RESULTS,
            fields:
              'nextPageToken,items(id,summary,status,start,end,attendees(email,self,responseStatus),organizer(email,self),htmlLink,hangoutLink,location,description)',
          },
        },
      );
      const seen = new Set<string>();
      for (const e of data?.items ?? []) {
        seen.add(e.id);
        const start = e.start?.dateTime ?? e.start?.date ?? '';
        const me = e.attendees?.find((a) => a.self);
        const needsAnswer = me?.responseStatus === 'needsAction' && !e.organizer?.self;
        upsertItem(
          db,
          {
            source: 'calendar',
            externalId: e.id,
            url: e.htmlLink ?? null,
            title: e.summary || '(no title)',
            sender: e.organizer?.self ? null : (e.organizer?.email ?? null),
            senderAddress: e.organizer?.email ?? null,
            preview: e.location ?? null,
            occurredAt: toMs(start),
            detail: {
              start,
              end: e.end?.dateTime ?? e.end?.date ?? null,
              meet: e.hangoutLink ?? null,
              attendees: (e.attendees ?? []).map((a) => a.email).filter(Boolean),
              needsAnswer,
              cancelled: e.status === 'cancelled',
              description: clip(e.description, 1_000),
              gone: null, // json_patch: null removes the "gone" mark when an event comes back
            },
            // Invites waiting for an answer go to triage; the rest are "today" context.
            bucket: needsAnswer ? 'pending' : 'can_wait',
            status: e.status === 'cancelled' ? 'done' : 'open',
          },
          true,
        );
      }
      // Cancelled or moved out of the window: the list no longer returns it. Only
      // from a complete list; a capped one would make the events past the cap look gone.
      if ((data?.items?.length ?? 0) < CAL_MAX_RESULTS && !data?.nextPageToken)
        markVanished(db, seen, now - MS.hour, now + CAL_AHEAD_MS);
    },
  );
}

// ── Google Drive: what others shared with the owner ─────────────────────────

export async function pollDrive(ctx: WorkerContext): Promise<void> {
  const { db, config } = ctx;
  await withPoll(
    ctx,
    'drive',
    (c, gw) => Boolean(c.COMPOSIO_ACCOUNTS.googledrive) && gw.has('composio'),
    async (gw) => {
      const after =
        getSetting<string>(db, 'poll.drive.after') ??
        new Date(clock.now() - FIRST_LOOKBACK_MS).toISOString();
      const data = await composioExecute<{
        files?: {
          id: string;
          name?: string;
          mimeType?: string;
          modifiedTime?: string;
          webViewLink?: string;
        }[];
      }>(gw, config, {
        slug: 'GOOGLEDRIVE_FIND_FILE',
        toolkit: 'googledrive',
        retries: 1,
        args: {
          q: `sharedWithMe and trashed = false and modifiedTime > '${after}'`,
          pageSize: 100,
        },
      });
      let newest = after;
      for (const f of data?.files ?? []) {
        if (f.modifiedTime && f.modifiedTime > newest) newest = f.modifiedTime;
        upsertItem(db, {
          source: 'drive',
          externalId: f.id,
          url: f.webViewLink ?? null,
          title: f.name || '(untitled)',
          preview: f.mimeType ?? null,
          occurredAt: toMs(f.modifiedTime),
          detail: { mimeType: f.mimeType ?? null },
        });
      }
      setSetting(db, 'poll.drive.after', newest);
    },
  );
}

// ── AgentMail: Rusuban's own address ────────────────────────────────────────

export interface AgentInbox {
  inboxId: string;
  email: string;
}

/** Rusuban's own inbox, created once; the address shows in Settings and on the landing page. */
export async function ensureInbox(db: Db, gw: GatewayClient): Promise<AgentInbox | null> {
  const known = getSetting<AgentInbox>(db, 'agentmail.inbox');
  if (known) return known;
  const list = await gw.json<{ inboxes?: { inbox_id: string; email?: string }[] }>(
    'agentmail',
    '/v0/inboxes',
  );
  const existing = list.inboxes?.find((i) => (i.email ?? i.inbox_id).startsWith('rusuban'));
  const pick = existing
    ? existing
    : await gw
        .json<{ inbox_id: string; email?: string }>('agentmail', '/v0/inboxes', {
          method: 'POST',
          body: JSON.stringify({ username: 'rusuban', display_name: 'Rusuban' }),
          retries: 0,
        })
        .catch(() =>
          gw.json<{ inbox_id: string; email?: string }>('agentmail', '/v0/inboxes', {
            method: 'POST',
            body: JSON.stringify({
              username: `rusuban-${Math.random().toString(36).slice(2, 6)}`,
              display_name: 'Rusuban',
            }),
            retries: 0,
          }),
        );
  const inbox = { inboxId: pick.inbox_id, email: pick.email ?? pick.inbox_id };
  setSetting(db, 'agentmail.inbox', inbox);
  return inbox;
}

interface AgentMailMessage {
  message_id: string;
  thread_id?: string;
  from?: string;
  subject?: string;
  preview?: string;
  timestamp?: string;
  created_at?: string;
  extracted_text?: string;
  text?: string;
}

export async function pollAgentmail(ctx: WorkerContext): Promise<void> {
  const { db } = ctx;
  await withPoll(
    ctx,
    'agentmail',
    // A Cloud workspace shares the AgentMail key with every other one: its mail comes from the hub.
    (_c, gw) => !isCloud() && gw.has('agentmail'),
    async (gw) => {
      const inbox = await ensureInbox(db, gw);
      if (!inbox) return;
      const box = encodeURIComponent(inbox.inboxId);
      const list = await gw.json<{ messages?: AgentMailMessage[] }>(
        'agentmail',
        `/v0/inboxes/${box}/messages?labels=unread&limit=20&ascending=true`,
      );
      for (const m of list.messages ?? []) {
        // One message that can't be opened (AgentMail answered 403 for an id full of <, > and =)
        // must not stop the rest: the list entry already has the sender, subject and preview.
        const full = await gw
          .json<AgentMailMessage>(
            'agentmail',
            `/v0/inboxes/${box}/messages/${encodeURIComponent(m.message_id)}`,
          )
          .catch((err) => {
            ctx.log(
              `[poll] agentmail: kept the list entry for one message (${String(err).slice(0, 120)})`,
            );
            return m;
          });
        const from = splitSender(full.from ?? m.from);
        upsertItem(db, {
          source: 'agentmail',
          externalId: m.message_id,
          threadId: m.thread_id ?? null,
          title: full.subject ?? m.subject ?? '(no subject)',
          sender: from.name,
          senderAddress: from.address,
          preview: clip(full.extracted_text ?? full.text ?? m.preview, 280),
          occurredAt: toMs(m.timestamp ?? m.created_at),
          detail: { text: clip(full.extracted_text ?? full.text), inbox: inbox.email },
        });
        await gw
          .fetch('agentmail', `/v0/inboxes/${box}/messages/${encodeURIComponent(m.message_id)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ remove_labels: ['unread'] }),
            retries: 0,
          })
          .catch(() => undefined);
      }
    },
  );
}

export const minutes = (n: number) => clock.now() + n * MS.minute;

onTimer('poll.gmail', async (_t, ctx) => {
  await pollGmail(ctx);
  return minutes(POLL_MINUTES.gmail);
});
onTimer('poll.calendar', async (_t, ctx) => {
  await pollCalendar(ctx);
  return minutes(POLL_MINUTES.calendar);
});
onTimer('poll.drive', async (_t, ctx) => {
  await pollDrive(ctx);
  return minutes(POLL_MINUTES.drive);
});
onTimer('poll.agentmail', async (_t, ctx) => {
  await pollAgentmail(ctx);
  return minutes(POLL_MINUTES.agentmail);
});
