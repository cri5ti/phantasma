// Zoom + pan for the preview: trackpad pinch (Chrome/Edge/Firefox send it as ctrl+wheel, Safari as gesture events),
// ctrl/⌘+mouse wheel, two-finger scroll or drag to pan while zoomed. The transform is written straight to the DOM so
// the (heavy) Player never re-renders while you zoom; React only hears whether we're zoomed (for the 100% button).
// Zooming out past fit (`min` below 1) leaves room around the picture, for masks and handles outside the frame. Gestures
// snap hard: the zoom sticks to fit within ±SNAP_FIT of it, and a zoomed-out picture sticks to the middle and to the
// edges of the viewport. The gesture itself is kept unsnapped (`st`), so the snap is a detent you push through.
import { useCallback, useEffect, useRef, useState } from 'react';
import { wheelZoom } from './wheelZoom';

export const ZOOM_MAX = 8;
/** the edit view can zoom out this far past fit (room around the frame for masks and handles) */
export const ZOOM_MIN = 0.2;
const MAX = ZOOM_MAX;
// don't start a pan from things you click
const INTERACTIVE = 'button, input, select, textarea, a, .peek';
/** the zoom sticks to fit while the gesture is within this fraction of it */
const SNAP_FIT = 0.12;
/** a zoomed-out picture sticks to the centre / the viewport's edges within this many px */
const SNAP_PX = 22;
/** a wheel gesture pauses this long (ms) before the next one starts from what is shown */
const GESTURE_GAP = 350;

/** `min` below 1 lets the view zoom out past fit (room around the picture for the transform HUD), centred */
export function useZoomPan(min = 1) {
  const minRef = useRef(min);
  minRef.current = min;
  const viewRef = useRef<HTMLDivElement>(null);   // clipping viewport (its box = the unzoomed picture area)
  const zoomRef = useRef<HTMLDivElement>(null);   // transformed content
  const twinRef = useRef<HTMLDivElement>(null);   // a second picture of the same size beside it, moved along (compare)
  // the gesture as made (unsnapped) and what is shown (snapped, clamped)
  const st = useRef({ z: 1, x: 0, y: 0 });
  const shown = useRef({ z: 1, x: 0, y: 0 });
  const snapOn = useRef(true);
  const [zoom, setZoomState] = useState(1);

  const apply = useCallback(() => {
    const v = viewRef.current, el = zoomRef.current;
    if (!v || !el) return;
    const s = st.current;
    if (Math.abs(s.z - 1) <= 0.001) Object.assign(s, { z: 1, x: 0, y: 0 });
    const w = v.clientWidth, h = v.clientHeight;
    // the picture stays inside the viewport when zoomed out, and covers it when zoomed in (no panning off into nothing)
    const bound = (size: number): [number, number] => (s.z > 1 ? [size - size * s.z, 0] : [0, size - size * s.z]);
    const [x0, x1] = bound(w), [y0, y1] = bound(h);
    s.x = Math.min(x1, Math.max(x0, s.x));
    s.y = Math.min(y1, Math.max(y0, s.y));
    let z = s.z, x = s.x, y = s.y;
    if (snapOn.current) {
      if (Math.abs(z - 1) < SNAP_FIT) z = 1;
      else if (z < 1) {
        // the picture's edges meet the viewport's, or it sits in the middle
        const stick = (n: number, lo: number, hi: number) => [lo, hi, (lo + hi) / 2].reduce((best, c) => (Math.abs(n - c) < Math.min(SNAP_PX, Math.abs(n - best)) ? c : best), n);
        x = stick(x, x0, x1);
        y = stick(y, y0, y1);
      }
    }
    if (z === 1) { x = 0; y = 0; }
    shown.current = { z, x, y };
    el.style.transform = z === 1 ? '' : `translate(${x}px, ${y}px) scale(${z})`;
    if (twinRef.current) twinRef.current.style.transform = el.style.transform;
    v.classList.toggle('zoomed', z !== 1);
    setZoomState((prev) => (Math.abs(prev - z) > 0.005 || (z === 1) !== (prev === 1) ? z : prev));
  }, []);

  /** the next change starts from what is shown, not from where the unsnapped gesture had got to */
  const settle = useCallback(() => { Object.assign(st.current, shown.current); }, []);

  /** zoom to z keeping the point (clientX, clientY) fixed under the cursor; `free`: below the usual minimum too (1:1), and no snapping */
  const zoomAt = useCallback((z: number, cx: number, cy: number, free = false) => {
    const v = viewRef.current;
    if (!v) return;
    const r = v.getBoundingClientRect();
    const s = st.current;
    // (a view already zoomed out further than allowed now stays so until it is zoomed in or reset)
    const nz = Math.min(MAX, Math.max(free ? 0.05 : Math.min(minRef.current, st.current.z), z));
    const px = cx - r.left, py = cy - r.top;
    s.x = px - ((px - s.x) * nz) / s.z;
    s.y = py - ((py - s.y) * nz) / s.z;
    s.z = nz;
    snapOn.current = !free;
    apply();
  }, [apply]);

  const reset = useCallback(() => {
    Object.assign(st.current, { z: 1, x: 0, y: 0 });
    apply();
  }, [apply]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const onWheel = (e: WheelEvent) => {
      const s = st.current;
      const now = performance.now();
      if (now - lastWheel > GESTURE_GAP) settle();
      lastWheel = now;
      if (e.ctrlKey || e.metaKey) {
        // pinch (ctrl+wheel with small deltas) or ctrl/⌘+mouse wheel (big deltas, clamped)
        e.preventDefault();
        const d = Math.max(-50, Math.min(50, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
        zoomAt(s.z * wheelZoom(d, 0.01), e.clientX, e.clientY);
      } else if (shown.current.z !== 1) {
        // two-finger scroll pans while zoomed in or out
        e.preventDefault();
        const k = e.deltaMode === 1 ? 16 : 1;
        snapOn.current = true;
        s.x -= e.deltaX * k;
        s.y -= e.deltaY * k;
        apply();
      } else {
        // not zoomed: two-finger scroll scrubs the playhead (works in fullscreen too)
        const pl = (window as any).__player as { getCurrentFrame(): number; seekTo(f: number): void } | undefined;
        if (!pl) return;
        e.preventDefault();
        const k = e.deltaMode === 1 ? 16 : 1;
        const d = (Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * k;
        if (now - scrub.t > 250) scrub.f = pl.getCurrentFrame();
        scrub.t = now;
        scrub.f = Math.max(0, scrub.f + d * 0.25);
        pl.seekTo(Math.round(scrub.f));
      }
    };
    const scrub = { f: 0, t: 0 };
    let lastWheel = 0;
    // Safari: trackpad pinch arrives as gesture events
    let base = 1;
    const onGStart = (e: any) => { e.preventDefault(); settle(); base = st.current.z; };
    const onGChange = (e: any) => { e.preventDefault(); zoomAt(base * e.scale, e.clientX, e.clientY); };
    // drag to pan (left button while zoomed, or middle button)
    let drag: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (shown.current.z === 1 || (e.button !== 0 && e.button !== 1)) return;
      // (a transform handle or a mask point takes the left button; the middle one still pans over it)
      if ((e.target as Element).closest?.(e.button === 0 ? `${INTERACTIVE}, .xf-hit, .mask-overlay, .area-overlay` : INTERACTIVE)) return;
      e.preventDefault();
      settle();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      v.setPointerCapture(e.pointerId);
      v.classList.add('panning');
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      snapOn.current = true;
      st.current.x += e.clientX - drag.x;
      st.current.y += e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      apply();
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      v.classList.remove('panning');
    };
    // the viewport resizing (pane splitters, window) → re-clamp the pan
    const ro = new ResizeObserver(() => apply());
    ro.observe(v);
    v.addEventListener('wheel', onWheel, { passive: false });
    v.addEventListener('gesturestart', onGStart as EventListener);
    v.addEventListener('gesturechange', onGChange as EventListener);
    v.addEventListener('pointerdown', onDown);
    v.addEventListener('pointermove', onMove);
    v.addEventListener('pointerup', onUp);
    v.addEventListener('pointercancel', onUp);
    return () => {
      ro.disconnect();
      v.removeEventListener('wheel', onWheel);
      v.removeEventListener('gesturestart', onGStart as EventListener);
      v.removeEventListener('gesturechange', onGChange as EventListener);
      v.removeEventListener('pointerdown', onDown);
      v.removeEventListener('pointermove', onMove);
      v.removeEventListener('pointerup', onUp);
      v.removeEventListener('pointercancel', onUp);
    };
  }, [apply, zoomAt, settle]);

  /** zoom to z about the middle of the viewport (the View menu) */
  const zoomTo = useCallback((z: number, free = false) => {
    const r = viewRef.current?.getBoundingClientRect();
    if (r) zoomAt(z, r.left + r.width / 2, r.top + r.height / 2, free);
  }, [zoomAt]);

  /** the zoom at which a w×h picture, fitted into the viewport, shows one picture pixel per screen pixel */
  const actualSize = useCallback((w: number, h: number) => {
    const v = viewRef.current;
    if (!v || !w || !h) return 1;
    const fit = Math.min(v.clientWidth / w, v.clientHeight / h);
    return 1 / (fit * (window.devicePixelRatio || 1));
  }, []);

  return { viewRef, zoomRef, twinRef, zoom, reset, zoomTo, actualSize };
}
