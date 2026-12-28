// The full-screen picture / clip viewer of the Plan stage (cards and the AI panel share it): click outside or Esc closes;
// for a clip, "Grab frame" saves the frame shown as a picture.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { imageUrl, isVideoSrc } from '../../core/plan';
import { viewedResult } from '../jobs';
import { grabFrame } from './actions';

/** how long the zoom slider stays after the last zoom, before it fades (ms); with the pointer near it, it stays */
const SLIDER_STAYS = 100;
/** zooming catches at 100%, 200%… when it is this near (a share of the zoom) */
const CATCH = 0.05;
/** the largest zoom: 500% */
const MAX_SCALE = 5;

/** `list` + `onNav`: the arrow keys (←/↑ previous, →/↓ next) step through the list, e.g. the pictures of a chat */
export const Lightbox: React.FC<{ src: string; onClose: () => void; onGrab?: (path: string) => void; list?: string[]; onNav?: (src: string) => void }> = ({ src, onClose, onGrab, list, onNav }) => {
  const at = list ? list.indexOf(src) : -1;
  const step = (d: number) => { if (list && onNav && at >= 0 && list[at + d]) onNav(list[at + d]); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
      if (d && list && onNav) { e.preventDefault(); e.stopPropagation(); step(d); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [src, list, onNav]);
  const vid = useRef<HTMLVideoElement>(null);
  // zoom / pan: trackpad pinch (wheel + ctrlKey) or ctrl/⌘-wheel zooms at the cursor, the slider at the top at the middle
  // of the screen; two-finger scroll pans once zoomed, drag pans, double-click toggles 1× / 2.5×; a drag never counts as
  // a "click outside". `z` is relative to the fitted size; what is shown is the scale as a browser tab counts it
  // (100% = a pixel of the picture on a CSS pixel, which is 2 × 2 of a Retina screen's).
  const root = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const show = (v: typeof view) => { viewRef.current = v; setView(v); };
  const moved = useRef(false);
  /** the fitted picture: its middle on the page, and its scale, 1 = 100% (undefined: not loaded yet) */
  const [fit, setFit] = useState<{ cx: number; cy: number; scale: number }>();
  const fitRef = useRef(fit); fitRef.current = fit;
  const measure = () => {
    const el = pic.current; if (!el) return;
    const w = el.naturalWidth || el.videoWidth, h = el.naturalHeight || el.videoHeight, r = el.getBoundingClientRect(), v = viewRef.current;
    if (!w || !h || !r.width) return;
    setFit({ cx: r.left + r.width / 2 - v.x, cy: r.top + r.height / 2 - v.y, scale: Math.min(r.width / w, r.height / h) / v.z });
  };
  useEffect(() => { show({ z: 1, x: 0, y: 0 }); setFit(undefined); if (pic.current?.complete) requestAnimationFrame(measure); }, [src]);
  useEffect(() => { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }, []);
  const most = (f: typeof fit) => (f ? Math.max(1, MAX_SCALE / f.scale) : MAX_SCALE);

  const [zooming, setZooming] = useState(false);
  const [near, setNear] = useState(false);
  const fade = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(fade.current), []);
  /** zoom, keeping the point of the page (default: the middle of the screen) where it is */
  const zoomTo = (want: number, px = window.innerWidth / 2, py = window.innerHeight / 2) => {
    const v = viewRef.current, f = fitRef.current;
    const z = Math.min(most(f), Math.max(1, want)), k = z / v.z;
    const cx = px - (f?.cx ?? window.innerWidth / 2), cy = py - (f?.cy ?? window.innerHeight / 2);
    show(z <= 1 ? { z, x: 0, y: 0 } : { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k });
    setZooming(true);
    clearTimeout(fade.current);
    fade.current = setTimeout(() => setZooming(false), SLIDER_STAYS);
  };
  /** the zoom, or the whole 100% next to it */
  const caught = (z: number) => {
    const f = fitRef.current;
    if (!f || z <= 1) return z;
    const whole = Math.max(1, Math.round(z * f.scale)) / f.scale;
    return Math.abs(z / whole - 1) < CATCH ? whole : z;
  };
  /** where the pinch really is while the picture is caught: it goes on from there, so it passes through */
  const pinch = useRef({ z: 1, at: 0 });
  useEffect(() => {
    const el = root.current; if (!el) return;
    const w = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const from = e.timeStamp - pinch.current.at < 300 ? pinch.current.z : v.z;
        const z = Math.min(most(fitRef.current), Math.max(1, from * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003))));
        pinch.current = { z, at: e.timeStamp };
        zoomTo(caught(z), e.clientX, e.clientY);
      }
      else if (v.z > 1) show({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    };
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  }, []);
  /** until the button is up, `mv` follows the pointer; the click that ends it is not a "click outside" */
  const follow = (mv?: (m: PointerEvent) => void) => {
    const up = () => { if (mv) window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); setTimeout(() => { moved.current = false; }, 0); };
    if (mv) window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const drag = (e: React.PointerEvent) => {
    if (viewRef.current.z <= 1 || e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY, v0 = viewRef.current; moved.current = false;
    follow((m) => {
      if (Math.abs(m.clientX - sx) + Math.abs(m.clientY - sy) > 3) moved.current = true;
      show({ z: v0.z, x: v0.x + m.clientX - sx, y: v0.y + m.clientY - sy });
    });
  };
  const dbl = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (viewRef.current.z > 1) zoomTo(1); else zoomTo(2.5, e.clientX, e.clientY);
  };
  const scale = fit ? view.z * fit.scale : 0;
  const exact = Math.abs(scale - 1) < 0.001;
  // at 1:1 the picture's edges sit on the screen's pixels: half a pixel off would blur it
  const onPixel = (mid: number, move: number, size: number) => { const d = window.devicePixelRatio, edge = (mid + move - size / 2) * d; return move + (Math.round(edge) - edge) / d; };
  const el = pic.current;
  const at1 = exact && fit && el ? { x: onPixel(fit.cx, view.x, el.naturalWidth || el.videoWidth), y: onPixel(fit.cy, view.y, el.naturalHeight || el.videoHeight) } : view;
  const xf = { transform: `translate(${at1.x}px, ${at1.y}px) scale(${view.z})`, cursor: view.z > 1 ? 'grab' : undefined } as React.CSSProperties;
  // the slider runs evenly in doublings
  const hi = Math.log2(most(fit));
  const slide = (v: number) => zoomTo(caught(2 ** v));
  const [msg, setMsg] = useState('');
  const video = isVideoSrc(src);
  // seeing a generated picture, or playing a generated clip, is what its entry in the Jobs panel was waiting for
  const told = useRef('');
  const viewed = () => { if (told.current !== src) { told.current = src; viewedResult(src); } };
  useEffect(() => { if (!video) viewed(); }, [src]);
  const grab = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try { const p = await grabFrame(vid.current!, src); setMsg(`saved ${p}`); onGrab?.(p); } catch (x: any) { setMsg(`not saved: ${x?.message ?? x}`); }
  };
  return (
    <div ref={root} className="plan-lightbox" onPointerDownCapture={() => { moved.current = false; }} onClick={() => { if (!moved.current) onClose(); }}
      onPointerMove={(e) => setNear(e.clientY < 90 && Math.abs(e.clientX - window.innerWidth / 2) < 240)} onPointerLeave={() => setNear(false)}>
      {video ? <video ref={(v) => { vid.current = v; pic.current = v as typeof pic.current; }} onLoadedMetadata={() => requestAnimationFrame(measure)} src={imageUrl(src)} style={xf} controls autoPlay loop muted onPlaying={viewed} onClick={(e) => e.stopPropagation()} /> : <img ref={pic} onLoad={measure} src={imageUrl(src)} style={xf} draggable={false} onPointerDown={drag} onDoubleClick={dbl} />}
      {fit ? (
        <div className={`plan-zoom ${zooming || near ? 'on' : ''}`} onClick={(e) => e.stopPropagation()} onPointerDown={() => { moved.current = true; follow(); }}>
          <button className={view.z === 1 ? 'on' : ''} onClick={() => zoomTo(1)} title="fit the screen">Fit</button>
          <input type="range" min={0} max={hi} step="any" value={Math.log2(view.z)} onChange={(e) => slide(Number(e.target.value))} onPointerUp={(e) => e.currentTarget.blur()} aria-label="zoom" aria-valuetext={`${Math.round(scale * 100)}%`} />
          <output>{Math.round(scale * 100)}%</output>
          <button className={exact ? 'on' : ''} onClick={() => zoomTo(1 / fit.scale)} title="actual size, as in a browser tab at 100%">1:1</button>
        </div>
      ) : null}
      {video ? <button className="btn" onClick={grab} title="save the frame shown now as a picture on the card"><L.Camera /> Grab frame</button> : null}
      <span className="dim">{msg || `${at >= 0 && list!.length > 1 ? `${at + 1} / ${list!.length} · ` : ''}${src} — ${at >= 0 && list!.length > 1 ? 'arrow keys for previous / next · ' : ''}pinch / ctrl-scroll to zoom, or the slider at the top · double-click 1× / 2.5× · click outside or Esc to close`}</span>
    </div>
  );
};
