import { and, desc, eq, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Db } from '../../db/client.ts';
import {
  activity,
  calls,
  cases,
  codeTasks,
  conversations,
  errands,
  items,
  memories,
  messages,
  miniApps,
  routines,
  watchers,
} from '../../db/schema.ts';

/**
 * Search ⌘K: one box over threads, items, jobs (cases, calls, errands, watchers,
 * code tasks, mini-apps), routines, memory and activity. Every word must appear (in any of a
 * row's fields), matched as a substring, so "spot" finds Spotify; the data is small, so a scan
 * with a cap per kind is fast and needs no index to keep in step.
 */

export interface SearchHit {
  kind:
    | 'thread'
    | 'item'
    | 'case'
    | 'call'
    | 'errand'
    | 'watcher'
    | 'code'
    | 'app'
    | 'routine'
    | 'memory'
    | 'activity';
  id: string;
  title: string;
  sub: string | null;
  at: number;
  href: string;
  logo?: string | null;
}

const PER_KIND = 6;
const ITEM_LOGO: Record<string, string> = {
  gmail: 'gmail',
  calendar: 'google-calendar',
  drive: 'google-drive',
  slack: 'slack',
  box: 'box',
};

function words(q: string): string[] {
  return (
    q
      .toLowerCase()
      .match(/[\p{L}\p{N}@.'-]{2,}/gu)
      ?.slice(0, 6) ?? []
  );
}

/** Every word in at least one of the columns. */
function allWords(ws: string[], cols: (SQLiteColumn | SQL)[]): SQL | undefined {
  return and(
    ...ws.map((w) => {
      const like = `%${w.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      return or(...cols.map((c) => sql`lower(coalesce(${c}, '')) like ${like} escape '\\'`));
    }),
  );
}

export function search(db: Db, q: string): SearchHit[] {
  const ws = words(q);
  if (!ws.length) return [];
  const hits: SearchHit[] = [];

  // Threads: by their title, or by what the owner wrote in them (their own words, not the
  // agent's or a page's), newest first, once each.
  const threads = new Map<string, { title: string | null; at: number }>();
  for (const r of db
    .select({ id: conversations.id, title: conversations.title, at: conversations.updatedAt })
    .from(conversations)
    .where(allWords(ws, [conversations.title]))
    .orderBy(desc(conversations.updatedAt))
    .limit(PER_KIND)
    .all())
    threads.set(r.id, { title: r.title, at: r.at });
  for (const r of db
    .select({ id: conversations.id, title: conversations.title, at: conversations.updatedAt })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.role, 'user'), allWords(ws, [messages.parts])))
    .orderBy(desc(conversations.updatedAt))
    .limit(PER_KIND * 3)
    .all())
    if (!threads.has(r.id) && threads.size < PER_KIND)
      threads.set(r.id, { title: r.title, at: r.at });
  for (const [id, t] of threads)
    hits.push({
      kind: 'thread',
      id,
      title: t.title ?? 'A thread',
      sub: 'Thread',
      at: t.at,
      href: id === 'agent' ? '/' : `/chat/${id}`,
    });

  for (const r of db
    .select()
    .from(items)
    .where(allWords(ws, [items.title, items.sender, items.senderAddress, items.preview]))
    .orderBy(desc(items.occurredAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'item',
      id: r.id,
      title: r.title,
      sub: r.sender ?? r.source,
      at: r.occurredAt,
      href: `/item/${r.id}`,
      logo: ITEM_LOGO[r.source] ?? null,
    });

  for (const r of db
    .select()
    .from(cases)
    .where(allWords(ws, [cases.merchant, cases.summary]))
    .orderBy(desc(cases.updatedAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'case',
      id: r.id,
      title: r.merchant,
      sub: r.summary,
      at: r.updatedAt,
      href: `/case/${r.id}`,
    });

  for (const r of db
    .select()
    .from(calls)
    .where(allWords(ws, [calls.business, calls.goal]))
    .orderBy(desc(calls.createdAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'call',
      id: r.id,
      title: `Call ${r.business}`,
      sub: r.goal,
      at: r.createdAt,
      href: `/call/${r.id}`,
    });

  for (const r of db
    .select()
    .from(errands)
    .where(allWords(ws, [sql`json_extract(${errands.plan}, '$.goal')`, errands.result]))
    .orderBy(desc(errands.updatedAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'errand',
      id: r.id,
      title: r.plan.goal,
      sub: r.result,
      at: r.updatedAt,
      href: `/errand/${r.id}`,
    });

  for (const r of db
    .select()
    .from(watchers)
    .where(allWords(ws, [watchers.title, watchers.want, watchers.domain]))
    .orderBy(desc(watchers.createdAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'watcher',
      id: r.id,
      title: r.title ?? r.domain,
      sub: r.want,
      at: r.createdAt,
      href: `/watcher/${r.id}`,
    });

  for (const r of db
    .select()
    .from(codeTasks)
    .where(allWords(ws, [codeTasks.task, codeTasks.repo, codeTasks.summary]))
    .orderBy(desc(codeTasks.createdAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'code',
      id: r.id,
      title: r.summary ?? r.task,
      sub: r.repo,
      at: r.createdAt,
      href: `/code/${r.id}`,
      logo: 'github',
    });

  for (const r of db
    .select()
    .from(miniApps)
    .where(allWords(ws, [miniApps.title, miniApps.want]))
    .orderBy(desc(miniApps.createdAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'app',
      id: r.id,
      title: r.title,
      sub: r.want,
      at: r.createdAt,
      href: `/mini-app/${r.id}`,
    });

  for (const r of db
    .select()
    .from(routines)
    .where(
      and(
        isNull(routines.deletedAt),
        allWords(ws, [
          sql`json_extract(${routines.definition}, '$.title')`,
          sql`json_extract(${routines.definition}, '$.prompt')`,
        ]),
      ),
    )
    .orderBy(desc(routines.updatedAt))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'routine',
      id: r.id,
      title: r.definition.title,
      sub: r.definition.prompt,
      at: r.updatedAt,
      href: '/you/routines',
    });

  for (const r of db
    .select()
    .from(memories)
    .where(and(isNull(memories.deletedAt), allWords(ws, [memories.fact])))
    .orderBy(desc(memories.id))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'memory',
      id: String(r.id),
      title: r.fact,
      sub: r.source,
      at: r.createdAt,
      href: `/you/memory?source=${encodeURIComponent(r.source)}`,
    });

  for (const r of db
    .select()
    .from(activity)
    .where(and(sql`${activity.kind} != 'tick'`, allWords(ws, [activity.title, activity.basis])))
    .orderBy(desc(activity.id))
    .limit(PER_KIND)
    .all())
    hits.push({
      kind: 'activity',
      id: String(r.id),
      title: r.title,
      sub: r.basis,
      at: r.at,
      href: `/you/activity?q=${encodeURIComponent(q.slice(0, 60))}`,
    });

  return hits;
}
