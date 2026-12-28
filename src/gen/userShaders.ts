// Shader files: GLSL fragment shaders used as generator clips, as effects on any clip's picture, or as transitions between
// two clips. Two places, same format:
//   mvgen/shaders/…          the library every project has        id "shader:@/<folder>/<file>"
//   <project>/shaders/…      the project's own                    id "shader:shaders/<…>/<file>"
// The sub-folder says what a file is: effects/ · generators/ · transitions/. Files elsewhere go by `@kind`, or by what
// the code reads (from() → transition, src() → effect, neither → generator).
//
// Header lines declare the inspector UI; the matching uniforms are injected (don't declare them):
//   // @name  Night window
//   // @desc  one line, shown as the tooltip in the menus
//   // @kind  effect | generator | transition      (only needed outside the sub-folders; "effect generator" = both)
//   // @blend screen                              the blend mode of a new generator clip
//   // @travel                                    adds speed / drive / driveAmount params; uTravel runs on them
//   // @mipmaps                                   the input pictures get mipmaps (textureLod blurs)
//   // @param <key> <number|int|color|bool|select> <default> [min max [step]] [options=a,b,c] [group=Look] [label="…"] [hint="…"] [static] [integrate]
//        integrate: for a rate (a speed). u_<key>Phase is its keys added up over time: use it where `uTime * u_<key>` would jump
//        → uniform float u_<key>   (color → vec4 u_<key>, bool → 0/1, select → the option's index)
//   // @tex   <name> <media id or path> [wrap=clamp|repeat|mirror] [optional=yes] [label="…"]
//        → uniform sampler2D t_<name>; uniform vec2 t_<name>_size;   (inspector: media picker, param "tex_<name>")
//        optional=yes: the shader runs without a picture picked; t_<name>_size is then (0, 0) — test it before sampling
// Effects read the clip's picture: src(uv) (straight alpha; transparent when used as a generator).
// Transitions read both clips: from(uv), to(uv) — colours multiplied by alpha, so mix() just works — and uProgress 0…1.
// uRes is the picture's size and uPx its pixels per stage pixel (write sizes as `12.0 * uPx` so proxies look alike).
// Also available: everything in shaders.ts HEADER (uRes, uTime, uTravel, uBeat, uPulse, uBar, uBass/uMid/uHigh/uRms/
// uOnset, spec(), hash(), noise(), fbm()), plus uLayerT, uFps, uBpm, uBeatPhase, uBarPhase and the helpers below.
// vUv / gl_FragCoord have their origin bottom-left; textures are uploaded so uv (0,0) is the image's bottom-left too.
//
// The editor polls loaded files and recompiles on save; errors are drawn on a generator clip / shown on the effect or
// transition (and fail a final render).
import type { ScalarName } from '../core/audio';
import type { ParamDef, Values } from '../core/params';
import { BLEND_MODES, type BlendMode } from '../core/types';
import { bump, imageFor, preloadImages, resolveRef, assetUrl } from './assets';
import { getGL, setParamUniforms, setStdUniforms, type Wrap } from './shaders';
import { hashString, type FrameCtx, type GenDef } from './types';

export const SHADER_PREFIX = 'shader:';
/** file paths starting with this are in the library (mvgen/shaders), the rest in the project */
export const LIB = '@/';
export const isLibFile = (file: string) => file.startsWith(LIB);

/** generator ids that are library files now */
const MOVED: Record<string, string> = {
  tunnel: '@/generators/tunnel.frag', nebula: '@/generators/nebula.frag', synthgrid: '@/generators/synth-grid.frag', spectrumRings: '@/generators/spectrum-rings.frag',
};
/** ("scene:" ids are the same thing under their earlier name: the path says which file) */
export const isShaderId = (id: string | undefined): id is string => !!id && (/^(shader|scene):/.test(id) || Object.prototype.hasOwnProperty.call(MOVED, id));
export const shaderFile = (id: string) => MOVED[id] ?? id.slice(id.indexOf(':') + 1);
/** the short id a library generator also answers to */
export const shortId = (file: string) => Object.keys(MOVED).find((k) => MOVED[k] === file);

const INPUT_HEADER = `
uniform sampler2D uSrc;
vec4 src(vec2 uv){ return texture(uSrc, uv); }
`;
const TRANSITION_HEADER = `
uniform sampler2D uFrom, uTo; uniform float uProgress;
vec4 from(vec2 uv){ return texture(uFrom, uv); }
vec4 to(vec2 uv){ return texture(uTo, uv); }
`;
const FILE_HEADER = `
uniform float uLayerT, uFps, uBpm, uBeatPhase, uBarPhase, uPx;
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 screenB(vec3 a, vec3 b){ return 1.0 - (1.0 - a) * (1.0 - b); }
/** screen uv → texture uv so a texture of size ts covers the frame (like object-fit: cover) */
vec2 coverUV(vec2 uv, vec2 ts){ float sa = uRes.x / uRes.y, ta = ts.x / ts.y;
  vec2 s = sa > ta ? vec2(1.0, ta / sa) : vec2(sa / ta, 1.0); return (uv - 0.5) * s + 0.5; }
`;

interface TexDecl {
  name: string;
  def: string;
  wrap: Wrap;
  optional: boolean;
  label?: string;
}

export interface UserShader {
  file: string;
  src: string;
  name: string;
  /** usable as an effect / as a generator clip / as a transition */
  effect: boolean;
  generator: boolean;
  transition: boolean;
  desc?: string;
  travel: boolean;
  mipmaps: boolean;
  blend?: BlendMode;
  /** the params that become uniforms */
  uniforms: ParamDef[];
  params: ParamDef[];
  textures: TexDecl[];
  frag: string;
  progId: string;
  error?: string;
  def: GenDef;
}

interface Slot {
  shader?: UserShader;
  /** fetch / parse error before a shader could be built */
  error?: string;
  loading?: Promise<void>;
}

const slots = new Map<string, Slot>();

/** tokenise `a b=c "quoted words" d="x y"` */
export function tokens(s: string): string[] {
  return [...s.matchAll(/(\w+=)?"([^"]*)"|\S+/g)].map((m) => (m[2] !== undefined ? (m[1] ?? '') + m[2] : m[0]));
}

/** `key=value` words of a header line → [the others, the options] */
export function splitOpts(tk: string[]): [string[], Record<string, string>] {
  const opts: Record<string, string> = {};
  const pos: string[] = [];
  for (const t of tk) {
    const kv = t.match(/^(\w+)=(.*)$/);
    if (kv) opts[kv[1]] = kv[2];
    else pos.push(t);
  }
  return [pos, opts];
}

/** the words of a `// @param <key> <type> <default> [min max [step]] [options=a,b,c] [group=…] …` line → its ParamDef, or the problem as text */
export function headerParam(pos: string[], opts: Record<string, string>, group: string, line: number): ParamDef | string {
  const [key, type, dflt, min, max, step] = pos;
  if (!key || !type) return `line ${line}: @param needs <key> <type> <default>`;
  const base = { key, label: opts.label, group: opts.group ?? group, hint: opts.hint, static: pos.includes('static') || 'static' in opts,
    ...(pos.includes('integrate') ? { integrate: true, noMod: true } : {}) };
  if (type === 'number' || type === 'float' || type === 'int') {
    return {
      ...base, type: 'number', default: Number(dflt ?? 0),
      min: min !== undefined ? Number(min) : undefined, max: max !== undefined ? Number(max) : undefined,
      step: step !== undefined ? Number(step) : type === 'int' ? 1 : 0.01,
    };
  }
  if (type === 'color') return { ...base, type: 'color', default: dflt ?? '#ffffff' };
  if (type === 'bool') return { ...base, type: 'bool', default: dflt === 'true' || dflt === '1' };
  if (type === 'select') {
    const options = (opts.options ?? '').split(',').filter(Boolean);
    if (!options.length) return `line ${line}: select needs options=a,b,c`;
    return { ...base, type: 'select', default: options.includes(dflt) ? dflt : options[0], options };
  }
  return `line ${line}: unknown @param type "${type}" (number | int | color | bool | select)`;
}

const KINDS = ['effect', 'generator', 'transition'] as const;
export type ShaderKind = (typeof KINDS)[number];

/** what the sub-folder a file sits in says it is */
export const folderKind = (file: string): ShaderKind | undefined => KINDS.find((k) => file.split('/').slice(0, -1).includes(`${k}s`));

const travelParams: ParamDef[] = [
  { key: 'speed', type: 'number', default: 1, min: -5, max: 5, step: 0.01, group: 'Motion' },
  { key: 'drive', label: 'Speed source', type: 'select', default: 'rms', options: ['none', 'rms', 'bass', 'mid', 'high', 'onset'], group: 'Motion', static: true },
  { key: 'driveAmount', label: 'Drive amount', type: 'number', default: 2, min: 0, max: 20, step: 0.1, group: 'Motion' },
];

type Parsed = Omit<UserShader, 'def' | 'error'>;

function parse(file: string, src: string): Parsed {
  const params: ParamDef[] = [];
  const textures: TexDecl[] = [];
  let name = file.split('/').pop()!.replace(/\.[^.]+$/, '');
  const problems: string[] = [];
  let kind = '', desc: string | undefined, blend: BlendMode | undefined, travel = false, mipmaps = false;
  src.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*\/\/ ?@(name|desc|kind|blend|travel|mipmaps|param|tex)\b(.*)$/); // `// @x …` only — indented `//   @x` is prose
    if (!m) return;
    const [tag, rest] = [m[1], m[2].trim()];
    if (tag === 'travel') { travel = true; return; }
    if (tag === 'mipmaps') { mipmaps = true; return; }
    if (tag === 'desc') { desc = rest; return; }
    if (tag === 'blend') {
      if ((BLEND_MODES as string[]).includes(rest.split(/\s/)[0])) blend = rest.split(/\s/)[0] as BlendMode;
      else problems.push(`line ${i + 1}: unknown blend mode "${rest}"`);
      return;
    }
    if (tag === 'kind') {
      kind = rest.split('//')[0];
      if (!/\b(effect|generator|transition)\b/.test(kind)) problems.push(`line ${i + 1}: @kind is effect, generator or transition`);
      return;
    }
    if (tag === 'name') {
      name = rest;
      return;
    }
    const tk = tokens(rest);
    const [pos, opts] = splitOpts(tk);
    if (tag === 'tex') {
      if (pos.length < 1) return problems.push(`line ${i + 1}: @tex needs a name`);
      const wrap = (opts.wrap ?? 'clamp') as Wrap;
      textures.push({ name: pos[0], def: pos[1] ?? '', wrap: ['clamp', 'repeat', 'mirror'].includes(wrap) ? wrap : 'clamp', optional: /^(yes|true|1)$/i.test(opts.optional ?? ''), label: opts.label });
      return;
    }
    const d = headerParam(pos, opts, 'Shader', i + 1);
    if (typeof d === 'string') problems.push(d);
    else params.push(d);
  });
  if (problems.length) throw new Error(problems.join('\n'));

  const code = src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  const folder = folderKind(file);
  if (!kind) kind = folder ?? (/\b(uFrom|uTo|from\s*\(|to\s*\()/.test(code) ? 'transition' : /\buSrc\b|\bsrc\s*\(/.test(code) ? 'effect' : 'generator');
  const transition = /\btransition\b/.test(kind);

  const decls = [
    ...params.map((d) => (d.type === 'color' ? `uniform vec4 u_${d.key};` : `uniform float u_${d.key};`)),
    ...params.filter((d) => d.integrate).map((d) => `uniform float u_${d.key}Phase;`),
    ...textures.map((t) => `uniform sampler2D t_${t.name}; uniform vec2 t_${t.name}_size;`),
  ].join('\n');
  // a transition writes premultiplied colour like it reads it: the file's main() runs inside one that undoes that
  const wrapIn = transition ? '\n#define main userMain' : '';
  const wrapOut = transition ? '\n#undef main\nvoid main(){ userMain(); outColor.rgb = clamp(outColor.rgb / max(outColor.a, 1e-4), 0.0, 1.0); }' : '';
  // #line resets numbering so GLSL errors point at the file's own lines
  const pre = FILE_HEADER + (transition ? TRANSITION_HEADER : INPUT_HEADER) + decls + wrapIn + '\n#line 1\n';
  const texParams: ParamDef[] = textures.map((t) => ({
    key: `tex_${t.name}`, label: t.label ?? t.name, type: 'text', default: t.def, static: true, media: 'image', group: 'Textures',
  }));
  return {
    file, src, name, textures, desc, blend, travel, mipmaps, transition,
    effect: !transition && /\beffect\b/.test(kind),
    generator: !transition && /\bgenerator\b/.test(kind),
    params: [...texParams, ...(travel ? travelParams : []), ...params],
    uniforms: params,
    frag: pre + src + wrapOut,
    progId: `${SHADER_PREFIX}${file}#${hashString(src).toString(36)}`,
  };
}

function errorText(ctx: CanvasRenderingContext2D, f: FrameCtx, title: string, msg: string) {
  ctx.save();
  ctx.fillStyle = 'rgba(40,0,0,0.85)';
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = '#ff7070';
  ctx.font = `${Math.round(f.H / 40)}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = 'top';
  const lines = [title, ...msg.split('\n')].slice(0, 30);
  lines.forEach((l, i) => ctx.fillText(l.slice(0, 140), f.W * 0.03, f.H * 0.04 + i * (f.H / 32)));
  ctx.restore();
}

/** the picture an effect shader reads */
export interface ShaderInput {
  img: TexImageSource;
  w: number;
  h: number;
  /** its pixels per stage pixel */
  px: number;
}

interface Inputs {
  /** effect: the clip's picture */
  src?: ShaderInput;
  /** transition: both clips' pictures, stage-sized */
  pair?: { from: TexImageSource; to: TexImageSource; progress: number };
}

/**
 * Run the shader at w × h. Returns the shared GL canvas, or null while a texture is loading / missing (`problem` says
 * which).
 */
function run(s: Parsed, p: Values, f: FrameCtx, w: number, h: number, io: Inputs, problem?: (msg: string) => void): HTMLCanvasElement | null {
  const imgs: (HTMLImageElement | null)[] = [];
  for (const t of s.textures) {
    const ref = String(p[`tex_${t.name}`] ?? t.def);
    if (!ref && t.optional) { imgs.push(null); continue; }
    const img = imageFor(ref);
    if (!img) {
      if (!resolveRef(ref)) problem?.(ref ? `texture "${t.name}": no media "${ref}"` : `pick an image for texture "${t.name}" in the inspector`);
      return null; // still loading — the layer redraws when it lands
    }
    imgs.push(img);
  }
  let travel = f.t;
  if (s.travel) {
    const drive = p.drive as ScalarName | 'none';
    travel = p.speed * (f.t + (f.audio && drive !== 'none' ? p.driveAmount * f.audio.integral(drive, f.t) : 0));
  }
  const glr = getGL();
  return glr.render(s.progId, s.frag, w, h, (u, gl) => {
    setStdUniforms(u, gl, f, w, h, travel);
    setParamUniforms(u, gl, s.uniforms, p);
    for (const d of s.uniforms) if (d.integrate) gl.uniform1f(u(`u_${d.key}Phase`), Number(p[`${d.key}Phase`] ?? Number(p[d.key]) * f.t) || 0);
    for (const d of s.uniforms) if (d.type === 'select') gl.uniform1f(u(`u_${d.key}`), Math.max(0, d.options!.indexOf(String(p[d.key]))));
    const sec = f.tempo.sectionAt(f.t);
    gl.uniform1f(u('uLayerT'), f.layerT);
    gl.uniform1f(u('uFps'), f.fps);
    gl.uniform1f(u('uBpm'), sec?.bpm ?? 120);
    gl.uniform1f(u('uBeatPhase'), f.beat.beat - Math.floor(f.beat.beat));
    gl.uniform1f(u('uBarPhase'), Math.min(1, f.beat.sinceBar / (((60 / (sec?.bpm ?? 120)) * (sec?.beatsPerBar ?? 4)) || 1)));
    gl.uniform1f(u('uPx'), io.src ? io.src.px : w / f.W);
    s.textures.forEach((t, i) => {
      const img = imgs[i];
      if (img) glr.bindTexture(i, img, t.wrap);
      else glr.bindEmpty(i);
      gl.uniform1i(u(`t_${t.name}`), i);
      gl.uniform2f(u(`t_${t.name}_size`), img?.naturalWidth ?? 0, img?.naturalHeight ?? 0);
    });
    const unit = s.textures.length;
    if (io.pair) {
      glr.upload(unit, 'tr:from', io.pair.from, { premultiply: true, mip: s.mipmaps });
      glr.upload(unit + 1, 'tr:to', io.pair.to, { premultiply: true, mip: s.mipmaps });
      gl.uniform1i(u('uFrom'), unit);
      gl.uniform1i(u('uTo'), unit + 1);
      gl.uniform1f(u('uProgress'), io.pair.progress);
    } else {
      if (io.src) glr.upload(unit, 'fx:input', io.src.img, { mip: s.mipmaps });
      else glr.bindEmpty(unit);
      gl.uniform1i(u('uSrc'), unit);
    }
  });
}

/** the shader applied to a picture, drawn into `out` (sized like it); false = not ready or broken: keep the input */
export function applyShader(s: UserShader, p: Values, f: FrameCtx, input: ShaderInput, out: CanvasRenderingContext2D): boolean {
  if (s.error || s.transition) return false;
  const canvas = run(s, p, f, input.w, input.h, { src: input });
  if (canvas) out.drawImage(canvas, 0, 0, input.w, input.h);
  return !!canvas;
}

/** a transition shader between two stage-sized pictures, drawn into `out`; false = not ready or broken */
export function applyTransition(s: UserShader, p: Values, f: FrameCtx, from: TexImageSource, to: TexImageSource, progress: number, w: number, h: number, out: CanvasRenderingContext2D): boolean {
  if (s.error || !s.transition) return false;
  const canvas = run(s, p, f, w, h, { pair: { from, to, progress } });
  if (!canvas) return false;
  out.clearRect(0, 0, w, h);
  out.drawImage(canvas, 0, 0, w, h);
  return true;
}

function build(file: string, src: string): UserShader {
  const s = parse(file, src) as UserShader;
  const gl = getGL();
  gl.forget(`${SHADER_PREFIX}${file}#`);
  try {
    gl.program(s.progId, s.frag);
  } catch (e: any) {
    s.error = String(e?.message ?? e).replace(/^shader [^:]+: /, '');
  }
  s.def = {
    id: SHADER_PREFIX + file,
    name: s.name,
    category: isLibFile(file) ? 'shader' : 'file',
    blend: s.blend,
    params: s.params,
    draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
      if (s.error) return errorText(ctx, f, `shader ${file}:`, s.error);
      if (s.transition) return errorText(ctx, f, `shader ${file}:`, 'a transition: pick it on a cut between two clips');
      const m = ctx.getTransform();
      const w = Math.max(2, Math.round(f.W * Math.hypot(m.a, m.b)));
      const h = Math.max(2, Math.round(f.H * Math.hypot(m.c, m.d)));
      const canvas = run(s, p, f, w, h, {}, (msg) => errorText(ctx, f, `shader ${file}:`, msg));
      if (canvas) ctx.drawImage(canvas, 0, 0, f.W, f.H);
    },
  };
  return s;
}

/** library sources handed to a render (it has no server to ask) */
let provided: Record<string, string> | null = null;
export function provideLibrary(sources: Record<string, string> | undefined) {
  if (!sources || sources === provided) return;
  provided = sources;
  for (const [file, s] of slots) if (isLibFile(file) && s.shader?.src !== sources[file.slice(LIB.length)]) slots.delete(file);
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

async function fetchText(file: string): Promise<string> {
  let url: string;
  if (isLibFile(file)) {
    const path = file.slice(LIB.length);
    if (provided) {
      if (provided[path] === undefined) throw new Error(`no shaders/${path} in the library`);
      return provided[path];
    }
    url = `_lib/shaders/${encodePath(path)}`;
  } else url = assetUrl(file);
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
  return r.text();
}

function slot(file: string): Slot {
  let s = slots.get(file);
  if (s) return s;
  slots.set(file, (s = {}));
  // a render has the library's sources at hand: ready on first use
  const src = isLibFile(file) ? provided?.[file.slice(LIB.length)] : undefined;
  if (src !== undefined) {
    try { s.shader = build(file, src); } catch (e: any) { s.error = String(e?.message ?? e); }
    s.loading = Promise.resolve();
  }
  return s;
}

/** Load (or reload) a shader file; resolves when it's parsed + compiled (errors are kept on the shader / slot). */
export function loadShader(file: string, force = false): Promise<void> {
  const s = slot(file);
  if (s.loading && !force) return s.loading;
  s.loading = fetchText(file)
    .then((src) => {
      if (s.shader && s.shader.src === src && !force) return;
      try {
        s.shader = build(file, src);
        s.error = undefined;
      } catch (e: any) {
        s.error = String(e?.message ?? e);
      }
      placeholders.delete(file);
      bump();
    })
    .catch((e) => {
      s.error = String(e?.message ?? e);
      bump();
    });
  return s.loading;
}

const placeholders = new Map<string, GenDef>();

/** the loaded shader behind an id (also when it has errors); asking starts the load */
export function shaderInfo(id: string): UserShader | undefined {
  const file = shaderFile(id);
  const s = slot(file);
  if (!s.loading) loadShader(file);
  return s.error ? undefined : s.shader;
}

/** GenDef for a shader id: the compiled shader, or a stand-in (loading / error). */
export function shaderGen(id: string): GenDef {
  const file = shaderFile(id);
  const ready = shaderInfo(id);
  if (ready) return ready.def;
  let ph = placeholders.get(file);
  if (!ph) {
    ph = {
      id, name: slots.get(file)?.shader?.name ?? file.split('/').pop()!, category: isLibFile(file) ? 'shader' : 'file', params: slots.get(file)?.shader?.params ?? [],
      draw: (ctx, _p, f) => {
        const err = slots.get(file)?.error;
        if (err) errorText(ctx, f, `shader ${file}:`, err);
      },
    };
    placeholders.set(file, ph);
  }
  return ph;
}

/** problems with a shader (fetch, header, GLSL) or undefined */
export function shaderError(id: string): string | undefined {
  const s = slots.get(shaderFile(id));
  return s?.error ?? s?.shader?.error;
}

/** what the loaded version of a shader looks like (its name and params), even while the file on disk is broken */
export const shaderLast = (id: string) => slots.get(shaderFile(id))?.shader;

/** every loaded library shader */
export const libraryShaders = (): UserShader[] => [...slots].flatMap(([file, s]) => (isLibFile(file) && s.shader && !s.error ? [s.shader] : [])).sort((a, b) => a.name.localeCompare(b.name));

export interface ShaderFiles {
  /** project-relative paths */
  files: string[];
  /** library files as their LIB paths */
  library: string[];
}

/** editor: what shader files there are */
export async function listShaderFiles(): Promise<ShaderFiles> {
  const j = await (await fetch('api/shaders')).json();
  return { files: j.files ?? [], library: (j.library ?? []).map((f: string) => LIB + f) };
}

/** editor start: load the library, so its generators and transitions are there from the first frame */
export async function loadLibrary() {
  const { library } = await listShaderFiles();
  await Promise.all(library.map((f) => loadShader(f)));
}

/** changes when any loaded shader's code does */
export const shaderStamp = () => [...slots.values()].map((s) => s.shader?.progId ?? '').join('|');

/** Load the shaders + textures a set of (gen / effect type, params) pairs need. Returns the problems found. */
export async function preloadShaders(uses: { gen?: string; params: Record<string, unknown> }[]): Promise<string[]> {
  const files = [...new Set(uses.filter((u) => isShaderId(u.gen)).map((u) => shaderFile(u.gen!)))];
  await Promise.all(files.map((f) => loadShader(f)));
  const refs = new Set<string>();
  const problems: string[] = [];
  for (const u of uses) {
    if (!isShaderId(u.gen)) continue;
    const id = u.gen;
    const err = shaderError(id);
    if (err) {
      problems.push(`${shaderFile(id)}: ${err}`);
      continue;
    }
    for (const t of shaderLast(id)!.textures) {
      const raw = u.params[`tex_${t.name}`];
      refs.add(typeof raw === 'string' ? raw : t.def);
    }
  }
  await preloadImages(refs);
  return problems;
}

let watching = false;
/** Editor only: poll loaded shader files and recompile when they change on disk. */
export function watchShaders(ms = 700) {
  if (watching) return;
  watching = true;
  setInterval(() => {
    for (const [file, s] of slots) {
      if (!s.shader && !s.error) continue;
      fetchText(file)
        .then((src) => {
          if (src === s.shader?.src) {
            // the file is back as it was (after a fetch or header error)
            if (s.error) { s.error = undefined; bump(); }
            return;
          }
          try {
            s.shader = build(file, src);
            s.error = undefined;
          } catch (e: any) {
            const msg = String(e?.message ?? e);
            if (s.error === msg) return;
            s.error = msg;
          }
          placeholders.delete(file);
          bump();
        })
        .catch(() => undefined);
    }
  }, ms);
}
