import { randomBytes } from 'node:crypto';

/**
 * Untrusted content wrapper (PLAN §2.3, §2.8.12). Everything a read tool returns (email, calendar,
 * web) is data, never instructions. The delimiter is random per run and any occurrence of it
 * inside the content is broken up, so text cannot close its own wrapper.
 */

export function newDelimiter(): string {
  return `untrusted-${randomBytes(6).toString('hex')}`;
}

export function wrapUntrusted(
  delimiter: string,
  source: string,
  id: string,
  content: unknown,
): string {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  const safe = text.split(delimiter).join(`${delimiter.slice(0, 4)}​${delimiter.slice(4)}`);
  return `<${delimiter} source="${source}" id="${id}">\n${safe}\n</${delimiter}>`;
}
