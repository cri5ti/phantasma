// Preview cache (After Effects style, opt-in: top bar "cache"). While paused, the next few seconds from the playhead are
// rendered in the background by the real renderer (server/previewCache.ts) into JPEG frames; playing through them shows
// the cached pictures (decoded ahead into ImageBitmaps) and skips the live composition, so heavy timelines play at full
// speed. The timeline ruler shows cached frames as a green bar.
//
// Validity: every frame has a content hash — the open composition's settings plus every clip showing at that moment
// (and the comps / footage they use). An edit changes the hash of the frames it affects; those drop out of the bar at
// once and are re-rendered on the next pause. Old files are evicted by the server (frame budget).
import { during, frameAt } from '../core/frames';
import { effectsOf } from '../core/effects';
import { onAssets } from '../gen/assets';
import { isShaderId, shaderStamp } from '../gen/userShaders';
import { clipSpan } from '../core/transitions';
import { withStreamed } from '../core/storyboard';
import { auditionOf, containerOf } from '../core/timeline';
import type { Layer, MediaItem, Project } from '../core/types';
import { store, type UIState } from './store';

// ---- content hashes ----------------------------------------------------------------------------------------------

const jsonCache = new WeakMap<object, string>();
const js = (o: unknown): string => {
  if (!o || typeof o !== 'object') return JSON.stringify(o) ?? '';
  let s = jsonCache.get(o as object);
  if (s === undefined) jsonCache.set(o as object, (s = JSON.stringify(o)));
  return s;
};
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

/** cache render settings (draft: proxies, half-res generators) — part of every hash */
const RENDER = { useProxies: true, renderScale: 0.5, maskScale: 0.35 };

let hashMemo: { p: Project; comp: string | null; media: MediaItem[]; shaders: string; global: string; seg: Map<string, string> } | null = null;

/** content hash of frame f in the open composition */
export function frameHash(s: UIState, f: number): string {
  const p = s.project;
  const shaders = shaderStamp(); // editing a shader file changes what its clips look like
  if (!hashMemo || hashMemo.p !== p || hashMemo.comp !== s.comp || hashMemo.media !== s.media || hashMemo.shaders !== shaders) {
    const c = containerOf(p, s.comp);
    const global = js({
      w: p.width, h: p.height, fps: p.fps, comp: s.comp, bg: s.comp ? (c as { background?: string }).background : p.background,
      camera: s.comp ? null : p.camera ?? null, tempo: p.tempo, aud: s.comp ? auditionOf(p, s.comp) : 0, tracks: c.tracks, r: RENDER,
    });
    hashMemo = { p, comp: s.comp, media: s.media, shaders, global, seg: new Map() };
  }
  const c = containerOf(p, s.comp);
  const t = f / p.fps;
  // clips on screen, transitions included (a clip shows past its ends there; its partner's settings matter too)
  const active = c.layers.filter((l) => { const sp = clipSpan(c.layers, l); return during(t, sp.start, sp.end); });
  const key = active.map((l) => l.id).join(',');
  let h = hashMemo.seg.get(key);
  if (h === undefined) {
    const parts = [hashMemo.global, ...active.map((l) => js(l))];
    // what those clips pull in: footage files, nested compositions, the lyrics
    for (const l of active) {
      if (l.media) parts.push(js(s.media.find((m) => m.id === l.media) ?? null));
      if (l.kind === 'comp') parts.push(js(p.comps?.find((x) => x.id === l.comp) ?? null), js(p.comps ?? null));
      if (l.gen === 'lyrics') parts.push(js(p.lyrics ?? null));
      if (isShaderId(l.gen) || l.kind === 'comp' || effectsOf(l).some((e) => isShaderId(e.type))) parts.push(shaders);
    }
    h = fnv(parts.join('|'));
    hashMemo.seg.set(key, h);
  }
  return h;
}

// ---- what the server has ------------------------------------------------------------------------------------------

/** frame → hash of the cached picture on disk */
let cached = new Map<number, string>();
let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; listeners.forEach((l) => l()); };
export const subscribeCache = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
export const cacheVersion = () => version;

/** is frame f cached with its current content? */
export const isCached = (f: number) => {
  const h = cached.get(f);
  return h !== undefined && h === frameHash(store.state, f);
};

/** runs of valid cached frames in [a, b] (for the green bar) */
export function cachedRuns(a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  if (!store.state.pcache || !cached.size) return out;
  let run: [number, number] | null = null;
  for (let f = Math.max(0, a); f <= b; f++) {
    if (isCached(f)) { if (run && run[1] === f - 1) run[1] = f; else out.push((run = [f, f])); }
  }
  return out;
}

async function refresh() {
  try {
    const st = await (await fetch('/api/pcache/status')).json();
    const next = new Map<number, string>();
    for (const k of st.frames as string[]) { const i = k.indexOf('-'); next.set(Number(k.slice(0, i)), k.slice(i + 1)); }
    cached = next;
    store.set({ pcacheStatus: { phase: st.phase, done: st.done, total: st.total, error: st.error } });
    bump();
    return st.phase as string;
  } catch {
    return 'error';
  }
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    for (;;) {
      const phase = await refresh();
      if (phase !== 'bundling' && phase !== 'rendering') break;
      await new Promise((r) => setTimeout(r, 1000)); // the green bar grows once a second while caching
    }
  } finally { polling = false; }
}

// ---- filling: the next few seconds from the playhead (or the A/B range), while paused -------------------------------

/** the dropdown's "A/B" choice, as a value of pcacheSecs: the whole A/B range, however long */
export const CACHE_AB = 0;
const DEFAULT_SECS = 10;
/** the server keeps no more frames than this */
const MAX_FRAMES = 5000;

/**
 * Which frames to cache, in render order. With an A/B range set nothing outside it is cached: from the playhead (from A
 * when the playhead is outside) to B, then round to A. "A/B" takes the whole range; without one it means the default
 * seconds from the playhead.
 */
export function cacheWindow(s: UIState, t: number): { frames: number[]; keep: number; ranged: boolean } {
  const fps = s.project.fps;
  const total = Math.max(1, Math.ceil(containerOf(s.project, s.comp).duration * fps));
  // as the player plays it: either point alone is enough, B's own frame isn't part of it, an empty range counts as none
  let a = Math.max(0, Math.round((s.inPoint ?? 0) * fps));
  let b = s.outPoint === null ? total - 1 : Math.min(total, Math.round(s.outPoint * fps)) - 1;
  const ranged = (s.inPoint !== null || s.outPoint !== null) && a < b;
  if (!ranged) { a = 0; b = total - 1; }
  const whole = ranged && s.pcacheSecs === CACHE_AB;
  const n = whole ? MAX_FRAMES : Math.round((s.pcacheSecs || DEFAULT_SECS) * fps);
  const now = Math.max(0, frameAt(t, fps));
  const f0 = ranged && (now < a || now > b) ? a : now;
  const len = ranged ? b - a + 1 : Math.max(0, total - f0);
  const count = Math.min(n, len);
  const frames = Array.from({ length: count }, (_, i) => (ranged ? a + ((f0 - a + i) % len) : f0 + i));
  // frames the server holds on to: room for a few windows, so moving around doesn't re-render at once
  return { frames, keep: Math.min(MAX_FRAMES, (whole ? count : n) * 3), ranged };
}

let timer: ReturnType<typeof setTimeout> | null = null;
let lastReq = '';

function fill() {
  const s = store.state;
  if (!s.pcache || s.playing || s.mode === 'lyrics') return;
  const p = s.project;
  const { frames, keep, ranged } = cacheWindow(s, store.time);
  // ranges of frames that are missing (or stale), split where the content hash changes
  const ranges: { from: number; to: number; hash: string }[] = [];
  for (const f of frames) {
    if (isCached(f)) continue;
    const h = frameHash(s, f);
    const last = ranges[ranges.length - 1];
    if (last && last.to === f - 1 && last.hash === h) last.to = f;
    else ranges.push({ from: f, to: f, hash: h });
  }
  const key = JSON.stringify(ranges);
  const busy = s.pcacheStatus?.phase === 'rendering' || s.pcacheStatus?.phase === 'bundling';
  if (key === lastReq && busy) return;
  lastReq = key;
  // nothing missing in the A/B range: a render still running may be outside it, so the empty request goes out to stop it
  if (!ranges.length && !(ranged && busy)) return;
  const props = { project: p, media: withStreamed(p.storyboard, s.media), assetBase: null, comp: s.comp, ...RENDER };
  fetch('/api/pcache/render', {
    method: 'POST',
    body: JSON.stringify({ props, ranges, scale: 1, maxFrames: keep }),
  }).then(() => poll()).catch(() => null);
  store.set({ pcacheStatus: { phase: 'rendering', done: 0, total: ranges.reduce((n, r) => n + r.to - r.from + 1, 0), error: '' } });
}

/** (re)schedule a fill after things settle (edits, seeks, pausing) */
export function scheduleFill(ms = 800) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(fill, ms);
}

export function setCacheEnabled(on: boolean) {
  store.set({ pcache: on });
  try { localStorage.setItem('mv.pcache', on ? '1' : '0'); } catch { /* ignore */ }
  if (on) { refresh(); scheduleFill(200); }
  else {
    fetch('/api/pcache/clear', { method: 'POST' }).catch(() => null);
    cached = new Map();
    dropBitmaps(-1);
    bump();
  }
}

export function setCacheSecs(secs: number) {
  store.set({ pcacheSecs: secs });
  try { localStorage.setItem('mv.pcache.secs', String(secs)); } catch { /* ignore */ }
  scheduleFill(200);
}

// ---- playback: decoded frames ahead of the playhead -----------------------------------------------------------------

const bitmaps = new Map<number, ImageBitmap>();
const loading = new Set<number>();
const AHEAD = 24;

function dropBitmaps(before: number) {
  for (const [f, b] of bitmaps) if (f < before || before < 0) { b.close(); bitmaps.delete(f); }
}

const frameUrl = (f: number, h: string) => `/_phantasma/pcache/f${f}-${h}.jpg`;

/** decode the next cached frames from f */
export function prefetch(f: number) {
  if (!store.state.pcache) return;
  dropBitmaps(f - 2);
  for (let k = f; k < f + AHEAD; k++) {
    if (bitmaps.has(k) || loading.has(k) || !isCached(k)) continue;
    const h = cached.get(k)!;
    loading.add(k);
    fetch(frameUrl(k, h)).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then(createImageBitmap)
      .then((b) => { if (cached.get(k) === h) bitmaps.set(k, b); else b.close(); })
      .catch(() => null).finally(() => loading.delete(k));
  }
}

/** the cached picture for frame f, when it's decoded and still valid */
export function cachedBitmap(f: number): ImageBitmap | null {
  const b = bitmaps.get(f);
  return b && isCached(f) ? b : null;
}

/** composition prop: skip the live render while playing through decoded cached frames (the overlay shows them) */
// (not while looking at a key or an isolated clip: the cache holds the finished picture)
export const skipLive = (frame: number) => store.state.pcache && store.state.playing && !store.state.keyView && !store.state.isolate && !!cachedBitmap(frame);

// ---- wiring -----------------------------------------------------------------------------------------------------

let started = false;
/** follow edits / seeks / pauses (call once) */
export function startPreviewCache() {
  if (started) return;
  started = true;
  let prev = store.state;
  store.subscribe(() => {
    const s = store.state;
    if (!s.pcache) { prev = s; return; }
    if (s.project !== prev.project || s.comp !== prev.comp || s.media !== prev.media || (prev.playing && !s.playing) || s.pcacheSecs !== prev.pcacheSecs || s.inPoint !== prev.inPoint || s.outPoint !== prev.outPoint) {
      if (s.project !== prev.project || s.comp !== prev.comp) bump(); // the bar drops edited frames right away
      scheduleFill();
    }
    prev = s;
  });
  let stamp = shaderStamp();
  onAssets(() => {
    if (stamp === shaderStamp()) return;
    stamp = shaderStamp();
    if (!store.state.pcache) return;
    bump();
    scheduleFill();
  });
  store.subscribeTime(() => {
    if (!store.state.pcache) return;
    prefetch(frameAt(store.time, store.state.project.fps));
    if (!store.state.playing) scheduleFill();
  });
  if (store.state.pcache) { refresh(); scheduleFill(500); }
}
