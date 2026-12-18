// Clips that are meant to fill the frame but, at some moments, don't: the project background (or whatever is under
// them) shows at an edge. Keyframes can all look right and the curve between them still leaves the picture short — an
// overshooting ease (back, bezier handles) dips the scale under 1, a rotation turns the corners in, an offset slides an
// edge into view, the camera pans. So every frame the clip is on is worked out: where the picture's four corners land
// (layer transform, 3D turn, camera — the same math the player and the transform handles use) and whether the frame
// still lies inside that quad.
//
// A clip counts as meant to fill when, for at least half its frames, it fills the frame or comes within a tenth of it
// (so a picture-in-picture or a clip set to Contain isn't second-guessed). A bleed is only reported where nothing
// opaque under it fills the frame instead; a small one (a hairline, a sliver at one edge) is a warning, a big one (the
// picture shrinks to half…) is listed as info — it is probably an effect on purpose.
import { CAMERA_PARAMS, cameraState, COMMON_PARAMS, MEDIA_PARAMS, mediaRect, VIDEO_PARAMS, type CamState } from '../../comp/common';
import { effectsOf } from '../effects';
import { frameCount } from '../frames';
import { evalParams, isAnimated, type EvalCtx, type Values } from '../params';
import { stackOrder } from '../timeline';
import type { Layer, MediaItem, Project } from '../types';
import { invert3, layerHomography, project3, type LayerXform, type XY } from '../xform';
import { clock, num, showing, type Analyzer, type AnalyzerCtx, type Issue } from './types';

/** a bleed under this many stage px is not reported (sub-pixel float noise, an antialiased edge) */
export const TOL = 0.5;
/** a clip is meant to fill when at least this share of its frames come within NEAR of it… */
const MEANT = 0.5;
/** … where "near" is this share of the stage's longer side; a bleed past it is a big move (info), not a slip (warn) */
const NEAR = 0.1;
/** bleeds closer together than this (s) are one */
const JOIN = 0.25;

const COMMON_KEYS = COMMON_PARAMS.map((d) => d.key);
const CAMERA_KEYS = CAMERA_PARAMS.map((d) => d.key);

// ---- the picture ------------------------------------------------------------------------------------------------

/** generators whose picture is the whole stage, and so can be placed to cover it (or not) like footage */
const wholeStage = (l: Layer) => l.kind === 'gen' && (l.gen === 'solid' || (l.gen === 'image' && l.params.fit !== 'contain'));
const footage = (l: Layer) => l.kind === 'video' || l.kind === 'image';

/** can this clip's picture be judged by its corners? (masks, keying, edge blur, shaders and clip-to-below reshape it) */
export function judged(l: Layer): boolean {
  if (!footage(l) && !wholeStage(l)) return false;
  if (l.clipBelow || l.masks?.some((m) => m.enabled) || (footage(l) && l.params.fit === 'contain')) return false;
  return !effectsOf(l).some((e) => e.enabled && (e.type === 'key' || e.type === 'edgeblur' || e.type.startsWith('shader:')));
}

/** a stage point seen through the project camera (comp/common.ts cameraMatrix, without the DOM) */
function throughCamera(cam: CamState | null, depth: number, W: number, H: number, [x, y]: XY): XY {
  if (!cam) return [x, y];
  const p = depth - cam.focus, s = 1 + (cam.zoom - 1) * depth, r = (-cam.rot * depth * Math.PI) / 180;
  const X = (x - W / 2) * s, Y = (y - H / 2) * s;
  return [X * Math.cos(r) - Y * Math.sin(r) + W / 2 - cam.x * p, X * Math.sin(r) + Y * Math.cos(r) + H / 2 - cam.y * p];
}

/**
 * How far (stage px) the stage reaches past the picture `rect` once the clip's transform and the camera have placed
 * it: 0 = the stage lies inside the picture. The picture is a convex quad, so the stage is inside it when its four
 * corners are; the answer is the furthest any corner sits beyond one of the quad's edges.
 */
export function shortfall(c: Values, cam: CamState | null, rect: { x: number; y: number; w: number; h: number }, W: number, H: number): number {
  const m = layerHomography(c as LayerXform, W, H);
  const quad: XY[] = [];
  for (const [x, y] of [[rect.x, rect.y], [rect.x + rect.w, rect.y], [rect.x + rect.w, rect.y + rect.h], [rect.x, rect.y + rect.h]]) {
    if (m[6] * x + m[7] * y + m[8] <= 1e-6) return Math.max(W, H); // behind the camera
    quad.push(throughCamera(cam, num(c.depth, 1), W, H, project3(m, [x, y])));
  }
  let area = 0;
  quad.forEach((a, i) => { const b = quad[(i + 1) % 4]; area += a[0] * b[1] - b[0] * a[1]; });
  if (!(Math.abs(area) > 1e-3)) return Math.max(W, H); // a line or a point
  const turn = Math.sign(area);
  let worst = 0;
  for (const [px, py] of [[0, 0], [W, 0], [W, H], [0, H]]) {
    quad.forEach((a, i) => {
      const b = quad[(i + 1) % 4];
      const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
      if (len < 1e-9) return;
      worst = Math.max(worst, -(turn * (ex * (py - a[1]) - ey * (px - a[0]))) / len);
    });
  }
  return Math.min(Math.max(W, H), worst);
}

// ---- one clip, frame by frame -----------------------------------------------------------------------------------

export interface Profile {
  /** first frame (composition frames) */
  f0: number;
  /** per frame from f0: the shortfall (px) */
  gap: Float32Array;
  /** per frame: it is there in full — opaque, normal blend — so what is under it can't show */
  solid: Uint8Array;
  /** what is set at a frame that moves or turns the picture (scale 0.97, rotation 2°…) */
  why: (f: number) => string;
}

export interface Env { p: Project; item: MediaItem | undefined; audio: AnalyzerCtx['audio']; tempo: AnalyzerCtx['tempo'] }

const cache = new WeakMap<Layer, { key: unknown[]; prof: Profile | null }>();

/** the parameters that matter here don't change over time (no keys, no modulation) */
const still = (l: Layer, p: Project) => {
  const keys = [...COMMON_KEYS, ...(footage(l) ? [...MEDIA_PARAMS, ...VIDEO_PARAMS].map((d) => d.key) : [])];
  return !keys.some((k) => isAnimated(l.params[k])) && !(p.camera && CAMERA_KEYS.some((k) => isAnimated(p.camera![k])));
};

function describe(c: Values, cam: CamState | null): string {
  const bits: string[] = [];
  const add = (name: string, v: unknown, rest: number, unit = '') => { const x = num(v, rest); if (Math.abs(x - rest) > 1e-3) bits.push(`${name} ${+x.toFixed(3)}${unit}`); };
  add('scale', c.scale, 1); add('rotation', c.rotation, 0, '°'); add('offset X', c.x, 0); add('offset Y', c.y, 0);
  add('tilt X', c.rotX, 0, '°'); add('turn Y', c.rotY, 0, '°'); add('depth Z', c.z, 0);
  if (cam) { add('camera zoom', cam.zoom, 1); add('camera roll', cam.rot, 0, '°'); add('camera X', cam.x, 0); add('camera Y', cam.y, 0); }
  return bits.join(', ');
}

export function profile(l: Layer, env: Env): Profile | null {
  const { p, item, audio, tempo } = env;
  const key = [p.camera, p.width, p.height, p.fps, p.duration, item, audio, p.tempo, l.start, l.end];
  const hit = cache.get(l);
  if (hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i])) return hit.prof;
  const { width: W, height: H, fps } = p;
  const f0 = Math.max(0, Math.round(l.start * fps)), f1 = Math.min(frameCount(p.duration, fps), Math.round(l.end * fps));
  let prof: Profile | null = null;
  if (f1 > f0) {
    const defs = l.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS;
    const hasCam = !!p.camera;
    const at = (t: number) => {
      const ec: EvalCtx = { t, audio, tempo, layerStart: l.start, layerEnd: l.end };
      const c = evalParams(l.params, COMMON_PARAMS, ec);
      const cam = hasCam ? cameraState(evalParams(p.camera!, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: p.duration })) : null;
      let rect = { x: 0, y: 0, w: W, h: H };
      if (footage(l)) {
        const m = evalParams(l.params, defs, ec);
        const r = mediaRect(m, item?.width ?? 0, item?.height ?? 0, W, H);
        rect = m.flipX ? { ...r, x: W - r.x - r.w } : r;
      }
      return { c, cam, rect };
    };
    const fixed = still(l, p) ? at(l.start) : null;
    const n = f1 - f0;
    const gap = new Float32Array(n), solid = new Uint8Array(n);
    const normal = l.blend === 'normal';
    for (let i = 0; i < n; i++) {
      const t = (f0 + i) / fps;
      const v = fixed ?? at(t);
      gap[i] = i && fixed ? gap[0] : shortfall(v.c, v.cam, v.rect, W, H);
      const tm = t + 0.5 / fps;
      let a = num(v.c.opacity, 1);
      if (l.fadeIn > 0) a *= Math.min(1, Math.max(0, (tm - l.start) / l.fadeIn));
      if (l.fadeOut > 0) a *= Math.min(1, Math.max(0, (l.end - tm) / l.fadeOut));
      solid[i] = normal && a >= 0.98 ? 1 : 0;
    }
    prof = { f0, gap, solid, why: (f) => { const v = fixed ?? at(f / fps); return describe(v.c, v.cam); } };
  }
  cache.set(l, { key, prof });
  return prof;
}

// ---- the analyzer -----------------------------------------------------------------------------------------------

export const coverage: Analyzer = {
  id: 'coverage',
  name: 'Clip leaves the frame uncovered',
  hint: 'footage and full-frame fills that fill the frame most of the time but let the background show at an edge on some frames — an overshooting ease, a rotation, a drifting offset, the camera. Every frame is checked, not just the keys',
  run({ project: p, media, audio, tempo }) {
    const byId = new Map(media.map((m) => [m.id, m]));
    const stack = stackOrder(p).filter((l) => showing(p).includes(l));
    const profs = stack.map((l) => (judged(l) ? profile(l, { p, item: l.media ? byId.get(l.media) : undefined, audio, tempo }) : null));
    const out: Issue[] = [];
    stack.forEach((l, i) => {
      const pr = profs[i];
      if (!pr) return;
      const n = pr.gap.length;
      const near = NEAR * Math.max(p.width, p.height);
      let close = 0, fills = 0;
      for (let k = 0; k < n; k++) { if (pr.gap[k] <= near) close++; if (pr.gap[k] <= TOL) fills++; }
      if (close < n * MEANT || fills === n) return;
      // the frames where it comes up short and nothing opaque below fills the frame in its place
      const filled = (f: number) => profs.some((q, j) => {
        if (j >= i || !q || f < q.f0 || f >= q.f0 + q.gap.length) return false;
        return q.gap[f - q.f0] <= TOL && q.solid[f - q.f0] === 1;
      });
      const runs: { a: number; b: number; g: number; at: number }[] = [];
      for (let k = 0; k < n; k++) {
        const f = pr.f0 + k;
        if (pr.gap[k] <= TOL || filled(f)) continue;
        const last = runs[runs.length - 1];
        if (last && f - last.b <= JOIN * p.fps) {
          last.b = f + 1;
          if (pr.gap[k] > last.g) { last.g = pr.gap[k]; last.at = f; }
        } else runs.push({ a: f, b: f + 1, g: pr.gap[k], at: f });
      }
      for (const r of runs) {
        const t0 = r.a / p.fps, t1 = r.b / p.fps;
        const px = Math.round(r.g * 10) / 10;
        const why = pr.why(r.at);
        out.push({
          analyzer: 'coverage', severity: r.g > near ? 'info' : 'warn', comp: null, layer: l.id, name: l.name, t0, t1,
          title: `Background shows through, up to ${px >= Math.max(p.width, p.height) ? 'the whole frame' : `${px} px`}`,
          detail: `${clock(t0)} – ${clock(t1)}`
            + (why ? ` · worst at ${clock(r.at / p.fps)}: ${why}` : '')
            + ' — an easing between keys can overshoot: check the curves in the graph',
        });
      }
    });
    return out.sort((a, b) => a.t0 - b.t0);
  },
};
