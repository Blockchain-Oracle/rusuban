import { createHash, randomUUID } from 'node:crypto';
import { WORKSHOP } from '@rusuban/shared';
import { acquireLease, type GatewayClient } from '@rusuban/sprites';
import { and, desc, eq, ne } from 'drizzle-orm';
import { gate } from '../../approvals/gate.ts';
import { gateDeps } from '../../approvals/gate-deps.ts';
import { actionKind } from '../../approvals/kinds.ts';
import { onReplaced, onSettled } from '../../approvals/settled.ts';
import { propose, withdrawApproval } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { sendPush } from '../../core/push.ts';
import type { Db } from '../../db/client.ts';
import { appVersions, miniApps, shareLinks } from '../../db/schema.ts';
import {
  forgetJob,
  jobResult,
  startJob,
  WorkshopError,
  workshopConfigured,
} from '../../integrations/workshop.ts';
import { engineChoice, followUntilEnd } from '../code/code.ts';
import { agentStep, applyEvent } from '../code/steps.ts';
import { reportJob } from '../notes/notes.ts';
import { countsText, isDataset, schemaFor, scopeText, snapshot } from './data.ts';

/**
 * Mini-apps: "make me a dashboard of …" is built in the workshop as
 * one HTML file, reviewed in the app, and goes live only through a publish card. A share link is
 * its own card and carries a frozen snapshot of exactly the data it shows.
 */

export type MiniApp = typeof miniApps.$inferSelect;
export type ShareLink = typeof shareLinks.$inferSelect;

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export function getApp(db: Db, id: string): MiniApp | undefined {
  return db.select().from(miniApps).where(eq(miniApps.id, id)).get();
}

export function listApps(db: Db): MiniApp[] {
  return db
    .select()
    .from(miniApps)
    .where(ne(miniApps.status, 'archived'))
    .orderBy(desc(miniApps.updatedAt))
    .all();
}

/** The app as lists see it: no page bodies. */
export function publicApp(a: MiniApp) {
  const { draftHtml: _d, publishedHtml: _p, ...rest } = a;
  return rest;
}

export function updateApp(db: Db, id: string, set: Partial<typeof miniApps.$inferInsert>) {
  const row = db
    .update(miniApps)
    .set({ ...set, updatedAt: clock.now() })
    .where(eq(miniApps.id, id))
    .returning()
    .get();
  if (row) appendEvent(db, GLOBAL_STREAM, 'mini_app', publicApp(row));
  return row;
}

export interface NewApp {
  title: string;
  want: string;
  scopes: string[];
  conversationId?: string | null;
  /** A revision of an existing app: rebuild from its current page. */
  appId?: string | null;
  /** A fixed id for a new app (from the run and tool call), so a replayed call finds it. */
  newId?: string;
}

export function createApp(
  db: Db,
  config: Config,
  input: NewApp,
): { ok: true; app: MiniApp } | { ok: false; error: string } {
  if (!workshopConfigured(config))
    return { ok: false, error: 'The workshop is not set up yet (installer step "workshop").' };
  const scopes = [...new Set(input.scopes)].filter(isDataset);
  if (!scopes.length)
    return { ok: false, error: 'Pick at least one kind of data for the live page.' };
  const choice = engineChoice(db);
  if (input.appId) {
    const app = getApp(db, input.appId);
    if (!app) return { ok: false, error: 'No such live page.' };
    if (app.status === 'building') return { ok: false, error: 'It is already being built.' };
    // The page is about to change: a publish card for the old build must never be approved.
    if (app.approvalId) withdrawApproval(db, app.approvalId, 'A new build replaces this page.');
    const row = updateApp(db, app.id, {
      want: input.want,
      scopes,
      status: 'building',
      error: null,
      lastSeq: 0,
      jobId: newJobId(app.id),
      steps: agentStep([], 'status', 'Queued for the workshop', clock.now()),
    });
    return row ? { ok: true, app: row } : { ok: false, error: 'No such live page.' };
  }
  if (input.newId) {
    const same = getApp(db, input.newId);
    if (same) return { ok: true, app: same };
  }
  const appId = input.newId ?? `app-${randomUUID()}`;
  const row = db
    .insert(miniApps)
    .values({
      id: appId,
      jobId: newJobId(appId),
      title: input.title.trim().slice(0, 120),
      want: input.want.trim(),
      scopes,
      status: 'building',
      engine: choice.engine,
      auth: choice.auth,
      conversationId: input.conversationId ?? null,
      steps: agentStep([], 'status', 'Queued for the workshop', clock.now()),
    })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'mini_app', publicApp(row));
  recordActivity(db, {
    kind: 'app.build',
    title: `Building live page "${row.title}"`,
    startedBy: 'you',
    jobId: row.id,
  });
  return { ok: true, app: row };
}

const BUSY_WAIT_MS = 20_000;
const BUSY_GIVE_UP_MS = 30 * 60_000;

/** Each build is its own workshop job; the app row keeps the id of the latest one. */
const newJobId = (appId: string) => `${appId}-${clock.now().toString(36)}`;

export async function buildApp(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  id: string,
  log: (m: string) => void,
): Promise<void> {
  const lease = await acquireLease('mini-app', log);
  try {
    const app = getApp(db, id);
    if (!app?.jobId || app.status !== 'building') return;
    const jobId = app.jobId;
    const { schema, sample } = schemaFor(app.scopes);
    const firstTry = clock.now();
    if (app.lastSeq === 0) {
      for (;;) {
        try {
          await startJob(config, {
            id: jobId,
            kind: 'app',
            engine: app.engine,
            auth: app.auth,
            label: app.title,
            task: app.want,
            model: null,
            upload: null,
            schema,
            sample,
            baseHtml: app.publishedHtml ?? app.draftHtml ?? null,
          });
          break;
        } catch (err) {
          if (err instanceof WorkshopError && /already exists/.test(err.message)) break;
          if (!(err instanceof WorkshopError && err.status === 409)) throw err;
          if (clock.now() - firstTry > BUSY_GIVE_UP_MS)
            throw new Error('The workshop stayed busy for 30 minutes.');
          const cur = getApp(db, id);
          if (cur)
            updateApp(db, id, {
              steps: agentStep(cur.steps, 'status', 'The workshop is busy; waiting', clock.now()),
            });
          await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
        }
      }
    }
    await followUntilEnd(
      config,
      jobId,
      () => getApp(db, id)?.lastSeq ?? 0,
      (e) => {
        const cur = getApp(db, id);
        if (cur)
          updateApp(db, id, {
            steps: applyEvent(cur.steps, e),
            lastSeq: Math.max(cur.lastSeq, e.seq, 1),
          });
      },
      clock.now() + WORKSHOP.jobTimeoutMs + 10 * 60_000,
    );
    const r = await jobResult(config, jobId);
    const page = r?.files.find((f) => f.path === 'index.html' && f.contentB64);
    if (r?.status !== 'done' || !page?.contentB64) {
      updateApp(db, id, {
        status: app.publishedVersion ? 'published' : 'failed',
        error:
          r?.error ??
          (r?.status === 'cancelled' ? 'Stopped.' : "The builder didn't produce a page."),
      });
      if (r) await forgetJob(config, jobId).catch(() => {});
      if (r?.status !== 'cancelled') reportBuildFailed(db, app, id);
      return;
    }
    const html = Buffer.from(page.contentB64, 'base64').toString('utf8');
    const cur = getApp(db, id);
    updateApp(db, id, {
      status: 'review',
      draftHtml: html,
      draftHash: hash(html),
      summary: r.summary,
      error: null,
      // A published app stays live on its old version until the new one is approved.
      ...(cur?.publishedVersion ? { status: 'published' as const } : {}),
    });
    // Stored here first; only then does the workshop drop its copy.
    await forgetJob(config, jobId).catch(() => {});
    await proposePublish(db, config, gw, id);
    reportJob(db, {
      kind: 'app',
      title: app.title,
      text: `I built "${app.title}". Preview it with your data, then publish when it looks right.`,
      href: `/mini-app/${id}`,
      tone: 'good',
      conversationId: app.conversationId,
    });
    if (config.PUBLIC_URL)
      await sendPush(
        db,
        {
          title: `Live page ready: ${app.title}`,
          body: 'Preview it and publish',
          url: `/mini-app/${id}`,
        },
        { publicUrl: config.PUBLIC_URL },
      ).catch(() => undefined);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateApp(db, id, { status: 'failed', error: message.slice(0, 500) });
    log(`[apps] ${id}: ${message}`);
    const app = getApp(db, id);
    if (app) reportBuildFailed(db, app, id);
  } finally {
    await lease.release();
  }
}

/** A build that didn't produce a page: said in the thread (the page shows why). */
function reportBuildFailed(
  db: Db,
  app: { title: string; conversationId: string | null; publishedVersion: number | null },
  id: string,
): void {
  reportJob(db, {
    kind: 'app',
    title: app.title,
    text: app.publishedVersion
      ? `I couldn't build the change to "${app.title}". The published version stays as it was.`
      : `I couldn't build "${app.title}". Open it to see why and try again.`,
    href: `/mini-app/${id}`,
    tone: 'bad',
    conversationId: app.conversationId,
  });
}

/** The owner's words behind a build: the latest change they asked for, else the request. */
function basisFor(want: string): string {
  const change = want.split('\n\nChange: ').at(-1) ?? want;
  const text = change === want ? `Live page: ${want}` : `Change: ${change}`;
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** Versions only ever go up: the next is one past every version this app ever had. */
export function nextVersion(db: Db, appId: string): number {
  const rows = db
    .select({ v: appVersions.version })
    .from(appVersions)
    .where(eq(appVersions.appId, appId))
    .all();
  return rows.reduce((m, r) => Math.max(m, r.v), 0) + 1;
}

export async function proposePublish(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  id: string,
  /** When the owner asked for this card themselves; 0 for the one a build raises. */
  ownerMessageAt = 0,
): Promise<string | null> {
  const app = getApp(db, id);
  if (!app?.draftHtml || !app.draftHash || !gw) return null;
  if (app.publishedHash === app.draftHash) return null;
  const args = {
    appId: app.id,
    title: app.title,
    scopes: app.scopes,
    scopeText: scopeText(app.scopes),
    htmlHash: app.draftHash,
    version: nextVersion(db, app.id),
    kb: Math.round(Buffer.byteLength(app.draftHtml) / 102.4) / 10,
  };
  const spec = actionKind('app.publish');
  const verdict = await gate(
    { spec, args, conversationId: app.conversationId, ownerText: null, untrustedSeen: true },
    gateDeps(db, gw, config),
  );
  const res = propose(db, config, {
    runId: null,
    toolCallId: null,
    conversationId: app.conversationId,
    jobId: app.id,
    kind: 'app.publish',
    args,
    basis: basisFor(app.want),
    ownerMessageAt,
    gate: verdict,
  });
  if (res.status === 'pending_approval' || res.status === 'auto_approved') {
    updateApp(db, id, { approvalId: res.approval.id });
    return res.approval.id;
  }
  return null;
}

/** A share card with a frozen snapshot of exactly what the link will show. */
export async function proposeShare(
  db: Db,
  config: Config,
  gw: GatewayClient,
  id: string,
): Promise<{ approvalId: string } | { error: string }> {
  const app = getApp(db, id);
  if (!app?.publishedVersion || !app.publishedScopes)
    return { error: 'Publish the live page first.' };
  if (!config.PUBLIC_URL) return { error: "The agent's public URL is unknown." };
  const snap = snapshot(db, app.publishedScopes);
  const snapshotHash = hash(JSON.stringify(snap));
  const shareId = `sh-${randomUUID()}`;
  db.insert(shareLinks)
    .values({
      id: shareId,
      appId: app.id,
      version: app.publishedVersion,
      snapshot: snap,
      snapshotHash,
    })
    .run();
  const args = {
    appId: app.id,
    shareId,
    title: app.title,
    version: app.publishedVersion,
    scopeText: scopeText(app.publishedScopes),
    counts: countsText(snap),
    snapshotHash,
  };
  const spec = actionKind('app.share');
  const verdict = await gate(
    { spec, args, conversationId: app.conversationId, ownerText: null, untrustedSeen: false },
    gateDeps(db, gw, config),
  );
  const res = propose(db, config, {
    runId: null,
    toolCallId: null,
    conversationId: app.conversationId,
    jobId: app.id,
    kind: 'app.share',
    args,
    basis: 'You asked for a share link.',
    ownerMessageAt: clock.now(),
    gate: verdict,
  });
  if (res.status === 'pending_approval' || res.status === 'auto_approved') {
    db.update(shareLinks)
      .set({ approvalId: res.approval.id })
      .where(eq(shareLinks.id, shareId))
      .run();
    return { approvalId: res.approval.id };
  }
  db.delete(shareLinks).where(eq(shareLinks.id, shareId)).run();
  return {
    error:
      res.status === 'already_declined'
        ? 'You said no to sharing it.'
        : 'Not allowed by your rules.',
  };
}

export function sharesFor(db: Db, appId: string): ShareLink[] {
  return db
    .select()
    .from(shareLinks)
    .where(and(eq(shareLinks.appId, appId), ne(shareLinks.status, 'pending')))
    .orderBy(desc(shareLinks.createdAt))
    .all();
}

export function revokeShare(db: Db, appId: string, shareId: string): boolean {
  return (
    db
      .update(shareLinks)
      .set({ status: 'revoked', revokedAt: clock.now() })
      .where(
        and(
          eq(shareLinks.id, shareId),
          eq(shareLinks.appId, appId),
          eq(shareLinks.status, 'active'),
        ),
      )
      .run().changes > 0
  );
}

export function activeShare(
  db: Db,
  token: string,
): { link: ShareLink; app: MiniApp; html: string } | null {
  if (!/^[\w-]{20,40}$/.test(token)) return null;
  const link = db
    .select()
    .from(shareLinks)
    .where(and(eq(shareLinks.token, token), eq(shareLinks.status, 'active')))
    .get();
  if (!link) return null;
  const app = getApp(db, link.appId);
  if (
    !app ||
    app.status === 'archived' ||
    app.publishedVersion !== link.version ||
    !app.publishedHtml
  )
    return null;
  db.update(shareLinks)
    .set({ views: link.views + 1 })
    .where(eq(shareLinks.id, link.id))
    .run();
  return { link, app, html: app.publishedHtml };
}

export function archiveApp(db: Db, id: string): MiniApp | undefined {
  db.update(shareLinks)
    .set({ status: 'revoked', revokedAt: clock.now() })
    .where(eq(shareLinks.appId, id))
    .run();
  return updateApp(db, id, { status: 'archived' });
}

export function wireApps(
  db: Db,
  config: Config,
  gwFor: () => Promise<GatewayClient | null>,
  log: (m: string) => void,
): void {
  onSettled((approval, status) => {
    if (approval.kind === 'app.publish' && approval.jobId && status === 'done') {
      const app = getApp(db, approval.jobId);
      if (app) appendEvent(db, GLOBAL_STREAM, 'mini_app', publicApp(app));
    }
    if (approval.kind === 'app.share' && approval.jobId && status !== 'done') {
      const id = (approval.action as { shareId?: string }).shareId;
      if (id)
        db.delete(shareLinks)
          .where(and(eq(shareLinks.id, id), eq(shareLinks.status, 'pending')))
          .run();
    }
  });
  onReplaced((before, after) => {
    if (before.kind !== 'app.publish' || !before.jobId) return;
    const app = getApp(db, before.jobId);
    if (app?.approvalId === before.id) updateApp(db, app.id, { approvalId: after.id });
  });
  void (async () => {
    const gw = await gwFor();
    for (const a of db.select().from(miniApps).where(eq(miniApps.status, 'building')).all())
      void buildApp(db, config, gw, a.id, log);
  })();
}

export function notifyChange(db: Db, id: string): void {
  const app = getApp(db, id);
  if (app) appendEvent(db, GLOBAL_STREAM, 'mini_app', publicApp(app));
}
