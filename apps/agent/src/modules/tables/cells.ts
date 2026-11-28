import type { TableColumn } from '../../db/schema.ts';

/**
 * A cell as people read it, the same way the app shows it: amounts with their currency's sign
 * ("₦450,000", "£51.77"; pence only when there are any), dates as "3 Dec 2026".
 */
export function cellText(
  v: string | number | null | undefined,
  type: TableColumn['type'],
  currency?: unknown,
): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'money' && typeof v === 'number') {
    const digits = Number.isInteger(v) ? 0 : 2;
    if (typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)) {
      try {
        return new Intl.NumberFormat('en', {
          style: 'currency',
          currency,
          currencyDisplay: 'narrowSymbol',
          minimumFractionDigits: digits,
          maximumFractionDigits: 2,
        }).format(v);
      } catch {
        // An unknown code falls through to the plain number.
      }
    }
    return v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  }
  if (type === 'number' && typeof v === 'number') return v.toLocaleString('en');
  if (type === 'date') {
    const d = new Date(String(v));
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(v);
}
