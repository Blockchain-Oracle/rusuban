import { router } from 'expo-router';

/**
 * Hand a request to your agent's own thread (Home) from anywhere: the Tasks panel's "Add a
 * task…". Home sends it at once when it's on screen; otherwise it opens Home and sends it there.
 */
type Listener = (text: string) => void;
const listeners = new Set<Listener>();
let pending: string | null = null;

export function onAgentAsk(fn: Listener): () => void {
  listeners.add(fn);
  if (pending) {
    const t = pending;
    pending = null;
    fn(t);
  }
  return () => {
    listeners.delete(fn);
  };
}

export function askAgent(text: string): void {
  const t = text.trim();
  if (!t) return;
  if (listeners.size) {
    for (const l of listeners) l(t);
    return;
  }
  pending = t;
  router.navigate('/');
}
