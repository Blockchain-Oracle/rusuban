import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The hub's whole state in one JSON file (it holds tens of workspaces, not millions): the
 * workspaces, the sign-in directory, codes waiting to be entered, and recent trial starts per
 * address. Written atomically after every change; one process, so no locking.
 */

export type WorkspaceKind = 'warm' | 'trial' | 'kept';

export interface Workspace {
  id: string;
  kind: WorkspaceKind;
  createdAt: number;
  /** Trials only: when it ends. */
  endsAt: number | null;
  /** The code that routes try-inbox mail here (in the subject line). */
  code: string;
  /** The secret this workspace's /internal routes accept from the hub. */
  secret: string;
  email: string | null;
  /** The visitor's timezone, from their browser. */
  timezone: string;
  lastSeen: number;
  /** When the hub last passed it the tick (round-robin; it stays up a few minutes to do the work). */
  tickedAt?: number;
  /** Set when a trial ended: its folder is gone and requests get "trial ended". */
  expiredAt?: number;
  /** false once expired until its Composio accounts are deleted; true after. */
  appsForgotten?: boolean;
  /**
   * The owner asked to delete it (Settings): from this moment nothing runs and nobody signs in;
   * `deletedAt` is set once everything is gone, its Composio accounts included.
   */
  deleting?: number;
  deletedAt?: number;
}

/** Who an email signs in to: a Cloud workspace, or an agent on its own Sprite. */
export type DirectoryEntry = { kind: 'workspace'; id: string } | { kind: 'agent'; url: string };

export interface PendingCode {
  hash: string;
  expiresAt: number;
  tries: number;
  purpose: 'login' | 'keep';
  workspaceId?: string;
  sentAt: number[];
}

interface State {
  workspaces: Record<string, Workspace>;
  directory: Record<string, DirectoryEntry>;
  codes: Record<string, PendingCode>;
  trialStarts: Record<string, number[]>;
  tryInbox: { inboxId: string; email: string } | null;
  /** Try-inbox messages already handled (newest last, bounded). */
  inboxSeen: string[];
}

const EMPTY: State = {
  workspaces: {},
  directory: {},
  codes: {},
  trialStarts: {},
  tryInbox: null,
  inboxSeen: [],
};

/** Letters and digits that can't be misread (no 0/O, 1/I/L). */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export class Store {
  private readonly file: string;
  state: State;

  constructor(root: string) {
    mkdirSync(root, { recursive: true });
    this.file = join(root, 'hub.json');
    this.state = existsSync(this.file)
      ? { ...EMPTY, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>) }
      : structuredClone(EMPTY);
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  workspace(id: string): Workspace | undefined {
    return Object.hasOwn(this.state.workspaces, id) ? this.state.workspaces[id] : undefined;
  }

  newWorkspace(kind: WorkspaceKind, timezone = 'UTC'): Workspace {
    const used = new Set(Object.values(this.state.workspaces).map((w) => w.code));
    let code = '';
    // Always letters and digits mixed, so no ordinary word in a subject line can be a code.
    do code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (used.has(code) || !/\d/.test(code) || !/[A-Z]/.test(code));
    // Never an id used before, deleted ones included (its URL and Composio user stay retired).
    let id = '';
    do
      id = randomBytes(6)
        .toString('base64url')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, 'x');
    while (this.state.workspaces[id]);
    const ws: Workspace = {
      id,
      kind,
      createdAt: Date.now(),
      endsAt: null,
      code,
      secret: randomBytes(32).toString('base64url'),
      email: null,
      timezone,
      lastSeen: Date.now(),
    };
    this.state.workspaces[ws.id] = ws;
    this.save();
    return ws;
  }

  byCode(code: string): Workspace | undefined {
    const c = code.toUpperCase();
    return Object.values(this.state.workspaces).find(
      (w) => w.code === c && !w.expiredAt && w.kind !== 'warm',
    );
  }

  entryFor(email: string): DirectoryEntry | undefined {
    return Object.hasOwn(this.state.directory, email) ? this.state.directory[email] : undefined;
  }
}

export const normalEmail = (e: string) => e.trim().toLowerCase();
