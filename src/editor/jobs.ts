// What the Jobs panel lists, followed here: generations (server/generateApi.ts: running, and ended but not dismissed)
// and the other background jobs (server/jobs.ts: flow interpolation, picture analysis, renders, media scans).
// Polls fast while something runs, slowly otherwise (jobs started by another tab / script show up too).
import { isGenActive, isUnread, type GenRow } from '../core/gen';
import { reloadScreen } from '../gen/screenData';
import { reloadTrack } from '../gen/trackData';
import { chime } from './chime';
import { screenProgress } from './screenActions';
import { trackProgress } from './trackProgress';
import { reloadMedia } from './mediaActions';
import { store } from './store';

export interface JobView {
  id: number; kind: string; title: string; state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  done: number; total: number; detail: string; step: string;
  queuedAt: number; startedAt: number | null; finishedAt: number | null; etaMs: number | null;
  error?: string; log: string[]; meta: Record<string, any>; cancellable: boolean; lane: string;
}
export const jobActive = (j: JobView) => j.state === 'queued' || j.state === 'running';
/** the other jobs the panel lists: a picture the local model makes for a generation shows as that generation */
export const otherJobs = (list: JobView[]) => list.filter((j) => !j.meta.gen && j.kind !== 'generate');

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
/** counts the looks: an answer older than the last one (or than a change made here) is dropped */
let look = 0;
/** jobs and generations already seen finished (the first look only learns them: opening the editor stays silent) */
const finished = new Set<string>();
let primed = false;

async function list<T>(path: string): Promise<T[] | null> {
  try { const j = await (await fetch(path)).json(); return Array.isArray(j.jobs) ? j.jobs : null; } catch { return null; /* server restarting */ }
}

async function poll() {
  clearTimeout(timer);
  const mine = ++look;
  const [jobs, gens] = await Promise.all([list<JobView>('api/jobs'), list<GenRow>('api/generate/inbox')]);
  if (mine !== look) return;
  if (jobs) {
    const before = store.state.jobs;
    store.set({ jobs });
    // a flow job finished since the last look: the media item now has its flow copy
    // a motion track is running: show its file growing; finished: read it
    for (const j of jobs) if (j.kind === 'track') trackProgress(j);
    for (const j of jobs) if (j.kind === 'track' && j.state === 'done' && before.find((b) => b.id === j.id)?.state !== 'done' && typeof j.meta.key === 'string') reloadTrack(j.meta.key);
    for (const j of jobs) if (j.kind === 'screen') screenProgress(j);
    for (const j of jobs) if (j.kind === 'screen' && j.state === 'done' && before.find((b) => b.id === j.id)?.state !== 'done' && typeof j.meta.key === 'string') reloadScreen(j.meta.key);
    if (jobs.some((j) => j.kind === 'flow' && j.state === 'done' && before.find((b) => b.id === j.id)?.state !== 'done')) void reloadMedia();
  }
  chimeForNew(jobs, gens);
  if (gens && JSON.stringify(gens) !== JSON.stringify(store.state.gens)) store.set({ gens });
  clearTimeout(timer);
  timer = setTimeout(poll, jobs?.some(jobActive) || store.state.gens.some(isGenActive) ? 700 : 6000);
}

/** a chime for what finished since the last look, if it took a while */
function chimeForNew(jobs: JobView[] | null, gens: GenRow[] | null) {
  const ended: { key: string; ms: number }[] = [];
  for (const j of otherJobs(jobs ?? [])) if (j.state === 'done') ended.push({ key: `j${j.id}`, ms: (j.finishedAt ?? Date.now()) - (j.startedAt ?? j.queuedAt) });
  for (const g of gens ?? []) if (g.status === 'done') ended.push({ key: `g${g.id}`, ms: (g.endedAt ?? Date.now()) - g.at });
  const fresh = ended.filter((e) => !finished.has(e.key));
  for (const e of fresh) finished.add(e.key);
  // the first look of each list only learns what was already done
  if (primed) chime(Math.max(0, ...fresh.map((e) => e.ms)));
  if (jobs && gens) primed = true;
}

/** look now (after starting something) and keep looking */
export function kickJobs() {
  void poll();
}
export function startJobsWatch() {
  if (started) return;
  started = true;
  // analysis.ts (src/gen, no editor imports) tells us when it starts one
  window.addEventListener('mv-jobs-kick', kickJobs);
  kickJobs();
}

const post = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { /* server restarting */ });

export async function cancelJob(id: number) {
  await post('api/jobs/cancel', { id });
  kickJobs();
}
export async function dismissJob(id?: number) {
  await post('api/jobs/dismiss', { id });
  kickJobs();
}

// ---- generations in the panel ------------------------------------------------------------------------------------

/** show a change at once, then tell the server */
function changeGens(gens: GenRow[], path: string, body: unknown) {
  look++;
  store.set({ gens });
  void post(path, body).finally(kickJobs);
}

/** take ended generations out of the panel (without ids: all of them); the history keeps them */
export function dismissGen(ids?: string[]) {
  changeGens(store.state.gens.filter((g) => isGenActive(g) || (!!ids && !ids.includes(g.id))), 'api/generate/dismiss', { ids });
}
/** no longer news */
export function seenGen(ids: string[]) {
  if (!store.state.gens.some((g) => ids.includes(g.id) && isUnread(g))) return;
  changeGens(store.state.gens.map((g) => (ids.includes(g.id) && isUnread(g) ? { ...g, notice: 'seen' as const } : g)), 'api/generate/seen', { ids });
}
/** a result file was opened (the viewer showed the picture, or played the clip): its generation leaves the panel */
export function viewedResult(path: string) {
  // asked of the server: the list here can be a moment behind
  if (store.state.gens.length) void post('api/generate/viewed', { path }).finally(kickJobs);
}
