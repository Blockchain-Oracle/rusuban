import { AGENT_THREAD, MS } from '@rusuban/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import { loadBrain } from '../../brain/models.ts';
import { clock } from '../../core/clock.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { onDrain } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { items } from '../../db/schema.ts';
import type { Item } from '../items/store.ts';
import {
  ensureAgentThread,
  hasNote,
  isRepeat,
  postItemNote,
  postNote,
  relatedItems,
  writeItemNote,
} from './notes.ts';

/**
 * The agent thread's first day: a welcome note that says what lands here, then notes for what
 * already needs the owner (the last few days), so the thread starts with their real life, not
 * an empty screen. Each runs once.
 */

const WELCOMED = 'agent.thread.welcomed';
const BACKFILLED = 'agent.thread.backfilled';
const BACKFILL_DAYS = 3;
const BACKFILL_MAX = 8;

export function ensureAgentThreadAtBoot(db: Db): void {
  ensureAgentThread(db);
  if (getSetting<boolean>(db, WELCOMED)) return;
  postNote(
    db,
    "I'm Rusuban, your agent on its own computer. I read what you connect, tell you here what matters, and get the next step ready on my own: the reply, the claim, the research. Nothing leaves without your OK. Ask me anything below, or try a starter.",
    { kind: 'welcome', title: 'Rusuban', actions: ['ask'] },
  );
  setSetting(db, WELCOMED, true);
}

onDrain('notes-backfill', async (ctx) => {
  if (getSetting<boolean>(ctx.db, BACKFILLED)) return 0;
  const brain = await loadBrain(ctx.db, ctx.config, ctx.log);
  if (!brain) return 0;
  const recent = ctx.db
    .select()
    .from(items)
    .where(
      and(
        eq(items.bucket, 'needs_you'),
        eq(items.status, 'open'),
        gt(items.occurredAt, clock.now() - BACKFILL_DAYS * MS.day),
      ),
    )
    .orderBy(desc(items.occurredAt))
    .limit(BACKFILL_MAX)
    .all()
    .reverse() as Item[];
  let n = 0;
  // Marked finished only after the loop: a restart halfway resumes, and items already noted
  // (by triage, or before the restart) are skipped.
  for (const item of recent) {
    if (hasNote(ctx.db, item.id) || isRepeat(ctx.db, item)) continue;
    const related = relatedItems(ctx.db, item);
    let written = await writeItemNote(brain.fast, item, 'needs_you', related);
    if (!written && brain.fastBackup)
      written = await writeItemNote(brain.fastBackup, item, 'needs_you', related);
    if (!written) continue;
    if (hasNote(ctx.db, item.id)) continue; // triage got there while this one was written
    postItemNote(ctx.db, item, 'needs_you', written);
    n++;
  }
  setSetting(ctx.db, BACKFILLED, true);
  if (n === 0 && recent.length === 0)
    postNote(
      ctx.db,
      'Nothing needs you from the last few days. I will post here as things come in.',
      {
        kind: 'brief',
        title: 'All clear',
      },
    );
  return n;
});

export const AGENT_THREAD_ID = AGENT_THREAD.id;
