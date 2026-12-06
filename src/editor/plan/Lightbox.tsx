// The full-screen picture / clip viewer of the Plan stage (cards and the AI panel share it): click outside or Esc closes;
// for a clip, "Grab frame" saves the frame shown as a picture.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { imageUrl, isVideoSrc } from '../../core/plan';
import { viewedResult } from '../jobs';
import { grabFrame } from './actions';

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
  // zoom / pan: trackpad pinch (wheel + ctrlKey) or ctrl/⌘-wheel zooms at the cursor, two-finger scroll pans once zoomed,
  // drag pans, double-click toggles 1× / 2.5×; a drag never counts as a "click outside"
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const viewRef = useRef(view); viewRef.current = view;
  const moved = useRef(false);
  useEffect(() => setView({ z: 1, x: 0, y: 0 }), [src]);
  useEffect(() => {
    const el = root.current; if (!el) return;
    const w = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const cx = e.clientX - (r.left + r.width / 2), cy = e.clientY - (r.top + r.height / 2);
        const z = Math.min(20, Math.max(1, v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003))));
        const k = z / v.z;
        setView(z === 1 ? { z: 1, x: 0, y: 0 } : { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k });
      } else if (v.z > 1) setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    };
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  }, []);
  const drag = (e: React.PointerEvent) => {
    if (viewRef.current.z <= 1 || e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY, v0 = viewRef.current; moved.current = false;
    const mv = (m: PointerEvent) => {
      if (Math.abs(m.clientX - sx) + Math.abs(m.clientY - sy) > 3) moved.current = true;
      setView({ z: v0.z, x: v0.x + m.clientX - sx, y: v0.y + m.clientY - sy });
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); setTimeout(() => { moved.current = false; }, 0); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  const dbl = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = viewRef.current;
    if (v.z > 1) { setView({ z: 1, x: 0, y: 0 }); return; }
    const r = root.current!.getBoundingClientRect();
    const cx = e.clientX - (r.left + r.width / 2), cy = e.clientY - (r.top + r.height / 2);
    setView({ z: 2.5, x: cx - cx * 2.5, y: cy - cy * 2.5 });
  };
  const xf = { transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, cursor: view.z > 1 ? 'grab' : undefined } as React.CSSProperties;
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
    <div ref={root} className="plan-lightbox" onClick={() => { if (!moved.current) onClose(); }}>
      {video ? <video ref={vid} src={imageUrl(src)} style={xf} controls autoPlay loop muted onPlaying={viewed} onClick={(e) => e.stopPropagation()} /> : <img src={imageUrl(src)} style={xf} draggable={false} onPointerDown={drag} onDoubleClick={dbl} />}
      {video ? <button className="btn" onClick={grab} title="save the frame shown now as a picture on the card"><L.Camera /> Grab frame</button> : null}
      <span className="dim">{msg || `${at >= 0 && list!.length > 1 ? `${at + 1} / ${list!.length} · ` : ''}${src} — ${at >= 0 && list!.length > 1 ? 'arrow keys for previous / next · ' : ''}pinch / ctrl-scroll to zoom · double-click 1× / 2.5× · click outside or Esc to close`}</span>
    </div>
  );
};
