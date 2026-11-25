import { createHash, createHmac } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { clock } from '../src/core/clock.ts';
import { createWorker } from '../src/core/worker.ts';
import { openDb } from '../src/db/client.ts';

export const PUBLIC_URL = 'https://agent.test';
export const SIGNING = { current: 'sig_current_test_key', next: 'sig_next_test_key' };

export function setup(env: Record<string, string> = {}) {
  const db = openDb(':memory:');
  const config = loadConfig({
    PUBLIC_URL,
    QSTASH_CURRENT_SIGNING_KEY: SIGNING.current,
    QSTASH_NEXT_SIGNING_KEY: SIGNING.next,
    NODE_ENV: 'test',
    ...env,
  });
  const log = () => {};
  const worker = createWorker({ db, config, log });
  const app = createApp({ db, config, worker, log });
  return { db, config, worker, app };
}

/** Moves the shared clock; returns a restore function. */
export function freezeClock(at: number): { set: (t: number) => void; restore: () => void } {
  const original = clock.now;
  let now = at;
  clock.now = () => now;
  return {
    set: (t) => {
      now = t;
    },
    restore: () => {
      clock.now = original;
    },
  };
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

/** Signs like QStash: an HS256 JWT over {iss, sub: url, body: base64url(sha256(body))}. */
export function qstashSignature(opts: { key: string; url: string; body: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: 'Upstash',
      sub: opts.url,
      iat: now,
      nbf: now,
      exp: now + 300,
      jti: `jwt_${Math.random().toString(36).slice(2)}`,
      body: b64url(createHash('sha256').update(opts.body).digest()),
    }),
  );
  const sig = b64url(createHmac('sha256', opts.key).update(`${header}.${claims}`).digest());
  return `${header}.${claims}.${sig}`;
}
