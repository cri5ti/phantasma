// Transitions between clips on one track.
//
// A transition belongs to the cut between two clips of a track: it is stored on the incoming clip (`layer.trans`) and
// pairs it with the clip right before it on the same track, which must touch it (end at its start) or overlap it.
// Clips keep butting against each other: the outgoing clip plays on `a` seconds past the cut, the incoming one starts
// showing `b` seconds before it — the window [cut − a, cut + b] is where both are on screen.
//
// Each side is clamped to the clip it eats into: a clip with transitions at both ends shares its length between them
// (in proportion, when they'd overlap), so windows never overlap and a clip is in at most one transition at a time.
import { ease } from './params';
import type { Layer, ParamMap, Prim, Transition, TransitionType } from './types';
import type { ParamDef } from './params';

/** clips this close count as touching (s) */
export const JOIN = 0.05;
const EPS = 1e-6;

export interface TransDef {
  type: TransitionType;
  name: string;
  hint: string;
  params: ParamDef[];
  /** seconds on each side of the cut a new transition of this type starts with (else the last duration used) */
  sides?: number;
}

/** the built-in transitions (shader transitions come from their files: comp/transDefs.ts) */
export const TRANSITIONS: Record<'crossfade' | 'morph' | 'smoothcut', TransDef> = {
  crossfade: {
    type: 'crossfade',
    name: 'Cross fade',
    hint: 'the incoming clip fades in over the outgoing one',
    params: [
      { key: 'curve', type: 'select', default: 'linear', options: ['linear', 'smooth', 'easeIn', 'easeOut'], static: true, hint: 'how the opacity ramps' },
      { key: 'fadeOut', label: 'Fade out outgoing', type: 'bool', default: false, static: true, hint: 'also fade the outgoing clip out (for clips with transparency; opaque clips look the same either way)' },
    ],
  },
  smoothcut: {
    type: 'smoothcut',
    name: 'Smooth cut',
    hint: 'hides a jump cut in one continuous shot: the two pictures are moved into each other along their optical flow instead of fading. Best short (0.2–0.5 s) with the subject in a similar place on both sides',
    sides: 0.15,
    params: [
      { key: 'easing', type: 'select', default: 'easeInOut', options: ['linear', 'easeInOut', 'smooth'], static: true, hint: 'how the progress runs from one clip to the next' },
      { key: 'strength', label: 'Warp', type: 'number', default: 1, min: 0, max: 1, step: 0.01, static: true, hint: 'how much of the motion is followed: 1 = fully, 0 = a plain cross fade' },
      { key: 'smoothness', label: 'Smoothness', type: 'number', default: 0.5, min: 0, max: 1, step: 0.01, static: true, hint: 'higher: the picture moves more as one piece (steadier, follows less detail); lower: follows fine detail, may wobble' },
      { key: 'quality', type: 'select', default: 'normal', options: ['fast', 'normal', 'best'], static: true, hint: 'resolution and effort of the motion estimate' },
    ],
  },
  morph: {
    type: 'morph',
    name: 'Morph',
    hint: 'two pictures warp into each other along a mesh of points you place in both (morph editor); without points they cross-dissolve. Other clips cross fade',
    params: [
      { key: 'easing', type: 'select', default: 'easeInOut', options: ['linear', 'easeInOut', 'smooth'], static: true, hint: 'Ease in-out and Smooth start and end the morph at rest (Smooth = quintic, softest)' },
      { key: 'dissolve', label: 'Dissolve shaping', type: 'number', default: 1, min: 0, max: 1, step: 0.01, static: true, hint: '1 = the cross-dissolve eases in the middle of the morph, 0 = linear with the warp' },
      { key: 'faces', label: 'Face tools', type: 'bool', default: false, static: true, hint: 'face tracking in the morph editor: suggested points on the features, snapping to them, textures by what each picture sees (tracked once per picture, cached)' },
      { key: 'rig', label: 'Shared mesh', type: 'text', default: '', static: true, hint: 'empty: this morph has its own mesh and layers (one per pair of pictures). A name: every morph naming it shares one mesh (morph/<name>.json), so a picture keeps its points in all of them' },
    ],
  },
};

export const TRANSITION_TYPES = Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[];

export const isShaderTrans = (t: unknown): t is `shader:${string}` => typeof t === 'string' && t.startsWith('shader:');
const builtIn = (t: unknown): t is keyof typeof TRANSITIONS => typeof t === 'string' && Object.prototype.hasOwnProperty.call(TRANSITIONS, t);

/** the setting every shader transition has besides its own */
export const SHADER_EASING: ParamDef = { key: 'easing', type: 'select', default: 'easeInOut', options: ['linear', 'easeInOut', 'smooth', 'easeIn', 'easeOut'], static: true, hint: 'how the progress runs from one clip to the next' };

/** transitions that make their picture from the pictures of both clips (a composition has none of its own: it cross fades) */
export const readsPictures = (t: unknown): boolean => isShaderTrans(t) || t === 'smoothcut';

/** a type this version knows (a project from elsewhere may name others: they play as cuts, never crash) */
export const knownTrans = (t: unknown): t is TransitionType => builtIn(t) || isShaderTrans(t);

export function transDefaults(type: TransitionType): Record<string, Prim> {
  // (a shader's own params aren't listed: left unset they follow the file's defaults)
  const defs = isShaderTrans(type) ? [SHADER_EASING] : builtIn(type) ? TRANSITIONS[type].params : [];
  return Object.fromEntries(defs.map((d) => [d.key, d.default]));
}

/** a transition's settings with defaults filled in */
export const transParams = (tr: Transition): Record<string, Prim> => {
  const p: Record<string, Prim> = { ...transDefaults(tr.type), ...(tr.params ?? {}) };
  if (p.rig === 'main') p.rig = ''; // what every morph used to be given: each has its own now
  return p;
};

const smooth5 = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
/** shaped progress 0..1 (crossfade opacity curve / morph easing) */
export function shape(curve: unknown, x: number): number {
  x = Math.min(1, Math.max(0, x));
  if (curve === 'smooth') return smooth5(x);
  if (curve === 'easeIn' || curve === 'easeOut' || curve === 'easeInOut') return ease(curve, x);
  return x;
}

// ---- chains: who comes before / after whom on a track -----------------------------------------------------------

interface Links { prev?: Layer; next?: Layer }
const chainCache = new WeakMap<Layer[], Map<string, Links>>();

/**
 * For every clip: the clip right before it on its track (latest start before its own, touching or overlapping it) and
 * the one right after it (the clip that has it as `prev`).
 */
export function chains(layers: Layer[]): Map<string, Links> {
  const hit = chainCache.get(layers);
  if (hit) return hit;
  const out = new Map<string, Links>();
  const byTrack = new Map<string, Layer[]>();
  for (const l of layers) {
    out.set(l.id, {});
    const k = l.track ?? '';
    if (!byTrack.has(k)) byTrack.set(k, []);
    byTrack.get(k)!.push(l);
  }
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      const b = list[i];
      // the latest-starting earlier clip; it must reach the cut and not swallow the incoming clip
      let a: Layer | undefined;
      for (let j = i - 1; j >= 0; j--) if (list[j].start < b.start - EPS) { a = list[j]; break; }
      if (!a || a.end < b.start - JOIN || a.end > b.end + EPS) continue;
      out.get(b.id)!.prev = a;
      if (!out.get(a.id)!.next) out.get(a.id)!.next = b;
    }
  }
  chainCache.set(layers, out);
  return out;
}

export const prevClip = (layers: Layer[], l: Layer) => chains(layers).get(l.id)?.prev;
export const nextClip = (layers: Layer[], l: Layer) => chains(layers).get(l.id)?.next;

// ---- windows ------------------------------------------------------------------------------------------------------

export interface TransWindow {
  /** outgoing / incoming clip */
  from: Layer;
  to: Layer;
  tr: Transition;
  cut: number;
  /** effective seconds before / after the cut (clamped) */
  a: number;
  b: number;
  w0: number;
  w1: number;
}

/** share of a clip's raw transition sides that fits (1 = all of it) */
function fitScale(l: Layer, links: Map<string, Links>): number {
  const lk = links.get(l.id);
  const inB = lk?.prev && l.trans ? Math.max(0, l.trans.b) : 0;
  const nx = lk?.next;
  const outA = nx?.trans ? Math.max(0, nx.trans.a) : 0;
  // the outgoing side of a clip lives in [its start, the next clip's start]
  const len = (nx ? nx.start : l.end) - l.start;
  const need = inB + outA;
  return need > len && need > 0 ? Math.max(0, len) / need : 1;
}

const winCache = new WeakMap<Layer[], Map<string, TransWindow>>();
/** every working transition of a composition, by incoming clip id */
export function transWindows(layers: Layer[]): Map<string, TransWindow> {
  const hit = winCache.get(layers);
  if (hit) return hit;
  const links = chains(layers);
  const out = new Map<string, TransWindow>();
  for (const to of layers) {
    const tr = to.trans;
    const from = links.get(to.id)?.prev;
    if (!tr || !from || !knownTrans(tr.type)) continue;
    const cut = to.start;
    const a = Math.max(0, tr.a) * fitScale(from, links);
    const b = Math.max(0, tr.b) * fitScale(to, links);
    if (a + b < 1e-3) continue;
    out.set(to.id, { from, to, tr, cut, a, b, w0: cut - a, w1: cut + b });
  }
  winCache.set(layers, out);
  return out;
}

/** the transition into this clip / out of this clip, when it works */
export const transIn = (layers: Layer[], l: Layer) => transWindows(layers).get(l.id);
export function transOut(layers: Layer[], l: Layer): TransWindow | undefined {
  const nx = nextClip(layers, l);
  return nx ? transWindows(layers).get(nx.id) : undefined;
}

/** when a clip is on screen: its own span, widened by the transitions at its ends */
export function clipSpan(layers: Layer[], l: Layer): { start: number; end: number } {
  const i = transIn(layers, l), o = transOut(layers, l);
  return { start: i ? Math.min(l.start, i.w0) : l.start, end: o ? Math.max(l.end, o.w1) : l.end };
}

/** progress through a window at time t (0..1) */
export const winProgress = (w: TransWindow, t: number) => (w.w1 > w.w0 ? Math.min(1, Math.max(0, (t - w.w0) / (w.w1 - w.w0))) : 1);

// ---- converting a self-sequencing layer (background fade) into clips + transitions --------------------------------------------------

const rid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const r3 = (x: number) => +x.toFixed(3);

export interface SeqItem {
  /** clip params (generator params, or media params for footage) */
  params: ParamMap;
  name: string;
  /** for footage clips */
  media?: string;
}

/**
 * Lay a hold → transition → hold … cycle out as clips over [start, end]: item k is fully on for `hold` seconds, then
 * transitions into item k+1 for `trans` seconds. Cuts sit in the middle of each transition (half on each side).
 */
export function sequenceClips(base: Pick<Layer, 'track' | 'blend' | 'color' | 'effects'> & { kind: Layer['kind']; gen?: string }, items: SeqItem[], start: number, end: number, hold: number, transDur: number, tr: Omit<Transition, 'a' | 'b'>): Layer[] {
  const cyc = Math.max(0.05, hold + transDur);
  const out: Layer[] = [];
  let k = 0;
  let t0 = start;
  while (t0 < end - 1e-3 && k < 2000) {
    const cut = start + k * cyc + hold + transDur / 2;
    const t1 = Math.min(end, cut);
    const it = items[k % items.length];
    const l: Layer = {
      id: rid('l'), name: it.name, kind: base.kind, track: base.track, enabled: true, start: r3(t0), end: r3(t1),
      fadeIn: 0, fadeOut: 0, blend: base.blend, params: JSON.parse(JSON.stringify(it.params)), masks: [],
    };
    if (base.gen) l.gen = base.gen;
    if (it.media) l.media = it.media;
    if (base.color) l.color = base.color;
    if (base.effects) l.effects = JSON.parse(JSON.stringify(base.effects));
    if (k > 0) l.trans = { ...tr, params: tr.params ? { ...tr.params } : undefined, a: r3(transDur / 2), b: r3(transDur / 2) };
    out.push(l);
    t0 = t1;
    k++;
  }
  return out;
}

/**
 * A background-fade layer → one image clip per picture (media ids looked up by path), cross fades in between.
 * Brightness and the slow drift zoom become per-clip params / scale keys.
 */
export function bgFadeToClips(l: Layer, refs: string[], mediaFor: (ref: string) => string | undefined): Layer[] {
  const p = l.params;
  const hold = num(p.hold, 6), fade = num(p.fade, 8), zoom = num(p.zoom, 0.08), dim = num(p.dim, 1);
  const items: SeqItem[] = refs.map((r) => {
    const media = mediaFor(r);
    const name = r.split('/').pop()!.replace(/\.[^.]+$/, '');
    return { media, name, params: { fit: 'cover', ...(dim !== 1 ? { brightness: dim } : {}) } };
  });
  const clips = sequenceClips({ kind: 'image', track: l.track, blend: l.blend, color: l.color, effects: l.effects }, items, l.start, l.end, hold, fade,
    { type: 'crossfade', params: { curve: p.easing === 'linear' ? 'linear' : 'smooth' } });
  // the drift: each picture grows by `zoom` over one cycle, across the whole time it's on screen (fade in → fade out)
  const cyc = hold + fade;
  clips.forEach((c, k) => {
    if (zoom <= 0) return;
    // the first picture is already fully in at the start (as if it had faded in before)
    const born = k === 0 ? c.start - fade : c.start - (c.trans?.a ?? 0);
    const on0 = k === 0 ? c.start : born;
    const on1 = c.end + (clips[k + 1]?.trans?.b ?? 0);
    const s0 = 1 + (zoom * (on0 - born)) / cyc / 2, s1 = 1 + (zoom * (on1 - born)) / cyc / 2;
    c.params.scale = { $k: [{ t: r3(on0), v: +s0.toFixed(4), e: 'linear' }, { t: r3(on1), v: +s1.toFixed(4), e: 'linear' }] };
  });
  return clips.filter((c) => c.media);
}
