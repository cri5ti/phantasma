// The storyboard's pictures: ordinary clips (images, videos, 3D scenes, compositions, anything Edit puts there) on the storyboard's
// own tracks: every track that is not one of the script's (Scenes, Action, Dialogue). The tracks are the person's, as on the Edit
// timeline: a picture stays on the track it was put on, tracks are added, deleted and reordered (their order is the drawing order;
// the script's tracks are always drawn on top). They reference a media file, so Edit, render and FCPXML treat them like any clip.
//
// A track may hold labels too (the script's centered lines, text over the picture: core/storyboardTracks.ts `isLabel`): they move from
// track to track like pictures, but their time is the script's clip's (core/storyboardOps.ts). New pictures keep off a track that holds
// labels unless they are put there.
//
// A picture belongs to the scene its start is in (in the storyboard's own comps it is a clip of that scene's comp, from the scene's
// start): it stays inside that scene unless told otherwise (Alt), it moves with the scene and it is scaled with it when the scene is
// made longer or shorter. `Layer.card` remembers the Plan card it came from.
//
// All pure (comp in, comp out); the editor wraps the result in one `store.edit`.
import { newCompLayer, newGenLayer, newMediaLayer } from './project';
import { clipSeconds, isScenePic, sceneRange, SCENE3D_GEN, type Scene3DClip } from './scene3dPic';
import { isLabel, isPicTrackId, isSceneClip, sceneAt, sceneClipsOf, sortTracks } from './storyboardTracks';
import type { Comp, Layer, MediaItem, Track } from './types';
export { isLabel, isPicTrackId, isScriptTrackId, isSceneClip, SCRIPT_TRACK_IDS, sceneAt, sceneClipsOf, sortTracks, TEXT_TRACK, trackRank } from './storyboardTracks';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const rid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;
export const PIC = 'sb_pic';
export const MIN_PIC = 0.2;
const E = 1e-6;

/** a clip of the storyboard's own tracks (the script's clips are never pictures) */
export const isPicture = (l: Layer): boolean => !l.script && isPicTrackId(l.track);

/** the picture tracks, bottom → top */
export const picTracks = (c: Pick<Comp, 'tracks'>): Track[] => c.tracks.filter((t) => isPicTrackId(t.id));

// ---- scenes (the combined comp's scene clips: core/storyboardScenes.ts) ---------------------------------------------------------

/** the scene a picture belongs to: the one its start is in */
export const sceneOfPic = (c: Pick<Comp, 'layers'>, l: Pick<Layer, 'start'>): Layer | undefined => sceneAt(sceneClipsOf(c), l.start);

// ---- tracks ---------------------------------------------------------------------------------------------------------------

const trackName = (c: Pick<Comp, 'tracks'>): string => {
  const names = new Set(c.tracks.map((t) => t.name));
  for (let n = picTracks(c).length + 1; ; n++) if (!names.has(`Pictures ${n}`)) return `Pictures ${n}`;
};

/** a new picture track at place `at` among the picture tracks (0 = the bottom one; past the last: on top of them) */
export function addPicTrack(comp: Comp, at: number, name?: string): { comp: Comp; id: string } {
  const pics = picTracks(comp);
  const t: Track = { id: rid('t'), name: name ?? trackName(comp) };
  const k = Math.max(0, Math.min(pics.length, at));
  // in the comp's list: before the picture track that is at `k` now, else after the last one
  const idx = k < pics.length ? comp.tracks.indexOf(pics[k]) : pics.length ? comp.tracks.indexOf(pics[pics.length - 1]) + 1 : 0;
  const tracks = [...comp.tracks];
  tracks.splice(idx, 0, t);
  return { comp: { ...comp, tracks: sortTracks(tracks) }, id: t.id };
}

/** a picture track goes, with what is on it */
export function deletePicTrack(comp: Comp, id: string): Comp {
  if (!isPicTrackId(id) || !comp.tracks.some((t) => t.id === id)) return comp;
  return { ...comp, tracks: comp.tracks.filter((t) => t.id !== id), layers: comp.layers.filter((l) => l.track !== id) };
}

/** a picture track to place `to` among the picture tracks (the drawing order) */
export function movePicTrack(comp: Comp, id: string, to: number): Comp {
  const pics = picTracks(comp);
  const from = pics.findIndex((t) => t.id === id);
  if (from < 0) return comp;
  const k = Math.max(0, Math.min(pics.length - 1, to));
  if (k === from) return comp;
  const order = [...pics];
  const [t] = order.splice(from, 1);
  order.splice(k, 0, t);
  let i = 0;
  return { ...comp, tracks: comp.tracks.map((x) => (isPicTrackId(x.id) ? order[i++] : x)) };
}

export function renamePicTrack(comp: Comp, id: string, name: string): Comp {
  const n = name.trim();
  if (!n) return comp;
  return { ...comp, tracks: comp.tracks.map((t) => (t.id === id ? { ...t, name: n } : t)) };
}

/** the clips on a track */
export const clipsOnTrack = (comp: Pick<Comp, 'layers'>, id: string): Layer[] => comp.layers.filter((l) => l.track === id);

/** a track that holds labels (text): pictures go there only when put there */
export const isTextTrack = (comp: Pick<Comp, 'layers'>, id: string): boolean => comp.layers.some((l) => l.track === id && isLabel(l));

/** a picture track that is free over `start`…`end` (the preferred one if it is; else the top one first, not one that holds labels), or null */
export function freeTrack(comp: Comp, start: number, end: number, prefer?: string, skip?: Set<string>): string | null {
  const busy = (id: string) => comp.layers.some((l) => l.track === id && !skip?.has(l.id) && l.start < end - E && l.end > start + E);
  if (prefer && isPicTrackId(prefer) && comp.tracks.some((t) => t.id === prefer) && !busy(prefer)) return prefer;
  for (const t of [...picTracks(comp)].reverse()) if (!isTextTrack(comp, t.id) && !busy(t.id)) return t.id;
  return null;
}

/** pictures (and labels) onto another track (the picture track `track`) */
export function setPicturesTrack(comp: Comp, ids: string[], track: string): Comp {
  if (!isPicTrackId(track) || !comp.tracks.some((t) => t.id === track)) return comp;
  const set = new Set(ids);
  let changed = false;
  const layers = comp.layers.map((l) => (set.has(l.id) && (isPicture(l) || isLabel(l)) && !l.locked && l.track !== track ? ((changed = true), { ...l, track }) : l));
  return changed ? { ...comp, layers } : comp;
}

/** a track for these clips at a place among the picture tracks (see `addPicTrack`), and the clips onto it */
export function picturesToNewTrack(comp: Comp, ids: string[], at: number): Comp {
  const r = addPicTrack(comp, at);
  return setPicturesTrack(r.comp, ids, r.id);
}

/** the track a new picture goes on: the one asked for if it is free there, else the top free one, else a new track on top (under the
 *  tracks of labels that are on top) */
function trackFor(comp: Comp, start: number, end: number, prefer?: string): { comp: Comp; id: string } {
  const id = freeTrack(comp, start, end, prefer);
  if (id) return { comp, id };
  const pics = picTracks(comp);
  let at = pics.length;
  while (at > 0 && isTextTrack(comp, pics[at - 1].id)) at--;
  return addPicTrack(comp, at);
}

// ---- following the scenes --------------------------------------------------------------------------------------------------

/**
 * After the script's clips moved or were resized (`was` → `now`): every picture keeps its place in its scene (the one its start was in).
 * The scene moved: it moves as much. The scene got longer or shorter: a scene in `scale` (made longer or shorter by hand) scales its
 * pictures with it (where they come in and go out, as a share of its length); any other keeps them where they were from its start,
 * except that a picture that was inside it is kept inside (moved up, or cut, when the scene got shorter than it reaches).
 * Returns `pics` themselves when nothing moved.
 */
export function followScenes(was: Layer[], now: Layer[], pics: Layer[], scale?: Set<string>): Layer[] {
  const before = was.filter(isSceneClip).sort((a, b) => a.start - b.start);
  if (!before.length) return pics;
  const after = new Map(now.filter(isSceneClip).map((s) => [s.id, s]));
  return pics.map((l) => {
    if (l.script) return l;
    const a = sceneAt(before, l.start);
    const b = a && after.get(a.id);
    if (!a || !b) return l;
    if (Math.abs(b.start - a.start) < E && Math.abs(b.end - a.end) < E) return l;
    const d0 = a.end - a.start, d1 = b.end - b.start;
    let start: number, end: number;
    if (scale?.has(a.id) && d0 >= MIN_PIC && d1 >= MIN_PIC) {
      start = b.start + ((l.start - a.start) / d0) * d1;
      end = b.start + ((l.end - a.start) / d0) * d1;
    } else {
      start = l.start + (b.start - a.start);
      end = l.end + (b.start - a.start);
      const inside = l.end <= a.end + E;
      if (inside && end > b.end + E) {
        const len = end - start;
        if (len <= d1) { start = b.end - len; end = b.end; } else { start = b.start; end = b.end; }
      }
    }
    start = Math.max(0, start);
    end = Math.max(start + MIN_PIC, end);
    if (r3(start) === l.start && r3(end) === l.end) return l;
    return fitOwnLength(l, { ...l, start: r3(start), end: r3(end) });
  });
}

// ---- pictures with a length of their own ----------------------------------------------------------------------------------

/** a picture whose length follows something else: a 3D scene (its frames at the scene's rate) or a composition (its own length) */
export const isFixedPic = (l: Layer): boolean => isPicture(l) && (isScenePic(l) || l.kind === 'comp');
/** its edges can be dragged: anything but a composition (a 3D scene is cropped inside its range) */
export const canTrimPic = (l: Layer): boolean => isPicture(l) && l.kind !== 'comp';

/**
 * A composition picture keeps its length: after any edit (`old` → `l`) a move changes nothing else, one edge dragged changes nothing
 * (the picture comes back as it was), both edges to another length (a group scaled) keep its length.
 * A 3D scene is cropped: one edge dragged moves its `in` / `out` with it, by whole frames, never past the range it was made with
 * (`from` / `to`); both edges to another length keep its length (its frames are its frames); a move changes nothing else.
 * Any other clip comes back as it is.
 */
export function fitOwnLength(old: Layer, l: Layer): Layer {
  if (old === l || !isFixedPic(l)) return l;
  const ds = l.start - old.start, de = l.end - old.end;
  const len0 = old.end - old.start;
  if ((Math.abs(ds) < E && Math.abs(de) < E) || Math.abs(l.end - l.start - len0) < 1e-4) return l;
  // both edges moved (by about as much: rounding can leave one of them where it was): a move, the length stays. Only a real drag of one
  // edge crops (else a picture shifted by a rounding was taken for a trim and moved, out of its scene when it sat at the scene's start)
  if ((Math.abs(ds) > E && Math.abs(de) > E) || Math.abs(ds - de) < 2e-3) return { ...l, end: r3(l.start + len0) };
  const r = sceneRange(old);
  if (!r) return old; // a composition: its length is its own
  const fps = r.fps;
  if (Math.abs(de) > E) {
    const out = Math.max(r.in + 1, Math.min(r.to, r.in + Math.round((l.end - l.start) * fps)));
    return { ...l, end: r3(l.start + (out - r.in) / fps), params: { ...l.params, out } };
  }
  const inn = Math.max(r.from, Math.min(r.out - 1, r.out - Math.round((l.end - l.start) * fps)));
  return { ...l, start: r3(l.end - (r.out - inn) / fps), params: { ...l.params, in: inn } };
}

const mapLayers = (comp: Comp, f: (l: Layer) => Layer): Comp => {
  let changed = false;
  const layers = comp.layers.map((l) => { let n = isPicture(l) ? f(l) : l; if (n !== l) n = fitOwnLength(l, n); if (n !== l) changed = true; return n; });
  if (!changed) return comp;
  const end = Math.max(...layers.filter(isPicture).map((l) => l.end), 0);
  return { ...comp, layers, duration: Math.max(comp.duration, end) };
};

// ---- putting pictures on -------------------------------------------------------------------------------------------------------

export interface NewPicture {
  media: MediaItem;
  start: number;
  /** seconds on screen (a video: its own length when absent) */
  dur?: number;
  card?: { board: string; id: string };
  name?: string;
}

/** pictures put on the storyboard: each on `track` when it is free there, else on the top free picture track (a new one on top when none is) */
export function addPictures(comp: Comp, pics: NewPicture[], track?: string): { comp: Comp; ids: string[] } {
  let cur = comp;
  const ids: string[] = [];
  for (const p of pics) {
    const dur = Math.max(MIN_PIC, p.dur ?? (p.media.kind === 'video' && p.media.duration > 0 ? p.media.duration : 3));
    const start = r3(Math.max(0, p.start));
    const t = trackFor(cur, start, start + dur, track);
    const l = newMediaLayer(p.media, start, r3(start + dur));
    l.track = t.id;
    if (p.name) l.name = p.name;
    if (p.card) l.card = { ...p.card };
    cur = { ...t.comp, layers: [...t.comp.layers, l], duration: Math.max(t.comp.duration, l.end) };
    ids.push(l.id);
  }
  return { comp: cur, ids };
}

/** a clip of the `scene3d` generator showing a copied 3D range from `start` on, as long as the range (the storyboard and the Edit timeline both make it) */
export function newSceneLayer(c: Scene3DClip, start: number): Layer {
  const l = newGenLayer(SCENE3D_GEN, start, r3(start + Math.max(MIN_PIC, clipSeconds(c))), c.name ?? c.file.split('/').pop()?.replace(/\.blend$/i, '') ?? '3D');
  l.params = { ...l.params, file: c.file, camera: c.camera ?? '', in: c.in, out: c.out, from: c.in, to: c.out, fps: c.fps };
  return l;
}

export interface NewScenePicture { clip: Scene3DClip; start: number }

/** 3D scene pictures (a range of a .blend's frames, see core/scene3dPic.ts): each as long as its range */
export function addScenePictures(comp: Comp, pics: NewScenePicture[], track?: string): { comp: Comp; ids: string[] } {
  let cur = comp;
  const ids: string[] = [];
  for (const p of pics) {
    const l = newSceneLayer(p.clip, r3(Math.max(0, p.start)));
    const t = trackFor(cur, l.start, l.end, track);
    l.track = t.id;
    cur = { ...t.comp, layers: [...t.comp.layers, l], duration: Math.max(t.comp.duration, l.end) };
    ids.push(l.id);
  }
  return { comp: cur, ids };
}

export interface NewCompPicture { comp: Comp; start: number }

/** compositions as pictures: each as long as the composition */
export function addCompPictures(comp: Comp, pics: NewCompPicture[], track?: string): { comp: Comp; ids: string[] } {
  let cur = comp;
  const ids: string[] = [];
  for (const p of pics) {
    const start = r3(Math.max(0, p.start));
    const l = newCompLayer(p.comp, start, r3(start + Math.max(MIN_PIC, p.comp.duration)));
    const t = trackFor(cur, l.start, l.end, track);
    l.track = t.id;
    cur = { ...t.comp, layers: [...t.comp.layers, l], duration: Math.max(t.comp.duration, l.end) };
    ids.push(l.id);
  }
  return { comp: cur, ids };
}

/** new pictures kept inside their scene: one that runs past its scene's end is cut there (a 3D scene is cropped; a composition, whose
 *  length is its own, is left: `holdPictures` makes its scene long enough) */
export function fitIntoScenes(comp: Comp, ids: string[]): Comp {
  const set = new Set(ids);
  const scenes = sceneClipsOf(comp);
  if (!scenes.length) return comp;
  return mapLayers(comp, (l) => {
    if (!set.has(l.id) || l.kind === 'comp') return l;
    const s = sceneAt(scenes, l.start);
    if (!s || l.end <= s.end + E) return l;
    return { ...l, end: r3(Math.max(l.start + MIN_PIC, s.end)) };
  });
}

// ---- moving, trimming, scaling -----------------------------------------------------------------------------------------------

/** shift pictures by `dt` seconds; each stays inside its scene unless `free` (then anywhere from 0 on: it belongs to the scene it lands in). Locked ones stay */
export function movePictures(comp: Comp, ids: string[], dt: number, free = false): Comp {
  const set = new Set(ids);
  const mine = comp.layers.filter((l) => set.has(l.id) && isPicture(l) && !l.locked);
  if (!mine.length) return comp;
  const scenes = sceneClipsOf(comp);
  let lo = -Infinity, hi = Infinity;
  for (const l of mine) {
    const s = !free ? sceneAt(scenes, l.start) : undefined;
    lo = Math.max(lo, (s ? s.start : 0) - l.start);
    if (s) hi = Math.min(hi, Math.max(s.end, l.end) - l.end);
  }
  const d = r3(lo > hi ? 0 : Math.min(Math.max(dt, lo), hi));
  if (!d) return comp;
  return mapLayers(comp, (l) => (set.has(l.id) && !l.locked ? { ...l, start: r3(l.start + d), end: r3(l.end + d) } : l));
}

/** scale pictures proportionally about `anchor` (seconds): each start and length is `f` times its distance from the anchor / its length.
 *  Unless `free`, each is then kept inside its scene. */
export function scalePictures(comp: Comp, ids: string[], anchor: number, f: number, free = false): Comp {
  const set = new Set(ids);
  const mine = comp.layers.filter((l) => set.has(l.id) && isPicture(l) && !l.locked);
  if (!mine.length || !Number.isFinite(f) || f <= 0) return comp;
  const k = Math.max(f, MIN_PIC / Math.min(...mine.map((l) => l.end - l.start)));
  if (Math.abs(k - 1) < 1e-6) return comp;
  const scenes = sceneClipsOf(comp);
  // not before 0: the group is pushed back where it would go under
  const first = Math.min(...mine.map((l) => anchor + (l.start - anchor) * k));
  const shift = first < 0 ? -first : 0;
  return mapLayers(comp, (l) => {
    if (!set.has(l.id) || l.locked) return l;
    let start = anchor + (l.start - anchor) * k + shift, end = anchor + (l.end - anchor) * k + shift;
    const s = free ? undefined : sceneAt(scenes, l.start);
    if (s) { start = Math.max(s.start, Math.min(start, s.end - MIN_PIC)); end = Math.max(start + MIN_PIC, Math.min(end, Math.max(s.end, start + MIN_PIC))); }
    return { ...l, start: r3(start), end: r3(end) };
  });
}

/** one edge of a picture goes to time `t` (the picture stays at least MIN_PIC long), inside its scene unless `free`.
 *  - A picture of the same track that is joined to it there (it starts where this one ends, or ends where it starts) goes along: its
 *    near edge moves with the dragged one, so the two stay joined (down to MIN_PIC for the shorter side).
 *  - It does not overlap what it runs into on its track: those pictures give way, their near edge moving back, down to MIN_PIC.
 *  A locked picture, or one that cannot get shorter, stops the edge. Pictures that already overlapped it are left alone. */
export function trimPicture(comp: Comp, id: string, edge: 'start' | 'end', t: number, free = false): Comp {
  const l = comp.layers.find((x) => x.id === id);
  if (!l || !isPicture(l) || l.locked || !canTrimPic(l)) return comp;
  const s = free ? undefined : sceneOfPic(comp, l);
  // its neighbours on its track (in its scene: a picture of another scene is never pulled into this one)
  const scenes = sceneClipsOf(comp);
  const home = sceneAt(scenes, l.start);
  const others = comp.layers.filter((x) => x.id !== id && isPicture(x) && x.track === l.track && (free || sceneAt(scenes, x.start) === home));
  const J = 1e-3;
  const moved = new Map<string, Layer>();
  if (edge === 'end') {
    const ahead = others.filter((x) => x.start >= l.end - J);
    const joined = (x: Layer) => Math.abs(x.start - l.end) < J;
    let to = Math.max(l.start + MIN_PIC, s ? Math.min(t, Math.max(s.end, l.end)) : t);
    for (const x of ahead) {
      if (joined(x) ? to > l.end || !x.locked : x.start < to) to = Math.min(to, x.locked ? x.start : Math.max(x.start, x.end - MIN_PIC));
    }
    to = Math.max(l.start + MIN_PIC, to);
    for (const x of ahead) if (!x.locked && (joined(x) || x.start < to)) moved.set(x.id, { ...x, start: r3(to) });
    if (r3(to) === l.end && !moved.size) return comp;
    moved.set(id, { ...l, end: r3(to) });
  } else {
    const before = others.filter((x) => x.end <= l.start + J);
    const joined = (x: Layer) => Math.abs(x.end - l.start) < J;
    let to = Math.min(Math.max(s ? Math.min(s.start, l.start) : 0, t), l.end - MIN_PIC);
    for (const x of before) {
      if (joined(x) ? to < l.start || !x.locked : x.end > to) to = Math.max(to, x.locked ? x.end : Math.min(x.end, x.start + MIN_PIC));
    }
    to = Math.min(l.end - MIN_PIC, to);
    for (const x of before) if (!x.locked && (joined(x) || x.end > to)) moved.set(x.id, { ...x, end: r3(to) });
    if (r3(to) === l.start && !moved.size) return comp;
    moved.set(id, { ...l, start: r3(to) });
  }
  return mapLayers(comp, (x) => moved.get(x.id) ?? x);
}

/** type a time: its start, its length or its end */
export function setPictureTime(comp: Comp, id: string, to: { start?: number; dur?: number; end?: number }): Comp {
  const l = comp.layers.find((x) => x.id === id);
  if (!l || !isPicture(l) || l.locked) return comp;
  if (to.dur !== undefined) return trimPicture(comp, id, 'end', l.start + to.dur, true);
  if (to.end !== undefined) return trimPicture(comp, id, 'end', to.end, true);
  if (to.start !== undefined) {
    const len = l.end - l.start, start = r3(Math.max(0, to.start));
    return mapLayers(comp, (x) => (x.id === id ? { ...x, start, end: r3(start + len) } : x));
  }
  return comp;
}

/** a composition picture is as long as its composition is now (one that was lengthened or shortened there follows); other clips are left */
export function syncCompLengths(comp: Comp, all: Comp[]): Comp {
  let changed = false;
  const layers = comp.layers.map((l) => {
    if (!isPicture(l) || l.kind !== 'comp' || !l.comp) return l;
    const ref = all.find((c) => c.id === l.comp);
    if (!ref) return l;
    const end = r3(l.start + Math.max(MIN_PIC, ref.duration));
    if (Math.abs(end - l.end) < 1e-3) return l;
    changed = true;
    return { ...l, end };
  });
  if (!changed) return comp;
  return { ...comp, layers, duration: Math.max(comp.duration, ...layers.filter(isPicture).map((l) => l.end)) };
}

/** the 3D stage changed the range of a scene picture: its frames (and the range it can be cropped inside) are these now, and its length follows (`camera`: a name, '' = the scene's own; absent: unchanged) */
export function setSceneRange(comp: Comp, id: string, to: { in: number; out: number; camera?: string }): Comp {
  const l = comp.layers.find((x) => x.id === id);
  const r = l && isPicture(l) ? sceneRange(l) : null;
  if (!l || !r || l.locked || to.out <= to.in) return comp;
  const camera = to.camera ?? r.camera;
  if (r.in === to.in && r.out === to.out && r.from === to.in && r.to === to.out && camera === r.camera) return comp;
  const end = r3(l.start + Math.max(MIN_PIC, (to.out - to.in) / r.fps));
  const layers = comp.layers.map((x) => (x.id === id ? { ...x, end, params: { ...x.params, in: to.in, out: to.out, from: to.in, to: to.out, camera } } : x));
  return { ...comp, layers, duration: Math.max(comp.duration, end) };
}

/** 3D pictures back to the whole range they were made with (their crop undone): from where they start, as long as that range */
export function resetSceneRanges(comp: Comp, ids: string[]): Comp {
  const set = new Set(ids);
  let changed = false;
  const layers = comp.layers.map((l) => {
    const r = set.has(l.id) && isPicture(l) && !l.locked ? sceneRange(l) : null;
    if (!r || (r.in === r.from && r.out === r.to)) return l;
    changed = true;
    return { ...l, end: r3(l.start + Math.max(MIN_PIC, (r.to - r.from) / r.fps)), params: { ...l.params, in: r.from, out: r.to } };
  });
  if (!changed) return comp;
  return { ...comp, layers, duration: Math.max(comp.duration, ...layers.filter(isPicture).map((l) => l.end)) };
}

/** is a 3D picture cropped (showing less than the range it was made with)? */
export const isCropped = (l: Layer): boolean => { const r = sceneRange(l); return !!r && (r.in !== r.from || r.out !== r.to); };

export function deletePictures(comp: Comp, ids: string[]): Comp {
  const set = new Set(ids);
  const layers = comp.layers.filter((l) => !(set.has(l.id) && isPicture(l) && !l.locked));
  return layers.length === comp.layers.length ? comp : { ...comp, layers };
}
