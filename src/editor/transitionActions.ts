// Transition editing: add (last used type + settings), change, remove, roll the cut; converting self-sequencing layers
// (background fade) into clips with transitions.
import { onFrame } from '../core/frames';
import type { Draft } from 'immer';
import { isRemapped } from '../core/remap';
import { rippleClamp, rippleSet, trimLimits, type Container } from '../core/timeline';
import { bgFadeToClips, JOIN, knownTrans, nextClip, prevClip, transDefaults, transParams, TRANSITIONS } from '../core/transitions';
import type { Layer, Prim, Transition, TransitionType } from '../core/types';
import { bgRefs } from '../gen/bgfade';
import { reverseKeyed, rigIdOf, saveRig, type MorphPair } from '../gen/morph';
import { store } from './store';
import { getSetting } from './settingsStore';
import { cur, editCur, shiftClipKeys, shiftClips } from './tracks';

// ---- the last used transition (new ones start from it) ------------------------------------------------------------

const LAST = 'mv.trans.last';
const PER_TYPE = (t: TransitionType) => `mv.trans.p.${t}`;
const read = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

/**
 * what a new transition looks like: the last one used, or a cross fade (Settings → Stages → Edit: which, and its
 * length each side)
 */
export function lastTransition(type?: TransitionType): Transition {
  const keep = getSetting('edit.transition') === 'last', secs = getSetting('edit.transitionSecs');
  const last = keep ? read<Transition>(LAST) : null;
  const t: TransitionType = type && knownTrans(type) ? type : last && knownTrans(last.type) ? last.type : 'crossfade';
  if (last && last.type === t) return { type: t, a: last.a, b: last.b, params: { ...transDefaults(t), ...(last.params ?? {}) } };
  // another type than the last one: that type's own last settings, the last duration
  const own = keep ? read<Transition>(PER_TYPE(t)) : null;
  const sides = t in TRANSITIONS ? TRANSITIONS[t as keyof typeof TRANSITIONS].sides : undefined;
  // (a type with a length of its own keeps that one; the others take the last duration used)
  const a = sides !== undefined ? own?.a ?? sides : last?.a ?? own?.a ?? secs, b = sides !== undefined ? own?.b ?? sides : last?.b ?? own?.b ?? secs;
  return { type: t, a, b, params: { ...transDefaults(t), ...(own?.params ?? {}) } };
}

function remember(tr: Transition) {
  const v = { type: tr.type, a: tr.a, b: tr.b, params: transParams(tr) };
  write(LAST, v);
  write(PER_TYPE(tr.type), v);
}

const findIn = (d: Draft<Container>, id: string) => d.layers.find((l) => l.id === id) as Layer | undefined;

/** room for each side of a transition into `to`: what's left of each clip after its other transition */
export function transRoom(layers: Layer[], to: Layer): { a: number; b: number } {
  const from = prevClip(layers, to);
  if (!from) return { a: 0, b: 0 };
  const fromIn = from.trans && prevClip(layers, from) ? from.trans.b : 0;
  const nx = nextClip(layers, to);
  const toOut = nx?.trans ? nx.trans.a : 0;
  return { a: Math.max(0, to.start - from.start - fromIn), b: Math.max(0, (nx ? nx.start : to.end) - to.start - toOut) };
}

const r3 = (x: number) => +x.toFixed(3);

/** add a transition into clip `id` (from the clip before it on its track) */
export function addTransition(id: string, type?: TransitionType) {
  const layers = cur().layers;
  const to = layers.find((l) => l.id === id);
  if (!to || !prevClip(layers, to)) return;
  const tr = lastTransition(type ?? to.trans?.type);
  const room = transRoom(layers, to);
  tr.a = r3(Math.min(tr.a, room.a));
  tr.b = r3(Math.min(tr.b, room.b));
  editCur((d) => { const l = findIn(d, id); if (l) l.trans = tr; });
  remember(tr);
  store.set({ sel: { trans: id } });
}

export function removeTransition(id: string) {
  editCur((d) => { const l = findIn(d, id); if (l) delete l.trans; });
}

/** change a transition (and remember it as the last used) */
export function editTransition(id: string, fn: (t: Transition) => void, merge?: string) {
  let out: Transition | null = null;
  editCur((d) => {
    const l = findIn(d, id);
    if (!l?.trans) return;
    fn(l.trans);
    l.trans.a = r3(Math.max(0, l.trans.a));
    l.trans.b = r3(Math.max(0, l.trans.b));
    out = JSON.parse(JSON.stringify(l.trans));
  }, merge);
  if (out) remember(out);
}

export function setTransType(id: string, type: TransitionType) {
  const own = read<Transition>(PER_TYPE(type));
  const sides = type in TRANSITIONS ? TRANSITIONS[type as keyof typeof TRANSITIONS].sides : undefined;
  const room = sides !== undefined ? transRoom(cur().layers, cur().layers.find((l) => l.id === id)!) : null;
  editTransition(id, (t) => {
    if (t.type === type) return;
    t.type = type;
    // a type with a length of its own (smooth cut: short) starts with it, or with the one last used for it
    if (room && sides !== undefined) { t.a = r3(Math.min(own?.a ?? sides, room.a)); t.b = r3(Math.min(own?.b ?? sides, room.b)); }
    t.params = { ...transDefaults(type), ...(own?.params ?? {}) } as Record<string, Prim>;
  });
}

/** is there a morph (other than the cuts touching `skip`) going from picture `a` to picture `b` with mesh `rig`? */
function otherMorph(rig: string, a: string, b: string, skip: Set<string>): boolean {
  const { project, media } = store.state;
  const src = (l: Layer) => (l.kind === 'image' ? media.find((m) => m.id === l.media)?.src : undefined);
  return [project, ...(project.comps ?? [])].some((c) => c.layers.some((to) => {
    const from = to.trans?.type === 'morph' ? prevClip(c.layers, to) : undefined;
    return !!from && !skip.has(to.id) && !skip.has(from.id) && src(from) === a && src(to) === b && rigIdOf(transParams(to.trans!), a, b) === rig;
  }));
}

/**
 * Swap the two pictures of the morph into clip `id` (P = the pair as it is now): the clips trade what they show — the
 * picture with its name, settings, masks, effects and keyframes — while their places on the timeline and the transitions stay.
 * The mesh is kept per picture, so points, mattes, holes, depth etc. go along; its keyframes over the morph are mirrored.
 */
export function flipMorph(id: string, P: MorphPair) {
  const layers = cur().layers;
  const to = layers.find((l) => l.id === id);
  const from = to && prevClip(layers, to);
  if (!to || !from) return;
  const [a, b] = [P.pics[0].src, P.pics[1].src];
  const keep = otherMorph(P.D.id, b, a, new Set([from.id, to.id]));
  if (reverseKeyed(P, keep)) void saveRig(P.D).catch((e) => alert(`The mirrored morph keyframes could not be saved: ${e}`));
  const content = (l: Layer, at: number) => {
    const c = JSON.parse(JSON.stringify({ name: l.name, media: l.media, color: l.color, blend: l.blend, params: l.params, masks: l.masks, effects: l.effects })) as Pick<Layer, 'name' | 'media' | 'color' | 'blend' | 'params' | 'masks' | 'effects'>;
    shiftClipKeys(c, at - l.start);
    return c;
  };
  const toFrom = content(to, from.start), toTo = content(from, to.start);
  editCur((d) => {
    const A = findIn(d, from.id), B = findIn(d, id);
    if (!A || !B) return;
    for (const [l, c] of [[A, toFrom], [B, toTo]] as const) {
      Object.assign(l, c);
      if (c.color === undefined) delete l.color;
      if (c.effects === undefined) delete l.effects;
    }
  });
  store.set({ keySel: [] });
}

/**
 * Roll the cut of the transition into `id` to time `cut`: the outgoing clip's end and the incoming clip's start move
 * together (footage / comps keep their picture in place: the in-point follows). Clamped so both clips keep their
 * transition sides.
 */
export function rollCut(id: string, cut: number, merge?: string) {
  const layers = cur().layers;
  const to = layers.find((l) => l.id === id);
  const from = to && prevClip(layers, to);
  if (!to || !from) return;
  const fromIn = from.trans && prevClip(layers, from) ? from.trans.b : 0;
  const nx = nextClip(layers, to);
  const toOut = nx?.trans ? nx.trans.a : 0;
  const a = to.trans?.a ?? 0, b = to.trans?.b ?? 0;
  // footage that stops with its source (no loop / hold) limits how far either side stretches
  const { project, media } = store.state;
  const lo = Math.max(from.start + fromIn + a + 0.05, trimLimits(to, project, media).minStart);
  const hi = Math.min((nx ? nx.start : to.end) - toOut - b - 0.05, to.start + trimLimits(from, project, media).maxEnd - from.end);
  if (hi < lo) return;
  const c = onFrame(Math.min(hi, Math.max(lo, cut)), store.state.project.fps);
  const d0 = c - to.start;
  if (Math.abs(d0) < 1e-4) return;
  editCur((d) => {
    const A = findIn(d, from.id), B = findIn(d, id);
    if (!A || !B) return;
    // butted clips stay butted; an overlap keeps its length
    A.end = r3(A.end + d0);
    B.start = c;
    if ((B.kind === 'video' || B.kind === 'comp') && !isRemapped(B)) {
      const sp = B.kind === 'video' && typeof B.params.speed === 'number' ? Math.max(0, B.params.speed) : 1;
      const off = typeof B.params.offset === 'number' ? B.params.offset : 0;
      B.params.offset = r3(Math.max(0, off + d0 * sp));
    }
  }, merge);
}

/**
 * Ripple the cut into `id`: the clip before it gets longer / shorter and the clip after (and everything starting after
 * it, on every track) shifts along by the same amount — nothing is trimmed on the right side.
 */
export function rippleCut(id: string, cut: number, merge?: string) {
  const layers = cur().layers;
  const to = layers.find((l) => l.id === id);
  const from = to && prevClip(layers, to);
  if (!to || !from) return;
  const fromIn = from.trans && prevClip(layers, from) ? from.trans.b : 0;
  const lo = from.start + fromIn + (to.trans?.a ?? 0) + 0.05;
  let d0 = onFrame(Math.max(lo, cut), store.state.project.fps) - to.start;
  d0 = Math.min(d0, trimLimits(from, store.state.project, store.state.media).maxEnd - from.end);
  const after = rippleSet(cur(), to.start, new Set([from.id]), true);
  d0 = rippleClamp(cur(), after, d0, new Set([from.id])) || Math.max(0, d0);
  if (Math.abs(d0) < 1e-4) return;
  editCur((d) => {
    const A = findIn(d, from.id);
    if (!A) return;
    A.end = r3(A.end + d0);
    shiftClips(d, after, d0);
  }, merge);
}

/** the clip right after an edge (the incoming one) for a click at time t on a track, when there is an edge near t */
export function edgeAt(layers: Layer[], track: string, t: number, tol: number): Layer | undefined {
  let best: Layer | undefined, bd = tol;
  for (const l of layers) {
    if (l.track !== track || !prevClip(layers, l)) continue;
    const dd = Math.abs(l.start - t);
    if (dd <= bd) { bd = dd; best = l; }
  }
  return best;
}

export const touches = (a: Layer, b: Layer) => a.end >= b.start - JOIN;

// ---- sequence layers → clips --------------------------------------------------------------------------------------

/** can this layer be turned into clips with transitions? */
export const canExplode = (l: Layer) => l.kind === 'gen' && l.gen === 'bgfade';

/** Replace a background-fade layer by image clips with cross fades (same track, same timing as the sequence played). */
export async function explodeSequence(id: string): Promise<number> {
  const l = cur().layers.find((x) => x.id === id);
  if (!l || !canExplode(l)) return 0;
  const media = store.state.media;
  const mediaFor = (r: string) => media.find((m) => m.src === r || m.id === r)?.id;
  const clips = bgFadeToClips(l, bgRefs(l.params), mediaFor);
  if (!clips.length) return 0;
  editCur((d) => {
    const i = d.layers.findIndex((x) => x.id === id);
    if (i < 0) return;
    d.layers.splice(i, 1, ...(clips as Draft<Layer>[]));
    d.groups?.forEach((g) => { if (g.layerIds.includes(id)) g.layerIds.splice(g.layerIds.indexOf(id), 1, ...clips.map((c) => c.id)); });
  });
  store.set({ sel: { layerId: clips[0].id } });
  return clips.length;
}
