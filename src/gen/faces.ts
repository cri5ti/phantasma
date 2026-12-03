// Faces generator: rows of faces (images `<folder>/face-01.jpg …`) drifting in alternating directions. On beats a random
// face in a random row is swapped for another one with a colour flash, then slowly desaturates back to its resting state.
// Stateless / deterministic: the face on a cell is found by scanning the beats of the last few seconds (scrub-exact).
import type { Values } from '../core/params';
import type { AudioData, ScalarName } from '../core/audio';
import { imageFor } from './assets';
import { hashString, mulberry32, type FrameCtx, type GenDef } from './types';

const pad = (n: number) => String(n).padStart(2, '0');
const facePath = (p: Values | Record<string, unknown>, i: number) => `${String(p.folder ?? '').replace(/\/+$/, '')}/${String(p.prefix ?? 'face-')}${pad(i + 1)}.${String(p.ext ?? 'jpg')}`;

/** every image a faces layer needs (for the render preloader) */
export function faceRefs(p: Record<string, unknown>): string[] {
  const n = Math.max(1, Math.round(Number(p.count ?? 64)));
  return Array.from({ length: n }, (_, i) => facePath(p, i));
}

/** hash of integers → [0,1) */
const rnd = (...n: number[]) => mulberry32(hashString(n.join(',')))();


// ---- trigger times -------------------------------------------------------------------------------------------------
const peakCache = new WeakMap<AudioData, Map<string, Float64Array>>();

/** Peaks of an audio feature (onset / bass / …) over the whole song: rising local maxima above `thr`, at least `gap` s apart. */
function featurePeaks(a: AudioData, name: ScalarName, thr: number, gap: number): Float64Array {
  let m = peakCache.get(a);
  if (!m) peakCache.set(a, (m = new Map()));
  const key = `${name}|${thr}|${gap}`;
  let r = m.get(key);
  if (r) return r;
  const out: number[] = [];
  const n = a.frames;
  let last = -1e9;
  for (let i = 1; i < n - 1; i++) {
    const v = a.scalarAtFrame(name, i);
    if (v < thr || v < a.scalarAtFrame(name, i - 1) || v <= a.scalarAtFrame(name, i + 1)) continue;
    // must be a real attack: clearly above the quiet point of the last ~80 ms
    let lo = v;
    for (let k = 1; k <= 5; k++) lo = Math.min(lo, a.scalarAtFrame(name, i - k));
    if (v - lo < 0.12) continue;
    const t = i / a.rate;
    if (t - last < gap) continue;
    out.push(t);
    last = t;
  }
  r = Float64Array.from(out);
  m.set(key, r);
  return r;
}

/** Trigger times in [from, to] from the chosen source. */
function triggers(p: Values, f: FrameCtx, from: number, to: number): number[] {
  const src = String(p.source);
  const off = (p.offsetMs || 0) / 1000;
  let all: ArrayLike<number> | null = null;
  if (f.audio && src !== 'tempo grid') {
    if (src === 'detected beats') all = f.audio.meta.beats;
    else if (src === 'downbeats') all = f.audio.meta.downbeats;
    else all = featurePeaks(f.audio, src as ScalarName, p.threshold, p.minGap);
  }
  if (!all) return f.tempo.beatsBetween(from - off, to - off).map((b) => b.t + off);
  // binary search the first time >= from - off
  let lo = 0, hi = all.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid] + off < from) lo = mid + 1; else hi = mid; }
  const res: number[] = [];
  for (let i = lo; i < all.length && all[i] + off <= to; i++) res.push(all[i] + off);
  return res;
}

interface Ev { te: number; row: number; slot: number; face: number; hue: number }

export const facesGen: GenDef = {
  id: 'faces',
  name: 'Face rows (beat swaps)',
  category: 'fill',
  params: [
    { key: 'folder', label: 'Folder', type: 'text', default: 'assets/faces', static: true, group: 'Faces' },
    { key: 'prefix', type: 'text', default: 'face-', static: true, group: 'Faces' },
    { key: 'ext', type: 'text', default: 'jpg', static: true, group: 'Faces' },
    { key: 'count', label: 'Face count', type: 'number', default: 64, min: 1, max: 999, step: 1, static: true, group: 'Faces' },
    { key: 'rows', type: 'number', default: 3, min: 1, max: 8, step: 1, group: 'Layout' },
    { key: 'gap', label: 'Gap (px)', type: 'number', default: 6, min: 0, max: 80, step: 1, group: 'Layout' },
    { key: 'crop', label: 'Crop edge (px)', type: 'number', default: 2, min: 0, max: 30, step: 0.5, group: 'Layout', hint: 'trims this many source pixels off each face edge (hides white borders from the grid cut)' },
    { key: 'speed', label: 'Speed (px/s)', type: 'number', default: 40, min: 0, max: 600, step: 1, group: 'Motion' },
    { key: 'rowPhase', label: 'Row offset (px)', type: 'number', default: 0.4, min: 0, max: 1, step: 0.01, group: 'Motion', hint: 'stagger between rows as a fraction of a cell' },
    { key: 'source', label: 'Trigger source', type: 'select', default: 'onset', options: ['onset', 'bass', 'mid', 'high', 'detected beats', 'downbeats', 'tempo grid'], static: true, group: 'Swaps',
      hint: 'onset / bass / mid / high: peaks picked from the audio analysis (follows the actual waveform). detected beats / downbeats: analysis beat tracker. tempo grid: the editable tempo map.' },
    { key: 'threshold', label: 'Peak threshold', type: 'number', default: 0.35, min: 0.05, max: 0.95, step: 0.01, static: true, group: 'Swaps', hint: 'feature sources only: minimum level of a peak' },
    { key: 'minGap', label: 'Min gap (s)', type: 'number', default: 0.15, min: 0, max: 2, step: 0.01, static: true, group: 'Swaps', hint: 'feature sources only: minimum time between triggers' },
    { key: 'offsetMs', label: 'Offset (ms)', type: 'number', default: 0, min: -200, max: 200, step: 1, static: true, group: 'Swaps', hint: 'shift triggers earlier (−) or later (+)' },
    { key: 'chance', label: 'Swap chance / trigger', type: 'number', default: 0.35, min: 0, max: 1, step: 0.01, group: 'Swaps', hint: 'probability that a beat swaps a face (random beats)' },
    { key: 'perBeat', label: 'Max swaps / trigger', type: 'number', default: 1, min: 1, max: 6, step: 1, group: 'Swaps' },
    { key: 'desat', label: 'Desaturate (s)', type: 'number', default: 6, min: 0.2, max: 60, step: 0.1, group: 'Swaps', hint: 'time for a swapped face to fade back to the resting look' },
    { key: 'flash', label: 'Flash', type: 'number', default: 0.7, min: 0, max: 1.5, step: 0.01, group: 'Swaps' },
    { key: 'pop', label: 'Pop scale', type: 'number', default: 0.06, min: 0, max: 0.4, step: 0.005, group: 'Swaps' },
    { key: 'restSat', label: 'Resting saturation', type: 'number', default: 0.12, min: 0, max: 1, step: 0.01, group: 'Look' },
    { key: 'restBright', label: 'Resting brightness', type: 'number', default: 0.6, min: 0, max: 1.5, step: 0.01, group: 'Look' },
    { key: 'peakSat', label: 'Swap saturation', type: 'number', default: 1.5, min: 0, max: 3, step: 0.01, group: 'Look' },
    { key: 'colorA', label: 'Flash colour A', type: 'color', default: '#ff4fa3', group: 'Look' },
    { key: 'colorB', label: 'Flash colour B', type: 'color', default: '#4dd4ff', group: 'Look' },
    { key: 'colorC', label: 'Flash colour C', type: 'color', default: '#ffc14d', group: 'Look' },
    { key: 'seed', type: 'number', default: 1, min: 0, max: 9999, step: 1, static: true, group: 'Swaps' },
  ],
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
    const rows = Math.max(1, Math.round(p.rows));
    const count = Math.max(1, Math.round(p.count));
    const W = f.W, H = f.H, seed = p.seed | 0;
    const cell = H / rows;
    const pitch = cell;
    const off = (r: number, lt: number) => (r % 2 === 0 ? -1 : 1) * p.speed * lt + r * p.rowPhase * pitch;

    // swap events over the window in which a cell can still be on screen
    const win = Math.min(120, (W + 2 * pitch) / Math.max(p.speed, 3) + 1);
    const evs: Ev[] = [];
    if (p.chance > 0) {
      const times = triggers(p, f, Math.max(0, f.t - win), f.t);
      for (const bt of times) {
        const key = Math.round(bt * 1000);
        for (let k = 0; k < p.perBeat; k++) {
          if (rnd(seed, key, k, 1) >= p.chance) continue;
          const row = Math.floor(rnd(seed, key, k, 2) * rows);
          const te = bt;
          // only cells fully inside the frame at the moment of the trigger
          const o = off(row, f.layerT - (f.t - te));
          const jmin = Math.ceil(-o / pitch), jmax = Math.floor((W - o) / pitch) - 1;
          if (jmax < jmin) continue;
          const slot = jmin + Math.floor(rnd(seed, key, k, 3) * (jmax - jmin + 1));
          evs.push({ te, row, slot, face: Math.floor(rnd(seed, key, k, 4) * count), hue: Math.floor(rnd(seed, key, k, 5) * 3) });
        }
      }
      evs.sort((a, b) => b.te - a.te); // newest first
    }
    const cols = [p.colorA, p.colorB, p.colorC];

    for (let r = 0; r < rows; r++) {
      const o = off(r, f.layerT);
      const y = r * cell;
      const j0 = Math.floor((-o - pitch) / pitch), j1 = Math.ceil((W - o) / pitch);
      for (let j = j0; j <= j1; j++) {
        let face = Math.floor(rnd(seed, r, j, 9) * count);
        // avoid identical neighbours
        if (j > j0 && face === Math.floor(rnd(seed, r, j - 1, 9) * count)) face = (face + 1) % count;
        let age = Infinity, hue = 0;
        for (const e of evs) if (e.row === r && e.slot === j) { face = e.face; age = f.t - e.te; hue = e.hue; break; }
        const img = imageFor(facePath(p, face));
        if (!img) continue;
        const k = age === Infinity ? 0 : Math.max(0, 1 - age / p.desat);
        const sat = p.restSat + (p.peakSat - p.restSat) * k * k;
        const bri = p.restBright + (1 - p.restBright) * Math.min(1, k * 1.5);
        const x = j * pitch + o;
        const sc = 1 + p.pop * Math.exp(-age * 9) * (age === Infinity ? 0 : 1);
        const w = pitch - p.gap, h = cell - p.gap;
        const cx = x + pitch / 2, cy = y + cell / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx - w / 2, cy - h / 2, w, h);
        ctx.clip();
        ctx.translate(cx, cy);
        ctx.scale(sc, sc);
        ctx.filter = `saturate(${sat.toFixed(3)}) brightness(${bri.toFixed(3)})`;
        // cover-fit the (roughly square) face into the cell
        const c = Math.min(p.crop, Math.min(img.naturalWidth, img.naturalHeight) / 4);
        const sw = img.naturalWidth - 2 * c, sh = img.naturalHeight - 2 * c;
        const s = Math.max(w / sw, h / sh);
        ctx.drawImage(img, c, c, sw, sh, (-sw * s) / 2, (-sh * s) / 2, sw * s, sh * s);
        ctx.filter = 'none';
        if (age !== Infinity) {
          const fl = p.flash * Math.exp(-age * 7);
          if (fl > 0.01) {
            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = Math.min(1, fl);
            ctx.fillStyle = cols[hue] || '#fff';
            ctx.fillRect(-w / 2, -h / 2, w, h);
          }
        }
        ctx.restore();
      }
    }
  },
};
