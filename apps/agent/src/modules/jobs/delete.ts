import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, sql } from 'drizzle-orm';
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
  research,
  shareLinks,
  timers,
  watcherHits,
  watchers,
} from '../../db/schema.ts';
import { deleteRecording } from '../calls/follow-up.ts';
import { forgetMemory } from '../memory/memory.ts';
import { deleteTable, getTable } from '../tables/tables.ts';

/**
 * Every job you can see you can delete (rule 7): research, calls, watchers, code tasks, live
 * pages and money-back cases, like threads and errands. A job still running says so first. What
 * stays outside the agent (a copy in Box, a pull request on GitHub) is named, with where to
 * remove it, because the connectors don't delete there.
 */

export const JOB_KINDS = ['research', 'call', 'watcher', 'code', 'page', 'case', 'table'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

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

async function remove(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
  kind: JobKind,
  id: string,
): Promise<Deleted> {
  const gone = { deleted: false as const, error: 'not_found' as const };
  const busy = { deleted: false as const, error: 'still_running' as const };
  switch (kind) {
    case 'research': {
      const r = db.select().from(research).where(eq(research.id, id)).get();
      if (!r) return gone;
      if (r.status === 'running') return busy;
      // What it remembered from this research goes too (on Pinecone as well).
      const facts = db
        .select({ id: memories.id })
        .from(memories)
        .where(sql`json_extract(${memories.provenance}, '$.researchId') = ${id}`)
        .all();
      for (const f of facts) await forgetMemory(db, gw, f.id).catch(() => false);
      db.delete(research).where(eq(research.id, id)).run();
      return {
        deleted: true,
        title: `the research "${r.question.slice(0, 80)}"`,
        kept: r.boxFileId
          ? [`Its copy in your Box stays: https://app.box.com/file/${r.boxFileId}`]
          : [],
      };
    }
    case 'call': {
      const c = db.select().from(calls).where(eq(calls.id, id)).get();
      if (!c) return gone;
      if (['dialing', 'in_progress', 'processing'].includes(c.status)) return busy;
      // A call card still waiting goes with it.
      if (c.status === 'awaiting_ok' && c.approvalId)
        withdrawApproval(db, c.approvalId, 'You deleted this call.');
      // A trial's calls that rang still count toward its few (deleting can't buy more).
      if (
        config.WORKSPACE_KIND === 'trial' &&
        c.status !== 'awaiting_ok' &&
        c.status !== 'not_placed'
      )
        setSetting(db, DELETED_CALLS, (getSetting<number>(db, DELETED_CALLS) ?? 0) + 1);
      deleteRecording(config, id);
      db.delete(calls).where(eq(calls.id, id)).run();
      return { deleted: true, title: `the call to ${c.business}`, kept: [] };
    }
    case 'watcher': {
      const w = db.select().from(watchers).where(eq(watchers.id, id)).get();
      if (!w) return gone;
      db.delete(watcherHits).where(eq(watcherHits.watcherId, id)).run();
      db.delete(timers)
        .where(and(eq(timers.kind, 'watcher.check'), eq(timers.ref, id)))
        .run();
      db.delete(watchers).where(eq(watchers.id, id)).run();
      return {
        deleted: true,
        title: `the watcher "${(w.title ?? w.want).slice(0, 80)}"`,
        kept: [],
      };
    }
    case 'code': {
      const t = db.select().from(codeTasks).where(eq(codeTasks.id, id)).get();
      if (!t) return gone;
      if (['queued', 'fetching', 'running'].includes(t.status)) return busy;
      if (t.approvalId) withdrawApproval(db, t.approvalId, 'You deleted this code task.');
      db.delete(codeFiles).where(eq(codeFiles.taskId, id)).run();
      db.delete(codeTasks).where(eq(codeTasks.id, id)).run();
      return {
        deleted: true,
        title: `the code task on ${t.repo}`,
        kept: t.prUrl ? [`The pull request on GitHub stays: ${t.prUrl}`] : [],
      };
    }
    case 'page': {
      const a = db.select().from(miniApps).where(eq(miniApps.id, id)).get();
      if (!a) return gone;
      if (a.status === 'building') return busy;
      // Its share links stop working with it.
      db.delete(shareLinks).where(eq(shareLinks.appId, id)).run();
      db.delete(appVersions).where(eq(appVersions.appId, id)).run();
      db.delete(miniApps).where(eq(miniApps.id, id)).run();
      return { deleted: true, title: `the live page "${a.title.slice(0, 80)}"`, kept: [] };
    }
    case 'table': {
      const t = getTable(db, id);
      if (!t) return gone;
      deleteTable(db, id);
      return {
        deleted: true,
        title: `the table "${t.title.slice(0, 80)}"`,
        kept: [
          ...(t.drive ? [`Its Sheet in your Drive stays: ${t.drive.link}`] : []),
          ...(t.box
            ? [
                `Its copy in your Box stays: https://app.box.com/file/${t.box.xlsxFileId ?? t.box.csvFileId}`,
              ]
            : []),
        ],
      };
    }
    case 'case': {
      const k = db.select().from(cases).where(eq(cases.id, id)).get();
      if (!k) return gone;
      if (k.approvalId) withdrawApproval(db, k.approvalId, 'You deleted this case.');
      db.delete(caseEvents).where(eq(caseEvents.caseId, id)).run();
      db.delete(cases).where(eq(cases.id, id)).run();
      return {
        deleted: true,
        title: `the money-back case with ${k.merchant}`,
        kept: k.boxFolderId
          ? [`Its evidence folder in your Box stays: https://app.box.com/folder/${k.boxFolderId}`]
          : [],
      };
    }
  }
}
