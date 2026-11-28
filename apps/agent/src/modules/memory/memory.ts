import { PINECONE } from '@rusuban/shared';
import { type GatewayClient, GatewayError } from '@rusuban/sprites';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { isCloud } from '../../core/mode.ts';
import { offNow } from '../../core/sources.ts';
import type { Db } from '../../db/client.ts';
import { memories } from '../../db/schema.ts';

/** Pinecone holds the owner's memory; Cloud workspaces share the key, so they keep memory locally. */
const usePinecone = <T extends { has(p: string): boolean }>(gw: T | null | undefined): gw is T =>
  !isCloud() && Boolean(gw?.has('pinecone'));

/**
 * Memory v1: facts per source in Pinecone's integrated index (one namespace per
 * source, Pinecone embeds), mirrored in SQLite with FTS5 for keyword recall and for when Pinecone
 * is unreachable. Forgetting a source deletes its namespace and its rows.
 */

const HEADERS = { 'X-Pinecone-Api-Version': PINECONE.apiVersion };
const base = `/indexes/${PINECONE.memoryIndex}`;

/** Every device's Memory screen refreshes when facts change. */
function announce(db: Db, source: string): void {
  appendEvent(db, GLOBAL_STREAM, 'memory', { source });
}

export interface Remembered {
  id: number;
  source: string;
  fact: string;
  score?: number;
}

export async function remember(
  db: Db,
  gw: GatewayClient | null,
  input: { source: string; fact: string; provenance?: Record<string, unknown> },
): Promise<Remembered> {
  // A source disconnected while this was being worked out keeps nothing.
  if (offNow(input.source)) return { id: -1, source: input.source, fact: '' };
  const fact = input.fact.trim().slice(0, 600);
  const dup = db
    .select()
    .from(memories)
    .where(
      and(eq(memories.source, input.source), eq(memories.fact, fact), isNull(memories.deletedAt)),
    )
    .get();
  if (dup) return { id: dup.id, source: dup.source, fact: dup.fact };
  const row = db
    .insert(memories)
    .values({ source: input.source, fact, provenance: input.provenance ?? {} })
    .returning()
    .get();
  announce(db, input.source);
  if (usePinecone(gw)) {
    const pineconeId = `m${row.id}`;
    try {
      await gw.fetch(
        'pinecone',
        `${base}/records/namespaces/${encodeURIComponent(input.source)}/upsert`,
        {
          method: 'POST',
          headers: { ...HEADERS, 'content-type': 'application/x-ndjson' },
          body: `${JSON.stringify({ _id: pineconeId, [PINECONE.textField]: fact, source: input.source })}\n`,
          retries: 1,
        },
      );
      db.update(memories).set({ pineconeId }).where(eq(memories.id, row.id)).run();
    } catch {
      // SQLite + FTS still hold it; the Memory screen shows it as local-only.
    }
  }
  return { id: row.id, source: row.source, fact: row.fact };
}

interface SearchHit {
  _id: string;
  _score: number;
  fields?: Record<string, unknown>;
}

/** Semantic search in Pinecone across the given namespaces, merged with FTS5 keyword hits. */
export async function recall(
  db: Db,
  gw: GatewayClient | null,
  query: string,
  opts: { sources?: string[]; k?: number } = {},
): Promise<Remembered[]> {
  const k = opts.k ?? 5;
  const sources = opts.sources ?? knownSources(db);
  const out = new Map<number, Remembered>();
  if (usePinecone(gw) && query.trim()) {
    const results = await Promise.all(
      sources.map(async (ns) => {
        try {
          const res = await gw.json<{ result?: { hits?: SearchHit[] } }>(
            'pinecone',
            `${base}/records/namespaces/${encodeURIComponent(ns)}/search`,
            {
              method: 'POST',
              headers: HEADERS,
              body: JSON.stringify({
                query: { inputs: { text: query }, top_k: k },
                fields: [PINECONE.textField],
              }),
            },
          );
          return (res.result?.hits ?? []).map((h) => ({ ns, h }));
        } catch {
          return [];
        }
      }),
    );
    for (const { ns, h } of results.flat()) {
      const id = Number(h._id.replace(/^m/, ''));
      if (!Number.isFinite(id)) continue;
      out.set(id, {
        id,
        source: ns,
        fact: String(h.fields?.[PINECONE.textField] ?? ''),
        score: h._score,
      });
    }
  }
  const terms = query
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g)
    ?.slice(0, 8)
    .map((t) => `"${t}"`)
    .join(' OR ');
  if (terms) {
    const rows = db.$client
      .prepare(
        `select m.id, m.source, m.fact from memories_fts f join memories m on m.id = f.rowid
         where memories_fts match ? and m.deleted_at is null and m.off_at is null
         order by rank limit ?`,
      )
      .all(terms, k) as { id: number; source: string; fact: string }[];
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, { ...r });
  }
  // The text comes from SQLite, never from Pinecone: an edit that didn't reach Pinecone must not
  // bring the old wording back, and anything forgotten or switched off drops out.
  const ids = [...out.keys()];
  const rows = ids.length
    ? db
        .select({ id: memories.id, source: memories.source, fact: memories.fact })
        .from(memories)
        .where(and(inArray(memories.id, ids), isNull(memories.deletedAt), isNull(memories.offAt)))
        .all()
    : [];
  return rows
    .map((r) => ({ ...r, score: out.get(r.id)?.score }))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, k);
}

export function knownSources(db: Db): string[] {
  return db
    .selectDistinct({ source: memories.source })
    .from(memories)
    .where(isNull(memories.deletedAt))
    .all()
    .map((r) => r.source);
}

/**
 * Clears one Pinecone namespace for good. `cleared` once Pinecone confirmed it (or it never
 * existed), `none` when this agent has no Pinecone, `unknown` when it can't tell (no gateway).
 * A failure throws: the caller keeps it to try again.
 */
export async function clearNamespace(
  gw: GatewayClient | null,
  namespace: string,
): Promise<'cleared' | 'none' | 'unknown'> {
  if (!gw) return 'unknown';
  if (!usePinecone(gw)) return 'none';
  await deleteVectors(gw, namespace, 'all');
  return 'cleared';
}

/** Removes Pinecone records: some ids in a namespace, or the whole namespace. */
async function deleteVectors(
  gw: GatewayClient | null,
  namespace: string,
  ids: string[] | 'all',
): Promise<void> {
  if (!usePinecone(gw)) return;
  if (ids !== 'all' && ids.length === 0) return;
  try {
    await gw.fetch('pinecone', `${base}/vectors/delete`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify(ids === 'all' ? { deleteAll: true, namespace } : { ids, namespace }),
      retries: 0,
    });
  } catch (err) {
    // A namespace that never held anything doesn't exist (404): nothing to delete.
    if (err instanceof GatewayError && err.status === 404) return;
    throw err;
  }
}

/**
 * Forget a whole source: its Pinecone namespace cleared and its rows deleted here (the
 * FTS index drops them through its triggers). Irreversible, and the card says so.
 */
export async function forgetSource(
  db: Db,
  gw: GatewayClient | null,
  source: string,
  startedBy: 'you' | 'system' = 'you',
): Promise<number> {
  await deleteVectors(gw, source, 'all');
  const n = db.delete(memories).where(eq(memories.source, source)).run().changes;
  announce(db, source);
  recordActivity(db, {
    kind: 'memory_forgotten',
    title: `Forgot everything from ${source} (${n} fact${n === 1 ? '' : 's'})`,
    startedBy,
    outcome: 'done',
    source,
    detail: { source, count: n },
  });
  return n;
}

export type MemoryRow = typeof memories.$inferSelect;

/** The Memory screen: live facts, newest first, by source and words. */
export function listMemories(
  db: Db,
  opts: { source?: string; q?: string; limit?: number } = {},
): MemoryRow[] {
  const words =
    (opts.q ?? '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{2,}/gu)
      ?.slice(0, 6) ?? [];
  return db
    .select()
    .from(memories)
    .where(
      and(
        isNull(memories.deletedAt),
        opts.source ? eq(memories.source, opts.source) : undefined,
        ...words.map((w) => sql`lower(${memories.fact}) like ${`%${w}%`}`),
      ),
    )
    .orderBy(desc(memories.id))
    .limit(opts.limit ?? 200)
    .all();
}

export function memorySources(db: Db): { source: string; count: number; off: number }[] {
  return db
    .select({
      source: memories.source,
      count: sql<number>`count(*)`,
      off: sql<number>`sum(case when ${memories.offAt} is not null then 1 else 0 end)`,
    })
    .from(memories)
    .where(isNull(memories.deletedAt))
    .groupBy(memories.source)
    .all();
}

function getMemory(db: Db, id: number): MemoryRow | undefined {
  return db
    .select()
    .from(memories)
    .where(and(eq(memories.id, id), isNull(memories.deletedAt)))
    .get();
}

/** Edit a fact: the text here and in Pinecone (same record id, re-embedded). */
export async function editMemory(
  db: Db,
  gw: GatewayClient | null,
  id: number,
  fact: string,
): Promise<MemoryRow | null> {
  const cur = getMemory(db, id);
  if (!cur) return null;
  const text = fact.trim().slice(0, 600);
  const row = db
    .update(memories)
    .set({ fact: text, provenance: { ...cur.provenance, editedByOwner: clock.now() } })
    .where(eq(memories.id, id))
    .returning()
    .get();
  announce(db, cur.source);
  if (usePinecone(gw) && cur.pineconeId) {
    try {
      await gw.fetch(
        'pinecone',
        `${base}/records/namespaces/${encodeURIComponent(cur.source)}/upsert`,
        {
          method: 'POST',
          headers: { ...HEADERS, 'content-type': 'application/x-ndjson' },
          body: `${JSON.stringify({ _id: cur.pineconeId, [PINECONE.textField]: text, source: cur.source })}\n`,
          retries: 1,
        },
      );
    } catch {
      // The local text is the truth; recall filters by it.
    }
  }
  return row;
}

/** In use / Off: an off fact is kept and shown, never recalled. */
export function setMemoryOff(db: Db, id: number, off: boolean): MemoryRow | null {
  const cur = getMemory(db, id);
  if (!cur) return null;
  const row = db
    .update(memories)
    .set({ offAt: off ? clock.now() : null })
    .where(eq(memories.id, id))
    .returning()
    .get();
  announce(db, cur.source);
  return row;
}

/** Forget one fact, here and in Pinecone. */
export async function forgetMemory(db: Db, gw: GatewayClient | null, id: number): Promise<boolean> {
  const cur = getMemory(db, id);
  if (!cur) return false;
  if (cur.pineconeId) await deleteVectors(gw, cur.source, [cur.pineconeId]);
  db.delete(memories).where(eq(memories.id, id)).run();
  announce(db, cur.source);
  recordActivity(db, {
    kind: 'memory_forgotten',
    title: 'Forgot a fact',
    startedBy: 'you',
    outcome: 'done',
    source: cur.source,
    detail: { memoryId: id },
  });
  return true;
}

export const memoryCount = (db: Db) =>
  db.select({ n: sql<number>`count(*)` }).from(memories).where(isNull(memories.deletedAt)).get()
    ?.n ?? 0;
