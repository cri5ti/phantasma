// Green screen (chroma) key for video / image clips: a WebGL2 pipeline shared by every keyed clip, the same in the editor
// and the final render (a pure function of the source frame + settings).
//   1. key      alpha from the pixel's colour distance to the key colour (in chroma, so shadows on the screen still key;
//               for a grey / black / white key colour the brightness counts instead)
//   2. clean    drop kept blobs smaller than "min area", fill holes smaller than "fill holes" (connected components,
//               on the CPU at a reduced size)
//   3. edge     expand (+) / shrink (−) the matte, then feather it
//   4. despill  take the screen's colour cast out of what's kept
// Sizes are in pixels of the original footage, so proxies and originals look alike.
import { parseColor, type ParamDef, type Values } from '../core/params';

export const KEY_PARAMS: ParamDef[] = [
  { key: 'kColor', label: 'Screen colour', type: 'color', default: '#00d040', group: 'Key', static: true },
  { key: 'kTol', label: 'Tolerance', type: 'number', default: 0.45, min: 0, max: 1.5, step: 0.005, group: 'Key', hint: 'how far from the screen colour still counts as screen (0 = only that exact colour)' },
  { key: 'kSoft', label: 'Softness', type: 'number', default: 0.2, min: 0, max: 1, step: 0.005, group: 'Key', hint: 'colour range over which screen fades into subject (semi-transparent hair, motion blur)' },
  { key: 'kSpill', label: 'Despill', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Key', hint: 'take the screen\'s colour cast off the subject' },
  { key: 'kExpand', label: 'Edge expand', type: 'number', default: 0, min: -30, max: 30, step: 0.25, group: 'Key', hint: 'grow (+) or choke (−) the kept area, px of the footage' },
  { key: 'kFeather', label: 'Feather', type: 'number', default: 0, min: 0, max: 60, step: 0.25, group: 'Key', hint: 'blur the matte edge, px of the footage' },
  { key: 'kSpeck', label: 'Min area', type: 'number', default: 0, min: 0, max: 300, step: 1, group: 'Key', hint: 'remove kept blobs smaller than about N×N px (noise, tracking marks, dirt on the screen); 0 = keep all' },
  { key: 'kHole', label: 'Fill holes', type: 'number', default: 0, min: 0, max: 300, step: 1, group: 'Key', hint: 'close holes in the subject smaller than about N×N px (reflections, green in eyes / jewellery); 0 = leave them' },
];

export interface KeySpec {
  color: [number, number, number];
  tol: number;
  soft: number;
  spill: number;
  expand: number;
  feather: number;
  speck: number;
  hole: number;
}

/** editor only: look at one green screen or replace colour effect of a clip — what goes into it (to pick the colour `param`) or what it selects */
export interface KeyView { id: string; fx: string; view: 'pick' | 'matte'; param?: string }

/** the same as the `out` shader's despill, for pixels coloured elsewhere (a morph layer's refined cut) */
export function despill(r: number, g: number, b: number, s: KeySpec): [number, number, number] {
  const [kr, kg, kb] = s.color;
  const hi = Math.max(kr, kg, kb);
  if (hi - Math.min(kr, kg, kb) <= 0.15) return [r, g, b];
  const down = (c: number, other: number) => c + (Math.min(c, other) - c) * s.spill;
  if (kg >= hi) return [r, down(g, Math.max(r, b)), b];
  if (kb >= hi) return [r, g, down(b, Math.max(r, g))];
  return [down(r, Math.max(g, b)), g, b];
}

/** the key's settings from the green screen effect's params */
export function keySpec(v: Values): KeySpec {
  const n = (k: string, d: number) => (Number.isFinite(v[k]) ? (v[k] as number) : d);
  const [r, g, b] = parseColor(String(v.kColor ?? '#00d040'));
  return {
    color: [r / 255, g / 255, b / 255],
    tol: Math.max(0, n('kTol', 0.45)), soft: Math.max(0, n('kSoft', 0.2)), spill: Math.min(1, Math.max(0, n('kSpill', 1))),
    expand: Math.min(60, Math.max(-60, n('kExpand', 0))), feather: Math.min(120, Math.max(0, n('kFeather', 0))),
    speck: Math.max(0, n('kSpeck', 0)), hole: Math.max(0, n('kHole', 0)),
  };
}

// ---- shaders -----------------------------------------------------------------------------------------------------

const VS = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const head = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
`;

const FS = {
  key: `${head}
uniform sampler2D src; uniform vec3 keyCol; uniform float tol, soft;
vec3 ycc(vec3 c) { float y = dot(c, vec3(0.2126, 0.7152, 0.0722)); return vec3(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }
void main() {
  vec4 p = texelFetch(src, ivec2(gl_FragCoord.xy), 0);
  vec3 a = ycc(p.rgb), k = ycc(keyCol);
  float m = length(k.yz);
  float luma = 1.0 - smoothstep(0.04, 0.14, m);   // a neutral key colour has no chroma to go by
  float d = length(vec3((a.x - k.x) * luma, a.yz - k.yz)) / max(m, 0.25);
  o = vec4(vec3(smoothstep(tol, tol + soft + 0.004, d) * p.a), 1.0);
}`,
  // block max (r) and min (g) of the matte: specks survive the reduction, and so do pinholes
  pool: `${head}
uniform sampler2D m; uniform int f;
void main() {
  ivec2 s = textureSize(m, 0), at = ivec2(gl_FragCoord.xy) * f;
  float hi = 0.0, lo = 1.0;
  for (int y = 0; y < f; y++) for (int x = 0; x < f; x++) {
    float v = texelFetch(m, min(at + ivec2(x, y), s - 1), 0).r;
    hi = max(hi, v); lo = min(lo, v);
  }
  o = vec4(hi, lo, 0.0, 1.0);
}`,
  clean: `${head}
uniform sampler2D m, fix; uniform vec2 size; uniform float f;
void main() {
  float a = texelFetch(m, ivec2(gl_FragCoord.xy), 0).r;
  vec2 c = texture(fix, gl_FragCoord.xy / (f * size)).rg;
  o = vec4(vec3(max(a * (1.0 - c.r), c.g)), 1.0);
}`,
  // max (grow) or min (shrink) along one direction, with a fractional reach
  morph: `${head}
uniform sampler2D m; uniform ivec2 dir; uniform float reach, grow;
float at(ivec2 p) { float v = texelFetch(m, clamp(p, ivec2(0), textureSize(m, 0) - 1), 0).r; return grow > 0.0 ? v : 1.0 - v; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = int(floor(reach));
  float v = at(p);
  for (int i = 1; i <= n; i++) v = max(v, max(at(p + dir * i), at(p - dir * i)));
  float e = max(v, max(at(p + dir * (n + 1)), at(p - dir * (n + 1))));
  v = mix(v, e, reach - float(n));
  o = vec4(vec3(grow > 0.0 ? v : 1.0 - v), 1.0);
}`,
  blur: `${head}
uniform sampler2D m; uniform vec2 dir; uniform float sigma;
void main() {
  vec2 s = vec2(textureSize(m, 0)), uv = gl_FragCoord.xy / s;
  float r = ceil(sigma * 2.5), step = max(1.0, r / 32.0);
  float sum = texture(m, uv).r, w = 1.0;
  for (float i = step; i <= r; i += step) {
    float k = exp(-0.5 * i * i / (sigma * sigma));
    sum += k * (texture(m, uv + dir * i / s).r + texture(m, uv - dir * i / s).r);
    w += 2.0 * k;
  }
  o = vec4(vec3(sum / w), 1.0);
}`,
  // to the canvas (flipped: textures hold row 0 = top)
  out: `${head}
uniform sampler2D src, m; uniform vec3 keyCol; uniform float spill; uniform int view;
void main() {
  ivec2 s = textureSize(src, 0), p = ivec2(int(gl_FragCoord.x), s.y - 1 - int(gl_FragCoord.y));
  float a = texelFetch(m, p, 0).r;
  if (view == 1) { o = vec4(vec3(a), 1.0); return; }
  vec4 s4 = texelFetch(src, p, 0);
  vec3 c = s4.rgb;
  float hi = max(keyCol.r, max(keyCol.g, keyCol.b)), lo = min(keyCol.r, min(keyCol.g, keyCol.b));
  if (hi - lo > 0.15) {   // the key's strongest channel may not exceed the other two
    if (keyCol.g >= hi) c.g = mix(c.g, min(c.g, max(c.r, c.b)), spill);
    else if (keyCol.b >= hi) c.b = mix(c.b, min(c.b, max(c.r, c.g)), spill);
    else c.r = mix(c.r, min(c.r, max(c.g, c.b)), spill);
  }
  if (view == 2) a = s4.a;   // despilled colour only: the matte is applied by whoever asked
  o = vec4(c * a, a);
}`,
};
type Prog = keyof typeof FS;

// ---- GL plumbing -------------------------------------------------------------------------------------------------

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number }

interface GL {
  cv: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  progs: Map<Prog, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }>;
  targets: Map<string, Target>;
  src: WebGLTexture;
  fix: WebGLTexture;
  max: number;
}

let ctx: GL | null = null;

function texture(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function context(): GL | null {
  if (ctx && !ctx.gl.isContextLost()) return ctx;
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  ctx = { cv, gl, progs: new Map(), targets: new Map(), src: texture(gl, gl.NEAREST), fix: texture(gl, gl.LINEAR), max: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
  return ctx;
}

function target(c: GL, name: string, w: number, h: number): Target {
  const gl = c.gl;
  let t = c.targets.get(name);
  if (t && t.w === w && t.h === h) return t;
  if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
  const tex = texture(gl, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  t = { tex, fb, w, h };
  c.targets.set(name, t);
  return t;
}

function program(c: GL, name: Prog) {
  let e = c.progs.get(name);
  if (e) return e;
  const gl = c.gl;
  const p = gl.createProgram()!;
  for (const [type, code] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS[name]]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`key shader ${name}: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`key shader ${name}: ${gl.getProgramInfoLog(p)}`);
  e = { p, u: new Map() };
  c.progs.set(name, e);
  return e;
}

type Uniform = { f: number[] } | { i: number[] } | { t: WebGLTexture };

function pass(c: GL, name: Prog, to: Target | null, w: number, h: number, uniforms: Record<string, Uniform>) {
  const gl = c.gl;
  const e = program(c, name);
  gl.useProgram(e.p);
  let unit = 0;
  for (const [key, v] of Object.entries(uniforms)) {
    if (!e.u.has(key)) e.u.set(key, gl.getUniformLocation(e.p, key));
    const at = e.u.get(key)!;
    if ('t' in v) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, v.t);
      gl.uniform1i(at, unit++);
    } else if ('i' in v) {
      if (v.i.length === 1) gl.uniform1i(at, v.i[0]); else gl.uniform2i(at, v.i[0], v.i[1]);
    } else if (v.f.length === 1) gl.uniform1f(at, v.f[0]);
    else if (v.f.length === 2) gl.uniform2f(at, v.f[0], v.f[1]);
    else gl.uniform3f(at, v.f[0], v.f[1], v.f[2]);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
  gl.viewport(0, 0, w, h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---- small blobs -------------------------------------------------------------------------------------------------

/**
 * `px`: RGBA of the pooled matte (r = block max, g = block min). Returns RGBA: r = remove here (blobs under `speck`
 * pixels + a rim around them for their soft edge), g = fill here (holes under `hole` pixels).
 */
export function cleanBlobs(px: Uint8Array, w: number, h: number, speck: number, hole: number): Uint8Array {
  const n = w * h;
  const out = new Uint8Array(n * 4);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  /** every 4/8-connected region of `inside`; `small` gets the ones under `limit` pixels */
  const regions = (inside: Uint8Array, limit: number, diag: boolean, keepBorder: boolean, small: (count: number) => void) => {
    seen.fill(0);
    for (let s = 0; s < n; s++) {
      if (!inside[s] || seen[s]) continue;
      let head = 0, tail = 0, border = false;
      queue[tail++] = s;
      seen[s] = 1;
      while (head < tail) {
        const i = queue[head++], x = i % w, y = (i - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((!dx && !dy) || (!diag && dx && dy)) continue;
            const X = x + dx, Y = y + dy;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const j = Y * w + X;
            if (inside[j] && !seen[j]) { seen[j] = 1; queue[tail++] = j; }
          }
        }
      }
      if (tail < limit && !(keepBorder && border)) small(tail);
    }
  };
  /** mark a region (the first `count` queued pixels) and `rim` pixels around it, except where `not` */
  const mark = (count: number, channel: number, rim: number, not: Uint8Array | null) => {
    for (let q = 0; q < count; q++) {
      const i = queue[q], x = i % w, y = (i - x) / w;
      out[i * 4 + channel] = 255;
      for (let Y = Math.max(0, y - rim); Y <= Math.min(h - 1, y + rim); Y++) {
        for (let X = Math.max(0, x - rim); X <= Math.min(w - 1, x + rim); X++) {
          const j = Y * w + X;
          if (!not || !not[j]) out[j * 4 + channel] = 255;
        }
      }
    }
  };
  const inside = new Uint8Array(n);
  if (speck > 1) {
    for (let i = 0; i < n; i++) inside[i] = px[i * 4] > 64 ? 1 : 0;
    // the blobs that stay are protected from the removed ones' rims
    const keep = inside.slice();
    const drop: Int32Array[] = [];
    regions(inside, speck, true, false, (count) => { const r = queue.slice(0, count); drop.push(r); for (const i of r) keep[i] = 0; });
    for (const r of drop) { queue.set(r); mark(r.length, 0, 2, keep); }
  }
  if (hole > 1) {
    for (let i = 0; i < n; i++) inside[i] = px[i * 4 + 1] < 192 ? 1 : 0;
    // background reaching the frame's edge is the screen, not a hole
    regions(inside, hole, false, true, (count) => mark(count, 1, 1, null));
  }
  return out;
}

// ---- the key -----------------------------------------------------------------------------------------------------

/** longest side the blob cleanup works at */
const BLOB_SIDE = 960;

export type KeyOutput = 'result' | 'matte' | 'despill' | 'source';

/**
 * Draw `source` (sw × sh) keyed into `to` (resized to match). `fullW` = the original footage's width, which the pixel
 * settings are relative to. `view`: 'result' keyed picture · 'matte' black / white · 'despill' the colours without the
 * screen's cast, alpha as it was · 'source' untouched. Throws without WebGL2 (never silently unkeyed).
 */
export function drawKeyed(to: HTMLCanvasElement, source: CanvasImageSource, sw: number, sh: number, fullW: number, spec: KeySpec | null, view: KeyOutput) {
  const c = spec && view !== 'source' ? context() : null;
  if (spec && view !== 'source' && !c) throw new Error('green screen key: WebGL2 is not available');
  const k = c ? Math.min(1, c.max / Math.max(sw, sh)) : 1;
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
  const out = to.getContext('2d')!;
  if (!c || !spec || k < 1) {
    out.clearRect(0, 0, w, h);
    out.drawImage(source, 0, 0, w, h);
    if (!c || !spec) return;
  }
  const gl = c.gl;
  if (c.cv.width !== w || c.cv.height !== h) { c.cv.width = w; c.cv.height = h; }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, c.src);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, (k < 1 ? to : source) as TexImageSource);

  const unit = w / Math.max(1, fullW || sw); // footage px → working px
  let a = target(c, 'a', w, h), b = target(c, 'b', w, h);
  const step = (name: Prog, uniforms: Record<string, Uniform>) => { pass(c, name, b, w, h, { ...uniforms }); [a, b] = [b, a]; };
  pass(c, 'key', a, w, h, { src: { t: c.src }, keyCol: { f: spec.color }, tol: { f: [spec.tol] }, soft: { f: [spec.soft] } });

  if (spec.speck > 0 || spec.hole > 0) {
    const f = Math.max(1, Math.ceil(Math.max(w, h) / BLOB_SIDE));
    const lw = Math.ceil(w / f), lh = Math.ceil(h / f);
    const area = (side: number) => (side * unit / f) ** 2;
    const small = target(c, 'pool', lw, lh);
    pass(c, 'pool', small, lw, lh, { m: { t: a.tex }, f: { i: [f] } });
    const px = new Uint8Array(lw * lh * 4);
    gl.readPixels(0, 0, lw, lh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const fix = cleanBlobs(px, lw, lh, area(spec.speck), area(spec.hole));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, c.fix);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lw, lh, 0, gl.RGBA, gl.UNSIGNED_BYTE, fix);
    step('clean', { m: { t: a.tex }, fix: { t: c.fix }, size: { f: [lw, lh] }, f: { f: [f] } });
  }

  const r = Math.abs(spec.expand) * unit;
  if (r > 0.01) {
    const grow = { f: [Math.sign(spec.expand)] };
    // two axis passes + two diagonal ones = a roughly round (octagonal) reach; tiny ones only need the axes
    const round = r >= 3;
    const dirs: [number, number, number][] = round ? [[1, 0, r * 0.414], [0, 1, r * 0.414], [1, 1, r * 0.293], [1, -1, r * 0.293]] : [[1, 0, r], [0, 1, r]];
    for (const [x, y, reach] of dirs) step('morph', { m: { t: a.tex }, dir: { i: [x, y] }, reach: { f: [reach] }, grow });
  }
  const sigma = (spec.feather * unit) / 2;
  if (sigma > 0.05) for (const dir of [[1, 0], [0, 1]]) step('blur', { m: { t: a.tex }, dir: { f: dir }, sigma: { f: [sigma] } });

  pass(c, 'out', null, w, h, { src: { t: c.src }, m: { t: a.tex }, keyCol: { f: spec.color }, spill: { f: [spec.spill] }, view: { i: [view === 'matte' ? 1 : view === 'despill' ? 2 : 0] } });
  out.clearRect(0, 0, w, h);
  out.drawImage(c.cv, 0, 0);
}
