// DAW stage UI state (viewport, selection, tool, grid) and the session edits. The session itself lives in the project
// (`project.daw`, undoable through store.edit); this module only holds what isn't saved with the song.
import { useRef, useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import {
  blockEnd, carve, isDawTempo, joinBlocks, DETECT_DEFAULTS, detectRegions, dawSections, estimateTempo, GRID_STEPS, naturalSort, newEffect, newSession, newTrack,
  shiftTime, sliceRange, snapTime, spans, splitBlock, type DetectOpts,
} from '../../core/daw';
import { Tempo } from '../../core/tempo';
import type { DawBlock, DawFxType, DawSession, DawTrack, Project } from '../../core/types';
import { store, type EditOpts, type UIState } from '../store';
import { getSetting, settingSource } from '../settingsStore';
import { bakeBlocks } from './mixdown';
import { engine } from './engine';

export interface Range { a: number; b: number; tracks: string[] }

export interface DawUI {
  /** px per second */
  pps: number;
  /** seconds at the left edge */
  scroll: number;
  /** px scrolled down the track list */
  scrollY: number;
  trackH: number;
  sel: string[];
  range: Range | null;
  /** focused track (inspector) */
  track: string | null;
  grid: string;
  snap: boolean;
  /** select / move / trim · cut blocks · sweep = insert / remove time on every track (ripple) */
  tool: 'select' | 'split' | 'sweep';
  detect: DetectOpts;
  /** waveform display scale (all tracks; Alt+Shift+drag) */
  waveZoom: number;
  /** loop region (follows the selection) and whether playback loops it */
  loop: { a: number; b: number } | null;
  looping: boolean;
  /** sweep drag in progress (drawn on the lanes) */
  sweep: { at: number; dt: number } | null;
  /** inspector: which fx card is open, which EQ band is picked */
  fxOpen: string | null;
  band: number;
}

const LS = 'mv.daw.';
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(LS + k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };
const PERSIST: (keyof DawUI)[] = ['pps', 'trackH', 'grid', 'snap', 'detect', 'waveZoom', 'looping'];

let ui: DawUI = {
  pps: load('pps', 8), scroll: 0, scrollY: 0, trackH: load('trackH', 72), sel: [], range: null, track: null,
  grid: load('grid', 'auto'), snap: load('snap', true), tool: 'select', detect: { ...DETECT_DEFAULTS, ...load('detect', {}) },
  fxOpen: null, band: 1, waveZoom: load('waveZoom', 1), loop: null, looping: load('looping', false), sweep: null,
};
const subs = new Set<() => void>();
/** silence detection back to its defaults (Settings → Stages → DAW) */
export function resetDetect() {
  dw.set({ detect: { ...DETECT_DEFAULTS } });
  try { localStorage.removeItem(LS + 'detect'); } catch { /* ignore */ }
}
export const dw = {
  get: () => ui,
  set(p: Partial<DawUI>) {
    ui = { ...ui, ...p };
    // the loop region follows the selection: a range, or the span of the selected blocks
    if (('sel' in p || 'range' in p) && !('loop' in p)) {
      const l = selectionSpan();
      if (l) ui.loop = l;
    }
    for (const k of PERSIST) if (k in p) { try { localStorage.setItem(LS + k, JSON.stringify(ui[k])); } catch { /* ignore */ } }
    subs.forEach((f) => f());
  },
  subscribe: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
};
export function useDw<T>(sel: (s: DawUI) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(dw.subscribe, () => {
    const v = sel(ui);
    if (last.current && (Object.is(last.current.v, v) || (Array.isArray(v) && Array.isArray(last.current.v) && v.length === last.current.v.length && v.every((x, i) => x === (last.current!.v as unknown[])[i])))) return last.current.v;
    last.current = { v };
    return v;
  });
}

function selectionSpan(): { a: number; b: number } | null {
  if (ui.range) return { a: ui.range.a, b: ui.range.b };
  if (!ui.sel.length) return null;
  const ids = new Set(ui.sel);
  let a = Infinity, b = -Infinity;
  for (const t of session().tracks) for (const x of t.blocks) if (ids.has(x.id)) { a = Math.min(a, x.start); b = Math.max(b, blockEnd(x)); }
  return b > a ? { a, b } : null;
}

/** re-render on engine loads / transport changes */
export const useEngine = () => useSyncExternalStore(engine.subscribe, () => engine.version);

// ---- session access -------------------------------------------------------------------------------------

// a project without a session yet shows one on the defaults (Settings → Stages → DAW); kept while they don't change
let empty: DawSession | null = null;
function emptySession(): DawSession {
  const bpm = getSetting('daw.bpm'), bpb = getSetting('daw.beatsPerBar');
  if (!empty || empty.bpm !== bpm || empty.beatsPerBar !== bpb) empty = newSession(bpm, 0, bpb);
  return empty;
}
/** which session: a stem audio's (its id), or null for the song's. The DAW stage works on the open one (store.state.stems) */
export type Target = string | null;
export const openTarget = (): Target => store.state.stems;
/** the session the DAW stage shows, if there is one yet (for useStore) */
export const dawOf = (s: Pick<UIState, 'project' | 'stems'>): DawSession | undefined => (s.stems ? s.project.stems?.[s.stems]?.session : s.project.daw);
const sessionOf = (tg: Target): DawSession | undefined => dawOf({ project: store.state.project, stems: tg });
export const session = (tg: Target = openTarget()): DawSession => sessionOf(tg) ?? emptySession();
export const hasSession = (tg: Target = openTarget()) => !!sessionOf(tg);
/** the stem audio the DAW stage has open */
export const openDoc = () => (store.state.stems ? store.state.project.stems?.[store.state.stems] : undefined);

export function editDaw(fn: (d: Draft<DawSession>, p: Draft<Project>) => void, merge?: string | EditOpts, tg: Target = openTarget()) {
  store.edit((p) => {
    if (tg) { const doc = p.stems?.[tg]; if (doc) fn(doc.session, p); return; }
    // a project without a song file plays the DAW mix in its video from the start
    p.daw ??= newSession(getSetting('daw.bpm'), 0, getSetting('daw.beatsPerBar'), !p.audio);
    fn(p.daw, p);
  }, merge);
}

let seq = Date.now() % 1e6;
export const uid = (p: string) => `${p}${(seq++).toString(36)}`;

/** the grid the DAW runs on (song tempo map, or the session's own bpm) */
let tempoCache: { k: unknown; k2: unknown; t: Tempo } | null = null;
export function dawTempo(tg: Target = openTarget()): Tempo {
  const s = session(tg), p = store.state.project;
  if (!tempoCache || tempoCache.k !== s || tempoCache.k2 !== p.tempo) {
    const len = songLength(s);
    tempoCache = { k: s, k2: p.tempo, t: new Tempo(dawSections(s, p.tempo, len), [], len) };
  }
  return tempoCache.t;
}
export const usesSongTempo = (tg: Target = openTarget()) => { const t = store.state.project.tempo; return session(tg).songTempo !== false && t.length > 0 && !isDawTempo(t); };

/** the arrangement's length: the longest stem / last block (at least the project's duration) */
export function songLength(s: DawSession = session()): number {
  let d = 0;
  for (const t of s.tracks) {
    d = Math.max(d, engine.duration(t.src) ?? 0);
    for (const b of t.blocks) d = Math.max(d, blockEnd(b));
  }
  return d || store.state.project.duration;
}

/** grid step in beats for the chosen grid ('auto' = the finest that keeps lines ≥ 14 px apart) */
export function gridStep(): number {
  const g = ui.grid;
  if (g !== 'auto') return GRID_STEPS.find((x) => x.id === g)?.beats ?? 1;
  const spb = 60 / (dawTempo().at(ui.scroll).bpm || 120);
  for (const st of [0.125, 0.25, 0.5, 1]) if (spb * st * ui.pps >= 14) return st;
  return -1;
}

/** snap (when on, Alt held = off) */
export function snap(t: number, alt = false): number {
  if (!ui.snap || alt) return t;
  return snapTime(dawTempo(), t, gridStep());
}

// ---- import ---------------------------------------------------------------------------------------------

export interface DawFiles { stems: string[]; audio: string[]; /** audio/: sounds for the timeline's audio tracks */ sounds?: string[] }
let filesCache: DawFiles | null = null;
export async function listFiles(force = false): Promise<DawFiles> {
  if (filesCache && !force) return filesCache;
  try {
    const r = await fetch('api/daw/files');
    if (!r.ok) throw new Error(String(r.status));
    filesCache = await r.json();
  } catch {
    filesCache = { stems: [], audio: store.state.project.audio ? [store.state.project.audio] : [] };
  }
  return filesCache!;
}

/** tracks waiting for their stem to decode before blocks are detected */
const toDetect = new Map<string, Target>();
/** has this session tracks whose blocks are not cut yet */
export const detecting = (tg: Target) => [...toDetect].some(([id, t]) => t === tg && session(tg).tracks.some((x) => x.id === id));

/** Add tracks for these files; blocks are cut from the sound once each decodes. */
export function addTracks(files: string[], tg: Target = openTarget()) {
  const n0 = session(tg).tracks.length;
  // the first import also sets the session's grid from the drums (unless the song already has a tempo map)
  if (!n0 && !tg) wantTempo = true;
  const added: DawTrack[] = [...files].sort(naturalSort).map((f, i) => newTrack(uid('t'), f, n0 + i));
  editDaw((d, p) => {
    if (!tg && !d.tracks.length && p.tempo.length && !isDawTempo(p.tempo)) {
      // start on the song's grid
      d.bpm = p.tempo[0].bpm; d.offset = p.tempo[0].beatOffset; d.beatsPerBar = p.tempo[0].beatsPerBar || 4;
    }
    d.tracks.push(...added);
  }, { label: added.length > 1 ? `Add ${added.length} tracks` : `Add ‘${added[0]?.name}’` }, tg);
  added.forEach((t) => toDetect.set(t.id, tg));
  if (!dw.get().track && added[0] && tg === openTarget()) dw.set({ track: added[0].id });
  for (const t of added) void engine.load(t.src).then(() => detectPending());
}

/** a new track with no audio of its own, after `after` (default: the focused track, else at the end) */
export function addEmptyTrack(after?: string) {
  const s = session();
  const names = new Set(s.tracks.map((t) => t.name));
  let n = s.tracks.length + 1;
  while (names.has(`Track ${n}`)) n++;
  const t = newTrack(uid('t'), '', s.tracks.length, `Track ${n}`);
  const at = s.tracks.findIndex((x) => x.id === (after ?? ui.track));
  editDaw((d) => { d.tracks.splice(at < 0 ? d.tracks.length : at + 1, 0, t); }, { label: `Add ‘${t.name}’` });
  dw.set({ track: t.id });
  return t;
}

let wantTempo = false;
function detectPending() {
  for (const [id, tg] of [...toDetect]) {
    const t = session(tg).tracks.find((x) => x.id === id);
    if (!t || !engine.peaks.get(t.src)) continue;
    toDetect.delete(id);
    redetect(id, 'daw-import', undefined, tg);
  }
  const s = session(null);
  // the session's own grid: tempo from the drums once they're in (unless the song already has a tempo map)
  if (wantTempo && !store.state.project.tempo.length) {
    const src = (s.tracks.find((t) => /drum/i.test(t.name)) ?? s.tracks.find((t) => /perc|beat/i.test(t.name)))?.src;
    if (src && engine.peaks.get(src)) { wantTempo = false; detectTempo(src, null); }
  }
}

/** estimate bpm + bar-1 from a stem, set it as the session grid */
export function detectTempo(src: string, tg: Target = openTarget()): boolean {
  const pk = engine.peaks.get(src);
  // the project's tempo range (Settings → Project → Main audio), once it is set; else the DAW's wider 60–200 scan
  const range = settingSource('audio.bpmMin') || settingSource('audio.bpmMax') ? { min: getSetting('audio.bpmMin'), max: getSetting('audio.bpmMax') } : undefined;
  const est = pk && estimateTempo(pk.env, session(tg).beatsPerBar, range);
  if (!est) return false;
  editDaw((d) => { d.bpm = est.bpm; d.offset = est.offset; }, 'daw-import', tg);
  return true;
}

/** the blocks of a decoded stem: where it sounds; null when it is not decoded */
export function blocksFrom(src: string, opts: DetectOpts = ui.detect): DawBlock[] | null {
  const pk = engine.peaks.get(src);
  if (!pk) return null;
  // new blocks get the default fades (Settings → Stages → DAW), never longer than the block
  const fi = getSetting('daw.fadeIn'), fo = getSetting('daw.fadeOut');
  return detectRegions(pk.env, pk.duration, opts).map((r) => {
    const dur = +(r.end - r.start).toFixed(3), a = Math.min(fi, dur), z = Math.min(fo, dur - a);
    return { id: uid('b'), src, start: r.start, offset: r.start, dur, ...(a > 0 ? { fadeIn: a } : {}), ...(z > 0 ? { fadeOut: z } : {}) };
  });
}

/** cut a track's blocks from its stem's sound (replaces its blocks) */
export function redetect(trackId: string, merge?: string, opts: DetectOpts = ui.detect, tg: Target = openTarget()) {
  const t = session(tg).tracks.find((x) => x.id === trackId);
  const blocks = t && blocksFrom(t.src, opts);
  if (!blocks) return;
  editDaw((d) => { const dt = d.tracks.find((x) => x.id === trackId); if (dt) dt.blocks = blocks; }, merge, tg);
}

/** decode every stem the session uses */
export function loadAll() {
  const srcs = new Set(session().tracks.flatMap((t) => [t.src, ...t.blocks.map((b) => b.src)]).filter(Boolean));
  for (const s of srcs) void engine.load(s).then(() => detectPending());
}

// ---- block edits ----------------------------------------------------------------------------------------

export const allBlocks = (s = session()) => s.tracks.flatMap((t) => t.blocks.map((b) => ({ b, t })));
const trackOf = (d: DawSession | Draft<DawSession>, blockId: string) => d.tracks.find((t) => t.blocks.some((b) => b.id === blockId));

/** split the selected blocks (or, with nothing selected, every block) at each time; a range splits its tracks at both ends */
export function splitAt(times: number[], only?: Set<string>) {
  const range = ui.range;
  const created = new Set<string>();
  editDaw((d) => {
    for (const t of d.tracks) {
      if (range && !range.tracks.includes(t.id)) continue;
      for (const at of times) {
        t.blocks = t.blocks.flatMap((b) => {
          if (only && !only.has(b.id) && !created.has(b.id)) return [b];
          const parts = splitBlock(b as DawBlock, at, uid('b'));
          if (!parts) return [b];
          created.add(parts[1].id);
          return parts;
        });
      }
    }
  });
  if (range) {
    // keep the pieces inside the range selected, ready to move or delete
    const s = session();
    dw.set({ sel: s.tracks.filter((t) => range.tracks.includes(t.id)).flatMap((t) => t.blocks.filter((b) => b.start >= range.a - 1e-6 && blockEnd(b) <= range.b + 1e-6).map((b) => b.id)) });
  } else if (only) dw.set({ sel: [...only, ...created] });
}

export function splitSmart() {
  const r = ui.range;
  if (r) return splitAt([r.a, r.b]);
  const t = engine.position();
  splitAt([t], ui.sel.length ? new Set(ui.sel) : undefined);
}

/** the selected blocks of each track (≥ 2) to join; `exact`: one block can replay the source as it is, else they must be baked */
export function joinPlan(ids: Iterable<string>): { groups: { track: DawTrack; blocks: DawBlock[]; exact: boolean }[]; error?: string } {
  const set = new Set(ids), groups: { track: DawTrack; blocks: DawBlock[]; exact: boolean }[] = [];
  for (const t of session().tracks) {
    const blocks = t.blocks.filter((b) => set.has(b.id)) as DawBlock[];
    if (blocks.length >= 2) groups.push({ track: t, blocks, exact: !('error' in joinBlocks(blocks)) });
  }
  return { groups, error: groups.length ? undefined : 'select two or more blocks on one track' };
}

/**
 * Join the selected blocks of each track into one block, keeping the pauses between them. Blocks still lined up with
 * their source become one longer block of the same file; anything else (moved apart, mixed gain) is baked into a new
 * WAV in the project, pauses as silence.
 */
export async function joinSelection(ids: Iterable<string> = ui.sel) {
  const { groups } = joinPlan(ids);
  if (!groups.length) return;
  const baked = new Map<string, { src: string; start: number; dur: number }>();
  const todo = groups.filter((g) => !g.exact);
  if (todo.length) {
    store.set({ busy: `Baking ${todo.length > 1 ? `${todo.length} tracks` : 'the blocks'} into one audio file…` });
    try {
      for (const g of todo) baked.set(g.blocks[0].id, await bakeBlocks(g.blocks, `${g.track.name} joined`, openDoc()?.dir));
      store.set({ busy: null });
    } catch (e: any) {
      store.set({ busy: `⚠ Join failed: ${e?.message ?? e}` });
      return;
    }
  }
  const gone = new Set(groups.flatMap((g) => g.blocks.map((b) => b.id))), first = new Map(groups.map((g) => [g.blocks[0].id, g]));
  const newId = new Map([...first.keys()].map((id) => [id, baked.has(id) ? uid('b') : id]));
  editDaw((d) => {
    for (const t of d.tracks) {
      t.blocks = t.blocks.flatMap((b) => {
        const g = first.get(b.id);
        if (g) {
          const bk = baked.get(b.id);
          if (bk) return [{ id: newId.get(b.id)!, src: bk.src, start: bk.start, offset: 0, dur: bk.dur }];
          return [(joinBlocks(g.blocks) as { block: DawBlock }).block];
        }
        return gone.has(b.id) ? [] : [b];
      });
    }
  }, { label: `Join ${gone.size} blocks` });
  dw.set({ sel: [...newId.values()], range: null });
  if (baked.size) loadAll();
}

/** delete the range (cut out of its tracks) or the selected blocks */
export function deleteSelection() {
  const r = ui.range;
  if (r) {
    editDaw((d) => { for (const t of d.tracks) if (r.tracks.includes(t.id)) t.blocks = carve(t.blocks as DawBlock[], r.a, r.b, () => uid('b')); }, { label: 'Cut out a range' });
    dw.set({ sel: [], range: null });
    return;
  }
  if (!ui.sel.length) return;
  const ids = new Set(ui.sel);
  editDaw((d) => { for (const t of d.tracks) t.blocks = t.blocks.filter((b) => !ids.has(b.id)); }, { label: ids.size > 1 ? `Delete ${ids.size} blocks` : 'Delete a block' });
  dw.set({ sel: [] });
}

/** after a move / trim / paste: the dropped blocks replace whatever they now cover on their track */
export function carveUnder(ids: Set<string>, merge?: string) {
  editDaw((d) => {
    for (const t of d.tracks) {
      const mine = t.blocks.filter((b) => ids.has(b.id)) as DawBlock[];
      if (!mine.length) continue;
      let rest = t.blocks.filter((b) => !ids.has(b.id)) as DawBlock[];
      for (const [a, b] of spans(mine)) rest = carve(rest, a, b, () => uid('b'));
      t.blocks = [...rest, ...mine].sort((x, y) => x.start - y.start);
    }
  }, merge);
}

// clipboard: blocks with their track index (relative to the first) and time (relative to the earliest)
let clip: { ti: number; b: DawBlock }[] = [];
export function copySelection(cut = false) {
  const s = session(), r = ui.range;
  let items: { ti: number; b: DawBlock }[] = [];
  if (r) {
    s.tracks.forEach((t, ti) => { if (r.tracks.includes(t.id)) items.push(...sliceRange(t.blocks, r.a, r.b, () => uid('b')).map((b) => ({ ti, b }))); });
  } else {
    const ids = new Set(ui.sel);
    s.tracks.forEach((t, ti) => t.blocks.forEach((b) => ids.has(b.id) && items.push({ ti, b })));
  }
  if (!items.length) return;
  const t0 = r ? r.a : Math.min(...items.map((x) => x.b.start)), ti0 = Math.min(...items.map((x) => x.ti));
  clip = items.map(({ ti, b }) => ({ ti: ti - ti0, b: { ...b, start: b.start - t0 } }));
  if (cut) deleteSelection();
  return clip.map(({ b }) => b);
}

/** paste at t, the clipboard's first track onto `base` (default: the focused track) */
export function paste(t: number, base?: number) {
  if (!clip.length) return;
  const s = session();
  const b0 = base ?? Math.max(0, s.tracks.findIndex((x) => x.id === ui.track));
  const ids = new Set<string>();
  const key = `daw-paste-${Date.now()}`;
  editDaw((d) => {
    for (const { ti, b } of clip) {
      const tr = d.tracks[Math.min(d.tracks.length - 1, b0 + ti)];
      if (!tr) continue;
      const nb = { ...b, id: uid('b'), start: +(t + b.start).toFixed(6) };
      ids.add(nb.id);
      tr.blocks.push(nb);
    }
  }, { merge: key, label: clip.length > 1 ? `Paste ${clip.length} blocks` : 'Paste' });
  carveUnder(ids, key);
  dw.set({ sel: [...ids], range: null });
}

/** duplicate the selection (or range) right after itself — by whole bars when snapping, so it stays on the beat */
export function duplicate() {
  const s = session(), r = ui.range;
  const sel = allBlocks(s).filter((x) => ui.sel.includes(x.b.id));
  if (!r && !sel.length) return;
  const start = r ? r.a : Math.min(...sel.map((x) => x.b.start));
  let len = (r ? r.b : Math.max(...sel.map((x) => blockEnd(x.b)))) - start;
  if (!r && ui.snap) {
    const info = dawTempo().at(start);
    const bar = (60 / (info.bpm || 120)) * (info.section?.beatsPerBar ?? 4);
    len = Math.ceil(len / bar - 1e-6) * bar;
  }
  const base = s.tracks.findIndex((t) => (r ? r.tracks.includes(t.id) : t.blocks.some((b) => ui.sel.includes(b.id))));
  copySelection();
  paste(start + len, Math.max(0, base));
  if (r) dw.set({ range: { ...r, a: r.b, b: r.b + len } });
}

/**
 * Sweep from `orig` (the session when the drag began): insert (dt > 0) or remove (dt < 0) time at `at` on every
 * track, or only on `only`.
 */
export function sweepFrom(orig: DawSession, at: number, dt: number, merge: string, only?: string) {
  editDaw((d) => {
    d.tracks.forEach((t, i) => {
      const o = orig.tracks.find((x) => x.id === t.id) ?? orig.tracks[i];
      if (!o || (only && t.id !== only)) return;
      t.blocks = shiftTime(o.blocks, at, dt, () => uid('b'));
    });
  }, merge);
}

export function selectAll() {
  dw.set({ sel: allBlocks().map((x) => x.b.id), range: null });
}

// ---- tracks / fx ----------------------------------------------------------------------------------------

export const editTrack = (id: string, fn: (t: Draft<DawTrack>) => void, merge?: string) =>
  editDaw((d) => { const t = d.tracks.find((x) => x.id === id); if (t) fn(t); }, merge);

export function removeTrack(id: string) {
  editDaw((d) => { d.tracks = d.tracks.filter((t) => t.id !== id); });
  if (ui.track === id) dw.set({ track: session().tracks[0]?.id ?? null });
}

export function moveTrack(id: string, dir: -1 | 1) {
  editDaw((d) => {
    const i = d.tracks.findIndex((t) => t.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= d.tracks.length) return;
    [d.tracks[i], d.tracks[j]] = [d.tracks[j], d.tracks[i]];
  });
}

/** drag-reorder: put `id` before / after the track `target` */
export function reorderTrack(id: string, target: string, after: boolean) {
  if (id === target) return;
  editDaw((d) => {
    const i = d.tracks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [t] = d.tracks.splice(i, 1);
    const j = d.tracks.findIndex((x) => x.id === target);
    if (j < 0) { d.tracks.splice(i, 0, t); return; }
    d.tracks.splice(after ? j + 1 : j, 0, t);
  }, { label: 'Reorder tracks' });
}

export function addFx(trackId: string, type: DawFxType) {
  const fx = newEffect(uid('fx'), type);
  editTrack(trackId, (t) => { t.fx.push(fx); });
  dw.set({ fxOpen: fx.id });
}

export const blockById = (id: string) => {
  for (const t of session().tracks) { const b = t.blocks.find((x) => x.id === id); if (b) return { t, b }; }
  return null;
};

export { trackOf };
