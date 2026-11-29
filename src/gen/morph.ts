// Morph between two pictures (a Morph transition between two image clips): a mesh of points placed in both pictures;
// the pixels are pulled along it from one picture's shape to the other's and cross-dissolved. Nothing here knows about
// faces — face tracking only suggests points (morphFaces.ts). Optical flow (analysis.ts), once computed for the pair,
// moves the pixels inside each triangle.
//
// A mesh ("rig") lives in morph/<id>.json (user content, next to its layer files in morph/<id>/) and is shared by every
// transition that names it (param `rig`). Points are kept per picture (project path), so the points of a picture carry
// over to every morph it takes part in. See design/morph.md.
//  layers    bottom → top (per picture a depth `z` can reorder them; the order is interpolated through the morph).
//            Every layer has its own points + mesh, an optional outline (the mesh stays inside it; none = the whole
//            frame, anchored at the picture edges), seams (forced edges), optionally its own pixels per picture
//            (painted / pasted / reconstructed; else the picture itself) and optionally mattes (gen/morphMask.ts:
//            painted keep / drop / hidden masks, refined cuts) — a matted layer's alpha is its matte, not its outline.
//            A layer may have a parent: its points are suggested through the parent's warp first (children follow).
//            A layer with no points and no matte in a pair is left out of that pair (the bottom layer always draws).
//  points    per picture a position + whether it was placed by hand there (1) or suggested (0)
//  texture   per pair, per triangle / edge / point: both pictures (A → B cross-dissolve, default) or one of them only (the
//            side of a face that turns away keeps its own pixels instead of fading into what's behind it)
//  inside    a triangle the pixels follow the optical flow (layer option, when computed), corrected so the corners land
//            exactly on the points; without flow a triangle is a plain affine warp.
// The two pictures may differ in size: positions are in each picture's own px.
import { cdt } from '../core/cdt';
import { ease } from '../core/params';
import { assetKey, confAt, flowAt, flowOf, preloadFlows, type FlowGrid, type FlowGuide } from './analysis';
import { assetUrl, bump, imageFor, preloadImages } from './assets';
import { layerMasked, layerTex, preloadMattes } from './morphMask';

/** a mesh point: per picture its spot + placed by hand (1) / suggested (0); lm = follows a face landmark; auto = made by "mesh from matte" (replaced when it runs again) */
export interface RigPt { id: number; layer: string; at: Record<string, [number, number, number]>; lm?: number; auto?: 1 }
export interface RigLayer {
  id: string;
  name: string;
  /** pixels inside each triangle follow the optical flow (corrected to the corners) */
  flow: boolean;
  /** point ids, a closed loop: the layer's shape (fewer than 3 = the whole frame) */
  outline: number[];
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
  /** pictures with a painted mask (morph/<rig>/<layer>/<key>.mask.png) + each one's revision (bumps per edit) */
  mask: string[];
  mrev: Record<string, number>;
  /** pictures with a refined cut (<key>.cut.png): the mask revision it was made from + a stamp (cache key) */
  cut: Record<string, { rev: number; t: number }>;
  /** how masks are refined: an AI cut (SAM 2 + matting), GrabCut, or the paint as it is; edge band (px) */
  refine: { method: RefineMethod; edge: number; auto: boolean };
  /** use this layer's own optical flow (computed on its mattes), when there is one */
  lflow: boolean;
}
/** a seam kept straight through the warp (no flow bending it), optionally also vertical / horizontal */
export type LineKind = 'straight' | 'vertical' | 'horizontal';
/** how a painted mask becomes the layer's matte: AI cut (SAM 2), GrabCut, the paint as the shape with a matted edge, the paint as it is */
export type RefineMethod = 'sam' | 'grabcut' | 'matte' | 'paint';
export interface Rig {
  next: number;
  layers: RigLayer[];
  pts: RigPt[];
  /** per pair ("srcA|srcB", sorted) → "<layer>:<key>" → the picture the triangle / edge / point takes its pixels from */
  tex: Record<string, Record<string, string>>;
}
/** a loaded mesh: `ver` bumps with every edit (caches key on it) */
export interface RigDoc { id: string; rig: Rig; ver: number }
export interface Pic { src: string; w: number; h: number }
/** a mesh applied to two pictures: side 0 = A (outgoing), 1 = B (incoming) */
export interface MorphPair { D: RigDoc; pics: [Pic, Pic] }
export type Side = 0 | 1;

export const RIG_DEFAULT = 'main';
const NAME = /^[\w-]+$/;
/** the mesh a transition uses (its `rig` param; transitions naming the same one share it) */
export const rigIdOf = (tp: Record<string, unknown>) => { const s = String(tp.rig ?? '').trim(); return NAME.test(s) ? s : RIG_DEFAULT; };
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
  for (const l of Array.isArray(j.layers) ? j.layers : []) {
    if (!l || typeof l.id !== 'string' || !NAME.test(l.id)) continue;
    R.layers.push({
      id: l.id, name: typeof l.name === 'string' ? l.name : l.id, flow: l.flow !== false, outline: ids(l.outline),
      seams: (Array.isArray(l.seams) ? l.seams : []).filter((s: unknown) => Array.isArray(s) && s.length === 2 && s.every((x) => typeof x === 'number')),
      pix: strs(l.pix),
      lines: Object.fromEntries(Object.entries(l.lines && typeof l.lines === 'object' ? l.lines : {}).filter(([k, v]) => /^-?\d+,-?\d+$/.test(k) && ['straight', 'vertical', 'horizontal'].includes(v as string))) as Record<string, LineKind>,
      ...(typeof l.parent === 'string' && NAME.test(l.parent) ? { parent: l.parent } : {}),
      z: nums(l.z), mask: strs(l.mask), mrev: nums(l.mrev),
      cut: Object.fromEntries(Object.entries(l.cut && typeof l.cut === 'object' ? l.cut : {}).filter(([, v]: [string, any]) => v && typeof v.rev === 'number' && typeof v.t === 'number').map(([k, v]: [string, any]) => [k, { rev: v.rev, t: v.t }])),
      refine: {
        method: ['sam', 'grabcut', 'matte', 'paint'].includes(l.refine?.method) ? l.refine.method : 'sam',
        edge: num(l.refine?.edge, 6), auto: l.refine?.auto === true,
      },
      lflow: l.lflow === true,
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
        bump();
        return D;
      });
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
  ({ id, name, flow: true, outline: [], seams: [], lines: {}, pix: [], z: {}, mask: [], mrev: {}, cut: {}, refine: { method: 'sam', edge: 6, auto: false }, lflow: false });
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
/** the mesh `rigId` applied to two pictures (project paths); null while the mesh or a picture loads */
export function morphPair(rigId: string, srcA: string, srcB: string): MorphPair | null {
  const D = rigDoc(rigId), ia = imageFor(srcA), ib = imageFor(srcB);
  if (!D || !ia || !ib || !ia.naturalWidth || !ib.naturalWidth) return null;
  const k = `${rigId}|${srcA}|${srcB}`;
  const have = pairs.get(k);
  if (have && have.D === D && have.pics[0].w === ia.naturalWidth && have.pics[1].w === ib.naturalWidth) return have;
  const P: MorphPair = { D, pics: [{ src: srcA, w: ia.naturalWidth, h: ia.naturalHeight }, { src: srcB, w: ib.naturalWidth, h: ib.naturalHeight }] };
  pairs.set(k, P);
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
  if (!outlined(P, L)) { pa.push(...borders(P.pics[0])); pb.push(...borders(P.pics[1])); }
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
/** move a layer up (+1) / down (−1) in the stack */
export function moveLayer(D: RigDoc, id: string, d: number) {
  const R = rigOf(D);
  const i = R.layers.findIndex((l) => l.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= R.layers.length) return;
  [R.layers[i], R.layers[j]] = [R.layers[j], R.layers[i]];
  markChanged(D);
}
export function setLayer(D: RigDoc, id: string, patch: Partial<Pick<RigLayer, 'name' | 'flow' | 'refine' | 'lflow'>>) {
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

export interface LayerMesh {
  /** vertex point ids (negative = picture-edge anchor) */
  ids: number[];
  /** vertex positions in picture A / B (each in its own px) */
  posA: Float32Array;
  posB: Float32Array;
  tris: Uint32Array;
  /** seams + outline edges that made it in (vertex index pairs) */
  seams: [number, number][];
  /** the outline loop (vertex indices), when the layer has one */
  outline: number[];
  /** outline edges that couldn't be forced into the mesh (the outline crosses itself / a seam) */
  broken: number;
  /** has points of its own in this pair (not only the edge anchors) */
  own: boolean;
  /** per triangle, bits 0 / 1 / 2: the edge opposite that corner keeps straight (the mesh's boundary, a straight line):
   * the flow fades out towards it */
  fade: Uint8Array;
  /** the straight lines that made it in: vertex indices + kind */
  lines: [number, number, LineKind][];
}
const meshes = new WeakMap<MorphPair, { ver: number; m: Map<string, LayerMesh> }>();

function inPoly(P: ArrayLike<number>, loop: number[], x: number, y: number) {
  let ins = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = P[loop[i] * 2], yi = P[loop[i] * 2 + 1], xj = P[loop[j] * 2], yj = P[loop[j] * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

/** a layer's mesh for the pair: its points placed in both pictures, triangulated (constrained Delaunay halfway between) */
export function layerMesh(P: MorphPair, L: RigLayer): LayerMesh {
  let c = meshes.get(P);
  if (!c || c.ver !== P.D.ver) meshes.set(P, (c = { ver: P.D.ver, m: new Map() }));
  const hit = c.m.get(L.id);
  if (hit) return hit;
  const R = rigOf(P.D), fa = P.pics[0].src, fb = P.pics[1].src;
  const ids: number[] = [], pa: number[] = [], pb: number[] = [];
  if (!outlined(P, L)) {
    // no outline: the whole frame (anchored at the picture edges)
    const ba = borders(P.pics[0]), bb = borders(P.pics[1]);
    for (let i = 0; i < ba.length / 2; i++) { ids.push(-1 - i); pa.push(ba[i * 2], ba[i * 2 + 1]); pb.push(bb[i * 2], bb[i * 2 + 1]); }
  }
  let own = false;
  for (const p of R.pts) {
    if (p.layer !== L.id) continue;
    const qa = p.at[fa], qb = p.at[fb];
    if (!qa || !qb) continue;
    own = true;
    ids.push(p.id); pa.push(qa[0], qa[1]); pb.push(qb[0], qb[1]);
  }
  const ix = new Map(ids.map((id, i) => [id, i]));
  const outline = L.outline.map((id) => ix.get(id)).filter((i): i is number => i !== undefined);
  // vertical / horizontal lines: their two points aligned (they're kept so when moved; this catches the rest — an
  // anchor leads, else the lower id)
  for (const [k, kind] of Object.entries(L.lines)) {
    if (kind === 'straight') continue;
    const [x, y] = k.split(',').map(Number), i = ix.get(x), j = ix.get(y);
    if (i === undefined || j === undefined) continue;
    const [lead, fol] = x < 0 || (y >= 0 && x < y) ? [i, j] : [j, i], c = kind === 'vertical' ? 0 : 1;
    pa[fol * 2 + c] = pa[lead * 2 + c]; pb[fol * 2 + c] = pb[lead * 2 + c];
  }
  const out: LayerMesh = { ids, posA: Float32Array.from(pa), posB: Float32Array.from(pb), tris: new Uint32Array(0), seams: [], outline, broken: 0, own, fade: new Uint8Array(0), lines: [] };
  if (ids.length >= 3) {
    // triangulated halfway between the two shapes, B laid into A's frame
    const F = fitBA(P), q = new DOMPoint();
    const mid: number[] = new Array(pa.length);
    for (let i = 0; i < pa.length; i += 2) {
      q.x = pb[i]; q.y = pb[i + 1];
      const r = F.transformPoint(q);
      mid[i] = 0.5 * (pa[i] + r.x); mid[i + 1] = 0.5 * (pa[i + 1] + r.y);
    }
    const cons: [number, number][] = [];
    if (outline.length >= 3) outline.forEach((v, k) => cons.push([v, outline[(k + 1) % outline.length]]));
    for (const [x, y] of L.seams) { const i = ix.get(x), j = ix.get(y); if (i !== undefined && j !== undefined) cons.push([i, j]); }
    const T = cdt(mid, cons);
    let tris = T.tris;
    if (outline.length >= 3) tris = tris.filter((t) => inPoly(mid, outline, (mid[t[0] * 2] + mid[t[1] * 2] + mid[t[2] * 2]) / 3, (mid[t[0] * 2 + 1] + mid[t[1] * 2 + 1] + mid[t[2] * 2 + 1]) / 3));
    out.tris = Uint32Array.from(tris.flat());
    const oe = outline.length >= 3 ? new Set(outline.map((v, k) => ek(v, outline[(k + 1) % outline.length]))) : new Set<string>();
    out.seams = T.edges.filter(([i, j]) => !oe.has(ek(i, j)));
    out.broken = oe.size - T.edges.filter(([i, j]) => oe.has(ek(i, j))).length;
    // where the flow fades out: the boundary (an edge of one triangle only) and the straight lines
    const straight = new Map<string, LineKind>();
    for (const [k, kind] of Object.entries(L.lines)) { const [x, y] = k.split(',').map(Number), i = ix.get(x), j = ix.get(y); if (i !== undefined && j !== undefined) straight.set(ek(i, j), kind); }
    const T3 = out.tris, cnt = new Map<string, number>();
    for (let k = 0; k < T3.length; k += 3) for (let e = 0; e < 3; e++) { const x = ek(T3[k + e], T3[k + ((e + 1) % 3)]); cnt.set(x, (cnt.get(x) ?? 0) + 1); }
    out.fade = new Uint8Array(T3.length / 3);
    for (let k = 0; k < T3.length / 3; k++) {
      const [i0, i1, i2] = [T3[k * 3], T3[k * 3 + 1], T3[k * 3 + 2]];
      [ek(i1, i2), ek(i2, i0), ek(i0, i1)].forEach((x, v) => { if (cnt.get(x) === 1 || straight.has(x)) out.fade[k] |= 1 << v; });
    }
    out.lines = T.edges.filter(([i, j]) => straight.has(ek(i, j))).map(([i, j]) => [i, j, straight.get(ek(i, j))!]);
  }
  c.m.set(L.id, out);
  return out;
}
/** does this layer take part in the pair? (the bottom layer always; others only with points of their own) */
export const layerDraws = (P: MorphPair, L: RigLayer) => L === rigOf(P.D).layers[0] || layerMesh(P, L).own || layerMasked(P, L) === true;

/** a triangle's key (its three point ids, sorted) */
export const triKey = (M: LayerMesh, k: number) => [M.ids[M.tris[k * 3]], M.ids[M.tris[k * 3 + 1]], M.ids[M.tris[k * 3 + 2]]].sort((x, y) => x - y).join(',');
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

/** the triangle of mesh positions Q containing (x, y) + its barycentric weights, or null */
export function triAtPoint(M: LayerMesh, Q: Float32Array, x: number, y: number): { k: number; l: [number, number, number] } | null {
  const T = M.tris;
  for (let k = 0; k < T.length / 3; k++) {
    const i0 = T[k * 3], i1 = T[k * 3 + 1], i2 = T[k * 3 + 2];
    const ax = Q[i0 * 2], ay = Q[i0 * 2 + 1], bx = Q[i1 * 2], by = Q[i1 * 2 + 1], cx = Q[i2 * 2], cy = Q[i2 * 2 + 1];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, l3 = 1 - l1 - l2;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return { k, l: [l1, l2, l3] };
  }
  return null;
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

/** how much of the flow applies at barycentric l of triangle k: its confidence, fading out towards straight edges */
function flowWeight(M: LayerMesh, k: number, l: ArrayLike<number>, conf: number): number {
  let w = conf;
  const f = M.fade[k] ?? 0;
  if (f) for (let v = 0; v < 3; v++) if (f & (1 << v)) { const t = Math.min(1, Math.max(0, l[v]) / 0.35); w = Math.min(w, t * t * (3 - 2 * t)); }
  return w;
}

/** a spot of side `from` through a layer's warp into the other picture; null = outside the mesh */
function mapThrough(P: MorphPair, L: RigLayer, M: LayerMesh, from: Side, x: number, y: number): [number, number] | null {
  const Pf = from === 0 ? M.posA : M.posB, Q = from === 0 ? M.posB : M.posA;
  const hit = triAtPoint(M, Pf, x, y);
  if (!hit) return null;
  const T = M.tris, i = [T[hit.k * 3], T[hit.k * 3 + 1], T[hit.k * 3 + 2]], l = hit.l;
  const G = L.flow ? flowFrom(P, from, L) : null;
  const ax = l[0] * Q[i[0] * 2] + l[1] * Q[i[1] * 2] + l[2] * Q[i[2] * 2], ay = l[0] * Q[i[0] * 2 + 1] + l[1] * Q[i[1] * 2 + 1] + l[2] * Q[i[2] * 2 + 1];
  if (G) {
    // as the render does it: the flow corrected onto the corners, fading out towards straight edges
    const C = corrections(M, G, from);
    const [dx, dy] = flowAt(G, x, y), w = flowWeight(M, hit.k, l, confAt(G, x, y));
    const fx = x + dx + l[0] * C[i[0] * 2] + l[1] * C[i[1] * 2] + l[2] * C[i[2] * 2], fy = y + dy + l[0] * C[i[0] * 2 + 1] + l[1] * C[i[1] * 2 + 1] + l[2] * C[i[2] * 2 + 1];
    return [ax + w * (fx - ax), ay + w * (fy - ay)];
  }
  return [ax, ay];
}

/**
 * Best guess for where a spot of side `s` sits in the other picture: the layer's own warp (its mesh + flow), else a
 * full-frame layer's, else the plain optical flow, else the same spot of the frame.
 */
export function suggestSpot(P: MorphPair, L: RigLayer, s: Side, x: number, y: number): [number, number] {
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
    L.seams = L.seams.filter(([x, y]) => !del.has(x) && !del.has(y));
    for (const k of Object.keys(L.lines)) if (k.split(',').some((v) => del.has(Number(v)))) delete L.lines[k];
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

/** a layer's pixels for side s: its own (edited canvas / saved picture), else the picture itself; null while loading */
export function pixSource(P: MorphPair, L: RigLayer, s: Side): { src: HTMLCanvasElement | HTMLImageElement; ver: number; own: boolean } | null {
  const file = srcOf(P, s);
  const p = pixMap(P.D).get(pk(L.id, file));
  if (p) return { src: p.cv, ver: p.ver, own: true };
  if (L.pix.includes(file)) { const im = imageFor(pixRef(P.D, L.id, file)); return im ? { src: im, ver: 0, own: true } : null; }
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
  const url = (k: string) => { const [layer, src] = k.split('\n'); return `/api/morph/file?rig=${encodeURIComponent(D.id)}&layer=${encodeURIComponent(layer)}&file=${encodeURIComponent(pixFile(src))}`; };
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
export const pixDirty = (D: RigDoc) => [...pixMap(D).values()].some((p) => p.dirty) || !!dropped.get(D)?.size;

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
// Per layer, back → front (drawOrder: each picture's depth, interpolated), each drawn "over" what's behind:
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
  /** 1 × 1 white: validity where a layer has none */
  white: WebGLTexture;
  quad: WebGLBuffer;
  fbs: { w: number; h: number; fb: [WebGLFramebuffer, WebGLFramebuffer]; tex: WebGLTexture[]; rb: WebGLRenderbuffer } | null;
  /** the outline polygon of the layer being drawn (stencil) */
  obuf: WebGLBuffer;
  texs: WeakMap<object, { t: WebGLTexture; ver: number }>;
}
let G: RGL | null = null;
const VS = `#version 300 es
in vec2 aA; in vec2 aB; in float aM; uniform vec2 uRes; uniform vec2 uSA; uniform vec2 uSB; uniform float uE; uniform mat3 uMA; uniform mat3 uMB;
out vec2 vA; out vec2 vB; out float vM;
void main(){
  vec2 p = mix((uMA * vec3(aA, 1.0)).xy, (uMB * vec3(aB, 1.0)).xy, uE) / uRes;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
  vA = aA / uSA; vB = aB / uSB; vM = aM;
}`;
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
    gl.bindAttribLocation(p, 0, 'aA'); gl.bindAttribLocation(p, 1, 'aB'); gl.bindAttribLocation(p, 2, 'aM');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    return p;
  };
  const pS = link(VS, `#version 300 es
precision highp float; uniform sampler2D uTA; uniform sampler2D uTB; in vec2 vA; in vec2 vB; in float vM; out vec4 o;
void main(){ o = vM < 1.5 ? texture(uTA, vA) : texture(uTB, vB); }`);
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
precision highp float; uniform sampler2D uCA; uniform sampler2D uMA; uniform sampler2D uCB; uniform sampler2D uMB; uniform float uD; out vec4 o;
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec4 ma = texelFetch(uMA, q, 0), mb = texelFetch(uMB, q, 0);
  float ca = ma.r, cb = mb.r;
  float ba = ma.b - ma.g, bb = mb.b - mb.g;
  float bias = (ca > 0.5 && cb > 0.5) ? mix(ba, bb, uD) : (ca > 0.5 ? ba : bb);
  float dd = bias < 0.0 ? mix(uD, 0.0, -bias) : mix(uD, 1.0, bias);
  float wa = (1.0 - dd) * ca, wb = dd * cb, s = wa + wb;
  vec4 A = texelFetch(uCA, q, 0), B = texelFetch(uCB, q, 0);
  if (s < 1e-4) {
    if (ca > 0.5) o = A; else if (cb > 0.5) o = B; else discard;
    return;
  }
  // shape: alpha by the dissolve; colour: by the dissolve × what each picture really saw (validity) × its alpha
  float alpha = (A.a * wa + B.a * wb) / s;
  float ka = wa * ma.a * A.a, kb = wb * mb.a * B.a;
  vec3 rgb = ka + kb > 1e-5 ? (A.rgb * (wa * ma.a) + B.rgb * (wb * mb.a)) / (ka + kb) : (A.rgb * wa + B.rgb * wb) / max(A.a * wa + B.a * wb, 1e-5);
  o = vec4(rgb * alpha, alpha);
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
  G = { canvas, gl, pS, pT, pC, pW, white, quad, fbs: null, obuf: gl.createBuffer()!, texs: new WeakMap() };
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
 * (corrected so the corners land on their points). Holds the triangles that picture contributes: its single-picture
 * ones first (count nSingle), then the cross-dissolving ones.
 */
interface Geo { key: string; buf: WebGLBuffer; n: number; nSingle: number }
const geoms = new WeakMap<MorphPair, Map<string, Geo>>();
function layerGeom(g: RGL, P: MorphPair, L: RigLayer, space: Side): Geo | null {
  let c = geoms.get(P);
  if (!c) geoms.set(P, (c = new Map()));
  const Gf = L.flow ? flowFrom(P, space, L) : null;
  const key = `${P.D.ver}|${Gf ? Gf.data.length : 0}`;
  const hit = c.get(`${L.id}|${space}`);
  if (hit && hit.key === key) return hit;
  const M = layerMesh(P, L);
  const T = M.tris, nt = T.length / 3;
  if (!nt) return null;
  const Pp = space === 0 ? M.posA : M.posB, Q = space === 0 ? M.posB : M.posA;
  const C = Gf ? corrections(M, Gf, space) : null;
  const own = space === 0 ? 1 : 2, skip = space === 0 ? 2 : 1;
  const modes = Array.from({ length: nt }, (_, k) => texMode(P, L, triKey(M, k)));
  // soft changes: per point, −1 (A only) … +1 (B only). A dissolving triangle blends between its corners' values, so the
  // pictures fade into each other instead of switching at a triangle's edge
  const vw = vertexWeights(P, L, M);
  // the mesh's edge stays straight (an outline, or the picture's frame), and so do straight lines: the flow fades out
  // towards them (M.fade)
  const order = Array.from({ length: nt }, (_, k) => k).filter((k) => modes[k] !== skip).sort((x, y) => (modes[x] === own ? 0 : 1) - (modes[y] === own ? 0 : 1));
  let maxE = 0;
  for (const k of order)
    for (let e = 0; e < 3; e++) { const i = T[k * 3 + e], j = T[k * 3 + ((e + 1) % 3)]; maxE = Math.max(maxE, Math.hypot(Pp[i * 2] - Pp[j * 2], Pp[i * 2 + 1] - Pp[j * 2 + 1])); }
  const N = C ? Math.max(1, Math.min(16, Math.ceil(maxE / 16))) : 1;
  // the dissolving triangles also go in once plainly (no flow) before their flow version: drawn into the pass targets
  // without blending, the flow version covers them — except where the flow folds over itself and leaves a gap
  const plain = C ? order.filter((k) => modes[k] !== own) : [];
  const out = new Float32Array((order.length * N * N + plain.length) * 3 * 5);
  let o = 0, nSingle = 0;
  const plainTris = () => {
    for (const k of plain)
      for (let c = 0; c < 3; c++) {
        const i = T[k * 3 + c];
        if (space === 0) { out[o++] = Pp[i * 2]; out[o++] = Pp[i * 2 + 1]; out[o++] = Q[i * 2]; out[o++] = Q[i * 2 + 1]; } else { out[o++] = Q[i * 2]; out[o++] = Q[i * 2 + 1]; out[o++] = Pp[i * 2]; out[o++] = Pp[i * 2 + 1]; }
        out[o++] = vw[i];
      }
  };
  if (!order.some((k) => modes[k] === own)) plainTris();
  const gv = new Float32Array((((N + 1) * (N + 2)) / 2) * 5);
  const gi = (r: number, q: number) => (r * (2 * N + 3 - r)) / 2 + q; // grid point (r, q), q ≤ N − r
  for (const k of order) {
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
          const w = flowWeight(M, k, [l0, l1, l2], confAt(Gf, px, py));
          qx += w * (px + dx + l0 * C[i0 * 2] + l1 * C[i1 * 2] + l2 * C[i2 * 2] - qx);
          qy += w * (py + dy + l0 * C[i0 * 2 + 1] + l1 * C[i1 * 2 + 1] + l2 * C[i2 * 2 + 1] - qy);
        }
        const j = gi(r, q) * 5;
        if (space === 0) { gv[j] = px; gv[j + 1] = py; gv[j + 2] = qx; gv[j + 3] = qy; } else { gv[j] = qx; gv[j + 1] = qy; gv[j + 2] = px; gv[j + 3] = py; }
        gv[j + 4] = m ? m : l0 * vw[i0] + l1 * vw[i1] + l2 * vw[i2];
      }
    const put = (r: number, q: number) => { const j = gi(r, q) * 5; out[o++] = gv[j]; out[o++] = gv[j + 1]; out[o++] = gv[j + 2]; out[o++] = gv[j + 3]; out[o++] = gv[j + 4]; };
    for (let r = 0; r < N; r++)
      for (let q = 0; q < N - r; q++) {
        put(r, q); put(r + 1, q); put(r, q + 1);
        if (q < N - r - 1) { put(r + 1, q); put(r + 1, q + 1); put(r, q + 1); }
      }
    if (m === own) {
      nSingle = o / 5;
      // the last single-picture triangle: the dissolving ones start here, the plain copies first
      if (order[order.indexOf(k) + 1] === undefined || modes[order[order.indexOf(k) + 1]] !== own) plainTris();
    }
  }
  const gl = g.gl;
  const buf = hit?.buf ?? gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, o), gl.STATIC_DRAW);
  const res = { key, buf, n: o / 5, nSingle };
  c.set(`${L.id}|${space}`, res);
  return res;
}

const m3 = (M: DOMMatrix) => [M.a, M.b, 0, M.c, M.d, 0, M.e, M.f, 1];

/**
 * Draw the pair at warp amount e (0..1) and dissolve d (0..1) into ctx; `toPxA` / `toPxB` map each picture's px → ctx
 * pixels (where it sits at its own end). `hidden` = layer ids left out (the editor's eye toggles). Returns false while
 * pixels are still loading.
 */
export function drawRigPair(ctx: CanvasRenderingContext2D, P: MorphPair, e: number, d: number, toPxA: DOMMatrix, toPxB: DOMMatrix, hidden?: Set<string>): boolean {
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
  const bind5 = (buf: WebGLBuffer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
  };
  let ok = true;
  for (const L of drawOrder(P, e)) {
    if (hidden?.has(L.id) || !layerDraws(P, L)) continue;
    const ta = layerTex(P, L, 0, pixSource(P, L, 0)), tb = layerTex(P, L, 1, pixSource(P, L, 1));
    if (!ta || !tb) { ok = false; continue; }
    const gA = layerGeom(g, P, L, 0), gB = layerGeom(g, P, L, 1);
    if (!gA && !gB) continue;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, ta.src, ta.ver));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, tb.src, tb.ver));
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, ta.valid ? tex(g, ta.valid, ta.ver) : g.white);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, tb.valid ? tex(g, tb.valid, tb.ver) : g.white);
    // an outlined layer is clipped to its outline (where it is now): nothing outside it, whatever the mesh does —
    // unless it's matted: then its alpha is the edge (the outline only bounds the mesh)
    const M = layerMesh(P, L);
    const clip = M.outline.length >= 3 && !ta.masked ? M.outline : null;
    let fan = 0;
    if (clip) {
      const v = new Float32Array((clip.length - 2) * 3 * 5);
      let o = 0;
      const put = (i: number) => { v[o++] = M.posA[i * 2]; v[o++] = M.posA[i * 2 + 1]; v[o++] = M.posB[i * 2]; v[o++] = M.posB[i * 2 + 1]; v[o++] = 0; };
      for (let k = 1; k < clip.length - 1; k++) { put(clip[0]); put(clip[k]); put(clip[k + 1]); }
      gl.bindBuffer(gl.ARRAY_BUFFER, g.obuf);
      gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW);
      fan = o / 5;
    }
    /** stencil = the outline's winding (non-zero = inside), then only draw inside it */
    const stencilClip = () => {
      if (!clip) { gl.disable(gl.STENCIL_TEST); return; }
      gl.enable(gl.STENCIL_TEST);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      gl.stencilFunc(gl.ALWAYS, 0, 0xff);
      gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
      gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
      bind5(g.obuf);
      gl.drawArrays(gl.TRIANGLES, 0, fan);
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    };
    // 1. single-picture triangles, under the dissolve
    setup(g.pS);
    stencilClip();
    for (const geo of [gA, gB]) if (geo && geo.nSingle) { bind5(geo.buf); gl.drawArrays(gl.TRIANGLES, 0, geo.nSingle); }
    // 2. the dissolve: each picture's pass into its target (no blending: coverage + validity are written as they are),
    //    then blended
    if ((gA?.n ?? 0) > (gA?.nSingle ?? 0) || (gB?.n ?? 0) > (gB?.nSingle ?? 0)) {
      setup(g.pT);
      gl.uniform1i(gl.getUniformLocation(g.pT, 'uVA'), 6);
      gl.uniform1i(gl.getUniformLocation(g.pT, 'uVB'), 7);
      gl.disable(gl.BLEND);
      ([gA, gB] as const).forEach((geo, s) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, F.fb[s]);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        if (!geo || geo.n <= geo.nSingle) return;
        stencilClip();
        gl.uniform1i(gl.getUniformLocation(g.pT, 'uSrc'), s);
        bind5(geo.buf);
        gl.drawArrays(gl.TRIANGLES, geo.nSingle, geo.n - geo.nSingle);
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
      gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.quad);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }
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

/**
 * A picture of side `from` (its px, any canvas / image of that size) carried into side `to` through layer L's warp
 * (warpLayer): a canvas of `to`'s size, transparent where the mesh doesn't reach. Straight from the GPU, premultiplied.
 */
export function warpInto(P: MorphPair, L: RigLayer, to: Side, src: HTMLCanvasElement | HTMLImageElement, ver: number): HTMLCanvasElement {
  const K = warpLayer(P, L), from: Side = to === 0 ? 1 : 0;
  const g = rgl(), gl = g.gl, { w, h } = P.pics[to];
  if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(g.pW);
  const u = (k: string) => gl.getUniformLocation(g.pW, k);
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  gl.uniform2f(u('uRes'), w, h);
  gl.uniform2f(u('uSA'), P.pics[0].w, P.pics[0].h);
  gl.uniform2f(u('uSB'), P.pics[1].w, P.pics[1].h);
  gl.uniform1f(u('uE'), to);
  gl.uniformMatrix3fv(u('uMA'), false, I);
  gl.uniformMatrix3fv(u('uMB'), false, I);
  gl.uniform1i(u('uTA'), 0);
  gl.uniform1i(u('uSrc'), from);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex(g, src, ver));
  // both pictures' geometry (each holds the triangles its texture mode gives it): the target's first, the source's over it
  for (const s of [to, from] as Side[]) {
    const geo = layerGeom(g, P, K, s);
    if (!geo) continue;
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.buf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
    gl.drawArrays(gl.TRIANGLES, 0, geo.n);
  }
  gl.enable(gl.BLEND);
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  out.getContext('2d')!.drawImage(g.canvas, 0, 0);
  return out;
}

/** a transition's in-between at progress x (0..1) with its settings; false while something is still loading */
export function drawMorph(ctx: CanvasRenderingContext2D, P: MorphPair, x: number, tp: Record<string, unknown>, toPxA: DOMMatrix, toPxB: DOMMatrix): boolean {
  const { e, d } = morphAmounts(x, tp);
  try { return drawRigPair(ctx, P, e, d, toPxA, toPxB); } catch (err) { console.error('[mvgen] morph failed', err); return true; }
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
