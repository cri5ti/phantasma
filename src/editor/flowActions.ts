// Optical flow jobs from the editor: queue one (Inspector → Media → Compute flow), follow progress into
// store.flowJobs, reload the media list when one finishes (the item gains its `flow` copy).
import { reloadMedia } from './storyActions';
import { store } from './store';

export interface FlowJobView { key: string; media: string; factor: number; from: number; to: number | null; state: 'queued' | 'running' | 'done' | 'error'; done: number; total: number; error?: string; last?: string }

/**
 * Interpolation factor so every output frame gets its own picture: the clip advances speed × srcFps / projectFps source
 * frames per output frame; the factor is the frames needed per source frame, rounded up to 2, 4 or 8.
 * 1 = not needed (the source already has a frame for every output frame, e.g. 60 fps footage at 50 % in a 30 fps
 * project).
 */
export function flowFactor(speed: number, srcFps: number, projectFps: number): number {
  const perOut = (Math.max(0.05, speed) * (srcFps > 0 ? srcFps : projectFps)) / projectFps;
  const need = 1 / perOut;
  return need <= 1.001 ? 1 : need <= 2 ? 2 : need <= 4 ? 4 : 8;
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    for (;;) {
      let jobs: FlowJobView[] = [];
      try { jobs = (await (await fetch('/api/flow/jobs')).json()).jobs ?? []; } catch { /* server restarting */ }
      const before = store.state.flowJobs;
      store.set({ flowJobs: jobs });
      // a job finished since the last poll: the media item now has its flow copy
      if (jobs.some((j) => j.state === 'done' && before.find((b) => b.key === j.key)?.state !== 'done')) await reloadMedia();
      if (!jobs.some((j) => j.state === 'queued' || j.state === 'running')) break;
      await new Promise((r) => setTimeout(r, 700));
    }
  } finally {
    polling = false;
  }
}

/** queue a flow job for source seconds [from, to] of a clip (the range the timeline uses — see core flowRange) */
export async function computeFlow(media: string, factor: number, range: { from: number; to: number }, force = false) {
  const r = await fetch('/api/flow', { method: 'POST', body: JSON.stringify({ media, factor, force, from: range.from, to: range.to }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `flow request failed (${r.status})`);
  poll();
}

/** pick up jobs still running after a reload */
export const resumeFlowWatch = () => poll();
