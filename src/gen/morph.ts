// Morph between two pictures (a Morph transition between two image clips): a mesh of points placed in both pictures;
// the pixels are pulled along it from one picture's shape to the other's and cross-dissolved. Nothing here knows about
// faces — face tracking only suggests points (morphFaces.ts). Optical flow (analysis.ts), once computed for the pair,
// moves the pixels inside each triangle.
//
// A mesh ("rig") lives in morph/<id>.json (user content, next to its layer files in morph/<id>/). Every pair of pictures
// has its own (layers, points, everything), the same one for both directions; transitions naming a mesh (param `rig`)
// share that one instead. Points are kept per picture (project path). See design/morph.md.
//  layers    bottom → top (per picture a depth `z` can reorder them; the order is interpolated through the morph).
//            Every layer has its own points + mesh, an optional outline (the mesh stays inside it; none = the whole
//            frame, anchored at the picture edges), holes (loops cut out of it: an eye, a mouth — what's behind shows
//            through), seams (forced edges), optionally its own pixels per picture
//            (painted / pasted / reconstructed; else the picture itself) and optionally mattes (gen/morphMask.ts:
//            an alpha map painted with keep / drop and rewritten by an AI refine, + hidden paint) — a matted layer's alpha is
//            its matte, not its outline.
//            Layer opacity, each hole's opacity (how much it cuts) and its feather (soft edge) can be keyframed over
//            the morph, per pair.
//            A layer may have a parent: its points are suggested through the parent's warp first (children follow).
//            A layer with no points and no matte in a pair is left out of that pair (the bottom layer always draws).
//  z-index   per picture every triangle has a level (default 0); higher levels are in front, across layers too (same
//            level: the layer order). The level is interpolated A → B, so a part can go behind another during the morph.
//            A triangle off level 0 keeps its edges in the mesh; a new point inside it splits it into pieces on its
//            level.
//  edges     outline, hole and seam edges may cross (something folding behind): the mesh is triangulated in whichever
//            shape has the fewest crossings; what still crosses there is joined at a vertex.
//  points    per picture a position + whether it was placed by hand there (1) or suggested (0)
//  texture   per pair, per triangle / edge / point: both pictures (A → B cross-dissolve, default) or one of them only (the
//            side of a face that turns away keeps its own pixels instead of fading into what's behind it)
//  inside    a triangle the pixels follow the optical flow (layer option, when computed), corrected so the corners land
//            exactly on the points; without flow a triangle is a plain affine warp.
// The two pictures may differ in size: positions are in each picture's own px.
import { cdt, crossingCount, planarize, type Crossing } from '../core/cdt';
import { tracked } from '../core/loading';
import { baseAt, ease, EASINGS, mirrorKeys } from '../core/params';
import type { Easing, Keyframe, ParamValue, Prim } from '../core/types';
import { assetKey, confAt, flowAt, flowOf, preloadFlows, type FlowGrid, type FlowGuide } from './analysis';
import { assetUrl, bump, bumpLoaded, imageFor, preloadImages } from './assets';
import { keyedPicture, type MorphKeys, type PicKey } from './keyedPicture';
import { copyMattes, fileUrl, layerMasked, layerTex, preloadMattes, putFile, readFile, type LayerTex } from './morphMask';

/** a mesh point: per picture its spot + placed by hand (1) / suggested (0); lm = follows a face landmark; auto = made by "mesh from matte" (replaced when it runs again) */
export interface RigPt { id: number; layer: string; at: Record<string, [number, number, number]>; lm?: number; auto?: 1 }
export interface RigLayer {
  id: string;
  name: string;
  /** pixels inside each triangle follow the optical flow (corrected to the corners) */
  flow: boolean;
  /** point ids, a closed loop: the layer's shape (fewer than 3 = the whole frame) */
  outline: number[];
  /** loops cut out of the layer */
  holes: RigHole[];
  /** the layer's opacity over the morph (0..1, default 1) */
  op: Keyed;
  /** forced mesh edges (point ids; -1 … -16 = the picture-edge anchors of a layer without an outline) */
  seams: [number, number][];
  /** seams the warp keeps straight (key: the two point ids, sorted "a,b"); vertical / horizontal also keep their two
   * points aligned in every picture */
  lines: Record<string, LineKind>;
  /** pictures (project paths) this layer has its own pixels for: morph/<rig>/<layer>/<key>.png */
  pix: string[];
  /** the parent layer (its warp suggests this layer's points first; hiding it hides this one) */
  parent?: string;
  /** per picture: depth rank (higher = in front); missing = the stack position */
  z: Record<string, number>;
  /** pictures with a mask (morph/<rig>/<layer>/<key>.mask.png: the layer's alpha + hidden paint) + each one's
   * revision (bumps per edit) */
  mask: string[];
  mrev: Record<string, number>;
  /** pictures with a refine result (<key>.cut.png: edge-cleaned colours + the alpha they were made for): a stamp
   * (cache key) */
  cut: Record<string, { t: number }>;
  /** how masks are refined: an AI cut (SAM 2 + matting), GrabCut, or only their edge matted; edge band (px) */
  refine: { method: RefineMethod; edge: number };
  /** use this layer's own optical flow (computed on its mattes), when there is one */
  lflow: boolean;
  /** leave the clips' green screen key off this layer (e.g. one with a pasted background of its own) */
  noKey?: boolean;
  /** the triangles put on a z-index level */
  faces: RigFace[];
}
/** a triangle on a z-index level: its three vertex ids (points, edge anchors, crossings) + the level per picture
 * (missing = 0) */
export interface RigFace { pts: number[]; z: Record<string, number> }
/** z-index levels run from −Z_MAX (furthest back) to +Z_MAX (front) */
export const Z_MAX = 5;
const clampZ = (v: number) => Math.max(-Z_MAX, Math.min(Z_MAX, Math.round(v)));
/** vertex ids below this: edge anchors are −1 … −16, vertices made where edges cross are ≤ CROSS */
export const CROSS = -100;
/** a loop cut out of a layer: point ids, closed (fewer than 3 = not cutting yet); op = how much it cuts (default 1:
 * all the way through, 0: filled); feather = the width of its soft edge, centred on the loop, in picture A px
 * (default 0: hard) */
export interface RigHole { pts: number[]; op: Keyed; feather: Keyed }
/** a value over a morph, per directed pair (animKey: "srcA>srcB"): a number, or keyframes whose t is the transition's
 * progress 0..1 */
export type Keyed = Record<string, ParamValue>;
/** a seam kept straight through the warp (no flow bending it), optionally also vertical / horizontal */
export type LineKind = 'straight' | 'vertical' | 'horizontal';
/** how a painted mask becomes the layer's matte: AI cut (SAM 2), GrabCut, the paint as the shape with a matted edge, the paint as it is */
export type RefineMethod = 'sam' | 'grabcut' | 'matte';
export interface Rig {
  next: number;
  layers: RigLayer[];
  pts: RigPt[];
  /** per pair ("srcA|srcB", sorted) → "<layer>:<key>" → the picture the triangle / edge / point takes its pixels from */
  tex: Record<string, Record<string, string>>;
}
/** a loaded mesh: `ver` bumps with every edit (caches key on it) */
export interface RigDoc { id: string; rig: Rig; ver: number }
/** a picture of a pair: `key` = its clip's green screen key */
export interface Pic { src: string; w: number; h: number; key?: PicKey }
/** a mesh applied to two pictures: side 0 = A (outgoing), 1 = B (incoming) */
export interface MorphPair { D: RigDoc; pics: [Pic, Pic] }
export type Side = 0 | 1;

const NAME = /^[\w-]+$/;
/** the mesh of a pair of pictures (project paths, either way round): their names + a hash of the two paths */
export function pairRigId(a: string, b: string): string {
  const [x, y] = [a, b].sort();
  let h = 0x811c9dc5;
  for (const c of `${x}\n${y}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  const short = (s: string) => (s.split('/').pop() ?? '').replace(/\.\w+$/, '').replace(/[^\w-]+/g, '_').slice(-24);
  return `${short(x)}--${short(y)}-${h.toString(36)}`;
}
/** the mesh a transition between pictures a and b uses: the one it names (param `rig`, shared by all that do), else the
 * pair's own */
export const rigIdOf = (tp: Record<string, unknown>, a: string, b: string) => { const s = String(tp.rig ?? '').trim(); return NAME.test(s) ? s : pairRigId(a, b); };
const r2 = (v: number) => +v.toFixed(2);
const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);

// ---- loading / saving -------------------------------------------------------------------------------------------------

const docs = new Map<string, RigDoc>();
const loading = new Map<string, Promise<RigDoc>>();

/** whatever the file holds → a usable rig (unknown / broken bits are dropped, never thrown on) */
function normalize(j: any): Rig {
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const R: Rig = { next: 1, layers: [], pts: [], tex: {} };
  if (!j || typeof j !== 'object') return R;
  const ids = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is number => typeof x === 'number') : []);
  const strs = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []);
  const nums = (o: unknown) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) as Record<string, number>;
  const keyed = (o: unknown): Keyed => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).flatMap(([k, v]: [string, any]): [string, ParamValue][] => {
    if (Number.isFinite(v)) return [[k, v as number]];
    const keys: Keyframe[] = (Array.isArray(v?.$k) ? v.$k : []).filter((q: any) => Number.isFinite(q?.t) && Number.isFinite(q.v))
      .map((q: any) => ({ t: q.t, v: q.v, ...(EASINGS.includes(q.e) ? { e: q.e as Easing } : {}) })).sort((x: Keyframe, y: Keyframe) => x.t - y.t);
    if (keys.length) return [[k, { $k: keys }]];
    return Number.isFinite(v?.v) ? [[k, v.v as number]] : [];
  }));
  for (const l of Array.isArray(j.layers) ? j.layers : []) {
    if (!l || typeof l.id !== 'string' || !NAME.test(l.id)) continue;
    R.layers.push({
      id: l.id, name: typeof l.name === 'string' ? l.name : l.id, flow: l.flow !== false, outline: ids(l.outline),
      holes: (Array.isArray(l.holes) ? l.holes : []).map((h: any) => ({ pts: ids(Array.isArray(h) ? h : h?.pts), op: keyed(h?.op), feather: keyed(h?.feather) })).filter((h: RigHole) => h.pts.length),
      op: keyed(l.op),
      seams: (Array.isArray(l.seams) ? l.seams : []).filter((s: unknown) => Array.isArray(s) && s.length === 2 && s.every((x) => typeof x === 'number')),
      pix: strs(l.pix),
      lines: Object.fromEntries(Object.entries(l.lines && typeof l.lines === 'object' ? l.lines : {}).filter(([k, v]) => /^-?\d+,-?\d+$/.test(k) && ['straight', 'vertical', 'horizontal'].includes(v as string))) as Record<string, LineKind>,
      ...(typeof l.parent === 'string' && NAME.test(l.parent) ? { parent: l.parent } : {}),
      z: nums(l.z), mask: strs(l.mask), mrev: nums(l.mrev),
      cut: Object.fromEntries(Object.entries(l.cut && typeof l.cut === 'object' ? l.cut : {}).filter(([, v]: [string, any]) => v && typeof v.t === 'number').map(([k, v]: [string, any]) => [k, { t: v.t }])),
      refine: {
        method: ['sam', 'grabcut', 'matte'].includes(l.refine?.method) ? l.refine.method : 'sam',
        edge: num(l.refine?.edge, 6),
      },
      lflow: l.lflow === true,
      ...(l.noKey === true ? { noKey: true } : {}),
      faces: (Array.isArray(l.faces) ? l.faces : []).flatMap((f: any): RigFace[] => {
        const pts = ids(f?.pts), z = Object.fromEntries(Object.entries(nums(f?.z)).map(([k, v]) => [k, clampZ(v)] as const).filter(([, v]) => v));
        return pts.length === 3 && Object.keys(z).length ? [{ pts, z }] : [];
      }),
    });
  }
  for (const p of Array.isArray(j.pts) ? j.pts : []) {
    if (!p || typeof p.id !== 'number' || typeof p.layer !== 'string' || !p.at || typeof p.at !== 'object') continue;
    const at: RigPt['at'] = {};
    for (const [k, v] of Object.entries(p.at)) if (Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === 'number')) at[k] = [v[0], v[1], v[2] === 0 ? 0 : 1];
    R.pts.push({ id: p.id, layer: p.layer, at, ...(typeof p.lm === 'number' ? { lm: p.lm } : {}), ...(p.auto === 1 ? { auto: 1 as const } : {}) });
  }
  R.next = Math.max(num(j.next, 1), ...R.pts.map((p) => p.id + 1));
  if (j.tex && typeof j.tex === 'object') for (const [k, t] of Object.entries(j.tex)) if (t && typeof t === 'object') R.tex[k] = Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  return R;
}

function loadDoc(id: string): Promise<RigDoc> {
  let p = loading.get(id);
  if (!p) {
    p = fetch(assetUrl(`morph/${id}.json`), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j) => {
        const D: RigDoc = { id, rig: normalize(j), ver: 0 };
        docs.set(id, D);
        bumpLoaded();
        return D;
      });
    tracked('morph meshes', p);
    loading.set(id, p);
  }
  return p;
}
/** a mesh by name (a new, empty one when there is no file yet); null while it loads */
export function rigDoc(id: string): RigDoc | null {
  const D = docs.get(id);
  if (!D) void loadDoc(id);
  return D ?? null;
}

export const newLayer = (id: string, name: string): RigLayer =>
  ({ id, name, flow: true, outline: [], holes: [], op: {}, seams: [], lines: {}, pix: [], z: {}, mask: [], mrev: {}, cut: {}, refine: { method: 'sam', edge: 6 }, lflow: false, faces: [] });
/** the rig with its bottom layer guaranteed */
export function rigOf(D: RigDoc): Rig {
  const R = D.rig;
  if (!R.layers.length) R.layers.push(newLayer('main', 'main'));
  return R;
}
/** an edit happened: meshes re-build, views redraw */
export function markChanged(D: RigDoc) { D.ver++; bump(); }

export async function saveRig(D: RigDoc) {
  const r = await fetch('/api/morph/rig', { method: 'PUT', body: JSON.stringify({ id: D.id, rig: D.rig }) });
  if (!r.ok) throw new Error(await r.text());
}

// ---- pairs ------------------------------------------------------------------------------------------------------------

const pairs = new Map<string, MorphPair>();
/** pairs kept (each combination of key settings makes one) */
const PAIRS = 200;
/** the mesh `rigId` applied to two pictures (project paths), each with its clip's key; null while the mesh or a picture loads */
export function morphPair(rigId: string, srcA: string, srcB: string, keys?: MorphKeys): MorphPair | null {
  const D = rigDoc(rigId), ia = imageFor(srcA), ib = imageFor(srcB);
  if (!D || !ia || !ib || !ia.naturalWidth || !ib.naturalWidth) return null;
  const k = `${rigId}|${srcA}|${srcB}|${keys?.[0]?.id ?? ''}|${keys?.[1]?.id ?? ''}`;
  const have = pairs.get(k);
  if (have && have.D === D && have.pics[0].w === ia.naturalWidth && have.pics[1].w === ib.naturalWidth) return have;
  const pic = (src: string, i: HTMLImageElement, key?: PicKey): Pic => ({ src, w: i.naturalWidth, h: i.naturalHeight, ...(key ? { key } : {}) });
  const P: MorphPair = { D, pics: [pic(srcA, ia, keys?.[0]), pic(srcB, ib, keys?.[1])] };
  pairs.set(k, P);
  while (pairs.size > PAIRS) pairs.delete(pairs.keys().next().value!);
  return P;
}
export const srcOf = (P: MorphPair, s: Side) => P.pics[s].src;
/**
 * What guides the flow of a layer (the bottom layer: the pair's flow): its points placed by hand in both pictures
 * (suggested ones come from the flow itself), + the picture-edge anchors when it covers the whole frame, triangulated
 * like its mesh. null = nothing placed (the flow runs unguided).
 */
export function flowGuide(P: MorphPair, L: RigLayer, tag?: string): FlowGuide | null {
  const R = rigOf(P.D), fa = P.pics[0].src, fb = P.pics[1].src;
  if (fa === fb) return null;
  const pa: number[] = [], pb: number[] = [];
  let n = 0;
  for (const p of R.pts) {
    const qa = p.at[fa], qb = p.at[fb];
    if (p.layer !== L.id || qa?.[2] !== 1 || qb?.[2] !== 1) continue;
    pa.push(qa[0], qa[1]); pb.push(qb[0], qb[1]); n++;
  }
  if (!n) return null;
  if (!outlined(P, L)) {
    const ba = borders(P.pics[0]), bb = borders(P.pics[1]), ma = pa.slice(), mb = pb.slice();
    for (let i = 0; i < ba.length / 2; i++) if (onAnchor(ma, mb, ba, bb, i) < 0) { pa.push(ba[i * 2], ba[i * 2 + 1]); pb.push(bb[i * 2], bb[i * 2 + 1]); }
  }
  if (pa.length < 6) return null;
  const F = fitBA(P), q = new DOMPoint(), mid: number[] = [];
  for (let i = 0; i < pa.length; i += 2) { q.x = pb[i]; q.y = pb[i + 1]; const r = F.transformPoint(q); mid.push(0.5 * (pa[i] + r.x), 0.5 * (pa[i + 1] + r.y)); }
  const tris = cdt(mid, []).tris.flat();
  if (!tris.length) return null;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const key = JSON.stringify([fa, fb, pa.map(r1), pb.map(r1), tris]);
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return { a: fa, b: fb, ...(tag ? { tag } : {}), pa: pa.map(r1), pb: pb.map(r1), tris, n, hash: h.toString(36) };
}
/** is a flow computed with guide hash `had` guided by the points as they are (computed for either direction)? */
export function guideCurrent(P: MorphPair, L: RigLayer, had: string | null | undefined, tag?: string): boolean {
  const g = flowGuide(P, L, tag);
  if (had === (g?.hash ?? null)) return true;
  return !!g && had === flowGuide({ D: P.D, pics: [P.pics[1], P.pics[0]] }, L, tag)?.hash;
}
/** the key of this morph's keyframes (directed: t = 0 is picture A) */
export const animKey = (P: MorphPair) => `${P.pics[0].src}>${P.pics[1].src}`;
/** a keyed value at progress x of the morph, kept within min..max (`def` when there is none) */
export function keyedAt(P: MorphPair, o: Keyed, x: number, def: number, min: number, max: number): number {
  const v = Number(baseAt(o[animKey(P)], x, def));
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;
}
export const opacityAt = (P: MorphPair, o: Keyed, x: number) => keyedAt(P, o, x, 1, 0, 1);
/** the widest feather (picture A px) */
export const FEATHER_MAX = 200;
export const featherAt = (P: MorphPair, h: RigHole, x: number) => keyedAt(P, h.feather, x, 0, 0, FEATHER_MAX);
/** replace a keyed value / its keys for this morph (undefined, or the plain default, drops it) */
export function setKeyed(P: MorphPair, o: Keyed, v: ParamValue | undefined, def: number) {
  if (v === undefined || v === def) delete o[animKey(P)]; else o[animKey(P)] = v;
  markChanged(P.D);
}
/**
 * The keyed values of morph A → B written as those of B → A, played backwards (keyframes mirrored in time; feathers
 * into the new picture A's px) — for swapping the two pictures of a transition. Everything else in a mesh is kept per
 * picture and needs nothing. A → B is left as it is, so undoing the swap finds it again. `keep`: B → A belongs to
 * another transition, don't write over what it has. Returns whether the mesh changed.
 */
export function reverseKeyed(P: MorphPair, keep = false): boolean {
  const [A, B] = P.pics, from = animKey(P), to = `${B.src}>${A.src}`;
  // picture B px per picture A px, as the two fits (fitBA either way round) see it; exactly inverse for the way back
  const px = Math.sqrt(Math.min(B.w / A.w, B.h / A.h) / Math.min(A.w / B.w, A.h / B.h));
  const scaled = (v: ParamValue, k: number): ParamValue => {
    const s = (x: Prim) => +(Number(x) * k).toFixed(6);
    return typeof v !== 'object' ? s(v) : { ...v, $k: mirrorKeys(v.$k ?? []).map((q) => ({ ...q, v: s(q.v) })) };
  };
  const todo = rigOf(P.D).layers.flatMap((L): [Keyed, number][] => [[L.op, 1], ...L.holes.flatMap((h): [Keyed, number][] => [[h.op, 1], [h.feather, px]])]);
  let changed = false;
  // all read before any write (a picture morphing into itself: A → B and B → A are the same key)
  for (const [o, next] of todo.map(([o, k]) => [o, o[from] === undefined ? undefined : scaled(o[from]!, k)] as const)) {
    if (keep && o[to] !== undefined) continue;
    if (JSON.stringify(o[to]) === JSON.stringify(next)) continue;
    if (next === undefined) delete o[to]; else o[to] = next;
    changed = true;
  }
  if (changed) markChanged(P.D);
  return changed;
}
/** a layer's own flow (computed on its mattes): the tag of its files */
export const layerFlowTag = (D: RigDoc, L: RigLayer) => `${D.id}.${L.id}`;
/** the optical flow out of side s (towards the other side), when computed: the layer's own (lflow) else the pair's */
export const flowFrom = (P: MorphPair, s: Side, L?: RigLayer): FlowGrid | null =>
  (L?.lflow ? flowOf(P.pics[0].src, P.pics[1].src, layerFlowTag(P.D, L))?.[s] : null) ?? flowOf(P.pics[0].src, P.pics[1].src)?.[s] ?? null;
export const hasFlow = (P: MorphPair) => !!flowOf(P.pics[0].src, P.pics[1].src);

/** B's frame placed into A's (uniform, centred): maps B px → A px */
export function fitBA(P: MorphPair): DOMMatrix {
  const [A, B] = P.pics;
  const s = Math.min(A.w / B.w, A.h / B.h);
  return new DOMMatrix().translate((A.w - B.w * s) / 2, (A.h - B.h * s) / 2).scale(s);
}
/** the same spot of the frame in the other picture (proportionally): the guess when nothing better is known */
const across = (P: MorphPair, s: Side, x: number, y: number): [number, number] => {
  const f = P.pics[s], o = P.pics[1 - s];
  return [(x * o.w) / f.w, (y * o.h) / f.h];
};

// ---- layers -----------------------------------------------------------------------------------------------------------

export const layerOf = (D: RigDoc, id: string) => rigOf(D).layers.find((l) => l.id === id) ?? rigOf(D).layers[0];
/** a layer whose outline holds at least 3 points placed in both pictures of the pair (else it covers the whole frame) */
export function outlined(P: MorphPair, L: RigLayer) {
  const [a, b] = [P.pics[0].src, P.pics[1].src], R = rigOf(P.D);
  let n = 0;
  for (const id of L.outline) { const p = R.pts.find((q) => q.id === id); if (p?.at[a] && p.at[b]) n++; }
  return n >= 3;
}
export function addLayer(D: RigDoc, name?: string, parent?: string): RigLayer {
  const R = rigOf(D);
  let k = R.layers.length;
  while (R.layers.some((l) => l.id === `l${k}`)) k++;
  const L = newLayer(`l${k}`, name ?? `layer ${k}`);
  if (parent && R.layers.some((l) => l.id === parent)) L.parent = parent;
  R.layers.push(L);
  markChanged(D);
  return L;
}
export function deleteLayer(D: RigDoc, id: string) {
  const R = rigOf(D);
  if (R.layers.length <= 1) return;
  const gone = R.layers.find((l) => l.id === id);
  for (const l of R.layers) if (l.parent === id) { if (gone?.parent) l.parent = gone.parent; else delete l.parent; }
  R.layers = R.layers.filter((l) => l.id !== id);
  R.pts = R.pts.filter((p) => p.layer !== id);
  for (const t of Object.values(R.tex)) for (const k of Object.keys(t)) if (k.startsWith(`${id}:`)) delete t[k];
  // its edited pixels stay in memory (undo brings the layer back with them); save skips layers that are gone
  markChanged(D);
}
/**
 * A copy of layer `id` right above it: its points (new ids), outline, holes, seams, lines, texture modes, depth, parent,
 * own pixels and mattes (every picture of the mesh, not only this pair). Its own flow isn't copied (computed per layer).
 * The saved layer files are copied first; `before` runs just before the rig changes (the undo checkpoint).
 */
export async function duplicateLayer(D: RigDoc, id: string, before: () => void): Promise<RigLayer | null> {
  const src = rigOf(D).layers.find((l) => l.id === id);
  if (!src) return null;
  // never a name used before: a deleted layer's files stay on disk until its undo is gone
  const nid = `l${Date.now().toString(36)}`;
  const finishPix = await copyPix(D, src, nid), finishMattes = await copyMattes(D, src, nid);
  const R = rigOf(D), at = R.layers.findIndex((l) => l.id === id);
  if (at < 0) return null;
  before();
  const from = R.layers[at];
  const L: RigLayer = { ...(JSON.parse(JSON.stringify(from)) as RigLayer), id: nid, name: `${from.name} copy`, lflow: false };
  // new point ids in the old ones' order (aligned lines: the lower id leads); the picture-edge anchors stay
  const ids = new Map<number, number>();
  const own = R.pts.filter((p) => p.layer === id);
  for (const p of [...own].sort((a, b) => a.id - b.id)) ids.set(p.id, R.next++);
  const m = (i: number) => ids.get(i) ?? i;
  const key = (k: string) => k.split(',').map((v) => m(Number(v))).sort((a, b) => a - b).join(',');
  R.pts.push(...own.map((p) => ({ ...(JSON.parse(JSON.stringify(p)) as RigPt), id: m(p.id), layer: nid })));
  L.outline = L.outline.map(m);
  L.holes = L.holes.map((h) => ({ ...h, pts: h.pts.map(m) }));
  L.seams = L.seams.map(([a, b]) => [m(a), m(b)]);
  L.lines = Object.fromEntries(Object.entries(L.lines).map(([k, v]) => [key(k), v]));
  // faces on a level follow their points; one with a vertex where edges cross takes that vertex's new id
  const crossed = new Map<number, number>();
  if (L.faces.some((f) => f.pts.some((i) => i <= CROSS))) {
    const loops = [from.outline, ...from.holes.map((h) => h.pts), ...from.faces.map((f) => f.pts)];
    const edges = [...loops.flatMap((l) => l.map((v, k) => [v, l[(k + 1) % l.length]])), ...from.seams];
    for (const a of edges) for (const b of edges) crossed.set(crossId(a, b), crossId(a.map(m), b.map(m)));
  }
  L.faces = L.faces.map((f) => ({ ...f, pts: f.pts.map((i) => crossed.get(i) ?? m(i)) }));
  for (const t of Object.values(R.tex))
    for (const [k, v] of Object.entries(t)) if (k.startsWith(`${id}:`)) t[`${nid}:${key(k.slice(id.length + 1))}`] = v;
  R.layers.splice(at + 1, 0, L);
  finishPix();
  finishMattes();
  markChanged(D);
  return L;
}
/** move a layer up (+1) / down (−1) in the stack */
export function moveLayer(D: RigDoc, id: string, d: number) {
  const R = rigOf(D);
  const i = R.layers.findIndex((l) => l.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= R.layers.length) return;
  [R.layers[i], R.layers[j]] = [R.layers[j], R.layers[i]];
  markChanged(D);
}
export function setLayer(D: RigDoc, id: string, patch: Partial<Pick<RigLayer, 'name' | 'flow' | 'refine' | 'lflow' | 'noKey'>>) {
  Object.assign(layerOf(D, id), patch);
  markChanged(D);
}

// ---- hierarchy + depth ------------------------------------------------------------------------------------------------

/** the parent chain of a layer, nearest first (a broken / cyclic chain stops) */
export function ancestors(D: RigDoc, L: RigLayer): RigLayer[] {
  const R = rigOf(D), out: RigLayer[] = [];
  let p = L.parent;
  while (p) {
    const q = R.layers.find((l) => l.id === p);
    if (!q || q === L || out.includes(q)) break;
    out.push(q);
    p = q.parent;
  }
  return out;
}
/** every layer below L in the hierarchy (children, their children …) */
export const descendants = (D: RigDoc, L: RigLayer) => rigOf(D).layers.filter((l) => l !== L && ancestors(D, l).includes(L));
/** set / clear a layer's parent (refused when it would make a loop) */
export function setParent(D: RigDoc, id: string, parent: string | null): boolean {
  const L = layerOf(D, id), R = rigOf(D);
  if (!parent) { delete L.parent; markChanged(D); return true; }
  const P = R.layers.find((l) => l.id === parent);
  if (!P || P === L || ancestors(D, P).includes(L)) return false;
  L.parent = parent;
  markChanged(D);
  return true;
}
/** depth rank of a layer in a picture (higher = in front): its own, else its place in the stack */
export const depthOf = (D: RigDoc, L: RigLayer, src: string) => L.z[src] ?? rigOf(D).layers.indexOf(L);
/** the layers in drawing order (back → front) at morph amount e: each picture's depth, interpolated */
export function drawOrder(P: MorphPair, e: number): RigLayer[] {
  const R = rigOf(P.D), [a, b] = [P.pics[0].src, P.pics[1].src];
  const zs = new Map(R.layers.map((L, i) => [L, (1 - e) * depthOf(P.D, L, a) + e * depthOf(P.D, L, b) + i * 1e-4]));
  return [...R.layers].sort((x, y) => zs.get(x)! - zs.get(y)!);
}
/** move a layer one step to the front (+1) / back (−1) in one picture's order (writes every layer's rank there) */
export function moveDepth(D: RigDoc, id: string, src: string, d: number) {
  const R = rigOf(D);
  const order = [...R.layers].sort((x, y) => depthOf(D, x, src) - depthOf(D, y, src) || R.layers.indexOf(x) - R.layers.indexOf(y));
  const i = order.findIndex((l) => l.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  order.forEach((l, k) => { l.z[src] = k; });
  markChanged(D);
}
/** back to the stack order in a picture (or every picture) */
export function resetDepth(D: RigDoc, src?: string) {
  for (const l of rigOf(D).layers) { if (src) delete l.z[src]; else l.z = {}; }
  markChanged(D);
}

// ---- the mesh of a layer, for a pair ----------------------------------------------------------------------------------

/** fixed anchors along a picture's edges (layers without an outline): ids −1 … −16 */
function borders(p: Pic): number[] {
  const o: number[] = [], K = 4;
  for (let i = 0; i < K; i++) o.push((p.w * i) / K, 0, p.w, (p.h * i) / K, p.w - (p.w * i) / K, p.h, 0, p.h - (p.h * i) / K);
  return o;
}
/** which of the points (flat x, y per picture) sits right on anchor i in both pictures (-1: none): one snapped onto a
 * corner takes the anchor's place, two vertices on one spot would break the triangles */
function onAnchor(pa: number[], pb: number[], ba: number[], bb: number[], i: number): number {
  const at = (p: number[], b: number[], k: number) => Math.abs(p[k * 2] - b[i * 2]) < 0.5 && Math.abs(p[k * 2 + 1] - b[i * 2 + 1]) < 0.5;
  for (let k = 0; k < pa.length / 2; k++) if (at(pa, ba, k) && at(pb, bb, k)) return k;
  return -1;
}

export interface LayerMesh {
  /** vertex point ids (negative = picture-edge anchor) */
  ids: number[];
  /** vertex positions in picture A / B (each in its own px) */
  posA: Float32Array;
  posB: Float32Array;
  tris: Uint32Array;
  /** seams that made it in (vertex index pairs; not the outline's or a hole's edges); a seam crossed by another edge is
   * in as its pieces */
  seams: [number, number][];
  /** per entry of `seams`: the two point ids of the seam it is (a piece of) */
  seamIds: [number, number][];
  /** the outline loop (vertex indices), when the layer has one */
  outline: number[];
  /** the hole loops (vertex indices, in the layer's order); those of 3 or more are cut out of the triangles */
  holes: number[][];
  /** the triangles inside holes (not part of `tris`: only the drawing uses them, which then cuts the holes per pixel)
   * and their straight edges (bits as `fade`) */
  holeTris: Uint32Array;
  /** every triangle, `tris` then `holeTris`: what the editor shows and sets texture modes on (a hole that isn't fully
   * open shows what's in it) */
  all: Uint32Array;
  holeFade: Uint8Array;
  /** outline / hole edges that couldn't be forced into the mesh (points on top of each other) */
  broken: number;
  /** the z-index level per triangle of `all`, in picture A / B */
  fz: [Int8Array, Int8Array];
  /** per triangle of `all`: the stored face its level comes from (null: level 0), and every one that reaches into it */
  face: (RigFace | null)[];
  cover: RigFace[][];
  /** has points of its own in this pair (not only the edge anchors) */
  own: boolean;
  /** per triangle, bits 0 / 1 / 2: the edge opposite that corner keeps straight (the mesh's boundary, a straight line):
   * the flow fades out towards it */
  fade: Uint8Array;
  /** the straight lines that made it in: vertex indices + kind */
  lines: [number, number, LineKind][];
}
const meshes = new WeakMap<MorphPair, { ver: number; m: Map<string, LayerMesh> }>();

/** inside a loop (non-zero winding: a loop that overlaps itself is inside all over) */
function inPoly(P: ArrayLike<number>, loop: number[], x: number, y: number) {
  let wind = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = P[loop[i] * 2], yi = P[loop[i] * 2 + 1], xj = P[loop[j] * 2], yj = P[loop[j] * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) wind += yi > yj ? 1 : -1;
  }
  return wind !== 0;
}

/** a stored face's / triangle's ids in a fixed order */
const faceId = (pts: number[]) => [...pts].sort((x, y) => x - y).join(',');
/** the id of the vertex where edges a and b (point id pairs) cross */
function crossId(a: number[], b: number[]): number {
  let h = 0x811c9dc5;
  for (const ch of [a, b].map((e) => [...e].sort().join()).sort().join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return CROSS - (h % 1e9);
}
/** twice the signed area of triangle t (vertex indices) in shape P */
const area2 = (P: ArrayLike<number>, t: number[]) => (P[t[1] * 2] - P[t[0] * 2]) * (P[t[2] * 2 + 1] - P[t[0] * 2 + 1]) - (P[t[1] * 2 + 1] - P[t[0] * 2 + 1]) * (P[t[2] * 2] - P[t[0] * 2]);
function inTri(P: ArrayLike<number>, t: number[], x: number, y: number): boolean {
  const side = (i: number, j: number) => (P[j * 2] - P[i * 2]) * (y - P[i * 2 + 1]) - (P[j * 2 + 1] - P[i * 2 + 1]) * (x - P[i * 2]);
  const a = side(t[0], t[1]), b = side(t[1], t[2]), c = side(t[2], t[0]);
  return (a > 0 && b > 0 && c > 0) || (a < 0 && b < 0 && c < 0);
}

/** where a crossing sits in a picture's shape P: where its two edges cross there, else halfway between the spot on each */
function crossSpot(P: number[], cons: [number, number][], c: Crossing): [number, number] {
  const [a, b] = cons[c.i], [d, e] = cons[c.j];
  const rx = P[b * 2] - P[a * 2], ry = P[b * 2 + 1] - P[a * 2 + 1], qx = P[e * 2] - P[d * 2], qy = P[e * 2 + 1] - P[d * 2 + 1];
  const den = rx * qy - ry * qx;
  if (Math.abs(den) > 1e-9) {
    const wx = P[d * 2] - P[a * 2], wy = P[d * 2 + 1] - P[a * 2 + 1], t = (wx * qy - wy * qx) / den, s = (wx * ry - wy * rx) / den;
    if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return [P[a * 2] + rx * t, P[a * 2 + 1] + ry * t];
  }
  return [(P[a * 2] + rx * c.t + P[d * 2] + qx * c.s) / 2, (P[a * 2 + 1] + ry * c.t + P[d * 2 + 1] + qy * c.s) / 2];
}

/** a layer's mesh for the pair: its points placed in both pictures, triangulated (constrained Delaunay, halfway between
 * the two shapes unless edges cross or triangles turn inside out there) */
export function layerMesh(P: MorphPair, L: RigLayer): LayerMesh {
  let c = meshes.get(P);
  if (!c || c.ver !== P.D.ver) meshes.set(P, (c = { ver: P.D.ver, m: new Map() }));
  const hit = c.m.get(L.id);
  if (hit) return hit;
  const R = rigOf(P.D), fa = P.pics[0].src, fb = P.pics[1].src;
  const ids: number[] = [], pa: number[] = [], pb: number[] = [];
  const mine = R.pts.filter((p) => p.layer === L.id && p.at[fa] && p.at[fb]), own = mine.length > 0;
  /** anchors a point stands in for: anchor id → point id */
  const stand: [number, number][] = [];
  if (!outlined(P, L)) {
    // no outline: the whole frame (anchored at the picture edges)
    const ba = borders(P.pics[0]), bb = borders(P.pics[1]), ma = mine.flatMap((p) => p.at[fa].slice(0, 2)), mb = mine.flatMap((p) => p.at[fb].slice(0, 2));
    for (let i = 0; i < ba.length / 2; i++) {
      const k = onAnchor(ma, mb, ba, bb, i);
      if (k >= 0) stand.push([-1 - i, mine[k].id]);
      else { ids.push(-1 - i); pa.push(ba[i * 2], ba[i * 2 + 1]); pb.push(bb[i * 2], bb[i * 2 + 1]); }
    }
  }
  for (const p of mine) { ids.push(p.id); pa.push(p.at[fa][0], p.at[fa][1]); pb.push(p.at[fb][0], p.at[fb][1]); }
  const ix = new Map(ids.map((id, i) => [id, i]));
  for (const [anchor, id] of stand) ix.set(anchor, ix.get(id)!);
  const loop = (a: number[]) => a.map((id) => ix.get(id)).filter((i): i is number => i !== undefined);
  const outline = loop(L.outline), holes = L.holes.map((h) => loop(h.pts));
  // vertical / horizontal lines: their two points aligned (they're kept so when moved; this catches the rest — an
  // anchor leads, else the lower id)
  for (const [k, kind] of Object.entries(L.lines)) {
    if (kind === 'straight') continue;
    const [x, y] = k.split(',').map(Number), i = ix.get(x), j = ix.get(y);
    if (i === undefined || j === undefined) continue;
    const [lead, fol] = x < 0 || (y >= 0 && x < y) ? [i, j] : [j, i], c = kind === 'vertical' ? 0 : 1;
    pa[fol * 2 + c] = pa[lead * 2 + c]; pb[fol * 2 + c] = pb[lead * 2 + c];
  }
  // the forced edges: the loops', the seams, then those of the faces on a z-index level (so they stay triangles)
  const cons: [number, number][] = [];
  for (const l of [outline, ...holes]) if (l.length >= 3) l.forEach((v, k) => cons.push([v, l[(k + 1) % l.length]]));
  const nLoop = cons.length;
  for (const [x, y] of L.seams) { const i = ix.get(x), j = ix.get(y); if (i !== undefined && j !== undefined && i !== j) cons.push([i, j]); }
  const nUser = cons.length;
  const raised = L.faces.filter((f) => f.z[fa] || f.z[fb]);
  const forced = new Set(cons.map(([i, j]) => ek(i, j)));
  for (const f of raised) {
    const v = loop(f.pts);
    if (v.length === 3) v.forEach((i, k) => { const j = v[(k + 1) % 3]; if (!forced.has(ek(i, j))) { forced.add(ek(i, j)); cons.push([i, j]); } });
  }
  const F = fitBA(P), q = new DOMPoint();
  const inA: number[] = new Array(pb.length), mid: number[] = new Array(pa.length);
  for (let i = 0; i < pa.length; i += 2) {
    q.x = pb[i]; q.y = pb[i + 1];
    const r = F.transformPoint(q);
    inA[i] = r.x; inA[i + 1] = r.y;
    mid[i] = 0.5 * (pa[i] + r.x); mid[i + 1] = 0.5 * (pa[i + 1] + r.y);
  }
  /** the mesh as triangulated in one shape. Edges that cross there are joined: a vertex of their own at each crossing */
  const build = (shape: number[]) => {
    const cut = planarize(shape, cons);
    const ref = shape.concat(cut.added.flatMap((x) => [x.x, x.y]));
    const a = pa.concat(cut.added.flatMap((x) => crossSpot(pa, cons, x))), b = pb.concat(cut.added.flatMap((x) => crossSpot(pb, cons, x)));
    // the loops as they run through the crossings
    let at = 0;
    const through = (l: number[]) => { if (l.length < 3) return l; const o = l.flatMap((_, k) => cut.chains[at + k].slice(0, -1)); at += l.length; return o; };
    const o = through(outline), h = holes.map(through);
    const pieces: [number, number][] = [], from: number[] = [];
    cut.chains.forEach((chain, i) => { for (let k = 1; k < chain.length; k++) { pieces.push([chain[k - 1], chain[k]]); from.push(i); } });
    const T = ref.length >= 6 ? cdt(ref, pieces) : { tris: [], edges: [] };
    // inside the outline; the ones inside a hole apart
    const outer: number[][] = [], inner: number[][] = [];
    for (const t of T.tris) {
      const x = (ref[t[0] * 2] + ref[t[1] * 2] + ref[t[2] * 2]) / 3, y = (ref[t[0] * 2 + 1] + ref[t[1] * 2 + 1] + ref[t[2] * 2 + 1]) / 3;
      if (o.length >= 3 && !inPoly(ref, o, x, y)) continue;
      (h.some((l) => l.length >= 3 && inPoly(ref, l, x, y)) ? inner : outer).push(t);
    }
    const kept = [...outer, ...inner];
    // seams and faces on a level that aren't in the triangles (a point across an edge can put them outside the outline,
    // or inside the triangle), and triangles turned inside out in a picture
    const edges = new Set(kept.flatMap((t) => [ek(t[0], t[1]), ek(t[1], t[2]), ek(t[2], t[0])])), tris = new Set(kept.map(faceId));
    const lost = pieces.filter(([i, j], n) => from[n] >= nLoop && from[n] < nUser && !edges.has(ek(i, j))).length
      + raised.filter((f) => { const v = loop(f.pts); return v.length === 3 && !tris.has(faceId(v)); }).length;
    let turned = 0;
    for (const t of kept) turned += Number(area2(a, t) < -1) + Number(area2(b, t) < -1);
    return { cut, ref, a, b, outline: o, holes: h, pieces, from, T, outer, inner, score: [crossingCount(shape, cons), lost, turned] };
  };
  // halfway between the two shapes (B laid into A's frame), else A's, else B's: the one where the fewest edges cross,
  // then the fewest seams / faces on a level are lost, then the fewest triangles are inside out — what folds over in one
  // picture only is then simply an overlap there
  let best = build(mid);
  for (const shape of [pa, inA]) {
    if (!best.score.some((v) => v)) break;
    const t = build(shape), d = t.score.findIndex((v, i) => v !== best.score[i]);
    if (d >= 0 && t.score[d] < best.score[d]) best = t;
  }
  const { ref, pieces, from, T, outer, inner } = best;
  for (const x of best.cut.added) ids.push(crossId(cons[x.i].map((v) => ids[v]), cons[x.j].map((v) => ids[v])));
  const out: LayerMesh = { ids, posA: Float32Array.from(best.a), posB: Float32Array.from(best.b), tris: new Uint32Array(0), seams: [], seamIds: [], outline: best.outline, holes: best.holes, holeTris: new Uint32Array(0), all: new Uint32Array(0), holeFade: new Uint8Array(0), broken: 0, fz: [new Int8Array(0), new Int8Array(0)], face: [], cover: [], own, fade: new Uint8Array(0), lines: [] };
  if (ids.length >= 3) {
    const loops = [out.outline, ...out.holes].filter((l) => l.length >= 3);
    out.tris = Uint32Array.from(outer.flat());
    out.holeTris = Uint32Array.from(inner.flat());
    out.all = Uint32Array.from([...outer, ...inner].flat());
    const all3 = [...outer, ...inner];
    // each triangle's level: from the stored face it is, else from the smallest one it lies in (a face since split by a
    // new point, or re-cut)
    const at = new Map(ids.map((id, i) => [id, i]));
    const stored = raised.flatMap((f) => { const v = f.pts.map((id) => at.get(id)!); return v.every((i) => i !== undefined) ? [{ f, id: faceId(f.pts), v, area: Math.abs(area2(ref, v)) }] : []; });
    const found = all3.map((t) => {
      const id = faceId(t.map((i) => ids[i]));
      const x = (ref[t[0] * 2] + ref[t[1] * 2] + ref[t[2] * 2]) / 3, y = (ref[t[0] * 2 + 1] + ref[t[1] * 2 + 1] + ref[t[2] * 2 + 1]) / 3;
      const cover = stored.filter((s) => s.id === id || inTri(ref, s.v, x, y));
      return { cover, from: cover.find((s) => s.id === id) ?? [...cover].sort((s, u) => s.area - u.area)[0] };
    });
    out.cover = found.map((s) => s.cover.map((u) => u.f));
    out.face = found.map((s) => s.from?.f ?? null);
    out.fz = [fa, fb].map((src) => Int8Array.from(out.face, (f) => f?.z[src] ?? 0)) as [Int8Array, Int8Array];
    const edgesOf = (l: number[]) => l.map((v, k) => ek(v, l[(k + 1) % l.length]));
    const oe = new Set(loops.flatMap(edgesOf));
    const made = new Set(T.edges.map(([i, j]) => ek(i, j)));
    out.broken = [...oe].filter((e) => !made.has(e)).length;
    // the seams' pieces + the straight lines among them
    const straight = new Map<string, LineKind>();
    pieces.forEach(([i, j], n) => {
      if (from[n] < nLoop || from[n] >= nUser || !made.has(ek(i, j))) return;
      const [x, y] = cons[from[n]].map((v) => ids[v]), kind = L.lines[ek(x, y)];
      if (kind) { straight.set(ek(i, j), kind); out.lines.push([i, j, kind]); }
      if (!oe.has(ek(i, j))) { out.seams.push([i, j]); out.seamIds.push([x, y]); }
    });
    // where the flow fades out: the boundary (an edge of one triangle only), hole edges (from both sides), the straight
    // lines and where the z-index changes (both pictures' passes must meet exactly there)
    const levels = new Map<string, string>(), step = new Set<string>();
    all3.forEach((t, k) => {
      const lv = `${out.fz[0][k]},${out.fz[1][k]}`;
      for (const x of edgesOf(t)) { const had = levels.get(x); if (had === undefined) levels.set(x, lv); else if (had !== lv) step.add(x); }
    });
    const count = (T3: Uint32Array, cnt = new Map<string, number>()) => {
      for (let k = 0; k < T3.length; k += 3) for (let e = 0; e < 3; e++) { const x = ek(T3[k + e], T3[k + ((e + 1) % 3)]); cnt.set(x, (cnt.get(x) ?? 0) + 1); }
      return cnt;
    };
    const fades = (T3: Uint32Array, edge: (x: string) => boolean) => {
      const f = new Uint8Array(T3.length / 3);
      for (let k = 0; k < f.length; k++) {
        const [i0, i1, i2] = [T3[k * 3], T3[k * 3 + 1], T3[k * 3 + 2]];
        [ek(i1, i2), ek(i2, i0), ek(i0, i1)].forEach((x, v) => { if (edge(x) || straight.has(x) || step.has(x)) f[k] |= 1 << v; });
      }
      return f;
    };
    const near = count(out.tris), all = count(out.holeTris, count(out.tris)), he = new Set(out.holes.filter((l) => l.length >= 3).flatMap(edgesOf));
    out.fade = fades(out.tris, (x) => near.get(x) === 1);
    out.holeFade = fades(out.holeTris, (x) => all.get(x) === 1 || he.has(x));
  }
  c.m.set(L.id, out);
  return out;
}
/** does this layer take part in the pair? (the bottom layer always; others only with points of their own) */
export const layerDraws = (P: MorphPair, L: RigLayer) => L === rigOf(P.D).layers[0] || layerMesh(P, L).own || layerMasked(P, L) === true;

/** a triangle's key (its three point ids, sorted) */
const idsKey = (M: LayerMesh, ...v: number[]) => v.map((i) => M.ids[i]).sort((x, y) => x - y).join(',');
/** (k into `all`, so into `tris` too) */
export const triKey = (M: LayerMesh, k: number) => idsKey(M, M.all[k * 3], M.all[k * 3 + 1], M.all[k * 3 + 2]);
export const pairKey = (P: MorphPair) => [P.pics[0].src, P.pics[1].src].sort().join('|');

// ---- texture modes: where the pixels come from --------------------------------------------------------------------------
// A triangle key ("i,j,k" point ids, sorted) = a hard change; an edge ("i,j") or a point ("i") = a soft one, blended across
// the triangles around it (see layerGeom).

export const edgeKey = (M: LayerMesh, i: number, j: number) => [M.ids[i], M.ids[j]].sort((x, y) => x - y).join(',');
export const pointKey = (M: LayerMesh, i: number) => String(M.ids[i]);
/** every texture-mode entry of a layer for the pair: [key, mode] (1 = A only, 2 = B only) */
export function texEntries(P: MorphPair, L: RigLayer): [string, 1 | 2][] {
  const t = P.D.rig.tex[pairKey(P)];
  if (!t) return [];
  const out: [string, 1 | 2][] = [];
  for (const [k, f] of Object.entries(t)) if (k.startsWith(`${L.id}:`)) out.push([k.slice(L.id.length + 1), f === P.pics[0].src ? 1 : 2]);
  return out;
}
/** per mesh point, the soft texture pull: −1 (A only) … +1 (B only); an edge counts for both its ends */
export function vertexWeights(P: MorphPair, L: RigLayer, M: LayerMesh): Float32Array {
  const vw = new Float32Array(M.ids.length);
  const ix = new Map(M.ids.map((id, i) => [String(id), i]));
  for (const [k, m] of texEntries(P, L)) {
    const parts = k.split(',');
    if (parts.length > 2) continue;
    for (const id of parts) { const i = ix.get(id); if (i !== undefined) vw[i] += m === 1 ? -1 : 1; }
  }
  for (let i = 0; i < vw.length; i++) vw[i] = Math.max(-1, Math.min(1, vw[i]));
  return vw;
}
/** where a triangle / edge / point takes its pixels from: 0 = both (cross-dissolve), 1 = picture A only, 2 = B only */
export function texMode(P: MorphPair, L: RigLayer, key: string): 0 | 1 | 2 {
  const f = P.D.rig.tex[pairKey(P)]?.[`${L.id}:${key}`];
  return f === P.pics[0].src ? 1 : f === P.pics[1].src ? 2 : 0;
}
export function setTexMode(P: MorphPair, L: RigLayer, key: string, m: 0 | 1 | 2, quiet = false) {
  const R = rigOf(P.D), pk = pairKey(P);
  const t = (R.tex[pk] ??= {});
  const k = `${L.id}:${key}`;
  if (m === 0) delete t[k]; else t[k] = P.pics[m === 1 ? 0 : 1].src;
  if (!Object.keys(t).length) delete R.tex[pk];
  if (!quiet) markChanged(P.D);
}

/** the triangle of mesh positions Q containing (x, y) + its barycentric weights, or null. Where triangles overlap, `z`
 * (levels per triangle) picks the one in front; without it the first */
export function triAtPoint(M: LayerMesh, Q: Float32Array, x: number, y: number, T: Uint32Array = M.tris, z?: ArrayLike<number>): { k: number; l: [number, number, number] } | null {
  let best: { k: number; l: [number, number, number] } | null = null;
  for (let k = 0; k < T.length / 3; k++) {
    const i0 = T[k * 3], i1 = T[k * 3 + 1], i2 = T[k * 3 + 2];
    const ax = Q[i0 * 2], ay = Q[i0 * 2 + 1], bx = Q[i1 * 2], by = Q[i1 * 2 + 1], cx = Q[i2 * 2], cy = Q[i2 * 2 + 1];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, l3 = 1 - l1 - l2;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) {
      if (!z) return { k, l: [l1, l2, l3] };
      if (!best || z[k] >= z[best.k]) best = { k, l: [l1, l2, l3] };
    }
  }
  return best;
}

/** add triangles T of positions Q to the current path, all wound the same way: their union, folded ones included
 * (`keep`: which triangles, by index) */
export function trisPath(g: CanvasRenderingContext2D, Q: Float32Array, T: Uint32Array, keep?: (k: number) => boolean) {
  for (let k = 0; k < T.length / 3; k++) {
    if (keep && !keep(k)) continue;
    const a = T[k * 3];
    let b = T[k * 3 + 1], c = T[k * 3 + 2];
    if ((Q[b * 2] - Q[a * 2]) * (Q[c * 2 + 1] - Q[a * 2 + 1]) < (Q[b * 2 + 1] - Q[a * 2 + 1]) * (Q[c * 2] - Q[a * 2])) [b, c] = [c, b];
    g.moveTo(Q[a * 2], Q[a * 2 + 1]); g.lineTo(Q[b * 2], Q[b * 2 + 1]); g.lineTo(Q[c * 2], Q[c * 2 + 1]); g.closePath();
  }
}

// ---- z-index ------------------------------------------------------------------------------------------------------------

/** put triangles `ks` (indices into the mesh's `all`) of layer L on a z-index level in the pictures of `sides`; `level`
 * gets the one each is on there */
export function paintFaces(P: MorphPair, L: RigLayer, ks: number[], sides: Side[], level: (was: number) => number) {
  const M = layerMesh(P, L);
  const keys = Array.from({ length: M.all.length / 3 }, (_, k) => triKey(M, k)), inMesh = new Set(keys);
  /** the stored face that is exactly triangle k (made when there is none) */
  const own = (k: number) => {
    let f = L.faces.find((u) => faceId(u.pts) === keys[k]);
    if (!f) L.faces.push((f = { pts: [0, 1, 2].map((c) => M.ids[M.all[k * 3 + c]]), z: {} }));
    return f;
  };
  const was = ks.map((k) => sides.map((s) => M.fz[s][k]));
  // a stored face that isn't a triangle any more and reaches into one of these: its level moves onto the triangles that
  // have it from there, and it goes
  const old = new Set(ks.flatMap((k) => M.cover[k]).filter((f) => !inMesh.has(faceId(f.pts))));
  M.face.forEach((f, k) => { if (f && old.has(f)) { const to = own(k); for (const [src, v] of Object.entries(f.z)) to.z[src] ??= v; } });
  L.faces = L.faces.filter((f) => !old.has(f));
  ks.forEach((k, n) => {
    const f = own(k);
    sides.forEach((s, i) => { const v = clampZ(level(was[n][i])), src = srcOf(P, s); if (v) f.z[src] = v; else delete f.z[src]; });
  });
  L.faces = L.faces.filter((f) => Object.keys(f.z).length);
  markChanged(P.D);
}
/** the level of layer L's surface at a spot of side s (its front-most triangle there; 0 outside the mesh) */
export function surfaceZ(P: MorphPair, L: RigLayer, s: Side, x: number, y: number): number {
  const M = layerMesh(P, L), h = triAtPoint(M, s === 0 ? M.posA : M.posB, x, y, M.all, M.fz[s]);
  return h ? M.fz[s][h.k] : 0;
}

// ---- warping a spot from one picture to the other -----------------------------------------------------------------------

/** per vertex: what to add to the optical flow out of side `from` so the vertex lands on its point (edge anchors too) */
function corrections(M: LayerMesh, G: FlowGrid, from: Side): Float32Array {
  const Pf = from === 0 ? M.posA : M.posB, Q = from === 0 ? M.posB : M.posA;
  const r = new Float32Array(Pf.length);
  for (let i = 0; i < M.ids.length; i++) {
    const [dx, dy] = flowAt(G, Pf[i * 2], Pf[i * 2 + 1]);
    r[i * 2] = Q[i * 2] - Pf[i * 2] - dx; r[i * 2 + 1] = Q[i * 2 + 1] - Pf[i * 2 + 1] - dy;
  }
  return r;
}

/** how much of the flow applies at barycentric l of a triangle: its confidence, fading out towards its straight edges
 * (`f`: LayerMesh.fade bits) */
function flowWeight(f: number, l: ArrayLike<number>, conf: number): number {
  let w = conf;
  if (f) for (let v = 0; v < 3; v++) if (f & (1 << v)) { const t = Math.min(1, Math.max(0, l[v]) / 0.35); w = Math.min(w, t * t * (3 - 2 * t)); }
  return w;
}

/** a spot of side `from` through a layer's warp into the other picture; null = outside the mesh */
function mapThrough(P: MorphPair, L: RigLayer, M: LayerMesh, from: Side, x: number, y: number): [number, number] | null {
  const Pf = from === 0 ? M.posA : M.posB, Q = from === 0 ? M.posB : M.posA;
  const hit = triAtPoint(M, Pf, x, y, M.tris, M.fz[from]);
  if (!hit) return null;
  const T = M.tris, i = [T[hit.k * 3], T[hit.k * 3 + 1], T[hit.k * 3 + 2]], l = hit.l;
  const G = L.flow ? flowFrom(P, from, L) : null;
  const ax = l[0] * Q[i[0] * 2] + l[1] * Q[i[1] * 2] + l[2] * Q[i[2] * 2], ay = l[0] * Q[i[0] * 2 + 1] + l[1] * Q[i[1] * 2 + 1] + l[2] * Q[i[2] * 2 + 1];
  if (G) {
    // as the render does it: the flow corrected onto the corners, fading out towards straight edges
    const C = corrections(M, G, from);
    const [dx, dy] = flowAt(G, x, y), w = flowWeight(M.fade[hit.k] ?? 0, l, confAt(G, x, y));
    const fx = x + dx + l[0] * C[i[0] * 2] + l[1] * C[i[1] * 2] + l[2] * C[i[2] * 2], fy = y + dy + l[0] * C[i[0] * 2 + 1] + l[1] * C[i[1] * 2 + 1] + l[2] * C[i[2] * 2 + 1];
    return [ax + w * (fx - ax), ay + w * (fy - ay)];
  }
  return [ax, ay];
}

/**
 * Best guess for where a spot of side `s` sits in the other picture: the layer's own warp (its mesh + flow), else a
 * full-frame layer's, else the plain optical flow, else the same spot of the frame. A spot on the picture's edge stays
 * on that edge.
 */
export function suggestSpot(P: MorphPair, L: RigLayer, s: Side, x: number, y: number): [number, number] {
  const q = guessSpot(P, L, s, x, y), A = P.pics[s], B = P.pics[1 - s];
  if (x !== 0 && x !== A.w && y !== 0 && y !== A.h) return q;
  const pin = (v: number, max: number, guess: number, to: number) => (v === 0 ? 0 : v === max ? to : Math.max(0, Math.min(to, guess)));
  return [pin(x, A.w, q[0], B.w), pin(y, A.h, q[1], B.h)];
}
function guessSpot(P: MorphPair, L: RigLayer, s: Side, x: number, y: number): [number, number] {
  const up = ancestors(P.D, L);
  for (const K of [L, ...up, ...rigOf(P.D).layers.filter((k) => k !== L && !up.includes(k) && !outlined(P, k))]) {
    const M = layerMesh(P, K);
    if (M.tris.length && M.own) { const q = mapThrough(P, K, M, s, x, y); if (q) return q; }
  }
  const G = flowFrom(P, s);
  if (G) { const [dx, dy] = flowAt(G, x, y); return [x + dx, y + dy]; }
  return across(P, s, x, y);
}

// ---- points -----------------------------------------------------------------------------------------------------------

/** a new point of layer L at (x, y) in side s; the other picture gets the suggested spot (shown red until placed) */
export function addRigPt(P: MorphPair, L: RigLayer, s: Side, x: number, y: number): number {
  const R = rigOf(P.D);
  const [qx, qy] = suggestSpot(P, L, s, x, y);
  const id = R.next++;
  const at: RigPt['at'] = { [srcOf(P, s)]: [r2(x), r2(y), 1] };
  if (srcOf(P, 0) !== srcOf(P, 1)) at[srcOf(P, (1 - s) as Side)] = [r2(qx), r2(qy), 0];
  R.pts.push({ id, layer: L.id, at });
  markChanged(P.D);
  return id;
}
/** move point id in side s (placed by hand there, unless `placed` = false) */
export function moveRigPt(P: MorphPair, id: number, s: Side, p: [number, number], placed = true) {
  const q = rigOf(P.D).pts.find((c) => c.id === id);
  if (!q) return;
  const k = srcOf(P, s);
  q.at[k] = [r2(p[0]), r2(p[1]), placed ? 1 : (q.at[k]?.[2] ?? 0)];
  alignLines(P.D, id, k);
  markChanged(P.D);
}
/**
 * vertical / horizontal lines through point `id` in picture `src`: their other points take its x / y (and theirs pass
 * it on along a chain); returns whether anything moved
 */
export function alignLines(D: RigDoc, id: number, src: string): boolean {
  const R = rigOf(D), seen = new Set([id]), todo = [id];
  let moved = false;
  while (todo.length) {
    const a = todo.pop()!, pa = R.pts.find((p) => p.id === a);
    const L = pa && R.layers.find((l) => l.id === pa.layer), qa = pa?.at[src];
    if (!L || !qa) continue;
    for (const [k, kind] of Object.entries(L.lines)) {
      if (kind === 'straight') continue;
      const [x, y] = k.split(',').map(Number), b = x === a ? y : y === a ? x : null;
      if (b === null || seen.has(b)) continue;
      const pb = R.pts.find((p) => p.id === b), qb = pb?.at[src];
      if (!pb || !qb) continue;
      const c = kind === 'vertical' ? 0 : 1;
      if (qb[c] !== qa[c]) { qb[c] = qa[c]; moved = true; }
      seen.add(b);
      todo.push(b);
    }
  }
  return moved;
}
export function deleteRigPts(D: RigDoc, ids: number[]) {
  const R = rigOf(D), del = new Set(ids);
  R.pts = R.pts.filter((p) => !del.has(p.id));
  for (const L of R.layers) {
    L.outline = L.outline.filter((i) => !del.has(i));
    L.holes = L.holes.map((h) => ({ ...h, pts: h.pts.filter((i) => !del.has(i)) })).filter((h) => h.pts.length);
    L.seams = L.seams.filter(([x, y]) => !del.has(x) && !del.has(y));
    for (const k of Object.keys(L.lines)) if (k.split(',').some((v) => del.has(Number(v)))) delete L.lines[k];
    L.faces = L.faces.filter((f) => !f.pts.some((i) => del.has(i)));
  }
  markChanged(D);
}
/** points known in only one picture of the pair get a suggested spot in the other; returns how many */
export function ensureRig(P: MorphPair): number {
  const [a, b] = [srcOf(P, 0), srcOf(P, 1)];
  if (a === b) return 0;
  let n = 0;
  for (const p of rigOf(P.D).pts) {
    const L = layerOf(P.D, p.layer), qa = p.at[a], qb = p.at[b];
    // each placed point re-meshes before the next is suggested: later ones follow the earlier ones
    if (qa && !qb) { const q = suggestSpot(P, L, 0, qa[0], qa[1]); p.at[b] = [r2(q[0]), r2(q[1]), 0]; n++; markChanged(P.D); }
    if (qb && !qa) { const q = suggestSpot(P, L, 1, qb[0], qb[1]); p.at[a] = [r2(q[0]), r2(q[1]), 0]; n++; markChanged(P.D); }
  }
  return n;
}
/**
 * after moving points in side s: where they are still only suggested in the other picture, suggest again (from the mesh
 * without them, so they don't follow themselves)
 */
export function resuggest(P: MorphPair, ids: number[], s: Side) {
  const fs = srcOf(P, s), fo = srcOf(P, (1 - s) as Side), want = new Set(ids);
  if (fs === fo) return;
  const todo = rigOf(P.D).pts.filter((p) => want.has(p.id) && p.at[fs] && (!p.at[fo] || p.at[fo][2] === 0));
  if (!todo.length) return;
  for (const p of todo) delete p.at[fo];
  markChanged(P.D);
  for (const p of todo) { const q = p.at[fs]; const g = suggestSpot(P, layerOf(P.D, p.layer), s, q[0], q[1]); p.at[fo] = [r2(g[0]), r2(g[1]), 0]; }
  markChanged(P.D);
}
/**
 * after moving points of layer L in side s: its descendants' points that are only suggested in the other picture are
 * suggested again (they follow the parent's new warp; their own placed spots stay)
 */
export function followChildren(P: MorphPair, L: RigLayer, s: Side) {
  const kids = new Set(descendants(P.D, L).map((l) => l.id));
  if (!kids.size) return;
  const fo = srcOf(P, (1 - s) as Side);
  resuggest(P, rigOf(P.D).pts.filter((p) => kids.has(p.layer) && p.at[fo]?.[2] === 0).map((p) => p.id), s);
}
export function toggleRigSeam(D: RigDoc, L: RigLayer, x: number, y: number, on: boolean) {
  const k = ek(x, y);
  L.seams = L.seams.filter(([p, q]) => ek(p, q) !== k);
  if (on && x !== y) L.seams.push([x, y]);
  if (!on) delete L.lines[k];
  markChanged(D);
}
/** the straight-line kind of the seam between points x and y (null: a plain seam / none) */
export const lineOf = (L: RigLayer, x: number, y: number): LineKind | null => L.lines[ek(x, y)] ?? null;
/**
 * make the seam x–y a straight line (vertical / horizontal: its points aligned in every picture, x leading), or back to
 * a plain seam (null); the seam is made when missing
 */
export function setLine(D: RigDoc, L: RigLayer, x: number, y: number, kind: LineKind | null) {
  const k = ek(x, y);
  if (!L.seams.some(([p, q]) => ek(p, q) === k)) L.seams.push([x, y]);
  if (kind) L.lines[k] = kind; else delete L.lines[k];
  if (kind && kind !== 'straight' && x >= 0) for (const src of Object.keys(rigOf(D).pts.find((p) => p.id === x)?.at ?? {})) alignLines(D, x, src);
  markChanged(D);
}
export function setOutline(D: RigDoc, L: RigLayer, ids: number[]) {
  L.outline = ids;
  markChanged(D);
}
export function setHoles(D: RigDoc, L: RigLayer, holes: RigHole[]) {
  L.holes = holes.filter((h) => h.pts.length);
  markChanged(D);
}

// ---- layer pixels -------------------------------------------------------------------------------------------------------

interface Pix { cv: HTMLCanvasElement; ver: number; dirty: boolean }
const pixes = new WeakMap<RigDoc, Map<string, Pix>>();
/** pictures whose saved pixels were dropped (deleted on save) */
const dropped = new WeakMap<RigDoc, Set<string>>();
const pixMap = (D: RigDoc) => { let m = pixes.get(D); if (!m) pixes.set(D, (m = new Map())); return m; };
const pk = (layer: string, src: string) => `${layer}\n${src}`;
const pixFile = (src: string) => `${assetKey(src)}.png`;
export const pixRef = (D: RigDoc, layer: string, src: string) => `morph/${D.id}/${layer}/${pixFile(src)}`;
/** the saved layer pictures of a mesh for these pictures (render preloader) */
export const rigPixRefs = (D: RigDoc, srcs: Set<string>) => rigOf(D).layers.flatMap((L) => L.pix.filter((s) => srcs.has(s)).map((s) => pixRef(D, L.id, s)));

/** the green screen key layer L takes in side s (the clip's, unless the layer opts out) */
export const layerKey = (P: MorphPair, L: RigLayer, s: Side) => (L.noKey ? undefined : P.pics[s].key);

/** a layer's pixels for side s: its own (edited canvas / saved picture), else the picture itself (keyed: with the
 * screen's colour cast taken off — the key's matte is applied by the bake, gen/morphMask.ts); null while loading */
export function pixSource(P: MorphPair, L: RigLayer, s: Side): { src: HTMLCanvasElement | HTMLImageElement; ver: number; own: boolean } | null {
  const file = srcOf(P, s);
  const p = pixMap(P.D).get(pk(L.id, file));
  if (p) return { src: p.cv, ver: p.ver, own: true };
  if (L.pix.includes(file)) { const im = imageFor(pixRef(P.D, L.id, file)); return im ? { src: im, ver: 0, own: true } : null; }
  const key = layerKey(P, L, s);
  if (key) { const k = keyedPicture(file, key); return k ? { src: k.colour, ver: k.ver, own: false } : null; }
  const im = imageFor(file);
  return im ? { src: im, ver: 0, own: false } : null;
}
/** the editable canvas of a layer's pixels for side s (made from what it shows now); null while loading */
export function pixCanvas(P: MorphPair, L: RigLayer, s: Side): HTMLCanvasElement | null {
  const k = pk(L.id, srcOf(P, s)), m = pixMap(P.D);
  const have = m.get(k);
  if (have) return have.cv;
  const src = pixSource(P, L, s);
  if (!src) return null;
  const { w, h } = P.pics[s];
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d', { willReadFrequently: true })!.drawImage(src.src, 0, 0, w, h);
  m.set(k, { cv, ver: 1, dirty: false });
  return cv;
}
/** after drawing into pixCanvas: the layer now has its own pixels for side s */
export function pixChanged(P: MorphPair, L: RigLayer, s: Side) {
  const file = srcOf(P, s), p = pixMap(P.D).get(pk(L.id, file));
  if (!p) return;
  p.ver++; p.dirty = true;
  if (!L.pix.includes(file)) L.pix.push(file);
  dropped.get(P.D)?.delete(pk(L.id, file));
  bump(); // pixels only: the meshes stay as they are
}
/** back to the picture itself (no own pixels) */
export function dropPix(P: MorphPair, L: RigLayer, s: Side) {
  const file = srcOf(P, s), k = pk(L.id, file);
  pixMap(P.D).delete(k);
  if (L.pix.includes(file)) { L.pix = L.pix.filter((x) => x !== file); (dropped.get(P.D) ?? dropped.set(P.D, new Set()).get(P.D)!).add(k); }
  bump();
}
/** undo support: the pixels of a layer picture (null = none of its own) */
export function pixSnapshot(P: MorphPair, L: RigLayer, s: Side): ImageData | null {
  const { w, h } = P.pics[s];
  const p = pixMap(P.D).get(pk(L.id, srcOf(P, s)));
  if (p) return p.cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h);
  if (!L.pix.includes(srcOf(P, s))) return null;
  const cv = pixCanvas(P, L, s);
  return cv ? cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h) : null;
}
export function pixRestore(P: MorphPair, L: RigLayer, s: Side, d: ImageData | null) {
  if (!d) { dropPix(P, L, s); return; }
  const cv = pixCanvas(P, L, s) ?? (() => {
    const c = document.createElement('canvas');
    c.width = P.pics[s].w; c.height = P.pics[s].h;
    pixMap(P.D).set(pk(L.id, srcOf(P, s)), { cv: c, ver: 1, dirty: true });
    return c;
  })();
  cv.getContext('2d')!.putImageData(d, 0, 0);
  pixChanged(P, L, s);
}
/** write the edited layer pictures (and remove dropped ones) */
export async function savePix(D: RigDoc) {
  const m = pixMap(D);
  const live = new Set(rigOf(D).layers.map((l) => l.id));
  const url = (k: string) => { const [layer, src] = k.split('\n'); return fileUrl(D, layer, pixFile(src)); };
  for (const [k, p] of m) {
    if (!p.dirty || !live.has(k.split('\n')[0])) continue;
    const blob = await new Promise<Blob>((res, rej) => p.cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
    const r = await fetch(url(k), { method: 'PUT', body: blob });
    if (!r.ok) throw new Error(await r.text());
    p.dirty = false;
  }
  for (const k of dropped.get(D) ?? []) await fetch(url(k), { method: 'DELETE' });
  dropped.get(D)?.clear();
}
/** the own pixels of layer L for a new layer `to`: the saved ones copied now, the edited ones when the result is called */
async function copyPix(D: RigDoc, L: RigLayer, to: string): Promise<() => void> {
  const m = pixMap(D);
  for (const src of L.pix) {
    if (m.has(pk(L.id, src))) continue;
    await putFile(D, to, pixFile(src), await readFile(pixRef(D, L.id, src)));
  }
  return () => {
    for (const src of L.pix) {
      const p = m.get(pk(L.id, src));
      if (!p) continue;
      const cv = document.createElement('canvas');
      cv.width = p.cv.width; cv.height = p.cv.height;
      cv.getContext('2d', { willReadFrequently: true })!.drawImage(p.cv, 0, 0);
      m.set(pk(to, src), { cv, ver: 1, dirty: true });
    }
  };
}
export const pixDirty = (D: RigDoc) => [...pixMap(D).values()].some((p) => p.dirty) || !!dropped.get(D)?.size;

// ---- holes ------------------------------------------------------------------------------------------------------------

/** a hole as it is on a canvas: its polygon (x, y, x, y … canvas px), how much it removes, the width of its soft edge */
export interface Cut { pts: number[]; op: number; soft: number }
/**
 * Layer L's holes at progress x, with `at` placing a mesh vertex on the canvas and `scale` = canvas px per picture A px.
 * `full` = every hole at full opacity (the layer's shape, whatever the keys say).
 */
export function holeCuts(P: MorphPair, L: RigLayer, M: LayerMesh, x: number, at: (i: number) => [number, number], scale: number, full = false): Cut[] {
  return M.holes.flatMap((l, i) => {
    const op = l.length < 3 ? 0 : full ? 1 : opacityAt(P, L.holes[i].op, x);
    return op > 0 ? [{ pts: l.flatMap(at), op, soft: featherAt(P, L.holes[i], x) * scale }] : [];
  });
}
/** cut holes out of what's on a canvas (each leaves 1 − op of it inside; a soft edge is a Gaussian about the loop) */
export function cutHoles(g: CanvasRenderingContext2D, cuts: Cut[]) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  for (const c of cuts) {
    g.globalAlpha = c.op;
    // σ = a quarter of the width: the edge goes from all there to all gone over about `soft` px
    g.filter = c.soft > 0.5 ? `blur(${c.soft / 4}px)` : 'none';
    g.beginPath();
    for (let i = 0; i < c.pts.length; i += 2) if (i) g.lineTo(c.pts[i], c.pts[i + 1]); else g.moveTo(c.pts[i], c.pts[i + 1]);
    g.closePath();
    g.fill();
  }
  g.restore();
}

// ---- timing -------------------------------------------------------------------------------------------------------------

const smooth5 = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
/** a transition's progress x (0..1) → the warp amount e (eased) and the cross-dissolve d (shaped by `dissolve`) */
export function morphAmounts(x: number, tp: Record<string, unknown>): { e: number; d: number } {
  const e = tp.easing === 'linear' ? x : tp.easing === 'smooth' ? smooth5(x) : ease('easeInOut', x);
  const k = typeof tp.dissolve === 'number' ? tp.dissolve : 1;
  const d = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e) * k + e * (1 - k);
  return { e, d };
}

// ---- rendering ----------------------------------------------------------------------------------------------------------
// In slices — a layer's triangles on one z-index level (interpolated A → B, rounded) — back → front by level, then by
// layer (drawOrder: each picture's depth, interpolated), each drawn "over" what's behind:
//  1. single-picture triangles (A only / B only), straight onto the output — under the dissolve
//  2. the cross-dissolve: picture A's pass (its geometry built in A, pushed towards B) and B's pass (built in B, pushed
//     towards A) into two targets with a coverage mask, then blended per pixel (1 − d, d), where only one covers it
//     that one. Each pass is exact at its own end, so the hand-offs to the still pictures are seamless.
//     The layer's alpha (its matte) blends by shape: mix(αA, αB, d). Its colour blends by trust: each picture's
//     validity (1 = seen there, low = hidden / reconstructed) weighs its share, so what one picture can't see comes
//     from the other instead of fading through it.
// A vertex is placed at mix(MA · its spot in A, MB · its spot in B, e): each picture keeps its own placement.
interface RGL {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  /** triangles → screen: texture by the vertex's mode (1 = A, 2 = B) */
  pS: WebGLProgram;
  /** triangles → a pass target (colour + coverage): texture uSrc */
  pT: WebGLProgram;
  /** the two pass targets → screen, blended */
  pC: WebGLProgram;
  /** one picture's texture into a geometry (warping a layer / mask from one picture into the other) */
  pW: WebGLProgram;
  /** 1 × 1 white: validity where a layer has none, the hole mask where it has no holes */
  white: WebGLTexture;
  /** what the holes of the layer being drawn leave of it (alpha), at canvas size */
  hole: { cv: HTMLCanvasElement; tex: WebGLTexture };
  quad: WebGLBuffer;
  fbs: { w: number; h: number; fb: [WebGLFramebuffer, WebGLFramebuffer]; tex: WebGLTexture[]; rb: WebGLRenderbuffer } | null;
  /** the outline polygon of the layer being drawn (stencil) */
  obuf: WebGLBuffer;
  texs: WeakMap<object, { t: WebGLTexture; ver: number }>;
}
let G: RGL | null = null;
/** floats per vertex: spot in A, spot in B, texture mode, inside a hole (0 / 1) */
const VERT = 6;
// aH: a triangle inside a hole, drawn only with uHoles (the morph render, which cuts the holes per pixel; else they
// just stay open)
const VS = `#version 300 es
in vec2 aA; in vec2 aB; in float aM; in float aH; uniform vec2 uRes; uniform vec2 uSA; uniform vec2 uSB; uniform float uE; uniform mat3 uMA; uniform mat3 uMB; uniform float uHoles;
out vec2 vA; out vec2 vB; out float vM;
void main(){
  vec2 p = mix((uMA * vec3(aA, 1.0)).xy, (uMB * vec3(aB, 1.0)).xy, uE) / uRes;
  gl_Position = aH < 0.5 || uHoles > 0.5 ? vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  vA = aA / uSA; vB = aB / uSB; vM = aM;
}`;
/** fragment shader part: how much the holes leave at this pixel (uHole is laid over the canvas, top row first) */
const HOLE_GLSL = `uniform sampler2D uHole; uniform vec2 uPx;
float left(){ return texture(uHole, vec2(gl_FragCoord.x * uPx.x, 1.0 - gl_FragCoord.y * uPx.y)).a; }`;
/** fragment shader part: a premultiplied colour pulled towards uTint.rgb by uTint.a (the editor's z-index view) */
const TINT_GLSL = `uniform vec4 uTint;
vec4 tinted(vec4 c){ return vec4(mix(c.rgb, uTint.rgb * c.a, uTint.a), c.a); }`;
function rgl(): RGL {
  if (G) return G;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true, alpha: true, stencil: true })!;
  if (!gl) throw new Error('morph needs WebGL2');
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const link = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aA'); gl.bindAttribLocation(p, 1, 'aB'); gl.bindAttribLocation(p, 2, 'aM'); gl.bindAttribLocation(p, 3, 'aH');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    return p;
  };
  const pS = link(VS, `#version 300 es
precision highp float; uniform sampler2D uTA; uniform sampler2D uTB; uniform float uOp; in vec2 vA; in vec2 vB; in float vM; out vec4 o;
${HOLE_GLSL}
${TINT_GLSL}
void main(){ o = tinted((vM < 1.5 ? texture(uTA, vA) : texture(uTB, vB)) * (uOp * left())); }`);
  const pT = link(VS, `#version 300 es
precision highp float; uniform sampler2D uTA; uniform sampler2D uTB; uniform sampler2D uVA; uniform sampler2D uVB; uniform int uSrc;
in vec2 vA; in vec2 vB; in float vM;
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oM;
void main(){
  oC = uSrc == 0 ? texture(uTA, vA) : texture(uTB, vB);
  float v = uSrc == 0 ? texture(uVA, vA).r : texture(uVB, vB).r;
  oM = vec4(1.0, max(-vM, 0.0), max(vM, 0.0), v);
}`);
  const pC = link(`#version 300 es
in vec2 aA; void main(){ gl_Position = vec4(aA, 0.0, 1.0); }`, `#version 300 es
precision highp float; uniform sampler2D uCA; uniform sampler2D uMA; uniform sampler2D uCB; uniform sampler2D uMB; uniform float uD; uniform float uOp; out vec4 o;
${HOLE_GLSL}
${TINT_GLSL}
void main(){
  float k = uOp * left();
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec4 ma = texelFetch(uMA, q, 0), mb = texelFetch(uMB, q, 0);
  float ca = ma.r, cb = mb.r;
  float ba = ma.b - ma.g, bb = mb.b - mb.g;
  float bias = (ca > 0.5 && cb > 0.5) ? mix(ba, bb, uD) : (ca > 0.5 ? ba : bb);
  float dd = bias < 0.0 ? mix(uD, 0.0, -bias) : mix(uD, 1.0, bias);
  float wa = (1.0 - dd) * ca, wb = dd * cb, s = wa + wb;
  vec4 A = texelFetch(uCA, q, 0), B = texelFetch(uCB, q, 0);
  if (s < 1e-4) {
    if (ca > 0.5) o = tinted(A * k); else if (cb > 0.5) o = tinted(B * k); else discard;
    return;
  }
  // shape: alpha by the dissolve; colour: by the dissolve × what each picture really saw (validity) × its alpha
  float alpha = (A.a * wa + B.a * wb) / s;
  float ka = wa * ma.a * A.a, kb = wb * mb.a * B.a;
  vec3 rgb = ka + kb > 1e-5 ? (A.rgb * (wa * ma.a) + B.rgb * (wb * mb.a)) / (ka + kb) : (A.rgb * wa + B.rgb * wb) / max(A.a * wa + B.a * wb, 1e-5);
  o = tinted(vec4(rgb * alpha, alpha) * k);
}`);
  const pW = link(VS, `#version 300 es
precision highp float; uniform sampler2D uTA; uniform int uSrc; in vec2 vA; in vec2 vB; in float vM; out vec4 o;
void main(){ o = texture(uTA, uSrc == 0 ? vA : vB); }`);
  const white = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  G = { canvas, gl, pS, pT, pC, pW, white, hole: { cv: document.createElement('canvas'), tex: gl.createTexture()! }, quad, fbs: null, obuf: gl.createBuffer()!, texs: new WeakMap() };
  return G;
}
function tex(g: RGL, src: HTMLCanvasElement | HTMLImageElement, ver: number): WebGLTexture {
  const gl = g.gl;
  const have = g.texs.get(src);
  if (have && have.ver === ver) return have.t;
  const t = have?.t ?? gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  g.texs.set(src, { t, ver });
  return t;
}
/** the two pass targets (colour + coverage each), canvas size */
function targets(g: RGL, w: number, h: number) {
  const gl = g.gl;
  if (g.fbs && g.fbs.w === w && g.fbs.h === h) return g.fbs;
  if (g.fbs) { g.fbs.fb.forEach((f) => gl.deleteFramebuffer(f)); g.fbs.tex.forEach((t) => gl.deleteTexture(t)); gl.deleteRenderbuffer(g.fbs.rb); }
  const tx: WebGLTexture[] = [];
  // one stencil buffer for both targets (they're drawn one after the other; the outline is stencilled into each)
  const rb = gl.createRenderbuffer()!;
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, w, h);
  const fb = [0, 1].map(() => {
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    for (let k = 0; k < 2; k++) {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, t, 0);
      tx.push(t);
    }
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return f;
  }) as [WebGLFramebuffer, WebGLFramebuffer];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return (g.fbs = { w, h, fb, tex: tx, rb });
}

/**
 * A layer's triangles as GPU geometry for the pair, built in side `space`: per vertex its spot in A and in B + the
 * texture mode. With flow, triangles are subdivided so the pixels inside follow the optical flow out of that picture
 * (corrected so the corners land on their points). Holds the triangles that picture contributes, grouped by their level
 * in A and B; in each group the single-picture ones first, then the cross-dissolving ones.
 */
interface Geo { key: string; buf: WebGLBuffer; groups: Group[] }
/** vertices start … mid: single-picture triangles; mid … end: dissolving ones */
interface Group { za: number; zb: number; start: number; mid: number; end: number }
const geoms = new WeakMap<MorphPair, Map<string, Geo>>();
function layerGeom(g: RGL, P: MorphPair, L: RigLayer, space: Side): Geo | null {
  let c = geoms.get(P);
  if (!c) geoms.set(P, (c = new Map()));
  const Gf = L.flow ? flowFrom(P, space, L) : null;
  const key = `${P.D.ver}|${Gf ? Gf.data.length : 0}`;
  const hit = c.get(`${L.id}|${space}`);
  if (hit && hit.key === key) return hit;
  const M = layerMesh(P, L);
  // the layer's triangles, then the ones inside its holes
  const T = M.all, n0 = M.tris.length / 3, nt = T.length / 3;
  if (!nt) return null;
  const inHole = (k: number) => (k < n0 ? 0 : 1);
  const fadeOf = (k: number) => (k < n0 ? M.fade[k] : M.holeFade[k - n0]) ?? 0;
  const keyOf = (k: number) => idsKey(M, T[k * 3], T[k * 3 + 1], T[k * 3 + 2]);
  const Pp = space === 0 ? M.posA : M.posB, Q = space === 0 ? M.posB : M.posA;
  const C = Gf ? corrections(M, Gf, space) : null;
  const own = space === 0 ? 1 : 2, skip = space === 0 ? 2 : 1;
  const modes = Array.from({ length: nt }, (_, k) => texMode(P, L, keyOf(k)));
  // soft changes: per point, −1 (A only) … +1 (B only). A dissolving triangle blends between its corners' values, so the
  // pictures fade into each other instead of switching at a triangle's edge
  const vw = vertexWeights(P, L, M);
  // the mesh's edge stays straight (an outline, or the picture's frame), and so do hole edges and straight lines: the
  // flow fades out towards them (fadeOf)
  const order = Array.from({ length: nt }, (_, k) => k).filter((k) => modes[k] !== skip);
  let maxE = 0;
  for (const k of order)
    for (let e = 0; e < 3; e++) { const i = T[k * 3 + e], j = T[k * 3 + ((e + 1) % 3)]; maxE = Math.max(maxE, Math.hypot(Pp[i * 2] - Pp[j * 2], Pp[i * 2 + 1] - Pp[j * 2 + 1])); }
  const N = C ? Math.max(1, Math.min(16, Math.ceil(maxE / 16))) : 1;
  // the dissolving triangles also go in once plainly (no flow) before their flow version: drawn into the pass targets
  // without blending, the flow version covers them — except where the flow folds over itself and leaves a gap
  const plain = C ? order.filter((k) => modes[k] !== own) : [];
  const out = new Float32Array((order.length * N * N + plain.length) * 3 * VERT);
  let o = 0;
  const plainTris = (list: number[]) => {
    for (const k of list)
      for (let c = 0; c < 3; c++) {
        const i = T[k * 3 + c];
        if (space === 0) { out[o++] = Pp[i * 2]; out[o++] = Pp[i * 2 + 1]; out[o++] = Q[i * 2]; out[o++] = Q[i * 2 + 1]; } else { out[o++] = Q[i * 2]; out[o++] = Q[i * 2 + 1]; out[o++] = Pp[i * 2]; out[o++] = Pp[i * 2 + 1]; }
        out[o++] = vw[i];
        out[o++] = inHole(k);
      }
  };
  const gv = new Float32Array((((N + 1) * (N + 2)) / 2) * VERT);
  const gi = (r: number, q: number) => (r * (2 * N + 3 - r)) / 2 + q; // grid point (r, q), q ≤ N − r
  const fine = (k: number) => {
    const m = modes[k];
    const i0 = T[k * 3], i1 = T[k * 3 + 1], i2 = T[k * 3 + 2];
    for (let r = 0; r <= N; r++)
      for (let q = 0; q <= N - r; q++) {
        const l1 = r / N, l2 = q / N, l0 = 1 - l1 - l2;
        const px = l0 * Pp[i0 * 2] + l1 * Pp[i1 * 2] + l2 * Pp[i2 * 2], py = l0 * Pp[i0 * 2 + 1] + l1 * Pp[i1 * 2 + 1] + l2 * Pp[i2 * 2 + 1];
        let qx = l0 * Q[i0 * 2] + l1 * Q[i1 * 2] + l2 * Q[i2 * 2];
        let qy = l0 * Q[i0 * 2 + 1] + l1 * Q[i1 * 2 + 1] + l2 * Q[i2 * 2 + 1];
        if (C) {
          const [dx, dy] = flowAt(Gf, px, py);
          // where the flow disagrees with itself (A → B → A doesn't come back: a fold, something revealed) it fades out;
          // so it does towards straight edges (along them a spot moves on the straight line between their points)
          const w = flowWeight(fadeOf(k), [l0, l1, l2], confAt(Gf, px, py));
          qx += w * (px + dx + l0 * C[i0 * 2] + l1 * C[i1 * 2] + l2 * C[i2 * 2] - qx);
          qy += w * (py + dy + l0 * C[i0 * 2 + 1] + l1 * C[i1 * 2 + 1] + l2 * C[i2 * 2 + 1] - qy);
        }
        const j = gi(r, q) * VERT;
        if (space === 0) { gv[j] = px; gv[j + 1] = py; gv[j + 2] = qx; gv[j + 3] = qy; } else { gv[j] = qx; gv[j + 1] = qy; gv[j + 2] = px; gv[j + 3] = py; }
        gv[j + 4] = m ? m : l0 * vw[i0] + l1 * vw[i1] + l2 * vw[i2];
        gv[j + 5] = inHole(k);
      }
    const put = (r: number, q: number) => { const j = gi(r, q) * VERT; out.set(gv.subarray(j, j + VERT), o); o += VERT; };
    for (let r = 0; r < N; r++)
      for (let q = 0; q < N - r; q++) {
        put(r, q); put(r + 1, q); put(r, q + 1);
        if (q < N - r - 1) { put(r + 1, q); put(r + 1, q + 1); put(r, q + 1); }
      }
  };
  const byLevel = new Map<string, number[]>();
  for (const k of order) { const lv = `${M.fz[0][k]},${M.fz[1][k]}`; (byLevel.get(lv) ?? byLevel.set(lv, []).get(lv)!).push(k); }
  const groups: Group[] = [];
  for (const list of byLevel.values()) {
    const start = o / VERT;
    for (const k of list) if (modes[k] === own) fine(k);
    const mid = o / VERT;
    if (C) plainTris(list.filter((k) => modes[k] !== own));
    for (const k of list) if (modes[k] !== own) fine(k);
    groups.push({ za: M.fz[0][list[0]], zb: M.fz[1][list[0]], start, mid, end: o / VERT });
  }
  const gl = g.gl;
  const buf = hit?.buf ?? gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, o), gl.STATIC_DRAW);
  const res = { key, buf, groups };
  c.set(`${L.id}|${space}`, res);
  return res;
}

const m3 = (M: DOMMatrix) => [M.a, M.b, 0, M.c, M.d, 0, M.e, M.f, 1];
/** the mask of a layer's holes at canvas size: white, with them cut out */
function holeMask(g: RGL, w: number, h: number, cuts: Cut[]): WebGLTexture {
  const gl = g.gl, { cv, tex: t } = g.hole;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const c = cv.getContext('2d')!;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  cutHoles(c, cuts);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return t;
}
/** a geometry buffer as the vertex shader's attributes */
function bindVerts(gl: WebGL2RenderingContext, buf: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  ([[2, 0], [2, 2], [1, 4], [1, 5]] as const).forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, VERT * 4, at * 4); });
}

/**
 * Draw the pair at progress x (0..1: the opacity keyframes), warp amount e and dissolve d (both 0..1) into ctx; `toPxA` / `toPxB` map each picture's px → ctx
 * pixels (where it sits at its own end). `hidden` = layer ids left out (the editor's eye toggles). `tint` = a colour per
 * z-index level to wash it with ([r, g, b, amount], 0..1; the editor's z-index view). Returns false while pixels are
 * still loading.
 */
export function drawRigPair(ctx: CanvasRenderingContext2D, P: MorphPair, x: number, e: number, d: number, toPxA: DOMMatrix, toPxB: DOMMatrix, hidden?: Set<string>, tint?: (level: number) => [number, number, number, number]): boolean {
  const g = rgl(), gl = g.gl;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  const F = targets(g, w, h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.disable(gl.CULL_FACE);
  const MA = m3(toPxA), MB = m3(toPxB);
  const setup = (p: WebGLProgram) => {
    gl.useProgram(p);
    const u = (k: string) => gl.getUniformLocation(p, k);
    gl.uniform2f(u('uRes'), w, h);
    gl.uniform2f(u('uSA'), P.pics[0].w, P.pics[0].h);
    gl.uniform2f(u('uSB'), P.pics[1].w, P.pics[1].h);
    gl.uniform1f(u('uE'), e);
    gl.uniformMatrix3fv(u('uMA'), false, MA);
    gl.uniformMatrix3fv(u('uMB'), false, MB);
    gl.uniform1i(u('uTA'), 0);
    gl.uniform1i(u('uTB'), 1);
  };
  let ok = true;
  /** draw some of a layer's groups (per picture's geometry) at one level */
  const slice = (L: RigLayer, op: number, level: number, ta: LayerTex, tb: LayerTex, geos: (Geo | null)[], lists: [Group[], Group[]]) => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, ta.src, ta.ver));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, tb.src, tb.ver));
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, ta.valid ? tex(g, ta.valid, ta.ver) : g.white);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, tb.valid ? tex(g, tb.valid, tb.ver) : g.white);
    // an outlined layer is clipped to its triangles' straight shapes (where they are now): nothing outside its outline,
    // whatever the flow does — unless it's matted: then its alpha is the edge (the outline only bounds the mesh)
    const M = layerMesh(P, L);
    const clip = M.outline.length >= 3 && !ta.masked && !tb.masked;
    let nClip = 0;
    if (clip) {
      const v = new Float32Array(M.all.length * VERT);
      let o = 0;
      for (const i of M.all) { v[o++] = M.posA[i * 2]; v[o++] = M.posA[i * 2 + 1]; v[o++] = M.posB[i * 2]; v[o++] = M.posB[i * 2 + 1]; v[o++] = 0; v[o++] = 0; }
      gl.bindBuffer(gl.ARRAY_BUFFER, g.obuf);
      gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW);
      nClip = M.all.length;
    }
    /** stencil = covered by any of the triangles (folded ones too), then only draw there */
    const stencilClip = () => {
      if (!clip) { gl.disable(gl.STENCIL_TEST); return; }
      gl.enable(gl.STENCIL_TEST);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      bindVerts(gl, g.obuf);
      gl.drawArrays(gl.TRIANGLES, 0, nClip);
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.EQUAL, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    };
    // the holes, where they are on the canvas now: a mask the layer's pixels are scaled by
    const at = (i: number): [number, number] => {
      const a = toPxA.transformPoint(new DOMPoint(M.posA[i * 2], M.posA[i * 2 + 1])), b = toPxB.transformPoint(new DOMPoint(M.posB[i * 2], M.posB[i * 2 + 1]));
      return [a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e];
    };
    const cuts = holeCuts(P, L, M, x, at, (1 - e) * Math.hypot(toPxA.a, toPxA.b) + (e * Math.hypot(toPxB.a, toPxB.b)) / fitBA(P).a);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D, cuts.length ? holeMask(g, w, h, cuts) : g.white);
    const holed = (p: WebGLProgram) => {
      gl.uniform1i(gl.getUniformLocation(p, 'uHole'), 8);
      gl.uniform2f(gl.getUniformLocation(p, 'uPx'), 1 / w, 1 / h);
      gl.uniform1f(gl.getUniformLocation(p, 'uOp'), op);
      gl.uniform4fv(gl.getUniformLocation(p, 'uTint'), tint?.(level) ?? [0, 0, 0, 0]);
    };
    // 1. single-picture triangles, under the dissolve
    setup(g.pS);
    gl.uniform1f(gl.getUniformLocation(g.pS, 'uHoles'), 1);
    holed(g.pS);
    stencilClip();
    geos.forEach((geo, s) => {
      if (!geo) return;
      bindVerts(gl, geo.buf);
      for (const q of lists[s]) if (q.mid > q.start) gl.drawArrays(gl.TRIANGLES, q.start, q.mid - q.start);
    });
    // 2. the dissolve: each picture's pass into its target (no blending: coverage + validity are written as they are),
    //    then blended
    if (lists.some((l) => l.some((q) => q.end > q.mid))) {
      setup(g.pT);
      gl.uniform1f(gl.getUniformLocation(g.pT, 'uHoles'), 1);
      gl.uniform1i(gl.getUniformLocation(g.pT, 'uVA'), 6);
      gl.uniform1i(gl.getUniformLocation(g.pT, 'uVB'), 7);
      gl.disable(gl.BLEND);
      geos.forEach((geo, s) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, F.fb[s]);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        if (!geo || !lists[s].some((q) => q.end > q.mid)) return;
        stencilClip();
        gl.uniform1i(gl.getUniformLocation(g.pT, 'uSrc'), s);
        bindVerts(gl, geo.buf);
        for (const q of lists[s]) if (q.end > q.mid) gl.drawArrays(gl.TRIANGLES, q.mid, q.end - q.mid);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.BLEND);
      gl.useProgram(g.pC);
      ['uCA', 'uMA', 'uCB', 'uMB'].forEach((k, i) => {
        gl.activeTexture(gl.TEXTURE2 + i);
        gl.bindTexture(gl.TEXTURE_2D, F.tex[i]);
        gl.uniform1i(gl.getUniformLocation(g.pC, k), 2 + i);
      });
      gl.uniform1f(gl.getUniformLocation(g.pC, 'uD'), d);
      holed(g.pC);
      gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.disableVertexAttribArray(3);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.quad);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  };
  const slices: { level: number; rank: number; draw: () => void }[] = [];
  drawOrder(P, e).forEach((L, rank) => {
    const op = opacityAt(P, L.op, x);
    if (hidden?.has(L.id) || !layerDraws(P, L) || op <= 0) return;
    const ta = layerTex(P, L, 0, pixSource(P, L, 0)), tb = layerTex(P, L, 1, pixSource(P, L, 1));
    if (!ta || !tb) { ok = false; return; }
    const geos = [layerGeom(g, P, L, 0), layerGeom(g, P, L, 1)];
    // each triangle's level now: between its level in A and in B
    const now = (q: Group) => q.za + (q.zb - q.za) * e;
    const levels = new Map<number, [Group[], Group[]]>();
    geos.forEach((geo, s) => {
      for (const q of [...(geo?.groups ?? [])].sort((p, r) => now(p) - now(r))) {
        const lv = Math.round(now(q));
        (levels.get(lv) ?? levels.set(lv, [[], []]).get(lv)!)[s].push(q);
      }
    });
    for (const [level, lists] of levels) slices.push({ level, rank, draw: () => slice(L, op, level, ta, tb, geos, lists) });
  });
  for (const s of slices.sort((p, q) => p.level - q.level || p.rank - q.rank)) s.draw();
  gl.disable(gl.STENCIL_TEST);
  gl.activeTexture(gl.TEXTURE0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(g.canvas, 0, 0);
  ctx.restore();
  return ok;
}

/**
 * The layer whose warp carries layer L from one picture to the other: L itself once it has points, else its parents,
 * else a whole-frame layer with points, else the bottom layer (the plain frame, + flow).
 */
export function warpLayer(P: MorphPair, L: RigLayer): RigLayer {
  const R = rigOf(P.D);
  for (const K of [L, ...ancestors(P.D, L), ...R.layers.filter((k) => !outlined(P, k))]) { const M = layerMesh(P, K); if (M.own && M.tris.length) return K; }
  return R.layers[0];
}

/** into the GL canvas (w × h): picture `from` (`src`) carried through the mesh of layer K to where it is at morph amount
 * e, A / B px placed by MA / MB */
function carry(P: MorphPair, K: RigLayer, from: Side, e: number, src: HTMLCanvasElement | HTMLImageElement, ver: number, w: number, h: number, MA: number[], MB: number[]): HTMLCanvasElement {
  const g = rgl(), gl = g.gl;
  if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(g.pW);
  const u = (k: string) => gl.getUniformLocation(g.pW, k);
  gl.uniform2f(u('uRes'), w, h);
  gl.uniform2f(u('uSA'), P.pics[0].w, P.pics[0].h);
  gl.uniform2f(u('uSB'), P.pics[1].w, P.pics[1].h);
  gl.uniform1f(u('uE'), e);
  gl.uniformMatrix3fv(u('uMA'), false, MA);
  gl.uniformMatrix3fv(u('uMB'), false, MB);
  gl.uniform1i(u('uTA'), 0);
  gl.uniform1i(u('uSrc'), from);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex(g, src, ver));
  // both pictures' geometry (each holds the triangles its texture mode gives it): back → front as stacked at e, on one
  // level the other picture's first, the source's over it
  const parts = ([(1 - from) as Side, from]).flatMap((s, i) => { const geo = layerGeom(g, P, K, s); return (geo?.groups ?? []).map((q) => ({ geo: geo!, q, i, z: q.za + (q.zb - q.za) * e })); });
  for (const { geo, q } of parts.sort((a, b) => a.z - b.z || a.i - b.i)) {
    bindVerts(gl, geo.buf);
    gl.drawArrays(gl.TRIANGLES, q.start, q.end - q.start); // holes stay open: this program's uHoles is never set
  }
  gl.enable(gl.BLEND);
  return g.canvas;
}

/**
 * A picture of side `from` (its px, any canvas / image of that size) carried into side `to` through layer L's warp
 * (warpLayer): a canvas of `to`'s size, transparent where the mesh doesn't reach. Straight from the GPU, premultiplied.
 */
export function warpInto(P: MorphPair, L: RigLayer, to: Side, src: HTMLCanvasElement | HTMLImageElement, ver: number): HTMLCanvasElement {
  const { w, h } = P.pics[to], I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  out.getContext('2d')!.drawImage(carry(P, warpLayer(P, L), (1 - to) as Side, to, src, ver, w, h, I, I), 0, 0);
  return out;
}

/** the same, drawn onto ctx where it is at morph amount e (`toPxA` / `toPxB` as drawRigPair): the editor's overlays of a
 * picture, laid over its preview */
export function warpOver(ctx: CanvasRenderingContext2D, P: MorphPair, L: RigLayer, from: Side, e: number, src: HTMLCanvasElement, ver: number, toPxA: DOMMatrix, toPxB: DOMMatrix) {
  const c = carry(P, warpLayer(P, L), from, e, src, ver, ctx.canvas.width, ctx.canvas.height, m3(toPxA), m3(toPxB));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(c, 0, 0);
  ctx.restore();
}

/** a transition's in-between at progress x (0..1) with its settings; false while something is still loading */
export function drawMorph(ctx: CanvasRenderingContext2D, P: MorphPair, x: number, tp: Record<string, unknown>, toPxA: DOMMatrix, toPxB: DOMMatrix): boolean {
  const { e, d } = morphAmounts(x, tp);
  try { return drawRigPair(ctx, P, x, e, d, toPxA, toPxB); } catch (err) { console.error('[mvgen] morph failed', err); return true; }
}

/** render preloader: the meshes, pictures, flows and layer pixels these morphs need, loaded before the first frame */
export async function preloadMorphs(list: { rig: string; a: string; b: string }[]) {
  if (!list.length) return;
  const byRig = new Map<string, Set<string>>();
  for (const m of list) { const s = byRig.get(m.rig) ?? new Set(); s.add(m.a); s.add(m.b); byRig.set(m.rig, s); }
  const ds = await Promise.all([...byRig.keys()].map(loadDoc));
  await Promise.all([
    preloadImages([...new Set(list.flatMap((m) => [m.a, m.b]))]),
    preloadImages(ds.flatMap((D) => rigPixRefs(D, byRig.get(D.id)!))),
    ...ds.map((D) => preloadMattes(D, rigOf(D).layers, byRig.get(D.id)!)),
    preloadFlows(list.map((m) => [m.a, m.b])),
    preloadFlows(ds.flatMap((D) => rigOf(D).layers.filter((L) => L.lflow).flatMap((L) => list.filter((m) => m.rig === D.id).map((m) => [m.a, m.b, layerFlowTag(D, L)] as [string, string, string])))),
  ]);
}
