// Wave stage state: which edit is open, the view (zoom down to single samples), the selection and cursor, the tool, and
// the actions: edits (each one undo step), the render the screen draws and plays, playback, bake and discard.
//
// An edit lives in `project.waves` (core/wave.ts). Opening a DAW block or the song makes a draft that only joins the
// project with its first change; for a block that same step points the block at the edit (src `wave:<id>`), so the DAW
// plays the edit from then on. Baking writes the WAV and the edit is gone: the block (or the project's song) plays the
// file.
import { useRef, useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import { feedsVideo } from '../../core/daw';
import type { DawBlock, Project, WaveEdit } from '../../core/types';
import {
  chanPeaks, cleanEdit, copyRange, cropTo, curveGains, editLength, fadeRange, gainRange, insertAt, overwriteAt, isWaveSrc, mapSections, mapTime, newEdit, nearestZero, peakDb, pieceStarts, stretchesOf,
  pristine, removeRange, renderEdit, replaceRange, reverseRange, silenceRange, waveIdOf, waveSrc, type ChanPeaks, type WaveClip,
} from '../../core/wave';
import { allTracks, stemDocs } from '../../core/stems';
import { engine } from '../daw/engine';
import { wav } from '../daw/mixdown';
import { getSetting } from '../settingsStore';
import { store, type Mode } from '../store';
import { toast } from '../toast';
import { pcmOf, renderToBuffer } from './source';
import { allClips } from '../clipSoundActions';

type Doc = Pick<WaveEdit, 'pieces' | 'curve'>;
export interface Sel { a: number; b: number }

export interface WaveUI {
  /** the open edit (in the project, or the draft) */
  id: string | null;
  /** opened, not changed yet: not in the project */
  draft: WaveEdit | null;
  /** the DAW block a draft was opened from (it starts playing the edit with the first change) */
  block: string | null;
  /** the video clip whose sound a draft was opened from (likewise) */
  clip?: string | null;
  /** where Back goes */
  back: Mode;
  /** px per second, seconds at the left edge */
  pps: number;
  scroll: number;
  sel: Sel | null;
  /** the edit cursor (where paste goes, where play starts) */
  cursor: number;
  tool: 'select' | 'curve';
  /** selection edges snap to zero crossings */
  zero: boolean;
  /** waveform height scale */
  vzoom: number;
  /** fade shape: 0 = even in dB … 1 = even in amplitude */
  soft: number;
  /** Gain tool step, Normalize target (dB) */
  gainDb: number;
  normDb: number;
  /** play the selection over and over */
  loop: boolean;
  /** ripple: cut / delete / paste / duplicate move what follows (the length changes) · overwrite: nothing moves (a cut
   *  leaves silence, a paste writes over what is there) */
  editMode: 'ripple' | 'overwrite';
}

const LS = 'mv.wave.';
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(LS + k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };
const PERSIST: (keyof WaveUI)[] = ['zero', 'vzoom', 'soft', 'gainDb', 'normDb', 'loop', 'id', 'back', 'editMode'];

const TOOL_DEFAULTS = { soft: 0.5, gainDb: 3, normDb: -1 };
let ui: WaveUI = {
  id: load<string | null>('id', null), draft: null, block: null, back: load<Mode>('back', 'daw'), pps: 100, scroll: 0, sel: null, cursor: 0, tool: 'select',
  zero: load('zero', true), vzoom: load('vzoom', 1), soft: load('soft', TOOL_DEFAULTS.soft), gainDb: load('gainDb', TOOL_DEFAULTS.gainDb), normDb: load('normDb', TOOL_DEFAULTS.normDb), loop: load('loop', false), editMode: load<WaveUI['editMode']>('editMode', 'ripple'),
};
const subs = new Set<() => void>();
/** fade shape, Gain step and Normalize target back to their defaults (Settings → Stages → DAW) */
export function resetToolValues() {
  wv.set({ ...TOOL_DEFAULTS });
  for (const k of Object.keys(TOOL_DEFAULTS)) { try { localStorage.removeItem(LS + k); } catch { /* ignore */ } }
}
export const wv = {
  get: () => ui,
  set(p: Partial<WaveUI>) {
    ui = { ...ui, ...p };
    for (const k of PERSIST) if (k in p) { try { localStorage.setItem(LS + k, JSON.stringify(ui[k])); } catch { /* ignore */ } }
    subs.forEach((f) => f());
  },
  subscribe: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
};
export function useWv<T>(sel: (s: WaveUI) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(wv.subscribe, () => {
    const v = sel(ui);
    if (last.current && Object.is(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  });
}

let seq = Date.now() % 1e6;
const uid = () => `w${(seq++).toString(36)}`;
const SNAP_SR = () => engine.ctx.sampleRate;
/** times land on whole samples */
export const onSample = (t: number) => Math.round(t * SNAP_SR()) / SNAP_SR();

// ---- the open edit ----------------------------------------------------------------------------------------------

const cleaned = new WeakMap<object, WaveEdit>();
const clean = (e: WaveEdit) => { let c = cleaned.get(e); if (!c) { c = cleanEdit(e); cleaned.set(e, c); } return c; };
export const edits = (p: Project = store.state.project): WaveEdit[] => (Array.isArray(p.waves) ? p.waves.filter((w) => w && typeof w.id === 'string').map(clean) : []);
export const inProject = (id: string | null) => !!id && edits().some((w) => w.id === id);

/** the open edit: as saved in the project, else its draft */
export function doc(): WaveEdit | null {
  if (!ui.id) return null;
  return edits().find((w) => w.id === ui.id) ?? (ui.draft?.id === ui.id ? ui.draft : null);
}
export function useDoc(): WaveEdit | null {
  useSyncExternalStore(store.subscribe, () => store.state.project.waves);
  useWv((s) => s.id);
  useWv((s) => s.draft);
  return doc();
}

/** the blocks that play edit `id` */
export const blocksOf = (p: Project | Draft<Project>, id: string) => allTracks(p as Project).flatMap((t) => t.blocks.filter((b) => b.src === waveSrc(id)));

/**
 * One undo step on the open edit: `fn` gets it and returns the new pieces / curve. The first change of a draft adds it
 * to the project (and points its block at it). Blocks playing the edit follow its new length (a block that played all
 * of it still does; others are cut where the edit now ends).
 */
export function change(label: string, fn: (e: WaveEdit) => Doc, merge?: string) {
  const cur = doc();
  if (!cur) return;
  const next = fn(cur);
  if (next.pieces === cur.pieces && next.curve === cur.curve) return;
  const oldLen = editLength(cur), newLen = editLength(next);
  if (newLen <= 1e-4) { toast('⚠ that would leave nothing: an edit keeps at least a sample'); return; }
  const block = ui.block, clip = ui.clip;
  store.edit((p) => {
    p.waves ??= [];
    let w = p.waves.find((x) => x.id === cur.id);
    if (!w) {
      p.waves.push({ ...cur, pieces: [], curve: [] });
      w = p.waves[p.waves.length - 1];
      if (cur.of === 'block' && block) {
        for (const t of allTracks(p as Project)) for (const b of t.blocks) if (b.id === block) { b.src = waveSrc(cur.id); b.offset = 0; }
      }
      if (cur.of === 'clip' && clip) for (const l of allClips(p)) if (l.id === clip && l.sound) l.sound.src = waveSrc(cur.id);
    }
    w.pieces = next.pieces;
    w.curve = next.curve;
    fitBlocks(p, cur.id, oldLen, newLen);
  }, { label: `Wave · ${label}`, merge });
  // keep the cursor and the view inside
  if (ui.cursor > newLen) wv.set({ cursor: newLen });
}

function fitBlocks(p: Draft<Project>, id: string, oldLen: number, newLen: number) {
  if (Math.abs(oldLen - newLen) < 1e-9) return;
  for (const t of allTracks(p as Project)) {
    if (!t.blocks.some((b) => b.src === waveSrc(id))) continue;
    t.blocks = t.blocks.filter((b) => {
      if (b.src !== waveSrc(id)) return true;
      const whole = b.offset < 1e-6 && Math.abs(b.dur - oldLen) < 1e-4;
      b.dur = +(whole ? newLen : Math.min(b.dur, newLen - b.offset)).toFixed(6);
      if (b.dur < 0.01) return false;
      const fi = Math.min(b.fadeIn ?? 0, b.dur), fo = Math.min(b.fadeOut ?? 0, b.dur - fi);
      b.fadeIn = fi || undefined; b.fadeOut = fo || undefined;
      return true;
    });
  }
}

// ---- opening ----------------------------------------------------------------------------------------------------

function show(id: string, o: Partial<WaveUI>) {
  if (player.playing) stopPlay();
  wv.set({ id, sel: null, cursor: 0, scroll: 0, block: null, clip: null, ...o });
  fitPending = true;
  store.set({ mode: 'wave' });
}

/** open an edit of the project */
export function openEdit(id: string, back: Mode = ui.back) {
  if (!inProject(id)) { toast('⚠ that wave edit is not in the project any more'); return; }
  show(id, { draft: null, block: null, back });
}

/** a DAW block: the edit it plays, or a new draft of its stretch of audio */
export function openBlock(blockId: string) {
  for (const t of allTracks(store.state.project)) {
    const b = t.blocks.find((x) => x.id === blockId);
    if (!b) continue;
    if (isWaveSrc(b.src)) {
      const id = waveIdOf(b.src);
      if (!inProject(id)) { toast('⚠ this block plays a wave edit that is not in the project any more'); return; }
      const e = edits().find((w) => w.id === id)!;
      const whole = b.offset < 1e-6 && Math.abs(b.dur - editLength(e)) < 1e-4;
      show(id, { draft: null, block: null, back: 'daw', sel: whole ? null : { a: b.offset, b: b.offset + b.dur } });
      return;
    }
    if (!b.src) return;
    const d = newEdit(uid(), `${t.name} · ${fmtTime(b.start)}`, 'block', { src: b.src, offset: b.offset, dur: b.dur });
    show(d.id, { draft: d, block: b.id, back: 'daw' });
    return;
  }
}

/** a clip's sound (video or audio clip): the edit it plays, else a new one of its sound; the in-point's stretch selected */
export async function openClip(layerId: string) {
  const l = allClips(store.state.project).find((x) => x.id === layerId);
  if (!l?.sound?.src) { toast('⚠ turn the clip\'s sound on first (or split it onto an audio track)'); return; }
  const src = l.sound.src;
  const sp = typeof l.params.speed === 'number' && l.params.speed > 0 ? l.params.speed : 1;
  const off = typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0;
  const sel = { a: off, b: off + (l.end - l.start) * sp };
  if (isWaveSrc(src)) {
    const id = waveIdOf(src);
    if (!inProject(id)) { toast('⚠ this clip plays a wave edit that is not in the project any more'); return; }
    show(id, { draft: null, back: 'edit', sel, cursor: sel.a });
    zoomPending = sel;
    return;
  }
  store.set({ busy: 'Loading the clip\'s sound…' });
  const buf = await engine.load(src);
  store.set({ busy: null });
  if (!buf) { toast(`⚠ could not decode ${src}`); return; }
  const d = newEdit(uid(), `${l.name} sound`, 'clip', { src, offset: 0, dur: +buf.duration.toFixed(6) });
  const s2 = { a: Math.min(sel.a, buf.duration), b: Math.min(sel.b, buf.duration) };
  show(d.id, { draft: d, clip: l.id, back: 'edit', sel: s2.b > s2.a ? s2 : null, cursor: s2.a });
  if (s2.b > s2.a) zoomPending = s2;
}

/** the song (the edit made of it before, else a new one); `range`: selected at the start */
export async function openSong(range?: Sel) {
  const p = store.state.project;
  if (!p.audio) { toast('⚠ the project has no song file'); return; }
  if (feedsVideo(p)) { toast('⚠ the video plays the DAW mix: edit its blocks (double-click one in the DAW)'); return; }
  const have = edits().find((w) => w.of === 'song' && w.from.src === p.audio);
  const sel = range && range.b - range.a > 1e-3 ? range : null;
  if (have) { show(have.id, { draft: null, block: null, back: 'edit', sel, cursor: sel?.a ?? 0 }); if (sel) zoomPending = sel; return; }
  store.set({ busy: 'Loading the song…' });
  const buf = await engine.load(p.audio);
  store.set({ busy: null });
  if (!buf) { toast(`⚠ could not decode ${p.audio}`); return; }
  const name = p.audio.split('/').pop()!.replace(/\.[^.]+$/, '');
  const d = newEdit(uid(), name, 'song', { src: p.audio, offset: 0, dur: +buf.duration.toFixed(6) });
  show(d.id, { draft: d, block: null, back: 'edit', sel, cursor: sel?.a ?? 0 });
  if (sel) zoomPending = sel;
}

/** set by an open: the screen fits the edit (or zooms to the range) once it knows its width */
export let fitPending = true;
export let zoomPending: Sel | null = null;
export const takeFit = () => { const f = { fit: fitPending, zoom: zoomPending }; fitPending = false; zoomPending = null; return f; };

export function closeEdit() {
  if (player.playing) stopPlay();
  wv.set({ id: null, draft: null, block: null, sel: null });
}

export function goBack() {
  if (player.playing) stopPlay();
  store.set({ mode: ui.back === 'wave' ? 'edit' : ui.back });
}

// ---- the render the screen shows and plays ----------------------------------------------------------------------
// The pieces rendered without the curve (the screen draws the curve over them and the player applies it live), with
// peaks per channel. Remade when the pieces change; the curve alone never re-renders.

export interface View { pieces: WaveEdit['pieces']; ch: Float32Array[]; sr: number; peaks: ChanPeaks; buf: AudioBuffer; starts: number[] }
let view: View | null = null;
let viewVer = 0;
let rendering: WaveEdit['pieces'] | null = null;
const vsubs = new Set<() => void>();
export const useView = () => useSyncExternalStore((f) => { vsubs.add(f); return () => void vsubs.delete(f); }, () => viewVer);
export const currentView = () => view;

/** make sure the open edit's render is current (cheap when it is) */
export function ensureView() {
  const e = doc();
  if (!e) return;
  if (view?.pieces === e.pieces || rendering === e.pieces) return;
  rendering = e.pieces;
  void (async () => {
    const srcs = [...new Set(e.pieces.map((p) => p.src).filter(Boolean))];
    await Promise.all(srcs.map((s) => engine.load(s)));
    if (rendering !== e.pieces) return;
    const sr = engine.ctx.sampleRate;
    const ch = renderEdit({ pieces: e.pieces, curve: [] }, (s) => pcmOf(engine.buffers.get(s)), sr);
    const buf = new AudioBuffer({ numberOfChannels: ch.length, length: ch[0].length, sampleRate: sr });
    ch.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    view = { pieces: e.pieces, ch, sr, peaks: chanPeaks(ch, sr), buf, starts: pieceStarts(e.pieces) };
    rendering = null;
    viewVer++;
    vsubs.forEach((f) => f());
    // playing: carry on in the new sound from where it is
    if (player.playing) startPlay(player.position(), player.range);
  })();
}
export const missingSources = (e: WaveEdit) => [...new Set(e.pieces.map((p) => p.src).filter((s) => s && engine.status.get(s) === 'error'))];

// ---- playback ---------------------------------------------------------------------------------------------------

class Player {
  playing = false;
  private node: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  readonly an: AnalyserNode | null = null;
  private t0 = 0;
  private from = 0;
  range: Sel | null = null;
  private looped = false;
  private subs = new Set<() => void>();
  ver = 0;
  subscribe = (f: () => void) => { this.subs.add(f); return () => void this.subs.delete(f); };
  emit() { this.ver++; this.subs.forEach((f) => f()); }
  analyser(): AnalyserNode {
    if (!this.an) {
      const an = engine.ctx.createAnalyser();
      an.fftSize = 2048;
      an.connect(engine.ctx.destination);
      (this as { an: AnalyserNode | null }).an = an;
    }
    return this.an!;
  }
  position(): number {
    if (!this.playing) return ui.cursor;
    const el = Math.max(0, engine.ctx.currentTime - this.t0);
    const r = this.range;
    if (r && this.looped) { const first = r.b - this.from; return el < first ? this.from + el : r.a + ((el - first) % (r.b - r.a)); }
    return this.from + el;
  }
  start(v: View, from: number, range: Sel | null, loop: boolean) {
    this.halt();
    const ctx = engine.ctx;
    void ctx.resume();
    const len = v.buf.duration;
    from = Math.max(0, Math.min(from, len));
    const end = range ? range.b : len;
    if (end - from < 0.002) return;
    const node = ctx.createBufferSource();
    node.buffer = v.buf;
    const g = ctx.createGain();
    node.connect(g).connect(this.analyser());
    const when = ctx.currentTime + 0.03;
    this.node = node; this.gain = g; this.t0 = when; this.from = from; this.range = range; this.looped = !!(range && loop);
    this.applyCurve();
    if (this.looped && range) {
      node.loop = true; node.loopStart = range.a; node.loopEnd = range.b;
      node.start(when, from);
    } else node.start(when, from, end - from);
    node.onended = () => { if (this.node === node) { this.playing = false; this.node = null; wv.set({ cursor: range ? range.a : Math.min(end, len) }); this.emit(); } };
    this.playing = true;
    this.emit();
  }
  /** (re)write the gain automation from the curve, from now on */
  applyCurve() {
    const g = this.gain, e = doc();
    if (!g || !e) return;
    const ctx = engine.ctx;
    const now = Math.max(ctx.currentTime, this.t0);
    g.gain.cancelScheduledValues(0);
    if (!e.curve.length) { g.gain.setValueAtTime(1, now); return; }
    // the curve along the next stretch of playback (a loop: one pass; re-written at each wrap below)
    const pos = this.playing ? this.position() : this.from;
    const r = this.range;
    const until = r ? r.b : editLength(e);
    const span = Math.max(0.01, until - pos);
    g.gain.setValueCurveAtTime(curveGains(e.curve, pos, until, 0.005), now, span);
    if (this.looped && r) {
      if (this.wrapTimer) clearTimeout(this.wrapTimer);
      this.wrapTimer = setTimeout(() => this.wrapLoop(), (now - ctx.currentTime + span) * 1000 - 20);
    }
  }
  private wrapTimer: ReturnType<typeof setTimeout> | null = null;
  private wrapLoop() {
    const g = this.gain, e = doc(), r = this.range;
    if (!g || !e || !r || !this.playing || !e.curve.length) return;
    const ctx = engine.ctx;
    const el = ctx.currentTime - this.t0, first = r.b - this.from, L = r.b - r.a;
    const at = this.t0 + first + Math.ceil(Math.max(0, el - first) / L + 1e-9) * L;
    g.gain.cancelScheduledValues(at - 0.001);
    g.gain.setValueCurveAtTime(curveGains(e.curve, r.a, r.b, 0.005), at, L);
    this.wrapTimer = setTimeout(() => this.wrapLoop(), (at - ctx.currentTime + L) * 1000 - 20);
  }
  halt() {
    if (this.wrapTimer) clearTimeout(this.wrapTimer);
    if (this.node) { this.node.onended = null; try { this.node.stop(); } catch { /* not started */ } this.node.disconnect(); }
    this.gain?.disconnect();
    this.node = null; this.gain = null;
    this.playing = false;
  }
  level(): number {
    if (!this.playing || !this.an) return -96;
    const buf = new Float32Array(this.an.fftSize);
    this.an.getFloatTimeDomainData(buf);
    let m = 0;
    for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
    return m > 0 ? 20 * Math.log10(m) : -96;
  }
}
export const player = new Player();
export const usePlayer = () => useSyncExternalStore(player.subscribe, () => player.ver);

// a curve change (a drag, an undo) is heard at once while playing (subscribed on the first play: the store is made at
// boot, after this module loads)
let lastCurve: unknown = null, curveWatch = false;
function watchCurve() {
  if (curveWatch) return;
  curveWatch = true;
  store.subscribe(() => {
    if (!player.playing) return;
    const c = doc()?.curve;
    if (c !== lastCurve) { lastCurve = c; player.applyCurve(); }
  });
}

export function startPlay(from: number, range: Sel | null = null) {
  const v = view;
  if (!v || v.pieces !== doc()?.pieces) { ensureView(); return; }
  (window as any).__player?.pause?.();
  if (engine.playing) engine.stop();
  watchCurve();
  lastCurve = doc()?.curve;
  player.start(v, from, range, ui.loop);
}
export function stopPlay() {
  if (!player.playing) return;
  const t = player.position();
  player.halt();
  wv.set({ cursor: onSample(t) });
  player.emit();
}
export function togglePlay() {
  if (player.playing) return stopPlay();
  const e = doc();
  const len = e ? editLength(e) : 0;
  startPlay(ui.cursor >= len - 1e-3 ? 0 : ui.cursor);
}
/** play the selection (looping when the loop is on); no selection: from the cursor */
export function playSelection() {
  if (player.playing) stopPlay();
  const s = ui.sel;
  if (!s) return togglePlay();
  startPlay(s.a, s);
}
export function seek(t: number) {
  const e = doc();
  t = Math.max(0, Math.min(e ? editLength(e) : 0, t));
  wv.set({ cursor: onSample(t) });
  if (player.playing) startPlay(t, player.range && t >= player.range.a && t < player.range.b ? player.range : null);
}

// ---- selection helpers ------------------------------------------------------------------------------------------

/** a time for a selection edge: on a sample, and on a zero crossing when that is on */
export function edgeAt(t: number, zero = ui.zero): number {
  const e = doc();
  const len = e ? editLength(e) : 0;
  t = Math.max(0, Math.min(len, t));
  const v = view;
  if (zero && v && t > 0 && t < len) t = nearestZero(v.ch, v.sr, t, Math.min(0.01, 6 / ui.pps + 0.0005));
  return onSample(t);
}

/** the selection, or (for edits that need one) nothing */
const need = (what: string): Sel | null => {
  const s = ui.sel;
  if (!s || s.b - s.a < 1e-6) { toast(`select some audio to ${what}`); return null; }
  return s;
};

// ---- the edits --------------------------------------------------------------------------------------------------

let clip: WaveClip | null = null;
export const hasClip = () => !!clip;

export function copySel(): boolean {
  const e = doc(), s = need('copy');
  if (!e || !s) return false;
  clip = copyRange(e, s.a, s.b);
  toast(`copied ${(s.b - s.a).toFixed(3)} s`);
  return true;
}
export function cutSel() {
  const e = doc(), s = need('cut');
  if (!e || !s) return;
  clip = copyRange(e, s.a, s.b);
  const ow = ui.editMode === 'overwrite';
  change(ow ? 'Cut (overwrite)' : 'Cut', (d) => (ow ? silenceRange(d, s.a, s.b) : removeRange(d, s.a, s.b)));
  wv.set({ sel: null, cursor: s.a });
}
export function deleteSel() {
  const s = need('delete');
  if (!s) return;
  const ow = ui.editMode === 'overwrite';
  change(ow ? 'Delete (overwrite)' : 'Delete', (d) => (ow ? silenceRange(d, s.a, s.b) : removeRange(d, s.a, s.b)));
  wv.set({ sel: null, cursor: s.a });
}
/** ripple: paste at the cursor (inserted), or in place of the selection · overwrite: written over what is there, from the
 *  cursor or the selection's start */
export function pasteClip() {
  if (!clip) { toast('nothing copied yet'); return; }
  const c = clip, s = ui.sel;
  const at = s ? s.a : ui.cursor;
  const ow = ui.editMode === 'overwrite';
  change(ow ? 'Paste (overwrite)' : 'Paste', (d) => (ow ? overwriteAt(d, at, c) : s ? replaceRange(d, s.a, s.b, c) : insertAt(d, at, c)));
  wv.set({ sel: { a: at, b: at + c.len }, cursor: at });
}
export function duplicateSel() {
  const e = doc(), s = need('duplicate');
  if (!e || !s) return;
  const c = copyRange(e, s.a, s.b);
  const ow = ui.editMode === 'overwrite';
  change(ow ? 'Duplicate (overwrite)' : 'Duplicate', (d) => (ow ? overwriteAt(d, s.b, c) : insertAt(d, s.b, c)));
  wv.set({ sel: { a: s.b, b: s.b + c.len } });
}
export function silenceSel() { const s = need('silence'); if (s) change('Silence', (d) => silenceRange(d, s.a, s.b)); }
export function cropSel() {
  const s = need('crop to');
  if (!s) return;
  change('Crop', (d) => cropTo(d, s.a, s.b));
  wv.set({ sel: null, cursor: 0, scroll: 0 });
  fitPending = true;
}
export function reverseSel() { const s = need('reverse'); if (s) change('Reverse', (d) => reverseRange(d, s.a, s.b)); }
export function gainSel(db: number) { const s = need('change the level of'); if (s && db) change(`Gain ${db > 0 ? '+' : ''}${db} dB`, (d) => gainRange(d, s.a, s.b, db)); }
export function fadeSel(dir: 'in' | 'out') { const s = need(`fade ${dir}`); if (s) change(dir === 'in' ? 'Fade in' : 'Fade out', (d) => fadeRange(d, s.a, s.b, dir, ui.soft)); }
/** the selection (or all of it) louder or quieter so its loudest sample is at the target */
export function normalizeSel() {
  const e = doc();
  if (!e) return;
  const s = ui.sel && ui.sel.b - ui.sel.a > 1e-6 ? ui.sel : { a: 0, b: editLength(e) };
  const pk = loudest(e, s);
  if (!Number.isFinite(pk)) { toast('nothing but silence there'); return; }
  const db = +(ui.normDb - pk).toFixed(2);
  if (Math.abs(db) < 0.01) { toast('already there'); return; }
  change(`Normalize to ${ui.normDb} dB`, (d) => gainRange(d, s.a, s.b, db));
}
/** the loudest sample of [a, b) as heard (gains and curve) */
export function loudest(e: WaveEdit, s: Sel): number {
  const part = copyRange(e, s.a, s.b);
  const sr = engine.ctx.sampleRate;
  return peakDb(renderEdit(part, (x) => pcmOf(engine.buffers.get(x)), sr), sr, 0, s.b - s.a);
}

export function selectAll() { const e = doc(); if (e) wv.set({ sel: { a: 0, b: editLength(e) } }); }
/** the piece under t */
export function selectPiece(t: number) {
  const e = doc();
  if (!e) return;
  const st = pieceStarts(e.pieces);
  const i = st.findIndex((s, k) => t >= s && t < s + e.pieces[k].dur);
  if (i >= 0) wv.set({ sel: { a: st[i], b: st[i] + e.pieces[i].dur } });
}

// ---- bake / discard ---------------------------------------------------------------------------------------------

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/**
 * Write the edit as a WAV and use that: a block edit's blocks play the file (in media/audio/baked/); the song's edit
 * is saved next to the song, analysed, and becomes the project's song (its tempo map stays when the length did).
 */
export async function bake(id = ui.id) {
  const e = id ? edits().find((w) => w.id === id) : null;
  if (!e) { toast('nothing to bake: no changes yet'); return; }
  if (player.playing) stopPlay();
  try {
    store.set({ busy: `Baking ‘${e.name}’…` });
    const buf = await renderToBuffer(e);
    const { blob, peak } = wav(Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), buf.sampleRate);
    const q = new URLSearchParams({ name: `${e.name} edit` });
    if (e.of === 'song') q.set('near', e.from.src);
    // a block of a stem audio: the file goes with its stems
    const home = e.of === 'block' ? stemDocs(store.state.project).find((d) => d.session.tracks.some((t) => t.blocks.some((b) => b.src === waveSrc(e.id)))) : undefined;
    if (home) q.set('near', `${home.dir}/x`);
    const r = await fetch(`api/daw/bake?${q}`, { method: 'PUT', body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    const path = j.path as string;
    // (a 32-bit float bake keeps what goes over; it clips where it is played or turned into 16 / 24-bit)
    const over = `peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`;
    const clipped = peak <= 1 ? '' : getSetting('audio.bakeBits') === 32 ? ` · ⚠ it goes over 0 dBFS (${over}): kept in the float file, but lower it before it is played out` : ` · ⚠ it clips (${over}): lower it and bake again`;
    if (e.of === 'clip') {
      store.edit((p) => {
        for (const l of allClips(p)) if (l.sound?.src === waveSrc(e.id)) { l.sound.src = path; l.sound.len = +editLength(e).toFixed(4); }
        p.waves = (p.waves ?? []).filter((w) => w.id !== e.id);
      }, { label: `Wave · Bake ‘${e.name}’` });
      store.set({ busy: null });
      toast(`baked → ${path}${clipped}`);
    } else if (e.of === 'block') {
      // where the new file's audio came from (stems that carry lyrics keep them through it)
      let at = 0;
      const origin = e.pieces.flatMap((q) => { const r = q.src && !q.reverse ? [{ src: q.src, at: +at.toFixed(6), offset: q.offset, dur: q.dur }] : []; at += q.dur; return r; });
      store.edit((p) => {
        for (const b of blocksOf(p, e.id)) { (b as DawBlock).src = path; if (origin.length) b.origin = origin; }
        p.waves = (p.waves ?? []).filter((w) => w.id !== e.id);
      }, { label: `Wave · Bake ‘${e.name}’` });
      engine.forget(waveSrc(e.id));
      void engine.load(path);
      store.set({ busy: null });
      toast(`baked → ${path}${clipped}`);
    } else {
      const p0 = store.state.project;
      const len = editLength(e);
      // the original's stretches the edit still plays: what is timed on the song moves with them
      const st = stretchesOf(e, e.from.src);
      const moved = !(st.length === 1 && Math.abs(st[0].d) < 1e-6 && Math.abs(st[0].a - e.from.offset) < 1e-6 && Math.abs(len - e.from.dur) < 0.01);
      store.set({ busy: `Analysing ${path}…` });
      const { analyseFile, attachSong } = await import('../importer');
      await analyseFile(path, (pct, detail) => store.set({ busy: `Analysing the baked song${pct !== null ? ` ${pct}%` : ''} · ${detail}` }));
      await attachSong(path, {
        keepTempo: p0.tempo.length > 0, label: `Wave · Bake ‘${e.name}’ as the song`,
        also: (p) => {
          p.waves = (p.waves ?? []).filter((w) => w.id !== e.id);
          if (!moved) return;
          if (p.tempo.length) p.tempo = mapSections(p.tempo, st, p.duration);
          p.markers = (p.markers ?? []).flatMap((m) => { const t = mapTime(st, m.t); return t === null ? [] : [{ ...m, t }]; });
          if (p.cues) p.cues = p.cues.flatMap((c) => { const t = mapTime(st, c.t); if (t === null) return []; const end = c.end !== undefined ? mapTime(st, c.end) : undefined; return [{ ...c, t, ...(c.end !== undefined ? { end: end !== null && end! > t ? end! : undefined } : {}) }]; });
          // timed lyrics of the song itself (lyrics on a DAW stem follow their blocks)
          if (p.lyrics && !p.daw?.lyrics) p.lyrics.lines = p.lyrics.lines.map((l) => ({ ...l, words: l.words.flatMap((w) => { const t = mapTime(st, w.t), en = mapTime(st, w.e); return t === null || en === null ? [] : [{ ...w, t, e: Math.max(t, en) }]; }) })).filter((l) => l.words.length);
        },
      });
      store.set({ busy: null });
      toast(`the song is now ${path}${moved ? ' · the tempo map, markers, cues and timed lyrics moved with the audio; the clips on the timeline did not' : ''}${clipped}`);
    }
    if (ui.id === e.id) closeEdit();
  } catch (err: any) {
    store.set({ busy: `⚠ Bake failed: ${err?.message ?? err}` });
  }
}

/** drop the edit: its blocks play their original audio again (the stretch they had, as near as it can be) */
export function discard(id = ui.id) {
  const e = id ? edits().find((w) => w.id === id) : null;
  if (!e) { if (ui.id === id) closeEdit(); return; }
  store.edit((p) => {
    for (const b of blocksOf(p, e.id)) {
      b.src = e.from.src;
      b.offset = +(e.from.offset + Math.min(b.offset, e.from.dur)).toFixed(6);
      b.dur = +Math.max(0.01, Math.min(b.dur, e.from.offset + e.from.dur - b.offset)).toFixed(6);
    }
    for (const l of allClips(p)) if (l.sound?.src === waveSrc(e.id)) { l.sound.src = e.from.src; l.sound.len = +e.from.dur.toFixed(4); }
    p.waves = (p.waves ?? []).filter((w) => w.id !== e.id);
  }, { label: `Wave · Discard ‘${e.name}’` });
  engine.forget(waveSrc(e.id));
  if (ui.id === e.id) closeEdit();
}

/** the draft was opened and left alone: it can just be closed */
export const untouched = (e: WaveEdit | null) => !e || (!inProject(e.id) && pristine(e));

export const audioUrl = (src: string) => enc(src);

export const fmtTime = (t: number, digits = 3) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`;
};
