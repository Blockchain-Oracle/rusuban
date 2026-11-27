import { randomUUID } from 'node:crypto';
import { CODE, WORKSHOP } from '@rusuban/shared';
import { acquireLease, type GatewayClient } from '@rusuban/sprites';
import { and, desc, eq } from 'drizzle-orm';
import { gate } from '../../approvals/gate.ts';
import { gateDeps } from '../../approvals/gate-deps.ts';
import { actionKind } from '../../approvals/kinds.ts';
import { filesHash, repoPicked } from '../../approvals/kinds-code.ts';
import { onReplaced, onSettled } from '../../approvals/settled.ts';
import { getApproval, propose, withdrawApproval } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';
import { type CodeAuth, type CodeEngine, codeFiles, codeTasks } from '../../db/schema.ts';
import { downloadTarball, getRepo, headCommit } from '../../integrations/github.ts';
import {
  cancelJob,
  followJob,
  forgetJob,
  type JobResult,
  jobResult,
  startJob,
  uploadRepo,
  WorkshopError,
  workshopConfigured,
} from '../../integrations/workshop.ts';
import { reportJob } from '../notes/notes.ts';
import { reviewDiff } from './review-diff.ts';
import { agentStep, applyEvent } from './steps.ts';

/**
 * Code tasks: "fix X in repo Y" from the phone. The agent fetches the repo at an
 * exact commit through the GitHub connector, hands the tarball to the workshop, relays the
 * coding agent's steps live, keeps every changed file, and raises one card: open a pull request
 * with exactly that diff. Only repos the owner picked can be touched.
 */

export type CodeTask = typeof codeTasks.$inferSelect;

export interface EngineChoice {
  engine: CodeEngine;
  auth: CodeAuth;
}

const ENGINE_KEY = 'code.engine';
const DEFAULT_ENGINE: EngineChoice = { engine: 'codex', auth: 'chatgpt' };

export function engineChoice(db: Db): EngineChoice {
  return getSetting<EngineChoice>(db, ENGINE_KEY) ?? DEFAULT_ENGINE;
}

export function setEngineChoice(db: Db, choice: EngineChoice): void {
  setSetting(db, ENGINE_KEY, choice);
}

export function getTask(db: Db, id: string): CodeTask | undefined {
  return db.select().from(codeTasks).where(eq(codeTasks.id, id)).get();
}

export function listTasks(db: Db, limit = 50): CodeTask[] {
  return db.select().from(codeTasks).orderBy(desc(codeTasks.createdAt)).limit(limit).all();
}

export function updateTask(db: Db, id: string, set: Partial<typeof codeTasks.$inferInsert>) {
  const row = db
    .update(codeTasks)
    .set({ ...set, updatedAt: clock.now() })
    .where(eq(codeTasks.id, id))
    .returning()
    .get();
  if (row) appendEvent(db, GLOBAL_STREAM, 'code_task', publicTask(row));
  return row;
}

/** The task as the app sees it (no file contents; the diff comes with the detail). */
export function publicTask(t: CodeTask) {
  const { diff: _diff, ...rest } = t;
  return rest;
}

function note(db: Db, id: string, kind: 'status' | 'note' | 'error', text: string): void {
  const t = getTask(db, id);
  if (t) updateTask(db, id, { steps: agentStep(t.steps, kind, text, clock.now()) });
}

export const LIVE_TASK = ['queued', 'fetching', 'running'] as const;

export interface NewTask {
  repo: string;
  task: string;
  branch?: string | null;
  conversationId?: string | null;
  /** A fixed id (from the run and tool call), so a replayed call finds the same task. */
  id?: string;
}

export function createTask(
  db: Db,
  config: Config,
  input: NewTask,
): { ok: true; task: CodeTask } | { ok: false; error: string } {
  if (!workshopConfigured(config))
    return { ok: false, error: 'The workshop is not set up yet (installer step "workshop").' };
  if (!repoPicked(db, input.repo))
    return {
      ok: false,
      error: `${input.repo} isn't one of the repos you picked. Add it in Code → Repos first.`,
    };
  if (input.id) {
    const same = getTask(db, input.id);
    if (same) return { ok: true, task: same };
  }
  const choice = engineChoice(db);
  const row = db
    .insert(codeTasks)
    .values({
      id: input.id ?? `ct-${randomUUID()}`,
      repo: input.repo,
      baseBranch: input.branch?.trim() || '',
      task: input.task.trim(),
      engine: choice.engine,
      auth: choice.auth,
      status: 'queued',
      conversationId: input.conversationId ?? null,
      steps: agentStep([], 'status', 'Queued for the workshop', clock.now()),
    })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'code_task', publicTask(row));
  recordActivity(db, {
    kind: 'code.task',
    title: `Code task on ${row.repo}`,
    startedBy: 'you',
    jobId: row.id,
    detail: { repo: row.repo },
  });
  return { ok: true, task: row };
}

// ── Running ────────────────────────────────────────────────────────────────

const BUSY_WAIT_MS = 20_000;
const BUSY_GIVE_UP_MS = 30 * 60_000;
const RECONNECT_MS = 3_000;

function branchName(task: CodeTask, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${CODE.branchPrefix}${slug || 'change'}-${task.id.slice(3, 9)}`;
}

function prTitle(task: string): string {
  const first = task.split(/(?<=[.!?])\s|\n/)[0]?.trim() ?? task;
  const t = first.replace(/[.!?]+$/, '');
  const cap = t.charAt(0).toUpperCase() + t.slice(1);
  return cap.length > 72 ? `${cap.slice(0, 71)}…` : cap;
}

/**
 * The coding agent ends with "Title: …" (workshop prompt). That line becomes the pull request's
 * title when it is short and plain; the rest is the description.
 */
export function splitTitle(summary: string | null): { title: string | null; body: string } {
  const text = (summary ?? '').trim();
  const lines = text.split('\n');
  const at = lines.findLastIndex((l) => /^\s*\**title\**\s*:/i.test(l));
  if (at < 0) return { title: null, body: text };
  const raw = (lines[at] ?? '')
    .replace(/^\s*\**title\**\s*:\s*\**\s*/i, '')
    .replace(/^[`"'*]+|[`"'*]+$/g, '')
    .trim();
  const body = lines
    .filter((_, i) => i !== at)
    .join('\n')
    .trim();
  return raw && raw.length <= 72 ? { title: raw, body } : { title: null, body };
}

function checksLine(r: JobResult): string {
  if (!r.tests) return 'None ran';
  const cmd = r.tests.command.replace(/^\/bin\/(ba)?sh -lc\s+/, '').replace(/^["']|["']$/g, '');
  return r.tests.exitCode === 0
    ? `Passed: ${cmd.slice(0, 120)}`
    : `Failed (exit ${r.tests.exitCode ?? '?'}): ${cmd.slice(0, 120)}`;
}

/** Things the owner should know before approving (workflows run with the repo's secrets). */
function warnings(paths: string[]): string | null {
  const notes: string[] = [];
  if (paths.some((p) => p.startsWith('.github/workflows/')))
    notes.push(
      'Changes GitHub Actions workflows: they run in your CI, with its secrets, once the PR opens.',
    );
  if (paths.some((p) => /(^|\/)(\.env|.*\.pem|.*\.key|id_rsa)$/i.test(p)))
    notes.push('Touches files that usually hold secrets.');
  if (paths.some((p) => /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json)$/.test(p)))
    notes.push('Changes dependencies.');
  return notes.length ? notes.join(' ') : null;
}

async function fetchAndStart(
  db: Db,
  config: Config,
  gw: GatewayClient,
  t: CodeTask,
): Promise<'started' | 'busy' | 'cancelled'> {
  updateTask(db, t.id, { status: 'fetching', startedAt: t.startedAt ?? clock.now() });
  note(db, t.id, 'status', `Fetching ${t.repo}`);
  // The base is fixed once chosen: after a restart the same commit is sent again, never a newer
  // head, so the files that come back always belong to the base the PR is built on.
  let baseBranch = t.baseBranch;
  let baseSha = t.baseSha;
  if (!baseSha) {
    baseBranch = baseBranch || (await getRepo(gw, t.repo)).defaultBranch;
    baseSha = (await headCommit(gw, t.repo, baseBranch)).sha;
    updateTask(db, t.id, { baseBranch, baseSha });
  }
  const tar = await downloadTarball(gw, t.repo, baseSha, WORKSHOP.maxRepoBytes);
  if (getTask(db, t.id)?.status === 'cancelled') return 'cancelled';
  note(
    db,
    t.id,
    'status',
    `Sending ${baseBranch} at ${baseSha.slice(0, 7)} to the workshop (${Math.round(tar.length / 1024)} KB)`,
  );
  const upload = await uploadRepo(config, tar);
  // Stop pressed while the repo was on its way: nothing is started.
  if (getTask(db, t.id)?.status === 'cancelled') return 'cancelled';
  try {
    await startJob(config, {
      id: t.id,
      kind: 'code',
      engine: t.engine,
      auth: t.auth,
      label: t.repo,
      task: t.task,
      model: null,
      upload,
      schema: null,
      sample: null,
      baseHtml: null,
    });
  } catch (err) {
    if (err instanceof WorkshopError && err.status === 409) return 'busy';
    // The job may exist already (a retry after the agent restarted): follow it.
    if (!(err instanceof WorkshopError && /already exists/.test(err.message))) throw err;
  }
  const moved = db
    .update(codeTasks)
    .set({ status: 'running', updatedAt: clock.now() })
    .where(and(eq(codeTasks.id, t.id), eq(codeTasks.status, 'fetching')))
    .run().changes;
  if (!moved) {
    // Stopped in the last moment: stop the job that just started too.
    await cancelJob(config, t.id).catch(() => {});
    return 'cancelled';
  }
  const row = getTask(db, t.id);
  if (row) appendEvent(db, GLOBAL_STREAM, 'code_task', publicTask(row));
  return 'started';
}

/** Follows the workshop job until it ends, reconnecting when the stream drops. */
export async function followUntilEnd(
  config: Config,
  id: string,
  getSeq: () => number,
  onEvent: Parameters<typeof followJob>[3],
  deadline: number,
): Promise<boolean> {
  while (clock.now() < deadline) {
    const ctrl = new AbortController();
    try {
      if (await followJob(config, id, getSeq(), onEvent, ctrl.signal)) return true;
    } catch {
      // dropped, or the workshop is waking: try again
    }
    // A finished job has its result: no need to keep listening.
    if (await jobResult(config, id).catch(() => null)) return true;
    await new Promise((r) => setTimeout(r, RECONNECT_MS));
  }
  return false;
}

export async function runTask(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  id: string,
  log: (m: string) => void,
): Promise<void> {
  const lease = await acquireLease('code-task', log);
  try {
    let t = getTask(db, id);
    if (!t || !LIVE_TASK.includes(t.status as (typeof LIVE_TASK)[number])) return;
    if (!gw) {
      await failTask(db, config, id, 'The connector gateway is unavailable.');
      return;
    }
    if (t.status !== 'running') {
      const firstTry = clock.now();
      for (;;) {
        const started = await fetchAndStart(db, config, gw, t);
        if (started === 'cancelled') return;
        if (started === 'started') break;
        if (clock.now() - firstTry > BUSY_GIVE_UP_MS)
          throw new Error('The workshop stayed busy for 30 minutes.');
        note(db, id, 'status', 'The workshop is busy with another job; waiting');
        await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
        t = getTask(db, id);
        if (!t || t.status === 'cancelled') return;
      }
    }

    const ended = await followUntilEnd(
      config,
      id,
      () => getTask(db, id)?.lastSeq ?? 0,
      (e) => {
        const cur = getTask(db, id);
        if (!cur) return;
        updateTask(db, id, {
          steps: applyEvent(cur.steps, e),
          lastSeq: Math.max(cur.lastSeq, e.seq),
        });
      },
      clock.now() + WORKSHOP.jobTimeoutMs + 10 * 60_000,
    );
    const result = await jobResult(config, id);
    if (!result) {
      await failTask(
        db,
        config,
        id,
        ended ? 'The workshop has no result for this task.' : 'Lost touch with the workshop.',
      );
      return;
    }
    await finishTask(db, config, gw, id, result);
    // Stored here: the workshop drops its copy (a later job could read the disk).
    await forgetJob(config, id).catch(() => {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await failTask(db, config, id, message.slice(0, 500));
    log(`[code] ${id}: ${message}`);
  } finally {
    await lease.release();
  }
}

async function finishTask(
  db: Db,
  config: Config,
  gw: GatewayClient,
  id: string,
  r: JobResult,
): Promise<void> {
  const t = getTask(db, id);
  if (!t) return;
  const base = {
    summary: r.summary,
    notes: r.notes,
    tests: r.tests,
    usage: r.usage,
    endedAt: clock.now(),
  };
  if (r.status !== 'done') {
    updateTask(db, id, {
      ...base,
      status: r.status === 'cancelled' ? 'cancelled' : 'failed',
      error: r.error,
    });
    await notify(
      db,
      config,
      id,
      r.status === 'cancelled' ? 'Code task stopped' : `Code task failed: ${t.repo}`,
    );
    return;
  }
  db.transaction((tx) => {
    tx.delete(codeFiles).where(eq(codeFiles.taskId, id)).run();
    for (const f of r.files) {
      tx.insert(codeFiles)
        .values({
          taskId: id,
          path: f.path,
          status: f.status,
          mode: f.mode,
          sha256: f.sha256,
          content: f.contentB64 === null ? null : Buffer.from(f.contentB64, 'base64'),
          binary: f.binary,
        })
        .run();
    }
  });
  if (!r.files.length) {
    updateTask(db, id, { ...base, status: 'no_changes', diff: '', stat: r.stat });
    await notify(db, config, id, `No changes needed in ${t.repo}`);
    return;
  }
  // The diff shown is computed here from GitHub's base and the stored files, never taken from
  // the workshop.
  let review: Awaited<ReturnType<typeof reviewDiff>>;
  try {
    review = await reviewDiff(
      gw,
      t.repo,
      t.baseSha as string,
      r.files.map((f) => ({
        path: f.path,
        status: f.status,
        content: f.contentB64 === null ? null : Buffer.from(f.contentB64, 'base64'),
      })),
    );
  } catch (err) {
    await failTask(
      db,
      config,
      id,
      `The changes didn't match the repo: ${err instanceof Error ? err.message : String(err)}`,
      base,
    );
    return;
  }
  updateTask(db, id, {
    ...base,
    status: 'ready',
    diff: review.diff,
    diffTruncated: review.truncated,
    stat: review.stat,
  });
  await raiseCard(db, config, gw, id);
  await notify(db, config, id, `Diff ready to review: ${t.repo}`);
}

export async function raiseCard(
  db: Db,
  config: Config,
  gw: GatewayClient,
  id: string,
  /** When the owner asked for this card themselves ("Ask again"); 0 for the automatic one. */
  ownerMessageAt = 0,
): Promise<string | null> {
  const t = getTask(db, id);
  if (t?.status !== 'ready' || !t.baseSha) return null;
  const rows = db.select().from(codeFiles).where(eq(codeFiles.taskId, id)).all();
  const split = splitTitle(t.summary);
  const title = split.title ?? prTitle(t.task);
  const r = { tests: t.tests } as JobResult;
  const summary = split.body;
  const body = [
    summary || t.task,
    '',
    `**Checks:** ${checksLine(r)}`,
    '',
    '---',
    `Made by Rusuban's coding agent (${t.engine === 'codex' ? 'Codex' : 'Claude Code'}) in a sandboxed workshop, and opened after its owner reviewed the diff.`,
  ].join('\n');
  const args = {
    taskId: t.id,
    repo: t.repo,
    baseBranch: t.baseBranch,
    baseSha: t.baseSha,
    branch: branchName(t, title),
    title,
    body: body.slice(0, 20_000),
    files: t.stat?.files ?? rows.length,
    additions: t.stat?.additions ?? 0,
    deletions: t.stat?.deletions ?? 0,
    filesHash: filesHash(rows),
    checks: checksLine(r),
    warnings: warnings(rows.map((f) => f.path)),
  };
  const spec = actionKind('code.pr');
  const verdict = await gate(
    { spec, args, conversationId: t.conversationId, ownerText: null, untrustedSeen: true },
    gateDeps(db, gw, config),
  );
  const res = propose(db, config, {
    runId: null,
    toolCallId: null,
    conversationId: t.conversationId,
    jobId: t.id,
    kind: 'code.pr',
    args,
    basis: `Code task: ${t.task.slice(0, 200)}`,
    ownerMessageAt,
    gate: verdict,
  });
  if (res.status === 'pending_approval' || res.status === 'auto_approved') {
    updateTask(db, id, { approvalId: res.approval.id });
    return res.approval.id;
  }
  return null;
}

export async function cancelTask(
  db: Db,
  config: Config,
  id: string,
): Promise<CodeTask | undefined> {
  const t = getTask(db, id);
  if (!t) return undefined;
  // Discarding a finished diff: its card goes too, so it can never be approved later.
  if (t.status === 'ready' || t.status === 'no_changes') {
    if (t.approvalId) withdrawApproval(db, t.approvalId, 'You discarded this change.');
    return updateTask(db, id, { status: 'cancelled' });
  }
  if (t.status === 'queued' || t.status === 'fetching') {
    return updateTask(db, id, { status: 'cancelled', endedAt: clock.now() });
  }
  if (t.status === 'running') {
    note(db, id, 'status', 'Stopping…');
    await cancelJob(config, id).catch(() => {});
  }
  return getTask(db, id);
}

/** A task that can't go on: recorded, and reported in the thread and by push. */
async function failTask(
  db: Db,
  config: Config,
  id: string,
  error: string,
  extra: Partial<Parameters<typeof updateTask>[2]> = {},
): Promise<void> {
  updateTask(db, id, { ...extra, status: 'failed', error, endedAt: clock.now() });
  const t = getTask(db, id);
  await notify(db, config, id, `Code task failed${t ? `: ${t.repo}` : ''}`).catch(() => undefined);
}

async function notify(db: Db, config: Config, id: string, title: string) {
  const t = getTask(db, id);
  if (t)
    reportJob(db, {
      kind: 'code',
      source: 'github',
      title: t.repo,
      text: `${title}. ${t.task.slice(0, 160)}`,
      href: `/code/${id}`,
      tone: /ready|no changes/i.test(title) ? 'good' : /failed/i.test(title) ? 'bad' : 'info',
      conversationId: t.conversationId,
    });
  if (!config.PUBLIC_URL) return;
  await sendPush(
    db,
    { title, body: 'Open the code task', url: `/code/${id}` },
    { publicUrl: config.PUBLIC_URL },
  ).catch(() => undefined);
}

// ── Card outcomes and boot ─────────────────────────────────────────────────

export function wireCode(
  db: Db,
  config: Config,
  gwFor: () => Promise<GatewayClient | null>,
  log: (m: string) => void,
): void {
  onSettled((approval, status) => {
    if (approval.kind === 'code.pr' && approval.jobId) {
      const t = getTask(db, approval.jobId);
      if (!t || t.approvalId !== approval.id) return;
      if (status === 'done') {
        const r = (approval.result ?? {}) as { number?: number; url?: string; branch?: string };
        updateTask(db, t.id, {
          status: 'pr_open',
          prNumber: r.number ?? null,
          prUrl: r.url ?? null,
          branch: r.branch ?? null,
        });
      } else if (status === 'uncertain') {
        note(
          db,
          t.id,
          'error',
          'The pull request may have opened; check GitHub before trying again.',
        );
      }
      return;
    }
    // Close PR (the undo of code.pr) ran.
    if (approval.kind === 'undo' && status === 'done') {
      const of = (approval.payload as { of?: string; ofKind?: string }) ?? {};
      if (of.ofKind !== 'code.pr' || !of.of) return;
      const original = getApproval(db, of.of);
      const t = original?.jobId ? getTask(db, original.jobId) : undefined;
      if (t) updateTask(db, t.id, { status: 'pr_closed' });
    }
  });
  onReplaced((before, after) => {
    if (before.kind !== 'code.pr' || !before.jobId) return;
    const t = getTask(db, before.jobId);
    if (t?.approvalId === before.id) updateTask(db, t.id, { approvalId: after.id });
  });
  // Tasks that were running when the agent stopped pick up where they were.
  void (async () => {
    const gw = await gwFor();
    for (const t of db.select().from(codeTasks).all()) {
      if (LIVE_TASK.includes(t.status as (typeof LIVE_TASK)[number]))
        void runTask(db, config, gw, t.id, log);
    }
  })();
}
