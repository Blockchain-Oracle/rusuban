import type { CodeStep } from '../../db/schema.ts';
import type { JobEvent } from '../../integrations/workshop.ts';

/**
 * Workshop events → the step lines the app shows (PLAN C5, C9). A command is one line that
 * flips from running to done; a plan replaces the previous plan; everything is plain text.
 */

export const STEPS_KEPT = 300;

export function applyEvent(steps: CodeStep[], e: JobEvent): CodeStep[] {
  const base = { seq: e.seq, at: e.at };
  switch (e.type) {
    case 'status':
      return push(steps, { ...base, kind: 'status', text: e.text ?? e.status ?? '' });
    case 'note':
      return push(steps, { ...base, kind: 'note', text: e.text ?? '' });
    case 'message':
      return push(steps, { ...base, kind: 'message', text: e.text ?? '' });
    case 'error':
      return push(steps, { ...base, kind: 'error', text: e.text ?? 'error' });
    case 'files': {
      const paths = (e.changes ?? []).map((c) => c.path).filter(Boolean);
      if (!paths.length) return steps;
      const text =
        paths.length === 1
          ? `Edited ${paths[0]}`
          : `Edited ${paths.length} files: ${paths.slice(0, 4).join(', ')}${paths.length > 4 ? '…' : ''}`;
      return push(steps, { ...base, kind: 'files', text });
    }
    case 'plan': {
      const items = e.items ?? [];
      const without = steps.filter((s) => s.kind !== 'plan');
      const done = items.filter((i) => i.done).length;
      return push(without, {
        ...base,
        kind: 'plan',
        text: `Plan: ${done}/${items.length} done`,
        items,
      });
    }
    case 'command': {
      const ref = e.id ?? '';
      const at = steps.findIndex((s) => s.kind === 'command' && s.ref === ref);
      const line: CodeStep = {
        ...base,
        kind: 'command',
        ref,
        text: e.command ?? '',
        state: e.state ?? 'running',
        exitCode: e.exitCode ?? null,
        output: e.output ?? null,
      };
      if (at >= 0) {
        const next = [...steps];
        next[at] = { ...line, seq: steps[at]?.seq ?? line.seq };
        return next;
      }
      return push(steps, line);
    }
    case 'end':
      return e.error ? push(steps, { ...base, kind: 'error', text: e.error }) : steps;
    default:
      return steps;
  }
}

function push(steps: CodeStep[], s: CodeStep): CodeStep[] {
  return [...steps, s].slice(-STEPS_KEPT);
}

/** A step written by the agent itself (fetching the repo, opening the PR…). */
export function agentStep(
  steps: CodeStep[],
  kind: CodeStep['kind'],
  text: string,
  at: number,
): CodeStep[] {
  return push(steps, { seq: 0, at, kind, text });
}
