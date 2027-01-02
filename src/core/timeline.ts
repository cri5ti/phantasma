// Tracks + compositions: the timeline model shared by the editor and the renderer.
//
// A *container* is a composition: the project itself (the main one, id null) or an entry of `project.comps`.
// It has tracks (bottom → top) and clips (`Layer`, each on a track via `layer.track`).
//
// Compositing order: tracks bottom → top; on one track a clip that starts later draws over an earlier one, so an
// overlap on a track is a transition (the incoming clip's fade-in crossfades). Array order breaks ties.
//
// Time inside a composition is local (0..duration). A comp clip at `start` with in-point `offset` shows the comp at
// local time t - start + offset (or what its time remap says, core/remap.ts); audio and beat sources inside it follow the *song* (what you hear at that moment), so
// a comp reacts to whatever part of the song it is placed over. Editing a comp on its own lines its 0 up with its
// audition point (`auditionOf`).
import { alignProject, during } from './frames';
import { convertGrades } from './gradeConvert';
import { isRemapped, remapSlowest, remapSpan, sourceTime } from './remap';
import type { Comp, Layer, Lyrics, MediaItem, Project, Track } from './types';
import { soundLen } from './wave';

export type Container = Project | Comp;

const rid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;
const EPS = 1e-6;

export const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
  a.start < b.end - EPS && b.start < a.end - EPS;

/** The composition with this id (null / unknown = the main one). Works on immer drafts too. */
export function containerOf<T extends Project>(p: T, id: string | null | undefined): T | NonNullable<T['comps']>[number] {
  if (!id) return p;
  return p.comps?.find((c) => c.id === id) ?? p;
}

export const isMain = (c: Container): c is Project => 'tempo' in c;

/** audio clips (sound only, never drawn) and the tracks that hold them: the video code never sees them */
export const isAudioClip = (l: Pick<Layer, 'kind'>) => l.kind === 'audio';
export const isAudioTrack = (t: Pick<Track, 'kind'> | undefined) => t?.kind === 'audio';

/** the next free track name: V1, V2… for video, A1, A2… for audio */
export function nextTrackName(c: { tracks: Track[] }, kind?: 'audio'): string {
  const names = new Set(c.tracks.map((t) => t.name));
  const pre = kind === 'audio' ? 'A' : 'V';
  let n = c.tracks.filter((t) => isAudioTrack(t) === (kind === 'audio')).length + 1;
  while (names.has(`${pre}${n}`)) n++;
  return `${pre}${n}`;
}

export function newTrack(c: { tracks: Track[] }, name?: string, kind?: 'audio'): Track {
  return { id: rid('t'), name: name ?? nextTrackName(c, kind), ...(kind ? { kind } : {}) };
}

/**
 * Where a new track of this kind goes in `tracks` (bottom → top) when asked for index `at`: the audio tracks are the
 * first of the list (drawn below the video ones), so an audio track lands among them and a video track after them.
 */
export function insertIndex(c: { tracks: Track[] }, kind: 'audio' | undefined, at: number): number {
  const n = c.tracks.filter(isAudioTrack).length;
  const i = Math.max(0, Math.min(c.tracks.length, at));
  return kind === 'audio' ? Math.min(i, n) : Math.max(i, n);
}

/** a clip can sit on this track: audio clips on audio tracks, everything else on video tracks */
export const fitsTrack = (l: Pick<Layer, 'kind'>, t: Pick<Track, 'kind'> | undefined) => isAudioClip(l) === isAudioTrack(t);

/** the seconds of source a clip's in-point (`params.offset`) counts in: footage, compositions and audio clips have one */
export const hasInPoint = (l: Pick<Layer, 'kind'>) => l.kind === 'video' || l.kind === 'comp' || l.kind === 'audio';
/** source seconds per second: footage and audio clips play at their speed (the pitch follows), comps at 1 */
export const playRate = (l: Pick<Layer, 'kind' | 'params'>) => ((l.kind === 'video' || l.kind === 'audio') && typeof l.params.speed === 'number' ? Math.max(0, l.params.speed) : 1);

/**
 * Pack clips (given bottom → top) onto as few tracks as possible without changing what renders. Every clip must stay
 * above each earlier clip it overlaps in time (the only order compositing depends on): it goes on the highest track
 * holding such a clip when it only takes over from them there (starts later and ends later: a later start draws on top
 * within a track, so a crossfade stays on one track), else on the track above. Stacked clips (one covering the other)
 * get their own tracks. Clips that never meet share tracks. Rows bottom → top.
 */
export function packRows(layers: Layer[]): Layer[][] {
  const rows: Layer[][] = [];
  for (const l of layers) {
    let m = -1;
    rows.forEach((row, k) => { if (row.some((x) => overlaps(x, l))) m = k; });
    const handoff = (x: Layer) => !overlaps(x, l) || (x.start < l.start - EPS && x.end < l.end - EPS);
    const join = m >= 0 && rows[m].every(handoff);
    (rows[join ? m : m + 1] ??= []).push(l);
  }
  return rows;
}

/**
 * Old files had one row per layer and no tracks: pack them (order-safe). Clips pointing at a missing track are
 * packed onto new tracks on top. Returns the same object when there is nothing to fix.
 */
export function normalizeContainer<C extends { tracks?: Track[]; layers: Layer[] }>(c: C): C & { tracks: Track[] } {
  const have = new Map((c.tracks ?? []).map((t) => [t.id, t]));
  // a clip on a missing track, or an audio clip on a video track (or the other way round), is an orphan
  const orphans = c.layers.filter((l) => !l.track || !have.has(l.track) || !fitsTrack(l, have.get(l.track)));
  if (c.tracks && !orphans.length && audioFirst(c.tracks)) return c as C & { tracks: Track[] };
  const tracks = [...(c.tracks ?? [])];
  const assign = new Map<string, string>();
  for (const row of packRows(orphans.filter((l) => !isAudioClip(l)))) {
    const t = newTrack({ tracks });
    tracks.push(t);
    row.forEach((l) => assign.set(l.id, t.id));
  }
  for (const row of packRows(orphans.filter(isAudioClip))) {
    const t = newTrack({ tracks }, undefined, 'audio');
    tracks.push(t);
    row.forEach((l) => assign.set(l.id, t.id));
  }
  return { ...c, tracks: [...tracks.filter(isAudioTrack), ...tracks.filter((t) => !isAudioTrack(t))], layers: c.layers.map((l) => (assign.has(l.id) ? { ...l, track: assign.get(l.id) } : l)) };
}

/** the audio tracks come first in the list (bottom → top): they are drawn below the video ones */
export const audioFirst = (tracks: Track[]) => !tracks.some((t, i) => isAudioTrack(t) && tracks.slice(0, i).some((x) => !isAudioTrack(x)));

const normCache = new WeakMap<Project, Project>();
/** Project with every composition on tracks (idempotent, memoised per object). */
export function normalizeProject(p: Project): Project {
  const hit = normCache.get(p);
  if (hit) return hit;
  const q = convertGrades(p); // the colour effects of before
  let out: Project = normalizeContainer(q);
  if (q.comps?.length) {
    const comps = q.comps.map((c) => normalizeContainer(c));
    if (comps.some((c, i) => c !== q.comps![i])) out = { ...out, comps };
  }
  out = alignProject(out); // clips and keys on whole frames
  normCache.set(p, out);
  return out;
}

// ---- compositing order ----------------------------------------------------------------------------------------

const orderCache = new WeakMap<Layer[], { tracks: Track[]; out: Layer[] }>();
/** the picture clips bottom → top, as they composite (audio clips have no picture) */
export function stackOrder(c: { tracks: Track[]; layers: Layer[] }): Layer[] {
  const hit = orderCache.get(c.layers);
  if (hit && hit.tracks === c.tracks) return hit.out;
  const ti = new Map(c.tracks.map((t, i) => [t.id, i]));
  const out = c.layers
    .filter((l) => !isAudioClip(l))
    .map((l, i) => ({ l, i, k: ti.get(l.track ?? '') ?? 0 }))
    .sort((a, b) => a.k - b.k || a.l.start - b.l.start || a.i - b.i)
    .map((x) => x.l);
  orderCache.set(c.layers, { tracks: c.tracks, out });
  return out;
}

/** clips that render (clip on, track eye on, solo on tracks / clips respected), bottom → top */
export function renderedClips(c: { tracks: Track[]; layers: Layer[] }): Layer[] {
  const order = stackOrder(c);
  const tsolo = c.tracks.some((t) => t.solo);
  const lsolo = c.layers.some((l) => l.solo);
  const tr = new Map(c.tracks.map((t) => [t.id, t]));
  return order.filter((l) => {
    const t = tr.get(l.track ?? '');
    if (!l.enabled || (lsolo && !l.solo)) return false;
    if (t?.hidden || (tsolo && !t?.solo)) return false;
    return true;
  });
}

/** index of the clip directly below `i` in a rendered stack that is showing at time t (clip-to-below source) */
export function belowAt(stack: Layer[], i: number, t: number): Layer | undefined {
  for (let j = i - 1; j >= 0; j--) if (during(t, stack[j].start, stack[j].end)) return stack[j];
  return undefined;
}

export const clipsOn = (c: { layers: Layer[] }, trackId: string) => c.layers.filter((l) => l.track === trackId);

/** is [a, b] free on this track (ignoring `skip`)? */
export function trackFree(c: { layers: Layer[] }, trackId: string, a: number, b: number, skip?: Set<string>): boolean {
  return !c.layers.some((l) => l.track === trackId && !skip?.has(l.id) && overlaps(l, { start: a, end: b }));
}

/** Drop tracks that hold no clips (keeps at least `keep` tracks). Mutates. */
export function dropEmptyTracks(c: { tracks: Track[]; layers: Layer[] }, keep = 1) {
  const used = new Set(c.layers.map((l) => l.track));
  let tracks = c.tracks.filter((t) => used.has(t.id) || isAudioTrack(t));
  if (tracks.length < keep) tracks = c.tracks.slice(0, Math.max(keep, tracks.length));
  c.tracks = tracks;
}

/**
 * Re-pack a whole composition onto the fewest tracks (order-safe, see packRows). Existing tracks are reused bottom-up
 * (names / flags kept); extra empty ones are dropped. Mutates.
 */
export function compactTracks(c: { tracks: Track[]; layers: Layer[] }) {
  const vid = c.tracks.filter((t) => !isAudioTrack(t));
  const rows = packRows(stackOrder(c));
  const tracks: Track[] = rows.map((_, i) => vid[i] ?? newTrack({ tracks: vid.slice(0, i) }));
  rows.forEach((row, i) => row.forEach((l) => { l.track = tracks[i].id; }));
  // the audio tracks stay as they are, below the video ones (the first of the list)
  c.tracks = [...c.tracks.filter(isAudioTrack), ...(tracks.length ? tracks : vid.slice(0, 1))];
}

// ---- compositions -------------------------------------------------------------------------------------------

export function newComp(p: Project, name?: string, duration = 8): Comp {
  const n = (p.comps?.length ?? 0) + 1;
  const names = new Set(p.comps?.map((c) => c.name));
  let nm = name ?? `Comp ${n}`;
  for (let k = n; names.has(nm); k++) nm = `Comp ${k + 1}`;
  return { id: rid('c'), name: nm, duration, tracks: [{ id: rid('t'), name: 'V1' }], layers: [] };
}

/** every clip that places this comp, with the composition it sits in */
export function compUses(p: Project, id: string): { in: Container; layer: Layer }[] {
  const out: { in: Container; layer: Layer }[] = [];
  for (const c of [p as Container, ...(p.comps ?? [])]) for (const l of c.layers) if (l.kind === 'comp' && l.comp === id) out.push({ in: c, layer: l });
  return out;
}

export interface CompNode {
  /** null = the main timeline */
  id: string | null;
  name: string;
  duration: number;
  /** a storyboard is marked in the switcher */
  kind?: 'storyboard';
  children: CompNode[];
}

/**
 * The project's timelines as a tree: the main one, then every composition nothing places (a timeline of its own),
 * each with the compositions it places nested under it (in the order they first play). A comp placed in several
 * timelines shows under each of them.
 */
export function compTree(p: Project): CompNode[] {
  const comps = p.comps ?? [];
  const byId = new Map(comps.map((c) => [c.id, c]));
  const used = new Set<string>();
  for (const c of [p as Container, ...comps]) for (const l of c.layers) if (l.kind === 'comp' && l.comp) used.add(l.comp);
  const kids = (c: Container, path: Set<string>): CompNode[] => {
    const ids = [...new Set([...c.layers].sort((a, b) => a.start - b.start).filter((l) => l.kind === 'comp' && l.comp && byId.has(l.comp)).map((l) => l.comp!))];
    return ids.filter((id) => !path.has(id)).map((id) => node(byId.get(id)!, path));
  };
  const node = (c: Comp, path: Set<string>): CompNode => ({ id: c.id, name: c.name, duration: c.duration, kind: c.kind, children: kids(c, new Set([...path, c.id])) });
  return [
    { id: null, name: 'Main', duration: p.duration, children: kids(p, new Set()) },
    ...comps.filter((c) => !used.has(c.id)).map((c) => node(c, new Set())),
  ];
}

/** the path of ids from a root of `compTree` down to `id` (inclusive; first found), or null */
export function compPath(tree: CompNode[], id: string | null): (string | null)[] | null {
  for (const n of tree) {
    if (n.id === id) return [n.id];
    const sub = compPath(n.children, id);
    if (sub) return [n.id, ...sub];
  }
  return null;
}

/** does comp `from` show comp `target` (itself or anywhere nested inside)? */
export function compReaches(p: Project, from: string, target: string, seen = new Set<string>()): boolean {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const c = p.comps?.find((x) => x.id === from);
  return !!c?.layers.some((l) => l.kind === 'comp' && !!l.comp && compReaches(p, l.comp, target, seen));
}

/** can comp `child` be placed inside composition `parent` (null = main) without a loop? */
export const canNest = (p: Project, parent: string | null, child: string) => !parent || !compReaches(p, child, parent);

export const compOffset = (l: Layer) => (typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0);
export const compLoops = (l: Layer) => l.params.loop === true;
/** the comp second a comp clip shows at its start */
const compStartsAt = (l: Layer, c: Comp) => (isRemapped(l) ? sourceTime(l, l.start, c.duration) : compOffset(l));

/** song time a comp's local 0 lines up with when it's edited on its own: set by hand, else its first placement */
export function auditionOf(p: Project, id: string, depth = 0): number {
  const c = p.comps?.find((x) => x.id === id);
  if (!c || depth > 8) return 0;
  if (typeof c.audition === 'number') return c.audition;
  const main = p.layers.filter((l) => l.kind === 'comp' && l.comp === id).sort((a, b) => a.start - b.start)[0];
  if (main) return Math.max(0, main.start - compStartsAt(main, c));
  for (const o of p.comps ?? []) {
    const l = o.layers.filter((x) => x.kind === 'comp' && x.comp === id).sort((a, b) => a.start - b.start)[0];
    if (l) return Math.max(0, auditionOf(p, o.id, depth + 1) + l.start - compStartsAt(l, c));
  }
  return 0;
}

/**
 * Seconds of source a clip can show from its in-point (video at its speed, comp at its duration); null when it has
 * no fixed length (generators, images, unknown media, time-remapped clips).
 */
export function sourceLen(l: Layer, p: Project, media: MediaItem[]): number | null {
  if (isRemapped(l)) return null;
  const off = typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0;
  if (l.kind === 'comp') {
    const c = p.comps?.find((x) => x.id === l.comp);
    return c ? Math.max(0.05, c.duration - off) : null;
  }
  const sp = typeof l.params.speed === 'number' ? Math.max(0, l.params.speed) : 1;
  if (l.kind === 'audio') {
    const n = soundLen(p, l);
    return typeof n === 'number' && n > 0 && sp > 0 ? Math.max(0.05, (n - off) / sp) : null;
  }
  if (l.kind !== 'video' || !l.media) return null;
  const it = media.find((m) => m.id === l.media);
  if (!it || !(it.duration > 0)) return null;
  if (sp <= 0) return null; // frozen: one frame, any length
  return Math.max(0.05, (it.duration - off) / sp);
}

/** does the clip repeat its source past the end? (video default on, comps and audio clips default off) */
export const clipLoops = (l: Layer) => (l.kind === 'comp' || l.kind === 'audio' ? compLoops(l) : l.params.loop !== false);

/**
 * The longest a clip can be stretched to (s, whole frames): footage with Loop and Hold last frame both off ends where
 * its source does, counted from the in-point. null = no limit.
 */
export function lengthLimit(l: Layer, p: Project, media: MediaItem[]): number | null {
  if ((l.kind !== 'video' && l.kind !== 'audio') || clipLoops(l) || l.params.hold === true) return null;
  return footageLen(l, p, media);
}

/** sourceLen in whole frames, never past the source (less than 1/20 of a frame short is rounding noise) */
export function footageLen(l: Layer, p: Project, media: MediaItem[]): number | null {
  const len = sourceLen(l, p, media);
  return len === null ? null : Math.max(1, Math.floor(len * p.fps + 0.05)) / p.fps;
}

/**
 * How far a clip's edges can be pulled outwards under its lengthLimit. A head trim takes the in-point along, so it can
 * always go back to the source's start; from in-point 0 on, the whole source is the limit. A clip that is already too
 * long (an option switched off, a later in-point…) is left as it is: it can't grow, only shrink.
 */
export function trimLimits(l: Layer, p: Project, media: MediaItem[]): { minStart: number; maxEnd: number } {
  const len = lengthLimit(l, p, media);
  if (len === null) return { minStart: -Infinity, maxEnd: Infinity };
  const whole = lengthLimit({ ...l, params: { ...l.params, offset: 0 } }, p, media)!;
  const sp = typeof l.params.speed === 'number' ? l.params.speed : 1;
  const back = Math.floor((compOffset(l) / sp) * p.fps + 0.05) / p.fps;
  return { minStart: Math.min(l.start, l.end - whole, l.start - back), maxEnd: Math.max(l.end, l.start + len) };
}

/** all clips of the project, every composition */
export const allLayers = (p: Project): Layer[] => (p.comps?.length ? [...p.layers, ...p.comps.flatMap((c) => c.layers)] : p.layers);

// ---- song-time views for nested compositions ------------------------------------------------------------------

const lyrCache = new WeakMap<Lyrics, Map<number, Lyrics>>();
/** lyrics expressed in a local time where song time = local + dt */
export function shiftLyrics(l: Lyrics | undefined, dt: number): Lyrics | undefined {
  if (!l || !dt) return l;
  let m = lyrCache.get(l);
  if (!m) lyrCache.set(l, (m = new Map()));
  const k = Math.round(dt * 1000);
  let s = m.get(k);
  if (!s) {
    s = { ...l, lines: l.lines.map((x) => ({ ...x, words: x.words.map((w) => ({ ...w, t: w.t - dt, e: w.e - dt })) })) };
    if (m.size >= 200) m.clear(); // a time-remapped comp asks for a new shift every frame
    m.set(k, s);
  }
  return s;
}

// ---- optical flow ranges ----------------------------------------------------------------------------------------
// A flow copy (analyze/flow.py) covers only source seconds [from, to) of a clip — the part the timeline uses.

/** seconds kept around the used range, so small trims don't need a recompute */
export const FLOW_HANDLE = 0.5;

/** source seconds [from, to] a video clip shows (in-point, speed, length — or its time remap; looping = the rest of the clip) */
export function flowWindow(l: Layer, item: MediaItem): { from: number; to: number } {
  const off = typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0;
  if (isRemapped(l)) {
    const [lo, hi] = remapSpan(l);
    const dur = item.duration > 0 ? item.duration : Math.max(off, hi);
    const within = (v: number) => Math.min(dur, Math.max(0, v));
    if (l.params.loop !== false && hi > dur + 1e-3) return { from: within(Math.min(off, lo)), to: dur };
    return { from: within(lo), to: within(hi) };
  }
  const sp = typeof l.params.speed === 'number' ? Math.max(0, l.params.speed) : 1;
  const dur = item.duration > 0 ? item.duration : off + (l.end - l.start) * sp;
  const need = (l.end - l.start) * sp;
  const loops = l.params.loop !== false && need > dur - off + 1e-3;
  return { from: Math.min(off, dur), to: loops ? dur : Math.min(dur, off + need) };
}

/** does a flow copy cover what this clip shows? (1-frame tolerance) */
export function flowCovers(flow: { from?: number; to?: number } | undefined, l: Layer, item: MediaItem): boolean {
  if (!flow) return false;
  const w = flowWindow(l, item);
  const tol = 1 / Math.max(1, item.fps || 30);
  return (flow.from ?? 0) <= w.from + tol && (flow.to ?? item.duration) >= w.to - tol;
}

/** range to compute for a clip's footage: the hull of every flow-enabled clip using it (all compositions), + handles */
export function flowRange(p: Project, item: MediaItem, also?: Layer): { from: number; to: number } {
  const ws = allLayers(p).filter((l) => l.kind === 'video' && l.media === item.id && (l.params.flow === true || l.id === also?.id)).map((l) => flowWindow(l, item));
  if (also && !ws.length) ws.push(flowWindow(also, item));
  if (!ws.length) return { from: 0, to: item.duration };
  const from = Math.max(0, Math.min(...ws.map((w) => w.from)) - FLOW_HANDLE);
  const to = Math.min(item.duration || Infinity, Math.max(...ws.map((w) => w.to)) + FLOW_HANDLE);
  return { from: +from.toFixed(3), to: +to.toFixed(3) };
}

/**
 * How much the time remaps around a composition slow its clips down (the slowest of the places it's used in; 1 = not
 * at all) — footage inside a comp that a remapped clip slows needs that many more in-between frames.
 */
export function nestRate(p: Project, compId: string | null, depth = 0): number {
  if (!compId || depth > 8) return 1;
  const rates = compUses(p, compId).map((u) => {
    const own = isRemapped(u.layer) ? remapSlowest(u.layer, p.fps) || 1 : 1;
    return own * nestRate(p, isMain(u.in) ? null : u.in.id, depth + 1);
  });
  return rates.length ? Math.min(...rates) : 1;
}

// ---- ripple editing ------------------------------------------------------------------------------------------
// Ripple mode: a change to a clip shifts the clips that follow it, on every track. "Follow" goes by start time, so a
// shot crossfading into the next one (they overlap) still takes the next one along.

/**
 * clips that ripple with a change to a clip starting at `from`: every clip starting after it (all tracks), minus
 * `skip`; `inclusive` also takes clips starting at the same moment (a move takes stacked clips along, a trim doesn't)
 */
export function rippleSet(c: { layers: Layer[] }, from: number, skip: Set<string>, inclusive = true): Set<string> {
  return new Set(c.layers.filter((l) => !skip.has(l.id) && (inclusive ? l.start >= from - 1e-4 : l.start > from + 1e-4)).map((l) => l.id));
}

/**
 * Clamp a shift of the clips `ids` so that, going left, none starts before 0 or runs into a clip that stays on its
 * track: not past its end when they didn't overlap, never past its start when they did (crossfades survive).
 * `ignore` = clips that change along (the one being trimmed); `freeTrack` = a track not to check (ripple delete closes
 * the gap there by construction). Going right is never limited.
 */
export function rippleClamp(c: { layers: Layer[] }, ids: Set<string>, delta: number, ignore: Set<string> = new Set(), freeTrack?: string): number {
  if (delta >= 0) return delta;
  let d = delta;
  for (const m of c.layers) {
    if (!ids.has(m.id)) continue;
    d = Math.max(d, -m.start);
    if (m.track === freeTrack) continue;
    for (const s of c.layers) {
      if (ids.has(s.id) || ignore.has(s.id) || s.track !== m.track || s.start >= m.start - 1e-4) continue;
      d = Math.max(d, (s.end <= m.start + 1e-4 ? s.end : s.start + 0.05) - m.start);
    }
  }
  return Math.min(0, d);
}

/**
 * How far a ripple delete of `l` pulls the rest back: its length, or — when the next clip on its track starts sooner
 * (a crossfade) — up to that clip, which then takes `l`'s place (and its overlap with the clip before).
 */
export function rippleDeleteShift(c: { layers: Layer[] }, l: Layer, after: Set<string>): number {
  const next = c.layers.filter((x) => after.has(x.id) && x.track === l.track).reduce((m, x) => Math.min(m, x.start), Infinity);
  const want = Math.min(l.end - l.start, next - l.start);
  return rippleClamp(c, after, -want, new Set(), l.track);
}

/**
 * Compositions with `autoDuration` last until their last clip ends. Run after every edit (store RULES), so adding,
 * moving, trimming or deleting a clip carries the length along. A comp with no clips keeps the length it has.
 */
export function syncAutoDuration(before: Project, after: Project): Project {
  const want = (c: Comp) => c.layers.reduce((m, l) => Math.max(m, l.end), 0);
  if (!after.comps?.some((c) => c.autoDuration && c.layers.length && Math.abs(want(c) - c.duration) > 1e-6)) return after;
  return {
    ...after,
    comps: after.comps.map((c) => {
      if (!c.autoDuration || !c.layers.length) return c;
      const d = Math.max(0.1, want(c));
      return Math.abs(d - c.duration) > 1e-6 ? { ...c, duration: d } : c;
    }),
  };
}
