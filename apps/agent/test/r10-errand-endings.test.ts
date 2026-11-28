import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blockerOn,
  classifyErrandError,
  openEndReason,
  reasonView,
} from '../src/modules/errands/endings.ts';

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
