// What the vertical storyboard timeline does to the storyboard comp: move, trim, type a time, resize a scene, split,
// delete — each a pure function (comp in, comp out) over the layout the comp holds (core/storyboardComp.ts readLayout /
// writeLayout) and the ripple rules of core/storyboard.ts. Where the script has to change too (a line deleted or split,
// a line added) the function also returns a `TextAction`; `textEdits` turns that into edits of the script text. The comp is
// changed first, so when the text edit reaches the sync the clips already agree with the words and nothing else moves.
import {
  DEFAULT_PACE, DEFAULT_TIMING, estimateItem, extract, gapBetween, isOverlay, MIN_BLOCK, push, removeItem, resizeItem, resizeScene, setItem, settleActions, weightOf, wordsOf,
  type Item, type Layout, type Pace, type Placed, type Ripple,
} from './storyboard';
import { readLayout, withTiming, writeLayout, type SyncOpts } from './storyboardComp';
import { assemble, type ScriptNode, type TextEdit } from './script';
import { shortClock } from './storyboard';
import { isFixedPic, isPicTrackId, isPicture, sceneAt, sceneClipsOf, syncCompLengths } from './storyboardPics';
import { TEXT_TRACK } from './storyboardTracks';
import { formatWords, moveWord, parseWords, pauseBefore, seedWords, splitWords, tokensOf, trimWord } from './storyboardWords';
import type { Comp } from './types';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const MIN_CLIP = 0.2;

export type TextAction =
  | { do: 'delete'; node: string; index: number }
  | { do: 'split'; node: string; index: number; words: number }
  | { do: 'insert'; node: string; after: number; kind: 'dialogue' | 'action'; speaker?: string }
  /** a new label (a centered line) after the item `after` (−1: after the scene's heading) */
  | { do: 'label'; node: string; after: number; text: string }
  /** a label's words changed (from the storyboard) */
  | { do: 'retext'; node: string; index: number; text: string };

export interface OpResult { comp: Comp; actions: TextAction[] }

interface At { si: number; ii: number }
function find(L: Layout, id: string): At | null {
  for (let si = 0; si < L.scenes.length; si++) {
    const ii = L.scenes[si].items.findIndex((p) => p.layer === id);
    if (ii >= 0) return { si, ii };
  }
  return null;
}
function findScene(L: Layout, node: string): number {
  return L.scenes.findIndex((s) => s.scene.node === node);
}
const lockedIds = (comp: Comp) => new Set(comp.layers.filter((l) => l.locked).map((l) => l.id));
const E = 1e-6;
const copyL = (L: Layout): Layout => ({ ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) });

/** the action paragraph a label lies in (its start is inside it), in the same scene; undefined: it lies in the scene itself */
function actionOf(L: Layout, si: number, p: Placed): Placed | undefined {
  if (p.item.kind !== 'label') return undefined;
  return L.scenes[si]?.items.find((a) => a.item.kind === 'action' && p.start >= a.start - E && p.start < a.start + a.dur - E);
}

/** labels follow the action paragraph they lay in before the edit (`L0` → `L1`): moved with it, and scaled with it when it got longer or
 *  shorter (where they start and end, as a share of its length). A label whose paragraph did not change keeps what the edit gave it. */
export function followActions(L0: Layout, L1: Layout): Layout {
  const before = new Map<string, { p: Placed; a?: Placed }>();
  L0.scenes.forEach((s, si) => { for (const p of s.items) if (p.layer && p.item.kind === 'label') before.set(p.layer, { p, a: actionOf(L0, si, p) }); });
  if (!before.size) return L1;
  let out: Layout | null = null;
  L1.scenes.forEach((s, si) => {
    s.items.forEach((q, qi) => {
      const b = q.layer ? before.get(q.layer) : undefined;
      if (!b?.a?.layer) return;
      const a1 = s.items.find((x) => x.layer === b.a!.layer);
      if (!a1) return;
      const a0 = b.a;
      if (Math.abs(a1.start - a0.start) < E && Math.abs(a1.dur - a0.dur) < E) return;
      const k = a0.dur > E ? a1.dur / a0.dur : 1;
      out ??= copyL(L1);
      const t = out.scenes[si].items[qi];
      t.start = r3(a1.start + (b.p.start - a0.start) * k);
      t.dur = r3(Math.max(MIN_CLIP / 4, b.p.dur * k));
    });
  });
  return out ?? L1;
}

/** the comp after an edit of its layout: overlays one after another, labels with their paragraphs (`follow`), the clips written */
const put = (comp: Comp, L: Layout, o: SyncOpts, follow = true): Comp => {
  let next = settleActions(L);
  if (follow) next = settleActions(followActions(readLayout(comp), next));
  return writeLayout(comp, next, o);
};

/** shift clips (dialogue lines, action blocks, labels) by `dt` seconds, all by the same amount.
 *  - A spoken line stays inside its scene; with the ripple on, one moved later may run on past its scene's end and onto the lines
 *    after it: they are pushed on by as much as it overlaps them (the scene grows, the scenes after it move). Moved earlier, nothing
 *    before it is pushed.
 *  - An action paragraph stays inside its scene, a label inside the paragraph it lies in (else its scene); `free` (Alt): either may
 *    run on past the end (its scene grows to hold it), and a label may leave its paragraph. A label moves with its paragraph. */
export function moveItems(comp: Comp, ids: string[], dt: number, o: SyncOpts = {}, ripple: Ripple = { on: false }, free = false): Comp {
  const L = readLayout(comp);
  const lock = lockedIds(comp);
  let mine = ids.filter((id) => !lock.has(id));
  // a label whose paragraph moves too follows it (put → followActions): it is not moved on its own
  const moving = new Set(mine);
  mine = mine.filter((id) => { const a = find(L, id); const p = a && L.scenes[a.si].items[a.ii]; const par = a && p ? actionOf(L, a.si, p) : undefined; return !(par?.layer && moving.has(par.layer)); });
  // action paragraphs and labels lie over the dialogue: moving them never pushes a line
  if (mine.length && mine.every((id) => { const a = find(L, id); return !!a && isOverlay(L.scenes[a.si].items[a.ii].item.kind); })) ripple = { on: false };
  let lo = -Infinity, hi = Infinity;
  const at = new Map<string, At>();
  for (const id of mine) {
    const a = find(L, id);
    if (!a) continue;
    at.set(id, a);
    const s = L.scenes[a.si], p = s.items[a.ii];
    if (isOverlay(p.item.kind)) {
      const par = free ? undefined : actionOf(L, a.si, p);
      const c0 = par ? par.start : s.start, c1 = par ? par.start + par.dur : s.start + s.dur;
      lo = Math.max(lo, (free ? s.start : c0) - p.start);
      if (!free) hi = Math.min(hi, Math.max(c1, p.start + p.dur) - (p.start + p.dur));
      continue;
    }
    lo = Math.max(lo, s.start - p.start);
    if (!ripple.on) hi = Math.min(hi, s.start + s.dur - (p.start + p.dur));
  }
  if (!at.size) return comp;
  if (lo > hi) return comp;
  const dd = r3(Math.min(Math.max(dt, lo), hi));
  if (!dd) return comp;
  let cur = L;
  for (const a of at.values()) {
    const p = cur.scenes[a.si].items[a.ii];
    cur = setItem(cur, a.si, a.ii, p.start + dd, p.dur);
  }
  if (ripple.on && dd > 0) {
    // per scene: the items after the last moved one that the moved ones now overlap are pushed on, together
    const moved = new Set(mine);
    const isMoved = (p: { layer?: string }) => !!p.layer && moved.has(p.layer);
    cur = { ...cur, scenes: cur.scenes.map((s) => ({ ...s, items: s.items.map((p) => ({ ...p })) })), total: cur.total };
    const last = new Map<number, number>();
    for (const a of at.values()) last.set(a.si, Math.max(last.get(a.si) ?? -1, a.ii));
    for (const [si, ii] of last) {
      const s = cur.scenes[si];
      const end = Math.max(...s.items.filter(isMoved).map((p) => p.start + p.dur));
      const next = s.items.slice(ii + 1).find((p) => !isMoved(p));
      const need = next ? r3(end - next.start) : 0;
      const k = next ? s.items.indexOf(next) : -1;
      if (need > 0 && k >= 0) push(cur, si, k, need, ripple.minBlock ?? MIN_BLOCK);
    }
  }
  return put(comp, cur, o);
}

/** scale a group of clips (dialogue lines, action blocks) proportionally about `anchor` (seconds): every start and length is `f` times
 *  its distance from the anchor / its length. The clips stay in their scenes; a scene that no longer holds its clips grows (the scenes
 *  after it move with it, the clips of the group with them: each clip's place is worked out inside its own scene, scene by scene).
 *  Locked clips stay. The shortest clip never gets under MIN_CLIP. With the ripple on, the lines after a group that grew are pushed on
 *  by as much as it now overlaps them (as for a move); action blocks never push anything. */
export function scaleItems(comp: Comp, ids: string[], anchor: number, f: number, o: SyncOpts = {}, ripple: Ripple = { on: false }, free = false): Comp {
  const L = readLayout(comp);
  const lock = lockedIds(comp);
  const at = ids.filter((id) => !lock.has(id)).map((id) => find(L, id)).filter((a): a is At => !!a).sort((a, b) => a.si - b.si || a.ii - b.ii);
  if (!at.length || !Number.isFinite(f) || f <= 0) return comp;
  const shortest = Math.min(...at.map((a) => L.scenes[a.si].items[a.ii].dur));
  const k = Math.max(f, shortest > 0 ? MIN_CLIP / shortest : 0);
  if (Math.abs(k - 1) < 1e-6) return comp;
  let cur = L;
  for (const a of at) {
    const p = L.scenes[a.si].items[a.ii];
    const rel = Math.max(0, anchor + (p.start - anchor) * k - L.scenes[a.si].start); // inside its scene, as it was
    let start = r3(cur.scenes[a.si].start + rel), dur = r3(Math.max(MIN_CLIP, p.dur * k));
    if (isOverlay(p.item.kind) && !free) {
      // an action paragraph or a label is kept inside its scene (Alt: the scene grows to hold it)
      const sc = cur.scenes[a.si], end = sc.start + sc.dur;
      start = r3(Math.min(start, end - MIN_CLIP));
      dur = r3(Math.max(MIN_CLIP, Math.min(start + dur, end) - start));
    }
    cur = setItem(cur, a.si, a.ii, start, dur);
  }
  if (ripple.on && k > 1 && at.some((a) => !isOverlay(L.scenes[a.si].items[a.ii].item.kind))) {
    const moved = new Set(at.map((a) => L.scenes[a.si].items[a.ii].layer).filter((x): x is string => !!x));
    const isMoved = (p: { layer?: string }) => !!p.layer && moved.has(p.layer);
    cur = { ...cur, scenes: cur.scenes.map((s) => ({ ...s, items: s.items.map((p) => ({ ...p })) })) };
    const last = new Map<number, number>();
    for (const a of at) last.set(a.si, Math.max(last.get(a.si) ?? -1, a.ii));
    for (const [si, ii] of last) {
      const s = cur.scenes[si];
      const end = Math.max(...s.items.filter(isMoved).map((p) => p.start + p.dur));
      const next = s.items.slice(ii + 1).find((p) => !isMoved(p) && !isOverlay(p.item.kind));
      const need = next ? r3(end - next.start) : 0;
      if (need > 0 && next) push(cur, si, s.items.indexOf(next), need, ripple.minBlock ?? MIN_BLOCK);
    }
  }
  return put(comp, cur, o);
}

/** drag one edge of a clip to time `t`. The end of a spoken line follows the ripple mode (what comes after moves by the difference); the
 *  start just trims. An action paragraph stays inside its scene, a label inside the paragraph it lies in (else its scene); `free` (Alt):
 *  their end may run on past it (the scene grows to hold it) and a label's start may leave its paragraph. Labels in a paragraph are
 *  scaled with it. */
export function trimItem(comp: Comp, id: string, edge: 'start' | 'end', t: number, ripple: Ripple, o: SyncOpts = {}, free = false): Comp {
  const L = readLayout(comp);
  const a = find(L, id);
  if (!a || lockedIds(comp).has(id)) return comp;
  const s = L.scenes[a.si], p = s.items[a.ii];
  if (isOverlay(p.item.kind)) {
    ripple = { on: false };
    const par = actionOf(L, a.si, p);
    if (edge === 'end' && !free) t = Math.min(t, Math.max(par ? par.start + par.dur : s.start + s.dur, p.start + p.dur));
    if (edge === 'start') t = Math.max(t, free || !par ? s.start : Math.min(par.start, p.start));
  }
  let next: Layout;
  if (edge === 'end') {
    const dur = r3(Math.max(MIN_CLIP, t - p.start));
    next = resizeItem(L, a.si, a.ii, dur, ripple);
    // off: the clip may run into what follows, but never out of its scene (the scene grows to hold it)
    const q = next.scenes[a.si].items[a.ii];
    q.estimated = false;
    next = setItem(next, a.si, a.ii, q.start, q.dur);
  } else {
    const end = p.start + p.dur;
    const start = r3(Math.min(end - MIN_CLIP, Math.max(s.start, t)));
    next = setItem(L, a.si, a.ii, start, end - start);
  }
  return put(comp, next, o);
}

/** put an action paragraph / label at `t` (a typed time): what is before it of its own kind (paragraph or label) is squeezed to end where it starts */
function placeOverlay(L: Layout, at: At, t: number, comp: Comp, o: SyncOpts): Comp {
  const next = { ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) };
  const s = next.scenes[at.si];
  const p = s.items[at.ii];
  const before = s.items.filter((q, k) => k !== at.ii && q.item.kind === p.item.kind && q.start < p.start - 1e-6).sort((x, y) => x.start - y.start);
  // as early as the ones before it can be squeezed
  const start = r3(Math.max(s.start + before.length * MIN_BLOCK, t));
  let cap = start;
  for (const q of before.reverse()) {
    if (q.start + q.dur <= cap + 1e-6) break;
    const end = cap;
    if (end - q.start < MIN_BLOCK) q.start = r3(end - MIN_BLOCK);
    q.dur = r3(end - q.start);
    q.estimated = false;
    cap = q.start;
  }
  return put(comp, setItem(next, at.si, at.ii, start, p.dur), o);
}

/** a typed time for a clip: `start` moves it (duration kept), `dur` / `end` trim its end */
export function setItemTime(comp: Comp, id: string, to: { start?: number; dur?: number; end?: number }, ripple: Ripple, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const a = find(L, id);
  if (!a) return comp;
  const p = L.scenes[a.si].items[a.ii];
  let out = comp;
  if (to.start !== undefined && isOverlay(p.item.kind) && !lockedIds(comp).has(id)) {
    // a typed start for an action paragraph or label: it is where it was told. The ones before it give way (they are cut short, or
    // moved back, never under MIN_BLOCK) and the scene grows if the paragraph now runs past its end.
    out = placeOverlay(L, a, to.start, comp, o);
  } else if (to.start !== undefined) out = moveItems(out, [id], to.start - p.start, o);
  const q = find(readLayout(out), id);
  const cur = q ? readLayout(out).scenes[q.si].items[q.ii] : p;
  const end = to.end ?? (to.dur !== undefined ? cur.start + to.dur : undefined);
  if (end !== undefined) out = trimItem(out, id, 'end', end, ripple, o);
  return out;
}

/** a scene's length (its end), set by hand: what follows moves along. Its action paragraphs, labels and pictures are scaled with it (they
 *  keep their place in it as a share of its length); its spoken lines stay, and it cannot get shorter than they reach. `scale` (Shift):
 *  the spoken lines are scaled too. */
export function setSceneEnd(comp: Comp, node: string, end: number, scale = false, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const si = findScene(L, node);
  if (si < 0 || lockedIds(comp).has(L.scenes[si].layer ?? '')) return comp;
  const next = resizeScene(L, si, end - L.scenes[si].start, scale ? true : 'overlays');
  return next === L ? comp : put(comp, next, { ...o, scale: new Set([node]) }, false);
}

/** a scene's start, typed: the scene before it gets as long as that takes (not shorter than what is in it); the first scene starts at 0 */
export function setSceneStart(comp: Comp, node: string, start: number, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const si = findScene(L, node);
  if (si <= 0) return comp;
  const prev = L.scenes[si - 1];
  return setSceneEnd(comp, prev.scene.node, Math.max(start, prev.start + MIN_BLOCK), false, o);
}

/** the clip that follows a line of the script (index −1: the scene) */
const clipAt = (comp: Comp, node: string, index: number) => comp.layers.find((l) => l.script?.node === node && l.script.line === index && (l.gen === 'dialogue' || l.gen === 'block'));

/** a typed time for what the Time column shows: a scene or chapter's start, a line's start, an action paragraph's start
 *  (it has no time until one is given: then it becomes a block on the Action track, as long as it takes to read).
 *  `say` gets what could not be done. */
export function setTimeAt(comp: Comp, nodes: ScriptNode[], at: { node: string; index: number }, t: number, ripple: Ripple, o: SyncOpts = {}): { comp: Comp; say?: string } {
  const L = readLayout(comp);
  const scenes = extract(nodes);
  if (at.index < 0) {
    // a chapter has no clip of its own: it starts where the first scene after it does
    let node = at.node;
    if (!clipAt(comp, node, -1)) {
      const i = scenes.findIndex((s) => s.node === node);
      const next = scenes.slice(i + 1).find((s) => clipAt(comp, s.node, -1));
      if (!next) return { comp };
      node = next.node;
    }
    if (L.scenes.findIndex((s) => s.scene.node === node) <= 0) return { comp, say: 'The first scene starts at 0:00' };
    return { comp: setSceneStart(comp, node, t, o) };
  }
  const have = clipAt(comp, at.node, at.index);
  if (have) return { comp: setItemTime(comp, have.id, { start: t }, ripple, o) };
  const sc = scenes.find((s) => s.node === at.node);
  const item = sc?.items.find((i) => i.index === at.index);
  const si = L.scenes.findIndex((s) => s.scene.node === at.node);
  if (!sc || !item || si < 0 || item.kind !== 'action') return { comp };
  const s = L.scenes[si];
  const start = r3(Math.max(s.start, t));
  const next: Layout = { ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) };
  const dur = estimateItem(item, withTiming(DEFAULT_PACE, o));
  next.scenes[si].items.push({ item, start, dur, estimated: false });
  const q = next.scenes[si].items.length - 1;
  return { comp: put(comp, setItem(next, si, q, start, dur), o), say: start !== t ? 'A paragraph stays inside its scene: it starts where the scene does' : undefined };
}

// ---- the ripple sweep: Shift + drag opens or closes a pause at a point of the timeline -----------------------------------------

const SWEEP_EPS = 1e-6;
/** the scene a sweep at `t0` works in: the one that starts before it and has not ended (its end is where a pause at the very end goes) */
function sweepScene(comp: Comp, t0: number) {
  return comp.layers.find((l) => l.script?.line === -1 && l.gen === 'block' && l.start < t0 - SWEEP_EPS && t0 <= l.end + SWEEP_EPS);
}
/** the clips a sweep at `t0` carries along: every clip of the script and every picture that starts at or after it, in every column */
const carried = (comp: Comp, t0: number, scene: { id: string; end: number }) => (l: Comp['layers'][number]) =>
  l.id !== scene.id && (isPicture(l) || (!!l.script && l.script.line >= 0 && (l.gen === 'dialogue' || l.gen === 'block'))) && l.start >= t0 - SWEEP_EPS;

/** how far up a sweep at `t0` can go (a negative number, the most pause that can be taken out): nothing may cross what stays behind in its column,
 *  and the scene the sweep is in cannot get shorter than what stays in it. 0 when there is nowhere to sweep. */
export function sweepLimit(comp: Comp, t0: number): number {
  const sc = sweepScene(comp, t0);
  if (!sc) return 0;
  const moves = carried(comp, t0, sc);
  let lo = sc.start + MIN_BLOCK - sc.end;
  const stay = new Map<string, number>(), first = new Map<string, number>();
  for (const l of comp.layers) {
    const key = l.track ?? '';
    if (moves(l)) first.set(key, Math.min(first.get(key) ?? Infinity, l.start));
    else if ((isPicture(l) || (l.script && l.script.line >= 0)) && l.start < t0 - SWEEP_EPS) {
      stay.set(key, Math.max(stay.get(key) ?? 0, l.end));
      // what stays in the sweep's scene keeps the scene from getting shorter
      if (l.script?.node === sc.script?.node) lo = Math.max(lo, l.end - sc.end);
    }
  }
  for (const [key, from] of first) lo = Math.max(lo, (stay.get(key) ?? 0) - from);
  return r3(Math.min(0, lo));
}

/** Shift-drag: at `t0` everything later moves by `dt` seconds in every column (later = down): a pause is inserted (dt > 0) or taken out
 *  (dt < 0, as far as `sweepLimit` allows). The scene that holds `t0` gets longer or shorter by the same; the scenes after it move. */
export function sweep(comp: Comp, t0: number, dt: number): Comp {
  const sc = sweepScene(comp, t0);
  if (!sc) return comp;
  const d = r3(Math.max(dt, sweepLimit(comp, t0)));
  if (!d) return comp;
  const moves = carried(comp, t0, sc);
  const oldEnd = sc.end;
  const layers = comp.layers.map((l) => {
    if (l.id === sc.id) return { ...l, end: r3(l.end + d) };
    if (moves(l)) return { ...l, start: r3(l.start + d), end: r3(l.end + d) };
    // the scenes after the one swept
    if (l.script?.line === -1 && l.gen === 'block' && l.start >= oldEnd - SWEEP_EPS) return { ...l, start: r3(l.start + d), end: r3(l.end + d) };
    return l;
  });
  const end = Math.max(1, ...layers.filter((l) => isPicture(l) || l.script).map((l) => l.end));
  return { ...comp, layers, duration: r3(Math.max(end, 1)) };
}

/** take the time off an action paragraph: its block leaves the storyboard and the paragraph is untimed again (the script is untouched).
 *  A label is always timed, and dialogue always has a length: those say so. */
export function clearItemTime(comp: Comp, at: { node: string; index: number }, o: SyncOpts = {}): { comp: Comp; say?: string } {
  const have = clipAt(comp, at.node, at.index);
  if (!have) return { comp };
  if (have.params.kind !== 'action' || have.gen !== 'block') return { comp, say: have.params.kind === 'label' ? 'A label is always timed: delete its line to remove it' : 'A line of dialogue always has a length' };
  if (lockedIds(comp).has(have.id)) return { comp, say: 'That clip is locked' };
  const L = readLayout(comp);
  const a = find(L, have.id);
  if (!a) return { comp };
  return { comp: put(comp, removeItem(L, a.si, a.ii, { on: false }), o) };
}

/** a typed duration for a clip of the script (the Time column): a line of dialogue, an action paragraph, a label. An action
 *  paragraph nobody timed yet becomes a block of that length, after the blocks before it in its scene (or at the scene's start). */
export function setItemDuration(comp: Comp, nodes: ScriptNode[], at: { node: string; index: number }, dur: number, ripple: Ripple, o: SyncOpts = {}): { comp: Comp; say?: string } {
  const d = r3(Math.max(MIN_CLIP, dur));
  const have = clipAt(comp, at.node, at.index);
  if (have) return { comp: setItemTime(comp, have.id, { dur: d }, ripple, o) };
  const L = readLayout(comp);
  const sc = extract(nodes).find((s) => s.node === at.node);
  const item = sc?.items.find((i) => i.index === at.index);
  const si = L.scenes.findIndex((s) => s.scene.node === at.node);
  if (!sc || !item || si < 0 || item.kind !== 'action') return { comp };
  const next: Layout = { ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) };
  const s = next.scenes[si];
  const start = r3(s.items.filter((p) => isOverlay(p.item.kind) && p.item.index < at.index).reduce((m, p) => Math.max(m, p.start + p.dur), s.start));
  s.items.push({ item, start, dur: d, estimated: false });
  return { comp: put(comp, setItem(next, si, s.items.length - 1, start, d), o) };
}

/** a typed duration for a scene or chapter (the Time column: where it starts is calculated, how long it lasts is yours). A scene's
 *  end moves, and what follows with it. A chapter lasts as long as its scenes: its last scene's end moves. */
export function setDurationAt(comp: Comp, nodes: ScriptNode[], node: string, dur: number, o: SyncOpts = {}): { comp: Comp; say?: string } {
  const scenes = extract(nodes);
  const i = scenes.findIndex((s) => s.node === node);
  if (i < 0) return { comp };
  const d = Math.max(MIN_BLOCK, dur);
  if (scenes[i].kind === 'scene') {
    const c = clipAt(comp, node, -1);
    if (!c) return { comp };
    const out = setSceneEnd(comp, node, c.start + d, false, o);
    const now = out.layers.find((l) => l.id === c.id);
    // a scene is never shorter than its spoken lines: say so rather than leave the old length as if nothing happened
    return { comp: out, say: now && now.end - now.start > d + 0.05 ? `A scene lasts at least as long as its lines (${shortClock(now.end - now.start)}): shorten them first, or Shift-drag its end in the storyboard to scale them all` : undefined };
  }
  const level = scenes[i].level ?? 1;
  let end = scenes.length;
  for (let k = i + 1; k < scenes.length; k++) if (scenes[k].kind === 'chapter' && (scenes[k].level ?? 1) <= level) { end = k; break; }
  const inside = scenes.slice(i + 1, end).filter((s) => s.kind === 'scene' && clipAt(comp, s.node, -1));
  if (!inside.length) return { comp, say: 'A chapter lasts as long as the scenes under it: it has none yet' };
  const start = clipAt(comp, inside[0].node, -1)!.start;
  return { comp: setSceneEnd(comp, inside[inside.length - 1].node, start + d, false, o) };
}

/** a label (a centered line of the script, drawn over the picture) from `start` to `end`, on the picture track `track` (else where the
 *  labels go: core/storyboardTracks.ts `labelTrackOf`): it goes after the line that starts last before `start` in the scene that holds
 *  that time. The script gets its line (a `TextAction`), the comp its clip. */
export function addLabel(comp: Comp, nodes: ScriptNode[], text: string, start: number, end: number, o: SyncOpts = {}, track?: string): OpResult | null {
  const L = readLayout(comp);
  const scenes = extract(nodes);
  const clean = text.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim();
  if (!clean) return null;
  // the scene that holds the time (past the last one: the last one)
  let si = L.scenes.findIndex((s) => start >= s.start - 1e-6 && start < s.start + s.dur - 1e-6);
  if (si < 0) si = start < (L.scenes[0]?.start ?? 0) ? 0 : L.scenes.length - 1;
  if (si < 0) return null;
  const ls = L.scenes[si];
  const sc = scenes.find((s) => s.node === ls.scene.node);
  if (!sc) return null;
  // the line it follows: the last one that starts at or before the time (script order breaks a tie)
  let after = -1;
  let best = -Infinity;
  for (const p of ls.items) {
    const it = sc.items.find((i) => i.index === p.item.index);
    if (!it || p.start > start + 1e-6) continue;
    if (p.start > best || (p.start === best && it.index > after)) { best = p.start; after = it.index; }
  }
  const index = after + 1;
  const item: Item = { kind: 'label', node: sc.node, index, line: 0, endLine: 0, text: clean, parens: 0 };
  const next: Layout = { ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) };
  renumber(next, sc.node, index, 1);
  const at = next.scenes[si];
  const from = Math.max(at.start, start);
  const dur = r3(Math.max(MIN_CLIP, end - start));
  at.items.push({ item, start: r3(from), dur, estimated: false });
  const grown = setItem(next, si, at.items.length - 1, from, dur);
  let out = put(comp, grown, o);
  const made = clipAt(out, sc.node, index);
  if (made && track && track !== made.track && isPicTrackId(track) && out.tracks.some((t) => t.id === track)) {
    out = { ...out, layers: out.layers.map((l) => (l === made ? { ...l, track } : l)) };
    // the Text track made for it, left empty
    if (!comp.tracks.some((t) => t.id === TEXT_TRACK.id) && !out.layers.some((l) => l.track === TEXT_TRACK.id)) out = { ...out, tracks: out.tracks.filter((t) => t.id !== TEXT_TRACK.id) };
  }
  return { comp: out, actions: [{ do: 'label', node: sc.node, after, text: clean }] };
}

/** renumber the lines of a node after one of them was taken out (−1) or added (+1) at `index` */
function renumber(L: Layout, node: string, from: number, by: number) {
  for (const s of L.scenes) for (const p of s.items) if (p.item.node === node && p.item.index >= from) p.item = { ...p.item, index: p.item.index + by };
}

/** delete clips (the lines and paragraphs they follow go from the script too): with the ripple on the gap closes */
export function deleteItems(comp: Comp, ids: string[], ripple: Ripple, o: SyncOpts = {}): OpResult {
  let L = readLayout(comp);
  const lock = lockedIds(comp);
  const actions: TextAction[] = [];
  // from the last so earlier positions stay valid
  const found = ids.filter((id) => !lock.has(id)).map((id) => ({ id, at: find(L, id) })).filter((x): x is { id: string; at: At } => !!x.at);
  found.sort((x, y) => y.at.si - x.at.si || y.at.ii - x.at.ii);
  for (const f of found) {
    const cur = find(L, f.id);
    if (!cur) continue;
    const it = L.scenes[cur.si].items[cur.ii].item;
    L = removeItem(L, cur.si, cur.ii, ripple);
    renumber(L, it.node, it.index + 1, -1);
    // the line after the first line of a speech is the first now
    const nx = L.scenes[cur.si].items[cur.ii];
    if (it.kind === 'dialogue' && !it.cont && nx && nx.item.kind === 'dialogue' && nx.item.cont && nx.item.speaker === it.speaker) nx.item = { ...nx.item, cont: false };
    actions.push({ do: 'delete', node: it.node, index: it.index });
  }
  return { comp: put(comp, L, o), actions };
}

const readWordsOf = (comp: Comp, id: string | undefined) => comp.layers.find((l) => l.id === id)?.params.words;

/** cut a clip in two at time `t`: the words go by proportion of weight, the script gets a second line / paragraph */
export function splitItem(comp: Comp, id: string, t: number, o: SyncOpts = {}): OpResult | null {
  const L = readLayout(comp);
  const a = find(L, id);
  if (!a || lockedIds(comp).has(id)) return null;
  const s = L.scenes[a.si], p = s.items[a.ii];
  if (t <= p.start + MIN_CLIP || t >= p.start + p.dur - MIN_CLIP) return null;
  if (p.item.kind === 'label') return null;
  const words = p.item.text.split(/\s+/).filter(Boolean);
  const real = words.map((w) => (wordsOf(w).length ? weightOf(w) : 0));
  const total = real.reduce((x, y) => x + y, 0);
  if (words.length < 2 || !total) return null;
  const want = ((t - p.start) / p.dur) * total;
  let n = 1, acc = real[0];
  for (let i = 1; i < words.length - 1; i++) { if (Math.abs(acc + real[i] - want) < Math.abs(acc - want)) { acc += real[i]; n = i + 1; } else break; }
  const first = words.slice(0, n).join(' '), rest = words.slice(n).join(' ');
  const [lw, rw] = splitWords(parseWords(readWordsOf(comp, p.layer)) ?? seedWords(p.item.text, p.dur), n, r3(t - p.start), p.dur);
  const left = { ...p.item, text: first, cont: p.item.cont };
  const right: Item = { ...p.item, text: rest, index: p.item.index + 1, cont: p.item.kind === 'action' ? undefined : true };
  const next: Layout = { ...L, scenes: L.scenes.map((x) => ({ ...x, items: x.items.map((y) => ({ ...y })) })) };
  renumber(next, p.item.node, p.item.index + 1, 1);
  const ns = next.scenes[a.si];
  ns.items[a.ii] = { ...ns.items[a.ii], item: left, dur: r3(t - p.start), estimated: false, words: p.item.kind === 'action' ? undefined : formatWords(lw) };
  ns.items.splice(a.ii + 1, 0, { item: right, start: r3(t), dur: r3(p.start + p.dur - t), estimated: false, words: p.item.kind === 'action' ? undefined : formatWords(rw) });
  return { comp: put(comp, next, o), actions: [{ do: 'split', node: p.item.node, index: p.item.index, words: n }] };
}

/** the words of a dialogue clip as timed now (seeded when it has none) */
export function wordsOfClip(l: { params: Record<string, unknown>; start: number; end: number }) {
  const text = typeof l.params.text === 'string' ? l.params.text : '';
  const given = parseWords(l.params.words);
  return given && given.length === tokensOf(text).length ? given : seedWords(text, l.end - l.start);
}

export type WordOp = { k: 'move'; dt: number } | { k: 'start'; t: number } | { k: 'end'; t: number } | { k: 'pause'; by: number } | { k: 'even' };

/** micro editing: one word of a dialogue clip moved, trimmed, a pause opened before it, or the whole line spread evenly again.
 *  `t` is in seconds from the clip's start. The clip itself never changes; only the words inside it. */
export function wordOp(comp: Comp, id: string, wi: number, op: WordOp, ripple: boolean): Comp {
  const l = comp.layers.find((x) => x.id === id);
  if (!l || l.gen !== 'dialogue' || l.locked) return comp;
  const dur = l.end - l.start;
  const ts = wordsOfClip(l);
  let next = ts;
  if (op.k === 'move') next = moveWord(ts, wi, op.dt, dur, ripple);
  else if (op.k === 'start') next = trimWord(ts, wi, 'start', op.t, dur, ripple);
  else if (op.k === 'end') next = trimWord(ts, wi, 'end', op.t, dur, ripple);
  else if (op.k === 'pause') next = pauseBefore(ts, wi, op.by);
  else next = seedWords(String(l.params.text ?? ''), dur);
  const words = formatWords(next);
  if (words === l.params.words) return comp;
  const need = r3(next.length ? next[next.length - 1][1] : 0);
  if (need > dur + 1e-6) {
    // the words no longer fit: the clip grows to hold them (what follows moves, per the ripple), the words stay as they are
    const L = readLayout(comp);
    const a = find(L, id);
    if (!a) return comp;
    let g = resizeItem(L, a.si, a.ii, need, { on: ripple });
    g.scenes[a.si].items[a.ii].words = words;
    const q = g.scenes[a.si].items[a.ii];
    g = setItem(g, a.si, a.ii, q.start, q.dur);
    return put(comp, g, {});
  }
  return { ...comp, layers: comp.layers.map((x) => (x.id === id ? { ...x, params: { ...x.params, words, estimated: false } } : x)) };
}

/** the time the clips of a layout hold, for a typed time: "12", "6 s", "1:05", "1:05.5", "1m 5s", "+3" / "-2" (from `base`) → seconds, or null */
export function parseTime(input: string, base = 0): number | null {
  const s = input.trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  const rel = /^[+-]/.test(s) ? (s[0] === '-' ? -1 : 1) : 0;
  const body = rel ? s.slice(1).trim() : s;
  let v: number;
  const ms = /^(\d+)\s*m(?:in)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ec)?s?)?$/.exec(body); // "1m", "1 min 5 s"
  const sec = /^(\d+(?:\.\d+)?|\.\d+)\s*s(?:ec)?s?$/.exec(body); // "6 s", "6.5s"
  if (ms) v = Number(ms[1]) * 60 + Number(ms[2] ?? 0);
  else if (sec) v = Number(sec[1]);
  else {
    if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$|^\.\d+$/.test(body)) return null;
    v = body.split(':').map(Number).reduce((acc, x) => acc * 60 + x, 0);
  }
  return r3(rel ? base + rel * v : v);
}

// ---- the script text for a TextAction ----------------------------------------------------------------------------------

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1);
  return out;
}

/** the edits of the script text that an action calls for (`nodes`: the script as it is now), and where the caret goes
 *  afterwards (an offset in the new text) for an inserted line */
export function textEdits(nodes: ScriptNode[], act: TextAction): { edits: TextEdit[]; caret?: number } | null {
  const text = assemble(nodes).text;
  const starts = lineStarts(text);
  const scenes = extract(nodes);
  const scene = scenes.find((s) => s.node === act.node);
  if (!scene) return null;
  const at = (line: number) => (line < starts.length ? starts[line] : text.length);
  const one = (t: string) => t.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim();
  const endOfLine = (line: number) => (line + 1 < starts.length ? starts[line + 1] - 1 : text.length);
  const lineOf = (off: number) => { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= off) k++; return k; };
  const blank = (line: number) => line >= 0 && line < starts.length && !text.slice(at(line), endOfLine(line)).trim();
  if (act.do === 'label') {
    // a paragraph of its own after the line (after the whole speech, when the line is one of its lines)
    const prev = act.after >= 0 ? scene.items.find((i) => i.index === act.after) : undefined;
    const end = prev ? Math.max(prev.endLine, ...(prev.cue !== undefined ? scene.items.filter((x) => x.cue === prev.cue).map((x) => x.endLine) : [])) : scene.line;
    const from = endOfLine(end);
    return { edits: [{ from, to: from, insert: `\n\n> ${one(act.text)} <` }] };
  }
  if (act.do === 'retext') {
    const it = scene.items.find((i) => i.index === act.index);
    if (!it || it.kind !== 'label') return null;
    const t = one(act.text);
    return { edits: [{ from: at(it.line), to: endOfLine(it.endLine), insert: t ? `> ${t} <` : '' }] };
  }
  if (act.do === 'insert') {
    const prev = act.after >= 0 ? scene.items.find((i) => i.index === act.after) : undefined;
    const line = prev ? prev.endLine : scene.line;
    // right after the line (or the heading): a blank line, then the new paragraph with its cue; what followed the anchor
    // (its line break and the blank line) now follows the new paragraph, which is where the person types
    const from = endOfLine(line);
    // another line of the same speech: just a line break; otherwise a new paragraph (a dialogue one with its cue)
    const more = act.kind === 'dialogue' && prev && prev.kind !== 'action' && prev.kind !== 'lyric';
    const ins = more ? '\n' : `\n\n${act.kind === 'dialogue' ? `${(act.speaker ?? '').toUpperCase() || 'CHARACTER'}\n` : ''}`;
    return { edits: [{ from, to: from, insert: ins }], caret: from + ins.length };
  }
  const it = scene.items.find((i) => i.index === act.index);
  if (!it) return null;
  if (act.do === 'delete') {
    const speech = it.cue !== undefined ? scene.items.filter((x) => x.cue === it.cue) : [];
    if (speech.length > 1) {
      // one line of a speech: that line (and the parentheticals before it) go, the cue and the others stay
      const k = speech.indexOf(it);
      const from = at(k > 0 ? speech[k - 1].endLine + 1 : it.cue! + 1);
      return { edits: [{ from, to: at(it.endLine + 1), insert: '' }] };
    }
    let from = at(it.cue ?? it.line), to = at(it.endLine + 1);
    // the whole paragraph: one blank line goes with it (never leave two in a row)
    if (blank(it.endLine + 1)) to = at(it.endLine + 2);
    else if (blank(from > 0 ? lineOf(from) - 1 : -1)) from = at(lineOf(from) - 1);
    return { edits: [{ from, to, insert: '' }] };
  }
  // split: after the n-th word of what is said
  const first = it.line;
  let seen = 0;
  for (let ln = first; ln <= it.endLine; ln++) {
    const s = at(ln), e = endOfLine(ln);
    const line = text.slice(s, e);
    if (it.kind !== 'action' && /^\s*\(.*\)\s*$/.test(line)) continue;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (!wordsOf(m[0]).length) continue;
      seen++;
      if (seen === act.words) {
        const tokEnd = s + m.index + m[0].length;
        // up to the next word (possibly on a later line)
        let next = tokEnd;
        while (next < text.length && /\s/.test(text[next])) next++;
        // a line of dialogue is cut into two lines of the same speech; an action paragraph into two paragraphs
        return { edits: [{ from: tokEnd, to: next, insert: it.kind === 'action' ? '\n\n' : '\n' }] };
      }
    }
  }
  return null;
}



// ---- scenes that take their length from what is in them: a 3D scene or a composition ------------------------------------------------

/**
 * A script scene nobody has timed (the script's estimate) and that holds no line, paragraph or label has no length of its own: when
 * a 3D scene or a composition picture starts inside it, it is as long as that picture lasts (from its start to the picture's end,
 * the latest one if several), and it follows if that changes. A scene with something in it, or one whose time was set, is left alone.
 */
export function fitScenesToFixed(comp: Comp, o: SyncOpts = {}): Comp {
  if (!comp.layers.some(isFixedPic)) return comp;
  const once = (c: Comp): Comp => {
    const fixed = c.layers.filter(isFixedPic);
    const L = readLayout(c);
    for (let si = 0; si < L.scenes.length; si++) {
      const s = L.scenes[si];
      if (!s.estimated || s.items.length || !s.layer || s.scene.kind === 'chapter') continue;
      const inside = fixed.filter((l) => l.start >= s.start - 1e-6 && l.start < s.start + s.dur - 1e-6);
      if (!inside.length) continue;
      const want = r3(Math.max(MIN_BLOCK, Math.max(...inside.map((l) => l.end)) - s.start));
      if (Math.abs(want - s.dur) < 1e-3) continue;
      // (resizing marks a scene as timed by the person: this one stays the script's, so it keeps following)
      const next = resizeScene(L, si, want);
      next.scenes = next.scenes.map((x, k) => (k === si ? { ...x, estimated: true } : x));
      return put(c, next, o);
    }
    return c;
  };
  let cur = comp;
  for (let i = 0; i < 100; i++) {
    const next = once(cur);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** every length that follows another: the compositions' pictures take their composition's duration (`all`: the project's compositions), then the scenes that follow those pictures */
export function settleFixed(comp: Comp, all: Comp[], o: SyncOpts = {}): Comp {
  return fitScenesToFixed(syncCompLengths(comp, all), o);
}


// ---- reset: the script's own times again ------------------------------------------------------------------------------------------

/** what a reset puts back: the lengths, where things start, or both */
export type ResetPart = 'dur' | 'start' | 'all';

const paceOfComp = (comp: Comp, o: SyncOpts): Pace => withTiming(o.pace ?? comp.storyboard?.pace ?? DEFAULT_PACE, o);
const wordsSeed = (p: Placed) => (p.item.kind === 'dialogue' || p.item.kind === 'lyric' ? formatWords(seedWords(p.item.text, p.dur)) : undefined);

/** a placed item with what the script says of it (its parentheticals, cue, speaker: the comp does not keep those) */
const scriptItem = (sc: { items: Item[] } | undefined, p: Placed): Item => {
  const it = sc?.items.find((i) => i.index === p.item.index && i.kind === p.item.kind);
  return it ? { ...it, text: p.item.text || it.text } : p.item;
};

/** the labels of a paragraph (they start inside it), by `L` */
const labelsIn = (L: Layout, si: number, a: Placed): Placed[] => L.scenes[si].items.filter((q) => q.item.kind === 'label' && actionOf(L, si, q) === a);

/** one paragraph's labels laid out again inside it: `dur` each at its reading time (no longer than the paragraph), `start` one after
 *  another from its start (in the script's order), else where they were in it (as a share of its length, when it changed) */
function relayLabels(L: Layout, si: number, a0: Placed, a1: Placed, labels: Placed[], part: ResetPart, pace: Pace) {
  const k = a0.dur > E ? a1.dur / a0.dur : 1;
  const end = a1.start + a1.dur;
  let t = a1.start;
  for (const q0 of [...labels].sort((x, y) => x.item.index - y.item.index)) {
    const q = L.scenes[si].items.find((x) => x.layer === q0.layer);
    if (!q) continue;
    q.dur = part === 'start' ? r3(q0.dur * k) : estimateItem(q.item, pace);
    q.start = part === 'dur' ? r3(a1.start + (q0.start - a0.start) * k) : r3(t);
    q.dur = r3(Math.max(MIN_CLIP, Math.min(q.dur, end - q.start)));
    if (q.start > end - MIN_CLIP) q.start = r3(Math.max(a1.start, end - MIN_CLIP));
    t = q.start + q.dur;
    q.estimated = false;
  }
}

/** where a paragraph (or a label) starts by the script: where the spoken line before it ends (the scene's start when none is before it) */
function scriptStart(s: Layout['scenes'][number], p: Placed): number {
  let best: Placed | undefined;
  for (const q of s.items) if (!isOverlay(q.item.kind) && q.item.index < p.item.index && (!best || q.item.index > best.item.index)) best = q;
  return best ? r3(best.start + best.dur) : s.start;
}

/** a scene's contents back to the script's times: `dur` every line at the pace (its words spread again), every paragraph and label at
 *  its reading time (the pauses between the lines as they were, when the ripple is on); `start` everything one after another as the
 *  script has it, with the usual pauses (a paragraph or a label where the line before it ends); `all` both. A scene laid out again
 *  ends where its last line does. Its pictures are scaled with it. */
function resetScene(L0: Layout, si: number, sc: { items: Item[] } | undefined, part: ResetPart, pace: Pace, ripple: Ripple): Layout {
  const L = copyL(L0);
  const s = L.scenes[si];
  const was = { start: s.start, dur: s.dur };
  const tight = Math.abs(s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start) - (s.start + s.dur)) < 2e-3;
  const items = s.items.map((p) => ({ p, it: scriptItem(sc, p) }));
  if (part !== 'start') {
    // the lengths: spoken lines in time order keep the pause before them (ripple on), the paragraphs and labels keep their start
    const spoken = items.filter((x) => !isOverlay(x.p.item.kind)).sort((a, b) => a.p.start - b.p.start);
    let prevEnd0 = s.start, prevEnd1 = s.start;
    for (const { p, it } of spoken) {
      const gap = p.start - prevEnd0;
      prevEnd0 = p.start + p.dur;
      if (ripple.on) p.start = r3(prevEnd1 + gap);
      p.dur = estimateItem(it, pace);
      prevEnd1 = p.start + p.dur;
    }
    for (const { p, it } of items) if (isOverlay(p.item.kind)) p.dur = estimateItem(it, pace);
  }
  if (part !== 'dur') {
    // where things start: one after another in the script's order
    let c = 0, over = 0;
    let prev: Item | undefined;
    for (const { p, it } of [...items].sort((a, b) => a.p.item.index - b.p.item.index)) {
      if (isOverlay(p.item.kind)) { p.start = r3(s.start + c); over = Math.max(over, c + p.dur); continue; }
      c += gapBetween(prev, it, pace.timing);
      p.start = r3(s.start + c);
      c += p.dur;
      prev = it;
    }
    s.dur = r3(items.length ? Math.max(MIN_BLOCK, c, over) : (pace.timing ?? DEFAULT_TIMING).emptyScene);
  } else if (tight) s.dur = r3(Math.max(MIN_BLOCK, s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start) - s.start));
  for (const { p } of items) {
    if (part !== 'start') p.estimated = !isOverlay(p.item.kind);
    const w = wordsSeed(p);
    if (w !== undefined) p.words = w;
  }
  if (part === 'all') s.estimated = true;
  // the scene holds what is in it; what follows it moves with its end
  const end = s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start);
  if (end > s.start + s.dur) s.dur = r3(end - s.start);
  const by = r3(s.dur - was.dur);
  if (by) for (let k = si + 1; k < L.scenes.length; k++) {
    L.scenes[k].start = r3(L.scenes[k].start + by);
    for (const p of L.scenes[k].items) p.start = r3(p.start + by);
  }
  L.total = r3(L.total + by);
  return L;
}

/**
 * Reset: clips back to the script's own times (the estimate at the pace), and what is inside them with them.
 * - a scene: its lines, paragraphs, labels and words (see `resetScene`); its pictures are scaled with it when its length changes;
 * - an action paragraph: its length (the time it takes to read) and / or its start (where the line before it ends in the script), and
 *   its labels laid out again inside it;
 * - a line of dialogue: its length (its words at the pace) and / or its start (after the line before it, with the usual pause), and its
 *   words spread again.
 * `ids` may mix them; the scenes go first. Locked clips stay.
 */
export function resetTimes(comp: Comp, nodes: ScriptNode[], ids: string[], part: ResetPart, ripple: Ripple, o: SyncOpts = {}): Comp {
  const pace = paceOfComp(comp, o);
  const scenes = new Map(extract(nodes).map((x) => [x.node, x]));
  const lock = lockedIds(comp);
  const kinds = (id: string) => comp.layers.find((l) => l.id === id);
  const order = ids.filter((id) => !lock.has(id) && kinds(id)).sort((a, b) => (kinds(a)!.script?.line === -1 ? 0 : 1) - (kinds(b)!.script?.line === -1 ? 0 : 1));
  let cur = comp;
  for (const id of order) {
    const l = cur.layers.find((x) => x.id === id);
    if (!l?.script) continue;
    const L = readLayout(cur);
    if (l.script.line === -1) {
      const si = findScene(L, l.script.node);
      if (si < 0) continue;
      const next = resetScene(L, si, scenes.get(l.script.node), part, pace, ripple);
      cur = put(cur, next, { ...o, scale: new Set([l.script.node]) }, false);
      continue;
    }
    const a = find(L, id);
    if (!a) continue;
    const s = L.scenes[a.si], p = s.items[a.ii];
    const it = scriptItem(scenes.get(s.scene.node), p);
    if (p.item.kind === 'action') {
      const labels = labelsIn(L, a.si, p);
      const next = copyL(L);
      const q = next.scenes[a.si].items[a.ii];
      if (part !== 'start') q.dur = estimateItem(it, pace);
      if (part !== 'dur') q.start = scriptStart(next.scenes[a.si], q);
      q.estimated = false;
      relayLabels(next, a.si, p, q, labels, part, pace);
      cur = put(cur, setItem(next, a.si, a.ii, q.start, q.dur), o, false);
      continue;
    }
    if (p.item.kind === 'label') {
      const next = copyL(L);
      const q = next.scenes[a.si].items[a.ii];
      if (part !== 'start') q.dur = estimateItem(it, pace);
      if (part !== 'dur') { const par = actionOf(L, a.si, p); q.start = par ? par.start : scriptStart(next.scenes[a.si], q); }
      cur = put(cur, setItem(next, a.si, a.ii, q.start, q.dur), o, false);
      continue;
    }
    // a spoken line
    let next = L;
    if (part !== 'dur') {
      let prev: Placed | undefined;
      for (const q of s.items) if (!isOverlay(q.item.kind) && q.item.index < p.item.index && (!prev || q.item.index > prev.item.index)) prev = q;
      const start = prev ? r3(prev.start + prev.dur + gapBetween(scriptItem(scenes.get(s.scene.node), prev), it, pace.timing)) : s.start;
      next = readLayout(moveItems(cur, [id], start - p.start, o, ripple));
    }
    const b = find(next, id);
    if (!b) continue;
    if (part !== 'start') next = resizeItem(next, b.si, b.ii, estimateItem(it, pace), ripple);
    const q0 = next.scenes[b.si].items[b.ii];
    // (setItem marks a time the person's: the estimate flag goes on after it)
    const g = setItem(next, b.si, b.ii, q0.start, q0.dur);
    const q = g.scenes[b.si].items[b.ii];
    q.estimated = part !== 'start';
    q.words = formatWords(seedWords(q.item.text, q.dur));
    cur = put(cur, g, o);
  }
  return cur;
}

// ---- pictures that run past their scene -------------------------------------------------------------------------------------------

/** a scene whose picture runs on past its end (a picture moved or stretched with Alt, a composition longer than what is left of the
 *  scene) is made long enough to hold it: what follows moves on. The picture keeps its place. */
export function holdPictures(comp: Comp, o: SyncOpts = {}): Comp {
  let cur = comp;
  for (let i = 0; i < 50; i++) {
    const scenes = sceneClipsOf(cur);
    if (!scenes.length) return cur;
    const over = new Map<string, number>();
    for (const l of cur.layers) {
      if (!isPicture(l)) continue;
      const s = sceneAt(scenes, l.start);
      if (s?.script && !s.locked && l.end > s.end + 1e-3) over.set(s.script.node, Math.max(over.get(s.script.node) ?? 0, l.end));
    }
    // the earliest first: making it longer moves the ones after it
    const first = scenes.find((s) => over.has(s.script!.node));
    if (!first) return cur;
    const want = { node: first.script!.node, end: over.get(first.script!.node)! };
    const L = readLayout(cur);
    const si = findScene(L, want.node);
    if (si < 0) return cur;
    const next = resizeScene(L, si, want.end - L.scenes[si].start);
    if (next === L) return cur;
    cur = put(cur, next, o);
  }
  return cur;
}
