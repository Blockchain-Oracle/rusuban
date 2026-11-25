import { PINECONE } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import type { Db } from '../../db/client.ts';
import { memories } from '../../db/schema.ts';

/**
 * Memory v1 (PLAN C11, D25): facts per source in Pinecone's integrated index (one namespace per
 * source, Pinecone embeds), mirrored in SQLite with FTS5 for keyword recall and for when Pinecone
 * is unreachable. Forgetting a source deletes its namespace and its rows.
 */

const HEADERS = { 'X-Pinecone-Api-Version': PINECONE.apiVersion };
const base = `/indexes/${PINECONE.memoryIndex}`;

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
  if (gw?.has('pinecone')) {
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
  if (gw?.has('pinecone') && query.trim()) {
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
         where memories_fts match ? and m.deleted_at is null order by rank limit ?`,
      )
      .all(terms, k) as { id: number; source: string; fact: string }[];
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, { ...r });
  }
  // Drop anything forgotten since Pinecone last saw it.
  const live = new Set(
    db
      .select({ id: memories.id })
      .from(memories)
      .where(isNull(memories.deletedAt))
      .all()
      .map((r) => r.id),
  );
  return [...out.values()]
    .filter((m) => live.has(m.id))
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

/** Forget a whole source (C11): Pinecone namespace cleared (deleteAll, D25) and rows marked deleted. */
export async function forgetSource(
  db: Db,
  gw: GatewayClient | null,
  source: string,
): Promise<number> {
  if (gw?.has('pinecone')) {
    await gw.fetch('pinecone', `${base}/vectors/delete`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ deleteAll: true, namespace: source }),
      retries: 0,
    });
  }
  const n = db
    .update(memories)
    .set({ deletedAt: clock.now() })
    .where(and(eq(memories.source, source), isNull(memories.deletedAt)))
    .run().changes;
  recordActivity(db, {
    kind: 'memory_forgotten',
    title: `Forgot everything from ${source} (${n} fact${n === 1 ? '' : 's'})`,
    startedBy: 'you',
    outcome: 'done',
    detail: { source, count: n },
  });
  return n;
}

export const memoryCount = (db: Db) =>
  db.select({ n: sql<number>`count(*)` }).from(memories).where(isNull(memories.deletedAt)).get()
    ?.n ?? 0;
