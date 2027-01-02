// A 3D scene as a picture of the storyboard: the 3D stage copies a range of a .blend's frames as JSON, the storyboard pastes
// it as a clip of the `scene3d` generator on a Pictures track (src/gen/scene3d.ts draws it). Pure: no DOM, no React.
//
// The clip's params say which frames it shows: `in` .. `out` (a Blender frame number; `out` is where it stops, the frame
// *after* the last one shown, like a marker's cut). Its length on the timeline is (out − in) / fps seconds, played at the
// scene's own frame rate. `from` .. `to` is the range it was made with: the clip can be cropped inside that, never
// extended past it (the 3D stage is where the range itself is changed).
import type { Layer } from './types';

export const SCENE3D_GEN = 'scene3d';
/** the `phantasma` tag of the clipboard's JSON */
export const SCENE3D_TAG = 'scene3d';

/** what the 3D stage puts on the clipboard */
export interface Scene3DClip {
  /** the .blend, project-relative */
  file: string;
  /** first frame shown, and the frame the range ends at (the first one not shown) */
  in: number;
  out: number;
  /** the scene's frames per second */
  fps: number;
  /** a camera object's name; absent: the scene's own (the marker-bound camera, else the scene camera) */
  camera?: string;
  /** a label for the clip (the shot's name, or the file's) */
  name?: string;
}

/** the JSON text of a range (what Copy puts on the clipboard) */
export function clipJson(c: Scene3DClip): string {
  return JSON.stringify({ phantasma: SCENE3D_TAG, v: 1, ...c }, null, 1);
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** the range in some pasted text, or null when it is not one (anything else on the clipboard is somebody else's business) */
export function parseClip(text: string): Scene3DClip | null {
  const t = text.trim();
  if (!t.startsWith('{') || !t.includes(SCENE3D_TAG)) return null;
  let j: any;
  try { j = JSON.parse(t); } catch { return null; }
  if (!j || j.phantasma !== SCENE3D_TAG || typeof j.file !== 'string' || !j.file) return null;
  const a = num(j.in), b = num(j.out), fps = num(j.fps);
  if (a === null || b === null || fps === null || fps <= 0 || b <= a) return null;
  const c: Scene3DClip = { file: j.file, in: Math.round(a), out: Math.round(b), fps };
  if (typeof j.camera === 'string' && j.camera) c.camera = j.camera;
  if (typeof j.name === 'string' && j.name.trim()) c.name = j.name.trim();
  return c;
}

/** seconds a range lasts on the timeline */
export const clipSeconds = (c: { in: number; out: number; fps: number }) => Math.max(0, (c.out - c.in) / c.fps);

/** a layer of the scene3d generator */
export const isScenePic = (l: Layer): boolean => l.kind === 'gen' && l.gen === SCENE3D_GEN;

/** the frames a scene picture shows (and the range it can be cropped inside); null for any other clip */
export interface SceneRange { file: string; in: number; out: number; from: number; to: number; fps: number; camera: string }
export function sceneRange(l: Layer): SceneRange | null {
  if (!isScenePic(l)) return null;
  const p = l.params;
  const n = (k: string, d: number) => (typeof p[k] === 'number' && Number.isFinite(p[k] as number) ? (p[k] as number) : d);
  const a = n('in', 1);
  const fps = Math.max(1e-3, n('fps', 24));
  return { file: String(p.file ?? ''), in: a, out: Math.max(a, n('out', a + 1)), from: Math.min(a, n('from', a)), to: Math.max(n('out', a + 1), n('to', a + 1)), fps, camera: String(p.camera ?? '') };
}
