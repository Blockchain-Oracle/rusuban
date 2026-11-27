import { desc, eq } from 'drizzle-orm';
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
import { conversations } from '../db/schema.ts';
import type { AppEnv, Deps } from './context.ts';

/**
 * Chat. `POST /api/chat` accepts the `useChat` request shape but trusts only the
 * newest user message: history lives on the server, never in what the client sends.
 */
/** A needs-you item the message is about: only its id; the server loads the content. */
const itemRef = z.object({ itemId: z.string().regex(/^[a-z]+:[\w.:@-]{1,200}$/) });
const textPart = z.object({ type: z.literal('text'), text: z.string().min(1).max(20_000) });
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
  }),
]);

export function chatRoutes({ db, worker }: Deps) {
  const app = new Hono<AppEnv>();

  app.post('/chat', async (c) => {
    const parsed = chatBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    let conversationId: string;
    let message: { id: string; text: string; itemId?: string };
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
      message = { id: last.id, text, ...(ref.success ? { itemId: ref.data.itemId } : {}) };
    } else {
      conversationId = ensureConversation(db, parsed.data.conversationId, parsed.data.text);
      message = {
        id: crypto.randomUUID(),
        text: parsed.data.text,
        ...(parsed.data.itemId ? { itemId: parsed.data.itemId } : {}),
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

  /** Resume: the active run from its first chunk, or 204 when nothing is running. */
  app.get('/chat/:id/stream', (c) => {
    const run = activeRun(db, c.req.param('id'));
    if (!run) return c.body(null, 204);
    return runResponse(db, run.id);
  });

  app.get('/conversations', (c) =>
    c.json({
      items: db.select().from(conversations).orderBy(desc(conversations.updatedAt)).limit(50).all(),
    }),
  );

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
