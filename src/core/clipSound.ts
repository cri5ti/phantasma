// Sound on the timeline besides the song: which stretch of which sound file plays when, for the preview and the export
// to mix with the song. Two kinds of clip make sound:
//   video clips with their sound on (Layer.sound) play the video's audio (extracted to a WAV, or a Wave edit / bake of
//     it) from the in-point at the clip's speed (the pitch follows, like tape), looping with the picture;
//   audio clips (kind 'audio', on an audio track) play a sound file the same way, but don't loop unless asked, and
//     their track is a mixer strip: fader, pan and effects, then the master.
// Both are faded with the clip's fades. Video clips that don't render (off, hidden or un-soloed track, another clip
// soloed) are silent, so are time-remapped and frozen ones; an audio track's eye is its mute, and a soloed audio track
// silences the other audio (video sound too). Compositions placed as clips play their clips' sound. Pure.
import { baseAt, isAnimated, type ParamDef } from './params';
import { isRemapped } from './remap';
import { compOffset, compLoops, isAudioClip, isAudioTrack, renderedClips } from './timeline';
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
  /** cache key: src plus the version of a Wave edit */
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
  /** fade lengths at its start / end (0 where it doesn't touch the clip's own edges) */
  fadeIn: number;
  fadeOut: number;
  /** the clip it comes from */
  clip: string;
  /** the audio track it plays through (video clips' sound goes straight to the master) */
  strip?: SoundStrip;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const speedOf = (l: Layer) => (l.kind === 'video' || l.kind === 'audio' ? Math.max(0, num(l.params.speed, 1)) : 1);
let ver = new WeakMap<object, string>();
/** a short fingerprint of a Wave edit (its pieces and curve) */
function editVer(p: Project, src: string): string {
  const w = src.startsWith('wave:') ? p.waves?.find((x) => x && `wave:${x.id}` === src) : null;
  if (!w) return '';
  let v = ver.get(w);
  if (!v) {
    const s = JSON.stringify([w.pieces, w.curve]);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    v = (h >>> 0).toString(36);
    ver.set(w, v);
  }
  return v;
}

/** does the clip have its sound on, and can it play it */
export const soundOn = (l: Layer) => (l.kind === 'video' ? !!l.sound?.on : l.kind === 'audio') && !!l.sound?.src && !isRemapped(l) && speedOf(l) > 0;

/** the strip an audio track plays through */
export const stripOf = (t: Track): SoundStrip => ({ id: t.id, volume: num(t.volume, 0), pan: Math.max(-1, Math.min(1, num(t.pan, 0))), fx: t.fx ?? [] });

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
  collect(p, media, c as Project | Comp, from, to, (t) => t + shift, out, 0, new Set(compId ? [compId] : []));
  return out.sort((a, b) => a.t0 - b.t0);
}

function collect(p: Project, media: MediaItem[], c: { tracks: Project['tracks']; layers: Layer[] }, from: number, to: number, map: (t: number) => number, out: SoundSeg[], depth: number, seen: Set<string>) {
  if (depth > 6) return;
  const tracks = new Map(c.tracks.map((t) => [t.id, t]));
  for (const l of soundClips(c)) {
    const a = Math.max(l.start, from), b = Math.min(l.end, to);
    if (b - a <= 1e-4) continue;
    if (l.kind === 'comp' && l.comp && !seen.has(l.comp) && !isRemapped(l)) {
      const inner = p.comps?.find((x) => x.id === l.comp);
      if (!inner) continue;
      // the comp's clock: clip time t shows comp second off + (t - start), repeating when it loops
      const off = compOffset(l), len = inner.duration;
      const next = new Set(seen).add(l.comp);
      for (let k = 0, base = l.start; base < b; k++) {
        const span = (k === 0 ? len - off : len);
        if (span <= 1e-3) break;
        const c0 = k === 0 ? off : 0;
        const lo = Math.max(a, base), hi = Math.min(b, base + span);
        if (hi > lo) collect(p, media, inner, c0 + (lo - base), c0 + (hi - base), (t) => map(base + (t - c0)), out, depth + 1, next);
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
    const strip = track ? stripOf(track) : undefined;
    const key = `${s.src}${editVer(p, s.src) ? `@${editVer(p, s.src)}` : ''}`;
    const gain = num(s.gain, 0);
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
          src: s.src, key, gain: gain + lv.steady, auto: lv.auto, t0, t1, at: off + (lo - base) * rate, rate, clip: l.id, strip,
          fadeIn: Math.abs(lo - l.start) < 1e-6 ? Math.min(fi, hi - lo) : 0,
          fadeOut: Math.abs(hi - l.end) < 1e-6 ? Math.min(fo, hi - lo) : 0,
        });
      }
      base += span;
      if (!loops || !Number.isFinite(span)) break;
    }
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

/** a fingerprint of what the segments play (to notice a change while playing) */
export const segsKey = (segs: SoundSeg[]) => segs.map((s) => `${s.key}|${s.gain}|${s.t0.toFixed(4)}|${s.t1.toFixed(4)}|${s.at.toFixed(4)}|${s.rate}|${s.fadeIn}|${s.fadeOut}${s.auto ? `|a${s.auto.db.length}:${s.auto.db.reduce((h, v, i) => h + v * (1 + (i % 7)), 0).toFixed(2)}` : ''}${s.strip ? `|${JSON.stringify(s.strip)}` : ''}`).join(';');

/** for tests: forget the Wave-edit fingerprints */
export const _resetVer = () => { ver = new WeakMap(); };
