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

/** Where a notification leads: opened when the window comes forward soon after it showed. */
let pending: { href: string; at: number } | null = null;
const OPEN_WITHIN_MS = 2 * 60_000;

export function notify(title: string, body: string, href: string): void {
  const t = tauri();
  if (!t) return;
  pending = { href, at: Date.now() };
  void t.invoke('notify', { title, body }).catch(() => {});
}

/** The window came forward (a notification was clicked): the place it was about, if recent. */
export function takePendingHref(): string | null {
  const p = pending;
  pending = null;
  return p && Date.now() - p.at < OPEN_WITHIN_MS ? p.href : null;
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
