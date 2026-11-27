import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GatewayClient } from '@rusuban/sprites';
import { agentmailReplyKind, replyTarget } from '../src/approvals/kinds-visitor.ts';
import { setSetting } from '../src/core/settings.ts';
import { upsertItem } from '../src/modules/items/store.ts';
import { setup } from './helpers.ts';

/** A gateway that answers AgentMail message lookups from a map. */
function fakeGw(messages: Record<string, { from: string; subject: string }>): GatewayClient {
  return {
    has: () => true,
    json: async (_p: string, path: string) => {
      const id = decodeURIComponent(path.split('/').pop() ?? '');
      const m = messages[id];
      if (!m) throw new Error('404');
      return { message_id: id, ...m };
    },
  } as unknown as GatewayClient;
}

test('visitor replies always ask and bind to the sender AgentMail reports', async () => {
  const { db, config } = setup();
  setSetting(db, 'agentmail.inbox', { inboxId: 'in-1', email: 'rusuban@agentmail.to' });
  const gw = fakeGw({
    'm-1': { from: 'Judge Person <judge@example.com>', subject: 'Hello' },
    'm-9': { from: 'Someone Else <else@example.com>', subject: 'Not ours' },
  });
  // Only mail this agent received can be answered (a shared inbox holds other agents' mail).
  upsertItem(db, {
    source: 'agentmail',
    externalId: 'm-1',
    title: 'Hello',
    occurredAt: Date.now(),
    detail: {},
  });
  assert.equal(
    await agentmailReplyKind.resolve?.({ messageId: 'm-9', body: 'x' }, { gw, config, db }),
    null,
  );
  assert.equal(
    agentmailReplyKind.floor?.({ messageId: 'm-1', body: 'x' }),
    'Replies to visitors always ask.',
  );
  const r = await agentmailReplyKind.resolve?.(
    { messageId: 'm-1', body: 'Thanks!' },
    { gw, config, db },
  );
  assert.deepEqual(r?.recipients, ['judge@example.com']);
  assert.equal(r?.binding.to, 'judge@example.com');
  assert.ok(r?.fields.some((f) => f.label === 'From' && f.value === 'rusuban@agentmail.to'));
  // Gone before sending: not run.
  const gone = await agentmailReplyKind.revalidate?.(
    { binding: { inboxId: 'in-1', messageId: 'm-2' } },
    { gw, config, db },
  );
  assert.equal(gone, 'The visitor message is gone.');
  // No inbox known: no card.
  const fresh = setup();
  assert.equal(
    await agentmailReplyKind.resolve?.(
      { messageId: 'm-1', body: 'x' },
      { gw, config: fresh.config, db: fresh.db },
    ),
    null,
  );
});

test('a visitor reply goes only to the sender: a Reply-To elsewhere gets no card', () => {
  assert.equal(replyTarget({ message_id: 'a', from: 'Ann <ann@x.com>' }), 'ann@x.com');
  assert.equal(
    replyTarget({ message_id: 'b', from: 'ann@x.com', reply_to: 'Ann <ANN@x.com>' }),
    'ann@x.com',
  );
  assert.equal(replyTarget({ message_id: 'c', from: 'ann@x.com', reply_to: 'boss@y.com' }), null);
  assert.equal(
    replyTarget({ message_id: 'd', from: 'ann@x.com', reply_to: ['ann@x.com', 'boss@y.com'] }),
    null,
  );
  assert.equal(replyTarget({ message_id: 'e' }), null);
});
