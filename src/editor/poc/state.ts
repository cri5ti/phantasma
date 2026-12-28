// The POC stage's state: which scene, picture and camera are open, the tool, what is selected, and the edits. The scenes are in the
// project (`project.poc`, src/core/resolve/types.ts), so every edit is an undo step and is saved with it; marking or setting something
// solves the scene again in the same step (src/core/resolve/solve.ts).
import { produce, type Draft } from 'immer';
import { useMemo, useRef, useSyncExternalStore } from 'react';
import { uid } from '../../core/project';
import { bends, BULGE, sameEdge, TELLS } from '../../core/resolve/bulge';
import { homeOf, seenOf, shiftsOf } from '../../core/resolve/moved';
import { changeObject, evenOut, extent, makeObject, moveShape, OBJ, partCorner, settleObj } from '../../core/resolve/place';
import { livePins, pinOf, sightOf, slide, toFloor } from '../../core/resolve/pins';
import { tiesOf } from '../../core/resolve/ties';
import { colorOf, withTones } from '../../core/resolve/tones';
import { fitCuboid, tipped } from '../../core/resolve/cuboid';
import { add, applySolved, dot, doubtful, isSquare, knownOf, mul, solveScene, dist, sub, type Known, type Solved, type Still } from '../../core/resolve/solve';
import { lieOf } from '../../core/resolve/lie';
import { objectOf } from '../../core/resolve/objects';
import { putOut, saying, setSide, tellsWay, tidyOut, unseen, waysOf } from '../../core/resolve/open';
import { keepOnLines, lineAt, lineHere } from '../../core/resolve/lines';
import { boxOf, pointName, posOf, report, seenOn, type Report } from '../../core/resolve/report';
import { blankScene, edgesOf, faceName, facePts, flatPts, linesOf, ownPoints, pointsOn, readPoc, type FaceRef, type FreeCam, type Obj, type PlaneShape, type PocScene, type Pt, type Rule, type Shape, type Shot, type Solid, type V3 } from '../../core/resolve/types';
import { defaultFree, lookAt } from '../../core/freeCam';
import { store, useStore } from '../store';
import { toast } from '../toast';
import { solveAway } from './solver';
import type { SideName, View } from './view';

export type Tool = 'select' | 'plane' | 'cube' | 'measure' | 'camera' | 'box' | 'poly';
/** (`bow`: a line pulled onto its edge on the open picture, and `edge`: a side of a shape, by their two corners: `a|b`.) `of`: the shape a corner
 *  or a side was picked on; `face`: the face a shape was picked by. `shot`: a picture, and the camera that was worked out for it */
export interface Item { kind: 'shape' | 'point' | 'edge' | 'object' | 'measure' | 'angle' | 'bow' | 'shot'; id: string; of?: string; face?: FaceRef }
export type Sel = Item | null;
/** what a mark being drawn is: a new place, a point that is there already, or a corner that cannot be seen */
export type Corner = Pt | { id: string } | null;
/** the plane an object is being drawn on: a point of it, and its two directions and normal */
export interface Base { o: V3; x: V3; y: V3; n: V3 }
export type Draft_ =
  /** `gone`: corners taken back, for redo. A cuboid's `pull`: the corner of its face (0–3) whose other end is at `to` */
  | { kind: 'plane' | 'cube'; shot: string; pts: Corner[]; gone?: Corner[]; pull?: { from: number; to: Pt } }
  /** `own`: the point it starts from was made for it */
  | { kind: 'measure'; from: string; own?: boolean }
  | { kind: 'box'; base: Base; a: Pt; b: Pt; h: number; stage: 'base' | 'height' }
  /** `out`: a face being pulled out, into a cuboid that is marked or an object, by the place on it that was taken hold of */
  | { kind: 'poly'; base: Base; pts: Pt[]; h: number; stage: 'base' | 'height'; out?: { make: 'cuboid' | 'object'; face?: FaceRef; color?: string }; grip?: V3; off?: Off }
  /** a side being pulled out into a plane, along one of `dirs` */
  | { kind: 'edge'; a: string; b: string; of: string; dirs: V3[]; dir: number; h: number; stage: 'height'; grip: V3; off?: Off };
/** where the pointer was when the pull (or the view it is seen in) began, and how far out it was then. `flat`: that way runs into the screen
 *  here, so up is out */
export interface Off { v: View; at: Pt; h: number; flat: boolean }

/** what can be selected and taken hold of: everything, or only things as a whole, their faces, sides or points */
export type Take = 'all' | 'object' | 'face' | 'edge' | 'point';

export interface PocUI {
  scene: string | null;
  shot: string | null;
  /** the 3D side looks through this camera of one's own, or a picture's (`shot:<id>`); null: a view to turn about */
  through: string | null;
  /** `three`: with a side view under the 3D one */
  panes: 'picture' | 'both' | 'three' | 'scene';
  side: SideName;
  tool: Tool;
  take: Take;
  sel: Sel;
  /** what else is selected, the first one first */
  more: Item[];
  /** the right-click menu of what is selected, and the surface (or the place on a side; `m`: on the open picture) under the pointer */
  menu: { x: number; y: number; at?: V3; n?: V3; m?: Pt } | null;
  /** what a click would select: pointed at in a pane (`hotIn`, which shows its name too), a list or the menu. `hotAt`, `hotN`: the place on it */
  hot: Item | null;
  hotIn: string | null;
  hotAt?: V3;
  hotN?: V3;
  draft: Draft_ | null;
  /** a shape there already being marked on the open picture: which corner is next */
  marking: { shape: string; at: number } | null;
  gizmo: 'move' | 'turn' | 'size';
  view: FreeCam | null;
  pivot: V3;
  /** the picture thrown onto the surfaces */
  thrown: boolean;
  /** how solid the blocking is over the picture */
  solid: number;
  auto: boolean;
  adding: boolean;
  /** pointer down on something that changes the scene: hints wait */
  busy: boolean;
  /** an edit that is being solved, shown until it is, and how far that is (0–1) */
  pending: PocScene | null;
  work: { at: number; what: string } | null;
  /** the cuboid just drawn: its other corners can be put right */
  fresh: string | null;
}

let ui: PocUI = {
  scene: null, shot: null, through: null, panes: 'both', side: 'top', tool: 'select', take: 'all', sel: null, more: [], menu: null, hot: null, hotIn: null, draft: null, marking: null, gizmo: 'move', view: null, pivot: [0, 0, 0.5],
  thrown: true, solid: 0.55, auto: true, adding: false, busy: false, pending: null, work: null, fresh: null,
};
const subs = new Set<() => void>();
let drags = 0; // how many there were: each is an undo step of its own
export const pc = {
  get: () => ui,
  set(p: Partial<PocUI>) { if (p.busy && !ui.busy) drags++; ui = { ...ui, ...('sel' in p && !p.more ? { more: [] } : {}), ...p }; subs.forEach((l) => l()); },
  subscribe: (l: () => void) => { subs.add(l); return () => void subs.delete(l); },
};
export function usePc<T>(sel: (s: PocUI) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(pc.subscribe, () => {
    const v = sel(ui);
    if (last.current && Object.is(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  });
}

/** can a kind of thing be selected now */
export const takes = (what: Exclude<Take, 'all'>) => ui.take === 'all' || ui.take === what;
/** all that is selected, the first one first */
export const chosen = (u: Pick<PocUI, 'sel' | 'more'> = ui): Item[] => (u.sel ? [...u.more, u.sel] : []);
export const sameItem = (a: Item, b: Item) => a.kind === b.kind && (a.id === b.id || (a.kind === 'edge' && a.id === b.id.split('|').reverse().join('|')));
const MANY: Item['kind'][] = ['shape', 'point', 'edge', 'object'];
/** select something, or (`add`) with what is selected already; there already, it is taken out */
export function choose(it: Sel, add = false) {
  if (!add || !it) { if (it || !add) pc.set({ sel: it }); return; }
  const had = chosen().filter((x) => MANY.includes(x.kind)), all = had.some((x) => sameItem(x, it)) ? had.filter((x) => !sameItem(x, it)) : [...had, it];
  pc.set({ sel: all[all.length - 1] ?? null, more: all.slice(0, -1) });
}
export function chooseAll(all: Item[]) { pc.set({ sel: all[all.length - 1] ?? null, more: all.slice(0, -1) }); }
/** what a click would select is shown (null: nothing there) */
export function point(it: Item | null, pane: string | null = null, at?: V3, n?: V3) {
  const h = ui.hot;
  if (it === h || (it && h && sameItem(it, h) && it.face === h.face && it.of === h.of && ui.hotIn === pane)) return;
  pc.set({ hot: it, hotIn: it ? pane : null, hotAt: at, hotN: n });
}
/** the menu of what is under the pointer: of all that is selected when it is part of that */
export function openMenu(it: Sel, x: number, y: number, on?: { at?: V3; n?: V3; m?: Pt } | null) {
  if (!it) { pc.set({ menu: null }); return; }
  const had = chosen().find((q) => sameItem(q, it));
  if (!had) choose(it); else { const all = [...chosen().filter((q) => q !== had), { ...had, ...it }]; pc.set({ sel: all[all.length - 1], more: all.slice(0, -1) }); }
  pc.set({ menu: { x, y, ...(on ? { at: on.at, n: on.n, m: on.m } : {}) } });
}
/** is it still there */
export const exists = (sc: PocScene, it: Item): boolean => {
  const ends = it.id.split('|');
  return ({ shape: () => sc.shapes.some((s) => s.id === it.id), object: () => sc.objects.some((o) => o.id === it.id), point: () => sc.points.some((p) => p.id === it.id), measure: () => sc.measures.some((m) => m.id === it.id), angle: () => sc.angles.some((a) => a.id === it.id), shot: () => sc.shots.some((s) => s.id === it.id),
    edge: () => sc.shapes.some((s) => ends.every((p) => s.pts.includes(p))), bow: () => sc.shots.some((h) => h.bows?.some((w) => sameEdge(w, ends[0], ends[1]))) })[it.kind]();
};
/** the shape that is selected, or whose corner or side is */
export const shapeOfSel = (sc: PocScene, sel: Sel): Shape | undefined => {
  if (!sel) return undefined;
  const ends = sel.kind === 'point' ? [sel.id] : sel.kind === 'edge' || sel.kind === 'bow' ? sel.id.split('|') : null, has = (s: Shape) => !!ends && ends.every((p) => s.pts.includes(p));
  return sel.kind === 'shape' ? sc.shapes.find((s) => s.id === sel.id) : ends ? sc.shapes.find((s) => s.id === sel.of && has(s)) ?? sc.shapes.find(has) : undefined;
};

// ---- the open scene ------------------------------------------------------------------------------------------------------------

const stored = () => readPoc(store.state.project.poc).scenes;
/** with the edit being solved in its place */
const shown = (list: PocScene[], p: PocScene | null) => (p ? list.map((s) => (s.id === p.id ? p : s)) : list);
const scenesOf = () => shown(stored(), ui.pending);
export function useScenes() { const list = readPoc(useStore((s) => s.project.poc)).scenes, p = usePc((s) => s.pending); return shown(list, p); }
const pickScene = (list: PocScene[], id: string | null) => list.find((s) => s.id === id) ?? list[0] ?? null;
export const sceneNow = (): PocScene | null => pickScene(scenesOf(), ui.scene);
export function useScene(): PocScene | null { const list = useScenes(), id = usePc((s) => s.scene); return pickScene(list, id); }
/** …without the shapes that became objects: what the views show */
export const viewNow = (): PocScene | null => { const s = sceneNow(); return s && seenOf(s); };
export const shotOf = (sc: PocScene | null, id: string | null): Shot | null => sc?.shots.find((s) => s.id === id) ?? sc?.shots[0] ?? null;
export const shotNow = () => shotOf(sceneNow(), ui.shot);

const reports = new WeakMap<PocScene, Report>();
export function reportOf(sc: PocScene): Report {
  let r = reports.get(sc);
  if (!r) reports.set(sc, (r = report(homeOf(sc))));
  return r;
}

export type SolveMode = 'quick' | 'warm' | 'full' | false;

const known = new Map<string, Known>(); // by scene: what starting from nothing came to
const learn = (sc: PocScene, r: Solved | null, full: boolean) => { const k = known.get(sc.id); if (r && (full || !k || r.cost < k.cost)) known.set(sc.id, knownOf(sc, r)); };

/** an edit being solved in the worker: the stage shows `next` meanwhile and takes no other edits; the project gets it once, solved */
interface Job { base: PocScene; next: PocScene; label: string; merge?: string; back?: Partial<PocUI>; still?: Still; stop(): void }
let job: Job | null = null;

/** how to undo the last steps on this stage: from the project's `poc` as it was after one, the history steps it took and the state of the
 *  pointer's work before it (a plane's fourth corner undone leaves the three being drawn) */
interface Back { poc: unknown; steps: number; ui: Partial<PocUI> }
const trail: Back[] = [];
export const remember = (ui_: Partial<PocUI>, steps = 1) => { trail.push({ poc: store.state.project.poc, steps, ui: ui_ }); if (trail.length > 200) trail.shift(); };

/** one drag is one undo step, also when it pauses: its edits' key is its own (`#` and its number) */
const ofDrag = (merge?: string) => (merge && ui.busy ? `${merge}#${drags}` : merge);
let dragged: { key?: string; poc: unknown } | null = null; // the drag the last step was
function commit(base: PocScene, next: PocScene, label: string, merge?: string, back?: Partial<PocUI>) {
  if (next !== base) store.edit((p) => { p.poc = { scenes: stored().map((s) => (s.id === base.id ? next : s)) } as Draft<typeof p.poc>; }, { label: `POC · ${label}`, merge, whole: !!merge?.includes('#') });
  dragged = merge?.includes('#') ? { key: merge, poc: store.state.project.poc } : null;
  if (back) remember(back);
}
function finish(r: Solved | null | undefined) {
  const j = job;
  if (!j) return;
  job = null;
  pc.set({ pending: null, work: null });
  // changed by someone else meanwhile (an agent, the history panel): that stands
  if (stored().find((s) => s.id === j.base.id) !== j.base) return;
  commit(j.base, r === undefined ? j.next : produce(j.next, (d) => applySolved(d as PocScene, r)), j.label, j.merge, j.back);
}
/** stop solving: what was changed stays, not solved (Solve goes on from there) */
export function stopWork() { if (job) { job.stop(); finish(undefined); toast('Stopped: the scene is as it was solved before'); } }
function start(j: Omit<Job, 'stop'>, mode: 'warm' | 'full', said?: (r: Solved | null) => void) {
  const { done, stop } = solveAway(j.next, mode, known.get(j.base.id), (at, what) => { if (job === mine) pc.set({ work: { at, what } }); }, j.still);
  const mine: Job = { ...j, stop };
  job = mine;
  pc.set({ pending: j.next, work: { at: 0, what: '' } });
  void done.then((r) => { if (job !== mine) return; learn(j.next, r, true); finish(r); said?.(r); });
}

/** change the open scene: one undo step (edits with the same `merge` close together are one), solved again as `solve` says. `back`: what
 *  undoing it brings back of the drawing that made it; `still`: the camera that stays where it is while the scene is put right */
export function act(label: string, fn: (sc: Draft<PocScene>) => void, o: { merge?: string; solve?: SolveMode; back?: Partial<PocUI>; still?: Still } = {}) {
  if (job) { job.stop(); finish(undefined); }
  const now = sceneNow();
  if (!now) return;
  let next = produce(now, (d) => { fn(d); keepOnLines(now, d as PocScene); });
  if (next !== now) next = withTones(next);
  if (next === now && !o.solve) return; // (asked to solve with nothing changed: a drag that ends goes on from its quick solves)
  const mode = o.solve && (ui.auto || o.solve === 'full') ? o.solve : false;
  if (mode === 'quick') {
    const r = solveScene(next, 'quick', undefined, { still: o.still });
    // (a drag that loses the solution for a moment keeps what there was)
    if (r) next = produce(next, (d) => applySolved(d as PocScene, r));
  } else if (mode) {
    // going on from the last solution is quick: only what that does not settle is worth waiting for
    // (what was put by hand is gone on from: starting from nothing could come to another scene than the one that was looked at)
    const small = 7 * next.shots.length + 3 * next.points.length < 260, r = mode === 'warm' && (small || o.still) ? solveScene(next, 'only-warm', undefined, { still: o.still }) : null;
    if (!r || (!o.still && doubtful(next, r, known.get(now.id)))) { start({ base: now, next, label, merge: ofDrag(o.merge), back: o.back, still: o.still }, mode); return; }
    learn(next, r, !!o.still);
    next = produce(next, (d) => applySolved(d as PocScene, r));
  }
  commit(now, next, label, ofDrag(o.merge), o.back);
}

export function resolveNow() {
  const sc = sceneNow();
  if (!sc || job) return;
  const t = performance.now();
  start({ base: sc, next: sc, label: 'Solve' }, 'full', (r) => toast(r ? `Solved in ${((performance.now() - t) / 1000).toFixed(1)} s` : 'Not enough is marked yet: a plane (four corners) or a cuboid on one picture'));
}

/** a corner back while drawing; elsewhere what the last step on this stage was, with the drawing it ended */
export function undo() {
  if (job) {
    const j = job;
    j.stop(); job = null; pc.set({ pending: null, work: null, ...j.back });
    // what a drag did before it was let go is the same step
    if (dragged && dragged.key === j.merge && dragged.poc === store.state.project.poc) store.doUndo();
    return;
  }
  if (cornerBack()) return;
  const last = trail[trail.length - 1];
  if (last && last.poc === store.state.project.poc) {
    trail.pop();
    for (let i = 0; i < last.steps; i++) store.doUndo();
    pc.set(last.ui);
  } else store.doUndo();
}
export function cornerBack(): boolean {
  const d = ui.draft;
  if (d?.kind === 'plane' || d?.kind === 'cube') {
    if (d.kind === 'cube' && d.pull) { pc.set({ draft: { ...d, pull: undefined } }); return true; }
    if (!d.pts.length) { pc.set({ draft: null }); return false; }
    pc.set({ draft: { ...d, pts: d.pts.slice(0, -1), gone: [...(d.gone ?? []), d.pts[d.pts.length - 1]] } });
    return true;
  }
  if (d?.kind === 'edge' || (d?.kind === 'poly' && d.out)) { pc.set({ draft: null, tool: 'select' }); return true; }
  if (d?.kind === 'poly') { pc.set({ draft: d.stage === 'height' ? { ...d, stage: 'base', h: 0 } : d.pts.length > 1 ? { ...d, pts: d.pts.slice(0, -1) } : null }); return true; }
  if (d?.kind === 'box') { pc.set({ draft: null, busy: false }); return true; }
  if (d?.kind === 'measure') {
    pc.set({ draft: null });
    return !d.own; // (a point made for it goes with the history's step)
  }
  return false;
}
/** the corner that was taken back, or the history's next step. The fourth corner of a plane finishes it: `placed` is told the corners */
export function redo(placed: (pts: Corner[]) => void) {
  if (job) return;
  const d = ui.draft;
  if ((d?.kind === 'plane' || d?.kind === 'cube') && d.gone?.length) {
    const pts = [...d.pts, d.gone[d.gone.length - 1]];
    pc.set({ draft: { ...d, pts, gone: d.gone.slice(0, -1) } });
    placed(pts);
  } else if (!d) store.doRedo();
}

export function newScene() {
  const list = scenesOf(), s = blankScene(uid('sc'), `Scene ${list.length + 1}`);
  store.edit((p) => { p.poc = { scenes: [...list, s] } as Draft<typeof p.poc>; }, { label: 'POC · New scene' });
  openScene(s.id);
}
export function openScene(id: string) { pc.set({ scene: id, shot: null, through: null, sel: null, draft: null, marking: null, view: null, tool: 'select' }); }
export function deleteScene() {
  const sc = sceneNow();
  if (!sc) return;
  store.edit((p) => { p.poc = { scenes: scenesOf().filter((s) => s.id !== sc.id) } as Draft<typeof p.poc>; }, { label: 'POC · Delete scene' });
  openScene(scenesOf()[0]?.id ?? '');
  toast(`Deleted “${sc.name}” (undo brings it back)`);
}

/** what is selected in a scene; `shape`: the one the last of it is of; `ids`: the shapes and objects that are selected themselves, not only a corner or side of them */
export function useChosen(sc: PocScene) {
  const sel = usePc((s) => s.sel), more = usePc((s) => s.more);
  return useMemo(() => {
    const items = chosen({ sel, more }).filter((x) => exists(sc, x)), last = items[items.length - 1] ?? null, shape = shapeOfSel(sc, last) ?? null;
    return { items, last, shape, ids: new Set([...items.filter((x) => x.kind === 'shape' || x.kind === 'object').map((x) => x.id)]) };
  }, [sc, sel, more]);
}

// ---- pictures -----------------------------------------------------------------------------------------------------------------

export const urlOf = (src: string) => src.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
const images = new Map<string, Promise<HTMLImageElement>>();
export function imageOf(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    images.set(src, (p = new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { images.delete(src); no(new Error(`${src} could not be read`)); }; i.src = urlOf(src); })));
  }
  return p;
}

export async function addShots(srcs: string[]) {
  const got = await Promise.all(srcs.map((src) => imageOf(src).then((i) => ({ src, w: i.naturalWidth, h: i.naturalHeight }), () => null)));
  const ok = got.filter((x): x is { src: string; w: number; h: number } => !!x && x.w > 0);
  if (ok.length < srcs.length) toast(`${srcs.length - ok.length} picture${srcs.length - ok.length === 1 ? '' : 's'} could not be read`);
  if (!ok.length) return;
  if (!sceneNow()) newScene();
  const made = ok.map((x) => ({ id: uid('sh'), ...x, marks: {} }));
  act(made.length > 1 ? `Add ${made.length} pictures` : 'Add a picture', (sc) => { sc.shots.push(...made); });
  pc.set({ shot: made[0].id, adding: false });
}
export function removeShot(id: string) {
  act('Remove a picture', (sc) => { sc.shots = sc.shots.filter((s) => s.id !== id); if (sc.pins) sc.pins = sc.pins.filter((g) => g.shot !== id); }, { solve: 'warm' });
  if (ui.shot === id) pc.set({ shot: null });
  if (ui.through === `shot:${id}`) pc.set({ through: null });
}
/** a file dropped or pasted: into the project's inbox of pictures (ideas/), as on the Plan */
export async function uploadPictures(files: File[]) {
  const out: string[] = [];
  for (const f of files) {
    const r = await fetch(`api/plan/image?${new URLSearchParams({ name: f.name || 'image', type: f.type })}`, { method: 'PUT', body: f }).then((x) => x.json()).catch(() => null);
    if (r?.path) out.push(r.path); else toast(r?.error ?? `${f.name} could not be saved`);
  }
  if (out.length) await addShots(out);
}

export const nameOfShot = (sc: PocScene, s: Shot) => s.name || `Picture ${sc.shots.indexOf(s) + 1}`;

// ---- shapes --------------------------------------------------------------------------------------------------------------------

export const nextName = (sc: PocScene, what: string) => { let n = 1; const used = new Set([...sc.shapes.map((s) => s.name), ...sc.objects.map((o) => o.name)]); while (used.has(`${what} ${n}`)) n++; return `${what} ${n}`; };
const mark = (sc: Draft<PocScene>, shot: string, c: Corner): string => {
  if (c && !Array.isArray(c)) return c.id;
  const id = uid('p');
  sc.points.push({ id });
  if (c) sc.shots.find((s) => s.id === shot)!.marks[id] = [c[0], c[1]];
  return id;
};
/** a plane from its four corners (a hidden one is null). Whether it lies or stands is read off the picture: whichever fits what is solved
 *  already, or, for a first plane, whether two of its sides run up the picture */
export function addPlane(shot: string, pts: Corner[]) {
  const sc = sceneNow(), sh = sc?.shots.find((s) => s.id === shot);
  if (!sc || !sh) return;
  const at = pts.map((c) => (!c ? null : Array.isArray(c) ? c : sh.marks[c.id] ?? null));
  const id = uid('pl');
  const lie = lieOf(sh, at), made = produce(sc, (d) => { const ids = pts.map((c) => mark(d, shot, c)); d.shapes.push({ id, kind: 'plane', name: nextName(sc, 'Plane'), lie, pts: ids }); });
  act('Plane', (d) => { d.shapes = made.shapes as Draft<Shape>[]; d.points = made.points as typeof d.points; d.shots = made.shots as typeof d.shots; }, { solve: 'warm', back: { tool: 'plane', sel: ui.sel, draft: { kind: 'plane', shot, pts: pts.slice(0, -1), gone: [pts[pts.length - 1]] } } });
  pc.set({ sel: { kind: 'shape', id }, draft: null });
}

/** a cuboid from the corners of any of its faces and where the edge that leaves corner `from` of it ends */
export function addCuboid(shot: string, face: Corner[], from: number, end: Corner) {
  const sc = sceneNow(), sh = sc?.shots.find((s) => s.id === shot);
  if (!sc || !sh || !end) return;
  const at = (c: Corner): Pt | null => (!c ? null : Array.isArray(c) ? c : sh.marks[c.id] ?? null);
  const fit = fitCuboid(sc, sh, face.map(at), from, at(end)!);
  if (!fit) { toast('These corners do not make a cuboid: put them right, or draw another of its faces'); return; }
  const id = uid('cu');
  act('Cuboid', (d) => {
    const pts = [...face, ...[0, 1, 2, 3].map((i) => (i === from ? end : null))].map((c) => mark(d, shot, c));
    d.shapes.push({ id, kind: 'cube', name: nextName(sc, 'Cuboid'), pts: fit.order.map((i) => pts[i]), ...(fit.turned ? { turned: true } : {}) });
  }, { solve: 'warm', back: { tool: 'cube', sel: ui.sel, fresh: null, draft: { kind: 'cube', shot, pts: face } } });
  pc.set({ sel: { kind: 'shape', id }, draft: null, tool: 'select', fresh: id });
}
/** another of its sides is its top: for a cuboid that was read lying on its side */
export function tipCuboid(id: string) {
  const sc = sceneNow(), s = sc?.shapes.find((x) => x.id === id), h = sc && s ? sc.shots.find((x) => x.cam && s.pts.some((p) => x.marks[p])) ?? sc.shots.find((x) => s.pts.some((p) => x.marks[p])) : null;
  if (!sc || s?.kind !== 'cube' || !h) return;
  const pos = posOf(sc);
  const pts = tipped(s, (p) => { const at = pos.get(p); return h.marks[p]?.[1] ?? (at ? seenOn(h, at)?.[1] ?? null : null); });
  act('Stand it another way', (d) => { const x = d.shapes.find((q) => q.id === id)!; x.pts = pts as typeof x.pts; for (const p of pts) delete d.points.find((q) => q.id === p)!.pos; }, { solve: 'full' });
}

export function tidy(sc: Draft<PocScene>) {
  // points nothing uses any more go, and their marks with them
  const corners = new Set(sc.shapes.flatMap((s) => s.pts)), lined = (sc.rules ?? []).flatMap((r) => (r.kind === 'on' && r.a.every((p) => corners.has(p)) ? [r.b] : []));
  const used = new Set([...corners, ...lined, ...sc.measures.flatMap((m) => [m.a, m.b])]);
  sc.points = sc.points.filter((p) => used.has(p.id));
  if (sc.pins) sc.pins = sc.pins.filter((g) => used.has(g.p) && used.has(g.q));
  if (sc.rules) sc.rules = sc.rules.filter((r) => (r.kind === 'flat' ? facePts(sc as PocScene, r.a) && flatPts(sc as PocScene, r.b) : r.kind === 'on' ? r.a.every((p) => corners.has(p)) && used.has(r.b) : [...r.a, ...r.b].every((p) => used.has(p))));
  tidyOut(sc as PocScene);
  for (const s of sc.shots) { for (const k of Object.keys(s.marks)) if (!used.has(k)) { delete s.marks[k]; putOut(s as Shot, k, null); } if (s.loose) s.loose = s.loose.filter((p) => used.has(p)); if (s.bows) s.bows = s.bows.filter((w) => s.marks[w.a] && s.marks[w.b]); }
}
/** take what is selected away: of a corner, its mark on the open picture (a point that is no corner goes altogether) */
export function deleteSel() {
  // (a picture goes by its menu: too much hangs on it for a key; with a face, corners were picked for what is said of the two)
  const sc = sceneNow(), sh = shotNow(), had = chosen(), whole = had.some((s) => s.kind === 'shape' || s.kind === 'object'), all = had.filter((s) => s.kind !== 'edge' && s.kind !== 'shot' && !(whole && s.kind === 'point'));
  if (!sc || !all.length) return;
  const one = { shot: '', shape: 'a shape', measure: 'a length', object: 'an object', angle: 'a camera', point: all.some((s) => s.kind === 'point' && ownPoints(sc).includes(s.id)) ? 'a point' : 'a mark', bow: 'a pulled line', edge: '' }, blocks = all.every((s) => (s.kind === 'object' && !sc.objects.find((o) => o.id === s.id)?.from) || s.kind === 'angle');
  act(all.length > 1 ? `Delete ${all.length} things` : `${all[0].kind === 'bow' ? 'Let go' : 'Delete'} ${one[all[0].kind]}`, (d) => { for (const s of all) drop(d, s, sh?.id); tidy(d); }, blocks ? {} : { solve: 'warm' });
  if (all.some((s) => s.id === ui.through)) pc.set({ through: null });
  pc.set({ sel: null });
}
function drop(d: Draft<PocScene>, s: Item, shot?: string) {
  const x = d.shots.find((q) => q.id === shot);
  if (s.kind === 'shape') {
    const own = new Set(d.shapes.find((q) => q.id === s.id)?.pts ?? []);
    d.shapes = d.shapes.filter((q) => q.id !== s.id);
    for (const q of d.shapes) { if (q.on?.split('#')[0] === s.id) delete q.on; q.pts.forEach((p) => own.delete(p)); }
    for (const o of d.objects) if (o.on?.split('#')[0] === s.id) delete o.on;
    // (…and what was measured to a point that was on it only)
    const adrift = (p: string) => { const l = linesOf(d as PocScene, p); return d.points.find((q) => q.id === p)?.on?.split('#')[0] === s.id || (l.length > 0 && l.every((e) => e.some((q) => own.has(q)))); }, free = new Set(ownPoints(d as PocScene));
    d.measures = d.measures.filter((m) => ![m.a, m.b].some((p) => own.has(p) || (free.has(p) && adrift(p))));
  } else if (s.kind === 'measure') d.measures = d.measures.filter((m) => m.id !== s.id);
  else if (s.kind === 'object') { const from = d.objects.find((o) => o.id === s.id)?.from; if (from) drop(d, { kind: 'shape', id: from }); for (const o of d.objects) if (o.on === `${OBJ}${s.id}`) delete o.on; d.objects = d.objects.filter((o) => o.id !== s.id); d.solids = d.solids.filter((q) => d.objects.some((o) => o.solid === q.id)); } else if (s.kind === 'angle') d.angles = d.angles.filter((a) => a.id !== s.id);
  else if (s.kind === 'point' && ownPoints(d as PocScene).includes(s.id)) { d.points = d.points.filter((q) => q.id !== s.id); d.measures = d.measures.filter((m) => m.a !== s.id && m.b !== s.id); d.rules = d.rules?.filter((r) => !(r.kind === 'on' && r.b === s.id)); }
  else if (s.kind === 'point') { if (x) unmark(x, s.id); if (d.pins) d.pins = d.pins.filter((g) => !(g.corner && g.p === s.id)); }
  else if (s.kind === 'bow' && x) { const [a, b] = s.id.split('|'); x.bows = x.bows?.filter((w) => !sameEdge(w, a, b)); if (!x.bows?.length) delete x.bows; }
}
const unmark = (x: Draft<Shot>, p: string) => { delete x.marks[p]; putOut(x as Shot, p, null); x.loose = x.loose?.filter((q) => q !== p); x.bows = x.bows?.filter((w) => w.a !== p && w.b !== p); };

// ---- corners ------------------------------------------------------------------------------------------------------------------------

/** the shapes that nothing would place any more without the marks of some corners (on the open picture, or `all`): too few of their corners are
 *  marked, or known from a shape they are shared with */
export const needing = (sc: PocScene, ps: string[], shot: string | undefined, all: boolean): Shape[] => lacking(sc, (d) => { for (const h of d.shots) if (all || h.id === shot) for (const p of ps) { delete h.marks[p]; putOut(h, p, null); } });
/** the shapes that nothing would place any more after a change to the marks, or of which no side would be seen */
export function lacking(sc: PocScene, change: (d: PocScene) => void): Shape[] {
  const placed = (d: PocScene) => {
    const has = new Set(saying(d).shots.flatMap((h) => (h.off ? [] : Object.keys(h.marks).filter((q) => !h.loose?.includes(q))))), done = new Set<string>();
    for (let more = true; more; ) { more = false; for (const s of sc.shapes) if (!done.has(s.id) && s.pts.filter((q) => has.has(q)).length >= (s.kind === 'cube' || s.skew ? 4 : 3)) { done.add(s.id); s.pts.forEach((q) => has.add(q)); more = true; } }
    return done;
  };
  const sees = (d: PocScene, s: Shape) => edgesOf(s).some(([i, j]) => { const a = s.pts[i], b = s.pts[j]; return d.shots.some((h) => !h.off && h.marks[a] && h.marks[b] && tellsWay(h, a, b)); });
  const d: PocScene = { ...sc, shots: sc.shots.map((h) => ({ ...h, marks: { ...h.marks }, ...(h.out ? { out: { ...h.out } } : {}) })) };
  change(d);
  const now = placed(sc), then = placed(d);
  return sc.shapes.filter((s) => (now.has(s.id) && !then.has(s.id)) || (sees(sc, s) && !sees(d, s)));
}
/** what is said of corners on a picture: in view (null), out of view along the side to another one, or ('') in no known direction. One that was along the
 *  side to such a corner goes along another, if there is one. Changes `d` */
export function outIn(d: PocScene, shot: string, to: Record<string, string | null>) {
  const h = d.shots.find((x) => x.id === shot);
  if (!h) return;
  for (const [p, t] of Object.entries(to)) putOut(h, p, t);
  for (const [q, t] of Object.entries(h.out ?? {})) if (t && !(q in to) && !tellsWay(h, q, t)) putOut(h, q, waysOf(d, h, q)[0]?.to ?? '');
}
export function sayOut(to: Record<string, string | null>) {
  const id = shotNow()?.id, n = Object.keys(to).length;
  if (id) act(Object.values(to).every((t) => t === null) ? 'In view again' : `Point${n > 1 ? 's' : ''} out of view`, (d) => outIn(d as PocScene, id, to), { solve: 'warm' });
}
/** leave corners to the scene: their marks (on the open picture, or on every one) and what was put by hand go, the rest places them */
export function freePoints(ps: string[], all: boolean) {
  const sh = shotNow()?.id;
  act(ps.length > 1 ? 'Free corners' : 'Free a corner', (d) => {
    for (const h of d.shots) if (all || h.id === sh) for (const p of ps) unmark(h as Draft<Shot>, p);
    if (d.pins) d.pins = d.pins.filter((g) => !(g.corner && ps.includes(g.p)));
  }, { solve: 'warm' });
}
/** corners that are the same place become one point, on every picture: where `into` is */
export function joinPoints(gone: string[], into: string) {
  act('Join corners', (d) => {
    for (const g of gone) {
      const to = (p: string) => (p === g ? into : p);
      for (const s of d.shapes) s.pts = s.pts.map(to);
      for (const m of d.measures) { m.a = to(m.a); m.b = to(m.b); }
      for (const x of d.pins ?? []) { x.p = to(x.p); x.q = to(x.q); }
      for (const r of d.rules ?? []) if (r.kind === 'flat') { if (typeof r.b !== 'string') r.b = [...new Set(r.b.map(to))]; } else if (r.kind === 'on') { r.a = [to(r.a[0]), to(r.a[1])]; r.b = to(r.b); } else { r.a = [to(r.a[0]), to(r.a[1])]; r.b = [to(r.b[0]), to(r.b[1])]; }
      for (const s of d.shots) { if (s.marks[g] && !s.marks[into]) { s.marks[into] = s.marks[g]; if (s.out?.[g] !== undefined) putOut(s as Shot, into, to(s.out[g])); } delete s.marks[g]; putOut(s as Shot, g, null); for (const [q, o] of Object.entries(s.out ?? {})) if (o === g) s.out![q] = into; s.loose = s.loose?.filter((p) => p !== g); for (const w of s.bows ?? []) { w.a = to(w.a); w.b = to(w.b); } }
      d.points = d.points.filter((p) => p.id !== g);
    }
    d.measures = d.measures.filter((m, i) => m.a !== m.b && !d.measures.slice(0, i).some((n) => (n.a === m.a && n.b === m.b) || (n.a === m.b && n.b === m.a)));
    if (d.pins) d.pins = d.pins.filter((g) => g.p !== g.q);
    const kept = d.shapes.find((s) => s.pts.includes(into)); if (kept && d.shapes.some((s) => s.moved)) evenOut(d as PocScene, kept.id);
    if (d.rules) d.rules = d.rules.filter((r) => r.kind === 'flat' ? typeof r.b === 'string' || !r.b.every((p) => facePts(d as PocScene, r.a)?.includes(p)) : r.kind === 'on' ? r.a[0] !== r.a[1] && !r.a.includes(r.b) && !d.rules!.slice(0, d.rules!.indexOf(r)).some((q) => sameRule(q as Rule, r as Rule)) : (r.a[0] !== r.a[1] && r.b[0] !== r.b[1]));
    for (const s of d.shots) if (s.bows) s.bows = s.bows.filter((w) => w.a !== w.b);
    tidyOut(d as PocScene);
  }, { solve: 'warm' });
  pc.set({ sel: { kind: 'point', id: into } });
}
/** a corner that shapes share becomes one of each: they lie on each other until one is moved. `keep`: the shape the selected one stays with */
export function splitPoint(p: string, keep?: string) {
  const sc = sceneNow(), mine = sc?.shapes.filter((s) => s.pts.includes(p)) ?? [];
  if (!sc || mine.length < 2) return;
  const first = mine.find((s) => s.id === keep) ?? mine[0], rest = mine.filter((s) => s !== first), ids = rest.map(() => uid('p'));
  act('Split a corner', (d) => {
    rest.forEach((r, i) => partCorner(d as PocScene, p, [r.id], [first.id], ids[i]));
    tidyOut(d as PocScene);
  }, { solve: 'warm' });
  pc.set({ sel: { kind: 'point', id: p, of: first.id } });
}

// ---- points on sides ------------------------------------------------------------------------------------------------------------------------

/** a point on a side: it stays on that line, in the scene and on the pictures. `m`: where on the open picture, `at`: where in the scene (neither: its middle).
 *  It is marked on one picture that shows where the side runs */
export function addPointOn(a: string, b: string, put: { at?: V3; m?: Pt } = {}) {
  const sc = sceneNow(), sh = shotNow(), pos = sc && posOf(sc), A = pos?.get(a), B = pos?.get(b), line: [string, string] = [a, b];
  if (!sc) return;
  const d = A && B ? sub(B, A) : null, t = d && put.at ? dot(sub(put.at, A!), d) / (dot(d, d) || 1) : 0.5, at = d ? add(A!, mul(d, t)) : undefined, off = shiftsOf(sc).get(a), home = at && off ? sub(at, off) : at;
  const seen = (h: Shot): Pt | null => (!lineHere(h, line) ? null : h === sh && put.m ? put.m : (home && seenOn(h, home)) || lineAt(h, line, t)), inside = (m: Pt | null) => !!m && m[0] >= 0 && m[0] <= 1 && m[1] >= 0 && m[1] <= 1;
  const all = [...(sh ? [sh] : []), ...sc.shots.filter((h) => h !== sh && !h.off)], h = all.find((x) => inside(seen(x))) ?? all.find((x) => seen(x)), id = uid('p');
  if (!h && !at) { toast('Neither solved nor marked yet'); return; }
  act('Point on a side', (x) => {
    x.points.push({ id, ...(at ? { pos: at } : {}) });
    if (h) x.shots.find((q) => q.id === h.id)!.marks[id] = seen(h)!;
    x.rules = [...(x.rules ?? []), { id: uid('r'), kind: 'on', a: line, b: id }];
  }, { solve: 'warm' });
  pc.set({ sel: { kind: 'point', id }, tool: 'select' });
}
/** a point on a side goes along it to a place in the scene: its marks go too */
export function slidePoint(p: string, at: V3, done = false) {
  act('Move a point', (d) => {
    if (done) return;
    const q = d.points.find((x) => x.id === p), off = shiftsOf(d as PocScene).get(p), home = off ? sub(at, off) : at;
    if (!q) return;
    q.pos = at;
    for (const h of d.shots) { const m = h.marks[p] && h.cam ? seenOn(h as Shot, home) : null; if (m) h.marks[p] = m; }
  }, { merge: `poc-along-${p}`, solve: done ? 'warm' : 'quick' });
}

// ---- open sides, rules, colours -----------------------------------------------------------------------------------------------------------

/** a plane's side is open (its corners are out of view, the plane runs on past it), or an edge one sees again */
export function openSide(shape: string, k: number) {
  const sc = sceneNow(), s = sc?.shapes.find((x) => x.id === shape);
  if (!sc || s?.kind !== 'plane') return;
  const on = !unseen(sc, s.pts[k], s.pts[(k + 1) % 4]);
  if (on && lacking(sc, (d) => setSide(d, s, k, true)).length) { toast('One side at least has to be seen'); return; }
  act(on ? 'An open side' : 'A real side', (d) => setSide(d as PocScene, s, k, on), { solve: 'warm' });
}
export type NewRule = { kind: 'on'; a: [string, string]; b: string } | { kind: 'flat'; a: FaceRef; b: FaceRef | string[] } | { kind: 'square' | 'along'; a: [string, string]; b: [string, string] };
/** do two say the same */
export const sameRule = (r: Rule | NewRule, n: NewRule): boolean => (r.kind === 'flat' && n.kind === 'flat' ? (typeof r.b === 'string' || typeof n.b === 'string' ? (r.a === n.a && r.b === n.b) || (r.a === n.b && r.b === n.a) : r.a === n.a && r.b.length === n.b.length && r.b.every((p) => n.b.includes(p))) : r.kind === 'on' || n.kind === 'on' ? r.kind === 'on' && n.kind === 'on' && r.b === n.b && edgeIs(r.a, n.a) : r.kind !== 'flat' && n.kind !== 'flat' && ((edgeIs(r.a, n.a) && edgeIs(r.b, n.b)) || (edgeIs(r.a, n.b) && edgeIs(r.b, n.a))));
export function addRules(label: string, rules: NewRule[]) {
  act(label, (d) => {
    // (what is put into a plane goes there also when it was moved by hand: as far as what it is put to)
    for (const r of rules) if (r.kind === 'flat') { const a = d.shapes.find((s) => s.id === r.a.split('#')[0])?.moved; for (const s of d.shapes) if (s.id !== r.a.split('#')[0] && (typeof r.b === 'string' ? s.id === r.b.split('#')[0] : r.b.every((p) => s.pts.includes(p)))) moveShape(d as PocScene, s.id, a ? [...a] : [0, 0, 0]); } else if (r.kind === 'on') { const a = d.shapes.find((s) => r.a.every((p) => s.pts.includes(p)))?.moved; for (const s of d.shapes) if (s.pts.includes(r.b) && !r.a.some((p) => s.pts.includes(p))) moveShape(d as PocScene, s.id, a ? [...a] : [0, 0, 0]); }
    d.rules = [...(d.rules ?? []).filter((r) => !rules.some((n) => sameRule(r as Rule, n))), ...rules.map((r) => ({ ...r, id: uid('r') }))] as Draft<Rule>[]; }, { solve: 'warm' });
}
export const dropRules = (ids: string[]) => act('Drop a rule', (d) => { d.rules = d.rules?.filter((r) => !ids.includes(r.id)); tidy(d); if (!d.rules?.length) delete d.rules; }, { solve: 'warm' });
const edgeIs = (a: readonly string[], b: readonly string[]) => (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
/** the rules that name one of these shapes, sides or corners */
export const rulesOf = (sc: PocScene, it: Item): Rule[] => (sc.rules ?? []).filter((r) => {
  if (r.kind === 'on') {
    // (that a point put on a side is on it, is what it is)
    if (linesOf(sc, r.b).length < 2 && ownPoints(sc).includes(r.b)) return false;
    const s = it.kind === 'shape' ? sc.shapes.find((x) => x.id === it.id) : null;
    return it.kind === 'edge' ? edgeIs(r.a, it.id.split('|')) : it.kind === 'point' ? r.b === it.id : !!s && (r.a.every((p) => s.pts.includes(p)) || s.pts.includes(r.b));
  }
  if (it.kind === 'edge') { const e = it.id.split('|'); return r.kind !== 'flat' ? edgeIs(r.a, e) || edgeIs(r.b, e) : typeof r.b !== 'string' && r.b.length === 2 && edgeIs(r.b, e); }
  if (it.kind === 'point') return r.kind === 'flat' && typeof r.b !== 'string' && r.b.includes(it.id);
  const s = it.kind === 'shape' ? sc.shapes.find((x) => x.id === it.id) : null;
  return !!s && (r.kind === 'flat' ? [r.a, r.b].some((f) => (typeof f === 'string' ? f.split('#')[0] === s.id : f.every((p) => s.pts.includes(p)))) : [r.a, r.b].some((e) => e.every((p) => s.pts.includes(p))));
});
/** the colour a marked thing is drawn in: its own, or (while no picture lies on the surfaces) its automatic one. null: like the others */
export function useHue(): (x: Shape) => string | undefined { const thrown = usePc((s) => s.thrown); return (x) => x.color ?? (thrown ? undefined : colorOf(x)); }
/** `null`: the automatic one again */
export function paint(items: Item[], color: string | null) {
  act('Colour', (d) => { for (const it of items) { const x = it.kind === 'shape' ? d.shapes.find((s) => s.id === it.id) : it.kind === 'object' ? d.objects.find((o) => o.id === it.id) : null; if (x) { if (color) x.color = color; else delete x.color; } } }, { merge: `poc-paint-${items.map((i) => i.id).join()}` });
}

/** a shape (and what is tied to it) `k` times as far away on its lines of sight, and as much larger: the picture looks the same, so nothing
 *  has to be solved. `end`: it was let go, and the lowest corner is the floor again */
export function slideShape(shape: string, shot: string, k: number, o: { end?: boolean } = {}) {
  act('Move along its line of sight', (d) => { if (k !== 1) slide(d as PocScene, shape, shot, k); if (o.end) toFloor(d as PocScene); }, { merge: `poc-slide-${shape}` });
}
/** a shape put somewhere by hand: `k` times as far away as it is now, and `to` beside where it is solved. Only what stands on it goes along */
export function placeShape(shape: string, shot: string | null, k: number, to: V3) {
  act('Move a shape', (d) => { if (shot && k !== 1) slide(d as PocScene, shape, shot, k); moveShape(d as PocScene, shape, to); }, { merge: `poc-slide-${shape}` });
}
/** back to where the marks have it */
export const backHome = (shape: string) => act('Back to where it is solved', (d) => moveShape(d as PocScene, shape, [0, 0, 0]));
/** the same, to a distance in metres */
export function putAway(shape: string, open: string | undefined, d: number) {
  const sc = sceneNow(), s = sc?.shapes.find((x) => x.id === shape), now = sc && s ? awayOf(sc, s, open) : null;
  if (now && d > 0 && Math.abs(d / now.d - 1) > 1e-6) slideShape(shape, now.shot.id, d / now.d, { end: true });
}
/** how far a shape is from the camera of its picture, by its middle (null: not solved) */
export function awayOf(sc: PocScene, s: Shape, open?: string | null): { shot: Shot; d: number } | null {
  const h = sightOf(sc, s, open), pos = posOf(homeOf(sc)), q = s.pts.map((p) => pos.get(p));
  if (!h?.cam || q.some((p) => !p)) return null;
  return { shot: h, d: dist(q.reduce((a, p) => [a![0] + p![0] / q.length, a![1] + p![1] / q.length, a![2] + p![2] / q.length] as V3, [0, 0, 0] as V3)!, h.cam.pos) };
}
/** leave a shape's distance, or a corner's, to the solver again */
export function freeShape(shape: string) {
  act('Let its distance go', (d) => { const sc = d as PocScene, ties = tiesOf(sc), g = pinOf(sc, shape, ties); if (!g) return; const own = ties.get(g.p); sc.pins = sc.pins!.filter((x) => x.corner || ties.get(x.p) !== own); });
}
export const freeCorner = (p: string) => act('Let a corner go', (d) => { d.pins = d.pins?.filter((g) => !(g.corner && g.p === p)); }, { solve: 'warm' });
export const isPinned = (sc: PocScene, shape: string) => !!pinOf(sc, shape);
export const cornerPins = (sc: PocScene) => livePins(sc).filter((g) => g.corner);

/** does the edge between two marks bend enough on a picture to say anything about its lens */
export const tells = (h: Shot, a: string, b: string) => !!h.marks[a] && !!h.marks[b] && bends(h.marks[a], h.marks[b], h) > TELLS;
/** the straight edge between two corners passes here on the picture: its lens bends every line as this one says (a typed bulge gives way) */
export function pullLine(shot: string, a: string, b: string, at: Pt, done = false) {
  act('Bend a line', (d) => {
    if (done) return;
    const x = d.shots.find((q) => q.id === shot)!;
    x.bows = [...(x.bows ?? []).filter((w) => !sameEdge(w, a, b)), { a, b, at }];
    delete x.bulge;
  }, { merge: `poc-bow-${shot}-${a}-${b}`, solve: done ? 'warm' : 'quick' });
}
/** type a picture's bulge, or (null) leave it to its pulled lines */
export function setBulge(shot: string, b: number | null) {
  act(b === null ? 'Free the bulge' : 'Set the bulge', (d) => { const x = d.shots.find((q) => q.id === shot)!; if (b === null) delete x.bulge; else x.bulge = Math.max(BULGE.min, Math.min(BULGE.max, b)); }, { merge: `poc-bulge-${shot}`, solve: 'warm' });
}

/** set (or, with null, free) the length of the segment between two points */
export function setLength(a: string, b: string, len: number | null) {
  act(len ? 'Set a length' : 'Free a length', (d) => {
    const m = d.measures.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (m) { if (len) m.len = len; else delete m.len; } else if (len) d.measures.push({ id: uid('m'), a, b, len });
  }, { solve: 'warm' });
}
export const lengthBetween = (sc: PocScene, a: string, b: string) => sc.measures.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
export const measured = (sc: PocScene, a: string, b: string): number | null => { const p = posOf(sc), x = p.get(a), y = p.get(b); return x && y ? dist(x, y) : null; };

export function patchShape(id: string, label: string, fn: (s: Draft<Shape>) => void) { act(label, (d) => { const s = d.shapes.find((x) => x.id === id); if (s) fn(s); }, { solve: 'warm' }); }
/** (tied to a surface that was moved by hand, it goes there with it) */
export const setOn = (id: string, on: FaceRef | null) => act(on ? 'Tie to a surface' : 'Untie', (d) => {
  const s = d.shapes.find((x) => x.id === id), base = on ? d.shapes.find((x) => x.id === on.split('#')[0]) : null;
  if (!s) return;
  if (on) s.on = on; else delete s.on;
  if (!base) return;
  const o = d.objects.find((x) => x.from === base.id), h = o && objectOf(homeOf(d as PocScene), base.id, { obj: '', solid: '' });
  moveShape(d as PocScene, id, o && h ? sub(o.pos as V3, h.obj.pos) : base.moved ? [...base.moved] : [0, 0, 0]);
}, { solve: 'warm' });
/** what an object stands on: it is put down there */
export const setObjOn = (id: string, on: string | null) => act(on ? 'Stand on a surface' : 'Stand free', (d) => { const o = d.objects.find((x) => x.id === id); if (!o) return; if (on) o.on = on; else delete o.on; settleObj(d as PocScene, id); });
/** change an object; what stands on it goes along */
export const editObject = (label: string, id: string, fn: (o: Obj) => void, merge?: string) => act(label, (d) => changeObject(d as PocScene, id, fn), { merge });
/** the size of what objects are made of: each goes on standing where it stands */
export const editSolid = (id: string, fn: (s: Solid) => void) => act('Size', (d) => {
  const sc = d as PocScene, all = sc.objects.filter((o) => o.solid === id), tops = all.map((o) => extent(sc, o)[1]), s = sc.solids.find((x) => x.id === id);
  if (!s) return;
  fn(s);
  all.forEach((o, i) => { settleObj(sc, o.id); for (const x of sc.objects) if (x.on === `${OBJ}${o.id}`) settleObj(sc, x.id); const up = extent(sc, o)[1] - tops[i]; if (up) for (const x of sc.shapes) if (o.from && x.on?.split('#')[0] === o.from) moveShape(sc, x.id, [x.moved?.[0] ?? 0, x.moved?.[1] ?? 0, (x.moved?.[2] ?? 0) + up]); });
}, { merge: `poc-solid-${id}` });

/** what is marked of a shape on a picture: its corners, then the points on its sides */
export const marksOf = (sc: PocScene, s: Shape): string[] => [...s.pts, ...pointsOn(sc, s)];
/** start marking a shape on the open picture, from its first corner that is not there */
export function startMarking(shape: string) {
  const sc = sceneNow(), sh = shotNow(), s = sc?.shapes.find((x) => x.id === shape);
  if (!sc || !sh || !s) return;
  const at = marksOf(sc, s).findIndex((p) => !sh.marks[p]);
  if (at < 0) return;
  pc.set({ marking: { shape, at }, tool: 'select', draft: null, sel: { kind: 'shape', id: shape }, panes: ui.panes === 'scene' ? 'both' : ui.panes });
}
export function markNext(c: Pt | null) {
  const m = ui.marking, sc = sceneNow(), sh = shotNow(), s = sc?.shapes.find((x) => x.id === m?.shape);
  if (!m || !sh || !s) { pc.set({ marking: null }); return; }
  const pts = marksOf(sc!, s);
  let next = m.at + 1;
  while (next < pts.length && sh.marks[pts[next]]) next++;
  if (c) act(`Mark ${s.name}`, (d) => { d.shots.find((x) => x.id === sh.id)!.marks[pts[m.at]] = c; }, { solve: 'warm', back: { marking: m } }); else remember({ marking: m }, 0);
  pc.set({ marking: next < pts.length ? { shape: m.shape, at: next } : null });
}

// ---- objects ---------------------------------------------------------------------------------------------------------------------

/** to tell marked things apart by */
export const HUES = ['#ff7b72', '#ff9e4a', '#e8d44d', '#6fd36f', '#3fd0c0', '#58a6ff', '#b18cff', '#f27fc0'];
export const COLORS = ['#c9a27a', '#7f9bc4', '#8fb08a', '#c48b8b', '#a994c9', '#c9bd7f', '#8a8f9c', '#e6e2da'];
export function addObject(solid: Solid, o: Omit<Obj, 'id' | 'name' | 'solid' | 'scale'> & { name?: string }) {
  const sc = sceneNow();
  if (!sc) return;
  const id = uid('o');
  act('New object', (d) => { d.solids.push(solid as Draft<Solid>); d.objects.push({ scale: [1, 1, 1], ...o, id, name: o.name ?? nextName(sc, solid.kind === 'box' ? 'Box' : 'Shape'), solid: solid.id }); });
  pc.set({ sel: { kind: 'object', id }, draft: null, tool: 'select' });
}
/** a copy of the selected object beside it: of its own solid, or an instance of the same one; of a solved shape, an object made of it */
export function duplicate(instance: boolean) {
  const sc = sceneNow(), s = ui.sel;
  if (!sc || !s) return;
  if (s.kind === 'shape') { fromShape(s.id); return; }
  const o = sc.objects.find((x) => x.id === s.id);
  if (s.kind !== 'object' || !o) return;
  const id = uid('o'), solid = instance ? o.solid : uid('s');
  act(instance ? 'New instance' : 'Copy an object', (d) => {
    const from = d.solids.find((x) => x.id === o.solid)!;
    if (!instance) d.solids.push({ ...JSON.parse(JSON.stringify(from)), id: solid });
    d.objects.push({ ...JSON.parse(JSON.stringify(o)), id, tone: undefined, from: undefined, name: nextName(sc, o.name.replace(/ \d+$/, '')), solid, pos: [o.pos[0] + 0.3, o.pos[1] + 0.3, o.pos[2]] });
  });
  pc.set({ sel: { kind: 'object', id }, gizmo: 'move' });
}
export function ownSolid(id: string) {
  const solid = uid('s');
  act('Its own shape', (d) => { const o = d.objects.find((x) => x.id === id)!; d.solids.push({ ...JSON.parse(JSON.stringify(d.solids.find((x) => x.id === o.solid))), id: solid }); o.solid = solid; });
}
/** the corner of a new face that says on a picture how far out it is: seen inside the frame, its edge the longest there */
function telling(h: Shot, from: V3[], to: V3[]): { i: number; m: Pt } | null {
  let best: { i: number; m: Pt } | null = null, bd = -1;
  to.forEach((p, i) => {
    const m = seenOn(h, p), o = seenOn(h, from[i]);
    if (!m || !o) return;
    const d = Math.hypot(m[0] - o[0], ((m[1] - o[1]) * h.h) / h.w) + (m[0] > 0 && m[0] < 1 && m[1] > 0 && m[1] < 1 ? 10 : 0);
    if (d > bd) { bd = d; best = { i, m }; }
  });
  return best;
}
/** a face of a marked shape pulled out into a cuboid that shares its corners. One new corner is marked on the picture, where it is seen now:
 *  that says how deep the cuboid is, and it can be put right there */
export function extrudeFace(face: FaceRef, by: V3) {
  const sc = sceneNow(), pts = sc && facePts(sc, face), s = sc?.shapes.find((x) => x.id === face.split('#')[0]), pos = sc && posOf(homeOf(sc)), off: V3 = s?.moved ?? [0, 0, 0];
  const h = sc && s ? sightOf(sc, s, ui.shot) : null, from = pts?.map((p) => pos!.get(p));
  if (!sc || !s || !pts || !h || !from?.every(Boolean)) return;
  const F = from as V3[], T = F.map((p): V3 => [p[0] + by[0], p[1] + by[1], p[2] + by[2]]), tell = telling(h, F, T);
  if (!tell) { toast('That would be behind the picture’s camera'); return; }
  // which way up it stands: a cuboid's corners go top first
  const flat = Math.abs(by[2]) > 0.7 * Math.hypot(...by), up = (i: number, j: number) => F[i][2] - F[j][2];
  const order = flat ? (by[2] > 0 ? [4, 5, 6, 7, 0, 1, 2, 3] : [0, 1, 2, 3, 4, 5, 6, 7]) : Math.abs(up(0, 1)) > Math.abs(up(1, 2)) ? (up(0, 1) > 0 ? [0, 3, 7, 4, 1, 2, 6, 5] : [1, 2, 6, 5, 0, 3, 7, 4]) : up(0, 3) > 0 ? [0, 1, 5, 4, 3, 2, 6, 7] : [3, 2, 6, 7, 0, 1, 5, 4];
  const id = uid('cu'), all = [...pts, ...T.map(() => uid('p'))];
  act('Extrude a cuboid', (d) => {
    T.forEach((p, i) => d.points.push({ id: all[i + 4], pos: add(p, off) }));
    d.shots.find((x) => x.id === h.id)!.marks[all[tell.i + 4]] = tell.m;
    d.shapes.push({ id, kind: 'cube', name: nextName(sc, 'Cuboid'), pts: order.map((i) => all[i]), ...(s.moved ? { moved: off } : {}), ...(isSquare(s) ? {} : { turned: true }), ...(s.color ? { color: s.color } : {}) });
  }, { solve: 'warm' });
  pc.set({ sel: { kind: 'shape', id }, draft: null, tool: 'select', fresh: id });
}
/** a side of a shape pulled out into a plane that shares its two corners, marked in the same way */
export function extrudeEdge(a: string, b: string, of: string, by: V3) {
  const sc = sceneNow(), s = sc?.shapes.find((x) => x.id === of), pos = sc && posOf(homeOf(sc)), off: V3 = s?.moved ?? [0, 0, 0], F = pos ? [pos.get(a), pos.get(b)] : [];
  const h = sc && s ? sightOf(sc, s, ui.shot) : null;
  if (!sc || !s || !h || !F[0] || !F[1]) return;
  const T = (F as V3[]).map((p): V3 => [p[0] + by[0], p[1] + by[1], p[2] + by[2]]), tell = telling(h, F as V3[], T);
  if (!tell) { toast('That would be behind the picture’s camera'); return; }
  const L = Math.hypot(...by) || 1, e = [0, 1, 2].map((k) => F[1]![k] - F[0]![k]), el = Math.hypot(...e) || 1, steep = Math.max(Math.abs(by[2]) / L, Math.abs(e[2]) / el), lie = steep > 0.97 ? 'upright' : steep < 0.05 ? 'level' : 'any';
  const id = uid('pl'), all = [a, b, uid('p'), uid('p')];
  act('Extrude a plane', (d) => {
    d.points.push({ id: all[2], pos: add(T[1], off) }, { id: all[3], pos: add(T[0], off) });
    d.shots.find((x) => x.id === h.id)!.marks[all[tell.i ? 2 : 3]] = tell.m;
    d.shapes.push({ id, kind: 'plane', name: nextName(sc, 'Plane'), lie, pts: all, ...(s.moved ? { moved: off } : {}), ...(isSquare(s) || lie === 'any' ? {} : { turned: true }), ...(s.color ? { color: s.color } : {}) });
  }, { solve: 'warm' });
  pc.set({ sel: { kind: 'shape', id }, draft: null, tool: 'select', fresh: id });
}
/** a shape becomes an object: in its place, with its name and colour, on what it stood on. The shape is not shown any more */
export function fromShape(shape: string) {
  const sc = sceneNow(), made = sc && objectOf(sc, shape, { obj: uid('o'), solid: uid('s') });
  if (!sc || !made) { toast('Not solved yet'); return; }
  act('Object from a shape', (d) => { makeObject(d as PocScene, shape, { obj: made.obj.id, solid: made.solid.id }); });
  pc.set({ sel: { kind: 'object', id: made.obj.id }, tool: 'select' });
}

/** an object that was made of a shape is that shape again, where the marks have it; what stood on the object stands on the shape */
export function backToShape(id: string) {
  const from = sceneNow()?.objects.find((o) => o.id === id)?.from;
  if (!from) return;
  act('Back to a marked shape', (d) => {
    const s = d.shapes.find((x) => x.id === from)!, home = objectOf(homeOf(d as PocScene), from, { obj: '', solid: '' });
    if (home) changeObject(d as PocScene, id, (o) => { o.pos = home.obj.pos; }); // (what stands on it comes back with it)
    for (const o of d.objects) if (o.on === `${OBJ}${id}`) { if (s.kind === 'cube') o.on = `${from}#0`; else if (s.lie === 'level') o.on = from; else delete o.on; }
    d.objects = d.objects.filter((o) => o.id !== id); d.solids = d.solids.filter((q) => d.objects.some((o) => o.solid === q.id));
    for (const o of [...d.objects]) if (o.on?.split('#')[0] === from) settleObj(d as PocScene, o.id);
  });
  pc.set({ sel: { kind: 'shape', id: from } });
}

// ---- cameras -----------------------------------------------------------------------------------------------------------------------

/** the 3D side's camera now: one's own, a picture's, or the view to turn about */
export function throughCam(sc: PocScene | null, u = ui): FreeCam | null {
  if (!sc || !u.through) return null;
  if (u.through.startsWith('shot:')) return sc.shots.find((s) => `shot:${s.id}` === u.through)?.cam ?? null;
  return sc.angles.find((a) => a.id === u.through)?.cam ?? null;
}
/** a first look at the scene: from behind the pictures' cameras, above */
export function firstView(sc: PocScene): { view: FreeCam; pivot: V3 } {
  const box = boxOf(sc), cams = sc.shots.flatMap((s) => (s.cam ? [s.cam] : []));
  const mid: V3 = box ? [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2, (box[0][2] + box[1][2]) / 2] : [0, 0, 0.5];
  const base = defaultFree(box, 35);
  if (!cams.length) return { view: base, pivot: mid };
  const c = cams[0].pos, d: V3 = [c[0] - mid[0], c[1] - mid[1], 0], l = Math.hypot(d[0], d[1]) || 1;
  const r = Math.max(l * 1.5, box ? dist(box[0], box[1]) * 0.9 : 3);
  return { view: lookAt({ ...base, pos: [mid[0] + (d[0] / l) * r * 0.9 + (d[1] / l) * r * 0.45, mid[1] + (d[1] / l) * r * 0.9 - (d[0] / l) * r * 0.45, mid[2] + r * 0.6] }, mid), pivot: mid };
}
/** the 3D side looks through a camera (a picture's: `shot:<id>`), or no longer */
export const lookThrough = (target: string | null) => pc.set({ through: target, panes: target && ui.panes === 'picture' ? 'both' : ui.panes });
/** `like`: where a picture was taken from; without it, where the 3D view is */
export function newAngle(like?: FreeCam) {
  const sc = sceneNow();
  if (!sc) return;
  const cam = like ?? throughCam(sc) ?? ui.view ?? firstView(sc).view, id = uid('an');
  let n = 1; while (sc.angles.some((a) => a.name === `Camera ${n}`)) n++;
  act('New camera', (d) => { d.angles.push({ id, name: `Camera ${n}`, cam: { ...cam } }); });
  pc.set({ through: id, sel: { kind: 'angle', id }, panes: ui.panes === 'picture' ? 'both' : ui.panes });
}
/** move a camera of one's own, or a picture's (which is then held: the solver leaves it where it was put) */
export function moveCam(target: string, fn: (c: FreeCam) => FreeCam) {
  const shot = target.startsWith('shot:') ? target.slice(5) : null;
  act(shot ? 'Move the picture’s camera' : 'Move a camera', (d) => {
    if (shot) { const s = d.shots.find((x) => x.id === shot); if (s?.cam) { s.cam = fn(s.cam as FreeCam); s.hold = 'camera'; } } else { const a = d.angles.find((x) => x.id === target); if (a) a.cam = fn(a.cam as FreeCam); }
  }, { merge: `poc-cam-${target}` });
}
export function setHold(shot: string, hold: Shot['hold'] | null) { act(hold ? 'Hold a camera' : 'Release a camera', (d) => { const s = d.shots.find((x) => x.id === shot)!; if (hold) s.hold = hold; else delete s.hold; }, { solve: hold === 'camera' ? false : 'full' }); }

// ---- names ---------------------------------------------------------------------------------------------------------------------------------

/** what a selection is called: its menu's and its panel's title, and beside the pointer */
export function nameOfItems(sc: PocScene, items: Item[]): string {
  const it = items[items.length - 1], kinds = new Set(items.map((x) => x.kind));
  if (!it) return '';
  if (items.length > 1) return kinds.size > 1 ? `${items.length} things` : `${items.length} ${{ point: items.some((x) => !shapeOfSel(sc, x)) ? 'points' : 'corners', edge: 'sides', shape: 'shapes', object: 'objects', measure: 'lengths', angle: 'cameras', bow: 'lines', shot: 'pictures' }[it.kind]}`;
  const s = shapeOfSel(sc, it);
  if (it.kind === 'point') return s ? `${s.name}, corner ${s.pts.indexOf(it.id) + 1}` : `A${pointName(sc, it.id).slice(1)}`;
  if (it.kind === 'edge') { const [a, b] = it.id.split('|'); return `${s!.name}, side ${s!.pts.indexOf(a) + 1}–${s!.pts.indexOf(b) + 1}`; }
  if (it.kind === 'shape') return it.face ? faceName(sc, it.face) : s!.name;
  if (it.kind === 'shot') return nameOfShot(sc, sc.shots.find((x) => x.id === it.id)!);
  return it.kind === 'object' ? sc.objects.find((o) => o.id === it.id)!.name : it.kind === 'angle' ? sc.angles.find((a) => a.id === it.id)!.name : it.kind === 'measure' ? 'Length' : 'Pulled line';
}
