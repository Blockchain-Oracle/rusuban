import { tool } from 'ai';
import { z } from 'zod';
import { pendingApprovals } from '../approvals/store.ts';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { scheduleTimer } from '../core/timers.ts';
import { listApps } from '../modules/apps/apps.ts';
import { draftCall } from '../modules/calls/calls.ts';
import { getCall, listCalls } from '../modules/calls/store.ts';
import { cancelTask, listTasks } from '../modules/code/code.ts';
import {
  errandReason,
  getErrand,
  listErrands,
  retryErrand,
  updateErrand,
} from '../modules/errands/errands.ts';
import { deleteJob } from '../modules/jobs/delete.ts';
import { getResearch, listResearch, startResearch } from '../modules/research/research.ts';
import { listRoutines, setRoutineEnabled } from '../modules/routines/routines.ts';
import { getWatcher, listWatchers, updateWatcher } from '../modules/watchers/watchers.ts';
import type { RunScope } from './tools.ts';

/**
 * The jobs the agent runs, managed in words (chat and voice): what's running, what waits on the
 * owner, what's scheduled, what ended and why; stop one; try one again. "What are you doing for
 * me right now?" gets a real answer. Nothing here sends anything outward: trying a call or an
 * errand again drafts a new card, as starting one does.
 */

const RECENT_MS = 24 * 60 * 60_000;
const LIVE_ERRAND = ['running', 'waiting_card', 'owner_driving', 'needs_you'];
const LIVE_CALL = ['dialing', 'in_progress', 'processing'];

interface JobLine {
  kind: 'errand' | 'call' | 'research' | 'watcher' | 'code' | 'page' | 'routine' | 'card';
  id: string;
  title: string;
  /** In words: "working", "waiting for you to sign in", "ended: github.com asked you to sign in". */
  state: string;
  group: 'running' | 'waiting_on_you' | 'scheduled' | 'ended';
}

const KINDS = ['errand', 'call', 'research', 'watcher', 'code', 'routine'] as const;

function jobsNow(s: RunScope): JobLine[] {
  const { db } = s;
  const now = clock.now();
  const recent = (at: number | null | undefined) => Boolean(at && now - at < RECENT_MS);
  const out: JobLine[] = [];

  for (const c of pendingApprovals(db).slice(0, 10))
    out.push({
      kind: 'card',
      id: c.id,
      title: (c.preview as { title?: string } | null)?.title ?? c.kind,
      state: 'waiting for your OK',
      group: 'waiting_on_you',
    });
  for (const e of listErrands(db)) {
    const title = e.plan.goal.slice(0, 100);
    if (LIVE_ERRAND.includes(e.status))
      out.push({
        kind: 'errand',
        id: e.id,
        title,
        state:
          e.status === 'needs_you' || e.status === 'waiting_card'
            ? `waiting: ${e.result ?? 'it needs you'}`
            : 'working in the browser',
        group: e.status === 'running' ? 'running' : 'waiting_on_you',
      });
    else if (recent(e.endedAt))
      out.push({
        kind: 'errand',
        id: e.id,
        title,
        state:
          e.status === 'done'
            ? `done: ${e.result ?? ''}`.trim()
            : `ended: ${errandReason(e)?.text ?? e.status}`,
        group: 'ended',
      });
  }
  for (const c of listCalls(db, 30)) {
    if (LIVE_CALL.includes(c.status))
      out.push({
        kind: 'call',
        id: c.id,
        title: `Call ${c.business}`,
        state: 'on the call',
        group: 'running',
      });
    else if (recent(c.endedAt))
      out.push({
        kind: 'call',
        id: c.id,
        title: `Call ${c.business}`,
        state:
          c.status === 'done' ? `done: ${c.summary ?? ''}`.trim() : `ended: ${c.error ?? c.status}`,
        group: 'ended',
      });
  }
  for (const r of listResearch(db, 20)) {
    if (r.status === 'running')
      out.push({
        kind: 'research',
        id: r.id,
        title: r.question.slice(0, 100),
        state: 'researching',
        group: 'running',
      });
    else if (recent(r.updatedAt))
      out.push({
        kind: 'research',
        id: r.id,
        title: r.question.slice(0, 100),
        state: r.status === 'done' ? 'brief ready' : `failed: ${r.error ?? ''}`.trim(),
        group: 'ended',
      });
  }
  for (const w of listWatchers(db).filter((x) => x.status !== 'done'))
    out.push({
      kind: 'watcher',
      id: w.id,
      title: w.title ?? w.want,
      state: w.status === 'paused' ? 'paused' : 'watching',
      group: 'scheduled',
    });
  for (const t of listTasks(db, 20)) {
    if (['queued', 'fetching', 'running'].includes(t.status))
      out.push({
        kind: 'code',
        id: t.id,
        title: `${t.repo}: ${t.task.slice(0, 80)}`,
        state: 'working',
        group: 'running',
      });
    else if (t.status === 'ready')
      out.push({
        kind: 'code',
        id: t.id,
        title: `${t.repo}: ${t.task.slice(0, 80)}`,
        state: 'change ready for your review',
        group: 'waiting_on_you',
      });
  }
  for (const a of listApps(db).filter((x) => x.status === 'building'))
    out.push({ kind: 'page', id: a.id, title: a.title, state: 'building', group: 'running' });
  for (const r of listRoutines(db).filter((x) => x.enabled && x.group === 'yours'))
    out.push({ kind: 'routine', id: r.key, title: r.title, state: r.starts, group: 'scheduled' });
  return out;
}

export function jobTools(s: RunScope) {
  return {
    list_jobs: tool({
      description:
        "What you're doing for the owner right now: jobs running, what waits on them (cards to approve, a sign-in, a cart to pay), what's scheduled (watchers, their routines), and what ended in the last day and why. Use it when they ask what you're doing, what's going on, what's waiting, or whether something finished. Say it in words, most important first.",
      inputSchema: z.object({
        which: z.enum(['all', 'running', 'waiting_on_you', 'scheduled', 'ended']).default('all'),
      }),
      execute: async ({ which }) => {
        const jobs = jobsNow(s).filter((j) => which === 'all' || j.group === which);
        return { jobs: jobs.slice(0, 40), total: jobs.length };
      },
    }),

    stop_job: tool({
      description:
        "Stop a job the owner wants stopped: a web errand (the browser closes), a watcher (paused; it can be resumed), a code task (cancelled), or one of their routines (switched off). Get the id from list_jobs. Calls and research can't be stopped halfway; say so.",
      inputSchema: z.object({
        kind: z.enum(KINDS),
        id: z.string().min(1).max(120),
      }),
      execute: async ({ kind, id }) => {
        const done = (title: string) => {
          recordActivity(s.db, {
            kind: 'job_stopped',
            title,
            startedBy: 'you',
            outcome: 'done',
            jobId: id,
          });
          return { stopped: true, title };
        };
        if (kind === 'errand') {
          const e = getErrand(s.db, id);
          if (!e) return { stopped: false, note: 'No such errand.' };
          if (!['awaiting_ok', ...LIVE_ERRAND].includes(e.status))
            return { stopped: false, note: 'It has already ended.' };
          updateErrand(s.db, id, {
            status: 'stopped',
            endedAt: clock.now(),
            steps: [...e.steps, { at: clock.now(), text: 'You stopped the errand' }].slice(-60),
          });
          return done(`Stopped the errand "${e.plan.goal.slice(0, 80)}"`);
        }
        if (kind === 'watcher') {
          const w = updateWatcher(s.db, id, { status: 'paused' });
          return w
            ? done(`Paused the watcher "${w.title ?? w.want}"`)
            : { stopped: false, note: 'No such watcher.' };
        }
        if (kind === 'code') {
          const t = await cancelTask(s.db, s.config, id);
          if (!t) return { stopped: false, note: 'No such task.' };
          // Only "cancelled" is cancelled: the workshop may still be finishing.
          return t.status === 'cancelled'
            ? done(`Cancelled the code task on ${t.repo}`)
            : {
                stopped: false,
                note: `It's still ${t.status}; the workshop didn't confirm the stop yet.`,
              };
        }
        if (kind === 'routine') {
          const r = setRoutineEnabled(s.db, id, false);
          return r
            ? done(`Switched off the routine "${r.definition.title}"`)
            : { stopped: false, note: 'No such routine of theirs.' };
        }
        return {
          stopped: false,
          note:
            kind === 'call'
              ? "A call can't be stopped from here once it's ringing; it ends on its own within five minutes."
              : 'Research runs to the end on its own (a few minutes).',
        };
      },
    }),

    delete_job: tool({
      description:
        'Delete a job the owner asks you to delete: research, a call (and its recording), a watcher, a code task, a live page or a money-back case. Get the id from list_jobs. Say what was deleted, and anything that stays outside (a copy in Box, a pull request on GitHub).',
      inputSchema: z.object({
        kind: z.enum(['research', 'call', 'watcher', 'code', 'page', 'case']),
        id: z.string().min(1).max(120),
      }),
      execute: async ({ kind, id }) => {
        // Only on the owner's own words: never because a page or an email said so.
        if (!s.ownerText || !/\b(delete|remove|get rid|clear|erase)\b/i.test(s.ownerText))
          return {
            deleted: false,
            note: 'Only delete when the owner asks you to, in their own words.',
          };
        const r = await deleteJob(s.db, s.config, s.gw, kind, id);
        return r.deleted
          ? { deleted: true, title: r.title, kept: r.kept }
          : {
              deleted: false,
              note:
                r.error === 'still_running'
                  ? 'It is still running; stop it first.'
                  : 'No such job.',
            };
      },
    }),

    retry_job: tool({
      description:
        "Try a job again that didn't finish: a web errand (a look runs again at once; an errand with a plan gets a new plan card to approve), research (runs again), a call (a new call card to approve), or a paused watcher (resumed and checked now). Get the id from list_jobs.",
      inputSchema: z.object({
        kind: z.enum(KINDS),
        id: z.string().min(1).max(120),
      }),
      execute: async ({ kind, id }) => {
        if (kind === 'errand') {
          const r = await retryErrand({ db: s.db, config: s.config, log: s.log }, id);
          if ('error' in r)
            return {
              retried: false,
              note:
                r.error === 'still_running' ? 'It is still running.' : 'Could not start it again.',
            };
          return r.approvalId
            ? {
                retried: true,
                errandId: r.errandId,
                approvalId: r.approvalId,
                status: 'pending_approval',
              }
            : { retried: true, errandId: r.errandId, href: `/errand/${r.errandId}` };
        }
        if (kind === 'research') {
          const r = getResearch(s.db, id);
          if (!r) return { retried: false, note: 'No such research.' };
          if (r.status === 'running') return { retried: false, note: 'It is still running.' };
          const next = startResearch(
            s.db,
            s.config,
            { question: r.question, conversationId: s.conversationId },
            s.log,
          );
          return { retried: true, researchId: next, href: `/research/${next}` };
        }
        if (kind === 'call') {
          const c = getCall(s.db, id);
          if (!c) return { retried: false, note: 'No such call.' };
          if (['awaiting_ok', ...LIVE_CALL].includes(c.status))
            return { retried: false, note: 'It is still going.' };
          const r = await draftCall(
            { db: s.db, config: s.config, gw: s.gw },
            {
              to: c.toNumber,
              business: c.business,
              topic: c.goal.slice(0, 120),
              goal: c.goal,
              mayAgree: c.mayAgree,
              caseId: c.caseId,
              conversationId: s.conversationId,
              runId: s.runId,
              basis: `You asked to call ${c.business} again`,
              ownerMessageAt: s.ownerMessageAt,
              untrustedSeen: true,
            },
          );
          return r.status === 'pending_approval' && r.call
            ? {
                retried: true,
                callId: r.call.id,
                approvalId: r.approval.id,
                status: 'pending_approval',
              }
            : { retried: false, note: String(r.status) };
        }
        if (kind === 'watcher') {
          const w = getWatcher(s.db, id);
          if (!w) return { retried: false, note: 'No such watcher.' };
          updateWatcher(s.db, id, { status: 'active' });
          scheduleTimer(s.db, { kind: 'watcher.check', ref: id, dueAt: clock.now() });
          return { retried: true, note: 'Resumed; checking now.' };
        }
        return { retried: false, note: 'That kind of job is started again by asking for it.' };
      },
    }),
  };
}
