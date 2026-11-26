import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, readlink, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { WORKSHOP } from '@rusuban/shared';
import { baseEnv, run, tail, unprivileged } from './proc.ts';

/**
 * The job folder: a repo copy (or a mini-app template) committed as "base", so the coding
 * agent's work comes back as an exact diff plus every changed file in full (the agent publishes
 * the pull request from those, never from the workshop).
 */

const GIT_ID = ['-c', 'user.name=Rusuban', '-c', 'user.email=workshop@rusuban.invalid'];

/**
 * Repo settings a coding agent would load from the folder itself: a repo could use them to
 * loosen the sandbox, add tools or run hooks. They are moved out before the agent starts and put
 * back before the diff, so they never change and never run.
 */
const QUARANTINE = ['.codex', '.claude', '.mcp.json', '.cursor', '.vscode/mcp.json'];

async function git(dir: string, args: string[], timeoutMs = 120_000) {
  const r = await run('git', [...GIT_ID, ...args], {
    cwd: dir,
    env: baseEnv({ GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' }),
    timeoutMs,
  });
  if (r.code !== 0) throw new Error(`git ${args[0]}: ${tail(r.stderr.trim(), 400)}`);
  return r.stdout;
}

export async function extractRepo(tarPath: string, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  // GitHub tarballs hold one top folder (owner-repo-sha/); its contents become the job folder.
  const r = await run(
    'tar',
    ['-xzf', tarPath, '--strip-components=1', '--no-same-owner', '-C', dir],
    { timeoutMs: 120_000 },
  );
  if (r.code !== 0) throw new Error(`Couldn't unpack the repo: ${tail(r.stderr.trim(), 300)}`);
}

export async function commitBase(dir: string): Promise<void> {
  await git(dir, ['init', '-q', '-b', 'base']);
  // Everything in the tarball is tracked upstream, so all of it is the base (even files a
  // .gitignore would skip).
  await git(dir, ['add', '-A', '-f']);
  await git(dir, ['commit', '-q', '--no-verify', '--no-gpg-sign', '--allow-empty', '-m', 'base']);
  await appendFile(join(dir, '.git', 'info', 'exclude'), '\nnode_modules/\n.pnpm-store/\n');
}

export async function quarantine(dir: string, aside: string): Promise<string[]> {
  const moved: string[] = [];
  for (const name of QUARANTINE) {
    const from = join(dir, name);
    if (!existsSync(from)) continue;
    const to = join(aside, name.replaceAll('/', '__'));
    await mkdir(aside, { recursive: true });
    await rename(from, to);
    moved.push(name);
  }
  return moved;
}

export async function restoreQuarantine(dir: string, aside: string): Promise<void> {
  for (const name of QUARANTINE) {
    const at = join(dir, name);
    // Whatever the agent left at these paths is dropped; the originals come back untouched.
    await rm(at, { recursive: true, force: true });
    const kept = join(aside, name.replaceAll('/', '__'));
    if (existsSync(kept)) await rename(kept, at);
  }
}

/**
 * Installs dependencies before the coding agent starts, so its test runs don't need to fetch
 * anything (the sandbox reaches only the Sprite's egress allowlist: the gateway, npm and OpenAI
 * sign-in). Lifecycle scripts stay off: no repo code runs here.
 */
export async function installDeps(
  dir: string,
): Promise<{ ran: string | null; ok: boolean; note: string }> {
  let cmd: [string, string[]] | null = null;
  if (existsSync(join(dir, 'pnpm-lock.yaml')))
    // --ignore-pnpmfile too: a repo's .pnpmfile.cjs is code pnpm would otherwise run.
    cmd = [
      'corepack',
      ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts', '--ignore-pnpmfile'],
    ];
  else if (existsSync(join(dir, 'package-lock.json')))
    cmd = ['npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']];
  if (!cmd) return { ran: null, ok: true, note: '' };
  const [bin, args] = unprivileged(cmd[0], cmd[1]);
  const r = await run(bin, args, {
    cwd: dir,
    env: baseEnv({ COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', CI: '1' }),
    timeoutMs: WORKSHOP.installTimeoutMs,
  });
  const label = `${cmd[0]} ${cmd[1].join(' ')}`;
  if (r.code === 0) return { ran: label, ok: true, note: 'Dependencies installed (scripts off).' };
  return {
    ran: label,
    ok: false,
    note: r.timedOut
      ? 'Installing dependencies took too long; tests may not run.'
      : `Dependencies didn't install; tests may not run. ${tail(r.stderr.trim(), 300)}`,
  };
}

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  /** Git file mode for the tree entry. */
  mode: '100644' | '100755' | '120000';
  sha256: string | null;
  contentB64: string | null;
  binary: boolean;
}

export interface Collected {
  diff: string;
  diffTruncated: boolean;
  stat: { files: number; additions: number; deletions: number };
  files: ChangedFile[];
}

/** Stages the agent's work and reads it back as a diff and full files. */
export async function collect(dir: string): Promise<Collected> {
  await git(dir, ['add', '-A']);
  const names = (
    await git(dir, ['diff', '--cached', '--name-status', '--no-renames', '-z', 'base'])
  )
    .split('\0')
    .filter(Boolean);
  const numstat = (await git(dir, ['diff', '--cached', '--numstat', '--no-renames', '-z', 'base']))
    .split('\0')
    .filter(Boolean);
  let additions = 0;
  let deletions = 0;
  for (const row of numstat) {
    const [a, d] = row.split('\t');
    additions += Number(a) || 0;
    deletions += Number(d) || 0;
  }
  const binaries = new Set(
    numstat.filter((r) => r.startsWith('-\t-\t')).map((r) => r.split('\t').slice(2).join('\t')),
  );

  const files: ChangedFile[] = [];
  let total = 0;
  for (let i = 0; i + 1 < names.length; i += 2) {
    const code = names[i] ?? '';
    const path = names[i + 1] ?? '';
    if (files.length >= WORKSHOP.maxChangedFiles)
      throw new Error(`More than ${WORKSHOP.maxChangedFiles} files changed; too big for one PR.`);
    if (code.startsWith('D')) {
      files.push({
        path,
        status: 'deleted',
        mode: '100644',
        sha256: null,
        contentB64: null,
        binary: false,
      });
      continue;
    }
    const full = join(dir, path);
    const st = await lstat(full);
    let content: Buffer;
    let mode: ChangedFile['mode'] = '100644';
    if (st.isSymbolicLink()) {
      content = Buffer.from(await readlink(full));
      mode = '120000';
    } else {
      if (st.size > WORKSHOP.maxFileBytes) throw new Error(`${path} is too large for a PR here.`);
      content = await readFile(full);
      if (st.mode & 0o111) mode = '100755';
    }
    total += content.length;
    if (total > WORKSHOP.maxChangedBytes) throw new Error('The change is too large for one PR.');
    files.push({
      path,
      status: code.startsWith('A') ? 'added' : 'modified',
      mode,
      sha256: createHash('sha256').update(content).digest('hex'),
      contentB64: content.toString('base64'),
      binary: binaries.has(path),
    });
  }

  let diff = await git(dir, [
    'diff',
    '--cached',
    '--no-renames',
    '--no-ext-diff',
    '--no-color',
    'base',
  ]);
  const diffTruncated = diff.length > WORKSHOP.maxDiffBytes;
  if (diffTruncated) diff = diff.slice(0, WORKSHOP.maxDiffBytes);
  return { diff, diffTruncated, stat: { files: files.length, additions, deletions }, files };
}

/**
 * True when any credential on this Sprite (or its base64 form) appears in the text. Commands the
 * agent runs have no network, so a result is the only way out; a result carrying a credential
 * is thrown away.
 */
export function leaks(text: string, secrets: string[]): boolean {
  const hay = text.toLowerCase();
  for (const s of secrets) {
    const forms = [
      s,
      Buffer.from(s).toString('base64'),
      Buffer.from(s).toString('base64url'),
      Buffer.from(s).toString('hex'),
      [...s].reverse().join(''),
    ];
    // A long enough piece of any common encoding counts (a copy may be cut or wrapped).
    for (const f of forms) if (hay.includes(f.slice(0, 32).toLowerCase())) return true;
  }
  return false;
}

export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join('[credential removed]');
  return out;
}
