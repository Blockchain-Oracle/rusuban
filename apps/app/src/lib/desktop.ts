import { Platform } from 'react-native';

/**
 * The Mac app (apps/desktop) is this web app in a Tauri window. Inside it, the page can ask the
 * Mac for two things only (its capability allows nothing else): the needs-you count in the menu
 * bar and on the Dock, and a native notification. Everywhere else these do nothing.
 */

type TauriInternals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

function tauri(): TauriInternals | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  return (
    (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__ ?? null
  );
}

export const isDesktop = () => tauri() !== null;

export function setNeedsYou(count: number): void {
  void tauri()
    ?.invoke('set_needs_you', { count: Math.max(0, Math.floor(count)) })
    .catch(() => {});
}

/**
 * Where notifications lead: opened when the window comes forward soon after. The Mac doesn't
 * say which notification was clicked (a click only brings the window forward), so with one
 * waiting it opens that; with several it opens the place that lists them all (Approvals for
 * cards, Home for notes) instead of guessing one.
 */
let pending: { href: string; at: number }[] = [];
const OPEN_WITHIN_MS = 2 * 60_000;

export function notify(title: string, body: string, href: string): void {
  const t = tauri();
  if (!t) return;
  pending = [
    ...pending.filter((p) => Date.now() - p.at < OPEN_WITHIN_MS),
    { href, at: Date.now() },
  ];
  void t.invoke('notify', { title, body }).catch(() => {});
}

/** The window came forward (a notification was clicked): where to go, if one was recent. */
export function takePendingHref(): string | null {
  const recent = pending.filter((p) => Date.now() - p.at < OPEN_WITHIN_MS);
  pending = [];
  const places = [...new Set(recent.map((p) => p.href))];
  if (places.length <= 1) return places[0] ?? null;
  return places.every((h) => h.startsWith('/approval')) ? '/approvals' : '/';
}

type Listener = (event: string, payload: unknown) => void;
let listener: Listener | null = null;

/** The live feed hands its events to the Mac bridge (only inside the Mac app). */
export function onDesktopEvent(fn: Listener): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

export function desktopEvent(event: string, payload: unknown): void {
  if (listener) listener(event, payload);
}
