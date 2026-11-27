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
