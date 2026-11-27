import { APPS } from '@rusuban/shared';
import { tool } from 'ai';
import { z } from 'zod';
import { armSend } from '../approvals/executor.ts';
import { gate } from '../approvals/gate.ts';
import { gateDeps } from '../approvals/gate-deps.ts';
import { actionKind, type Resolved } from '../approvals/kinds.ts';
import type { LinkedArgs } from '../approvals/kinds-linked.ts';
import { propose } from '../approvals/store.ts';
import { composioExecute } from '../integrations/composio.ts';
import { type AppTool, findTools, getTool } from '../integrations/composio-apps.ts';
import { activeApp, activeApps } from '../modules/linked/linked.ts';
import { destroysByArguments, labelForTool, toolEffect } from '../modules/linked/policy.ts';
import type { RunScope } from './tools.ts';
import { proposeSummary } from './tools.ts';
import { wrapUntrusted } from './untrusted.ts';

/**
 * Any app the owner connected, in three tools instead of one per app (the catalogue has
 * about 2,000): find the right tool by intent, read with it, or propose a change with it. The
 * server, never the model, decides whether a tool reads or writes (its name and Composio's hints
 * must both say "read"), which account it runs on, and what the card shows.
 */

const READ_LIMIT = 6_000;
const DESC_CHARS = 220;
const ARG_DESC_CHARS = 120;
const ENUM_SHOWN = 8;

const appSlug = z
  .string()
  .regex(/^[a-z0-9_]{2,60}$/)
  .describe('The app, e.g. "notion" or "outlook"');
const toolSlug = z
  .string()
  .regex(/^[A-Z0-9][A-Z0-9_]{2,119}$/)
  .describe('The exact tool slug from find_app_tool');

function requiredOf(t: AppTool): string[] {
  const r = t.input.required;
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [];
}

/** One argument in the words the model has to get right: type, allowed values, default, purpose. */
function describeArg(schema: Record<string, unknown>): string {
  const type = Array.isArray(schema.type)
    ? schema.type.filter((x) => x !== 'null').join('|')
    : typeof schema.type === 'string'
      ? schema.type
      : 'any';
  const items = schema.items as Record<string, unknown> | undefined;
  const of = type === 'array' && typeof items?.type === 'string' ? ` of ${items.type}` : '';
  const allowed = Array.isArray(schema.enum)
    ? `, one of: ${schema.enum
        .slice(0, ENUM_SHOWN)
        .map((v) => JSON.stringify(v))
        .join(', ')}`
    : '';
  const fallback =
    schema.default === undefined ? '' : `, default ${JSON.stringify(schema.default)}`;
  const about =
    typeof schema.description === 'string' && schema.description.trim()
      ? ` — ${schema.description.replace(/\s+/g, ' ').trim().slice(0, ARG_DESC_CHARS)}`
      : '';
  return `${type}${of}${allowed}${fallback}${about}`;
}

function describeArgs(t: AppTool): string {
  const props = (t.input.properties ?? {}) as Record<string, Record<string, unknown>>;
  const entries = Object.entries(props);
  if (!entries.length) return '    (no arguments)';
  const required = new Set(requiredOf(t));
  const shown = entries
    .slice(0, APPS.argsShown)
    .map(([name, s]) => `    · ${name}${required.has(name) ? '*' : ''} (${describeArg(s ?? {})})`);
  const rest = entries.length - shown.length;
  return [...shown, ...(rest > 0 ? [`    · …and ${rest} more`] : [])].join('\n');
}

const connectedList = (s: RunScope) =>
  activeApps(s.db)
    .map((a) => `${a.name} (${a.slug})`)
    .join(', ') || 'none yet';

const notConnected = (s: RunScope, app: string) =>
  `${app} is not connected. Connected apps: ${connectedList(s)}. If the owner wants it, tell them to connect it under You → Apps (one tap), then try again. Do not pretend it worked.`;

/** The tool, checked: it exists, it belongs to this app, and every required argument is there. */
async function checkedTool(
  s: RunScope,
  app: string,
  slug: string,
  args: Record<string, unknown>,
): Promise<{ tool: AppTool } | { error: string }> {
  const found = await getTool(s.gw, slug);
  if (!found || !slug.startsWith(`${app.toUpperCase()}_`))
    return { error: `${slug} is not a tool of ${app}. Use find_app_tool to get the exact slug.` };
  const missing = requiredOf(found).filter((k) => !(k in args));
  if (missing.length)
    return {
      error: `${slug} needs ${missing.join(', ')}. Find it (another read) or ask the owner; do not guess.`,
    };
  return { tool: found };
}

export function linkedTools(s: RunScope) {
  return {
    find_app_tool: tool({
      description:
        'Find which tool of a connected app fits a request (app "notion", request "create a page"; app "outlook", request "unread mail from Dana"). Returns exact tool slugs, whether each reads or changes something, and every argument (type, allowed values, default; * = required). Call it before read_app or propose_app_action, and take argument names and types from here.',
      inputSchema: z.object({ app: appSlug, request: z.string().trim().min(1).max(200) }),
      execute: async ({ app, request }) => {
        const row = activeApp(s.db, app);
        if (!row) return { error: notConnected(s, app), connect: { slug: app } };
        const tools = await findTools(s.gw, { toolkit: app, query: request });
        if (!tools.length)
          return {
            note: `${row.name} has no tool for “${request}”. Try other words, or ask the owner.`,
          };
        const lines = tools.map((t) => {
          const effect = toolEffect(app, t);
          const kind =
            effect === 'read' ? 'reads' : effect === 'destructive' ? 'deletes' : 'changes';
          return `- ${t.slug} (${kind}): ${t.description.slice(0, DESC_CHARS)}\n${describeArgs(t)}`;
        });
        return {
          tools: `Tools in ${row.name} for “${request}”:\n${lines.join('\n')}\nReads go through read_app and answer at once; changes go through propose_app_action and wait for the owner's OK.`,
        };
      },
    }),

    read_app: tool({
      description:
        'Run a tool of a connected app that only reads (search pages, list messages, get an issue). Returns its answer. Tools that change anything are refused here: use propose_app_action.',
      inputSchema: z.object({
        app: appSlug,
        tool: toolSlug,
        arguments: z.record(z.string(), z.unknown()).default({}),
      }),
      execute: async ({ app, tool: slug, arguments: args }) => {
        const row = activeApp(s.db, app);
        if (!row) return { error: notConnected(s, app), connect: { slug: app } };
        const checked = await checkedTool(s, app, slug, args);
        if ('error' in checked) return { error: checked.error };
        if (toolEffect(app, checked.tool) !== 'read')
          return {
            error: `${slug} changes things in ${row.name}. Use propose_app_action so the owner can approve it.`,
          };
        const data = await composioExecute(s.gw, s.config, {
          slug,
          toolkit: app,
          account: row.accountId,
          args,
          retries: 1,
        });
        s.state.untrustedSeen = true;
        const text = JSON.stringify(data ?? {});
        return wrapUntrusted(
          s.delimiter,
          app,
          slug,
          text.length > READ_LIMIT ? `${text.slice(0, READ_LIMIT)}…[cut]` : text,
        );
      },
    }),

    propose_app_action: tool({
      description:
        'Propose a change in a connected app (create a page, add a task, send a message, move a card). Creates an approval card showing the app, the action and every argument; nothing happens until the owner approves.',
      inputSchema: z.object({
        app: appSlug,
        tool: toolSlug,
        arguments: z.record(z.string(), z.unknown()).default({}),
        why: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .describe('One line for the owner: what this does and why'),
      }),
      execute: async ({ app, tool: slug, arguments: args, why }, { toolCallId }) => {
        const row = activeApp(s.db, app);
        if (!row) return { error: notConnected(s, app), connect: { slug: app } };
        const checked = await checkedTool(s, app, slug, args);
        if ('error' in checked) return { error: checked.error };
        const classified = toolEffect(app, checked.tool);
        if (classified === 'read')
          return { error: `${slug} only reads. Use read_app; no card is needed.` };
        // An update that archives, trashes or cancels is a delete, whatever the tool is called.
        const effect =
          classified === 'write' && destroysByArguments(args) ? 'destructive' : classified;
        const spec = actionKind('linked.action');
        const action: LinkedArgs = {
          app,
          appName: row.name,
          logo: row.logo,
          tool: slug,
          label: labelForTool(app, slug),
          effect,
          arguments: args,
          why,
        };
        const resolved: Resolved = {
          binding: { accountId: row.accountId ?? null },
          fields: spec.fields(action),
          target: `${app}:${slug}`,
        };
        const verdict = await gate(
          {
            spec,
            args: action,
            conversationId: s.conversationId,
            ownerText: s.ownerText,
            untrustedSeen: s.state.untrustedSeen,
            resolved,
          },
          gateDeps(s.db, s.gw, s.config),
        );
        const result = propose(s.db, s.config, {
          runId: s.runId,
          toolCallId,
          conversationId: s.conversationId,
          kind: 'linked.action',
          args: action,
          basis: s.ownerText,
          ownerMessageAt: s.ownerMessageAt,
          gate: verdict,
          resolved,
        });
        if (result.status === 'auto_approved' && s.kick) armSend(s.kick, result.sendAt, s.log);
        return proposeSummary(result);
      },
    }),
  };
}
