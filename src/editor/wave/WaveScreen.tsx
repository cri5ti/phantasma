// Wave stage: one piece of audio (a DAW block, or the song) in a precise editor. Zoom from the whole edit down to
// single samples, select (edges can snap to zero crossings), cut / copy / paste / silence / crop / reverse, gain and
// normalize, fades, and a volume curve drawn over the waveform (Curve tool). Everything stays an edit list until Bake.
// Layout: header (back, transport, tools, zoom) · overview · ruler + pieces strip + one lane per channel | inspector.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { feedsVideo } from '../../core/daw';
import { allTracks } from '../../core/stems';
import { bendShape, curveAt, dbGain, editLength, FLOOR_DB, MAX_DB, tidyCurve } from '../../core/wave';
import type { WaveEdit, WavePoint } from '../../core/types';
import { engine } from '../daw/engine';
import { toggleHistory } from '../history/HistoryPanel';
import { MenuHost, askText, openMenu } from '../lyrics/menus';
import { Splitter, usePersistedSize } from '../Resizer';
import { store, useStore } from '../store';
import { getSetting } from '../settingsStore';
import { tip } from '../Tooltip';
import {
  bake, change, closeEdit, copySel, cropSel, currentView, cutSel, deleteSel, discard, doc, duplicateSel, edgeAt, edits, ensureView, fadeSel, fmtTime, gainSel,
  goBack, hasClip, inProject, loudest, missingSources, normalizeSel, onSample, openEdit, openSong, pasteClip, player, playSelection, reverseSel, seek, selectAll,
  selectPiece, silenceSel, stopPlay, takeFit, togglePlay, useDoc, usePlayer, useView, useWv, wv, type Sel, type View,
} from './state';
import '../daw/daw.css';
import './wave.css';
import { wheelZoom } from '../wheelZoom';

const RULER_H = 24, PIECES_H = 10, TOP = RULER_H + PIECES_H;
const cssVar = (n: string, d: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
const COLORS = ['#4dabff', '#ff8fb1', '#3ddc97', '#ffb547', '#a974ff', '#36d6e7', '#ffd84d', '#ff8a3d'];

/** the curve's dB ↔ 0…1 of the lanes' height: finer near 0 dB (0 dB at 80 %, +12 at the top, silence at the bottom) */
const dbPos = (db: number) => (db <= FLOOR_DB ? 0 : db <= 0 ? 0.8 * ((db - FLOOR_DB) / -FLOOR_DB) ** 2 : 0.8 + 0.2 * Math.min(1, db / MAX_DB));
const posDb = (p: number) => (p <= 0.001 ? FLOOR_DB : p <= 0.8 ? FLOOR_DB + -FLOOR_DB * Math.sqrt(p / 0.8) : Math.min(MAX_DB, ((p - 0.8) / 0.2) * MAX_DB));
const fmtDb = (db: number) => (db <= FLOOR_DB ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`);

// ---- viewport ---------------------------------------------------------------------------------------------------

let viewW = 800;
const maxPps = () => engine.ctx.sampleRate * 64;
const minPps = (len: number) => Math.min(50, (viewW / Math.max(len, 1e-3)) * 0.5);
function clampView(pps: number, scroll: number) {
  const e = doc();
  const len = e ? editLength(e) : 1;
  pps = Math.max(minPps(len), Math.min(maxPps(), pps));
  const span = viewW / pps;
  scroll = Math.max(Math.min(0, (len - span) / 2), Math.min(scroll, Math.max(0, len - span * 0.5)));
  return { pps, scroll };
}
function zoomAt(f: number, x: number) {
  const { pps, scroll } = wv.get();
  const t = scroll + x / pps;
  const np = pps * f;
  wv.set(clampView(np, t - x / np));
}
function zoomTo(a: number, b: number, pad = 0.04) {
  const span = Math.max(b - a, 1e-4);
  const pps = viewW / (span * (1 + pad * 2));
  wv.set(clampView(pps, a - span * pad));
}
export function zoomFit() { const e = doc(); if (e) zoomTo(0, editLength(e), 0.01); }
/** keep t on screen */
function reveal(t: number) {
  const { pps, scroll } = wv.get();
  const span = viewW / pps;
  if (t < scroll || t > scroll + span) wv.set(clampView(pps, t - span * 0.15));
}

// ---- header -----------------------------------------------------------------------------------------------------

const Header: React.FC<{ e: WaveEdit | null }> = ({ e }) => {
  usePlayer();
  const tool = useWv((s) => s.tool);
  const zero = useWv((s) => s.zero);
  const loop = useWv((s) => s.loop);
  const back = useWv((s) => s.back);
  const sel = useWv((s) => s.sel);
  const vzoom = useWv((s) => s.vzoom);
  const pps = useWv((s) => s.pps);
  const editMode = useWv((s) => s.editMode);
  const pos = useRef<HTMLSpanElement>(null);
  const smp = useRef<HTMLSpanElement>(null);
  const meter = useRef<HTMLElement>(null);
  useEffect(() => {
    let raf = 0, held = -96;
    const f = () => {
      raf = requestAnimationFrame(f);
      const t = player.position();
      if (pos.current) pos.current.textContent = fmtTime(t);
      if (smp.current) smp.current.textContent = `@ ${Math.round(t * engine.ctx.sampleRate).toLocaleString()}`;
      if (meter.current) {
        const db = player.level();
        held = Math.max(db, held - 1.2);
        // (scale and clip light: Settings → Playback & render → Audio → Meters)
        const floor = getSetting('meter.floorDb');
        meter.current.style.width = `${Math.max(0, Math.min(100, ((held - floor) / (6 - floor)) * 100))}%`;
        meter.current.classList.toggle('clip', held > getSetting('meter.clipDb'));
      }
    };
    f();
    return () => cancelAnimationFrame(raf);
  }, []);
  const spx = engine.ctx.sampleRate / pps;
  return (
    <div className="dw-header wv-header">
      <button className="dw-tb" onClick={goBack} {...tip(`Back to ${back === 'daw' ? 'the DAW' : 'the Edit stage'}`, 'The edit stays as it is: open it again from here or from its block', 'Esc')}><L.ArrowLeft /> {back === 'daw' ? 'DAW' : 'Edit'}</button>
      <span className="sep" />
      <button className="dw-tb" onClick={() => seek(sel?.a ?? 0)} {...tip('To the start', 'Or to the start of the selection', 'Home')}><L.SkipBack /></button>
      <button className={`dw-tb play ${player.playing ? 'on' : ''}`} disabled={!e} onClick={togglePlay} {...tip('Play / pause', 'From the cursor', 'Space')}>{player.playing ? <L.Pause /> : <L.Play />}</button>
      <button className="dw-tb" disabled={!e || !sel} onClick={playSelection} {...tip('Play the selection', 'Over and over with the loop on', 'Shift+Space')}><L.SquarePlay /></button>
      <button className={`dw-tb loop ${loop ? 'on' : ''}`} onClick={() => wv.set({ loop: !loop })} {...tip('Loop the selection', 'Playing the selection repeats it', 'L')}><L.Repeat /></button>
      <span className="dw-pos"><span ref={pos} className="bars">0:00.000</span><span ref={smp} className="clock dim">@ 0</span></span>
      <span className="wv-meter"><i ref={meter} /></span>
      <span className="sep" />
      <button className={`dw-tb ${tool === 'select' ? 'on' : ''}`} onClick={() => wv.set({ tool: 'select' })} {...tip('Select', 'Drag to select, drag its edges to adjust, Shift-click to extend, double-click a piece to select it', 'V')}><L.TextCursor /></button>
      <button className={`dw-tb ${tool === 'curve' ? 'on' : ''}`} onClick={() => wv.set({ tool: 'curve' })} {...tip('Volume curve', 'Click to add a point, drag points, Alt-drag a stretch to bend it, double-click a point to remove it', 'E')}><L.Spline /></button>
      <span className="wv-modes">
        <button className={`dw-tb ${editMode === 'ripple' ? 'on' : ''}`} onClick={() => wv.set({ editMode: 'ripple' })} {...tip('Ripple edit', 'Cut, delete, paste and duplicate move what follows: the length changes', 'R')}><L.ArrowRightToLine /></button>
        <button className={`dw-tb ${editMode === 'overwrite' ? 'on' : ''}`} onClick={() => wv.set({ editMode: 'overwrite' })} {...tip('Overwrite edit', 'Nothing moves: cut and delete leave silence, paste and duplicate write over what is there (past the end, the edit grows)', 'R')}><L.Replace /></button>
      </span>
      <button className={`dw-tb ${zero ? 'on' : ''}`} onClick={() => wv.set({ zero: !zero })} {...tip('Snap to zero crossings', 'Selection edges land where the wave crosses zero: cuts without clicks', 'Z')}><L.Magnet /> 0</button>
      <span className="sep" />
      <button className="dw-tb" disabled={!e} onClick={() => zoomAt(1 / 1.6, viewW / 2)} {...tip('Zoom out', 'Or ⌘/Ctrl + wheel at the pointer', '-')}><L.ZoomOut /></button>
      <button className="dw-tb" disabled={!e} onClick={() => zoomAt(1.6, viewW / 2)} {...tip('Zoom in', 'Down to single samples', '+')}><L.ZoomIn /></button>
      <button className="dw-tb" disabled={!e} onClick={zoomFit} {...tip('Fit the whole edit', undefined, 'Shift+Z')}><L.Maximize2 /></button>
      <button className="dw-tb" disabled={!e || !sel} onClick={() => sel && zoomTo(sel.a, sel.b)} {...tip('Zoom to the selection', undefined, 'F')}><L.Scan /></button>
      <span className="dim wv-zoom" title="samples per screen pixel">{spx >= 1 ? `${spx < 10 ? spx.toFixed(1) : Math.round(spx).toLocaleString()} smp/px` : `${(1 / spx).toFixed(spx > 0.1 ? 1 : 0)} px/smp`}</span>
      <button className="dw-tb sm" onClick={() => wv.set({ vzoom: vzoom >= 16 ? 1 : +(vzoom * 2).toFixed(2) })} {...tip(`Waveform height ×${vzoom}`, 'Click to double, back to ×1 after ×16; Alt + wheel over the waveform')}>×{vzoom}</button>
      <span className="grow" />
      <button className="dw-tb" onClick={() => toggleHistory('wave')} {...tip('History', 'The Wave stage’s edits, each an undo step', 'H')}><L.History /></button>
    </div>
  );
};

// ---- the waveform -----------------------------------------------------------------------------------------------

interface Drawn { w: number; h: number }

/** min/max of channel `c` over samples [s0, s1) from the best peak level (raw samples when zoomed past it) */
function range(v: View, c: number, s0: number, s1: number): [number, number] {
  const spx = s1 - s0;
  const lv = v.peaks.levels;
  let L0 = null as null | (typeof lv)[number];
  for (const l of lv) if (l.spp <= spx) L0 = l;
  let lo = 1, hi = -1;
  if (L0) {
    const d = L0.ch[c], m = d.length / 2;
    const i0 = Math.max(0, Math.floor(s0 / L0.spp)), i1 = Math.min(m, Math.max(i0 + 1, Math.ceil(s1 / L0.spp)));
    for (let i = i0; i < i1; i++) { if (d[i * 2] < lo) lo = d[i * 2]; if (d[i * 2 + 1] > hi) hi = d[i * 2 + 1]; }
  } else {
    const d = v.ch[c];
    const i0 = Math.max(0, Math.floor(s0)), i1 = Math.min(d.length, Math.max(i0 + 1, Math.ceil(s1)));
    for (let i = i0; i < i1; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
  }
  return lo > hi ? [0, 0] : [lo, hi];
}

function drawLane(g: CanvasRenderingContext2D, v: View, c: number, y: number, h: number, w: number, X: (t: number) => number, T: (x: number) => number, gainAt: (t: number) => number, color: string, scale: number) {
  const mid = y + h / 2;
  const sr = v.sr, n = v.ch[c].length;
  const pps = X(1) - X(0);
  if (pps >= sr) {
    // a line through the samples (dots and stems when they are far apart)
    const d = v.ch[c];
    const i0 = Math.max(0, Math.floor(T(0) * sr) - 1), i1 = Math.min(n - 1, Math.ceil(T(w) * sr) + 1);
    g.strokeStyle = color;
    g.lineWidth = 1.25;
    g.beginPath();
    for (let i = i0; i <= i1; i++) {
      const x = X(i / sr), yy = mid - Math.max(-1.2, Math.min(1.2, d[i] * gainAt(i / sr) * scale)) * (h / 2 - 2);
      if (i === i0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    if (pps / sr >= 6) {
      g.fillStyle = color;
      for (let i = i0; i <= i1; i++) {
        const x = X(i / sr), yy = mid - Math.max(-1.2, Math.min(1.2, d[i] * gainAt(i / sr) * scale)) * (h / 2 - 2);
        g.globalAlpha = 0.35; g.fillRect(x - 0.5, Math.min(mid, yy), 1, Math.abs(yy - mid)); g.globalAlpha = 1;
        g.beginPath(); g.arc(x, yy, 2.2, 0, Math.PI * 2); g.fill();
      }
    }
    return;
  }
  const hi = new Float32Array(w), lo = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const ta = T(x), tb = T(x + 1);
    if (tb < 0 || ta * sr >= n) continue;
    const [a, b] = range(v, c, ta * sr, tb * sr);
    const k = gainAt((ta + tb) / 2) * scale;
    hi[x] = Math.min(1.2, b * k); lo[x] = Math.max(-1.2, a * k);
  }
  const x0 = Math.max(0, Math.floor(X(0))), x1 = Math.min(w, Math.ceil(X(n / sr)));
  if (x1 <= x0) return;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x0, mid - hi[x0] * (h / 2 - 2));
  for (let x = x0 + 1; x < x1; x++) g.lineTo(x, mid - hi[x] * (h / 2 - 2));
  for (let x = x1 - 1; x >= x0; x--) g.lineTo(x + 1, mid - Math.min(lo[x] * (h / 2 - 2), -0.5));
  g.closePath();
  g.fill();
}

/** the hovered / dragged curve point (index), for drawing */
let hot: number | null = null;

function drawMain(cv: HTMLCanvasElement, e: WaveEdit, v: View | null, size: Drawn) {
  const { w, h } = size;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const u = wv.get();
  const { pps, scroll } = u;
  const X = (t: number) => (t - scroll) * pps, T = (x: number) => scroll + x / pps;
  const len = editLength(e);
  g.fillStyle = cssVar('--bg-0', '#101116');
  g.fillRect(0, 0, w, h);
  // beyond the end
  const xe = X(len);
  if (xe < w) { g.fillStyle = '#0b0c10'; g.fillRect(Math.max(0, xe), TOP, w - Math.max(0, xe), h - TOP); }
  if (X(0) > 0) { g.fillStyle = '#0b0c10'; g.fillRect(0, TOP, X(0), h - TOP); }

  // ruler
  g.fillStyle = '#14161c';
  g.fillRect(0, 0, w, RULER_H);
  const steps = [1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * pps >= 90) ?? 600;
  const digits = Math.max(0, Math.min(6, Math.ceil(-Math.log10(step) - 1e-9)));
  g.font = '10px system-ui, sans-serif';
  g.textBaseline = 'top';
  for (let t = Math.floor(Math.max(0, T(0)) / step) * step; t <= Math.min(len, T(w)) + 1e-12; t += step) {
    const x = Math.round(X(t)) + 0.5;
    g.fillStyle = '#3a3f4f'; g.fillRect(x, RULER_H - 9, 1, 9);
    for (let k = 1; k < 5; k++) { const xs = Math.round(X(t + (step * k) / 5)) + 0.5; g.fillRect(xs, RULER_H - 4, 1, 4); }
    g.fillStyle = '#aab2c5';
    g.fillText(fmtTime(t, digits), x + 3, 3);
  }

  // pieces strip, joins through the lanes
  const lanesTop = TOP, lanesH = h - TOP;
  const srcColor = new Map<string, string>();
  for (const p of e.pieces) if (p.src && !srcColor.has(p.src)) srcColor.set(p.src, COLORS[srcColor.size % COLORS.length]);
  let t = 0;
  e.pieces.forEach((p, i) => {
    const xa = X(t), xb = X(t + p.dur);
    t += p.dur;
    if (xb < 0 || xa > w) return;
    g.fillStyle = p.src ? srcColor.get(p.src)! : '#4a4f5e';
    g.globalAlpha = p.reverse ? 0.45 : 0.75;
    g.fillRect(xa + 0.5, RULER_H + 2, Math.max(1, xb - xa - 1), PIECES_H - 4);
    g.globalAlpha = 1;
    if (p.gain && xb - xa > 34) { g.fillStyle = '#fff'; g.font = '600 8px system-ui'; g.textBaseline = 'middle'; g.fillText(`${p.gain > 0 ? '+' : ''}${p.gain.toFixed(1)}`, xa + 3, RULER_H + PIECES_H / 2); }
    if (i > 0) { g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(Math.round(xa), lanesTop, 1, lanesH); }
  });

  // lanes
  const nc = v?.ch.length ?? 1;
  const laneH = lanesH / nc;
  const gainAt = (tt: number) => dbGain(curveAt(e.curve, tt));
  const scale = u.vzoom;
  const col = cssVar('--wave', '#5b8cff');
  for (let c = 0; c < nc; c++) {
    const y = lanesTop + c * laneH;
    g.fillStyle = 'rgba(255,255,255,0.05)';
    g.fillRect(0, Math.round(y + laneH / 2), w, 1);
    if (c > 0) { g.fillStyle = '#0b0c10'; g.fillRect(0, Math.round(y), w, 1); }
    // -6 dB guides
    g.fillStyle = 'rgba(255,255,255,0.025)';
    const q = (laneH / 2 - 2) * 0.5 * scale;
    if (q < laneH / 2) { g.fillRect(0, Math.round(y + laneH / 2 - q), w, 1); g.fillRect(0, Math.round(y + laneH / 2 + q), w, 1); }
    if (!v) continue;
    if (u.tool === 'curve' && e.curve.length) drawLane(g, v, c, y, laneH, w, X, T, () => 1, 'rgba(160,170,200,0.16)', scale);
    drawLane(g, v, c, y, laneH, w, X, T, gainAt, col, scale);
    if (nc > 1 && laneH > 30) { g.fillStyle = 'rgba(200,210,230,0.5)'; g.font = '600 9px system-ui'; g.textBaseline = 'top'; g.fillText(c === 0 ? 'L' : 'R', 5, y + 4); }
  }

  // selection, cursor
  const s = u.sel;
  if (s) {
    const xa = X(s.a), xb = X(s.b);
    g.fillStyle = 'rgba(91,140,255,0.22)';
    g.fillRect(xa, lanesTop, Math.max(1, xb - xa), lanesH);
    g.fillStyle = 'rgba(91,140,255,0.5)';
    g.fillRect(xa, 0, Math.max(1, xb - xa), RULER_H);
    g.fillStyle = '#8fb0ff';
    g.fillRect(Math.round(xa), lanesTop, 1, lanesH);
    g.fillRect(Math.round(xb), lanesTop, 1, lanesH);
  }
  const xc = Math.round(X(u.cursor)) + 0.5;
  g.fillStyle = '#ffd84d';
  g.fillRect(xc - 0.5, 0, 1, h);

  // volume curve
  if (e.curve.length || u.tool === 'curve') {
    const Y = (db: number) => lanesTop + (1 - dbPos(db)) * lanesH;
    const strong = u.tool === 'curve';
    g.strokeStyle = strong ? '#ffb547' : 'rgba(255,181,71,0.45)';
    g.lineWidth = strong ? 1.6 : 1;
    g.beginPath();
    const step = 2;
    for (let x = 0; x <= w; x += step) {
      const yy = Y(curveAt(e.curve, T(x)));
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    if (strong) {
      // 0 dB guide
      g.fillStyle = 'rgba(255,181,71,0.12)';
      g.fillRect(0, Math.round(Y(0)), w, 1);
      e.curve.forEach((p, i) => {
        const x = X(p.t), yy = Y(p.db);
        if (x < -6 || x > w + 6) return;
        g.fillStyle = i === hot ? '#fff' : '#ffb547';
        g.fillRect(x - 3.5, yy - 3.5, 7, 7);
        if (i === hot) { g.fillStyle = '#fff'; g.font = '600 10px system-ui'; g.textBaseline = 'bottom'; g.fillText(`${fmtDb(p.db)} dB · ${fmtTime(p.t)}`, x + 7, yy - 4); }
      });
    }
  }
  // playhead
  if (player.playing) {
    const xp = Math.round(X(player.position())) + 0.5;
    g.fillStyle = '#ffffff';
    g.fillRect(xp - 0.5, 0, 1, h);
  }
}

// ---- overview ---------------------------------------------------------------------------------------------------

function drawOverview(cv: HTMLCanvasElement, e: WaveEdit, v: View | null, w: number, h: number) {
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14161c';
  g.fillRect(0, 0, w, h);
  const len = editLength(e);
  const k = w / Math.max(len, 1e-6);
  if (v) {
    g.fillStyle = 'rgba(91,140,255,0.6)';
    const mid = h / 2;
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let c = 0; c < v.ch.length; c++) { const [a, b] = range(v, c, (x / k) * v.sr, ((x + 1) / k) * v.sr); m = Math.max(m, -a, b); }
      m *= dbGain(curveAt(e.curve, (x + 0.5) / k));
      const hh = Math.min(1, m) * (h / 2 - 2);
      g.fillRect(x, mid - hh, 1, hh * 2);
    }
  }
  const u = wv.get();
  if (u.sel) { g.fillStyle = 'rgba(143,176,255,0.3)'; g.fillRect(u.sel.a * k, 0, Math.max(1, (u.sel.b - u.sel.a) * k), h); }
  const a = u.scroll * k, b = (u.scroll + viewW / u.pps) * k;
  g.strokeStyle = '#fff';
  g.lineWidth = 1;
  g.strokeRect(Math.max(0.5, a) + 0.5, 0.5, Math.max(3, Math.min(w, b) - Math.max(0, a)) - 1, h - 1);
  g.fillStyle = '#ffd84d';
  g.fillRect(u.cursor * k, 0, 1, h);
  if (player.playing) { g.fillStyle = '#fff'; g.fillRect(player.position() * k, 0, 1, h); }
}

// ---- the editing area -------------------------------------------------------------------------------------------

const Editor: React.FC<{ e: WaveEdit }> = ({ e }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Drawn>({ w: 800, h: 300 });
  const vv = useView();
  usePlayer();
  const u = useWv((s) => s);
  const v = currentView();
  const ready = !!v && v.pieces === e.pieces;
  useEffect(() => { ensureView(); }, [e.pieces]);

  useLayoutEffect(() => {
    const el = wrap.current!;
    // measured now as well (not only when the observer first reports), so the first fit uses the real width
    const measure = () => { const r = el.getBoundingClientRect(); viewW = Math.max(100, r.width); setSize({ w: Math.max(100, Math.floor(r.width)), h: Math.max(80, Math.floor(r.height)) }); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit / zoom once the render is in
  useEffect(() => {
    if (!ready) return;
    const f = takeFit();
    if (f.zoom) zoomTo(f.zoom.a, f.zoom.b, 0.2);
    else if (f.fit) zoomFit();
  }, [ready, size.w]);

  // handlers run after later edits than this render saw: they read the edit as it is now
  const cur = () => doc() ?? e;
  const redraw = () => {
    const d = cur(), vw = currentView();
    if (main.current) drawMain(main.current, d, vw, size);
    if (over.current) drawOverview(over.current, d, vw, size.w, 30);
  };
  useEffect(redraw);
  // the playhead moves
  useEffect(() => {
    if (!player.playing) return;
    let raf = 0;
    const f = () => {
      raf = requestAnimationFrame(f);
      const p = player.position();
      const { pps, scroll } = wv.get();
      // follow the playhead
      if ((p - scroll) * pps > viewW * 0.92) wv.set(clampView(pps, p - (viewW * 0.08) / pps));
      redraw();
    };
    f();
    return () => cancelAnimationFrame(raf);
  });

  // wheel: ⌘/Ctrl zoom at the pointer, Alt waveform height, otherwise scroll
  useEffect(() => {
    const el = main.current!;
    const f = (ev: WheelEvent) => {
      ev.preventDefault();
      const x = ev.clientX - el.getBoundingClientRect().left;
      if (ev.ctrlKey || ev.metaKey) return zoomAt(wheelZoom(ev.deltaY, 0.0025), x);
      if (ev.altKey) { const z = wv.get().vzoom; return wv.set({ vzoom: Math.max(0.25, Math.min(32, +(z * Math.exp(-ev.deltaY * 0.004)).toFixed(3))) }); }
      const d = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
      const { pps, scroll } = wv.get();
      wv.set(clampView(pps, scroll + d / pps));
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);

  const local = (ev: { clientX: number; clientY: number }) => { const r = main.current!.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  const tAt = (x: number) => wv.get().scroll + x / wv.get().pps;
  const Xof = (t: number) => (t - wv.get().scroll) * wv.get().pps;
  const lanesH = () => size.h - TOP;
  const Yof = (db: number) => TOP + (1 - dbPos(db)) * lanesH();
  const dbOf = (y: number) => posDb(1 - (y - TOP) / lanesH());
  const len = editLength(e);
  const lenNow = () => editLength(cur());

  const drag = (ev0: React.MouseEvent, move: (ev: MouseEvent) => void, up: (ev: MouseEvent, moved: boolean) => void, cursor = '') => {
    const x0 = ev0.clientX, y0 = ev0.clientY;
    let moved = false;
    if (cursor) document.body.style.cursor = cursor;
    const mm = (ev: MouseEvent) => { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 2) moved = true; if (moved) move(ev); };
    const mu = (ev: MouseEvent) => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); document.body.style.cursor = ''; up(ev, moved); };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', mu);
  };

  const pointAt = (x: number, y: number) => {
    let best = -1, bd = 8;
    cur().curve.forEach((p, i) => { const d = Math.hypot(Xof(p.t) - x, Yof(p.db) - y); if (d < bd) { bd = d; best = i; } });
    return best;
  };

  const onDown = (ev: React.MouseEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const { x, y } = local(ev);
    const t = Math.max(0, Math.min(lenNow(), tAt(x)));
    // ruler / pieces strip: move the cursor (drag scrubs it)
    if (y < TOP) {
      seek(t);
      drag(ev, (m) => seek(tAt(local(m).x)), () => {});
      return;
    }
    if (u.tool === 'curve') return curveDown(ev, x, y);
    const s = u.sel;
    // an edge of the selection: adjust it
    if (s && (Math.abs(Xof(s.a) - x) < 5 || Math.abs(Xof(s.b) - x) < 5)) {
      const fixed = Math.abs(Xof(s.a) - x) < 5 ? s.b : s.a;
      drag(ev, (m) => { const tt = edgeAt(tAt(local(m).x), u.zero && !m.altKey); wv.set({ sel: { a: Math.min(fixed, tt), b: Math.max(fixed, tt) } }); }, () => {}, 'ew-resize');
      return;
    }
    if (ev.detail === 2) { selectPiece(t); return; }
    if (ev.shiftKey) {
      const anchor = s ? (Math.abs(t - s.a) < Math.abs(t - s.b) ? s.b : s.a) : u.cursor;
      const tt = edgeAt(t, u.zero && !ev.altKey);
      wv.set({ sel: { a: Math.min(anchor, tt), b: Math.max(anchor, tt) } });
      return;
    }
    const a = edgeAt(t, u.zero && !ev.altKey);
    drag(ev, (m) => {
      const tt = edgeAt(tAt(local(m).x), u.zero && !m.altKey);
      wv.set({ sel: Math.abs(tt - a) > 0 ? { a: Math.min(a, tt), b: Math.max(a, tt) } : null, cursor: Math.min(a, tt) });
    }, (_m, moved) => { if (!moved) { wv.set({ sel: null }); seek(onSample(t)); } });
  };

  const curveDown = (ev: React.MouseEvent, x: number, y: number) => {
    const key = `wave-curve-${Date.now()}`;
    let i = pointAt(x, y);
    const c0 = cur().curve, len = lenNow();
    if (ev.detail === 2 && i >= 0) { change('Curve point removed', (d) => ({ pieces: d.pieces, curve: tidyCurve(d.curve.filter((_, k) => k !== i)) })); hot = null; return; }
    // Alt on a stretch: bend it
    if (ev.altKey && i < 0 && c0.length >= 2) {
      const t = tAt(x);
      const k = c0.findIndex((p, j) => j < c0.length - 1 && p.t <= t && c0[j + 1].t > t);
      if (k < 0) return;
      const b0 = c0[k].bend ?? 0, y0 = ev.clientY, rising = c0[k + 1].db > c0[k].db;
      drag(ev, (m) => {
        const bend = Math.max(-1, Math.min(1, b0 + ((m.clientY - y0) / 120) * (rising ? 1 : -1)));
        change('Bend the curve', (d) => ({ pieces: d.pieces, curve: d.curve.map((p, j) => (j === k ? { ...p, bend: +bend.toFixed(3) || undefined } : p)) }), key);
      }, () => {}, 'ns-resize');
      return;
    }
    // a new point where you clicked (on the curve when you clicked near it)
    if (i < 0) {
      const t = onSample(Math.max(0, Math.min(len, tAt(x))));
      const onLine = Math.abs(Yof(curveAt(c0, t)) - y) < 8;
      const p: WavePoint = { t, db: +(onLine ? curveAt(c0, t) : dbOf(y)).toFixed(2) };
      // keep the curve flat at 0 dB outside the first point the person adds
      const base: WavePoint[] = c0.length ? c0 : [];
      const next = [...base, p].sort((a, b) => a.t - b.t);
      i = next.indexOf(p);
      change('Curve point', (d) => ({ pieces: d.pieces, curve: next }), key);
    }
    hot = i;
    const idx = i;
    const start = doc()!.curve[idx];
    if (!start) return;
    drag(ev, (m) => {
      const cur = doc()!.curve;
      const { x: mx, y: my } = local(m);
      const lo = idx > 0 ? cur[idx - 1].t : 0, hi = idx < cur.length - 1 ? cur[idx + 1].t : len;
      const t = m.shiftKey ? start.t : onSample(Math.max(lo, Math.min(hi, tAt(mx))));
      let db = m.altKey ? start.db + (dbOf(my) - dbOf(Yof(start.db))) * 0.2 : dbOf(my);
      db = +Math.max(FLOOR_DB, Math.min(MAX_DB, db)).toFixed(2);
      change('Move curve point', (d) => ({ pieces: d.pieces, curve: d.curve.map((p, j) => (j === idx ? { ...p, t, db } : p)) }), key);
    }, () => { hot = null; redraw(); }, 'grabbing');
  };

  const onMove = (ev: React.MouseEvent) => {
    if (ev.buttons) return;
    const { x, y } = local(ev);
    const c = main.current!;
    if (y < TOP) { c.style.cursor = 'pointer'; return; }
    if (u.tool === 'curve') {
      const i = pointAt(x, y);
      if (i !== hot) { hot = i >= 0 ? i : null; redraw(); }
      c.style.cursor = i >= 0 ? 'grab' : ev.altKey ? 'ns-resize' : 'crosshair';
      return;
    }
    const s = u.sel;
    c.style.cursor = s && (Math.abs(Xof(s.a) - x) < 5 || Math.abs(Xof(s.b) - x) < 5) ? 'ew-resize' : 'text';
  };

  const onContext = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const { x, y } = local(ev);
    const t = tAt(x);
    if (u.tool === 'curve') {
      const i = pointAt(x, y);
      if (i >= 0) {
        const p = cur().curve[i];
        openMenu(ev.clientX, ev.clientY, [
          { head: `Point · ${fmtDb(p.db)} dB · ${fmtTime(p.t)}` },
          { label: 'Set level…', on: () => askText(ev.clientX, ev.clientY, 'Level (dB)', p.db <= FLOOR_DB ? '-60' : String(p.db), (s) => { const db = Number(s); if (Number.isFinite(db)) change('Curve point level', (d) => ({ pieces: d.pieces, curve: tidyCurve(d.curve.map((q, j) => (j === i ? { ...q, db: Math.max(FLOOR_DB, Math.min(MAX_DB, db)) } : q))) })); }, { type: 'number' }) },
          { label: 'Straighten the stretch after it', disabled: !p.bend, on: () => change('Straighten', (d) => ({ pieces: d.pieces, curve: d.curve.map((q, j) => (j === i ? { ...q, bend: undefined } : q)) })) },
          { label: 'Remove the point', on: () => change('Curve point removed', (d) => ({ pieces: d.pieces, curve: tidyCurve(d.curve.filter((_, k) => k !== i)) })) },
          '-',
          { label: 'Clear the whole curve', on: () => change('Clear the curve', (d) => ({ pieces: d.pieces, curve: [] })) },
        ]);
        return;
      }
    }
    const s = u.sel, has = !!s && s.b - s.a > 1e-6;
    if (!has || t < s!.a || t > s!.b) { if (!has) seek(onSample(t)); }
    openMenu(ev.clientX, ev.clientY, [
      { head: has ? `Selection · ${(s!.b - s!.a).toFixed(3)} s` : `At ${fmtTime(onSample(t))}` },
      { label: 'Cut', hint: '⌘X', disabled: !has, on: cutSel },
      { label: 'Copy', hint: '⌘C', disabled: !has, on: () => void copySel() },
      { label: wv.get().editMode === 'overwrite' ? 'Paste over what is there' : has ? 'Paste in place of the selection' : 'Paste at the cursor', hint: '⌘V', disabled: !hasClip(), on: pasteClip },
      { label: 'Duplicate', hint: '⌘D', disabled: !has, on: duplicateSel },
      { label: wv.get().editMode === 'overwrite' ? 'Delete (leaves silence)' : 'Delete', hint: 'Del', disabled: !has, on: deleteSel },
      { label: wv.get().editMode === 'overwrite' ? 'Switch to ripple edit' : 'Switch to overwrite edit', hint: 'R', on: () => wv.set({ editMode: wv.get().editMode === 'overwrite' ? 'ripple' : 'overwrite' }) },
      '-',
      { label: 'Silence', hint: '⌘L', disabled: !has, on: silenceSel },
      { label: 'Crop to the selection', hint: '⌘T', disabled: !has, on: cropSel },
      { label: 'Reverse', disabled: !has, on: reverseSel },
      { label: 'Fade in', disabled: !has, on: () => fadeSel('in') },
      { label: 'Fade out', disabled: !has, on: () => fadeSel('out') },
      { label: has ? 'Normalize the selection' : 'Normalize all', on: normalizeSel },
      '-',
      { label: 'Select this piece', hint: 'double-click', on: () => selectPiece(t) },
      { label: 'Select all', hint: '⌘A', on: selectAll },
    ]);
  };

  const onOverDown = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const r = over.current!.getBoundingClientRect();
    const k = r.width / Math.max(lenNow(), 1e-6);
    const go = (cx: number) => { const { pps } = wv.get(); const span = viewW / pps; wv.set(clampView(pps, (cx - r.left) / k - span / 2)); };
    go(ev.clientX);
    drag(ev, (m) => go(m.clientX), () => {});
  };

  const missing = missingSources(e);
  void vv;
  return (
    <div className="wv-main">
      <div className="wv-over"><canvas ref={over} style={{ width: size.w, height: 30 }} onMouseDown={onOverDown} /></div>
      <div className="wv-lanes" ref={wrap}>
        <canvas ref={main} style={{ width: size.w, height: size.h }} onMouseDown={onDown} onMouseMove={onMove} onContextMenu={onContext} />
        {!ready ? <div className="wv-wait"><L.Loader2 className="dw-spin" /> {missing.length ? `missing: ${missing.join(', ')}` : 'rendering…'}</div> : null}
      </div>
    </div>
  );
};

// ---- inspector --------------------------------------------------------------------------------------------------

const Num: React.FC<{ value: number; onSet: (v: number) => void; step?: number; digits?: number; title?: string; suffix?: string; disabled?: boolean }> = ({ value, onSet, step = 0.001, digits = 6, title, suffix, disabled }) => {
  const [txt, setTxt] = useState<string | null>(null);
  const ok = () => { if (txt === null) return; const v = Number(txt); setTxt(null); if (Number.isFinite(v)) onSet(v); };
  return (
    <label className="wv-num" title={title}>
      <input type="number" step={step} disabled={disabled} value={txt ?? +value.toFixed(digits)} onChange={(ev) => setTxt(ev.target.value)} onBlur={ok}
        onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === 'Enter') ok(); if (ev.key === 'Escape') setTxt(null); }} />
      {suffix ? <span className="dim">{suffix}</span> : null}
    </label>
  );
};

const Side: React.FC<{ e: WaveEdit }> = ({ e }) => {
  const sel = useWv((s) => s.sel);
  const ow = useWv((s) => s.editMode) === 'overwrite';
  const cursor = useWv((s) => s.cursor);
  const soft = useWv((s) => s.soft);
  const gainDb = useWv((s) => s.gainDb);
  const normDb = useWv((s) => s.normDb);
  const project = useStore((s) => s.project);
  useView();
  const saved = inProject(e.id);
  const len = editLength(e);
  const sr = engine.ctx.sampleRate;
  const has = !!sel && sel.b - sel.a > 1e-6;
  const setSel = (a: number, b: number) => { a = onSample(Math.max(0, Math.min(len, a))); b = onSample(Math.max(0, Math.min(len, b))); wv.set({ sel: b > a ? { a, b } : null }); reveal(a); };
  const blocks = allTracks(project).flatMap((t) => t.blocks.filter((b) => b.src === `wave:${e.id}`).map(() => t.name));
  const pk = has && currentView() ? loudest(e, sel!) : null;
  const rename = (name: string) => {
    if (!name.trim()) return;
    if (saved) store.edit((p) => { const w = p.waves?.find((x) => x.id === e.id); if (w) w.name = name.trim(); }, { label: 'Wave · Rename' });
    else if (wv.get().draft) wv.set({ draft: { ...wv.get().draft!, name: name.trim() } });
  };
  return (
    <div className="dw-side wv-side">
      <section>
        <h4><L.AudioLines /> <span className="wv-name" title="click to rename" onClick={(ev) => askText(ev.clientX, ev.clientY, 'Name', e.name, rename)}>{e.name}</span></h4>
        <div className="dim mono">{e.from.src.split('/').pop()} · {fmtTime(e.from.offset)} → {fmtTime(e.from.offset + e.from.dur)}</div>
        <div className="dim">{fmtTime(len)} · {Math.round(len * sr).toLocaleString()} samples · {e.pieces.length} piece{e.pieces.length === 1 ? '' : 's'}{e.curve.length ? ` · curve of ${e.curve.length} points` : ''}</div>
        <div className={`wv-status ${saved ? 'on' : ''}`}>
          {!saved ? 'Nothing changed yet.'
            : e.of === 'clip' ? <>Not baked: the clip plays it live, in the preview and the render. Baking writes it to a WAV the clip then plays.</>
            : e.of === 'block' ? <>Not baked: {blocks.length ? <>the DAW plays it live ({blocks.length > 1 ? `${blocks.length} blocks` : `a block on ${blocks[0]}`}).</> : 'no block plays it any more.'}</>
            : <>Not baked: the video still plays the original song. Baking saves the edit next to it, analyses it and makes it the song; the tempo map, markers, cues and timed lyrics move with the audio{Math.abs(len - e.from.dur) > 0.01 ? <b> (the length changed by {(len - e.from.dur).toFixed(2)} s: the clips on the timeline do not move)</b> : null}.</>}
        </div>
        <div className="dw-row">
          <button className="accent" disabled={!saved} onClick={() => void bake()} {...tip('Bake', e.of !== 'song' ? 'Render it into a WAV (in media/audio/baked/); its blocks play that file from then on' : 'Render it into a WAV next to the song, analyse it, and make it the project’s song')}><L.Download /> Bake</button>
          <button disabled={!saved} onClick={() => discard()} {...tip('Discard', e.of === 'block' ? 'Drop the edit: its blocks play their original audio again (undoable)' : 'Drop the edit (undoable)')}><L.Undo2 /> Discard</button>
          <button onClick={() => { closeEdit(); }} {...tip('Close', 'Keeps the edit in the project (unbaked) to come back to')}>Close</button>
        </div>
      </section>
      <section>
        <h4>Selection</h4>
        <div className="wv-grid">
          <span className="dim">start</span><Num value={sel?.a ?? cursor} onSet={(v) => setSel(v, sel ? sel.b : v + 0.5)} suffix="s" />
          <span className="dim">end</span><Num value={sel?.b ?? cursor} disabled={!sel} onSet={(v) => sel && setSel(sel.a, v)} suffix="s" />
          <span className="dim">length</span><Num value={sel ? sel.b - sel.a : 0} disabled={!sel} onSet={(v) => sel && setSel(sel.a, sel.a + v)} suffix="s" />
          <span className="dim">cursor</span><Num value={cursor} onSet={(v) => { seek(v); reveal(v); }} suffix="s" />
        </div>
        <div className="dim">{has ? `${Math.round((sel!.b - sel!.a) * sr).toLocaleString()} samples · peak ${pk !== null && Number.isFinite(pk) ? `${pk.toFixed(1)} dBFS` : 'silence'}` : 'drag across the waveform to select'}</div>
        <div className="dw-row">
          <button onClick={selectAll}>All</button>
          <button disabled={!sel} onClick={() => wv.set({ sel: null })}>None</button>
          <button disabled={!sel} onClick={() => sel && zoomTo(sel.a, sel.b)}>Zoom to it</button>
        </div>
      </section>
      <section>
        <h4>Edit <span className="dim wv-modetag">{ow ? 'overwrite: nothing moves' : 'ripple: what follows moves'}</span></h4>
        <div className="wv-tools">
          <button disabled={!has} onClick={cutSel} {...tip('Cut', ow ? 'Onto the clipboard, silence left in its place (overwrite)' : 'Take it out (on the clipboard); what follows moves up', '⌘X')}><L.Scissors /> Cut</button>
          <button disabled={!has} onClick={() => void copySel()} {...tip('Copy', undefined, '⌘C')}><L.Copy /> Copy</button>
          <button disabled={!hasClip()} onClick={pasteClip} {...tip('Paste', ow ? 'Written over what is there, from the cursor or the selection\'s start (overwrite)' : 'At the cursor (inserted), or in place of the selection', '⌘V')}><L.ClipboardPaste /> Paste</button>
          <button disabled={!has} onClick={deleteSel} {...tip('Delete', ow ? 'Silence in its place (overwrite)' : 'Take it out; what follows moves up', 'Del')}><L.Trash2 /> Delete</button>
          <button disabled={!has} onClick={duplicateSel} {...tip('Duplicate', ow ? 'A copy written over what follows it (overwrite)' : 'A copy right after it; what follows moves on', '⌘D')}><L.CopyPlus /> Duplicate</button>
          <button disabled={!has} onClick={silenceSel} {...tip('Silence', 'Same length, no sound', '⌘L')}><L.VolumeX /> Silence</button>
          <button disabled={!has} onClick={cropSel} {...tip('Crop', 'Keep only the selection', '⌘T')}><L.Crop /> Crop</button>
          <button disabled={!has} onClick={reverseSel} {...tip('Reverse', 'Play the selection backwards')}><L.FlipHorizontal2 /> Reverse</button>
        </div>
      </section>
      <section>
        <h4>Level</h4>
        <div className="dw-row wv-inl">
          <span className="dim">gain</span><Num value={gainDb} step={0.5} digits={2} onSet={(v) => wv.set({ gainDb: Math.max(0.1, Math.min(24, Math.abs(v))) })} suffix="dB" />
          <button disabled={!has} onClick={() => gainSel(-gainDb)} title="quieter">−</button>
          <button disabled={!has} onClick={() => gainSel(gainDb)} title="louder">+</button>
        </div>
        <div className="dw-row wv-inl">
          <span className="dim">normalize to</span><Num value={normDb} step={0.5} digits={2} onSet={(v) => wv.set({ normDb: Math.max(-40, Math.min(0, v)) })} suffix="dBFS" />
          <button onClick={normalizeSel} title="its loudest sample lands on the target">{has ? 'Selection' : 'All'}</button>
        </div>
        <div className="dw-row wv-inl">
          <button disabled={!has} onClick={() => fadeSel('in')}><L.TrendingUp /> Fade in</button>
          <button disabled={!has} onClick={() => fadeSel('out')}><L.TrendingDown /> Fade out</button>
          <label className="wv-soft" title="fade shape: even in dB (left) … even in amplitude (right)">
            <input type="range" min={0} max={1} step={0.05} value={soft} onChange={(ev) => wv.set({ soft: Number(ev.target.value) })} />
            <FadeIcon soft={soft} />
          </label>
        </div>
        <div className="dim">Fades and points are drawn on the volume curve (<b>E</b>). Gain changes the pieces themselves.</div>
        <div className="dw-row">
          <button onClick={() => wv.set({ tool: 'curve' })}><L.Spline /> Draw the curve</button>
          <button disabled={!e.curve.length} onClick={() => change(has ? 'Clear the curve in the selection' : 'Clear the curve', (d) => ({ pieces: d.pieces, curve: has ? tidyCurve([...d.curve.filter((p) => p.t < sel!.a || p.t > sel!.b), { t: sel!.a, db: curveAt(d.curve, sel!.a) }, { t: sel!.b, db: curveAt(d.curve, sel!.b) }]) : [] }))}>Clear {has ? 'in selection' : 'curve'}</button>
        </div>
      </section>
      <EditList current={e.id} />
    </div>
  );
};

const FadeIcon: React.FC<{ soft: number }> = ({ soft }) => {
  const pts = Array.from({ length: 21 }, (_, i) => { const u = i / 20; const v = dbPos(FLOOR_DB + -FLOOR_DB * bendShape(u, -soft)); return `${u * 30},${14 - v * 13}`; });
  return <svg width={30} height={14} className="wv-fadeicon"><polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth={1.4} /></svg>;
};

const EditList: React.FC<{ current?: string }> = ({ current }) => {
  const list = edits(useStore((s) => s.project));
  const hasSong = useStore((s) => !!s.project.audio && !feedsVideo(s.project));
  return (
    <section>
      <h4>Edits in this project</h4>
      {list.length ? list.map((w) => (
        <div key={w.id} className={`wv-item ${w.id === current ? 'on' : ''}`}>
          <button className="link" onClick={() => openEdit(w.id)} title="open">{w.name}</button>
          <span className="dim">{w.of} · {editLength(w).toFixed(2)} s</span>
          <span className="grow" />
          <button className="dw-ib" onClick={() => void bake(w.id)} title="bake"><L.Download /></button>
          <button className="dw-ib" onClick={() => discard(w.id)} title="discard"><L.X /></button>
        </div>
      )) : <div className="dim">None waiting to be baked.</div>}
      <div className="dw-row">
        <button disabled={!hasSong} onClick={() => void openSong()} title={hasSong ? 'open the song in the editor' : 'the project has no song file (or the video plays the DAW mix)'}><L.Music /> Edit the song</button>
        <button onClick={() => store.set({ mode: 'daw' })} title="double-click a block there to edit it"><L.AudioWaveform /> A DAW block…</button>
      </div>
    </section>
  );
};

// ---- keys -------------------------------------------------------------------------------------------------------

function useKeys() {
  useEffect(() => {
    const takesText = (el: HTMLInputElement) =>
      el.isContentEditable || (el.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(el.type)) || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
    const onKey = (ev: KeyboardEvent) => {
      if (store.state.mode !== 'wave' || (window as any).__mvModalKeys) return;
      if (takesText(ev.target as HTMLInputElement)) return;
      const k = ev.key.toLowerCase();
      const ctrl = ev.ctrlKey || ev.metaKey;
      const u = wv.get();
      const e = doc();
      let used = true;
      if (k === ' ') { if (ev.shiftKey) playSelection(); else togglePlay(); }
      else if (ctrl && k === 'z' && !ev.shiftKey) store.doUndo();
      else if (ctrl && (k === 'y' || (k === 'z' && ev.shiftKey))) store.doRedo();
      else if (ctrl && k === 's') void store.save();
      else if (!e) used = k === 'escape' ? (goBack(), true) : false;
      else if (ctrl && k === 'a') selectAll();
      else if (ctrl && k === 'x') cutSel();
      else if (ctrl && k === 'c') { if (!copySel()) used = false; }
      else if (ctrl && k === 'v') pasteClip();
      else if (ctrl && k === 'd') duplicateSel();
      else if (ctrl && k === 'l') silenceSel();
      else if (ctrl && k === 't') cropSel();
      else if (ctrl) used = false;
      else if (k === 'delete' || k === 'backspace') deleteSel();
      else if (k === 'escape') { if (u.sel) wv.set({ sel: null }); else goBack(); }
      else if (k === 'home' || k === 'enter') { seek(u.sel?.a ?? 0); reveal(u.sel?.a ?? 0); }
      else if (k === 'end') { seek(editLength(e)); reveal(editLength(e)); }
      else if (k === 'v') wv.set({ tool: 'select' });
      else if (k === 'e') wv.set({ tool: 'curve' });
      else if (k === 'z' && ev.shiftKey) zoomFit();
      else if (k === 'z') wv.set({ zero: !u.zero });
      else if (k === 'f') { if (u.sel) zoomTo(u.sel.a, u.sel.b); }
      else if (k === 'l') wv.set({ loop: !u.loop });
      else if (k === 'r') wv.set({ editMode: u.editMode === 'ripple' ? 'overwrite' : 'ripple' });
      else if (k === 'h') toggleHistory('wave');
      else if (k === '+' || k === '=') zoomAt(1.6, Math.max(0, Math.min(viewW, (u.cursor - u.scroll) * u.pps)));
      else if (k === '-' || k === '_') zoomAt(1 / 1.6, Math.max(0, Math.min(viewW, (u.cursor - u.scroll) * u.pps)));
      else if (k === 'arrowleft' || k === 'arrowright') {
        // a pixel (a sample when zoomed in that far); Shift: 20 pixels; with a selection and Alt: nudge its end
        const sr = engine.ctx.sampleRate;
        const d = Math.max(1 / sr, (ev.shiftKey ? 20 : 1) / u.pps) * (k === 'arrowleft' ? -1 : 1);
        if (ev.altKey && u.sel) { const b = onSample(Math.max(u.sel.a + 1 / sr, u.sel.b + d)); wv.set({ sel: { a: u.sel.a, b } }); }
        else { seek(u.cursor + d); reveal(u.cursor + d); }
      } else used = false;
      if (used) { ev.preventDefault(); ev.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

// ---- screen -----------------------------------------------------------------------------------------------------

export const WaveScreen: React.FC = () => {
  useKeys();
  const e = useDoc();
  const sideOff = useStore((s) => s.sideOff);
  const [sideW, setSideW] = usePersistedSize('wave-side', () => 320);
  useEffect(() => {
    (window as any).__player?.pause?.();
    if (engine.playing) engine.stop();
    return () => { if (player.playing) stopPlay(); };
  }, []);
  // an edit whose draft is gone (a reload) and that is not in the project: nothing to show
  useEffect(() => { if (!e && wv.get().id) wv.set({ id: null }); }, [e]);
  return (
    <div className={`wavescreen ${sideOff ? 'no-side' : ''}`} style={{ '--wv-side': `${sideW}px` } as React.CSSProperties}>
      <Header e={e} />
      {e ? (
        <div className="wv-body">
          <Editor key={e.id} e={e} />
          {sideOff ? null : <><Splitter dir="x" size={sideW} min={240} max={() => Math.max(280, window.innerWidth - 600)} sign={-1} onSize={setSideW} /><Side e={e} /></>}
        </div>
      ) : (
        <div className="dw-empty wv-empty">
          <L.AudioLines />
          <h3>Wave editor</h3>
          <p className="dim">Double-click a block in the DAW, or pick the song (or a stretch of it: set A and B on the timeline, then right-click), to edit it here down to the sample. Nothing is written until you bake it.</p>
          <div className="wv-emptylist"><EditList /></div>
        </div>
      )}
      <MenuHost />
    </div>
  );
};

