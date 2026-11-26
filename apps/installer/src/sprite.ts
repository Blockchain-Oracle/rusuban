import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/**
 * Thin wrapper over the `sprite` CLI. API calls go through `sprite api <path> -- <curl opts>`,
 * which authenticates with the login the visitor already made; we never read or store that token.
 */

const pexec = promisify(execFile);

export interface CmdResult {
  code: number;
  stdout: string;
  stderr: string;
}

export async function sprite(args: string[], opts: { input?: string } = {}): Promise<CmdResult> {
  if (opts.input !== undefined) {
    return new Promise((resolve) => {
      const child = spawn('sprite', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d;
      });
      child.stderr.on('data', (d) => {
        stderr += d;
      });
      child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
      child.stdin.end(opts.input);
    });
  }
  // Commands that read no input run with --no-stdin: Sprites then reconnects them after a
  // network blip instead of failing (it disables reconnection when stdin is forwarded).
  const argv =
    args[0] === 'exec' && !args.includes('--stdin') && !args.includes('--no-stdin')
      ? ['exec', '--no-stdin', ...args.slice(1)]
      : args;
  try {
    const { stdout, stderr } = await pexec('sprite', argv, { maxBuffer: 32 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? e.message,
    };
  }
}

/** Runs a command interactively (inherits the terminal), e.g. `sprite login`. */
export function spriteInteractive(args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('sprite', args, { stdio: 'inherit' });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

export async function hasSpriteCli(): Promise<boolean> {
  try {
    await pexec('sprite', ['--help']);
    return true;
  } catch {
    return false;
  }
}

export interface ApiResult<T = unknown> {
  status: number;
  body: T | undefined;
  text: string;
}

const STATUS_MARK = '__RUSUBAN_HTTP_STATUS__:';

/** Temp files holding request bodies; removed on every exit path, including Ctrl+C. */
const pendingTempFiles = new Set<string>();
function cleanupTempFiles(): void {
  for (const path of pendingTempFiles) {
    try {
      rmSync(path, { force: true });
    } catch {
      // best effort
    }
  }
  pendingTempFiles.clear();
}
process.on('exit', cleanupTempFiles);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    cleanupTempFiles();
    process.exit(130);
  });
}

/**
 * Calls the Sprites REST API through `sprite api`. A JSON body is written to a private temp
 * file (mode 600) and removed right after, so secrets never appear in the process list.
 */
export async function spritesApi<T = unknown>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  const curl = ['-sS', '-X', method, '-w', `\n${STATUS_MARK}%{http_code}`];
  let tmp: string | undefined;
  if (body !== undefined) {
    tmp = join(tmpdir(), `rusuban-${randomBytes(8).toString('hex')}.json`);
    pendingTempFiles.add(tmp);
    await writeFile(tmp, JSON.stringify(body), { mode: 0o600 });
    curl.push('-H', 'content-type: application/json', '--data-binary', `@${tmp}`);
  }
  try {
    const res = await sprite(['api', path, '--', ...curl]);
    const out = res.stdout;
    const idx = out.lastIndexOf(STATUS_MARK);
    const text = idx >= 0 ? out.slice(0, idx).trim() : out.trim();
    const status = idx >= 0 ? Number(out.slice(idx + STATUS_MARK.length).trim()) : 0;
    let parsed: T | undefined;
    try {
      parsed = text ? (JSON.parse(text) as T) : undefined;
    } catch {
      parsed = undefined;
    }
    return { status, body: parsed, text: text || res.stderr.trim() };
  } finally {
    if (tmp) {
      await rm(tmp, { force: true });
      pendingTempFiles.delete(tmp);
    }
  }
}
