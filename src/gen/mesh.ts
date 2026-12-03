// Mesh deform layer: an image (or another layer, precomposed) drawn through a triangle mesh whose points are offset by
// a keyframeable deform vector — Spine-style mesh animation. Rendered with WebGL (seamless, fast), then composited
// into the layer canvas.
//
// Params: src (media id, or "layer:<id>" to deform another layer's output), placement (fit / scale / offset),
// body squash + beat groove around an anchor (the feet), "mesh" (JSON points + triangles in source px, edited in
// the player overlay) and "deform" (vec: dx,dy per point, keyframed by dragging points in Animate mode).
import { parseVec, type ParamDef, type Values } from '../core/params';
import { parseMesh } from '../core/mesh';
import { imageFor } from './assets';
import { GROOVE_PARAMS, grooveMatrix } from './groove';
import type { FrameCtx, GenDef } from './types';

export const LAYER_SRC = 'layer:';

export const MESH_PARAMS: ParamDef[] = [
  { key: 'src', label: 'Source', type: 'text', default: '', static: true, hidden: true },
  { key: 'mesh', label: 'Mesh', type: 'text', default: '', static: true, hidden: true },
  { key: 'deform', label: 'Mesh deform', type: 'text', default: 'vec:', hidden: true, group: 'Mesh' },
  { key: 'fit', type: 'select', default: 'contain', options: ['none', 'contain', 'cover', 'stretch'], static: true, group: 'Placement', hint: 'how the image sits on the stage before scale / offset (none = 1 image px per stage px, centred)' },
  { key: 'imgScale', label: 'Image scale', type: 'number', default: 1, min: 0.05, max: 5, step: 0.001, group: 'Placement' },
  { key: 'imgX', label: 'Image X', type: 'number', default: 0, min: -3000, max: 3000, step: 0.5, group: 'Placement' },
  { key: 'imgY', label: 'Image Y', type: 'number', default: 0, min: -3000, max: 3000, step: 0.5, group: 'Placement' },
  { key: 'anchorX', label: 'Anchor X', type: 'number', default: 0.5, min: 0, max: 1, step: 0.001, group: 'Body', hint: 'pivot of the squash and the groove, as a fraction of the source width (put it between the feet)' },
  { key: 'anchorY', label: 'Anchor Y', type: 'number', default: 1, min: 0, max: 1, step: 0.001, group: 'Body' },
  { key: 'squashX', label: 'Squash X', type: 'number', default: 1, min: 0.2, max: 3, step: 0.001, group: 'Body', hint: 'scale around the anchor (jump squash / stretch)' },
  { key: 'squashY', label: 'Squash Y', type: 'number', default: 1, min: 0.2, max: 3, step: 0.001, group: 'Body' },
  ...GROOVE_PARAMS,
];

export const isLayerSrc = (src: unknown): src is string => typeof src === 'string' && src.startsWith(LAYER_SRC);

/** Source size in its own pixels: the image's natural size, or the stage for a precomposed layer. */
export function sourceSize(src: string, W: number, H: number): [number, number] | null {
  if (isLayerSrc(src)) return [W, H];
  const img = imageFor(src);
  return img ? [img.naturalWidth, img.naturalHeight] : null;
}

/**
 * Source px → stage px, before the layer's own transform: fit + image scale / offset, then the body squash and the beat
 * groove around the anchor. `f` = null skips the groove (editor overlay in setup mode).
 */
export function meshPlacement(p: Values, sw: number, sh: number, W: number, H: number, layerSrc: boolean, f: FrameCtx | null): DOMMatrix {
  let m = new DOMMatrix();
  if (!layerSrc) {
    let rw = sw, rh = sh;
    if (p.fit === 'stretch') { rw = W; rh = H; }
    else if (p.fit === 'contain' || p.fit === 'cover') {
      const s = p.fit === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
      rw = sw * s; rh = sh * s;
    }
    m = m.translate(W / 2 + p.imgX, H / 2 + p.imgY).scale(p.imgScale).translate(-W / 2, -H / 2)
      .translate((W - rw) / 2, (H - rh) / 2).scale(rw / sw, rh / sh);
  }
  const ax = p.anchorX * sw, ay = p.anchorY * sh;
  m = m.translate(ax, ay);
  if (p.squashX !== 1 || p.squashY !== 1) m = m.scale(p.squashX, p.squashY);
  if (f && p.groove > 0) {
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1; // source px → stage px
    m = m.multiply(grooveMatrix(p, f, k));
  }
  return m.translate(-ax, -ay);
}

// ---- WebGL textured-mesh renderer (one shared context) ---------------------------------------------------------

interface GLState {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  buf: WebGLBuffer;
  aPos: number;
  aUv: number;
  uRes: WebGLUniformLocation;
  texs: WeakMap<object, WebGLTexture>;
  scratch: WebGLTexture;
}
let G: GLState | null = null;

function glState(): GLState {
  if (G) return G;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true, alpha: true })!;
  if (!gl) throw new Error('mesh deform needs WebGL2');
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 aPos; in vec2 aUv; uniform vec2 uRes; out vec2 vUv;
void main(){ vec2 p = aPos / uRes; gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0); vUv = aUv; }`));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 vUv; out vec4 o;
void main(){ o = texture(uTex, vUv); }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  G = {
    canvas, gl, prog, buf: gl.createBuffer()!,
    aPos: gl.getAttribLocation(prog, 'aPos'), aUv: gl.getAttribLocation(prog, 'aUv'), uRes: gl.getUniformLocation(prog, 'uRes')!,
    texs: new WeakMap(), scratch: gl.createTexture()!,
  };
  return G;
}

function upload(g: GLState, tex: WebGLTexture, src: TexImageSource, mip: boolean) {
  const gl = g.gl;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
}

/**
 * Draw `src` (sw × sh source px) through the mesh into ctx. `toPx` maps source px → ctx pixels (already including the
 * ctx transform). Static images are uploaded once; canvases (precomps) every call.
 */
function drawMesh(ctx: CanvasRenderingContext2D, src: HTMLImageElement | HTMLCanvasElement, sw: number, sh: number,
  pts: [number, number][], tris: [number, number, number][], off: number[], toPx: DOMMatrix) {
  const g = glState();
  const gl = g.gl;
  const w = ctx.canvas.width, h = ctx.canvas.height;
  if (g.canvas.width !== w || g.canvas.height !== h) { g.canvas.width = w; g.canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  let tex: WebGLTexture;
  if (src instanceof HTMLImageElement) {
    let t = g.texs.get(src);
    if (!t) { t = gl.createTexture()!; upload(g, t, src, true); g.texs.set(src, t); }
    tex = t;
  } else {
    tex = g.scratch;
    upload(g, tex, src, false);
  }
  const data = new Float32Array(tris.length * 12);
  let o = 0;
  for (const tri of tris) {
    for (const i of tri) {
      const [x, y] = pts[i];
      const q = toPx.transformPoint(new DOMPoint(x + (off[i * 2] ?? 0), y + (off[i * 2 + 1] ?? 0)));
      data[o++] = q.x; data[o++] = q.y; data[o++] = x / sw; data[o++] = y / sh;
    }
  }
  gl.useProgram(g.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(g.aPos);
  gl.vertexAttribPointer(g.aPos, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(g.aUv);
  gl.vertexAttribPointer(g.aUv, 2, gl.FLOAT, false, 16, 8);
  gl.uniform2f(g.uRes, w, h);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // folds overlap correctly (premultiplied)
  gl.drawArrays(gl.TRIANGLES, 0, tris.length * 3);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(g.canvas, 0, 0);
  ctx.restore();
}

const pre = new Map<string, HTMLCanvasElement>();
function preCanvas(key: string, w: number, h: number) {
  let c = pre.get(key);
  if (!c) pre.set(key, (c = document.createElement('canvas')));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const x = c.getContext('2d')!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, w, h);
  return { c, x };
}

export const meshGen: GenDef = {
  id: 'mesh',
  name: 'Mesh deform',
  category: 'deform',
  params: MESH_PARAMS,
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
    const src = String(p.src ?? '');
    if (!src) return;
    const ctxM = ctx.getTransform();
    let source: HTMLImageElement | HTMLCanvasElement;
    let sw: number, sh: number;
    if (isLayerSrc(src)) {
      // precomposed: render the source layer (its content + own transform) at about the output resolution
      const q = Math.min(2, Math.max(0.25, Math.hypot(ctxM.a, ctxM.b)));
      const pc = preCanvas(src, Math.round(f.W * q), Math.round(f.H * q));
      pc.x.setTransform(q, 0, 0, q, 0, 0);
      if (!f.drawLayer?.(src.slice(LAYER_SRC.length), pc.x)) return;
      source = pc.c;
      sw = f.W; sh = f.H;
    } else {
      const img = imageFor(src);
      if (!img) return; // loading — redraws when it lands
      source = img;
      sw = img.naturalWidth; sh = img.naturalHeight;
    }
    const mesh = parseMesh(p.mesh, sw, sh);
    const off = parseVec(p.deform, mesh.pts.length * 2);
    const toPx = ctxM.multiply(meshPlacement(p, sw, sh, f.W, f.H, isLayerSrc(src), f));
    try {
      drawMesh(ctx, source, sw, sh, mesh.pts, mesh.tris, off, toPx);
    } catch (e) {
      console.error('[phantasma] mesh deform failed', e);
    }
  },
};
