import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { prepEnabled } from '../modules/notes/prep.ts';
import { overLimit } from '../modules/usage/usage.ts';
import { gateway } from './gateway.ts';

/**
 * Why something can't happen, said once: each condition has one line of copy and the exact fix,
 * the same words on every surface (context/product-fidelity/capability-graph.yaml). The app
 * renders the active ones where they matter instead of hiding things silently.
 */

export type Where = 'home' | 'inbox' | 'rules' | 'settings';

export interface Condition {
  id: string;
  copy: string;
  /** `place:/route` opens a screen; `cli:<command>` is run on the owner's Mac. */
  fix: string | null;
  fixCopy: string | null;
  where: Where[];
  /** A warning stops something working; info explains a choice. */
  level: 'warning' | 'info';
}

const SETUP = 'cli:node apps/installer/dist/install.mjs --step=connectors';

export const CONDITIONS = {
  'no-jev': {
    copy: "Sorting needs Jev (TypeSafe), which isn't connected, so new mail isn't sorted yet",
    fix: SETUP,
    fixCopy: 'Add Jev in setup',
    where: ['home', 'inbox'],
    level: 'warning',
  },
  'no-brain': {
    copy: 'No AI service is connected yet, so the agent can’t write notes or answer',
    fix: SETUP,
    fixCopy: 'Add one in setup',
    where: ['home'],
    level: 'warning',
  },
  'monthly-limit': {
    copy: "This month's limit is reached; checks, notes and routines are paused",
    fix: 'place:/you/usage',
    fixCopy: 'Raise the limit',
    where: ['home', 'inbox'],
    level: 'warning',
  },
  'prep-off': {
    copy: 'Preparing on its own is off: notes arrive without a prepared next step',
    fix: 'place:/you/rules',
    fixCopy: 'Turn it on',
    where: ['rules'],
    level: 'info',
  },
  'ollama-off': {
    copy: 'Notes are written with OpenAI; add Ollama to write them with open models',
    fix: `${SETUP} --replace=ollama`,
    fixCopy: 'Add Ollama in setup',
    where: ['settings'],
    level: 'info',
  },
} satisfies Record<string, Omit<Condition, 'id'>>;

export async function activeConditions(
  db: Db,
  _config: Config,
  log: (m: string) => void,
): Promise<Condition[]> {
  const gw = await gateway(db, log).catch(() => null);
  const ids: (keyof typeof CONDITIONS)[] = [];
  if (!gw || !gw.has('typesafe')) ids.push('no-jev');
  if (!gw || !['openai', 'anthropic', 'ollama', 'gemini'].some((p) => gw.has(p)))
    ids.push('no-brain');
  if (overLimit(db)) ids.push('monthly-limit');
  if (!prepEnabled(db)) ids.push('prep-off');
  if (gw && !gw.has('ollama')) ids.push('ollama-off');
  return ids.map((id) => ({ id, ...(CONDITIONS[id] as Omit<Condition, 'id'>) }));
}
