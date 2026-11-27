import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrapForward } from '../src/modules/items/forward.ts';

test('a Gmail forward names the original sender and drops Fwd:', () => {
  const u = unwrapForward(
    'Fwd: Your invoice #4471',
    'see below\n\n---------- Forwarded message ---------\nFrom: Acme Billing <billing@acme.com>\nDate: Thu, 26 Nov\nSubject: Your invoice #4471\n\nPay by Friday.',
  );
  assert.deepEqual(u, {
    name: 'Acme Billing',
    address: 'billing@acme.com',
    subject: 'Your invoice #4471',
  });
});

test('an Apple Mail forward with a bare address', () => {
  const u = unwrapForward(
    'Fw: refund',
    'Begin forwarded message:\n\nFrom: support@bolt.eu\nSubject: refund',
  );
  assert.equal(u?.address, 'support@bolt.eu');
  assert.equal(u?.subject, 'refund');
});

test('plain mail is not a forward', () => {
  assert.equal(unwrapForward('Lunch?', 'From: nobody, just text'), null);
});
