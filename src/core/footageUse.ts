// Which parts of each video file the project actually shows — the data behind the usage bar in the Media list.
//
// The timeline is walked a frame at a time, top clip first, the way it is drawn: a clip adds the source second it shows
// there (in-point + speed, or its time remap), and a comp clip carries on inside its comp at the comp second it shows,
// so footage nested in compositions counts once for every place the comp is used. A clip that is switched off, on a
// hidden track, faded out, or sits under an opaque clip that fills the frame (the same test as the "invisible clips"
// analyzer) adds nothing — whatever is under such a clip is not seen. Transition rolls count as seen.
//
// What is counted is source footage, not screen time: a clip slowed to a crawl or frozen on one frame still marks only
// the footage it passes over. Every run of continuous playback is one *pass* over a stretch of the file; a clip that
// loops makes one pass per round, and the same stretch used by two clips (or twice by one) is two passes. A bin's value
// is the passes over it (a part of a bin = that fraction): 0 never used, 1 once, 2+ more than once.
import { frameAt, frameCount, during } from './frames';
import { isRemapped, remapAt } from './remap';
import { stackOrder, type Container } from './timeline';
import { clipSpan, transWindows } from './transitions';
import type { Layer, MediaItem } from './types';
import { alphaAt } from './analyzers/alpha';
import { judged, profile, TOL, type Profile } from './analyzers/coverage';
import { showing, type AnalyzerCtx } from './analyzers/types';

/** bins a file's length is cut into */
export const USE_BINS = 96;

const EPS = 1e-6;
/** a clip fainter than this isn't there */
const SEEN = 0.002;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export interface FootageUse {
  /** passes over each bin (see above) */
  bins: Float32Array;
  /** share of the file (0..1) never used / used once / used more than once */
  unused: number;
  once: number;
  more: number;
  /** the most passes over any one bin */
  peak: number;
}

/** one run of continuous playback of one clip (in one place of one composition) */
interface Run {
  item: MediaItem;
  lo: number;
  hi: number;
  lastF: number;
  lastX: number;
  prevD: number;
  off: number;
  loops: boolean;
  hold: boolean;
}

/** add `w` passes over source [lo, hi] (clamped to the file) */
function paint(b: Float32Array, len: number, lo: number, hi: number, w = 1) {
  const n = b.length, W = len / n;
  lo = Math.max(0, lo);
  hi = Math.min(len, hi);
  if (!(hi > lo)) return;
  const j1 = Math.min(n - 1, Math.floor((hi - 1e-9) / W));
  for (let j = Math.floor(lo / W); j <= j1; j++) {
    const a = Math.max(lo, j * W), c = Math.min(hi, (j + 1) * W);
    if (c > a) b[j] += (w * (c - a)) / W;
  }
}

/** a finished run onto the file's bins: past the end it loops (one pass per round), holds the last frame, or shows nothing */
function flush(r: Run, bins: Float32Array) {
  const len = r.item.duration, fr = 1 / Math.max(1, r.item.fps || 30);
  let { lo, hi } = r;
  if (hi - lo < fr) hi = lo + fr; // a frozen or crawling picture still uses the frame it shows
  const off = Math.min(Math.max(0, r.off), len);
  if (hi <= len + EPS) return paint(bins, len, lo, hi);
  if (r.loops && len - off > EPS) {
    const L = len - off;
    if (lo < len) paint(bins, len, lo, len);
    const a = Math.max(lo, len);
    let rem = hi - a;
    const pos = (a - off) % L;
    const take = Math.min(rem, L - pos);
    paint(bins, len, off + pos, off + pos + take);
    rem -= take;
    const k = Math.floor(rem / L + EPS);
    if (k > 0) { paint(bins, len, off, len, k); rem -= k * L; }
    if (rem > 1e-9) paint(bins, len, off, off + rem);
    return;
  }
  paint(bins, len, lo, len);
  if (r.hold) paint(bins, len, len - fr, len);
}

/** per video file (by media id): which parts of it the project shows, and how often */
export function footageUse(ctx: Pick<AnalyzerCtx, 'project' | 'media' | 'audio' | 'tempo'>, nbins = USE_BINS): Map<string, FootageUse> {
  const { project: p, media, audio, tempo } = ctx;
  const fps = p.fps;
  const items = new Map(media.filter((m) => m.kind === 'video' && !m.remote && m.duration > 0).map((m) => [m.id, m]));
  const bins = new Map<string, Float32Array>();
  const binsOf = (id: string) => { let b = bins.get(id); if (!b) bins.set(id, (b = new Float32Array(nbins))); return b; };
  const runs = new Map<string, Run>();

  // one composition's clips, top first, with what is needed to tell whether one of them hides what is under it
  interface Env { stack: Layer[]; span: Map<Layer, { start: number; end: number }>; wins: ReturnType<typeof transWindows>; profs: Map<Layer, Profile | null> }
  const envs = new Map<Container, Env>();
  const envOf = (c: Container): Env => {
    let e = envs.get(c);
    if (!e) {
      const on = new Set(showing(c));
      const stack = stackOrder(c).filter((l) => on.has(l) && l.end > l.start).reverse();
      e = { stack, span: new Map(stack.map((l) => [l, clipSpan(c.layers, l)])), wins: transWindows(c.layers), profs: new Map() };
      envs.set(c, e);
    }
    return e;
  };
  const byId = new Map(media.map((m) => [m.id, m]));
  const covers = (e: Env, l: Layer, f: number, tm: number) => {
    if (!e.profs.has(l)) e.profs.set(l, judged(l) ? profile(l, { p, item: l.media ? byId.get(l.media) : undefined, audio, tempo }) : null);
    const q = e.profs.get(l);
    const k = q ? f - q.f0 : -1;
    if (!q || k < 0 || k >= q.gap.length || q.gap[k] > TOL || !q.solid[k]) return false;
    const w = e.wins.get(l.id);
    return !(w && tm < w.w1 - EPS); // (it is still arriving: the cross fade shows what is under it)
  };

  const record = (key: string, F: number, x: number, l: Layer, item: MediaItem) => {
    let r = runs.get(key);
    if (r && r.lastF === F - 1 && Math.abs(x - r.lastX) <= 1 + 3 * Math.abs(r.prevD)) {
      r.lo = Math.min(r.lo, x); r.hi = Math.max(r.hi, x); r.prevD = x - r.lastX; r.lastX = x; r.lastF = F;
      return;
    }
    if (r) flush(r, binsOf(r.item.id));
    runs.set(key, { item, lo: x, hi: x, lastF: F, lastX: x, prevD: 0, off: Math.max(0, num(l.params.offset, 0)), loops: l.params.loop !== false, hold: l.params.hold === true });
  };

  const visit = (c: Container, fl: number, F: number, key: string, depth: number) => {
    const e = envOf(c);
    const T = fl / fps, tm = (fl + 0.5) / fps;
    for (const l of e.stack) {
      const sp = e.span.get(l)!;
      if (!during(tm, sp.start, sp.end)) continue;
      if ((l.kind === 'video' || l.kind === 'comp') && alphaAt({ audio, tempo }, l, tm) > SEEN) {
        const k = `${key}/${l.id}`;
        if (l.kind === 'video') {
          const item = l.media ? items.get(l.media) : undefined;
          if (item) {
            const off = Math.max(0, num(l.params.offset, 0)), speed = Math.max(0, num(l.params.speed, 1));
            record(k, F, isRemapped(l) ? remapAt(l, T) : off + (T - l.start) * speed, l, item);
          }
        } else if (depth < 8) {
          const child = p.comps?.find((x) => x.id === l.comp);
          if (child) {
            // the comp second shown; past the comp's end it starts over (Loop on) or shows nothing
            const off = Math.max(0, num(l.params.offset, 0));
            const x = isRemapped(l) ? remapAt(l, T) : off + (T - l.start);
            const loops = l.params.loop === true && child.duration - off > EPS;
            if (x < child.duration + EPS || loops) {
              const at = x >= child.duration - EPS && loops ? off + ((x - off) % (child.duration - off)) : Math.min(x, child.duration);
              visit(child, frameAt(Math.max(0, at), fps), F, k, depth + 1);
            }
          }
        }
      }
      if (covers(e, l, fl, tm)) break; // everything under an opaque, frame-filling clip is hidden
    }
  };

  const n = frameCount(p.duration, fps);
  for (let f = 0; f < n; f++) visit(p, f, f, '', 0);
  for (const r of runs.values()) flush(r, binsOf(r.item.id));

  const out = new Map<string, FootageUse>();
  for (const [id, item] of items) {
    const b = bins.get(id) ?? new Float32Array(nbins);
    let un = 0, once = 0, more = 0, peak = 0;
    for (const v of b) {
      if (v < 0.5) un++; else if (v < 1.5) once++; else more++;
      if (v > peak) peak = v;
    }
    out.set(id, { bins: b, unused: un / nbins, once: once / nbins, more: more / nbins, peak: item.duration > 0 ? peak : 0 });
  }
  return out;
}

// ---- the bar ----------------------------------------------------------------------------------------------------

const HUE = 215;

/**
 * Colour of a bin: 0 transparent, 1 blue, a part of a pass a fainter blue (at least a tint), and more passes run on through the hues —
 * hue = 215° / passes: 2 green, 3 lime, 4 amber, 6 orange, 10+ red.
 */
export function useColor(v: number): string {
  if (v < 0.001) return 'transparent';
  // (a bin that is only touched — a frozen frame, a short cut in a long file — still shows)
  if (v < 1) return `hsla(${HUE} 85% 58% / ${Math.max(0.3, Math.round(v * 10) / 10).toFixed(1)})`;
  return `hsl(${Math.round(HUE / (Math.round(v * 4) / 4))} 85% 56%)`;
}

/** a CSS background that draws the bins left → right (neighbours of one colour merged) */
export function useGradient(bins: Float32Array): string {
  const n = bins.length;
  const stops: string[] = [];
  let i = 0;
  while (i < n) {
    const c = useColor(bins[i]);
    let j = i + 1;
    while (j < n && useColor(bins[j]) === c) j++;
    stops.push(`${c} ${((i / n) * 100).toFixed(2)}% ${((j / n) * 100).toFixed(2)}%`);
    i = j;
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** the bar's tooltip */
export function useSummary(u: FootageUse): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return `Footage used: ${pct(u.unused)} never · ${pct(u.once)} once · ${pct(u.more)} more than once${u.peak >= 1.5 ? ` (up to ${Math.round(u.peak * 10) / 10}×)` : ''}`;
}
