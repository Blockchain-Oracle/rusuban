import { tool } from 'ai';
import { z } from 'zod';
import { recordActivity } from '../core/activity.ts';
import { announce } from '../core/announce.ts';
import { appCondition } from '../core/graph.ts';
import { composioExecute } from '../integrations/composio.ts';
import { appAccess, markSignedOut, rememberResume, SIGNED_OUT } from '../modules/apps/access.ts';
import type { RunScope } from './tools.ts';

/** Google's own file types: a CSV becomes a real Sheet, text a real Doc (Drive converts them). */
const MIME = {
  sheet: 'application/vnd.google-apps.spreadsheet',
  doc: 'application/vnd.google-apps.document',
} as const;

const MAX_ROWS = 2_000;
const MAX_TEXT = 100_000;

/** One CSV cell: quoted when it holds a comma, a quote or a line break. */
const cell = (v: string | number | null) => {
  const s = v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (columns: string[], rows: (string | number | null)[][]) =>
  [columns, ...rows].map((r) => r.map(cell).join(',')).join('\n');

/**
 * The owner's own Google Drive, written to: a spreadsheet or a document the owner asked for (their
 * money, a list, research notes). Like case evidence in Box, it is the owner's own storage, so it
 * runs under the internal record-keeping rule and lands in Activity; nothing is shared or sent.
 */
export function driveTools(s: RunScope) {
  return {
    save_to_drive: tool({
      description:
        "Save something to the owner's own Google Drive as a real Google Sheet (columns and rows) or Google Doc (text), and return its link. Use it when the owner asks for a spreadsheet, a sheet, an Excel, a table or a doc of something (their money, subscriptions, a list, research notes), or when you offered one and they said yes. Fill it from data you read with your tools; never invent figures. It is private to the owner; nothing is shared.",
      inputSchema: z.object({
        title: z.string().min(2).max(120).describe('The file name, e.g. "Money — November 2026"'),
        kind: z.enum(['sheet', 'doc']),
        columns: z.array(z.string().max(80)).max(30).optional().describe('For a sheet'),
        rows: z
          .array(z.array(z.union([z.string().max(2_000), z.number(), z.null()])).max(30))
          .max(MAX_ROWS)
          .optional()
          .describe('For a sheet: one array per row, in the order of columns'),
        text: z.string().max(MAX_TEXT).optional().describe('For a doc'),
      }),
      execute: async ({ title, kind, columns, rows, text }) => {
        const what = `Save "${title}" to your Google Drive`;
        // Not there, or signed out: say so with the fix, and finish this save when it's back.
        const stopped = (
          access: { state: 'missing' } | { state: 'expired' } | { state: 'off' },
        ) => {
          rememberResume(s.db, { slug: 'googledrive', conversationId: s.conversationId, what });
          const c = appCondition('Google Drive', 'googledrive', access);
          return {
            saved: false,
            condition: c,
            note: `${c.copy}. Tell the owner, with the button "${c.fixCopy}": once it's done, this save finishes on its own.`,
          };
        };
        const access = appAccess(s.db, s.gw, s.config, 'googledrive');
        if (access.state !== 'ok') return stopped(access);
        if (kind === 'sheet' && !columns?.length)
          return { saved: false, note: 'A sheet needs its columns.' };
        if (kind === 'doc' && !text?.trim()) return { saved: false, note: 'A doc needs its text.' };
        const content = kind === 'sheet' ? toCsv(columns ?? [], rows ?? []) : (text ?? '');
        try {
          const file = await composioExecute<{ id?: string; display_url?: string; name?: string }>(
            s.gw,
            s.config,
            {
              slug: 'GOOGLEDRIVE_CREATE_FILE_FROM_TEXT',
              toolkit: 'googledrive',
              retries: 0,
              args: { file_name: title, text_content: content, mime_type: MIME[kind] },
            },
          );
          const link =
            file?.display_url ??
            (file?.id
              ? `https://docs.google.com/${kind === 'sheet' ? 'spreadsheets' : 'document'}/d/${file.id}/edit`
              : null);
          recordActivity(s.db, {
            kind: 'drive_saved',
            title: `Saved "${title}" to your Google Drive`,
            startedBy: 'you',
            outcome: 'done',
            source: 'drive',
            detail: { kind, rows: rows?.length ?? 0, link },
          });
          if (link) announce(s.db, { kind: 'file', title, href: link });
          return { saved: true, title, kind, link, rows: rows?.length ?? 0 };
        } catch (err) {
          if (SIGNED_OUT.test(String(err))) {
            markSignedOut(s.db, 'googledrive', String(err));
            return stopped({ state: 'expired' });
          }
          return { saved: false, note: String(err).slice(0, 200) };
        }
      },
    }),
  };
}
