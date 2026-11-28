import type { Db } from '../db/client.ts';
import { clock } from './clock.ts';
import { appendEvent, GLOBAL_STREAM } from './events.ts';

/**
 * "I just made this": the agent started a thread, a research brief, a live page, a watcher, a
 * routine, a code task or a look at a site. The app shows each as a short pop-up the owner can
 * click, so work the agent sets in motion is never invisible.
 */
export type Created =
  | 'thread'
  | 'research'
  | 'page'
  | 'watcher'
  | 'routine'
  | 'code'
  | 'browse'
  | 'file';

export function announce(
  db: Db,
  a: { kind: Created; title: string; href: string; conversationId?: string },
): void {
  appendEvent(db, GLOBAL_STREAM, 'created', {
    kind: a.kind,
    title: a.title.slice(0, 120),
    href: a.href,
    conversationId: a.conversationId ?? null,
    at: clock.now(),
  });
}
