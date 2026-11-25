import type { ActivityRow } from '../core/activity.ts';

/**
 * The live view's allowlist (PLAN §2.8.11, C17). Each activity kind maps to the fields that may
 * be shown to anyone; kinds not listed are dropped, and so is any row the owner hid. Names,
 * addresses, bodies and ids never leave through here. New kinds join this map in the stage that
 * creates them, with a test.
 */

export interface PublicActivity {
  kind: string;
  at: number;
  title: string;
  outcome?: string;
}

type Mapper = (row: ActivityRow) => PublicActivity;

const same =
  (title?: string): Mapper =>
  (row) => ({ kind: row.kind, at: row.at, title: title ?? row.title, outcome: row.outcome });

const PUBLIC_KINDS = new Map<string, Mapper>(
  Object.entries({
    // Titles written by our own code with counts only.
    tick: same(),
    boot: same('Woke up'),
    recovery: same('Recovered after a restart'),
    // Titles that could carry a name are replaced.
    pair: same('Paired a new device'),
    device_revoked: same('Removed a device'),
  }),
);

export function toPublic(row: ActivityRow): PublicActivity | null {
  if (row.hideFromLiveView) return null;
  const map = PUBLIC_KINDS.get(row.kind);
  return map ? map(row) : null;
}
