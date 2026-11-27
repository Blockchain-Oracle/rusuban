/**
 * Forwarded mail: the person who forwarded it is not who it's about. "Fwd: Your invoice" from
 * the owner is about Acme Billing, so notes, logos and the Inbox name the original sender, while a
 * reply still goes to whoever sent it to the agent.
 */

const MARKER =
  /(?:-{2,}\s*Forwarded message\s*-{2,}|Begin forwarded message:|-{2,}\s*Original Message\s*-{2,})/i;
const FROM_LINE = /^\s*\*?From:\*?\s*(.+)$/im;
const ADDRESS = /<([^>\s]+@[^>\s]+)>/;
const BARE = /([^\s<>"']+@[^\s<>"']+\.[a-z]{2,})/i;
const FWD_PREFIX = /^\s*(?:(?:fwd?|fw|tr|wg)\s*:\s*)+/i;

export interface Unwrapped {
  /** The original sender, when the mail is a forward. */
  name: string | null;
  address: string | null;
  /** The subject without "Fwd:". */
  subject: string;
}

export function unwrapForward(subject: string, text: string): Unwrapped | null {
  const marked = MARKER.exec(text);
  const fwdSubject = FWD_PREFIX.test(subject);
  if (!marked && !fwdSubject) return null;
  const after = marked ? text.slice(marked.index) : text;
  const from = FROM_LINE.exec(after)?.[1]?.trim();
  if (!from)
    return fwdSubject
      ? { name: null, address: null, subject: subject.replace(FWD_PREFIX, '') }
      : null;
  const address = (ADDRESS.exec(from)?.[1] ?? BARE.exec(from)?.[1] ?? '').toLowerCase() || null;
  const name =
    from
      .replace(ADDRESS, '')
      .replace(BARE, '')
      .replace(/["'<>[\]]/g, '')
      .trim() || null;
  return { name, address, subject: subject.replace(FWD_PREFIX, '').trim() || subject };
}
