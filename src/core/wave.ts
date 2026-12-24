// Wave stage, pure logic: a non-destructive audio edit (types.ts WaveEdit), which is pieces of source audio back to back
// and a volume curve over them. Its edits (cut / copy / paste / silence / crop / gain / fade / reverse), rendering it to
// samples, per-channel peak mipmaps for drawing, zero crossings and peaks. No DOM / Web Audio: node can run it directly.
//
// Times are seconds on the edit's own clock (0 … length). Rendering rounds them to whole samples, so an edit made at
// sample zoom lands on exactly the sample it shows.
import type { Layer, Project, WaveEdit, WavePiece, WavePoint } from './types';

// ---- ids --------------------------------------------------------------------------------------------------------

/** a DAW block whose src is `wave:<id>` plays that edit */
export const WAVE_PREFIX = 'wave:';
export const isWaveSrc = (src: string | undefined | null): boolean => typeof src === 'string' && src.startsWith(WAVE_PREFIX);
export const waveSrc = (id: string) => `${WAVE_PREFIX}${id}`;
export const waveIdOf = (src: string) => src.slice(WAVE_PREFIX.length);

/** at or below this a curve point is silent */
export const FLOOR_DB = -60;
export const MAX_DB = 12;
/** pieces shorter than this are dropped (s) */
const MIN = 1e-6;
const r9 = (x: number) => Math.round(x * 1e9) / 1e9;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

type Doc = Pick<WaveEdit, 'pieces' | 'curve'>;

export function newEdit(id: string, name: string, of: WaveEdit['of'], from: WaveEdit['from']): WaveEdit {
  return { id, name, of, from: { ...from }, pieces: [{ src: from.src, offset: from.offset, dur: from.dur }], curve: [] };
}

/** an edit as read from a project file, made safe to work on (unknown data never throws) */
export function cleanEdit(e: Partial<WaveEdit> & { id: string }): WaveEdit {
  const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const okPieces = Array.isArray(e.pieces) && e.pieces.every((p) => p && typeof p.src === 'string' && fin(p.offset) && p.offset >= 0 && fin(p.dur) && p.dur > MIN);
  const okCurve = Array.isArray(e.curve) && e.curve.every((p, i, c) => p && fin(p.t) && fin(p.db) && (!i || c[i - 1].t <= p.t));
  // already sound: the same object (its arrays keep their identity, so renders keyed on them stay valid)
  if (okPieces && okCurve && typeof e.name === 'string' && (e.of === 'song' || e.of === 'block' || e.of === 'clip') && e.from && typeof e.from.src === 'string') return e as WaveEdit;
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const pieces = okPieces ? e.pieces! : (Array.isArray(e.pieces) ? e.pieces : []).filter((p) => p && typeof p === 'object')
    .map((p) => ({ ...p, src: typeof p.src === 'string' ? p.src : '', offset: Math.max(0, num(p.offset)), dur: Math.max(0, num(p.dur)) }))
    .filter((p) => p.dur > MIN);
  const curve = okCurve ? e.curve! : (Array.isArray(e.curve) ? e.curve : []).filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.db)).sort((a, b) => a.t - b.t);
  const from = e.from && typeof e.from.src === 'string' ? { src: e.from.src, offset: num(e.from.offset), dur: num(e.from.dur) } : { src: pieces[0]?.src ?? '', offset: 0, dur: 0 };
  return { id: e.id, name: typeof e.name === 'string' ? e.name : 'Edit', of: e.of === 'song' || e.of === 'clip' ? e.of : 'block', from, pieces, curve };
}

export const editLength = (e: Pick<WaveEdit, 'pieces'>) => r9(e.pieces.reduce((a, p) => a + p.dur, 0));
/** how long the sound an audio clip plays lasts (s): the file as it was added, or the Wave edit it plays now; 0 = unknown */
export function soundLen(p: Pick<Project, 'waves'>, l: Pick<Layer, 'sound'>): number {
  const s = l.sound;
  if (!s) return 0;
  if (isWaveSrc(s.src)) { const w = p.waves?.find((x) => x && x.id === waveIdOf(s.src)); return w ? editLength(w) : s.len ?? 0; }
  return s.len ?? 0;
}
/** the source files it plays */
export const editSources = (e: Pick<WaveEdit, 'pieces'>) => [...new Set(e.pieces.map((p) => p.src).filter(Boolean))];
/** where each piece starts */
export function pieceStarts(pieces: WavePiece[]): number[] {
  const out: number[] = [];
  let t = 0;
  for (const p of pieces) { out.push(t); t = r9(t + p.dur); }
  return out;
}
/** nothing changed since it was opened */
export function pristine(e: WaveEdit): boolean {
  const p = e.pieces[0];
  return e.pieces.length === 1 && !e.curve.length && !p.gain && !p.reverse && p.src === e.from.src
    && Math.abs(p.offset - e.from.offset) < 1e-6 && Math.abs(p.dur - e.from.dur) < 1e-6;
}

// ---- pieces -----------------------------------------------------------------------------------------------------

/** the part [u0, u1) of a piece (piece-local seconds); a reversed piece takes it from the other end of its source */
function sub(p: WavePiece, u0: number, u1: number): WavePiece {
  const offset = p.src ? r9(p.reverse ? p.offset + (p.dur - u1) : p.offset + u0) : 0;
  return { ...p, offset, dur: r9(u1 - u0) };
}

/** copies of the pieces inside [a, b) */
export function slicePieces(pieces: WavePiece[], a: number, b: number): WavePiece[] {
  const out: WavePiece[] = [];
  let t = 0;
  for (const p of pieces) {
    const s = t, e = t + p.dur;
    t = e;
    const lo = Math.max(a, s), hi = Math.min(b, e);
    if (hi - lo > MIN) out.push(sub(p, lo - s, hi - s));
  }
  return out;
}

/** q plays on from where p stops in the same file (same direction): no cut between them */
export function flowsInto(p: WavePiece, q: WavePiece): boolean {
  if (p.src !== q.src || !!p.reverse !== !!q.reverse) return false;
  if (!p.src) return true;
  return p.reverse ? Math.abs(q.offset + q.dur - p.offset) < 1e-6 : Math.abs(p.offset + p.dur - q.offset) < 1e-6;
}

/** neighbours that are one stretch of one file at one gain become one piece */
export function tidy(pieces: WavePiece[]): WavePiece[] {
  const out: WavePiece[] = [];
  for (const p0 of pieces) {
    if (p0.dur <= MIN) continue;
    const p = { ...p0 };
    if (!p.gain) delete p.gain;
    if (!p.reverse) delete p.reverse;
    const l = out[out.length - 1];
    if (l && flowsInto(l, p) && (l.gain ?? 0) === (p.gain ?? 0)) {
      if (l.reverse) l.offset = p.offset;
      l.dur = r9(l.dur + p.dur);
    } else out.push(p);
  }
  return out;
}

// ---- the volume curve -------------------------------------------------------------------------------------------

/** 0…1 → 0…1, bent: bend > 0 moves late, < 0 early */
export const bendShape = (u: number, bend = 0) => (!bend ? u : bend > 0 ? Math.pow(u, 1 + bend * 3) : 1 - Math.pow(1 - u, 1 - bend * 3));
export const dbGain = (db: number) => (db <= FLOOR_DB ? 0 : Math.pow(10, db / 20));

/** the curve's dB at t (0 dB with no points; flat before the first and after the last) */
export function curveAt(c: WavePoint[], t: number): number {
  const n = c.length;
  if (!n) return 0;
  if (t < c[0].t) return c[0].db;
  if (t >= c[n - 1].t) return c[n - 1].db;
  // the last point at or before t (of points sharing a time, the later one: a step)
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m].t <= t) lo = m; else hi = m; }
  const a = c[lo], b = c[hi];
  const span = b.t - a.t;
  return span <= 0 ? b.db : a.db + (b.db - a.db) * bendShape((t - a.t) / span, a.bend);
}

/** sorted, no exact repeats, no flat interior points, no curve at all when it is 0 dB throughout */
export function tidyCurve(c: WavePoint[]): WavePoint[] {
  const s = c.map((p, i) => ({ p, i })).sort((x, y) => x.p.t - y.p.t || x.i - y.i).map(({ p }) => ({ ...p, t: r9(p.t), db: +p.db.toFixed(3) }));
  const out: WavePoint[] = [];
  for (const p of s) {
    if (!p.bend) delete p.bend;
    const l = out[out.length - 1], l2 = out[out.length - 2];
    if (l && l.t === p.t && l.db === p.db) continue;
    // three at one time: the middle one says nothing
    if (l && l2 && l.t === p.t && l2.t === p.t) out.pop();
    // a point between two of the same level on a straight stretch says nothing either
    else if (l && l2 && l.db === p.db && l2.db === l.db && !l2.bend && !l.bend && l2.t < l.t && l.t < p.t) out.pop();
    out.push(p);
  }
  if (out.every((p) => p.db === 0)) return [];
  return out;
}

/** the curve over [a, b), on its own clock from 0 (empty when the curve is) */
export function sliceCurve(c: WavePoint[], a: number, b: number): WavePoint[] {
  if (!c.length) return [];
  const inner = c.filter((p) => p.t > a + 1e-9 && p.t < b - 1e-9).map((p) => ({ ...p, t: r9(p.t - a) }));
  return tidyCurve([{ t: 0, db: curveAt(c, a) }, ...inner, { t: r9(b - a), db: curveAt(c, b) }]);
}

/**
 * Take [a, b) out of the curve and put `ins` (a curve on its own clock, `insLen` long) in its place; what follows moves
 * by the difference. The levels on either side are kept (a step where they differ: the cut there dips anyway).
 */
export function spliceCurve(c: WavePoint[], a: number, b: number, ins: WavePoint[] = [], insLen = 0): WavePoint[] {
  const mid = ins.length ? ins : c.length && insLen > 0 ? [{ t: 0, db: 0 }, { t: insLen, db: 0 }] : [];
  if (!c.length && !mid.length) return [];
  const shift = insLen - (b - a);
  const left = c.filter((p) => p.t < a - 1e-9);
  const right = c.filter((p) => p.t > b + 1e-9).map((p) => ({ ...p, t: r9(p.t + shift) }));
  const edgeA = { t: a, db: curveAt(c, a) }, edgeB = { t: r9(a + insLen), db: curveAt(c, b) };
  return tidyCurve([...left, edgeA, ...mid.map((p) => ({ ...p, t: r9(a + Math.min(insLen, p.t)) })), edgeB, ...right]);
}

// ---- edits ------------------------------------------------------------------------------------------------------

/** what copy puts on the clipboard: pieces and their curve, `len` long */
export interface WaveClip { pieces: WavePiece[]; curve: WavePoint[]; len: number }

const span = (e: Doc, a: number, b: number) => {
  const len = editLength(e);
  const lo = clamp(Math.min(a, b), 0, len), hi = clamp(Math.max(a, b), 0, len);
  return { a: lo, b: hi, len };
};

export function copyRange(e: Doc, a0: number, b0: number): WaveClip {
  const { a, b } = span(e, a0, b0);
  return { pieces: slicePieces(e.pieces, a, b), curve: sliceCurve(e.curve, a, b), len: r9(b - a) };
}

/** [a, b) replaced by `clip` (null: removed); everything after it moves */
export function replaceRange(e: Doc, a0: number, b0: number, clip: WaveClip | null): Doc {
  const { a, b, len } = span(e, a0, b0);
  const pieces = tidy([...slicePieces(e.pieces, 0, a), ...(clip?.pieces ?? []), ...slicePieces(e.pieces, b, len)]);
  return { pieces, curve: spliceCurve(e.curve, a, b, clip?.curve ?? [], clip ? clip.len : 0) };
}
export const removeRange = (e: Doc, a: number, b: number) => replaceRange(e, a, b, null);
export const insertAt = (e: Doc, t: number, clip: WaveClip) => replaceRange(e, t, t, clip);
/** `clip` written over what is at t (nothing moves; past the end the edit grows) */
export const overwriteAt = (e: Doc, t: number, clip: WaveClip) => replaceRange(e, t, Math.min(t + clip.len, editLength(e)), clip);

/** only [a, b) is left */
export function cropTo(e: Doc, a0: number, b0: number): Doc {
  const { a, b } = span(e, a0, b0);
  return { pieces: tidy(slicePieces(e.pieces, a, b)), curve: sliceCurve(e.curve, a, b) };
}

/** pieces inside [a, b) changed by `fn` (the rest kept), length unchanged */
function mapRange(e: Doc, a0: number, b0: number, fn: (mid: WavePiece[]) => WavePiece[]): Doc {
  const { a, b, len } = span(e, a0, b0);
  if (b - a <= MIN) return e;
  return { pieces: tidy([...slicePieces(e.pieces, 0, a), ...fn(slicePieces(e.pieces, a, b)), ...slicePieces(e.pieces, b, len)]), curve: e.curve };
}

/** [a, b) becomes silence (same length) */
export const silenceRange = (e: Doc, a: number, b: number) => mapRange(e, a, b, (mid) => [{ src: '', offset: 0, dur: r9(mid.reduce((s, p) => s + p.dur, 0)) }]);
/** [a, b) louder / quieter by `db` */
export const gainRange = (e: Doc, a: number, b: number, db: number) =>
  mapRange(e, a, b, (mid) => mid.map((p) => (p.src ? { ...p, gain: +((p.gain ?? 0) + db).toFixed(3) || undefined } : p)));
/** [a, b) played backwards */
export const reverseRange = (e: Doc, a: number, b: number) => mapRange(e, a, b, (mid) => mid.reverse().map((p) => ({ ...p, reverse: !p.reverse || undefined })));

/**
 * A fade over [a, b) written into the curve: in = from silence up to the level at b, out = from the level at a down to
 * silence. What was on the curve inside is replaced; outside stays. `soft` 0…1 bends it toward an even fade in
 * amplitude (0 = even in dB).
 */
export function fadeRange(e: Doc, a0: number, b0: number, dir: 'in' | 'out', soft = 0.5): Doc {
  const { a, b, len } = span(e, a0, b0);
  if (b - a <= MIN) return e;
  const c = e.curve, va = curveAt(c, a), vb = curveAt(c, b);
  const left = c.filter((p) => p.t < a - 1e-9), right = c.filter((p) => p.t > b + 1e-9);
  const pts: WavePoint[] = dir === 'in'
    ? [...(a > 0 ? [{ t: a, db: va }] : []), { t: a, db: FLOOR_DB, bend: -soft }, { t: b, db: vb }]
    : [{ t: a, db: va, bend: soft }, { t: b, db: FLOOR_DB }, ...(b < len ? [{ t: b, db: vb }] : [])];
  return { pieces: e.pieces, curve: tidyCurve([...left, ...pts, ...right]) };
}

/** the curve's points inside [a, b) moved by `db` (with points added at the edges so the rest stays) */
export function curveGain(e: Doc, a0: number, b0: number, db: number): Doc {
  const { a, b } = span(e, a0, b0);
  const c = e.curve;
  const inner = c.filter((p) => p.t > a + 1e-9 && p.t < b - 1e-9).map((p) => ({ ...p, db: clamp(p.db + db, FLOOR_DB, MAX_DB) }));
  const left = c.filter((p) => p.t <= a + 1e-9), right = c.filter((p) => p.t >= b - 1e-9);
  const va = curveAt(c, a), vb = curveAt(c, b);
  return { pieces: e.pieces, curve: tidyCurve([...left, { t: a, db: va }, { t: a, db: clamp(va + db, FLOOR_DB, MAX_DB) }, ...inner, { t: b, db: clamp(vb + db, FLOOR_DB, MAX_DB) }, { t: b, db: vb }, ...right]) };
}

// ---- rendering --------------------------------------------------------------------------------------------------

/** decoded audio: one Float32Array per channel */
export interface Pcm { ch: Float32Array[]; sr: number }

/** de-click ramp at cuts (s) */
export const DECLICK = 0.003;

/**
 * The edit as samples at `sr`: each piece copied in (resampled when its file has another rate, mono files on both
 * channels), its gain applied, a 3 ms dip on both sides of every cut between pieces that don't follow on in their
 * source (gain changes inside one stretch ramp over 3 ms instead), then the volume curve (curve: false leaves it out,
 * for a player that applies it live). A missing source plays as silence.
 */
export function renderEdit(e: Doc, get: (src: string) => Pcm | null | undefined, sr: number, o: { curve?: boolean; channels?: number } = {}): Float32Array[] {
  const len = editLength(e);
  const N = Math.max(1, Math.round(len * sr));
  let nc = o.channels ?? 1;
  if (!o.channels) for (const p of e.pieces) { const s = p.src ? get(p.src) : null; if (s) nc = Math.max(nc, Math.min(2, s.ch.length)); }
  const out = Array.from({ length: nc }, () => new Float32Array(N));
  const D = Math.max(1, Math.round(DECLICK * sr));
  let t = 0;
  e.pieces.forEach((p, i) => {
    const s0 = Math.round(t * sr);
    t += p.dur;
    const s1 = Math.min(N, Math.round(t * sr));
    const n = s1 - s0;
    const src = p.src ? get(p.src) : null;
    if (!src || n <= 0) return;
    const prev = e.pieces[i - 1], next = e.pieces[i + 1];
    const G = dbGain(p.gain ?? 0);
    const flowIn = !prev || flowsInto(prev, p), flowOut = !next || flowsInto(p, next);
    const gPrev = prev && flowIn ? dbGain(prev.gain ?? 0) : G;
    const ratio = src.sr / sr;
    const base = p.offset * src.sr;
    const len0 = src.ch[0].length;
    for (let c = 0; c < nc; c++) {
      const sc = src.ch[Math.min(c, src.ch.length - 1)];
      const dst = out[c];
      for (let k = 0; k < n; k++) {
        const j = p.reverse ? n - 1 - k : k;
        const pos = base + j * ratio;
        const i0 = Math.floor(pos);
        if (i0 < 0 || i0 >= len0) continue;
        const f = pos - i0;
        let v = f < 1e-6 || i0 + 1 >= len0 ? sc[i0] : sc[i0] * (1 - f) + sc[i0 + 1] * f;
        let g = G;
        if (k < D) g = flowIn ? gPrev + (G - gPrev) * (k / D) : G * (k / D);
        if (!flowOut && n - 1 - k < D) g = Math.min(g, G * ((n - 1 - k) / D));
        v *= g;
        dst[s0 + k] = v;
      }
    }
  });
  if (o.curve !== false && e.curve.length) applyCurve(out, e.curve, sr);
  return out;
}

/** multiply by the curve (evaluated every 16 samples, linear in between) */
export function applyCurve(ch: Float32Array[], c: WavePoint[], sr: number, from = 0) {
  const N = ch[0].length, B = 16;
  let g0 = dbGain(curveAt(c, from / sr));
  for (let k = 0; k < N; k += B) {
    const e = Math.min(N, k + B);
    const g1 = dbGain(curveAt(c, (from + e) / sr));
    for (const d of ch) for (let j = k; j < e; j++) d[j] *= g0 + (g1 - g0) * ((j - k) / (e - k));
    g0 = g1;
  }
}

/** the curve sampled every `step` seconds over [t0, t1] (linear gain: a player's gain automation) */
export function curveGains(c: WavePoint[], t0: number, t1: number, step = 0.005): Float32Array {
  const n = Math.max(2, Math.ceil((t1 - t0) / step) + 1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dbGain(curveAt(c, t0 + ((t1 - t0) * i) / (n - 1)));
  return out;
}

/** the loudest sample in [a, b) (dBFS; -Infinity for silence) */
export function peakDb(ch: Float32Array[], sr: number, a: number, b: number): number {
  const i0 = Math.max(0, Math.floor(a * sr)), i1 = Math.min(ch[0]?.length ?? 0, Math.ceil(b * sr));
  let m = 0;
  for (const d of ch) for (let i = i0; i < i1; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
  return m > 0 ? 20 * Math.log10(m) : -Infinity;
}

/** the nearest place to t (within `win` s) where the sound crosses zero, else t */
export function nearestZero(ch: Float32Array[], sr: number, t: number, win = 0.005): number {
  const n = ch[0]?.length ?? 0;
  const at = (i: number) => { let v = 0; for (const d of ch) v += d[i]; return v; };
  const i0 = Math.round(t * sr), W = Math.round(win * sr);
  for (let k = 0; k <= W; k++) {
    for (const i of k ? [i0 - k, i0 + k] : [i0]) {
      if (i <= 0 || i >= n) continue;
      const a = at(i - 1), b = at(i);
      if (a === 0 || b === 0 || (a < 0) !== (b < 0)) return (Math.abs(a) < Math.abs(b) ? i - 1 : i) / sr;
    }
  }
  return t;
}

// ---- peaks for drawing ------------------------------------------------------------------------------------------

/** min/max pairs per bucket of `spp` samples, per channel; finest first */
export interface ChanPeaks { sr: number; n: number; levels: { spp: number; ch: Float32Array[] }[] }

export function chanPeaks(ch: Float32Array[], sr: number, base = 16): ChanPeaks {
  const n = ch[0]?.length ?? 0;
  const nb = Math.ceil(n / base);
  const first = ch.map((d) => {
    const o = new Float32Array(nb * 2);
    for (let b = 0; b < nb; b++) {
      let lo = 1, hi = -1;
      const e = Math.min(n, (b + 1) * base);
      for (let i = b * base; i < e; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      o[b * 2] = lo > hi ? 0 : lo; o[b * 2 + 1] = lo > hi ? 0 : hi;
    }
    return o;
  });
  const levels = [{ spp: base, ch: first }];
  while (levels[levels.length - 1].ch[0].length / 2 > 512) {
    const prev = levels[levels.length - 1];
    levels.push({
      spp: prev.spp * 4,
      ch: prev.ch.map((d) => {
        const m = Math.ceil(d.length / 2 / 4), o = new Float32Array(m * 2);
        for (let i = 0; i < m; i++) {
          let lo = 1, hi = -1;
          for (let j = i * 4; j < Math.min(d.length / 2, i * 4 + 4); j++) { lo = Math.min(lo, d[j * 2]); hi = Math.max(hi, d[j * 2 + 1]); }
          o[i * 2] = lo; o[i * 2 + 1] = hi;
        }
        return o;
      }),
    });
  }
  return { sr, n, levels };
}

// ---- what is timed on the song, through an edit of it -------------------------------------------------------------
// When the song's edit is baked, what the project times on the song (tempo map, markers, cues, timed lyrics) follows the
// audio: each stretch of the original that the edit still plays moves to where it plays now; what was cut goes.

/** the stretches of `src` the edit plays forwards: source [a, b) now at a + d */
export function stretchesOf(e: Pick<WaveEdit, 'pieces'>, src: string): { a: number; b: number; d: number }[] {
  const out: { a: number; b: number; d: number }[] = [];
  let t = 0;
  for (const p of e.pieces) {
    if (p.src === src && !p.reverse) out.push({ a: p.offset, b: p.offset + p.dur, d: t - p.offset });
    t += p.dur;
  }
  return out;
}

/** where a moment of the original plays in the edit (the first place, when it plays twice), or null when cut */
export function mapTime(st: { a: number; b: number; d: number }[], t: number): number | null {
  for (const s of st) if (t >= s.a - 1e-6 && t <= s.b + 1e-6) return r9(t + s.d);
  return null;
}

/**
 * A tempo map through the edit: each section cut into the stretches that are still played, moved with them (its beat
 * grid moves along, so the beats stay on the music); pieces of one section that still meet on its grid join again;
 * gaps (silence or audio from elsewhere) are covered by the section before them, and the map ends at `len`.
 */
export function mapSections<T extends { start: number; end: number; beatOffset: number; bpm: number; beatsPerBar: number }>(secs: T[], st: { a: number; b: number; d: number }[], len: number): T[] {
  const parts: (T & { _i: number })[] = [];
  for (const s of st) secs.forEach((sec, i) => {
    const lo = Math.max(sec.start, s.a), hi = Math.min(sec.end, s.b);
    if (hi - lo > 1e-3) parts.push({ ...sec, start: r9(lo + s.d), end: r9(hi + s.d), beatOffset: r9(sec.beatOffset + s.d), _i: i });
  });
  parts.sort((x, y) => x.start - y.start);
  const out: (T & { _i: number })[] = [];
  for (const p of parts) {
    const l = out[out.length - 1];
    const bar = (60 / (p.bpm || 120)) * (p.beatsPerBar || 4);
    const ph = (((p.beatOffset - (l?.beatOffset ?? 0)) % bar) + bar) % bar;
    if (l && l._i === p._i && Math.abs(p.start - l.end) < 1e-3 && Math.min(ph, bar - ph) < 1e-3) { l.end = p.end; continue; }
    if (l && p.start > l.end) l.end = p.start;
    out.push(p);
  }
  if (out.length) { out[0].start = Math.min(out[0].start, 0); out[out.length - 1].end = Math.max(out[out.length - 1].end, len); }
  return out.map(({ _i, ...x }) => x as unknown as T);
}

// ---- text (for AI tools) ----------------------------------------------------------------------------------------

const t3 = (x: number) => x.toFixed(3);
export function describeEdit(e: WaveEdit): string {
  const name = (s: string) => (s ? s.split('/').pop()! : 'silence');
  const lines = [`edit [${e.id}] "${e.name}" · ${e.of === 'song' ? 'the song' : e.of === 'clip' ? 'a clip\'s sound' : 'a DAW block'} · ${t3(editLength(e))} s · from ${name(e.from.src)} ${t3(e.from.offset)}–${t3(e.from.offset + e.from.dur)} s`];
  const st = pieceStarts(e.pieces);
  lines.push(`pieces (${e.pieces.length}):`);
  e.pieces.forEach((p, i) => lines.push(`  ${t3(st[i])}–${t3(st[i] + p.dur)} ← ${name(p.src)}${p.src ? ` ${t3(p.offset)}–${t3(p.offset + p.dur)}` : ''}${p.gain ? ` · ${p.gain > 0 ? '+' : ''}${p.gain} dB` : ''}${p.reverse ? ' · reversed' : ''}`));
  lines.push(e.curve.length ? `volume curve: ${e.curve.map((p) => `${t3(p.t)} s ${p.db <= FLOOR_DB ? '-∞' : p.db.toFixed(1)} dB${p.bend ? ` (bend ${p.bend.toFixed(2)})` : ''}`).join(', ')}` : 'volume curve: flat 0 dB');
  return lines.join('\n');
}
