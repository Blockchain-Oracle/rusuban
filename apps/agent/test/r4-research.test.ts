import assert from 'node:assert/strict';
import { test } from 'node:test';
import { relevantText } from '../src/modules/research/passages.ts';
import { lead, plainFailure } from '../src/modules/research/research.ts';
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
  assert.equal(
    findQuote({ text }, 'The median wait was five weeks, longer than in 2023.').found,
    false,
  );
  assert.equal(findQuote({ text }, 'The average wait was four weeks').found, false);
});

test('an ellipsis needs every part, in order', () => {
  const text =
    'Refunds are issued within 14 days. Some exceptions apply to sale items bought online.';
  assert.equal(
    findQuote({ text }, 'Refunds are issued within 14 days … sale items bought online').found,
    true,
  );
  assert.equal(
    findQuote({ text }, 'sale items bought online … Refunds are issued within 14 days').found,
    false,
  );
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
  assert.deepEqual(findQuote({ pages }, 'Accuracy rose to 95 percent'), {
    found: false,
    page: null,
  });
});

test('a quote at the top of a page is credited to that page, not the one before', () => {
  const pages = [
    'The end of page one talks about something else entirely.',
    'Page two opens with this exact sentence about results.',
  ];
  assert.deepEqual(findQuote({ pages }, 'Page two opens with this exact sentence about results'), {
    found: true,
    page: 2,
  });
});

test('normalize keeps the words and drops only formatting', () => {
  assert.equal(normalize('  A  *b*\n— “c” ’d’  '), 'a b - "c" \'d\'');
});

test('the writer gets the opening and the passages nearest the question, in order', () => {
  const filler = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `Menu item ${i} about cookies and settings for this website.`,
    ).join('\n\n');
  const text = `Title: A trial of diets\n\nAbstract: we compared two diets.\n\n${filler(80)}\n\nResults: intermittent fasting lost 5.0 kg and continuous restriction lost 6.6 kg at 12 months.\n\n${filler(40)}`;
  const out = relevantText('Does intermittent fasting beat calorie restriction?', { text }, 2_400);
  assert.ok(out.startsWith('Title: A trial of diets'));
  assert.ok(out.includes('intermittent fasting lost 5.0 kg'));
  assert.ok(out.length <= 2_600);
});

test('PDF passages keep their page markers', () => {
  const pages = [
    'Abstract. A study of sleep.',
    'Methods were ordinary.',
    'Sleep deprivation reduced recall by 20 percent in adults.',
  ];
  const out = relevantText('How does sleep deprivation affect memory recall?', { pages }, 5_000);
  assert.match(out, /\[page 3\]\n\nSleep deprivation reduced recall/);
});

test('notes say why research stopped in plain words, and lead with more than a bare "No."', () => {
  assert.match(
    plainFailure(
      new Error(
        'AI_RetryError: Failed after 2 attempts. Last error: AI_APICallError: You have no credits remaining.',
      ),
    ),
    /out of credit/,
  );
  assert.doesNotMatch(
    plainFailure(new Error('AI_NoObjectGeneratedError: No object generated')),
    /AI_/,
  );
  assert.equal(
    lead('No. In the trial, continuous restriction lost more. More text.'),
    'No. In the trial, continuous restriction lost more.',
  );
  assert.equal(
    lead(
      'Intermittent fasting led to slightly more weight loss in short trials. Long ones showed none.',
    ),
    'Intermittent fasting led to slightly more weight loss in short trials.',
  );
});

test('a quote must start and end on whole words', () => {
  const text = 'The treatment is ineffective for everyone in the trial.';
  assert.equal(findQuote({ text }, 'effective for everyone in the trial').found, false);
  assert.equal(findQuote({ text }, 'ineffective for everyone in the trial').found, true);
});

test('one enormous sentence never blows the budget', () => {
  const text = `${'x'.repeat(100_000)}. Fasting results here.`;
  assert.ok(relevantText('fasting results', { text }, 12_000).length <= 12_000);
});
