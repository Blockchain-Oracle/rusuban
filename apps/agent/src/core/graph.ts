import { INSTALLER } from '@rusuban/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { prepEnabled } from '../modules/notes/prep.ts';
import { overLimit } from '../modules/usage/usage.ts';
import { gateway } from './gateway.ts';
import { isCloud } from './mode.ts';

/**
 * Why something can't happen, said once: each condition has one line of copy and the exact fix,
 * the same words on every surface (context/product-fidelity/capability-graph.yaml). The app
 * renders the active ones where they matter instead of hiding things silently.
 */

export type Where =
  | 'home'
  | 'inbox'
  | 'rules'
  | 'settings'
  | 'work'
  | 'routines'
  | 'code'
  | 'pages';

export interface Condition {
  id: string;
  copy: string;
  /** `place:/route` opens a screen; `site:/path` the docs; `cli:<command>` runs on the owner's Mac. */
  fix: string | null;
  fixCopy: string | null;
  where: Where[];
  /** A warning stops something working; info explains a choice. */
  level: 'warning' | 'info';
}

/** The installer's connectors step, run again on the owner's Mac (the public command). */
const SETUP = `cli:${INSTALLER.step('connectors')}`;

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
    where: ['home', 'inbox', 'routines'],
    level: 'warning',
  },
  'trial-allowance': {
    copy: "This trial's AI allowance is used up, so chat, notes and checks have stopped",
    fix: 'place:/keep',
    fixCopy: 'Keep it with your email',
    where: ['home', 'inbox', 'routines'],
    level: 'warning',
  },
  'cloud-allowance': {
    copy: "This month's AI allowance for your agent is used up, so chat, notes and checks have stopped until next month",
    fix: 'site:/docs/self-hosting',
    fixCopy: 'Set up your own',
    where: ['home', 'inbox', 'routines'],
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
    fix: `cli:${INSTALLER.step('connectors', '--replace=ollama')}`,
    fixCopy: 'Add Ollama in setup',
    where: ['settings'],
    level: 'info',
  },
  'no-calls': {
    copy: 'Phone calls need your own agent, with ElevenLabs and a phone number of yours',
    fix: 'site:/docs/self-hosting',
    fixCopy: 'Set up your own',
    where: ['work'],
    level: 'info',
  },
  'no-code': {
    copy: 'Code tasks and live pages need your own agent: they run in a locked workshop Sprite beside it, with your own GitHub',
    fix: 'site:/docs/self-hosting',
    fixCopy: 'Set up your own',
    where: ['work', 'code', 'pages'],
    level: 'info',
  },
  'no-workshop': {
    copy: 'Code tasks and live pages run in a workshop Sprite beside your agent: add it with one setup step',
    fix: `cli:${INSTALLER.step('workshop')}`,
    fixCopy: 'Add the workshop',
    where: ['work', 'code', 'pages'],
    level: 'info',
  },
} satisfies Record<string, Omit<Condition, 'id'>>;

/**
 * An app an action needs: not connected, or its sign-in stopped working. The fix opens Apps on
 * that app (connect, or reconnect), and what was asked finishes when it's back.
 */
export function appCondition(
  name: string,
  slug: string,
  access: { state: 'missing' } | { state: 'expired' } | { state: 'off' },
): Condition {
  if (access.state === 'off')
    return {
      id: 'app-off',
      copy: `${name} is switched off here`,
      fix: 'place:/you/connections',
      fixCopy: 'Turn it on',
      where: [],
      level: 'warning',
    };
  return access.state === 'missing'
    ? {
        id: 'app-not-connected',
        copy: `${name} isn't connected`,
        fix: `place:/you/apps?connect=${slug}`,
        fixCopy: `Connect ${name}`,
        where: [],
        level: 'warning',
      }
    : {
        id: 'app-expired',
        copy: `${name} needs signing in again`,
        fix: `place:/you/apps?reconnect=${slug}`,
        fixCopy: 'Reconnect',
        where: [],
        level: 'warning',
      };
}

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
  // On Rusuban Cloud the limit is the shared allowance, not one the owner set and can raise.
  if (overLimit(db))
    ids.push(
      !isCloud()
        ? 'monthly-limit'
        : _config.WORKSPACE_KIND === 'kept'
          ? 'cloud-allowance'
          : 'trial-allowance',
    );
  if (!prepEnabled(db)) ids.push('prep-off');
  if (gw && !gw.has('ollama') && !isCloud()) ids.push('ollama-off');
  if (gw && !gw.has('elevenlabs')) ids.push('no-calls');
  if (!_config.WORKSHOP_URL) ids.push(isCloud() ? 'no-code' : 'no-workshop');
  return ids.map((id) => {
    const c = CONDITIONS[id] as Omit<Condition, 'id'>;
    // A Cloud workspace's owner has no Mac setup to run: the fix there is the docs.
    return isCloud() && c.fix?.startsWith('cli:')
      ? { id, ...c, fix: null, fixCopy: null }
      : { id, ...c };
  });
}
