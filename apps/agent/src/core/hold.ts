/**
 * Sends wait while the boot-time Rewind check runs (PLAN §2.8.1): a database just restored from a
 * checkpoint may hold queued sends that already went out, and nothing leaves until the manifest
 * in Box has been read and applied.
 */

let held = false;

export function holdSends(on: boolean): void {
  held = on;
}

export function sendsHeld(): boolean {
  return held;
}
