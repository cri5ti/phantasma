// HTML animation generators ("html:<file>"): a page of the project (html/<name>.html) or the library (mvgen/html/, `@/<name>.html`) that
// uses html/mv.js, shown through a rectangle of it. The renderer cannot draw a page itself: the server's Chrome takes the picture
// (server/htmlCapture.ts) of the rectangle at the second the clip is at, at the pixel density the output needs, so a close-up is the
// page drawn larger, not a picture enlarged. Frames arrive as needs of the frame (render/frame.ts collectNeeds → engine.ts), are held
// here by content key for the draw, and `draw` puts the one of this moment onto the stage.
//
// Framing is in the page's own pixels (the size it declares): `x y w h` pick the rectangle, `fit` how it sits in the stage when its
// shape is not the stage's. A rectangle of w only takes its height from the stage's shape; no w and h: the whole page.
import type { ParamDef, Values } from '../core/params';
import { loadStarted } from '../core/loading';
import { reportProblem } from '../render/problems';
import { getSetting } from '../editor/settingsStore';
import { bumpLoaded } from './assets';
import type { FrameCtx, GenDef } from './types';

export const HTML_PREFIX = 'html:';
/** file paths starting with this are in the library (mvgen/html), the rest in the project */
export const HTML_LIB = '@/';
export const isHtmlId = (id: string | undefined): id is string => !!id && id.startsWith(HTML_PREFIX);
export const htmlFileOf = (id: string) => id.slice(HTML_PREFIX.length);
export const isHtmlLib = (file: string) => file.startsWith(HTML_LIB);

/** what the page says it is (server/htmlCapture.ts HtmlInfo) */
/** a control the page declares with mv.param */
export interface PageParam { key: string; type: 'number' | 'text' | 'bool' | 'color' | 'select'; default: string | number | boolean; min?: number; max?: number; step?: number; label?: string; group?: string; hint?: string; options?: string[]; static?: boolean }
export interface HtmlInfo { width: number; height: number; fps: number; duration: number; inferred: boolean; title: string; v: string; params: PageParam[]; errors: string[] }
/** the clip's param key of a page's control */
export const pageKey = (key: string) => `p_${key}`;

interface Slot { file: string; info?: HtmlInfo; error?: string; p: Promise<void> }
const slots = new Map<string, Slot>();

async function fetchInfo(file: string): Promise<HtmlInfo> {
  const r = await fetch(`api/html/info?file=${encodeURIComponent(file)}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as HtmlInfo;
}

/** read what a page declares (once; `again` reads it anew; `quiet`: a look for changes, not a load the load bar shows) */
export function loadHtml(file: string, again = false, quiet = false): Promise<void> {
  let s = slots.get(file);
  if (s && !again) return s.p;
  s ??= { file, p: Promise.resolve() };
  slots.set(file, s);
  const end = quiet ? () => {} : loadStarted('HTML animations');
  s.p = fetchInfo(file)
    .then((info) => { if (s!.info?.v !== info.v || s!.error) { s!.info = info; s!.error = undefined; bumpLoaded(); } })
    .catch((e: any) => { const m = String(e?.message ?? e); if (s!.error !== m) { s!.error = m; s!.info = undefined; bumpLoaded(); } })
    .finally(end);
  return s.p;
}

export const htmlInfo = (id: string | undefined): HtmlInfo | undefined => (isHtmlId(id) ? slots.get(htmlFileOf(id))?.info : undefined);
export const htmlError = (id: string | undefined): string | undefined => (isHtmlId(id) ? slots.get(htmlFileOf(id))?.error : undefined);
/** changes when a page does: cached frames drawn from it are stale */
export const htmlStamp = () => [...slots].map(([f, s]) => `${f}:${s.info?.v ?? ''}`).join('|');

/** a render loads what every html clip says about its page first; what is wrong with a file comes back */
export async function preloadHtml(uses: { gen?: string }[]): Promise<string[]> {
  const files = [...new Set(uses.filter((u) => isHtmlId(u.gen)).map((u) => htmlFileOf(u.gen!)))];
  await Promise.all(files.map((f) => loadHtml(f)));
  return files.flatMap((f) => { const s = slots.get(f); return s?.info ? [] : [`${f}: ${s?.error ?? 'not loaded'}`]; });
}

let watching = false;
/** editor: read the pages' declarations again now and then (an edit of the file is a new version) */
export function watchHtml(ms = 1500) {
  if (watching) return;
  watching = true;
  let looking = false; // (one look at a time: a slow answer must not pile them up)
  setInterval(() => {
    if (looking) return;
    looking = true;
    void Promise.all([...slots.keys()].map((f) => loadHtml(f, true, true))).finally(() => { looking = false; });
  }, ms);
}

export interface HtmlFiles { files: string[]; library: string[] }
let known: string[] = [];
/** editor: what animations there are (the library's with their `@/`) */
export async function listHtmlFiles(): Promise<HtmlFiles> {
  const j = await (await fetch('api/html/list')).json();
  const l = { files: j.files ?? [], library: (j.library ?? []).map((f: string) => HTML_LIB + f) };
  known = [...l.library, ...l.files];
  return l;
}
/** the generators of the animations the last listing found (for agents and menus; a page is read when a clip uses it) */
export const knownHtmlGens = (): GenDef[] => known.map((f) => htmlGen(HTML_PREFIX + f));

// ---- the picture of a moment ---------------------------------------------------------------------------------------------

/** the most pictures kept decoded (they are big: 8 MB at 1920×1080, 4× that at twice the density) */
const KEEP = 12;
const bitmaps = new Map<string, Promise<ImageBitmap | null>>();
const errors = new Map<string, string>();

/** the decoded picture at a url (null: it could not be taken, `htmlFrameError` says why) */
export function htmlBitmap(url: string): Promise<ImageBitmap | null> {
  let p = bitmaps.get(url);
  if (p) { bitmaps.delete(url); bitmaps.set(url, p); return p; }
  p = fetch(url)
    .then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      return createImageBitmap(await r.blob(), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
    })
    .catch((e: any) => { errors.set(url, String(e?.message ?? e)); bitmaps.delete(url); return null; });
  bitmaps.set(url, p);
  // (an old one is dropped, not closed: a frame being drawn may still hold it)
  while (bitmaps.size > KEEP) bitmaps.delete(bitmaps.keys().next().value!);
  return p;
}
export const htmlFrameError = (url: string) => errors.get(url);

/** the pictures of the frame being drawn, by content key (the engine sets them before it draws) */
let current = new Map<string, ImageBitmap>();
export const setHtmlFrames = (m: Map<string, ImageBitmap>) => { current = m; };

// ---- what a clip asks of its page ----------------------------------------------------------------------------------------

export interface HtmlRequest {
  /** what the picture is of, not how finely: draw finds it by this */
  key: string;
  /** where the server has it (a rectangle, the second and the density in it) */
  url: string;
  /** where the picture goes on the stage (stage units) */
  dest: { x: number; y: number; w: number; h: number };
}

const abs = (u: string) => (typeof location !== 'undefined' ? new URL(u, location.href).href : u);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The picture a clip shows at layer time `layerT`, from its evaluated params: the page's second, the rectangle, where it lands on the
 * stage and (from `genScale`, the output pixels per stage unit) the density that makes each output pixel a page pixel. Null until
 * the page's declaration has loaded.
 */
export function htmlRequest(id: string, p: Values, layerT: number, W: number, H: number, genScale: number): HtmlRequest | null {
  const file = htmlFileOf(id);
  const info = slots.get(file)?.info;
  if (!info) return null;
  const PW = info.width, PH = info.height, D = Math.max(1 / info.fps, info.duration);
  let t = (Number(p.offset) || 0) + layerT * (p.speed === undefined ? 1 : Number(p.speed));
  // (past its end a page holds its last moment by itself; only a loop needs the length)
  t = p.loop ? ((t % D) + D) % D : Math.max(0, t);
  // the rectangle of the page
  const w0 = Number(p.cropW) > 0 ? Number(p.cropW) : 0, h0 = Number(p.cropH) > 0 ? Number(p.cropH) : 0;
  const cw = w0 || PW;
  const ch = h0 || (w0 ? (cw * H) / W : PH);
  const cx = Number(p.cropX) || 0, cy = Number(p.cropY) || 0;
  // where it sits on the stage
  const fit = String(p.fit ?? 'contain');
  let sx = W / cw, sy = H / ch;
  if (fit === 'contain') sx = sy = Math.min(sx, sy);
  else if (fit === 'cover') sx = sy = Math.max(sx, sy);
  const ox = (W - cw * sx) / 2, oy = (H - ch * sy) / 2;
  // the part of it that is on the page
  const x0 = Math.max(cx, 0), y0 = Math.max(cy, 0), x1 = Math.min(cx + cw, PW), y1 = Math.min(cy + ch, PH);
  if (!(x1 - x0 > 0.01 && y1 - y0 > 0.01)) return null;
  const dest = { x: ox + (x0 - cx) * sx, y: oy + (y0 - cy) * sy, w: (x1 - x0) * sx, h: (y1 - y0) * sy };
  // the density: output pixels per page pixel, unless the clip says (and never more than the server takes: Settings → Machine → Performance)
  let dpr = Number(p.dpr) > 0 ? Number(p.dpr) : Math.max(sx, sy) * genScale;
  dpr = Math.max(0.1, Math.min(dpr, getSetting('perf.maxSide') / Math.max(x1 - x0, y1 - y0)));
  const rect = `x=${r3(x0)}&y=${r3(y0)}&w=${r3(x1 - x0)}&h=${r3(y1 - y0)}`;
  const tt = Math.round(t * 10000) / 10000;
  // the page's own controls, as the clip has them now
  const pv = info.params.map((d) => { const v = p[pageKey(d.key)]; return `&p.${encodeURIComponent(d.key)}=${encodeURIComponent(String(typeof v === 'number' ? Math.round(v * 10000) / 10000 : v ?? d.default))}`; }).join('');
  const base = `file=${encodeURIComponent(file)}&t=${tt}&${rect}&v=${info.v}${pv}`;
  return { key: `${base}`, url: abs(`api/html/frame?${base}&dpr=${Math.round(dpr * 1000) / 1000}`), dest };
}

// ---- the generator -------------------------------------------------------------------------------------------------------

const PARAMS: ParamDef[] = [
  { key: 'cropX', label: 'X (page px)', type: 'number', default: 0, min: -20000, max: 20000, step: 1, group: 'Framing', hint: 'the left of the rectangle of the page that is shown. Drag a rectangle in the animation’s own player (frame tool) to read these four' },
  { key: 'cropY', label: 'Y (page px)', type: 'number', default: 0, min: -20000, max: 20000, step: 1, group: 'Framing', hint: 'the top of the rectangle' },
  { key: 'cropW', label: 'Width (page px)', type: 'number', default: 0, min: 0, max: 20000, step: 1, group: 'Framing', hint: '0: the whole page. A smaller rectangle is a close-up, drawn at a higher density rather than enlarged' },
  { key: 'cropH', label: 'Height (page px)', type: 'number', default: 0, min: 0, max: 20000, step: 1, group: 'Framing', hint: '0: from the width and the shape of the stage (with no width either: the whole page)' },
  { key: 'fit', type: 'select', default: 'contain', options: ['contain', 'cover', 'stretch'], static: true, group: 'Framing', hint: 'the rectangle in the stage when their shapes differ: all of it, filling the stage, or distorted to fill' },
  { key: 'dpr', label: 'Density', type: 'number', default: 0, min: 0, max: 16, step: 0.05, static: true, group: 'Framing', hint: '0: the output’s own (each output pixel is a page pixel, whatever the rectangle). Higher renders the page finer than the output, then reduces it' },
  { key: 'offset', label: 'Start at (s)', type: 'number', default: 0, min: 0, max: 36000, step: 0.01, group: 'Time', hint: 'the second of the animation shown when the clip starts' },
  { key: 'speed', type: 'number', default: 1, min: 0, max: 20, step: 0.01, static: true, group: 'Time', hint: 'the animation’s seconds per second of the clip (0 holds one moment)' },
  { key: 'loop', type: 'bool', default: false, static: true, group: 'Time', hint: 'start over when the animation ends (else it holds its last moment)' },
];

const note = (ctx: CanvasRenderingContext2D, f: FrameCtx, text: string, bad: boolean) => {
  ctx.fillStyle = '#12141a';
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = bad ? '#ff8a8a' : '#8a91a3';
  ctx.font = `${Math.round(f.H / 26)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  text.split('\n').slice(0, 6).forEach((l, i, a) => ctx.fillText(l.slice(0, 90), f.W / 2, f.H / 2 + (i - (a.length - 1) / 2) * f.H / 22));
};

const pageDefs = new WeakMap<HtmlInfo, ParamDef[]>();
/** the controls a page declares, as inspector parameters (numbers keyframe unless the page says static) */
function pageParams(info: HtmlInfo | undefined): ParamDef[] | undefined {
  if (!info?.params?.length) return undefined;
  let l = pageDefs.get(info);
  if (!l) {
    l = [...PARAMS, ...info.params.map((d): ParamDef => ({
      key: pageKey(d.key), label: d.label ?? d.key, type: d.type, default: d.default, min: d.min, max: d.max, step: d.step, options: d.options,
      group: d.group ?? 'Animation', hint: d.hint, static: d.type === 'number' || d.type === 'color' ? !!d.static : true,
    }))];
    pageDefs.set(info, l);
  }
  return l;
}

const defs = new Map<string, GenDef>();
/** the generator of one html file: its params, and a draw that shows the picture of the moment */
export function htmlGen(id: string): GenDef {
  let g = defs.get(id);
  if (g) return g;
  const file = htmlFileOf(id);
  g = {
    id,
    // (the name follows the page's title once it is known)
    get name() { return slots.get(file)?.info?.title || file.split('/').pop()!.replace(/\.html?$/i, ''); },
    category: 'script',
    // (the page's own controls follow its framing and time ones, once the page has been read)
    get params() { return pageParams(slots.get(file)?.info) ?? PARAMS; },
    draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
      const s = slots.get(file);
      if (!s) void loadHtml(file);
      if (s?.error) { reportProblem(`${file}: ${s.error}`); return note(ctx, f, `${file}\n${s.error}`, true); }
      const req = htmlRequest(id, p, f.layerT, f.W, f.H, 1);
      if (!req) return s?.info ? undefined : note(ctx, f, 'loading the animation…', false);
      const bmp = current.get(req.key);
      if (!bmp) return; // (not arrived: the frame draws without it, or a render stops before getting here)
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, req.dest.x, req.dest.y, req.dest.w, req.dest.h);
      ctx.restore();
    },
  } as GenDef;
  defs.set(id, g);
  return g;
}

