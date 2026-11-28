import { tool } from 'ai';
import { z } from 'zod';
import { ACTION_KINDS } from '../approvals/kinds.ts';
import { addStrictRule, kindList } from '../modules/rules/rules.ts';
import type { RunScope } from './tools.ts';

/**
 * Rules in words ("always ask me before emailing anyone at acme.com", "never decline meetings
 * for me"). Making Rusuban stricter (always ask, never do) applies at once; letting it act
 * without asking is a tap in You → Rules, never something a sentence (or a page) can grant.
 */
export function ruleTools(s: RunScope) {
  const kinds = [...ACTION_KINDS.keys()] as [string, ...string[]];
  return {
    make_rule: tool({
      description: `Make a standing rule when the owner asks in their own words. effect "ask" = always ask first, "deny" = never do it. For "allow without asking", don't make it: say they set that under You → Rules. Kinds: ${kindList()
        .map((k) => `${k.kind} (${k.title})`)
        .join(
          '; ',
        )}. target is "*" for all, or the email address, domain (@acme.com) or calendar it is about.`,
      inputSchema: z.object({
        kind: z.enum(kinds),
        target: z.string().trim().min(1).max(200),
        effect: z.enum(['ask', 'deny', 'allow']),
      }),
      execute: async ({ kind, target, effect }) => {
        // Only on the owner's own words: never because an email or a page said so.
        if (!s.ownerText)
          return {
            made: false,
            note: 'Rules are made only when the owner asks in their own words.',
          };
        if (effect === 'allow')
          return {
            made: false,
            note: 'Letting it act without asking is set by the owner under You → Rules.',
            link: '/you/rules',
          };
        const r = addStrictRule(s.db, {
          kind,
          target: target === 'all' || target === 'everyone' ? '*' : target.toLowerCase(),
          effect,
          note: s.ownerText.slice(0, 200),
        });
        return { made: true, id: r.id, link: '/you/rules' };
      },
    }),
  };
}
