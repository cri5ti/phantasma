// Script generators: a generator written as a JavaScript file. Two places, same format (like shader files):
//   mvgen/generators/…         the library every project has       id "js:@/<file>"
//   <project>/generators/…     the project's own                   id "js:generators/<file>"
// The editor polls the file (and the data files it reads) and redraws on save; syntax and runtime errors are drawn on the
// clip and listed in the inspector, and fail a final render.
//
// Header lines declare the inspector UI (same words as shader files):
//   // @name    Annotations
//   // @desc    one line, shown as the tooltip in the menus
//   // @blend   screen                       the blend mode of a new clip
//   // @context 2d | webgl                   webgl: `g.gl` is a WebGL2 context, composited under/over what `g.ctx` drew
//   // @font    Lora                         a font to load (a font param is loaded by itself)
//   // @data    notes data/annotations.json  → g.data.notes (parsed JSON); the clip's inspector can point it at another file
//   // @image   logo logo.png                → g.images.logo (HTMLImageElement | null); media picker in the inspector
//   // @param <key> <number|int|color|bool|select|text|font> <default> [min max [step]] [options=a,b,c] [group=Look] [label="…"] [hint="…"] [static]
//
// The body defines `function draw(g)`. It is called for every frame the clip is on screen and must be a pure function
// of its input (scrubbing and parallel renders draw frames out of order). `g`:
//   ctx, gl       2D context in stage units (W × H), already transformed by the clip; WebGL2 context (@context webgl)
//   W, H, px      stage size, device pixels per stage unit
//   p             the param values now (keyframes and audio modulation applied)
//   t, songT      seconds since the clip started / on the composition's clock; fps, frame
//   data, images  @data / @image by name
//   audio, beat, tempo, lyrics, seed, rng()   as for the built-in generators (rng is seeded the same every frame)
//   helpers       clamp lerp smooth(a,b,x) ease(name,x) window(t,a,b,fadeIn,fadeOut) rgba(color,alpha) wrap(text,maxWidth) once(key,fn)
import type { ParamDef, Values } from '../core/params';
import { ease, parseColor } from '../core/params';
import { BLEND_MODES, type BlendMode } from '../core/types';
import { bump, imageFor, preloadImages, assetUrl } from './assets';
import { headerParam, splitOpts, tokens } from './userShaders';
import { FONTS, SYSTEM_FONTS } from './shapes';
import { reportProblem } from '../render/problems';
import { hashString, mulberry32, type FrameCtx, type GenDef } from './types';

export const SCRIPT_PREFIX = 'js:';
/** file paths starting with this are in the library (mvgen/generators), the rest in the project */
export const SCRIPT_LIB = '@/';
export const isScriptLib = (file: string) => file.startsWith(SCRIPT_LIB);
export const isScriptId = (id: string | undefined): id is string => !!id && id.startsWith(SCRIPT_PREFIX);
export const scriptFile = (id: string) => id.slice(SCRIPT_PREFIX.length);

interface DataDecl { name: string; def: string }
interface ImageDecl { name: string; def: string; label?: string }

/** what a script's `draw` is called with */
export interface ScriptInput {
  ctx: CanvasRenderingContext2D;
  gl?: WebGL2RenderingContext;
  W: number;
  H: number;
  px: number;
  p: Values;
  t: number;
  songT: number;
  fps: number;
  frame: number;
  data: Record<string, any>;
  images: Record<string, HTMLImageElement | null>;
  audio: FrameCtx['audio'];
  beat: FrameCtx['beat'];
  tempo: FrameCtx['tempo'];
  lyrics: FrameCtx['lyrics'];
  seed: number;
  rng: () => number;
  [helper: string]: unknown;
}

type DrawFn = (g: ScriptInput) => void;

export interface Script {
  file: string;
  src: string;
  name: string;
  desc?: string;
  blend?: BlendMode;
  webgl: boolean;
  fonts: string[];
  datas: DataDecl[];
  images: ImageDecl[];
  params: ParamDef[];
  draw: DrawFn;
  def: GenDef;
}

interface DataEntry { text?: string; json?: unknown; error?: string; loading?: Promise<void> }

interface Slot {
  script?: Script;
  /** fetch / header / syntax error, before the script could be built */
  error?: string;
  /** the last file content applied (good or broken) */
  seen?: string;
  /** the last runtime error of `draw` */
  runError?: string;
  loading?: Promise<void>;
  /** the data files it reads, by URL */
  data: Map<string, DataEntry>;
  /** the memo of g.once(): cleared when the file or its data changes */
  memo: Map<string, unknown>;
  /** the canvas of an `@context webgl` script */
  gl?: { canvas: HTMLCanvasElement; ctx: WebGL2RenderingContext };
}

const slots = new Map<string, Slot>();
const slot = (file: string): Slot => {
  let s = slots.get(file);
  if (!s) slots.set(file, (s = { data: new Map(), memo: new Map() }));
  return s;
};

// ---- parsing ------------------------------------------------------------------------------------------------------

const TYPES = 'number | int | color | bool | select | text | font';

function parse(file: string, src: string): Omit<Script, 'draw' | 'def'> {
  const params: ParamDef[] = [];
  const datas: DataDecl[] = [], images: ImageDecl[] = [], fonts: string[] = [];
  const problems: string[] = [];
  let name = file.split('/').pop()!.replace(/\.[^.]+$/, ''), desc: string | undefined, blend: BlendMode | undefined, webgl = false;
  src.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*\/\/ ?@(name|desc|blend|context|font|data|image|param)\b(.*)$/); // `// @x …` only — indented `//   @x` is prose
    if (!m) return;
    const [tag, rest] = [m[1], m[2].trim()];
    const at = `line ${i + 1}: `;
    if (tag === 'name') { name = rest; return; }
    if (tag === 'desc') { desc = rest; return; }
    if (tag === 'font') { if (rest) fonts.push(rest); return; }
    if (tag === 'blend') {
      if ((BLEND_MODES as string[]).includes(rest.split(/\s/)[0])) blend = rest.split(/\s/)[0] as BlendMode;
      else problems.push(`${at}unknown blend mode "${rest}"`);
      return;
    }
    if (tag === 'context') {
      if (rest === 'webgl' || rest === 'webgl2') webgl = true;
      else if (rest !== '2d') problems.push(`${at}@context is 2d or webgl`);
      return;
    }
    const [pos, opts] = splitOpts(tokens(rest));
    if (tag === 'data') {
      if (pos.length < 1) return problems.push(`${at}@data needs a name and a default file`);
      datas.push({ name: pos[0], def: pos[1] ?? '' });
      return;
    }
    if (tag === 'image') {
      if (pos.length < 1) return problems.push(`${at}@image needs a name`);
      images.push({ name: pos[0], def: pos[1] ?? '', label: opts.label });
      return;
    }
    const [key, type, dflt] = pos;
    if (key && (type === 'text' || type === 'font')) {
      const base = { key, label: opts.label, group: opts.group ?? 'Script', hint: opts.hint, static: true };
      if (type === 'text') params.push({ ...base, type: 'text', default: dflt ?? '' });
      else {
        const d = dflt ?? 'Inter';
        params.push({ ...base, type: 'select', default: d, options: [...new Set([d, ...(opts.options ?? '').split(',').filter(Boolean), ...FONTS])] });
      }
      return;
    }
    const d = headerParam(pos, opts, 'Script', i + 1);
    if (typeof d === 'string') problems.push(d.replace(/\(number \| int \| color \| bool \| select\)/, `(${TYPES})`));
    else params.push(d);
  });
  if (problems.length) throw new Error(problems.join('\n'));
  const files: ParamDef[] = [
    ...datas.map((d): ParamDef => ({ key: `data_${d.name}`, label: `${d.name} (file)`, type: 'text', default: d.def, static: true, group: 'Data', hint: 'a JSON file of the project, read again when it changes' })),
    ...images.map((d): ParamDef => ({ key: `img_${d.name}`, label: d.label ?? d.name, type: 'text', default: d.def, static: true, media: 'image', group: 'Images' })),
  ];
  return { file, src, name, desc, blend, webgl, fonts, datas, images, params: [...files, ...params] };
}

/** a function body (with `function draw(g)`) → draw. Line numbers of errors are the file's own. */
function compile(file: string, src: string): DrawFn {
  const body = src.replace(/^(\s*)export\s+(default\s+)?/gm, '$1');
  // (the wrapper adds two lines before the body; the pragma shares the first)
  const make = new Function(`"use strict";${body}\n;return typeof draw === 'function' ? draw : null;\n//# sourceURL=phantasma-js/${file.replace(/^@\//, 'library/')}`);
  const fn = make();
  if (typeof fn !== 'function') throw new Error('the file must define function draw(g) { … }');
  return fn as DrawFn;
}

/** "at line 12" for an error thrown by the script (its stack names the file) */
function where(e: unknown, file: string): string {
  const stack = String((e as Error)?.stack ?? '');
  const m = stack.split('\n').find((l) => l.includes(`phantasma-js/${file.replace(/^@\//, 'library/')}`))?.match(/:(\d+):(\d+)\)?\s*$/);
  return m ? ` (line ${Math.max(1, +m[1] - 2)})` : '';
}

// ---- helpers handed to scripts --------------------------------------------------------------------------------------

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / ((b - a) || 1e-9)); return k * k * (3 - 2 * k); };
/** 0 → 1 over [a, a+fadeIn], 1 → 0 over the last fadeOut seconds before b; 0 outside [a, b] */
const window_ = (t: number, a: number, b: number, fadeIn = 0, fadeOut = 0) =>
  t < a || t > b ? 0 : Math.min(fadeIn > 0 ? smooth(a, a + fadeIn, t) : 1, fadeOut > 0 ? 1 - smooth(b - fadeOut, b, t) : 1);

function wrapText(ctx: CanvasRenderingContext2D) {
  return (text: string, maxWidth: number): string[] => {
    const out: string[] = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > maxWidth) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  };
}

const colorCache = new Map<string, string>();
/** a CSS colour (hex / rgb() / named) with the alpha multiplied in */
function rgba(color: string, a = 1): string {
  const k = `${color}|${a}`;
  let c = colorCache.get(k);
  if (!c) {
    const [r, g, b, al] = parseColor(color);
    colorCache.set(k, (c = `rgba(${r},${g},${b},${+(al * a).toFixed(4)})`));
  }
  return c;
}

// ---- running ------------------------------------------------------------------------------------------------------

function errorText(ctx: CanvasRenderingContext2D, f: FrameCtx, title: string, msg: string) {
  ctx.save();
  ctx.fillStyle = 'rgba(40,0,0,0.85)';
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = '#ff7070';
  ctx.font = `${Math.round(f.H / 40)}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  [title, ...msg.split('\n')].slice(0, 30).forEach((l, i) => ctx.fillText(l.slice(0, 140), f.W * 0.03, f.H * 0.04 + i * (f.H / 32)));
  ctx.restore();
}

const dataUrl = (path: string) => assetUrl(path);

const dataCache = new Map<string, DataEntry>();
function fetchedData(url: string, force = false): DataEntry {
  let e = dataCache.get(url);
  if (e && !force) return e;
  e ??= {};
  dataCache.set(url, e);
  e.loading = fetch(url, { cache: 'no-store' })
    .then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      if (text === e!.text && !e!.error) return;
      e!.text = text;
      e!.error = undefined;
      try { e!.json = JSON.parse(text); } catch (x: any) { e!.json = undefined; e!.error = `not valid JSON: ${x?.message ?? x}`; }
      for (const s of slots.values()) s.memo.clear();
      bump();
    })
    .catch((x) => {
      const msg = `could not read ${url.split('?')[0]}: ${x?.message ?? x}`;
      if (e!.error === msg) return;
      e!.error = msg;
      e!.json = undefined;
      e!.text = undefined;
      bump();
    });
  return e;
}

/** the data a script reads for this clip: the parsed file per name; a string = the problem; null = still loading */
function dataOf(s: Script, p: Values): { data: Record<string, unknown> } | { error: string } | null {
  const data: Record<string, unknown> = {};
  for (const d of s.datas) {
    const path = String(p[`data_${d.name}`] ?? d.def).trim();
    if (!path) return { error: `pick a JSON file for "${d.name}" in the inspector` };
    const e = fetchedData(dataUrl(path));
    if (e.error) return { error: `${d.name}: ${e.error}` };
    if (e.json === undefined) return null;
    data[d.name] = e.json;
  }
  return { data };
}

function glFor(sl: Slot, w: number, h: number) {
  if (!sl.gl) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: true, preserveDrawingBuffer: false });
    if (!ctx) throw new Error('WebGL2 is not available');
    sl.gl = { canvas, ctx };
  }
  const { canvas, ctx } = sl.gl;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.viewport(0, 0, w, h);
  ctx.disable(ctx.SCISSOR_TEST);
  ctx.clearColor(0, 0, 0, 0);
  ctx.clear(ctx.COLOR_BUFFER_BIT | ctx.DEPTH_BUFFER_BIT);
  return sl.gl;
}

function build(file: string, src: string): Script {
  const parsed = parse(file, src);
  const draw = compile(file, src);
  const sl = slot(file);
  const s: Script = {
    ...parsed, draw,
    def: {
      id: SCRIPT_PREFIX + file,
      name: parsed.name,
      category: 'script',
      blend: parsed.blend,
      params: parsed.params,
      draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
        const loaded = dataOf(s, p);
        if (loaded && 'error' in loaded) return errorText(ctx, f, `script ${file}:`, loaded.error);
        if (!loaded) return; // the data is on its way: the clip redraws when it lands
        const images: Record<string, HTMLImageElement | null> = {};
        for (const d of s.images) {
          const ref = String(p[`img_${d.name}`] ?? d.def);
          images[d.name] = ref ? imageFor(ref) : null;
        }
        const m = ctx.getTransform();
        const px = Math.hypot(m.a, m.b);
        const g: ScriptInput = {
          ctx, W: f.W, H: f.H, px, p, t: f.layerT, songT: f.t, fps: f.fps, frame: Math.round(f.layerT * f.fps),
          data: loaded.data, images, audio: f.audio, beat: f.beat, tempo: f.tempo, lyrics: f.lyrics, seed: f.seed, rng: mulberry32(f.seed),
          clamp, lerp: (a: number, b: number, x: number) => a + (b - a) * x, smooth, ease: (name: string, x: number) => ease(name as never, clamp(x)),
          window: window_, rgba, wrap: wrapText(ctx), once: <T,>(key: string, fn: () => T): T => {
            if (!sl.memo.has(key)) sl.memo.set(key, fn());
            return sl.memo.get(key) as T;
          },
        };
        try {
          if (s.webgl) {
            const w = Math.max(2, Math.round(f.W * px)), h = Math.max(2, Math.round(f.H * Math.hypot(m.c, m.d)));
            const glr = glFor(sl, w, h);
            g.gl = glr.ctx;
            g.glCanvas = glr.canvas;
            g.w = w;
            g.h = h;
            s.draw(g);
            ctx.drawImage(glr.canvas, 0, 0, f.W, f.H);
          } else s.draw(g);
          sl.runError = undefined;
        } catch (e: any) {
          const msg = `${e?.message ?? e}${where(e, file)}`;
          sl.runError = msg;
          errorText(ctx, f, `script ${file}:`, msg);
          reportProblem(`script ${file}`, new Error(msg)); // (an export collects these and stops)
        }
      },
    },
  };
  return s;
}

// ---- loading ------------------------------------------------------------------------------------------------------

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

async function fetchText(file: string): Promise<string> {
  const url = isScriptLib(file) ? `_lib/generators/${encodePath(file.slice(SCRIPT_LIB.length))}` : assetUrl(file);
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
  return r.text();
}

function apply(sl: Slot, file: string, src: string) {
  sl.seen = src;
  try {
    sl.script = build(file, src);
    sl.error = undefined;
    sl.memo.clear();
    sl.runError = undefined;
  } catch (e: any) {
    sl.error = String(e?.message ?? e);
  }
  placeholders.delete(file);
  bump();
}

/** Load (or reload) a script file; errors are kept on the slot. */
export function loadScript(file: string, force = false): Promise<void> {
  const sl = slot(file);
  if (sl.loading && !force) return sl.loading;
  sl.loading = fetchText(file)
    .then((src) => { if (sl.seen !== src || force) apply(sl, file, src); })
    .catch((e) => { sl.error = String(e?.message ?? e); bump(); });
  return sl.loading;
}

const placeholders = new Map<string, GenDef>();

/** GenDef for a script id: the built script, or a stand-in (loading / error) that triggers the load. */
export function scriptGen(id: string): GenDef {
  const file = scriptFile(id);
  const sl = slot(file);
  if (sl.script && !sl.error) return sl.script.def;
  if (!sl.loading) void loadScript(file);
  let ph = placeholders.get(file);
  if (!ph) {
    ph = {
      id, name: sl.script?.name ?? file.split('/').pop()!, category: 'script', params: sl.script?.params ?? [],
      draw: (ctx, _p, f) => { const err = slots.get(file)?.error; if (err) errorText(ctx, f, `script ${file}:`, err); },
    };
    placeholders.set(file, ph);
  }
  return ph;
}

/** problems with a script (fetch, header, syntax, its data, the last run) or undefined */
export const scriptError = (id: string) => { const s = slots.get(scriptFile(id)); return s?.error ?? s?.runError; };
export const scriptInfo = (id: string) => slots.get(scriptFile(id))?.script;
/** the file's data entries, for the inspector's status line */
export function scriptDataError(id: string, p: Values): string | undefined {
  const s = scriptInfo(id);
  if (!s) return undefined;
  const r = dataOf(s, p);
  return r && 'error' in r ? r.error : undefined;
}

/** every loaded script that built */
export const loadedScripts = (): Script[] => [...slots.values()].flatMap((s) => (s.script && !s.error ? [s.script] : [])).sort((a, b) => a.name.localeCompare(b.name));

/** changes when any loaded script, or a data file it reads, does (a rendered frame's cache key) */
export const scriptStamp = () => [...slots].map(([f, s]) => (s.script ? `${f}:${hashString(s.script.src).toString(36)}` : '')).join('|')
  + '|' + [...dataCache.values()].map((e) => (e.text ? hashString(e.text).toString(36) : '')).join('|');

export interface ScriptFiles { files: string[]; library: string[] }

/** editor: what script files there are */
export async function listScriptFiles(): Promise<ScriptFiles> {
  const j = await (await fetch('api/generators')).json();
  return { files: j.files ?? [], library: (j.library ?? []).map((f: string) => SCRIPT_LIB + f) };
}

/** editor start: load every script, so their names and params are known (the menus, saved clips, agents) */
export async function loadScriptLibrary() {
  const { library, files } = await listScriptFiles();
  await Promise.all([...library, ...files].map((f) => loadScript(f)));
}

/**
 * Load the scripts, data files, pictures and fonts a set of (gen, params) pairs need. Returns the problems found and
 * the fonts to load.
 */
export async function preloadScripts(uses: { gen?: string; params: Record<string, unknown> }[]): Promise<{ problems: string[]; fonts: string[] }> {
  const mine = uses.filter((u) => isScriptId(u.gen));
  const files = [...new Set(mine.map((u) => scriptFile(u.gen!)))];
  await Promise.all(files.map((f) => loadScript(f)));
  const problems: string[] = [], refs = new Set<string>(), fonts = new Set<string>(), reads: { file: string; name: string; entry: DataEntry }[] = [];
  for (const f of files) {
    const e = slots.get(f)?.error;
    if (e) problems.push(`${f}: ${e}`);
  }
  for (const u of mine) {
    const s = scriptInfo(u.gen!);
    if (!s || scriptError(u.gen!)) continue;
    scriptFontParams(u.gen, u.params).forEach((x) => fonts.add(x));
    for (const d of s.datas) {
      const path = String(u.params[`data_${d.name}`] ?? d.def).trim();
      if (path) reads.push({ file: scriptFile(u.gen!), name: d.name, entry: fetchedData(dataUrl(path)) });
    }
    for (const d of s.images) refs.add(String(u.params[`img_${d.name}`] ?? d.def));
  }
  await Promise.all(reads.map((r) => r.entry.loading));
  for (const r of reads) if (r.entry.error) problems.push(`${r.file}: ${r.name}: ${r.entry.error}`);
  await preloadImages([...refs].filter(Boolean));
  return { problems: [...new Set(problems)], fonts: [...fonts].filter((x) => !SYSTEM_FONTS.has(x)) };
}

let watching = false;
/** Editor only: poll loaded script files and their data and redraw when they change on disk. */
export function watchScripts(ms = 700) {
  if (watching) return;
  watching = true;
  setInterval(() => {
    for (const [file, sl] of slots) {
      if (!sl.script && !sl.error) continue;
      fetchText(file)
        .then((src) => { if (src !== sl.seen) apply(sl, file, src); })
        .catch(() => undefined);
    }
    for (const [url] of dataCache) fetchedData(url, true);
  }, ms);
}

/** the fonts a project's script clips ask for besides their declared ones (engine.ts loads them) */
export function scriptFontParams(gen: string | undefined, params: Record<string, unknown>): string[] {
  const s = isScriptId(gen) ? scriptInfo(gen) : undefined;
  if (!s) return [];
  return [...s.fonts, ...s.params.filter((d) => d.type === 'select' && d.key.toLowerCase().includes('font')).map((d) => String(params[d.key] ?? d.default))];
}

/** the params of a script clip that decide what has to be loaded (its data files, pictures and fonts): a change loads again */
export const scriptParamKey = (params: Record<string, unknown>) =>
  Object.entries(params).filter(([k, v]) => typeof v === 'string' && /^(data_|img_)|font/i.test(k));
