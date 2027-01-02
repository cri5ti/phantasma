// Match areas (the circles button while two frames are compared): the person marks the same things in both frames, the jacket
// here and the jacket there, and the playhead's clip gets a Color correction that brings its areas to the marker's.
//
// The correction is an effect of its own, the last of the clip, so a grade it already has stays as it is. What it was matched
// by is kept on it (its `areas` setting, core/areaMatch.ts): the circles come back whenever the two frames are compared, and
// moving one works it out again. How much of it applies is the effect's Amount.
import type { Draft } from 'immer';
import { GRADE_PARAMS } from '../comp/common';
import { areaGap, FIT_KEYS, fitAreas, gradeColors, readAreas, spotColor, writeAreas, type AreaPair, type Areas, type Color, type FirstArea, type Spot } from '../core/areaMatch';
import { effectsOf } from '../core/effects';
import { during, frameAt } from '../core/frames';
import { picturePixels, type Rgb } from '../core/matchShot';
import { baseAt, easeForKey, setValue } from '../core/params';
import { containerOf, renderedClips } from '../core/timeline';
import type { Effect, Layer, Project } from '../core/types';
import { Engine } from '../render/engine';
import { compareAt, compareFrame, setCompare } from './compare';
import { newEffect } from './effectActions';
import { getPlayer, sceneOf, sceneProject } from './previewCache';
import { lockedBy } from './templateActions';
import { outNow, store, type UIState } from './store';
import { toast } from './toast';

/** the marker's frame (left, what it should look like) and the playhead's (right, the one to correct) */
export type Side = 'ref' | 'own';
export const areasOn = (s: UIState) => !!s.areas && s.mode === 'edit' && compareAt(s) !== null;

// ---- which clips ------------------------------------------------------------------------------------------------------

const clips = (s: UIState) => containerOf(s.project, s.comp);
/** the clip a frame is of: the selected one when it is there, else the topmost footage, else the topmost of anything */
function clipAt(s: UIState, t: number, selected: boolean): Layer | undefined {
  const here = renderedClips(clips(s)).filter((l) => l.kind !== 'audio' && during(t, l.start, l.end)).reverse();
  return (selected && here.find((l) => l.id === s.sel.layerId)) || here.find((l) => l.kind === 'video' || l.kind === 'image' || l.kind === 'comp') || here[0];
}
export const clipOf = (s: UIState, side: Side, t = store.time) => (side === 'own' ? clipAt(s, t, true) : clipAt(s, compareAt(s) ?? 0, false));
const frameOf = (s: UIState, side: Side) => (side === 'own' ? frameAt(store.time, outNow().fps) : compareFrame(s) ?? 0);

/** the clip's correction by areas, and the areas */
export function matchedBy(l: Layer | undefined): { fx: Effect; areas: Areas } | null {
  for (const fx of l ? effectsOf(l) : []) { const areas = fx.type === 'color' ? readAreas(fx.params.areas) : null; if (areas) return { fx, areas }; }
  return null;
}

/** why `own` can't be matched to `ref`, '' when it can */
export function areaProblem(s: UIState, own: Layer | undefined, ref: Layer | undefined): string {
  if (!own) return 'There is no clip at the playhead';
  if (!ref) return 'There is no clip at the blue marker';
  if (own.id === ref.id) return own.kind === 'comp' ? `Both frames are of “${own.name}”: open it to match its shots to each other` : `Both frames are of the clip “${own.name}”: compare two different clips`;
  return areaLock(s, own);
}
/** why the clip's correction can't be changed, '' when it can */
export function areaLock(s: UIState, own: Layer | undefined): string {
  const t = lockedBy(own);
  if (t) return `“${own!.name}” takes its settings from the template “${t.name}”`;
  return own && (own.locked || clips(s).tracks.find((x) => x.id === own.track)?.locked) ? `“${own.name}” is locked` : '';
}
/** the area that waits for its counterpart (of a clip of the open composition: it may have been picked in another) */
export const firstOf = (s: UIState): FirstArea | null => { const f = s.areas?.first; return f && clips(s).layers.some((l) => l.id === f.clip) ? f : null; };

// ---- the pictures -------------------------------------------------------------------------------------------------------

interface Shot { data: Uint8ClampedArray; width: number; height: number }
/** wide enough to average in, small enough to read at once */
const WIDE = 640;
function read(src: CanvasImageSource & { width: number; height: number }): Shot {
  const width = Math.min(WIDE, src.width), height = Math.max(1, Math.round((width * src.height) / src.width));
  const g = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { alpha: false, willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, width, height);
  return { data: g.getImageData(0, 0, width, height).data, width, height };
}

/** draws the clip to correct without its correction: on first use, until the areas are closed */
let clean: Engine | null = null;
const without = (p: Project, comp: string | null, clip: string, fx: string): Project => {
  const less = <T extends { layers: Layer[] }>(c: T): T => ({ ...c, layers: c.layers.map((l) => (l.id === clip ? { ...l, effects: effectsOf(l).filter((e) => e.id !== fx) } : l)) });
  return comp ? { ...p, comps: p.comps?.map((c) => (c.id === comp ? less(c) : c)) } : less(p);
};
// the last frames read, for as long as the project is the one they were read from (`kept` moves it on past our own edits)
const shots = new Map<string, Promise<Shot | null>>();
let from: Project | null = null;
const kept = () => { from = sceneProject(store.state.project); };

const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));
let watching = false;
/** closing the areas lets go of the pictures and the renderer */
function watch() {
  if (watching) return;
  watching = true;
  store.subscribe(() => { if (!store.state.areas && (clean || shots.size)) { clean?.dispose(); clean = null; shots.clear(); } });
}
/** frame f of the open composition, `less` a clip's correction; null when it can't be drawn */
function shotAt(f: number, less?: { clip: string; fx: string }): Promise<Shot | null> {
  watch();
  const s = store.state, now = sceneProject(s.project);
  if (from !== now) { shots.clear(); from = now; }
  const key = `${s.comp} ${f} ${less ? less.fx : ''}`;
  const have = shots.get(key);
  if (have) return have;
  const made = (async () => {
    // (drawn while its footage is still coming: again in a moment, a few times at most)
    for (let n = 0; ; n++) {
      let got: Shot | null = null, whole = false;
      if (less) {
        clean ??= new Engine();
        clean.setScene({ ...sceneOf(s), project: without(s.project, s.comp, less.clip, less.fx), keyView: null, solo: null, watch: false });
        got = await clean.render(f, (cv, complete) => { whole = complete; return read(cv); });
      } else {
        const m = await getPlayer().picture(f);
        if (m) { whole = m.complete; try { got = read(m.bmp); } catch { whole = false; } m.done(); }
      }
      if (whole || n >= 6) return got;
      await wait(250);
    }
  })().catch((e) => { shots.delete(key); throw e; });
  shots.set(key, made);
  if (shots.size > 8) shots.delete(shots.keys().next().value!);
  return made;
}

/** the frame of a side as it has to be read: the reference as shown, the other clip without its correction */
const shotOf = (side: Side, f: number, own: Layer | undefined) => {
  const m = side === 'own' ? matchedBy(own) : null;
  return shotAt(f, m ? { clip: own!.id, fx: m.fx.id } : undefined);
};

/** a few pixels spread over a picture, black bars left out: what the correction should leave as it is */
function restOf(shot: Shot): Rgb {
  const px = picturePixels(shot), n = px.length / 3, want = Math.min(160, n), out = new Float32Array(want * 3);
  for (let i = 0; i < want; i++) { const j = Math.floor(((i + 0.5) * n) / want); out.set(px.subarray(j * 3, j * 3 + 3), i * 3); }
  return out;
}

// ---- the correction -----------------------------------------------------------------------------------------------------

const layerOf = (s: UIState, id: string) => clips(s).layers.find((l) => l.id === id);
/** the clip's correction worked out from these areas: added when it has none, gone with the last area. `shot`: its frame without it */
function put(clip: string, areas: Areas, shot: Shot | null, merge?: string) {
  const l = layerOf(store.state, clip), lock = areaLock(store.state, l);
  if (!l) return;
  if (lock) return toast(`⚠ ${lock}`);
  const had = matchedBy(l)?.fx.id;
  const fit = areas.pairs.length ? fitAreas(areas.pairs.map((p) => ({ from: p.own.c, to: p.ref.c })), shot ? restOf(shot) : new Float32Array(), areas.light) : {};
  store.edit((p) => {
    const d = (containerOf(p as Project, store.state.comp) as Draft<Project>).layers.find((x) => x.id === clip);
    if (!d) return;
    if (!Array.isArray(d.effects)) d.effects = [];
    const e = d.effects.find((x) => x?.id === had);
    if (!areas.pairs.length) { d.effects = d.effects.filter((x) => x?.id !== had); if (!d.effects.length) delete d.effects; return; }
    if (!e) { d.effects.push(newEffect('color', { ...fit, areas: writeAreas(areas) }) as Draft<Effect>); return; }
    for (const k of FIT_KEYS) delete e.params[k];
    Object.assign(e.params, fit, { areas: writeAreas(areas) });
    e.enabled = true;
  }, { label: areas.pairs.length ? `Match areas · ${l.name}` : `Remove matched areas · ${l.name}`, ...(merge ? { merge, whole: true } : {}) });
  kept();
}

/** the clip's settings at the playhead, as plain numbers */
const settingsAt = (fx: Effect, t: number): Record<string, number> => Object.fromEntries(GRADE_PARAMS.filter((d) => d.type === 'number' && fx.params[d.key] !== undefined).map((d) => [d.key, Number(baseAt(fx.params[d.key], t, d.default)) || 0]));
/** how each area stands: the reference, the clip now, and how far off it was and is (steps one can just see) */
export function standing(fx: Effect, areas: Areas, t: number): { ref: Color; now: Color; before: number; after: number }[] {
  const g = fx.enabled ? settingsAt(fx, t) : {};
  return areas.pairs.map((p) => {
    const now = [...gradeColors(Float32Array.from(p.own.c), g)] as Color, pair = { from: p.own.c, to: p.ref.c };
    return { ref: p.ref.c, now, before: areaGap(p.own.c, pair, areas.light), after: areaGap(now, pair, areas.light) };
  });
}

const failed = (e: unknown) => toast(`⚠ match areas: ${(e as Error)?.message ?? e}`);

/** have the playhead's frame ready without its correction, so the first press on it doesn't wait for it */
export const warmAreas = (own: Layer) => void shotOf('own', frameOf(store.state, 'own'), own).catch(() => undefined);

/** an area picked on one side; with the other side's, they are a pair */
export async function pickArea(side: Side, spot: Spot) {
  try {
    const s = store.state, l = clipOf(s, side), f = frameOf(s, side), fps = outNow().fps;
    if (!s.areas || !l) return;
    const shot = await shotOf(side, f, l), c = shot && spotColor(shot, spot);
    if (!store.state.areas) return; // closed meanwhile
    if (!c) return toast('⚠ that frame could not be read');
    const half: FirstArea = { ...spot, side, clip: l.id, t: f / fps - l.start, c }, first = firstOf(store.state);
    if (!first || first.side === side) return store.set({ areas: { first: half } });
    const own = side === 'own' ? half : first, ref = side === 'own' ? first : half;
    const target = layerOf(store.state, own.clip), bad = areaProblem(store.state, target, layerOf(store.state, ref.clip));
    if (bad) { store.set({ areas: { first: null } }); return toast(`⚠ ${bad}`); }
    const was = matchedBy(target)?.areas;
    const at = ({ x, y, r, t, c: col }: FirstArea) => ({ x, y, r, t, c: col });
    const pair: AreaPair = { ref: { ...at(ref), clip: ref.clip }, own: at(own) };
    const base = side === 'own' ? shot : await shotOf('own', frameAt(target!.start + own.t, fps), target);
    put(own.clip, { light: was?.light ?? true, pairs: [...(was?.pairs ?? []), pair] }, base);
    store.set({ areas: { first: null } });
  } catch (e) { failed(e); }
}

/** moving a circle, or changing its size: `to` as often as the pointer moves, the newest wins; `end` when it is let go */
export function moveArea(clip: string, i: number, side: Side) {
  const s = store.state, f = frameOf(s, side), fps = outNow().fps, merge = `areas ${clip} ${i} ${side} ${Date.now()}`;
  const l = layerOf(s, clip), refClip = side === 'ref' ? clipOf(s, 'ref') : undefined;
  let next: Spot | null = null, busy = false;
  const work = async () => {
    if (busy) return;
    busy = true;
    try {
      const shot = await shotOf(side, f, l);
      // (the picture for the rest of the frame is the clip's own, whichever side moves)
      const own = layerOf(store.state, clip), m = matchedBy(own);
      const base = side === 'own' ? shot : m && own && (await shotOf('own', frameAt(own.start + m.areas.pairs[i].own.t, fps), own));
      while (next && shot) {
        const spot = next, c = spotColor(shot, spot), now = matchedBy(layerOf(store.state, clip));
        next = null;
        if (!c || !now?.areas.pairs[i]) break;
        const pairs = now.areas.pairs.map((p, k) => (k !== i ? p : side === 'own' ? { ...p, own: { ...spot, c, t: f / fps - own!.start } } : { ...p, ref: { ...spot, c, clip: refClip?.id ?? p.ref.clip, t: f / fps - (refClip?.start ?? 0) } }));
        put(clip, { ...now.areas, pairs }, base ?? null, merge);
        await new Promise(requestAnimationFrame); // one a frame: the player draws in between
      }
    } catch (e) { failed(e); } finally { busy = false; }
  };
  return (to: Spot) => { next = to; void work(); };
}

/** the areas changed without a new circle: one removed, brightness on or off; `again`: every circle read anew (the clips were graded since) */
export async function changeAreas(clip: string, fn: (a: Areas) => Areas, again = false) {
  try {
    const l = layerOf(store.state, clip), m = matchedBy(l);
    if (!l || !m) return;
    let a = fn(m.areas);
    const fps = outNow().fps, shot = a.pairs.length ? await shotOf('own', frameAt(l.start + a.pairs[0].own.t, fps), l) : null;
    if (again) {
      const pairs: AreaPair[] = [];
      for (const p of a.pairs) {
        const r = layerOf(store.state, p.ref.clip);
        const own = await shotOf('own', frameAt(l.start + p.own.t, fps), l), ref = r ? await shotOf('ref', frameAt(r.start + p.ref.t, fps), undefined) : null;
        pairs.push({ own: { ...p.own, c: (own && spotColor(own, p.own)) ?? p.own.c }, ref: { ...p.ref, c: (ref && spotColor(ref, p.ref)) ?? p.ref.c } });
      }
      a = { ...a, pairs };
    }
    put(clip, a, shot);
  } catch (e) { failed(e); }
}

/** done: the correction stays as an ordinary Color correction, its areas go, and the circles are put away */
export function saveAreas(clip: string) {
  const l = layerOf(store.state, clip), had = matchedBy(l)?.fx.id, lock = areaLock(store.state, l);
  if (!l || !had) return;
  if (lock) return toast(`⚠ ${lock}`);
  store.edit((p) => {
    const e = (containerOf(p as Project, store.state.comp) as Draft<Project>).layers.find((x) => x.id === clip)?.effects?.find((x) => x?.id === had);
    if (e) delete e.params.areas;
  }, { label: `Save matched colours · ${l.name}` });
  store.set({ areas: null });
  toast(`Saved in the Color correction of “${l.name}”`);
}

/** the frames a pair was picked in, side by side */
export function showPair(clip: string, i: number) {
  const s = store.state, l = layerOf(s, clip), p = matchedBy(l)?.areas.pairs[i], r = p && layerOf(s, p.ref.clip);
  if (!l || !p) return;
  if (r) setCompare(r.start + p.ref.t);
  store.seek(l.start + p.own.t);
}
/** from the effect's card: compare the frames it was matched by, with the circles */
export function openAreas(l: Layer) {
  store.set({ sel: { ...store.state.sel, layerId: l.id } });
  if (compareAt(store.state) === null) setCompare(l.start);
  store.set({ areas: { first: null } });
  showPair(l.id, 0);
}
export const toggleAreas = () => store.set({ areas: store.state.areas ? null : { first: null } });

/** how much of the correction applies, at the playhead (a keyframe when it has some, or with auto-key) */
export function setAmount(clip: string, fxId: string, v: number) {
  const def = GRADE_PARAMS.find((d) => d.key === 'gMix')!, t = store.time;
  store.edit((p) => {
    const e = (containerOf(p as Project, store.state.comp) as Draft<Project>).layers.find((l) => l.id === clip)?.effects?.find((x) => x?.id === fxId);
    if (e) e.params.gMix = setValue(e.params.gMix as never, t, v, store.state.autoKey, easeForKey(def, e.params.gMix as never, t)) as never;
  }, `${clip}.${fxId}.gMix`);
  kept();
}
export const amountOf = (fx: Effect, t: number) => Number(baseAt(fx.params.gMix, t, 1));
