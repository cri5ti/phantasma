// Face morph layer: a cast of faces of one person (cut-outs + dense landmarks from analyze/faces.py) that morph into
// each other — the landmark mesh of face A glides to B's while A's and B's pixels are pulled along it and cross-dissolved.
// Deterministic and scrub-exact: the state at a time is a pure function of the layer time (auto) or of `pos` (manual).
//
// `pos` is the "face position": 2.0 = face 3 exactly, 2.5 = halfway between faces 3 and 4. In auto mode it runs on its own
// (hold, then morph, then hold …); switch auto off and keyframe `pos` to drive it from the song.
import type { ParamDef, Values } from '../core/params';
import { ease } from '../core/params';
import { assetUrl, bump, imageFor } from './assets';
import { cdt } from '../core/cdt';
import type { FrameCtx, GenDef } from './types';
import { drawRigPair, rigPixRefs, type Rig } from './meshrig';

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
  /**
   * depth-aware face layer (sets from faces.py with depth): per face the landmarks as detected (x,y — folded where the
   * head turns away), their depth (px, smaller = nearer) and visibility 0..1; `tess` = the face triangles. With these the
   * face is drawn with a depth test (the front of the face hides its far side) and each spot takes its pixels from the
   * picture(s) where it is actually visible. Manual edits (faces.edit.json) are applied on top.
   */
  depth?: { raw: Float32Array[]; z: Float32Array[]; vis: Float32Array[]; tess: Uint32Array; zScale: number };
  /** the manual edits applied (faces.edit.json) */
  edits?: FaceEdits;
  /** per picture: face-layer cover of the body grid (faceCover) */
  cover?: Map<number, Float32Array>;
  /** landmark groups (point editor region selection) and their outlines (pairs of landmarks) */
  regions?: Record<string, number[]>;
  edges?: Record<string, number[][]>;
  /** bumps with every edit (caches of the pair meshes key on it) */
  ver?: number;
  /** the detected data, before manual edits (reset) */
  orig: { pts: Float32Array[]; raw?: Float32Array[]; vis?: Float32Array[] };
}

const sets = new Map<string, FaceSet>();
/** folders that turned out to have no face set */
const missing = new Set<string>();
const pending = new Map<string, Promise<FaceSet | null>>();

const dirOf = (p: Values | Record<string, unknown>) => String(p.folder ?? '').replace(/\/+$/, '');

/** forget which folders turned out not to be face sets (after analyzing new ones) */
export function forgetMissingSets() { missing.clear(); bump(); }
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
          wFace: Float32Array.from(j.wFace ?? []), nLand: j.nLandmarks ?? 0, flow: null, orig: { pts: [] }, regions: j.regions, edges: j.edges,
        };
        const fs = j.faces as { raw?: number[][]; z?: number[]; vis?: number[] }[];
        if (j.nTess && fs.every((f) => f.raw && f.z && f.vis)) {
          const z = fs.map((f) => Float32Array.from(f.z!));
          const zMax = Math.max(1, ...z.map((a) => Math.max(...Array.from(a, Math.abs))));
          S.depth = {
            raw: fs.map((f) => Float32Array.from(f.raw!.flat())), z, vis: fs.map((f) => Float32Array.from(f.vis!)),
            tess: Uint32Array.from((j.tris as number[][]).slice(0, j.nTess).flat()), zScale: 1 / (zMax * 1.25),
          };
        }
        S.orig = { pts: S.pts.map((a) => a.slice()), raw: S.depth?.raw.map((a) => a.slice()), vis: S.depth?.vis.map((a) => a.slice()) };
        await applyEdits(S);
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
    if (S) await preloadImages([...S.files.map((f) => `${d}/${f}`), ...rigPixRefs(S)]);
  }
}
export const faceMorphDirs = (uses: { gen: string; params: Record<string, unknown> }[]) =>
  uses.filter((u) => u.gen === 'facemorph').map((u) => dirOf(u.params));

// ---- WebGL ---------------------------------------------------------------------------------------------------------
interface GL {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  /** body layer with face holes: each picture into its own buffers (colour + hole mask), then a weighted blend */
  bprog: WebGLProgram;
  cprog: WebGLProgram;
  fbs: { w: number; h: number; fb: WebGLFramebuffer[]; tex: WebGLTexture[] } | null;
  quad: WebGLBuffer;
  /** depth-aware face layer: both pictures in one pass, weighted by where each sees the spot */
  dprog: WebGLProgram;
  du: Record<'uRes' | 'uZs' | 'uD' | 'uErase' | 'uA' | 'uB', WebGLUniformLocation>;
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
  const dprog = gl.createProgram()!;
  gl.attachShader(dprog, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 aPos; in float aZ; in vec2 aUvA; in vec2 aUvB; in vec2 aVis; in float aW; uniform vec2 uRes; uniform float uZs;
out vec2 vUvA; out vec2 vUvB; out vec2 vVis; out float vW;
void main(){ vec2 p = aPos / uRes; gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, clamp(aZ * uZs, -1.0, 1.0), 1.0);
  vUvA = aUvA; vUvB = aUvB; vVis = aVis; vW = aW; }`));
  gl.attachShader(dprog, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D uA; uniform sampler2D uB; uniform float uD; uniform float uErase;
in vec2 vUvA; in vec2 vUvB; in vec2 vVis; in float vW; out vec4 o;
void main(){
  if (uErase > 0.5) { o = vec4(0.0, 0.0, 0.0, vW); return; }
  // each picture counts where it sees this spot: a cheek turned away in one picture takes the other's pixels
  float wa = (1.0 - uD) * vVis.x, wb = uD * vVis.y, s = wa + wb;
  if (s < 1e-3) { wa = 1.0 - uD; wb = uD; s = 1.0; }
  o = (texture(uA, vUvA) * wa + texture(uB, vUvB) * wb) / s * vW;
}`));
  gl.linkProgram(dprog);
  if (!gl.getProgramParameter(dprog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(dprog) ?? 'link');
  const du = Object.fromEntries(['uRes', 'uZs', 'uD', 'uErase', 'uA', 'uB'].map((k) => [k, gl.getUniformLocation(dprog, k)!])) as GL['du'];
  const link = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    return p;
  };
  // body pass into two targets: the warped picture, and how much of it is NOT its own face (1 = body, 0 = face)
  const bprog = link(`#version 300 es
in vec2 aPos; in vec2 aUv; in float aW; uniform vec2 uRes; out vec2 vUv; out float vM;
void main(){ vec2 p = aPos / uRes; gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0); vUv = aUv; vM = aW; }`, `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 vUv; in float vM; layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oM;
void main(){ oC = texture(uTex, vUv); oM = vec4(vM, 0.0, 0.0, 1.0); }`);
  // blend: ((1−d)·mA·A + d·mB·B) / ((1−d)·mA + d·mB), with a floor so it falls back to the plain dissolve inside both faces
  const cprog = link(`#version 300 es
in vec2 aQ; out vec2 vQ; void main(){ vQ = aQ * 0.5 + 0.5; gl_Position = vec4(aQ, 0.0, 1.0); }`, `#version 300 es
precision highp float; uniform sampler2D uCA; uniform sampler2D uMA; uniform sampler2D uCB; uniform sampler2D uMB; uniform float uD;
in vec2 vQ; out vec4 o;
void main(){
  float ma = texture(uMA, vQ).r + 0.03, mb = texture(uMB, vQ).r + 0.03;
  float wa = (1.0 - uD) * ma, wb = uD * mb;
  o = (texture(uCA, vQ) * wa + texture(uCB, vQ) * wb) / (wa + wb);
}`);
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  G = {
    canvas, gl, prog, dprog, du, bprog, cprog, fbs: null, quad, buf: gl.createBuffer()!, texs: new WeakMap(),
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
/** how the picture outside the face moves: optical flow, flow corrected to the custom points, or the custom mesh alone */
export type BodyMode = 'flow' | 'pins' | 'mesh';

function drawMorph(ctx: CanvasRenderingContext2D, S: FaceSet, a: number, b: number, e: number, imgs: [HTMLImageElement, HTMLImageElement], toPx: DOMMatrix, dissolve: number, layered = false, body: BodyMode = 'flow') {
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
  const flow = body === 'mesh' && a !== b ? null : S.flow;
  // the body layer by the custom mesh alone (no optical flow): piecewise-linear warp, two pictures dissolved
  if (body === 'mesh' && a !== b) {
    const M = pairMesh(S, a, b, layered);
    const nv = M.posA.length / 2;
    const pos = new Float32Array(nv * 2), uvA = new Float32Array(nv * 2), uvB = new Float32Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      toScreen(M.posA[i * 2] + (M.posB[i * 2] - M.posA[i * 2]) * e, M.posA[i * 2 + 1] + (M.posB[i * 2 + 1] - M.posA[i * 2 + 1]) * e, pos, i * 2);
      uvA[i * 2] = M.posA[i * 2] / S.w; uvA[i * 2 + 1] = M.posA[i * 2 + 1] / S.h;
      uvB[i * 2] = M.posB[i * 2] / S.w; uvB[i * 2 + 1] = M.posB[i * 2 + 1] / S.h;
    }
    pass(M.tris, [M.tris.length], pos, uvA, null, imgs[0], 1 - d, false, false);
    if (d > 0) pass(M.tris, [M.tris.length], pos, uvB, null, imgs[1], d, false, false);
  }
  const hasBody = !!S.flow || (body === 'mesh' && a !== b);

  // ---- body layer
  if (flow) {
    const { gw, gh } = flow;
    const nv = gw * gh;
    const idx = gridTris(gw, gh);
    const stepX = S.w / (gw - 1), stepY = S.h / (gh - 1);
    const fa = (a * flow.n + b) * nv * 2, fb = (b * flow.n + a) * nv * 2;
    const uvs = new Float32Array(nv * 2);
    const posA = new Float32Array(nv * 2), posB = new Float32Array(nv * 2);
    // pins: the flow corrected so the custom points (and the face outline) land where they are placed
    const corr = body === 'pins' && a !== b ? pinCorrection(S, a, b, layered) : null;
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x, px = x * stepX, py = y * stepY;
        uvs[i * 2] = px / S.w; uvs[i * 2 + 1] = py / S.h;
        const u = 1 / flow.unit;
        // border vertices slide along the border only, so the picture keeps filling its frame
        const mx = x === 0 || x === gw - 1 ? 0 : 1, my = y === 0 || y === gh - 1 ? 0 : 1;
        if (a !== b) {
          const cax = corr ? corr.a[i * 2] : 0, cay = corr ? corr.a[i * 2 + 1] : 0, cbx = corr ? corr.b[i * 2] : 0, cby = corr ? corr.b[i * 2 + 1] : 0;
          toScreen(px + e * (flow.data[fa + i * 2] * u + cax) * mx, py + e * (flow.data[fa + i * 2 + 1] * u + cay) * my, posA, i * 2);
          toScreen(px + (1 - e) * (flow.data[fb + i * 2] * u + cbx) * mx, py + (1 - e) * (flow.data[fb + i * 2 + 1] * u + cby) * my, posB, i * 2);
        } else { toScreen(px, py, posA, i * 2); posB.set(posA.subarray(i * 2, i * 2 + 2), i * 2); }
      }
    if (layered && S.depth && a !== b && d > 0 && d < 1) {
      // each picture's own face is a hole in its body layer (the face layer draws the face): where one picture's face
      // was, the other picture's body fills in at full strength instead of a half-faded ghost of the face — blended per
      // pixel from two off-screen layers, the weights always summing to 1
      const ca = faceCover(S, a, gw, gh), cb = faceCover(S, b, gw, gh);
      bodyHoles(g, idx, [posA, posB], uvs, [ca, cb], imgs, d, w, h);
    } else {
      pass(idx, [idx.length], posA, uvs, null, imgs[0], 1 - d, false, false);
      if (d > 0) pass(idx, [idx.length], posB, uvs, null, imgs[1], d, false, false);
    }
  }

  // ---- face layer, depth-aware: the front of the face hides its far side, each spot from the picture(s) that see it
  if (layered && hasBody && S.depth && S.wFace.length) {
    gl.useProgram(g.prog);
    drawFaceDepth(g, S, a, b, e, d, imgs, toScreen, w, h);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(g.canvas, 0, 0);
    ctx.restore();
    return;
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
  if (hasBody && S.wFace.length) {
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

/** off-screen targets for the body layer: per picture a colour + a mask texture (canvas size) */
function bodyTargets(g: GL, w: number, h: number) {
  const gl = g.gl;
  if (g.fbs && g.fbs.w === w && g.fbs.h === h) return g.fbs;
  if (g.fbs) { g.fbs.fb.forEach((f) => gl.deleteFramebuffer(f)); g.fbs.tex.forEach((t) => gl.deleteTexture(t)); }
  const tex: WebGLTexture[] = [], fb: WebGLFramebuffer[] = [];
  for (let k = 0; k < 4; k++) {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k2, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k2, v);
    tex.push(t);
  }
  for (let p = 0; p < 2; p++) {
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex[p * 2], 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, tex[p * 2 + 1], 0);
    fb.push(f);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  g.fbs = { w, h, fb, tex };
  return g.fbs;
}

/**
 * Body layer with face holes: each picture's warped grid goes into its own colour + mask target (mask = 1 − its face
 * cover, carried along the grid), then one full-frame pass blends them with weights that always sum to 1.
 */
function bodyHoles(g: GL, idx: Uint32Array, pos: [Float32Array, Float32Array], uvs: Float32Array, cover: [Float32Array, Float32Array],
  imgs: [HTMLImageElement, HTMLImageElement], d: number, w: number, h: number) {
  const gl = g.gl;
  const T = bodyTargets(g, w, h);
  gl.useProgram(g.bprog);
  gl.disable(gl.BLEND);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  const loc = (n: string) => gl.getAttribLocation(g.bprog, n);
  const nt = idx.length;
  for (let p = 0; p < 2; p++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb[p]);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, w, h);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [1, 0, 0, 1]);
    const data = new Float32Array(nt * 5);
    const P = pos[p], C = cover[p];
    for (let k = 0; k < nt; k++) {
      const i = idx[k], o = k * 5;
      data[o] = P[i * 2]; data[o + 1] = P[i * 2 + 1]; data[o + 2] = uvs[i * 2]; data[o + 3] = uvs[i * 2 + 1]; data[o + 4] = 1 - C[i];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    for (const [n, size, off] of [['aPos', 2, 0], ['aUv', 2, 8], ['aW', 1, 16]] as const) {
      gl.enableVertexAttribArray(loc(n));
      gl.vertexAttribPointer(loc(n), size, gl.FLOAT, false, 20, off);
    }
    gl.uniform2f(gl.getUniformLocation(g.bprog, 'uRes'), w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texFor(g, imgs[p]));
    gl.uniform1i(gl.getUniformLocation(g.bprog, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, nt);
  }
  for (const n of ['aPos', 'aUv', 'aW']) gl.disableVertexAttribArray(loc(n));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, w, h);
  // blend onto the (cleared) canvas
  gl.useProgram(g.cprog);
  const names = ['uCA', 'uMA', 'uCB', 'uMB'];
  for (let k = 0; k < 4; k++) {
    gl.activeTexture(gl.TEXTURE0 + k);
    gl.bindTexture(gl.TEXTURE_2D, T.tex[k]);
    gl.uniform1i(gl.getUniformLocation(g.cprog, names[k]), k);
  }
  gl.uniform1f(gl.getUniformLocation(g.cprog, 'uD'), d);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.quad);
  const q = gl.getAttribLocation(g.cprog, 'aQ');
  gl.enableVertexAttribArray(q);
  gl.vertexAttribPointer(q, 2, gl.FLOAT, false, 8, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.disableVertexAttribArray(q);
  gl.activeTexture(gl.TEXTURE0);
  gl.enable(gl.BLEND);
  gl.useProgram(g.prog);
}

/**
 * How much of picture `f`'s face (its face layer: the tessellation at the detected landmarks, weighted by wFace) covers
 * each body-grid vertex, 0..1. Computed once per picture (and again after edits).
 */
function faceCover(S: FaceSet, f: number, gw: number, gh: number): Float32Array {
  S.cover ??= new Map();
  const hit = S.cover.get(f);
  if (hit) return hit;
  const D = S.depth!;
  const P = D.raw[f], T = D.tess, W = S.wFace;
  const out = new Float32Array(gw * gh);
  const sx = S.w / (gw - 1), sy = S.h / (gh - 1);
  for (let k = 0; k < T.length; k += 3) {
    const i0 = T[k], i1 = T[k + 1], i2 = T[k + 2];
    const ax = P[i0 * 2] / sx, ay = P[i0 * 2 + 1] / sy, bx = P[i1 * 2] / sx, by = P[i1 * 2 + 1] / sy, cx = P[i2 * 2] / sx, cy = P[i2 * 2 + 1] / sy;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(gw - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(gh - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
        const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        const v = l1 * (W[i0] ?? 1) + l2 * (W[i1] ?? 1) + l3 * (W[i2] ?? 1);
        const j = y * gw + x;
        if (v > out[j]) out[j] = v;
      }
  }
  S.cover.set(f, out);
  return out;
}

/**
 * The face layer with depth: landmarks at lerp(rawA, rawB, e), depth lerp(zA, zB, e).
 *  1. depth  — depth-only pass: the nearest face surface per pixel
 *  2. erase  — makes room in the body layer under that surface (its weight wFace)
 *  3. colour — the same surface: both pictures, each weighted by its visibility at the spot, added into the room
 */
function drawFaceDepth(g: GL, S: FaceSet, a: number, b: number, e: number, d: number, imgs: [HTMLImageElement, HTMLImageElement],
  toScreen: (x: number, y: number, out: Float32Array, o: number) => void, w: number, h: number) {
  const gl = g.gl;
  const D = S.depth!;
  const Ra = D.raw[a], Rb = D.raw[b], Za = D.z[a], Zb = D.z[b], Va = D.vis[a], Vb = D.vis[b];
  const idx = D.tess;
  const nt = idx.length;
  const pos = new Float32Array(2);
  // interleaved per triangle corner: pos 2, z 1, uvA 2, uvB 2, vis 2, w 1 = 10 floats
  const data = new Float32Array(nt * 10);
  for (let k = 0; k < nt; k++) {
    const i = idx[k], o = k * 10;
    toScreen(Ra[i * 2] + (Rb[i * 2] - Ra[i * 2]) * e, Ra[i * 2 + 1] + (Rb[i * 2 + 1] - Ra[i * 2 + 1]) * e, pos, 0);
    data[o] = pos[0]; data[o + 1] = pos[1];
    data[o + 2] = Za[i] + (Zb[i] - Za[i]) * e;
    data[o + 3] = Ra[i * 2] / S.w; data[o + 4] = Ra[i * 2 + 1] / S.h;
    data[o + 5] = Rb[i * 2] / S.w; data[o + 6] = Rb[i * 2 + 1] / S.h;
    data[o + 7] = a === b ? 1 : Va[i]; data[o + 8] = a === b ? 1 : Vb[i];
    data[o + 9] = S.wFace[i] ?? 1;
  }
  gl.useProgram(g.dprog);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  for (const [name, size, off] of [['aPos', 2, 0], ['aZ', 1, 8], ['aUvA', 2, 12], ['aUvB', 2, 20], ['aVis', 2, 28], ['aW', 1, 36]] as const) {
    const loc = gl.getAttribLocation(g.dprog, name);
    if (loc < 0) continue;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, off);
  }
  gl.uniform2f(g.du.uRes, w, h);
  gl.uniform1f(g.du.uZs, D.zScale);
  gl.uniform1f(g.du.uD, d);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texFor(g, imgs[0]));
  gl.uniform1i(g.du.uA, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texFor(g, imgs[1]));
  gl.uniform1i(g.du.uB, 1);
  gl.disable(gl.CULL_FACE);
  // 1. depth: the nearest face surface per pixel
  gl.disable(gl.STENCIL_TEST);
  gl.enable(gl.DEPTH_TEST);
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
  gl.colorMask(false, false, false, false);
  gl.drawArrays(gl.TRIANGLES, 0, nt);
  gl.colorMask(true, true, true, true);
  gl.depthMask(false);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  // 2. erase: room in the body layer, by the weight of that same nearest surface
  gl.uniform1f(g.du.uErase, 1);
  gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.TRIANGLES, 0, nt);
  // 3. colour: the nearest surface, added into the room
  gl.uniform1f(g.du.uErase, 0);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.drawArrays(gl.TRIANGLES, 0, nt);
  gl.depthMask(true);
  gl.disable(gl.DEPTH_TEST);
  gl.activeTexture(gl.TEXTURE0);
  for (const name of ['aPos', 'aZ', 'aUvA', 'aUvB', 'aVis', 'aW']) { const loc = gl.getAttribLocation(g.dprog, name); if (loc >= 0) gl.disableVertexAttribArray(loc); }
}

// ---- manual edits of a set's landmarks (faces.edit.json beside faces.json) ------------------------------------------
// Per picture: moved landmarks (absolute source px) and visibility overrides. Applied over the detected data at load;
// the editor (FaceEditor) writes the file and calls reloadFaceSet.

export interface FaceEdits {
  faces: Record<string, { pts?: Record<string, [number, number]>; vis?: Record<string, number> }>;
  /**
   * custom points (outside the face, to pin features for the body layer): per picture a position + whether it was placed
   * by hand (1) or estimated from the optical flow (0); seams = forced mesh edges between vertex keys
   * ('l<landmark>', 'c<custom id>', 'b<border anchor>')
   */
  custom?: { next: number; pts: CustomPt[]; seams: [string, string][] };
  /** the manual mesh (meshrig.ts): layers, user points, per-triangle texture source */
  rig?: Rig;
}
export interface CustomPt { id: number; at: Record<string, [number, number, number]> }

async function applyEdits(S: FaceSet) {
  let ed: FaceEdits | null = null;
  try {
    const r = await fetch(assetUrl(`${S.dir}/faces.edit.json`), { cache: 'no-store' });
    if (r.ok) ed = await r.json();
  } catch { /* none */ }
  S.edits = ed ?? { faces: {} };
  S.files.forEach((f, i) => {
    const fe = S.edits!.faces[f];
    if (!fe) return;
    for (const [k, p] of Object.entries(fe.pts ?? {})) setPt(S, i, Number(k), p);
    for (const [k, x] of Object.entries(fe.vis ?? {})) if (S.depth) S.depth.vis[i][Number(k)] = x;
  });
}

function setPt(S: FaceSet, f: number, v: number, p: [number, number]) {
  if (S.depth) { S.depth.raw[f][v * 2] = p[0]; S.depth.raw[f][v * 2 + 1] = p[1]; }
  // the classic (flat) mesh too, so an edit shows in both layering modes
  if (v < S.nLand) { S.pts[f][v * 2] = p[0]; S.pts[f][v * 2 + 1] = p[1]; }
}

// ---- point editor API (FaceEditor.tsx): live edits on the loaded set, saved to faces.edit.json --------------------

/** the face mesh triangles (landmarks only): the depth tessellation, else the landmark triangles of the flat layout */
const tessCache = new WeakMap<FaceSet, Uint32Array>();
export function faceMesh(S: FaceSet): Uint32Array {
  if (S.depth) return S.depth.tess;
  let m = tessCache.get(S);
  if (!m) {
    const o: number[] = [];
    for (let k = 0; k < S.nPrimary; k += 3) if (S.tris[k] < S.nLand && S.tris[k + 1] < S.nLand && S.tris[k + 2] < S.nLand) o.push(S.tris[k], S.tris[k + 1], S.tris[k + 2]);
    tessCache.set(S, (m = Uint32Array.from(o)));
  }
  return m;
}

/** a picture's landmark positions as edited (detected positions when the set has depth data, else the flat mesh) */
export const facePoints = (S: FaceSet, f: number): Float32Array => (S.depth ? S.depth.raw[f] : S.pts[f]);
export const faceVis = (S: FaceSet, f: number): Float32Array | null => S.depth?.vis[f] ?? null;
export const faceOrigPoint = (S: FaceSet, f: number, v: number): [number, number] => {
  const o = S.orig.raw?.[f] ?? S.orig.pts[f];
  return [o[v * 2], o[v * 2 + 1]];
};
const editsOf = (S: FaceSet, f: number) => {
  S.edits ??= { faces: {} };
  return (S.edits.faces[S.files[f]] ??= {});
};
const changed = (S: FaceSet) => { S.cover = undefined; S.ver = (S.ver ?? 0) + 1; bump(); };
/** an edit happened (meshes re-build, views redraw) */
export const markChanged = changed;

/** move landmark v of picture f (null = back to the detected spot) */
export function editPoint(S: FaceSet, f: number, v: number, p: [number, number] | null) {
  const e = editsOf(S, f);
  if (p) { (e.pts ??= {})[v] = [+p[0].toFixed(2), +p[1].toFixed(2)]; setPt(S, f, v, p); }
  else { if (e.pts) delete e.pts[v]; setPt(S, f, v, faceOrigPoint(S, f, v)); }
  changed(S);
}

/** override how visible landmark v is in picture f (0 hidden … 1 visible; null = as detected) */
export function editVis(S: FaceSet, f: number, v: number, x: number | null) {
  if (!S.depth) return;
  const e = editsOf(S, f);
  if (x !== null) { (e.vis ??= {})[v] = x; S.depth.vis[f][v] = x; }
  else { if (e.vis) delete e.vis[v]; S.depth.vis[f][v] = S.orig.vis![f][v]; }
  changed(S);
}

/** is landmark v of picture f edited (moved / visibility set)? */
export const isEdited = (S: FaceSet, f: number, v: number) => {
  const e = S.edits?.faces[S.files[f]];
  return { moved: !!e?.pts?.[v], vis: e?.vis?.[v] !== undefined };
};

export function snapshotEdits(S: FaceSet): FaceEdits { return JSON.parse(JSON.stringify(S.edits ?? { faces: {} })); }

/** put a whole edit state back (editor undo) */
export function restoreEdits(S: FaceSet, ed: FaceEdits) {
  S.files.forEach((_, i) => {
    for (let v = 0; v < S.nLand; v++) setPt(S, i, v, faceOrigPoint(S, i, v));
    if (S.depth && S.orig.vis) S.depth.vis[i].set(S.orig.vis[i]);
  });
  S.edits = JSON.parse(JSON.stringify(ed));
  S.files.forEach((f, i) => {
    const fe = S.edits!.faces[f];
    for (const [k, p] of Object.entries(fe?.pts ?? {})) setPt(S, i, Number(k), p);
    for (const [k, x] of Object.entries(fe?.vis ?? {})) if (S.depth) S.depth.vis[i][Number(k)] = x;
  });
  changed(S);
}

export async function saveEdits(S: FaceSet) {
  // drop empty entries
  const faces: FaceEdits['faces'] = {};
  for (const [f, e] of Object.entries(S.edits?.faces ?? {})) {
    const pts = e.pts && Object.keys(e.pts).length ? e.pts : undefined, vis = e.vis && Object.keys(e.vis).length ? e.vis : undefined;
    if (pts || vis) faces[f] = { ...(pts ? { pts } : {}), ...(vis ? { vis } : {}) };
  }
  const custom = S.edits?.custom && (S.edits.custom.pts.length || S.edits.custom.seams.length) ? S.edits.custom : undefined;
  const rig = S.edits?.rig;
  const r = await fetch('/api/faces/edit', { method: 'PUT', body: JSON.stringify({ dir: S.dir, edits: { faces, ...(custom ? { custom } : {}), ...(rig ? { rig } : {}) } }) });
  if (!r.ok) throw new Error(await r.text());
}

// ---- custom points + the body mesh -----------------------------------------------------------------------------------

export const customOf = (S: FaceSet) => {
  S.edits ??= { faces: {} };
  return (S.edits.custom ??= { next: 1, pts: [], seams: [] });
};

/** the optical flow f1 → f2 at source point (x, y): where that pixel of f1 lands in f2, minus (x, y) */
export function flowAt(S: FaceSet, f1: number, f2: number, x: number, y: number): [number, number] {
  const F = S.flow;
  if (!F || f1 === f2) return [0, 0];
  const nv = F.gw * F.gh, base = (f1 * F.n + f2) * nv * 2, u = 1 / F.unit;
  const gx = Math.min(F.gw - 1.001, Math.max(0, (x / S.w) * (F.gw - 1))), gy = Math.min(F.gh - 1.001, Math.max(0, (y / S.h) * (F.gh - 1)));
  const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
  const at = (i: number, c: number) => F.data[base + i * 2 + c] * u;
  const i00 = y0 * F.gw + x0;
  const lerp = (c: number) => (at(i00, c) * (1 - fx) + at(i00 + 1, c) * fx) * (1 - fy) + (at(i00 + F.gw, c) * (1 - fx) + at(i00 + F.gw + 1, c) * fx) * fy;
  return [lerp(0), lerp(1)];
}

/** place a new custom point at (x, y) in picture f; picture `other` gets an estimate from the optical flow (auto) */
export function addCustom(S: FaceSet, f: number, other: number, x: number, y: number): number {
  const C = customOf(S);
  const [dx, dy] = flowAt(S, f, other, x, y);
  const id = C.next++;
  C.pts.push({ id, at: { [S.files[f]]: [+x.toFixed(2), +y.toFixed(2), 1], ...(other !== f ? { [S.files[other]]: [+(x + dx).toFixed(2), +(y + dy).toFixed(2), 0] } : {}) } });
  changed(S);
  return id;
}

/** move custom point `id` in picture f (marks it placed by hand there) */
export function moveCustom(S: FaceSet, id: number, f: number, p: [number, number]) {
  const c = customOf(S).pts.find((q) => q.id === id);
  if (!c) return;
  c.at[S.files[f]] = [+p[0].toFixed(2), +p[1].toFixed(2), 1];
  changed(S);
}

export function deleteCustom(S: FaceSet, ids: number[]) {
  const C = customOf(S);
  C.pts = C.pts.filter((q) => !ids.includes(q.id));
  C.seams = C.seams.filter(([a, b]) => !ids.some((id) => a === `c${id}` || b === `c${id}`));
  changed(S);
}

/** custom points known in only one picture of a pair get an estimated (auto) spot in the other */
export function ensureCustom(S: FaceSet, a: number, b: number) {
  const C = S.edits?.custom;
  if (!C) return;
  let n = 0;
  for (const c of C.pts) {
    const pa = c.at[S.files[a]], pb = c.at[S.files[b]];
    if (pa && !pb) { const [dx, dy] = flowAt(S, a, b, pa[0], pa[1]); c.at[S.files[b]] = [+(pa[0] + dx).toFixed(2), +(pa[1] + dy).toFixed(2), 0]; n++; }
    if (pb && !pa) { const [dx, dy] = flowAt(S, b, a, pb[0], pb[1]); c.at[S.files[a]] = [+(pb[0] + dx).toFixed(2), +(pb[1] + dy).toFixed(2), 0]; n++; }
  }
  if (n) changed(S);
}

const seamKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export function toggleSeam(S: FaceSet, a: string, b: string, on: boolean) {
  const C = customOf(S);
  const k = seamKey(a, b);
  C.seams = C.seams.filter(([x, y]) => seamKey(x, y) !== k);
  if (on && a !== b) C.seams.push([a, b]);
  changed(S);
}

/** fixed anchors along the picture edges (they don't move: the frame stays filled) */
function borderAnchors(S: FaceSet): number[] {
  const o: number[] = [];
  const K = 4;
  for (let i = 0; i < K; i++) o.push((S.w * i) / K, 0, S.w, (S.h * i) / K, S.w - (S.w * i) / K, S.h, 0, S.h - (S.h * i) / K);
  return o;
}

export interface PairMesh {
  /** vertex positions in picture a / b (source px) */
  posA: Float32Array;
  posB: Float32Array;
  tris: Uint32Array;
  /** vertex keys: 'b<i>' border anchor, 'l<landmark>' face outline, 'c<id>' custom point */
  keys: string[];
  /** seams that made it into the triangulation (vertex index pairs) */
  seams: [number, number][];
}
const meshCache = new WeakMap<FaceSet, Map<string, PairMesh>>();

/**
 * The body mesh of a pair: border anchors + the face outline + custom points placed in both pictures, triangulated
 * (constrained Delaunay on the halfway positions; seams forced in).
 */
export function pairMesh(S: FaceSet, a: number, b: number, layered: boolean): PairMesh {
  let m = meshCache.get(S);
  if (!m) meshCache.set(S, (m = new Map()));
  const key = `${a},${b},${layered},${S.ver ?? 0}`;
  const hit = m.get(key);
  if (hit) return hit;
  const A = layered && S.depth ? S.depth.raw[a] : S.pts[a], B = layered && S.depth ? S.depth.raw[b] : S.pts[b];
  const keys: string[] = [], pa: number[] = [], pb: number[] = [];
  const bd = borderAnchors(S);
  for (let i = 0; i < bd.length / 2; i++) { keys.push(`b${i}`); pa.push(bd[i * 2], bd[i * 2 + 1]); pb.push(bd[i * 2], bd[i * 2 + 1]); }
  const oval = S.regions?.oval ?? Array.from({ length: S.nLand }, (_, i) => i).filter((i) => (S.wFace[i] ?? 1) === 0);
  for (const v of oval) { keys.push(`l${v}`); pa.push(A[v * 2], A[v * 2 + 1]); pb.push(B[v * 2], B[v * 2 + 1]); }
  for (const c of S.edits?.custom?.pts ?? []) {
    const qa = c.at[S.files[a]], qb = c.at[S.files[b]];
    if (!qa || !qb) continue;
    keys.push(`c${c.id}`); pa.push(qa[0], qa[1]); pb.push(qb[0], qb[1]);
  }
  const mid = pa.map((v, i) => (v + pb[i]) / 2);
  const ix = new Map(keys.map((k, i) => [k, i]));
  const cons = (S.edits?.custom?.seams ?? []).map(([x, y]) => [ix.get(x), ix.get(y)]).filter((p): p is [number, number] => p[0] !== undefined && p[1] !== undefined);
  const T = cdt(mid, cons);
  const out: PairMesh = { posA: Float32Array.from(pa), posB: Float32Array.from(pb), tris: Uint32Array.from(T.tris.flat()), keys, seams: T.edges };
  m.clear(); // one live version per set is enough
  m.set(key, out);
  return out;
}

const pinCache = new WeakMap<FaceSet, { key: string; a: Float32Array; b: Float32Array }>();
/**
 * Pins: per body-grid vertex, the correction to add to the optical flow so the mesh vertices (face outline, custom
 * points) land exactly where they are placed — their misses, interpolated over the mesh (zero at the border anchors).
 */
function pinCorrection(S: FaceSet, a: number, b: number, layered: boolean): { a: Float32Array; b: Float32Array } {
  const F = S.flow!;
  const key = `${a},${b},${layered},${S.ver ?? 0}`;
  const hit = pinCache.get(S);
  if (hit && hit.key === key) return hit;
  const M = pairMesh(S, a, b, layered);
  const nv = M.posA.length / 2, nb = borderAnchors(S).length / 2;
  const one = (P: Float32Array, Q: Float32Array, f1: number, f2: number) => {
    const r = new Float32Array(nv * 2);
    for (let i = nb; i < nv; i++) {
      const [dx, dy] = flowAt(S, f1, f2, P[i * 2], P[i * 2 + 1]);
      r[i * 2] = Q[i * 2] - P[i * 2] - dx; r[i * 2 + 1] = Q[i * 2 + 1] - P[i * 2 + 1] - dy;
    }
    const out = new Float32Array(F.gw * F.gh * 2);
    const T = M.tris, sx = S.w / (F.gw - 1), sy = S.h / (F.gh - 1);
    for (let k = 0; k < T.length; k += 3) {
      const i0 = T[k], i1 = T[k + 1], i2 = T[k + 2];
      const ax = P[i0 * 2], ay = P[i0 * 2 + 1], bx = P[i1 * 2], by = P[i1 * 2 + 1], cx = P[i2 * 2], cy = P[i2 * 2 + 1];
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      const gx0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) / sx)), gx1 = Math.min(F.gw - 1, Math.ceil(Math.max(ax, bx, cx) / sx));
      const gy0 = Math.max(0, Math.floor(Math.min(ay, by, cy) / sy)), gy1 = Math.min(F.gh - 1, Math.ceil(Math.max(ay, by, cy) / sy));
      for (let gy = gy0; gy <= gy1; gy++)
        for (let gx = gx0; gx <= gx1; gx++) {
          const x = gx * sx, y = gy * sy;
          const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const j = (gy * F.gw + gx) * 2;
          out[j] = l1 * r[i0 * 2] + l2 * r[i1 * 2] + l3 * r[i2 * 2];
          out[j + 1] = l1 * r[i0 * 2 + 1] + l2 * r[i1 * 2 + 1] + l3 * r[i2 * 2 + 1];
        }
    }
    return out;
  };
  const res = { key, a: one(M.posA, M.posB, a, b), b: one(M.posB, M.posA, b, a) };
  pinCache.set(S, res);
  return res;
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
  const e = pairEase(x, tp);
  const dissolve = typeof tp.dissolve === 'number' ? tp.dissolve : 1;
  if (tp.mesh === 'manual') {
    const d = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e) * dissolve + e * (1 - dissolve);
    try { return drawRigPair(ctx, S, ia, ib, e, d, lerpM(toPxA, toPxB, e)); } catch (err) { console.error('[mvgen] morph failed', err); return true; }
  }
  try {
    drawMorph(ctx, S, ia, ib, e, [ima, imb], lerpM(toPxA, toPxB, e), dissolve, tp.layering === 'depth', (tp.body as BodyMode) ?? 'flow');
  } catch (err) {
    console.error('[mvgen] face morph failed', err);
  }
  return true;
}

/** the warp's eased progress for a transition's settings */
export const pairEase = (x: number, tp: Record<string, unknown>) => (tp.easing === 'linear' ? x : tp.easing === 'smooth' ? smooth5(x) : ease('easeInOut', x));

/** the in-between landmark positions the warp uses at progress x (source px; interleaved x,y) */
export function pairPoints(P: FacePair, x: number, tp: Record<string, unknown>): Float32Array {
  const { S, ia, ib } = P;
  const layered = tp.layering === 'depth' && !!S.depth;
  const A = layered ? S.depth!.raw[ia] : S.pts[ia], B = layered ? S.depth!.raw[ib] : S.pts[ib];
  const e = pairEase(x, tp), n = S.nLand, o = new Float32Array(n * 2);
  for (let i = 0; i < n * 2; i++) o[i] = A[i] + (B[i] - A[i]) * e;
  return o;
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
