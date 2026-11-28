import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { getApproval, viewOf } from '../approvals/store.ts';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../core/events.ts';
import { trackStream } from '../core/streams.ts';
import { errands } from '../db/schema.ts';
import { browsers, type Frame, subscribeFrames } from '../modules/errands/browser.ts';
import { getErrand, listErrands, updateErrand } from '../modules/errands/errands.ts';
import type { AppEnv, Deps } from './context.ts';

const inputBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    x: z.number().min(0).max(10_000),
    y: z.number().min(0).max(10_000),
    frameWidth: z.number().min(1).max(10_000),
    frameHeight: z.number().min(1).max(10_000),
  }),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(500) }),
  z.object({ type: z.literal('key'), key: z.enum(['Enter', 'Backspace', 'Tab', 'Escape']) }),
  z.object({ type: z.literal('scroll'), dy: z.number().min(-3_000).max(3_000) }),
  z.object({ type: z.literal('back') }),
]);

/** Web errands: list, detail, live view, take-over. */
export function errandRoutes({ db, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/errands', (c) => c.json({ items: listErrands(db) }));

  app.get('/errands/:id', (c) => {
    const e = getErrand(db, c.req.param('id'));
    if (!e) return c.json({ error: 'not_found' }, 404);
    return c.json({
      errand: e,
      approval: e.approvalId ? viewOf(getApproval(db, e.approvalId)) : null,
    });
  });

  /**
   * The live view: the newest screencast frame, then every new one, as SSE. Frames live in
   * memory only (never in the event log). A held stream keeps the Sprite awake, which the
   * errand's lease does anyway while a browser is open.
   */
  app.get('/errands/:id/live', (c) => {
    const id = c.req.param('id');
    const e = getErrand(db, id);
    if (!e) return c.json({ error: 'not_found' }, 404);
    // A finished errand has no browser: nothing to stream (and nothing to keep the Sprite awake).
    if (!['running', 'waiting_card', 'owner_driving', 'needs_you'].includes(e.status))
      return c.body(null, 204);
    return streamSSE(c, async (stream) => {
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      const untrack = trackStream(c.get('device').id, () => stream.abort());
      // One write in flight at a time; a slow phone gets the newest frame, never a backlog
      //. The end of the browser ends the stream.
      let writing = false;
      let pending: Frame | null | undefined;
      let lastAt = 0;
      const send = async (f: Frame | null): Promise<void> => {
        writing = true;
        try {
          await stream.writeSSE({ event: f ? 'frame' : 'end', data: JSON.stringify(f ?? {}) });
          lastAt = Date.now();
        } catch {
          stream.abort();
        } finally {
          writing = false;
        }
        if (!f) {
          stream.abort();
          return;
        }
        if (pending !== undefined) {
          const next = pending;
          pending = undefined;
          await send(next);
        }
      };
      const unsubscribe = subscribeFrames(id, (f) => {
        if (stream.aborted) return;
        // At most ~4 frames a second; the end always goes out.
        if (f && Date.now() - lastAt < 250) {
          pending = f;
          return;
        }
        if (writing) {
          pending = f;
          return;
        }
        void send(f);
      });
      const ping = setInterval(
        () => void stream.write(': ping\n\n').catch(() => stream.abort()),
        15_000,
      );
      try {
        await closed;
      } finally {
        clearInterval(ping);
        unsubscribe();
        untrack();
      }
    });
  });

  /** Take-over input: only while the owner is driving (or the errand waits for them). */
  app.post('/errands/:id/input', async (c) => {
    const e = getErrand(db, c.req.param('id'));
    if (!e) return c.json({ error: 'not_found' }, 404);
    if (e.status !== 'owner_driving' && e.status !== 'needs_you')
      return c.json({ error: 'not_driving' }, 409);
    const parsed = inputBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const b = browsers.get(e.id);
    if (!b) return c.json({ error: 'no_browser' }, 409);
    try {
      await b.input(parsed.data);
      return c.json({ ok: true });
    } catch (err) {
      log(`[errand] input ${e.id}: ${String(err)}`);
      return c.json({ error: 'input_failed' }, 502);
    }
  });

  const owner = (
    path: string,
    from: string[],
    to: 'owner_driving' | 'running' | 'done' | 'stopped',
    note: string,
  ) =>
    app.post(`/errands/:id/${path}`, (c) => {
      const e = getErrand(db, c.req.param('id'));
      if (!e) return c.json({ error: 'not_found' }, 404);
      if (!from.includes(e.status)) return c.json({ error: 'not_now', status: e.status }, 409);
      const row = updateErrand(db, e.id, {
        status: to,
        ...(to === 'done' || to === 'stopped' ? { endedAt: clock.now() } : {}),
        steps: [...e.steps, { at: clock.now(), text: note }].slice(-60),
      });
      if (to === 'done' || to === 'stopped')
        recordActivity(db, {
          kind: 'errand_ended',
          title: `${to === 'done' ? 'Finished' : 'Stopped'}: ${e.plan.goal.slice(0, 80)}`,
          startedBy: 'you',
          outcome: to === 'done' ? 'done' : 'not_run',
          jobId: e.id,
        });
      return c.json(row);
    });

  owner(
    'takeover',
    ['running', 'needs_you', 'waiting_card'],
    'owner_driving',
    'You took over the browser',
  );
  owner('handback', ['owner_driving', 'needs_you'], 'running', 'You handed the browser back');
  owner('paid', ['owner_driving', 'needs_you'], 'done', 'You paid and finished the errand');
  owner(
    'stop',
    ['awaiting_ok', 'running', 'waiting_card', 'owner_driving', 'needs_you'],
    'stopped',
    'You stopped the errand',
  );

  /** An errand that has ended (done, stopped, failed, or its browser session closed) can go. */
  app.delete('/errands/:id', (c) => {
    const e = getErrand(db, c.req.param('id'));
    if (!e) return c.json({ error: 'not_found' }, 404);
    if (!ENDED.includes(e.status)) return c.json({ error: 'still_running', status: e.status }, 409);
    db.delete(errands).where(eq(errands.id, e.id)).run();
    appendEvent(db, GLOBAL_STREAM, 'errand', { id: e.id, deleted: true });
    recordActivity(db, {
      kind: 'errand_deleted',
      title: `Deleted the errand "${e.plan.goal.slice(0, 80)}"`,
      startedBy: 'you',
      outcome: 'done',
      jobId: e.id,
    });
    return c.json({ ok: true });
  });

  return app;
}

const ENDED: string[] = ['done', 'stopped', 'failed', 'not_started'];
