/**
 * What the writer reads from each source: the opening (title, abstract, summary) and then the
 * passages that best match the question, in their original order, within a budget. A paper's
 * results sit in its middle and a web page starts with navigation, so the first N characters are
 * the wrong cut. Quotes are still checked against the whole source, never this selection.
 */

const STOP = new Set(
  'about above after again against also among because been before being between both but could does doing during each from further have having here into itself just more most much only other over same should some such than that their them then there these they this those through under until very what when where which while whom will with would your than ordinary compared versus'.split(
    ' ',
  ),
);

/** The question's content words (and their simple stems), lowercased. */
export function keywords(question: string): string[] {
  const words = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));
  // "fasting" also matches "fast", "restriction" also "restrict": a prefix is enough.
  return [...new Set(words.map((w) => (w.length > 6 ? w.slice(0, w.length - 2) : w)))];
}

interface Block {
  page: number | null;
  text: string;
  order: number;
}

/** Paragraphs, with long ones cut at sentence ends so one block never eats the budget. */
function blocksOf(text: string, page: number | null, start: number): Block[] {
  const out: Block[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= 1_200) {
      out.push({ page, text: p, order: start + out.length });
      continue;
    }
    let cur = '';
    // A "sentence" longer than a block (a table flattened to one line) is cut into pieces too.
    const sentences = p
      .split(/(?<=[.!?])\s+/)
      .flatMap((s) => (s.length <= 900 ? [s] : (s.match(/[\s\S]{1,900}/g) ?? [])));
    for (const s of sentences) {
      if (cur && cur.length + s.length > 900) {
        out.push({ page, text: cur, order: start + out.length });
        cur = '';
      }
      cur = cur ? `${cur} ${s}` : s;
    }
    if (cur) out.push({ page, text: cur, order: start + out.length });
  }
  return out;
}

function score(b: Block, keys: string[]): number {
  const t = b.text.toLowerCase();
  let s = 0;
  for (const k of keys) if (t.includes(k)) s += 2;
  // Results are numbers: a matching passage with figures beats one without.
  if (s > 0 && /\d/.test(t)) s += 1;
  // Menus, link lists and captions carry little.
  if (b.text.length < 80) s -= 1;
  return s;
}

/** The opening kept no matter what (most sources say what they found in it). */
const HEAD_CHARS = 1_800;

export function relevantText(
  question: string,
  source: { text?: string; pages?: string[] },
  budget: number,
): string {
  const keys = keywords(question);
  const blocks: Block[] = [];
  if (source.pages?.length)
    source.pages.forEach((p, i) => {
      blocks.push(...blocksOf(p, i + 1, blocks.length));
    });
  else blocks.push(...blocksOf(source.text ?? '', null, 0));
  if (!blocks.length) return '';

  const keep = new Set<number>();
  let used = 0;
  for (const b of blocks) {
    if (used >= HEAD_CHARS) break;
    keep.add(b.order);
    used += b.text.length;
  }
  const ranked = blocks
    .filter((b) => !keep.has(b.order))
    .map((b) => ({ b, s: score(b, keys) }))
    .filter((x) => x.s > 0)
    .sort((a, z) => z.s - a.s || a.b.order - z.b.order);
  for (const { b } of ranked) {
    if (used + b.text.length > budget) continue;
    keep.add(b.order);
    used += b.text.length;
  }

  // Back in reading order, with page markers for a PDF and "…" where text was skipped.
  const parts: string[] = [];
  let last = -1;
  let page: number | null = null;
  for (const b of blocks) {
    if (!keep.has(b.order)) continue;
    if (b.page !== null && b.page !== page) {
      parts.push(`[page ${b.page}]`);
      page = b.page;
    } else if (last >= 0 && b.order !== last + 1) parts.push('…');
    parts.push(b.text);
    last = b.order;
  }
  // The budget holds for the whole text, the opening included.
  return parts.join('\n\n').slice(0, budget);
}
