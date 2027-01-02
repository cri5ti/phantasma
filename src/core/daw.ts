// DAW stage, pure logic: stem import (names, colours), silence → blocks, tempo estimate from a stem, block edits
// (split / carve / slice), the tempo grid and snapping, effect defaults. No DOM / Web Audio here — the editor's
// engine (src/editor/daw/engine.ts) plays what this describes. Only type imports, so node can run it directly.
import type { BeatInfo } from './tempo';
import type { DawBlock, DawEffect, DawFxType, DawSession, DawTrack, EqBand, Project, TempoSection, WaveEdit } from './types';

// ---- the DAW as the video's song ------------------------------------------------------------------------
// With `daw.toVideo` on, the video stages play the DAW mix (bounced by the editor to _phantasma/daw/mix.wav)
// and read audio features from the analysis next to it; the song file and its analysis are left alone.

export const DAW_DIR = '_phantasma/daw';
export const MIX_FILE = `${DAW_DIR}/mix.wav`;
/** a project tempo map made from the DAW grid (kept in step with it) carries this label */
export const DAW_GRID_LABEL = 'DAW grid';

export const feedsVideo = (p: Pick<Project, 'daw' | 'settings'>) => !!p.daw?.toVideo && p.daw.tracks.length > 0 && p.settings?.['audio.mainSong'] !== false;
/** the audio the video uses (project-relative), '' for none */
export const songFile = (p: Pick<Project, 'daw' | 'audio' | 'settings'>) => (feedsVideo(p) ? MIX_FILE : p.audio);
/** where its analysis lives */
export const analysisDir = (p: Pick<Project, 'daw' | 'settings'>) => (feedsVideo(p) ? DAW_DIR : '_phantasma');
export const isDawTempo = (t: TempoSection[]) => t.length === 1 && t[0].label === DAW_GRID_LABEL;

/** fingerprint of everything that changes the mix's sound (names / colours don't); `waves`: the project's Wave edits
 *  (blocks that play one sound like it) */
export function mixHash(s: DawSession, sections: TempoSection[], waves?: WaveEdit[]): string {
  const used = new Set(s.tracks.flatMap((t) => t.blocks.map((b) => b.src)));
  const heard = (waves ?? []).filter((w) => used.has(`wave:${w.id}`)).map((w) => [w.id, w.pieces, w.curve]);
  // (no edit heard: the same key as before edits existed, so mixes on disk stay current)
  const key = JSON.stringify([s.master, s.bpm, s.offset, s.beatsPerBar, s.songTempo, sections.map((x) => [x.start, x.bpm, x.beatOffset]),
    s.tracks.map((t) => [t.src, t.volume, t.pan, !!t.mute, !!t.solo, t.fx, t.blocks]), ...(heard.length ? [heard] : [])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

// ---- stems ----------------------------------------------------------------------------------------------

export const DAW_COLORS = ['#ff5c8a', '#ff8fb1', '#ffb547', '#a974ff', '#4dabff', '#ffd84d', '#3ddc97', '#36d6e7', '#ff8a3d', '#7ee06a', '#e070ff', '#9aa3b8'];

/** "0 Lead Vocals.wav" → "Lead Vocals" */
export function stemName(file: string): string {
  const base = file.split('/').pop()!.replace(/\.[^.]+$/, '');
  return base.replace(/^\s*\d+\s*[-_.]?\s*/, '').trim() || base;
}

const KEYWORDS: [RegExp, string][] = [
  [/back|bgv|choir|harmon/i, '#ff8fb1'],
  [/vox|vocal|voice|lead|sing/i, '#ff5c8a'],
  [/perc|shaker|conga|tamb/i, '#ffd84d'],
  [/drum|kick|snare|hat|beat/i, '#ffb547'],
  [/bass|sub|808/i, '#a974ff'],
  [/key|piano|organ|rhodes/i, '#4dabff'],
  [/string|violin|cello|orch/i, '#3ddc97'],
  [/synth|pad|lead syn|arp/i, '#36d6e7'],
  [/brass|horn|trumpet|sax/i, '#ff8a3d'],
  [/guitar|gtr/i, '#7ee06a'],
  [/fx|other|sfx|noise/i, '#9aa3b8'],
];
export const stemColor = (name: string, i: number) => KEYWORDS.find(([re]) => re.test(name))?.[1] ?? DAW_COLORS[i % DAW_COLORS.length];

/** natural sort: "2 Drums" before "10 Brass" */
export const naturalSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** a new session (the editor passes Settings → Stages → DAW's tempo and beats per bar) */
export function newSession(bpm: number, offset: number, beatsPerBar: number, toVideo = false): DawSession {
  return { bpm, offset, beatsPerBar, songTempo: true, master: 0, tracks: [], toVideo };
}

/** `src` '' = an empty track (no stem of its own): blocks pasted or moved onto it carry their own source */
export function newTrack(id: string, src: string, i: number, label?: string): DawTrack {
  const name = label ?? stemName(src);
  return { id, name, color: stemColor(name, i), src, volume: 0, pan: 0, fx: [], blocks: [] };
}

// ---- analysis -------------------------------------------------------------------------------------------

/** RMS per hop (linear, 0..1) — computed by the engine while it builds the peaks */
export interface Envelope { hop: number; rms: Float32Array }

export interface DetectOpts {
  /** dBFS below which a window counts as silent */
  threshold: number;
  /** silences shorter than this don't split a block (s) */
  minGap: number;
  /** sounding runs shorter than this are dropped (s) */
  minLen: number;
  /** kept before the first loud window / after the last (s) */
  pre: number;
  post: number;
}
export const DETECT_DEFAULTS: DetectOpts = { threshold: -50, minGap: 1, minLen: 0.12, pre: 0.03, post: 0.25 };

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));

/** The sounding regions of a stem (where blocks go). */
export function detectRegions(env: Envelope, duration: number, o: DetectOpts = DETECT_DEFAULTS): { start: number; end: number }[] {
  const { rms, hop } = env;
  const runs: [number, number][] = [];
  let a = -1;
  for (let i = 0; i <= rms.length; i++) {
    const on = i < rms.length && db(rms[i]) > o.threshold;
    if (on && a < 0) a = i;
    if (!on && a >= 0) { runs.push([a * hop, i * hop]); a = -1; }
  }
  const merged: [number, number][] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < o.minGap) last[1] = r[1];
    else merged.push([...r]);
  }
  const out: { start: number; end: number }[] = [];
  for (const [s, e] of merged) {
    if (e - s < o.minLen) continue;
    const start = Math.max(0, s - o.pre), end = Math.min(duration, e + o.post);
    const last = out[out.length - 1];
    if (last && start <= last.end) last.end = end;
    else out.push({ start, end });
  }
  return out.map((r) => ({ start: r3(r.start), end: r3(r.end) }));
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Tempo + bar-1 downbeat from an energy envelope (best: the drums stem). Onset strength = rise in dB per hop;
 * comb-filtered autocorrelation over 60–200 bpm (fractional periods, so 0.05 bpm steps resolve), weighted toward
 * ~115 bpm to settle octave errors; then the beat phase that lines up with the most onsets, and of its 4 bar
 * positions the strongest as the downbeat. `range`: scan only min…max bpm instead (weighted toward its middle).
 */
export function estimateTempo(env: Envelope, beatsPerBar = 4, range?: { min: number; max: number }): { bpm: number; offset: number; confidence: number } | null {
  const { rms, hop } = env;
  const n = rms.length;
  if (n * hop < 8) return null;
  const lo = range && range.min > 0 && range.max > range.min ? range.min : 60;
  const hi = range && range.min > 0 && range.max > range.min ? range.max : 200;
  const mid = lo === 60 && hi === 200 ? 115 : Math.sqrt(lo * hi);
  const on = new Float32Array(n);
  let prev = db(rms[0]);
  for (let i = 1; i < n; i++) {
    const d = Math.max(-80, db(rms[i]));
    on[i] = Math.max(0, d - prev);
    prev = d;
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += on[i];
  mean /= n;
  for (let i = 0; i < n; i++) on[i] -= mean;
  const maxLag = Math.ceil((60 / lo / hop) * 4) + 2;
  const ac = new Float32Array(maxLag);
  for (let l = 0; l < maxLag; l++) {
    let s = 0;
    for (let i = 0; i + l < n; i++) s += on[i] * on[i + l];
    ac[l] = s / (n - l);
  }
  const at = (arr: Float32Array, x: number) => {
    const i = Math.floor(x), f = x - i;
    return i + 1 < arr.length && i >= 0 ? arr[i] * (1 - f) + arr[i + 1] * f : 0;
  };
  let best = 0, bestScore = -Infinity;
  const score = (bpm: number) => {
    const P = 60 / bpm / hop;
    let s = 0;
    for (let k = 1; k <= 4; k++) s += at(ac, k * P) / k;
    const oct = Math.log2(bpm / mid);
    return s * Math.exp(-0.5 * (oct / 0.9) ** 2);
  };
  for (let bpm = lo; bpm <= hi; bpm += 0.05) {
    const s = score(bpm);
    if (s > bestScore) { bestScore = s; best = bpm; }
  }
  if (!(bestScore > 0)) return null;
  // produced songs mostly sit on whole bpm values
  const whole = Math.round(best);
  if (Math.abs(best - whole) <= 0.3 && score(whole) >= bestScore * 0.9) best = whole;
  else best = Math.round(best * 20) / 20;
  const P = 60 / best / hop;
  // beat phase
  const pos = (arr: Float32Array, x: number) => Math.max(0, at(arr, x));
  let ph = 0, phScore = -Infinity;
  for (let p = 0; p < P; p += 0.25) {
    let s = 0;
    for (let x = p; x < n; x += P) s += pos(on, x);
    if (s > phScore) { phScore = s; ph = p; }
  }
  // downbeat: the strongest of the bar positions
  let db0 = 0, dbScore = -Infinity;
  for (let j = 0; j < beatsPerBar; j++) {
    let s = 0;
    for (let x = ph + j * P; x < n; x += P * beatsPerBar) s += pos(on, x) + 0.5 * pos(on, x - 1) + 0.5 * pos(on, x + 1);
    if (s > dbScore) { dbScore = s; db0 = j; }
  }
  const bar = (60 / best) * beatsPerBar;
  let offset = (ph + db0 * P) * hop;
  offset = ((offset % bar) + bar) % bar;
  // confidence: how far the comb peak stands above the average candidate
  let avg = 0, cnt = 0;
  for (let bpm = lo; bpm <= hi; bpm += 1) { avg += Math.max(0, score(bpm)); cnt++; }
  return { bpm: best, offset: r3(offset), confidence: Math.min(1, bestScore / (avg / cnt + 1e-9) / 6) };
}

// ---- blocks ---------------------------------------------------------------------------------------------

export const MIN_BLOCK = 0.01;
export const blockEnd = (b: DawBlock) => b.start + b.dur;

const clampFades = (b: DawBlock): DawBlock => {
  const fi = Math.min(b.fadeIn ?? 0, b.dur), fo = Math.min(b.fadeOut ?? 0, b.dur - fi);
  return { ...b, fadeIn: fi || undefined, fadeOut: fo || undefined };
};

/** The block cut to [a, b] (timeline), or null if that leaves nothing. Fades stay on the edges they belong to. */
export function trimTo(blk: DawBlock, a: number, b: number, id = blk.id): DawBlock | null {
  const s = Math.max(a, blk.start), e = Math.min(b, blockEnd(blk));
  if (e - s < MIN_BLOCK) return null;
  return clampFades({
    ...blk, id, start: r6(s), offset: r6(blk.offset + (s - blk.start)), dur: r6(e - s),
    fadeIn: s > blk.start + 1e-6 ? undefined : blk.fadeIn,
    fadeOut: e < blockEnd(blk) - 1e-6 ? undefined : blk.fadeOut,
  });
}
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Split at t: [left, right], or null when t isn't inside. */
export function splitBlock(b: DawBlock, t: number, newId: string): [DawBlock, DawBlock] | null {
  if (t <= b.start + MIN_BLOCK || t >= blockEnd(b) - MIN_BLOCK) return null;
  return [trimTo(b, b.start, t)!, trimTo(b, t, blockEnd(b), newId)!];
}

/**
 * Join blocks of one track into a single block spanning from the first start to the last end (the opposite of a
 * split): the pauses between them stay, now as part of the block. That only keeps the sound when every piece comes
 * from the same stretch of one source (same timeline-to-source mapping) with the same gain / mute, so otherwise this
 * returns why not. Fade-in comes from the first block, fade-out from the last.
 */
export function joinBlocks(blocks: DawBlock[], id?: string): { block: DawBlock } | { error: string } {
  const bs = [...blocks].sort((x, y) => x.start - y.start);
  if (bs.length < 2) return { error: 'select two or more blocks' };
  const a = bs[0], z = bs[bs.length - 1];
  for (const b of bs) {
    if (b.src !== a.src) return { error: 'the blocks come from different files' };
    if (Math.abs(b.start - b.offset - (a.start - a.offset)) > 0.005) return { error: 'the blocks were moved apart from their source — the pauses would play different audio' };
    if (Math.abs((b.gain ?? 0) - (a.gain ?? 0)) > 0.01 || !!b.mute !== !!a.mute) return { error: 'the blocks differ in gain or mute' };
  }
  return { block: clampFades({ ...a, id: id ?? a.id, dur: r6(blockEnd(z) - a.start), fadeIn: a.fadeIn, fadeOut: z.fadeOut }) };
}

/** Remove [a, b) from a track's blocks (blocks across it are trimmed or split in two). */
export function carve(blocks: DawBlock[], a: number, b: number, newId: () => string, keep?: Set<string>): DawBlock[] {
  const out: DawBlock[] = [];
  for (const blk of blocks) {
    if (keep?.has(blk.id) || blockEnd(blk) <= a + 1e-9 || blk.start >= b - 1e-9) { out.push(blk); continue; }
    const left = trimTo(blk, blk.start, a);
    const right = trimTo(blk, b, blockEnd(blk), left ? newId() : blk.id);
    if (left) out.push(left);
    if (right) out.push(right);
  }
  return out.sort((x, y) => x.start - y.start);
}

/**
 * Sweep (ripple) one track at `at`: dt > 0 inserts dt of silence (blocks across `at` split, everything after moves
 * right); dt < 0 removes the time [at + dt, at) and pulls everything after it left.
 */
export function shiftTime(blocks: DawBlock[], at: number, dt: number, newId: () => string): DawBlock[] {
  if (Math.abs(dt) < 1e-6) return blocks;
  let out: DawBlock[];
  if (dt > 0) {
    out = blocks.flatMap((b) => splitBlock(b, at, newId()) ?? [b]);
  } else {
    out = carve(blocks, at + dt, at, newId);
  }
  return out.map((b) => (b.start >= at - 1e-6 ? { ...b, start: r6(Math.max(0, b.start + dt)) } : b)).sort((x, y) => x.start - y.start);
}

/** The parts of the blocks inside [a, b) (copies, fresh ids). */
export function sliceRange(blocks: DawBlock[], a: number, b: number, newId: () => string): DawBlock[] {
  return blocks.map((blk) => trimTo(blk, a, b, newId())).filter((x): x is DawBlock => !!x);
}

/** Everything a set of blocks covers on one track, as merged [start, end] spans (for carving under a drop). */
export function spans(blocks: DawBlock[]): [number, number][] {
  const s = blocks.map((b) => [b.start, blockEnd(b)] as [number, number]).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const r of s) {
    const l = out[out.length - 1];
    if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

// ---- grid -----------------------------------------------------------------------------------------------

export interface TempoLike {
  beatsBetween(from: number, to: number): { t: number; bar: boolean }[];
  at(t: number): BeatInfo;
}

/** grid step in beats (4 = a bar in 4/4); 0 = off. "1/4" = one beat. */
export const GRID_STEPS: { id: string; label: string; beats: number }[] = [
  { id: 'off', label: 'Off', beats: 0 },
  { id: 'bar', label: 'Bar', beats: -1 },
  { id: '1/2', label: '1/2', beats: 2 },
  { id: '1/4', label: '1/4', beats: 1 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/16', label: '1/16', beats: 0.25 },
  { id: '1/32', label: '1/32', beats: 0.125 },
];

/** the sections the DAW grid runs on: the song's tempo map, or the session's own bpm */
export function dawSections(s: DawSession, songTempo: TempoSection[], duration: number): TempoSection[] {
  if (s.songTempo !== false && songTempo.length && !isDawTempo(songTempo)) return songTempo;
  return [{ start: -1e4, end: Math.max(duration, 1) + 1e4, bpm: s.bpm, beatOffset: s.offset, beatsPerBar: s.beatsPerBar, label: 'grid' }];
}

export interface GridLine { t: number; level: 0 | 1 | 2; bar: number }

/**
 * Grid lines in [from, to] every `step` beats (step -1 = every bar; `bars` > 1 = every n bars — zoomed far out).
 * level 0 = bar line, 1 = beat, 2 = subdivision.
 */
export function gridLines(tempo: TempoLike, from: number, to: number, step: number, bars = 1): GridLine[] {
  const beats = tempo.beatsBetween(from - 0.001, to + 0.001);
  const out: GridLine[] = [];
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const info = tempo.at(b.t + 1e-4);
    if (step < 0 || step >= 1) {
      if (step < 0 || step >= (info.section?.beatsPerBar ?? 4)) {
        if (!b.bar) continue;
        if (bars > 1 && ((info.barIndex % bars) + bars) % bars !== 0) continue;
      } else if (info.beatInBar % Math.round(step) !== 0) continue;
      if (b.t >= from && b.t <= to) out.push({ t: b.t, level: b.bar ? 0 : 1, bar: info.barIndex + 1 });
      continue;
    }
    if (b.t >= from && b.t <= to) out.push({ t: b.t, level: b.bar ? 0 : 1, bar: info.barIndex + 1 });
    const next = beats[i + 1]?.t ?? b.t + 60 / info.bpm;
    const k = Math.round(1 / step);
    for (let j = 1; j < k; j++) {
      const t = b.t + ((next - b.t) * j) / k;
      if (t >= from && t <= to) out.push({ t, level: 2, bar: info.barIndex + 1 });
    }
  }
  return out;
}

/** nearest grid line to t (step as in gridLines; 0 = no snapping) */
export function snapTime(tempo: TempoLike, t: number, step: number): number {
  if (!step) return t;
  const spb = 60 / (tempo.at(t).bpm || 120);
  const span = spb * (step < 0 ? 8 : Math.max(2, step * 2));
  const lines = gridLines(tempo, t - span, t + span, step);
  let best = t, d = Infinity;
  for (const l of lines) if (Math.abs(l.t - t) < d) { d = Math.abs(l.t - t); best = l.t; }
  return best;
}

// ---- effects --------------------------------------------------------------------------------------------

export interface FxParamDef {
  key: string; label: string; min: number; max: number; step?: number; unit?: string; log?: boolean; def: number;
  /** a choice, not an amount (never keyframed) */
  choices?: { v: number; label: string }[];
  /** changing it builds a part of the effect again, so it can't move while the sound plays: no keyframes */
  fixed?: boolean;
}

/** delay times as beat fractions (synced to the grid tempo) */
export const DELAY_SYNC = [
  { v: 0, label: 'free' }, { v: 0.25, label: '1/16' }, { v: 0.5, label: '1/8' }, { v: 0.75, label: '1/8.' },
  { v: 1, label: '1/4' }, { v: 1.5, label: '1/4.' }, { v: 2, label: '1/2' }, { v: 1 / 3, label: '1/8t' },
];

export interface FxDef {
  name: string;
  hint: string;
  params: FxParamDef[];
  /** named starting points: each sets every parameter (the ones it leaves out go back to their defaults) */
  presets?: { name: string; params: Record<string, number> }[];
}

export const FX_DEFS: Record<DawFxType, FxDef> = {
  eq: { name: 'EQ', hint: 'parametric: high-pass, shelves, two bells, low-pass — drag the points', params: [{ key: 'out', label: 'Output', min: -24, max: 12, unit: 'dB', def: 0 }] },
  comp: {
    name: 'Compressor', hint: 'evens out the level', params: [
      { key: 'threshold', label: 'Threshold', min: -60, max: 0, unit: 'dB', def: -24 },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.1, unit: ':1', def: 4 },
      { key: 'attack', label: 'Attack', min: 0.001, max: 0.3, step: 0.001, unit: 's', log: true, def: 0.01 },
      { key: 'release', label: 'Release', min: 0.02, max: 1, step: 0.01, unit: 's', log: true, def: 0.2 },
      { key: 'knee', label: 'Knee', min: 0, max: 30, unit: 'dB', def: 6 },
      { key: 'makeup', label: 'Makeup', min: 0, max: 24, unit: 'dB', def: 4 },
    ],
  },
  filter: {
    name: 'Filter', hint: 'resonant low-/high-/band-pass', params: [
      { key: 'mode', label: 'Mode', min: 0, max: 2, step: 1, def: 0, choices: [{ v: 0, label: 'low-pass' }, { v: 1, label: 'high-pass' }, { v: 2, label: 'band-pass' }] },
      { key: 'freq', label: 'Cutoff', min: 20, max: 20000, unit: 'Hz', log: true, def: 2000 },
      { key: 'q', label: 'Resonance', min: 0.1, max: 18, step: 0.1, log: true, def: 1 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, unit: '%', def: 1 },
    ],
  },
  drive: {
    name: 'Saturation', hint: 'soft-clip warmth / distortion', params: [
      { key: 'drive', label: 'Drive', min: 0, max: 36, unit: 'dB', def: 9 },
      { key: 'tone', label: 'Tone', min: 500, max: 20000, unit: 'Hz', log: true, def: 9000 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, unit: '%', def: 0.6 },
      { key: 'out', label: 'Output', min: -24, max: 6, unit: 'dB', def: -3 },
    ],
  },
  delay: {
    name: 'Delay', hint: 'echo, synced to the grid tempo', params: [
      { key: 'sync', label: 'Sync', min: 0, max: 2, def: 0.75, choices: DELAY_SYNC },
      { key: 'time', label: 'Time', min: 0.01, max: 2, step: 0.001, unit: 's', log: true, def: 0.35 },
      { key: 'feedback', label: 'Feedback', min: 0, max: 0.95, step: 0.01, unit: '%', def: 0.35 },
      { key: 'tone', label: 'Tone', min: 500, max: 20000, unit: 'Hz', log: true, def: 6000 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, unit: '%', def: 0.25 },
    ],
  },
  reverb: {
    name: 'Reverb', hint: 'a room: its size, how long it rings, how soft its walls are', params: [
      { key: 'room', fixed: true, label: 'Room', min: 1.5, max: 40, step: 0.1, unit: 'm', log: true, def: 8 },
      { key: 'size', fixed: true, label: 'Decay', min: 0.1, max: 10, step: 0.05, unit: 's', log: true, def: 2.2 },
      { key: 'predelay', label: 'Pre-delay', min: 0, max: 0.2, step: 0.001, unit: 's', def: 0.02 },
      { key: 'early', fixed: true, label: 'Early', min: 0, max: 1, step: 0.01, unit: '%', def: 0.35 },
      { key: 'diffusion', fixed: true, label: 'Diffusion', min: 0, max: 1, step: 0.01, unit: '%', def: 0.8 },
      { key: 'damp', fixed: true, label: 'Damping', min: 0, max: 1, step: 0.01, unit: '%', def: 0.5 },
      { key: 'width', fixed: true, label: 'Width', min: 0, max: 1, step: 0.01, unit: '%', def: 1 },
      { key: 'lowcut', label: 'Low cut', min: 20, max: 1000, unit: 'Hz', log: true, def: 80 },
      { key: 'tone', label: 'High cut', min: 1000, max: 20000, unit: 'Hz', log: true, def: 7000 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, unit: '%', def: 0.25 },
    ],
    presets: [
      { name: 'Hall', params: {} },
      { name: 'Small room', params: { room: 3.5, size: 0.45, predelay: 0.004, early: 0.6, damp: 0.55, lowcut: 120, tone: 8000, mix: 0.22 } },
      { name: 'Living room', params: { room: 5, size: 0.6, predelay: 0.008, early: 0.5, diffusion: 0.7, damp: 0.75, tone: 6000, mix: 0.2 } },
      { name: 'Bathroom', params: { room: 2.2, size: 1.1, predelay: 0.002, early: 0.8, diffusion: 0.55, damp: 0.1, lowcut: 180, tone: 12000, mix: 0.3 } },
      { name: 'Car interior', params: { room: 1.8, size: 0.15, predelay: 0, early: 0.8, damp: 0.8, lowcut: 100, tone: 5000, mix: 0.3 } },
      { name: 'Stairwell', params: { room: 6, size: 2.6, predelay: 0.012, early: 0.7, diffusion: 0.45, damp: 0.25, lowcut: 150, tone: 8000, mix: 0.3 } },
      { name: 'Tunnel', params: { room: 14, size: 3.5, predelay: 0.02, early: 0.75, diffusion: 0.3, damp: 0.4, width: 0.6, tone: 5000, mix: 0.35 } },
      { name: 'Warehouse', params: { room: 24, size: 3.2, predelay: 0.03, early: 0.6, diffusion: 0.55, damp: 0.35, tone: 7000, mix: 0.28 } },
      { name: 'Cathedral', params: { room: 35, size: 6.5, predelay: 0.05, early: 0.2, diffusion: 0.95, damp: 0.45, lowcut: 100, tone: 6500, mix: 0.35 } },
      { name: 'Plate', params: { room: 1.5, size: 2, predelay: 0.01, early: 0, diffusion: 1, damp: 0.2, lowcut: 200, tone: 11000, mix: 0.25 } },
    ],
  },
  phone: {
    name: 'Voice call', hint: 'a phone or video call, up to a really bad line', params: [
      { key: 'low', label: 'Low cut', min: 80, max: 1000, unit: 'Hz', log: true, def: 300 },
      { key: 'high', label: 'High cut', min: 1200, max: 12000, unit: 'Hz', log: true, def: 3400 },
      { key: 'drive', label: 'Overdrive', min: 0, max: 30, unit: 'dB', def: 8 },
      { key: 'crush', fixed: true, label: 'Codec', min: 0, max: 1, step: 0.01, unit: '%', def: 0.35 },
      { key: 'dropouts', fixed: true, label: 'Dropouts', min: 0, max: 1, step: 0.01, unit: '%', def: 0.2 },
      { key: 'jitter', label: 'Warble', min: 0, max: 1, step: 0.01, unit: '%', def: 0.2 },
      { key: 'noise', label: 'Noise', min: 0, max: 1, step: 0.01, unit: '%', def: 0.2 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, unit: '%', def: 1 },
      { key: 'out', label: 'Output', min: -24, max: 12, unit: 'dB', def: 0 },
    ],
    presets: [
      { name: 'Average mobile', params: {} },
      { name: 'Good video call', params: { low: 120, high: 7500, drive: 2, crush: 0.1, dropouts: 0, jitter: 0, noise: 0.05 } },
      { name: 'Bad signal', params: { drive: 12, crush: 0.6, dropouts: 0.5, jitter: 0.55, noise: 0.35, high: 3000 } },
      { name: 'Breaking up', params: { drive: 16, crush: 0.85, dropouts: 0.85, jitter: 0.85, noise: 0.45, high: 2600 } },
      { name: 'Old landline', params: { low: 350, high: 3200, drive: 10, crush: 0.15, dropouts: 0, jitter: 0, noise: 0.45 } },
      { name: 'Speakerphone', params: { low: 450, high: 5000, drive: 14, crush: 0.2, dropouts: 0.05, jitter: 0.05, noise: 0.15 } },
      { name: 'Walkie-talkie', params: { low: 500, high: 2800, drive: 24, crush: 0.35, dropouts: 0.1, jitter: 0, noise: 0.6 } },
    ],
  },
};

/** the parameters a preset stands for */
export const presetParams = (type: DawFxType, preset: Record<string, number>): Record<string, number> => ({ ...Object.fromEntries(FX_DEFS[type].params.map((p) => [p.key, p.def])), ...preset });

/** an effect list as stored in a project, without what this version can't play (junk, unknown types) */
export const playableFx = (fx: unknown): DawEffect[] => (Array.isArray(fx) ? fx.filter((f): f is DawEffect => !!f && typeof f === 'object' && Object.hasOwn(FX_DEFS, f.type) && !!f.params) : []);

/** how far an EQ band's numbers go */
export const EQ_BAND_RANGE = { freq: [20, 20000], gain: [-18, 18], q: [0.1, 18] } as const;
export const EQ_DEFAULT_BANDS: EqBand[] = [
  { type: 'highpass', freq: 30, gain: 0, q: 0.71, on: false },
  { type: 'lowshelf', freq: 110, gain: 0, q: 0.71, on: true },
  { type: 'peaking', freq: 450, gain: 0, q: 1, on: true },
  { type: 'peaking', freq: 2500, gain: 0, q: 1, on: true },
  { type: 'highshelf', freq: 8000, gain: 0, q: 0.71, on: true },
  { type: 'lowpass', freq: 18000, gain: 0, q: 0.71, on: false },
];

export function newEffect(id: string, type: DawFxType): DawEffect {
  const params = Object.fromEntries(FX_DEFS[type].params.map((p) => [p.key, p.def]));
  return { id, type, on: true, params, ...(type === 'eq' ? { bands: EQ_DEFAULT_BANDS.map((b) => ({ ...b })) } : {}) };
}

/** delay seconds for the current params (synced values follow the bpm) */
export const delaySeconds = (p: Record<string, number>, bpm: number) => (p.sync ? (60 / bpm) * p.sync : p.time);

/** the session's whole length: the furthest block end */
export const sessionEnd = (s: DawSession) => Math.max(0, ...s.tracks.flatMap((t) => t.blocks.map(blockEnd)));

/** are any tracks soloed → is this one audible */
export const audible = (s: DawSession, t: DawTrack) => !t.mute && (!s.tracks.some((x) => x.solo) || !!t.solo);
