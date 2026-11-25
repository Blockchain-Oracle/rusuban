import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { SPRITES_API } from '@rusuban/shared';

/** True when running inside a Sprite (the management socket exists). */
export function insideSprite(): boolean {
  return existsSync(SPRITES_API.managementSocket);
}

export interface SocketResponse {
  status: number;
  body: string;
}

/**
 * Plain HTTP over the Sprite management socket (`/.sprite/api.sock`, virtual host `sprite`),
 * used by the Tasks API (leases) and checkpoints.
 */
export async function socketRequest(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<SocketResponse> {
  try {
    return await socketRequestOnce(method, path, body);
  } catch (err) {
    // Right after the Sprite wakes, the management socket may still be coming back: one retry.
    if (!RETRYABLE_CODES.has((err as NodeJS.ErrnoException).code ?? '')) throw err;
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    return socketRequestOnce(method, path, body);
  }
}

const RETRYABLE_CODES = new Set(['EPIPE', 'ECONNRESET', 'ECONNREFUSED', 'ENOENT']);
const RETRY_DELAY_MS = 250;

function socketRequestOnce(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<SocketResponse> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        socketPath: SPRITES_API.managementSocket,
        // No pooled keep-alive socket: one kept from before a pause is dead after the wake (EPIPE).
        agent: false,
        path,
        method,
        headers: {
          host: SPRITES_API.managementHost,
          ...(payload
            ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
