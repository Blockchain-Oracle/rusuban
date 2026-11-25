import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { WORKSHOP } from '@rusuban/shared';
import type { Paths } from './config.ts';
import { baseEnv, stop, tail, unprivileged } from './proc.ts';

/**
 * The coding agents the workshop can run (PLAN S08, D19). Each one gets a clean home of its own
 * (never the Sprite image's settings), runs unprivileged, and reports what it does as a stream
 * of steps the agent relays to the app.
 *
 * - Codex, signed in with the owner's ChatGPT subscription (device code) or using the OpenAI
 *   connector through the Sprites gateway ("API key"; the key itself never touches this disk).
 *   Commands it runs go through Codex's workspace-write sandbox: only the job folder is writable,
 *   and the network reaches only localhost and the Sprite's egress allowlist.
 * - Claude Code with the Anthropic connector (API key only: Anthropic does not let third-party
 *   apps pass claude.ai sign-ins along). Its tools are an explicit allowlist with `dontAsk`, so
 *   anything else is refused rather than waiting on a prompt.
 */

export type EngineName = 'codex' | 'claude';
export type AuthMode = 'chatgpt' | 'api_key';

export interface Sink {
  message(text: string): void;
  command(
    id: string,
    command: string,
    state: 'running' | 'done',
    exitCode?: number | null,
    output?: string,
  ): void;
  files(changes: { path: string; kind: string }[]): void;
  plan(items: { text: string; done: boolean }[]): void;
  usage(u: { input: number; output: number }): void;
  error(text: string): void;
}

export interface EngineRun {
  done: Promise<{ code: number | null; finalMessage: string | null }>;
  cancel(): void;
}

export interface Gateways {
  openai: string | null;
  anthropic: string | null;
}

/** Placeholder the gateway route needs as an "API key"; the gateway adds the real one. */
const GATEWAY_KEY_ENV = 'RUSUBAN_GATEWAY_KEY';

/** Rewritten before every job, so trust entries Codex adds for old folders never pile up. */
export async function writeCodexConfig(paths: Paths, gw: Gateways): Promise<void> {
  await mkdir(paths.codexHome, { recursive: true, mode: 0o700 });
  const lines = [
    '# Written by the Rusuban workshop before every job (apps/workshop/src/engines.ts).',
    'approval_policy = "never"',
    'sandbox_mode = "workspace-write"',
    '',
    // Network on inside the sandbox, so test suites that open a local server run. What a
    // command can reach outside is the Sprite's egress allowlist (installer step "workshop":
    // the gateway, npm and OpenAI sign-in only); everything else does not resolve.
    '[sandbox_workspace_write]',
    'network_access = true',
    '',
    '[shell_environment_policy]',
    'inherit = "core"',
  ];
  if (gw.openai) {
    lines.push(
      '',
      '[model_providers.sprites]',
      'name = "OpenAI through the Sprites connector"',
      `base_url = "${gw.openai.replace(/\/$/, '')}/v1"`,
      'wire_api = "responses"',
      `env_key = "${GATEWAY_KEY_ENV}"`,
    );
  }
  await writeFile(join(paths.codexHome, 'config.toml'), `${lines.join('\n')}\n`, { mode: 0o600 });
}

function jsonLines(stream: NodeJS.ReadableStream, onLine: (v: Record<string, unknown>) => void) {
  const rl = createInterface({ input: stream });
  rl.on('line', (line) => {
    const t = line.trim();
    if (!t.startsWith('{')) return;
    try {
      onLine(JSON.parse(t) as Record<string, unknown>);
    } catch {
      // a partial or non-JSON line: skip it
    }
  });
}

// ── Codex ──────────────────────────────────────────────────────────────────

export function runCodex(args: {
  paths: Paths;
  dir: string;
  prompt: string;
  auth: AuthMode;
  model: string | null;
  sink: Sink;
}): EngineRun {
  const { paths, dir, prompt, auth, model, sink } = args;
  const codexArgs = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--ephemeral',
    '--ignore-rules',
    '-s',
    'workspace-write',
    '-C',
    dir,
    ...(auth === 'api_key' ? ['-c', 'model_provider="sprites"'] : []),
    ...(model ? ['-m', model] : []),
    '-',
  ];
  const [cmd, argv] = unprivileged('codex', codexArgs);
  const child = spawn(cmd, argv, {
    detached: true,
    cwd: dir,
    env: baseEnv({ CODEX_HOME: paths.codexHome, [GATEWAY_KEY_ENV]: 'sprites-gateway' }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(prompt);

  let finalMessage: string | null = null;
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = tail(stderr + d.toString(), 4_000);
  });
  const rel = (p: unknown) => (typeof p === 'string' ? relative(dir, p) || p : '');

  jsonLines(child.stdout, (ev) => {
    const type = ev.type as string;
    if (type === 'turn.completed') {
      const u = (ev.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
      sink.usage({ input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 });
      return;
    }
    if (type === 'turn.failed' || type === 'error') {
      const err = (ev.error as { message?: string } | undefined)?.message ?? ev.message;
      sink.error(typeof err === 'string' ? err : 'Codex stopped with an error');
      return;
    }
    const item = ev.item as Record<string, unknown> | undefined;
    if (!item) return;
    const id = String(item.id ?? '');
    switch (item.type) {
      case 'agent_message':
        if (type === 'item.completed' && typeof item.text === 'string') {
          finalMessage = item.text;
          sink.message(item.text);
        }
        break;
      case 'command_execution':
        sink.command(
          id,
          String(item.command ?? ''),
          type === 'item.completed' ? 'done' : 'running',
          (item.exit_code as number | null | undefined) ?? null,
          type === 'item.completed'
            ? tail(String(item.aggregated_output ?? ''), WORKSHOP.outputTailChars)
            : undefined,
        );
        break;
      case 'file_change':
        if (type === 'item.completed') {
          const changes = (item.changes ?? []) as { path?: string; kind?: string }[];
          sink.files(changes.map((c) => ({ path: rel(c.path), kind: c.kind ?? 'update' })));
        }
        break;
      case 'todo_list': {
        const items = (item.items ?? []) as { text?: string; completed?: boolean }[];
        sink.plan(items.map((i) => ({ text: i.text ?? '', done: Boolean(i.completed) })));
        break;
      }
      case 'error':
        if (typeof item.message === 'string') sink.error(item.message);
        break;
    }
  });

  const done = new Promise<{ code: number | null; finalMessage: string | null }>((resolve) => {
    child.on('error', (err) => {
      sink.error(`Codex couldn't start: ${String(err)}`);
      resolve({ code: null, finalMessage });
    });
    child.on('close', (code) => {
      if (code !== 0 && stderr.trim()) sink.error(tail(stderr.trim(), 600));
      resolve({ code, finalMessage });
    });
  });
  return { done, cancel: () => stop(child, WORKSHOP.cancelGraceMs) };
}

// ── Claude Code ────────────────────────────────────────────────────────────

const CLAUDE_TOOLS = [
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'TodoWrite',
  'Bash(npm test:*)',
  'Bash(npm run test:*)',
  'Bash(npm run lint:*)',
  'Bash(npm run typecheck:*)',
  'Bash(pnpm test:*)',
  'Bash(pnpm run test:*)',
  'Bash(node --test:*)',
  'Bash(npx tsc:*)',
  'Bash(git diff:*)',
  'Bash(git status:*)',
  'Bash(ls:*)',
];

export function runClaude(args: {
  paths: Paths;
  dir: string;
  /** Claude's config dir for this job, under /tmp (writable inside the sandbox). */
  claudeHome: string;
  prompt: string;
  model: string | null;
  anthropicBase: string;
  sink: Sink;
}): EngineRun {
  const { paths, dir, claudeHome, prompt, model, anthropicBase, sink } = args;
  const claudeArgs = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'dontAsk',
    '--allowedTools',
    CLAUDE_TOOLS.join(','),
    '--disallowedTools',
    'WebFetch,WebSearch',
    '--max-turns',
    '40',
    ...(model ? ['--model', model] : []),
  ];
  // Claude Code has no sandbox of its own here, so the whole process runs inside Codex's:
  // writes only in the job folder and /tmp (its config dir lives in /tmp for the job), the
  // network limited to the Sprite's egress allowlist.
  const [cmd, argv] = unprivileged('codex', [
    'sandbox',
    '-c',
    'sandbox_mode="workspace-write"',
    '-c',
    'sandbox_workspace_write.network_access=true',
    '--',
    'claude',
    ...claudeArgs,
  ]);
  const child = spawn(cmd, argv, {
    detached: true,
    cwd: dir,
    env: baseEnv({
      CODEX_HOME: paths.codexHome,
      CLAUDE_CONFIG_DIR: claudeHome,
      ANTHROPIC_BASE_URL: anthropicBase.replace(/\/$/, ''),
      ANTHROPIC_AUTH_TOKEN: 'sprites-gateway',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(prompt);

  let finalMessage: string | null = null;
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr = tail(stderr + d.toString(), 4_000);
  });
  const commands = new Map<string, string>();

  jsonLines(child.stdout, (ev) => {
    if (ev.type === 'assistant') {
      const content = ((ev.message as { content?: unknown[] })?.content ?? []) as Record<
        string,
        unknown
      >[];
      for (const block of content) {
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          sink.message(block.text);
        } else if (block.type === 'tool_use') {
          const input = (block.input ?? {}) as Record<string, unknown>;
          const id = String(block.id ?? '');
          if (block.name === 'Bash') {
            commands.set(id, String(input.command ?? ''));
            sink.command(id, String(input.command ?? ''), 'running');
          } else if (block.name === 'Edit' || block.name === 'Write') {
            const p = String(input.file_path ?? '');
            sink.files([
              { path: relative(dir, p) || p, kind: block.name === 'Write' ? 'add' : 'update' },
            ]);
          } else if (block.name === 'TodoWrite') {
            const todos = (input.todos ?? []) as { content?: string; status?: string }[];
            sink.plan(
              todos.map((t) => ({ text: t.content ?? '', done: t.status === 'completed' })),
            );
          }
        }
      }
    } else if (ev.type === 'user') {
      const content = ((ev.message as { content?: unknown[] })?.content ?? []) as Record<
        string,
        unknown
      >[];
      for (const block of content) {
        const id = String(block.tool_use_id ?? '');
        const command = commands.get(id);
        if (block.type !== 'tool_result' || command === undefined) continue;
        const text = Array.isArray(block.content)
          ? (block.content as { text?: string }[]).map((c) => c.text ?? '').join('\n')
          : String(block.content ?? '');
        sink.command(
          id,
          command,
          'done',
          block.is_error ? 1 : 0,
          tail(text, WORKSHOP.outputTailChars),
        );
      }
    } else if (ev.type === 'result') {
      const u = (ev.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
      sink.usage({ input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 });
      if (typeof ev.result === 'string') finalMessage = ev.result;
      if (ev.subtype !== 'success') sink.error(`Claude Code stopped: ${String(ev.subtype)}`);
    }
  });

  const done = new Promise<{ code: number | null; finalMessage: string | null }>((resolve) => {
    child.on('error', (err) => {
      sink.error(`Claude Code couldn't start: ${String(err)}`);
      resolve({ code: null, finalMessage });
    });
    child.on('close', (code) => {
      if (code !== 0 && stderr.trim()) sink.error(tail(stderr.trim(), 600));
      resolve({ code, finalMessage });
    });
  });
  return { done, cancel: () => stop(child, WORKSHOP.cancelGraceMs) };
}
