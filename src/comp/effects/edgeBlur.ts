// Edge blur: the picture's edges bleed outward into a large blur. The picture is continued past its edges (mirrored,
// stretched, or as a zoomed copy of itself), blurred at three sizes, and each pixel picks its blur by how far it is
// from the edge: sharp inside, fully blurred outside, ramping across `blend` on both sides. Transparency inside the
// picture (keyed or cut-out edges) can take the large blur underneath.
import type { ParamDef, Values } from '../../core/params';
import { getGL, type Target } from '../../gen/shaders';

/** `reach` at its top value: as far as the frame needs */
const FILL_FRAME = 3000;

export const EDGE_PARAMS: ParamDef[] = [
  { key: 'blur', type: 'number', default: 60, min: 0, max: 300, step: 1, group: 'Effect', hint: 'size of the large blur the edges bleed into (stage px)' },
  { key: 'blend', label: 'Edge blend', type: 'number', default: 80, min: 0, max: 500, step: 1, group: 'Effect', hint: 'width of the ramp from sharp to blurred, on each side of the edge (stage px); 0 = a hard edge' },
  { key: 'reach', type: 'number', default: FILL_FRAME, min: 0, max: FILL_FRAME, step: 5, group: 'Effect', hint: 'how far past the picture the bleed goes before it has faded out (stage px); the top value fills the frame' },
  { key: 'fill', label: 'Continue as', type: 'select', default: 'mirror', options: ['mirror', 'stretch', 'zoom'], group: 'Effect', static: true, hint: 'what lies past the edge before blurring: the picture mirrored · its edge pixels stretched · a zoomed copy of it' },
  { key: 'brightness', label: 'Bleed brightness', type: 'number', default: 0.85, min: 0, max: 2, step: 0.01, group: 'Effect' },
  { key: 'saturation', label: 'Bleed saturation', type: 'number', default: 1.1, min: 0, max: 2, step: 0.01, group: 'Effect' },
  { key: 'alpha', label: 'Under see-through', type: 'bool', default: true, group: 'Effect', hint: 'also bleed into transparency inside the picture (keyed or cut-out edges, generators)' },
];

export interface Sides { l: number; t: number; r: number; b: number }
export const NO_SIDES: Sides = { l: 0, t: 0, r: 0, b: 0 };

/** how far the picture grows on each side (stage px), given how much of the frame shows nothing around it */
export function edgePad(v: Values, need: Sides): Sides {
  const reach = v.reach >= FILL_FRAME ? Infinity : Math.max(0, Number(v.reach) || 0);
  // in steps, so an animated transform doesn't resize the canvas every frame
  const side = (n: number) => (n > 0 ? Math.ceil(Math.min(n, reach) / 16) * 16 : 0);
  return { l: side(need.l), t: side(need.t), r: side(need.r), b: side(need.b) };
}

// premultiplied colours throughout
const EXTEND = `
uniform sampler2D uSrc;
uniform vec2 uOut, uOrg, uSize;
uniform float uLod;
uniform int uFill;
void main() {
  vec2 p = vUv * uOut, q = (p - uOrg) / uSize;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) {
    if (uFill == 0) q = 1.0 - abs(mod(q, 2.0) - 1.0);
    else if (uFill == 1) q = clamp(q, 0.0, 1.0);
    else q = 0.5 + (p - 0.5 * uOut) / (uSize * max(uOut.x / uSize.x, uOut.y / uSize.y) * 1.05);
  }
  outColor = textureLod(uSrc, q, uLod);
}`;

const BLUR = `
uniform sampler2D uSrc;
uniform vec2 uDir;
uniform float uSigma;
void main() {
  vec2 s = vec2(textureSize(uSrc, 0));
  vec4 sum = texture(uSrc, vUv);
  float w = 1.0, r = ceil(uSigma * 2.5);
  for (float i = 1.0; i <= r; i++) {
    float k = exp(-0.5 * i * i / (uSigma * uSigma));
    sum += k * (texture(uSrc, vUv + uDir * i / s) + texture(uSrc, vUv - uDir * i / s));
    w += 2.0 * k;
  }
  outColor = sum / w;
}`;

const COMPOSE = `
uniform sampler2D uSrc, uNear, uWide, uFar;
uniform vec2 uOut, uOrg, uSize;
uniform float uBlend, uReach, uBright, uSat, uUnder, uLod;
vec4 bleed(vec4 v, float w) {
  if (v.a <= 0.0) return v;
  vec3 c = v.rgb / v.a;
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, mix(1.0, uSat, w)) * mix(1.0, uBright, w);
  return vec4(clamp(c, 0.0, 1.0) * v.a, v.a);
}
void main() {
  vec2 p = vUv * uOut, off = max(uOrg - p, p - (uOrg + uSize));
  float d = length(max(off, 0.0)) + min(max(off.x, off.y), 0.0);   // signed distance to the picture's edge
  float t = smoothstep(-uBlend, uBlend, d), x = t * 3.0;
  vec4 sharp = textureLod(uSrc, clamp((p - uOrg) / uSize, 0.0, 1.0), uLod);
  vec4 a = texture(uNear, vUv), b = texture(uWide, vUv), c = texture(uFar, vUv);
  vec4 col = bleed(x < 1.0 ? mix(sharp, a, x) : x < 2.0 ? mix(a, b, x - 1.0) : mix(b, c, x - 2.0), t);
  if (uUnder > 0.5) col += bleed(c, 1.0) * (1.0 - col.a);
  if (d > 0.0) col *= 1.0 - smoothstep(0.5 * uReach, max(uReach, 1.0), d);
  outColor = vec4(col.rgb / max(col.a, 1e-4), col.a);
}`;

/** the picture's size and place in the padded output, all in output px (y from the bottom) */
export interface EdgeGeo { w: number; h: number; outW: number; outH: number; left: number; bottom: number; innerW: number; innerH: number; px: number }

export function applyEdgeBlur(v: Values, img: TexImageSource, g: EdgeGeo, out: CanvasRenderingContext2D) {
  const glr = getGL();
  const sigma = Math.max(0, v.blur) * g.px;
  const fill = Math.max(0, ['mirror', 'stretch', 'zoom'].indexOf(v.fill));
  let loaded = false;
  const source = (unit: number) => {
    if (loaded) return glr.rebind(unit, 'fx:edge');
    glr.upload(unit, 'fx:edge', img, { premultiply: true, mip: true });
    loaded = true;
  };
  /** the continued picture blurred by `s` output px, at a size that blur can afford */
  const level = (name: string, s: number): Target => {
    const f = Math.max(1, s / 6);
    const lw = Math.max(2, Math.round(g.outW / f)), lh = Math.max(2, Math.round(g.outH / f));
    const a = glr.target(`edge:${name}`, lw, lh), b = glr.target(`edge:${name}:b`, lw, lh);
    glr.render('fx:edge:extend', EXTEND, lw, lh, (u, gl) => {
      source(0);
      gl.uniform1i(u('uSrc'), 0);
      gl.uniform2f(u('uOut'), g.outW, g.outH);
      gl.uniform2f(u('uOrg'), g.left, g.bottom);
      gl.uniform2f(u('uSize'), g.innerW, g.innerH);
      gl.uniform1f(u('uLod'), Math.max(0, Math.log2((g.w / g.innerW) * (g.outW / lw))));
      gl.uniform1i(u('uFill'), fill);
    }, a);
    const sl = Math.max(0.5, s * (lw / g.outW));
    const pass = (from: Target, to: Target, x: number, y: number) => glr.render('fx:edge:blur', BLUR, lw, lh, (u, gl) => {
      glr.bindTarget(1, from);
      gl.uniform1i(u('uSrc'), 1);
      gl.uniform2f(u('uDir'), x, y);
      gl.uniform1f(u('uSigma'), sl);
    }, to);
    pass(a, b, 1, 0);
    pass(b, a, 0, 1);
    return a;
  };
  const small = level('small', sigma / 9), mid = level('mid', sigma / 3), big = level('big', sigma);
  const canvas = glr.render('fx:edge:compose', COMPOSE, g.outW, g.outH, (u, gl) => {
    source(0);
    gl.uniform1i(u('uSrc'), 0);
    [small, mid, big].forEach((t, i) => glr.bindTarget(i + 1, t));
    gl.uniform1i(u('uNear'), 1);
    gl.uniform1i(u('uWide'), 2);
    gl.uniform1i(u('uFar'), 3);
    gl.uniform2f(u('uOut'), g.outW, g.outH);
    gl.uniform2f(u('uOrg'), g.left, g.bottom);
    gl.uniform2f(u('uSize'), g.innerW, g.innerH);
    gl.uniform1f(u('uBlend'), Math.max(0.5, v.blend * g.px));
    gl.uniform1f(u('uReach'), v.reach >= FILL_FRAME ? 1e7 : v.reach * g.px);
    gl.uniform1f(u('uBright'), v.brightness);
    gl.uniform1f(u('uSat'), v.saturation);
    gl.uniform1f(u('uUnder'), v.alpha ? 1 : 0);
    gl.uniform1f(u('uLod'), Math.max(0, Math.log2(g.w / g.innerW)));
  });
  out.drawImage(canvas, 0, 0, g.outW, g.outH);
}
