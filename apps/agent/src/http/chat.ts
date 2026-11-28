import { AGENT_THREAD } from '@rusuban/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  activeRun,
  addUserMessage,
  conversationMessages,
  ensureConversation,
  queueRun,
  runResponse,
} from '../brain/runs.ts';
import { recordActivity } from '../core/activity.ts';
import { appendEvent, GLOBAL_STREAM } from '../core/events.ts';
import { approvals, conversations, messages, runs } from '../db/schema.ts';
import { getFolder } from '../modules/papers/papers.ts';
import { getUpload } from '../modules/uploads/uploads.ts';
import type { AppEnv, Deps } from './context.ts';

/**
 * Chat. `POST /api/chat` accepts the `useChat` request shape but trusts only the
 * newest user message: history lives on the server, never in what the client sends.
 */
/** A needs-you item the message is about: only its id; the server loads the content. */
const itemRef = z.object({ itemId: z.string().regex(/^[a-z]+:[\w.:@-]{1,200}$/) });
/** A file attached in chat (uploaded first; only its id travels with the message). */
const fileRef = z.object({ fileId: z.string().regex(/^file-[a-f0-9-]{6,40}$/) });
/** A Papers folder the message asks about (`@folder` in the box): only its id. */
const folderRef = z.object({ folderId: z.string().regex(/^folder-[a-f0-9-]{6,40}$/) });
const textPart = z.object({ type: z.literal('text'), text: z.string().min(1).max(20_000) });
const startBody = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  text: z.string().trim().min(1).max(4_000),
});

const chatBody = z.union([
  // useChat: { id, messages: UIMessage[], trigger }
  z.object({
    id: z.string().min(1).max(100).optional(),
    messages: z
      .array(
        z.object({
          id: z.string().min(1).max(100),
          role: z.string(),
          parts: z.array(z.unknown()),
          metadata: z.unknown().optional(),
        }),
      )
      .min(1),
  }),
  // curl / simple clients: { conversationId?, text }
  z.object({
    conversationId: z.string().min(1).max(100).optional(),
    text: z.string().trim().min(1).max(20_000),
    /** The item it's about (a reply typed into a notification). */
    itemId: itemRef.shape.itemId.optional(),
    folderId: folderRef.shape.folderId.optional(),
  }),
]);

export function chatRoutes({ db, worker }: Deps) {
  const app = new Hono<AppEnv>();

  app.post('/chat', async (c) => {
    const parsed = chatBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    let conversationId: string;
    let message: {
      id: string;
      text: string;
      itemId?: string;
      fileId?: string;
      folderId?: string;
    };
    if ('messages' in parsed.data) {
      const last = parsed.data.messages.at(-1);
      const text = (last?.parts ?? [])
        .map((p) => textPart.safeParse(p))
        .filter((r) => r.success)
        .map((r) => r.data.text)
        .join('\n');
      if (last?.role !== 'user' || !text)
        return c.json({ error: 'last_message_must_be_user_text' }, 400);
      conversationId = ensureConversation(db, parsed.data.id, text);
      const ref = itemRef.safeParse(last.metadata);
      const file = fileRef.safeParse(last.metadata);
      const folder = folderRef.safeParse(last.metadata);
      message = {
        id: last.id,
        text,
        ...(ref.success ? { itemId: ref.data.itemId } : {}),
        ...(file.success && getUpload(db, file.data.fileId) ? { fileId: file.data.fileId } : {}),
        ...(folder.success && getFolder(db, folder.data.folderId)
          ? { folderId: folder.data.folderId }
          : {}),
      };
    } else {
      conversationId = ensureConversation(db, parsed.data.conversationId, parsed.data.text);
      message = {
        id: crypto.randomUUID(),
        text: parsed.data.text,
        ...(parsed.data.itemId ? { itemId: parsed.data.itemId } : {}),
        ...(parsed.data.folderId && getFolder(db, parsed.data.folderId)
          ? { folderId: parsed.data.folderId }
          : {}),
      };
    }
    addUserMessage(db, conversationId, message);
    const run = queueRun(db, conversationId, 'you');
    void worker.kick('chat');
    const res = runResponse(db, run.id);
    res.headers.set('x-conversation-id', conversationId);
    res.headers.set('x-run-id', run.id);
    return res;
  });

  /**
   * Start a job in words (the start sheets): the thread, its first message and the queued run
   * are written together, keyed by the id the app made. Sent twice (a dropped answer, a retry),
   * it reopens the same thread and starts nothing new, so a start is never lost or doubled.
   */
  app.post('/threads', async (c) => {
    const p = startBody.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return c.json({ error: 'bad_request' }, 400);
    const { id, text } = p.data;
    const first = `${id}-start`;
    // The same id with other words (edited after a dropped answer) is a new start, not this one.
    const had = db.select().from(messages).where(eq(messages.id, first)).get();
    const hadText = (had?.parts as { type: string; text?: string }[] | undefined)?.find(
      (p) => p.type === 'text',
    )?.text;
    if (had && hadText !== text) return c.json({ error: 'different_text' }, 409);
    // An id that names a thread already in use (not this start's) is never joined.
    if (
      !had &&
      db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, id)).get()
    )
      return c.json({ error: 'id_in_use' }, 409);
    const started = db.transaction(() => {
      ensureConversation(db, id, text);
      if (db.select({ id: messages.id }).from(messages).where(eq(messages.id, first)).get())
        return false;
      addUserMessage(db, id, { id: first, text });
      queueRun(db, id, 'you');
      return true;
    });
    if (started) void worker.kick('start');
    return c.json({ conversationId: id, started });
  });

  /** Resume: the active run from its first chunk, or 204 when nothing is running. */
  app.get('/chat/:id/stream', (c) => {
    const run = activeRun(db, c.req.param('id'));
    if (!run) return c.body(null, 204);
    return runResponse(db, run.id);
  });

  app.get('/conversations', (c) => {
    // Which threads are answering right now (a thread the agent started shows "Working").
    const busy = new Set(
      db
        .select({ id: runs.conversationId })
        .from(runs)
        .where(inArray(runs.status, ['queued', 'running']))
        .all()
        .map((r) => r.id),
    );
    return c.json({
      items: db
        .select()
        .from(conversations)
        .orderBy(desc(conversations.updatedAt))
        .limit(50)
        .all()
        .map((row) => ({ ...row, working: busy.has(row.id) })),
    });
  });

  /**
   * Delete a thread: its messages go; runs, cards and the activity log stay (they are the record
   * of what the agent did). The agent's own thread can't be deleted, nor one that is mid-answer
   * or still has a card waiting for your OK (deciding it would bring the thread back).
   */
  app.delete('/conversations/:id', (c) => {
    const id = c.req.param('id');
    if (id === AGENT_THREAD.id) return c.json({ error: 'agent_thread' }, 400);
    const conv = db.select().from(conversations).where(eq(conversations.id, id)).get();
    if (!conv) return c.json({ error: 'not_found' }, 404);
    if (activeRun(db, id)) return c.json({ error: 'busy' }, 409);
    const waiting = db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.conversationId, id), eq(approvals.status, 'pending')))
      .get();
    if (waiting) return c.json({ error: 'card_waiting' }, 409);
    db.transaction((tx) => {
      tx.delete(messages).where(eq(messages.conversationId, id)).run();
      tx.update(runs).set({ conversationId: null }).where(eq(runs.conversationId, id)).run();
      tx.delete(conversations).where(eq(conversations.id, id)).run();
    });
    recordActivity(db, {
      kind: 'thread_deleted',
      title: `Deleted the thread "${conv.title ?? 'New thread'}"`,
      startedBy: 'you',
      outcome: 'done',
      hideFromLiveView: true,
    });
    appendEvent(db, GLOBAL_STREAM, 'conversation', { id, deleted: true });
    return c.json({ ok: true });
  });

  app.get('/conversations/:id/messages', (c) => {
    const id = c.req.param('id');
    if (!db.select().from(conversations).where(eq(conversations.id, id)).get())
      return c.json({ error: 'not_found' }, 404);
    // `?last=N`: only the newest N (the Mac app reads the note it is about to show).
    const last = Number(c.req.query('last'));
    const items = conversationMessages(db, id);
    return c.json({ items: last > 0 && last < 100 ? items.slice(-last) : items });
  });

  return app;
}
