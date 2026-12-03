// Layer mattes of a morph (design/morph.md §2.1): per layer and picture one alpha map is the layer's shape. It is
// painted (keep → 1, drop → 0), and a refine (analyze/segworker.py) rewrites that same map, so whatever is painted
// afterwards stays as painted. Nothing here writes the pictures themselves — every part is its own file next to the
// mesh:
//   morph/<rig>/<layer>/<key>.mask.png   R = the alpha, B = hidden (the layer goes on there but this picture can't see
//                                        it: occluded / to be reconstructed)
//   morph/<rig>/<layer>/<key>.cut.png    the last refine's result (RGBA: edge-cleaned colour + alpha): its colours are
//                                        used where the mask still has that alpha
//   morph/<rig>/<layer>/<key>.png        own pixels (painted / reconstructed; gen/morph.ts `pix`)
// A layer is "masked" once either picture has alpha painted: its alpha is then the matte, not its outline.
// A green screen key on a picture's clip (gen/keyedPicture.ts) is part of what that picture sees: it multiplies into the
// matte, or is the matte of a layer without one.
// The bake turns all of it into what the renderer samples: a colour texture (alpha = matte ∪ hidden) and a validity
// texture (1 = this picture saw these pixels, low = reconstructed / unseen) that steers the A ↔ B blend.
import { despill } from '../comp/chromaKey';
import { assetKey } from './analysis';
import { loadStarted } from '../core/loading';
import { assetUrl, bump, bumpLoaded } from './assets';
import { keyedPicture } from './keyedPicture';
import { layerKey, rigOf, type MorphPair, type RigDoc, type RigLayer, type Side } from './morph';

/** how much a hidden (unseen) pixel's colour counts against the other picture's view of it */
const HIDDEN_VALID = 0.15;

export const layerDir = (D: RigDoc, layer: string) => `morph/${D.id}/${layer}`;
export const maskRef = (D: RigDoc, layer: string, src: string) => `${layerDir(D, layer)}/${assetKey(src)}.mask.png`;
export const cutRef = (D: RigDoc, layer: string, src: string) => `${layerDir(D, layer)}/${assetKey(src)}.cut.png`;
const srcOf = (P: MorphPair, s: Side) => P.pics[s].src;

// ---- files loaded with a version (they get rewritten while the editor is open) ------------------------------------------

const imgs = new Map<string, { img: HTMLImageElement; ready: boolean; p: Promise<void> }>();
function loadImg(path: string, v: number) {
  const url = `${assetUrl(path)}?v=${v}`;
  let e = imgs.get(url);
  if (!e) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const ent = { img, ready: false, p: Promise.resolve() };
    const end = loadStarted('morph layers');
    ent.p = new Promise<void>((res) => {
      img.onload = () => { ent.ready = true; end(); bumpLoaded(); res(); };
      img.onerror = () => { console.error(`[mvgen] could not load ${path}`); ent.ready = true; end(); bumpLoaded(); res(); };
    });
    img.src = url;
    imgs.set(url, ent);
    e = ent;
  }
  return e;
}
const imgReady = (path: string, v: number) => { const e = loadImg(path, v); return e.ready && e.img.naturalWidth ? e.img : e.ready ? null : undefined; };

// ---- painted masks ------------------------------------------------------------------------------------------------------

interface Cv { cv: HTMLCanvasElement; ver: number; dirty: boolean }
const paints = new WeakMap<RigDoc, Map<string, Cv>>();
const gone = new WeakMap<RigDoc, Set<string>>();
const pmap = (D: RigDoc) => { let m = paints.get(D); if (!m) paints.set(D, (m = new Map())); return m; };
const pk = (layer: string, src: string) => `${layer}\n${src}`;

/**
 * The editable mask of layer L in side s (R alpha · B hidden); a blank one when `create` (else null without a
 * mask); null / undefined while the saved one loads.
 */
export function maskCanvas(P: MorphPair, L: RigLayer, s: Side, create = false): HTMLCanvasElement | null {
  const src = srcOf(P, s), m = pmap(P.D), k = pk(L.id, src);
  const have = m.get(k);
  if (have) return have.cv;
  const { w, h } = P.pics[s];
  let saved: HTMLImageElement | null | undefined = null;
  if (L.mask.includes(src)) {
    saved = imgReady(maskRef(P.D, L.id, src), L.mrev[src] ?? 0);
    if (saved === undefined) return null;
  }
  if (!saved && !create) return null;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  if (saved) g.drawImage(saved, 0, 0, w, h);
  m.set(k, { cv, ver: 1, dirty: false });
  return cv;
}
/** side s has an alpha matte painted (hidden paint alone doesn't count); null while it loads */
export const hasMatte = (P: MorphPair, L: RigLayer, s: Side): boolean | null => sideInfo(P, L, s)?.alpha ?? null;
/** changes with every edit of side s's mask (0: no mask loaded) */
export const maskVersion = (P: MorphPair, L: RigLayer, s: Side) => pmap(P.D).get(pk(L.id, srcOf(P, s)))?.ver ?? 0;

/** the matte of side s as a grey picture (white = the layer), opaque; null without one */
export function matteCanvas(P: MorphPair, L: RigLayer, s: Side, w = P.pics[s].w, h = P.pics[s].h): HTMLCanvasElement | null {
  const mcv = maskCanvas(P, L, s);
  if (!mcv || !hasMatte(P, L, s)) return null;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(mcv, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  for (let i = 0; i < d.data.length; i += 4) d.data[i + 1] = d.data[i + 2] = d.data[i];
  g.putImageData(d, 0, 0);
  return cv;
}
/**
 * A picture becomes side s's matte (scaled to the picture size): its transparency when it has any (a cut-out), else its
 * brightness (a matte). Hidden paint stays, the last refine's colours go. False while the saved mask loads.
 */
export function setMatte(P: MorphPair, L: RigLayer, s: Side, img: CanvasImageSource, beforeApply?: () => void): boolean {
  if (L.mask.includes(srcOf(P, s)) && !maskCanvas(P, L, s)) return false;
  const { w, h } = P.pics[s];
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const from = g.getImageData(0, 0, w, h).data;
  let cutout = false;
  for (let i = 3; i < from.length && !cutout; i += 4) if (from[i] < 250) cutout = true;
  beforeApply?.();
  const cv = maskCanvas(P, L, s, true)!, mg = cv.getContext('2d', { willReadFrequently: true })!;
  const d = mg.getImageData(0, 0, w, h);
  for (let i = 0; i < d.data.length; i += 4) d.data[i] = cutout ? from[i + 3] : Math.round(0.2126 * from[i] + 0.7152 * from[i + 1] + 0.0722 * from[i + 2]);
  mg.putImageData(d, 0, 0);
  delete L.cut[srcOf(P, s)];
  maskChanged(P, L, s);
  return true;
}
/** side s's matte gone; hidden paint stays (without any, the whole mask goes). False when there is none (or it loads) */
export function dropMatte(P: MorphPair, L: RigLayer, s: Side, beforeApply?: () => void): boolean {
  const info = sideInfo(P, L, s);
  if (!info?.alpha) return false;
  beforeApply?.();
  if (!info.hid) { dropMask(P, L, s); return true; }
  const cv = maskCanvas(P, L, s)!, g = cv.getContext('2d', { willReadFrequently: true })!;
  const d = g.getImageData(0, 0, cv.width, cv.height);
  for (let i = 0; i < d.data.length; i += 4) d.data[i] = 0;
  g.putImageData(d, 0, 0);
  delete L.cut[srcOf(P, s)];
  maskChanged(P, L, s);
  return true;
}
/** after drawing into maskCanvas: it's this picture's mask now (bumps its revision) */
export function maskChanged(P: MorphPair, L: RigLayer, s: Side) {
  const src = srcOf(P, s), c = pmap(P.D).get(pk(L.id, src));
  if (!c) return;
  c.ver++; c.dirty = true;
  if (!L.mask.includes(src)) L.mask.push(src);
  L.mrev[src] = (L.mrev[src] ?? 0) + 1;
  gone.get(P.D)?.delete(pk(L.id, src));
  bump();
}
/** the mask of side s gone (and its cut) */
export function dropMask(P: MorphPair, L: RigLayer, s: Side) {
  const src = srcOf(P, s), k = pk(L.id, src);
  pmap(P.D).delete(k);
  L.mask = L.mask.filter((x) => x !== src);
  delete L.cut[src];
  (gone.get(P.D) ?? gone.set(P.D, new Set()).get(P.D)!).add(k);
  bump();
}
/** undo support */
export function maskSnapshot(P: MorphPair, L: RigLayer, s: Side): ImageData | null {
  const cv = maskCanvas(P, L, s);
  return cv ? cv.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, cv.width, cv.height) : null;
}
export function maskRestore(P: MorphPair, L: RigLayer, s: Side, d: ImageData | null) {
  if (!d) { if (L.mask.includes(srcOf(P, s)) || pmap(P.D).has(pk(L.id, srcOf(P, s)))) dropMask(P, L, s); return; }
  const m = pmap(P.D), k = pk(L.id, srcOf(P, s));
  let c = m.get(k);
  if (!c) {
    const cv = document.createElement('canvas');
    cv.width = d.width; cv.height = d.height;
    m.set(k, (c = { cv, ver: 1, dirty: false }));
  }
  c.cv.getContext('2d', { willReadFrequently: true })!.putImageData(d, 0, 0);
  maskChanged(P, L, s);
}
export const masksDirty = (D: RigDoc) => [...pmap(D).values()].some((c) => c.dirty) || !!gone.get(D)?.size;

/** write the edited masks (and remove dropped ones); `only` = just these (layer, picture) */
export async function saveMasks(D: RigDoc, live: Set<string>, only?: { layer: string; src: string }) {
  for (const [k, c] of pmap(D)) {
    const [layer, src] = k.split('\n');
    if (!c.dirty || !live.has(layer) || (only && (only.layer !== layer || only.src !== src))) continue;
    const blob = await new Promise<Blob>((res, rej) => c.cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
    await putFile(D, layer, `${assetKey(src)}.mask.png`, blob);
    c.dirty = false;
  }
  if (only) return;
  for (const k of gone.get(D) ?? []) {
    const [layer, src] = k.split('\n');
    // (the refine result stays on disk: an undo after this save refers to it again, and only the editor's memory
    // could rewrite the mask)
    await fetch(fileUrl(D, layer, `${assetKey(src)}.mask.png`), { method: 'DELETE' });
  }
  gone.get(D)?.clear();
}
export const fileUrl = (D: RigDoc, layer: string, file: string) =>
  `/api/morph/file?rig=${encodeURIComponent(D.id)}&layer=${encodeURIComponent(layer)}&file=${encodeURIComponent(file)}`;
export async function putFile(D: RigDoc, layer: string, file: string, blob: Blob) {
  const r = await fetch(fileUrl(D, layer, file), { method: 'PUT', body: blob });
  if (!r.ok) throw new Error(await r.text());
}

/** a saved layer file's bytes (the dev server answers a missing one with the app's page, not a 404) */
export async function readFile(ref: string): Promise<Blob> {
  const r = await fetch(assetUrl(ref), { cache: 'no-store' });
  const b = r.ok ? await r.blob() : null;
  if (!b?.type.startsWith('image/')) throw new Error(`could not read ${ref}`);
  return b;
}
/** the mattes of layer L for a new layer `to`: the saved files copied now, the edited masks when the result is called */
export async function copyMattes(D: RigDoc, L: RigLayer, to: string): Promise<() => void> {
  const m = pmap(D);
  const refs = [
    ...L.mask.filter((src) => !m.has(pk(L.id, src))).map((src) => [maskRef(D, L.id, src), `${assetKey(src)}.mask.png`]),
    ...Object.keys(L.cut).map((src) => [cutRef(D, L.id, src), `${assetKey(src)}.cut.png`]),
  ];
  for (const [ref, file] of refs) await putFile(D, to, file, await readFile(ref));
  return () => {
    for (const src of L.mask) {
      const c = m.get(pk(L.id, src));
      if (!c) continue;
      const cv = document.createElement('canvas');
      cv.width = c.cv.width; cv.height = c.cv.height;
      cv.getContext('2d', { willReadFrequently: true })!.drawImage(c.cv, 0, 0);
      m.set(pk(to, src), { cv, ver: 1, dirty: true });
    }
  };
}

// ---- the bake: what the renderer samples --------------------------------------------------------------------------------

/** pixels of a canvas / image at w × h (cached per source + version) */
const datas = new WeakMap<object, { ver: number; w: number; h: number; d: Uint8ClampedArray }>();
function pixelsOf(src: CanvasImageSource, ver: number, w: number, h: number): Uint8ClampedArray {
  const have = datas.get(src as object);
  if (have && have.ver === ver && have.w === w && have.h === h) return have.d;
  let d: Uint8ClampedArray;
  if (src instanceof HTMLCanvasElement && src.width === w && src.height === h) d = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  else {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(src, 0, 0, w, h);
    d = g.getImageData(0, 0, w, h).data;
  }
  datas.set(src as object, { ver, w, h, d });
  return d;
}

/** the last refine's result for side s, when there is one (undefined while it loads) */
function cutImage(P: MorphPair, L: RigLayer, s: Side): HTMLImageElement | null | undefined {
  const src = srcOf(P, s), c = L.cut[src];
  if (!c) return null;
  return imgReady(cutRef(P.D, L.id, src), c.t);
}

/** does side s have any alpha / hidden paint: cached per mask version */
const infos = new WeakMap<HTMLCanvasElement, { ver: number; alpha: boolean; hid: boolean }>();
function sideInfo(P: MorphPair, L: RigLayer, s: Side): { alpha: boolean; hid: boolean } | null {
  const cv = maskCanvas(P, L, s);
  if (!cv) return L.mask.includes(srcOf(P, s)) ? null : { alpha: false, hid: false };
  const ver = pmap(P.D).get(pk(L.id, srcOf(P, s)))!.ver;
  const have = infos.get(cv);
  if (have && have.ver === ver) return have;
  const d = pixelsOf(cv, ver, cv.width, cv.height);
  let alpha = false, hid = false;
  for (let i = 0; i < d.length && !(alpha && hid); i += 4) { if (d[i] > 8) alpha = true; if (d[i + 2] > 8) hid = true; }
  const info = { ver, alpha, hid };
  infos.set(cv, info);
  return info;
}
/** does the layer take its shape from mattes (either picture)? null while loading */
export function layerMasked(P: MorphPair, L: RigLayer): boolean | null {
  if (!L.mask.length && !pmap(P.D).size) return false;
  const a = sideInfo(P, L, 0), b = sideInfo(P, L, 1);
  if (!a || !b) return null;
  return a.alpha || b.alpha;
}

export interface LayerTex {
  /** colour, straight alpha in a canvas (= premultiplied on upload): alpha = the layer's shape */
  src: HTMLCanvasElement | HTMLImageElement;
  ver: number;
  /** validity (grey): 1 = seen in this picture; null = all seen */
  valid: HTMLCanvasElement | null;
  /** the matte: what this picture sees of the layer (0..255), null when neither masked nor keyed */
  vis: Uint8Array | null;
  /** its alpha is the edge: the outline doesn't clip it */
  masked: boolean;
}
interface Baked { key: string; tex: HTMLCanvasElement; valid: HTMLCanvasElement | null; vis: Uint8Array | null; ver: number }
const baked = new WeakMap<RigDoc, Map<string, Baked>>();
let bakeN = 1;

/**
 * Layer L's texture in side s from its colour source (own pixels / the picture: gen/morph.ts pixSource) and its masks.
 * An unmasked layer without hidden paint is the colour source as is. null while something loads.
 */
export function layerTex(P: MorphPair, L: RigLayer, s: Side, colour: { src: HTMLCanvasElement | HTMLImageElement; ver: number; own: boolean } | null): LayerTex | null {
  if (!colour) return null;
  const masked = layerMasked(P, L);
  if (masked === null) return null;
  const info = sideInfo(P, L, s);
  if (!info) return null;
  const src = srcOf(P, s), { w, h } = P.pics[s];
  const spec = layerKey(P, L, s);
  const keyed = spec ? keyedPicture(src, spec) : null;
  if (spec && !keyed) return null;
  if (!masked && !info.hid && !keyed) return { src: colour.src, ver: colour.ver, valid: null, vis: null, masked: false };
  // a keyed layer without paint is edged by the key, so the outline "mesh from matte" put around it doesn't clip it; a
  // hand-drawn outline still does
  const edged = masked || (!!keyed && L.outline.every((id) => rigOf(P.D).pts.find((p) => p.id === id)?.auto === 1));
  const mcv = maskCanvas(P, L, s);
  const mver = mcv ? pmap(P.D).get(pk(L.id, src))!.ver : 0;
  const cut = masked ? cutImage(P, L, s) : null;
  if (cut === undefined) return null;
  const key = `${masked}|${mver}|${cut ? L.cut[src].t : 0}|${colour.ver}|${colour.own}|${keyed ? keyed.ver : 0}|${w}x${h}`;
  let m = baked.get(P.D);
  if (!m) baked.set(P.D, (m = new Map()));
  const bk = pk(L.id, src);
  let B = m.get(bk);
  if (B && B.key === key) return { src: B.tex, ver: B.ver, valid: B.valid, vis: B.vis, masked: edged };
  const col = pixelsOf(colour.src, colour.ver, w, h);
  const pd = mcv ? pixelsOf(mcv, mver, w, h) : null;
  const cd = cut ? pixelsOf(cut, L.cut[src].t, w, h) : null;
  const tex = B?.tex ?? document.createElement('canvas');
  if (tex.width !== w || tex.height !== h) { tex.width = w; tex.height = h; }
  const out = new ImageData(w, h), o = out.data;
  const matted = masked || !!keyed;
  const vis = matted ? new Uint8Array(w * h) : null;
  const vd = info.hid ? new ImageData(w, h) : null;
  for (let i = 0, p = 0; p < w * h; p++, i += 4) {
    const alpha = pd ? pd[i] / 255 : 0, hid = pd ? pd[i + 2] / 255 : 0;
    let av = 1;
    if (matted) {
      av = masked ? alpha : 1;
      if (keyed) av *= keyed.matte[p] / 255;
      vis![p] = Math.round(av * 255);
    }
    const shape = matted ? Math.max(av, hid) : 1;
    let r = col[i], g = col[i + 1], b = col[i + 2], a = shape;
    if (colour.own) a *= col[i + 3] / 255;
    else if (cd && cd[i + 3] > 1) {
      // the refine's edge colours, as far as the mask still has the alpha they were made for (painted since: the picture)
      const w = 1 - Math.abs(alpha * 255 - cd[i + 3]) / 64;
      if (w > 0) {
        let cr = cd[i], cg = cd[i + 1], cb = cd[i + 2];
        if (spec) [cr, cg, cb] = despill(cr, cg, cb, spec.spec); // the cut was made from the picture as it is
        r += (cr - r) * w; g += (cg - g) * w; b += (cb - b) * w;
      }
    }
    o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = Math.round(a * 255);
    // seen: a matted layer's matte; an unmasked layer is seen wherever it isn't painted hidden
    if (vd) { const v = Math.round((1 - (1 - HIDDEN_VALID) * hid * (1 - (masked ? av : 0))) * 255); vd.data[i] = vd.data[i + 1] = vd.data[i + 2] = v; vd.data[i + 3] = 255; }
  }
  tex.getContext('2d')!.putImageData(out, 0, 0);
  let valid: HTMLCanvasElement | null = null;
  if (vd) {
    valid = B?.valid ?? document.createElement('canvas');
    if (valid.width !== w || valid.height !== h) { valid.width = w; valid.height = h; }
    valid.getContext('2d')!.putImageData(vd, 0, 0);
  }
  B = { key, tex, valid, vis, ver: ++bakeN };
  m.set(bk, B);
  return { src: tex, ver: B.ver, valid, vis, masked: edged };
}

/** the files a mesh's mattes need for these pictures (render preloader) */
export async function preloadMattes(D: RigDoc, layers: RigLayer[], srcs: Set<string>) {
  const ps: Promise<void>[] = [];
  for (const L of layers) {
    for (const s of L.mask) if (srcs.has(s)) ps.push(loadImg(maskRef(D, L.id, s), L.mrev[s] ?? 0).p);
    for (const [s, c] of Object.entries(L.cut)) if (srcs.has(s)) ps.push(loadImg(cutRef(D, L.id, s), c.t).p);
  }
  await Promise.all(ps);
}
