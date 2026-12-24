// What the vertical storyboard timeline does to the storyboard comp: move, trim, type a time, resize a scene, split,
// delete — each a pure function (comp in, comp out) over the layout the comp holds (core/storyboardComp.ts readLayout /
// writeLayout) and the ripple rules of core/storyboard.ts. Where the script has to change too (a line deleted or split,
// a line added) the function also returns a `TextAction`; `textEdits` turns that into edits of the script text. The comp is
// changed first, so when the text edit reaches the sync the clips already agree with the words and nothing else moves.
import {
  estimateItem, extract, isOverlay, MIN_BLOCK, push, removeItem, resizeItem, resizeScene, setItem, settleActions, weightOf, wordsOf, type Item, type Layout, type Ripple,
} from './storyboard';
import { readLayout, writeLayout, type SyncOpts } from './storyboardComp';
import { assemble, type ScriptNode, type TextEdit } from './script';
import { isPicture } from './storyboardPics';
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
const put = (comp: Comp, L: Layout, o: SyncOpts): Comp => writeLayout(comp, settleActions(L), o);

/** shift clips (dialogue lines, action blocks) by `dt` seconds, all by the same amount, each kept inside its scene.
 *  With the ripple on, a clip moved later may run on past its scene's end and onto the lines after it: they are pushed on
 *  by as much as it overlaps them (the scene grows, the scenes after it move). Moved earlier, nothing before it is pushed. */
export function moveItems(comp: Comp, ids: string[], dt: number, o: SyncOpts = {}, ripple: Ripple = { on: false }): Comp {
  const L = readLayout(comp);
  const lock = lockedIds(comp);
  const mine = ids.filter((id) => !lock.has(id));
  // action paragraphs and labels lie over the dialogue: moving them never pushes a line
  if (mine.length && mine.every((id) => { const a = find(L, id); return !!a && isOverlay(L.scenes[a.si].items[a.ii].item.kind); })) ripple = { on: false };
  let lo = -Infinity, hi = Infinity;
  const at = new Map<string, At>();
  for (const id of mine) {
    const a = find(L, id);
    if (!a) continue;
    at.set(id, a);
    const s = L.scenes[a.si], p = s.items[a.ii];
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

/** drag one edge of a clip to time `t`. The end follows the ripple mode (what comes after moves by the difference); the start just trims. */
export function trimItem(comp: Comp, id: string, edge: 'start' | 'end', t: number, ripple: Ripple, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const a = find(L, id);
  if (!a || lockedIds(comp).has(id)) return comp;
  const s = L.scenes[a.si], p = s.items[a.ii];
  if (isOverlay(p.item.kind)) ripple = { on: false };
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

/** a typed time for a clip: `start` moves it (duration kept), `dur` / `end` trim its end */
export function setItemTime(comp: Comp, id: string, to: { start?: number; dur?: number; end?: number }, ripple: Ripple, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const a = find(L, id);
  if (!a) return comp;
  const p = L.scenes[a.si].items[a.ii];
  let out = comp;
  if (to.start !== undefined) out = moveItems(out, [id], to.start - p.start, o);
  const q = find(readLayout(out), id);
  const cur = q ? readLayout(out).scenes[q.si].items[q.ii] : p;
  const end = to.end ?? (to.dur !== undefined ? cur.start + to.dur : undefined);
  if (end !== undefined) out = trimItem(out, id, 'end', end, ripple, o);
  return out;
}

/** a scene's length (its end): what follows moves along; `scale` (Shift) scales everything inside with it */
export function setSceneEnd(comp: Comp, node: string, end: number, scale = false, o: SyncOpts = {}): Comp {
  const L = readLayout(comp);
  const si = findScene(L, node);
  if (si < 0 || lockedIds(comp).has(L.scenes[si].layer ?? '')) return comp;
  const next = resizeScene(L, si, end - L.scenes[si].start, scale);
  return next === L ? comp : put(comp, next, o);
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
  next.scenes[si].items.push({ item, start, dur: estimateItem(item), estimated: false });
  const q = next.scenes[si].items.length - 1;
  return { comp: put(comp, setItem(next, si, q, start, estimateItem(item)), o), say: start !== t ? 'A paragraph stays inside its scene: it starts where the scene does' : undefined };
}

// ---- the ripple sweep: Alt + drag opens or closes a pause at a point of the timeline -----------------------------------------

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
    const key = isPicture(l) ? 'pic' : l.track ?? '';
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

/** Alt-drag: at `t0` everything later moves by `dt` seconds in every column (later = down): a pause is inserted (dt > 0) or taken out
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

/** a typed duration for a scene or chapter (the Time column: where it starts is calculated, how long it lasts is yours). A scene's
 *  end moves, and what follows with it. A chapter lasts as long as its scenes: its last scene's end moves. */
export function setDurationAt(comp: Comp, nodes: ScriptNode[], node: string, dur: number, o: SyncOpts = {}): { comp: Comp; say?: string } {
  const scenes = extract(nodes);
  const i = scenes.findIndex((s) => s.node === node);
  if (i < 0) return { comp };
  const d = Math.max(MIN_BLOCK, dur);
  if (scenes[i].kind === 'scene') {
    const c = clipAt(comp, node, -1);
    return c ? { comp: setSceneEnd(comp, node, c.start + d, false, o) } : { comp };
  }
  const level = scenes[i].level ?? 1;
  let end = scenes.length;
  for (let k = i + 1; k < scenes.length; k++) if (scenes[k].kind === 'chapter' && (scenes[k].level ?? 1) <= level) { end = k; break; }
  const inside = scenes.slice(i + 1, end).filter((s) => s.kind === 'scene' && clipAt(comp, s.node, -1));
  if (!inside.length) return { comp, say: 'A chapter lasts as long as the scenes under it: it has none yet' };
  const start = clipAt(comp, inside[0].node, -1)!.start;
  return { comp: setSceneEnd(comp, inside[inside.length - 1].node, start + d, false, o) };
}

/** a label (a centered line of the script, drawn mid-picture) from `start` to `end`: it goes after the line that starts last before
 *  `start` in the scene that holds that time. The script gets its line (a `TextAction`), the comp its clip. */
export function addLabel(comp: Comp, nodes: ScriptNode[], text: string, start: number, end: number, o: SyncOpts = {}): OpResult | null {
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
  return { comp: put(comp, grown, o), actions: [{ do: 'label', node: sc.node, after, text: clean }] };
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

