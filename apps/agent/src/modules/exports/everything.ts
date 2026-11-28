import { asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { conversations, messages, research } from '../../db/schema.ts';
import { cellText } from '../tables/cells.ts';
import { listTables } from '../tables/tables.ts';

/** Limits so the document stays readable (and quick) for a busy agent. */
const THREADS = 40;
const LINES = 60;
const TABLE_ROWS = 50;

/** What a trial holds, gathered for its PDF: threads' words, research answers, tables. */
export function everything(db: Db) {
  const threads = db
    .select()
    .from(conversations)
    .orderBy(desc(conversations.updatedAt))
    .limit(THREADS)
    .all()
    .map((c) => ({
      title: c.title ?? (c.id === 'agent' ? 'Your agent’s thread' : 'A thread'),
      lines: db
        .select({ role: messages.role, parts: messages.parts })
        .from(messages)
        .where(eq(messages.conversationId, c.id))
        .orderBy(asc(messages.createdAt))
        .limit(LINES)
        .all()
        .map((m) => ({
          who: m.role === 'user' ? ('you' as const) : ('agent' as const),
          text: (m.parts as { type?: string; text?: string }[])
            .filter((p) => p.type === 'text' && p.text)
            .map((p) => p.text)
            .join('\n')
            .trim(),
        }))
        .filter((l) => l.text),
    }))
    .filter((t) => t.lines.length);
  const studies = db
    .select({ question: research.question, brief: research.brief })
    .from(research)
    .orderBy(desc(research.createdAt))
    .all()
    .map((r) => ({ question: r.question, answer: r.brief?.answer ?? null }));
  const tables = listTables(db, 30).map((t) => {
    const cols = t.columns.filter((c) => c.key !== 'currency' && c.key !== 'paperId');
    return {
      title: t.title,
      columns: cols.map((c) => c.label),
      rows: t.rows
        .slice(0, TABLE_ROWS)
        .map((r) => cols.map((c) => cellText(r[c.key], c.type, r.currency))),
    };
  });
  return { threads, research: studies, tables };
}
