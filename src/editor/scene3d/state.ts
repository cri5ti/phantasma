// 3D stage state: which .blend is open, the scene read from it, the frame (the timeline's playhead), playback, which camera
// looks. The scene is read by Blender on the server (server/blenderApi.ts) once per saved version of the file; here it is
// fetched and parsed (src/core/blenderScene.ts). The open file and camera are the stage's own, kept per browser; the look and
// the free camera's options are the project's settings (see hydrate).
import { useRef, useSyncExternalStore } from 'react';
import { activeCamera, frameAt, frameCount, timeOf, type BlenderScene } from '../../core/blenderScene';
import { readBlend } from '../../render/sceneFiles';
import { DEFAULT_LOOK, lookOf, type Look } from '../../render/scene3d';
import { clipJson, type Scene3DClip } from '../../core/scene3dPic';
import { fromJson, type FreeCam, type V3 } from '../../core/freeCam';
import { holdPictures } from '../../core/storyboardOps';
import { setSceneRange } from '../../core/storyboardPics';
import { applyCombined, combine } from '../../core/storyboardScenes';
import { store } from '../store';
import { getSetting, setSetting, settingSource } from '../settingsStore';
import { toast } from '../toast';

export interface BlendFile { file: string; size: number; mtime: number }

export interface Scene3DUI {
  files: BlendFile[];
  /** Blender is installed where the server can find it */
  blender: boolean;
  /** the open .blend (from the project folder) */
  file: string | null;
  scene: BlenderScene | null;
  /** the URL of the scene's folder (its pictures are beside scene.json) */
  base: string;
  /** what is going on: reading with Blender, fetching */
  busy: string | null;
  error: string | null;
  /** the frame shown (a Blender frame number) */
  frame: number;
  playing: boolean;
  loop: boolean;
  /** the camera object's index; null: the scene's own (the marker-bound camera, else the scene camera) */
  camera: number | null;
  shadows: boolean;
  /** how the picture looks: shaded, lit, outlined, wire, random colours (each a switch) */
  look: Look;
  /** the range marked on the timeline (like Edit's A / B): from frame `a` to where `b` begins (the first frame not in it) */
  range: { a: number; b: number } | null;
  /** the storyboard picture whose range this is (a layer id): changes to the range go to it */
  link: string | null;
  /** the free camera (src/core/freeCam.ts, controls in free.ts): looking through it instead of a camera of the scene; `cam` is where it is now
   *  (kept when it is switched off, and per file), `pivot` the point an arc shot circles (null: what is in the middle of the picture) */
  free: boolean;
  cam: FreeCam | null;
  pivot: V3 | null;
  /** the camera eases to where it is sent, as a head on a fluid base does; off: it goes at once */
  glide: boolean;
  /** thirds and the middle over the picture, and the scene's cameras drawn as frames in it */
  guides: boolean;
  rigs: boolean;
  /** fly speed in m/s (0: by the size of the scene), and whether the right mouse button is flying it now */
  speed: number;
  flying: boolean;
  /** frames per pixel on the timeline, and the first frame at its left edge */
  ppf: number;
  scroll: number;
}

const LS = 'mv.3d.';
const lsGet = (k: string): string | null => { try { return localStorage.getItem(LS + k + location.pathname); } catch { return null; } };
const lsSet = (k: string, v: string | null) => { try { v === null ? localStorage.removeItem(LS + k + location.pathname) : localStorage.setItem(LS + k + location.pathname, v); } catch { /* ignore */ } };

// The look, the shadows switch and the free camera's options are the project's (phantasma.json → settings, saved with it,
// not undo steps): read when the stage is entered (hydrate), written as they change. Where the free camera stands is this
// browser's (localStorage, per project page).
const AS_SETTING = { look: '3d.scene.look', shadows: '3d.scene.shadows', freeopts: '3d.scene.freeopts' } as const;
let hydrated = false;
function hydrate() {
  if (hydrated || !store) return;
  hydrated = true;
  // what this browser kept for the project before these were settings, taken over once
  for (const [k, key] of Object.entries(AS_SETTING)) {
    const raw = lsGet(k);
    if (raw === null) continue;
    if (settingSource(key) !== 'set') {
      try { setSetting(key, (k === 'shadows' ? raw !== '0' : JSON.parse(raw)) as never); } catch { /* junk: dropped */ }
    }
    lsSet(k, null);
  }
  ui = { ...ui, shadows: getSetting('3d.scene.shadows'), look: lookOf(getSetting('3d.scene.look')), ...freeOptsOf(getSetting('3d.scene.freeopts')) };
  subs.forEach((f) => f());
}

/** only what differs from the defaults is kept (all default: the setting is unset) */
const diff = <T extends object>(v: T, def: T): Partial<T> => Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== (def as Record<string, unknown>)[k])) as Partial<T>;

/** change some of the look's settings (the switches, what outline / random go by, the line's thickness) */
export function setLook(p: Partial<Look>) { s3.set({ look: lookOf({ ...ui.look, ...p }) }); }

/** flip one of the look's switches (light needs shaded: turning light on turns shaded on, turning shaded off turns light off) */
export function toggleLook(k: 'shaded' | 'light' | 'outline' | 'wire' | 'random') {
  const l = { ...ui.look, [k]: !ui.look[k] };
  if (k === 'light' && l.light) l.shaded = true;
  s3.set({ look: lookOf(l) });
}

/** the free camera's own settings (a switch each, and the fly speed), and where it stood in a file */
const FREE_DEFAULTS = { glide: true, guides: false, rigs: true, speed: 0 };
function freeOptsOf(o: Record<string, unknown>) {
  return { glide: o.glide !== false, guides: o.guides === true, rigs: o.rigs !== false, speed: typeof o.speed === 'number' && o.speed > 0 ? o.speed : 0 };
}
export function savedPose(file: string): FreeCam | null {
  try { const j = JSON.parse(lsGet('freecam') ?? 'null'); return j && j.file === file ? fromJson(j.cam) : null; } catch { return null; }
}
export const savePose = (file: string, cam: FreeCam | null) => lsSet('freecam', cam ? JSON.stringify({ file, cam }) : null);

let ui: Scene3DUI = {
  files: [], blender: true, file: null, scene: null, base: '', busy: null, error: null, frame: 1, playing: false,
  loop: true, camera: null, shadows: true, look: { ...DEFAULT_LOOK }, range: null, link: null, ppf: 4, scroll: 0,
  free: false, cam: null, pivot: null, flying: false, ...FREE_DEFAULTS,
};
// a wheel turn changes the fly speed many times a second: the project gets the last one
let freeTimer: ReturnType<typeof setTimeout> | null = null;
const subs = new Set<() => void>();
export const s3 = {
  get: () => ui,
  set(p: Partial<Scene3DUI>) {
    ui = { ...ui, ...p };
    if (hydrated) {
      if ('shadows' in p) setSetting('3d.scene.shadows', ui.shadows);
      if ('look' in p) setSetting('3d.scene.look', diff(ui.look, DEFAULT_LOOK));
      if ('glide' in p || 'guides' in p || 'rigs' in p || 'speed' in p) {
        if (freeTimer) clearTimeout(freeTimer);
        freeTimer = setTimeout(() => { freeTimer = null; setSetting('3d.scene.freeopts', diff({ glide: ui.glide, guides: ui.guides, rigs: ui.rigs, speed: ui.speed }, FREE_DEFAULTS)); }, 300);
      }
    }
    subs.forEach((f) => f());
  },
  subscribe: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
};
export function useS3<T>(sel: (s: Scene3DUI) => T): T {
  const last = useRef<{ v: T } | null>(null);
  return useSyncExternalStore(s3.subscribe, () => {
    const v = sel(ui);
    if (last.current && Object.is(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  });
}

// ---- files and scenes -------------------------------------------------------------------------------------------------

export async function refreshFiles(): Promise<BlendFile[]> {
  try {
    const r = await fetch('api/blender/files');
    const j = await r.json();
    s3.set({ files: j.files ?? [], blender: j.blender !== false });
    return j.files ?? [];
  } catch { return ui.files; }
}

let opening = 0;
/** read a .blend (with Blender, unless this version of it was read before) and show it */
export async function openFile(file: string, keep?: { frame?: number; range?: { a: number; b: number }; link?: string; camera?: string }): Promise<void> {
  const my = ++opening;
  stop();
  s3.set({ busy: `Reading ${file.split('/').pop()} with Blender…`, error: null });
  try {
    const { scene, base } = await readBlend(file, (busy) => { if (my === opening) s3.set({ busy }); });
    if (my !== opening) return;
    const info = scene.meta.scene;
    const same = ui.file === file && !!ui.scene;
    const named = keep?.camera ? scene.meta.objects.findIndex((o) => o.kind === 'camera' && o.name === keep.camera) : -1;
    const prev = named >= 0 ? named : same ? ui.camera : null;
    const range = keep?.range ? fitRange(info, keep.range) : same ? ui.range && fitRange(info, ui.range) : null;
    const wanted = keep?.frame ?? (range ? range.a : info.frameCurrent);
    lsSet('file', file);
    s3.set({
      file, scene, base, busy: null, error: null, frame: Math.max(info.frameStart, Math.min(info.frameEnd, wanted)),
      camera: prev !== null && scene.meta.objects[prev]?.kind === 'camera' ? prev : null, scroll: info.frameStart - 2,
      range, link: keep?.link ?? (same ? ui.link : null),
      free: same ? ui.free : false, cam: same ? ui.cam : savedPose(file), pivot: same ? ui.pivot : null,
    });
  } catch (e: any) {
    if (my !== opening) return;
    s3.set({ busy: null, error: String(e?.message ?? e) });
  }
}

export function closeScene() {
  opening++;
  stop();
  lsSet('file', null);
  s3.set({ file: null, scene: null, base: '', busy: null, error: null, range: null, link: null, free: false, cam: null, pivot: null });
}

/** on entering the stage: the file list, and the file of last time (or the only one there is) */
export async function enter(): Promise<void> {
  hydrate();
  const files = await refreshFiles();
  if (ui.scene || ui.busy) return;
  const last = lsGet('file');
  const pick = files.find((f) => f.file === last)?.file ?? (files.length === 1 ? files[0].file : null);
  if (pick) void openFile(pick);
}

// ---- time -------------------------------------------------------------------------------------------------------------

export const setFrame = (f: number) => {
  const sc = ui.scene;
  if (!sc) return;
  const info = sc.meta.scene;
  const n = Math.max(info.frameStart, Math.min(info.frameEnd, Math.round(f)));
  if (n !== ui.frame) s3.set({ frame: n });
};
export const setTime = (t: number) => { if (ui.scene) setFrame(ui.scene.meta.scene.frameStart + t * ui.scene.meta.scene.fps); };
export const step = (d: number) => { stop(); setFrame(ui.frame + d); };

let raf = 0;
export function stop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (ui.playing) s3.set({ playing: false });
}
/** the frames playing runs over: the range, else the whole scene (`hi` is the last frame shown) */
const span = (info: BlenderScene['meta']['scene']) => (ui.range ? { lo: ui.range.a, hi: ui.range.b - 1 } : { lo: info.frameStart, hi: info.frameEnd });
export function play() {
  const sc = ui.scene;
  if (!sc || ui.playing) return;
  const info = sc.meta.scene;
  const { lo, hi } = span(info);
  if (ui.frame < lo || ui.frame > hi || (ui.frame >= hi && !ui.loop)) setFrame(lo);
  let t0 = performance.now(), f0 = ui.frame;
  s3.set({ playing: true });
  const tick = () => {
    if (!ui.playing || !ui.scene) return;
    const { lo, hi } = span(info); // (the range can change while it plays)
    let f = f0 + ((performance.now() - t0) / 1000) * info.fps;
    if (f >= hi + 1) {
      if (!ui.loop) { setFrame(hi); stop(); return; }
      f0 = f = lo; t0 = performance.now(); // round again: the clock restarts at the first frame
    }
    setFrame(Math.floor(f));
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
export const togglePlay = () => (ui.playing ? stop() : play());

/** the start frames of the markers, in order */
export const markerFrames = (sc: BlenderScene) => [...new Set(sc.meta.markers.map((m) => m.frame))].sort((a, b) => a - b);
export function jumpMarker(dir: 1 | -1) {
  const sc = ui.scene;
  if (!sc) return;
  stop();
  const fr = markerFrames(sc);
  const cur = ui.frame;
  const to = dir > 0 ? fr.find((f) => f > cur) : [...fr].reverse().find((f) => f < cur);
  const info = sc.meta.scene;
  setFrame(to ?? (dir > 0 ? info.frameEnd : info.frameStart));
}

/** the camera that is looking now (the chosen one, or the scene's own at this frame) */
export const lookingCamera = (u: Scene3DUI = ui) => (u.scene ? activeCamera(u.scene.meta, u.frame, u.camera) : null);

export function pickCamera(i: number | null) {
  s3.set({ camera: i, free: false }); // (choosing a camera is looking through it: the free camera is put down)
  if (i !== null && ui.scene) toast(`Looking through ${ui.scene.meta.objects[i]?.name ?? 'the camera'}`);
  writeBack();
}

// ---- the range: marked on the timeline, copied for the storyboard ------------------------------------------------------------

type Info = BlenderScene['meta']['scene'];
/** the range inside the scene's frames, at least a frame long (null: nothing left of it) */
export function fitRange(info: Info, r: { a: number; b: number }): { a: number; b: number } | null {
  const a = Math.max(info.frameStart, Math.round(r.a)), b = Math.min(info.frameEnd + 1, Math.round(r.b));
  return b > a ? { a, b } : null;
}
/** where a range's edges stick: the shots' markers and the scene's first frame and end */
export const snapFrames = (sc: BlenderScene) => [...new Set([sc.meta.scene.frameStart, ...markerFrames(sc), sc.meta.scene.frameEnd + 1])].sort((a, b) => a - b);

/** mark the range (null: clear it, which also lets go of a storyboard picture) */
export function setRange(r: { a: number; b: number } | null, live = false) {
  const sc = ui.scene;
  if (!sc) return;
  const next = r && fitRange(sc.meta.scene, r);
  if (!next) { if (ui.range || ui.link) s3.set({ range: null, link: null }); return; }
  if (ui.range && ui.range.a === next.a && ui.range.b === next.b) return;
  s3.set({ range: next });
  if (!live) writeBack(); // (a drag writes once, when it ends: commitRange)
}
export const commitRange = () => writeBack();

/** the range of the shot a frame is in: from its marker to the next one's (the scene's end after the last; the whole scene with no markers) */
export function shotRange(sc: BlenderScene, frame: number): { a: number; b: number } {
  const info = sc.meta.scene;
  const m = markerFrames(sc);
  const a = [...m].reverse().find((f) => f <= frame) ?? info.frameStart;
  const b = m.find((f) => f > frame) ?? info.frameEnd + 1;
  return { a: Math.max(info.frameStart, a), b };
}

/** the camera's name when one was chosen ('' = the scene's own) */
const cameraName = (u: Scene3DUI = ui) => (u.scene && u.camera !== null ? u.scene.meta.objects[u.camera]?.name ?? '' : '');

/** the shot (marker) a frame is in, for a label */
const shotAt = (sc: BlenderScene, frame: number) => [...sc.meta.markers].sort((a, b) => a.frame - b.frame).reduce<string | null>((n, k) => (k.frame <= frame ? k.name : n), null);

/** what Copy puts on the clipboard: the range as JSON (core/scene3dPic.ts), or null with no range */
export function rangeClip(u: Scene3DUI = ui): Scene3DClip | null {
  if (!u.scene || !u.file || !u.range) return null;
  const stem = u.file.split('/').pop()!.replace(/\.blend$/i, '');
  const shot = shotAt(u.scene, u.range.a);
  const cam = cameraName(u);
  const c: Scene3DClip = { file: u.file, in: u.range.a, out: u.range.b, fps: u.scene.meta.scene.fps, name: shot ? `${stem} · ${shot}` : stem };
  if (cam) c.camera = cam;
  return c;
}

export async function copyRange(): Promise<boolean> {
  const c = rangeClip();
  if (!c) { toast('Mark a range on the timeline first (I and O, or drag in the strip under the ruler)'); return false; }
  const text = clipJson(c);
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    // (no clipboard access from this page: the old way)
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  toast(ok ? `Range copied: frames ${c.in}–${c.out - 1} · ${((c.out - c.in) / c.fps).toFixed(1)} s. Paste it in the storyboard.` : 'The clipboard could not be written');
  return ok;
}

// ---- a storyboard picture: open it here, adjust its range, back ----------------------------------------------------------------

/** the range, camera and file of the picture are the stage's now; what changes goes back into the storyboard */
export async function openPicture(id: string, c: { file: string; in: number; out: number; camera?: string }): Promise<void> {
  await openFile(c.file, { range: { a: c.in, b: c.out }, link: id, camera: c.camera, frame: c.in });
}

/** the range (and camera) go into the linked storyboard picture, one undo step per burst of changes */
function writeBack() {
  const u = ui;
  if (!u.link || !u.range || !u.scene) return;
  // the storyboard as one comp (its scenes one after another: core/storyboardScenes.ts), cut back into the scenes once changed
  const comps = store.state.project.comps ?? [];
  const comp = combine(comps);
  const l = comp?.layers.find((x) => x.id === u.link);
  if (!comp || !l) { s3.set({ link: null }); toast('That storyboard picture is gone'); return; }
  const set = setSceneRange(comp, l.id, { in: u.range.a, out: u.range.b, camera: cameraName(u) });
  if (set === comp) return;
  // a longer range: its scene grows to hold it
  const out = applyCombined(comps, holdPictures(set));
  if (out === comps) return;
  store.edit((d) => { d.comps = out as typeof d.comps; }, { label: 'Storyboard · 3D range', merge: `s3-range-${l.id}` });
}

/** for tests and scripts: the stage's state and a few actions */
(window as any).__scene3d = { s3, openFile, setRange, shotRange, copyRange, rangeClip, openPicture, setFrame, setTime, play, stop, frameAt, timeOf };
