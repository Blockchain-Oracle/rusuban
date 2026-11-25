import { createHash, randomBytes } from 'node:crypto';
import { APPROVAL } from '@rusuban/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';
import { appVersions, codeFiles, codeTasks, miniApps, shareLinks } from '../db/schema.ts';
import { closePullRequest, publishPullRequest, REPO_NAME } from '../integrations/github.ts';
import type { ActionKind, ExecContext } from './kinds.ts';
import { NotRunError } from './not-run.ts';

/**
 * S08 actions (PLAN C9, C10, §2.8.7, §2.8.9): opening a pull request, publishing a mini-app and
 * sharing one. All three always ask. The pull request card is bound to a hash of every changed
 * file, so what opens is exactly the diff the owner reviewed.
 */

export const PICKED_REPOS = 'code.repos';

export function pickedRepos(db: Db): string[] {
  return getSetting<string[]>(db, PICKED_REPOS) ?? [];
}

export function repoPicked(db: Db, repo: string): boolean {
  const want = repo.toLowerCase();
  return pickedRepos(db).some((r) => r.toLowerCase() === want);
}

/** One hash over every changed file's path, change, mode and content hash. */
export function filesHash(
  rows: { path: string; status: string; mode: string; sha256: string | null }[],
): string {
  const canon = [...rows]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((r) => `${r.status}\t${r.mode}\t${r.sha256 ?? '-'}\t${r.path}`)
    .join('\n');
  return createHash('sha256').update(canon).digest('hex');
}

function needDb(ctx: ExecContext): Db {
  if (!ctx.db) throw new NotRunError('internal: no database for this action');
  return ctx.db;
}

// ── Pull request ───────────────────────────────────────────────────────────

type PrArgs = {
  taskId: string;
  repo: string;
  baseBranch: string;
  baseSha: string;
  branch: string;
  title: string;
  body: string;
  files: number;
  additions: number;
  deletions: number;
  filesHash: string;
  checks: string;
  warnings: string | null;
};

export const codePrKind: ActionKind<PrArgs> = {
  kind: 'code.pr',
  title: 'Open a pull request',
  schema: z.object({
    taskId: z.string().min(1).max(100),
    repo: z.string().regex(REPO_NAME),
    baseBranch: z.string().min(1).max(250),
    baseSha: z.string().regex(/^[a-f0-9]{40}$/),
    branch: z
      .string()
      .min(1)
      .max(250)
      .regex(/^[\w./-]+$/),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().max(20_000),
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    filesHash: z.string().regex(/^[a-f0-9]{64}$/),
    checks: z.string().max(300),
    warnings: z.string().max(500).nullable(),
  }),
  floor: () => 'Code changes always ask: you see the diff first.',
  target: (a) => a.repo,
  render: (a) => ({ ...a }),
  fields: (a) => [
    { label: 'Repo', value: a.repo },
    { label: 'Into', value: `${a.baseBranch} (at ${a.baseSha.slice(0, 7)})` },
    { label: 'Branch', value: a.branch },
    { label: 'Title', value: a.title },
    {
      label: 'Changes',
      value: `${a.files} file${a.files === 1 ? '' : 's'}, +${a.additions} −${a.deletions}`,
    },
    { label: 'Checks', value: a.checks },
    ...(a.warnings ? [{ label: 'Heads up', value: a.warnings }] : []),
    { label: 'Description', value: a.body },
  ],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  async revalidate(p, ctx) {
    const db = needDb(ctx);
    const task = db
      .select()
      .from(codeTasks)
      .where(eq(codeTasks.id, String(p.taskId)))
      .get();
    if (!task) return 'the code task is gone';
    if (task.status !== 'ready') return `the code task is ${task.status.replace('_', ' ')}`;
    if (!repoPicked(db, String(p.repo))) return 'the repo is no longer one you picked';
    const rows = db.select().from(codeFiles).where(eq(codeFiles.taskId, task.id)).all();
    if (filesHash(rows) !== p.filesHash) return 'the changes are not the ones on the card';
    return null;
  },
  async execute(p, ctx) {
    const db = needDb(ctx);
    const rows = db
      .select()
      .from(codeFiles)
      .where(eq(codeFiles.taskId, String(p.taskId)))
      .all();
    const pr = await publishPullRequest(ctx.gw, {
      repo: String(p.repo),
      baseBranch: String(p.baseBranch),
      baseSha: String(p.baseSha),
      branch: String(p.branch),
      title: String(p.title),
      body: String(p.body),
      files: rows.map((r) => ({
        path: r.path,
        status: r.status,
        mode: r.mode,
        contentB64: r.content ? r.content.toString('base64') : null,
      })),
    });
    return {
      result: {
        number: pr.number,
        url: pr.url,
        branch: pr.branch,
        draft: pr.draft,
        commitSha: pr.commitSha,
      },
      externalRef: pr.url,
      undo: { repo: p.repo, number: pr.number, branch: pr.branch },
    };
  },
  async compensate(undo, ctx) {
    await closePullRequest(ctx.gw, String(undo.repo), Number(undo.number), String(undo.branch));
    return { closed: true };
  },
};

// ── Publish a mini-app ─────────────────────────────────────────────────────

type PublishArgs = {
  appId: string;
  title: string;
  scopes: string[];
  scopeText: string;
  htmlHash: string;
  version: number;
  kb: number;
};

export const appPublishKind: ActionKind<PublishArgs> = {
  kind: 'app.publish',
  title: 'Publish a mini-app',
  schema: z.object({
    appId: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(120),
    scopes: z.array(z.string().max(40)).max(10),
    scopeText: z.string().max(1_000),
    htmlHash: z.string().regex(/^[a-f0-9]{64}$/),
    version: z.number().int().positive(),
    kb: z.number().nonnegative(),
  }),
  floor: () => 'Publishing a mini-app always asks.',
  target: (a) => a.appId,
  render: (a) => ({ ...a }),
  fields: (a) => [
    { label: 'Mini-app', value: a.title },
    { label: 'It can see', value: a.scopeText || 'No data' },
    { label: 'Runs', value: 'In a sandbox in your app: no network, read-only data' },
    { label: 'Version', value: `v${a.version} · ${a.kb} KB` },
  ],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  async revalidate(p, ctx) {
    const db = needDb(ctx);
    const app = db
      .select()
      .from(miniApps)
      .where(eq(miniApps.id, String(p.appId)))
      .get();
    if (!app) return 'the mini-app is gone';
    if (app.draftHash !== p.htmlHash) return 'the page changed after the card';
    return null;
  },
  async execute(p, ctx) {
    const db = needDb(ctx);
    const now = Date.now();
    const app = db
      .select()
      .from(miniApps)
      .where(eq(miniApps.id, String(p.appId)))
      .get();
    if (!app?.draftHtml) throw new NotRunError('the page is gone');
    const scopes = p.scopes as string[];
    const taken = db
      .select({ id: appVersions.id })
      .from(appVersions)
      .where(and(eq(appVersions.appId, app.id), eq(appVersions.version, Number(p.version))))
      .get();
    // Another publish took this number first: nothing is changed (Codex S08 #14).
    if (taken) throw new NotRunError(`a different v${p.version} was published; ask again`);
    db.transaction((tx) => {
      tx.insert(appVersions)
        .values({
          appId: app.id,
          version: Number(p.version),
          html: app.draftHtml as string,
          htmlHash: String(p.htmlHash),
          scopes,
          approvalId: null,
          publishedAt: now,
        })
        .run();
      tx.update(miniApps)
        .set({
          status: 'published',
          publishedVersion: Number(p.version),
          publishedHtml: app.draftHtml,
          publishedHash: String(p.htmlHash),
          publishedScopes: scopes,
          publishedAt: now,
          updatedAt: now,
        })
        .where(eq(miniApps.id, app.id))
        .run();
    });
    return {
      result: { appId: app.id, version: p.version },
      undo: { appId: app.id, version: p.version },
    };
  },
  async compensate(undo, ctx) {
    const db = needDb(ctx);
    const app = db
      .select()
      .from(miniApps)
      .where(eq(miniApps.id, String(undo.appId)))
      .get();
    if (!app || app.publishedVersion !== Number(undo.version)) return { unpublished: false };
    // The undone version leaves the history; the newest one left goes live again, or the app
    // goes off the list when none is left (Codex S08 #14).
    db.delete(appVersions)
      .where(and(eq(appVersions.appId, app.id), eq(appVersions.version, Number(undo.version))))
      .run();
    const prev = db
      .select()
      .from(appVersions)
      .where(eq(appVersions.appId, app.id))
      .all()
      .sort((a, b) => b.id - a.id)[0];
    db.update(miniApps)
      .set(
        prev
          ? {
              publishedVersion: prev.version,
              publishedHtml: prev.html,
              publishedHash: prev.htmlHash,
              publishedScopes: prev.scopes,
              updatedAt: Date.now(),
            }
          : {
              status: 'review',
              publishedVersion: null,
              publishedHtml: null,
              publishedHash: null,
              publishedScopes: null,
              publishedAt: null,
              updatedAt: Date.now(),
            },
      )
      .where(eq(miniApps.id, app.id))
      .run();
    db.update(shareLinks)
      .set({ status: 'revoked', revokedAt: Date.now() })
      .where(and(eq(shareLinks.appId, app.id), eq(shareLinks.version, Number(undo.version))))
      .run();
    return { unpublished: true, restored: prev?.version ?? null };
  },
};

// ── Share a mini-app ───────────────────────────────────────────────────────

type ShareArgs = {
  appId: string;
  shareId: string;
  title: string;
  version: number;
  scopeText: string;
  counts: string;
  snapshotHash: string;
};

export const appShareKind: ActionKind<ShareArgs> = {
  kind: 'app.share',
  title: 'Share a mini-app by link',
  schema: z.object({
    appId: z.string().min(1).max(100),
    shareId: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(120),
    version: z.number().int().positive(),
    scopeText: z.string().max(1_000),
    counts: z.string().max(300),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  floor: () => 'Making anything public always asks.',
  target: (a) => a.appId,
  render: (a) => ({ ...a }),
  fields: (a) => [
    { label: 'Mini-app', value: `${a.title} (v${a.version})` },
    { label: 'Shares', value: a.scopeText || 'No data' },
    { label: 'Data', value: a.counts ? `${a.counts}, as of now (it won't update)` : 'None' },
    { label: 'Who', value: 'Anyone with the link, read-only, no sign-in' },
  ],
  volatile: ['shareId'],
  freeText: false,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  async revalidate(p, ctx) {
    const db = needDb(ctx);
    const link = db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.id, String(p.shareId)))
      .get();
    if (link?.status !== 'pending') return 'the share link is gone';
    if (link.snapshotHash !== p.snapshotHash) return 'the data changed after the card';
    const app = db
      .select()
      .from(miniApps)
      .where(eq(miniApps.id, String(p.appId)))
      .get();
    if (app?.publishedVersion !== Number(p.version)) return 'a different version is published now';
    return null;
  },
  async execute(p, ctx) {
    const db = needDb(ctx);
    const token = randomBytes(18).toString('base64url');
    const row = db
      .update(shareLinks)
      .set({ status: 'active', token })
      .where(and(eq(shareLinks.id, String(p.shareId)), eq(shareLinks.status, 'pending')))
      .returning()
      .get();
    if (!row) throw new NotRunError('the share link is gone');
    const url = `${ctx.config.PUBLIC_URL ?? ''}/s/${token}`;
    return { result: { url, shareId: row.id }, externalRef: url, undo: { shareId: row.id } };
  },
  async compensate(undo, ctx) {
    const db = needDb(ctx);
    db.update(shareLinks)
      .set({ status: 'revoked', revokedAt: Date.now() })
      .where(eq(shareLinks.id, String(undo.shareId)))
      .run();
    return { revoked: true };
  },
};
