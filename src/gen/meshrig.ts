// Manual morph mesh ("mesh: manual" on a Morph transition): an alternative to the landmark mesh, built only from points
// the user places (face tracking can suggest some, optionally). Stored in faces.edit.json beside the face set (`rig`).
//
//  layers   bottom → top, in any order. Every layer has its own points + mesh, an optional outline (the mesh stays
//           inside it; none = the whole frame, anchored at the picture edges), seams (forced edges) and optionally its
//           own pixels per picture (painted / pasted; else the picture itself).
//  points   per picture a position + whether it was placed by hand there (1) or suggested (0)
//  triangles per pair, each triangle's texture: both pictures (A → B cross-dissolve, default) or one of them only (for
//           the side of a face that turns away: it keeps its own pixels instead of fading into what's behind it)
//  inside   a triangle the pixels follow the optical flow (layer option), corrected so the corners land exactly where
//           the points are; without flow a triangle is a plain affine warp.
import { cdt } from '../core/cdt';
import { bump, imageFor } from './assets';
import { faceMesh, facePoints, flowAt, markChanged, type FaceSet } from './facemorph';

export interface RigPt { id: number; layer: string; at: Record<string, [number, number, number]>; lm?: number }
export interface RigLayer {
  id: string;
  name: string;
  /** pixels inside each triangle follow the optical flow (corrected to the corners) */
  flow: boolean;
  /** point ids, a closed loop: the layer's shape (fewer than 3 = the whole frame) */
  outline: number[];
  /** forced mesh edges (point ids; -1 … -16 = the picture-edge anchors of a layer without an outline) */
  seams: [number, number][];
  /** pictures (file names) this layer has its own pixels for: <set>/_phantasma/layers/<layer>/<name>.png */
  pix: string[];
}
export interface Rig {
  next: number;
  layers: RigLayer[];
  pts: RigPt[];
  /** per pair ("fileA|fileB", sorted) → "<layer>:<tri key>" → the picture (file) the triangle takes its pixels from */
  tex: Record<string, Record<string, string>>;
}

const MAIN = 'main';
export function rigOf(S: FaceSet): Rig {
  S.edits ??= { faces: {} };
  const r = (S.edits.rig ??= { next: 1, layers: [], pts: [], tex: {} });
  if (!r.layers.length) r.layers.push({ id: MAIN, name: 'main', flow: true, outline: [], seams: [], pix: [] });
  r.tex ??= {};
  return r;
}
export const hasRig = (S: FaceSet) => !!S.edits?.rig;
export const layerOf = (S: FaceSet, id: string) => rigOf(S).layers.find((l) => l.id === id) ?? rigOf(S).layers[0];
/** a layer whose outline holds at least 3 points placed in both pictures of the pair (else it covers the whole frame) */
export function outlined(S: FaceSet, L: RigLayer, a: number, b: number) {
  const fa = S.files[a], fb = S.files[b];
  let n = 0;
  for (const id of L.outline) { const p = rigOf(S).pts.find((q) => q.id === id); if (p?.at[fa] && p.at[fb]) n++; }
  return n >= 3;
}
const r2 = (v: number) => +v.toFixed(2);

// ---- layers ---------------------------------------------------------------------------------------------------------
export function addLayer(S: FaceSet, name?: string): RigLayer {
  const R = rigOf(S);
  let k = R.layers.length;
  while (R.layers.some((l) => l.id === `l${k}`)) k++;
  const L: RigLayer = { id: `l${k}`, name: name ?? `layer ${k}`, flow: true, outline: [], seams: [], pix: [] };
  R.layers.push(L);
  markChanged(S);
  return L;
}
export function deleteLayer(S: FaceSet, id: string) {
  const R = rigOf(S);
  if (R.layers.length <= 1) return;
  R.layers = R.layers.filter((l) => l.id !== id);
  R.pts = R.pts.filter((p) => p.layer !== id);
  for (const t of Object.values(R.tex)) for (const k of Object.keys(t)) if (k.startsWith(`${id}:`)) delete t[k];
  // its edited pixels stay in memory (undo brings the layer back with them); save skips layers that are gone
  markChanged(S);
}
/** move a layer up (+1) / down (−1) in the stack */
export function moveLayer(S: FaceSet, id: string, d: number) {
  const R = rigOf(S);
  const i = R.layers.findIndex((l) => l.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= R.layers.length) return;
  [R.layers[i], R.layers[j]] = [R.layers[j], R.layers[i]];
  markChanged(S);
}
export function setLayer(S: FaceSet, id: string, patch: Partial<Pick<RigLayer, 'name' | 'flow'>>) {
  Object.assign(layerOf(S, id), patch);
  markChanged(S);
}

// ---- the mesh of a layer, for a pair ----------------------------------------------------------------------------------
/** fixed anchors along the picture edges (layers without an outline): ids −1 … −16 */
function borders(S: FaceSet): number[] {
  const o: number[] = [], K = 4;
  for (let i = 0; i < K; i++) o.push((S.w * i) / K, 0, S.w, (S.h * i) / K, S.w - (S.w * i) / K, S.h, 0, S.h - (S.h * i) / K);
  return o;
}

export interface LayerMesh {
  /** vertex point ids (negative = picture-edge anchor) */
  ids: number[];
  posA: Float32Array;
  posB: Float32Array;
  tris: Uint32Array;
  /** seams + outline edges that made it in (vertex index pairs) */
  seams: [number, number][];
  /** the outline loop (vertex indices), when the layer has one */
  outline: number[];
  /** outline edges that couldn't be forced into the mesh (the outline crosses itself / a seam) */
  broken: number;
}
const meshes = new WeakMap<FaceSet, { ver: number; m: Map<string, LayerMesh> }>();

function inPoly(P: ArrayLike<number>, loop: number[], x: number, y: number) {
  let ins = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = P[loop[i] * 2], yi = P[loop[i] * 2 + 1], xj = P[loop[j] * 2], yj = P[loop[j] * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

/** a layer's mesh for pictures a → b: its points placed in both, triangulated (constrained Delaunay at the halfway spots) */
export function layerMesh(S: FaceSet, L: RigLayer, a: number, b: number): LayerMesh {
  let c = meshes.get(S);
  if (!c || c.ver !== (S.ver ?? 0)) meshes.set(S, (c = { ver: S.ver ?? 0, m: new Map() }));
  const key = `${L.id}|${a}|${b}`;
  const hit = c.m.get(key);
  if (hit) return hit;
  const R = rigOf(S), fa = S.files[a], fb = S.files[b];
  const ids: number[] = [], pa: number[] = [], pb: number[] = [];
  if (!outlined(S, L, a, b)) {
    // no outline: the whole frame (anchored at the picture edges)
    const bd = borders(S);
    for (let i = 0; i < bd.length / 2; i++) { ids.push(-1 - i); pa.push(bd[i * 2], bd[i * 2 + 1]); pb.push(bd[i * 2], bd[i * 2 + 1]); }
  }
  for (const p of R.pts) {
    if (p.layer !== L.id) continue;
    const qa = p.at[fa], qb = p.at[fb];
    if (!qa || !qb) continue;
    ids.push(p.id); pa.push(qa[0], qa[1]); pb.push(qb[0], qb[1]);
  }
  const ix = new Map(ids.map((id, i) => [id, i]));
  const outline = L.outline.map((id) => ix.get(id)).filter((i): i is number => i !== undefined);
  const out: LayerMesh = { ids, posA: Float32Array.from(pa), posB: Float32Array.from(pb), tris: new Uint32Array(0), seams: [], outline, broken: 0 };
  if (ids.length >= 3) {
    const mid = pa.map((v, i) => (v + pb[i]) / 2);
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
  }
  c.m.set(key, out);
  return out;
}
const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);

/** a triangle's key (its three point ids, sorted) */
export const triKey = (M: LayerMesh, k: number) => [M.ids[M.tris[k * 3]], M.ids[M.tris[k * 3 + 1]], M.ids[M.tris[k * 3 + 2]]].sort((x, y) => x - y).join(',');
export const pairKey = (S: FaceSet, a: number, b: number) => [S.files[a], S.files[b]].sort().join('|');

/**
 * a texture-mode key: a triangle ("i,j,k" point ids, sorted) = a hard change; an edge ("i,j") or a point ("i") = a soft one,
 * blended across the triangles around it (see layerGeom)
 */
export const edgeKey = (M: LayerMesh, i: number, j: number) => [M.ids[i], M.ids[j]].sort((x, y) => x - y).join(',');
export const pointKey = (M: LayerMesh, i: number) => String(M.ids[i]);
/** every texture-mode entry of a layer for pair a → b: [key, mode] */
export function texEntries(S: FaceSet, L: RigLayer, a: number, b: number): [string, 1 | 2][] {
  const t = S.edits?.rig?.tex?.[pairKey(S, a, b)];
  if (!t) return [];
  const out: [string, 1 | 2][] = [];
  for (const [k, f] of Object.entries(t)) if (k.startsWith(`${L.id}:`)) out.push([k.slice(L.id.length + 1), f === S.files[a] ? 1 : 2]);
  return out;
}

/** per mesh point, the soft texture pull: −1 (A only) … +1 (B only); an edge counts for both its ends */
export function vertexWeights(S: FaceSet, L: RigLayer, a: number, b: number, M: LayerMesh): Float32Array {
  const vw = new Float32Array(M.ids.length);
  const ix = new Map(M.ids.map((id, i) => [String(id), i]));
  for (const [k, m] of texEntries(S, L, a, b)) {
    const parts = k.split(',');
    if (parts.length > 2) continue;
    for (const id of parts) { const i = ix.get(id); if (i !== undefined) vw[i] += m === 1 ? -1 : 1; }
  }
  for (let i = 0; i < vw.length; i++) vw[i] = Math.max(-1, Math.min(1, vw[i]));
  return vw;
}

/** where a triangle takes its pixels from: 0 = both (cross-dissolve), 1 = picture a only, 2 = picture b only */
export function texMode(S: FaceSet, L: RigLayer, a: number, b: number, tk: string): 0 | 1 | 2 {
  const f = S.edits?.rig?.tex?.[pairKey(S, a, b)]?.[`${L.id}:${tk}`];
  return f === S.files[a] ? 1 : f === S.files[b] ? 2 : 0;
}
export function setTexMode(S: FaceSet, L: RigLayer, a: number, b: number, tk: string, m: 0 | 1 | 2) {
  const R = rigOf(S), pk = pairKey(S, a, b);
  const t = (R.tex[pk] ??= {});
  const k = `${L.id}:${tk}`;
  if (m === 0) delete t[k]; else t[k] = S.files[m === 1 ? a : b];
  if (!Object.keys(t).length) delete R.tex[pk];
  markChanged(S);
}

/** the triangle of mesh positions P (side) containing (x, y) + its barycentric weights, or null */
export function triAtPoint(M: LayerMesh, P: Float32Array, x: number, y: number): { k: number; l: [number, number, number] } | null {
  const T = M.tris;
  for (let k = 0; k < T.length / 3; k++) {
    const i0 = T[k * 3], i1 = T[k * 3 + 1], i2 = T[k * 3 + 2];
    const ax = P[i0 * 2], ay = P[i0 * 2 + 1], bx = P[i1 * 2], by = P[i1 * 2 + 1], cx = P[i2 * 2], cy = P[i2 * 2 + 1];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, l3 = 1 - l1 - l2;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return { k, l: [l1, l2, l3] };
  }
  return null;
}

/** per vertex: what to add to the optical flow so the vertex lands on its point (0 at the picture-edge anchors) */
function corrections(S: FaceSet, M: LayerMesh, from: 0 | 1, fa: number, fb: number): Float32Array {
  const P = from === 0 ? M.posA : M.posB, Q = from === 0 ? M.posB : M.posA;
  const f1 = from === 0 ? fa : fb, f2 = from === 0 ? fb : fa;
  const r = new Float32Array(P.length);
  for (let i = 0; i < M.ids.length; i++) {
    if (M.ids[i] < 0) continue;
    const [dx, dy] = flowAt(S, f1, f2, P[i * 2], P[i * 2 + 1]);
    r[i * 2] = Q[i * 2] - P[i * 2] - dx; r[i * 2 + 1] = Q[i * 2 + 1] - P[i * 2 + 1] - dy;
  }
  return r;
}

/** map a point of picture `from` (0 = a, 1 = b) through a layer's warp to the other picture; null = outside the mesh */
function mapThrough(S: FaceSet, L: RigLayer, M: LayerMesh, a: number, b: number, from: 0 | 1, x: number, y: number): [number, number] | null {
  const P = from === 0 ? M.posA : M.posB, Q = from === 0 ? M.posB : M.posA;
  const hit = triAtPoint(M, P, x, y);
  if (!hit) return null;
  const T = M.tris, i = [T[hit.k * 3], T[hit.k * 3 + 1], T[hit.k * 3 + 2]], l = hit.l;
  if (L.flow && S.flow) {
    const C = corrections(S, M, from, a, b);
    const [dx, dy] = flowAt(S, from === 0 ? a : b, from === 0 ? b : a, x, y);
    return [x + dx + l[0] * C[i[0] * 2] + l[1] * C[i[1] * 2] + l[2] * C[i[2] * 2], y + dy + l[0] * C[i[0] * 2 + 1] + l[1] * C[i[1] * 2 + 1] + l[2] * C[i[2] * 2 + 1]];
  }
  return [l[0] * Q[i[0] * 2] + l[1] * Q[i[1] * 2] + l[2] * Q[i[2] * 2], l[0] * Q[i[0] * 2 + 1] + l[1] * Q[i[1] * 2 + 1] + l[2] * Q[i[2] * 2 + 1]];
}

/**
 * Best guess for where a spot of picture f sits in picture `other`: the layer's own warp (its mesh + flow), else a
 * full-frame layer's, else the plain optical flow.
 */
export function suggestSpot(S: FaceSet, L: RigLayer, f: number, other: number, x: number, y: number): [number, number] {
  const a = Math.min(f, other), b = Math.max(f, other), from: 0 | 1 = f === a ? 0 : 1;
  // then the full-frame layers (no outline), bottom first
  for (const K of [L, ...rigOf(S).layers.filter((x) => x !== L && !outlined(S, x, a, b))]) {
    const M = layerMesh(S, K, a, b);
    if (M.tris.length) { const q = mapThrough(S, K, M, a, b, from, x, y); if (q) return q; }
  }
  const [dx, dy] = flowAt(S, f, other, x, y);
  return [x + dx, y + dy];
}

// ---- points -----------------------------------------------------------------------------------------------------------
/** a new point of layer L at (x, y) in picture f; picture `other` gets the suggested spot (shown red until placed) */
export function addRigPt(S: FaceSet, L: RigLayer, f: number, other: number, x: number, y: number): number {
  const R = rigOf(S);
  const [qx, qy] = suggestSpot(S, L, f, other, x, y);
  const id = R.next++;
  R.pts.push({ id, layer: L.id, at: { [S.files[f]]: [r2(x), r2(y), 1], ...(other !== f ? { [S.files[other]]: [r2(qx), r2(qy), 0] } : {}) } });
  markChanged(S);
  return id;
}
/** move point id in picture f (placed by hand there, unless `placed` = false) */
export function moveRigPt(S: FaceSet, id: number, f: number, p: [number, number], placed = true) {
  const q = rigOf(S).pts.find((c) => c.id === id);
  if (!q) return;
  q.at[S.files[f]] = [r2(p[0]), r2(p[1]), placed ? 1 : (q.at[S.files[f]]?.[2] ?? 0)];
  markChanged(S);
}
export function deleteRigPts(S: FaceSet, ids: number[]) {
  const R = rigOf(S), del = new Set(ids);
  R.pts = R.pts.filter((p) => !del.has(p.id));
  for (const L of R.layers) {
    L.outline = L.outline.filter((i) => !del.has(i));
    L.seams = L.seams.filter(([x, y]) => !del.has(x) && !del.has(y));
  }
  markChanged(S);
}
/** points of the pair's pictures known in only one of them get a suggested spot in the other */
export function ensureRig(S: FaceSet, a: number, b: number) {
  const R = S.edits?.rig;
  if (!R) return;
  let n = 0;
  for (const p of R.pts) {
    const L = layerOf(S, p.layer), qa = p.at[S.files[a]], qb = p.at[S.files[b]];
    if (qa && !qb) { const q = suggestSpot(S, L, a, b, qa[0], qa[1]); p.at[S.files[b]] = [r2(q[0]), r2(q[1]), 0]; n++; markChanged(S); }
    if (qb && !qa) { const q = suggestSpot(S, L, b, a, qb[0], qb[1]); p.at[S.files[a]] = [r2(q[0]), r2(q[1]), 0]; n++; markChanged(S); }
  }
  return n; // (each placed point re-meshes before the next is suggested: later ones follow the earlier ones)
}
/**
 * after moving points in picture f: where they are still only suggested in `other`, suggest again (from the mesh
 * without them, so they don't follow themselves)
 */
export function resuggest(S: FaceSet, ids: number[], f: number, other: number) {
  const fo = S.files[other], ff = S.files[f], want = new Set(ids);
  const todo = rigOf(S).pts.filter((p) => want.has(p.id) && p.at[ff] && (!p.at[fo] || p.at[fo][2] === 0));
  if (!todo.length || f === other) return;
  for (const p of todo) delete p.at[fo];
  markChanged(S);
  for (const p of todo) { const q = p.at[ff]; const s = suggestSpot(S, layerOf(S, p.layer), f, other, q[0], q[1]); p.at[fo] = [r2(s[0]), r2(s[1]), 0]; }
  markChanged(S);
}
export function toggleRigSeam(S: FaceSet, L: RigLayer, x: number, y: number, on: boolean) {
  const k = ek(x, y);
  L.seams = L.seams.filter(([p, q]) => ek(p, q) !== k);
  if (on && x !== y) L.seams.push([x, y]);
  markChanged(S);
}
export function setOutline(S: FaceSet, L: RigLayer, ids: number[]) {
  L.outline = ids;
  markChanged(S);
}

/** face tracking as a starting point: points on the feature outlines of a region (or all), in both pictures */
export function suggestLandmarks(S: FaceSet, L: RigLayer, a: number, b: number, region: string): number {
  const R = rigOf(S);
  const regions = region === 'all' ? Object.keys(S.edges ?? {}) : [region];
  const lms = new Set<number>();
  for (const r of regions) {
    const es = S.edges?.[r];
    if (es?.length) for (const [p, q] of es) { lms.add(p); lms.add(q); }
    else for (const v of S.regions?.[r] ?? []) lms.add(v);
  }
  if (!lms.size) for (let v = 0; v < S.nLand; v++) lms.add(v);
  const A = facePoints(S, a), B = facePoints(S, b);
  let n = 0;
  for (const v of lms) {
    if (v >= S.nLand) continue;
    const have = R.pts.find((p) => p.layer === L.id && p.lm === v);
    if (have) {
      have.at[S.files[a]] ??= [r2(A[v * 2]), r2(A[v * 2 + 1]), 1];
      have.at[S.files[b]] ??= [r2(B[v * 2]), r2(B[v * 2 + 1]), 1];
      continue;
    }
    R.pts.push({ id: R.next++, layer: L.id, lm: v, at: { [S.files[a]]: [r2(A[v * 2]), r2(A[v * 2 + 1]), 1], [S.files[b]]: [r2(B[v * 2]), r2(B[v * 2 + 1]), 1] } });
    n++;
  }
  markChanged(S);
  return n;
}
export const hasLandmarks = (S: FaceSet) => S.nLand > 0 && faceMesh(S).length > 0;

// ---- layer pixels -------------------------------------------------------------------------------------------------------
interface Pix { cv: HTMLCanvasElement; ver: number; dirty: boolean }
const pixes = new WeakMap<FaceSet, Map<string, Pix>>();
/** files whose saved pixels were dropped (deleted on save) */
const dropped = new WeakMap<FaceSet, Set<string>>();
const pixMap = (S: FaceSet) => { let m = pixes.get(S); if (!m) pixes.set(S, (m = new Map())); return m; };
const base = (file: string) => file.replace(/\.[^.]+$/, '');
export const pixRef = (S: FaceSet, layer: string, file: string) => `${S.dir}/_phantasma/layers/${layer}/${base(file)}.png`;
/** every saved layer picture of a set (render preloader) */
export const rigPixRefs = (S: FaceSet) => (S.edits?.rig?.layers ?? []).flatMap((L) => L.pix.map((f) => pixRef(S, L.id, f)));

/** a layer's pixels for picture f: its own (edited canvas / saved picture), else the picture itself; null while loading */
export function pixSource(S: FaceSet, L: RigLayer, f: number): { src: HTMLCanvasElement | HTMLImageElement; ver: number; own: boolean } | null {
  const file = S.files[f];
  const p = pixMap(S).get(`${L.id}/${file}`);
  if (p) return { src: p.cv, ver: p.ver, own: true };
  if (L.pix.includes(file)) { const im = imageFor(pixRef(S, L.id, file)); return im ? { src: im, ver: 0, own: true } : null; }
  const im = imageFor(`${S.dir}/${file}`);
  return im ? { src: im, ver: 0, own: false } : null;
}

/** the editable canvas of a layer's pixels for picture f (made from what it shows now); null while loading */
export function pixCanvas(S: FaceSet, L: RigLayer, f: number): HTMLCanvasElement | null {
  const k = `${L.id}/${S.files[f]}`, m = pixMap(S);
  const have = m.get(k);
  if (have) return have.cv;
  const src = pixSource(S, L, f);
  if (!src) return null;
  const cv = document.createElement('canvas');
  cv.width = S.w; cv.height = S.h;
  cv.getContext('2d', { willReadFrequently: true })!.drawImage(src.src, 0, 0, S.w, S.h);
  m.set(k, { cv, ver: 1, dirty: false });
  return cv;
}
/** after drawing into pixCanvas: the layer now has its own pixels for f */
export function pixChanged(S: FaceSet, L: RigLayer, f: number) {
  const file = S.files[f], p = pixMap(S).get(`${L.id}/${file}`);
  if (!p) return;
  p.ver++; p.dirty = true;
  if (!L.pix.includes(file)) L.pix.push(file);
  dropped.get(S)?.delete(`${L.id}/${file}`);
  bump(); // pixels only: the meshes stay as they are
}
/** back to the picture itself (no own pixels) */
export function dropPix(S: FaceSet, L: RigLayer, f: number) {
  const file = S.files[f], k = `${L.id}/${file}`;
  pixMap(S).delete(k);
  if (L.pix.includes(file)) { L.pix = L.pix.filter((x) => x !== file); (dropped.get(S) ?? dropped.set(S, new Set()).get(S)!).add(k); }
  bump();
}
/** undo support: the pixels of a layer picture (null = none of its own) */
export function pixSnapshot(S: FaceSet, L: RigLayer, f: number): ImageData | null {
  const p = pixMap(S).get(`${L.id}/${S.files[f]}`);
  if (p) return p.cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, S.w, S.h);
  if (!L.pix.includes(S.files[f])) return null;
  const cv = pixCanvas(S, L, f);
  return cv ? cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, S.w, S.h) : null;
}
export function pixRestore(S: FaceSet, L: RigLayer, f: number, d: ImageData | null) {
  if (!d) { dropPix(S, L, f); return; }
  const cv = pixCanvas(S, L, f) ?? (() => {
    const c = document.createElement('canvas');
    c.width = S.w; c.height = S.h;
    pixMap(S).set(`${L.id}/${S.files[f]}`, { cv: c, ver: 1, dirty: true });
    return c;
  })();
  cv.getContext('2d')!.putImageData(d, 0, 0);
  pixChanged(S, L, f);
}

/** write the edited layer pictures (and remove dropped ones) */
export async function savePix(S: FaceSet) {
  const m = pixMap(S);
  const live = new Set(rigOf(S).layers.map((l) => l.id));
  for (const [k, p] of m) {
    if (!p.dirty || !live.has(k.slice(0, k.indexOf('/')))) continue;
    const [layer, file] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
    const blob = await new Promise<Blob>((res, rej) => p.cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
    const r = await fetch(`/api/faces/layer?dir=${encodeURIComponent(S.dir)}&layer=${encodeURIComponent(layer)}&file=${encodeURIComponent(base(file))}.png`, { method: 'PUT', body: blob });
    if (!r.ok) throw new Error(await r.text());
    p.dirty = false;
  }
  for (const k of dropped.get(S) ?? []) {
    const [layer, file] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
    await fetch(`/api/faces/layer?dir=${encodeURIComponent(S.dir)}&layer=${encodeURIComponent(layer)}&file=${encodeURIComponent(base(file))}.png`, { method: 'DELETE' });
  }
  dropped.get(S)?.clear();
}
export const pixDirty = (S: FaceSet) => [...pixMap(S).values()].some((p) => p.dirty) || !!dropped.get(S)?.size;

// ---- rendering ----------------------------------------------------------------------------------------------------------
// Per layer, bottom → top, each drawn "over" what's below:
//  1. single-picture triangles (A only / B only), straight onto the output — under the dissolve
//  2. the cross-dissolve: picture A's pass (its geometry built in A, pushed towards B) and B's pass (built in B, pushed
//     towards A) into two targets with a coverage mask, then blended per pixel (1 − d, d), where only one covers it
//     that one. Each pass is exact at its own end, so the hand-offs to the still pictures are seamless.
interface RGL {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  /** triangles → screen: texture by the vertex's mode (1 = A, 2 = B) */
  pS: WebGLProgram;
  /** triangles → a pass target (colour + coverage): texture uSrc */
  pT: WebGLProgram;
  /** the two pass targets → screen, blended */
  pC: WebGLProgram;
  quad: WebGLBuffer;
  fbs: { w: number; h: number; fb: [WebGLFramebuffer, WebGLFramebuffer]; tex: WebGLTexture[]; rb: WebGLRenderbuffer } | null;
  /** the outline polygon of the layer being drawn (stencil) */
  obuf: WebGLBuffer;
  texs: WeakMap<object, { t: WebGLTexture; ver: number }>;
}
let G: RGL | null = null;
const VS = `#version 300 es
in vec2 aA; in vec2 aB; in float aM; uniform vec2 uRes; uniform vec2 uSize; uniform float uE; uniform mat3 uM;
out vec2 vA; out vec2 vB; out float vM;
void main(){
  vec2 p = (uM * vec3(mix(aA, aB, uE), 1.0)).xy / uRes;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
  vA = aA / uSize; vB = aB / uSize; vM = aM;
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
precision highp float; uniform sampler2D uTA; uniform sampler2D uTB; uniform int uSrc; in vec2 vA; in vec2 vB; in float vM;
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oM;
void main(){ oC = uSrc == 0 ? texture(uTA, vA) : texture(uTB, vB); oM = vec4(1.0, max(-vM, 0.0), max(vM, 0.0), 1.0); }`);
  const pC = link(`#version 300 es
in vec2 aA; void main(){ gl_Position = vec4(aA, 0.0, 1.0); }`, `#version 300 es
precision highp float; uniform sampler2D uCA; uniform sampler2D uMA; uniform sampler2D uCB; uniform sampler2D uMB; uniform float uD; out vec4 o;
void main(){
  ivec2 q = ivec2(gl_FragCoord.xy);
  float ca = texelFetch(uMA, q, 0).r, cb = texelFetch(uMB, q, 0).r;
  vec4 ma = texelFetch(uMA, q, 0), mb = texelFetch(uMB, q, 0);
  float ba = ma.b - ma.g, bb = mb.b - mb.g;
  float bias = (ca > 0.5 && cb > 0.5) ? mix(ba, bb, uD) : (ca > 0.5 ? ba : bb);
  float dd = bias < 0.0 ? mix(uD, 0.0, -bias) : mix(uD, 1.0, bias);
  float wa = (1.0 - dd) * ca, wb = dd * cb, s = wa + wb;
  if (s < 1e-4) {
    if (ca > 0.5) o = texelFetch(uCA, q, 0); else if (cb > 0.5) o = texelFetch(uCB, q, 0); else discard;
    return;
  }
  o = (texelFetch(uCA, q, 0) * wa + texelFetch(uCB, q, 0) * wb) / s;
}`);
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  G = { canvas, gl, pS, pT, pC, quad, fbs: null, obuf: gl.createBuffer()!, texs: new WeakMap() };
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
  const tex: WebGLTexture[] = [];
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
      tex.push(t);
    }
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return f;
  }) as [WebGLFramebuffer, WebGLFramebuffer];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return (g.fbs = { w, h, fb, tex, rb });
}

/**
 * A layer's triangles as GPU geometry for pair a → b, built in picture `space` (0 = a, 1 = b): per vertex its spot in a
 * and in b + the texture mode. With flow, triangles are subdivided so the pixels inside follow the optical flow out of
 * that picture (corrected so the corners land on their points). Holds the triangles that picture contributes:
 * its single-picture ones first (count nSingle), then the cross-dissolving ones.
 */
interface Geo { ver: number; buf: WebGLBuffer; n: number; nSingle: number }
const geoms = new WeakMap<FaceSet, Map<string, Geo>>();
function layerGeom(g: RGL, S: FaceSet, L: RigLayer, a: number, b: number, space: 0 | 1): Geo | null {
  let c = geoms.get(S);
  if (!c) geoms.set(S, (c = new Map()));
  const key = `${L.id}|${a}|${b}|${space}`, ver = S.ver ?? 0;
  const hit = c.get(key);
  if (hit && hit.ver === ver) return hit;
  const M = layerMesh(S, L, a, b);
  const T = M.tris, nt = T.length / 3;
  if (!nt) return null;
  const flow = L.flow && !!S.flow;
  const P = space === 0 ? M.posA : M.posB, Q = space === 0 ? M.posB : M.posA;
  const C = flow ? corrections(S, M, space, a, b) : null;
  const f1 = space === 0 ? a : b, f2 = space === 0 ? b : a;
  const own = space === 0 ? 1 : 2, skip = space === 0 ? 2 : 1;
  const modes = Array.from({ length: nt }, (_, k) => texMode(S, L, a, b, triKey(M, k)));
  // soft changes: per point, −1 (A only) … +1 (B only); an edge counts for both its ends. A dissolving triangle blends between
  // its corners' values, so the pictures fade into each other instead of switching at a triangle's edge
  const vw = vertexWeights(S, L, a, b, M);
  // an outlined layer's edge stays straight: the flow fades out towards the mesh's boundary edges (one triangle only)
  const edgeN = new Map<string, number>();
  if (M.outline.length >= 3) for (let k = 0; k < T.length; k += 3) for (let e = 0; e < 3; e++) { const x = ek(T[k + e], T[k + ((e + 1) % 3)]); edgeN.set(x, (edgeN.get(x) ?? 0) + 1); }
  const order = Array.from({ length: nt }, (_, k) => k).filter((k) => modes[k] !== skip).sort((x, y) => (modes[x] === own ? 0 : 1) - (modes[y] === own ? 0 : 1));
  let maxE = 0;
  for (const k of order)
    for (let e = 0; e < 3; e++) { const i = T[k * 3 + e], j = T[k * 3 + ((e + 1) % 3)]; maxE = Math.max(maxE, Math.hypot(P[i * 2] - P[j * 2], P[i * 2 + 1] - P[j * 2 + 1])); }
  const N = flow ? Math.max(1, Math.min(16, Math.ceil(maxE / 16))) : 1;
  const out = new Float32Array(order.length * N * N * 3 * 5);
  let o = 0, nSingle = 0;
  const gv = new Float32Array((((N + 1) * (N + 2)) / 2) * 5);
  const gi = (r: number, q: number) => (r * (2 * N + 3 - r)) / 2 + q; // grid point (r, q), q ≤ N − r
  for (const k of order) {
    const m = modes[k];
    const i0 = T[k * 3], i1 = T[k * 3 + 1], i2 = T[k * 3 + 2];
    // boundary edge opposite vertex 0 / 1 / 2 (its barycentric weight is 0 along that edge)
    const bnd = edgeN.size ? [edgeN.get(ek(i1, i2)) === 1, edgeN.get(ek(i2, i0)) === 1, edgeN.get(ek(i0, i1)) === 1] : null;
    for (let r = 0; r <= N; r++)
      for (let q = 0; q <= N - r; q++) {
        const l1 = r / N, l2 = q / N, l0 = 1 - l1 - l2;
        const px = l0 * P[i0 * 2] + l1 * P[i1 * 2] + l2 * P[i2 * 2], py = l0 * P[i0 * 2 + 1] + l1 * P[i1 * 2 + 1] + l2 * P[i2 * 2 + 1];
        let qx: number, qy: number;
        qx = l0 * Q[i0 * 2] + l1 * Q[i1 * 2] + l2 * Q[i2 * 2];
        qy = l0 * Q[i0 * 2 + 1] + l1 * Q[i1 * 2 + 1] + l2 * Q[i2 * 2 + 1];
        if (C) {
          const [dx, dy] = flowAt(S, f1, f2, px, py);
          let w = 1;
          if (bnd) { const l = [l0, l1, l2]; for (let v = 0; v < 3; v++) if (bnd[v]) { const t = Math.min(1, l[v] / 0.35); w = Math.min(w, t * t * (3 - 2 * t)); } }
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
    if (m === own) nSingle = o / 5;
  }
  const gl = g.gl;
  const buf = hit?.buf ?? gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, o), gl.STATIC_DRAW);
  const res = { ver, buf, n: o / 5, nSingle };
  c.set(key, res);
  return res;
}

/**
 * Draw pair a → b at warp amount e (0..1) and dissolve d (0..1) into ctx; `toPx` maps source px → ctx pixels.
 * `hidden` = layer ids left out (the editor's eye toggles). Returns false while pixels are still loading.
 */
export function drawRigPair(ctx: CanvasRenderingContext2D, S: FaceSet, a: number, b: number, e: number, d: number, toPx: DOMMatrix, hidden?: Set<string>): boolean {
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
  const M3 = [toPx.a, toPx.b, 0, toPx.c, toPx.d, 0, toPx.e, toPx.f, 1];
  const setup = (p: WebGLProgram) => {
    gl.useProgram(p);
    const u = (k: string) => gl.getUniformLocation(p, k);
    gl.uniform2f(u('uRes'), w, h);
    gl.uniform2f(u('uSize'), S.w, S.h);
    gl.uniform1f(u('uE'), e);
    gl.uniformMatrix3fv(u('uM'), false, M3);
    gl.uniform1i(u('uTA'), 0);
    gl.uniform1i(u('uTB'), 1);
  };
  const bindGeo = (geo: Geo) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.buf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
  };
  let ok = true;
  for (const L of rigOf(S).layers) {
    if (hidden?.has(L.id)) continue;
    const ta = pixSource(S, L, a), tb = pixSource(S, L, b);
    if (!ta || !tb) { ok = false; continue; }
    const gA = layerGeom(g, S, L, a, b, 0), gB = layerGeom(g, S, L, a, b, 1);
    if (!gA && !gB) continue;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, ta.src, ta.ver));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex(g, tb.src, tb.ver));
    // an outlined layer is clipped to its outline (where it is now): nothing outside it, whatever the mesh does
    const M = layerMesh(S, L, a, b);
    const clip = M.outline.length >= 3 ? M.outline : null;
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
      gl.bindBuffer(gl.ARRAY_BUFFER, g.obuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 8);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
      gl.drawArrays(gl.TRIANGLES, 0, fan);
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    };
    // 1. single-picture triangles, under the dissolve
    setup(g.pS);
    stencilClip();
    for (const geo of [gA, gB]) if (geo && geo.nSingle) { bindGeo(geo); gl.drawArrays(gl.TRIANGLES, 0, geo.nSingle); }
    // 2. the dissolve: each picture's pass into its target, then blended
    if ((gA?.n ?? 0) > (gA?.nSingle ?? 0) || (gB?.n ?? 0) > (gB?.nSingle ?? 0)) {
      setup(g.pT);
      ([gA, gB] as const).forEach((geo, s) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, F.fb[s]);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        if (!geo || geo.n <= geo.nSingle) return;
        stencilClip();
        gl.uniform1i(gl.getUniformLocation(g.pT, 'uSrc'), s);
        bindGeo(geo);
        gl.drawArrays(gl.TRIANGLES, geo.nSingle, geo.n - geo.nSingle);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.STENCIL_TEST);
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
