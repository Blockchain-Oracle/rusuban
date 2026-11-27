import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findQuote, normalize } from '../src/modules/research/verify.ts';

test('a quote matches despite curly quotes, dashes, spacing and markdown', () => {
  const text =
    'The **median** wait was “four weeks” — longer than in 2023.\n\nSee [the report](https://x.y) for details.';
  assert.equal(
    findQuote({ text }, 'The median wait was "four weeks" - longer than in 2023.').found,
    true,
  );
  assert.equal(findQuote({ text }, 'See the report for details').found, true);
});

test('changed words never match', () => {
  const text = 'The median wait was four weeks, longer than in 2023.';
  assert.equal(findQuote({ text }, 'The median wait was five weeks, longer than in 2023.').found, false);
  assert.equal(findQuote({ text }, 'The average wait was four weeks').found, false);
});

test('an ellipsis needs every part, in order', () => {
  const text = 'Refunds are issued within 14 days. Some exceptions apply to sale items bought online.';
  assert.equal(findQuote({ text }, 'Refunds are issued within 14 days … sale items bought online').found, true);
  assert.equal(findQuote({ text }, 'sale items bought online … Refunds are issued within 14 days').found, false);
});

test('a short quote proves nothing', () => {
  assert.equal(findQuote({ text: 'yes it is' }, 'it is').found, false);
});

test('the PDF page is found in code, across a page break too', () => {
  const pages = [
    'Introduction. We study informa-\ntion retrieval at scale.',
    'Results. Accuracy rose to 91 percent on the held-out',
    'set, as shown in Table 2.',
  ];
  assert.deepEqual(findQuote({ pages }, 'We study information retrieval at scale'), {
    found: true,
    page: 1,
  });
  assert.deepEqual(findQuote({ pages }, 'Accuracy rose to 91 percent on the held-out set'), {
    found: true,
    page: 2,
  });
  assert.deepEqual(findQuote({ pages }, 'Accuracy rose to 95 percent'), { found: false, page: null });
});

test('a quote at the top of a page is credited to that page, not the one before', () => {
  const pages = ['The end of page one talks about something else entirely.', 'Page two opens with this exact sentence about results.'];
  assert.deepEqual(findQuote({ pages }, 'Page two opens with this exact sentence about results'), {
    found: true,
    page: 2,
  });
});

test('normalize keeps the words and drops only formatting', () => {
  assert.equal(normalize('  A  *b*\n— “c” ’d’  '), "a b - \"c\" 'd'");
});
