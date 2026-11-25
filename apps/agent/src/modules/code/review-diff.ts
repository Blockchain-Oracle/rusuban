import { WORKSHOP } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { structuredPatch } from 'diff';
import { baseFile } from '../../integrations/github.ts';

/**
 * The diff the owner reviews, computed here (Codex S08 #4): each changed file's base comes from
 * GitHub at the task's exact base commit, and the other side is the very bytes the pull request
 * will publish. The workshop's own diff text is never shown, so a result can't display one change
 * and publish another. A file whose claimed status contradicts the base is refused.
 */

export interface ReviewFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  content: Buffer | null;
}

export interface Review {
  diff: string;
  truncated: boolean;
  stat: { files: number; additions: number; deletions: number };
}

const CONCURRENCY = 4;

function isBinary(b: Buffer): boolean {
  return b.subarray(0, 8000).includes(0);
}

export async function reviewDiff(
  gw: GatewayClient,
  repo: string,
  baseSha: string,
  files: ReviewFile[],
): Promise<Review> {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const bases = new Array<Buffer | null>(sorted.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, sorted.length) }, async () => {
      while (next < sorted.length) {
        const i = next++;
        bases[i] = await baseFile(gw, repo, baseSha, (sorted[i] as ReviewFile).path);
      }
    }),
  );

  const parts: string[] = [];
  let additions = 0;
  let deletions = 0;
  sorted.forEach((f, i) => {
    const base = bases[i] ?? null;
    if (f.status === 'added' && base) throw new Error(`${f.path} already exists at the base.`);
    if (f.status !== 'added' && !base) throw new Error(`${f.path} doesn't exist at the base.`);
    const after = f.status === 'deleted' ? null : f.content;
    if (f.status !== 'deleted' && !after) throw new Error(`${f.path} has no content.`);
    const head = [`diff --git a/${f.path} b/${f.path}`];
    if (f.status === 'added') head.push('new file mode 100644');
    if (f.status === 'deleted') head.push('deleted file mode 100644');
    if ((base && isBinary(base)) || (after && isBinary(after))) {
      parts.push([...head, `Binary files a/${f.path} and b/${f.path} differ`].join('\n'));
      return;
    }
    const patch = structuredPatch(
      `a/${f.path}`,
      `b/${f.path}`,
      base?.toString('utf8') ?? '',
      after?.toString('utf8') ?? '',
      '',
      '',
      { context: 3 },
    );
    head.push(
      base ? `--- a/${f.path}` : '--- /dev/null',
      after ? `+++ b/${f.path}` : '+++ /dev/null',
    );
    for (const h of patch.hunks) {
      head.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
      for (const line of h.lines) {
        if (line.startsWith('\\')) continue;
        if (line.startsWith('+')) additions++;
        else if (line.startsWith('-')) deletions++;
        head.push(line);
      }
    }
    parts.push(head.join('\n'));
  });
  let diff = `${parts.join('\n')}\n`;
  const truncated = diff.length > WORKSHOP.maxDiffBytes;
  if (truncated) diff = diff.slice(0, WORKSHOP.maxDiffBytes);
  return { diff, truncated, stat: { files: sorted.length, additions, deletions } };
}
