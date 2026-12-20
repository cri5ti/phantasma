// Editor operations of the layered morph (design/morph.md §2.3 – §2.5, §4): painting masks, refining them, carrying a
// layer's matte from one picture to the other, building a layer's mesh from its matte, finding what a picture can't see
// of a layer and reconstructing it (from the other picture, or inpainted), ordering layers by depth, and the face
// preset. They only write ordinary rig data, masks and own pixels (gen/morph.ts, gen/morphMask.ts) — the render never
// needs them.
import { mapOf, PARSE, segRequest, faceOf } from './analysis';
import { bump } from './assets';
import {
  addLayer, ancestors, deleteRigPts, depthOf, layerDraws, layerMesh, markChanged, outlined, pixCanvas, pixChanged, pixSource, rigOf, setParent, srcOf, trisPath,
  suggestSpot, warpInto, type MorphPair, type RigLayer, type Side,
} from './morph';
import { cutRef, layerMasked, layerTex, maskCanvas, maskChanged, readFile, saveMasks } from './morphMask';

const other = (s: Side): Side => (s === 0 ? 1 : 0);
const r2 = (v: number) => +v.toFixed(2);
const diagOf = (P: MorphPair, s: Side) => Math.hypot(P.pics[s].w, P.pics[s].h);

// ---- painting a mask --------------------------------------------------------------------------------------------------

export type MaskPaint = 'keep' | 'drop' | 'hide' | 'unhide';
/** per paint: how its dab combines, and its colour (R = alpha, B = hidden) — the other channel stays as it is */
const DAB: Record<MaskPaint, [GlobalCompositeOperation, string]> = {
  keep: ['screen', '255,0,0'], drop: ['multiply', '0,255,255'], hide: ['screen', '0,0,255'], unhide: ['multiply', '255,255,0'],
};

/** One soft dab into a mask canvas: keep pulls the alpha to 1, drop to 0; the canvas stays opaque. */
export function maskDab(g: CanvasRenderingContext2D, kind: MaskPaint, x: number, y: number, r: number, hard: number) {
  const [op, col] = DAB[kind];
  const gr = g.createRadialGradient(x, y, r * Math.min(0.99, hard), x, y, r);
  gr.addColorStop(0, `rgba(${col},1)`);
  gr.addColorStop(1, `rgba(${col},0)`);
  g.globalCompositeOperation = op;
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'source-over';
}

/**
 * Give a layer that has no matte yet its present shape as alpha, in both pictures (its outline, else the whole frame),
 * so that drop paint cuts away from what shows. Returns false while a mask loads.
 */
export function startAlpha(P: MorphPair, L: RigLayer): boolean {
  for (const s of (srcOf(P, 0) === srcOf(P, 1) ? [0] : [0, 1]) as Side[]) {
    const cv = maskCanvas(P, L, s, true);
    if (!cv) return false;
    const { w, h } = P.pics[s];
    let a: Uint8Array | null = null;
    if (outlined(P, L)) { const M = layerMesh(P, L); a = trisMask(s === 0 ? M.posA : M.posB, M.all, w, h); }
    writeAlpha(cv, (i) => (a ? a[i] : 255));
    maskChanged(P, L, s);
  }
  return true;
}
/** set a mask canvas's alpha (its R channel) pixel by pixel; hidden paint stays */
function writeAlpha(cv: HTMLCanvasElement, at: (i: number, was: number) => number) {
  const g = cv.getContext('2d', { willReadFrequently: true })!, d = g.getImageData(0, 0, cv.width, cv.height);
  for (let i = 0; i < cv.width * cv.height; i++) d.data[i * 4] = at(i, d.data[i * 4]);
  g.putImageData(d, 0, 0);
}

/** the mask as a see-through overlay (matte green, hidden blue), cached per canvas version */
const overlays = new WeakMap<HTMLCanvasElement, { key: string; cv: HTMLCanvasElement }>();
export function maskOverlay(cv: HTMLCanvasElement, key: string): HTMLCanvasElement {
  const have = overlays.get(cv);
  if (have && have.key === key) return have.cv;
  const { width: w, height: h } = cv;
  const d = cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const out = have?.cv ?? document.createElement('canvas');
  out.width = w; out.height = h;
  const o = new ImageData(w, h);
  for (let i = 0; i < d.length; i += 4) {
    const k = d[i] / 255, b = d[i + 2] / 255;
    const a = Math.max(k, b);
    if (a < 0.01) continue;
    const s = k + b;
    o.data[i] = (k * 80 + b * 70) / s; o.data[i + 1] = (k * 230 + b * 140) / s; o.data[i + 2] = (k * 110 + b * 255) / s;
    o.data[i + 3] = a * 100;
  }
  out.getContext('2d')!.putImageData(o, 0, 0);
  overlays.set(cv, { key, cv: out });
  return out;
}

// ---- small raster helpers -----------------------------------------------------------------------------------------------

/** a one-channel map as a white canvas with that alpha */
function alphaCanvas(a: ArrayLike<number>, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const d = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255; d.data[i * 4 + 3] = a[i]; }
  c.getContext('2d')!.putImageData(d, 0, 0);
  return c;
}
const alphaOf = (c: HTMLCanvasElement): Uint8Array => {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data, o = new Uint8Array(c.width * c.height);
  for (let i = 0; i < o.length; i++) o[i] = d[i * 4 + 3];
  return o;
};
/** blurred alpha (r px): thresholds of it erode (> ~0.9) / dilate (> ~0.1) by about r */
function blurred(a: ArrayLike<number>, w: number, h: number, r: number): Uint8Array {
  const src = alphaCanvas(a, w, h), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.filter = `blur(${Math.max(0.5, r / 2)}px)`;
  g.drawImage(src, 0, 0);
  return alphaOf(c);
}
/** a polygon (source px) rasterised to 0 / 255 */
function polyMask(pts: [number, number][], w: number, h: number): Uint8Array {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
  return alphaOf(c);
}

/** the triangles (all, or those `keep` picks) rasterised to 0 … 255 */
function trisMask(Q: Float32Array, T: Uint32Array, w: number, h: number, keep?: (k: number) => boolean): Uint8Array {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.beginPath();
  trisPath(g, Q, T, keep);
  g.fill();
  return alphaOf(c);
}
/** the z-index level of layer L at each pixel of side s; null = 0 everywhere */
function levelMap(P: MorphPair, L: RigLayer, s: Side): Int8Array | null {
  const M = layerMesh(P, L), z = M.fz[s], levels = [...new Set(z)].filter((v) => v).sort((a, b) => a - b);
  if (!levels.length) return null;
  const { w, h } = P.pics[s], out = new Int8Array(w * h);
  for (const v of levels) {
    const m = trisMask(s === 0 ? M.posA : M.posB, M.all, w, h, (k) => z[k] === v);
    for (let i = 0; i < out.length; i++) if (m[i] > 127) out[i] = v;
  }
  return out;
}
/** `a` (source px of side s) with layer L's holes punched out */
function punched(P: MorphPair, L: RigLayer, s: Side, a: ArrayLike<number>): ArrayLike<number> {
  const M = layerMesh(P, L), Q = s === 0 ? M.posA : M.posB, { w, h } = P.pics[s];
  const loops = M.holes.filter((l) => l.length >= 3);
  if (!loops.length) return a;
  const out = Uint8Array.from(a);
  for (const l of loops) { const cut = polyMask(l.map((v) => [Q[v * 2], Q[v * 2 + 1]]), w, h); for (let i = 0; i < out.length; i++) out[i] = Math.round((out[i] * (255 - cut[i])) / 255); }
  return out;
}
/** the matte of layer L in side s (what that picture sees of it, 0..255), or null when the layer is neither masked nor
 * keyed */
export function matteOf(P: MorphPair, L: RigLayer, s: Side): Uint8Array | null {
  return layerTex(P, L, s, pixSource(P, L, s))?.vis ?? null;
}

/**
 * The outer boundaries of the blobs of `a > thr` (source px, closed loops), biggest first — those at least `minFrac`
 * of the biggest — traced on a grid of `step` px (Moore neighbours).
 */
export function contoursOf(a: ArrayLike<number>, w: number, h: number, thr = 128, minFrac = 1, step = 0): [number, number][][] {
  const st = step || Math.max(1, Math.round(Math.max(w, h) / 320));
  const gw = Math.ceil(w / st), gh = Math.ceil(h / st);
  const b = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) b[y * gw + x] = a[Math.min(h - 1, y * st + (st >> 1)) * w + Math.min(w - 1, x * st + (st >> 1))] > thr ? 1 : 0;
  const lab = new Int32Array(gw * gh), comps: { id: number; n: number; start: number }[] = [];
  const stack: number[] = [];
  for (let i = 0; i < b.length; i++) {
    if (!b[i] || lab[i]) continue;
    const id = comps.length + 1;
    let n = 0;
    stack.push(i); lab[i] = id;
    while (stack.length) {
      const j = stack.pop()!, x = j % gw, y = (j - x) / gw;
      n++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue;
        const k = Y * gw + X;
        if (b[k] && !lab[k]) { lab[k] = id; stack.push(k); }
      }
    }
    comps.push({ id, n, start: i }); // the first pixel in row-major order: its west neighbour is outside
  }
  comps.sort((x, y) => y.n - x.n);
  const D = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
  return comps.filter((c) => c.n >= minFrac * comps[0].n).map((c) => {
    const inC = (x: number, y: number) => x >= 0 && y >= 0 && x < gw && y < gh && lab[y * gw + x] === c.id;
    const sx = c.start % gw, sy = (c.start - sx) / gw;
    const out: [number, number][] = [[sx, sy]];
    let cx = sx, cy = sy, back = 0;
    for (let it = 0; it < 4 * gw * gh; it++) {
      let found = false;
      for (let k = 1; k <= 8; k++) {
        const d = (back + k) % 8, nx = cx + D[d][0], ny = cy + D[d][1];
        if (!inC(nx, ny)) continue;
        const pd = (back + k - 1) % 8, bx = cx + D[pd][0], by = cy + D[pd][1];
        cx = nx; cy = ny;
        back = D.findIndex(([ex, ey]) => cx + ex === bx && cy + ey === by);
        if (back < 0) back = (d + 4) % 8;
        found = true;
        break;
      }
      if (!found || (cx === sx && cy === sy)) break;
      out.push([cx, cy]);
    }
    return out.map(([x, y]): [number, number] => [x * st + st / 2, y * st + st / 2]);
  });
}

/** Douglas–Peucker on a closed loop */
export function simplifyLoop(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 4) return pts;
  let far = 0, fd = -1;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
  const dp = (a: [number, number][]): [number, number][] => {
    if (a.length < 3) return a;
    const [x0, y0] = a[0], [x1, y1] = a[a.length - 1];
    const L = Math.hypot(x1 - x0, y1 - y0) || 1;
    let k = 0, md = -1;
    for (let i = 1; i < a.length - 1; i++) { const d = Math.abs((x1 - x0) * (y0 - a[i][1]) - (x0 - a[i][0]) * (y1 - y0)) / L; if (d > md) { md = d; k = i; } }
    if (md <= eps) return [a[0], a[a.length - 1]];
    const l = dp(a.slice(0, k + 1)), r = dp(a.slice(k));
    return [...l.slice(0, -1), ...r];
  };
  const A = dp(pts.slice(0, far + 1)), B = dp([...pts.slice(far), pts[0]]);
  return [...A.slice(0, -1), ...B.slice(0, -1)];
}

// ---- refining ---------------------------------------------------------------------------------------------------------

/**
 * Refine the mask of side s: the worker cuts from the mask as it is now, and its alpha replaces the mask's — except
 * where it was painted while the worker ran. `beforeApply` runs right before that (undo). Throws the worker's error.
 */
export async function refineCut(P: MorphPair, L: RigLayer, s: Side, beforeApply?: () => void): Promise<number> {
  const src = srcOf(P, s), mc = maskCanvas(P, L, s);
  if (!mc) throw new Error(`no mask in ${s ? 'B' : 'A'} yet: paint keep (K) over the object`);
  const { width: w, height: h } = mc;
  const sent = mc.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  await saveMasks(P.D, new Set([L.id]), { layer: L.id, src });
  const t0 = performance.now();
  await segRequest({ op: 'cut', rig: P.D.id, layer: L.id, src, method: L.refine.method, edge: L.refine.edge });
  const bmp = await createImageBitmap(await readFile(cutRef(P.D, L.id, src)));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h);
  const cut = g.getImageData(0, 0, w, h).data;
  beforeApply?.();
  const cv = maskCanvas(P, L, s, true);
  if (!cv) throw new Error('the mask is loading, refine again');
  writeAlpha(cv, (i, was) => (was === sent[i * 4] ? cut[i * 4 + 3] : was));
  L.cut[src] = { t: Date.now() };
  maskChanged(P, L, s);
  return performance.now() - t0;
}

// ---- pairing -------------------------------------------------------------------------------------------------------------

/**
 * Carry layer L's matte from side `from` into the other picture through the best warp (its mesh + flow, else its
 * parents', else the frame's): it becomes the other picture's mask (its hidden paint stays). Returns false when `from`
 * has no matte.
 */
export function propagateMatte(P: MorphPair, L: RigLayer, from: Side): boolean {
  const vis = matteOf(P, L, from);
  if (!vis || !vis.some((v) => v > 128)) return false;
  const to = other(from), fp = P.pics[from];
  const warped = alphaOf(warpInto(P, L, to, alphaCanvas(vis, fp.w, fp.h), Date.now()));
  const cv = maskCanvas(P, L, to, true);
  if (!cv) return false;
  writeAlpha(cv, (i) => warped[i]);
  maskChanged(P, L, to);
  return true;
}

/** the picture where layer L's matte is biggest (null: no matte in either) — the one its mesh is built from */
export function matteLead(P: MorphPair, L: RigLayer): Side | null {
  const area = ([0, 1] as Side[]).map((s) => { const v = matteOf(P, L, s); let n = 0; if (v) for (let i = 0; i < v.length; i += 7) if (v[i] > 128) n++; return n; });
  return !area[0] && !area[1] ? null : area[1] > area[0] ? 1 : 0;
}

/**
 * Layer L's mesh from its matte in side `lead` (default: where it's biggest): points just outside it (simplified, ≤ ~40
 * per blob) + a few inside, placed there; the other picture gets suggested spots (red), edge ones snapped onto its own
 * matte's edge when it has one. One blob → those edge points are the layer's outline; several (two eyes) → no outline,
 * the mesh spans the frame and the matte does the cutting. The points it made before (and the outline) are replaced.
 * Returns how many points were made.
 */
export function autoMesh(P: MorphPair, L: RigLayer, lead: Side | null = matteLead(P, L), margin = 6): number {
  if (lead === null) return 0;
  const vis = matteOf(P, L, lead);
  if (!vis) return 0;
  const { w, h } = P.pics[lead], diag = diagOf(P, lead);
  const pad = Math.max(2, margin + L.refine.edge);
  const grown = blurred(vis, w, h, pad * 2);
  const loops = contoursOf(grown, w, h, 20, 0.08).filter((l) => l.length >= 3);
  if (!loops.length) return 0;
  const per = loops.length > 1 ? 24 : 40;
  const edges = loops.map((loop) => {
    let eps = (loops.length > 1 ? 0.002 : 0.004) * diag, out = simplifyLoop(loop, eps);
    while (out.length > per) { eps *= 1.4; out = simplifyLoop(loop, eps); }
    return out;
  }).filter((o) => o.length >= 3);
  if (!edges.length) return 0;
  // a sparse grid inside each blob (well inside the matte), at most ~12 in all
  const inner = blurred(vis, w, h, 0.03 * diag);
  const inside: [number, number][] = [];
  for (const out of edges) {
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (const [x, y] of out) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const sp = Math.max(8, Math.max(x1 - x0, y1 - y0) / 4);
    for (let y = y0 + sp / 2; y < y1; y += sp) for (let x = x0 + sp / 2; x < x1; x += sp) if (inner[Math.round(y) * w + Math.round(x)] > 235) inside.push([x, y]);
  }
  inside.splice(12);
  // drop what it made before (+ the outline), then suggest everything with the mesh as it is without them
  const R = rigOf(P.D), oside = other(lead), sameAs = srcOf(P, 0) === srcOf(P, 1);
  deleteRigPts(P.D, [...new Set([...L.outline, ...R.pts.filter((p) => p.layer === L.id && p.auto).map((p) => p.id)])]);
  const ovis = sameAs ? null : matteOf(P, L, oside);
  const ow = P.pics[oside].w, oh = P.pics[oside].h;
  const oloop = ovis ? contoursOf(blurred(ovis, ow, oh, pad * 2), ow, oh, 20, 0.08).flat() : [];
  const snapR = 0.05 * diagOf(P, oside);
  const snap = ([x, y]: [number, number]): [number, number] => {
    let best: [number, number] = [x, y], bd = snapR;
    for (const q of oloop) { const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = q; } }
    return best;
  };
  const sug = (q: [number, number], onEdge: boolean): [number, number] => { const s = suggestSpot(P, L, lead, q[0], q[1]); return onEdge && oloop.length ? snap(s) : s; };
  const made = [...edges.flat().map((q) => [q, sug(q, true), true] as const), ...inside.map((q) => [q, sug(q, false), false] as const)];
  const ids: number[] = [];
  for (const [q, o, edge] of made) {
    const id = R.next++;
    const at: Record<string, [number, number, number]> = { [srcOf(P, lead)]: [r2(q[0]), r2(q[1]), 1] };
    if (!sameAs) at[srcOf(P, oside)] = [r2(o[0]), r2(o[1]), 0];
    R.pts.push({ id, layer: L.id, at, auto: 1 });
    if (edge) ids.push(id);
  }
  L.outline = edges.length === 1 ? ids : [];
  markChanged(P.D);
  return made.length;
}

// ---- occlusion: what a picture can't see of a layer -----------------------------------------------------------------------

/** the matte of a layer with paint of its own — null otherwise, even on a keyed picture: the key can't tell which of
 * the subject's pixels are this layer's */
const paintedMatte = (P: MorphPair, L: RigLayer, s: Side) => (layerMasked(P, L) === true ? matteOf(P, L, s) : null);

/** what layer L covers of side s (0..255): its matte; without paint its outline, cut by the picture's key; null = the
 * whole frame */
function coverOf(P: MorphPair, L: RigLayer, s: Side): ArrayLike<number> | null {
  const vis = matteOf(P, L, s);
  if (layerMasked(P, L) === true || !outlined(P, L)) return vis;
  const M = layerMesh(P, L), Q = s === 0 ? M.posA : M.posB, { w, h } = P.pics[s];
  const poly = trisMask(Q, M.all, w, h);
  if (!vis) return poly;
  return Uint8Array.from(poly, (v, i) => Math.round((v * vis[i]) / 255));
}

/** how much of each pixel of side s is covered by layers in front of L (0..1): on a higher z-index level there, or on
 * the same one and above it in the layer order */
function occlusion(P: MorphPair, L: RigLayer, s: Side): Float32Array {
  const { w, h } = P.pics[s], occ = new Float32Array(w * h);
  const src = srcOf(P, s), R = rigOf(P.D), depth = depthOf(P.D, L, src), mine = levelMap(P, L, s);
  for (const K of R.layers) {
    if (K === L || !layerDraws(P, K)) continue;
    const above = depthOf(P.D, K, src) > depth || (depthOf(P.D, K, src) === depth && R.layers.indexOf(K) > R.layers.indexOf(L));
    const theirs = levelMap(P, K, s);
    if (!above && !mine && !theirs) continue;
    let a = coverOf(P, K, s);
    if (!a) continue; // a whole-frame layer in front: says nothing about this one
    a = punched(P, K, s, a);
    for (let i = 0; i < occ.length; i++) {
      const zk = theirs ? theirs[i] : 0, zl = mine ? mine[i] : 0;
      if (zk > zl || (zk === zl && above)) occ[i] = 1 - (1 - occ[i]) * (1 - a[i] / 255);
    }
  }
  return occ;
}

/**
 * Hidden paint for layer L in side s from the other layers: where layers in front cover it there — for a matted layer
 * only where the other picture shows it (its matte carried over) and this one doesn't. Added to what's painted.
 * Returns how many pixels are hidden now.
 */
export function findHidden(P: MorphPair, L: RigLayer, s: Side): number {
  const { w, h } = P.pics[s], o = other(s), op = P.pics[o];
  const occ = occlusion(P, L, s);
  const vis = paintedMatte(P, L, s);
  const ovis = vis ? matteOf(P, L, o) : null;
  const ext = ovis && srcOf(P, 0) !== srcOf(P, 1) ? alphaOf(warpInto(P, L, s, alphaCanvas(ovis, op.w, op.h), Date.now())) : null;
  const cv = maskCanvas(P, L, s, true);
  if (!cv) return 0;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, w, h);
  let n = 0;
  for (let i = 0; i < w * h; i++) {
    let hid = occ[i];
    if (vis) hid *= (ext ? ext[i] / 255 : 0) * (1 - vis[i] / 255);
    const v = Math.max(d.data[i * 4 + 2], Math.round(hid > 0.15 ? Math.min(1, hid * 1.4) * 255 : 0));
    d.data[i * 4 + 2] = v;
    if (v > 128) n++;
  }
  g.putImageData(d, 0, 0);
  maskChanged(P, L, s);
  return n;
}

/** the layer's own pixels of side s, made from what it shows now (refined edge colours included) when it has none yet */
function ownPixels(P: MorphPair, L: RigLayer, s: Side): HTMLCanvasElement | null {
  const had = L.pix.includes(srcOf(P, s));
  const t = had ? null : layerTex(P, L, s, pixSource(P, L, s));
  const cv = pixCanvas(P, L, s);
  if (!cv || had || !t) return cv;
  // from the baked colours, opaque (the matte stays the matte: it multiplies the own pixels' alpha)
  const { w, h } = P.pics[s];
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g0 = c.getContext('2d', { willReadFrequently: true })!;
  g0.drawImage(t.src, 0, 0, w, h);
  const bd = g0.getImageData(0, 0, w, h).data;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, w, h);
  for (let i = 0; i < bd.length; i += 4) if (bd[i + 3] > 0) { d.data[i] = bd[i]; d.data[i + 1] = bd[i + 1]; d.data[i + 2] = bd[i + 2]; }
  g.putImageData(d, 0, 0);
  return cv;
}

/** per pixel of side s: hidden paint × not seen (0..1) */
function hiddenOf(P: MorphPair, L: RigLayer, s: Side): Float32Array | null {
  const cv = maskCanvas(P, L, s);
  if (!cv) return null;
  const { w, h } = P.pics[s], d = cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data, vis = paintedMatte(P, L, s);
  const o = new Float32Array(w * h);
  for (let i = 0; i < o.length; i++) o[i] = (d[i * 4 + 2] / 255) * (vis ? 1 - vis[i] / 255 : 1);
  return o;
}
/** the other picture's layer carried into side s (straight colours + alpha) */
function otherInto(P: MorphPair, L: RigLayer, s: Side): Uint8ClampedArray | null {
  const o = other(s), t = layerTex(P, L, o, pixSource(P, L, o));
  if (!t || srcOf(P, 0) === srcOf(P, 1)) return null;
  const c = warpInto(P, L, s, t.src, t.ver);
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  // only what the other picture really saw counts (its own hidden / reconstructed parts don't)
  if (t.valid) {
    const v = warpInto(P, L, s, t.valid, t.ver).getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) d[i] = v[i] ? (d[i] * Math.max(0, (v[i - 3] / 255 - 0.2) / 0.8)) | 0 : 0;
  }
  return d;
}

/**
 * Reconstruct the hidden part of layer L in side s from the other picture (where it sees it), into the layer's own
 * pixels. Returns [filled, still missing] pixel counts.
 */
export function fillFromOther(P: MorphPair, L: RigLayer, s: Side): [number, number] {
  const hid = hiddenOf(P, L, s), od = otherInto(P, L, s);
  if (!hid || !od) return [0, 0];
  const cv = ownPixels(P, L, s);
  if (!cv) return [0, 0];
  const { w, h } = P.pics[s];
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, w, h);
  let n = 0, miss = 0;
  for (let i = 0; i < w * h; i++) {
    if (hid[i] < 0.02) continue;
    const a = od[i * 4 + 3] / 255, k = hid[i] * a;
    if (hid[i] > 0.5) { if (a > 0.5) n++; else miss++; }
    if (k < 0.01) continue;
    for (let c = 0; c < 3; c++) d.data[i * 4 + c] += (od[i * 4 + c] - d.data[i * 4 + c]) * k;
  }
  g.putImageData(d, 0, 0);
  pixChanged(P, L, s);
  return [n, miss];
}

/**
 * Inpaint (LaMa, analyze/segworker.py) what's hidden of layer L in side s and the other picture doesn't show either,
 * into the layer's own pixels. Returns how many pixels were filled.
 */
export async function inpaintHidden(P: MorphPair, L: RigLayer, s: Side): Promise<number> {
  const hid = hiddenOf(P, L, s);
  if (!hid) return 0;
  const od = otherInto(P, L, s);
  const { w, h } = P.pics[s];
  const m = new Uint8Array(w * h);
  let n = 0;
  for (let i = 0; i < m.length; i++) if (hid[i] > 0.5 && (!od || od[i * 4 + 3] < 128)) { m[i] = 255; n++; }
  if (!n) return 0;
  const cv = ownPixels(P, L, s);
  if (!cv) return 0;
  const name = `${P.D.id}-${L.id}-${s}-${Date.now().toString(36)}`;
  const png = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
  const mc = document.createElement('canvas');
  mc.width = w; mc.height = h;
  const md = new ImageData(w, h);
  for (let i = 0; i < m.length; i++) { md.data[i * 4] = md.data[i * 4 + 1] = md.data[i * 4 + 2] = m[i]; md.data[i * 4 + 3] = 255; }
  mc.getContext('2d')!.putImageData(md, 0, 0);
  for (const [f, c] of [[`${name}.img.png`, cv], [`${name}.mask.png`, mc]] as const) {
    const r = await fetch(`api/morph/tmp?file=${encodeURIComponent(f)}`, { method: 'PUT', body: await png(c) });
    if (!r.ok) throw new Error(await r.text());
  }
  const res = await segRequest({ op: 'inpaint', name });
  const img = await createImageBitmap(await (await fetch(`${res.path.replace(/^\/+/, '')}?t=${Date.now()}`)).blob());
  // only the filled part goes in (feathered), opaque there; the rest of the layer's pixels (and their alpha) stay
  const fc = document.createElement('canvas');
  fc.width = w; fc.height = h;
  const fg = fc.getContext('2d', { willReadFrequently: true })!;
  fg.drawImage(img, 0, 0, w, h);
  const fd = fg.getImageData(0, 0, w, h), soft = blurred(m, w, h, 3);
  const g = cv.getContext('2d', { willReadFrequently: true })!, d = g.getImageData(0, 0, w, h);
  for (let i = 0; i < m.length; i++) {
    const k = Math.max(m[i], soft[i]) / 255;
    if (!k) continue;
    for (let c = 0; c < 3; c++) d.data[i * 4 + c] += (fd.data[i * 4 + c] - d.data[i * 4 + c]) * k;
    d.data[i * 4 + 3] += (255 - d.data[i * 4 + 3]) * k;
  }
  g.putImageData(d, 0, 0);
  pixChanged(P, L, s);
  return n;
}

// ---- depth --------------------------------------------------------------------------------------------------------------

/**
 * Layer order per picture from its depth map (analyze/maps.py): each drawing layer's median nearness over its matte
 * (outline / whole frame without one) → its rank there. Returns false while a picture has no depth map.
 */
export function orderByDepth(P: MorphPair): boolean {
  const R = rigOf(P.D);
  for (const s of [0, 1] as Side[]) {
    const src = srcOf(P, s), dm = mapOf('depth', src), { w, h } = P.pics[s];
    if (!dm) return false;
    const at = (i: number) => dm.v[Math.min(dm.h - 1, Math.floor(((i / w) | 0) * dm.h / h)) * dm.w + Math.min(dm.w - 1, Math.floor((i % w) * dm.w / w))];
    const near = new Map<RigLayer, number>();
    for (const L of R.layers) {
      if (!layerDraws(P, L)) continue;
      let a = coverOf(P, L, s);
      if (a) a = punched(P, L, s, a);
      const hist = new Float64Array(256);
      let tot = 0;
      for (let i = 0; i < w * h; i += 3) { const k = a ? a[i] / 255 : 1; if (k > 0.5) { hist[at(i)] += k; tot += k; } }
      let acc = 0, med = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot / 2) { med = v; break; } }
      // a whole-frame layer is the backdrop, whatever its median says
      near.set(L, a ? med : -1);
    }
    const order = [...near.keys()].sort((x, y) => near.get(x)! - near.get(y)! || R.layers.indexOf(x) - R.layers.indexOf(y));
    // a part sits on its parent: it stays in front of it (else its own warp would never show)
    for (let moved = true, n = 0; moved && n < 50; n++) {
      moved = false;
      for (let i = 0; i < order.length; i++) {
        const j = order.findIndex((k, kk) => kk > i && ancestors(P.D, order[i]).includes(k));
        if (j > i) { order.splice(j + 1, 0, order[i]); order.splice(i, 1); moved = true; break; }
      }
    }
    order.forEach((L, k) => { L.z[src] = k; });
  }
  markChanged(P.D);
  return true;
}

// ---- the face preset ----------------------------------------------------------------------------------------------------

const FACE_PARTS: { name: string; parent: string | null; labels: number[] }[] = [
  { name: 'head', parent: null, labels: [PARSE.skin, PARSE.nose, PARSE.lear, PARSE.rear, PARSE.neck, PARSE.lbrow, PARSE.rbrow, PARSE.leye, PARSE.reye, PARSE.mouth, PARSE.ulip, PARSE.llip, PARSE.glasses] },
  { name: 'eyes', parent: 'head', labels: [PARSE.leye, PARSE.reye] },
  { name: 'lids', parent: 'eyes', labels: [] },
  { name: 'lips', parent: 'head', labels: [PARSE.mouth, PARSE.ulip, PARSE.llip] },
  { name: 'brows', parent: 'head', labels: [PARSE.lbrow, PARSE.rbrow] },
  { name: 'hair', parent: 'head', labels: [PARSE.hair] },
];

/** the upper eyelids from the tracked landmarks: between each eye's upper edge and ~55% of the way to its brow */
function lidPolys(src: string): [number, number][][] {
  const F = faceOf(src);
  if (!F) return [];
  const pt = (i: number): [number, number] => [F.lm[i * 2], F.lm[i * 2 + 1]];
  const out: [number, number][][] = [];
  for (const [eye, brow] of [['left eye', 'left brow'], ['right eye', 'right brow']]) {
    const E = (F.regions[eye] ?? []).filter((i) => i < F.n).map(pt), B = (F.regions[brow] ?? []).filter((i) => i < F.n).map(pt);
    if (E.length < 4 || !B.length) continue;
    const l = E.reduce((a, b) => (b[0] < a[0] ? b : a)), r = E.reduce((a, b) => (b[0] > a[0] ? b : a));
    const above = ([x, y]: [number, number]) => y < l[1] + ((r[1] - l[1]) * (x - l[0])) / (r[0] - l[0] || 1) - 0.5;
    const up = [l, ...E.filter((p) => p !== l && p !== r && above(p)).sort((a, b) => a[0] - b[0]), r];
    const lift = up.map(([x, y]): [number, number] => {
      const b = B.reduce((a, q) => (Math.abs(q[0] - x) < Math.abs(a[0] - x) ? q : a));
      return [x + (b[0] - x) * 0.55, y + (b[1] - y) * 0.55];
    });
    out.push([...up, ...lift.reverse()]);
  }
  return out;
}

/**
 * Build the face's layers from face parsing (+ tracked landmarks for the lids) in both pictures: head > eyes > lids,
 * lips, brows, hair — each painted (keep) from its parts, with its mesh from that matte. Layers that exist by name are
 * repainted. Returns the layers made / repainted, or an error when a picture has no parse map yet.
 */
export function buildFaceLayers(P: MorphPair): RigLayer[] | string {
  const maps = [mapOf('parse', srcOf(P, 0)), mapOf('parse', srcOf(P, 1))];
  if (!maps[0] || !maps[1]) return 'parse both pictures first';
  const R = rigOf(P.D), made: RigLayer[] = [];
  const byName = new Map<string, RigLayer>();
  for (const part of FACE_PARTS) {
    let L = R.layers.find((l) => l.name === part.name && (!part.parent || l.parent === byName.get(part.parent)?.id));
    if (!L) L = addLayer(P.D, part.name);
    if (part.parent && byName.get(part.parent)) setParent(P.D, L.id, byName.get(part.parent)!.id);
    L.refine = { ...L.refine, method: 'matte', edge: part.name === 'hair' ? 10 : 3 };
    byName.set(part.name, L);
    for (const s of [0, 1] as Side[]) {
      const pm = maps[s]!, { w, h } = P.pics[s];
      const want = new Set(part.labels);
      const keep = new Uint8Array(w * h);
      if (want.size)
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const v = pm.v[Math.min(pm.h - 1, Math.floor((y * pm.h) / h)) * pm.w + Math.min(pm.w - 1, Math.floor((x * pm.w) / w))];
          if (want.has(v)) keep[y * w + x] = 255;
        }
      else for (const poly of lidPolys(srcOf(P, s))) { const pm2 = polyMask(poly, w, h); for (let i = 0; i < keep.length; i++) keep[i] = Math.max(keep[i], pm2[i]); }
      const cv = maskCanvas(P, L, s, true);
      if (!cv) continue;
      writeAlpha(cv, (i) => keep[i]);
      maskChanged(P, L, s);
    }
    made.push(L);
  }
  markChanged(P.D);
  for (const L of made) autoMesh(P, L, matteLead(P, L), 3);
  return made;
}
