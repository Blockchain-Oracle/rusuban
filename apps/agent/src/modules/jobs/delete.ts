import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { withdrawApproval } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';
import {
  appVersions,
  calls,
  caseEvents,
  cases,
  codeFiles,
  codeTasks,
  memories,
  miniApps,
  outbox,
  research,
  shareLinks,
  timers,
  watcherHits,
  watchers,
} from '../../db/schema.ts';
import { forgetJob } from '../../integrations/workshop.ts';
import { RANG } from '../calls/calls.ts';
import { deleteRecording } from '../calls/follow-up.ts';
import { forgetMemory } from '../memory/memory.ts';
import { deleteFolder, deletePaper, folderPapers, getFolder, getPaper } from '../papers/papers.ts';
import { deleteTable, getTable } from '../tables/tables.ts';
import type { JobKind } from './job-kinds.ts';

/**
 * Every job you can see you can delete (rule 7): research, calls, watchers, code tasks, live
 * pages and money-back cases, like threads and errands. A job still running says so first. What
 * stays outside the agent (a copy in Box, a pull request on GitHub) is named, with where to
 * remove it, because the connectors don't delete there.
 */

export { JOB_KINDS, type JobKind } from './job-kinds.ts';

export type Deleted =
  | { deleted: true; title: string; kept: string[] }
  | { deleted: false; error: 'not_found' | 'still_running' };

/** Calls a trial deleted still count toward its few calls (deleting can't buy more). */
export const DELETED_CALLS = 'calls.deletedCounted';

export async function deleteJob(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  kind: JobKind,
  id: string,
): Promise<Deleted> {
  const r = await remove(db, config, gw, kind, id);
  if (r.deleted) {
    recordActivity(db, {
      kind: `${kind}_deleted`,
      title: `Deleted ${r.title}`,
      startedBy: 'you',
      outcome: 'done',
      jobId: id,
    });
    appendEvent(db, GLOBAL_STREAM, kind === 'page' ? 'app' : kind, { id, deleted: true });
  }
  return r;
}

/** A call about to ring: approved and waiting out its undo window, or being dialled. */
function callQueued(db: Db, approvalId: string | null): boolean {
  if (!approvalId) return false;
  return Boolean(
    db
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(eq(outbox.approvalId, approvalId), inArray(outbox.status, ['queued', 'sending'])))
      .get(),
  );
}

/**
 * What deleting a job removes and what stays outside, and whether it is running now (then it
 * isn't deleted). The delete card shows exactly this, and the delete reports it.
 */
export function describeJob(
  db: Db,
  kind: JobKind,
  id: string,
): { title: string; kept: string[]; running: boolean } | null {
  switch (kind) {
    case 'research': {
      const r = db.select().from(research).where(eq(research.id, id)).get();
      if (!r) return null;
      return {
        title: `the research "${r.question.slice(0, 80)}"`,
        kept: r.boxFileId
          ? [`Its copy in your Box stays: https://app.box.com/file/${r.boxFileId}`]
          : [],
        running: r.status === 'running',
      };
    }
    case 'call': {
      const c = db.select().from(calls).where(eq(calls.id, id)).get();
      if (!c) return null;
      return {
        title: `the call to ${c.business}`,
        kept: [],
        // Ringing, or approved and about to (stopped from its card with Undo instead).
        running:
          ['dialing', 'in_progress', 'processing'].includes(c.status) ||
          (c.status === 'awaiting_ok' && callQueued(db, c.approvalId)),
      };
    }
    case 'watcher': {
      const w = db.select().from(watchers).where(eq(watchers.id, id)).get();
      if (!w) return null;
      return {
        title: `the watcher "${(w.title ?? w.want).slice(0, 80)}"`,
        kept: [],
        running: false,
      };
    }
    case 'code': {
      const t = db.select().from(codeTasks).where(eq(codeTasks.id, id)).get();
      if (!t) return null;
      return {
        title: `the code task on ${t.repo}`,
        kept: t.prUrl ? [`The pull request on GitHub stays: ${t.prUrl}`] : [],
        running: ['queued', 'fetching', 'running'].includes(t.status),
      };
    }
    case 'page': {
      const a = db.select().from(miniApps).where(eq(miniApps.id, id)).get();
      if (!a) return null;
      return {
        title: `the live page "${a.title.slice(0, 80)}"`,
        kept: [],
        running: a.status === 'building',
      };
    }
    case 'table': {
      const t = getTable(db, id);
      if (!t) return null;
      return {
        title: `the table "${t.title.slice(0, 80)}"`,
        kept: [
          ...(t.drive ? [`Its Sheet in your Drive stays: ${t.drive.link}`] : []),
          ...(t.box
            ? [
                `Its copy in your Box stays: https://app.box.com/file/${t.box.xlsxFileId ?? t.box.csvFileId}`,
              ]
            : []),
        ],
        running: false,
      };
    }
    case 'folder': {
      const f = getFolder(db, id);
      if (!f) return null;
      const n = folderPapers(db, id).length;
      return {
        title: `the folder "${f.name.slice(0, 80)}" and its ${n} paper${n === 1 ? '' : 's'}`,
        kept: f.remoteFolderId
          ? [`Its copy in your Box stays: https://app.box.com/folder/${f.remoteFolderId}`]
          : [],
        running: false,
      };
    }
    case 'paper': {
      const p = getPaper(db, id);
      if (!p) return null;
      return {
        title: `the paper "${p.title.slice(0, 80)}"`,
        kept: p.boxFileId
          ? [`Its PDF in your Box stays: https://app.box.com/file/${p.boxFileId}`]
          : [],
        running: false,
      };
    }
    case 'case': {
      const k = db.select().from(cases).where(eq(cases.id, id)).get();
      if (!k) return null;
      return {
        title: `the money-back case with ${k.merchant}`,
        kept: k.boxFolderId
          ? [`Its evidence folder in your Box stays: https://app.box.com/folder/${k.boxFolderId}`]
          : [],
        running: false,
      };
    }
  }
}

async function remove(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  kind: JobKind,
  id: string,
): Promise<Deleted> {
  const d = describeJob(db, kind, id);
  if (!d) return { deleted: false, error: 'not_found' };
  if (d.running) return { deleted: false, error: 'still_running' };
  const done = { deleted: true as const, title: d.title, kept: d.kept };
  switch (kind) {
    case 'research': {
      // What it remembered from this research goes too: here at once, on Pinecone owed until
      // it confirms (so a failure there is retried, never left behind).
      const facts = db
        .select({ id: memories.id })
        .from(memories)
        .where(sql`json_extract(${memories.provenance}, '$.researchId') = ${id}`)
        .all();
      for (const f of facts) await forgetMemory(db, gw, f.id);
      db.delete(research).where(eq(research.id, id)).run();
      return done;
    }
    case 'call': {
      const c = db.select().from(calls).where(eq(calls.id, id)).get();
      if (!c) return { deleted: false, error: 'not_found' };
      // A call card still waiting goes with it.
      if (c.status === 'awaiting_ok' && c.approvalId)
        withdrawApproval(db, c.approvalId, 'You deleted this call.');
      // The row and the trial's count change together: a call that rang still counts toward
      // its few (deleting can't buy more), the same calls the limit counts.
      deleteRecording(config, id);
      db.transaction((tx) => {
        if (config.WORKSPACE_KIND === 'trial' && (RANG as readonly string[]).includes(c.status))
          setSetting(
            tx as unknown as Db,
            DELETED_CALLS,
            (getSetting<number>(tx as unknown as Db, DELETED_CALLS) ?? 0) + 1,
          );
        tx.delete(calls).where(eq(calls.id, id)).run();
      });
      return done;
    }
    case 'watcher': {
      db.delete(watcherHits).where(eq(watcherHits.watcherId, id)).run();
      db.delete(timers)
        .where(and(eq(timers.kind, 'watcher.check'), eq(timers.ref, id)))
        .run();
      db.delete(watchers).where(eq(watchers.id, id)).run();
      return done;
    }
    case 'code': {
      const t = db.select().from(codeTasks).where(eq(codeTasks.id, id)).get();
      if (t?.approvalId) withdrawApproval(db, t.approvalId, 'You deleted this code task.');
      // The workshop's copy of its result and log too (asked again: it may have failed before).
      await forgetJob(config, id).catch(() => undefined);
      db.delete(codeFiles).where(eq(codeFiles.taskId, id)).run();
      db.delete(codeTasks).where(eq(codeTasks.id, id)).run();
      return done;
    }
    case 'page': {
      // Its share links stop working with it.
      db.delete(shareLinks).where(eq(shareLinks.appId, id)).run();
      db.delete(appVersions).where(eq(appVersions.appId, id)).run();
      db.delete(miniApps).where(eq(miniApps.id, id)).run();
      return done;
    }
    case 'table': {
      deleteTable(db, id);
      return done;
    }
    case 'folder': {
      deleteFolder(db, config, id);
      return done;
    }
    case 'paper': {
      deletePaper(db, config, id);
      return done;
    }
    case 'case': {
      const k = db.select().from(cases).where(eq(cases.id, id)).get();
      if (k?.approvalId) withdrawApproval(db, k.approvalId, 'You deleted this case.');
      db.delete(caseEvents).where(eq(caseEvents.caseId, id)).run();
      db.delete(cases).where(eq(cases.id, id)).run();
      return done;
    }
  }
}
