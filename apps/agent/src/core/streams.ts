/**
 * Open long-lived streams, so they can be ended from outside: when their device is revoked
 * through the API, and all at once on shutdown (an open SSE connection would otherwise hold
 * `server.close()` forever). A revoke made from the CLI runs in another process; streams catch
 * that on their next ping check instead.
 */
const open = new Map<string, Set<() => void>>();

/** Registers a stream's close function under its device; returns the unregister function. */
export function trackStream(deviceId: string, close: () => void): () => void {
  let set = open.get(deviceId);
  if (!set) {
    set = new Set();
    open.set(deviceId, set);
  }
  set.add(close);
  return () => {
    set.delete(close);
    if (set.size === 0) open.delete(deviceId);
  };
}

export function closeDeviceStreams(deviceId: string): void {
  for (const close of [...(open.get(deviceId) ?? [])]) close();
}

export function closeAllStreams(): void {
  for (const set of [...open.values()]) for (const close of [...set]) close();
}
