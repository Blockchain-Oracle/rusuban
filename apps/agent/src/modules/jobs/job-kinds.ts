/** The jobs that can be deleted (the app's Delete button, and the delete card in chat). */
export const JOB_KINDS = [
  'research',
  'call',
  'watcher',
  'code',
  'page',
  'case',
  'table',
  'folder',
  'paper',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];
