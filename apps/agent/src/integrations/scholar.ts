/**
 * Scholarly search for research jobs: OpenAlex (every field, with open-access PDF links) and arXiv
 * (preprints, always with a PDF). Both are free public APIs with no key, called directly. What
 * comes back is someone else's text: callers treat titles and abstracts as data.
 */

export interface Paper {
  title: string;
  /** The page to cite (a DOI, the landing page, or the arXiv abstract). */
  url: string;
  /** An open PDF to read, when there is one. */
  pdfUrl: string | null;
  authors: string | null;
  year: number | null;
  via: 'openalex' | 'arxiv';
}

const TIMEOUT_MS = 15_000;
const UA = 'Rusuban-research/1.0 (+https://rusuban.xyz)';

const authorsLine = (names: string[]) =>
  names.length === 0
    ? null
    : names.length > 3
      ? `${names.slice(0, 3).join(', ')} et al.`
      : names.join(', ');

export async function openAlex(query: string, n = 5): Promise<Paper[]> {
  const params = new URLSearchParams({
    search: query,
    'per-page': String(n),
    select: 'title,publication_year,authorships,doi,primary_location,best_oa_location',
  });
  const res = await fetch(`https://api.openalex.org/works?${params}`, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OpenAlex ${res.status}`);
  const data = (await res.json()) as {
    results?: {
      title?: string | null;
      publication_year?: number | null;
      doi?: string | null;
      authorships?: { author?: { display_name?: string } }[];
      primary_location?: { landing_page_url?: string | null } | null;
      best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
    }[];
  };
  return (data.results ?? [])
    .map((w): Paper | null => {
      const url =
        w.doi ?? w.primary_location?.landing_page_url ?? w.best_oa_location?.landing_page_url;
      if (!w.title || !url) return null;
      return {
        title: w.title,
        url,
        pdfUrl: w.best_oa_location?.pdf_url ?? null,
        authors: authorsLine(
          (w.authorships ?? []).map((a) => a.author?.display_name ?? '').filter(Boolean),
        ),
        year: w.publication_year ?? null,
        via: 'openalex',
      };
    })
    .filter((p): p is Paper => p !== null);
}

/** arXiv's Atom feed, read with a few patterns (titles and links only; no HTML is rendered). */
export async function arxiv(query: string, n = 4): Promise<Paper[]> {
  const params = new URLSearchParams({
    search_query: `all:${query}`,
    start: '0',
    max_results: String(n),
    sortBy: 'relevance',
  });
  const res = await fetch(`https://export.arxiv.org/api/query?${params}`, {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`arXiv ${res.status}`);
  const xml = await res.text();
  const tag = (block: string, name: string) =>
    block
      .match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1]
      ?.replace(/\s+/g, ' ')
      .trim() ?? '';
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map((m): Paper | null => {
      const e = m[1] ?? '';
      const abs = tag(e, 'id');
      // The PDF link, whatever order arXiv writes the attributes in.
      const pdfTag = [...e.matchAll(/<link\b[^>]*>/g)]
        .map((l) => l[0])
        .find((l) => /title="pdf"|type="application\/pdf"/.test(l));
      const pdf = pdfTag?.match(/href="([^"]+)"/)?.[1] ?? null;
      const title = tag(e, 'title');
      if (!abs || !title) return null;
      return {
        title,
        url: abs.replace(/^http:/, 'https:'),
        pdfUrl: pdf ? pdf.replace(/^http:/, 'https:') : null,
        authors: authorsLine([...e.matchAll(/<name>([^<]+)<\/name>/g)].map((a) => a[1] ?? '')),
        year: Number(tag(e, 'published').slice(0, 4)) || null,
        via: 'arxiv',
      };
    })
    .filter((p): p is Paper => p !== null);
}

// ── A paper's record and its free copies (Papers folders) ──────────────────

/** A paper as a Papers folder keeps it: the published record, from OpenAlex or arXiv. */
export interface PaperRecord {
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  arxivId: string | null;
  url: string | null;
  abstract: string | null;
  /** OpenAlex's id, when it has the work (for Find more). */
  openalexId: string | null;
}

const OPENALEX = 'https://api.openalex.org';
const RECORD_SELECT =
  'id,doi,display_name,publication_year,authorships,primary_location,abstract_inverted_index';

export const DOI_RE = /\b(10\.\d{4,9}\/[-._;()/:a-z0-9]*[a-z0-9])/i;
export const ARXIV_RE = /arxiv(?:\.org\/(?:abs|pdf)\/|[:\s_-]*)(\d{4}\.\d{4,5})(?:v\d+)?/i;
/** A bare new-style arXiv id ("2310.06825") typed on its own. */
const BARE_ARXIV = /^(\d{4}\.\d{4,5})(?:v\d+)?$/;

interface Work {
  id: string;
  doi: string | null;
  display_name: string | null;
  publication_year: number | null;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
}

async function openAlexGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${OPENALEX}${path}`, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`OpenAlex ${res.status}`);
  return (await res.json()) as T;
}

const byDoi = (doi: string) =>
  openAlexGet<Work>(`/works/doi:${encodeURIComponent(doi.toLowerCase())}?select=${RECORD_SELECT}`);

/** Words only, lower case: titles compare equal across punctuation, case and line breaks. */
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);

export function titleSimilarity(a: string, b: string): number {
  const x = new Set(words(a));
  const y = new Set(words(b));
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / Math.max(x.size, y.size);
}

/** OpenAlex keeps abstracts as word → positions; this puts the words back in order. */
function abstractText(index: Record<string, number[]> | null | undefined): string | null {
  if (!index) return null;
  const out: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) out[p] = word;
  const text = out.filter(Boolean).join(' ');
  return text.length > 40 ? text : null;
}

function fromWork(w: Work): PaperRecord | null {
  if (!w.display_name) return null;
  const doi = w.doi?.replace(/^https?:\/\/doi\.org\//i, '') ?? null;
  return {
    title: w.display_name,
    authors: authorsLine(
      (w.authorships ?? []).map((a) => a.author?.display_name ?? '').filter(Boolean),
    ),
    year: w.publication_year ?? null,
    venue: w.primary_location?.source?.display_name ?? null,
    doi,
    arxivId: doi?.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1] ?? null,
    url: w.doi ?? null,
    abstract: abstractText(w.abstract_inverted_index),
    openalexId: w.id.replace('https://openalex.org/', ''),
  };
}

const xmlTag = (entry: string, tag: string) =>
  entry
    .match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]
    ?.replace(/\s+/g, ' ')
    .trim() ?? null;

/** The arXiv listing itself: authoritative for an arXiv paper's title, authors and date. */
async function arxivRecord(id: string): Promise<PaperRecord | null> {
  const res = await fetch(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const entry = (await res.text()).match(/<entry>([\s\S]*?)<\/entry>/)?.[1];
  const title = entry ? xmlTag(entry, 'title') : null;
  if (!entry || !title) return null;
  return {
    title,
    authors: authorsLine(
      [...entry.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)].map((m) => m[1] ?? ''),
    ),
    year: Number(xmlTag(entry, 'published')?.slice(0, 4)) || null,
    venue: 'arXiv',
    doi: `10.48550/arXiv.${id}`,
    arxivId: id,
    url: `https://arxiv.org/abs/${id}`,
    abstract: xmlTag(entry, 'summary'),
    openalexId: null,
  };
}

/** What someone typed or pasted, read as a DOI, an arXiv id, a link or a title. */
export function readPaperInput(raw: string): {
  doi: string | null;
  arxivId: string | null;
  link: string | null;
  title: string | null;
} {
  const s = raw.trim();
  const arxivId = (s.match(BARE_ARXIV) ?? s.match(ARXIV_RE))?.[1] ?? null;
  const doiHit = s.match(DOI_RE)?.[1]?.replace(/[.,;)]+$/, '') ?? null;
  const arxivDoi = doiHit?.match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i)?.[1] ?? null;
  const link = /^https?:\/\//i.test(s) ? s : null;
  return {
    doi: doiHit && !arxivDoi ? doiHit : null,
    arxivId: arxivId ?? arxivDoi,
    link,
    title: !link && !doiHit && !arxivId && s.length >= 8 ? s : null,
  };
}

/**
 * The published record of a paper: by its DOI, then its arXiv id, then its title. A title is
 * accepted only when it matches closely, so a wrong paper is never attached; no match is normal.
 * Ported from Konkyo's findMetadata.
 */
export async function findRecord(input: {
  doi?: string | null;
  arxivId?: string | null;
  title?: string | null;
}): Promise<PaperRecord | null> {
  if (input.doi) {
    const hit = fromWork((await byDoi(input.doi)) ?? ({} as Work));
    if (hit) return hit;
  }
  if (input.arxivId) {
    // OpenAlex may hold the published version (kept) or a later repost merged into the arXiv
    // record (wrong year and DOI): its record is used only for the same paper at about the
    // same time; otherwise the arXiv listing is the record.
    const [listing, work] = await Promise.all([
      arxivRecord(input.arxivId).catch(() => null),
      byDoi(`10.48550/arXiv.${input.arxivId}`).catch(() => null),
    ]);
    const hit = work ? fromWork(work) : null;
    const same =
      listing && hit
        ? Math.abs((hit.year ?? 0) - (listing.year ?? 0)) <= 3 &&
          titleSimilarity(listing.title, hit.title) >= 0.85
        : Boolean(hit);
    if (hit && same) return { ...hit, arxivId: input.arxivId };
    if (listing) return listing;
  }
  const title = input.title?.trim();
  if (title && words(title).length >= 4) {
    const res = await openAlexGet<{ results: Work[] }>(
      `/works?search=${encodeURIComponent(title)}&per-page=3&select=${RECORD_SELECT}`,
    );
    const best = (res?.results ?? [])
      .map((w) => ({ w, score: titleSimilarity(title, w.display_name ?? '') }))
      .sort((a, b) => b.score - a.score)[0];
    if (best && best.score >= 0.85) return fromWork(best.w);
  }
  return null;
}

/**
 * Where a paper can be read for free, best first: arXiv itself, then every open location
 * OpenAlex knows with a PDF link (its "best" is sometimes a dead mirror, so callers try each).
 * Empty when there is no free copy: the folder then asks for the PDF.
 */
export async function openAccessPdfs(r: Pick<PaperRecord, 'doi' | 'arxivId'>): Promise<string[]> {
  type Location = { pdf_url?: string | null; is_oa?: boolean };
  const work =
    r.doi && !/^10\.48550\//i.test(r.doi)
      ? await openAlexGet<{ best_oa_location?: Location | null; locations?: Location[] }>(
          `/works/doi:${encodeURIComponent(r.doi.toLowerCase())}?select=best_oa_location,locations`,
        ).catch(() => null)
      : null;
  const candidates = [
    r.arxivId ? `https://arxiv.org/pdf/${r.arxivId}` : null,
    ...(work?.locations ?? [])
      .filter((l) => l.is_oa && l.pdf_url)
      .map((l) => l.pdf_url as string)
      .sort((a, b) => Number(/arxiv\.org/.test(b)) - Number(/arxiv\.org/.test(a))),
    work?.best_oa_location?.pdf_url ?? null,
  ];
  return [...new Set(candidates.filter((u): u is string => Boolean(u)))];
}

/** Open-access papers for a query that have a free PDF (for Find more). */
export async function searchOpenPapers(query: string, n = 8): Promise<PaperRecord[]> {
  const filter = 'open_access.is_oa:true,type:article|preprint|review';
  const page = await openAlexGet<{ results: Work[] }>(
    `/works?search=${encodeURIComponent(query)}&filter=${filter}&per-page=${n}&select=${RECORD_SELECT}`,
  );
  return (page?.results ?? []).map(fromWork).filter((p): p is PaperRecord => p !== null);
}

/**
 * Papers like the ones given: OpenAlex's related works of each, ranked by how many of them point
 * at it, kept only when it is open access (so it can be added with its PDF). Works already in
 * the folder are left out. No model involved: what comes back is what OpenAlex links.
 */
export async function relatedOpenPapers(
  dois: string[],
  exclude: Set<string>,
  n = 5,
): Promise<PaperRecord[]> {
  const seeds = await Promise.all(
    dois
      .slice(0, 8)
      .map((d) =>
        openAlexGet<{ id: string; related_works?: string[] }>(
          `/works/doi:${encodeURIComponent(d.toLowerCase())}?select=id,related_works`,
        ).catch(() => null),
      ),
  );
  const own = new Set(
    seeds.filter(Boolean).map((w) => (w as { id: string }).id.replace('https://openalex.org/', '')),
  );
  const votes = new Map<string, number>();
  for (const w of seeds)
    for (const r of w?.related_works ?? []) {
      const id = r.replace('https://openalex.org/', '');
      if (!own.has(id)) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
  const ranked = [...votes]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
    .slice(0, 40);
  if (!ranked.length) return [];
  const page = await openAlexGet<{ results: Work[] }>(
    `/works?filter=openalex:${ranked.join('|')},open_access.is_oa:true&per-page=40&select=${RECORD_SELECT}`,
  );
  const order = new Map(ranked.map((id, i) => [id, i]));
  return (page?.results ?? [])
    .map(fromWork)
    .filter((p): p is PaperRecord => p !== null)
    .filter((p) => !(p.doi && exclude.has(p.doi.toLowerCase())))
    .sort((a, b) => (order.get(a.openalexId ?? '') ?? 99) - (order.get(b.openalexId ?? '') ?? 99))
    .slice(0, n);
}
