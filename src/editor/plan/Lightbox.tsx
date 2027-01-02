// The full-screen picture / clip viewer of the Plan stage (cards and the AI panel share it): click outside or Esc closes;
// for a clip, "Grab frame" saves the frame shown as a picture. The grid button shows a picture made of several (a storyboard
// grid) one shot at a time: each is drawn from the picture itself. With `judge` (the card that shows the picture) each shot can be approved,
// rejected or given a note, kept on the card (core/shots.ts).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { imageUrl, isVideoSrc } from '../../core/plan';
import { fracBox, shotMark } from '../../core/shots';
import type { BoardItem } from '../../core/types';
import { viewedResult } from '../jobs';
import { grabFrame } from './actions';
import { setShot, type CardAt } from './gen/verdict';
import { loadImage, parseGrid, shotsOf, type GridFound } from './imageOps';

/** how long the zoom slider stays after the last zoom, before it fades (ms); with the pointer near it, it stays */
const SLIDER_STAYS = 100;
/** zooming catches at 100%, 200%… when it is this near (a share of the zoom) */
const CATCH = 0.05;
/** the largest zoom: 500% */
const MAX_SCALE = 5;

/** a picture whatever folder it is in: a save files a new one in its board's folder, also while it is looked at */
const fileOf = (src: string) => src.split('/').pop() ?? src;
/** rows × cols the person gave for a picture (by its file name), until the page is loaded again */
const asked = new Map<string, { rows: number; cols: number }>();

type Pic = HTMLImageElement & HTMLVideoElement & HTMLCanvasElement;
/** the size in its own pixels: of a picture, a clip, or a shot of a picture (a canvas) */
const sizeOf = (el: Pic) => ({ w: el.naturalWidth || el.videoWidth || el.width, h: el.naturalHeight || el.videoHeight || el.height });

/** `list` + `onNav`: the arrow keys (←/↑ previous, →/↓ next) step through the list, round and round: the pictures of a
 *  chat, or of the cards in one frame */
export const Lightbox: React.FC<{ src: string; onClose: () => void; onGrab?: (path: string) => void; list?: string[]; onNav?: (src: string) => void; judge?: { at: CardAt; card: BoardItem } }> = ({ src, onClose, onGrab, list, onNav, judge }) => {
  const at = list ? list.indexOf(src) : -1;
  const step = (d: number) => { if (list && onNav && at >= 0 && list.length > 1) onNav(list[(at + d + list.length) % list.length]); };
  const video = isVideoSrc(src);
  const [msg, setMsg] = useState('');
  // shot by shot: ←/→ step through the shots of the picture, ↑/↓ through the pictures (at the same shot, to compare versions).
  // The grid is found from the gutters; when it is not, or with Shift + G, the person is asked for it.
  const [byShot, setByShot] = useState(false);
  const [cut, setCut] = useState<(GridFound & { img: HTMLImageElement }) | null>(null);
  /** the picture no grid was found in */
  const [lost, setLost] = useState('');
  const [shotNo, setShotNo] = useState(0);
  const [want, setWant] = useState(0); // counts changes to `asked`
  const shots = byShot && !video ? cut : null;
  const noGrid = byShot && !video && !cut && lost === src;
  const shot = shots ? Math.min(shotNo, shots.boxes.length - 1) : 0;
  // what the person made of the shots, on the card
  const boxes = shots ? shots.boxes.map((b) => fracBox(b, shots.img.naturalWidth, shots.img.naturalHeight)) : [];
  const marks = judge ? boxes.map((b) => shotMark(judge.card, src, b)) : [];
  const mark = marks[shot];
  const patchShot = (patch: Parameters<typeof setShot>[2]) => { if (judge && shots) setShot(judge.at, { src, box: boxes[shot], n: shot + 1, rows: shots.rows, cols: shots.cols }, patch); };
  const judgeShot = (v: 'approved' | 'rejected') => patchShot({ verdict: mark?.verdict === v ? null : v });
  const noteRef = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** where the keys were before the field had them */
  const back = useRef<HTMLElement | null>(null);
  /** once the picture was looked at, ask for its grid: always, or if none was found. Not for the pictures stepped to after that */
  const askThen = useRef<'always' | 'lost' | null>(null);
  const [ask, setAsk] = useState(0);
  useEffect(() => { if (ask) field.current?.focus(); }, [ask]);
  const toggleShots = () => { noteRef.current?.blur(); askThen.current = 'lost'; setCut(null); setLost(''); setShotNo(0); setMsg(''); setByShot(!byShot); };
  const askGrid = () => { if (shots || noGrid) setAsk((n) => n + 1); else { if (!byShot) toggleShots(); askThen.current = 'always'; } };
  useEffect(() => {
    if (!byShot || video) return;
    let live = true;
    loadImage(src).then((img) => {
      if (!live) return;
      const g = shotsOf(img, asked.get(fileOf(src))), how = askThen.current;
      askThen.current = null;
      setCut(g && { ...g, img }); setLost(g ? '' : src);
      if (how === 'always' || (how && !g)) setAsk((n) => n + 1);
    }).catch((x) => { if (live) { setByShot(false); setMsg(`not split: ${x?.message ?? x}`); } });
    return () => { live = false; };
  }, [byShot, src, want]);
  /** what was typed as the grid; false: it is not one */
  const setGrid = (v: string) => {
    const g = parseGrid(v);
    if (v.trim() && !g) { setMsg('write rows × columns, e.g. 2x3 (64 shots at most)'); return false; }
    setMsg('');
    if (g ? g.rows === shots?.rows && g.cols === shots.cols : !asked.has(fileOf(src))) return true;
    if (g) asked.set(fileOf(src), g); else asked.delete(fileOf(src));
    setShotNo(0); setWant((n) => n + 1);
    return true;
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const f = field.current;
      if (f && e.target === f && !(list && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) { // typing the grid
        e.stopPropagation();
        if (e.key === 'Escape') { f.value = f.defaultValue; if (noGrid) toggleShots(); } else if (e.key !== 'Enter' || (noGrid && !setGrid(f.value))) return;
        if (back.current?.isConnected) back.current.focus({ preventScroll: true }); else f.blur();
        return;
      }
      const nt = noteRef.current;
      if (nt && e.target === nt) { // writing a note on the shot: Enter keeps it, Esc puts back what was there
        e.stopPropagation();
        if (e.key === 'Escape') nt.value = nt.defaultValue;
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.isComposing)) { e.preventDefault(); nt.blur(); }
        return;
      }
      if (judge && shots && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
        if (mod && (key === 'a' || key === 'j')) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) judgeShot(key === 'a' ? 'approved' : 'rejected'); return; }
        if (!mod && key === 'n') { e.preventDefault(); e.stopPropagation(); nt?.focus(); return; }
      }
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
      if (d && shots && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') { e.preventDefault(); e.stopPropagation(); const n = shots.boxes.length; setShotNo((shot + d + n) % n); }
      else if (d && list && onNav) { e.preventDefault(); e.stopPropagation(); step(d); }
      else if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey && !video) { e.preventDefault(); e.stopPropagation(); if (e.repeat) return; if (e.shiftKey) askGrid(); else toggleShots(); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [src, list, onNav, shots, shot, byShot, noGrid, judge?.card, judge?.at.board]);
  const vid = useRef<HTMLVideoElement>(null);
  // zoom / pan: trackpad pinch (wheel + ctrlKey) or ctrl/⌘-wheel zooms at the cursor, the slider at the top at the middle
  // of the screen; two-finger scroll pans once zoomed, drag pans, double-click toggles 1× / 2.5×; a drag never counts as
  // a "click outside". `z` is relative to the fitted size; what is shown is the scale as a browser tab counts it
  // (100% = a pixel of the picture on a CSS pixel, which is 2 × 2 of a Retina screen's).
  const root = useRef<HTMLDivElement>(null);
  const pic = useRef<Pic>(null);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const show = (v: typeof view) => { viewRef.current = v; setView(v); };
  const moved = useRef(false);
  /** the fitted picture: its middle on the page, and its scale, 1 = 100% (undefined: not loaded yet) */
  const [fit, setFit] = useState<{ cx: number; cy: number; scale: number }>();
  const fitRef = useRef(fit); fitRef.current = fit;
  const measure = () => {
    const el = pic.current; if (!el) return;
    const { w, h } = sizeOf(el), r = el.getBoundingClientRect(), v = viewRef.current;
    if (!w || !h || !r.width) return;
    setFit({ cx: r.left + r.width / 2 - v.x, cy: r.top + r.height / 2 - v.y, scale: Math.min(r.width / w, r.height / h) / v.z });
  };
  useLayoutEffect(() => {
    const el = pic.current, b = shots?.boxes[shot];
    if (!shots || !b || !(el instanceof HTMLCanvasElement)) return;
    el.width = b.w; el.height = b.h;
    el.getContext('2d')!.drawImage(shots.img, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  }, [shots, shot]);
  useEffect(() => { show({ z: 1, x: 0, y: 0 }); setFit(undefined); if (pic.current?.complete || shots) requestAnimationFrame(measure); }, [src, shots, shot]);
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
  const at1 = exact && fit && el ? { x: onPixel(fit.cx, view.x, sizeOf(el).w), y: onPixel(fit.cy, view.y, sizeOf(el).h) } : view;
  const xf = { transform: `translate(${at1.x}px, ${at1.y}px) scale(${view.z})`, cursor: view.z > 1 ? 'grab' : undefined } as React.CSSProperties;
  // the slider runs evenly in doublings
  const hi = Math.log2(most(fit));
  const slide = (v: number) => zoomTo(caught(2 ** v));
  // seeing a generated picture, or playing a generated clip, is what its entry in the Jobs panel was waiting for
  const told = useRef('');
  const viewed = () => { if (told.current !== src) { told.current = src; viewedResult(src); } };
  useEffect(() => { if (!video) viewed(); }, [src]);
  const grab = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try { const p = await grabFrame(vid.current!, src); setMsg(`saved ${p}`); onGrab?.(p); } catch (x: any) { setMsg(`not saved: ${x?.message ?? x}`); }
  };
  const box = shots?.boxes[shot];
  const many = at >= 0 && list!.length > 1;
  const hints = [
    ...(shots ? [`shot ${shot + 1} / ${shots.boxes.length}`] : []), ...(many ? [`${at + 1} / ${list!.length}`] : []),
    `${src} — ${shots ? `← → for the shots${many ? ', ↑ ↓ for the other pictures' : ''} · G for the whole picture · Shift + G to type the grid${judge ? ' · Ctrl/⌘ + A approve, Ctrl/⌘ + J reject, N note' : ''}` : `${many ? 'arrow keys for previous / next · ' : ''}${video ? '' : noGrid ? 'G to stop looking for a grid · ' : 'G to go through a grid shot by shot · '}`.replace(/ · $/, '')}`,
    ...(judge && shots ? [] : ['pinch / ctrl-scroll to zoom, or the slider at the top', 'double-click 1× / 2.5×']), 'click outside or Esc to close',
  ];
  return (
    <div ref={root} className="plan-lightbox" onPointerDownCapture={() => { moved.current = false; }} onClick={() => { if (!moved.current) onClose(); }}
      onPointerMove={(e) => setNear(e.clientY < 90 && Math.abs(e.clientX - window.innerWidth / 2) < 240)} onPointerLeave={() => setNear(false)}>
      {video ? <video ref={(v) => { vid.current = v; pic.current = v as typeof pic.current; }} onLoadedMetadata={() => requestAnimationFrame(measure)} src={imageUrl(src)} style={xf} controls autoPlay loop muted onPlaying={viewed} onClick={(e) => e.stopPropagation()} /> : box ? (
        <canvas ref={pic} style={{ ...xf, width: `min(92vw, ${(88 * box.w) / box.h}vh)`, aspectRatio: `${box.w} / ${box.h}` }} onPointerDown={drag} onDoubleClick={dbl} />
      ) : <img ref={pic} onLoad={measure} src={imageUrl(src)} style={xf} draggable={false} onPointerDown={drag} onDoubleClick={dbl} />}
      {fit ? (
        <div className={`plan-zoom ${zooming || near ? 'on' : ''}`} onClick={(e) => e.stopPropagation()} onPointerDown={() => { moved.current = true; follow(); }}>
          <button className={view.z === 1 ? 'on' : ''} onClick={() => zoomTo(1)} title="fit the screen">Fit</button>
          <input type="range" min={0} max={hi} step="any" value={Math.log2(view.z)} onChange={(e) => slide(Number(e.target.value))} onPointerUp={(e) => e.currentTarget.blur()} aria-label="zoom" aria-valuetext={`${Math.round(scale * 100)}%`} />
          <output>{Math.round(scale * 100)}%</output>
          {fit.scale > 1.001 ? null : <button className={exact ? 'on' : ''} onClick={() => zoomTo(1 / fit.scale)} title="actual size, as in a browser tab at 100%">1:1</button>}
        </div>
      ) : null}
      {video ? null : (
        <div className="plan-shots" onClick={(e) => e.stopPropagation()}>
          {noGrid ? <span>No grid found. Rows × columns:</span> : null}
          {shots || noGrid ? (
            <input ref={field} key={`${src} ${shots?.rows} ${shots?.cols} ${want}`} defaultValue={shots ? `${shots.rows} × ${shots.cols}` : ''} placeholder="2x3" spellCheck={false} aria-label="rows × columns"
              title={shots ? `rows × columns, ${asked.has(fileOf(src)) ? 'as typed; empty: find them again' : 'found from the gutters. Type others if they are wrong'} (Shift + G)` : 'rows × columns, e.g. 2x3 (Enter)'}
              onFocus={(e) => { back.current = e.relatedTarget as HTMLElement | null; e.currentTarget.select(); }}
              onBlur={(e) => { if (!setGrid(e.currentTarget.value) && shots) e.currentTarget.value = e.currentTarget.defaultValue; }} />
          ) : null}
          <button className={byShot ? 'on' : ''} aria-pressed={byShot} onMouseDown={(e) => e.preventDefault()} onClick={toggleShots}
            title={byShot ? 'show the whole picture (G)' : 'a picture made of several (a storyboard grid): go through its shots one by one with the arrow keys. Only a view, nothing is saved (G; Shift + G: type its rows × columns)'}><L.Grid2x2 /></button>
        </div>
      )}
      {judge && shots ? (
        <div className="plan-marks" onClick={(e) => e.stopPropagation()}>
          <span className="nums">{boxes.map((_, i) => (
            <button key={i} className={`${i === shot ? 'on' : ''} ${marks[i]?.verdict ?? ''}`} aria-current={i === shot} onClick={(e) => { e.currentTarget.blur(); setShotNo(i); }}
              title={`shot ${i + 1}${marks[i]?.verdict ? ` — ${marks[i]!.verdict}` : ''}${marks[i]?.note ? `: ${marks[i]!.note}` : ''}`}>{i + 1}{marks[i]?.note ? <i /> : null}</button>
          ))}</span>
          <button className={`yes ${mark?.verdict === 'approved' ? 'on' : ''}`} aria-pressed={mark?.verdict === 'approved'} onClick={(e) => { e.currentTarget.blur(); judgeShot('approved'); }} title="approve this shot (Ctrl / ⌘ + A); again: take it back. Cards cut from it follow"><L.ThumbsUp /> Approve</button>
          <button className={`no ${mark?.verdict === 'rejected' ? 'on' : ''}`} aria-pressed={mark?.verdict === 'rejected'} onClick={(e) => { e.currentTarget.blur(); judgeShot('rejected'); }} title="reject this shot (Ctrl / ⌘ + J); again: take it back. Cards cut from it follow"><L.ThumbsDown /> Reject</button>
          <input ref={noteRef} key={`${fileOf(src)} ${shot} ${mark?.note ?? ''}`} defaultValue={mark?.note ?? ''} placeholder="note on this shot (N)" aria-label={`note on shot ${shot + 1}`}
            onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v !== (mark?.note ?? '')) patchShot({ note: v }); }} />
        </div>
      ) : null}
      {video ? <button className="btn" onClick={grab} title="save the frame shown now as a picture on the card"><L.Camera /> Grab frame</button> : null}
      <span className="dim">{msg || hints.join(' · ')}</span>
    </div>
  );
};
