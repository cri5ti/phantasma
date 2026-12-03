// Picture analysis for morphs, cached on disk under _phantasma/analysis/ and loaded here on demand:
//   faces/<key>.json            face landmarks of one picture (analyze/faces.py) — optional face tools of a morph
//   flow/<keyA>--<keyB>.*       optical flow between two pictures (analyze/pairflow.py) — pixels follow it inside the
//                               morph mesh, and new points get suggested spots from it; + a confidence grid (does the
//                               flow come back A → B → A?). With a tag (<rig>.<layer>): one layer's flow, on its mattes
//   depth/<key>.png             relative depth of a picture (analyze/maps.py, near = bright) — layer order suggestions
//   parse/<key>.png             face parsing of a picture (analyze/maps.py; label per pixel in red) — the face preset
// Analysis is per picture (flow: per pair), so a picture used by several morphs is analysed once. Loads are async and
// announced through the asset bus (bump → onAssets), like images.
import type { KeyFile } from './keyedPicture';
import { loadStarted } from '../core/loading';
import { assetUrl, bump, bumpLoaded } from './assets';

/** a picture's analysis file name (mirrors asset_key in analyze/faces.py + pairflow.py) */
export const assetKey = (src: string) => src.replace(/\//g, '__').replace(/[^A-Za-z0-9._-]/g, '_');

// ---- face landmarks ------------------------------------------------------------------------------------------------

export interface FaceInfo {
  w: number;
  h: number;
  /** landmarks, x,y interleaved (source px) */
  lm: Float32Array;
  z: Float32Array;
  /** how visible each landmark is 0..1 (the far side of a turned head is hidden) */
  vis: Float32Array;
  n: number;
  regions: Record<string, number[]>;
  edges: Record<string, [number, number][]>;
}
/** ok · analysed, but no face in it · not analysed yet · still loading */
export type FaceStatus = 'ok' | 'noface' | 'missing' | 'loading';

const faces = new Map<string, { st: FaceStatus; f?: FaceInfo }>();

function loadFace(src: string) {
  faces.set(src, { st: 'loading' });
  const end = loadStarted('face landmarks');
  void fetch(assetUrl(`_phantasma/analysis/faces/${assetKey(src)}.json`), { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j) { faces.set(src, { st: 'missing' }); return; }
      if (!j.face || !Array.isArray(j.lm)) { faces.set(src, { st: 'noface' }); return; }
      const lm = Float32Array.from((j.lm as number[][]).flat());
      faces.set(src, {
        st: 'ok',
        f: { w: j.w, h: j.h, lm, z: Float32Array.from(j.z ?? []), vis: Float32Array.from(j.vis ?? []), n: lm.length / 2, regions: j.regions ?? {}, edges: j.edges ?? {} },
      });
    })
    .catch(() => faces.set(src, { st: 'missing' }))
    .finally(() => { end(); bumpLoaded(); });
}

export function faceStatus(src: string): FaceStatus {
  const e = faces.get(src);
  if (!e) { loadFace(src); return 'loading'; }
  return e.st;
}
/** the face of a picture, once analysed and loaded (null otherwise) */
export function faceOf(src: string): FaceInfo | null {
  return faceStatus(src) === 'ok' ? faces.get(src)!.f! : null;
}

// ---- optical flow between two pictures -----------------------------------------------------------------------------

/** the flow out of one picture: per grid vertex the vector to where that spot lands in the other picture (its px) */
export interface FlowGrid { w: number; h: number; gw: number; gh: number; unit: number; data: Int16Array; conf: Uint8Array | null }
/** both directions: [0] = out of the first picture asked for, [1] = out of the second */
export type PairFlow = [FlowGrid, FlowGrid];

/** f: the two grids; guide: the hash of the placed points it was computed with (null = unguided); keys: per picture the
 * green screen key matte it used */
const flows = new Map<string, { st: 'ok' | 'missing' | 'loading'; f?: [FlowGrid, FlowGrid]; guide?: string | null; engine?: FlowEngine; keys?: Record<string, string> }>();
/** what computes a flow: UFM (dense matching of two photos) or RAFT (video optical flow) */
export type FlowEngine = 'ufm' | 'raft';
const flowKey = (a: string, b: string, tag?: string) => { const ka = assetKey(a), kb = assetKey(b); return (ka < kb ? `${ka}--${kb}` : `${kb}--${ka}`) + (tag ? `.${tag}` : ''); };

function loadFlow(k: string) {
  flows.set(k, { st: 'loading' });
  const end = loadStarted('optical flow');
  void (async () => {
    try {
      const r = await fetch(assetUrl(`_phantasma/analysis/flow/${k}.json`), { cache: 'no-store' });
      if (!r.ok) { flows.set(k, { st: 'missing' }); return; }
      const j = await r.json();
      const buf = await (await fetch(assetUrl(`_phantasma/analysis/flow/${k}.bin`), { cache: 'no-store' })).arrayBuffer();
      const na = j.a.gw * j.a.gh * 2, nb = j.b.gw * j.b.gh * 2;
      const all = new Int16Array(buf, 0, na + nb);
      // after the vectors (when present): the confidence per grid vertex, A's then B's (0..255)
      const cf = j.conf ? new Uint8Array(buf, (na + nb) * 2) : null;
      const g = (m: any, off: number, n: number, coff: number): FlowGrid =>
        ({ w: m.w, h: m.h, gw: m.gw, gh: m.gh, unit: j.unit ?? 16, data: all.subarray(off, off + n), conf: cf ? cf.subarray(coff, coff + n / 2) : null });
      const keys = Object.fromEntries([j.a, j.b].flatMap((m: any, i: number) => (typeof j.keys?.[i] === 'string' && j.keys[i] ? [[m.src, j.keys[i]]] : [])));
      flows.set(k, { st: 'ok', f: [g(j.a, 0, na, 0), g(j.b, na, nb, na / 2)], guide: typeof j.guide === 'string' ? j.guide : null, engine: j.engine === 'ufm' ? 'ufm' : 'raft', keys });
    } catch { flows.set(k, { st: 'missing' }); } finally { end(); bumpLoaded(); }
  })();
}

/** the flow between two pictures (null = none computed yet, or still loading); a picture with itself has none */
export function flowOf(a: string, b: string, tag?: string): PairFlow | null {
  if (a === b) return null;
  const k = flowKey(a, b, tag);
  const e = flows.get(k);
  if (!e) { loadFlow(k); return null; }
  if (e.st !== 'ok') return null;
  // stored in key order: flip when asked the other way round
  return assetKey(a) <= assetKey(b) ? e.f! : [e.f![1], e.f![0]];
}
export const flowStatus = (a: string, b: string, tag?: string): 'ok' | 'missing' | 'loading' => {
  if (a === b) return 'missing';
  flowOf(a, b, tag);
  return flows.get(flowKey(a, b, tag))?.st ?? 'loading';
};
/** the hash of the points a computed flow was guided by (null = unguided; undefined = none computed / loading) */
export const flowGuideHash = (a: string, b: string, tag?: string): string | null | undefined => {
  const e = flows.get(flowKey(a, b, tag));
  return e?.st === 'ok' ? e.guide ?? null : undefined;
};
/** per picture the id of the key matte a computed flow used (a picture without one is missing; undefined = none computed
 * / loading) */
export const flowKeyIds = (a: string, b: string, tag?: string): Record<string, string> | undefined => {
  const e = flows.get(flowKey(a, b, tag));
  return e?.st === 'ok' ? e.keys ?? {} : undefined;
};
/** the engine a computed flow came from (undefined = none computed / loading) */
export const flowEngineOf = (a: string, b: string, tag?: string): FlowEngine | undefined => {
  const e = flows.get(flowKey(a, b, tag));
  return e?.st === 'ok' ? e.engine : undefined;
};
/** how much to trust the flow at (x, y): 0..1 (1 without a confidence grid) */
export function confAt(G: FlowGrid | null | undefined, x: number, y: number): number {
  if (!G?.conf) return 1;
  const gx = Math.min(G.gw - 1.001, Math.max(0, (x / G.w) * (G.gw - 1))), gy = Math.min(G.gh - 1.001, Math.max(0, (y / G.h) * (G.gh - 1)));
  const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0, i = y0 * G.gw + x0, c = G.conf;
  return ((c[i] * (1 - fx) + c[i + 1] * fx) * (1 - fy) + (c[i + G.gw] * (1 - fx) + c[i + G.gw + 1] * fx) * fy) / 255;
}

/** where spot (x, y) of a picture lands in the other one, minus (x, y) — out of grid `G`; [0, 0] without flow */
export function flowAt(G: FlowGrid | null | undefined, x: number, y: number): [number, number] {
  if (!G) return [0, 0];
  const u = 1 / G.unit;
  const gx = Math.min(G.gw - 1.001, Math.max(0, (x / G.w) * (G.gw - 1))), gy = Math.min(G.gh - 1.001, Math.max(0, (y / G.h) * (G.gh - 1)));
  const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
  const at = (i: number, c: number) => G.data[i * 2 + c] * u;
  const i00 = y0 * G.gw + x0;
  const lerp = (c: number) => (at(i00, c) * (1 - fx) + at(i00 + 1, c) * fx) * (1 - fy) + (at(i00 + G.gw, c) * (1 - fx) + at(i00 + G.gw + 1, c) * fx) * fy;
  return [lerp(0), lerp(1)];
}

/** awaitable: the flows of these pairs loaded (or known missing) — render preloader */
export async function preloadFlows(pairs: ([string, string] | [string, string, string])[]) {
  const want = pairs.filter(([a, b]) => a !== b).map(([a, b, t]) => flowKey(a, b, t));
  for (const k of want) if (!flows.has(k)) loadFlow(k);
  while (want.some((k) => flows.get(k)?.st === 'loading')) await new Promise((r) => setTimeout(r, 30));
}

// ---- per-picture maps: depth, face parsing ------------------------------------------------------------------------

export interface PicMap { w: number; h: number; /** one value per pixel (depth: near = 255; parse: the label) */ v: Uint8Array }
const maps = new Map<string, { st: 'ok' | 'missing' | 'loading'; m?: PicMap }>();
function loadMap(kind: 'depth' | 'parse', src: string) {
  const k = `${kind}/${assetKey(src)}`;
  maps.set(k, { st: 'loading' });
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, v = new Uint8Array(c.width * c.height);
    for (let i = 0; i < v.length; i++) v[i] = d[i * 4];
    maps.set(k, { st: 'ok', m: { w: c.width, h: c.height, v } });
    bump();
  };
  img.onerror = () => { maps.set(k, { st: 'missing' }); bump(); };
  img.src = `${assetUrl(`_phantasma/analysis/${k}.png`)}?t=${Date.now()}`;
}
/** a picture's depth / face-parse map, once computed and loaded (null otherwise) */
export function mapOf(kind: 'depth' | 'parse', src: string): PicMap | null {
  const e = maps.get(`${kind}/${assetKey(src)}`);
  if (!e) { loadMap(kind, src); return null; }
  return e.m ?? null;
}
export const mapStatus = (kind: 'depth' | 'parse', src: string) => { mapOf(kind, src); return maps.get(`${kind}/${assetKey(src)}`)?.st ?? 'loading'; };
/** face-parse labels (analyze/maps.py: CelebAMask-HQ classes) */
export const PARSE = { skin: 1, nose: 2, glasses: 3, leye: 4, reye: 5, lbrow: 6, rbrow: 7, lear: 8, rear: 9, mouth: 10, ulip: 11, llip: 12, hair: 13, hat: 14, earring: 15, necklace: 16, neck: 17, cloth: 18 } as const;

// ---- the analysis job (server: /api/morph/analyze) -----------------------------------------------------------------

/** a layer's own flow: on the pictures' mattes of layer `layer` of mesh `rig` */
export interface LayerFlowReq { a: string; b: string; rig: string; layer: string }
/**
 * Points placed by hand in both pictures + triangles over them: the flow is computed on top of their warp (big motions
 * from the points, detail from the flow). tag = the layer flow it guides (none: the pair's flow).
 */
export interface FlowGuide { a: string; b: string; tag?: string; pa: number[]; pb: number[]; tris: number[]; n: number; hash: string }
export interface AnalysisJob {
  running: boolean; log: string[]; code: number | null; faces: string[]; flows: [string, string][];
  layerFlows?: LayerFlowReq[]; depth?: string[]; parse?: string[];
}
export interface AnalysisReady { face: boolean; faceVenv: boolean; flow: boolean; seg: boolean; ufm: boolean }

let job: AnalysisJob | null = null;
let ready: AnalysisReady | null = null;
let polling = 0;

/** what the server can analyse (fetched once) */
export function analysisReady(): AnalysisReady | null {
  if (!ready) {
    ready = { face: false, faceVenv: false, flow: false, seg: false, ufm: false };
    fetch('/api/morph/ready').then((r) => r.json()).then((j) => { ready = j; bump(); }).catch(() => {});
  }
  return ready;
}
export const analysisJob = () => job;

/** after a run: drop the cached results of what it analysed, so they load again */
function forget(j: AnalysisJob) {
  for (const s of j.faces) faces.delete(s);
  for (const [a, b] of j.flows) flows.delete(flowKey(a, b));
  for (const f of j.layerFlows ?? []) flows.delete(flowKey(f.a, f.b, `${f.rig}.${f.layer}`));
  for (const s of j.depth ?? []) maps.delete(`depth/${assetKey(s)}`);
  for (const s of j.parse ?? []) maps.delete(`parse/${assetKey(s)}`);
}

function poll() {
  if (polling) return;
  polling = window.setInterval(async () => {
    try {
      const j: AnalysisJob = await (await fetch('/api/morph/analyze')).json();
      job = j;
      if (!j.running) { clearInterval(polling); polling = 0; forget(j); }
    } catch { /* server restarting */ }
    bump();
  }, 700);
}

/** analyse faces / depth / face parts of these pictures and / or the flow of these pairs (cached results are skipped unless force) */
export async function runAnalysis(req: { faces?: string[]; flows?: [string, string][]; layerFlows?: LayerFlowReq[]; guides?: FlowGuide[]; engine?: FlowEngine; keys?: KeyFile[]; depth?: string[]; parse?: string[]; force?: boolean }): Promise<string | null> {
  const r = await fetch('/api/morph/analyze', { method: 'POST', body: JSON.stringify(req) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return j.error ?? 'failed';
  window.dispatchEvent(new Event('mv-jobs-kick')); // the Jobs panel looks now
  job = { running: true, log: [], code: null, faces: req.faces ?? [], flows: req.flows ?? [], layerFlows: req.layerFlows, depth: req.depth, parse: req.parse };
  bump();
  poll();
  return null;
}

/** wait for the running analysis to end; true = it succeeded */
export async function analysisDone(): Promise<boolean> {
  while (job?.running) await new Promise((r) => setTimeout(r, 300));
  return job?.code === 0;
}

// ---- the segmentation worker (server: /api/morph/seg): refine a mask, inpaint ---------------------------------------

/** one request to analyze/segworker.py (kept running by the server, models stay loaded); throws its error */
export async function segRequest(body: Record<string, unknown>): Promise<any> {
  const r = await fetch('/api/morph/seg', { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

/** pick up an analysis that is already running (editor reopened) */
export function watchAnalysis() {
  fetch('/api/morph/analyze').then((r) => r.json()).then((j: AnalysisJob) => { job = j; if (j.running) poll(); bump(); }).catch(() => {});
}
