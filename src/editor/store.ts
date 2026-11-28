// Tiny external store: project document with undo/redo + UI state.
import { produce, type Draft } from 'immer';
import { useRef, useSyncExternalStore } from 'react';
import type { AudioData } from '../core/audio';
import { Tempo } from '../core/tempo';
import { emptyStoryboard } from '../core/storyboard';
import { auditionOf, containerOf } from '../core/timeline';
import type { MediaItem, Project, StockRef, Storyboard } from '../core/types';

export interface Selection {
  layerId?: string;
  maskId?: string;
  section?: number;
  shotId?: string;
  /** lyrics lane: a line, or one word of it */
  lyric?: { line: string; word?: number };
  /** extra selected layers (Ctrl/Shift+click) — layerId stays the primary one */
  layerIds?: string[];
  groupId?: string;
  /** a cut between two clips: the incoming clip's id (its transition, or the bare edge) */
  trans?: string;
}

/** a keyframe in the dopesheet: layer + param path ("p.<key>" | "m.<maskId>.<key>") + time */
export interface KeyRef {
  layer: string;
  path: string;
  t: number;
}

export type Mode = 'lyrics' | 'daw' | 'edit' | 'story' | 'find' | 'render';
export type SideTab = 'brief' | 'shot' | 'board' | 'ai';

export interface UIState {
  project: Project;
  media: MediaItem[];
  audio: AudioData | null;
  sel: Selection;
  playing: boolean;
  /** px per second */
  zoom: number;
  /** seconds at left edge of the timeline */
  scroll: number;
  snap: boolean;
  autoKey: boolean;
  useProxies: boolean;
  previewScale: number;
  inPoint: number | null;
  outPoint: number | null;
  loop: boolean;
  saveState: 'saved' | 'dirty' | 'saving' | 'error';
  canUndo: boolean;
  canRedo: boolean;
  taps: number[];
  /** editor stage: storyboard (pre-production) or full timeline editing */
  mode: Mode;
  sideTab: SideTab;
  /** draw the storyboard thumbs over the preview */
  sbOverlay: boolean;
  /** play candidate preview clips instead of stills in the overlay */
  sbMotion: boolean;
  /** long-running storyboard action (AI, search, download) */
  busy: string | null;
  /** run shown in the AI log tab (null = newest) */
  aiRun: string | null;
  /** thumbnail being hovered (enlarged floating preview) */
  hoverRef: { ref: StockRef; x: number; y: number; w: number; h: number } | null;
  /** clip shown big over the player */
  peek: StockRef | null;
  /** timeline shows only this group's layers (playback unchanged) */
  focusGroup: string | null;
  /** right-click menu on a footage thumbnail */
  footMenu: { x: number; y: number; ref: StockRef } | null;
  /** tracks expanded into dopesheet key rows */
  dope: string[];
  /** composition open in the timeline / player (null = the main one) */
  comp: string | null;
  /** how we got into the open comp: the compositions (and views) to go back to, outermost first */
  compTrail: { comp: string | null; t: number; zoom: number; scroll: number }[];
  /** media panel: highlighted item (footage id or `comp:<id>`) */
  mediaSel: string | null;
  /** targeted track (click a track head): new clips go there when it has room */
  trackSel: string | null;
  /** media scan in progress (Media panel progress bar) */
  scan: { phase: string; done: number; total: number; file: string } | null;
  /** the properties (right) panel is hidden */
  sideOff: boolean;
  /** timeline edit mode: normal (clips move alone) or ripple (later clips on every track follow moves, trims, deletes) */
  editMode: 'normal' | 'ripple';
  /** preview cache (previewCache.ts): on, how many seconds from the playhead, what the background render is doing */
  pcache: boolean;
  pcacheSecs: number;
  pcacheStatus: { phase: string; done: number; total: number; error: string } | null;
  /** optical flow jobs (server) — see flowActions.ts */
  flowJobs: import('./flowActions').FlowJobView[];
  /** selected keyframes (dopesheet) */
  keySel: KeyRef[];
  /** mesh deform overlay on the player: off, editing the mesh points, or keying the deform */
  meshEdit: 'off' | 'mesh' | 'animate';
  /** animate mode: drag falloff radius (source px); 0 = move one point */
  meshRadius: number;
}

type Listener = () => void;

class Store {
  state: UIState;
  private listeners = new Set<Listener>();
  private undo: Project[] = [];
  private redo: Project[] = [];
  private lastMerge: { key: string; at: number } | null = null;
  private saveTimer: any = null;
  /** time is kept outside the main state so playback doesn't re-render the world */
  time = 0;
  private timeListeners = new Set<Listener>();
  seekHandler: ((t: number) => void) | null = null;

  constructor(project: Project) {
    this.state = {
      project,
      media: [],
      audio: null,
      sel: {},
      playing: false,
      zoom: 12,
      scroll: 0,
      snap: true,
      autoKey: false,
      useProxies: true,
      previewScale: 0.5,
      inPoint: null,
      outPoint: null,
      loop: false,
      saveState: 'saved',
      canUndo: false,
      canRedo: false,
      taps: [],
      mode: !project.audio ? 'lyrics' : project.storyboard?.shots.length && !project.layers.some((l) => l.shot) ? 'story' : 'edit',
      sideTab: 'brief',
      sbOverlay: true,
      sbMotion: false,
      busy: null,
      aiRun: null,
      hoverRef: null,
      peek: null,
      focusGroup: null,
      footMenu: null,
      meshEdit: 'off',
      meshRadius: 120,
      dope: [],
      keySel: [],
      comp: null,
      compTrail: [],
      mediaSel: null,
      trackSel: null,
      scan: null,
      flowJobs: [],
      pcache: (() => { try { return localStorage.getItem('mv.pcache') === '1'; } catch { return false; } })(),
      pcacheSecs: (() => { try { return Number(localStorage.getItem('mv.pcache.secs')) || 10; } catch { return 10; } })(),
      pcacheStatus: null,
      editMode: (() => { try { return localStorage.getItem('mv.tl.editMode') === 'ripple' ? 'ripple' : 'normal'; } catch { return 'normal'; } })(),
      sideOff: (() => { try { return localStorage.getItem('mv.side.off') === '1'; } catch { return false; } })(),
    };
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  subscribeTime = (l: Listener) => {
    this.timeListeners.add(l);
    return () => void this.timeListeners.delete(l);
  };
  private emit() {
    // an undo (or a delete) can take away the open composition: fall back to the main timeline
    const c = this.state.comp;
    if (c && !this.state.project.comps?.some((x) => x.id === c)) {
      this.state = { ...this.state, comp: null, compTrail: [], sel: {}, keySel: [], dope: [] };
    }
    this.listeners.forEach((l) => l());
  }

  set(patch: Partial<UIState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  setTime(t: number) {
    if (t === this.time) return;
    this.time = t;
    this.timeListeners.forEach((l) => l());
  }

  /** length of the open composition (s) */
  get duration() {
    return containerOf(this.state.project, this.state.comp).duration;
  }

  /** seek the player (and the store) */
  seek(t: number) {
    const p = this.state.project;
    t = Math.max(0, Math.min(this.duration - 1 / p.fps, t));
    this.setTime(t);
    this.seekHandler?.(t);
  }

  /** Loop playback over [a, b] (A/B points), jump to A, optionally start playing. */
  loopRange(a: number, b: number, play = false) {
    const d = this.duration;
    const lo = Math.max(0, Math.min(a, b)), hi = Math.min(d, Math.max(a, b));
    if (hi - lo < 1 / this.state.project.fps) return;
    this.set({ inPoint: +lo.toFixed(3), outPoint: +hi.toFixed(3), loop: true });
    this.seek(lo);
    if (play) setTimeout(() => (window as any).__player?.play(), 50);
  }

  clearLoopRange() {
    this.set({ inPoint: null, outPoint: null });
  }

  /**
   * Mutate the project. `merge` coalesces rapid edits with the same key (slider drags) into one undo step.
   */
  edit(fn: (d: Draft<Project>) => void, merge?: string) {
    const before = this.state.project;
    const after = produce(before, fn);
    if (after === before) return;
    const now = Date.now();
    const coalesce = merge && this.lastMerge && this.lastMerge.key === merge && now - this.lastMerge.at < 1200;
    if (!coalesce) {
      this.undo.push(before);
      if (this.undo.length > 300) this.undo.shift();
    }
    this.lastMerge = merge ? { key: merge, at: now } : null;
    this.redo = [];
    this.state = { ...this.state, project: after, canUndo: true, canRedo: false, saveState: 'dirty' };
    this.emit();
    this.scheduleSave();
  }

  /** Mutate the storyboard (created on first use). */
  editSB(fn: (d: Draft<Storyboard>) => void, merge?: string) {
    this.edit((p) => {
      p.storyboard ??= emptyStoryboard();
      fn(p.storyboard);
    }, merge);
  }

  doUndo() {
    const p = this.undo.pop();
    if (!p) return;
    this.redo.push(this.state.project);
    this.lastMerge = null;
    this.state = { ...this.state, project: p, canUndo: this.undo.length > 0, canRedo: true, saveState: 'dirty' };
    this.emit();
    this.scheduleSave();
  }

  doRedo() {
    const p = this.redo.pop();
    if (!p) return;
    this.undo.push(this.state.project);
    this.state = { ...this.state, project: p, canUndo: true, canRedo: this.redo.length > 0, saveState: 'dirty' };
    this.emit();
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 700);
  }

  async save() {
    clearTimeout(this.saveTimer);
    this.set({ saveState: 'saving' });
    try {
      const r = await fetch('/api/project', { method: 'PUT', body: JSON.stringify(this.state.project, null, 1) });
      if (!r.ok) throw new Error(await r.text());
      if (this.state.saveState === 'saving') this.set({ saveState: 'saved' });
    } catch (e) {
      console.error(e);
      this.set({ saveState: 'error' });
    }
  }
}

export let store: Store;
export function initStore(p: Project) {
  store = new Store(p);
  return store;
}

/** shallow equality for selector results (arrays element-wise, plain objects key-wise) */
function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  if (Array.isArray(b) || Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is((a as any)[k], (b as any)[k]));
}

/**
 * Subscribe to a slice of the UI state. A selector that builds a fresh value each call (`?? []`, `.filter`, `{…}`)
 * would make useSyncExternalStore re-render forever; results that are shallow-equal to the last one keep the old
 * reference, so that can't happen.
 */
export function useStore<T>(sel: (s: UIState) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(store.subscribe, () => {
    const v = sel(store.state);
    if (last.current && shallowEqual(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  });
}

export function useTime(): number {
  return useSyncExternalStore(store.subscribeTime, () => store.time);
}

let tempoCache: { key: unknown; audio: unknown; tempo: Tempo } | null = null;
function songTempo(sections: Project['tempo'], audio: AudioData | null, duration: number): Tempo {
  if (!tempoCache || tempoCache.key !== sections || tempoCache.audio !== audio) {
    tempoCache = { key: sections, audio, tempo: new Tempo(sections, audio?.meta.beats ?? [], duration) };
  }
  return tempoCache.tempo;
}

/** song time at the open composition's local 0 (0 for the main one) */
export const compShift = (s: UIState = store.state) => (s.comp ? auditionOf(s.project, s.comp) : 0);

/** The tempo grid on the open composition's clock (a comp edited alone lines up with its audition point). */
export function useTempo(): Tempo {
  const sections = useStore((s) => s.project.tempo);
  const audio = useStore((s) => s.audio);
  const duration = useStore((s) => s.project.duration);
  const shift = useStore((s) => compShift(s));
  return songTempo(sections, audio, duration).shifted(shift);
}

/** the same, outside React (click handlers, shortcuts) */
export function tempoNow(): Tempo {
  const s = store.state;
  return songTempo(s.project.tempo, s.audio, s.project.duration).shifted(compShift(s));
}

/** the audio features on the open composition's clock */
export function useCompAudio(): AudioData | null {
  const audio = useStore((s) => s.audio);
  const shift = useStore((s) => compShift(s));
  return audio?.shifted(shift) ?? null;
}

export const fmtTime = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
