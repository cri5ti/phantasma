/** a background job that ended, as the history lists it (server/jobs.ts) */
export interface PastJob {
  kind: string;
  title: string;
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  error?: string;
}
