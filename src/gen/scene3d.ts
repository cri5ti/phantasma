// The `scene3d` generator: a range of frames of a Blender scene (a .blend in the project) drawn through its camera. It is what a 3D
// picture of the storyboard is (core/scene3dPic.ts; made by pasting what the 3D stage copied). Hidden from the Add menus.
//
// The clip shows frames `in` .. `out` at the scene's own rate from the clip's start (so its length is the range), through the
// camera named `camera` (empty: the scene's own, following the markers' bound cameras). Blender reads the file on the server
// (once per saved version); each file used gets a WebGL canvas of its own, whose picture is copied into the clip. A scene is
// loaded by `preloadScenes` before a render, and on first use in the editor (the clip draws a note until it has arrived).
import { activeCamera, aspectOf, type BlenderScene } from '../core/blenderScene';
import { isScenePic, SCENE3D_GEN } from '../core/scene3dPic';
import type { Values } from '../core/params';
import type { Layer } from '../core/types';
import { loadStarted } from '../core/loading';
import { lookOf, Scene3D, THICKNESS, type Look } from '../render/scene3d';
import { readBlend } from '../render/sceneFiles';
import { bumpLoaded } from './assets';
import { getSetting } from '../editor/settingsStore';
import type { FrameCtx, GenDef } from './types';

interface Slot {
  file: string;
  scene?: BlenderScene;
  gpu?: Scene3D;
  error?: string;
  ready: boolean;
  used: number;
  p: Promise<void>;
}
const slots = new Map<string, Slot>();
let tick = 0;
const KEEP = 3; // scenes on the GPU at once

function evict() {
  const ready = [...slots.values()].filter((s) => s.ready).sort((a, b) => a.used - b.used);
  while (ready.length > KEEP) {
    const s = ready.shift()!;
    s.gpu?.dispose();
    slots.delete(s.file);
  }
}

/** the scene of a .blend of the project, once loaded (starts loading it the first time asked; `bumpLoaded` tells the editor when it lands) */
export function sceneSlot(file: string): Slot {
  let s = slots.get(file);
  if (s) { s.used = ++tick; return s; }
  const slot: Slot = { file, ready: false, used: ++tick, p: Promise.resolve() };
  const end = loadStarted('3D scenes');
  slot.p = (async () => {
    try {
      const { scene, base } = await readBlend(file);
      const cv = document.createElement('canvas');
      cv.width = 16; cv.height = 16;
      const gpu = new Scene3D(cv, { shadowMap: getSetting('3d.shadowMap'), ao: getSetting('3d.ao') }); // Settings → Stages → 3D
      await gpu.load(scene, base);
      slot.scene = scene; slot.gpu = gpu; slot.ready = true;
    } catch (e: any) {
      slot.error = String(e?.message ?? e);
      console.error(`[phantasma] 3D scene ${file}: ${slot.error}`);
    } finally {
      end();
      bumpLoaded();
      evict();
    }
  })();
  slots.set(file, slot);
  return slot;
}

/** a render loads every scene its clips use first */
export async function preloadScenes(uses: { gen?: string; params: Record<string, unknown> }[]): Promise<string[]> {
  const files = [...new Set(uses.filter((u) => u.gen === SCENE3D_GEN).map((u) => String(u.params.file ?? '')).filter(Boolean))];
  await Promise.all(files.map((f) => sceneSlot(f).p));
  return files.flatMap((f) => { const s = slots.get(f); return s?.ready ? [] : [`${f}: ${s?.error ?? 'not loaded'}`]; });
}

const cameraIndex = (sc: BlenderScene, name: string): number | null => {
  if (!name) return null;
  const i = sc.meta.objects.findIndex((o) => o.kind === 'camera' && o.name === name);
  return i < 0 ? null : i;
};

/** draw `frame` of the scene through `camera` (a name, '' = the scene's own) into the slot's canvas at about `px` pixels across */
function render(slot: Slot, frame: number, camera: string, px: number, look?: Look): HTMLCanvasElement | null {
  const sc = slot.scene, gpu = slot.gpu;
  if (!sc || !gpu) return null;
  const info = sc.meta.scene;
  const ar = aspectOf(info);
  const w = Math.max(16, Math.min(2048, Math.round(px)));
  const h = Math.max(16, Math.round(w / ar));
  const cv = gpu.canvas;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const f = Math.max(info.frameStart, Math.min(info.frameEnd, frame));
  gpu.draw({ frame: f, camera: cameraIndex(sc, camera), shadows: true, look });
  return cv;
}

const note = (ctx: CanvasRenderingContext2D, f: FrameCtx, text: string, bad: boolean) => {
  ctx.fillStyle = '#12141a';
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = bad ? '#ff8a8a' : '#8a91a3';
  ctx.font = `${Math.round(f.H / 22)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, f.W / 2, f.H / 2);
};

export const scene3dGen: GenDef = {
  id: SCENE3D_GEN,
  name: '3D scene',
  category: 'fill',
  hidden: true,
  params: [
    { key: 'file', label: 'Blender file', type: 'text', default: '', static: true, group: '3D scene', hint: 'the .blend, in the project' },
    { key: 'camera', type: 'text', default: '', static: true, group: '3D scene', hint: 'a camera object by name; empty: the scene’s own (the cameras bound to its markers, else the scene camera)' },
    { key: 'in', label: 'In (frame)', type: 'number', default: 1, min: -100000, max: 1000000, step: 1, static: true, group: '3D scene', hint: 'the first frame shown (crop it in the storyboard; change the range in the 3D stage)' },
    { key: 'out', label: 'Out (frame)', type: 'number', default: 2, min: -100000, max: 1000000, step: 1, static: true, group: '3D scene', hint: 'where it stops: the first frame not shown' },
    { key: 'from', type: 'number', default: 1, min: -100000, max: 1000000, step: 1, static: true, group: '3D scene', hint: 'the range it was made with: it can be cropped inside it, never extended past it' },
    { key: 'to', type: 'number', default: 2, min: -100000, max: 1000000, step: 1, static: true, group: '3D scene' },
    { key: 'fps', label: 'Frames per second', type: 'number', default: 24, min: 1, max: 240, step: 0.001, static: true, group: '3D scene', hint: 'the scene’s frame rate: the clip plays at it' },
    { key: 'shaded', label: 'Shaded', type: 'bool', default: true, static: true, group: '3D scene · look', hint: 'off: each material’s colour as it is, no shading' },
    { key: 'light', label: 'Scene light', type: 'bool', default: true, static: true, group: '3D scene · look', hint: 'the scene’s lights and shadows; off (and shaded): a soft light from the camera' },
    { key: 'outline', label: 'Outline', type: 'bool', default: false, static: true, group: '3D scene · look', hint: 'an ink line round each object' },
    { key: 'outlineBy', label: 'Outline by', type: 'select', default: 'group', options: ['group', 'object'], static: true, group: '3D scene · look', hint: 'group: a parent and all its parts are one (a bookshelf’s boxes) · object: every mesh on its own' },
    { key: 'thickness', label: 'Outline thickness', type: 'number', default: 1, min: THICKNESS.min, max: THICKNESS.max, step: 0.1, static: true, group: '3D scene · look', hint: '1 is a fine line' },
    { key: 'wire', label: 'Wireframe', type: 'bool', default: false, static: true, group: '3D scene · look', hint: 'the meshes’ edges over the picture' },
    { key: 'random', label: 'Random colours', type: 'bool', default: false, static: true, group: '3D scene · look', hint: 'a colour for each object instead of its materials’' },
    { key: 'randomBy', label: 'Colours by', type: 'select', default: 'group', options: ['group', 'object'], static: true, group: '3D scene · look', hint: 'group: a parent and all its parts share a colour · object: every mesh its own' },
    { key: 'fit', type: 'select', default: 'contain', options: ['contain', 'cover'], static: true, group: '3D scene', hint: 'the camera’s frame inside the picture: all of it, or filling it' },
  ],
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
    const file = String(p.file ?? '');
    if (!file) return;
    const slot = sceneSlot(file);
    if (!slot.ready) { note(ctx, f, slot.error ?? 'reading the 3D scene…', !!slot.error); return; }
    const a = Number(p.in), b = Math.max(a + 1, Number(p.out));
    const fr = Math.min(b - 1, Math.floor(a + Math.max(0, f.layerT) * (Number(p.fps) || f.fps) + 1e-6));
    const ar = aspectOf(slot.scene!.meta.scene);
    let dw = f.W, dh = f.W / ar;
    if ((dh > f.H) === (p.fit !== 'cover')) { dh = f.H; dw = f.H * ar; }
    const m = ctx.getTransform();
    const cv = render(slot, fr, String(p.camera ?? ''), dw * Math.hypot(m.a, m.b), lookOf(p));
    if (cv) ctx.drawImage(cv, (f.W - dw) / 2, (f.H - dh) / 2, dw, dh);
  },
};

// ---- thumbnails: the first frame of a clip, once the scene is there --------------------------------------------------------

const thumbs = new Map<string, string>();
/** a small picture of the clip's first frame (a data URL), or undefined while its scene is loading (it loads on the first ask) */
export function sceneThumb(l: Layer): string | undefined {
  if (!isScenePic(l)) return undefined;
  const file = String(l.params.file ?? '');
  if (!file) return undefined;
  const slot = sceneSlot(file);
  if (!slot.ready) return undefined;
  const a = Number(l.params.in), cam = String(l.params.camera ?? ''), look = lookOf(l.params);
  const px = getSetting('3d.thumbSize'), q = getSetting('3d.thumbQuality'); // Settings → Stages → 3D
  const key = `${file}|${a}|${cam}|${JSON.stringify(look)}|${slot.scene!.meta.objects.length}|${px}|${q}`;
  let t = thumbs.get(key);
  if (t) return t;
  try {
    const cv = render(slot, a, cam, px, look);
    if (cv) { t = cv.toDataURL('image/jpeg', q / 100); thumbs.set(key, t); if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value!); }
  } catch { /* no picture */ }
  return t;
}
