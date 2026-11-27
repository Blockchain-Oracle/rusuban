import { type Agent, api } from './api';

/**
 * Web push with VAPID: a service worker (public/sw.js) shows the notification and
 * opens `data.url` on click. On iPhone, web push needs the web app added to the Home Screen.
 */

export type PushState = 'granted' | 'denied' | 'undetermined' | 'unsupported';

const supported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export async function pushState(): Promise<PushState> {
  if (!supported()) return 'unsupported';
  return Notification.permission === 'default'
    ? 'undetermined'
    : (Notification.permission as PushState);
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function enablePush(agent: Agent): Promise<PushState> {
  if (!supported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'undetermined';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>(agent, '/api/push/vapid');
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api(agent, '/api/push/tokens', { body: { kind: 'webpush', subscription: json } });
  return 'granted';
}

/** The service worker opens the URL itself on web. */
export function routePushTaps(_agent: Agent | null): () => void {
  return () => {};
}
