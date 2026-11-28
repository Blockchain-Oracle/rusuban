/**
 * A request typed on a "start" sheet, handed to the new thread that sends it. Kept in memory and
 * taken once: the words never travel in a URL (they could be read in history or logs).
 */
const pending = new Map<string, string>();

export function setPending(threadId: string, text: string): void {
  pending.set(threadId, text);
}

export function takePending(threadId: string | undefined): string | null {
  if (!threadId) return null;
  const text = pending.get(threadId) ?? null;
  pending.delete(threadId);
  return text;
}
