// Optical flow jobs from the editor: queue one (Inspector → Media → Compute flow); progress, ETA and cancel are the
// Jobs panel's (jobs.ts), which also reloads the media list when one finishes (the item gains its `flow` copy).
import { kickJobs } from './jobs';
import { getSetting, setSetting } from './settingsStore';

/** the interpolation settings (analyze/flow.py): the engine (RAFT + our in-between builder, or Apple's VideoToolbox
 *  frame-rate conversion), what RAFT sees, how its flow is cleaned, how in-betweens are built */
export interface FlowOpts { engine: 'raft' | 'apple'; appleQuality: 'normal' | 'quality'; flowSide: number; iters: number; model: 'large' | 'small'; weights: string; median: number; sym: number; occ: number; interp: 'splat' | 'ss'; beta: number; warp: 'bilinear' | 'bicubic'; crf: number }
export const FLOW_DEFAULTS: FlowOpts = { engine: 'apple', appleQuality: 'normal', flowSide: 640, iters: 10, model: 'large', weights: 'SKHT_V2', median: 0, sym: 0, occ: 1, interp: 'splat', beta: 20, warp: 'bilinear', crf: 16 };

/** the options' controls (the clip inspector and Settings → Stages → Tracking draw them from this) */
export type FlowField =
  | { kind: 'select'; label: string; hint: string; options: [string | number, string][] }
  | { kind: 'range'; label: string; hint: string; min: number; max: number; step: number };
export const FLOW_FIELDS: Record<keyof FlowOpts, FlowField> = {
  engine: { kind: 'select', label: 'Engine', hint: 'Apple: macOS\'s own frame-rate conversion (VideoToolbox, GPU / Neural Engine) — about 50× faster than RAFT and as good or better on our footage; its only setting is Mode · RAFT: optical flow + our in-between builder, every setting below', options: [['apple', 'Apple (fast)'], ['raft', 'RAFT']] },
  appleQuality: { kind: 'select', label: 'Mode', hint: 'normal or quality-first processing in Apple\'s frame-rate conversion (quality is a little slower)', options: [['normal', 'normal'], ['quality', 'quality']] },
  flowSide: { kind: 'select', label: 'Flow size', hint: 'the longest side RAFT works at: bigger sees finer motion (hair, fingers) but is slower and needs much more memory', options: [[384, '384'], [480, '480'], [640, '640'], [800, '800'], [960, '960'], [1280, '1280'], [1600, '1600']] },
  iters: { kind: 'range', label: 'Iterations', hint: 'RAFT refinement steps: more = finer and slower (≈10 default, 20–32 for hard footage)', min: 2, max: 48, step: 1 },
  model: { kind: 'select', label: 'Model', hint: 'large: the full RAFT · small: faster, rougher', options: [['large', 'large'], ['small', 'small (fast)']] },
  weights: { kind: 'select', label: 'Weights', hint: 'large model\'s training. SKHT_V2: fine-tuned on Sintel / KITTI / HD1K / TartanAir (sharp edges). C_T_V2: Chairs + Things only (more general, softer). Others download on first use', options: [['SKHT_V2', 'SKHT v2 (default)'], ['C_T_V2', 'Chairs+Things v2'], ['SKHT_V1', 'SKHT v1'], ['C_T_V1', 'Chairs+Things v1']] },
  median: { kind: 'select', label: 'Median', hint: 'median filter over the flow field: removes outlier vectors, keeps edges', options: [[0, 'off'], [3, '3×3'], [5, '5×5']] },
  sym: { kind: 'range', label: 'Symmetry', hint: 'where forward and backward flow agree, average them (less noise)', min: 0, max: 1, step: 0.05 },
  interp: { kind: 'select', label: 'Build', hint: 'splat: the in-between\'s motion comes from where pixels really land at that time, overlaps decided by brightness match (clean edges) · ss: Super-SloMo linear approximation (smooth, smears edges)', options: [['splat', 'splat (sharp edges)'], ['ss', 'Super-SloMo (old)']] },
  beta: { kind: 'range', label: 'Overlap', hint: 'splat: how hard the better brightness match wins where two surfaces overlap', min: 0, max: 80, step: 1 },
  occ: { kind: 'range', label: 'Occlusion', hint: 'tolerance of the forward/backward check: below 1 more pixels count as hidden and are taken from the frame that sees them; above 1 fewer', min: 0.2, max: 4, step: 0.1 },
  warp: { kind: 'select', label: 'Resample', hint: 'how frames are sampled when warped: bicubic is a little sharper, slower', options: [['bilinear', 'bilinear'], ['bicubic', 'bicubic']] },
  crf: { kind: 'range', label: 'Quality', hint: 'x264 CRF of the final copy: lower = bigger file, fewer artefacts (16 default)', min: 8, max: 28, step: 1 },
};
/** the fields each engine uses, in order (`beta` only with the splat build) */
export const FLOW_APPLE: (keyof FlowOpts)[] = ['appleQuality', 'crf'];
export const FLOW_RAFT: (keyof FlowOpts)[] = ['flowSide', 'iters', 'model', 'weights', 'median', 'sym', 'interp', 'beta', 'occ', 'warp', 'crf'];
export const flowFieldShown = (k: keyof FlowOpts, o: FlowOpts) => k !== 'beta' || o.interp === 'splat';
export const FLOW_PRESETS: Record<string, Partial<FlowOpts>> = {
  Fast: { flowSide: 480, iters: 6, median: 0, sym: 0, warp: 'bilinear' },
  Balanced: { flowSide: 640, iters: 10, median: 0, sym: 0, warp: 'bilinear' },
  Fine: { flowSide: 960, iters: 20, median: 3, sym: 0.5, warp: 'bicubic' },
  Max: { flowSide: 1280, iters: 32, median: 3, sym: 0.5, warp: 'bicubic' },
};

/** the options to start from (Settings → Stages → Tracking, `flow.defaults`: only what differs from FLOW_DEFAULTS is kept;
 *  a value of the wrong type is dropped) */
export function flowOpts(): FlowOpts { return flowOptsOf(getSetting('flow.defaults')); }
export function flowOptsOf(v: Record<string, unknown>): FlowOpts {
  const o: Record<string, unknown> = { ...FLOW_DEFAULTS };
  for (const k of Object.keys(FLOW_DEFAULTS)) if (typeof v[k] === typeof o[k]) o[k] = v[k];
  return o as unknown as FlowOpts;
}
export function setFlowOpts(o: FlowOpts) {
  const own = Object.fromEntries(Object.entries(o).filter(([k, x]) => x !== FLOW_DEFAULTS[k as keyof FlowOpts]));
  setSetting('flow.defaults', own);
}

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
export async function computeFlow(media: string, factor: number, range: { from: number; to: number }, force = false, opts: FlowOpts = flowOpts()) {
  const r = await fetch('api/flow', { method: 'POST', body: JSON.stringify({ media, factor, force, from: range.from, to: range.to, opts }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `flow request failed (${r.status})`);
  kickJobs();
}

