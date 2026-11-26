/**
 * The agent's gate (PLAN §2.8.1, Codex S09 #2–#4). Right after a cold start the database may have
 * just been restored from a checkpoint, and while a Rewind is being written nothing may change
 * what goes into its manifest. In both states the worker waits (no timers, sends, runs or pushes),
 * the outbox sends nothing, and the API refuses changes; reads keep working.
 */

export type GateState = 'ready' | 'checking' | 'rewinding';

let state: GateState = 'ready';
let waiters: (() => void)[] = [];

export function setGate(next: GateState): void {
  state = next;
  if (next === 'ready') {
    const go = waiters;
    waiters = [];
    for (const fn of go) fn();
  }
}

export function gateState(): GateState {
  return state;
}

/** True while sends must wait. */
export function sendsHeld(): boolean {
  return state !== 'ready';
}

/** Resolves once the gate is open. */
export function whenReady(): Promise<void> {
  if (state === 'ready') return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}
