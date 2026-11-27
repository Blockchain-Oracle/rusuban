/**
 * Quote checking for research briefs: a quote counts only if its words really are in the source.
 * Comparison ignores what differs between a page and a copy of it (curly vs straight quotes,
 * dashes, spacing, markdown marks, a word broken across a PDF line) but never the words. A quote
 * with an ellipsis must have each part, in order. For a PDF, the page it is on is found here, not
 * taken from the writer.
 */

export function normalize(s: string): string {
  return (
    s
      .normalize('NFKC')
      // A word hyphenated across a PDF line break ("informa-\ntion") is one word.
      .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2')
      .replace(/[‘’‚‛′]/g, "'")
      .replace(/[“”„‟″]/g, '"')
      .replace(/[‐-―−]/g, '-')
      .replace(/­/g, '')
      // Markdown emphasis, links and headings from a converted page.
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`#>|]/g, ' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** The parts of a quote between ellipses (each must appear, in order). */
function parts(quote: string): string[] {
  return normalize(quote)
    .split(/\s*(?:\.\.\.|…)\s*/)
    .map((p) => p.replace(/^["'\s]+|["'\s]+$/g, ''))
    .filter((p) => p.length > 0);
}

/** Quotes shorter than this prove nothing (a word or two appears anywhere). */
export const MIN_QUOTE_CHARS = 20;

const WORD = /[\p{L}\p{N}]/u;

/** `p` at `at` starts and ends on word edges ("effective" never matches inside "ineffective"). */
const onEdges = (haystack: string, p: string, at: number) =>
  !(WORD.test(p[0] ?? '') && WORD.test(haystack[at - 1] ?? '')) &&
  !(WORD.test(p.at(-1) ?? '') && WORD.test(haystack[at + p.length] ?? ''));

function inOrder(haystack: string, pieces: string[]): boolean {
  let from = 0;
  for (const p of pieces) {
    let at = haystack.indexOf(p, from);
    while (at >= 0 && !onEdges(haystack, p, at)) at = haystack.indexOf(p, at + 1);
    if (at < 0) return false;
    from = at + p.length;
  }
  return true;
}

export interface QuoteMatch {
  found: boolean;
  /** 1-based PDF page, when the source has pages. */
  page: number | null;
}

export function findQuote(source: { text?: string; pages?: string[] }, quote: string): QuoteMatch {
  const pieces = parts(quote);
  if (pieces.join(' ').length < MIN_QUOTE_CHARS) return { found: false, page: null };
  if (source.pages?.length) {
    const pages = source.pages.map(normalize);
    // Each page on its own first, so a quote is never credited to the page before it.
    for (let i = 0; i < pages.length; i++)
      if (inOrder(pages[i] ?? '', pieces)) return { found: true, page: i + 1 };
    // Then a quote that runs over a page break: it starts on the first of the two.
    for (let i = 0; i + 1 < pages.length; i++)
      if (inOrder(`${pages[i]} ${pages[i + 1]}`, pieces)) return { found: true, page: i + 1 };
    return { found: false, page: null };
  }
  return { found: inOrder(normalize(source.text ?? ''), pieces), page: null };
}
