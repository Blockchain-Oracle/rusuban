/**
 * Amounts (PLAN S05: "the model extracts amounts and code validates them"). The model may only
 * point at an amount; code accepts it when those digits appear in the email itself, works out the
 * currency from a symbol or an ISO code, and stores minor units. Anything else is "amount unknown".
 */

const SYMBOLS: [string, string][] = [
  ['R$', 'BRL'],
  ['C$', 'CAD'],
  ['A$', 'AUD'],
  ['US$', 'USD'],
  ['KSh', 'KES'],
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
  for (const code of CODES) if (new RegExp(`\\b${code}\\b`).test(upper)) return code;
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

/**
 * The amount the model pointed at, if the email really contains it. `raw` is the model's string
 * ("₦7,600.00"); `text` is the email; `hint` is the model's currency guess.
 */
export function validateAmount(
  raw: string | null | undefined,
  text: string,
  hint?: string | null,
): Money | null {
  if (!raw) return null;
  const token = raw.match(NUMBER)?.[0];
  if (!token) return null;
  const value = parseNumber(token);
  if (value === null) return null;
  // The digits, as written, must be in the email (spacing aside).
  const squash = (s: string) => s.replace(/\s+/g, '');
  if (!squash(text).includes(squash(token))) return null;
  const currency = currencyOf(raw, hint) ?? currencyNear(text, token);
  if (!currency) return null;
  return { minor: toMinor(value, currency), currency };
}

/** The currency written right next to the amount in the email ("₦7,600", "7,600 NGN"). */
function currencyNear(text: string, token: string): string | null {
  const i = text.indexOf(token);
  if (i < 0) return null;
  return currencyOf(text.slice(Math.max(0, i - 4), i + token.length + 4));
}

/** A typed value ("18", "1,000") in a currency's minor units (¥1,000 is 1000, $18 is 1800). */
export function toMinor(value: number, currency: string): number {
  return Math.round(value * (ZERO_DECIMAL.has(currency) ? 1 : 100));
}

export function formatMoney(m: Money): string {
  const zero = ZERO_DECIMAL.has(m.currency);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: m.currency,
      minimumFractionDigits: zero ? 0 : m.minor % 100 === 0 ? 0 : 2,
    }).format(zero ? m.minor : m.minor / 100);
  } catch {
    return `${m.currency} ${(zero ? m.minor : m.minor / 100).toFixed(zero ? 0 : 2)}`;
  }
}
