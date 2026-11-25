import { insideSprite, socketRequest } from './socket.ts';

/**
 * Self-checkpoints through the management socket: `GET /v1/checkpoints` lists them,
 * `POST /v1/checkpoint` creates one and streams NDJSON progress (context/01-sprites-platform/
 * checkpoints.md). Restore is destructive and is done with `sprite-env checkpoints restore`
 * only by the Rewind flow (PLAN S09, §2.8.1).
 */

export interface CheckpointResult {
  ok: boolean;
  status: number;
  events: unknown[];
}

export async function listCheckpoints(): Promise<unknown> {
  if (!insideSprite()) return [];
  const res = await socketRequest('GET', '/v1/checkpoints');
  if (res.status >= 300) throw new Error(`checkpoints list failed: ${res.status} ${res.body}`);
  return JSON.parse(res.body);
}

export async function createCheckpoint(comment: string): Promise<CheckpointResult> {
  if (!insideSprite()) return { ok: false, status: 0, events: [] };
  const res = await socketRequest('POST', '/v1/checkpoint', { comment });
  const events = res.body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        return { raw: line };
      }
    });
  return { ok: res.status < 300, status: res.status, events };
}
