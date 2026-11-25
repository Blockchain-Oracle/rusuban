import { continueAfter } from '../brain/runs.ts';
import { clock } from '../core/clock.ts';
import { sendPush } from '../core/push.ts';
import { onDrain, onTimer } from '../core/worker.ts';
import { processOutbox } from './executor.ts';
import { expireApproval, getApproval } from './store.ts';

/** Reminders at 48 h, expiry at 72 h (PLAN §2.4.9), and the outbox on every drain. */

onTimer('approval.remind', async (timer, { db, config }) => {
  const a = getApproval(db, timer.ref);
  if (a?.status === 'pending' && a.expiresAt > clock.now() && config.PUBLIC_URL) {
    const title = (a.preview as { title?: string }).title ?? a.kind;
    await sendPush(
      db,
      { title: 'Still waiting for your OK', body: title, url: `/approval/${a.id}` },
      { publicUrl: config.PUBLIC_URL },
    );
  }
  return undefined;
});

onTimer('approval.expire', async (timer, { db, kick }) => {
  if (expireApproval(db, timer.ref)) {
    const a = getApproval(db, timer.ref);
    // "Nothing was sent" goes into the conversation; expiry never starts a run (§2.8.15).
    if (a) continueAfter(db, kick ?? (() => undefined), a, 'expired');
  }
  return undefined;
});

onDrain('outbox', (ctx) => processOutbox(ctx));
