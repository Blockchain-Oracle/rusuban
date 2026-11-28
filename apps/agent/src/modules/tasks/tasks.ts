import { desc, ne } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/client.ts';
import { calls, cases, codeTasks, errands, miniApps, research, watchers } from '../../db/schema.ts';
import { listConnections } from '../connections/connections.ts';
import { listRoutines } from '../routines/routines.ts';

/**
 * Tasks: everything the agent is working on for the owner, in one list with one status word
 * each (needs your input, ready for you to review, working, idle, done, didn't work), newest
 * first, and what's scheduled next. Each row opens its own page.
 */
export type TaskStatus =
  | 'needs_input'
  | 'ready'
  | 'working'
  | 'idle'
  | 'done'
  | 'failed'
  | 'stopped';

export interface TaskView {
  id: string;
  kind: 'code' | 'errand' | 'watcher' | 'call' | 'page' | 'case' | 'research';
  title: string;
  status: TaskStatus;
  at: number;
  href: string;
}

/** How many of each kind are looked at: enough for a panel, never the whole history. */
const PER_KIND = 25;

const clip = (s: string | null | undefined, n = 90) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function listTasks(db: Db): TaskView[] {
  const out: TaskView[] = [];

  for (const t of db
    .select()
    .from(codeTasks)
    .orderBy(desc(codeTasks.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      t.status === 'ready'
        ? 'ready'
        : t.status === 'queued' || t.status === 'fetching' || t.status === 'running'
          ? 'working'
          : t.status === 'failed'
            ? 'failed'
            : t.status === 'pr_open'
              ? 'done'
              : 'idle';
    out.push({
      id: t.id,
      kind: 'code',
      title: clip(`${t.repo}: ${t.task}`),
      status,
      at: t.updatedAt,
      href: `/code/${t.id}`,
    });
  }

  for (const e of db
    .select()
    .from(errands)
    .orderBy(desc(errands.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      e.status === 'awaiting_ok' || e.status === 'waiting_card' || e.status === 'needs_you'
        ? 'needs_input'
        : e.status === 'running' || e.status === 'owner_driving'
          ? 'working'
          : e.status === 'done'
            ? 'done'
            : e.status === 'failed'
              ? 'failed'
              : e.status === 'stopped' || e.status === 'not_started'
                ? 'stopped'
                : 'idle';
    out.push({
      id: e.id,
      kind: 'errand',
      title: clip(e.plan?.goal ?? 'Web errand'),
      status,
      at: e.updatedAt,
      href: `/errand/${e.id}`,
    });
  }

  for (const w of db
    .select()
    .from(watchers)
    .orderBy(desc(watchers.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      w.status === 'active' ? 'working' : w.status === 'done' ? 'done' : 'idle';
    out.push({
      id: w.id,
      kind: 'watcher',
      title: clip(`Watch ${w.title ?? w.domain}${w.want ? `: ${w.want}` : ''}`),
      status: w.lastError && w.status === 'active' ? 'failed' : status,
      at: w.updatedAt,
      href: `/watcher/${w.id}`,
    });
  }

  for (const c of db.select().from(calls).orderBy(desc(calls.updatedAt)).limit(PER_KIND).all()) {
    const status: TaskStatus =
      c.status === 'awaiting_ok'
        ? 'needs_input'
        : c.status === 'dialing' || c.status === 'in_progress' || c.status === 'processing'
          ? 'working'
          : c.status === 'done'
            ? 'done'
            : 'failed';
    out.push({
      id: c.id,
      kind: 'call',
      title: clip(`Call ${c.business}: ${c.goal}`),
      status,
      at: c.updatedAt,
      href: `/call/${c.id}`,
    });
  }

  for (const a of db
    .select()
    .from(miniApps)
    .where(ne(miniApps.status, 'archived'))
    .orderBy(desc(miniApps.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      a.status === 'building'
        ? 'working'
        : a.status === 'review'
          ? 'ready'
          : a.status === 'published'
            ? 'done'
            : 'failed';
    out.push({
      id: a.id,
      kind: 'page',
      title: clip(a.title),
      status,
      at: a.updatedAt,
      href: `/mini-app/${a.id}`,
    });
  }

  for (const c of db
    .select()
    .from(cases)
    .where(ne(cases.stage, 'dismissed'))
    .orderBy(desc(cases.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      c.stage === 'found' || c.stage === 'drafted'
        ? 'ready'
        : c.stage === 'resolved'
          ? 'done'
          : 'working';
    out.push({
      id: c.id,
      kind: 'case',
      title: clip(`${c.merchant}: ${c.summary}`),
      status,
      at: c.updatedAt,
      href: `/case/${c.id}`,
    });
  }

  for (const r of db
    .select()
    .from(research)
    .orderBy(desc(research.updatedAt))
    .limit(PER_KIND)
    .all()) {
    const status: TaskStatus =
      r.status === 'running' ? 'working' : r.status === 'done' ? 'done' : 'failed';
    out.push({
      id: r.id,
      kind: 'research',
      title: clip(`Research: ${r.question}`),
      status,
      at: r.updatedAt,
      href: `/research/${r.id}`,
    });
  }

  return out.sort((a, b) => b.at - a.at);
}

export interface ScheduledView {
  key: string;
  title: string;
  at: number;
  href: string;
}

/**
 * What runs next: enabled routines and watchers with a next run, soonest first. A check of an
 * account that isn't connected isn't shown (it has nothing to read).
 */
export function listScheduled(db: Db, config?: Pick<Config, 'COMPOSIO_ACCOUNTS'>): ScheduledView[] {
  const live = new Set(
    listConnections(db, config)
      .filter((c) => c.state === 'connected' || c.state === 'error')
      .map((c) => c.id),
  );
  return listRoutines(db)
    .filter((r) => r.enabled && r.nextRunAt && (!r.source || live.has(r.source)))
    .map((r) => ({
      key: r.key,
      title: r.title,
      at: r.nextRunAt as number,
      href: r.href ?? '/you/routines',
    }))
    .sort((a, b) => a.at - b.at)
    .slice(0, 30);
}
