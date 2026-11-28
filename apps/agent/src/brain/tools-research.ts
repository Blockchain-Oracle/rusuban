import { tool } from 'ai';
import { z } from 'zod';
import { announce } from '../core/announce.ts';
import { publicPage } from '../integrations/web.ts';
import { startBrowse } from '../modules/errands/errands.ts';
import { listResearch, startResearch } from '../modules/research/research.ts';
import { getUpload, uploadText } from '../modules/uploads/uploads.ts';
import type { RunScope } from './tools.ts';
import { wrapUntrusted } from './untrusted.ts';

/** Research jobs and read-only browsing: both start work that reports back into this chat. */
export function researchTools(s: RunScope, stableId: (runId: string, callId: string) => string) {
  return {
    read_file: tool({
      description:
        'Read more of a file the owner attached in chat (its id is in the message), from a page on. PDFs come back with [page N] markers: cite pages as p. N.',
      inputSchema: z.object({
        fileId: z.string().max(60),
        fromPage: z.number().int().min(1).max(2_000).default(1),
      }),
      execute: async ({ fileId, fromPage }) => {
        const u = getUpload(s.db, fileId);
        if (!u) return 'That file is not available.';
        s.state.untrustedSeen = true;
        const { text, through } = uploadText(u, fromPage, 20_000);
        return wrapUntrusted(s.delimiter, 'file', u.id, {
          name: u.name,
          pages: u.totalPages,
          through,
          text,
        });
      },
    }),
    start_research: tool({
      description:
        'Research a question properly: searches the web and scholarly papers (OpenAlex, arXiv), reads the best sources (PDFs page by page) and writes a brief in which every finding quotes its source word for word, checked in code. Takes a few minutes; the brief comes back into this chat. Use it when the answer needs several sources (evidence, comparisons, studies, "what does the research say"); for one quick fact, use web_search.',
      inputSchema: z.object({ question: z.string().min(8).max(500) }),
      execute: async ({ question }, { toolCallId }) => {
        if (listResearch(s.db, 20).filter((r) => r.status === 'running').length >= 2)
          return {
            started: false,
            note: 'Two research jobs are already running; try again when one finishes.',
          };
        const id = startResearch(
          s.db,
          s.config,
          {
            question,
            conversationId: s.conversationId,
            id: `research-${stableId(s.runId, toolCallId)}`,
          },
          s.log,
        );
        announce(s.db, { kind: 'research', title: question, href: `/research/${id}` });
        return {
          started: true,
          link: `/research/${id}`,
          note: 'Researching now. The brief comes back here in a few minutes; tell the owner that in one short line.',
        };
      },
    }),
    browse: tool({
      description:
        "Look at a website in a real browser, read-only: open pages, follow links, scroll and use the site's own search to find something a plain read can't (a price after choosing options, opening hours, stock, a page that needs JavaScript). It never signs in, fills forms, books, buys or submits. Takes a minute or two; the answer comes back into this chat, and the owner can watch it live. For an ordinary page, web_read is faster.",
      inputSchema: z.object({
        url: z.string().max(2_000).describe('The page to start on'),
        goal: z.string().min(5).max(400).describe('What to find, in plain words'),
      }),
      execute: async ({ url, goal }, { toolCallId }) => {
        const u = await publicPage(url);
        if (!u) return { started: false, note: 'Only public http(s) pages can be browsed.' };
        if (!s.gw.has('browserbase'))
          return { started: false, note: 'No browser is connected to this agent; use web_read.' };
        const id = startBrowse(
          s.db,
          s.config,
          {
            goal,
            url: u.toString(),
            conversationId: s.conversationId,
            id: `browse-${stableId(s.runId, toolCallId)}`,
          },
          s.log,
        );
        announce(s.db, { kind: 'browse', title: goal, href: `/errand/${id}` });
        return {
          started: true,
          link: `/errand/${id}`,
          note: 'Browsing now, read-only. The answer comes back here; the owner can watch it live.',
        };
      },
    }),
  };
}
