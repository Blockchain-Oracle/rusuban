import { MS } from '@rusuban/shared';
import { composioExecute } from '../integrations/composio.ts';
import type { ExecContext } from './kinds.ts';

/**
 * Server-side lookups of what an action touches (PLAN §2.4.7, §2.8.9). A card shows these, never
 * the model's own description, and the executor looks them up again right before sending: a
 * thread with a newer message or an event with a new etag means "not run".
 */

const ADDRESS = /<([^>]+)>/;
const addressOf = (s: unknown) => {
  const text = String(s ?? '').trim();
  return (text.match(ADDRESS)?.[1] ?? text).toLowerCase();
};

let ownerAddressCache: string | null | undefined;

/** The owner's own Gmail address (cached for the process). */
export async function ownerAddress(ctx: ExecContext): Promise<string | null> {
  if (ownerAddressCache !== undefined) return ownerAddressCache;
  try {
    const p = await composioExecute<{
      emailAddress?: string;
      response_data?: { emailAddress?: string };
    }>(ctx.gw, ctx.config, {
      slug: 'GMAIL_GET_PROFILE',
      toolkit: 'gmail',
      retries: 1,
      args: { user_id: 'me' },
    });
    ownerAddressCache =
      (p?.emailAddress ?? p?.response_data?.emailAddress ?? '').toLowerCase() || null;
  } catch {
    ownerAddressCache = null;
  }
  return ownerAddressCache;
}

export interface ThreadTarget {
  threadId: string;
  lastMessageId: string;
  subject: string;
  /** Who a reply goes to: the other side of the latest message. */
  to: string;
}

export async function resolveThread(
  ctx: ExecContext,
  threadId: string,
): Promise<ThreadTarget | null> {
  const data = await composioExecute<{ messages?: Record<string, unknown>[] }>(ctx.gw, ctx.config, {
    slug: 'GMAIL_FETCH_MESSAGE_BY_THREAD_ID',
    toolkit: 'gmail',
    retries: 1,
    args: { thread_id: threadId },
  });
  const messages = data?.messages ?? [];
  const last = messages.at(-1);
  if (!last) return null;
  const owner = await ownerAddress(ctx);
  const from = addressOf(last.sender);
  const firstTo = String(last.to ?? '').split(',')[0];
  const to = owner && from === owner ? addressOf(firstTo) : from;
  if (!to) return null;
  return {
    threadId,
    lastMessageId: String(last.messageId ?? ''),
    subject: String(last.subject ?? messages[0]?.subject ?? ''),
    to,
  };
}

export interface EventTarget {
  eventId: string;
  etag: string;
  summary: string;
  start: string;
  end: string;
}

const EVENT_PAGES = 5;
const EVENT_LOOKBACK_MS = 180 * MS.day;
const EVENT_LOOKAHEAD_MS = 400 * MS.day;

/** Finds one event by id (Composio has no single-event read), reading id, etag and times only. */
export async function resolveEvent(ctx: ExecContext, eventId: string): Promise<EventTarget | null> {
  const now = Date.now();
  let pageToken: string | undefined;
  for (let page = 0; page < EVENT_PAGES; page++) {
    const data = await composioExecute<{
      items?: Record<string, unknown>[];
      nextPageToken?: string;
    }>(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_EVENTS_LIST',
      toolkit: 'googlecalendar',
      retries: 1,
      args: {
        calendarId: 'primary',
        timeMin: new Date(now - EVENT_LOOKBACK_MS).toISOString(),
        timeMax: new Date(now + EVENT_LOOKAHEAD_MS).toISOString(),
        singleEvents: true,
        maxResults: 250,
        fields: 'items(id,etag,summary,start,end),nextPageToken',
        ...(pageToken ? { pageToken } : {}),
      },
    });
    const hit = data?.items?.find((e) => e.id === eventId);
    if (hit) {
      const when = (x: unknown) => {
        const t = (x ?? {}) as { dateTime?: string; date?: string };
        return t.dateTime ?? t.date ?? '';
      };
      return {
        eventId,
        etag: String(hit.etag ?? ''),
        summary: String(hit.summary ?? '(no title)'),
        start: when(hit.start),
        end: when(hit.end),
      };
    }
    pageToken = data?.nextPageToken;
    if (!pageToken) break;
  }
  return null;
}
