// The storyboard's pictures: ordinary image / video clips on the Pictures tracks of the storyboard comp (any number of
// tracks, packed automatically: pictures that overlap in time go to the next track, like the Edit timeline's drop of a
// clip on a busy track). They reference a media file, so Edit, render and FCPXML treat them like any other clip.
//
// A picture may be **anchored** to a script clip (`Layer.anchor` = that clip's id; a line, an action block or a scene): when it
// moves (a drag, a ripple, a resized scene before it), the picture moves by the same amount. A free picture
// stays where it is. The anchor is an offset-keeping link, not a position: dragging an anchored picture changes where it
// sits relative to its anchor and it keeps following from there. `Layer.card` remembers the Plan card it came from.
//
// All pure (comp in, comp out); the editor wraps the result in one `store.edit`.
import { newMediaLayer } from './project';
import type { Comp, Layer, MediaItem, Track } from './types';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const PIC = 'sb_pic';
export const MIN_PIC = 0.2;
const PIC_NAME = 'Pictures';

export const isPicTrackId = (id: string | undefined): boolean => !!id && (id === PIC || /^sb_pic\d+$/.test(id));
/** the Pictures track of lane n (0 = the first) */
export const picTrackId = (lane: number): string => (lane <= 0 ? PIC : `${PIC}${lane + 1}`);
export const picLane = (id: string | undefined): number => (id === PIC || !id ? 0 : Math.max(0, Number(id.slice(PIC.length)) - 1 || 0));
/** a clip of the Pictures tracks (the script's own clips are never pictures) */
export const isPicture = (l: Layer): boolean => isPicTrackId(l.track) && !l.script;

/** the storyboard's tracks, bottom → top: pictures, then scenes, action, dialogue; tracks the person added stay above */
const RANK: Record<string, number> = { sb_scene: 0, sb_action: 1, sb_dialogue: 2 };
export const trackRank = (id: string): number => (isPicTrackId(id) ? -100 + picLane(id) : RANK[id] ?? 99);
export function sortTracks(tracks: Track[]): Track[] {
  return tracks.map((t, i) => ({ t, i })).sort((a, b) => trackRank(a.t.id) - trackRank(b.t.id) || a.i - b.i).map((x) => x.t);
}

/**
 * Pictures on as few tracks as fit: in start order, each takes the lowest track that is free at its start. Tracks that
 * end up empty (beyond the first) go; the tracks come out in order. Returns the same object when nothing changes.
 */
export function packPictures(comp: Comp): Comp {
  const pics = comp.layers.filter(isPicture);
  const order = [...pics].sort((a, b) => a.start - b.start || a.end - b.end || comp.layers.indexOf(a) - comp.layers.indexOf(b));
  const ends: number[] = [];
  const lane = new Map<string, number>();
  for (const l of order) {
    let k = ends.findIndex((e) => e <= l.start + 1e-6);
    if (k < 0) k = ends.length;
    ends[k] = l.end;
    lane.set(l.id, k);
  }
  const n = Math.max(1, ends.length);
  const want = new Set(Array.from({ length: n }, (_, k) => picTrackId(k)));
  const have = new Map(comp.tracks.map((t) => [t.id, t]));
  let tracks = comp.tracks.filter((t) => !isPicTrackId(t.id) || want.has(t.id));
  for (let k = 0; k < n; k++) if (!have.has(picTrackId(k))) tracks.push({ id: picTrackId(k), name: k ? `${PIC_NAME} ${k + 1}` : PIC_NAME });
  tracks = sortTracks(tracks);
  const same = tracks.length === comp.tracks.length && tracks.every((t, i) => t === comp.tracks[i]);
  let layers = comp.layers;
  if (pics.some((l) => l.track !== picTrackId(lane.get(l.id)!))) layers = comp.layers.map((l) => (lane.has(l.id) ? { ...l, track: picTrackId(lane.get(l.id)!) } : l));
  if (same && layers === comp.layers) return comp;
  return { ...comp, tracks: same ? comp.tracks : tracks, layers };
}

/**
 * After the script's clips moved (`was` → `now`): every anchored picture moves by what its anchor did; one whose anchor is
 * gone becomes free (it stays where it is). Returns `pics` themselves when nothing moved.
 */
export function followAnchors(was: Layer[], now: Layer[], pics: Layer[]): Layer[] {
  const at = new Map<string, number>();
  for (const l of was) if (l.script) at.set(l.id, l.start);
  const to = new Map<string, number>();
  for (const l of now) if (l.script) to.set(l.id, l.start);
  return pics.map((l) => {
    if (!l.anchor) return l;
    const a = at.get(l.anchor), b = to.get(l.anchor);
    if (b === undefined) { const { anchor: _a, ...rest } = l; return rest as Layer; }
    if (a === undefined || Math.abs(b - a) < 1e-6) return l;
    const d = r3(b - a);
    return { ...l, start: r3(Math.max(0, l.start + d)), end: r3(Math.max(0, l.start + d) + (l.end - l.start)) };
  });
}

/** the script clip a picture put at time `t` belongs to: the shortest line or action covering it, else the scene (its id) */
export function anchorAt(comp: Comp, t: number): string | undefined {
  let item: Layer | undefined, scene: Layer | undefined;
  for (const l of comp.layers) {
    if (!l.script || t < l.start - 1e-6 || t >= l.end - 1e-6) continue;
    if (l.script.line < 0) scene = scene ?? l;
    else if (!item || l.end - l.start < item.end - item.start) item = l;
  }
  return (item ?? scene)?.id;
}

export interface NewPicture {
  media: MediaItem;
  start: number;
  /** seconds on screen (a video: its own length when absent) */
  dur?: number;
  /** the id of a script clip to follow (absent: free) */
  anchor?: string;
  card?: { board: string; id: string };
  name?: string;
}

/** pictures put on the storyboard: each on the first free Pictures track at its time */
export function addPictures(comp: Comp, pics: NewPicture[]): { comp: Comp; ids: string[] } {
  const made = pics.map((p) => {
    const dur = Math.max(MIN_PIC, p.dur ?? (p.media.kind === 'video' && p.media.duration > 0 ? p.media.duration : 3));
    const l = newMediaLayer(p.media, r3(Math.max(0, p.start)), r3(Math.max(0, p.start) + dur));
    l.track = PIC;
    if (p.name) l.name = p.name;
    if (p.anchor) l.anchor = p.anchor;
    if (p.card) l.card = { ...p.card };
    return l;
  });
  const layers = [...comp.layers, ...made];
  const duration = Math.max(comp.duration, ...made.map((l) => l.end));
  return { comp: packPictures({ ...comp, layers, duration }), ids: made.map((l) => l.id) };
}

const mapLayers = (comp: Comp, f: (l: Layer) => Layer): Comp => {
  let changed = false;
  const layers = comp.layers.map((l) => { const n = isPicture(l) ? f(l) : l; if (n !== l) changed = true; return n; });
  if (!changed) return comp;
  const end = Math.max(...layers.filter(isPicture).map((l) => l.end), 0);
  return packPictures({ ...comp, layers, duration: Math.max(comp.duration, end) });
};

/** shift pictures by `dt` seconds (not before 0); locked ones stay */
export function movePictures(comp: Comp, ids: string[], dt: number): Comp {
  const set = new Set(ids);
  const mine = comp.layers.filter((l) => set.has(l.id) && isPicture(l) && !l.locked);
  if (!mine.length) return comp;
  const d = r3(Math.max(dt, -Math.min(...mine.map((l) => l.start))));
  if (!d) return comp;
  return mapLayers(comp, (l) => (set.has(l.id) && !l.locked ? { ...l, start: r3(l.start + d), end: r3(l.end + d) } : l));
}

/** drag one edge to time `t` (at least MIN_PIC long) */
export function trimPicture(comp: Comp, id: string, edge: 'start' | 'end', t: number): Comp {
  return mapLayers(comp, (l) => {
    if (l.id !== id || l.locked) return l;
    if (edge === 'end') { const end = r3(Math.max(l.start + MIN_PIC, t)); return end === l.end ? l : { ...l, end }; }
    const start = r3(Math.min(Math.max(0, t), l.end - MIN_PIC));
    return start === l.start ? l : { ...l, start };
  });
}

/** type a time: its start, its length or its end */
export function setPictureTime(comp: Comp, id: string, to: { start?: number; dur?: number; end?: number }): Comp {
  return mapLayers(comp, (l) => {
    if (l.id !== id || l.locked) return l;
    const len = l.end - l.start;
    if (to.start !== undefined) { const start = r3(Math.max(0, to.start)); return { ...l, start, end: r3(start + len) }; }
    if (to.dur !== undefined) return { ...l, end: r3(l.start + Math.max(MIN_PIC, to.dur)) };
    if (to.end !== undefined) return { ...l, end: r3(Math.max(l.start + MIN_PIC, to.end)) };
    return l;
  });
}

export function deletePictures(comp: Comp, ids: string[]): Comp {
  const set = new Set(ids);
  const layers = comp.layers.filter((l) => !(set.has(l.id) && isPicture(l) && !l.locked));
  return layers.length === comp.layers.length ? comp : packPictures({ ...comp, layers });
}

/** follow a script element from now on (undefined: free) */
export function anchorPictures(comp: Comp, ids: string[], anchor: string | undefined): Comp {
  const set = new Set(ids);
  return mapLayers(comp, (l) => {
    if (!set.has(l.id)) return l;
    if (!anchor) { if (!l.anchor) return l; const { anchor: _a, ...rest } = l; return rest as Layer; }
    return l.anchor === anchor ? l : { ...l, anchor };
  });
}
