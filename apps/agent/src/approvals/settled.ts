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

type Replaced = (before: Approval, after: Approval) => void;
const replacedListeners: Replaced[] = [];

/** An edit replaced a card with a new one (§2.4.6): whoever tracked the old card follows the new. */
export function onReplaced(fn: Replaced): void {
  replacedListeners.push(fn);
}

export function replaced(before: Approval, after: Approval): void {
  for (const fn of replacedListeners) {
    try {
      fn(before, after);
    } catch (err) {
      console.error(`[replaced] ${before.id}: ${String(err)}`);
    }
  }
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
