import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTarget } from '../src/http/watchers.ts';
import { safeUrl } from '../src/integrations/web.ts';
import { createWatcher, isHit, pageHash, type Reading } from '../src/modules/watchers/watchers.ts';
import { setup } from './helpers.ts';

const read = (o: Partial<Reading>): Reading => ({
  price: null,
  inStock: null,
  matched: null,
  title: 'Jacket',
  summary: 's',
  ...o,
});
const usd = (minor: number) => ({ minor, currency: 'USD' });
const W = { kind: 'price_below' as const, targetMinor: 12_000, currency: 'USD' };

test('watchers: a price hit is a crossing or a further drop, never a repeat', () => {
  assert.equal(
    isHit(W, null, read({ price: usd(10_900) }), true),
    true,
    'already under on first look',
  );
  assert.equal(isHit(W, read({ price: usd(13_000) }), read({ price: usd(10_900) }), true), true);
  assert.equal(isHit(W, read({ price: usd(10_900) }), read({ price: usd(10_900) }), true), false);
  assert.equal(
    isHit(W, read({ price: usd(10_900) }), read({ price: usd(9_900) }), true),
    true,
    'cheaper again',
  );
  assert.equal(isHit(W, null, read({ price: { minor: 9_000, currency: 'EUR' } }), true), false);
  assert.equal(isHit(W, null, read({ price: null }), true), false, 'no price read: no hit');
});

test('watchers: stock, match and change hits are transitions', () => {
  const s = { kind: 'in_stock' as const, targetMinor: null, currency: null };
  assert.equal(isHit(s, read({ inStock: false }), read({ inStock: true }), true), true);
  assert.equal(isHit(s, read({ inStock: true }), read({ inStock: true }), true), false);
  const c = { kind: 'change' as const, targetMinor: null, currency: null };
  assert.equal(isHit(c, null, read({}), true), false, 'the first look is the baseline');
  assert.equal(isHit(c, read({}), read({}), true), true);
  const m = { kind: 'match' as const, targetMinor: null, currency: null };
  assert.equal(isHit(m, read({ matched: false }), read({ matched: true }), true), true);
});

test('watchers: the page hash ignores spacing and tracking query strings', () => {
  assert.equal(
    pageHash('Price  $109\n[buy](https://x.com/p?utm=1)'),
    pageHash('Price $109 [buy](https://x.com/p?utm=2)'),
  );
  assert.notEqual(pageHash('Price $109'), pageHash('Price $99'));
});

test('watchers: only public pages, a 15-minute floor, and targets with a currency', () => {
  assert.equal(safeUrl('http://localhost:8080/x'), null);
  assert.equal(safeUrl('http://169.254.169.254/latest'), null);
  assert.equal(safeUrl('file:///etc/passwd'), null);
  assert.ok(safeUrl('https://www.example.com/p/1'));
  assert.deepEqual(parseTarget('$120'), { minor: 12_000, currency: 'USD' });
  assert.deepEqual(parseTarget('₦45,000'), { minor: 4_500_000, currency: 'NGN' });
  assert.equal(parseTarget('120'), null, 'no currency');
  const env = setup();
  const w = createWatcher(env.db, {
    url: 'https://www.example.com/p/1',
    want: 'under $120',
    kind: 'price_below',
    target: { minor: 12_000, currency: 'USD' },
    cadenceMinutes: 5,
  });
  assert.equal(w.cadenceMinutes, 15);
  assert.equal(w.domain, 'example.com');
  assert.throws(() =>
    createWatcher(env.db, { url: 'http://10.0.0.1/', want: 'x', kind: 'change' }),
  );
});

test('errands: code reads buttons and fields from the snapshot and holds the lines', async () => {
  const { domainAllowed, isCheckout, isRisky, isSecretField, refLine, refName, validateBudget } =
    await import('../src/modules/errands/errands.ts');
  const snap = [
    '- textbox "Card number" [ref=e3]',
    '- button "Add to basket" [ref=e45]',
    '- button "Proceed to checkout" [ref=e50]',
    '- link "Place your order" [ref=e51]',
  ].join('\n');
  assert.equal(refName(refLine(snap, 'e45') ?? ''), 'Add to basket');
  assert.equal(refLine(snap, 'e99'), null);
  assert.equal(isSecretField(refLine(snap, 'e3') ?? ''), true);
  assert.equal(isCheckout('Proceed to checkout'), true);
  assert.equal(isRisky('Place your order'), true);
  assert.equal(isRisky('Delete account'), true);
  assert.equal(isRisky('Next page'), false);
  assert.equal(domainAllowed('https://www.books.toscrape.com/x', ['books.toscrape.com']), true);
  assert.equal(domainAllowed('https://shop.books.toscrape.com/x', ['books.toscrape.com']), true);
  assert.equal(
    domainAllowed('https://evil.com/?books.toscrape.com', ['books.toscrape.com']),
    false,
  );
  assert.equal(domainAllowed('http://localhost/x', ['localhost']), false);
  assert.deepEqual(validateBudget('£50'), { minor: 5_000, currency: 'GBP' });
  assert.equal(validateBudget('50'), null, 'a budget needs its currency');
});

test('errands: the plan card names the goal, sites, limits and budget, and nothing starts', async () => {
  const { draftErrand, getErrand } = await import('../src/modules/errands/errands.ts');
  const env = setup();
  const r = await draftErrand(
    { db: env.db, config: env.config, gw: {} as never },
    {
      goal: 'Find a poetry book under £60 and put it in the basket',
      startUrl: 'https://books.toscrape.com/',
      budget: '£60',
      shopping: true,
      basis: 'find me a poetry book',
      untrustedSeen: false,
    },
  );
  assert.equal(r.status, 'pending_approval');
  if (r.status !== 'pending_approval' || !r.errandId) return;
  const preview = r.approval.preview as {
    fields: { label: string; value: string }[];
    reasons: string[];
  };
  const fields = Object.fromEntries(preview.fields.map((f) => [f.label, f.value]));
  assert.equal(fields.Sites, 'books.toscrape.com');
  assert.match(fields['Asks first'] ?? '', /stops at checkout/);
  assert.equal(fields.Budget, '£60');
  assert.equal(preview.reasons[0], 'A browser errand asks before it starts.');
  const e = getErrand(env.db, r.errandId);
  assert.equal(e?.status, 'awaiting_ok');
  assert.deepEqual(e?.plan.allowed, ['browse', 'search', 'add_to_cart']);
  assert.equal(e?.plan.budgetMinor, 6_000);
});
