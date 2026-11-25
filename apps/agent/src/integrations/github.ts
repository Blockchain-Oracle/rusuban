import { CODE } from '@rusuban/shared';
import { type GatewayClient, GatewayError } from '@rusuban/sprites';

/**
 * GitHub through the Sprites connector (PLAN S08, D2). Only the agent has it: the workshop gets
 * a repo as a tarball and hands back files, and the pull request is published here after the
 * owner approves it. Checked live 2026-11-25: `/user/repos` lists private repos (scopes
 * `repo, read:org`), and `/repos/{r}/tarball/{ref}` answers 302 to a signed codeload URL that the
 * agent follows directly.
 */

const H = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };

export interface Repo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
  pushedAt: string | null;
  canPush: boolean;
  htmlUrl: string;
}

interface ApiRepo {
  full_name: string;
  private: boolean;
  default_branch: string;
  description: string | null;
  language: string | null;
  pushed_at: string | null;
  html_url: string;
  archived?: boolean;
  permissions?: { push?: boolean };
}

const toRepo = (r: ApiRepo): Repo => ({
  fullName: r.full_name,
  private: r.private,
  defaultBranch: r.default_branch,
  description: r.description,
  language: r.language,
  pushedAt: r.pushed_at,
  canPush: Boolean(r.permissions?.push),
  htmlUrl: r.html_url,
});

export const REPO_NAME = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const path = (repo: string) => {
  if (!REPO_NAME.test(repo)) throw new Error(`Not a repo name: ${repo}`);
  return `/repos/${repo}`;
};

/** Pages read at most when listing repos (100 each). */
const REPO_PAGES = 10;

/**
 * Repos the owner can push to, most recently pushed first (the picker's list). Every page is
 * read, so a repo picked long ago is never dropped on save for falling off the first page.
 */
export async function listRepos(gw: GatewayClient): Promise<Repo[]> {
  const all: ApiRepo[] = [];
  for (let page = 1; page <= REPO_PAGES; page++) {
    const rows = await gw.json<ApiRepo[]>(
      'github',
      `/user/repos?per_page=${CODE.repoListLimit}&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`,
      { headers: H },
    );
    all.push(...rows);
    if (rows.length < CODE.repoListLimit) break;
  }
  return all.filter((r) => !r.archived && r.permissions?.push).map(toRepo);
}

/** A file at an exact commit, or null when it doesn't exist there (the review diff's base). */
export async function baseFile(
  gw: GatewayClient,
  repo: string,
  sha: string,
  filePath: string,
): Promise<Buffer | null> {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  try {
    const res = await gw.fetch('github', `${path(repo)}/contents/${encoded}?ref=${sha}`, {
      headers: { ...H, accept: 'application/vnd.github.raw' },
      timeoutMs: 60_000,
    });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > BASE_FILE_MAX) throw new Error(`${filePath} is too large to review here.`);
    return buf;
  } catch (err) {
    if (err instanceof GatewayError && err.status === 404) return null;
    throw err;
  }
}

const BASE_FILE_MAX = 20 * 1024 * 1024;

export async function getRepo(gw: GatewayClient, repo: string): Promise<Repo> {
  return toRepo(await gw.json<ApiRepo>('github', path(repo), { headers: H }));
}

export async function headCommit(
  gw: GatewayClient,
  repo: string,
  branch: string,
): Promise<{ sha: string; treeSha: string }> {
  const c = await gw.json<{ sha: string; commit: { tree: { sha: string } } }>(
    'github',
    `${path(repo)}/commits/${encodeURIComponent(branch)}`,
    { headers: H },
  );
  return { sha: c.sha, treeSha: c.commit.tree.sha };
}

/** The repo at exactly `sha`, as a .tar.gz, refused past `maxBytes`. */
export async function downloadTarball(
  gw: GatewayClient,
  repo: string,
  sha: string,
  maxBytes: number,
): Promise<Buffer> {
  const res = await gw.fetch('github', `${path(repo)}/tarball/${sha}`, {
    headers: H,
    timeoutMs: 180_000,
  });
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes) {
    await res.body?.cancel();
    throw new Error(`The repo download is larger than ${Math.round(maxBytes / 1e6)} MB.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty repo download.');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`The repo download is larger than ${Math.round(maxBytes / 1e6)} MB.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export interface PrFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  mode: '100644' | '100755' | '120000';
  contentB64: string | null;
}

export interface Published {
  number: number;
  url: string;
  branch: string;
  commitSha: string;
  draft: boolean;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T);
      }
    }),
  );
  return out;
}

const isDraftRefusal = (err: unknown) =>
  err instanceof GatewayError && err.status === 422 && /draft/i.test(err.bodySnippet ?? '');

/**
 * Blobs → tree → commit → branch → pull request (PLAN S08). The first three are content
 * addressed, so a retry only makes the same objects again; the branch and the pull request are
 * created once, never retried. If the pull request is refused, the new branch is deleted again
 * so nothing is left behind.
 */
export async function publishPullRequest(
  gw: GatewayClient,
  a: {
    repo: string;
    baseBranch: string;
    baseSha: string;
    branch: string;
    title: string;
    body: string;
    files: PrFile[];
  },
): Promise<Published> {
  const r = path(a.repo);
  const base = await gw.json<{ tree: { sha: string } }>('github', `${r}/git/commits/${a.baseSha}`, {
    headers: H,
  });
  const entries = await pool(a.files, CODE.blobConcurrency, async (f) => {
    if (f.status === 'deleted')
      return { path: f.path, mode: '100644', type: 'blob', sha: null as string | null };
    const blob = await gw.json<{ sha: string }>('github', `${r}/git/blobs`, {
      method: 'POST',
      headers: H,
      retries: 1,
      body: JSON.stringify({ content: f.contentB64 ?? '', encoding: 'base64' }),
    });
    return { path: f.path, mode: f.mode, type: 'blob', sha: blob.sha as string | null };
  });
  const tree = await gw.json<{ sha: string }>('github', `${r}/git/trees`, {
    method: 'POST',
    headers: H,
    retries: 1,
    body: JSON.stringify({ base_tree: base.tree.sha, tree: entries }),
  });
  const commit = await gw.json<{ sha: string }>('github', `${r}/git/commits`, {
    method: 'POST',
    headers: H,
    retries: 1,
    body: JSON.stringify({ message: a.title, tree: tree.sha, parents: [a.baseSha] }),
  });
  await gw.json('github', `${r}/git/refs`, {
    method: 'POST',
    headers: H,
    retries: 0,
    body: JSON.stringify({ ref: `refs/heads/${a.branch}`, sha: commit.sha }),
  });

  const open = (draft: boolean) =>
    gw.json<{ number: number; html_url: string; draft?: boolean }>('github', `${r}/pulls`, {
      method: 'POST',
      headers: H,
      retries: 0,
      timeoutMs: 60_000,
      body: JSON.stringify({
        title: a.title,
        head: a.branch,
        base: a.baseBranch,
        body: a.body,
        draft,
      }),
    });
  let pr: { number: number; html_url: string; draft?: boolean };
  try {
    try {
      pr = await open(true);
    } catch (err) {
      // Draft pull requests need a paid plan on private repos; a normal one is the next best.
      if (!isDraftRefusal(err)) throw err;
      pr = await open(false);
    }
  } catch (err) {
    // Only a definite refusal (4xx) means no pull request exists: then the new branch goes.
    // A timeout or a 5xx may have created it, so the branch stays for the owner to check
    // (Codex S08 #8).
    if (
      err instanceof GatewayError &&
      err.status !== undefined &&
      err.status >= 400 &&
      err.status < 500
    ) {
      await deleteBranch(gw, a.repo, a.branch).catch(() => {});
    }
    throw err;
  }
  return {
    number: pr.number,
    url: pr.html_url,
    branch: a.branch,
    commitSha: commit.sha,
    draft: Boolean(pr.draft),
  };
}

export async function deleteBranch(gw: GatewayClient, repo: string, branch: string): Promise<void> {
  try {
    await gw.fetch('github', `${path(repo)}/git/refs/heads/${branch}`, {
      method: 'DELETE',
      headers: H,
      retries: 0,
    });
  } catch (err) {
    if (err instanceof GatewayError && (err.status === 404 || err.status === 422)) return;
    throw err;
  }
}

/** Close PR (the undo): closes it and deletes its branch. */
export async function closePullRequest(
  gw: GatewayClient,
  repo: string,
  number: number,
  branch: string,
): Promise<void> {
  await gw.json('github', `${path(repo)}/pulls/${number}`, {
    method: 'PATCH',
    headers: H,
    retries: 0,
    body: JSON.stringify({ state: 'closed' }),
  });
  await deleteBranch(gw, repo, branch);
}

export async function pullState(
  gw: GatewayClient,
  repo: string,
  number: number,
): Promise<{ state: 'open' | 'closed'; merged: boolean }> {
  const pr = await gw.json<{ state: 'open' | 'closed'; merged?: boolean }>(
    'github',
    `${path(repo)}/pulls/${number}`,
    { headers: H },
  );
  return { state: pr.state, merged: Boolean(pr.merged) };
}
