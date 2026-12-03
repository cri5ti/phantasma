// Background jobs (server/jobs.ts): flow interpolation, picture analysis, renders, media scans — one list, followed here.
// Polls fast while something runs, slowly otherwise (jobs started by another tab / script show up too).
import { reloadMedia } from './storyActions';
import { store } from './store';

export interface JobView {
  id: number; kind: string; title: string; state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  done: number; total: number; detail: string; step: string;
  queuedAt: number; startedAt: number | null; finishedAt: number | null; etaMs: number | null;
  error?: string; log: string[]; meta: Record<string, any>; cancellable: boolean; lane: string;
}
export const jobActive = (j: JobView) => j.state === 'queued' || j.state === 'running';

let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;

async function poll() {
  timer = null;
  let list: JobView[] | null = null;
  try { list = (await (await fetch('/api/jobs')).json()).jobs ?? []; } catch { /* server restarting */ }
  if (list) {
    const before = store.state.jobs;
    store.set({ jobs: list });
    // a flow job finished since the last look: the media item now has its flow copy
    if (list.some((j) => j.kind === 'flow' && j.state === 'done' && before.find((b) => b.id === j.id)?.state !== 'done')) void reloadMedia();
  }
  timer = setTimeout(poll, list?.some(jobActive) ? 700 : 6000);
}

/** look now (after starting something) and keep looking */
export function kickJobs() {
  if (timer) clearTimeout(timer);
  void poll();
}
export function startJobsWatch() {
  if (started) return;
  started = true;
  // analysis.ts (src/gen, no editor imports) tells us when it starts one
  window.addEventListener('mv-jobs-kick', kickJobs);
  kickJobs();
}

export async function cancelJob(id: number) {
  await fetch('/api/jobs/cancel', { method: 'POST', body: JSON.stringify({ id }) });
  kickJobs();
}
export async function dismissJob(id?: number) {
  await fetch('/api/jobs/dismiss', { method: 'POST', body: JSON.stringify({ id }) });
  kickJobs();
}
