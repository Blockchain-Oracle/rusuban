import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Approval } from './approvals';
import { queryClient } from './query';
import { useAgent } from './session';

/**
 * Code tasks, the coding agent's sign-in, the repo picker and mini-apps (PLAN S08, C9, C10).
 * Diffs, step text and command output are someone else's text: shown as plain text only.
 */

export type Engine = 'codex' | 'claude';
export type Auth = 'chatgpt' | 'api_key';
export interface EngineChoice {
  engine: Engine;
  auth: Auth;
}

export type LoginView =
  | { state: 'idle' }
  | { state: 'starting' }
  | { state: 'waiting'; url: string; code: string; expiresAt: number }
  | { state: 'signed_in' }
  | { state: 'failed'; error: string };

export interface ChatgptAccount {
  signedIn: boolean;
  email: string | null;
  plan: string | null;
}

export interface WorkshopStatus {
  version: string;
  busy: string | null;
  engines: {
    codex: { installed: boolean; version: string | null; chatgpt: ChatgptAccount; apiKey: boolean };
    claude: { installed: boolean; version: string | null; apiKey: boolean };
  };
  login: LoginView;
}

export interface CodeSetup {
  configured: boolean;
  choice: EngineChoice;
  repos: string[];
  workshop: WorkshopStatus | null;
  workshopError: string | null;
}

export interface Repo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
  pushedAt: string | null;
  htmlUrl: string;
  picked: boolean;
}

export type CodeStatus =
  | 'queued'
  | 'fetching'
  | 'running'
  | 'ready'
  | 'no_changes'
  | 'failed'
  | 'cancelled'
  | 'pr_open'
  | 'pr_closed';

export interface CodeStep {
  seq: number;
  at: number;
  kind: 'status' | 'note' | 'message' | 'command' | 'files' | 'plan' | 'error';
  text: string;
  ref?: string;
  state?: 'running' | 'done';
  exitCode?: number | null;
  output?: string | null;
  items?: { text: string; done: boolean }[];
}

export interface CodeTask {
  id: string;
  repo: string;
  baseBranch: string;
  baseSha: string | null;
  task: string;
  engine: Engine;
  auth: Auth;
  status: CodeStatus;
  steps: CodeStep[];
  summary: string | null;
  notes: string[];
  diffTruncated: boolean;
  stat: { files: number; additions: number; deletions: number } | null;
  tests: { command: string; exitCode: number | null; output: string } | null;
  error: string | null;
  approvalId: string | null;
  prNumber: number | null;
  prUrl: string | null;
  branch: string | null;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
}

export const CODE_STATUS: Record<CodeStatus, string> = {
  queued: 'Queued',
  fetching: 'Fetching the repo',
  running: 'Working',
  ready: 'Ready to review',
  no_changes: 'No changes needed',
  failed: 'Failed',
  cancelled: 'Stopped',
  pr_open: 'Pull request open',
  pr_closed: 'Pull request closed',
};

export const codeIsLive = (t: Pick<CodeTask, 'status'>) =>
  t.status === 'queued' || t.status === 'fetching' || t.status === 'running';

export const ENGINE_LABEL: Record<Engine, string> = { codex: 'Codex', claude: 'Claude Code' };

export function useCodeSetup(enabled = true) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-setup'],
    enabled,
    // The workshop may be asleep; its status wakes it.
    queryFn: () => api<CodeSetup>(agent, '/api/code/setup'),
    staleTime: 15_000,
  });
}

/** The engine choice and picked repos without waking the workshop (for lists). */
export function useCodeBasics() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-setup', 'light'],
    queryFn: () => api<CodeSetup>(agent, '/api/code/setup?light=1'),
  });
}

export function useSetEngine() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (choice: EngineChoice) =>
      api<{ choice: EngineChoice }>(agent, '/api/code/engine', { method: 'PUT', body: choice }),
    onSuccess: (r) => {
      queryClient.setQueryData<CodeSetup>(['code-setup'], (old) =>
        old ? { ...old, choice: r.choice } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['code-setup', 'light'] });
    },
  });
}

export function useStartLogin() {
  const agent = useAgent();
  return useMutation({
    mutationFn: () => api<LoginView>(agent, '/api/code/login/start', { method: 'POST' }),
    onSuccess: (login) => queryClient.setQueryData(['code-login'], { login, account: null }),
  });
}

/** Polls the sign-in while a code is on screen; stops once it is decided. */
export function useLogin(active: boolean) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-login'],
    enabled: active,
    queryFn: () =>
      api<{ login: LoginView; account: ChatgptAccount | null }>(agent, '/api/code/login'),
    refetchInterval: (q) => {
      const s = q.state.data?.login.state;
      return s === 'waiting' || s === 'starting' ? 3_000 : false;
    },
  });
}

export function useLoginAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (action: 'cancel' | 'logout') =>
      api(agent, action === 'cancel' ? '/api/code/login/cancel' : '/api/code/logout', {
        method: 'POST',
      }),
    onSettled: () => {
      queryClient.removeQueries({ queryKey: ['code-login'] });
      void queryClient.invalidateQueries({ queryKey: ['code-setup'] });
    },
  });
}

export function useAvailableRepos(enabled: boolean) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-repos'],
    enabled,
    queryFn: () => api<{ items: Repo[] }>(agent, '/api/code/repos/available'),
    staleTime: 60_000,
  });
}

export function useSaveRepos() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (repos: string[]) =>
      api<{ repos: string[] }>(agent, '/api/code/repos', { method: 'PUT', body: { repos } }),
    onSuccess: (r) => {
      queryClient.setQueryData<CodeSetup>(['code-setup'], (old) =>
        old ? { ...old, repos: r.repos } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['code-setup', 'light'] });
    },
  });
}

export function useCodeTasks() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-tasks'],
    queryFn: () => api<{ items: CodeTask[] }>(agent, '/api/code/tasks'),
  });
}

export interface CodeTaskDetail {
  task: CodeTask;
  diff: string | null;
  files: { path: string; status: 'added' | 'modified' | 'deleted'; binary: boolean }[];
  approval: Approval | null;
}

export function useCodeTask(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['code-task', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<CodeTaskDetail>(agent, `/api/code/tasks/${encodeURIComponent(id as string)}`),
  });
}

export function useNewCodeTask() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: { repo: string; task: string; branch?: string }) =>
      api<CodeTask>(agent, '/api/code/tasks', { method: 'POST', body: b }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['code-tasks'] }),
  });
}

export function useCodeTaskAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { id: string; action: 'cancel' | 'card' }) =>
      api(agent, `/api/code/tasks/${encodeURIComponent(a.id)}/${a.action}`, { method: 'POST' }),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['code-task', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['code-tasks'] });
    },
  });
}

// ── Mini-apps ──────────────────────────────────────────────────────────────

export type MiniAppStatus = 'building' | 'review' | 'published' | 'failed' | 'archived';

export interface MiniApp {
  id: string;
  title: string;
  want: string;
  scopes: string[];
  status: MiniAppStatus;
  engine: Engine;
  draftHash: string | null;
  publishedVersion: number | null;
  publishedHash: string | null;
  publishedScopes: string[] | null;
  publishedAt: number | null;
  approvalId: string | null;
  steps: CodeStep[];
  summary: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export const APP_STATUS: Record<MiniAppStatus, string> = {
  building: 'Building',
  review: 'Ready to preview',
  published: 'Live',
  failed: "Couldn't build",
  archived: 'Archived',
};

export interface ShareInfo {
  id: string;
  status: 'active' | 'revoked';
  version: number;
  views: number;
  url: string | null;
  createdAt: number;
}

export function useMiniApps() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['mini-apps'],
    queryFn: () => api<{ items: MiniApp[] }>(agent, '/api/mini-apps'),
  });
}

export function useDatasets() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['mini-app-datasets'],
    queryFn: () =>
      api<{ items: { name: string; label: string }[] }>(agent, '/api/mini-apps/datasets'),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useMiniApp(id: string | undefined, preview: boolean) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['mini-app', id, preview],
    enabled: Boolean(id),
    queryFn: () =>
      api<{
        app: MiniApp;
        preview: boolean;
        doc: string | null;
        approval: Approval | null;
        shares: ShareInfo[];
      }>(agent, `/api/mini-apps/${encodeURIComponent(id as string)}${preview ? '?preview=1' : ''}`),
  });
}

export function useNewMiniApp() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: { title: string; want: string; scopes: string[] }) =>
      api<MiniApp>(agent, '/api/mini-apps', { method: 'POST', body: b }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['mini-apps'] }),
  });
}

export function useMiniAppAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: {
      id: string;
      action: 'rebuild' | 'publish' | 'share' | 'archive' | 'revoke';
      want?: string;
      shareId?: string;
    }) =>
      api<{ approvalId?: string }>(
        agent,
        a.action === 'revoke'
          ? `/api/mini-apps/${encodeURIComponent(a.id)}/shares/${encodeURIComponent(a.shareId ?? '')}/revoke`
          : `/api/mini-apps/${encodeURIComponent(a.id)}/${a.action}`,
        { method: 'POST', ...(a.action === 'rebuild' ? { body: { want: a.want } } : {}) },
      ),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['mini-app', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['mini-apps'] });
    },
  });
}

// ── Diffs ──────────────────────────────────────────────────────────────────

export interface DiffLine {
  /** Stable within its file: the line's position in the diff. */
  key: number;
  kind: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
  /** Line numbers in the old and new file (null where the line doesn't exist). */
  old: number | null;
  new: number | null;
}

export interface DiffFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'binary';
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

/** A unified git diff, split per file, with line numbers (GitHub's "Files changed" view). */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | null = null;
  // Header lines (index, ---, +++) only come before a file's first hunk; inside a hunk a line
  // such as "+++ x" is an added "++ x" (Codex S08 #16).
  let inHunk = false;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = raw.match(/ b\/(.+)$/);
      cur = {
        path: m?.[1] ?? raw.slice(11),
        status: 'modified',
        additions: 0,
        deletions: 0,
        lines: [],
      };
      files.push(cur);
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    if (!inHunk) {
      if (raw.startsWith('new file mode')) cur.status = 'added';
      else if (raw.startsWith('deleted file mode')) cur.status = 'deleted';
      else if (raw.startsWith('Binary files')) cur.status = 'binary';
      if (!raw.startsWith('@@')) continue;
    }
    if (raw.startsWith('@@')) {
      const m = raw.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
      if (!m) continue;
      inHunk = true;
      oldNo = Number(m[1]);
      newNo = Number(m[2]);
      cur.lines.push({
        key: cur.lines.length,
        kind: 'hunk',
        text: (m[3] ?? '').trim(),
        old: null,
        new: null,
      });
    } else if (raw.startsWith('+')) {
      cur.additions++;
      cur.lines.push({
        key: cur.lines.length,
        kind: 'add',
        text: raw.slice(1),
        old: null,
        new: newNo++,
      });
    } else if (raw.startsWith('-')) {
      cur.deletions++;
      cur.lines.push({
        key: cur.lines.length,
        kind: 'del',
        text: raw.slice(1),
        old: oldNo++,
        new: null,
      });
    } else if (raw.startsWith(' ')) {
      cur.lines.push({
        key: cur.lines.length,
        kind: 'ctx',
        text: raw.slice(1),
        old: oldNo++,
        new: newNo++,
      });
    }
  }
  return files;
}
