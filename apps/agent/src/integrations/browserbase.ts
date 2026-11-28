import type { GatewayClient } from '@rusuban/sprites';
import { isCloud } from '../core/mode.ts';

/**
 * Browserbase sessions through the Sprites connector (probe BB1, D26). The session is created
 * and released through the gateway; the browser itself is driven over CDP at the signed
 * `connectUrl`, which is a credential: it stays on the Sprite and is never logged or sent to the
 * app. The hosted live view (`/debug`) is refused by the connector, so the app's live view is
 * built from CDP screencast frames instead.
 */

/** The free plan caps a session at 15 minutes; the runner ends well before that. */
/** One browser session's length: 3 minutes on Rusuban Cloud's shared browser hours. */
export const SESSION_SECONDS = isCloud() ? 3 * 60 : 15 * 60;
export const VIEWPORT = { width: 1280, height: 800 };

export interface Session {
  id: string;
  connectUrl: string;
}

export async function createSession(gw: GatewayClient): Promise<Session> {
  const s = await gw.json<{ id?: string; connectUrl?: string }>('browserbase', '/v1/sessions', {
    method: 'POST',
    retries: 0,
    body: JSON.stringify({
      timeout: SESSION_SECONDS,
      // Browserbase's own recording and session logs are off: neither reaches us through the
      // connector (403, probed 28 Nov), and while the owner drives they would keep a sign-in
      // or payment. The receipt is our own page pictures, taken only while the agent works.
      browserSettings: { viewport: VIEWPORT, recordSession: false, logSession: false },
    }),
  });
  if (!s.id || !s.connectUrl) throw new Error('Browserbase did not return a session');
  return { id: s.id, connectUrl: s.connectUrl };
}

/** Always called when a run ends (browser hours are metered). Errors are swallowed and logged. */
export async function releaseSession(
  gw: GatewayClient,
  id: string,
  log: (m: string) => void,
): Promise<void> {
  try {
    await gw.json('browserbase', `/v1/sessions/${encodeURIComponent(id)}`, {
      method: 'POST',
      retries: 1,
      body: JSON.stringify({ status: 'REQUEST_RELEASE' }),
    });
  } catch (err) {
    log(`[browser] release ${id}: ${String(err)}`);
  }
}
