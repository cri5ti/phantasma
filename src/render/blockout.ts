// Draws a POC scene: solved planes and cubes, blocked objects, a floor grid. Its own small WebGL2 renderer: flat light, edges, and,
// when asked, a reference picture thrown onto the surfaces from the camera that took it (what that camera did not see stays plain,
// told by a depth map from there). The camera's frame can sit anywhere on the canvas: over a zoomed picture, or filling it.
import type { V3 } from '../core/freeCam';

export interface Item {
  /** triangles and edges, xyz each: the arrays are kept on the GPU for as long as the same ones are drawn */
  tris: Float32Array;
  lines: Float32Array;
  /** column-major; none: the arrays are in the scene's space */
  m?: Float32Array;
  color: V3;
  alpha: number;
  /** seen from behind (against its triangles' winding) it is this solid instead: a wall one looks into the room through */
  back?: number;
  edge?: V3;
  /** how much of its own colour shows through a picture thrown onto it (0) */
  tint?: number;
  /** not in the picture: it is not thrown onto it, and what is behind it was seen all the same */
  plain?: boolean;
  /** where the picture shows it, when it is not there any more (as `m`): what is thrown onto it goes along with it */
  home?: Float32Array;
}
/** `bulge`: how much the lens that took it bends straight lines (src/core/resolve/bulge.ts) */
export interface Throw { key: string; image: HTMLImageElement; vp: Float32Array; bulge?: number }
export interface Draw {
  items: Item[];
  vp: Float32Array;
  /** the camera's frame on the canvas, in canvas pixels */
  frame: { x: number; y: number; w: number; h: number };
  eye: V3;
  grid?: boolean;
  background?: V3;
  /** a picture on the surfaces */
  picture?: Throw | null;
  /** drawn as a lens with this bulge sees it: over the picture it took */
  bulge?: number;
}

const VS = `#version 300 es
layout(location=0) in vec3 p; uniform mat4 m, vp, home; uniform vec4 fit; uniform float pull; uniform vec2 lens; out vec3 w, wh;
void main(){ vec4 q = m * vec4(p,1.0); w = q.xyz; wh = (home * vec4(p,1.0)).xyz; vec4 c = vp * q;
  if (lens.x != 0.0 && c.w > 0.0) { vec2 d = c.xy / c.w * vec2(0.5, lens.y); c.xy *= 2.0 / (1.0 + sqrt(max(0.0, 1.0 + lens.x * dot(d, d)))); }
  c.xy = c.xy * fit.xy + fit.zw * c.w; c.z -= pull * c.w; gl_Position = c; }`;
const FS = `#version 300 es
precision highp float; in vec3 w, wh; out vec4 o;
uniform vec4 color; uniform vec3 eye; uniform int mode; uniform float back, tint; uniform mat4 pvp; uniform sampler2D pic, seen; uniform int thrown; uniform vec3 plens;
void main(){
  if (mode == 1) { o = vec4(color.rgb * color.a, color.a); return; }
  if (mode == 2) { // the floor: lines each metre, faint ones each tenth, fading out
    vec2 g = w.xy, d = fwidth(g); vec2 a = abs(fract(g - 0.5) - 0.5) / d, b = abs(fract(g * 10.0 - 0.5) - 0.5) / (d * 10.0);
    float l = max(1.0 - min(a.x, a.y), 0.0) * 0.5, k = max(1.0 - min(b.x, b.y), 0.0) * 0.16 * smoothstep(0.06, 0.0, max(d.x, d.y));
    float f = max(l, k) * smoothstep(16.0, 3.0, length(w - eye));
    vec3 c = vec3(0.55, 0.62, 0.78);
    if (abs(w.y) < d.y * 1.2) { c = vec3(0.95, 0.35, 0.35); f = max(f, 0.6 * smoothstep(16.0, 3.0, length(w - eye))); }
    if (abs(w.x) < d.x * 1.2) { c = vec3(0.4, 0.85, 0.4); f = max(f, 0.6 * smoothstep(16.0, 3.0, length(w - eye))); }
    o = vec4(c * f, f); return;
  }
  vec3 n = normalize(cross(dFdx(w), dFdy(w)));
  if (dot(n, eye - w) < 0.0) n = -n;
  float lit = 0.62 + 0.26 * n.z + 0.12 * dot(n, normalize(vec3(0.5, -0.8, 0.2)));
  float al = gl_FrontFacing ? color.a : back;
  vec3 c = color.rgb * lit;
  if (thrown == 1) {
    vec4 q = pvp * vec4(wh, 1.0); vec3 s = q.xyz / q.w * 0.5 + 0.5; vec2 onmap = (s.xy - 0.5) / plens.z + 0.5;
    if (plens.x != 0.0) { vec2 d = (s.xy - 0.5) * vec2(1.0, plens.y * 2.0); s.xy = (s.xy - 0.5) * 2.0 / (1.0 + sqrt(max(0.0, 1.0 + plens.x * dot(d, d)))) + 0.5; }
    vec2 e = min(s.xy, 1.0 - s.xy) / max(fwidth(s.xy), 1e-6);
    float in1 = clamp(min(e.x, e.y) + 0.5, 0.0, 1.0); // (its edge, smoothed over a pixel)
    if (q.w > 0.0 && in1 > 0.0) {
      float z = texture(seen, onmap).r; // depths compared as distances: the map's are bent
      float near = 0.02, far = 200.0, a = 2.0 * near * far, zs = a / (far + near - (s.z * 2.0 - 1.0) * (far - near)), zm = a / (far + near - (z * 2.0 - 1.0) * (far - near));
      if (zs < zm * 1.012 + 0.01) c = mix(c, texture(pic, vec2(s.x, 1.0 - s.y)).rgb, in1 * (1.0 - tint));
    }
  }
  o = vec4(c * al, al);
}`;
/** a lens for the shaders: four times the bulge over the square of the middle-to-corner, and half the frame's height, both in frame widths */
const lensOf = (b: number, hw: number): [number, number] => [(16 * b) / (1 + hw * hw), hw / 2];
/** a bent edge needs corners along it: triangles (or segments) cut in `n` each way */
function fine(a: Float32Array, corners: 2 | 3, n: number): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < a.length; i += corners * 3) {
    const at = (u: number, v: number) => { for (let k = 0; k < 3; k++) { const o = a[i + k]; out.push(o + (a[i + 3 + k] - o) * (u / n) + (corners === 3 ? (a[i + 6 + k] - o) * (v / n) : 0)); } };
    for (let u = 0; u < n; u++) {
      if (corners === 2) { at(u, 0); at(u + 1, 0); continue; }
      for (let v = 0; u + v < n; v++) { at(u, v); at(u + 1, v); at(u, v + 1); if (u + v < n - 1) { at(u + 1, v); at(u + 1, v + 1); at(u, v + 1); } }
    }
  }
  return new Float32Array(out);
}
const ID = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const SEEN = 1536;

export class Blockout {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private bufs = new Map<Float32Array, { vao: WebGLVertexArrayObject; buf: WebGLBuffer; n: number; used: number }>();
  private turn = 0;
  private floor: Float32Array = new Float32Array([-60, -60, 0, 60, -60, 0, 60, 60, 0, -60, -60, 0, 60, 60, 0, -60, 60, 0]);
  private pics = new Map<string, { image: HTMLImageElement; tex: WebGLTexture }>();
  private cut = new WeakMap<Float32Array, { k: number; f: Float32Array }>();
  private seen: { fb: WebGLFramebuffer; tex: WebGLTexture } | null = null;

  constructor(readonly canvas: HTMLCanvasElement, keep = false) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: keep });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
    this.prog = p;
    for (const k of ['m', 'home', 'vp', 'fit', 'pull', 'color', 'eye', 'mode', 'back', 'tint', 'pvp', 'pic', 'seen', 'thrown', 'lens', 'plens']) this.u[k] = gl.getUniformLocation(p, k);
  }

  private bind(a: Float32Array): number {
    const gl = this.gl;
    let b = this.bufs.get(a);
    if (!b) {
      b = { vao: gl.createVertexArray()!, buf: gl.createBuffer()!, n: a.length / 3, used: 0 };
      gl.bindVertexArray(b.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
      gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      this.bufs.set(a, b);
    }
    b.used = this.turn;
    gl.bindVertexArray(b.vao);
    return b.n;
  }

  /** an item's triangles or edges, cut finer when the lens bends them, and `k` times finer still over a picture zoomed in far */
  private shape(a: Float32Array, corners: 2 | 3, bulge: number, k: number): Float32Array {
    if (!bulge) return a;
    let c = this.cut.get(a);
    if (c?.k !== k) this.cut.set(a, (c = { k, f: fine(a, corners, k * (corners === 2 ? 16 : a.length > 9000 ? 2 : 8)) }));
    return c.f;
  }

  private texture(t: Throw): WebGLTexture {
    const gl = this.gl, had = this.pics.get(t.key);
    if (had?.image === t.image) return had.tex;
    const tex = had?.tex ?? gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // no larger than a texture needs to be (and than every GPU takes)
    const k = Math.min(1, 3072 / Math.max(t.image.naturalWidth, t.image.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(t.image.naturalWidth * k)); cv.height = Math.max(1, Math.round(t.image.naturalHeight * k));
    cv.getContext('2d')!.drawImage(t.image, 0, 0, cv.width, cv.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.pics.set(t.key, { image: t.image, tex });
    return tex;
  }

  /** what the picture's camera saw first, as depths */
  private look(d: Draw, t: Throw & { /** how much more than its frame a lens without its bulge would need to take the picture in */ wide: number }) {
    const gl = this.gl;
    if (!this.seen) {
      const tex = gl.createTexture()!, fb = gl.createFramebuffer()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SEEN, SEEN, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      this.seen = { fb, tex };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.seen.fb);
    gl.viewport(0, 0, SEEN, SEEN);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(this.u.vp, false, t.vp); gl.uniform4f(this.u.fit, 1 / t.wide, 1 / t.wide, 0, 0); gl.uniform2f(this.u.lens, 0, 0); gl.uniform1f(this.u.pull, 0); gl.uniform1i(this.u.mode, 1); gl.uniform1i(this.u.thrown, 0);
    for (const it of d.items) { if (it.plain) continue; const n = this.bind(it.tris); gl.uniformMatrix4fv(this.u.m, false, it.home ?? it.m ?? ID); gl.drawArrays(gl.TRIANGLES, 0, n); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  draw(d: Draw) {
    const gl = this.gl, cv = this.canvas, u = this.u;
    if (gl.isContextLost()) return;
    this.turn++;
    gl.useProgram(this.prog);
    // no texture is bound while its own framebuffer is drawn to
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    const pic = d.picture?.image.naturalWidth ? d.picture : null;
    const tex = pic ? this.texture(pic) : null;
    const wide = pic?.bulge ? 1 / (1 - Math.max(0, pic.bulge)) : 1;
    if (pic) this.look(d, { ...pic, wide });
    gl.viewport(0, 0, cv.width, cv.height);
    const bg = d.background;
    gl.clearColor(bg?.[0] ?? 0, bg?.[1] ?? 0, bg?.[2] ?? 0, bg ? 1 : 0);
    gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE);
    const f = d.frame, bulge = d.bulge ?? 0, k = f.w > 40000 ? 4 : f.w > 10000 ? 2 : 1;
    gl.uniform2f(u.lens, ...lensOf(bulge, f.h / f.w));
    gl.uniform4f(u.fit, f.w / cv.width, f.h / cv.height, (2 * (f.x + f.w / 2)) / cv.width - 1, 1 - (2 * (f.y + f.h / 2)) / cv.height);
    gl.uniformMatrix4fv(u.vp, false, d.vp);
    gl.uniform3f(u.eye, ...d.eye);
    gl.uniform1i(u.pic, 0); gl.uniform1i(u.seen, 1);
    if (pic && tex && this.seen) {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.seen.tex); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniformMatrix4fv(u.pvp, false, pic.vp);
      gl.uniform3f(u.plens, ...lensOf(pic.bulge ?? 0, pic.image.naturalHeight / pic.image.naturalWidth), wide);
    }
    const faces = (it: Item) => {
      const n = this.bind(this.shape(it.tris, 3, bulge, k));
      gl.uniform1i(u.mode, 0); gl.uniform1f(u.pull, 0); gl.uniform1i(u.thrown, pic && !it.plain ? 1 : 0); gl.uniformMatrix4fv(u.home, false, it.home ?? it.m ?? ID);
      gl.uniformMatrix4fv(u.m, false, it.m ?? ID); gl.uniform4f(u.color, ...it.color, it.alpha); gl.uniform1f(u.back, it.back ?? it.alpha); gl.uniform1f(u.tint, it.tint ?? 0);
      gl.drawArrays(gl.TRIANGLES, 0, n);
    };
    const edges = (it: Item) => {
      if (!it.edge) return;
      const n = this.bind(this.shape(it.lines, 2, bulge, k));
      gl.uniform1i(u.mode, 1); gl.uniform1f(u.pull, 0.0006); gl.uniform1i(u.thrown, 0);
      gl.uniformMatrix4fv(u.m, false, it.m ?? ID); gl.uniform4f(u.color, ...it.edge, 0.9);
      gl.drawArrays(gl.LINES, 0, n);
    };
    const solid = d.items.filter((i) => i.alpha >= 0.999 && (i.back ?? 1) >= 0.999), clear = d.items.filter((i) => !solid.includes(i));
    solid.forEach(faces);
    d.items.forEach(edges);
    gl.depthMask(false);
    if (d.grid) { const n = this.bind(this.floor); gl.uniform1i(u.mode, 2); gl.uniform1f(u.pull, 0); gl.uniformMatrix4fv(u.m, false, ID); gl.drawArrays(gl.TRIANGLES, 0, n); }
    clear.forEach(faces);
    gl.depthMask(true);
    for (const [k, b] of this.bufs) if (b.used < this.turn - 2) { gl.deleteVertexArray(b.vao); gl.deleteBuffer(b.buf); this.bufs.delete(k); }
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
