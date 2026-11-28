import { APPROVAL } from '@rusuban/shared';
import { z } from 'zod';
import { JOB_KINDS } from '../modules/jobs/job-kinds.ts';
import type { ActionKind } from './kinds.ts';
import { NotRunError } from './not-run.ts';

/**
 * Deleting a job from chat: a card the owner approves, like every other delete (the floor).
 * The card names what goes and what stays outside; the delete runs only after the OK, and only
 * if the job still exists and isn't running. (The job modules are loaded when used: they import
 * the approval store, which imports these kinds.)
 */
type Args = { kind: (typeof JOB_KINDS)[number]; id: string };

const jobs = () => import('../modules/jobs/delete.ts');

export const jobDeleteKind: ActionKind<Args> = {
  kind: 'job.delete',
  title: 'Delete a job',
  schema: z.object({ kind: z.enum(JOB_KINDS), id: z.string().min(1).max(120) }),
  floor: () => 'Deleting always asks.',
  target: (a) => `job:${a.kind}:${a.id}`,
  render: (a) => ({ kind: a.kind, id: a.id }),
  fields: (a) => [{ label: 'Deletes', value: `${a.kind} ${a.id}` }],
  volatile: [],
  freeText: false,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  irreversible: 'Deleting can’t be undone.',
  async resolve(a, ctx) {
    if (!ctx.db) return null;
    const d = (await jobs()).describeJob(ctx.db, a.kind, a.id);
    if (!d) return null;
    return {
      binding: { title: d.title },
      fields: [
        { label: 'Deletes', value: d.title },
        ...d.kept.map((k) => ({ label: 'Stays', value: k })),
      ],
      target: `job:${a.kind}:${a.id}`,
    };
  },
  async revalidate(p, ctx) {
    if (!ctx.db) return 'it could not be checked';
    const d = (await jobs()).describeJob(ctx.db, p.kind as Args['kind'], String(p.id));
    if (!d) return 'it was already deleted';
    return d.running ? 'it is running now; stop it first' : null;
  },
  async execute(p, ctx) {
    if (!ctx.db) throw new NotRunError('internal: no database for this action');
    const r = await (await jobs()).deleteJob(
      ctx.db,
      ctx.config,
      ctx.gw,
      p.kind as Args['kind'],
      String(p.id),
    );
    if (!r.deleted)
      throw new NotRunError(
        r.error === 'still_running' ? 'It is running; stop it first.' : 'It was already deleted.',
      );
    return { result: { title: r.title, kept: r.kept } };
  },
};
