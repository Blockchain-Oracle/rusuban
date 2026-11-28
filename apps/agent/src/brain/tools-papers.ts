import { tool } from 'ai';
import { z } from 'zod';
import {
  addPaper,
  createFolder,
  folderPapers,
  getFolder,
  getPaper,
  listFolders,
  PaperError,
  paperLine,
  paperText,
  searchFolder,
} from '../modules/papers/papers.ts';
import type { RunScope } from './tools.ts';
import { wrapUntrusted } from './untrusted.ts';

/**
 * Papers folders in chat: list and make folders, add a paper by DOI, arXiv id, link or title,
 * and answer from a folder's own papers with page citations that open the PDF at that page.
 */
export function paperTools(s: RunScope) {
  return {
    list_folders: tool({
      description:
        "The owner's Papers folders (reading lists of research papers) with how many papers each holds.",
      inputSchema: z.object({}),
      execute: async () => ({
        folders: listFolders(s.db).map((f) => ({ id: f.id, name: f.name, papers: f.count })),
      }),
    }),

    create_folder: tool({
      description:
        'Make a new Papers folder when the owner asks for one (a topic, a thesis chapter, a reading list).',
      inputSchema: z.object({ name: z.string().trim().min(1).max(80) }),
      execute: async ({ name }) => {
        const f = createFolder(s.db, name);
        return { id: f.id, name: f.name, link: `/papers/${f.id}` };
      },
    }),

    add_paper: tool({
      description:
        'Add a paper to a Papers folder by its DOI, arXiv id, link or exact title. Finds the published record and a free PDF; with no free copy the paper is still added and the owner is asked to upload the PDF. Say which happened.',
      inputSchema: z.object({
        folderId: z.string().max(60),
        paper: z.string().trim().min(3).max(500).describe('DOI, arXiv id, link or exact title'),
      }),
      execute: async ({ folderId, paper }) => {
        try {
          const r = await addPaper(s.db, s.config, s.gw, folderId, paper, 'agent');
          return {
            added: !r.existed,
            alreadyThere: r.existed,
            id: r.paper.id,
            title: r.paper.title,
            pdf:
              r.paper.status === 'ready'
                ? `${r.paper.totalPages ?? '?'} pages`
                : 'no free copy: ask the owner to upload the PDF',
            link: `/paper/${r.paper.id}`,
          };
        } catch (err) {
          if (err instanceof PaperError) return { added: false, note: err.message };
          throw err;
        }
      },
    }),

    search_papers: tool({
      description:
        "Find what a Papers folder's own papers say about a question: the best passages of each paper, with [page N] markers. Answer only from these, and cite every point as a link to its page: [Title, p. N](/paper/<paperId>?page=N). If the papers don't say, say so.",
      inputSchema: z.object({
        folderId: z.string().max(60),
        question: z.string().min(3).max(500),
      }),
      execute: async ({ folderId, question }) => {
        const f = getFolder(s.db, folderId);
        if (!f) return { found: false, note: 'No such folder.' };
        const hits = searchFolder(s.db, folderId, question);
        const waiting = folderPapers(s.db, folderId).filter((p) => p.status !== 'ready').length;
        if (!hits.length)
          return {
            found: false,
            note: waiting
              ? 'None of its papers has a PDF yet; ask the owner to upload them.'
              : 'The folder has no papers yet.',
          };
        s.state.untrustedSeen = true;
        return {
          folder: f.name,
          withoutPdf: waiting,
          papers: hits.map((h) =>
            wrapUntrusted(s.delimiter, 'paper', h.paperId, {
              paperId: h.paperId,
              title: h.title,
              text: h.text,
            }),
          ),
        };
      },
    }),

    read_paper: tool({
      description:
        "Read a paper in a Papers folder from a page on (its text with [page N] markers), when the passages from search_papers aren't enough. Cite pages as links: [Title, p. N](/paper/<paperId>?page=N).",
      inputSchema: z.object({
        paperId: z.string().max(60),
        fromPage: z.number().int().min(1).max(2_000).default(1),
      }),
      execute: async ({ paperId, fromPage }) => {
        const p = getPaper(s.db, paperId);
        if (!p) return 'No such paper.';
        if (p.status !== 'ready') return 'That paper has no PDF yet; the owner can upload it.';
        s.state.untrustedSeen = true;
        const { text, through } = paperText(p, fromPage, 20_000);
        return wrapUntrusted(s.delimiter, 'paper', p.id, {
          title: p.title,
          about: paperLine(p),
          pages: p.totalPages,
          through,
          text,
        });
      },
    }),
  };
}
