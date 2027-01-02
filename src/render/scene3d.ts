// WebGL2 renderer for a Blender scene (src/core/blenderScene.ts): loads its meshes and pictures to the GPU and draws one frame
// through a chosen camera. Forward shading in Blender's units: a sun (W/m²) or point / spot / area light (W) lights a diffuse +
// GGX surface; the strongest shadow-casting sun has a shadow map; the world colour lights the scene from every direction, but only
// as much of it as each surface can SEE: the scene is drawn into depth maps from 16 directions around it ("sky visibility", at
// normal quality: `Quality`), so a room is lit through its window and a blind's slats shade each other. Blended materials are
// drawn back to front; AgX (Blender's default view transform) or a filmic curve maps the result to the screen. Meshes that
// deform (armatures, shape keys) are updated each frame from their stored vertices.
// The look (`DrawOptions.look`) is a few independent switches: shaded (off: each material's colour as it is), light (the scene's
// lights and shadows; off but shaded: a soft light from the camera), outline (an ink line round each object group, found on the
// picture by `POST_FRAG`), wire (the meshes' edges over the picture, `WIRE_FRAG`), random (a colour per object instead of the
// materials').
// A quick, honest preview of the scene — not Eevee or Cycles: no bounced light (a flat share stands in for it), no reflections,
// no depth of field, point lights cast no shadows. One instance per canvas; `dispose()` frees every GPU object.
import {
  activeCamera, aspectOf, cameraAt, det3, frameCount, invert, lightAt, mat4, mul, projection, sceneBounds, shownAt, worldMatrix,
  type BlenderScene, type Mat4, type Material, type MeshData,
} from '../core/blenderScene';
import { freeCameraData, type FreeCam } from '../core/freeCam';
import { wireMask } from '../core/wireEdges';

const MAX_LIGHTS = 8;
/** the depth maps' quality (the editor passes Settings → Stages → 3D): the sun's shadow map size in pixels, and the sky
 *  visibility maps (how many directions, how many pixels each; off: none drawn, the world light reaches everywhere) */
export type AoQuality = 'off' | 'low' | 'normal' | 'high';
export interface Quality { shadowMap: number; ao: AoQuality }
const AO: Record<AoQuality, { k: number; size: number }> = { off: { k: 1, size: 1 }, low: { k: 8, size: 512 }, normal: { k: 16, size: 1024 }, high: { k: 24, size: 1024 } };
/** how much of the world light a surface that sees none of the sky still gets (light bounced off the room's other surfaces) */
const BOUNCE = 0.65;

const TONEMAP = /* glsl */ `
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x; vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 v) {
  const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                      0.0784335999999992, 0.878468636469772, 0.0784336,
                      0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 mi = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                       -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                       -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  const float lo = -12.47393, hi = 4.026069;
  v = m * max(v, vec3(1e-10));
  v = clamp(log2(v), lo, hi);
  v = (v - lo) / (hi - lo);
  return clamp(mi * agxContrast(v), 0.0, 1.0);
}
vec3 srgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
uniform int uView;       // 0 standard, 1 AgX, 2 filmic
uniform float uExposure; // stops
vec3 display(vec3 c) {
  c *= exp2(uExposure);
  if (uView == 1) return agx(c);
  if (uView == 2) return srgb(aces(c));
  return srgb(c);
}
`;

const VERT = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUv;
uniform mat4 uVP;
uniform mat4 uModel;
uniform mat3 uNormalMat;
out vec3 vW; out vec3 vN; out vec2 vUv;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz; vN = uNormalMat * aNrm; vUv = vec2(aUv.x, 1.0 - aUv.y);
  gl_Position = uVP * w;
}`;

const frag = (SUN_SIZE: number, AO_K: number) => /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DShadow;
precision highp sampler2DArrayShadow;
in vec3 vW; in vec3 vN; in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outAux;   // outline: which object (or group) a pixel is (read by POST_FRAG)
uniform int uShade;                  // 0 scene light · 1 flat (the colours as they are) · 2 soft light from the camera
uniform vec2 uId;
uniform vec3 uCam;
uniform vec3 uBase; uniform float uAlpha; uniform float uMetal; uniform float uRough; uniform vec3 uEmit;
uniform sampler2D uTex; uniform int uHasTex;
uniform vec3 uAmbient;
uniform int uNL;
uniform vec4 uLPos[${MAX_LIGHTS}];   // xyz: where the light is (a sun: the direction TO it), w: 0 sun · 1 point · 2 spot · 3 area
uniform vec3 uLCol[${MAX_LIGHTS}];   // colour × strength, in units of radiance for a surface facing it
uniform vec4 uLDir[${MAX_LIGHTS}];   // xyz: the way a spot / area faces, w: cos of the cone's edge
uniform float uLBlend[${MAX_LIGHTS}];
uniform int uShadowIdx;              // which light the sun shadow map is of (-1: none)
uniform sampler2DShadow uShadow;
uniform mat4 uLightVP;
uniform float uLightRange;
uniform int uAOOn;                   // sky visibility maps drawn (1) or not
uniform sampler2DArrayShadow uAO;
uniform mat4 uAOVP[${AO_K}];
uniform vec4 uAODir[${AO_K}];        // xyz: the direction TO the sky sample, w: the solid angle it stands for
uniform float uAORange[${AO_K}];     // depth range (metres) of each map
uniform float uBounce;
${TONEMAP}
const float PI = 3.14159265;
float shadowAt(vec3 p, vec3 n, vec3 l) {
  vec3 q = p + n * 0.012 * (1.0 - clamp(dot(n, l), 0.0, 1.0)) + n * 0.004;
  vec4 s = uLightVP * vec4(q, 1.0);
  vec3 c = s.xyz / s.w * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float t = 1.0 / ${SUN_SIZE}.0, sum = 0.0;
  float bias = 0.004 / uLightRange;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) sum += texture(uShadow, vec3(c.xy + vec2(float(i), float(j)) * t, c.z - bias));
  return sum / 9.0;
}
// the share of the world's light (a uniform sky all around) a surface point sees: its normal-weighted average over the maps
float skyVisibility(vec3 p, vec3 n) {
  float num = 0.0, den = 0.0;
  for (int k = 0; k < ${AO_K}; k++) {
    float c = dot(n, uAODir[k].xyz);
    if (c <= 0.0) continue;
    float w = uAODir[k].w * c;
    vec4 s = uAOVP[k] * vec4(p + n * 0.02, 1.0);
    vec3 u = s.xyz * 0.5 + 0.5;
    float v = 1.0;
    if (u.x > 0.0 && u.x < 1.0 && u.y > 0.0 && u.y < 1.0 && u.z < 1.0) v = texture(uAO, vec4(u.xy, float(k), u.z - 0.012 / uAORange[k]));
    num += w * v; den += w;
  }
  return den > 0.0 ? num / den : 1.0;
}
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vW);
  vec4 tex = uHasTex == 1 ? texture(uTex, vUv) : vec4(1.0);
  vec3 albedo = uBase * tex.rgb;
  float alpha = uAlpha * tex.a;
  outAux = vec4(uId, 0.0, 1.0);
  if (uShade == 1) { outColor = vec4(srgb(albedo + uEmit), alpha); return; }
  if (uShade == 2) { // no scene light: a soft light from the camera, a little from above, so forms read
    float nv = max(dot(N, V), 0.0);
    outColor = vec4(srgb(albedo * (0.3 + 0.5 * nv + 0.2 * (N.z * 0.5 + 0.5)) + uEmit), alpha);
    return;
  }
  vec3 diff = albedo * (1.0 - uMetal);
  vec3 f0 = mix(vec3(0.04), albedo, uMetal);
  float rough = clamp(uRough, 0.05, 1.0), a = rough * rough, a2 = a * a;
  float NV = max(dot(N, V), 1e-3);
  float vis = uAOOn == 1 ? skyVisibility(vW, N) : 1.0;
  vec3 col = uAmbient * mix(uBounce, 1.0, vis) * (diff + f0 * mix(1.0, 0.5, rough)) + uEmit; // the world is a flat environment: metals mirror it
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uNL) break;
    vec3 L; float att = 1.0;
    if (uLPos[i].w < 0.5) L = normalize(uLPos[i].xyz);
    else {
      vec3 d = uLPos[i].xyz - vW; float r2 = max(dot(d, d), 1e-4);
      L = d * inversesqrt(r2); att = 1.0 / r2;
      if (uLPos[i].w > 1.5) {
        float cs = dot(-L, uLDir[i].xyz);
        att *= uLPos[i].w < 2.5 ? smoothstep(uLDir[i].w, uLDir[i].w + max(1e-3, (1.0 - uLDir[i].w) * uLBlend[i]), cs) : max(cs, 0.0) * 2.0;
      }
    }
    float NL = dot(N, L);
    if (NL <= 0.0 || att <= 0.0) continue;
    float sh = i == uShadowIdx ? shadowAt(vW, N, L) : 1.0;
    vec3 H = normalize(L + V);
    float NH = max(dot(N, H), 0.0), VH = max(dot(V, H), 0.0);
    float dd = NH * NH * (a2 - 1.0) + 1.0;
    float D = a2 / (PI * dd * dd);
    float k = (rough + 1.0) * (rough + 1.0) / 8.0;
    float G = (NL / (NL * (1.0 - k) + k)) * (NV / (NV * (1.0 - k) + k));
    vec3 F = f0 + (1.0 - f0) * pow(1.0 - VH, 5.0);
    vec3 spec = D * G * F / (4.0 * NL * NV);
    col += (diff * (1.0 - F) / PI + spec) * uLCol[i] * NL * att * sh;
  }
  outColor = vec4(display(col), alpha);
}`;

const BG_VERT = /* glsl */ `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.9999, 1.0); }`;
const BG_FRAG = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec3 uColor;
${TONEMAP}
void main() { outColor = vec4(display(uColor), 1.0); }`;

// wire: the barycentric corner of a vertex comes from its place in the triangle (the soup has no index), and `aEdge` says which
// of the triangle's edges are drawn (src/core/wireEdges.ts); the distance to an edge in pixels is the coordinate over its slope
const WIRE_VERT = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 3) in uint aEdge;
uniform mat4 uVP;
uniform mat4 uModel;
out vec3 vBary; flat out uint vEdge;
void main() {
  int k = gl_VertexID % 3;
  vBary = vec3(k == 0 ? 1.0 : 0.0, k == 1 ? 1.0 : 0.0, k == 2 ? 1.0 : 0.0);
  vEdge = aEdge;
  gl_Position = uVP * uModel * vec4(aPos, 1.0);
}`;
const WIRE_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec3 vBary; flat in uint vEdge;
out vec4 outColor;
uniform vec3 uColor;   // the material's colour, linear
uniform float uLine;   // line width in pixels
vec3 srgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec3 d = vBary / max(fwidth(vBary), vec3(1e-6));
  float m = 1e9;
  if ((vEdge & 1u) != 0u) m = min(m, d.x);
  if ((vEdge & 2u) != 0u) m = min(m, d.y);
  if ((vEdge & 4u) != 0u) m = min(m, d.z);
  float a = 1.0 - smoothstep(uLine * 0.5 - 0.5, uLine * 0.5 + 0.5, m);
  if (a < 0.02) discard;
  float lum = dot(uColor, vec3(0.2126, 0.7152, 0.0722));
  outColor = vec4(srgb(lum > 0.25 ? uColor * 0.3 : mix(uColor, vec3(1.0), 0.6)), a); // darker than the surface under it, or lighter
}`;

// outline: the picture was drawn at `uSS` times the size into colour + aux (which object, or group of objects: all of a parent's children
// are one group, so a bookshelf of many boxes gets one outline). A pixel is ink when a neighbour `uO` texels away belongs to another group
// (the background is none). Each output pixel averages its uSS × uSS texels, which smooths the lines.
const POST_FRAG = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uCol; uniform sampler2D uAux;
uniform int uSS; uniform int uO; uniform vec3 uInk;
ivec2 SZ;
vec2 G(ivec2 p) { return texelFetch(uAux, clamp(p, ivec2(0), SZ - 1), 0).rg; }
bool ink(ivec2 p) {
  vec2 c = G(p);
  ivec2 o = ivec2(uO);
  vec2 d = abs(G(p - ivec2(o.x, 0)) - c) + abs(G(p + ivec2(o.x, 0)) - c) + abs(G(p + ivec2(0, o.y)) - c) + abs(G(p - ivec2(0, o.y)) - c);
  return d.x + d.y > 0.002;
}
void main() {
  SZ = textureSize(uCol, 0);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < uSS; j++) for (int i = 0; i < uSS; i++) {
    ivec2 p = ivec2(gl_FragCoord.xy) * uSS + ivec2(i, j);
    sum += ink(p) ? uInk : texelFetch(uCol, p, 0).rgb;
  }
  outColor = vec4(sum / float(uSS * uSS), 1.0);
}`;

const DEPTH_VERT = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uMVP;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); }`;
const DEPTH_FRAG = /* glsl */ `#version 300 es
precision lowp float;
void main() {}`;

/** a mesh that deforms: its vertices at a frame are gathered into `data` (the interleaved buffer) and its normals worked out again */
interface Anim {
  frame: number;
  data: Float32Array;
  /** soup vertices whose normal is their triangle's (the rest are smooth: the average over the vertex) */
  flat: Uint8Array;
  vidx: Float32Array;
  acc: Float32Array;
  fn: Float32Array;
}
interface GpuMesh { vao: WebGLVertexArrayObject; buf: WebGLBuffer; mesh: MeshData; anim?: Anim; /** which edges a wireframe draws (made the first time one is) */ edges?: WebGLBuffer }
/** the outline pass's buffers: the picture, which group of objects each pixel is, the depth */
interface Offscreen { w: number; h: number; fbo: WebGLFramebuffer; col: WebGLTexture; aux: WebGLTexture; dep: WebGLRenderbuffer }
interface Prog { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }
interface Item { o: number; mesh: number; model: Float32Array; depth: number }
type Box = [[number, number, number], [number, number, number]];

/** what an outline or a random colour goes by: each object, or each group (all the parts under one parent) */
export type By = 'object' | 'group';

/** how the picture looks: independent switches */
export interface Look {
  /** off: each material's colour as it is, no shading at all */
  shaded: boolean;
  /** the scene's lights and shadows (needs shaded); off but shaded: a soft light from the camera */
  light: boolean;
  /** an ink line round each object (or group) */
  outline: boolean;
  outlineBy: By;
  /** the line's width, 1 = a fine line (about 1.5 px at 700 px high) */
  thickness: number;
  /** the meshes' edges over the picture */
  wire: boolean;
  /** a colour for each object (or group) instead of the materials' */
  random: boolean;
  randomBy: By;
}
export const DEFAULT_LOOK: Look = { shaded: true, light: true, outline: false, outlineBy: 'group', thickness: 1, wire: false, random: false, randomBy: 'group' };
export const THICKNESS = { min: 0.5, max: 6 };
const SWITCHES = ['shaded', 'light', 'outline', 'wire', 'random'] as const;
/** a look from anything (missing or wrong settings take the default); light without shaded is not a thing: shaded wins */
export function lookOf(x?: Record<string, unknown> | null): Look {
  const l: Look = { ...DEFAULT_LOOK };
  if (x) {
    for (const k of SWITCHES) if (typeof x[k] === 'boolean') l[k] = x[k] as boolean;
    for (const k of ['outlineBy', 'randomBy'] as const) if (x[k] === 'object' || x[k] === 'group') l[k] = x[k] as By;
    if (typeof x.thickness === 'number' && Number.isFinite(x.thickness)) l.thickness = Math.max(THICKNESS.min, Math.min(THICKNESS.max, x.thickness));
  }
  if (!l.shaded) l.light = false;
  return l;
}

export interface DrawOptions {
  frame: number;
  /** a camera object's index, or null for the scene's own (markers' bound cameras, then the scene camera) */
  camera: number | null;
  /** a free camera (the 3D stage's): drawn through instead of any camera of the scene */
  free?: FreeCam;
  /** the sun's shadow and the sky visibility (what makes a room dark but its window bright) */
  shadows?: boolean;
  /** default: shaded and lit, nothing else */
  look?: Partial<Look>;
}

export interface DrawInfo {
  camera: number | null;
  lens: number;
  drawCalls: number;
  triangles: number;
  lights: number;
}

const norm3 = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** directions to the sky samples and the solid angle each stands for: three quarters over the upper hemisphere (12 of 16), the
 *  rest below (what a room's floor hides) */
function skyDirs(k: number): { d: [number, number, number]; w: number }[] {
  const out: { d: [number, number, number]; w: number }[] = [];
  const golden = 2.399963, up = Math.round((k * 3) / 4), down = k - up;
  for (let i = 0; i < up; i++) { const z = (i + 0.5) / up, r = Math.sqrt(1 - z * z); out.push({ d: [r * Math.cos(i * golden), r * Math.sin(i * golden), z], w: (2 * Math.PI) / up }); }
  for (let i = 0; i < down; i++) { const z = -(i + 0.5) / down, r = Math.sqrt(1 - z * z); out.push({ d: [r * Math.cos(i * golden + 1), r * Math.sin(i * golden + 1), z], w: (2 * Math.PI) / down }); }
  return out;
}

/** an orthographic view along −dir from the sky side that holds the whole box tightly: writes the view-projection, returns the depth range in metres */
function lightView(dir: [number, number, number], box: Box, out: Mat4): number {
  const f = [-dir[0], -dir[1], -dir[2]];
  const up = Math.abs(f[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1];
  const s = norm3(f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]);
  const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
  const c = [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2, (box[0][2] + box[1][2]) / 2];
  const r = Math.hypot(box[1][0] - box[0][0], box[1][1] - box[0][1], box[1][2] - box[0][2]) / 2 + 0.1;
  const eye = [c[0] + dir[0] * r, c[1] + dir[1] * r, c[2] + dir[2] * r];
  const lv = new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]), -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]), f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2], 1]);
  // the box's corners in that view give the tight extents
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? box[1][0] : box[0][0], y = i & 2 ? box[1][1] : box[0][1], z = i & 4 ? box[1][2] : box[0][2];
    const vx = lv[0] * x + lv[4] * y + lv[8] * z + lv[12], vy = lv[1] * x + lv[5] * y + lv[9] * z + lv[13], vz = lv[2] * x + lv[6] * y + lv[10] * z + lv[14];
    x0 = Math.min(x0, vx); x1 = Math.max(x1, vx); y0 = Math.min(y0, vy); y1 = Math.max(y1, vy); z0 = Math.min(z0, vz); z1 = Math.max(z1, vz);
  }
  const pad = 0.05;
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  const n = -z1 - pad, fa = -z0 + pad; // view z is negative in front
  const p = new Float32Array(16);
  p[0] = 2 / (x1 - x0); p[5] = 2 / (y1 - y0); p[10] = -2 / (fa - n); p[12] = -(x1 + x0) / (x1 - x0); p[13] = -(y1 + y0) / (y1 - y0); p[14] = -(fa + n) / (fa - n); p[15] = 1;
  mul(p, lv, out);
  return fa - n;
}

const tmpVP = new Float32Array(16);

export class Scene3D {
  readonly gl: WebGL2RenderingContext;
  private scene: BlenderScene | null = null;
  private meshes: GpuMesh[] = [];
  private textures = new Map<string, WebGLTexture>();
  private white: WebGLTexture;
  private main!: Prog;
  private bg!: Prog;
  private depth!: Prog;
  private wire!: Prog;
  private post!: Prog;
  private off: Offscreen | null = null;
  private sunTex: WebGLTexture;
  private sunFbo: WebGLFramebuffer;
  private aoTex: WebGLTexture;
  private aoFbo: WebGLFramebuffer;
  private sunKey = '';
  private aoKey = '';
  private sunVP = mat4();
  private sunRange = 1;
  private aoVP: Float32Array;
  private aoRange: Float32Array;
  private readonly sunSize: number;
  private readonly aoOn: boolean;
  private readonly aoK: number;
  private readonly aoSize: number;
  private readonly sky: { d: [number, number, number]; w: number }[];
  /** the scene's extent over its frames (what the depth maps must hold) */
  private bounds: Box | null = null;
  /** the objects that never move, never hide and never deform, merged into one buffer in world space (the depth passes draw it in one call) */
  private batch: { vao: WebGLVertexArrayObject; buf: WebGLBuffer; count: number } | null = null;
  private batched = new Set<number>();
  /** anything the depth maps see changes with the frame */
  private varies = false;
  /** per object: the number the outline pass draws it as (objects of one group share it) */
  private groupId: number[] = [];
  private disposed = false;

  constructor(readonly canvas: HTMLCanvasElement, quality: Quality) {
    this.sunSize = quality.shadowMap;
    const ao = AO[quality.ao] ?? AO.off;
    this.aoOn = ao !== AO.off;
    this.aoK = ao.k; this.aoSize = ao.size;
    this.sky = skyDirs(ao.k);
    this.aoVP = new Float32Array(16 * ao.k);
    this.aoRange = new Float32Array(ao.k);
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.main = this.program(VERT, frag(this.sunSize, this.aoK), ['uVP', 'uModel', 'uNormalMat', 'uCam', 'uBase', 'uAlpha', 'uMetal', 'uRough', 'uEmit', 'uTex', 'uHasTex', 'uAmbient', 'uNL', 'uLPos', 'uLCol', 'uLDir', 'uLBlend', 'uShadowIdx', 'uShadow', 'uLightVP', 'uLightRange', 'uAOOn', 'uAO', 'uAOVP', 'uAODir', 'uAORange', 'uBounce', 'uView', 'uExposure', 'uShade', 'uId']);
    this.bg = this.program(BG_VERT, BG_FRAG, ['uColor', 'uView', 'uExposure']);
    this.depth = this.program(DEPTH_VERT, DEPTH_FRAG, ['uMVP']);
    this.wire = this.program(WIRE_VERT, WIRE_FRAG, ['uVP', 'uModel', 'uColor', 'uLine']);
    this.post = this.program(BG_VERT, POST_FRAG, ['uCol', 'uAux', 'uSS', 'uO', 'uInk']);
    this.white = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    const compare = (t: number) => {
      gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(t, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(t, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    };
    // depth textures are always bound to the shadow samplers, used or not
    this.sunTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.sunTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.sunSize, this.sunSize);
    compare(gl.TEXTURE_2D);
    this.sunFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sunFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.sunTex, 0);
    this.aoTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.aoTex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT16, this.aoSize, this.aoSize, this.aoK);
    compare(gl.TEXTURE_2D_ARRAY);
    this.aoFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private program(vs: string, fs: string, uniforms: string[]): Prog {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`3D shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`3D shader: ${gl.getProgramInfoLog(p)}`);
    const u: Prog['u'] = {};
    for (const n of uniforms) u[n] = gl.getUniformLocation(p, n) ?? gl.getUniformLocation(p, `${n}[0]`);
    return { p, u };
  }

  /** put a scene on the GPU; `base` is the URL of its folder (the pictures are beside scene.json) */
  async load(scene: BlenderScene, base: string, signal?: AbortSignal): Promise<void> {
    const gl = this.gl;
    this.clear();
    this.scene = scene;
    const { meta, f } = scene;
    for (const m of meta.meshes) {
      const n = m.pos[1] / 3;
      const data = new Float32Array(n * 8);
      const P = f.subarray(m.pos[0], m.pos[0] + m.pos[1]), Nn = f.subarray(m.nrm[0], m.nrm[0] + m.nrm[1]);
      const U = m.uv ? f.subarray(m.uv[0], m.uv[0] + m.uv[1]) : null;
      for (let i = 0; i < n; i++) {
        data[i * 8] = P[i * 3]; data[i * 8 + 1] = P[i * 3 + 1]; data[i * 8 + 2] = P[i * 3 + 2];
        data[i * 8 + 3] = Nn[i * 3]; data[i * 8 + 4] = Nn[i * 3 + 1]; data[i * 8 + 5] = Nn[i * 3 + 2];
        if (U) { data[i * 8 + 6] = U[i * 2]; data[i * 8 + 7] = U[i * 2 + 1]; }
      }
      const vao = gl.createVertexArray()!;
      const buf = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, m.anim ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      const g: GpuMesh = { vao, buf, mesh: m };
      if (m.anim) {
        // which corners are flat-shaded at rest: their normal is their triangle's
        const flat = new Uint8Array(n);
        for (let t = 0; t < n / 3; t++) {
          const a = t * 24, b = a + 8, c = b + 8;
          const e1x = data[b] - data[a], e1y = data[b + 1] - data[a + 1], e1z = data[b + 2] - data[a + 2];
          const e2x = data[c] - data[a], e2y = data[c + 1] - data[a + 1], e2z = data[c + 2] - data[a + 2];
          const [nx, ny, nz] = norm3(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
          for (let k = 0; k < 3; k++) { const o = a + k * 8 + 3; flat[t * 3 + k] = data[o] * nx + data[o + 1] * ny + data[o + 2] * nz > 0.9995 ? 1 : 0; }
        }
        g.anim = { frame: -1, data, flat, vidx: f.subarray(m.anim.vidx[0], m.anim.vidx[0] + m.anim.vidx[1]), acc: new Float32Array(m.anim.nv * 3), fn: new Float32Array(n) };
      }
      this.meshes.push(g);
    }
    gl.bindVertexArray(null);
    this.buildBatch(scene);
    const groups = new Map<string, number>();
    this.groupId = meta.objects.map((o) => { const k = o.group ?? o.name; let g = groups.get(k); if (g === undefined) { g = groups.size; groups.set(k, g); } return g; });
    // the extent over the scene's frames
    const info = meta.scene;
    const total = frameCount(info), steps = Math.min(24, total);
    let box: Box | null = null;
    for (let i = 0; i < steps; i++) {
      const b = sceneBounds(scene, info.frameStart + Math.round((i * (total - 1)) / Math.max(1, steps - 1)));
      if (!b) continue;
      box = box ? [[Math.min(box[0][0], b[0][0]), Math.min(box[0][1], b[0][1]), Math.min(box[0][2], b[0][2])], [Math.max(box[1][0], b[1][0]), Math.max(box[1][1], b[1][1]), Math.max(box[1][2], b[1][2])]] : b;
    }
    this.bounds = box;
    this.sunKey = this.aoKey = '';
    // pictures
    const dir = base.endsWith('/') ? base : `${base}/`;
    await Promise.all([...new Set(meta.materials.map((m) => m.tex).filter((t): t is string => !!t))].map(async (rel) => {
      try {
        const r = await fetch(dir + rel, { signal });
        if (!r.ok) throw new Error(String(r.status));
        const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        if (this.disposed) return;
        const t = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        bmp.close();
        this.textures.set(rel, t);
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') console.warn(`3D: picture ${rel} did not load`, e);
      }
    }));
  }

  /** the objects that are always there, as they are: one world-space buffer of positions for the depth passes */
  private buildBatch(sc: BlenderScene) {
    const gl = this.gl, { meta } = sc;
    const parts: Float32Array[] = [];
    let total = 0;
    const w = new Float32Array(16);
    this.varies = false;
    meta.objects.forEach((o, i) => {
      if (o.kind !== 'mesh' || o.mesh === undefined || o.hidden) return;
      const m = meta.meshes[o.mesh];
      if (o.frames > 1 || o.vis || m.anim) { this.varies = true; return; }
      worldMatrix(sc, o, meta.scene.frameStart, w);
      let any = false;
      for (const [mi, first, count] of m.ranges) {
        const mat = meta.materials[mi];
        if (mat.blend || mat.alpha < 0.5) continue; // glass does not shade the room
        const out = new Float32Array(count * 3);
        for (let v = 0; v < count; v++) {
          const x = sc.f[m.pos[0] + (first + v) * 3], y = sc.f[m.pos[0] + (first + v) * 3 + 1], z = sc.f[m.pos[0] + (first + v) * 3 + 2];
          out[v * 3] = w[0] * x + w[4] * y + w[8] * z + w[12]; out[v * 3 + 1] = w[1] * x + w[5] * y + w[9] * z + w[13]; out[v * 3 + 2] = w[2] * x + w[6] * y + w[10] * z + w[14];
        }
        parts.push(out); total += out.length; any = true;
      }
      if (any) this.batched.add(i);
    });
    if (!total) return;
    const all = new Float32Array(total);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    const vao = gl.createVertexArray()!, buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    this.batch = { vao, buf, count: total / 3 };
  }

  private clear() {
    const gl = this.gl;
    for (const m of this.meshes) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.buf); if (m.edges) gl.deleteBuffer(m.edges); }
    this.meshes = [];
    for (const t of this.textures.values()) gl.deleteTexture(t);
    this.textures.clear();
    if (this.batch) { gl.deleteVertexArray(this.batch.vao); gl.deleteBuffer(this.batch.buf); }
    this.batch = null;
    this.batched.clear();
    this.scene = null;
    this.bounds = null;
  }

  dispose() {
    this.disposed = true;
    this.clear();
    const gl = this.gl;
    for (const p of [this.main, this.bg, this.depth, this.wire, this.post]) gl.deleteProgram(p.p);
    this.dropOffscreen();
    gl.deleteTexture(this.sunTex); gl.deleteFramebuffer(this.sunFbo);
    gl.deleteTexture(this.aoTex); gl.deleteFramebuffer(this.aoFbo);
    gl.deleteTexture(this.white);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  /** the colour of the n-th object or group in the random look (linear): hues a golden angle apart so neighbours differ; picked as screen colours */
  private randomColor(n: number): [number, number, number] {
    const h = (n * 0.61803398875) % 1, sat = 0.5, v = 0.9, k = (i: number) => (i + h * 6) % 6;
    const f = (i: number) => Math.pow(v - v * sat * Math.max(0, Math.min(k(i), 4 - k(i), 1)), 2.2);
    return [f(5), f(3), f(1)];
  }

  /** the number that stands for an object in the random colours / the outline pass */
  private idOf(o: number, by: By): number { return by === 'group' ? this.groupId[o] : o; }

  /** the outline pass's buffers at a size (kept while the size stays) */
  private offscreen(w: number, h: number): Offscreen {
    if (this.off && this.off.w === w && this.off.h === h) return this.off;
    this.dropOffscreen();
    const gl = this.gl;
    const tex = (fmt: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const col = tex(gl.RGBA8), aux = tex(gl.RG8);
    const dep = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, dep);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, aux, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dep);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (this.off = { w, h, fbo, col, aux, dep });
  }

  private dropOffscreen() {
    const o = this.off;
    if (!o) return;
    const gl = this.gl;
    gl.deleteFramebuffer(o.fbo); gl.deleteTexture(o.col); gl.deleteTexture(o.aux); gl.deleteRenderbuffer(o.dep);
    this.off = null;
  }

  /** which edges of a mesh a wireframe draws: a byte a vertex, in a buffer of its own beside the mesh's */
  private edgesOf(g: GpuMesh) {
    if (g.edges || !this.scene) return;
    const gl = this.gl, m = g.mesh, n = m.pos[1] / 3;
    let pos: ArrayLike<number>;
    if (g.anim) {
      const p = new Float32Array(n * 3), d = g.anim.data;
      for (let i = 0; i < n; i++) { p[i * 3] = d[i * 8]; p[i * 3 + 1] = d[i * 8 + 1]; p[i * 3 + 2] = d[i * 8 + 2]; }
      pos = p;
    } else pos = this.scene.f.subarray(m.pos[0], m.pos[0] + m.pos[1]);
    const mask = wireMask(pos, n, g.anim ? g.anim.vidx : null);
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(g.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, mask, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_BYTE, 0, 0);
    gl.bindVertexArray(null);
    g.edges = buf;
  }

  /** a deforming mesh at a frame: positions gathered from the stored vertices, normals again from the triangles */
  private updateAnim(g: GpuMesh, frame: number) {
    const a = g.anim, m = g.mesh.anim, sc = this.scene;
    if (!a || !m || !sc) return;
    const fi = Math.max(0, Math.min(m.frames - 1, Math.round(frame) - sc.meta.scene.frameStart));
    if (a.frame === fi) return;
    a.frame = fi;
    const gl = this.gl, d = a.data, P = sc.f, base = m.pos[0] + fi * m.nv * 3, vidx = a.vidx, n = vidx.length;
    for (let i = 0; i < n; i++) { const v = base + vidx[i] * 3; d[i * 8] = P[v]; d[i * 8 + 1] = P[v + 1]; d[i * 8 + 2] = P[v + 2]; }
    a.acc.fill(0);
    for (let t = 0; t < n / 3; t++) {
      const i0 = t * 24, i1 = i0 + 8, i2 = i1 + 8;
      const e1x = d[i1] - d[i0], e1y = d[i1 + 1] - d[i0 + 1], e1z = d[i1 + 2] - d[i0 + 2];
      const e2x = d[i2] - d[i0], e2y = d[i2 + 1] - d[i0 + 1], e2z = d[i2 + 2] - d[i0 + 2];
      const x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x; // the area-weighted normal
      const l = Math.hypot(x, y, z) || 1;
      a.fn[t * 3] = x / l; a.fn[t * 3 + 1] = y / l; a.fn[t * 3 + 2] = z / l;
      for (let k = 0; k < 3; k++) { const v = vidx[t * 3 + k] * 3; a.acc[v] += x; a.acc[v + 1] += y; a.acc[v + 2] += z; }
    }
    for (let i = 0; i < n; i++) {
      let x: number, y: number, z: number;
      if (a.flat[i]) { const t = Math.floor(i / 3) * 3; x = a.fn[t]; y = a.fn[t + 1]; z = a.fn[t + 2]; }
      else { const v = vidx[i] * 3, l = Math.hypot(a.acc[v], a.acc[v + 1], a.acc[v + 2]) || 1; x = a.acc[v] / l; y = a.acc[v + 1] / l; z = a.acc[v + 2] / l; }
      d[i * 8 + 3] = x; d[i * 8 + 4] = y; d[i * 8 + 5] = z;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
  }

  /** the texture + uniforms of a material */
  private setMaterial(m: Material, color?: [number, number, number]) {
    const gl = this.gl, u = this.main.u;
    gl.uniform3fv(u.uBase, color ?? m.base);
    gl.uniform1f(u.uAlpha, m.alpha);
    gl.uniform1f(u.uMetal, color ? 0 : m.metallic);
    gl.uniform1f(u.uRough, color ? 0.6 : m.roughness);
    gl.uniform3fv(u.uEmit, color ? [0, 0, 0] : m.emissive);
    const t = !color && m.tex ? this.textures.get(m.tex) : undefined;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t ?? this.white);
    gl.uniform1i(u.uHasTex, t ? 1 : 0);
  }

  /** everything that casts into the current depth target, from the view-projection `vp` */
  private depthPass(vp: Mat4, items: Item[]) {
    const gl = this.gl, sc = this.scene!, { meta } = sc;
    gl.useProgram(this.depth.p);
    if (this.batch) {
      gl.uniformMatrix4fv(this.depth.u.uMVP, false, vp);
      gl.bindVertexArray(this.batch.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.batch.count);
    }
    const mvp = new Float32Array(16);
    for (const it of items) {
      if (this.batched.has(it.o)) continue;
      const g = this.meshes[it.mesh];
      mul(vp, it.model, mvp);
      gl.uniformMatrix4fv(this.depth.u.uMVP, false, mvp);
      gl.bindVertexArray(g.vao);
      for (const [mi, first, count] of g.mesh.ranges) {
        const mat = meta.materials[mi];
        if (mat.blend || mat.alpha < 0.5) continue;
        gl.drawArrays(gl.TRIANGLES, first, count);
      }
    }
  }

  private depthState(on: boolean) {
    const gl = this.gl;
    if (on) {
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.colorMask(false, false, false, false);
      gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 4);
    } else {
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true, true, true, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  /** draw one frame through a camera onto the canvas (its current pixel size, whose aspect should be the render's) */
  draw(o: DrawOptions): DrawInfo {
    const gl = this.gl;
    const look = lookOf(o.look);
    if (!look.outline || !this.scene) return this.drawFrame(o, look, null);
    // outline: the picture is drawn bigger into buffers, then the ink is found on it and the result averaged down onto the canvas
    const W = this.canvas.width, H = this.canvas.height;
    const big = Math.max(W, H) * 2 <= gl.getParameter(gl.MAX_TEXTURE_SIZE) && W * H <= 2.5e6;
    const ss = big ? 2 : 1;
    const off = this.offscreen(W * ss, H * ss);
    const info = this.drawFrame(o, look, off);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.useProgram(this.post.p);
    const u = this.post.u;
    [off.col, off.aux].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.uniform1i(u.uCol, 0); gl.uniform1i(u.uAux, 1);
    gl.uniform1i(u.uSS, ss);
    const line = Math.max(1.5, H / 450) * look.thickness; // the ink's width in canvas pixels
    gl.uniform1i(u.uO, Math.max(1, Math.round((line * ss) / 2)));
    gl.uniform3f(u.uInk, 0.07, 0.07, 0.08);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    return info;
  }

  /** the wire: every drawn edge of every mesh, over the picture where the surface is in view, in a colour that sets it off the surface */
  private drawWire(items: Item[], vp: Mat4, W: number, H: number, info: DrawInfo, look: Look) {
    const gl = this.gl, { meta } = this.scene!;
    gl.useProgram(this.wire.p);
    const u = this.wire.u;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2); // the lines lie on the surface: pull them toward the camera
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform1f(u.uLine, Math.max(1.2, Math.min(W, H) / 600));
    for (const it of items) {
      const g = this.meshes[it.mesh];
      this.edgesOf(g);
      gl.uniformMatrix4fv(u.uModel, false, it.model);
      gl.bindVertexArray(g.vao);
      for (const [mi, first, count] of g.mesh.ranges) {
        gl.uniform3fv(u.uColor, look.random ? this.randomColor(this.idOf(it.o, look.randomBy)) : meta.materials[mi].base);
        gl.drawArrays(gl.TRIANGLES, first, count);
        info.drawCalls++;
        info.triangles += count / 3;
      }
    }
    gl.disable(gl.BLEND); gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  /** one frame into the canvas, or (outline) into `off`, `ss` times the canvas' size */
  private drawFrame(o: DrawOptions, look: Look, off: Offscreen | null): DrawInfo {
    const gl = this.gl, sc = this.scene;
    const info: DrawInfo = { camera: null, lens: 0, drawCalls: 0, triangles: 0, lights: 0 };
    const W = off ? off.w : this.canvas.width, H = off ? off.h : this.canvas.height;
    const lit = look.light && look.shaded;
    const C0 = gl.COLOR_ATTACHMENT0, C1 = gl.COLOR_ATTACHMENT1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, off ? off.fbo : null);
    gl.viewport(0, 0, W, H);
    if (!sc) { gl.clearColor(0.05, 0.05, 0.06, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); return info; }
    const { meta } = sc;
    // only light looks like the scene's own colour management; the others show colours as they are
    const view = !lit || meta.scene.view === 'Standard' || meta.scene.view === 'Raw' ? 0 : meta.scene.view === 'AgX' ? 1 : 2;
    const exposure = lit ? meta.scene.exposure : 0;
    const camIndex = o.free ? null : activeCamera(meta, o.frame, o.camera);
    const cam = o.free ? freeCameraData(o.free) : camIndex === null ? null : cameraAt(sc, camIndex, o.frame);
    info.camera = camIndex;

    // world → background + ambient
    const wc = meta.world.color.map((c) => c * meta.world.strength) as [number, number, number];
    if (off) {
      gl.drawBuffers([C0, C1]);
      gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
      gl.drawBuffers([C0, gl.NONE]);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.bg.p);
    gl.uniform3fv(this.bg.u.uColor, wc);
    gl.uniform1i(this.bg.u.uView, view);
    gl.uniform1f(this.bg.u.uExposure, exposure);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!cam) return info;
    info.lens = cam.lens;
    if (off) gl.drawBuffers([C0, C1]);

    // lights
    const lights: { pos: number[]; col: number[]; dir: number[]; blend: number; sun: boolean; shadow: boolean; power: number }[] = [];
    meta.objects.forEach((ob, i) => {
      if (ob.kind !== 'light') return;
      const l = lightAt(sc, i, o.frame);
      if (!l) return;
      const w = l.world;
      const toward = norm3(w[8], w[9], w[10]); // the light faces its −Z
      const k = l.color.map((c) => c * l.energy);
      // a sun's strength is its irradiance (W/m²) on a surface facing it; the shader's diffuse term divides by π
      if (l.type === 'SUN') lights.push({ pos: [...toward, 0], col: k.map((c) => c), dir: [0, 0, 0, 0], blend: 0, sun: true, shadow: l.shadow, power: l.energy });
      else {
        const base = 1 / (4 * Math.PI); // W → W/sr, times π (our surfaces are lit by irradiance / π): P / (4π r²)
        const cos = l.type === 'SPOT' ? Math.cos(l.spot / 2) : 0;
        lights.push({ pos: [w[12], w[13], w[14], l.type === 'POINT' ? 1 : l.type === 'SPOT' ? 2 : 3], col: k.map((c) => c * base), dir: [-toward[0], -toward[1], -toward[2], cos], blend: l.blend, sun: false, shadow: false, power: l.energy });
      }
    });
    lights.sort((a, b) => b.power - a.power);
    lights.length = Math.min(lights.length, MAX_LIGHTS);
    info.lights = lights.length;

    // the scene's drawables at this frame (a deforming mesh gets its vertices for the frame first)
    const model = new Float32Array(16);
    const items: Item[] = [];
    const vInv = invert(cam.world) ?? mat4();
    const proj = projection(cam, aspectOf(meta.scene));
    const vp = mul(proj, vInv);
    meta.objects.forEach((ob, i) => {
      if (ob.kind !== 'mesh' || ob.mesh === undefined || !shownAt(sc, ob, o.frame)) return;
      worldMatrix(sc, ob, o.frame, model);
      const z = vInv[2] * model[12] + vInv[6] * model[13] + vInv[10] * model[14] + vInv[14];
      const g = this.meshes[ob.mesh];
      if (g.anim) this.updateAnim(g, o.frame);
      items.push({ o: i, mesh: ob.mesh, model: new Float32Array(model), depth: z });
    });

    // depth maps: the sun's, and the sky's from its directions
    const shadowsOn = lit && o.shadows !== false && !!this.bounds;
    const sunIdx = shadowsOn ? lights.findIndex((l) => l.sun && l.shadow) : -1;
    const frameKey = this.varies ? String(Math.round(o.frame)) : '0';
    if (sunIdx >= 0 && this.bounds) {
      const L = lights[sunIdx].pos;
      const key = `${frameKey}|${L.map((v) => v.toFixed(4)).join(',')}`;
      this.sunRange = lightView([L[0], L[1], L[2]], this.bounds, this.sunVP);
      if (key !== this.sunKey) {
        this.sunKey = key;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.sunFbo);
        gl.viewport(0, 0, this.sunSize, this.sunSize);
        this.depthState(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        this.depthPass(this.sunVP, items);
        this.depthState(false);
        gl.viewport(0, 0, W, H);
      }
    }
    if (shadowsOn && this.aoOn && this.bounds) {
      this.sky.forEach((s, k) => { this.aoRange[k] = lightView(s.d, this.bounds!, tmpVP); this.aoVP.set(tmpVP, k * 16); });
      if (frameKey !== this.aoKey) {
        this.aoKey = frameKey;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.aoFbo);
        gl.viewport(0, 0, this.aoSize, this.aoSize);
        this.depthState(true);
        for (let k = 0; k < this.aoK; k++) {
          gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.aoTex, 0, k);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          this.depthPass(this.aoVP.subarray(k * 16, k * 16 + 16), items);
        }
        this.depthState(false);
        gl.viewport(0, 0, W, H);
      }
    }

    // the picture
    gl.useProgram(this.main.p);
    const u = this.main.u;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform3f(u.uCam, cam.world[12], cam.world[13], cam.world[14]);
    gl.uniform3fv(u.uAmbient, wc);
    gl.uniform1f(u.uBounce, BOUNCE);
    gl.uniform1i(u.uView, view);
    gl.uniform1f(u.uExposure, exposure);
    gl.uniform1i(u.uShade, lit ? 0 : look.shaded ? 2 : 1);
    gl.uniform1i(u.uNL, lights.length);
    const pos = new Float32Array(MAX_LIGHTS * 4), col = new Float32Array(MAX_LIGHTS * 3), dir = new Float32Array(MAX_LIGHTS * 4), bl = new Float32Array(MAX_LIGHTS);
    lights.forEach((l, i) => { pos.set(l.pos, i * 4); col.set(l.col, i * 3); dir.set(l.dir, i * 4); bl[i] = l.blend; });
    gl.uniform4fv(u.uLPos, pos); gl.uniform3fv(u.uLCol, col); gl.uniform4fv(u.uLDir, dir); gl.uniform1fv(u.uLBlend, bl);
    gl.uniform1i(u.uShadowIdx, sunIdx);
    gl.uniformMatrix4fv(u.uLightVP, false, this.sunVP);
    gl.uniform1f(u.uLightRange, this.sunRange);
    gl.uniform1i(u.uAOOn, shadowsOn && this.aoOn ? 1 : 0);
    gl.uniformMatrix4fv(u.uAOVP, false, this.aoVP);
    const dirs = new Float32Array(this.aoK * 4);
    this.sky.forEach((s, k) => { dirs.set([...s.d, s.w], k * 4); });
    gl.uniform4fv(u.uAODir, dirs);
    gl.uniform1fv(u.uAORange, this.aoRange);
    gl.uniform1i(u.uTex, 0);
    gl.uniform1i(u.uShadow, 1);
    gl.uniform1i(u.uAO, 2);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.sunTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.aoTex);
    gl.activeTexture(gl.TEXTURE0);

    const nm = new Float32Array(9);
    const drawItem = (it: Item, blend: boolean) => {
      const g = this.meshes[it.mesh];
      const M = it.model;
      gl.uniformMatrix4fv(u.uModel, false, M);
      const id = this.idOf(it.o, look.outlineBy) + 1; // the outline pass tells objects (groups) apart by this: 16 bits, 0 is the background
      gl.uniform2f(u.uId, (id & 255) / 255, ((id >> 8) & 255) / 255);
      // normals: the inverse transpose of the upper 3 × 3 (non-uniform scales)
      const inv = invert(M);
      if (inv) { nm[0] = inv[0]; nm[1] = inv[4]; nm[2] = inv[8]; nm[3] = inv[1]; nm[4] = inv[5]; nm[5] = inv[9]; nm[6] = inv[2]; nm[7] = inv[6]; nm[8] = inv[10]; }
      gl.uniformMatrix3fv(u.uNormalMat, false, nm);
      gl.frontFace(det3(M) < 0 ? gl.CW : gl.CCW);
      gl.bindVertexArray(g.vao);
      for (const [mi, first, count] of g.mesh.ranges) {
        const mat = meta.materials[mi];
        if (!!mat.blend !== blend) continue;
        if (mat.double) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
        this.setMaterial(mat, look.random ? this.randomColor(this.idOf(it.o, look.randomBy)) : undefined);
        gl.drawArrays(gl.TRIANGLES, first, count);
        info.drawCalls++;
        info.triangles += count / 3;
      }
    };
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    for (const it of items) drawItem(it, false);
    // glass and other blended materials, far to near (they do not make lines: the outline buffers are left alone)
    if (off) gl.drawBuffers([C0, gl.NONE]);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const it of items.slice().sort((a, b) => a.depth - b.depth)) drawItem(it, true);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.frontFace(gl.CCW);
    if (look.wire) this.drawWire(items, vp, W, H, info, look); // (not into the outline's buffers: it is not an object's edge)
    gl.bindVertexArray(null);
    if (off) gl.drawBuffers([C0, C1]);
    return info;
  }
}

export type { Mat4 };
