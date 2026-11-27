import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { SPRITE, TICK } from '@rusuban/shared';
import { Client as QStashClient } from '@upstash/qstash';
import QRCode from 'qrcode';
import {
  COMPOSIO_TOOLKITS,
  COMPOSIO_USER_ID,
  checkComposioKey,
  connectComposioToolkit,
  ensurePineconeIndexes,
  type KeyCheck,
  openUrl,
} from './partners.ts';
import { originOf, siteInfo } from './site.ts';
import { hasSpriteCli, sprite, spriteInteractive, spritesApi } from './sprite.ts';
import {
  ask,
  askHidden,
  bold,
  confirm,
  dim,
  fail,
  failureCount,
  info,
  ok,
  sleep,
  step,
  warn,
} from './ui.ts';

/**
 * Owner installer v0. Run from the repo root on your Mac:
 *   pnpm setup:owner            (all steps)
 *   pnpm setup:owner --step=probe
 * Every step is safe to re-run. Keys are read with hidden input and go straight to the Sprites
 * connector API; nothing secret is written to disk except a private temp file per API call.
 */

const REMOTE_ROOT = '/home/sprite/rusuban';

/**
 * Which install this run sets up. The default is the owner's (rusuban-agent + rusuban-workshop);
 * `--name=rusuban-<x>` sets up another one in the same Fly org (its own Sprites, labels and state
 * file), e.g. a test install. Names keep the rusuban- prefix: the brain connector is shared by it.
 */
const NAME_ARG = process.argv.find((a) => a.startsWith('--name='))?.slice('--name='.length);
if (
  NAME_ARG &&
  (!/^rusuban-[a-z0-9-]{2,30}$/.test(NAME_ARG) ||
    NAME_ARG.endsWith('-workshop') ||
    NAME_ARG === SPRITE.workshopName)
) {
  console.error(
    '--name must look like rusuban-test (lowercase, starts with rusuban-, not ending in -workshop)',
  );
  process.exit(1);
}
const DEFAULT_INSTALL = !NAME_ARG || NAME_ARG === SPRITE.agentName;
const NAMES = DEFAULT_INSTALL
  ? {
      agent: SPRITE.agentName as string,
      agentLabel: SPRITE.agentLabel as string,
      workshop: SPRITE.workshopName as string,
      workshopLabel: SPRITE.workshopLabel as string,
    }
  : {
      agent: NAME_ARG as string,
      agentLabel: NAME_ARG as string,
      workshop: `${NAME_ARG}-workshop`,
      workshopLabel: `${NAME_ARG}-workshop`,
    };
/** `--no-workshop`: no second Sprite (code tasks and mini-apps stay off). */
const NO_WORKSHOP = process.argv.includes('--no-workshop');
const STATE_FILE = join(
  homedir(),
  '.rusuban',
  DEFAULT_INSTALL ? 'state.json' : `state-${NAMES.agent}.json`,
);
const STEPS = [
  'preflight',
  'sprites',
  'connectors',
  'oauth',
  'composio',
  'pinecone',
  'elevenlabs',
  'qstash',
  'deploy',
  'workshop',
  'probe',
  'pair',
] as const;
type StepName = (typeof STEPS)[number];

interface State {
  agentUrl?: string;
  /** Which AI service runs the brain (and the workshop's coding agent). */
  brainProvider?: string;
  composioAccounts?: Record<string, string>;
  pineconeIndexes?: { document?: string; legacy?: string };
  githubRepo?: string;
  /** Web origins the agent accepts (CORS); S03 adds the deployed web app, S11 the site. */
  webOrigins?: string[];
  /** The 5-minute wake-up schedule (ids only; the token is never saved). */
  qstash?: { scheduleId: string; url: string };
  /** The Sprites this install set up; uninstall removes only these. */
  sprites?: string[];
  /** A second install that uses the main install's connectors (it carries its label too). */
  sharesMain?: boolean;
  updatedAt?: string;
}

const secrets: { composio?: string; pinecone?: string } = {};

/** Values that become arguments of remote commands are checked against strict patterns. */
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
/** The owner chose no repo for the GitHub probe (the probe then checks only the sign-in). */
const NO_REPO = 'none';
const SKIP_ANSWERS = new Set(['n', 'no', 'none', 'skip']);
const ID_PATTERN = /^[\w-]+$/;
const TIMEOUT_EXIT = 124;

/**
 * Where the built agent comes from: the repo (owner setup), or a release folder laid out the same
 * way (apps/agent/dist, apps/workshop/dist, scripts/dist) that install.sh downloaded and checked.
 */
function repoRoot(): string {
  const release = process.argv.find((a) => a.startsWith('--release='))?.slice('--release='.length);
  if (release) {
    const dir = resolve(release);
    if (!existsSync(join(dir, 'apps/agent/dist/server.mjs')))
      throw new Error(`${dir} is not a Rusuban release (apps/agent/dist/server.mjs is missing).`);
    return dir;
  }
  let dir = resolve(process.cwd());
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Run this from inside the Rusuban repo.');
    dir = parent;
  }
  return dir;
}

async function loadState(): Promise<State> {
  try {
    return JSON.parse(await readFile(STATE_FILE, 'utf8')) as State;
  } catch {
    return {};
  }
}

async function saveState(state: State): Promise<void> {
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(
    STATE_FILE,
    `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`,
  );
}

// ── Steps ───────────────────────────────────────────────────────────────────

async function preflight(): Promise<boolean> {
  if (!(await hasSpriteCli())) {
    warn('The `sprite` CLI is not installed.');
    if (
      !(await confirm(
        'Install it now with the official script (curl -fsSL https://sprites.dev/install.sh | sh)?',
      ))
    ) {
      return false;
    }
    const code = await new Promise<number>((res) => {
      const child = spawn('sh', ['-c', 'curl -fsSL https://sprites.dev/install.sh | sh'], {
        stdio: 'inherit',
      });
      child.on('close', (c) => res(c ?? 1));
    });
    if (code !== 0 || !(await hasSpriteCli())) {
      fail(
        'Install finished but `sprite` is not on PATH yet. Open a new terminal and run this again.',
      );
      return false;
    }
  }
  ok('sprite CLI found');
  const probe = await sprite(['list']);
  if (probe.code !== 0) {
    info('Signing in to Fly (a browser window opens)…');
    info('If sign-in drops you into a Sprite console, type `exit` there and setup continues.');
    if ((await spriteInteractive(['login'])) !== 0) {
      fail('sprite login did not finish');
      return false;
    }
  }
  ok('signed in to Sprites');
  return true;
}

async function ensureSprites(state: State): Promise<void> {
  const list = await sprite(['list', '--json']);
  let names: string[] = [];
  if (list.code !== 0) {
    throw new Error(`sprite list failed: ${list.stderr.trim() || list.stdout.trim()}`);
  }
  try {
    const parsed = JSON.parse(list.stdout) as { sprites?: { name: string }[] } | { name: string }[];
    names = (Array.isArray(parsed) ? parsed : (parsed.sprites ?? [])).map((s) => s.name);
  } catch {
    names = list.stdout.split(/\s+/);
  }
  const wanted: [string, string][] = [[NAMES.agent, NAMES.agentLabel]];
  if (!NO_WORKSHOP) wanted.push([NAMES.workshop, NAMES.workshopLabel]);
  const mine = new Set(state.sprites ?? []);
  for (const [name, label] of wanted) {
    if (names.includes(name)) {
      // A second install never takes over a Sprite it didn't make.
      if (!DEFAULT_INSTALL && !mine.has(name)) {
        fail(`${name} already exists and was not set up by this install; pick another --name`);
        process.exit(1);
      }
      ok(`${name} exists`);
      mine.add(name);
      continue;
    }
    const res = await sprite(['create', '--skip-console', '--label', label, name]);
    if (res.code === 0) {
      ok(`created ${name} (label ${label})`);
      mine.add(name);
    } else fail(`create ${name}: ${res.stderr.trim() || res.stdout.trim()}`);
  }
  state.sprites = [...mine];
  if (!DEFAULT_INSTALL && !NO_SHARE) await offerMainKeys(state);
  const pub = await sprite(['url', 'update', '--auth', 'public', '-s', NAMES.agent]);
  if (pub.code === 0) ok(`${NAMES.agent} URL is public (app-level auth protects writes)`);
  else fail(`making the URL public: ${pub.stderr.trim()}`);
  const url = (await sprite(['url', '-s', NAMES.agent])).stdout.match(
    /https:\/\/\S+\.sprites\.app/,
  )?.[0];
  if (url) {
    state.agentUrl = url;
    ok(`agent URL ${url}`);
  } else warn('could not read the agent URL yet');
}

/** `--own-keys`: a second install that asks for its own keys instead of sharing the main ones. */
const NO_SHARE = process.argv.includes('--own-keys');
const MAIN_STATE_FILE = join(homedir(), '.rusuban', 'state.json');

/**
 * A second install in the same Fly org can use everything the main install already has: the
 * Sprite gets the main agent's label as well as its own, so every connector the main agent may
 * use reaches it too, and nothing about those connectors changes. Accounts linked through
 * Composio, the memory indexes and the brain choice are copied from the main install's state.
 */
async function offerMainKeys(state: State): Promise<void> {
  if (!existsSync(MAIN_STATE_FILE)) return;
  const main = JSON.parse(await readFile(MAIN_STATE_FILE, 'utf8')) as State;
  // Asked once; a re-run (or a Sprite made again) gets the label again without asking.
  if (
    !state.sharesMain &&
    !(await confirm(
      `Use the keys and accounts your main agent (${SPRITE.agentName}) already has? No questions, nothing to sign in to.`,
    ))
  )
    return;
  const res = await sprite([
    'config',
    'update',
    '-s',
    NAMES.agent,
    '--label',
    NAMES.agentLabel,
    '--label',
    SPRITE.agentLabel,
  ]);
  if (res.code !== 0) {
    fail(`could not share: ${(res.stderr || res.stdout).trim().slice(0, 200)}`);
    return;
  }
  state.sharesMain = true;
  state.brainProvider = main.brainProvider;
  state.composioAccounts = main.composioAccounts;
  state.pineconeIndexes = main.pineconeIndexes;
  state.githubRepo = main.githubRepo;
  ok(`${NAMES.agent} now uses your main agent's keys and accounts (your main agent is unchanged)`);
}

interface Connection {
  id: string;
  provider: string;
  /** A Custom API connector's name (the connections API reports it here; the gateway list as display_name). */
  provider_account_name?: string | null;
  display_name?: string | null;
  access_policy?: { sprite_labels?: string[]; name_prefix?: string; allow_all?: boolean };
}

/** Lists connectors; throws on any failure so a bad response never looks like "nothing connected". */
async function listConnections(): Promise<Connection[]> {
  const res = await spritesApi<{ connections?: Connection[] } | Connection[]>(
    'GET',
    '/v1/oauth/connections',
  );
  const list = Array.isArray(res.body) ? res.body : res.body?.connections;
  if (res.status !== 200 || !Array.isArray(list)) {
    throw new Error(
      `Could not list your connectors (HTTP ${res.status}). Run \`sprite login\` and try again.`,
    );
  }
  return list;
}

const labelsOf = (c: Connection) => c.access_policy?.sprite_labels ?? [];
const SHARED_PREFIX = 'rusuban-';
/**
 * The owner's agent also carries this label, which the connectors it shares with Rusuban Cloud
 * use (a policy's labels must all be on a Sprite, so shared ones list only this one).
 */
const SHARED_LABEL = 'rusuban-shared';
const coversLabel = (c: Connection, label: string) =>
  labelsOf(c).includes(label) ||
  (label === SPRITE.agentLabel &&
    labelsOf(c).length > 0 &&
    labelsOf(c).every((l) => l === SHARED_LABEL)) ||
  (c.access_policy?.name_prefix === SHARED_PREFIX && label.startsWith(SHARED_PREFIX));
/** A Custom API connector named after a provider stands in for it (the Composio fallback). */
const isProvider = (c: Connection, provider: string) =>
  c.provider === provider ||
  (c.provider === 'custom_api' &&
    (c.provider_account_name || c.display_name || '').trim().toLowerCase() === provider);
const forLabel = (conns: Connection[], provider: string, label: string) =>
  conns.find((c) => isProvider(c, provider) && coversLabel(c, label));
/**
 * Installs never share label-limited connectors: Sprites requires every listed label, so adding
 * a second install's label would cut the first one off. Each install brings its
 * own keys; only the brain is shared, through its rusuban- name prefix.
 */
function noteSeparate(conns: Connection[], provider: string, title: string): void {
  if (!DEFAULT_INSTALL && conns.some((c) => isProvider(c, provider) && labelsOf(c).length > 0))
    info(`${title}: your other install keeps its own; add a key for ${NAMES.agent} or press Enter`);
}

/** A connector for this provider that no Rusuban Sprite is assigned to yet (e.g. a half-finished run). */
const unassigned = (conns: Connection[], provider: string) =>
  conns.find(
    (c) =>
      c.provider === provider &&
      // Only a connector no Sprite can use yet: never one another install relies on.
      labelsOf(c).length === 0 &&
      !c.access_policy?.name_prefix &&
      !c.access_policy?.allow_all,
  );

async function setPolicy(id: string, policy: Record<string, unknown>): Promise<boolean> {
  const put = await spritesApi('PUT', `/v1/oauth/connections/${encodeURIComponent(id)}`, {
    access_policy: policy,
  });
  if (put.status >= 300) fail(`policy update: HTTP ${put.status} ${put.text.slice(0, 200)}`);
  return put.status < 300;
}

async function createApiKeyConnector(
  provider: string,
  key: string,
  policy: Record<string, unknown>,
  quiet = false,
): Promise<boolean> {
  const res = await spritesApi('POST', '/v1/oauth/connections/api_key', {
    provider,
    api_key: key,
    access_policy: policy,
  });
  if (res.status !== 201 && res.status !== 200) {
    if (!quiet) fail(`${provider}: HTTP ${res.status} ${res.text.slice(0, 200)}`);
    return false;
  }
  return true;
}

/** A Custom API connector standing in for a dedicated one whose own key check refused a good key. */
interface CustomApiFallback {
  baseUrl: string;
  header: string;
  testUrl: string;
  /** Paths the Sprite may call, relative to baseUrl. */
  endpoints: string[];
}

async function createCustomApiConnector(
  name: string,
  key: string,
  fallback: CustomApiFallback,
  policy: Record<string, unknown>,
): Promise<boolean> {
  const res = await spritesApi('POST', '/v1/oauth/connections/custom_api', {
    name,
    description: `Rusuban: stands in for the ${name} connector`,
    base_api_url: fallback.baseUrl,
    access_token: key,
    auth_method: 'custom_header',
    auth_custom_header_name: fallback.header,
    test_url: fallback.testUrl,
    access_policy: { ...policy, allowed_endpoints: fallback.endpoints },
  });
  if (res.status !== 201 && res.status !== 200) {
    fail(`${name} (Custom API): HTTP ${res.status} ${res.text.slice(0, 200)}`);
    return false;
  }
  return true;
}

interface KeySpec {
  provider: string;
  title: string;
  why: string;
  where: string;
  cost: string;
  keep?: keyof typeof secrets;
  /** Checked on this Mac before the key goes to Sprites; a failure explains itself and re-asks. */
  check?: (key: string) => Promise<KeyCheck>;
  fallback?: CustomApiFallback;
}

const KEY_TRIES = 3;

/** Asks for a key, checking it when the spec can; '' means the owner skipped. */
/**
 * A key the owner saved on this Mac themselves (~/.rusuban/secrets/<provider>.key, mode 600) can
 * be used instead of pasting it at the prompt. Read here, sent only to the connector API.
 */
async function savedKey(provider: string): Promise<string> {
  const file = join(homedir(), '.rusuban', 'secrets', `${provider}.key`);
  if (!existsSync(file)) return '';
  const key = (await readFile(file, 'utf8')).trim();
  if (!key) return '';
  return (await confirm(`Use the ${provider} key saved in ~/.rusuban/secrets/${provider}.key?`))
    ? key
    : '';
}

async function askKey(spec: KeySpec, question: string): Promise<string> {
  let prompt = question;
  const saved = await savedKey(spec.provider);
  for (let attempt = 1; attempt <= KEY_TRIES; attempt++) {
    const key = attempt === 1 && saved ? saved : await askHidden(prompt);
    if (!key || !spec.check) return key;
    const verdict = await spec.check(key);
    if (verdict.ok) {
      ok(`${spec.title} key checked`);
      return key;
    }
    fail(`${spec.title} key: ${verdict.reason}`);
    prompt = 'Paste a different key, or press Enter to skip:';
  }
  info(`skipped ${spec.title} after ${KEY_TRIES} tries; re-run setup any time to add it`);
  return '';
}

/** The brain can run on any of these; one key is enough. Shared by agent and workshop. */
const BRAIN_CHOICES: KeySpec[] = [
  {
    provider: 'ollama',
    title: 'Ollama Cloud',
    why: 'open models with strong tool use (glm-5.3 by default)',
    where: 'https://ollama.com/settings/keys',
    cost: 'paid: Pro $20/month includes $60 of usage, or buy usage credits',
  },
  {
    provider: 'gemini',
    title: 'Google Gemini',
    why: "Google's models through AI Studio",
    where: 'https://aistudio.google.com/apikey',
    cost: 'free tier with daily limits',
  },
  {
    provider: 'anthropic',
    title: 'Anthropic (Claude)',
    why: 'Claude models; this needs an API key, a Claude.ai subscription does not count',
    where: 'https://platform.claude.com/settings/keys',
    cost: 'paid per use',
  },
  {
    provider: 'openai',
    title: 'OpenAI',
    why: 'GPT models; this needs an API key, a ChatGPT subscription does not count',
    where: 'https://platform.openai.com/api-keys',
    cost: 'paid per use',
  },
];

/** Everything else. Each is optional: Enter skips it and the matching feature waits. */
const OTHER_KEYS: KeySpec[] = [
  {
    provider: 'typesafe',
    title: 'TypeSafe (Jev)',
    why: 'decides which emails and items need you, and how urgent they are',
    where: 'https://console.typesafe.ai/keys',
    cost: 'fractions of a cent per item',
  },
  {
    provider: 'pinecone',
    title: 'Pinecone',
    why: "Rusuban's memory (what it learns, kept separate per account)",
    where: 'https://app.pinecone.io → API Keys',
    cost: 'free (Starter plan)',
    keep: 'pinecone',
  },
  {
    provider: 'composio',
    title: 'Composio',
    why: 'reads and sends your Gmail, Calendar and Drive (you sign in to Google later)',
    where:
      'https://dashboard.composio.dev → switch to Platform (not "For You") → your project → Settings → API Keys → the default key (starts with ak_)',
    cost: 'free up to 10,000 actions a month',
    keep: 'composio',
    check: checkComposioKey,
    fallback: {
      baseUrl: 'https://backend.composio.dev',
      header: 'x-api-key',
      testUrl: 'https://backend.composio.dev/api/v3.1/tools?toolkit_slug=gmail&limit=1',
      endpoints: ['/api/v3.1/tools*', '/api/v3.1/toolkits*'],
    },
  },
  {
    provider: 'agentmail',
    title: 'AgentMail',
    why: "Rusuban's own email address (forward things to it; anyone can write to it, and replies wait for you)",
    where: 'https://console.agentmail.to → API Keys',
    cost: 'free (3 inboxes)',
  },
  {
    provider: 'elevenlabs',
    title: 'ElevenLabs',
    why: 'phone calls to businesses with your Twilio number',
    where:
      'https://elevenlabs.io/app/developers/api-keys (allow only "ElevenAgents", set a credit limit)',
    cost: 'free plan has 15 call minutes',
  },
  {
    provider: 'browserbase',
    title: 'Browserbase',
    why: 'a real browser for errands, with a live view you can take over',
    where: 'https://www.browserbase.com → Settings → API Keys',
    cost: 'free plan has 1 browser hour (upgrade at the errands stage)',
  },
  {
    provider: 'firecrawl',
    title: 'Firecrawl',
    why: 'reads web pages for watchers and errands',
    where: 'https://www.firecrawl.dev/app/api-keys',
    cost: 'your existing plan',
  },
  {
    provider: 'exa',
    title: 'Exa',
    why: 'web search',
    where: 'https://dashboard.exa.ai/api-keys',
    cost: 'free starter credits',
  },
];

function describe(spec: KeySpec): void {
  console.log(`\n  ${bold(spec.title)} ${dim(`— ${spec.why}`)}`);
  info(`Get the key: ${spec.where}`);
  info(`Cost: ${spec.cost}`);
}

async function createFromSpec(
  spec: KeySpec,
  conns: Connection[],
  policy: Record<string, unknown>,
  whoFor: string,
): Promise<boolean> {
  const orphan = unassigned(conns, spec.provider);
  if (orphan && (await confirm(`You already have a ${spec.title} connector. Use it?`))) {
    const done = await setPolicy(orphan.id, policy);
    if (done) ok(`${spec.title} connected for ${whoFor}`);
    if (spec.keep && !secrets[spec.keep]) {
      const again = await askKey(
        spec,
        'Paste the same key once more (used on this Mac for setup):',
      );
      if (again) secrets[spec.keep] = again;
    }
    return done;
  }
  const key = await askKey(spec, 'Paste the key and press Enter:');
  if (!key) {
    info(`skipped ${spec.title}; re-run setup any time to add it`);
    return false;
  }
  if (spec.keep) secrets[spec.keep] = key;
  if (await createApiKeyConnector(spec.provider, key, policy, Boolean(spec.fallback))) {
    ok(`${spec.title} connected for ${whoFor}`);
    return true;
  }
  if (!spec.fallback) return false;
  // The key passed our own check, so the refusal came from Fly's built-in connector test, which
  // refuses every Composio key (probe 2026-11-25). Same key, general-purpose connector.
  info(
    `Your key is fine. Fly's built-in ${spec.title} connector refuses every key (a bug on Fly's side),`,
  );
  info(
    `so setup saves this same key in Fly's general-purpose connector instead. Nothing else to paste.`,
  );
  if (
    (await confirm('Save it that way? Press Enter for yes')) &&
    (await createCustomApiConnector(spec.provider, key, spec.fallback, policy))
  ) {
    ok(`${spec.title} connected for ${whoFor}`);
    return true;
  }
  return false;
}

/** Whether a later step still needs this key on the Mac (so an already-connected key is not re-asked). */
function setupNeeds(keep: keyof typeof secrets, state: State): boolean {
  if (keep === 'pinecone')
    return !(state.pineconeIndexes?.document && state.pineconeIndexes?.legacy);
  return COMPOSIO_TOOLKITS.some((t) => !state.composioAccounts?.[t]);
}

function explainKeys(): void {
  console.log(
    [
      '',
      `  ${bold('How this step works')}`,
      '  Each service gives you an API key: a long secret code from its website. Rusuban uses it',
      '  to act for you. Paste the key and press Enter. Nothing shows while you paste; that is',
      '  normal. The key goes straight into Sprites (Fly) and never onto this Mac or into a chat.',
      '  Press Enter on an empty line to skip a service. Re-run setup any time to add it.',
      '  Never paste keys into a chat with me, Codex or anyone else.',
    ].join('\n'),
  );
}

/** `--replace=<provider>`: swap the stored key of an existing connector (key rotation). */
const REPLACE = process.argv
  .find((a) => a.startsWith('--replace='))
  ?.slice('--replace='.length)
  .toLowerCase();

async function replaceKey(spec: KeySpec, conn: Connection): Promise<void> {
  if (conn.provider !== 'custom_api') {
    warn(
      `${spec.title}: Sprites has no documented key update for this connector type; change it on the connectors page of the Sprites dashboard`,
    );
    return;
  }
  describe(spec);
  const key = await askKey(spec, 'Paste the NEW key and press Enter:');
  if (!key) {
    info(`kept the old ${spec.title} key`);
    return;
  }
  if (spec.keep) secrets[spec.keep] = key;
  const res = await spritesApi(
    'PUT',
    `/v1/oauth/connections/custom_api/${encodeURIComponent(conn.id)}`,
    { access_token: key },
  );
  if (res.status < 300) ok(`${spec.title} key replaced; you can now delete the old one`);
  else fail(`${spec.title} key replace: HTTP ${res.status} ${res.text.slice(0, 200)}`);
}

async function apiKeyConnectors(state: State): Promise<void> {
  explainKeys();
  let conns = await listConnections();

  // The brain: one AI service, shared by the agent and the workshop (both Sprites are named rusuban-*).
  const brainPolicy = { name_prefix: SHARED_PREFIX };
  // The brain chosen before stays the brain (Ollama added beside it is not a new brain).
  const connectedBrains = BRAIN_CHOICES.filter((b) =>
    forLabel(conns, b.provider, NAMES.agentLabel),
  );
  const existingBrain =
    connectedBrains.find((b) => b.provider === state.brainProvider) ??
    connectedBrains.find((b) => b.provider !== 'ollama') ??
    connectedBrains[0];
  if (existingBrain) {
    state.brainProvider = existingBrain.provider;
    ok(`brain: ${existingBrain.title} already connected`);
  } else {
    console.log(
      `\n  ${bold('The brain')} ${dim('— the AI that reads, decides and drafts. You need one.')}`,
    );
    BRAIN_CHOICES.forEach((b, i) => {
      console.log(`    ${bold(String(i + 1))}. ${b.title} ${dim(`— ${b.cost}`)}`);
    });
    const pick = await ask(
      `Which one do you have a key for? Type 1-${BRAIN_CHOICES.length}, or Enter to skip:`,
    );
    const choice = BRAIN_CHOICES[Number(pick) - 1];
    if (choice) {
      describe(choice);
      if (await createFromSpec(choice, conns, brainPolicy, 'the agent and the workshop')) {
        state.brainProvider = choice.provider;
      }
      conns = await listConnections();
    } else {
      warn(
        'no brain yet: the agent can run and connect accounts, but cannot think until you add one',
      );
    }
  }

  // Ollama beside another brain: it writes the notes with open models once the agent has measured
  // it against the brain's own fast model (measure-writers). Shared like the brain (rusuban-*).
  const ollama = BRAIN_CHOICES.find((b) => b.provider === 'ollama');
  if (ollama && state.brainProvider && state.brainProvider !== 'ollama') {
    const existing = forLabel(conns, 'ollama', NAMES.agentLabel);
    if (existing && REPLACE === 'ollama') await replaceKey(ollama, existing);
    else if (existing) ok('Ollama (writes notes with open models) already connected');
    else {
      console.log(
        `\n  ${bold('Ollama')} ${dim('— optional: writes notes with open models beside your brain')}`,
      );
      describe(ollama);
      if (await createFromSpec(ollama, conns, brainPolicy, 'the agent, the workshop and Cloud'))
        conns = await listConnections();
    }
  }

  for (const spec of OTHER_KEYS) {
    const existing = forLabel(conns, spec.provider, NAMES.agentLabel);
    if (existing && REPLACE === spec.provider) {
      await replaceKey(spec, existing);
      continue;
    }
    if (existing) {
      ok(`${spec.title} already connected`);
      if (spec.keep && !secrets[spec.keep] && setupNeeds(spec.keep, state)) {
        const again = await askKey(
          spec,
          `${spec.title} key once more (a later step uses it on this Mac):`,
        );
        if (again) secrets[spec.keep] = again;
      }
      continue;
    }
    noteSeparate(conns, spec.provider, spec.title);
    describe(spec);
    await createFromSpec(spec, conns, { sprite_labels: [NAMES.agentLabel] }, 'the agent');
    conns = await listConnections();
  }
}

const OAUTH_CONNECTORS: {
  provider: string;
  what: string;
  scopes?: string;
  endpoints?: string[];
}[] = [
  {
    provider: 'github',
    what: 'GitHub (code tasks and PRs)',
    scopes: 'repo,read:org',
    endpoints: ['/user*', '/repos/*'],
  },
  { provider: 'box', what: 'Box (case files, evidence, ledger)' },
  {
    provider: 'slack',
    what: 'Slack (mentions in your brief)',
    // Sprites' default Slack scope list is empty (Slack answers "No scopes requested"), so the
    // connector's documented user scopes are asked for explicitly; search:read finds mentions
    // and DMs for the brief.
    scopes: 'search:read,channels:read,channels:history,users:read,team:read,chat:write',
  },
];

async function oauthConnectors(): Promise<void> {
  for (const spec of OAUTH_CONNECTORS) {
    const before = await listConnections();
    const policy = {
      sprite_labels: [NAMES.agentLabel],
      ...(spec.endpoints ? { allowed_endpoints: spec.endpoints } : {}),
    };
    if (forLabel(before, spec.provider, NAMES.agentLabel)) {
      ok(`${spec.provider} already connected`);
      continue;
    }
    const orphan = unassigned(before, spec.provider);
    if (orphan) {
      // A consent finished earlier but its policy was never set: fix the policy, no new consent.
      if (await setPolicy(orphan.id, policy))
        ok(`${spec.provider} connector assigned to the agent`);
      continue;
    }
    noteSeparate(before, spec.provider, spec.what);
    if (!(await confirm(`Connect ${spec.what} now?`))) {
      info(`skipped ${spec.provider}`);
      continue;
    }
    const query = spec.scopes ? `?scopes=${encodeURIComponent(spec.scopes)}` : '';
    const auth = await spritesApi<{ authorize_url?: string }>(
      'GET',
      `/v1/oauth/${spec.provider}/authorize${query}`,
    );
    const url = auth.body?.authorize_url;
    if (!url) {
      fail(
        `${spec.provider}: HTTP ${auth.status} ${auth.text.slice(0, 200)} (connect it in the Sprites dashboard instead)`,
      );
      continue;
    }
    info(`opening ${spec.provider} consent in your browser…`);
    info(url);
    openUrl(url);
    const knownIds = new Set(before.filter((c) => c.provider === spec.provider).map((c) => c.id));
    let created: Connection | undefined;
    const deadline = Date.now() + 5 * 60_000;
    while (!created && Date.now() < deadline) {
      await sleep(3_000);
      created = (await listConnections()).find(
        (c) => c.provider === spec.provider && !knownIds.has(c.id),
      );
    }
    if (!created) {
      warn(`${spec.provider}: no new connection seen after 5 minutes; re-run this step later`);
      continue;
    }
    if (await setPolicy(created.id, policy))
      ok(`${spec.provider} connected and limited to the agent`);
  }
}

function specOf(provider: string): KeySpec {
  const spec = OTHER_KEYS.find((s) => s.provider === provider);
  if (!spec) throw new Error(`no key spec for ${provider}`);
  return spec;
}

async function composioAccounts(state: State, root: string): Promise<void> {
  if (!setupNeeds('composio', state)) {
    ok('Gmail, Calendar and Drive already linked');
    return;
  }
  if (!secrets.composio) {
    const spec = specOf('composio');
    info(`Get the key: ${spec.where}`);
    const key = await askKey(spec, 'Composio API key (to link Gmail, Calendar and Drive):');
    if (!key) {
      info('skipped Google accounts');
      return;
    }
    secrets.composio = key;
  }
  const accounts: Record<string, string> = { ...(state.composioAccounts ?? {}) };
  for (const toolkit of COMPOSIO_TOOLKITS) {
    const id = await connectComposioToolkit(secrets.composio, toolkit, siteInfo(root).site);
    if (id) accounts[toolkit] = id;
  }
  state.composioAccounts = accounts;
}

async function pineconeIndexes(state: State): Promise<void> {
  if (!setupNeeds('pinecone', state)) {
    ok('memory indexes already created');
    return;
  }
  if (!secrets.pinecone) {
    const key = await askHidden('Pinecone API key (to create the memory indexes):');
    if (!key) {
      info('skipped Pinecone indexes');
      return;
    }
    secrets.pinecone = key;
  }
  state.pineconeIndexes = await ensurePineconeIndexes(secrets.pinecone);
}

async function elevenlabsSetup(): Promise<void> {
  info('Calls use your Twilio number through ElevenLabs. Two things only you can do:');
  info('1. ElevenLabs → Agents → Phone Numbers → Import from Twilio (number, SID, auth token).');
  info(
    '2. Twilio Console → Voice → Settings → Geo permissions: enable each country you will call.',
  );
  if (await confirm('Open the ElevenLabs phone numbers page now?', false)) {
    openUrl('https://elevenlabs.io/app/agents/phone-numbers');
  }
}

async function pushFiles(
  files: string[],
  remoteDir: string,
  target: string = NAMES.agent,
): Promise<boolean> {
  const mk = await sprite(['exec', '-s', target, '--', 'mkdir', '-p', remoteDir]);
  if (mk.code !== 0) {
    fail(`mkdir ${remoteDir}: ${mk.stderr.trim() || mk.stdout.trim()}`);
    return false;
  }
  // With one source file the CLI treats the destination as a file path, even with a trailing
  // slash, so a single file gets its full remote path; several files go into the directory.
  const [only] = files;
  const dest = files.length === 1 && only ? `${remoteDir}/${basename(only)}` : `${remoteDir}/`;
  const res = await sprite(['file', 'push', '-p', ...files, `${target}:${dest}`]);
  if (res.code !== 0) fail(`push to ${remoteDir}: ${res.stderr.trim() || res.stdout.trim()}`);
  return res.code === 0;
}

/** Verify-only secrets for the agent (QStash signing keys), loaded after agent.env. */
const SECRETS_ENV = `${REMOTE_ROOT}/secrets.env`;
/**
 * The workshop's address and the request-signing secret it shares with the agent.
 * The same path on both Sprites: the agent's copy holds the URL and secret, the workshop's its
 * service settings and the secret.
 */
const WORKSHOP_ENV = `${REMOTE_ROOT}/workshop.env`;
/** Upstash tokens belong to a region; the default host first, then the regional ones. */
const QSTASH_URLS = [
  'https://qstash.upstash.io',
  'https://qstash-us-east-1.upstash.io',
  'https://qstash-eu-central-1.upstash.io',
];
/** One schedule per install: a second install must not overwrite the first one's. */
const TICK_SCHEDULE_ID = DEFAULT_INSTALL ? 'rusuban-tick' : `${NAMES.agent}-tick`;

async function restartAgentService(): Promise<void> {
  // `restart` streams logs; `timeout` ends the stream on the Sprite (exit 124) after the restart ran.
  const res = await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--',
    'timeout',
    '20',
    'sprite-env',
    'services',
    'restart',
    SPRITE.serviceName,
  ]);
  if (res.code === 0 || res.code === TIMEOUT_EXIT) ok('agent restarted to load the keys');
  else warn(`agent restart: ${res.stderr.trim() || res.stdout.trim()} (deploy again to load them)`);
}

/**
 * The 5-minute wake-up: one QStash schedule, retries 0. The token stays in this
 * process; only the signing keys (which can check signatures, not send) go to the Sprite.
 */
async function qstashTick(state: State, alone: boolean): Promise<void> {
  if (!state.agentUrl) {
    fail('agent URL unknown — run the sprites step first');
    return;
  }
  const hasSecrets = await sprite(['exec', '-s', NAMES.agent, '--', 'test', '-s', SECRETS_ENV]);
  if (state.qstash?.scheduleId && hasSecrets.code === 0) {
    ok('5-minute wake-up already set (Upstash QStash)');
    return;
  }
  info(
    'Rusuban wakes itself every 5 minutes with Upstash QStash: 288 calls a day of the free 1,000.',
  );
  info(
    'Get the token: https://console.upstash.com/qstash → copy QSTASH_TOKEN (free Upstash account)',
  );
  const token = await askHidden('QStash token:');
  if (!token) {
    info('skipped the wake-up; the agent still works whenever you open the app');
    return;
  }

  let base: string | undefined;
  let keys: { current?: string; next?: string } | undefined;
  for (const url of QSTASH_URLS) {
    try {
      const res = await fetch(`${url}/v2/keys`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        base = url;
        keys = (await res.json()) as { current?: string; next?: string };
        break;
      }
    } catch {
      // try the next region
    }
  }
  if (!base || !keys?.current || !keys.next) {
    fail('Upstash did not accept this token (copy QSTASH_TOKEN, not a signing key)');
    return;
  }

  const tmp = join(tmpdir(), `rusuban-${randomBytes(6).toString('hex')}.env`);
  await writeFile(
    tmp,
    `QSTASH_CURRENT_SIGNING_KEY=${keys.current}\nQSTASH_NEXT_SIGNING_KEY=${keys.next}\n`,
    { mode: 0o600 },
  );
  try {
    const pushed = await sprite(['file', 'push', tmp, `${NAMES.agent}:${SECRETS_ENV}`]);
    if (pushed.code !== 0) {
      fail(`signing keys: ${pushed.stderr.trim()}`);
      return;
    }
  } finally {
    await rm(tmp, { force: true });
  }
  await sprite(['exec', '-s', NAMES.agent, '--', 'chmod', '600', SECRETS_ENV]);
  ok('signing keys stored on the agent Sprite (they can check signatures, not send)');

  const client = new QStashClient({ token, baseUrl: base });
  const { scheduleId } = await client.schedules.create({
    scheduleId: TICK_SCHEDULE_ID,
    destination: `${state.agentUrl}/hooks/tick`,
    cron: TICK.cron,
    retries: TICK.retries,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"tick":true}',
  });
  state.qstash = { scheduleId, url: base };
  ok(`wake-up scheduled every 5 minutes (${scheduleId})`);
  if (alone) await restartAgentService();
}

/**
 * The web app origins the agent allows: local Expo web, any saved ones, and the hosted app. They
 * are kept in the state, so a later deploy without the release's site.json keeps them.
 */
function webOrigins(state: State, root: string): string[] {
  const app = siteInfo(root).app;
  const origins = [
    ...new Set([
      ...(state.webOrigins ?? ['http://localhost:8081']),
      ...(app ? [originOf(app)] : []),
    ]),
  ];
  state.webOrigins = origins;
  return origins;
}

async function deployAgent(state: State, root: string): Promise<void> {
  const dist = join(root, 'apps/agent/dist');
  if (!existsSync(join(dist, 'server.mjs'))) {
    fail('apps/agent/dist/server.mjs missing — run `pnpm --filter @rusuban/agent build` first');
    return;
  }
  if (!state.agentUrl) {
    fail('agent URL unknown — run the sprites step first');
    return;
  }
  const remote = `${REMOTE_ROOT}/agent`;
  if (
    !(await pushFiles(
      [
        join(dist, 'server.mjs'),
        join(dist, 'server.mjs.map'),
        join(dist, 'package.json'),
        join(dist, 'package-lock.json'),
      ],
      remote,
    ))
  )
    return;
  // Migrations ship beside the bundle; `-r` puts the folder at exactly this path.
  const migrations = await sprite([
    'file',
    'push',
    '-r',
    '-s',
    NAMES.agent,
    join(dist, 'drizzle'),
    `${remote}/drizzle`,
  ]);
  if (migrations.code !== 0) {
    fail(`push migrations: ${migrations.stderr.trim() || migrations.stdout.trim()}`);
    return;
  }
  ok('agent bundle and database migrations pushed');

  const install = await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--dir',
    remote,
    '--',
    'npm',
    'ci',
    '--omit=dev',
    '--no-audit',
    '--no-fund',
  ]);
  if (install.code === 0) ok('runtime dependencies installed on the Sprite (Linux builds)');
  else {
    fail(`npm ci: ${install.stderr.trim().slice(-400)}`);
    return;
  }

  // A build stamp, not a stage name: it names the checkpoint and shows in Activity on boot.
  const version = `v${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
  const envText = [
    `PORT=${SPRITE.httpPort}`,
    'NODE_ENV=production',
    `DATA_DIR=${REMOTE_ROOT}/data`,
    `PUBLIC_URL=${state.agentUrl}`,
    `RUSUBAN_VERSION=${version}`,
    `BRAIN_PROVIDER=${state.brainProvider ?? ''}`,
    // Origins allowed by CORS: local Expo web, plus the hosted web app this release names.
    `WEB_ORIGINS=${webOrigins(state, root).join(',')}`,
    // Composio ids are not secrets; the Sprite can't list accounts itself (tool routes only).
    `COMPOSIO_USER_ID=${COMPOSIO_USER_ID}`,
    `COMPOSIO_ACCOUNTS=${Object.entries(state.composioAccounts ?? {})
      .filter(([, v]) => ID_PATTERN.test(v))
      .map(([k, v]) => `${k}=${v}`)
      .join(',')}`,
    `OWNER_TIMEZONE=${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
  ].join('\n');
  const tmp = join(tmpdir(), `rusuban-${randomBytes(6).toString('hex')}.env`);
  await writeFile(tmp, `${envText}\n`, { mode: 0o600 });
  try {
    const envDir = REMOTE_ROOT;
    const res = await sprite(['file', 'push', tmp, `${NAMES.agent}:${envDir}/agent.env`]);
    if (res.code !== 0) {
      fail(`env file: ${res.stderr.trim()}`);
      return;
    }
  } finally {
    await rm(tmp, { force: true });
  }
  ok('agent.env written');

  // Recreated on every deploy so its arguments always match this installer: agent.env, then the
  // optional secrets.env (QStash signing keys, written by the qstash step).
  await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--',
    'sprite-env',
    'services',
    'delete',
    SPRITE.serviceName,
  ]);
  const created = await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--',
    'sprite-env',
    'services',
    'create',
    SPRITE.serviceName,
    '--cmd',
    'node',
    '--args',
    `--env-file=${REMOTE_ROOT}/agent.env,--env-file-if-exists=${SECRETS_ENV},--env-file-if-exists=${WORKSHOP_ENV},--env-file-if-exists=${REMOTE_ROOT}/hub.env,${remote}/server.mjs`,
    '--dir',
    remote,
    '--http-port',
    String(SPRITE.httpPort),
    '--no-stream',
  ]);
  if (created.code === 0) ok('service registered on port 8080 (starts on demand after every wake)');
  else {
    fail(`service create: ${created.stderr.trim() || created.stdout.trim()}`);
    return;
  }

  const cp = await sprite([
    'checkpoint',
    'create',
    '--comment',
    `deploy ${version}`,
    '-s',
    NAMES.agent,
  ]);
  if (cp.code === 0) ok(`checkpoint "deploy ${version}"`);
  else warn(`checkpoint: ${cp.stderr.trim()}`);

  info('calling /health on the public URL (this wakes the Sprite)…');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${state.agentUrl}/health`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        ok(`/health → ${await res.text()}`);
        return;
      }
      warn(`/health → HTTP ${res.status}`);
    } catch (err) {
      warn(`/health → ${String(err)}`);
    }
    await sleep(3_000);
  }
  fail(
    '/health did not answer; check `sprite exec -s rusuban-agent -- cat /.sprite/logs/services/agent.log`',
  );
}

/** Writes a private file (mode 600) on a Sprite without the contents touching the process list. */
async function pushPrivate(target: string, path: string, text: string): Promise<boolean> {
  const tmp = join(tmpdir(), `rusuban-${randomBytes(6).toString('hex')}.env`);
  await writeFile(tmp, text, { mode: 0o600 });
  try {
    const res = await sprite(['file', 'push', tmp, `${target}:${path}`]);
    if (res.code !== 0) {
      fail(`write ${path} on ${target}: ${res.stderr.trim()}`);
      return false;
    }
  } finally {
    await rm(tmp, { force: true });
  }
  await sprite(['exec', '-s', target, '--', 'chmod', '600', path]);
  return true;
}

/**
 * Where the workshop may reach: the connector gateway, the npm registry for
 * dependency installs (scripts off), and OpenAI's sign-in and ChatGPT hosts for Codex on a
 * subscription. Nothing else resolves, so code a job runs has nowhere to send anything.
 */
const WORKSHOP_EGRESS = [
  'api.sprites.dev',
  'registry.npmjs.org',
  'auth.openai.com',
  'api.openai.com',
  'chatgpt.com',
  '*.chatgpt.com',
];

/**
 * The workshop: its service, a fresh signing secret on both Sprites, a public URL
 * (every route but /health checks the agent's signature), and the egress allowlist.
 */
async function deployWorkshop(state: State, root: string): Promise<void> {
  const dist = join(root, 'apps/workshop/dist');
  if (!existsSync(join(dist, 'server.mjs'))) {
    fail(
      'apps/workshop/dist/server.mjs missing — run `pnpm --filter @rusuban/workshop build` first',
    );
    return;
  }
  const remote = `${REMOTE_ROOT}/workshop`;
  const target = NAMES.workshop;
  if (
    !(await pushFiles(
      [
        join(dist, 'server.mjs'),
        join(dist, 'server.mjs.map'),
        join(dist, 'package.json'),
        join(dist, 'package-lock.json'),
      ],
      remote,
      target,
    ))
  )
    return;
  const install = await sprite([
    'exec',
    '-s',
    target,
    '--dir',
    remote,
    '--',
    'npm',
    'ci',
    '--omit=dev',
    '--no-audit',
    '--no-fund',
  ]);
  if (install.code !== 0) {
    fail(`npm ci on the workshop: ${install.stderr.trim().slice(-400)}`);
    return;
  }
  ok('workshop bundle pushed and its dependencies installed');

  const pub = await sprite(['url', 'update', '--auth', 'public', '-s', target]);
  if (pub.code !== 0) {
    fail(`making the workshop URL public: ${pub.stderr.trim()}`);
    return;
  }
  const workshopUrl = (await sprite(['url', '-s', target])).stdout.match(
    /https:\/\/\S+\.sprites\.app/,
  )?.[0];
  if (!workshopUrl) {
    fail('could not read the workshop URL');
    return;
  }
  ok(`workshop URL ${workshopUrl} (public; every route but /health needs the agent's signature)`);

  // A fresh secret on every run: both Sprites get it in the same step, so they always match.
  const secret = randomBytes(32).toString('hex');
  const version = `v${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
  const workshopEnv = [
    `PORT=${SPRITE.httpPort}`,
    'NODE_ENV=production',
    `RUSUBAN_VERSION=${version}`,
    `DATA_DIR=${REMOTE_ROOT}/workshop-data`,
    `WORKSHOP_SECRET=${secret}`,
  ].join('\n');
  if (!(await pushPrivate(target, WORKSHOP_ENV, `${workshopEnv}\n`))) return;
  if (
    !(await pushPrivate(
      NAMES.agent,
      WORKSHOP_ENV,
      `WORKSHOP_URL=${workshopUrl}\nWORKSHOP_SECRET=${secret}\n`,
    ))
  )
    return;
  ok('signing secret written to both Sprites (never shown, never saved on this Mac)');

  // The egress limit goes on before the service exists, and setup stops if it can't be set
  // and read back: the workshop never runs a job with an open network.
  const policy = await spritesApi('POST', `/v1/sprites/${target}/policy/network`, {
    rules: WORKSHOP_EGRESS.map((domain) => ({ domain, action: 'allow' })),
  });
  const readBack = await spritesApi<{ rules?: { domain?: string }[] }>(
    'GET',
    `/v1/sprites/${target}/policy/network`,
  );
  const domains = new Set((readBack.body?.rules ?? []).map((r) => r.domain));
  if (
    policy.status >= 300 ||
    domains.size !== WORKSHOP_EGRESS.length ||
    !WORKSHOP_EGRESS.every((d) => domains.has(d))
  ) {
    fail(`the workshop's network limit didn't apply (HTTP ${policy.status}); not starting it`);
    await sprite(['exec', '-s', target, '--', 'sprite-env', 'services', 'delete', 'workshop']);
    return;
  }
  ok(`workshop egress limited to ${WORKSHOP_EGRESS.join(', ')}`);

  await sprite(['exec', '-s', target, '--', 'sprite-env', 'services', 'delete', 'workshop']);
  const created = await sprite([
    'exec',
    '-s',
    target,
    '--',
    'sprite-env',
    'services',
    'create',
    'workshop',
    '--cmd',
    'node',
    '--args',
    `--env-file=${WORKSHOP_ENV},${remote}/server.mjs`,
    '--dir',
    remote,
    '--http-port',
    String(SPRITE.httpPort),
    '--no-stream',
  ]);
  if (created.code !== 0) {
    fail(`workshop service: ${created.stderr.trim() || created.stdout.trim()}`);
    return;
  }
  ok('workshop service registered on port 8080');

  const cp = await sprite([
    'checkpoint',
    'create',
    '--comment',
    `workshop ${version}`,
    '-s',
    target,
  ]);
  if (cp.code === 0) ok(`checkpoint "workshop ${version}"`);
  else warn(`checkpoint: ${cp.stderr.trim()}`);

  // The agent reads workshop.env at start: restart it so it has the new secret.
  await restartAgentService();
  info('calling the workshop /health (this wakes it)…');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${workshopUrl}/health`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        ok(`/health → ${await res.text()}`);
        return;
      }
      warn(`/health → HTTP ${res.status}`);
    } catch (err) {
      warn(`/health → ${String(err)}`);
    }
    await sleep(3_000);
  }
  fail(
    `the workshop did not answer; check \`sprite exec -s ${target} -- cat /.sprite/logs/services/workshop.log\``,
  );
}

async function runProbe(state: State, root: string): Promise<void> {
  const bundle = join(root, 'scripts/dist/probe.mjs');
  if (!existsSync(bundle)) {
    fail('scripts/dist/probe.mjs missing — run `pnpm --filter @rusuban/scripts build` first');
    return;
  }
  if (!state.githubRepo) {
    const repo = await ask(
      'Repo for the read-only GitHub check (owner/name, Enter = your most recent, n = none):',
    );
    if (repo && REPO_PATTERN.test(repo)) state.githubRepo = repo;
    else if (SKIP_ANSWERS.has(repo.toLowerCase())) {
      state.githubRepo = NO_REPO;
      info('no repo: the probe checks only your GitHub sign-in');
    } else if (repo) warn(`"${repo}" is not owner/name; using your most recent repo instead`);
  }
  if (!(await pushFiles([bundle], REMOTE_ROOT))) return;
  const env = [
    `PROBE_COMPOSIO_USER_ID=${COMPOSIO_USER_ID}`,
    ...Object.entries(state.composioAccounts ?? {})
      .filter(([, v]) => ID_PATTERN.test(v))
      .map(([k, v]) => `PROBE_COMPOSIO_${k.toUpperCase()}=${v}`),
    ...(state.pineconeIndexes?.document
      ? [`PROBE_PINECONE_DOC_INDEX=${state.pineconeIndexes.document}`]
      : []),
    ...(state.pineconeIndexes?.legacy
      ? [`PROBE_PINECONE_LEGACY_INDEX=${state.pineconeIndexes.legacy}`]
      : []),
    ...(state.githubRepo && (REPO_PATTERN.test(state.githubRepo) || state.githubRepo === NO_REPO)
      ? [`PROBE_GITHUB_REPO=${state.githubRepo}`]
      : []),
  ];
  info('running the probe inside the agent Sprite (about a minute)…');
  const res = await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--',
    'env',
    ...env,
    'node',
    `${REMOTE_ROOT}/probe.mjs`,
  ]);
  if (!res.stdout.includes('# Day-1 probe results')) {
    fail(`probe did not finish: ${res.stderr.trim().slice(-600)}`);
    return;
  }
  // Next to the state, so they survive a new release (whose folder is replaced on the next run).
  const out = join(homedir(), '.rusuban', 'probe-results.md');
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, res.stdout);
  const summary = res.stdout.match(/\d+ pass · \d+ warn · \d+ fail · \d+ skip/)?.[0] ?? '';
  ok(`probe finished: ${summary}`);
  info(`full results in ${dim(out)}`);
}

// ── Main ────────────────────────────────────────────────────────────────────

/** `--check=<provider>`: test a key and save nothing (no Sprites call, no state change). */
async function checkOnly(provider: string): Promise<void> {
  const spec = OTHER_KEYS.find((s) => s.provider === provider && s.check);
  if (!spec?.check) {
    fail(`no key check for "${provider}" (available: composio)`);
    process.exit(1);
  }
  console.log(`\n${bold(`Check a ${spec.title} key`)} ${dim('(tests only; nothing is saved)')}`);
  const key = await askHidden('Paste the key and press Enter:');
  if (!key) return;
  const verdict = await spec.check(key);
  if (verdict.ok) {
    ok(`${spec.title} key works: it can set up Gmail, Calendar and Drive and run tools`);
    info(`to use it: node apps/installer/dist/install.mjs --step=connectors --replace=${provider}`);
  } else fail(`${spec.title} key: ${verdict.reason}`);
}

/** The first pairing code, made on the agent itself (works once, 10 minutes). */
async function pairFirstDevice(state: State): Promise<void> {
  const res = await sprite([
    'exec',
    '-s',
    NAMES.agent,
    '--',
    'node',
    `--env-file=${REMOTE_ROOT}/agent.env`,
    `--env-file-if-exists=${SECRETS_ENV}`,
    `${REMOTE_ROOT}/agent/server.mjs`,
    'pair',
    '--label',
    'First device',
  ]);
  const code = res.stdout.match(/\b(\d{6})\b/)?.[1];
  if (res.code !== 0 || !code) {
    fail(`could not make a pairing code: ${(res.stderr || res.stdout).trim().slice(0, 200)}`);
    return;
  }
  ok('pairing code ready (works once, for 10 minutes)');
  const app = siteInfo(repoRoot()).app;
  // The code rides in the link's #fragment, so it never reaches a server log.
  const link =
    app && state.agentUrl
      ? `${app.replace(/\/$/, '')}/connect#a=${encodeURIComponent(state.agentUrl)}&c=${code}`
      : null;
  if (link) {
    console.log(`\n    Scan with your phone's camera (or open the link on this computer):\n`);
    const qr = await QRCode.toString(link, {
      type: 'terminal',
      small: true,
      errorCorrectionLevel: 'M',
    });
    console.log(qr.replace(/^/gm, '    '));
    console.log(`    ${bold(link)}\n`);
  }
  console.log(
    `    By hand: agent ${bold(state.agentUrl ?? '(URL unknown)')} · code ${bold(code)}\n`,
  );
}

/**
 * `--uninstall`: removes this install's Sprites (and everything on them), its wake-up schedule,
 * and its label from every connector; connectors no other Sprite uses are deleted only if the
 * owner says so. Asks for the install's name first.
 */
async function uninstall(state: State): Promise<void> {
  console.log(`\n${bold(`Remove ${NAMES.agent}`)}`);
  // Only Sprites this Mac's state says this install set up are ever removed.
  const targets = state.sprites ?? [];
  if (!targets.length) {
    fail(`No record that this Mac set up ${NAMES.agent} (${STATE_FILE}); nothing removed.`);
    return;
  }
  warn(`This deletes ${targets.join(' and ')} with everything on them. It cannot be undone.`);
  if ((await ask(`Type ${NAMES.agent} to go on:`)) !== NAMES.agent) {
    info('nothing removed');
    return;
  }
  if (state.qstash?.scheduleId) {
    const token = await askHidden('QStash token, to delete the wake-up schedule (Enter skips):');
    if (token) await deleteTick(token, state.qstash.scheduleId, state.agentUrl);
  }
  // Connectors whose every label is this install's. Others also need another label (all labels
  // are required), so this install never reached them alone and they stay as they are.
  const mine = new Set([NAMES.agentLabel, NAMES.workshopLabel]);
  const onlyMine = (await listConnections()).filter(
    (c) => labelsOf(c).length > 0 && labelsOf(c).every((l) => mine.has(l)),
  );
  const remove =
    onlyMine.length > 0 &&
    (await confirm(
      `Also delete ${onlyMine.length} connector${onlyMine.length === 1 ? '' : 's'} (and their keys) that only ${NAMES.agent} used?`,
      false,
    ));
  for (const c of onlyMine) {
    if (remove) {
      const r = await spritesApi('DELETE', `/v1/oauth/connections/${encodeURIComponent(c.id)}`);
      if (r.status < 300) ok(`deleted the ${c.provider} connector`);
      else fail(`${c.provider}: HTTP ${r.status}`);
    } else if (await setPolicy(c.id, { ...c.access_policy, sprite_labels: ['rusuban-retired'] })) {
      // Kept keys reach nothing: a later Sprite with this name inherits no access.
      ok(`${c.provider} kept, but no Sprite can use it now`);
    }
  }
  for (const name of targets) {
    const r = await sprite(['destroy', '--force', name]);
    if (r.code === 0) ok(`deleted ${name}`);
    else info(`${name}: ${(r.stderr || r.stdout).trim().slice(0, 160) || 'not found'}`);
  }
  await rm(STATE_FILE, { force: true });
  ok('state removed');
}

/** Deletes the wake-up schedule only while it still points at this install's agent. */
async function deleteTick(token: string, id: string, agentUrl: string | undefined): Promise<void> {
  for (const url of QSTASH_URLS) {
    const path = `${url}/v2/schedules/${encodeURIComponent(id)}`;
    const headers = { authorization: `Bearer ${token}` };
    const look = await fetch(path, { headers, signal: AbortSignal.timeout(15_000) }).catch(
      () => null,
    );
    if (!look?.ok) continue;
    const sched = (await look.json().catch(() => ({}))) as { destination?: string };
    if (!agentUrl || !sched.destination?.startsWith(agentUrl)) {
      warn('the QStash schedule points somewhere else now; left it alone');
      return;
    }
    const del = await fetch(path, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (del?.ok) ok('wake-up schedule deleted');
    else warn('could not delete the QStash schedule; remove it in the Upstash console');
    return;
  }
  warn('the QStash schedule was not found; nothing to delete');
}

async function main(): Promise<void> {
  const check = process.argv.find((a) => a.startsWith('--check='))?.slice('--check='.length);
  if (check) return checkOnly(check);
  if (process.argv.includes('--uninstall')) {
    if (!(await preflight())) process.exit(1);
    return uninstall(await loadState());
  }
  const root = repoRoot();
  const only = process.argv.find((a) => a.startsWith('--step='))?.slice('--step='.length) as
    | StepName
    | undefined;
  if (only && !STEPS.includes(only)) {
    fail(`unknown step "${only}". Steps: ${STEPS.join(', ')}`);
    process.exit(1);
  }
  const run = (name: StepName) => !only || only === name || name === 'preflight';
  const state = await loadState();

  console.log(
    `\n${bold(DEFAULT_INSTALL ? 'Rusuban — owner setup' : `Rusuban — setting up ${NAMES.agent}`)} ${dim('(safe to re-run; Enter skips anything you do not have yet)')}`,
  );
  const total = only ? 2 : STEPS.length;
  let n = 0;

  if (run('preflight')) {
    step(++n, total, 'Sprites CLI and sign-in');
    if (!(await preflight())) process.exit(1);
  }
  if (run('sprites')) {
    step(++n, total, 'Agent and workshop Sprites');
    await ensureSprites(state);
    await saveState(state);
  }
  if (run('connectors')) {
    step(++n, total, 'Your API keys: the brain first, then optional services');
    if (state.sharesMain) ok('same as your main agent: nothing to do');
    else {
      await apiKeyConnectors(state);
    }
    await saveState(state);
  }
  if (run('oauth')) {
    step(++n, total, 'Connectors you approve in the browser');
    if (state.sharesMain) ok('same as your main agent: nothing to do');
    else {
      await oauthConnectors();
    }
  }
  if (run('composio')) {
    step(++n, total, 'Google accounts through Composio');
    if (state.sharesMain) ok('same as your main agent: nothing to do');
    else {
      await composioAccounts(state, root);
    }
    await saveState(state);
  }
  if (run('pinecone')) {
    step(++n, total, 'Memory indexes in Pinecone');
    if (state.sharesMain) ok('same as your main agent: nothing to do');
    else {
      await pineconeIndexes(state);
    }
    await saveState(state);
  }
  if (run('elevenlabs')) {
    step(++n, total, 'Phone calls (ElevenLabs + your Twilio number)');
    if (state.sharesMain) ok('same as your main agent: nothing to do');
    else {
      await elevenlabsSetup();
    }
  }
  if (run('qstash')) {
    step(++n, total, 'Wake-up every 5 minutes (Upstash QStash)');
    await qstashTick(state, only === 'qstash');
    await saveState(state);
  }
  if (run('deploy')) {
    step(++n, total, 'Deploy the agent and check /health');
    await deployAgent(state, root);
    await saveState(state);
  }
  if (run('workshop') && !NO_WORKSHOP) {
    step(++n, total, 'Workshop for code tasks and mini-apps');
    await deployWorkshop(state, root);
    await saveState(state);
  }
  if (run('probe')) {
    step(++n, total, 'Day-1 probe inside the Sprite');
    await runProbe(state, root);
    await saveState(state);
  }
  if (run('pair')) {
    step(++n, total, 'Pair your first device');
    await pairFirstDevice(state);
  }
  const problems = failureCount();
  console.log(
    problems
      ? `\n${bold(`Finished with ${problems} problem${problems === 1 ? '' : 's'}`)} (the ✗ lines above). Fix them and run setup again; it only redoes what is missing.`
      : `\n${bold('Done.')}`,
  );
  console.log(`State (ids only, no secrets) saved to ${dim(STATE_FILE)}\n`);
}

main().catch((err) => {
  fail(String(err));
  process.exit(1);
});
