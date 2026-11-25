import { MS, POLL_MINUTES } from '@rusuban/shared';
import { clock } from '../../core/clock.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { onTimer, type WorkerContext } from '../../core/worker.ts';
import { minutes, toMs, withPoll } from './sources.ts';
import { upsertItem } from './store.ts';

/**
 * Box poller (PLAN S04, every 60 min). The Sprites Box connector forwards file and folder reads
 * only (no event stream, no collaborations API), so "what others did" is read from folders: the
 * root shows what people shared with the owner, and each shared folder, newest first, shows what
 * they changed since the last check. The agent's own uploads (ledger, case evidence) are made as
 * the owner, so they never count.
 */

const FIRST_LOOKBACK_MS = 2 * MS.day;
const SHARED_FOLDERS_CHECKED = 5;
const PER_FOLDER = 20;
const FIELDS = 'id,type,name,created_at,modified_at,owned_by,modified_by';

interface BoxUser {
  id?: string;
  name?: string;
  login?: string;
}
export interface BoxEntry {
  id: string;
  type: 'file' | 'folder' | 'web_link';
  name?: string;
  created_at?: string;
  modified_at?: string;
  owned_by?: BoxUser;
  modified_by?: BoxUser;
}

const boxUrl = (e: BoxEntry) =>
  `https://app.box.com/${e.type === 'folder' ? 'folder' : 'file'}/${e.id}`;
const who = (u?: BoxUser) => u?.name || u?.login || 'Someone';
const newer = (iso: string | undefined, after: number) => toMs(iso) > after;

/** Root entries owned by someone else and new since `after`: they shared it with the owner. */
export function sharedWithOwner(entries: BoxEntry[], ownerId: string, after: number) {
  return entries
    .filter((e) => e.owned_by?.id && e.owned_by.id !== ownerId && newer(e.created_at, after))
    .map((e) => ({
      source: 'box' as const,
      externalId: `share:${e.id}`,
      url: boxUrl(e),
      title: `${who(e.owned_by)} shared "${e.name ?? 'an item'}" with you`,
      sender: who(e.owned_by),
      senderAddress: e.owned_by?.login?.toLowerCase() ?? null,
      preview: null,
      occurredAt: toMs(e.created_at),
      detail: { type: e.type, boxId: e.id },
    }));
}

/** Changes other people made inside a shared folder since `after`; one row per file per day. */
export function changedByOthers(
  folder: BoxEntry,
  entries: BoxEntry[],
  ownerId: string,
  after: number,
) {
  return entries
    .filter((e) => e.modified_by?.id && e.modified_by.id !== ownerId && newer(e.modified_at, after))
    .map((e) => ({
      source: 'box' as const,
      externalId: `${e.id}:${String(e.modified_at).slice(0, 10)}`,
      url: boxUrl(e),
      title: `${who(e.modified_by)} updated "${e.name ?? 'a file'}" in "${folder.name ?? 'a shared folder'}"`,
      sender: who(e.modified_by),
      senderAddress: e.modified_by?.login?.toLowerCase() ?? null,
      preview: null,
      occurredAt: toMs(e.modified_at),
      detail: { type: e.type, boxId: e.id, folder: folder.name ?? null },
    }));
}

export async function pollBox(ctx: WorkerContext): Promise<void> {
  const { db } = ctx;
  await withPoll(
    ctx,
    'box',
    (_c, gw) => gw.has('box'),
    async (gw) => {
      const list = (path: string) =>
        gw.json<{ entries?: BoxEntry[] }>('box', path, { retries: 1 }).then((r) => r.entries ?? []);
      const me = await gw.json<{ id: string }>('box', '/2.0/users/me?fields=id', { retries: 1 });
      const after = getSetting<number>(db, 'poll.box.after') ?? clock.now() - FIRST_LOOKBACK_MS;
      const startedAt = clock.now();
      const root = await list(
        `/2.0/folders/0/items?fields=${FIELDS}&sort=date&direction=DESC&limit=100`,
      );
      for (const item of sharedWithOwner(root, me.id, after)) upsertItem(db, item);
      const shared = root
        .filter(
          (e) => e.type === 'folder' && e.owned_by?.id !== me.id && newer(e.modified_at, after),
        )
        .slice(0, SHARED_FOLDERS_CHECKED);
      for (const folder of shared) {
        const inside = await list(
          `/2.0/folders/${folder.id}/items?fields=${FIELDS}&sort=date&direction=DESC&limit=${PER_FOLDER}`,
        );
        for (const item of changedByOthers(folder, inside, me.id, after)) upsertItem(db, item);
      }
      setSetting(db, 'poll.box.after', startedAt);
    },
  );
}

onTimer('poll.box', async (_t, ctx) => {
  await pollBox(ctx);
  return minutes(POLL_MINUTES.box);
});
