// The preview: one player (render/player.ts) drawing the open composition with the renderer every export uses, and the
// frame cache behind it.
//
// Every frame the preview draws is kept (render/frameCache.ts: memory, and JPEG files in _phantasma/fcache/ so it
// survives a reload), found again by a content key (render/frameHash.ts) — as long as nothing a frame shows changed,
// scrubbing over it or playing through it doesn't draw it again. An edit changes the key of the frames it touches; those
// drop out of the timeline's green bar at once. With the background fill on (view panel: "cache"), the next seconds
// from the playhead (or the A/B range) are drawn into the cache while the editor is idle.
import { frameAt } from '../core/frames';
import { feedsVideo, songFile } from '../core/daw';
import { auditionOf, containerOf } from '../core/timeline';
import { assetsVersion } from '../gen/assets';
import { scriptStamp } from '../gen/scriptGen';
import { htmlStamp } from '../gen/htmlGen';
import { shaderStamp } from '../gen/userShaders';
import { FrameCache } from '../render/frameCache';
import { FrameHasher } from '../render/frameHash';
import { Player } from '../render/player';
import { soundSegs } from '../core/clipSound';
import { loadSound } from '../render/clipSound';
import { mixState, subscribeMix } from './daw/mixdown';
import type { Project } from '../core/types';
import { heardVolume } from './master';
import { store, type UIState, outOf, outNow } from './store';
import { getSetting, onSettings, setSetting } from './settingsStore';
import { SETTINGS } from '../core/settings';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');

let cache: FrameCache | null = null;
const hasher = new FrameHasher();
let player: Player | null = null;

let sceneMemo: Project | null = null;
/** The project as the preview sees it: the same object until something besides the idea boards (Plan) changes. Nothing
 *  the preview draws is read from them, so a card dragged on a board does not draw the frames again or drop the cache
 *  bar's hashes. */
export function sceneProject(p: Project): Project {
  const m = sceneMemo;
  if (m && m !== p) {
    const k = Object.keys(p) as (keyof Project)[];
    if (k.length === Object.keys(m).length && k.every((x) => x === 'plan' || Object.is(m[x], p[x]))) return m;
  }
  return (sceneMemo = p);
}

/** the preview's render settings: the resolution choice draws everything at that size */
function settings(s: UIState) {
  const scale = s.previewScale || getSetting('preview.scale');
  return { scale, genScale: scale, maskScale: Math.min(0.5, scale * 0.7), useProxies: s.useProxies };
}

/** the DAW mix's version when it is the song (null while there is none yet), else undefined */
function mixVersionOf(s: UIState): string | null | undefined {
  return feedsVideo(s.project) ? mixState().hash : undefined;
}

/** the footage as the preview draws it */
export const previewMedia = (s: UIState) => s.media;

/** what the frame keys of the open composition hash, or null when frames aren't cached (a key view, an isolated clip) */
function keyInputs(s: UIState) {
  if (s.keyView || s.isolate) return null;
  const st = settings(s);
  const a = s.audio;
  return {
    project: sceneProject(s.project), comp: s.comp, media: previewMedia(s),
    settings: `${st.scale}/${st.genScale}/${st.maskScale}/${st.useProxies ? 'p' : 'o'}`,
    song: `${songFile(s.project)}|${mixVersionOf(s) ?? ''}|${a ? `${a.duration}/${a.meta.beats?.length ?? 0}` : ''}`,
    shaders: shaderStamp() + scriptStamp() + htmlStamp(),
    session: String(assetsVersion()),
  };
}

/** the content key of frame f in the open composition, or null when it isn't cached (a key view, an isolated clip) */
export function frameKey(s: UIState, f: number): { key: string; persist: boolean } | null {
  const inp = keyInputs(s);
  return inp && hasher.key(inp, f);
}

// ---- the green bar ----------------------------------------------------------------------------------------------

let ver = 0;
const listeners = new Set<() => void>();
const bump = () => { ver++; listeners.forEach((l) => l()); };
export const subscribeCache = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
export const cacheVersion = () => ver;

/** is frame f cached with its current content? */
export const isCached = (f: number) => {
  const k = frameKey(store.state, f);
  return !!(k && cache?.has(k.key));
};

/** runs of valid cached frames in [a, b] (for the green bar) */
export function cachedRuns(a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  const inp = keyInputs(store.state);
  if (!cache || !inp) return out;
  let run: [number, number] | null = null;
  for (let f = Math.max(0, a); f <= b; f++) {
    if (cache.has(hasher.key(inp, f).key)) { if (run && run[1] === f - 1) run[1] = f; else out.push((run = [f, f])); }
  }
  return out;
}

// ---- the background fill --------------------------------------------------------------------------------------

/** the dropdown's "A/B" choice, as a value of cache.fillSecs: the whole A/B range, however long */
export const CACHE_AB = 0;
const MAX_FRAMES = 5000;

/**
 * Which frames to fill, in order. With an A/B range set nothing outside it is filled: from the playhead (from A when the
 * playhead is outside) to B, then round to A. "A/B" takes the whole range; without one it means the default seconds
 * from the playhead.
 */
export function cacheWindow(s: UIState, t: number): { frames: number[]; ranged: boolean } {
  const fps = outOf(s).fps;
  const total = Math.max(1, Math.ceil(containerOf(s.project, s.comp).duration * fps));
  let a = Math.max(0, Math.round((s.inPoint ?? 0) * fps));
  let b = s.outPoint === null ? total - 1 : Math.min(total, Math.round(s.outPoint * fps)) - 1;
  const ranged = (s.inPoint !== null || s.outPoint !== null) && a < b;
  if (!ranged) { a = 0; b = total - 1; }
  const secs = getSetting('cache.fillSecs');
  const whole = ranged && secs === CACHE_AB;
  const n = whole ? MAX_FRAMES : Math.round((secs || SETTINGS['cache.fillSecs'].def) * fps);
  const now = Math.max(0, frameAt(t, fps));
  const f0 = ranged && (now < a || now > b) ? a : now;
  const len = ranged ? b - a + 1 : Math.max(0, total - f0);
  const count = Math.min(n, len);
  return { frames: Array.from({ length: count }, (_, i) => (ranged ? a + ((f0 - a + i) % len) : f0 + i)), ranged };
}

// The fill, the cache sizes and the playback mode are settings (Settings → Playback & render → Preview & cache); the
// eye menu writes them too. The player follows them in startPreviewCache.

export function setCacheEnabled(on: boolean) {
  setSetting('cache.fill', on);
}

export function setCacheSecs(secs: number) {
  setSetting('cache.fillSecs', secs);
}

const GB = 1024 ** 3;

/** how much the frame cache keeps: memory (this tab), disk (each project's folder) */
export function setCacheSize(o: { memGB?: number; diskGB?: number }) {
  if (o.memGB) setSetting('cache.memGB', o.memGB);
  if (o.diskGB) setSetting('cache.diskGB', o.diskGB);
}

/** how playback keeps up: drop late frames, or wait while the next `secs` are made */
export function setPlayMode(mode: 'drop' | 'buffer', secs?: number) {
  setSetting('play.mode', mode);
  if (secs) setSetting('play.bufferSecs', secs);
}

/** bytes of one preview frame: in memory, and about that as a JPEG on disk */
export function frameBytes(s: UIState) {
  const sc = settings(s).scale;
  const px = Math.round(outOf(s).width * sc) * Math.round(outOf(s).height * sc);
  return { mem: px * 4, disk: px * 0.2 };
}

/** what the cache holds now (the view panel) */
export const cacheStats = () => cache?.stats() ?? { memBytes: 0, memFrames: 0, diskBytes: -1, diskFrames: 0, writing: 0 };

/** forget every cached frame (memory and disk; the disk's too when the preview has not started) */
/** forget the frames in this tab's memory (the disk keeps its own) */
export function clearMemoryCache() {
  cache?.clearMemory();
  bump();
}

/** forget the frames on disk (memory keeps its own) */
export async function clearDiskCache() {
  if (cache) await cache.clearDisk();
  else await fetch('api/fcache/clear', { method: 'POST' }).catch(() => undefined);
  bump();
}

export async function clearCache() {
  if (cache) await cache.clear();
  else await fetch('api/fcache/clear', { method: 'POST' }).catch(() => undefined);
  bump();
}

// ---- the player ---------------------------------------------------------------------------------------------------

/** video clips' sound for the preview (song seconds): the open composition's, heard where the song plays it */
function clipSounds() {
  const s = store.state;
  const off = s.comp ? auditionOf(s.project, s.comp) : 0;
  const p = s.project;
  return { segs: soundSegs(p, s.media, s.comp, 0, Infinity, off), bpm: p.tempo[0]?.bpm || 120, load: (g: { src: string; key: string }) => loadSound(store.state.project, g.src, g.key) };
}

/** keep the playing preview's clip sound in step with the timeline (a clip moved, its sound switched on, edited…) */
let soundWatch = false;
function watchSounds() {
  if (soundWatch) return;
  soundWatch = true;
  let last: unknown = null, lastComp: unknown = null, lastMedia: unknown = null, t: ReturnType<typeof setTimeout> | null = null;
  store.subscribe(() => {
    const s = store.state;
    if (s.project === last && s.comp === lastComp && s.media === lastMedia) return;
    last = s.project; lastComp = s.comp; lastMedia = s.media;
    if (t) clearTimeout(t);
    t = setTimeout(() => { if (player) { const x = clipSounds(); player.song.setSounds(x.segs, x.load, x.bpm); } }, 120);
  });
}

/** the preview's player (made on first use) */
export function getPlayer(): Player {
  if (player) return player;
  watchSounds();
  cache = new FrameCache({ api: 'api/fcache', files: '_phantasma/fcache' });
  cache.subscribe(bump);
  void cache.init();
  player = new Player(cache, {
    keyOf: (f) => frameKey(store.state, f),
    song: () => {
      const s = store.state;
      const mix = mixVersionOf(s);
      // a storyboard has no sound: the song stays out of it
      const file = mix === null || s.project.comps?.find((c) => c.id === s.comp)?.kind === 'storyboard' ? '' : songFile(s.project);
      return { url: file ? enc(file) + (mix ? `?v=${mix}` : '') : '', offset: s.comp ? auditionOf(s.project, s.comp) : 0 };
    },
    sounds: clipSounds,
    onTime: (f) => store.setTime(f / outNow().fps),
    onPlaying: (p) => store.set({ playing: p }),
    onProblem: (msg) => { if (msg !== (store.state.previewProblem ?? null)) store.set({ previewProblem: msg }); },
    onBuffer: (b) => store.set({ buffering: b }),
  });
  player.fillFrames = () => (getSetting('cache.fill') && store.state.mode !== 'lyrics' ? cacheWindow(store.state, store.time).frames : []);
  player.onFill = (st) => store.set({ pcacheStatus: st ? { phase: 'rendering', done: st.done, total: st.total, error: '' } : null });
  player.song.volume = heardVolume();
  (window as unknown as { __player: Player }).__player = player;
  return player;
}

/** the scene the preview draws, from the editor's state */
export function sceneOf(s: UIState) {
  const st = settings(s);
  return {
    project: sceneProject(s.project), media: previewMedia(s), comp: s.comp, asset: enc,
    scale: st.scale, genScale: st.genScale, maskScale: st.maskScale, useProxies: st.useProxies,
    mixVersion: mixVersionOf(s), keyView: s.mode === 'edit' ? s.keyView : null, solo: s.mode === 'edit' ? s.isolate : null,
    watch: true,
  };
}

function timingOf(s: UIState) {
  const fps = outOf(s).fps;
  const dur = containerOf(s.project, s.comp).duration;
  const total = Math.max(1, Math.ceil(dur * fps - 1e-6));
  // A/B range: either point alone means "from A to the end" / "from the start to B"; B's own frame isn't played
  const ranged = s.inPoint !== null || s.outPoint !== null;
  const a = ranged ? Math.round((s.inPoint ?? 0) * fps) : undefined;
  const b = ranged ? Math.min(total, Math.round((s.outPoint ?? dur) * fps)) - 1 : undefined;
  const ok = a !== undefined && b !== undefined && a < b;
  return { fps, total, inFrame: ok ? a : undefined, outFrame: ok ? b : undefined, loop: s.loop };
}

let started = false;
/** keep the player in step with the editor (call once) */
export function startPreviewCache() {
  if (started) return;
  started = true;
  const p = getPlayer();
  let prev: UIState | null = null;
  let prevScene: Project | null = null;
  let mix = mixState().hash;
  let fill = { on: getSetting('cache.fill'), secs: getSetting('cache.fillSecs') };
  const sync = () => {
    const s = store.state;
    if (cache) {
      const mem = getSetting('cache.memGB') * GB;
      if (cache.budget !== mem) cache.budget = mem;
      cache.diskBudget = getSetting('cache.diskGB') * GB;
      cache.quality = getSetting('cache.jpegQuality') / 100;
    }
    p.mode = getSetting('play.mode');
    p.bufferSecs = getSetting('play.bufferSecs');
    // (Settings → Playback & render: Preview & cache, Audio)
    p.engine.patience = getSetting('preview.patience') * 1000;
    p.song.avOffset = getSetting('audio.avOffsetMs') / 1000;
    p.song.setOutput(getSetting('audio.latency'), getSetting('audio.device'));
    const f = { on: getSetting('cache.fill'), secs: getSetting('cache.fillSecs') };
    const fillChanged = f.on !== fill.on || f.secs !== fill.secs;
    fill = f;
    const m = mixState().hash;
    const scene = sceneProject(s.project);
    if (!prev || scene !== prevScene || s.media !== prev.media || s.comp !== prev.comp || s.useProxies !== prev.useProxies || s.previewScale !== prev.previewScale
      || s.keyView !== prev.keyView || s.isolate !== prev.isolate || s.mode !== prev.mode || m !== mix || s.audio !== prev.audio) {
      if (!prev || scene !== prevScene || s.comp !== prev.comp || s.previewScale !== prev.previewScale || s.useProxies !== prev.useProxies) bump();
      p.setScene(sceneOf(s));
    }
    if (!prev || outOf(s).fps !== outOf(prev).fps || s.inPoint !== prev.inPoint || s.outPoint !== prev.outPoint || s.loop !== prev.loop || s.comp !== prev.comp
      // (the open composition's own length: a comp's changes without the song's)
      || containerOf(s.project, s.comp).duration !== containerOf(prev.project, prev.comp).duration) {
      p.setTiming(timingOf(s));
    }
    if (fillChanged && f.on) p.idle(200);
    else if (prev && (fillChanged || s.inPoint !== prev.inPoint || s.outPoint !== prev.outPoint || scene !== prevScene)) p.idle();
    mix = m;
    prev = s;
    prevScene = scene;
  };
  sync();
  store.subscribe(sync);
  subscribeMix(sync);
  onSettings(sync);
  // seeks from the timeline, the keyboard, anything (store.seek): the player follows; the playhead moves at once
  store.seekHandler = (t) => p.seekTo(Math.round(t * outNow().fps));
  p.seekTo(frameAt(store.time, outNow().fps));
  // a shader file edited on disk: the frames that use it are drawn again
  let stamp = shaderStamp() + scriptStamp() + htmlStamp();
  setInterval(() => {
    const now = shaderStamp() + scriptStamp() + htmlStamp();
    if (now === stamp) return;
    stamp = now;
    bump();
    if (!store.state.playing) p.seekTo(p.frame);
  }, 1000);
}
