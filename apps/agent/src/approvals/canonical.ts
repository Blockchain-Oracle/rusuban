import { createHash } from 'node:crypto';

/**
 * Canonical JSON for approval hashes (PLAN §2.4.3): sorted keys, trimmed strings, lowercased email
 * addresses, ISO dates, no undefined. Two proposals that mean the same thing hash the same.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const s = value.trim();
    return EMAIL.test(s) ? s.toLowerCase() : s;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonicalize(v);
    }
    return out;
  }
  return value;
}

export const canonicalJson = (value: unknown) => JSON.stringify(canonicalize(value));

export const hashOf = (value: unknown) =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');

/** Drops volatile fields (wording-free comparison keys) before hashing for "same request" checks. */
export function withoutKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const copy = { ...value };
  for (const k of keys) delete copy[k];
  return copy;
}
