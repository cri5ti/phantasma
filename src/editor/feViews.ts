// Shared by the morph editor (MorphEditor): the A / B / preview views
// (pan / zoom, lock, remembered per pair) and the draggable splitters.
import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** a view: the source point at the canvas centre + css px per source px */
export interface View { cx: number; cy: number; s: number }
/** a view change, in screen terms (pan by px / zoom about a point), applied to one view or — locked — to every view */
export type ViewOp = (v: View) => View;
export type ViewFn = (op: ViewOp, alt: boolean) => void;
export const panOp = (dx: number, dy: number): ViewOp => (v) => ({ ...v, cx: v.cx - dx / v.s, cy: v.cy - dy / v.s });
/** zoom by k about the screen point (ox, oy) from the canvas centre: the source point there stays put */
export const zoomOp = (k: number, ox: number, oy: number): ViewOp => (v) => {
  const s = Math.max(0.2, Math.min(60, v.s * k));
  return { s, cx: v.cx + ox / v.s - ox / s, cy: v.cy + oy / v.s - oy / s };
};
/** view framing a source box in a w × h canvas */
export const frame = (b: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number): View =>
  ({ cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, s: Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)) });

/** trackpad / wheel: scroll pans, Shift+scroll or pinch (ctrl) zooms about the pointer (ox, oy from the canvas centre) */
export function wheelOp(e: React.WheelEvent, ox: number, oy: number): ViewOp {
  const unit = e.deltaMode === 1 ? 16 : 1;
  if (e.shiftKey || e.ctrlKey) {
    // Shift turns a vertical wheel into a horizontal one on some systems: either axis zooms then
    const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit;
    return zoomOp(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.002)), ox, oy);
  }
  return panOp(-e.deltaX * unit, -e.deltaY * unit);
}

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* ignore */ } },
};
export const lsGet = ls.get;
export const lsSet = ls.set;

/** the three views (A, B, preview), remembered under `key`; locked = every gesture moves all of them (Alt flips) */
export function useViews(key: string) {
  const [views, setViews] = useState<(View | null)[]>(() => {
    try {
      const v = JSON.parse(ls.get(key) ?? 'null');
      if (Array.isArray(v) && v.length === 3) return v.map((x) => (x && [x.cx, x.cy, x.s].every(Number.isFinite) ? x : null));
    } catch { /* ignore */ }
    return [null, null, null];
  });
  useEffect(() => {
    const t = setTimeout(() => {
      if (views.every((v) => !v)) ls.set(key, null);
      else ls.set(key, JSON.stringify(views.map((v) => (v ? { cx: +v.cx.toFixed(2), cy: +v.cy.toFixed(2), s: +v.s.toFixed(4) } : null))));
    }, 300);
    return () => clearTimeout(t);
  }, [views, key]);
  const [locked, setLocked] = useState(() => ls.get('mv.fe.lock') === '1');
  const lockRef = useRef(locked);
  lockRef.current = locked;
  // locked: the same relative move on every view (offsets set while unlocked are kept)
  const viewFn = (i: number): ViewFn => (op, alt) => setViews((vs) => vs.map((v, k) => (v && (k === i || lockRef.current !== alt) ? op(v) : v)));
  const initView = (i: number, v: View, force = false) => setViews((vs) => (vs[i] && !force ? vs : vs.map((x, k) => (k === i ? v : x))));
  const toggleLock = () => setLocked((l) => { ls.set('mv.fe.lock', l ? '0' : '1'); return !l; });
  return { views, setViews, viewFn, initView, locked, toggleLock };
}

/** splitters: A | B (h = share of the width for A), pictures / preview (v = share of the height for the pictures) */
export function useSplit() {
  const [split, setSplit] = useState<{ h: number; v: number }>(() => {
    try { return { h: 0.5, v: 0.6, ...JSON.parse(ls.get('mv.fe.split') ?? '{}') }; } catch { return { h: 0.5, v: 0.6 }; }
  });
  const bodyRef = useRef<HTMLDivElement>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const dragSplit = (e: React.MouseEvent, k: 'h' | 'v') => {
    e.preventDefault();
    const box = (k === 'h' ? panesRef.current : bodyRef.current)!.getBoundingClientRect();
    let last = split;
    const mv = (ev: MouseEvent) => {
      const f = k === 'h' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      last = { ...last, [k]: Math.min(0.9, Math.max(0.1, f)) };
      setSplit(last);
    };
    const up = () => {
      window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
      ls.set('mv.fe.split', JSON.stringify(last));
    };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  return { split, bodyRef, panesRef, dragSplit };
}

/** an element's size (ResizeObserver) */
export function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 400, h: 300 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return size;
}

/**
 * Cmd / Ctrl + scroll scrubs: the first step of a wheel handler, true when the event was that (`by` gets the distance in
 * px, right / down = forward). A trackpad pinch arrives with ctrlKey too, so Ctrl counts only while the key itself is
 * down. The glide of a swipe that outlasts the key is swallowed rather than panning.
 */
export function useWheelScrub(by: (px: number) => void) {
  const ctrl = useRef(false);
  const last = useRef(-Infinity);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Control') ctrl.current = e.type === 'keydown'; };
    const move = (e: MouseEvent) => { ctrl.current = e.ctrlKey; }; // (pressed while the window wasn't focused)
    const off = () => { ctrl.current = false; };
    window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
    window.addEventListener('mousemove', move, true); window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true);
      window.removeEventListener('mousemove', move, true); window.removeEventListener('blur', off);
    };
  }, []);
  return (e: React.WheelEvent): boolean => {
    const now = e.timeStamp;
    if (e.metaKey || (e.ctrlKey && ctrl.current)) {
      by((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1));
    } else if (e.ctrlKey || e.shiftKey || now - last.current > 100) return false;
    last.current = now;
    return true;
  };
}

/** Space held (Space + drag pans) */
export function useSpace() {
  const space = useRef(false);
  useEffect(() => {
    const d = (e: KeyboardEvent) => { if (e.key === ' ') space.current = e.type === 'keydown'; };
    window.addEventListener('keydown', d);
    window.addEventListener('keyup', d);
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', d); };
  }, []);
  return space;
}

/** Alt / Option held */
export function useAlt() {
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Alt') { e.preventDefault(); setAlt(e.type === 'keydown'); } };
    const move = (e: MouseEvent) => setAlt(e.altKey); // (pressed / let go while the window wasn't focused)
    const off = () => setAlt(false);
    window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
    window.addEventListener('mousemove', move, true); window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true);
      window.removeEventListener('mousemove', move, true); window.removeEventListener('blur', off);
    };
  }, []);
  return alt;
}

/** take over the keyboard while a modal editor is open (captured; the main editor's shortcuts stand down) */
export function useModalKeys(handler: React.MutableRefObject<(e: KeyboardEvent) => void>) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => handler.current(e);
    window.addEventListener('keydown', h, true);
    (window as any).__mvModalKeys = true;
    return () => { window.removeEventListener('keydown', h, true); (window as any).__mvModalKeys = false; };
  }, []);
}

/** typing in a text / number box keeps its keys; checkboxes, sliders and buttons don't (they keep focus after a click) */
export function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'color'].includes((el as HTMLInputElement).type));
}
