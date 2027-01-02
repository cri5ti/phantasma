// Tiny external store: project document with undo/redo + UI state.
import type { KeyView } from '../comp/chromaKey';
import { produce, type Draft } from 'immer';
import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import type { AudioData } from '../core/audio';
import { rewriteAssetsIn } from '../core/assets';
import { followSounds } from '../core/stems';
import { Tempo } from '../core/tempo';
import { alignProject, frameCount } from '../core/frames';
import { auditionOf, containerOf, syncAutoDuration } from '../core/timeline';
import { syncMaster } from '../core/storyboardScenes';
import { syncTemplates, templateOf } from '../core/templates';
import type { BoardItem, Layer, MediaItem, Project } from '../core/types';
import type { ActionEntry } from '../core/history';
import type { FirstArea } from '../core/areaMatch';
import type { Src } from './tracks';
import { attribute } from './history/scopes';
import { syncDawLyrics } from '../core/dawLyrics';
import { syncMainSheet, syncSheetFromTimed } from '../core/lyricSync';
import { getSetting } from './settingsStore';
import { outputOf, outputView } from '../core/output';

/**
 * Derived-state rules: run after every edit, inside the same action (so one undo step covers both). Each gets the
 * project before and after the edit and returns the project to keep. Pure functions (src/core).
 */
const RULES: ((before: Project, after: Project) => Project)[] = [(before, after) => alignProject(after, before), syncMainSheet, syncDawLyrics, syncSheetFromTimed, syncAutoDuration, syncMaster];

export interface Selection {
  layerId?: string;
  maskId?: string;
  /** a polygon of the selected path mask */
  shapeId?: string;
  section?: number;
  /** lyrics lane: a line, or one word of it */
  lyric?: { line: string; word?: number };
  /** every selected lyric line when several are (Ctrl/Shift+click) — `lyric` stays the primary one */
  lyricLines?: string[];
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

/** the stages, in top-bar order */
export const MODES = ['plan', 'lyrics', 'script', 'storyboard', 'daw', 'wave', '3d', 'poc', 'media', 'edit', 'render'] as const;
export type Mode = (typeof MODES)[number];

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
  /** how wide the timeline's lanes are, in px (0: it has not been on screen yet) */
  viewW: number;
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
  /** bumps whenever the action log changes (history panel) */
  histVer: number;
  taps: number[];
  /** the open stage (top-bar tabs) */
  mode: Mode;
  /** the stem audio the DAW stage has open (project.stems id); null: the song's session */
  stems: string | null;
  /** long-running action (AI, search, download) */
  busy: string | null;
  /** run shown in the AI log tab (null = newest) */
  aiRun: string | null;
  /** a clip of the open composition shown alone on the player, the others faded on the timeline */
  isolate: string | null;
  /** "Match shot" waiting for a click on the reference clip: the clips (ids) it will grade; `cut`: from the frames where the two clips meet */
  matchPick: { ids: string[]; cut: boolean } | null;
  /** the second marker: its frame is shown beside the playhead's (compare.ts). It belongs to the composition it was set in */
  compare: { comp: string | null; t: number } | null;
  /** …and the two are being matched by areas (areaMatch.ts); `first`: the area picked on one side, waiting for the other's */
  areas: { first: FirstArea | null } | null;
  /** the waveform monitor under the player (Scopes.tsx) */
  scopes: 'overlay' | 'parade' | 'time' | null;
  /** timeline shows only this group's layers (playback unchanged) */
  focusGroup: string | null;
  /** right-click menu on a footage thumbnail: send it to the Plan's default board */
  footMenu: { x: number; y: number; media: string } | null;
  /** tracks expanded into dopesheet key rows */
  dope: string[];
  /** keyframe diamonds on the clips: off = the selected ones, all, or of the Properties panel's current property */
  kfView: 'off' | 'all' | 'prop';
  /** params shown in the timeline's graph rows (dopesheet.ts graphId: track | param path) */
  graph: string[];
  /** the timeline shows one graph (the graph view), in place of the track rows */
  graphMode: boolean;
  /** params shown in the graph view (ids as in `graph`, chosen apart from the graphs under the tracks) */
  viewGraph: string[];
  /** that graph fits its value range to what is in view (off: the range set by hand) */
  graphAuto: boolean;
  /** composition open in the timeline / player (null = the main one) */
  comp: string | null;
  /** how we got into the open comp: the compositions (and views) to go back to, outermost first */
  compTrail: { comp: string | null; t: number; zoom: number; scroll: number }[];
  /** media panel: highlighted item (footage id or `comp:<id>`) */
  mediaSel: string | null;
  /** "place footage" mode (double-click in the Media panel): the source follows the pointer over the timeline until a click places it (Esc cancels) */
  placing: Src | null;
  /** targeted track (click a track head): new clips go there when it has room */
  trackSel: string | null;
  /** media scan in progress (Media panel progress bar) */
  scan: { phase: string; done: number; total: number; file: string } | null;
  /** the properties (right) panel is hidden */
  sideOff: boolean;
  /** timeline edit mode: normal (clips move alone) or ripple (later clips on every track follow moves, trims, deletes) */
  editMode: 'normal' | 'ripple';
  /** what the preview cache's background fill is doing (previewCache.ts; the fill and cache sizes are settings: cache.*, play.*) */
  pcacheStatus: { phase: string; done: number; total: number; error: string } | null;
  /** buffer mode: the next frames being made before playing on */
  buffering: { done: number; total: number } | null;
  /** why the preview's last frame couldn't be drawn (missing footage, an undecodable file), or null */
  previewProblem: string | null;
  /** background jobs (server/jobs.ts) — see jobs.ts */
  jobs: import('./jobs').JobView[];
  /** the generations in the Jobs panel: running, and ended but not dismissed — see jobs.ts */
  gens: import('../core/gen').GenRow[];
  /** selected keyframes (dopesheet) */
  keySel: KeyRef[];
  /** transform HUD on the player: move / scale / rotate the selected clip and its transform center with the mouse */
  xform: boolean;
  /** mesh deform overlay on the player: off, editing the mesh points, or keying the deform */
  meshEdit: 'off' | 'mesh' | 'animate';
  /** path mask editing on the player: points of the selected mask's polygons */
  maskEdit: boolean;
  /** the polygon being drawn point by point (its id) */
  maskDraw: string | null;
  /** green screen key on the player: picking the screen colour on a clip's raw footage, or looking at its matte */
  keyView: KeyView | null;
  /** motion track on the player (editor/TrackOverlay.tsx): drawing the shape on the source clip, or correcting the track where it drifts */
  trackEdit: { layer: string; fx: string; mode: 'draw' | 'fix' } | null;
  /** show the motion track's outline on the player while no track editing is open (remembered between sessions) */
  trackShow: boolean;
  /** Screen pin on the player (editor/ScreenOverlay.tsx): dragging the screen's four corners */
  screenEdit: { layer: string; fx: string } | null;
  /** the clip template open for editing, and the clip it is edited on: changes to that clip's settings go to every clip that uses it */
  tplEdit: { tpl: string; clip: string } | null;
  /** the "add effect" dropdown: where it hangs and the clips it adds to */
  fxMenu: { anchor: { left: number; right: number; top: number; bottom: number }; ids: string[]; opener?: Element } | null;
  /** animate mode: drag falloff radius (source px); 0 = move one point */
  meshRadius: number;
}

type Listener = () => void;

/** store.edit options: `merge` coalesces rapid edits with the same key (drags) into one action; `label` names it */
export interface EditOpts { merge?: string; label?: string; /** file it under this scope (bookkeeping edits, e.g. a snapshot's base pointer) */ scope?: string; /** `merge` names one gesture: however long it pauses, it stays one action */ whole?: boolean }
/** told when an edit tried to change what a clip's template sets, and it was put back (editor/templateActions.ts says so on screen) */
export const onTemplateBlock: { run: ((clips: Layer[]) => void) | null } = { run: null };

/** an action of the log and the project as it was right after it */
interface Step { e: ActionEntry; state: Project; /** its label was given, not derived (kept when later edits coalesce into it) */ named?: boolean }
/** how many undo steps are kept (Settings → Machine → Performance), read at use time */
const maxSteps = () => getSetting('perf.undoSteps');

// snap / auto-key / loop as they were last, when the person asks for that (Settings → General → Interface); kept per
// browser, like the other remembered view state
const TOGGLES_KEY = 'mv.toggles';
function rememberedToggles(): Partial<Pick<UIState, 'snap' | 'autoKey' | 'loop'>> {
  if (!getSetting('ui.rememberToggles')) return {};
  try {
    const j = JSON.parse(localStorage.getItem(TOGGLES_KEY) ?? '{}');
    const out: Partial<Pick<UIState, 'snap' | 'autoKey' | 'loop'>> = {};
    for (const k of ['snap', 'autoKey', 'loop'] as const) if (typeof j?.[k] === 'boolean') out[k] = j[k];
    return out;
  } catch { return {}; }
}
function rememberToggles(s: UIState) {
  if (!getSetting('ui.rememberToggles')) return;
  try { localStorage.setItem(TOGGLES_KEY, JSON.stringify({ snap: s.snap, autoKey: s.autoKey, loop: s.loop })); } catch { /* ignore */ }
}

class Store {
  state: UIState;
  private listeners = new Set<Listener>();
  /**
   * The action log (undo / redo / history panel): steps[0] is the state the session started from (or the oldest kept),
   * `ptr` the step the project is at. Undo / redo / jump move the pointer; a new edit drops the steps after it.
   */
  private steps: Step[];
  private ptr = 0;
  private seq = 0;
  private lastMerge: { key: string; at: number } | null = null;
  /** an outside agent acting (editor/mcpBridge.ts): the actions it makes say so in the history ("Agent · …") */
  actor: string | null = null;
  /** whose change the listeners are being told of; `app`: nobody's edit (a result arriving, a path that moved) */
  changedBy: 'person' | 'agent' | 'app' = 'app';
  /** edits may change the templates of the clips they touch, open or not (an agent that was told to, a job of a template's effect) */
  throughTemplates = false;
  /** clips an edit left alone since this was last emptied, because their template sets what it wanted to change */
  blocked: Layer[] = [];
  private saveTimer: any = null;
  /** time is kept outside the main state so playback doesn't re-render the world */
  time = 0;
  private timeListeners = new Set<Listener>();
  seekHandler: ((t: number) => void) | null = null;

  constructor(project: Project) {
    this.steps = [{ e: { id: 0, at: Date.now(), label: 'Opened the project', scopes: [], count: 1 }, state: project }];
    this.state = {
      project,
      media: [],
      audio: null,
      sel: {},
      playing: false,
      zoom: 12,
      scroll: 0,
      viewW: 0,
      snap: true,
      autoKey: false,
      loop: false,
      ...rememberedToggles(),
      // a project's saved view (viewState.ts applyView) replaces these; the settings are for a project opened the first time
      useProxies: getSetting('preview.proxies'),
      previewScale: getSetting('preview.scale'),
      inPoint: null,
      outPoint: null,
      saveState: 'saved',
      canUndo: false,
      canRedo: false,
      histVer: 0,
      taps: [],
      mode: !project.audio && project.settings?.['audio.mainSong'] !== false ? 'lyrics' : 'edit',
      stems: null,
      busy: null,
      aiRun: null,
      isolate: null,
      matchPick: null,
      compare: null,
      areas: null,
      scopes: null,
      focusGroup: null,
      footMenu: null,
      xform: (() => { try { return localStorage.getItem('mv.xform') === '1'; } catch { return false; } })(),
      meshEdit: 'off',
      maskEdit: false,
      maskDraw: null,
      keyView: null,
      trackEdit: null,
      screenEdit: null,
      trackShow: (() => { try { return localStorage.getItem('mv.track.show') !== '0'; } catch { return true; } })(),
      tplEdit: null,
      fxMenu: null,
      meshRadius: 120,
      dope: [],
      kfView: 'off',
      graph: [],
      graphMode: false,
      viewGraph: [],
      graphAuto: true,
      keySel: [],
      comp: null,
      compTrail: [],
      mediaSel: null,
      placing: null,
      trackSel: null,
      scan: null,
      jobs: [],
      gens: [],
      pcacheStatus: null,
      buffering: null,
      previewProblem: null,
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
      this.state = { ...this.state, comp: null, compTrail: [], sel: {}, keySel: [], dope: [], graph: [], viewGraph: [] };
    }
    if (this.state.stems && !this.state.project.stems?.[this.state.stems]) this.state = { ...this.state, stems: null };
    // isolation ends with its clip: deleted, undone, or another composition opened
    const iso = this.state.isolate;
    if (iso && !containerOf(this.state.project, this.state.comp).layers.some((l) => l.id === iso)) this.state = { ...this.state, isolate: null };
    // a template is edited on one clip: another selection closes it, and so does undoing its way out of the clip
    const ed = this.state.tplEdit;
    if (ed && (this.state.sel.layerId !== ed.clip || templateOf(this.state.project, containerOf(this.state.project, this.state.comp).layers.find((l) => l.id === ed.clip))?.id !== ed.tpl)) this.state = { ...this.state, tplEdit: null, trackEdit: null, screenEdit: null, keyView: null, maskEdit: false, maskDraw: null };
    this.listeners.forEach((l) => l());
  }

  private emitAs(by: 'person' | 'agent') {
    this.changedBy = by;
    try { this.emit(); } finally { this.changedBy = 'app'; }
  }

  set(patch: Partial<UIState>) {
    this.state = { ...this.state, ...patch };
    if ('snap' in patch || 'autoKey' in patch || 'loop' in patch) rememberToggles(this.state);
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

  /** seek the player (and the store): the playhead is always on a frame */
  seek(t: number) {
    const fps = outputOf(this.state.project, this.state.comp).fps;
    t = Math.max(0, Math.min(frameCount(this.duration, fps) - 1, Math.round(t * fps))) / fps;
    this.setTime(t);
    this.seekHandler?.(t);
  }

  /** Loop playback over [a, b] (A/B points), jump to A, optionally start playing. */
  loopRange(a: number, b: number, play = false) {
    const d = this.duration;
    const lo = Math.max(0, Math.min(a, b)), hi = Math.min(d, Math.max(a, b));
    if (hi - lo < 1 / outputOf(this.state.project, this.state.comp).fps) return;
    this.set({ inPoint: +lo.toFixed(3), outPoint: +hi.toFixed(3), loop: true });
    this.seek(lo);
    if (play) setTimeout(() => (window as any).__player?.play(), 50);
  }

  clearLoopRange() {
    this.set({ inPoint: null, outPoint: null });
  }

  /**
   * Mutate the project: one action in the log (labelled automatically from what changed — see history/scopes.ts — or
   * by `label`). `merge` (or opts.merge) coalesces rapid edits with the same key (slider drags) into one action.
   */
  edit(fn: (d: Draft<Project>) => void, opts?: string | EditOpts) {
    const merge = typeof opts === 'string' ? opts : opts?.merge;
    const label0 = typeof opts === 'object' ? opts.label : undefined;
    const by = (l: string) => (this.actor && !l.startsWith(`${this.actor} · `) ? `${this.actor} · ${l}` : l);
    const label = label0 !== undefined ? by(label0) : undefined;
    const own = typeof opts === 'object' ? opts.scope : undefined;
    const attr = (x: Project, y: Project) => { const r = attribute(x, y, merge); return own ? { ...r, scopes: [own, ...r.scopes.filter((s) => s !== own && s !== 'project')] } : r; };
    const before = this.state.project;
    let after = produce(before, fn);
    if (after === before) return;
    // first what the clips' templates set (the rules after it then see the clips as they will be)
    const ed = this.state.tplEdit;
    const tpl = syncTemplates(after, before, this.throughTemplates ? true : ed?.tpl ?? null, ed?.clip);
    after = tpl.project;
    for (const rule of RULES) after = rule(before, after);
    if (tpl.blocked.length) { this.blocked.push(...tpl.blocked); onTemplateBlock.run?.(tpl.blocked); }
    if (after === before) return; // less than a frame: nothing changed
    const now = Date.now();
    const coalesce = merge && this.lastMerge && this.lastMerge.key === merge && ((typeof opts === 'object' && opts.whole) || now - this.lastMerge.at < 1200) && this.ptr === this.steps.length - 1 && this.ptr > 0;
    if (coalesce) {
      // the coalesced action describes the whole run: from the state before its first edit
      const step = this.steps[this.ptr];
      const a = attr(this.steps[this.ptr - 1].state, after);
      step.state = after;
      step.e = { ...step.e, at: now, count: step.e.count + 1, scopes: a.scopes, label: label ?? (step.named ? step.e.label : by(a.label)) };
      if (label) step.named = true;
    } else {
      this.steps.splice(this.ptr + 1);
      const a = attr(before, after);
      this.steps.push({ e: { id: ++this.seq, at: now, label: label ?? by(a.label), scopes: a.scopes, merge, count: 1 }, state: after, named: !!label });
      while (this.steps.length > maxSteps()) this.steps.shift(); // a lowered setting trims at the next edit
      this.ptr = this.steps.length - 1;
    }
    this.lastMerge = merge ? { key: merge, at: now } : null;
    this.state = { ...this.state, project: after, canUndo: this.ptr > 0, canRedo: false, saveState: 'dirty', histVer: this.state.histVer + 1 };
    this.emitAs(this.actor || label0?.startsWith('AI · ') ? 'agent' : 'person');
    this.scheduleSave();
  }

  /**
   * A change that is not the person's: something arriving from outside (a generation finishing). It is written into
   * every state of the log it applies to, so it adds no action and undo / redo never take it back.
   */
  amend(fn: (d: Draft<Project>) => void) {
    let changed = false;
    for (const step of this.steps) {
      const next = produce(step.state, fn);
      if (next !== step.state) { step.state = next; changed = true; }
    }
    if (!changed) return;
    this.state = { ...this.state, project: this.steps[this.ptr].state, saveState: 'dirty', histVer: this.state.histVer + 1 };
    this.emit();
    this.scheduleSave();
  }

  /** the action log and where the project is in it */
  get actions(): { entries: ActionEntry[]; ptr: number } {
    return { entries: this.steps.map((s) => s.e), ptr: this.ptr };
  }

  /** move to any point of the log (undo / redo several steps at once) */
  jump(i: number) {
    i = Math.max(0, Math.min(this.steps.length - 1, i));
    if (i === this.ptr) return;
    this.ptr = i;
    this.lastMerge = null;
    this.state = { ...this.state, project: this.steps[i].state, canUndo: i > 0, canRedo: i < this.steps.length - 1, saveState: 'dirty', histVer: this.state.histVer + 1 };
    this.emitAs(this.actor ? 'agent' : 'person');
    this.scheduleSave();
  }

  /** note on the current action that a snapshot was saved here */
  markSnapshot(scope: string, name: string) {
    const e = this.steps[this.ptr].e;
    e.snaps = [...(e.snaps ?? []), { scope, name }];
    this.set({ histVer: this.state.histVer + 1 });
  }

  /** Mutate the Plan's default board (created on first use). */
  editMain(fn: (d: Draft<{ board: BoardItem[] }>) => void, merge?: string) {
    this.edit((p) => {
      p.plan ??= { boards: [] };
      fn((p.plan.main ??= { board: [] }) as Draft<{ board: BoardItem[] }>);
    }, merge);
  }

  doUndo() {
    this.jump(this.ptr - 1);
  }

  doRedo() {
    this.jump(this.ptr + 1);
  }

  /** pictures of the Plan moved on disk (a board's pictures are filed in its folder, a renamed board's folder follows: server/boardFiles.ts): the
   *  paths in the cards — and in the undo steps, so undoing does not bring back a path that has no file — follow, quietly: not an edit */
  follow(remap: [string, string][]) {
    const m = new Map(remap);
    const to = (p: string) => m.get(p);
    const memo = new WeakMap<object, unknown>();
    const fix = (p: Project): Project => {
      const plan = p.plan && rewriteAssetsIn(p.plan, to, memo), poc = p.poc && rewriteAssetsIn(p.poc, to, memo); // (the POC stage's scenes name the Plan's pictures)
      return plan === p.plan && poc === p.poc ? p : { ...p, plan, ...(poc ? { poc } : {}) };
    };
    this.steps = this.steps.map((s) => { const state = fix(s.state); return state === s.state ? s : { ...s, state }; });
    this.state = { ...this.state, project: this.steps[this.ptr]?.state ?? fix(this.state.project) };
    this.set({});
  }

  /** sound files (or folders of them) moved on disk ([from, to] each): the clips, DAW blocks, stem audios and Wave edits that play them
   *  follow, in the undo steps too. Not an edit, but saved: phantasma.json names sounds by their path */
  followSounds(remap: [string, string][]) {
    if (!remap.length) return;
    const memo = new WeakMap<object, unknown>();
    this.steps = this.steps.map((s) => { const state = followSounds(s.state, remap, memo); return state === s.state ? s : { ...s, state }; });
    const project = this.steps[this.ptr].state;
    if (project === this.state.project) return;
    this.state = { ...this.state, project, saveState: 'dirty' };
    this.emit();
    this.scheduleSave();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), getSetting('perf.autosaveMs')); // Settings → Machine → Performance
  }

  async save() {
    clearTimeout(this.saveTimer);
    this.set({ saveState: 'saving' });
    try {
      const r = await fetch('api/project', { method: 'PUT', body: JSON.stringify(this.state.project, null, 1) });
      if (!r.ok) throw new Error(await r.text());
      const done = await r.json().catch(() => null);
      if (Array.isArray(done?.remap) && done.remap.length) this.follow(done.remap);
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

/** Parts of the page that are under another screen (the editor's panels while the Plan, Lyrics, DAW… stage is open) are
 *  frozen: they keep what they last showed and do not follow the store, so a card dragged on a board does not redraw the
 *  inspector and timeline nobody can see. They catch up in one render when the screen is gone. */
export const Frozen = createContext(false);
const idle = () => () => {};

/**
 * Subscribe to a slice of the UI state. A selector that builds a fresh value each call (`?? []`, `.filter`, `{…}`)
 * would make useSyncExternalStore re-render forever; results that are shallow-equal to the last one keep the old
 * reference, so that can't happen.
 */
export function useStore<T>(sel: (s: UIState) => T): T {
  const last = useRef<{ v: T } | null>(null);
  const frozen = useContext(Frozen);
  return useSyncExternalStore(frozen ? idle : store.subscribe, () => {
    if (frozen && last.current) return last.current.v;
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

/** the closest the timeline zooms in (px per second): a frame 60 px wide */
export const maxZoom = (fps: number) => Math.max(600, fps * 60);

/** m:ss.ss, always: text that is parsed back, file names, lengths off the song's clock */
export const fmtSecs = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

/**
 * A time on the open composition's clock, as the person chose to see times (Settings → General → Interface):
 * m:ss.ss, timecode HH:MM:SS:FF or frames at the project's frame rate, or bar.beat.sixteenth from the tempo map
 * (as the DAW counts: bars from each tempo section's downbeat).
 */
export const fmtTime = (t: number) => {
  const how = getSetting('ui.timeFormat');
  if (how === 'seconds') return fmtSecs(t);
  const s = store as typeof store | undefined;
  if (!s) return fmtSecs(t);
  if (how === 'bars') {
    const i = tempoNow().at(t + 1e-6);
    return `${i.barIndex + 1}.${i.beatInBar + 1}.${Math.floor(i.phase * 4) + 1}`;
  }
  const rate = outputOf(s.state.project, s.state.comp).fps, fps = rate > 0 ? rate : 30;
  const f = Math.round(t * fps);
  if (how === 'frames') return String(f);
  const r = Math.round(fps), a = Math.abs(f), p2 = (n: number) => String(n).padStart(2, '0');
  const secs = Math.floor(a / r);
  return `${f < 0 ? '-' : ''}${p2(Math.floor(secs / 3600))}:${p2(Math.floor(secs / 60) % 60)}:${p2(secs % 60)}:${p2(a % r)}`;
};

/** a length (not a place on the song): as fmtTime, but in seconds when times are shown as bars */
export const fmtLen = (t: number) => (getSetting('ui.timeFormat') === 'bars' ? fmtSecs(t) : fmtTime(t));

/** the size and frame rate of the open timeline (a composition can have its own) */
export const outOf = (s: Pick<UIState, 'project' | 'comp'>) => outputOf(s.project, s.comp);
export const outNow = () => outOf(store.state);
/** the project with the open timeline's output in place of its own */
export const viewNow = () => outputView(store.state.project, store.state.comp);
