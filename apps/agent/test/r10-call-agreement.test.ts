import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveAgreement, wordsMatch } from '../src/modules/calls/agreement.ts';

const v = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }]));
// A call on Saturday 28 November 2026, 11:00 in Lagos (UTC+1).
const callAt = Date.parse('2026-11-28T10:00:00Z');
const tz = 'Africa/Lagos';

test('a booked time that the words confirm becomes a calendar time', () => {
  const a = resolveAgreement(
    v({
      result_kind: 'appointment_booked',
      agreed_when_said: 'Thursday the 3rd of December at 3 pm',
      agreed_start_iso: '2026-12-03T15:00:00+01:00',
      reference: 'ABC123',
    }),
    { callAt, tz },
  );
  assert.equal(a.kind, 'time');
  if (a.kind !== 'time') return;
  assert.equal(a.start, '2026-12-03T14:00:00.000Z');
  assert.equal(a.end, '2026-12-03T14:30:00.000Z');
  assert.equal(a.facts.reference, 'ABC123');
});

test('words and the written time that disagree are asked about, not guessed', () => {
  for (const [said, iso] of [
    ['Thursday at 3 pm', '2026-12-04T15:00:00+01:00'], // Friday
    ['Thursday the 3rd at 3 pm', '2026-12-03T16:00:00+01:00'], // 4 pm
    ['next Thursday afternoon', '2026-12-03T15:00:00+01:00'], // no hour was said
  ] as const) {
    const a = resolveAgreement(
      v({ result_kind: 'appointment_booked', agreed_when_said: said, agreed_start_iso: iso }),
      { callAt, tz },
    );
    assert.equal(a.kind, 'unclear_time', said);
  }
});

test('no offset, the past, far future or no words: unclear', () => {
  const cases = [
    { agreed_when_said: 'Thursday at 3 pm', agreed_start_iso: '2026-12-03T15:00:00' },
    { agreed_when_said: 'Monday at 9 am', agreed_start_iso: '2026-11-23T09:00:00+01:00' },
    { agreed_when_said: 'the 3rd at 3 pm', agreed_start_iso: '2027-06-03T15:00:00+01:00' },
    { agreed_when_said: 'soon', agreed_start_iso: '2026-12-03T15:00:00+01:00' },
    { agreed_when_said: null, agreed_start_iso: '2026-12-03T15:00:00+01:00' },
  ];
  for (const c of cases)
    assert.equal(
      resolveAgreement(v({ result_kind: 'delivery_scheduled', ...c }), { callAt, tz }).kind,
      'unclear_time',
      JSON.stringify(c),
    );
});

test('the words can name the date many ways', () => {
  const at = new Date('2026-12-03T15:30:00+01:00');
  assert.ok(wordsMatch('3 December at 15:30', at, tz));
  assert.ok(wordsMatch('December 3, 3:30 pm', at, tz));
  assert.ok(wordsMatch('Thursday, half three... 3.30 pm', at, tz));
  assert.ok(!wordsMatch('the 15:30 slot on Friday', at, tz));
  assert.ok(!wordsMatch('tomorrow', at, tz));
});

test('other results: refund, no answer, refused, a contact to write to', () => {
  const r = (o: Record<string, unknown>) => resolveAgreement(v(o), { callAt, tz }).kind;
  assert.equal(r({ result_kind: 'refund_agreed', refund_amount: '₦12,000' }), 'refund');
  assert.equal(r({ result_kind: 'voicemail_or_no_answer' }), 'no_answer');
  assert.equal(r({ result_kind: 'refused' }), 'refused');
  assert.equal(r({ result_kind: 'info_only', contact_email: 'Ade@Clinic.example' }), 'contact');
  assert.equal(r({ result_kind: 'info_only', contact_email: 'not an email' }), 'other');
  assert.equal(r({}), 'other');
});

test('the month in the words must be the month written down', () => {
  const dec3 = new Date('2026-12-03T15:00:00+01:00');
  assert.ok(!wordsMatch('January 3 at 3 pm', dec3, tz), 'January is not December');
  assert.ok(wordsMatch('December 3 at 3 pm', dec3, tz));
  assert.ok(wordsMatch('the 3rd of Dec at 3pm', dec3, tz));
});
