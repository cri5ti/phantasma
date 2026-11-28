// Face morph layer: a cast of faces of one person (cut-outs + dense landmarks from analyze/faces.py) that morph into
// each other — the landmark mesh of face A glides to B's while A's and B's pixels are pulled along it and cross-dissolved.
// Deterministic and scrub-exact: the state at a time is a pure function of the layer time (auto) or of `pos` (manual).
//
// `pos` is the "face position": 2.0 = face 3 exactly, 2.5 = halfway between faces 3 and 4. In auto mode it runs on its own
// (hold, then morph, then hold …); switch auto off and keyframe `pos` to drive it from the song.
import type { ParamDef, Values } from '../core/params';
import { ease } from '../core/params';
import { assetUrl, bump, imageFor } from './assets';
import type { FrameCtx, GenDef } from './types';

export interface FaceSet {
  w: number;
  h: number;
  tris: Uint32Array;
  faceTris?: { idx: Uint32Array; split: number };
  nPrimary: number; // tris = primary triangles, then the gap-filling ones (a full Delaunay of the layout)
  pts: Float32Array[]; // per face: x,y interleaved (landmarks + ring anchors), source px
  files: string[];
  dir: string;
  wFace: Float32Array; // face-layer weight per landmark (fades to 0 at the face oval)
  nLand: number;
  /** optical-flow body layer: per ordered face pair, one displacement (source px) per grid vertex; null = landmarks only */
  flow: { gw: number; gh: number; n: number; unit: number; data: Int16Array } | null;
}

const sets = new Map<string, FaceSet>();
/** folders that turned out to have no face set */
const missing = new Set<string>();
const pending = new Map<string, Promise<FaceSet | null>>();

const dirOf = (p: Values | Record<string, unknown>) => String(p.folder ?? '').replace(/\/+$/, '');

function loadSet(dir: string, probe = false): Promise<FaceSet | null> {
  let pr = pending.get(dir);
  if (!pr) {
    pr = fetch(assetUrl(`${dir}/faces.json`))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(async (j) => {
        const S: FaceSet = {
          w: j.w, h: j.h, dir,
          tris: Uint32Array.from([...(j.tris as number[][]), ...((j.fill ?? []) as number[][])].flat()),
          nPrimary: (j.tris as number[][]).length * 3,
          pts: (j.faces as { pts: number[][] }[]).map((f) => Float32Array.from(f.pts.flat())),
          files: (j.faces as { file: string }[]).map((f) => f.file),
          wFace: Float32Array.from(j.wFace ?? []), nLand: j.nLandmarks ?? 0, flow: null,
        };
        try {
          const fj = await (await fetch(assetUrl(`${dir}/flows.json`))).json();
          const buf = await (await fetch(assetUrl(`${dir}/flows.bin`))).arrayBuffer();
          S.flow = { gw: fj.gw, gh: fj.gh, n: fj.n, unit: fj.unit, data: new Int16Array(buf) };
        } catch { /* no body flow: the landmark mesh covers the whole picture */ }
        sets.set(dir, S);
        bump();
        return S;
      })
      .catch((e) => {
        // probing a picture's folder for a set: most folders have none, that's no error
        if (!probe) console.error(`[mvgen] face set ${dir}: ${e}`);
        missing.add(dir);
        bump();
        return null;
      });
    pending.set(dir, pr);
  }
  return pr;
}

/** The face set of a folder (landmark json), or null while it loads (redraws when it lands). */
function faceSet(dir: string): FaceSet | null {
  const s = sets.get(dir);
  if (!s) void loadSet(dir);
  return s ?? null;
}

/** Awaitable load of every face set + image the project's facemorph layers use (render preloader). */
export async function preloadFaceSets(dirs: string[], probe = false) {
  const { preloadImages } = await import('./assets');
  for (const d of new Set(dirs.filter(Boolean))) {
    const S = await loadSet(d, probe);
    if (S) await preloadImages(S.files.map((f) => `${d}/${f}`));
  }
}
export const faceMorphDirs = (uses: { gen: string; params: Record<string, unknown> }[]) =>
  uses.filter((u) => u.gen === 'facemorph').map((u) => dirOf(u.params));

// ---- WebGL ---------------------------------------------------------------------------------------------------------
interface GL {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  buf: WebGLBuffer;
  uRes: WebGLUniformLocation;
  uMix: WebGLUniformLocation;
  uErase: WebGLUniformLocation;
  texs: WeakMap<object, WebGLTexture>;
}
let G: GL | null = null;

function glState(): GL {
  if (G) return G;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true, alpha: true, stencil: true })!;
  if (!gl) throw new Error('face morph needs WebGL2');
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 aPos; in vec2 aUv; in float aW; uniform vec2 uRes; out vec2 vUv; out float vW;
void main(){ vec2 p = aPos / uRes; gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0); vUv = aUv; vW = aW; }`));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D uTex; uniform float uMix; uniform float uErase; in vec2 vUv; in float vW; out vec4 o;
void main(){ o = uErase > 0.5 ? vec4(0.0, 0.0, 0.0, vW) : texture(uTex, vUv) * (uMix * vW); }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  G = {
    canvas, gl, prog, buf: gl.createBuffer()!, texs: new WeakMap(),
    uRes: gl.getUniformLocation(prog, 'uRes')!, uMix: gl.getUniformLocation(prog, 'uMix')!, uErase: gl.getUniformLocation(prog, 'uErase')!,
  };
  return G;
}

function texFor(g: GL, img: HTMLImageElement): WebGLTexture {
  let t = g.texs.get(img);
  if (t) return t;
  const gl = g.gl;
  t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  g.texs.set(img, t);
  return t;
}

/** The grid triangles (indices into gw × gh vertices), cached per size. */
const gridIdx = new Map<string, Uint32Array>();
function gridTris(gw: number, gh: number) {
  const k = `${gw}x${gh}`;
  let t = gridIdx.get(k);
  if (!t) {
    t = new Uint32Array((gw - 1) * (gh - 1) * 6);
    let o = 0;
    for (let y = 0; y < gh - 1; y++)
      for (let x = 0; x < gw - 1; x++) {
        const i = y * gw + x;
        t.set([i, i + 1, i + gw + 1, i, i + gw + 1, i + gw], o); // positive pixel-space area (like the face layout)
        o += 6;
      }
    gridIdx.set(k, t);
  }
  return t;
}

/**
 * Face `a` → face `b` at amount `e` (0..1), drawn into ctx. `toPx` maps source px → ctx pixels.
 *  body layer  (when flow data exists): a grid over each picture, pushed along the optical flow towards the other face
 *  face layer  : the landmark mesh at lerp(Pa, Pb, e), feathered out at the face oval, laid over the body layer
 * Every layer is the two pictures weighted (1−d, d) — premultiplied adds up to the cross-dissolve.
 */
function drawMorph(ctx: CanvasRenderingContext2D, S: FaceSet, a: number, b: number, e: number, imgs: [HTMLImageElement, HTMLImageElement], toPx: DOMMatrix, dissolve: number) {
  const g = glState();
  const gl = g.gl;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  gl.useProgram(g.prog);
  gl.uniform2f(g.uRes, w, h);
  gl.activeTexture(gl.TEXTURE0);
  gl.enable(gl.BLEND);
  gl.enable(gl.STENCIL_TEST);
  gl.stencilFunc(gl.EQUAL, 0, 0xff); // each pixel is covered once per pass, however the mesh overlaps itself
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
  gl.enable(gl.CULL_FACE);
  gl.frontFace(gl.CW); // layout triangles have positive pixel-space area, which is clockwise in the flipped clip space
  gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
  const aPos = gl.getAttribLocation(g.prog, 'aPos'), aUv = gl.getAttribLocation(g.prog, 'aUv'), aW = gl.getAttribLocation(g.prog, 'aW');
  const d = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e) * dissolve + e * (1 - dissolve);
  const pt = new DOMPoint();
  const toScreen = (x: number, y: number, out: number[] | Float32Array, o: number) => {
    pt.x = x; pt.y = y;
    const q = toPx.transformPoint(pt);
    out[o] = q.x; out[o + 1] = q.y;
  };

  // one pass: triangles (index list) of vertex arrays pos (screen px) / uv (0..1) / wv, drawn with the texture, order by priority ranges
  const pass = (idx: Uint32Array, ranges: number[], pos: Float32Array, uv: Float32Array, wv: Float32Array | null, img: HTMLImageElement | null, mix: number, erase: boolean, cull: boolean) => {
    const nt = idx.length;
    const data = new Float32Array(nt * 5);
    for (let k = 0; k < nt; k++) {
      const i = idx[k];
      data[k * 5] = pos[i * 2]; data[k * 5 + 1] = pos[i * 2 + 1];
      data[k * 5 + 2] = uv[i * 2]; data[k * 5 + 3] = uv[i * 2 + 1];
      data[k * 5 + 4] = wv ? wv[i] : 1;
    }
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    for (const [loc, size, off] of [[aPos, 2, 0], [aUv, 2, 8], [aW, 1, 16]] as const) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 20, off);
    }
    if (img) gl.bindTexture(gl.TEXTURE_2D, texFor(g, img));
    gl.uniform1f(g.uMix, mix);
    gl.uniform1f(g.uErase, erase ? 1 : 0);
    gl.blendFunc(erase ? gl.ZERO : gl.ONE, erase ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    // priority by stencil (first draw of a pixel wins): intact triangles of each range in turn, then the folded ones
    const sides = cull ? [gl.BACK, gl.FRONT] : [0];
    for (const side of sides) {
      if (cull) { gl.enable(gl.CULL_FACE); gl.cullFace(side); } else gl.disable(gl.CULL_FACE);
      let from = 0;
      for (const to of ranges) { gl.drawArrays(gl.TRIANGLES, from, to - from); from = to; }
    }
  };

  const Pa = S.pts[a], Pb = S.pts[b];
  const flow = S.flow;

  // ---- body layer
  if (flow) {
    const { gw, gh } = flow;
    const nv = gw * gh;
    const idx = gridTris(gw, gh);
    const stepX = S.w / (gw - 1), stepY = S.h / (gh - 1);
    const fa = (a * flow.n + b) * nv * 2, fb = (b * flow.n + a) * nv * 2;
    const uvs = new Float32Array(nv * 2);
    const posA = new Float32Array(nv * 2), posB = new Float32Array(nv * 2);
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x, px = x * stepX, py = y * stepY;
        uvs[i * 2] = px / S.w; uvs[i * 2 + 1] = py / S.h;
        const u = 1 / flow.unit;
        // border vertices slide along the border only, so the picture keeps filling its frame
        const mx = x === 0 || x === gw - 1 ? 0 : 1, my = y === 0 || y === gh - 1 ? 0 : 1;
        if (a !== b) {
          toScreen(px + e * flow.data[fa + i * 2] * u * mx, py + e * flow.data[fa + i * 2 + 1] * u * my, posA, i * 2);
          toScreen(px + (1 - e) * flow.data[fb + i * 2] * u * mx, py + (1 - e) * flow.data[fb + i * 2 + 1] * u * my, posB, i * 2);
        } else { toScreen(px, py, posA, i * 2); posB.set(posA.subarray(i * 2, i * 2 + 2), i * 2); }
      }
    pass(idx, [idx.length], posA, uvs, null, imgs[0], 1 - d, false, false);
    if (d > 0) pass(idx, [idx.length], posB, uvs, null, imgs[1], d, false, false);
  }

  // ---- face layer: the landmark mesh (everything, when there is no body layer)
  const n = Pa.length / 2;
  const pos = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) toScreen(Pa[i * 2] + (Pb[i * 2] - Pa[i * 2]) * e, Pa[i * 2 + 1] + (Pb[i * 2 + 1] - Pa[i * 2 + 1]) * e, pos, i * 2);
  const uvA = new Float32Array(n * 2), uvB = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    uvA[i * 2] = Pa[i * 2] / S.w; uvA[i * 2 + 1] = Pa[i * 2 + 1] / S.h;
    uvB[i * 2] = Pb[i * 2] / S.w; uvB[i * 2 + 1] = Pb[i * 2 + 1] / S.h;
  }
  let tris = S.tris, ranges = [S.nPrimary, S.tris.length];
  let wv: Float32Array | null = null;
  if (flow && S.wFace.length) {
    // landmark-only triangles (tessellation, then the Delaunay ones that stay inside the landmarks), weighted by wFace
    if (!S.faceTris) {
      const keep = (from: number, to: number) => {
        const o: number[] = [];
        for (let k = from; k < to; k += 3) if (S.tris[k] < S.nLand && S.tris[k + 1] < S.nLand && S.tris[k + 2] < S.nLand) o.push(S.tris[k], S.tris[k + 1], S.tris[k + 2]);
        return o;
      };
      const p1 = keep(0, S.nPrimary), p2 = keep(S.nPrimary, S.tris.length);
      S.faceTris = { idx: Uint32Array.from([...p1, ...p2]), split: p1.length };
    }
    tris = S.faceTris.idx;
    ranges = [S.faceTris.split, tris.length];
    wv = S.wFace;
    pass(tris, ranges, pos, uvA, wv, null, 0, true, true); // make room in the body layer
  }
  pass(tris, ranges, pos, uvA, wv, imgs[0], 1 - d, false, true);
  if (d > 0) pass(tris, ranges, pos, uvB, wv, imgs[1], d, false, true);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(g.canvas, 0, 0);
  ctx.restore();
}

// ---- the generator -------------------------------------------------------------------------------------------------
const PARAMS: ParamDef[] = [
  { key: 'folder', label: 'Folder', type: 'text', default: '_phantasma/faces/faces1', static: true, group: 'Faces', hint: 'output of analyze/faces.py (faces.json + face-NN.png)' },
  { key: 'order', type: 'text', default: '', static: true, group: 'Faces', hint: 'face numbers in play order, e.g. "1,3,2,5" (empty = all, in order)' },
  { key: 'auto', label: 'Auto sequence', type: 'bool', default: true, static: true, group: 'Timing', hint: 'hold + morph through the order on its own; off = drive "Face position" by keyframes' },
  { key: 'hold', label: 'Hold (s)', type: 'number', default: 1.5, min: 0, max: 30, step: 0.05, static: true, group: 'Timing' },
  { key: 'morph', label: 'Morph (s)', type: 'number', default: 3, min: 0.1, max: 30, step: 0.05, static: true, group: 'Timing' },
  { key: 'pos', label: 'Face position', type: 'number', default: 0, min: 0, max: 99, step: 0.01, group: 'Timing', hint: 'manual mode: 0 = first face, 0.5 = halfway to the second …' },
  { key: 'easing', type: 'select', default: 'easeInOut', options: ['linear', 'easeInOut', 'smooth'], static: true, group: 'Timing', hint: 'easeInOut/smooth start and end the morph at rest (smooth = quintic, softest)' },
  { key: 'dissolve', label: 'Dissolve shaping', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Timing', hint: '1 = the cross-dissolve eases in the middle of the morph, 0 = linear with the warp' },
  { key: 'fit', type: 'select', default: 'cover', options: ['contain', 'cover'], static: true, group: 'Placement' },
  { key: 'scale', type: 'number', default: 1, min: 0.1, max: 4, step: 0.001, group: 'Placement' },
  { key: 'x', label: 'Offset X', type: 'number', default: 0, min: -3000, max: 3000, step: 0.5, group: 'Placement' },
  { key: 'y', label: 'Offset Y', type: 'number', default: 0, min: -3000, max: 3000, step: 0.5, group: 'Placement' },
];

const smooth5 = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);

function orderOf(p: Values, n: number): number[] {
  const o = String(p.order ?? '').split(/[\s,]+/).map((s) => parseInt(s, 10) - 1).filter((i) => i >= 0 && i < n);
  return o.length ? o : Array.from({ length: n }, (_, i) => i);
}

export const faceMorphGen: GenDef = {
  id: 'facemorph',
  name: 'Face morph',
  category: 'deform',
  params: PARAMS,
  thumb: (p) => faceFile(p.folder ?? PARAMS[0].default, 1),
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
    const S = faceSet(dirOf(p));
    if (!S) return;
    const order = orderOf(p, S.pts.length);
    const N = order.length;
    // continuous position along the order
    let pos: number;
    if (p.auto) {
      const cyc = Math.max(0.01, p.hold + p.morph);
      const k = Math.floor(Math.max(0, f.layerT) / cyc);
      const ph = Math.max(0, f.layerT) - k * cyc;
      const x = Math.min(1, Math.max(0, (ph - p.hold) / p.morph));
      pos = k + (p.easing === 'linear' ? x : p.easing === 'smooth' ? smooth5(x) : ease('easeInOut', x));
    } else pos = Math.max(0, p.pos);
    const k0 = Math.floor(pos);
    let e = pos - k0;
    // manual positions are shaped too, so a linear keyframe ramp still eases through each face
    if (!p.auto && e > 0) e = p.easing === 'linear' ? e : p.easing === 'smooth' ? smooth5(e) : ease('easeInOut', e);
    const ia = order[k0 % N], ib = order[(k0 + 1) % N];
    const ia2 = ia, ib2 = N === 1 ? ia : ib;
    const ima = imageFor(`${S.dir}/${S.files[ia2]}`), imb = imageFor(`${S.dir}/${S.files[ib2]}`);
    if (!ima || !imb) return;
    const s0 = p.fit === 'contain' ? Math.min(f.W / S.w, f.H / S.h) : Math.max(f.W / S.w, f.H / S.h);
    const m = new DOMMatrix().translate(f.W / 2 + p.x, f.H / 2 + p.y).scale(p.scale * s0).translate(-S.w / 2, -S.h / 2);
    try {
      drawMorph(ctx, S, ia2, ib2, e, [ima, imb], ctx.getTransform().multiply(m), p.dissolve);
    } catch (err) {
      console.error('[mvgen] face morph failed', err);
    }
  },
};

// ---- morphing between two image clips: pictures of one face set ---------------------------------------------------
// A face set is a folder with faces.json (+ flows.bin) next to its pictures (analyze/faces.py writes it into a media
// folder, so the pictures are ordinary footage). Two image clips whose pictures sit in the same set can morph.

const faceIndex = (S: FaceSet, v: unknown) => Math.min(S.pts.length - 1, Math.max(0, Math.round(Number(v) || 1) - 1));
const split = (src: string) => { const k = src.lastIndexOf('/'); return { dir: k < 0 ? '' : src.slice(0, k), file: src.slice(k + 1) }; };

/**
 * The face set picture `src` (project path) belongs to: its set + index; null = not part of a face set, undefined =
 * still finding out (redraws when known).
 */
export function faceOf(src: string): { S: FaceSet; i: number } | null | undefined {
  const { dir, file } = split(src);
  if (missing.has(dir)) return null;
  const S = sets.get(dir);
  if (!S) { void loadSet(dir, true); return undefined; }
  const i = S.files.indexOf(file);
  return i < 0 ? null : { S, i };
}

export interface FacePair { S: FaceSet; ia: number; ib: number }
/** both pictures in one face set → the pair to morph; null = they can't morph; undefined = not known yet */
export function facePair(srcA: string, srcB: string): FacePair | null | undefined {
  const a = faceOf(srcA), b = faceOf(srcB);
  if (a === null || b === null) return null;
  if (!a || !b) return undefined;
  return a.S === b.S ? { S: a.S, ia: a.i, ib: b.i } : null;
}

/** face-set folders of these pictures (render preloader: sets + their pictures load before the first frame) */
export const faceDirsOf = (srcs: string[]) => [...new Set(srcs.map((s) => split(s).dir))];

/** the set's size in source px (for placing it like the image clips do) */
export const faceSize = (S: FaceSet) => ({ w: S.w, h: S.h });

const lerpM = (a: DOMMatrix, b: DOMMatrix, e: number) =>
  new DOMMatrix([a.a + (b.a - a.a) * e, a.b + (b.b - a.b) * e, a.c + (b.c - a.c) * e, a.d + (b.d - a.d) * e, a.e + (b.e - a.e) * e, a.f + (b.f - a.f) * e]);

/**
 * Draw the in-between of a face pair at progress x (0..1, unshaped; eased by tp.easing, cross-dissolve shaped by
 * tp.dissolve). `toPxA` / `toPxB` map each picture's source px → ctx pixels (the two clips' placements); the warp glides
 * between them. Returns false while a picture is still loading.
 */
export function drawFacePair(ctx: CanvasRenderingContext2D, P: FacePair, x: number, tp: Record<string, unknown>, toPxA: DOMMatrix, toPxB: DOMMatrix): boolean {
  const { S, ia, ib } = P;
  const ima = imageFor(`${S.dir}/${S.files[ia]}`), imb = imageFor(`${S.dir}/${S.files[ib]}`);
  if (!ima || !imb) return false;
  const e = tp.easing === 'linear' ? x : tp.easing === 'smooth' ? smooth5(x) : ease('easeInOut', x);
  const dissolve = typeof tp.dissolve === 'number' ? tp.dissolve : 1;
  try {
    drawMorph(ctx, S, ia, ib, e, [ima, imb], lerpM(toPxA, toPxB, e), dissolve);
  } catch (err) {
    console.error('[mvgen] face morph failed', err);
  }
  return true;
}

/** a face set's pictures (converting a face-morph layer into clips) */
export async function faceSetFiles(folder: string): Promise<{ dir: string; files: string[] } | null> {
  const S = await loadSet(folder.replace(/\/+$/, ''));
  return S ? { dir: S.dir, files: S.files } : null;
}

/** the picture of face n (1-based) of a folder's set, once the set is loaded */
function faceFile(folder: unknown, n: unknown): string | undefined {
  const S = faceSet(String(folder ?? '').replace(/\/+$/, ''));
  return S && S.files.length ? `${S.dir}/${S.files[faceIndex(S, n)]}` : undefined;
}
