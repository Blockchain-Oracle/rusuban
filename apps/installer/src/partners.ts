import { execFile } from 'node:child_process';
import { PINECONE } from '@rusuban/shared';
import { fail, info, ok, sleep, warn } from './ui.ts';

/**
 * Account setup that the gateway refuses (PLAN S10): it runs here on the owner's Mac with the
 * owner's own keys, which live only in this process's memory.
 */

const COMPOSIO_API = 'https://backend.composio.dev/api/v3.1';
const PINECONE_API = 'https://api.pinecone.io';
export const COMPOSIO_USER_ID = 'rusuban-owner';
export const COMPOSIO_TOOLKITS = ['gmail', 'googlecalendar', 'googledrive'] as const;
export type ComposioToolkit = (typeof COMPOSIO_TOOLKITS)[number];

const LINK_POLL_MS = 3_000;
const LINK_TIMEOUT_MS = 10 * 60_000;
const ACTIVE = 'ACTIVE';
const STOP_STATES = new Set(['FAILED', 'EXPIRED', 'REVOKED']);

/** Opens an https URL in the default browser; anything else is refused. */
export function openUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    warn(`not opening an invalid URL`);
    return;
  }
  if (parsed.protocol !== 'https:') {
    warn(`not opening a non-https URL (${parsed.protocol})`);
    return;
  }
  execFile('open', [parsed.toString()], () => {});
}

async function composio<T>(
  key: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T | undefined; text: string }> {
  const res = await fetch(`${COMPOSIO_API}${path}`, {
    method,
    headers: { 'x-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: T | undefined;
  try {
    data = JSON.parse(text) as T;
  } catch {
    data = undefined;
  }
  return { status: res.status, data, text };
}

interface ListResponse<T> {
  items?: T[];
}

export type KeyCheck = { ok: true } | { ok: false; reason: string };

/** What a scoped Composio key needs for setup here plus tool calls from the Sprite. */
export const COMPOSIO_SCOPES =
  'Auth configs and Connected accounts: Read and write · Tools and Toolkits: Read only · Tool execution (Legacy): Write only';

/**
 * Checks a Composio key on this Mac before it goes anywhere. Composio answers a wrong key and a
 * scoped key that lacks a permission with the same 401 "Invalid API key", so three read routes
 * tell them apart: all denied = unknown key, some denied = scoped key missing those areas.
 */
export async function checkComposioKey(key: string): Promise<KeyCheck> {
  if (key.startsWith('am_'))
    return { ok: false, reason: 'this is an AgentMail key (starts with am_), not a Composio key' };
  if (key.startsWith('ck_'))
    return {
      ok: false,
      reason:
        'this is a Composio "For You" key (starts with ck_). Switch the dashboard to Platform and copy a project key (starts with ak_)',
    };
  if (key.startsWith('uak_'))
    return {
      ok: false,
      reason:
        'this is a Composio user key (starts with uak_). Use a project key (starts with ak_) from Platform → your project → Settings → API Keys',
    };
  if (!key.startsWith('ak_'))
    return { ok: false, reason: 'Composio project keys start with ak_; this one does not' };

  const areas = [
    ['Tools', '/tools?toolkit_slug=gmail&limit=1'],
    ['Auth configs', '/auth_configs?limit=1'],
    ['Connected accounts', '/connected_accounts?limit=1'],
  ] as const;
  let results: (readonly [string, number])[];
  try {
    results = await Promise.all(
      areas.map(async ([area, path]) => [area, (await composio(key, 'GET', path)).status] as const),
    );
  } catch (err) {
    return { ok: false, reason: `could not reach Composio (${String(err)}); try again` };
  }
  const denied = results.filter(([, s]) => s === 401 || s === 403).map(([area]) => area);
  if (denied.length === areas.length)
    return {
      ok: false,
      reason:
        'Composio does not accept this key: it was deleted or regenerated, copied only in part, or belongs to another project',
    };
  if (denied.length)
    return {
      ok: false,
      reason: `this is a scoped key without access to ${denied.join(' and ')}. Use the project's default key, or create a key with: ${COMPOSIO_SCOPES}`,
    };
  const odd = results.find(([, s]) => s >= 300);
  if (odd) return { ok: false, reason: `Composio answered HTTP ${odd[1]}; try again in a minute` };
  // Running tools is a separate permission (a key can read everything above and still get 403
  // here). Composio's own key check: a public tool that needs no connected account.
  try {
    const run = await composio(key, 'POST', '/tools/execute/HACKERNEWS_GET_USER', {
      arguments: { username: 'pg' },
    });
    if (run.status === 401 || run.status === 403)
      return {
        ok: false,
        reason: `this key cannot run tools (Tool execution permission missing). Use the project's default key, or create a key with: ${COMPOSIO_SCOPES}`,
      };
  } catch {
    // A network blip here is not the key's fault; the probe re-checks execution from the Sprite.
  }
  return { ok: true };
}

async function findOrCreateAuthConfig(key: string, toolkit: string): Promise<string | undefined> {
  const list = await composio<ListResponse<{ id: string }>>(
    key,
    'GET',
    `/auth_configs?toolkit_slug=${toolkit}`,
  );
  const existing = list.data?.items?.[0]?.id;
  if (existing) return existing;
  const created = await composio<{ auth_config?: { id: string }; id?: string }>(
    key,
    'POST',
    '/auth_configs',
    {
      toolkit: { slug: toolkit },
      auth_config: { type: 'use_composio_managed_auth' },
    },
  );
  const id = created.data?.auth_config?.id ?? created.data?.id;
  if (!id)
    fail(
      `Composio auth config for ${toolkit}: HTTP ${created.status} ${created.text.slice(0, 200)}`,
    );
  return id;
}

/** Returns the ACTIVE connected account id for a toolkit, linking one in the browser if needed. */
export async function connectComposioToolkit(
  key: string,
  toolkit: ComposioToolkit,
  /** The site that served install.sh: Google sign-in returns to its /connected page. */
  site: string | null = null,
): Promise<string | undefined> {
  const active = await composio<ListResponse<{ id: string }>>(
    key,
    'GET',
    `/connected_accounts?user_ids=${COMPOSIO_USER_ID}&toolkit_slugs=${toolkit}&statuses=${ACTIVE}`,
  );
  const existing = active.data?.items?.[0]?.id;
  if (existing) {
    ok(`${toolkit}: already connected`);
    return existing;
  }

  const authConfigId = await findOrCreateAuthConfig(key, toolkit);
  if (!authConfigId) return undefined;
  const link = await composio<{ redirect_url?: string; connected_account_id?: string }>(
    key,
    'POST',
    '/connected_accounts/link',
    {
      auth_config_id: authConfigId,
      user_id: COMPOSIO_USER_ID,
      ...(site ? { callback_url: `${site}/connected` } : {}),
    },
  );
  const { redirect_url: url, connected_account_id: accountId } = link.data ?? {};
  if (!url || !accountId) {
    fail(
      `${toolkit}: could not create a connect link (HTTP ${link.status} ${link.text.slice(0, 200)})`,
    );
    return undefined;
  }
  info(`${toolkit}: opening Google sign-in in your browser…`);
  info(url);
  openUrl(url);

  const deadline = Date.now() + LINK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(LINK_POLL_MS);
    const res = await composio<{ status?: string }>(key, 'GET', `/connected_accounts/${accountId}`);
    const status = res.data?.status ?? '';
    if (status === ACTIVE) {
      ok(`${toolkit}: connected`);
      return accountId;
    }
    if (STOP_STATES.has(status)) {
      fail(`${toolkit}: connection ${status.toLowerCase()}`);
      return undefined;
    }
  }
  warn(`${toolkit}: still not connected after 10 minutes; re-run the installer to try again`);
  return undefined;
}

export const PINECONE_INDEXES = {
  document: 'rusuban-memory',
  legacy: 'rusuban-memory-legacy',
} as const;

async function pinecone(
  key: string,
  path: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const res = await fetch(`${PINECONE_API}${path}`, {
    method: 'POST',
    headers: {
      'Api-Key': key,
      'X-Pinecone-Api-Version': PINECONE.apiVersion,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, text: await res.text() };
}

/** Creates the two small test indexes the probe compares (PLAN S04 memory). 409 = already there. */
export async function ensurePineconeIndexes(
  key: string,
): Promise<{ document?: string; legacy?: string }> {
  const out: { document?: string; legacy?: string } = {};
  const doc = await pinecone(key, '/indexes', {
    name: PINECONE_INDEXES.document,
    deployment: { deployment_type: 'managed', cloud: 'aws', region: 'us-east-1' },
    schema: {
      fields: {
        text: {
          type: 'string',
          embed: { model: 'llama-text-embed-v2', dimension: 1024 },
          full_text_search: {},
        },
      },
    },
  });
  if (doc.status < 300 || doc.status === 409) {
    ok(
      `document index ${PINECONE_INDEXES.document} ${doc.status === 409 ? 'already exists' : 'created'}`,
    );
    out.document = PINECONE_INDEXES.document;
  } else fail(`document index: HTTP ${doc.status} ${doc.text.slice(0, 200)}`);

  const legacy = await pinecone(key, '/indexes/create-for-model', {
    name: PINECONE_INDEXES.legacy,
    cloud: 'aws',
    region: 'us-east-1',
    embed: { model: 'llama-text-embed-v2', field_map: { text: 'chunk_text' } },
  });
  if (legacy.status < 300 || legacy.status === 409) {
    ok(
      `legacy index ${PINECONE_INDEXES.legacy} ${legacy.status === 409 ? 'already exists' : 'created'}`,
    );
    out.legacy = PINECONE_INDEXES.legacy;
  } else fail(`legacy index: HTTP ${legacy.status} ${legacy.text.slice(0, 200)}`);
  return out;
}
