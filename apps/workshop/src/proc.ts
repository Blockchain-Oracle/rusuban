import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

/**
 * Child processes on the workshop. Sprite processes carry Linux capabilities, and Codex's
 * bubblewrap sandbox refuses to start when it inherits them ("Unexpected capabilities but not
 * setuid"). Everything that runs repo code or a coding agent therefore starts through `setpriv`
 * with every capability dropped, which lets bubblewrap use an unprivileged user namespace
 * (checked on the workshop, 2026-11-25: writes outside the folder and all network are refused).
 */

const SETPRIV = '/usr/bin/setpriv';

export function unprivileged(cmd: string, args: string[]): [string, string[]] {
  if (!existsSync(SETPRIV)) return [cmd, args];
  return [
    SETPRIV,
    ['--inh-caps=-all', '--ambient-caps=-all', '--bounding-set=-all', '--', cmd, ...args],
  ];
}

/** A minimal environment: no secrets from this process ever reach a child. */
export function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TERM', 'TZ', 'USER', 'SHELL'];
  const env: Record<string, string> = {};
  for (const k of keep) {
    const v = process.env[k];
    if (v) env[k] = v;
  }
  return { ...env, NO_COLOR: '1', ...extra };
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs a command to completion with a time limit; output is capped so a noisy one can't grow memory. */
export function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: Record<string, string>; timeoutMs?: number; input?: string } = {},
): Promise<RunResult> {
  const cap = 512 * 1024;
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? baseEnv(),
      stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < cap) stdout += d.toString();
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < cap) stderr += d.toString();
    });
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          stop(child);
        }, opts.timeoutMs)
      : null;
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ code: null, stdout, stderr: `${stderr}${String(err)}`, timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

/** Ctrl+C first (a clean end for coding agents), then a hard stop if it is still running. */
export function stop(child: ChildProcess, graceMs = 10_000): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGINT');
  const t = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, graceMs);
  t.unref();
}

const ESC = String.fromCharCode(27);
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, 'g');

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

export function tail(text: string, chars: number): string {
  return text.length > chars ? `…${text.slice(-chars)}` : text;
}
