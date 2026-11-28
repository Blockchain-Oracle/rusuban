/**
 * Amounts: the model extracts them and code validates them. The model may only
 * point at an amount; code accepts it when those digits appear in the email itself, works out the
 * currency from a symbol or an ISO code, and stores minor units. Anything else is "amount unknown".
 */

const SYMBOLS: [string, string][] = [
  ['R$', 'BRL'],
  ['C$', 'CAD'],
  ['A$', 'AUD'],
  ['US$', 'USD'],
  ['KSh', 'KES'],
  ['Rs.', 'INR'],
  ['₦', 'NGN'],
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['¥', 'JPY'],
  ['₹', 'INR'],
  ['₵', 'GHS'],
  ['$', 'USD'],
];
const CODES = new Set([
  'USD',
  'EUR',
  'GBP',
  'NGN',
  'CAD',
  'AUD',
  'JPY',
  'INR',
  'GHS',
  'KES',
  'ZAR',
  'BRL',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'AED',
  'SGD',
  'HKD',
  'NZD',
  'MXN',
  'EGP',
  'MAD',
  'XOF',
  'TRY',
]);
const ZERO_DECIMAL = new Set(['JPY', 'XOF', 'KRW']);
const NUMBER = /\d[\d,.\s]*\d|\d/;

export interface Money {
  minor: number;
  currency: string;
}

export function currencyOf(raw: string, hint?: string | null): string | null {
  const upper = raw.toUpperCase();
  // "NGN7,100" has no word boundary between code and number: letters, not boundaries, decide.
  for (const code of CODES) if (new RegExp(`(?<![A-Z])${code}(?![A-Z])`).test(upper)) return code;
  for (const [symbol, code] of SYMBOLS) if (raw.includes(symbol)) return code;
  const h = hint?.trim().toUpperCase();
  return h && CODES.has(h) ? h : null;
}

/** "7,600.00" → 7600, "1.234,56" → 1234.56, "18" → 18. */
export function parseNumber(token: string): number | null {
  const t = token.replace(/\s/g, '');
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  let normal = t;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normal = t.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    // "12,50" is a decimal comma; "7,600" is a thousands comma.
    normal = /,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.split(',').join('');
  } else if ((t.match(/\./g) ?? []).length > 1) {
    normal = t.split('.').join('');
  }
  const n = Number(normal);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The amount the model pointed at, if the email really contains it. `raw` is the model's string
 * ("₦7,600.00"); `text` is the email; `hint` is the model's currency guess. The number must stand
 * alone in the email ("18" never matches inside "180"), and a currency written next to it in the
 * email beats the model's: if they disagree, the amount is unknown.
 */
export function validateAmount(
  raw: string | null | undefined,
  text: string,
  hint?: string | null,
): Money | null {
  if (!raw) return null;
  const token = raw.match(NUMBER)?.[0]?.trim();
  if (!token) return null;
  const value = parseNumber(token);
  if (value === null) return null;
  const whole = new RegExp(`(?<![\\d.,])${escapeRe(token)}(?!\\d|[.,]\\d)`, 'g');
  const spots = [...text.matchAll(whole)];
  if (!spots.length) return null;
  // The currency the model wrote with the number, and the one written next to it in the email.
  const claimed = currencyOf(raw.replace(token, ''));
  const written = spots
    .map((m) => {
      const at = m.index ?? 0;
      return currencyOf(text.slice(Math.max(0, at - 4), at + token.length + 4));
    })
    .find((c): c is string => c !== null);
  if (written && claimed && written !== claimed) return null;
  const currency = written ?? claimed ?? currencyOf('', hint);
  if (!currency) return null;
  // With no currency written beside the number, the email must at least name that currency
  // somewhere: a reference or order number is not an amount in whatever currency was claimed.
  if (
    !written &&
    currencyOf(text) !== currency &&
    !new RegExp(`(?<![A-Z])${currency}(?![A-Z])`).test(text.toUpperCase())
  )
    return null;
  return { minor: toMinor(value, currency), currency };
}

/** A typed value ("18", "1,000") in a currency's minor units (¥1,000 is 1000, $18 is 1800). */
export function toMinor(value: number, currency: string): number {
  return Math.round(value * (ZERO_DECIMAL.has(currency) ? 1 : 100));
}

/** Minor units to the amount people read (1800 → 18; ¥1000 stays 1000). */
export function toMajor(minor: number, currency: string): number {
  return ZERO_DECIMAL.has(currency) ? minor : minor / 100;
}

/** `narrow` writes the local sign ("₦570,000") the way the app shows amounts, not "NGN 570,000". */
export function formatMoney(m: Money, opts: { narrow?: boolean } = {}): string {
  const zero = ZERO_DECIMAL.has(m.currency);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: m.currency,
      ...(opts.narrow ? { currencyDisplay: 'narrowSymbol' as const } : {}),
      minimumFractionDigits: zero ? 0 : m.minor % 100 === 0 ? 0 : 2,
    }).format(zero ? m.minor : m.minor / 100);
  } catch {
    return `${m.currency} ${(zero ? m.minor : m.minor / 100).toFixed(zero ? 0 : 2)}`;
  }
}
