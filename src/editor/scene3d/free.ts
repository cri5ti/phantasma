// The 3D stage's free camera, the state side: where it is (`cam`, what the picture is drawn through) and where it is going
// (`aim`, what every control changes), the glide between them, flying with the keys, and what a key does. The maths of the moves
// is src/core/freeCam.ts; the pointer is read in FreeCam.tsx.
//
// A control never moves the picture itself: it moves the aim, and the camera eases to it a little behind, as a head on a fluid
// base does, which is what makes a move read as a camera's and not as a viewport's. Glide off: the camera is at the aim at once.
import { aspectOf, cameraAt, sceneBounds } from '../../core/blenderScene';
import {
  blenderSnippet, defaultFree, lookAt, pick, rayThrough, rig, seatOn, stepLens, vfov, withLens, DEG,
  type FreeCam, type V3,
} from '../../core/freeCam';
import { toast } from '../toast';
import { getSetting } from '../settingsStore';
import { lookingCamera, s3, savePose } from './state';

const TAU = 0.075; // s: how long the camera takes to cover most of the way to its aim
const TAU_TRAVEL = 0.22; // …when sent to a camera of the scene (a slow fly-to)

let aim: FreeCam | null = null;
let raf = 0, last = 0, tau = TAU;
let seatName: string | null = null; // the camera the free one was last seated on (Copy for Blender names it)
const keys = new Set<string>();
let saveT = 0;

/** where the camera is going (else, where it is) */
export const aimOf = (): FreeCam | null => aim ?? s3.get().cam;

const mix = (a: FreeCam, b: FreeCam, k: number): FreeCam => ({
  ...b,
  pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k],
  pan: a.pan + (b.pan - a.pan) * k, tilt: a.tilt + (b.tilt - a.tilt) * k, roll: a.roll + (b.roll - a.roll) * k, lens: a.lens + (b.lens - a.lens) * k,
  shiftX: a.shiftX + (b.shiftX - a.shiftX) * k, shiftY: a.shiftY + (b.shiftY - a.shiftY) * k,
});
const arrived = (a: FreeCam, b: FreeCam) =>
  Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]) < 2e-4 && Math.abs(a.pan - b.pan) < 2e-5 && Math.abs(a.tilt - b.tilt) < 2e-5 &&
  Math.abs(a.roll - b.roll) < 2e-5 && Math.abs(a.lens - b.lens) < 0.005 && Math.abs(a.shiftX - b.shiftX) < 1e-5 && Math.abs(a.shiftY - b.shiftY) < 1e-5;

/** how fast the keys fly the camera, m/s: the speed set (the wheel, kept per project), else the default speed (Settings →
 *  Stages → 3D), else a tenth of the scene's size a second */
export function flySpeed(): number {
  const u = s3.get();
  if (u.speed > 0) return u.speed;
  const def = getSetting('3d.flySpeed');
  if (def > 0) return def;
  const b = u.scene ? sceneBounds(u.scene, u.frame) : null;
  return b ? Math.max(0.2, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) / 10) : 1;
}

const FLY: Record<string, [dolly: number, truck: number, pedestal: number]> = {
  KeyW: [1, 0, 0], KeyS: [-1, 0, 0], KeyD: [0, 1, 0], KeyA: [0, -1, 0], KeyE: [0, 0, 1], KeyQ: [0, 0, -1],
};
const modOf = (e: { shiftKey: boolean; altKey: boolean }) => (e.altKey ? 0.1 : e.shiftKey ? 4 : 1);
let flyMod = 1;

function tick(now: number) {
  raf = 0;
  const u = s3.get();
  if (!u.free || !u.cam || !aim) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
  last = now;
  if (u.flying && keys.size) {
    let dl = 0, tr = 0, pe = 0;
    for (const k of keys) { const m = FLY[k]; if (m) { dl += m[0]; tr += m[1]; pe += m[2]; } }
    const v = flySpeed() * flyMod * dt;
    if (dl || tr || pe) aim = rig(aim, dl * v, tr * v, pe * v);
  }
  const next = u.glide ? mix(u.cam, aim, 1 - Math.exp(-dt / tau)) : aim;
  const done = !u.glide || arrived(next, aim);
  s3.set({ cam: done ? aim : next });
  if (done) { tau = TAU; saveSoon(); }
  if (!done || (u.flying && keys.size)) raf = requestAnimationFrame(tick);
}
function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }

function saveSoon() {
  clearTimeout(saveT);
  saveT = window.setTimeout(() => { const u = s3.get(); if (u.file) savePose(u.file, u.cam); }, 400);
}

/** send the camera to `c` (snap: at once; travel: a slow fly there) */
export function aimAt(c: FreeCam, o: { snap?: boolean; travel?: boolean } = {}) {
  aim = c;
  if (o.travel) tau = TAU_TRAVEL;
  if (o.snap || !s3.get().cam) { s3.set({ cam: c }); saveSoon(); return; }
  kick();
}

/** change where the camera is going; the moves are in src/core/freeCam.ts */
export function edit(fn: (c: FreeCam) => FreeCam, o: { snap?: boolean } = {}) {
  const c = aimOf();
  if (!c || !s3.get().free) return;
  aimAt(fn(c), o);
}

// ---- on and off, seating ---------------------------------------------------------------------------------------------------

/** the camera the picture is looking through now, as a free one; or one standing outside the scene when it has no camera */
function seatPose(index: number | null): FreeCam {
  const u = s3.get(), sc = u.scene!;
  const at = index ?? lookingCamera(u);
  const cam = at === null ? null : cameraAt(sc, at, u.frame);
  seatName = at === null ? null : sc.meta.objects[at].name;
  return cam ? seatOn(cam) : defaultFree(sceneBounds(sc, u.frame), getSetting('3d.lens'));
}

/** put the free camera where a camera of the scene is (none given: the one looking now), flying there */
export function seat(index: number | null = null) {
  const u = s3.get();
  if (!u.scene) return;
  const c = seatPose(index);
  s3.set({ pivot: null });
  if (!u.free) { s3.set({ free: true }); aimAt(c, { snap: true }); } else aimAt(c, { travel: true });
  toast(seatName ? `Free camera on ${seatName}` : 'Free camera');
}

export function enterFree() {
  const u = s3.get();
  if (!u.scene || u.free) return;
  const c = u.cam ?? seatPose(null);
  s3.set({ free: true });
  aimAt(c, { snap: true });
  toast('Free camera — hold ⌘: orbit · ⇧ drag: pan · drag or hold ⌥: turn in place · pinch: dolly · hold the right button + W A S D Q E: fly · V: back');
}

export function leaveFree() {
  if (!s3.get().free) return;
  keys.clear();
  s3.set({ free: false, flying: false });
  aim = null;
}
export const toggleFree = () => (s3.get().free ? leaveFree() : enterFree());

// ---- single moves ----------------------------------------------------------------------------------------------------------

export const setField = (k: 'x' | 'y' | 'z' | 'pan' | 'tilt' | 'roll' | 'lens', v: number) =>
  edit((c) => {
    if (k === 'x') return { ...c, pos: [v, c.pos[1], c.pos[2]] };
    if (k === 'y') return { ...c, pos: [c.pos[0], v, c.pos[2]] };
    if (k === 'z') return { ...c, pos: [c.pos[0], c.pos[1], v] };
    if (k === 'lens') return withLens(c, v);
    return { ...c, [k]: v * DEG };
  }, { snap: true });

/** the horizon level again */
export const level = () => edit((c) => ({ ...c, roll: 0 }));

/** turn toward the pivot (the camera stays) */
export function lookAtPivot() {
  const p = s3.get().pivot;
  if (p) edit((c) => lookAt(c, p));
}

export const setPivot = (p: V3 | null) => s3.set({ pivot: p });

/** what is at a place of the picture (0…1 from its top left): the distance in front of the camera, or null (nothing there) */
export function depthAt(nx: number, ny: number): number | null {
  const u = s3.get();
  if (!u.scene || !u.cam) return null;
  const r = rayThrough(u.cam, aspectOf(u.scene.meta.scene), nx, ny);
  return pick(u.scene, u.frame, r.o, r.d);
}

/** a distance to work with when nothing is under the pointer: a third of the scene's size */
export function farDepth(): number {
  const u = s3.get();
  const b = u.scene ? sceneBounds(u.scene, u.frame) : null;
  return b ? Math.max(1, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]) / 3) : 3;
}

/** the vertical field of view now, radians */
export const fovNow = (): number => { const u = s3.get(); return u.cam && u.scene ? vfov(u.cam, aspectOf(u.scene.meta.scene)) : 0.7; };

export async function copyBlender(): Promise<boolean> {
  const c = aimOf();
  if (!c) return false;
  const text = blenderSnippet(c, seatName ?? undefined);
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  toast(ok ? `Copied: Python for Blender's Text editor that puts ${seatName ? `“${seatName}”` : 'the scene’s camera'} here, with this lens` : 'The clipboard could not be written');
  return ok;
}

// ---- flying and keys -------------------------------------------------------------------------------------------------------

/** the right button went down / up: while it is down W A S D Q E fly the camera */
export function fly(on: boolean) {
  if (s3.get().flying === on) return;
  if (!on) keys.clear();
  s3.set({ flying: on });
  if (on) kick();
}
export function flyWheel(dy: number) { s3.set({ speed: Math.max(0.02, Math.min(50, flySpeed() * Math.exp(-dy * 0.002))) }); }

const NUDGE = 0.01; // m: Alt + an arrow (Shift: ten times that)

/**
 * a key pressed on the stage; true when the free camera used it. V puts the free camera on and off (Shift+V: onto the camera
 * that is looking), and with it on: [ ] stock lenses, H the horizon level, Alt + arrows / Page Up / Page Down nudge by a
 * centimetre, ⌘ Shift C copies Python for Blender, and W A S D Q E fly while the right button is down.
 */
export function freeKey(ev: KeyboardEvent): boolean {
  const u = s3.get();
  if (!u.scene) return false;
  const k = ev.key.toLowerCase();
  const plain = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
  if (plain && k === 'v') { if (ev.shiftKey && u.free) seat(); else toggleFree(); return true; }
  if (!u.free) return false;
  if (u.flying) flyMod = modOf(ev);
  if (u.flying && FLY[ev.code] && plain) { flyMod = modOf(ev); keys.add(ev.code); kick(); return true; }
  if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && !ev.altKey && k === 'c') { void copyBlender(); return true; }
  if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
    const n = NUDGE * (ev.shiftKey ? 10 : 1);
    if (k === 'arrowleft') edit((c) => rig(c, 0, -n, 0));
    else if (k === 'arrowright') edit((c) => rig(c, 0, n, 0));
    else if (k === 'arrowup') edit((c) => rig(c, n, 0, 0));
    else if (k === 'arrowdown') edit((c) => rig(c, -n, 0, 0));
    else if (k === 'pageup') edit((c) => rig(c, 0, 0, n));
    else if (k === 'pagedown') edit((c) => rig(c, 0, 0, -n));
    else return false;
    return true;
  }
  if (!plain) return false;
  if (k === '[') { edit((c) => withLens(c, stepLens(c.lens, -1))); return true; }
  if (k === ']') { edit((c) => withLens(c, stepLens(c.lens, 1))); return true; }
  if (k === 'h') { level(); return true; }
  return false;
}

/** key releases and a lost window stop the flying (attached once, by the stage) */
export function attachFreeKeys(): () => void {
  const up = (e: KeyboardEvent) => { keys.delete(e.code); flyMod = modOf(e); };
  const blur = () => { keys.clear(); if (s3.get().flying) s3.set({ flying: false }); };
  window.addEventListener('keyup', up, true);
  window.addEventListener('blur', blur);
  return () => { window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur); keys.clear(); clearTimeout(saveT); cancelAnimationFrame(raf); raf = 0; };
}

