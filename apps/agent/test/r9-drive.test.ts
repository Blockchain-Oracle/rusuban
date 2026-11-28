import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCsv } from '../src/brain/tools-drive.ts';

test('a sheet keeps commas, quotes and line breaks inside their cells', () => {
  const csv = toCsv(
    ['What', 'Amount', 'Note'],
    [
      ['Google Play, Premium', 253.33, 'refund "owed"'],
      ['Fly.io', 1, 'trial\nturns paid'],
      ['Empty', null, ''],
    ],
  );
  assert.equal(
    csv,
    'What,Amount,Note\n"Google Play, Premium",253.33,"refund ""owed"""\nFly.io,1,"trial\nturns paid"\nEmpty,,',
  );
});
