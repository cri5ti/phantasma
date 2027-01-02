// Sound on the timeline besides the song: which stretch of which sound file plays when, for the preview and the export
// to mix with the song. Two kinds of clip make sound:
//   video clips with their sound on (Layer.sound) play the video's audio (extracted to a WAV, or a Wave edit / bake of
//     it) from the in-point at the clip's speed (the pitch follows, like tape), looping with the picture;
//   audio clips (kind 'audio', on an audio track) play a sound file the same way, but don't loop unless asked, and
//     their track is a mixer strip: fader, pan and effects, then the master.
// Both are faded with the clip's fades. Video clips that don't render (off, hidden or un-soloed track, another clip
// soloed) are silent, so are time-remapped and frozen ones; an audio track's eye is its mute, and a soloed audio track
// silences the other audio (video sound too). Compositions placed as clips play their clips' sound; a time-remapped one
// plays it along its curve (the pitch follows), silent where the curve holds or runs backwards. Pure.
import { playableFx } from './daw';
import { baseAt, isAnimated, type ParamDef } from './params';
import { isRemapped, remapAt } from './remap';
import { compOffset, compLoops, isAudioClip, isAudioTrack, renderedClips } from './timeline';
import { mixVer } from './stems';
import { soundLen } from './wave';
import type { Comp, DawEffect, Layer, MediaItem, Project, Track } from './types';

/** an audio track as the mixer plays it (the segments of one track go through one strip) */
export interface SoundStrip {
  id: string;
  /** dB */
  volume: number;
  /** -1 … 1 */
  pan: number;
  fx: DawEffect[];
}

/** a clip's level automation: dB added to its level (Layer.sound.gain), keyframeable like any parameter (params.level) */
export const LEVEL_DEF: ParamDef = {
  key: 'level', label: 'Level automation (dB)', type: 'number', default: 0, min: -60, max: 12, step: 0.1, noMod: true,
  hint: 'added to the clip\'s level: keyframe it for swells, ducking and fades of your own shape (a key on the clip\'s time, in dB)',
};
/** samples per second of an automation curve handed to the mixer */
const LEVEL_RATE = 100;

export interface SoundSeg {
  /** the sound file (project-relative, or `wave:<id>`) */
  src: string;
  /** cache key: src plus the version of a Wave edit or of a stem audio's mix */
  key: string;
  /** dB */
  gain: number;
  /** when it plays (s, on the clock asked for) */
  t0: number;
  t1: number;
  /** source second at t0, and source seconds per second */
  at: number;
  rate: number;
  /** the level automation over [t0, t1]: dB (added to `gain`) at `rate` samples per second, the first at t0; absent = steady */
  auto?: { db: number[]; rate: number };
  /** the clip's fade lengths, where they reach into this stretch (else 0) */
  fadeIn: number;
  fadeOut: number;
  /** when the fade in begins and the fade out ends: the clip's own edges, which may lie outside [t0, t1] */
  inAt: number;
  outAt: number;
  /** it carries on from / into the neighbouring stretch of a remapped composition: no de-click there */
  joinIn?: boolean;
  joinOut?: boolean;
  /** second t0 on the clock of the clip's own composition, and that clock's seconds per second: where its effects' and its
   *  track's effects' keyframes are read */
  local: number;
  flow: number;
  /** the clip it comes from (with the composition clips it is inside of: each plays through effects of its own) */
  clip: string;
  /** the clip's own effects, before its track's strip */
  fx?: DawEffect[];
  /** the audio track it plays through (video clips' sound goes straight to the master) */
  strip?: SoundStrip;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const speedOf = (l: Layer) => (l.kind === 'video' || l.kind === 'audio' ? Math.max(0, num(l.params.speed, 1)) : 1);
let ver = new WeakMap<object, string>();
/** a short fingerprint of what a source sounds like now: a Wave edit (its pieces and curve), a stem audio's mix; '' for a plain file */
function editVer(p: Project, src: string): string {
  const w = src.startsWith('wave:') ? p.waves?.find((x) => x && `wave:${x.id}` === src) : null;
  if (!w) return mixVer(p, src);
  let v = ver.get(w);
  if (!v) {
    const s = JSON.stringify([w.pieces, w.curve]);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    v = (h >>> 0).toString(36);
    ver.set(w, v);
  }
  // an edit made of a stem audio's mix changes with the mix
  const mixes = p.stems ? [...new Set(w.pieces.map((x) => mixVer(p, x.src)).filter(Boolean))].join('.') : '';
  return mixes ? `${v}.${mixes}` : v;
}

/** does the clip have its sound on, and can it play it */
export const soundOn = (l: Layer) => (l.kind === 'video' ? !!l.sound?.on : l.kind === 'audio') && !!l.sound?.src && !isRemapped(l) && speedOf(l) > 0;

/** the strip an audio track plays through */
export const stripOf = (t: Track): SoundStrip => ({ id: t.id, volume: num(t.volume, 0), pan: Math.max(-1, Math.min(1, num(t.pan, 0))), fx: playableFx(t.fx) });

/** the clips that can make sound in a composition: the picture clips that render, and the audio clips that are not muted */
function soundClips(c: { tracks: Track[]; layers: Layer[] }): Layer[] {
  const tr = new Map(c.tracks.map((t) => [t.id, t]));
  // a soloed audio track (or audio clip) silences the rest of the sound
  const solo = c.tracks.some((t) => isAudioTrack(t) && t.solo) || c.layers.some((l) => isAudioClip(l) && l.solo);
  const audio = c.layers.filter((l) => {
    const t = tr.get(l.track ?? '');
    return isAudioClip(l) && l.enabled && !t?.hidden && (!solo || (l.solo || !!t?.solo));
  });
  return [...(solo ? [] : renderedClips(c)), ...audio];
}

/**
 * The sound playing in a composition (null: the main one) between `from` and `to` (its own clock), as stretches of
 * sound files. `shift` is added to every time (a comp heard at its audition point: the song's clock).
 */
export function soundSegs(p: Project, media: MediaItem[], compId: string | null, from = 0, to = Infinity, shift = 0): SoundSeg[] {
  const c = compId ? p.comps?.find((x) => x.id === compId) : p;
  if (!c) return [];
  const out: SoundSeg[] = [];
  collect(p, media, c as Project | Comp, from, to, (t) => t + shift, out, 0, new Set(compId ? [compId] : []), '');
  return out.sort((a, b) => a.t0 - b.t0);
}

function collect(p: Project, media: MediaItem[], c: { tracks: Project['tracks']; layers: Layer[] }, from: number, to: number, map: (t: number) => number, out: SoundSeg[], depth: number, seen: Set<string>, inside: string) {
  if (depth > 6) return;
  const tracks = new Map(c.tracks.map((t) => [t.id, t]));
  for (const l of soundClips(c)) {
    const a = Math.max(l.start, from), b = Math.min(l.end, to);
    if (b - a <= 1e-4) continue;
    if (l.kind === 'comp' && l.comp && !seen.has(l.comp)) {
      const inner = p.comps?.find((x) => x.id === l.comp);
      if (!inner) continue;
      if (isRemapped(l)) {
        remapped(p, media, l, inner, a, b, map, out, depth, new Set(seen).add(l.comp), `${inside}${l.id}/`);
        continue;
      }
      // the comp's clock: clip time t shows comp second off + (t - start), repeating when it loops
      const off = compOffset(l), len = inner.duration;
      const next = new Set(seen).add(l.comp);
      for (let k = 0, base = l.start; base < b; k++) {
        const span = (k === 0 ? len - off : len);
        if (span <= 1e-3) break;
        const c0 = k === 0 ? off : 0;
        const lo = Math.max(a, base), hi = Math.min(b, base + span);
        if (hi > lo) collect(p, media, inner, c0 + (lo - base), c0 + (hi - base), (t) => map(base + (t - c0)), out, depth + 1, next, `${inside}${l.id}/`);
        base += span;
        if (!compLoops(l)) break;
      }
      continue;
    }
    if (!soundOn(l)) continue;
    const s = l.sound!;
    const rate = speedOf(l), off = Math.max(0, num(l.params.offset, 0));
    const item = media.find((m) => m.id === l.media);
    const own = l.kind === 'audio' ? soundLen(p, l) : item?.duration ?? 0;
    const len = own > 0 ? own : Infinity;
    const loops = l.kind === 'audio' ? l.params.loop === true : l.params.loop !== false;
    const track = l.kind === 'audio' ? tracks.get(l.track ?? '') : undefined;
    const strip = track ? { ...stripOf(track), id: `${inside}${track.id}` } : undefined;
    const v = editVer(p, s.src);
    const key = v ? `${s.src}@${v}` : s.src;
    const gain = num(s.gain, 0);
    const clipFx = playableFx(s.fx).filter((f) => f.on);
    const fx = clipFx.length ? clipFx : undefined;
    const fi = Math.max(0, num(l.fadeIn, 0)), fo = Math.max(0, num(l.fadeOut, 0));
    // the clip's stretches of source: from the in-point to the end of the source, then again from the in-point
    for (let k = 0, base = l.start; base < b; k++) {
      const span = (len - off) / rate;
      if (!(span > 1e-3)) break;
      const lo = Math.max(a, base), hi = Math.min(b, base + span);
      if (hi > lo) {
        const t0 = map(lo), t1 = map(hi);
        const lv = levelOf(l, lo, hi);
        out.push({
          src: s.src, key, gain: gain + lv.steady, auto: lv.auto, t0, t1, at: off + (lo - base) * rate, rate, local: lo, flow: (hi - lo) / (t1 - t0), clip: `${inside}${l.id}`, strip, fx,
          fadeIn: lo < l.start + fi - 1e-6 ? fi : 0,
          fadeOut: hi > l.end - fo + 1e-6 ? fo : 0,
          inAt: map(l.start), outAt: map(l.end),
        });
      }
      base += span;
      if (!loops || !Number.isFinite(span)) break;
    }
  }
}

/** how far (s of the composition) a straight stretch may stray from the remap curve, and how finely it is looked at */
const WARP_TOL = 0.01, WARP_STEP = 0.05;

/** [a, b] of a remapped clip cut into stretches that play at a steady rate: composition second s0 at a to s1 at b */
function straights(l: Layer, a: number, b: number): { a: number; b: number; s0: number; s1: number }[] {
  const raw = l.params.time;
  const keys = isAnimated(raw) ? (raw.$k ?? []).map((k) => l.start + k.t).filter((t) => t > a && t < b) : [];
  const stops = [a, ...keys.sort((x, y) => x - y), b];
  const out: { a: number; b: number; s0: number; s1: number }[] = [];
  for (let i = 1; i < stops.length; i++) {
    const n = Math.max(1, Math.ceil((stops[i] - stops[i - 1]) / WARP_STEP));
    const t = Array.from({ length: n + 1 }, (_, j) => stops[i - 1] + ((stops[i] - stops[i - 1]) * j) / n);
    // a hold key jumps at the stretch's end: look just before it
    const x = t.map((v, j) => remapAt(l, j === n ? v - 1e-6 : v));
    for (let from = 0, to = 1; from < n; from = to, to = from + 1) {
      const fits = (end: number) => {
        for (let j = from + 1; j < end; j++) if (Math.abs(x[from] + ((x[end] - x[from]) * (t[j] - t[from])) / (t[end] - t[from]) - x[j]) > WARP_TOL) return false;
        return true;
      };
      while (to < n && fits(to + 1)) to++;
      out.push({ a: t[from], b: t[to], s0: x[from], s1: x[to] });
    }
  }
  return out;
}

/** the sound of a time-remapped composition clip over [a, b]: the composition's own, laid along the curve */
function remapped(p: Project, media: MediaItem[], l: Layer, inner: Comp, a: number, b: number, map: (t: number) => number, out: SoundSeg[], depth: number, seen: Set<string>, inside: string) {
  const len = inner.duration, off = compOffset(l);
  const span = len - off, loops = compLoops(l) && span > 1e-3;
  const first = out.length;
  for (const w of straights(l, a, b)) {
    const k = (w.s1 - w.s0) / (w.b - w.a);
    if (!(k > 0.01)) continue;
    const at = (s: number) => w.a + (s - w.s0) / k;
    // the composition seconds it passes over, one pass of the loop at a time (past the end of a plain one: nothing)
    for (let s = Math.max(0, w.s0); s < w.s1 - 1e-6;) {
      const pass = loops && s >= len - 1e-6 ? Math.floor((s - off + 1e-6) / span) : 0;
      const shift = pass * span;
      const end = Math.min(w.s1, len + shift);
      if (!(end - s > 1e-6)) break;
      const got: SoundSeg[] = [];
      collect(p, media, inner, s - shift, end - shift, (t) => t, got, depth + 1, seen, inside);
      for (const g of got) {
        const t0 = map(at(g.t0 + shift)), t1 = map(at(g.t1 + shift));
        if (t1 - t0 <= 1e-4) continue;
        // inner seconds per second of the clock asked for
        const speed = (g.t1 - g.t0) / (t1 - t0);
        out.push({
          ...g, t0, t1, rate: g.rate * speed, flow: g.flow * speed, fadeIn: g.fadeIn / speed, fadeOut: g.fadeOut / speed,
          // the fades are straight in the composition's seconds, so in each stretch they stay straight at its own rate
          inAt: t0 + (g.inAt - g.t0) / speed, outAt: t1 + (g.outAt - g.t1) / speed,
          auto: g.auto && { db: g.auto.db, rate: g.auto.rate * speed },
        });
      }
      s = end;
    }
  }
  join(out, first);
}

/** mark (and, at the same rate, merge) the stretches that carry straight on from one another */
function join(out: SoundSeg[], first: number) {
  const mine = out.splice(first).sort((x, y) => x.t0 - y.t0);
  const last = new Map<string, SoundSeg>();
  for (const s of mine) {
    const q = last.get(s.clip);
    const carries = q && Math.abs(q.t1 - s.t0) < 1e-4 && Math.abs(q.at + (q.t1 - q.t0) * q.rate - s.at) < 0.05 && Math.abs(q.local + (q.t1 - q.t0) * q.flow - s.local) < 0.05;
    if (q && carries) {
      if (!q.auto && !s.auto && q.gain === s.gain && Math.abs(q.rate - s.rate) < 1e-3) {
        q.t1 = s.t1;
        if (s.fadeIn && !q.fadeIn) { q.fadeIn = s.fadeIn; q.inAt = s.inAt; }
        if (s.fadeOut) { q.fadeOut = s.fadeOut; q.outAt = s.outAt; }
        continue;
      }
      q.joinOut = true;
      s.joinIn = true;
    }
    last.set(s.clip, s);
    out.push(s);
  }
}

/** the clip's level automation for [lo, hi] (its container's clock): a steady dB (no keys), or the curve sampled */
function levelOf(l: Layer, lo: number, hi: number): { steady: number; auto?: SoundSeg['auto'] } {
  const raw = l.params?.level;
  const keys = isAnimated(raw) ? raw.$k?.length ?? 0 : 0;
  const at = (t: number) => { const v = Number(baseAt(raw, t, 0)); return Number.isFinite(v) ? v : 0; };
  if (keys < 2) return { steady: at(lo) };
  const n = Math.min(60000, Math.max(2, Math.ceil((hi - lo) * LEVEL_RATE) + 1));
  const rate = (n - 1) / (hi - lo);
  return { steady: 0, auto: { db: Array.from({ length: n }, (_, i) => +at(lo + i / rate).toFixed(3)), rate } };
}

/**
 * The keyframes' clock over the stretches of one chain of effects: which second of its composition is on when. Between
 * two stretches it runs on (a tail rings through the keys that follow), and after the last one without end.
 */
export function fxSpans(segs: SoundSeg[]): { t0: number; t1: number; local: number; flow: number }[] {
  const out: { t0: number; t1: number; local: number; flow: number }[] = [];
  for (const s of [...segs].sort((a, b) => a.t0 - b.t0)) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.flow - s.flow) < 1e-3 && Math.abs(q.local + (s.t0 - q.t0) * q.flow - s.local) < 1e-3) continue;
    if (q) { if (s.t0 - q.t0 < 1e-3) continue; q.t1 = s.t0; }
    out.push({ t0: s.t0, t1: Infinity, local: s.local, flow: s.flow });
  }
  return out;
}

/** a fingerprint of what the segments play (to notice a change while playing) */
export const segsKey = (segs: SoundSeg[]) => segs.map((s) => `${s.key}|${s.gain}|${s.t0.toFixed(4)}|${s.t1.toFixed(4)}|${s.at.toFixed(4)}|${s.rate}|${s.fadeIn}|${s.fadeOut}|${s.inAt.toFixed(4)}|${s.outAt.toFixed(4)}|${+!!s.joinIn}${+!!s.joinOut}|${s.local.toFixed(4)}|${s.flow.toFixed(4)}${s.auto ? `|a${s.auto.db.length}:${s.auto.db.reduce((h, v, i) => h + v * (1 + (i % 7)), 0).toFixed(2)}` : ''}${s.fx ? `|${JSON.stringify(s.fx)}` : ''}${s.strip ? `|${JSON.stringify(s.strip)}` : ''}`).join(';');

/** for tests: forget the Wave-edit fingerprints */
export const _resetVer = () => { ver = new WeakMap(); };
