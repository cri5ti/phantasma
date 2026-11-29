// Shared by the morph point editors (FaceEditor = landmarks, MeshEditor = manual mesh): the A / B / preview views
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
