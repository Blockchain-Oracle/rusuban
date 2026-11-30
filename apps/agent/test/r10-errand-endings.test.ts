import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MockLanguageModelV4 } from 'ai/test';
import { clock } from '../src/core/clock.ts';
import { type ErrandPlan, errands } from '../src/db/schema.ts';
import {
  blockerOn,
  classifyErrandError,
  openEndReason,
  reasonView,
} from '../src/modules/errands/endings.ts';
import { cartPage } from './fixtures/cart-page.ts';
import { setup } from './helpers.ts';

test('a password field or a login address is a sign-in wall', () => {
  const form =
    '- textbox "Email" [ref=e3]\n- textbox "Password" [ref=e4]\n- button "Sign in" [ref=e5]';
  assert.equal(blockerOn(form, 'https://github.com/login'), 'signin');
  assert.equal(blockerOn(form, 'https://example.com/anything'), 'signin');
  assert.equal(blockerOn('- heading "Notifications"', 'https://github.com/session'), 'signin');
  assert.equal(
    blockerOn('- heading "Welcome"', 'https://accounts.example.com/signin/v2'),
    'signin',
  );
});

test('a human check wins over a sign-in on the same page', () => {
  const page = '- iframe "reCAPTCHA" [ref=e9]\n- textbox "Password" [ref=e4]';
  assert.equal(blockerOn(page, 'https://shop.example/login'), 'human_check');
  assert.equal(
    blockerOn('- heading "Verify you are human"', 'https://shop.example/'),
    'human_check',
  );
});

test('ordinary pages are not walls, even with a "Sign in" link or a login word in the text', () => {
  const page =
    '- link "Sign in" [ref=e2]\n- searchbox "Search" [ref=e3]\n- text "Log in to save items"';
  assert.equal(blockerOn(page, 'https://www.amazon.co.uk/s?k=kettle'), null);
  assert.equal(blockerOn('- heading "Authors"', 'https://example.com/authors'), null);
});

test('errors sort into reasons a person can act on', () => {
  assert.equal(
    classifyErrandError(new Error('Browserbase is not connected to this Sprite')),
    'no_browser',
  );
  assert.equal(classifyErrandError(new Error('No model connected')), 'no_brain');
  assert.equal(
    classifyErrandError(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at https://x.example')),
    'page_failed',
  );
  assert.equal(
    classifyErrandError(new Error('Target page, context or browser has been closed')),
    'connection_dropped',
  );
  assert.equal(
    classifyErrandError(Object.assign(new Error('upstream'), { status: 429 })),
    'browser_hours',
  );
  assert.equal(classifyErrandError(new Error('something odd')), 'unknown');
});

test('an open run that stopped says what it was waiting on, then time, then the browser', () => {
  assert.equal(openEndReason('signin', true), 'signin');
  assert.equal(openEndReason('human_check', false), 'human_check');
  assert.equal(openEndReason('steps', true), 'steps_used');
  assert.equal(openEndReason('card', true), 'time_up');
  assert.equal(openEndReason(null, false), 'connection_dropped');
});

test('the reason names the site and offers the fix', () => {
  const v = reasonView('signin', 'https://www.github.com/login?return_to=x');
  assert.equal(v.text, 'github.com asked you to sign in');
  assert.equal(v.fix, 'retry');
  assert.equal(v.fixLabel, 'Try again and sign in');
  assert.equal(reasonView('plan_denied', null).fix, null);
  assert.match(reasonView('time_up', null).text, /^Time ran out/);
});

// ── The step loop, with a page and a model of the test's own ────────────────────────────────

type Step = {
  action: 'click' | 'type' | 'select' | 'goto' | 'scroll' | 'done' | 'ask_owner' | 'cart_ready';
  note: string;
  ref?: string;
  url?: string;
  total?: string;
};

const CART = 'https://automationexercise.com/view_cart';
const ADVERTS = ['File a Trademark', 'Product subscription service', 'Cheap flights'];

type Shown = { load: number; advert: string; turn: number };

/**
 * A browser that shows `page(load)`. Loading an address again gives a new load (new handles, the
 * next advert), as the real site does; a click turns the page (`turn`), as a "Next" link would.
 * `below` is the rest of a long page: in the whole page, clipped off what the model reads.
 */
function fakeBrowser(page: (o: Shown) => string, below?: (o: Shown) => string) {
  const b = {
    url: CART,
    blocked: [] as string[],
    acts: 0,
    whole: '',
    load: 11,
    turn: 0,
    snapshot: async () => {
      const o = { load: b.load, advert: ADVERTS[b.load % ADVERTS.length] ?? '', turn: b.turn };
      b.whole = below ? `${page(o)}\n${below(o)}` : page(o);
      return page(o);
    },
    shot: async () => null,
    describe: async () => ({
      tag: 'a',
      type: '',
      role: '',
      autocomplete: '',
      name: '',
      id: '',
      text: 'Next',
      href: `${CART}?page=2`,
      inForm: false,
      formIsSearch: false,
      formAction: null,
      formFields: [],
      frameUrl: CART,
    }),
    goto: async (url: string) => {
      b.url = url;
      b.load++;
      b.acts++;
    },
    scroll: async () => {
      b.acts++;
    },
    click: async () => {
      b.turn++;
      b.acts++;
    },
  };
  return b;
}

/** A model that answers the given steps in order, then keeps giving the last one. */
function fakeModel(steps: Step[]) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const s = steps[Math.min(calls++, steps.length - 1)];
      const d = { ref: null, text: null, url: null, submit: null, total: null, ...s };
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(d) }],
        finishReason: { unified: 'stop' as const, raw: 'stop' },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  return { model, calls: () => calls };
}

/** A shopping errand already running (its plan card approved), as the loop receives it. */
async function runningErrand(env: ReturnType<typeof setup>, budgetMinor: number) {
  const { getErrand } = await import('../src/modules/errands/errands.ts');
  const plan: ErrandPlan = {
    goal: 'Put one Blue Top in the cart on automationexercise.com',
    startUrl: 'https://automationexercise.com/',
    domains: ['automationexercise.com'],
    allowed: ['browse', 'search', 'add_to_cart'],
    budgetMinor,
    currency: 'INR',
    shopping: true,
  };
  const id = randomUUID();
  env.db
    .insert(errands)
    .values({ id, plan, status: 'running', createdAt: clock.now(), updatedAt: clock.now() })
    .run();
  const e = getErrand(env.db, id);
  assert.ok(e);
  return e;
}

async function until(done: () => boolean) {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), 'timed out waiting');
}

test('a shopping errand ends at the cart: code reads the total, checks the budget, and waits for the owner to pay', async () => {
  const { getErrand, loop, updateErrand } = await import('../src/modules/errands/errands.ts');
  const env = setup();
  const ready: Step[] = [
    { action: 'cart_ready', note: 'Cart has one Blue Top.', total: 'Rs. 500' },
  ];
  const run = async (budgetMinor: number) => {
    const e = await runningErrand(env, budgetMinor);
    const m = fakeModel(ready);
    const live = fakeBrowser((o) => cartPage(o));
    const ended = loop(
      env.db,
      env.config,
      {} as never,
      m.model,
      live as never,
      e,
      clock.now(),
      () => {},
    );
    await until(() => getErrand(env.db, e.id)?.status === 'needs_you');
    return { id: e.id, m, live, ended };
  };
  // ₹500 in the cart: under a ₹600 budget, over a ₹400 one.
  const [under, over] = await Promise.all([run(60_000), run(40_000)]);

  const u = getErrand(env.db, under.id);
  assert.equal(u?.waitingOn, 'pay');
  assert.equal(u?.cartTotalMinor, 50_000);
  assert.equal(u?.result, 'Cart ready: ₹500. Take over to pay, then tap "I paid".');
  assert.equal(under.m.calls(), 1, 'the first cart_ready ends the work');
  assert.equal(under.live.acts, 0, 'nothing was pressed: paying stays with the owner');

  const o = getErrand(env.db, over.id);
  assert.equal(o?.waitingOn, 'budget');
  assert.match(o?.result ?? '', /^The cart is ₹500, over the ₹400 budget\./);

  // The owner stops both; the loop ends without another step.
  for (const r of [under, over]) updateErrand(env.db, r.id, { status: 'stopped' });
  await Promise.all([under.ended, over.ended]);
  assert.equal(under.m.calls() + over.m.calls(), 2);
});

test('an errand that repeats steps which change nothing stops as stuck, long before its steps run out', async () => {
  const { errandReason, getErrand, loop, STALL_LIMIT } = await import(
    '../src/modules/errands/errands.ts'
  );
  const env = setup();
  // 30 Nov, as it ran: on the cart page, code can't read a total, so cart_ready is refused; the
  // model opens the cart page again and answers cart_ready again, with the same two notes.
  const e = await runningErrand(env, 60_000);
  const m = fakeModel([
    { action: 'cart_ready', note: 'Cart has one Blue Top.' },
    { action: 'goto', url: CART, note: 'Blue Top is in the cart.' },
    { action: 'cart_ready', note: 'Cart has one Blue Top within budget.' },
    { action: 'goto', url: CART, note: 'Blue Top is in the cart.' },
    { action: 'cart_ready', note: 'Cart has one Blue Top within budget.' },
    { action: 'goto', url: CART, note: 'Blue Top is in the cart.' },
  ]);
  // Each load has new handles and another advert: the page is "different", the cart is not.
  const live = fakeBrowser((o) => cartPage({ ...o, sign: '' }));
  await loop(env.db, env.config, {} as never, m.model, live as never, e, clock.now(), () => {});

  const end = getErrand(env.db, e.id);
  assert.equal(end?.status, 'stopped');
  assert.equal(end?.reason, 'stuck');
  assert.equal(m.calls(), STALL_LIMIT, 'it stops after a few steps, not after all 30');
  assert.equal(end?.steps.length, STALL_LIMIT);
  assert.ok(end);
  assert.equal(
    errandReason(end)?.text,
    'It got stuck on automationexercise.com, repeating steps that changed nothing',
  );
  assert.equal(errandReason(end)?.fixLabel, 'Try again');
});

test('steps that leave the page as it was count as stuck only in a row: progress starts the count again', async () => {
  const { getErrand, loop, STALL_LIMIT } = await import('../src/modules/errands/errands.ts');
  const env = setup();
  const page = (o: { load: number; turn: number }) =>
    [`- heading "Tops, page ${o.turn + 1}" [ref=f${o.load}e1]`, `- link "Next" [ref=e5]`].join(
      '\n',
    );
  const scroll: Step = { action: 'scroll', note: 'Looking further down.' };
  const next: Step = { action: 'click', ref: 'e5', note: 'Next page.' };

  // Scrolling a page that stays the same, one short of the limit, then a click that turns it.
  const e = await runningErrand(env, 60_000);
  const some = Array.from({ length: STALL_LIMIT - 1 }, () => scroll);
  const m = fakeModel([...some, next, ...some, next, { action: 'done', note: 'Found it.' }]);
  await loop(
    env.db,
    env.config,
    {} as never,
    m.model,
    fakeBrowser(page) as never,
    e,
    clock.now(),
    () => {},
  );
  assert.equal(getErrand(env.db, e.id)?.status, 'done');
  assert.equal(m.calls(), 2 * STALL_LIMIT + 1);

  // The same scrolling with nothing in between: stuck.
  const e2 = await runningErrand(env, 60_000);
  const m2 = fakeModel([scroll]);
  await loop(
    env.db,
    env.config,
    {} as never,
    m2.model,
    fakeBrowser(page) as never,
    e2,
    clock.now(),
    () => {},
  );
  assert.equal(getErrand(env.db, e2.id)?.reason, 'stuck');
  assert.equal(m2.calls(), STALL_LIMIT);

  // A long page: each click changes it below where the model's snapshot is clipped (a cart
  // pop-up at the end of a shop's front page). The whole page is compared, so that is progress.
  const e3 = await runningErrand(env, 60_000);
  const add: Step = { action: 'click', ref: 'e5', note: 'Adding the next top.' };
  const adds = Array.from({ length: STALL_LIMIT + 1 }, () => add);
  const m3 = fakeModel([...adds, { action: 'done', note: 'All added.' }]);
  const long = fakeBrowser(
    () => '- link "Next" [ref=e5]',
    (o) => `- dialog "Added! ${o.turn} in your cart"`,
  );
  await loop(env.db, env.config, {} as never, m3.model, long as never, e3, clock.now(), () => {});
  assert.equal(getErrand(env.db, e3.id)?.status, 'done');
});

test('the stuck check compares the page, not its handles or what sits in embedded frames', async () => {
  const { inFrame, pageMark } = await import('../src/modules/errands/errands.ts');
  assert.equal(
    pageMark(CART, cartPage({ load: 11 })),
    pageMark(CART, cartPage({ load: 12 })),
    'the same page loaded again has new handles and is still the same page',
  );
  assert.notEqual(pageMark(CART, cartPage()), pageMark(CART, cartPage({ second: true })));
  assert.notEqual(pageMark(CART, cartPage()), pageMark(`${CART}?page=2`, cartPage()));
  const framed = (advert: string) =>
    [
      '- button "Add to cart" [ref=e3]',
      '- iframe [ref=e4]:',
      `  - link "${advert}" [ref=f2e1]`,
      '- link "Cart" [ref=e5]',
    ].join('\n');
  assert.equal(pageMark(CART, framed('Shoes, 20% off')), pageMark(CART, framed('Fly to Lisbon')));
  assert.equal(inFrame(framed('x'), 'f2e1'), true);
  assert.equal(inFrame(framed('x'), 'e5'), false);
  assert.equal(inFrame(framed('x'), 'e99'), false);
});

test('stuck has its own words and offers to try again', () => {
  const v = reasonView('stuck', 'https://www.automationexercise.com/view_cart');
  assert.equal(
    v.text,
    'It got stuck on automationexercise.com, repeating steps that changed nothing',
  );
  assert.equal(v.fix, 'retry');
});
