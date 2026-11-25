// Child process for the fault-injection test: approve an email, let the window pass, and run the
// executor with RUSUBAN_FAULT=crash-after-consume so the process dies between consume and send.
import { createGatewayClient } from '@rusuban/sprites';
import { processOutbox } from '../../src/approvals/executor.ts';
import { decide, propose } from '../../src/approvals/store.ts';
import { loadConfig } from '../../src/config.ts';
import { clock } from '../../src/core/clock.ts';
import { openDb } from '../../src/db/client.ts';

const file = process.argv[2] ?? '';
const db = openDb(file);
const config = loadConfig({ NODE_ENV: 'test', COMPOSIO_ACCOUNTS: 'gmail=ca_g' });
const p = propose(db, config, {
  runId: 'r',
  toolCallId: 't',
  conversationId: 'c',
  kind: 'email.send',
  args: { to: ['dana@example.com'], subject: 'x', body: 'y' },
  basis: null,
  ownerMessageAt: 0,
  gate: { verdict: 'ask', reasons: [] },
});
if (p.status !== 'pending_approval') process.exit(2);
decide(db, p.approval.id, 'once', 'dev');
const later = Date.now() + 60_000;
clock.now = () => later;
const gw = createGatewayClient({ connections: [] }, async () => new Response('{}'));
await processOutbox({ db, config, log: () => {} }, gw);
process.exit(0); // not reached when the fault fires
