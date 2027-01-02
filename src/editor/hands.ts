// The pointer over a view one moves about in and moves things in: the POC's three views, the 3D stage's free camera. A view says in one place what a
// press here, with these keys, would do (`plan`), and both come from that: the pointer that is shown and what then happens. So the pointer never lies.
//
//   ⌘ / Ctrl held     moves the view, whatever is under the pointer: it goes where the pointer goes, no button pressed, until the key is let go. (With
//                     the button it is the same. A press while it is held ends it.) A view can give Alt a move of its own that goes like this too
//   a press, a drag   what the view says: select, place, move what is there
//   two fingers       move the view; a pinch zooms it, as ⌘ / Ctrl + wheel does
import { useEffect, useRef } from 'react';
import { wheelZoom } from './wheelZoom';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** a pointer of our own: black lines with a white rim, seen on anything */
const drawn = (d: string, or: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke="#fff" stroke-width="4.6"/><path d="${d}" stroke="#000" stroke-width="1.9"/></svg>`)}") 13 13, ${or}`;
export const CURSORS = {
  plain: 'default',
  /** a click selects; it places */
  select: 'crosshair', place: 'crosshair',
  /** …and goes with what is selected */
  add: drawn('M12 3v6.5M12 14.5V21M3 12h6.5M14.5 12H21M20 17v6M17 20h6', 'copy'),
  /** it can be taken hold of; it is held */
  grab: 'grab', grabbing: 'grabbing',
  /** around a point; in place */
  orbit: drawn('M21 8.5A9 9 0 1 0 22 14M21.6 3.6L21 8.5L16.2 7.8M13 12.4v1.2M12.4 13h1.2', 'all-scroll'),
  pivot: drawn('M3.5 11.5A11.5 11.5 0 0 0 22.5 11.5M3 16.2L3.5 11.5L8 12.6M23 16.2L22.5 11.5L18 12.6M13 7.4v1.2M12.4 8h1.2', 'ew-resize'),
  /** a click opens it */
  open: 'pointer',
  /** nothing can be done with this tool here */
  no: 'not-allowed',
} as const;
export type Look = keyof typeof CURSORS;

export interface Keys { /** ⌘ or Ctrl */ cmd: boolean; shift: boolean; alt: boolean; space: boolean }
/** a place in the view, in its pixels (`cx`, `cy`: the window's), what is there, and the keys and button that are held */
export interface Spot { x: number; y: number; cx: number; cy: number; el: Element; k: Keys; button: number; /** the press that opens a menu */ menu: boolean }
export interface Plan<D> {
  look: Look;
  /** what moving the pointer takes hold of (null: nothing after all) */
  drag?: () => D | null;
  /** so too with no button pressed, while its key is held */
  hover?: boolean;
  /** as soon as the button is pressed, not when the pointer has moved */
  now?: boolean;
  /** how far that is, in pixels */
  slack?: number;
}
export interface Hands<D, P extends Plan<D> = Plan<D>> {
  plan: (p: Spot) => P;
  /** pressed, before anything else: true when that was all it did */
  press?: (p: Spot) => boolean;
  /** pressed and let go in one place */
  click?: (p: Spot) => void;
  /** nothing is held (null: the pointer is not over the view) */
  rest?: (p: Spot | null, plan: P | null) => void;
  /** what is held moves; it can change what the pointer looks like */
  move: (d: D, p: Spot) => Look | void;
  up: (d: D, p: Spot, gone: boolean) => void;
  /** two fingers, or a wheel: how far what is shown is to go, in pixels */
  pan: (dx: number, dy: number, p: Spot) => void;
  /** a pinch, or ⌘ / Ctrl + wheel: how many times larger, about this place */
  zoom: (k: number, p: Spot) => void;
  /** Alt + wheel */
  lens?: (k: number) => void;
  /** a wheel step, before anything else: true when that was all it did */
  wheel?: (dy: number) => boolean;
  /** the view is not to be touched now */
  off?: () => boolean;
}

// ---- a camera's keys, the same wherever one is moved ---------------------------------------------------------------------------------------

export type Turn = 'orbit' | 'pan' | 'pivot';
/** ⌘ / Ctrl: around a point. Alt: in place. Shift: along (no key: `or`) */
export const turnOf = (k: Keys, or: Turn): Turn => (k.cmd ? 'orbit' : k.alt ? 'pivot' : k.shift ? 'pan' : or);
/** Shift with ⌘ or Alt: a tenth */
export const fineOf = (k: Keys, how: Turn) => (k.shift && how !== 'pan' ? 0.1 : 1);
export const TURNS: Record<Turn, Look> = { orbit: 'orbit', pan: 'grab', pivot: 'pivot' };

// ---- the hand ------------------------------------------------------------------------------------------------------------------------------

/** how far the pointer goes before it is a move, in pixels */
const SLACK = 4;
/** …and how long a key is held before it takes hold (ms): ⌘Z on the way somewhere does not (what it would take is kept from when it went down) */
const HOLD = 120;
/** a zoom's rate per wheel unit. A pinch sends small steps, a hundred for each time the fingers' distance grows e-fold: this goes half as far again.
 *  A wheel's notch is one big step */
const PINCH = 0.015, NOTCH = 0.01, LENS = 0.004;
/** wheel steps closer together than this (ms) are one gesture: a scroll that runs on is not a zoom because ⌘ went down meanwhile */
const STREAM = 150;
const HELD: Partial<Record<Look, Look>> = { grab: 'grabbing' };
const TAKES = new Set(['Meta', 'Control', 'Alt']), QUIET = new Set(['Shift', 'CapsLock', 'Fn']);
/** the view that holds something: the others keep still, as the pointer can cross them */
let holder: Element | null = null;
const clamp = (x: number, m: number) => Math.max(-m, Math.min(m, x));

/** `skip`: what lies in the view and is no part of it (its buttons). What is held is in the ref it returns */
export function useHands<D, P extends Plan<D> = Plan<D>>(wrap: React.RefObject<HTMLElement | null>, hands: Hands<D, P>, skip = '[data-ui]') {
  const live = useRef(hands), held = useRef<D | null>(null);
  live.current = hands;
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let keys: Keys = { cmd: false, shift: false, alt: false, space: false }, ctrl = false;
    /** where the pointer is (null: not over the view) */
    let last: { cx: number; cy: number } | null = null;
    /** where a key that takes hold went down: from there the pointer has to move */
    let ready: Spot | null = null, since = 0;
    let press: { p: Spot; plan: P; id: number } | null = null;
    let drag: { d: D; by: 'button' | 'cmd' | 'alt'; look: Look; p: Spot } | null = null;
    const off = () => !!live.current.off?.();
    const inside = (t: EventTarget | null): t is Element => t instanceof Element && el.contains(t) && !t.closest(skip);
    const read = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => { ctrl = e.ctrlKey; keys = { cmd: e.metaKey || e.ctrlKey, shift: e.shiftKey, alt: e.altKey, space: keys.space }; };
    const spot = (cx: number, cy: number, t: EventTarget | null, button = 0): Spot => { const r = el.getBoundingClientRect(); return { x: cx - r.left, y: cy - r.top, cx, cy, el: t instanceof Element ? t : el, k: keys, button, menu: false }; };

    const show = (look: Look) => {
      if (el.style.cursor !== CURSORS[look]) el.style.cursor = CURSORS[look];
      // (what is held keeps its pointer wherever that goes)
      document.body.classList.toggle('hands-on', !!drag);
      document.body.style.cursor = drag ? CURSORS[look] : '';
    };
    const rest = (p: Spot) => { const plan = live.current.plan(p); show(plan.look); live.current.rest?.(p, plan); };
    const leave = () => { ready = null; if (!last) return; last = null; live.current.rest?.(null, null); };
    /** the keys, the tool or the view changed under a pointer that did not move */
    const again = () => {
      if (off()) { el.style.cursor = ''; return; }
      if (drag || press || !last) return;
      const t = document.elementFromPoint(last.cx, last.cy);
      if (inside(t)) rest(spot(last.cx, last.cy, t)); else leave();
    };
    let due = 0;
    const later = () => { cancelAnimationFrame(due); due = requestAnimationFrame(again); };

    const start = (plan: P, p: Spot, by: 'button' | 'cmd' | 'alt'): boolean => {
      const d = plan.drag?.() ?? null;
      ready = null;
      if (d === null) return false;
      drag = { d, by, look: HELD[plan.look] ?? plan.look, p };
      holder = el;
      held.current = d;
      show(drag.look);
      return true;
    };
    const move = (p: Spot) => {
      if (!drag) return;
      drag.p = p;
      const look = live.current.move(drag.d, p);
      if (look && drag) show((drag.look = HELD[look] ?? look));
    };
    const finish = (gone: boolean, p?: Spot) => {
      if (!drag) return;
      const { d, p: was } = drag;
      drag = null; held.current = null; ready = null; holder = null;
      show('plain');
      live.current.up(d, p ?? { ...was, k: keys }, gone);
      later();
    };

    const onMove = (e: PointerEvent) => {
      read(e);
      if (drag && drag.by !== 'button' && !keys[drag.by]) finish(false); // (its key was let go where that was not seen)
      if (last && (drag || press)) last = { cx: e.clientX, cy: e.clientY };
      if (drag) { move(spot(e.clientX, e.clientY, e.target)); if (drag.by !== 'button') e.stopPropagation(); return; }
      if (press) {
        if (e.pointerId !== press.id || Math.hypot(e.clientX - press.p.cx, e.clientY - press.p.cy) < (press.plan.slack ?? SLACK)) return;
        const { plan, p } = press;
        press = null;
        if (start(plan, p, 'button')) move(spot(e.clientX, e.clientY, e.target));
        return;
      }
      if (off()) { if (el.style.cursor) el.style.cursor = ''; return; }
      if (holder || !inside(e.target)) { leave(); return; }
      last = { cx: e.clientX, cy: e.clientY };
      if (e.buttons) return;
      const p = spot(e.clientX, e.clientY, e.target), by = keys.cmd ? 'cmd' : keys.alt ? 'alt' : null;
      if (ready && by && e.timeStamp - since >= HOLD && Math.hypot(p.cx - ready.cx, p.cy - ready.cy) >= SLACK) {
        const from = { ...ready, k: keys }, plan = live.current.plan(from);
        if (plan.hover && start(plan, from, by)) { move(p); e.stopPropagation(); return; }
      }
      rest(p);
    };
    const take = (id: number) => { try { el.setPointerCapture(id); } catch { /* (it is gone already) */ } };
    /** a press while a key holds something, wherever that is: the button holds it from here on, and letting go of that puts it down */
    const onAny = (e: PointerEvent) => { if (!drag || drag.by === 'button') return; drag.by = 'button'; take(e.pointerId); e.preventDefault(); e.stopPropagation(); };
    const onDown = (e: PointerEvent) => {
      if (drag || press || holder || off() || !inside(e.target)) return;
      read(e);
      take(e.pointerId);
      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
      last = { cx: e.clientX, cy: e.clientY }; ready = null;
      const p = { ...spot(e.clientX, e.clientY, e.target, e.button), menu: e.button === 2 || (IS_MAC && e.button === 0 && e.ctrlKey) };
      if (live.current.press?.(p)) return;
      const plan = live.current.plan(p);
      if (plan.now) { if (!start(plan, p, 'button')) later(); return; }
      press = { p, plan, id: e.pointerId };
      show(HELD[plan.look] ?? plan.look);
    };
    const onUp = (e: PointerEvent) => {
      const gone = e.type === 'pointercancel';
      if (drag?.by === 'button') { read(e); finish(gone, spot(e.clientX, e.clientY, e.target)); return; }
      if (!press || e.pointerId !== press.id) return;
      const { p } = press;
      press = null;
      if (!gone) live.current.click?.(p);
      later();
    };
    const onKey = (e: KeyboardEvent) => {
      const down = e.type === 'keydown', t = e.target as HTMLElement | null, was = keys;
      read(e);
      if (e.code === 'Space') keys = { ...keys, space: down && !t?.closest?.('input, textarea, select, [contenteditable]') };
      if (down && e.repeat) return;
      if (e.key === 'Alt' && last && !off()) e.preventDefault(); // (on Windows it goes to the browser's menu)
      if (down && TAKES.has(e.key)) { since = e.timeStamp; const el_ = last && !drag && !press && !off() ? document.elementFromPoint(last.cx, last.cy) : null; ready = last && inside(el_) ? spot(last.cx, last.cy, el_) : null; }
      // (⌘Z is not a hand: any other key lets go, and takes hold of nothing until the key is pressed anew)
      else if (down && !QUIET.has(e.key)) { ready = null; if (drag && drag.by !== 'button') finish(false); }
      if (drag && drag.by !== 'button' && !keys[drag.by]) finish(false);
      if (drag) { if (was.cmd !== keys.cmd || was.shift !== keys.shift || was.alt !== keys.alt) move({ ...drag.p, k: keys }); return; }
      if (last) later();
    };
    const onBlur = () => { keys = { cmd: false, shift: false, alt: false, space: false }; ctrl = false; ready = null; if (drag && drag.by !== 'button') finish(false); later(); };
    const onLeave = () => { if (!drag && !press) leave(); };

    const stream = { t: -1e9, kind: 'pan' as 'pan' | 'zoom' | 'lens', pinch: false };
    const onWheel = (e: WheelEvent) => {
      if (off() || (e.target as Element).closest(skip)) return;
      e.preventDefault();
      // a pinch comes as Ctrl + wheel, with no Ctrl pressed
      const pinch = e.ctrlKey && !ctrl, on = e.timeStamp - stream.t < STREAM && !stream.pinch;
      const kind = pinch ? (e.altKey && live.current.lens ? 'lens' : 'zoom') : on ? stream.kind : e.altKey && live.current.lens ? 'lens' : e.ctrlKey || e.metaKey ? 'zoom' : 'pan';
      Object.assign(stream, { t: e.timeStamp, kind, pinch });
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
      let dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (live.current.wheel?.(dy)) return;
      if (kind === 'pan') {
        if (drag && drag.by !== 'button') return; // (it runs on while something is held already)
        if (e.shiftKey && !dx) { dx = dy; dy = 0; }
        live.current.pan(-dx, -dy, spot(e.clientX, e.clientY, e.target));
      } else {
        ready = null;
        if (drag && drag.by !== 'button') finish(false);
        if (kind === 'zoom') live.current.zoom(wheelZoom(clamp(dy, 50), pinch ? PINCH : NOTCH), spot(e.clientX, e.clientY, e.target)); else live.current.lens!(Math.exp(-clamp(dy, 40) * LENS));
      }
      later();
    };
    // Safari tells a pinch as a gesture of its own
    let scale = 1;
    const onPinch = (e: any) => {
      if (off() || (e.target as Element).closest(skip)) return;
      e.preventDefault();
      if (e.type === 'gesturestart') { scale = 1; return; }
      live.current.zoom(wheelZoom(-100 * Math.log(e.scale / scale), PINCH), spot(e.clientX, e.clientY, e.target));
      scale = e.scale;
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerdown', onAny, true);
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp, true); window.addEventListener('pointercancel', onUp, true);
    el.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onPinch); el.addEventListener('gesturechange', onPinch);
    return () => {
      finish(true);
      cancelAnimationFrame(due);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', onAny, true);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp, true); window.removeEventListener('pointercancel', onUp, true);
      el.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onPinch); el.removeEventListener('gesturechange', onPinch);
    };
  }, [wrap, skip]);
  return held;
}
