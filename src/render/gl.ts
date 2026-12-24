// The compositor: one WebGL2 context that turns a frame's pictures into the finished frame. Everything in it is
// premultiplied RGBA in 16-bit float buffers (8-bit where the GPU has no float targets), in stage pixels with the origin
// top left (row 0 of every texture and buffer is the top of the picture; only `present` flips, for the canvas).
//
// A layer is composited in one full-screen pass: each output pixel finds where it comes from in the layer's picture
// through the inverse of the picture's placement (a 3 × 3 homography, so 3D turns are perspective-correct), takes its
// opacity and mask, and is blended onto the backdrop with the W3C compositing formulas — the same maths CSS
// `mix-blend-mode` uses, so a project looks the same as it did when the page composited it.
import type { Mat3 } from '../core/xform';
import type { BlendMode, Resample } from '../core/types';
import type { LookOp } from './look';

export interface Tex { tex: WebGLTexture; w: number; h: number }
export interface Buf extends Tex { fb: WebGLFramebuffer; float: boolean }

export type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

const VERT = `#version 300 es
in vec2 p;
void main(){ gl_Position = vec4(p, 0., 1.); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
`;

const TEMPORAL_MIX = HEAD + `
uniform sampler2D a, b;
uniform vec2 size;
uniform float weight;
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  o = mix(texture(a, uv), texture(b, uv), weight);
}`;

// ---- blending (W3C Compositing and Blending Level 1) --------------------------------------------------------------
const BLEND = `
float lum(vec3 c){ return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColor(vec3 c){
  float l = lum(c), n = min(min(c.r, c.g), c.b), x = max(max(c.r, c.g), c.b);
  if (n < 0.) c = l + (c - l) * l / max(l - n, 1e-6);
  if (x > 1.) c = l + (c - l) * (1. - l) / max(x - l, 1e-6);
  return c;
}
vec3 setLum(vec3 c, float l){ return clipColor(c + (l - lum(c))); }
float sat(vec3 c){ return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 setSat(vec3 c, float s){
  float mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b);
  return mx > mn ? (c - mn) * s / (mx - mn) : vec3(0.);
}
float dodge(float b, float s){ return b == 0. ? 0. : s >= 1. ? 1. : min(1., b / (1. - s)); }
float burn(float b, float s){ return b >= 1. ? 1. : s <= 0. ? 0. : 1. - min(1., (1. - b) / s); }
float hard(float b, float s){ return s <= .5 ? b * 2. * s : b + (2. * s - 1.) - b * (2. * s - 1.); }
float soft(float b, float s){
  if (s <= .5) return b - (1. - 2. * s) * b * (1. - b);
  float d = b <= .25 ? ((16. * b - 12.) * b + 4.) * b : sqrt(b);
  return b + (2. * s - 1.) * (d - b);
}
// the mixed colour B(cb, cs) of each mode (unpremultiplied)
vec3 mixed(int m, vec3 b, vec3 s){
  if (m == 1) return b * s;
  if (m == 2) return b + s - b * s;
  if (m == 3) return vec3(hard(s.r, b.r), hard(s.g, b.g), hard(s.b, b.b));
  if (m == 4) return min(b, s);
  if (m == 5) return max(b, s);
  if (m == 6) return vec3(dodge(b.r, s.r), dodge(b.g, s.g), dodge(b.b, s.b));
  if (m == 7) return vec3(burn(b.r, s.r), burn(b.g, s.g), burn(b.b, s.b));
  if (m == 8) return vec3(hard(b.r, s.r), hard(b.g, s.g), hard(b.b, s.b));
  if (m == 9) return vec3(soft(b.r, s.r), soft(b.g, s.g), soft(b.b, s.b));
  if (m == 10) return abs(b - s);
  if (m == 11) return b + s - 2. * b * s;
  if (m == 12) return setLum(setSat(s, sat(b)), lum(b));
  if (m == 13) return setLum(setSat(b, sat(s)), lum(b));
  if (m == 14) return setLum(s, lum(b));
  if (m == 15) return setLum(b, lum(s));
  return s;
}
// premultiplied source s over premultiplied backdrop b
vec4 blend(int m, vec4 b, vec4 s){
  if (m == 16) return min(vec4(1.), b + s); // plus-lighter
  if (m == 0 || b.a <= 0.) return s + b * (1. - s.a);
  if (s.a <= 0.) return b;
  vec3 cb = b.rgb / b.a, cs = s.rgb / s.a;
  vec3 B = clamp(mixed(m, cb, cs), 0., 1.);
  return vec4(s.a * (1. - b.a) * cs + s.a * b.a * B + b.a * (1. - s.a) * cb, s.a + b.a * (1. - s.a));
}
`;

const MODES: Record<BlendMode, number> = {
  normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'color-dodge': 6, 'color-burn': 7,
  'hard-light': 8, 'soft-light': 9, difference: 10, exclusion: 11, hue: 12, saturation: 13, color: 14, luminosity: 15,
  'plus-lighter': 16,
};

const RESAMPLE: Record<Resample, number> = { bilinear: 0, bicubic: 1, lanczos: 2 };

// a layer onto the backdrop: picture through the inverse placement, opacity, mask, blend
const COMPOSITE = HEAD + BLEND + `
uniform sampler2D uDst, uSrc, uMask;
uniform mat3 uInv;      // target px -> picture uv (0..1, y down), projective
uniform mat3 uMaskM;    // target px -> mask uv
uniform float uOpacity;
uniform int uMode, uHasMask, uHasDst;
uniform int uResample;  // 0 bilinear, 1 Catmull-Rom, 2 Lanczos-3: how a picture shown larger than it is gets enlarged

// Enlarging: the kernels below look at the picture's own texels (not through the GPU's bilinear filter) and keep the
// result inside the range of the four texels around the spot, softened by a factor: no ringing along sharp edges.
const float ANTIRING = .8;
vec4 tame(vec4 r, vec2 sp, ivec2 n){
  ivec2 i = ivec2(floor(sp - .5));
  vec4 a = texelFetch(uSrc, clamp(i, ivec2(0), n - 1), 0), b = texelFetch(uSrc, clamp(i + ivec2(1, 0), ivec2(0), n - 1), 0);
  vec4 c = texelFetch(uSrc, clamp(i + ivec2(0, 1), ivec2(0), n - 1), 0), d = texelFetch(uSrc, clamp(i + 1, ivec2(0), n - 1), 0);
  vec4 lo = min(min(a, b), min(c, d)), hi = max(max(a, b), max(c, d));
  r = mix(r, clamp(r, lo, hi), ANTIRING);
  r.a = clamp(r.a, 0., 1.);
  r.rgb = clamp(r.rgb, 0., r.a);
  return r;
}
// Catmull-Rom in nine bilinear fetches
vec4 catmull(vec2 uv, ivec2 n){
  vec2 size = vec2(n), sp = uv * size;
  vec2 t1 = floor(sp - .5) + .5, f = sp - t1;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f));
  vec2 w1 = 1. + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (.5 + f * (2. - 1.5 * f));
  vec2 w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2;
  vec2 p0 = (t1 - 1.) / size, p3 = (t1 + 2.) / size, p12 = (t1 + w2 / w12) / size;
  vec4 r = textureLod(uSrc, vec2(p0.x, p0.y), 0.) * (w0.x * w0.y)
         + textureLod(uSrc, vec2(p12.x, p0.y), 0.) * (w12.x * w0.y)
         + textureLod(uSrc, vec2(p3.x, p0.y), 0.) * (w3.x * w0.y)
         + textureLod(uSrc, vec2(p0.x, p12.y), 0.) * (w0.x * w12.y)
         + textureLod(uSrc, vec2(p12.x, p12.y), 0.) * (w12.x * w12.y)
         + textureLod(uSrc, vec2(p3.x, p12.y), 0.) * (w3.x * w12.y)
         + textureLod(uSrc, vec2(p0.x, p3.y), 0.) * (w0.x * w3.y)
         + textureLod(uSrc, vec2(p12.x, p3.y), 0.) * (w12.x * w3.y)
         + textureLod(uSrc, vec2(p3.x, p3.y), 0.) * (w3.x * w3.y);
  return tame(r, sp, n);
}
float lz(float x){
  x = abs(x);
  if (x < 1e-4) return 1.;
  if (x >= 3.) return 0.;
  float p = 3.14159265 * x;
  return 3. * sin(p) * sin(p / 3.) / (p * p);
}
// Lanczos-3: 6 × 6 texels
vec4 lanczos(vec2 uv, ivec2 n){
  vec2 sp = uv * vec2(n);
  vec2 base = floor(sp - .5), f = sp - (base + .5);
  ivec2 i0 = ivec2(base);
  float wx[6], wy[6];
  float sx = 0., sy = 0.;
  for (int k = 0; k < 6; k++) { wx[k] = lz(float(k - 2) - f.x); wy[k] = lz(float(k - 2) - f.y); sx += wx[k]; sy += wy[k]; }
  vec4 r = vec4(0.);
  for (int j = 0; j < 6; j++) {
    vec4 row = vec4(0.);
    for (int k = 0; k < 6; k++) row += texelFetch(uSrc, clamp(i0 + ivec2(k - 2, j - 2), ivec2(0), n - 1), 0) * wx[k];
    r += row * wy[j];
  }
  return tame(r / (sx * sy), sp, n);
}
void main(){
  vec2 p = gl_FragCoord.xy;
  vec4 b = uHasDst == 1 ? texelFetch(uDst, ivec2(p), 0) : vec4(0.);
  vec3 q = uInv * vec3(p, 1.);
  vec4 s = vec4(0.);
  vec2 uv = q.z > 1e-6 ? q.xy / q.z : vec2(-1.);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (q.z > 1e-6) {
    // antialiased edges: coverage from the distance to the picture's border, in output pixels
    vec2 fw = max(abs(dx) + abs(dy), vec2(1e-6));
    vec2 d = min(uv, 1. - uv) / fw;
    float cov = clamp(min(d.x, d.y) + .5, 0., 1.);
    if (cov > 0.) {
      vec2 u = clamp(uv, 0., 1.);
      ivec2 n = textureSize(uSrc, 0);
      // texels per output px: below 1 the picture is being enlarged
      float mag = max(length(dx * vec2(n)), length(dy * vec2(n)));
      vec4 c;
      if (uResample == 1 && mag < 1.) c = catmull(u, n);
      else if (uResample == 2 && mag < 1.) c = lanczos(u, n);
      else c = textureGrad(uSrc, u, dx, dy);
      s = c * cov;
    }
  }
  if (uHasMask == 1) {
    vec3 mq = uMaskM * vec3(p, 1.);
    vec2 mu = mq.xy / mq.z;
    float m = all(greaterThanEqual(mu, vec2(0.))) && all(lessThanEqual(mu, vec2(1.))) ? texture(uMask, mu).a : 0.;
    s *= m;
  }
  s *= uOpacity;
  o = blend(uMode, b, s);
}`;

// colour operations on the unpremultiplied colour, each clamped (as SVG filter primitives are)
const MAX_OPS = 24;
const LOOK = HEAD + `
uniform sampler2D uSrc, uLut;
uniform int uN;
uniform int uKind[${MAX_OPS}];
uniform mat4 uMat[${MAX_OPS}];
uniform float uVal[${MAX_OPS}];
uniform float uLutRows;
const vec3 L = vec3(0.2126, 0.7152, 0.0722);
vec3 satM(vec3 c, float s){
  mat3 m = mat3(0.213 + 0.787 * s, 0.213 - 0.213 * s, 0.213 - 0.213 * s,
                0.715 - 0.715 * s, 0.715 + 0.285 * s, 0.715 - 0.715 * s,
                0.072 - 0.072 * s, 0.072 - 0.072 * s, 0.072 + 0.928 * s);
  return clamp(m * c, 0., 1.);
}
float lut(float x, float row, int ch){
  // feComponentTransfer "table": linear between 64 evenly spaced values
  float u = (clamp(x, 0., 1.) * 63. + .5) / 64.;
  return texture(uLut, vec2(u, (row + .5) / uLutRows))[ch];
}
void main(){
  vec4 s = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0);
  if (s.a <= 0.) { o = vec4(0.); return; }
  vec3 c = s.rgb / s.a;
  for (int i = 0; i < ${MAX_OPS}; i++) {
    if (i >= uN) break;
    int k = uKind[i];
    if (k == 0) c = clamp((uMat[i] * vec4(c, 1.)).rgb, 0., 1.);
    else if (k == 1) c = vec3(lut(c.r, uVal[i], 0), lut(c.g, uVal[i], 1), lut(c.b, uVal[i], 2));
    else if (k == 2) {
      // vibrance: toward a (de)saturated copy, weighted by how muted the pixel is
      float a = abs(uVal[i]);
      float chroma = (abs(c.r - c.g) + abs(c.g - c.b) + abs(c.b - c.r)) * .5;
      float w = clamp(a * (1. - chroma), 0., 1.);
      vec3 t = satM(c, uVal[i] > 0. ? 2.2 : 0.);
      c = clamp(mix(c, t, w), 0., 1.);
    }
  }
  o = vec4(c * s.a, s.a);
}`;

// one direction of a separable gaussian (premultiplied, as CSS blur works)
const BLUR = HEAD + `
uniform sampler2D uSrc;
uniform vec2 uDir;      // texel step
uniform float uSigma;   // in texels
uniform vec2 uScale;    // source texels per target texel (downsampling on the way)
uniform vec2 uSrcSize;
void main(){
  vec2 p = gl_FragCoord.xy * uScale;
  int r = int(ceil(uSigma * 3.));
  vec4 acc = vec4(0.);
  float wsum = 0.;
  for (int i = -96; i <= 96; i++) {
    if (i < -r || i > r) continue;
    float x = float(i);
    float w = exp(-.5 * x * x / max(uSigma * uSigma, 1e-4));
    vec2 q = p + uDir * x;
    vec2 uv = q / uSrcSize;
    vec4 c = all(greaterThanEqual(uv, vec2(0.))) && all(lessThanEqual(uv, vec2(1.))) ? texture(uSrc, uv) : vec4(0.);
    acc += c * w;
    wsum += w;
  }
  o = acc / max(wsum, 1e-6);
}`;

// a picture drawn into a bigger buffer at an offset (padding before a blur)
const COPY = HEAD + `
uniform sampler2D uSrc;
uniform vec4 uRect; // x, y, w, h of the picture in the target, px
void main(){
  vec2 uv = (gl_FragCoord.xy - uRect.xy) / uRect.zw;
  o = all(greaterThanEqual(uv, vec2(0.))) && all(lessThanEqual(uv, vec2(1.))) ? texture(uSrc, uv) : vec4(0.);
}`;

// the frame onto the canvas: over the background colour, flipped (the canvas shows row 0 at the bottom)
const PRESENT = HEAD + `
uniform sampler2D uSrc;
uniform vec4 uBg;
uniform vec2 uSize;
uniform int uOpaque;
void main(){
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec4 s = texture(uSrc, p / uSize);
  vec4 r = s + uBg * (1. - s.a);
  o = uOpaque == 1 ? vec4(r.rgb + (1. - r.a) * vec3(0.), 1.) : r;
}`;

// a texture uploaded with its colours not yet multiplied by alpha (a picture that is opaque needs nothing)
const PREMUL = HEAD + `
uniform sampler2D uSrc;
void main(){ vec4 s = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); o = vec4(s.rgb * s.a, s.a); }`;

interface Prog { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> }

export class Compositor {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  float: boolean;
  private progs = new Map<string, Prog>();
  /** free buffers by size */
  private pool = new Map<string, Buf[]>();
  private live = new Set<Buf>();
  /** textures of pictures that don't change (images): uploaded once */
  private still = new Map<string, Tex & { src: TexImageSource; used: number }>();
  private tick = 0;
  /** textures re-filled every use (video frames, canvases), by slot name */
  private slots = new Map<string, Tex & { mip: boolean }>();
  private lutTex: WebGLTexture;
  private lutData = new Float32Array(64 * 4 * 64);
  private lutRows = 0;
  private empty: Tex;
  lost = false;

  constructor(canvas?: AnyCanvas) {
    this.canvas = canvas ?? new OffscreenCanvas(2, 2);
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true, antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.float = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    (this.canvas as HTMLCanvasElement).addEventListener?.('webglcontextlost', () => { this.lost = true; });
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    this.lutTex = this.newTex(true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 64, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(64 * 4));
    this.empty = { tex: this.newTex(false), w: 1, h: 1 };
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  // ---- resources -------------------------------------------------------------------------------------------------

  private newTex(linear: boolean): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** a buffer of w × h (cleared to transparent); give it back with `release` */
  buf(w: number, h: number): Buf {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const key = `${w}x${h}`;
    const gl = this.gl;
    let b = this.pool.get(key)?.pop();
    if (!b) {
      const tex = this.newTex(true);
      if (this.float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      b = { tex, fb, w, h, float: this.float };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.live.add(b);
    return b;
  }

  /** a buffer filled with one colour (0..1, not premultiplied) */
  fill(b: Buf, rgba: [number, number, number, number]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
    gl.viewport(0, 0, b.w, b.h);
    const a = Math.max(0, Math.min(1, rgba[3]));
    gl.clearColor(rgba[0] * a, rgba[1] * a, rgba[2] * a, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  release(b: Buf | Tex | null | undefined) {
    if (!b || !('fb' in b) || !this.live.has(b)) return;
    this.live.delete(b);
    const key = `${b.w}x${b.h}`;
    const list = this.pool.get(key) ?? [];
    list.push(b);
    this.pool.set(key, list);
  }

  /** drop pooled buffers (a scene with other sizes, memory pressure) */
  trim() {
    const gl = this.gl;
    for (const list of this.pool.values()) for (const b of list) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fb); }
    this.pool.clear();
  }

  /** a picture that stays the same (an image), by a key (its url): uploaded once, the least recently used dropped */
  stillTexture(key: string, src: TexImageSource, mip = true): Tex {
    let t = this.still.get(key);
    if (t && t.src === src) { t.used = ++this.tick; return t; }
    if (t) this.gl.deleteTexture(t.tex);
    const { w, h } = sizeOf(src);
    t = { tex: this.newTex(true), w, h, src, used: ++this.tick };
    this.fillTex(t.tex, src, mip, true);
    this.still.set(key, t);
    if (this.still.size > 48) {
      const old = [...this.still.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, this.still.size - 48);
      for (const [k, v] of old) { this.gl.deleteTexture(v.tex); this.still.delete(k); }
    }
    return t;
  }

  forgetStill(key: string) {
    const t = this.still.get(key);
    if (!t) return;
    this.gl.deleteTexture(t.tex);
    this.still.delete(key);
  }

  /**
   * A picture that changes between uses (a video frame, a canvas drawn per frame), uploaded into the texture of `slot`.
   * `premultiplied`: the source's colours already carry alpha (canvases do; video and images are uploaded as they are
   * and multiplied here).
   */
  upload(slot: string, src: TexImageSource, mip = false): Tex {
    let t = this.slots.get(slot);
    if (!t) { t = { tex: this.newTex(true), w: 0, h: 0, mip }; this.slots.set(slot, t); }
    const { w, h } = sizeOf(src);
    t.w = w; t.h = h; t.mip = mip;
    this.fillTex(t.tex, src, mip, true);
    return t;
  }

  private fillTex(tex: WebGLTexture, src: TexImageSource, mip: boolean, premultiply: boolean) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  }

  // ---- passes ----------------------------------------------------------------------------------------------------

  private prog(id: string, frag: string): Prog {
    let p = this.progs.get(id);
    if (p) return p;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`compositor ${id}: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`compositor ${id}: ${gl.getProgramInfoLog(prog)}`);
    p = { prog, loc: new Map() };
    this.progs.set(id, p);
    return p;
  }

  private run(id: string, frag: string, to: Buf | null, w: number, h: number, set: (u: (n: string) => WebGLUniformLocation | null) => void) {
    const gl = this.gl;
    const p = this.prog(id, frag);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => {
      if (!p.loc.has(n)) p.loc.set(n, gl.getUniformLocation(p.prog, n));
      return p.loc.get(n)!;
    };
    set(u);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bind(unit: number, t: Tex) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
  }

  /** Blend two exposures in premultiplied RGBA, so transparent precomps keep clean edges. */
  mixExposures(a: Tex, b: Tex, weight: number): Buf {
    const out = this.buf(a.w, a.h);
    const gl = this.gl;
    try {
      this.run('temporal-mix', TEMPORAL_MIX, out, out.w, out.h, (u) => {
        this.bind(0, a);
        this.bind(1, b);
        gl.uniform1i(u('a'), 0);
        gl.uniform1i(u('b'), 1);
        gl.uniform2f(u('size'), out.w, out.h);
        gl.uniform1f(u('weight'), weight);
      });
    } catch (e) {
      this.release(out);
      throw e;
    }
    return out;
  }

  /**
   * Composite `src` onto `dst` (returned: a new buffer, `dst` is released). `place` maps the picture's uv (0..1, y down)
   * to target px. `mask`: its alpha multiplies the picture; `maskM` maps target px to the mask's uv.
   */
  composite(dst: Buf | null, w: number, h: number, src: Tex, place: Mat3, o: { opacity: number; blend: BlendMode; mask?: Tex | null; maskM?: Mat3; resample?: Resample }): Buf {
    const inv = invert(place);
    // nothing to draw: the backdrop as it is
    if (!inv || o.opacity <= 0) return dst ?? this.buf(w, h);
    const out = this.buf(w, h);
    this.run('composite', COMPOSITE, out, out.w, out.h, (u) => {
      const gl = this.gl;
      this.bind(0, dst ?? this.empty);
      this.bind(1, src);
      this.bind(2, o.mask ?? this.empty);
      gl.uniform1i(u('uDst'), 0);
      gl.uniform1i(u('uSrc'), 1);
      gl.uniform1i(u('uMask'), 2);
      gl.uniform1i(u('uHasDst'), dst ? 1 : 0);
      gl.uniformMatrix3fv(u('uInv'), true, inv);
      gl.uniformMatrix3fv(u('uMaskM'), true, o.maskM ?? IDENT);
      gl.uniform1i(u('uHasMask'), o.mask ? 1 : 0);
      gl.uniform1f(u('uOpacity'), Math.max(0, Math.min(1, o.opacity)));
      gl.uniform1i(u('uMode'), MODES[o.blend] ?? 0);
      gl.uniform1i(u('uResample'), RESAMPLE[o.resample ?? 'bicubic'] ?? 1);
    });
    if (dst) this.release(dst);
    return out;
  }

  /** a texture whose colours aren't premultiplied, as a premultiplied buffer */
  premultiply(src: Tex): Buf {
    const out = this.buf(src.w, src.h);
    this.run('premul', PREMUL, out, out.w, out.h, (u) => { this.bind(0, src); this.gl.uniform1i(u('uSrc'), 0); });
    return out;
  }

  /** `src` drawn into a new buffer of w × h at (x, y) (its own size) */
  pad(src: Tex, w: number, h: number, x: number, y: number, sw = src.w, sh = src.h): Buf {
    const out = this.buf(w, h);
    this.run('copy', COPY, out, out.w, out.h, (u) => {
      this.bind(0, src);
      this.gl.uniform1i(u('uSrc'), 0);
      this.gl.uniform4f(u('uRect'), x, y, sw, sh);
    });
    return out;
  }

  /** colour operations (the clip's colour effects, tint and look filters) over a picture: a new buffer */
  look(src: Tex, ops: LookOp[]): Buf {
    const gl = this.gl;
    // the transfer curves of this pass, one row each
    const tables = ops.filter((o) => o.kind === 'lut');
    if (tables.length > this.lutRows || tables.length) {
      const rows = Math.max(1, tables.length);
      const data = this.lutData.length >= rows * 64 * 4 ? this.lutData : (this.lutData = new Float32Array(rows * 64 * 4));
      tables.forEach((t, r) => {
        const [R, G, B] = t.tables!;
        for (let i = 0; i < 64; i++) {
          const k = (r * 64 + i) * 4;
          data[k] = R[i]; data[k + 1] = G[i]; data[k + 2] = B[i]; data[k + 3] = 1;
        }
      });
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 64, rows, 0, gl.RGBA, gl.FLOAT, data.subarray(0, rows * 64 * 4));
      this.lutRows = rows;
    }
    const out = this.buf(src.w, src.h);
    const list = ops.slice(0, MAX_OPS);
    const kinds = new Int32Array(MAX_OPS), vals = new Float32Array(MAX_OPS), mats = new Float32Array(MAX_OPS * 16);
    let row = 0;
    list.forEach((op, i) => {
      kinds[i] = op.kind === 'mat' ? 0 : op.kind === 'lut' ? 1 : 2;
      if (op.kind === 'lut') vals[i] = row++;
      else if (op.kind === 'vib') vals[i] = op.v!;
      if (op.kind === 'mat') mats.set(op.m!, i * 16);
    });
    this.run('look', LOOK, out, out.w, out.h, (u) => {
      this.bind(0, src);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
      gl.uniform1i(u('uSrc'), 0);
      gl.uniform1i(u('uLut'), 1);
      gl.uniform1f(u('uLutRows'), Math.max(1, this.lutRows));
      gl.uniform1i(u('uN'), list.length);
      gl.uniform1iv(u('uKind[0]'), kinds);
      gl.uniform1fv(u('uVal[0]'), vals);
      gl.uniformMatrix4fv(u('uMat[0]'), false, mats);
    });
    return out;
  }

  /**
   * Gaussian blur of σ px (CSS blur radius), `src` assumed to have room around it already. Big blurs run at a
   * reduced size (the result is just as smooth); the buffer returned may be smaller than `src` by `scale`.
   */
  blur(src: Tex, sigma: number): { buf: Buf; scale: number } {
    let k = 1;
    while (sigma / k > 8 && k < 16) k *= 2;
    const w = Math.max(1, Math.round(src.w / k)), h = Math.max(1, Math.round(src.h / k));
    const s = sigma / k;
    const a = this.buf(w, h);
    const gl = this.gl;
    // horizontal (downsampling on the way: one tap per source texel would alias, so the first pass runs in source
    // texels and the reduction is in where the target samples)
    this.run('blur', BLUR, a, w, h, (u) => {
      this.bind(0, src);
      gl.uniform1i(u('uSrc'), 0);
      gl.uniform2f(u('uDir'), k, 0);
      gl.uniform1f(u('uSigma'), s);
      gl.uniform2f(u('uScale'), src.w / w, src.h / h);
      gl.uniform2f(u('uSrcSize'), src.w, src.h);
    });
    const b = this.buf(w, h);
    this.run('blur', BLUR, b, w, h, (u) => {
      this.bind(0, a);
      gl.uniform1i(u('uSrc'), 0);
      gl.uniform2f(u('uDir'), 0, 1);
      gl.uniform1f(u('uSigma'), s);
      gl.uniform2f(u('uScale'), 1, 1);
      gl.uniform2f(u('uSrcSize'), w, h);
    });
    this.release(a);
    return { buf: b, scale: 1 / k };
  }

  /** the frame onto the canvas (sized to it), over `bg` (premultiplied 0..1); `opaque`: no alpha left */
  present(src: Tex, bg: [number, number, number, number], opaque = true) {
    const gl = this.gl;
    if (this.canvas.width !== src.w || this.canvas.height !== src.h) { this.canvas.width = src.w; this.canvas.height = src.h; }
    this.run('present', PRESENT, null, src.w, src.h, (u) => {
      this.bind(0, src);
      gl.uniform1i(u('uSrc'), 0);
      gl.uniform4f(u('uBg'), bg[0] * bg[3], bg[1] * bg[3], bg[2] * bg[3], bg[3]);
      gl.uniform2f(u('uSize'), src.w, src.h);
      gl.uniform1i(u('uOpaque'), opaque ? 1 : 0);
    });
  }

  private snaps = new Map<string, HTMLCanvasElement>();
  /**
   * A buffer as a canvas other code can draw from (a transition shader, the pixel effects): drawn onto the compositor's
   * canvas and copied off it into a 2D canvas of `slot` (reused). Call before the frame's own `present`.
   */
  snapshot(src: Tex, slot: string): HTMLCanvasElement {
    this.present(src, [0, 0, 0, 0], false);
    let c = this.snaps.get(slot);
    if (!c) { c = document.createElement('canvas'); this.snaps.set(slot, c); }
    if (c.width !== src.w || c.height !== src.h) { c.width = src.w; c.height = src.h; }
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'copy';
    g.drawImage(this.canvas, 0, 0);
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  /** buffers still out (a leak check) */
  get outstanding() { return this.live.size; }

  dispose() {
    const gl = this.gl;
    this.trim();
    for (const b of this.live) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fb); }
    this.live.clear();
    for (const t of this.slots.values()) gl.deleteTexture(t.tex);
    this.slots.clear();
    for (const t of this.still.values()) gl.deleteTexture(t.tex);
    this.still.clear();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function sizeOf(src: TexImageSource): { w: number; h: number } {
  if (typeof VideoFrame !== 'undefined' && src instanceof VideoFrame) return { w: src.displayWidth, h: src.displayHeight };
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  const s = src as { width: number; height: number };
  return { w: s.width, h: s.height };
}

function invert(m: Mat3): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const k = 1 / det;
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ];
}
