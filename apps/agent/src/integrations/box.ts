import { type GatewayClient, GatewayError } from '@rusuban/sprites';
import { getSetting, setSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';

/**
 * Box through the Sprites connector (probe 2026-11-25): API under /2.0, uploads under /upload,
 * no deletes or sharing changes forwarded. Everything the agent keeps in Box lives under the
 * owner's own `Rusuban/` folder: `Ledger/` and `Cases/`. Links point at the owner's
 * Box web app (the connector refuses shared links).
 */

const FOLDERS_SETTING = 'box.folders';

export interface BoxFolders {
  root: string;
  ledger: string;
  cases?: string;
}

export const boxFolderUrl = (id: string) => `https://app.box.com/folder/${id}`;
export const boxFileUrl = (id: string) => `https://app.box.com/file/${id}`;

async function findChild(gw: GatewayClient, parent: string, name: string): Promise<string> {
  const page = await gw.json<{ entries?: { id: string; name: string; type: string }[] }>(
    'box',
    `/2.0/folders/${parent}/items?fields=id,name,type&limit=1000`,
  );
  const hit = page.entries?.find((e) => e.type === 'folder' && e.name === name);
  if (!hit) throw new Error(`Box folder "${name}" exists but was not found under ${parent}`);
  return hit.id;
}

/** Creates the folder, or finds it when Box says the name is taken (409). */
export async function ensureFolder(
  gw: GatewayClient,
  parent: string,
  name: string,
): Promise<string> {
  try {
    const created = await gw.json<{ id: string }>('box', '/2.0/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parent: { id: parent } }),
      retries: 0,
    });
    return created.id;
  } catch (err) {
    if (err instanceof GatewayError && err.status === 409) return findChild(gw, parent, name);
    throw err;
  }
}

export async function rusubanFolders(db: Db, gw: GatewayClient): Promise<BoxFolders> {
  const known = getSetting<BoxFolders>(db, FOLDERS_SETTING);
  if (known?.cases) return known;
  const root = known?.root ?? (await ensureFolder(gw, '0', 'Rusuban'));
  const ledger = known?.ledger ?? (await ensureFolder(gw, root, 'Ledger'));
  const cases = await ensureFolder(gw, root, 'Cases');
  const value = { root, ledger, cases };
  setSetting(db, FOLDERS_SETTING, value);
  return value;
}

/** Uploads a new file (Box keeps one version on the free plan, so names are unique). */
export async function uploadFile(
  gw: GatewayClient,
  parent: string,
  name: string,
  /** Text, or the bytes of a file (an XLSX). */
  content: string | Uint8Array,
  type = 'text/plain',
): Promise<string | null> {
  const form = new FormData();
  form.append('attributes', JSON.stringify({ name, parent: { id: parent } }));
  form.append(
    'file',
    new Blob([typeof content === 'string' ? content : Buffer.from(content)], { type }),
    name,
  );
  // Plain fetch, not json(): FormData must set its own multipart content type and boundary.
  const res = await gw.fetch('box', '/upload/files/content', {
    method: 'POST',
    body: form,
    retries: 0,
  });
  const uploaded = (await res.json()) as { entries?: { id: string }[] };
  return uploaded.entries?.[0]?.id ?? null;
}
