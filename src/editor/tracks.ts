// Timeline editing on tracks: the open composition, clip placement, track operations, nesting (precompose),
// compositions as media, and the media → timeline drag source. Pure model rules live in core/timeline.ts.
import { onFrame, during } from '../core/frames';
import type { Draft } from 'immer';
import { shiftLayerKeys } from '../core/effects';
import { shiftKeys } from '../core/params';
import { newCompLayer, newMediaLayer, uid } from '../core/project';
import { isRemapped, sourceTime } from '../core/remap';
import {
  canNest, compactTracks, compOffset, compPath, compTree, compUses, containerOf, insertIndex, isAudioClip, isAudioTrack, newComp, newTrack, rippleDeleteShift, rippleSet, trackFree, type Container,
} from '../core/timeline';
import type { Comp, Layer, MediaItem, ParamMap, Project, Track } from '../core/types';
import { addAudioClips } from './clipSoundActions';
import { store, outNow } from './store';
import { getSetting } from './settingsStore';
import { compOutput, outputOf } from '../core/output';

// ---- the open composition ------------------------------------------------------------------------------------

/** the composition the timeline shows (read) */
export const cur = (p: Project = store.state.project): Container => containerOf(p, store.state.comp);

/** edit the open composition (one undo step, like store.edit) */
export function editCur(fn: (c: Draft<Container>, p: Draft<Project>) => void, merge?: string) {
  store.edit((p) => fn(containerOf(p, store.state.comp) as Draft<Container>, p), merge);
}

export const findClip = (id: string | undefined, p: Project = store.state.project) => (id ? cur(p).layers.find((l) => l.id === id) : undefined);

/** where new clips go first: the targeted track, else the selected clip's track */
function selTrack(): string | undefined {
  const s = store.state;
  if (s.trackSel && cur().tracks.some((t) => t.id === s.trackSel)) return s.trackSel;
  return findClip(s.sel.layerId)?.track;
}

/** shift a clip's keyframes (its masks' and effects' too) by dt */
export const shiftClipKeys = shiftLayerKeys;

/**
 * Add a clip to the open composition and select it.
 * - `track`: exactly there (an overlap with a clip on it becomes a transition)
 * - `newTrackAt`: on a new track inserted at that index (0 = bottom)
 * - neither: on the selected clip's track (else the top one) when the span is free there, else a new track above it
 */
export function placeClip(l: Layer, at: { track?: string; newTrackAt?: number } = {}) {
  placeClips([l], at);
}

// ---- edit modes ---------------------------------------------------------------------------------------------

export function setEditMode(m: 'normal' | 'ripple') {
  store.set({ editMode: m });
  try { localStorage.setItem('mv.tl.editMode', m); } catch { /* ignore */ }
}

/**
 * Add a run of clips (made for one stretch of time) on a single track of composition `comp`, as one undo step.
 * `at` as in placeClip; with neither, the targeted track is used only when it is free for the whole run.
 * `comp` may no longer be the open one (the clips' files took a while to arrive): then the view is left alone.
 */
export function placeClips(ls: Layer[], at: { track?: string; newTrackAt?: number } = {}, comp: string | null = store.state.comp) {
  if (!ls.length) return;
  if (comp && !store.state.project.comps?.some((c) => c.id === comp)) return; // deleted meanwhile
  const here = comp === store.state.comp;
  const pref = here ? selTrack() : undefined;
  const a = Math.min(...ls.map((l) => l.start)), b = Math.max(...ls.map((l) => l.end));
  store.edit((p) => {
    const c = containerOf(p, comp) as Draft<Container>;
    // audio clips go on audio tracks, everything else on video tracks
    const audio = ls.every(isAudioClip);
    const kind = audio ? 'audio' : undefined;
    const mine = c.tracks.filter((t) => isAudioTrack(t) === audio);
    let id: string;
    if (at.newTrackAt !== undefined || !mine.length) {
      const t = newTrack(c, undefined, kind);
      c.tracks.splice(insertIndex(c, kind, at.newTrackAt ?? (audio ? 0 : c.tracks.length)), 0, t);
      id = t.id;
    } else if (at.track && mine.some((t) => t.id === at.track)) {
      id = at.track;
    } else {
      const base = pref && mine.some((t) => t.id === pref) ? pref : mine[mine.length - 1].id;
      if (trackFree(c as Container, base, a, b)) id = base;
      else {
        const t = newTrack(c, undefined, kind);
        c.tracks.splice(c.tracks.findIndex((x) => x.id === base) + 1, 0, t);
        id = t.id;
      }
    }
    for (const l of ls) { l.track = id; c.layers.push(l as Draft<Layer>); }
  });
  if (here) store.set({ sel: { layerId: ls[0].id, layerIds: ls.length > 1 ? ls.map((l) => l.id) : undefined } });
}

/** shift clips (and their keys) by dt inside an edit */
export function shiftClips(c: Draft<Container>, ids: Set<string>, dt: number) {
  if (!dt) return;
  for (const x of c.layers) {
    if (!ids.has(x.id)) continue;
    x.start = +(x.start + dt).toFixed(4);
    x.end = +(x.end + dt).toFixed(4);
    shiftClipKeys(x as any, dt);
  }
}

/**
 * Delete clips; in ripple mode everything after each one (all tracks) moves back by its length (or to where the next
 * clip on its track closes the gap, keeping crossfades) — as far as the clips that stay allow. Latest first, so each
 * pull-back sees the final positions.
 */
export function deleteClips(ids: string[], ripple = store.state.editMode === 'ripple') {
  const gone = new Set(ids);
  editCur((c) => {
    const del = c.layers.filter((l) => gone.has(l.id)).sort((a, b) => b.start - a.start);
    if (ripple) {
      for (const l of del) {
        c.layers = c.layers.filter((x) => x.id !== l.id);
        const after = rippleSet(c as Container, l.start, gone, false);
        shiftClips(c, after, rippleDeleteShift(c as Container, l as Layer, after));
      }
    } else c.layers = c.layers.filter((l) => !gone.has(l.id));
    c.groups?.forEach((g) => { g.layerIds = g.layerIds.filter((x) => !gone.has(x)); });
    if (c.groups) c.groups = c.groups.filter((g) => g.layerIds.length);
  });
  store.set({ sel: {} });
}

// ---- tracks -------------------------------------------------------------------------------------------------

export function addTrack(index: number, name?: string, kind?: 'audio'): string {
  let id = '';
  editCur((c) => {
    const t = newTrack(c, name, kind);
    id = t.id;
    c.tracks.splice(insertIndex(c, kind, index), 0, t);
  });
  return id;
}

/** remove a track with its clips */
export function deleteTrack(id: string) {
  editCur((c) => {
    const gone = new Set(c.layers.filter((l) => l.track === id).map((l) => l.id));
    c.layers = c.layers.filter((l) => !gone.has(l.id));
    c.tracks = c.tracks.filter((t) => t.id !== id);
    if (!c.tracks.some((t) => !isAudioTrack(t))) c.tracks.push(newTrack(c));
    c.groups?.forEach((g) => { g.layerIds = g.layerIds.filter((x) => !gone.has(x)); });
    if (c.groups) c.groups = c.groups.filter((g) => g.layerIds.length);
  });
  const sel = store.state.sel.layerId;
  if (sel && !findClip(sel)) store.set({ sel: {} });
}

/** move a track to a new index (0 = bottom) */
export function moveTrack(id: string, to: number) {
  editCur((c) => {
    const from = c.tracks.findIndex((t) => t.id === id);
    if (from < 0) return;
    const [t] = c.tracks.splice(from, 1);
    c.tracks.splice(insertIndex(c, t.kind, to), 0, t);
  });
}

export function editTrack(id: string, fn: (t: Draft<Track>) => void, merge?: string) {
  editCur((c) => { const t = c.tracks.find((x) => x.id === id); if (t) fn(t); }, merge);
}

/** pack the open composition onto the fewest tracks without changing what renders */
export function compact() {
  editCur((c) => compactTracks(c as Container));
}

// ---- media sources (footage + compositions) ------------------------------------------------------------------

export type Src = { kind: 'media'; id: string } | { kind: 'comp'; id: string };

/** HTML5 drag data type for media panel → timeline drags; the source itself is kept here (dragover can't read data) */
export const DND_SRC = 'application/x-mv-src';
export let dragSrc: Src | null = null;
export const setDragSrc = (s: Src | null) => { dragSrc = s; };

export const srcKey = (s: Src) => (s.kind === 'comp' ? `comp:${s.id}` : s.id);

/** natural length of a source when dropped at t: a video / comp at its own length, an image to the section end (or a set length) */
export function srcSpan(src: Src, t: number, comp: string | null = store.state.comp): [number, number] {
  const s = store.state, p = s.project;
  const dur = containerOf(p, comp).duration, { fps } = outputOf(p, comp);
  if (src.kind === 'comp') {
    const c = p.comps?.find((x) => x.id === src.id);
    return [t, t + Math.max(0.1, c?.duration ?? 4)];
  }
  const m = s.media.find((x) => x.id === src.id);
  if (m?.kind === 'audio' && m.duration > 0) return [t, t + m.duration]; // a sound: all of it
  // footage: the whole frames it has
  if (m?.kind === 'video' && m.duration > 0) return [t, t + Math.max(1, Math.floor(m.duration * fps + 0.01)) / fps];
  // images: to the end of the song section under t (main timeline), else a fixed length (Settings → Stages → Edit)
  const sec = !comp && getSetting('edit.stillToSection') ? p.tempo.find((x) => t >= x.start && t < x.end) : undefined;
  return [t, onFrame(Math.min(Math.max(dur, t + 0.5), sec && sec.end - t >= 0.5 ? sec.end : t + getSetting('edit.stillSecs')), fps)];
}

export function srcName(src: Src): string {
  const p = store.state.project;
  return src.kind === 'comp' ? p.comps?.find((c) => c.id === src.id)?.name ?? '?' : src.id;
}

/** can this source go into the open composition? (a comp can't contain itself) */
export const canPlace = (src: Src) => src.kind !== 'comp' || canNest(store.state.project, store.state.comp, src.id);

/** a sound file of the media folders: it becomes an audio clip on an audio track, not a picture clip */
export const isSound = (src: Src) => src.kind === 'media' && store.state.media.find((x) => x.id === src.id)?.kind === 'audio';

/** put a sound file of the media list on the open timeline as an audio clip at `at` (on `track` when it is an audio track with room) */
export function placeSound(src: Src, at: number, track?: string) {
  const m = src.kind === 'media' ? store.state.media.find((x) => x.id === src.id) : undefined;
  if (m?.kind !== 'audio') return;
  const c = containerOf(store.state.project, store.state.comp);
  void addAudioClips([m.src], { at, track: c.tracks.find((x) => x.id === track && x.kind === 'audio') ? track : undefined });
}

export function clipFromSrc(src: Src, start: number, end?: number): Layer | null {
  const p = store.state.project;
  if (src.kind === 'comp') {
    const c = p.comps?.find((x) => x.id === src.id);
    if (!c || !canPlace(src)) return null;
    return newCompLayer(c, start, end ?? start + c.duration);
  }
  const m = store.state.media.find((x) => x.id === src.id);
  if (!m || m.kind === 'audio') return null;
  return newMediaLayer(m, start, end ?? srcSpan(src, start)[1]);
}

/** media panel click / Enter: at the playhead, on the selected clip's track when free */
export function insertSrc(src: Src) {
  if (isSound(src)) { placeSound(src, store.time, findClip(store.state.sel.layerId)?.track); return; }
  const [a, b] = srcSpan(src, store.time);
  const l = clipFromSrc(src, a, b);
  if (l) placeClip(l);
}

/** Swap the source a clip shows (keeps its timing, transform, keys, masks). Generators can't be swapped. */
export function replaceSource(layerId: string, src: Src) {
  const l = findClip(layerId);
  if (!l || l.kind === 'gen' || !canPlace(src)) return false;
  const m = src.kind === 'media' ? store.state.media.find((x) => x.id === src.id) : undefined;
  if (src.kind === 'media' && (!m || m.kind === 'audio')) return false;
  editCur((c) => {
    const x = c.layers.find((y) => y.id === layerId);
    if (!x) return;
    const oldName = x.kind === 'comp' ? store.state.project.comps?.find((k) => k.id === x.comp)?.name : x.media;
    const rename = x.name === oldName;
    if (src.kind === 'comp') { x.kind = 'comp'; x.comp = src.id; delete x.media; }
    else { x.kind = m!.kind; x.media = src.id; delete x.comp; }
    if (rename) x.name = srcName(src);
  });
  return true;
}

/** which source a clip links to (footage or composition) */
export const clipSrc = (l: Layer): Src | null => (l.kind === 'comp' && l.comp ? { kind: 'comp', id: l.comp } : l.media ? { kind: 'media', id: l.media } : null);

// ---- isolation --------------------------------------------------------------------------------------------------

/** show a clip alone on the player; a playhead off the clip moves onto it (to `at`, else its start) */
export function isolateClip(id: string, at?: number) {
  const l = findClip(id);
  if (!l) return;
  store.set({ isolate: id, sel: { layerId: id }, keySel: [] });
  if (!during(store.time, l.start, l.end)) store.seek(Math.max(l.start, Math.min(l.end - 1 / outNow().fps, at ?? l.start)));
}

export const exitIsolation = () => store.set({ isolate: null });

// ---- compositions -----------------------------------------------------------------------------------------------

/** a new empty composition (length: the A/B range, else Settings → Stages → Edit); returns its id */
export function createComp(name?: string, duration?: number): string {
  const s = store.state;
  const d = duration ?? (s.inPoint !== null && s.outPoint !== null && s.outPoint > s.inPoint ? s.outPoint - s.inPoint : getSetting('edit.compSecs'));
  const c = newComp(s.project, name, +d.toFixed(3));
  store.edit((p) => { (p.comps ??= []).push(c as Draft<Comp>); });
  store.set({ mediaSel: `comp:${c.id}` });
  return c.id;
}

export function editComp(id: string, fn: (c: Draft<Comp>) => void, merge?: string) {
  store.edit((p) => { const c = p.comps?.find((x) => x.id === id); if (c) fn(c); }, merge);
}

export function renameComp(id: string, name: string) {
  store.edit((p) => {
    const c = p.comps?.find((x) => x.id === id);
    if (!c) return;
    // clips still named after the comp follow the rename
    for (const k of [p, ...(p.comps ?? [])]) for (const l of k.layers) if (l.kind === 'comp' && l.comp === id && l.name === c.name) l.name = name;
    c.name = name;
  }, `comp-name-${id}`);
}

/**
 * Duplicate a timeline into a new composition of its own: a composition (id) or the main timeline (null; its length is the
 * project's). Every clip, track, group and mask gets a fresh id; compositions the clips place stay shared, not copied.
 * Returns the new composition's id.
 */
export function duplicateComp(id: string | null): string | null {
  const p = store.state.project;
  const from: Container | undefined = id ? p.comps?.find((x) => x.id === id) : p;
  if (!from) return null;
  const copy: Comp = {
    ...JSON.parse(JSON.stringify({ tracks: from.tracks, layers: from.layers, groups: from.groups, background: id ? (from as Comp).background : p.background, resample: from.resample })),
    id: uid('c'),
    name: '',
    duration: id ? (from as Comp).duration : p.duration,
  };
  if (id) {
    const f = from as Comp;
    copy.color = f.color;
    for (const k of ['width', 'height', 'fps'] as const) if (f[k]) copy[k] = f[k];
  }
  // a storyboard follows its script: its copy is an ordinary timeline (kind and links to the script dropped)
  const names = new Set(p.comps?.map((x) => x.name));
  const base = id ? (from as Comp).name : 'Main';
  copy.name = `${base} copy`;
  for (let n = 2; names.has(copy.name); n++) copy.name = `${base} copy ${n}`;
  if (!copy.groups?.length) delete copy.groups;
  const tracks = new Map(copy.tracks.map((t) => [t.id, uid('t')]));
  copy.tracks.forEach((t) => { t.id = tracks.get(t.id)!; });
  const ids = new Map(copy.layers.map((l) => [l.id, uid()]));
  copy.layers.forEach((l) => {
    l.id = ids.get(l.id)!;
    if (l.track) l.track = tracks.get(l.track) ?? l.track;
    l.masks?.forEach((m) => (m.id = uid('m')));
    if (l.sound?.split) l.sound.split = ids.get(l.sound.split) ?? l.sound.split;
    if (id && (from as Comp).kind === 'storyboard') { delete l.script; delete l.anchor; }
  });
  copy.groups?.forEach((g) => { g.id = uid('g'); g.layerIds = g.layerIds.map((x) => ids.get(x) ?? x); });
  store.edit((d) => { (d.comps ??= []).push(copy as Draft<Comp>); }, { label: `Duplicate ${id ? 'a timeline' : 'the main timeline'}` });
  store.set({ mediaSel: `comp:${copy.id}` });
  return copy.id;
}

/** duplicate a timeline and open the copy */
export function duplicateTimeline(id: string | null): string | null {
  const n = duplicateComp(id);
  if (n) showComp(n);
  return n;
}

/** delete a composition and every clip that places it */
export function deleteComp(id: string) {
  if (store.state.comp === id || store.state.compTrail.some((x) => x.comp === id)) exitComp(0);
  store.edit((p) => {
    p.comps = (p.comps ?? []).filter((c) => c.id !== id);
    for (const k of [p, ...p.comps]) {
      const gone = new Set(k.layers.filter((l) => l.kind === 'comp' && l.comp === id).map((l) => l.id));
      if (!gone.size) continue;
      k.layers = k.layers.filter((l) => !gone.has(l.id));
      k.groups?.forEach((g) => { g.layerIds = g.layerIds.filter((x) => !gone.has(x)); });
      if (k.groups) k.groups = k.groups.filter((g) => g.layerIds.length);
    }
    if (!p.comps.length) delete p.comps;
  });
  store.set({ sel: {}, mediaSel: null });
}

export const compUseCount = (id: string) => compUses(store.state.project, id).length;

/**
 * Open a composition in the timeline + player. From a clip, the playhead lands on the frame that clip shows.
 * The way back is kept as a breadcrumb trail.
 */
export function openComp(id: string, from?: Layer) {
  const s = store.state;
  const c = s.project.comps?.find((x) => x.id === id);
  if (!c || s.comp === id) return;
  const local = !from ? 0 : isRemapped(from) ? sourceTime(from, store.time, c.duration) : Math.max(0, Math.min(c.duration, store.time - from.start + compOffset(from)));
  const trail = [...s.compTrail, { comp: s.comp, t: store.time, zoom: s.zoom, scroll: s.scroll }];
  store.set({ comp: id, compTrail: trail, sel: {}, keySel: [], dope: [], graph: [], viewGraph: [], focusGroup: null, inPoint: null, outPoint: null, trackSel: null, mediaSel: `comp:${id}` });
  store.setTime(local);
  // the player picks up the new length on its next render
  setTimeout(() => store.seek(local), 0);
}

/** go back up the trail to entry `i` (0 = where it started, usually the main timeline) */
export function exitComp(i = store.state.compTrail.length - 1) {
  const s = store.state;
  const back = s.compTrail[i];
  // a timeline of its own has no way back: "to the start" then means the main timeline
  if (!back) { if (i === 0 && s.comp) showComp(null); return; }
  compNav.restoring = true;
  store.set({ comp: back.comp, compTrail: s.compTrail.slice(0, i), sel: {}, keySel: [], dope: [], graph: [], viewGraph: [], focusGroup: null, inPoint: null, outPoint: null, trackSel: null, zoom: back.zoom, scroll: back.scroll });
  store.setTime(back.t);
  setTimeout(() => store.seek(back.t), 0);
}

/** set by exitComp: the next comp change restores a view instead of fitting the new one (Timeline.tsx) */
export const compNav = { restoring: false };

/**
 * Switch the timeline + player to any composition (null = main), e.g. from the timeline switcher. The breadcrumb
 * trail becomes its place in the hierarchy (core/timeline.ts compTree); one already on the trail is backed out to.
 */
export function showComp(id: string | null) {
  const s = store.state;
  const p = s.project;
  if (id === s.comp || (id && !p.comps?.some((c) => c.id === id))) return;
  const onTrail = s.compTrail.findIndex((x) => x.comp === id);
  if (onTrail >= 0) { exitComp(onTrail); return; }
  // a comp placed in the open one: enter it through the clip under the playhead (lands on the frame it shows)
  const here = id ? cur(p).layers.find((l) => l.kind === 'comp' && l.comp === id && during(store.time, l.start, l.end)) : undefined;
  if (here) { openComp(id!, here); return; }
  const path = compPath(compTree(p), id) ?? [id];
  const trail = path.slice(0, -1).map((c) => s.compTrail.find((x) => x.comp === c) ?? (c === s.comp ? { comp: c, t: store.time, zoom: s.zoom, scroll: s.scroll } : { comp: c, t: 0, zoom: s.zoom, scroll: 0 }));
  store.set({ comp: id, compTrail: trail, sel: {}, keySel: [], dope: [], graph: [], viewGraph: [], focusGroup: null, inPoint: null, outPoint: null, trackSel: null, isolate: null, ...(id ? { mediaSel: `comp:${id}` } : {}) });
  store.setTime(0);
  setTimeout(() => store.seek(0), 0);
}

/** a new timeline of its own (as long as the A/B range, else the song), opened; returns its id */
export function newTimeline(name?: string): string {
  const s = store.state;
  const d = s.inPoint !== null && s.outPoint !== null && s.outPoint > s.inPoint ? s.outPoint - s.inPoint : s.project.duration;
  const id = createComp(name ?? nextTimelineName(s.project), Math.max(0.1, d));
  showComp(id);
  return id;
}

const nextTimelineName = (p: Project) => {
  const names = new Set(p.comps?.map((c) => c.name));
  let n = 2;
  while (names.has(`Timeline ${n}`)) n++;
  return `Timeline ${n}`;
};

/**
 * Nest the selected clips into a new composition (precompose): they move into it (times relative to the earliest,
 * on copies of their tracks) and one comp clip takes their place on the topmost of those tracks.
 */
export function nestSelection(ids: string[], name?: string): string | null {
  const p = store.state.project;
  const c = cur(p);
  const clips = c.layers.filter((l) => ids.includes(l.id));
  if (!clips.length) return null;
  const a = Math.min(...clips.map((l) => l.start));
  const b = Math.max(...clips.map((l) => l.end));
  const comp = newComp(p, name, +(b - a).toFixed(4));
  // a part of a composition with a size or rate of its own has the same
  const open = store.state.comp ? p.comps?.find((x) => x.id === store.state.comp) : undefined;
  for (const k of ['width', 'height', 'fps'] as const) if (open?.[k]) comp[k] = open[k];
  const used = c.tracks.filter((t) => clips.some((l) => l.track === t.id));
  const tmap = new Map(used.map((t) => [t.id, { ...t, id: uid('t') }]));
  comp.tracks = used.map((t) => tmap.get(t.id)!);
  comp.layers = clips.map((l) => {
    const x: Layer = JSON.parse(JSON.stringify(l));
    x.start = +(x.start - a).toFixed(4);
    x.end = +(x.end - a).toFixed(4);
    x.track = tmap.get(l.track ?? '')?.id ?? comp.tracks[0].id;
    shiftClipKeys(x, -a);
    return x;
  });
  const top = used[used.length - 1]?.id ?? c.tracks[c.tracks.length - 1]?.id;
  const nl = newCompLayer(comp, a, b);
  nl.track = top;
  const gone = new Set(clips.map((l) => l.id));
  store.edit((d) => {
    const dc = containerOf(d, store.state.comp);
    dc.layers = dc.layers.filter((l) => !gone.has(l.id));
    dc.layers.push(nl as Draft<Layer>);
    dc.groups?.forEach((g) => { g.layerIds = g.layerIds.filter((x) => !gone.has(x)); });
    if (dc.groups) dc.groups = dc.groups.filter((g) => g.layerIds.length);
    (d.comps ??= []).push(comp as Draft<Comp>);
  });
  store.set({ sel: { layerId: nl.id }, keySel: [], mediaSel: `comp:${comp.id}` });
  return comp.id;
}

/** Put a comp clip's contents back into the open composition (on new tracks above it) and remove the clip. */
export function unnest(layerId: string) {
  const p = store.state.project;
  const l = findClip(layerId);
  const c = l?.kind === 'comp' ? p.comps?.find((x) => x.id === l.comp) : undefined;
  if (!l || !c || isRemapped(l)) return; // a remapped comp's timing can't be written into its clips
  // (positions are in the frame's own pixels)
  const size = compOutput(p, c), here = outNow();
  if (size.width !== here.width || size.height !== here.height) { store.set({ busy: `${c.name} has another size than this timeline: its clips can't be put into it` }); return; }
  const off = compOffset(l);
  const dt = l.start - off;
  // only what shows inside the clip's window comes out (trimmed to it)
  const keep = c.layers.filter((x) => x.end > off + 1e-4 && x.start < off + (l.end - l.start) - 1e-4);
  const tmap = new Map(c.tracks.map((t) => [t.id, { ...t, id: uid('t') }]));
  const out = keep.map((x) => {
    const y: Layer = JSON.parse(JSON.stringify(x));
    y.id = uid();
    y.start = +Math.max(l.start, x.start + dt).toFixed(4);
    y.end = +Math.min(l.end, x.end + dt).toFixed(4);
    y.track = tmap.get(x.track ?? '')!.id;
    shiftClipKeys(y, dt);
    return y;
  });
  const usedTracks = c.tracks.filter((t) => keep.some((x) => x.track === t.id)).map((t) => tmap.get(t.id)!);
  editCur((d) => {
    const i = d.tracks.findIndex((t) => t.id === l.track);
    d.tracks.splice(i + 1, 0, ...(usedTracks as Draft<Track>[]));
    d.layers = d.layers.filter((x) => x.id !== layerId);
    d.layers.push(...(out as Draft<Layer>[]));
  });
  store.set({ sel: out.length ? { layerId: out[0].id, layerIds: out.map((x) => x.id) } : {} });
}

/** media items by id (for the inspector / timeline labels) */
export const mediaById = (id?: string): MediaItem | undefined => (id ? store.state.media.find((m) => m.id === id) : undefined);
