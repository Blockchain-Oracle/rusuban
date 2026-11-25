import type { Outcome } from './executor.ts';
import type { Approval } from './store.ts';

/**
 * Every way a card can end — run (done / not run / may have run), denied, cancelled in the undo
 * window, expired — in one place, for modules that own the card's job (a money-back case moves
 * on when its claim is sent, and goes back to "found" when the owner says no).
 */
export type Settled = Outcome | 'denied' | 'cancelled' | 'expired';
type Listener = (approval: Approval, status: Settled) => void;
const listeners: Listener[] = [];

export function onSettled(fn: Listener): void {
  listeners.push(fn);
}

export function settled(approval: Approval, status: Settled): void {
  for (const fn of listeners) {
    try {
      fn(approval, status);
    } catch (err) {
      console.error(`[settled] ${approval.id}: ${String(err)}`);
    }
  }
}
