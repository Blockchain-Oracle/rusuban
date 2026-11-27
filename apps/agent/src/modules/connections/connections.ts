import { MS, PINECONE } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { eq, sql } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway, invalidateGateway } from '../../core/gateway.ts';
import { isCloud } from '../../core/mode.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { setSourceOff, sourcesOff } from '../../core/sources.ts';
import { scheduleTimer } from '../../core/timers.ts';
import type { Db } from '../../db/client.ts';
import { connectionsCache, type ItemSource, items } from '../../db/schema.ts';
import { composioExecute } from '../../integrations/composio.ts';
import { activeApp } from '../linked/linked.ts';
import { forgetSource } from '../memory/memory.ts';
import { serviceCalls } from '../usage/usage.ts';

/**
 * Connections: every account and service Rusuban uses, with its state through the
 * Sprites connector gateway, when it was last used, "Check again" (one cheap read per service,
 * the same calls the S00 probe verified), and for sources "Disconnect and forget": checks stop,
 * the agent's tools for it refuse, its memory namespace and its items are deleted. Removing the
 * connector itself takes the owner's Sprites token, so the screen shows the exact command.
 */

export type ConnectionGroup = 'accounts' | 'brain' | 'tools';

interface CatalogEntry {
  id: string;
  name: string;
  logo: string;
  /** The gateway provider that serves it. */
  provider: string;
  group: ConnectionGroup;
  what: string;
  /** A source Rusuban reads (it can be disconnected and forgotten here). */
  source?: boolean;
  /** Poll cursors cleared on disconnect, so a reconnect starts fresh. */
  cursors?: string[];
}

export const CATALOG: CatalogEntry[] = [
  {
    id: 'gmail',
    name: 'Gmail',
    logo: 'gmail',
    provider: 'composio',
    group: 'accounts',
    what: 'Reads your mail; sends what you approve',
    source: true,
    cursors: ['poll.gmail.after', 'poll.gmail.resume'],
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    logo: 'google-calendar',
    provider: 'composio',
    group: 'accounts',
    what: 'Invitations, changes, meeting prep',
    source: true,
  },
  {
    id: 'drive',
    name: 'Google Drive',
    logo: 'google-drive',
    provider: 'composio',
    group: 'accounts',
    what: 'Files shared with you, meeting docs',
    source: true,
    cursors: ['poll.drive.after'],
  },
  {
    id: 'slack',
    name: 'Slack',
    logo: 'slack',
    provider: 'slack',
    group: 'accounts',
    what: 'Mentions and messages to you',
    source: true,
    cursors: ['poll.slack.after'],
  },
  {
    id: 'box',
    name: 'Box',
    logo: 'box',
    provider: 'box',
    group: 'accounts',
    what: 'Case evidence, the off-Sprite ledger, files others change',
    source: true,
    cursors: ['poll.box.after'],
  },
  {
    id: 'agentmail',
    name: 'AgentMail',
    logo: 'agentmail',
    provider: 'agentmail',
    group: 'accounts',
    what: "Rusuban's own address: forwards and visitor mail",
    source: true,
  },
  {
    id: 'github',
    name: 'GitHub',
    logo: 'github',
    provider: 'github',
    group: 'tools',
    what: 'Repos for code tasks; pull requests you approve',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    logo: 'openai',
    provider: 'openai',
    group: 'brain',
    what: 'The brain, and Codex in the workshop',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    logo: 'anthropic',
    provider: 'anthropic',
    group: 'brain',
    what: 'The brain, if you pick Claude, and Claude Code in the workshop',
  },
  {
    id: 'ollama',
    name: 'Ollama Cloud',
    logo: 'ollama',
    provider: 'ollama',
    group: 'brain',
    what: 'The brain, if you pick Ollama (GLM)',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    logo: 'gemini',
    provider: 'gemini',
    group: 'brain',
    what: 'The brain, if you pick Gemini',
  },
  {
    id: 'typesafe',
    name: 'TypeSafe Jev',
    logo: 'typesafe',
    provider: 'typesafe',
    group: 'brain',
    what: 'Triage, money checks and the trust check',
  },
  {
    id: 'pinecone',
    name: 'Pinecone',
    logo: 'pinecone',
    provider: 'pinecone',
    group: 'brain',
    what: 'Memory, one namespace per source',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    logo: 'elevenlabs',
    provider: 'elevenlabs',
    group: 'tools',
    what: 'Phone calls on your Twilio number',
  },
  {
    id: 'browserbase',
    name: 'Browserbase',
    logo: 'browserbase',
    provider: 'browserbase',
    group: 'tools',
    what: 'The live browser for errands',
  },
  {
    id: 'firecrawl',
    name: 'Firecrawl',
    logo: 'firecrawl',
    provider: 'firecrawl',
    group: 'tools',
    what: 'Reads web pages for watchers',
  },
  { id: 'exa', name: 'Exa', logo: 'exa', provider: 'exa', group: 'tools', what: 'Web search' },
];
const BY_ID = new Map(CATALOG.map((c) => [c.id, c]));

const CHECKS_SETTING = 'connections.checks';
interface CheckResult {
  ok: boolean;
  at: number;
  note: string | null;
}

/** One cheap read per service (S00 probe paths). Search and scrape services aren't spent on. */
async function checkOne(gw: GatewayClient, config: Config, c: CatalogEntry): Promise<CheckResult> {
  const at = clock.now();
  if (!gw.has(c.provider)) return { ok: false, at, note: 'No connector for this Sprite' };
  try {
    switch (c.id) {
      case 'gmail':
        await composioExecute(gw, config, {
          slug: 'GMAIL_FETCH_EMAILS',
          toolkit: 'gmail',
          retries: 1,
          args: { max_results: 1, ids_only: true },
        });
        break;
      case 'calendar':
        await composioExecute(gw, config, {
          slug: 'GOOGLECALENDAR_EVENTS_LIST',
          toolkit: 'googlecalendar',
          retries: 1,
          args: { calendarId: 'primary', maxResults: 1, timeMin: new Date(at).toISOString() },
        });
        break;
      case 'drive':
        await composioExecute(gw, config, {
          slug: 'GOOGLEDRIVE_FIND_FILE',
          toolkit: 'googledrive',
          retries: 1,
          args: { q: 'trashed = false', pageSize: 1 },
        });
        break;
      case 'slack': {
        const r = await gw.json<{ ok?: boolean; error?: string }>('slack', '/auth.test?');
        if (!r.ok) return { ok: false, at, note: r.error ?? 'Slack said no' };
        break;
      }
      case 'box':
        await gw.json('box', '/2.0/folders/0/items?limit=1&fields=id');
        break;
      case 'agentmail':
        await gw.json('agentmail', '/v0/inboxes');
        break;
      case 'github':
        await gw.json('github', '/user', { headers: { accept: 'application/vnd.github+json' } });
        break;
      case 'openai':
      case 'anthropic':
      case 'ollama':
        await gw.json(c.provider, '/v1/models');
        break;
      case 'gemini':
        await gw.json('gemini', '/v1beta/models?pageSize=1');
        break;
      case 'pinecone':
        await gw.json('pinecone', '/indexes', {
          headers: { 'X-Pinecone-Api-Version': PINECONE.apiVersion },
        });
        break;
      case 'elevenlabs':
        await gw.json('elevenlabs', '/v1/convai/agents?page_size=1');
        break;
      default:
        return { ok: true, at, note: 'Connected (not called, to save credits)' };
    }
    return { ok: true, at, note: null };
  } catch (err) {
    return { ok: false, at, note: String(err).slice(0, 200) };
  }
}

export async function checkAgain(
  db: Db,
  config: Config,
  log: (m: string) => void,
  only?: string,
): Promise<void> {
  invalidateGateway();
  const gw = await gateway(db, log);
  if (!gw) return;
  const checks = getSetting<Record<string, CheckResult>>(db, CHECKS_SETTING) ?? {};
  const list = CATALOG.filter((c) => !only || c.id === only);
  await Promise.all(
    list.map(async (c) => {
      checks[c.id] = await checkOne(gw, config, c);
    }),
  );
  setSetting(db, CHECKS_SETTING, checks);
  appendEvent(db, GLOBAL_STREAM, 'connections', { at: clock.now() });
}

export type ConnectionState = 'connected' | 'error' | 'off' | 'missing';

/** Composio-backed accounts and the toolkit whose connected account they need. */
const TOOLKIT: Record<string, 'gmail' | 'googlecalendar' | 'googledrive'> = {
  gmail: 'gmail',
  calendar: 'googlecalendar',
  drive: 'googledrive',
};

/**
 * Accounts that can also be connected in one tap through Composio (You → Apps), by the app's
 * Composio slug: what a row that isn't set up offers instead of a trip to the installer.
 */
export const CONNECT_APP: Record<string, string> = {
  gmail: 'gmail',
  calendar: 'googlecalendar',
  drive: 'googledrive',
  box: 'box',
  slack: 'slack',
  github: 'github',
};

/** Check errors in plain words (a tool name and a stack trace mean nothing to the owner). */
function plainNote(note: string | null | undefined): string | null {
  if (!note) return null;
  if (/no \w+ account connected/i.test(note)) return null;
  if (/endpoint not allowed|not_allowed/i.test(note))
    return 'Its connector doesn’t allow this yet.';
  if (/401|403|unauthori[sz]ed|forbidden|invalid.*key|expired/i.test(note))
    return 'Its sign-in or key was refused. Connect it again.';
  if (/timeout|timed out|ECONN|fetch failed|5\d\d/i.test(note))
    return 'It didn’t answer the last check.';
  return note
    .replace(/^Error:\s*/, '')
    .replace(/^[A-Z0-9_]+:\s*/, '')
    .slice(0, 140);
}

export function listConnections(db: Db, config?: Pick<Config, 'COMPOSIO_ACCOUNTS'>) {
  const cache = db.select().from(connectionsCache).all();
  const byProvider = new Map(cache.map((c) => [c.provider, c]));
  const checks = getSetting<Record<string, CheckResult>>(db, CHECKS_SETTING) ?? {};
  const calls = serviceCalls(db);
  const off = new Set(sourcesOff(db));
  const cloud = isCloud();
  const itemCounts = new Map<string, number>(
    db
      .select({ source: items.source, n: sql<number>`count(*)` })
      .from(items)
      .groupBy(items.source)
      .all()
      .map((r) => [r.source, r.n]),
  );
  return CATALOG.map((c) => {
    const conn = byProvider.get(c.provider);
    const check = checks[c.id];
    const used = calls.get(c.id) ?? (c.provider !== 'composio' ? calls.get(c.provider) : undefined);
    // A Composio account counts only when this agent has its own connected account for it (a
    // Cloud workspace shares the Composio key, not anyone's accounts).
    const toolkit = TOOLKIT[c.id];
    const noAccount = Boolean(toolkit && config && !config.COMPOSIO_ACCOUNTS[toolkit]);
    // An account connected under You → Apps (a Cloud agent has no Sprites connector of its own
    // for Box, Slack or GitHub, and connects Gmail the same way) counts as connected here too.
    const app = CONNECT_APP[c.id];
    const linked = app ? activeApp(db, app) : undefined;
    const missing = linked ? false : !conn || noAccount;
    // With nothing to read, "not set up" (and its Connect button) beats "turned off here".
    const state: ConnectionState = missing
      ? 'missing'
      : off.has(c.id)
        ? 'off'
        : // An account connected under Apps is checked there; its (absent) connector's check isn't it.
          !linked && check && !check.ok && clock.now() - check.at < MS.day
          ? 'error'
          : 'connected';
    return {
      id: c.id,
      name: c.name,
      logo: c.logo,
      group: c.group,
      what: c.what,
      source: Boolean(c.source),
      provider: linked ? 'composio' : c.provider,
      /** How it's reached: your own connector, Composio (an app you connected), or Rusuban Cloud's. */
      via: linked
        ? 'app'
        : cloud && c.group !== 'accounts'
          ? 'cloud'
          : c.provider === 'composio'
            ? 'composio'
            : 'sprites',
      state,
      /** The app it is under You → Apps when connected that way (disconnect goes through Apps). */
      linkedApp: linked ? app : null,
      /** Not set up but one tap away: the app to connect under You → Apps. */
      connectApp: state === 'missing' ? (app ?? null) : null,
      connectionId: conn?.connectionId ?? null,
      checkedAt: state === 'missing' ? null : (check?.at ?? conn?.checkedAt ?? null),
      checkNote: state === 'missing' || linked ? null : plainNote(check?.note),
      lastUsedAt: used?.lastAt ?? null,
      callsThisMonth: used?.calls ?? 0,
      items: c.source ? (itemCounts.get(c.id) ?? 0) : 0,
      /** The owner removes the connector itself from their Mac (their Sprites token); never on Cloud. */
      removeCommand:
        !cloud && conn?.connectionId && !linked
          ? `sprite api /v1/oauth/connections/${conn.connectionId} -- -X DELETE`
          : null,
    };
  });
}

/**
 * Disconnect and forget: stops reading the source, deletes what Rusuban kept from it
 * (memory namespace, its items, poll cursors). Irreversible for the forgotten data.
 */
export async function disconnectSource(
  db: Db,
  log: (m: string) => void,
  id: string,
): Promise<{ memories: number; items: number } | null> {
  const c = BY_ID.get(id);
  if (!c?.source) return null;
  setSourceOff(db, id, true);
  const gw = await gateway(db, log);
  const memories = await forgetSource(db, gw, id);
  const removed = db
    .delete(items)
    .where(eq(items.source, id as ItemSource))
    .run().changes;
  for (const k of c.cursors ?? []) setSetting(db, k, null);
  appendEvent(db, GLOBAL_STREAM, 'connections', { at: clock.now(), id });
  recordActivity(db, {
    kind: 'source_disconnected',
    title: `Disconnected ${c.name} and forgot ${memories} fact${memories === 1 ? '' : 's'} and ${removed} item${removed === 1 ? '' : 's'}`,
    startedBy: 'you',
    outcome: 'done',
    source: id,
    detail: { source: id, memories, items: removed },
  });
  return { memories, items: removed };
}

export function reconnectSource(db: Db, id: string): boolean {
  const c = BY_ID.get(id);
  if (!c?.source) return false;
  setSourceOff(db, id, false);
  const poll = `poll.${id}`;
  scheduleTimer(db, { kind: poll, dueAt: clock.now() });
  appendEvent(db, GLOBAL_STREAM, 'connections', { at: clock.now(), id });
  recordActivity(db, {
    kind: 'source_reconnected',
    title: `Turned ${c.name} back on`,
    startedBy: 'you',
    outcome: 'done',
    source: id,
  });
  return true;
}
