import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GatewayClient } from '@rusuban/sprites';
import { and, asc, count, desc, eq } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import type { Db } from '../../db/client.ts';
import { paperFolders, papers } from '../../db/schema.ts';
import { ensureFolder, rusubanFolders, uploadFile } from '../../integrations/box.ts';
import { fetchPdfBytes, isPdf, PDF_MAX_BYTES, pdfFromBytes } from '../../integrations/pdf.ts';
import {
  ARXIV_RE,
  DOI_RE,
  findRecord,
  openAccessPdfs,
  type PaperRecord,
  readPaperInput,
} from '../../integrations/scholar.ts';
import { relevantText } from '../research/passages.ts';

/**
 * Papers: folders of research papers the owner reads and asks about. A folder starts on the
 * agent; Box keeps a copy once the owner chooses it. Each paper keeps its PDF (so it opens at
 * the page a quote came from) and the text of its pages (so answers cite the page).
 */

export type Folder = typeof paperFolders.$inferSelect;
export type Paper = typeof papers.$inferSelect;

/** Papers one folder holds (a reading list, not a library). */
export const MAX_PAPERS_PER_FOLDER = 60;

export const paperFile = (config: Pick<Config, 'DATA_DIR'>, id: string) =>
  join(config.DATA_DIR, 'papers', `${id}.pdf`);

export class PaperError extends Error {
  readonly code: 'not_found' | 'full' | 'not_pdf' | 'too_large' | 'unreadable' | 'no_folder';
  constructor(code: PaperError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

const changed = (db: Db, folderId: string) =>
  appendEvent(db, GLOBAL_STREAM, 'papers', { folderId });

// ── Folders ────────────────────────────────────────────────────────────────

export function createFolder(db: Db, name: string): Folder {
  const row = db
    .insert(paperFolders)
    .values({ id: `folder-${randomUUID().slice(0, 12)}`, name: name.trim().slice(0, 80) })
    .returning()
    .get();
  changed(db, row.id);
  return row;
}

export function getFolder(db: Db, id: string): Folder | undefined {
  return db.select().from(paperFolders).where(eq(paperFolders.id, id)).get();
}

/** Folders, newest change first, with how many papers each holds. */
export function listFolders(db: Db): (Folder & { count: number })[] {
  const counts = new Map(
    db
      .select({ folderId: papers.folderId, n: count() })
      .from(papers)
      .groupBy(papers.folderId)
      .all()
      .map((r) => [r.folderId, r.n]),
  );
  return db
    .select()
    .from(paperFolders)
    .orderBy(desc(paperFolders.updatedAt))
    .all()
    .map((f) => ({ ...f, count: counts.get(f.id) ?? 0 }));
}

export function renameFolder(db: Db, id: string, name: string): Folder | undefined {
  const row = db
    .update(paperFolders)
    .set({ name: name.trim().slice(0, 80), updatedAt: clock.now() })
    .where(eq(paperFolders.id, id))
    .returning()
    .get();
  if (row) changed(db, id);
  return row;
}

export function folderPapers(db: Db, folderId: string): Paper[] {
  return db
    .select()
    .from(papers)
    .where(eq(papers.folderId, folderId))
    .orderBy(asc(papers.createdAt))
    .all();
}

/** A folder and its papers' files on the agent. Copies in Box stay (said by the caller). */
export function deleteFolder(db: Db, config: Pick<Config, 'DATA_DIR'>, id: string): boolean {
  for (const p of folderPapers(db, id)) rmSync(paperFile(config, p.id), { force: true });
  const n = db.delete(paperFolders).where(eq(paperFolders.id, id)).run().changes;
  if (n) appendEvent(db, GLOBAL_STREAM, 'papers', { folderId: id, deleted: true });
  return n > 0;
}

// ── Papers ─────────────────────────────────────────────────────────────────

export function getPaper(db: Db, id: string): Paper | undefined {
  return db.select().from(papers).where(eq(papers.id, id)).get();
}

export function deletePaper(db: Db, config: Pick<Config, 'DATA_DIR'>, id: string): boolean {
  const p = getPaper(db, id);
  if (!p) return false;
  rmSync(paperFile(config, id), { force: true });
  db.delete(papers).where(eq(papers.id, id)).run();
  touchFolder(db, p.folderId);
  return true;
}

function touchFolder(db: Db, folderId: string) {
  db.update(paperFolders)
    .set({ updatedAt: clock.now() })
    .where(eq(paperFolders.id, folderId))
    .run();
  changed(db, folderId);
}

/** The bytes written whole (a half-written PDF never opens as the paper). */
function keepPdf(config: Pick<Config, 'DATA_DIR'>, id: string, bytes: Uint8Array) {
  const file = paperFile(config, id);
  mkdirSync(join(config.DATA_DIR, 'papers'), { recursive: true });
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
}

export function readPaperBytes(config: Pick<Config, 'DATA_DIR'>, id: string): Buffer | null {
  const file = paperFile(config, id);
  return existsSync(file) ? readFileSync(file) : null;
}

/** The first free copy that is really a PDF we can read, or null. */
async function firstReadable(urls: string[]) {
  for (const url of urls.slice(0, 4)) {
    try {
      const bytes = await fetchPdfBytes(url);
      const text = await pdfFromBytes(bytes);
      if (text.pages.some((p) => p.trim())) return { bytes, text };
    } catch {
      // A dead mirror or a landing page: the next copy is tried.
    }
  }
  return null;
}

/**
 * A paper added by DOI, arXiv id, link or title. Its record comes from OpenAlex or arXiv; its
 * PDF from the free copies, best first. With no free copy the paper is still kept, saying
 * "Upload the PDF". The same DOI twice in a folder is the same paper.
 */
export async function addPaper(
  db: Db,
  config: Pick<Config, 'DATA_DIR'>,
  gw: GatewayClient | null,
  folderId: string,
  input: string,
  addedBy: 'you' | 'agent' = 'you',
): Promise<{ paper: Paper; existed: boolean }> {
  const folder = getFolder(db, folderId);
  if (!folder) throw new PaperError('no_folder', 'That folder no longer exists.');
  const what = readPaperInput(input);
  const direct = what.link && /\.pdf($|[?#])|\/pdf\//i.test(what.link) ? what.link : null;
  const record: PaperRecord | null = await findRecord({
    doi: what.doi,
    arxivId: what.arxivId,
    title: what.title,
  }).catch(() => null);
  if (!record && !direct)
    throw new PaperError(
      'not_found',
      what.title
        ? 'Couldn’t find a paper with that title. Try its DOI or arXiv id, or upload the PDF.'
        : 'Couldn’t find that paper. Try its DOI or arXiv id, or upload the PDF.',
    );
  if (record?.doi) {
    const same = db
      .select()
      .from(papers)
      .where(and(eq(papers.folderId, folderId), eq(papers.doi, record.doi)))
      .get();
    if (same) return { paper: same, existed: true };
  }
  if (folderPapers(db, folderId).length >= MAX_PAPERS_PER_FOLDER)
    throw new PaperError('full', `A folder holds ${MAX_PAPERS_PER_FOLDER} papers. Start another.`);

  const copies = [...(direct ? [direct] : []), ...(record ? await openAccessPdfs(record) : [])];
  const got = await firstReadable([...new Set(copies)]);
  const id = `paper-${randomUUID().slice(0, 12)}`;
  if (got) keepPdf(config, id, got.bytes);
  const paper = db
    .insert(papers)
    .values({
      id,
      folderId,
      title: record?.title ?? titleFromText(got?.text.pages[0]) ?? 'Untitled paper',
      authors: record?.authors ?? null,
      year: record?.year ?? null,
      venue: record?.venue ?? null,
      doi: record?.doi ?? null,
      arxivId: record?.arxivId ?? null,
      url: record?.url ?? what.link,
      abstract: record?.abstract ?? null,
      status: got ? 'ready' : 'needs_pdf',
      note: got ? null : 'No free copy found. Upload the PDF.',
      totalPages: got?.text.totalPages ?? null,
      pages: got?.text.pages ?? null,
      bytes: got?.bytes.byteLength ?? null,
      addedBy,
    })
    .returning()
    .get();
  touchFolder(db, folderId);
  recordActivity(db, {
    kind: 'paper_added',
    title: `Added "${paper.title}" to ${folder.name}`,
    // The agent adds papers only when the owner asks it to.
    startedBy: 'you',
    outcome: got ? 'done' : 'info',
    source: 'papers',
    detail: { paperId: id, folderId },
  });
  if (got && folder.provider === 'box' && gw) await copyToBox(db, config, gw, folder, paper);
  return { paper: getPaper(db, id) ?? paper, existed: false };
}

/** The first line that reads like a title, for a PDF no record was found for. */
function titleFromText(first: string | undefined): string | null {
  const line = first
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l.length >= 12 && l.length <= 200 && /\p{L}{3}/u.test(l));
  return line ?? null;
}

/**
 * A PDF the owner uploaded: into a paper that was waiting for it, or as a new paper whose record
 * is found from the DOI or arXiv id printed in it (or its first line as a title).
 */
export async function addUpload(
  db: Db,
  config: Pick<Config, 'DATA_DIR'>,
  gw: GatewayClient | null,
  folderId: string,
  file: { name: string; bytes: Uint8Array },
  intoPaperId?: string,
): Promise<Paper> {
  const folder = getFolder(db, folderId);
  if (!folder) throw new PaperError('no_folder', 'That folder no longer exists.');
  if (file.bytes.byteLength > PDF_MAX_BYTES)
    throw new PaperError('too_large', 'That PDF is over 15 MB.');
  if (!isPdf(file.bytes)) throw new PaperError('not_pdf', 'That file isn’t a PDF.');
  const text = await pdfFromBytes(file.bytes).catch(() => null);
  if (!text?.pages.some((p) => p.trim()))
    throw new PaperError('unreadable', 'Couldn’t read any text in that PDF (is it a scan?).');
  const waiting = intoPaperId ? getPaper(db, intoPaperId) : undefined;
  if (waiting && waiting.folderId === folderId) {
    keepPdf(config, waiting.id, file.bytes);
    db.update(papers)
      .set({
        status: 'ready',
        note: null,
        totalPages: text.totalPages,
        pages: text.pages,
        bytes: file.bytes.byteLength,
      })
      .where(eq(papers.id, waiting.id))
      .run();
    touchFolder(db, folderId);
    const done = getPaper(db, waiting.id) as Paper;
    if (folder.provider === 'box' && gw) await copyToBox(db, config, gw, folder, done);
    return getPaper(db, waiting.id) as Paper;
  }
  if (folderPapers(db, folderId).length >= MAX_PAPERS_PER_FOLDER)
    throw new PaperError('full', `A folder holds ${MAX_PAPERS_PER_FOLDER} papers. Start another.`);
  const head = text.pages.slice(0, 2).join('\n').slice(0, 8_000);
  const doi = head.match(DOI_RE)?.[1]?.replace(/[.,;)]+$/, '') ?? null;
  const arxivId = (file.name.match(ARXIV_RE) ?? head.match(ARXIV_RE))?.[1] ?? null;
  const record = await findRecord({ doi, arxivId, title: titleFromText(text.pages[0]) }).catch(
    () => null,
  );
  const id = `paper-${randomUUID().slice(0, 12)}`;
  keepPdf(config, id, file.bytes);
  const paper = db
    .insert(papers)
    .values({
      id,
      folderId,
      title:
        record?.title ??
        titleFromText(text.pages[0]) ??
        file.name.replace(/\.pdf$/i, '').slice(0, 200),
      authors: record?.authors ?? null,
      year: record?.year ?? null,
      venue: record?.venue ?? null,
      doi: record?.doi ?? null,
      arxivId: record?.arxivId ?? null,
      url: record?.url ?? null,
      abstract: record?.abstract ?? null,
      status: 'ready',
      totalPages: text.totalPages,
      pages: text.pages,
      bytes: file.bytes.byteLength,
      addedBy: 'you',
    })
    .returning()
    .get();
  touchFolder(db, folderId);
  recordActivity(db, {
    kind: 'paper_added',
    title: `Added "${paper.title}" to ${folder.name}`,
    startedBy: 'you',
    outcome: 'done',
    source: 'papers',
    detail: { paperId: id, folderId },
  });
  if (folder.provider === 'box' && gw) await copyToBox(db, config, gw, folder, paper);
  return getPaper(db, id) as Paper;
}

// ── Box ────────────────────────────────────────────────────────────────────

/** One paper's PDF into the folder's Box folder (best effort: the copy on the agent stays). */
async function copyToBox(
  db: Db,
  config: Pick<Config, 'DATA_DIR'>,
  gw: GatewayClient,
  folder: Folder,
  paper: Paper,
): Promise<void> {
  if (!folder.remoteFolderId || paper.boxFileId) return;
  const bytes = readPaperBytes(config, paper.id);
  if (!bytes) return;
  const name = `${paper.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)}.pdf`;
  const fileId = await uploadFile(
    gw,
    folder.remoteFolderId,
    name,
    new Uint8Array(bytes),
    'application/pdf',
  ).catch(() => null);
  if (fileId) db.update(papers).set({ boxFileId: fileId }).where(eq(papers.id, paper.id)).run();
}

/** Keep this folder in Box too: Rusuban/Papers/<name>, every PDF now and each one added later. */
export async function attachBox(
  db: Db,
  config: Pick<Config, 'DATA_DIR'>,
  gw: GatewayClient,
  folderId: string,
): Promise<{ copied: number; failed: number }> {
  const folder = getFolder(db, folderId);
  if (!folder) throw new PaperError('no_folder', 'That folder no longer exists.');
  const root = (await rusubanFolders(db, gw)).root;
  const papersRoot = await ensureFolder(gw, root, 'Papers');
  const remote =
    folder.remoteFolderId ??
    (await ensureFolder(gw, papersRoot, folder.name.replace(/[\\/:*?"<>|]/g, '-')));
  db.update(paperFolders)
    .set({ provider: 'box', remoteFolderId: remote, updatedAt: clock.now() })
    .where(eq(paperFolders.id, folderId))
    .run();
  const kept = getFolder(db, folderId) as Folder;
  let copied = 0;
  let failed = 0;
  for (const p of folderPapers(db, folderId).filter((x) => x.status === 'ready' && !x.boxFileId)) {
    await copyToBox(db, config, gw, kept, p);
    if (getPaper(db, p.id)?.boxFileId) copied++;
    else failed++;
  }
  changed(db, folderId);
  return { copied, failed };
}

// ── Reading and asking ─────────────────────────────────────────────────────

/** A paper's text with page markers, from `from` (1-based), for at most `chars` characters. */
export function paperText(
  p: Paper,
  from = 1,
  chars = 24_000,
): { text: string; through: number | null } {
  if (!p.pages?.length) return { text: '', through: null };
  let out = '';
  let last = from - 1;
  for (let i = Math.max(0, from - 1); i < p.pages.length; i++) {
    const block = `[page ${i + 1}]\n${p.pages[i]}\n\n`;
    if (out.length + block.length > chars && out) break;
    out += block;
    last = i + 1;
  }
  return { text: out.slice(0, chars), through: last };
}

/**
 * The passages in a folder that best answer a question, per paper with page markers (the
 * opening of each paper too, where its findings are summarised). Budgeted across the papers.
 */
export function searchFolder(
  db: Db,
  folderId: string,
  question: string,
  budget = 36_000,
): { paperId: string; title: string; text: string }[] {
  const ready = folderPapers(db, folderId).filter((p) => p.status === 'ready' && p.pages?.length);
  if (!ready.length) return [];
  const each = Math.max(3_000, Math.floor(budget / ready.length));
  return ready.map((p) => ({
    paperId: p.id,
    title: p.title,
    text: relevantText(question, { pages: p.pages ?? [] }, each),
  }));
}

/** "Lee, Park et al. · 2021 · 12 pages", for lists and the model. */
export function paperLine(p: Paper): string {
  return [p.authors, p.year ? String(p.year) : null, p.totalPages ? `${p.totalPages} pages` : null]
    .filter(Boolean)
    .join(' · ');
}
