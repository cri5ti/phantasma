// Optical flow jobs from the editor: queue one (Inspector → Media → Compute flow); progress, ETA and cancel are the
// Jobs panel's (jobs.ts), which also reloads the media list when one finishes (the item gains its `flow` copy).
import { kickJobs } from './jobs';

/** the interpolation settings (analyze/flow.py): the engine (RAFT + our in-between builder, or Apple's VideoToolbox
 *  frame-rate conversion), what RAFT sees, how its flow is cleaned, how in-betweens are built */
export interface FlowOpts { engine: 'raft' | 'apple'; appleQuality: 'normal' | 'quality'; flowSide: number; iters: number; model: 'large' | 'small'; weights: string; median: number; sym: number; occ: number; interp: 'splat' | 'ss'; beta: number; warp: 'bilinear' | 'bicubic'; crf: number }
export const FLOW_DEFAULTS: FlowOpts = { engine: 'apple', appleQuality: 'normal', flowSide: 640, iters: 10, model: 'large', weights: 'SKHT_V2', median: 0, sym: 0, occ: 1, interp: 'splat', beta: 20, warp: 'bilinear', crf: 16 };

/**
 * Interpolation factor so every output frame gets its own picture: the clip advances speed × srcFps / projectFps source
 * frames per output frame; the factor is the frames needed per source frame, rounded up to 2, 4 or 8.
 * 1 = not needed (the source already has a frame for every output frame, e.g. 60 fps footage at 50 % in a 30 fps
 * project).
 */
export function flowFactor(speed: number, srcFps: number, projectFps: number): number {
  if (speed <= 0) return 1; // frozen: a single picture, nothing to interpolate
  const perOut = (Math.max(0.05, speed) * (srcFps > 0 ? srcFps : projectFps)) / projectFps;
  const need = 1 / perOut;
  return need <= 1.001 ? 1 : need <= 2 ? 2 : need <= 4 ? 4 : 8;
}

/** queue a flow job for source seconds [from, to] of a clip (the range the timeline uses — see core flowRange) */
export async function computeFlow(media: string, factor: number, range: { from: number; to: number }, force = false, opts: FlowOpts = FLOW_DEFAULTS) {
  const r = await fetch('api/flow', { method: 'POST', body: JSON.stringify({ media, factor, force, from: range.from, to: range.to, opts }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `flow request failed (${r.status})`);
  kickJobs();
}

