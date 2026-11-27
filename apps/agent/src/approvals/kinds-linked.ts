import { APPROVAL } from '@rusuban/shared';
import { z } from 'zod';
import { offNow } from '../core/sources.ts';
import { composioExecute } from '../integrations/composio.ts';
import { activeApp } from '../modules/linked/linked.ts';
import { appFloor } from '../modules/linked/policy.ts';
import type { ActionKind, CardField } from './kinds.ts';

/**
 * One action in an app the owner connected (Notion, Outlook, Linear…): a Composio tool
 * with its arguments. The brain never fills `effect`, `label`, `appName` or `logo`: the propose
 * tool looks the tool up at Composio and classifies it, and those server-side facts are what
 * the floor and the card read. The account it runs on is bound when the card is made, so a
 * reconnect in between means it is not run.
 */

export interface LinkedArgs extends Record<string, unknown> {
  app: string;
  appName: string;
  logo: string | null;
  tool: string;
  label: string;
  effect: 'write' | 'destructive';
  arguments: Record<string, unknown>;
  why: string;
}

const ARG_FIELDS = 12;
const VALUE_CHARS = 600;

/** Arguments as label/value rows: names in words, values as text (never raw JSON for strings). */
function argFields(args: Record<string, unknown>): CardField[] {
  const rows = Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .slice(0, ARG_FIELDS)
    .map(([k, v]) => {
      const label = k.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
      const value = typeof v === 'string' ? v : JSON.stringify(v);
      return {
        label: label.charAt(0).toUpperCase() + label.slice(1),
        value: value.length > VALUE_CHARS ? `${value.slice(0, VALUE_CHARS)}…` : value,
      };
    });
  const more = Object.keys(args).length - rows.length;
  return more > 0 ? [...rows, { label: 'And', value: `${more} more` }] : rows;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const linkedActionKind: ActionKind<LinkedArgs> = {
  kind: 'linked.action',
  title: 'Do something in a connected app',
  titleOf: (a) => `${lower(a.label)} in ${a.appName}`,
  schema: z.object({
    app: z.string().regex(/^[a-z0-9_]{2,60}$/),
    appName: z.string().min(1).max(80),
    logo: z.string().url().nullable(),
    tool: z.string().regex(/^[A-Z0-9][A-Z0-9_]{2,119}$/),
    label: z.string().min(1).max(120),
    effect: z.enum(['write', 'destructive']),
    arguments: z.record(z.string(), z.unknown()),
    why: z.string().trim().min(1).max(300),
  }),
  floor: (a) => appFloor(a.app, a.tool, a.effect),
  target: (a) => `${a.app}:${a.tool}`,
  render: (a) => ({ app: a.app, tool: a.tool, arguments: a.arguments }),
  fields: (a) => [
    { label: 'App', value: a.appName },
    { label: 'Action', value: a.label },
    ...argFields(a.arguments),
    { label: 'Why', value: a.why },
  ],
  volatile: ['why'],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.email,
  irreversible: 'Once it runs, Rusuban can’t take it back here; undo it in the app itself.',
  // Right before it runs: still connected, on the same account the card was made for.
  async revalidate(p, ctx) {
    const app = String(p.app);
    if (offNow(app)) return `${app} is disconnected`;
    const row = ctx.db ? activeApp(ctx.db, app) : undefined;
    if (!row) return `${app} is not connected any more`;
    const bound = (p.binding as { accountId?: string | null } | undefined)?.accountId ?? null;
    if ((row.accountId ?? null) !== bound)
      return `${row.name} was reconnected since this card was made`;
    return null;
  },
  async execute(p, ctx) {
    const app = String(p.app);
    const row = ctx.db ? activeApp(ctx.db, app) : undefined;
    if (!row) throw new Error(`${app} is not connected any more`);
    const data = await composioExecute(ctx.gw, ctx.config, {
      slug: String(p.tool),
      toolkit: app,
      account: row.accountId ?? undefined,
      args: (p.arguments as Record<string, unknown>) ?? {},
      retries: 0,
    });
    const text = JSON.stringify(data ?? {});
    const o = (data ?? {}) as Record<string, unknown>;
    const ref = [o.id, o.url, o.webLink, o.html_url].find((v) => typeof v === 'string') as
      | string
      | undefined;
    return {
      result: { app, tool: p.tool, data: text.length > 2000 ? `${text.slice(0, 2000)}…` : text },
      externalRef: ref,
    };
  },
};
