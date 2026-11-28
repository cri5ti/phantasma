// Morph point editor: the two pictures of a Morph transition side by side with their face landmarks, and a live preview
// of the in-between. Points are per picture (an edit shows in every morph that picture takes part in); the same landmark
// number is the same spot of the face in every picture, so a selection applies to both sides.
//
// Tools:  Select  click / box (Shift adds, Ctrl removes), drag moves the selection; arrows nudge (Shift ×5)
//         Soft    drag anywhere: every point within the radius follows, fading out towards the edge (bulk reshaping)
//         Layer   paint points hidden in that picture (Alt = visible, Ctrl = back to detected) — depth layering
//         Point   click to add a custom point (outside the face, pins a feature for the body layer); the other picture
//                 gets an estimate from the optical flow, shown red there until you place it by hand
//         Seam    drag from one mesh point to another to force that edge into the body mesh; click a seam to remove it
// Trackpad / wheel scroll pans, Shift+scroll (or pinch) zooms, right / middle drag (or Space + drag) pans — in every
// view, the preview too. "Lock views" makes all three views follow each other (same spot of the face, same zoom); Alt
// held during a gesture flips that for the gesture. Cmd/Ctrl+Z / Shift+Cmd/Ctrl+Z undo / redo. Esc closes (saves).
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { assetsVersion, imageFor, onAssets } from '../gen/assets';
import {
  addCustom, customOf, deleteCustom, drawFacePair, editPoint, editVis, ensureCustom, faceMesh, facePoints, moveCustom, pairEase, pairMesh, pairPoints, toggleSeam, faceVis, isEdited, restoreEdits, saveEdits, snapshotEdits,
  type FaceEdits, type FacePair, type FaceSet,
} from '../gen/facemorph';

type Tool = 'select' | 'soft' | 'layer' | 'add' | 'seam';
/** selection ids at or above this are custom points (id = CUST + custom point id) */
const CUST = 100000;
type Side = 0 | 1;
/** a view: the source point at the canvas centre + css px per source px */
interface View { cx: number; cy: number; s: number }
/** a view change, in screen terms (pan by px / zoom about a point), applied to one view or — locked — to every view */
type ViewOp = (v: View) => View;
type ViewFn = (op: ViewOp, alt: boolean) => void;
const panOp = (dx: number, dy: number): ViewOp => (v) => ({ ...v, cx: v.cx - dx / v.s, cy: v.cy - dy / v.s });
/** zoom by k about the screen point (ox, oy) from the canvas centre: the source point there stays put */
const zoomOp = (k: number, ox: number, oy: number): ViewOp => (v) => {
  const s = Math.max(0.2, Math.min(60, v.s * k));
  return { s, cx: v.cx + ox / v.s - ox / s, cy: v.cy + oy / v.s - oy / s };
};

/** view framing a source box in a w × h canvas */
const frame = (b: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number): View =>
  ({ cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, s: Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)) });

/** trackpad / wheel: scroll pans, Shift+scroll or pinch (ctrl) zooms about the pointer (ox, oy from the canvas centre) */
function wheelOp(e: React.WheelEvent, ox: number, oy: number): ViewOp {
  const unit = e.deltaMode === 1 ? 16 : 1;
  if (e.shiftKey || e.ctrlKey) {
    // Shift turns a vertical wheel into a horizontal one on some systems: either axis zooms then
    const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit;
    return zoomOp(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.002)), ox, oy);
  }
  return panOp(-e.deltaX * unit, -e.deltaY * unit);
}

/** well-known MediaPipe landmarks (left / right = the person's own) */
const NAMES: Record<number, string> = {
  1: 'nose tip', 2: 'under the nose', 6: 'nose bridge', 168: 'between the brows', 10: 'forehead top', 152: 'chin',
  33: 'right eye, outer corner', 133: 'right eye, inner corner', 263: 'left eye, outer corner', 362: 'left eye, inner corner',
  159: 'right upper eyelid', 145: 'right lower eyelid', 386: 'left upper eyelid', 374: 'left lower eyelid',
  61: 'right mouth corner', 291: 'left mouth corner', 0: 'upper lip, top', 17: 'lower lip, bottom', 13: 'upper lip, inner', 14: 'lower lip, inner',
  234: 'right cheek edge', 454: 'left cheek edge', 468: 'right iris centre', 473: 'left iris centre', 105: 'right brow', 334: 'left brow',
};
/** outline colour per region */
const REGION_COL: Record<string, string> = {
  oval: '#ffb03b', lips: '#ff5d8f', 'left eye': '#4dd4ff', 'right eye': '#4dd4ff', 'left iris': '#7cf29a', 'right iris': '#7cf29a',
  'left brow': '#c48bff', 'right brow': '#c48bff', nose: '#f2e05c',
};

/** the triangle mesh and / or the coloured feature outlines of points P, in source units (lw = one screen px) */
function drawGuides(g: CanvasRenderingContext2D, S: FaceSet, P: Float32Array, mesh: boolean, outlines: boolean, lw: number) {
  if (mesh) {
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.lineWidth = lw;
    g.beginPath();
    const T = faceMesh(S);
    for (let k = 0; k < T.length; k += 3) {
      const a = T[k], b = T[k + 1], c = T[k + 2];
      g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); g.lineTo(P[c * 2], P[c * 2 + 1]); g.closePath();
    }
    g.stroke();
  }
  if (outlines && S.edges) {
    g.lineWidth = 1.6 * lw;
    for (const [k, es] of Object.entries(S.edges)) {
      g.strokeStyle = REGION_COL[k] ?? '#fff';
      g.beginPath();
      for (const [a, b] of es) { g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); }
      g.stroke();
    }
  }
}

/** faces mode: the triangles shown (around the selection, or all) and the hovered one, shared by the three views */
interface Faces { on: boolean; tris: number[]; hover: number; setHover: (k: number) => void }

/** shade the shown triangles; the hovered one stands out */
function drawFaces(g: CanvasRenderingContext2D, S: FaceSet, P: Float32Array, F: Faces, lw: number) {
  if (!F.on) return;
  const T = faceMesh(S);
  const path = (k: number) => {
    const a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2];
    g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); g.lineTo(P[c * 2], P[c * 2 + 1]); g.closePath();
  };
  g.beginPath();
  for (const k of F.tris) path(k);
  g.fillStyle = 'rgba(80,220,255,0.12)';
  g.fill();
  g.strokeStyle = 'rgba(80,220,255,0.55)';
  g.lineWidth = lw;
  g.stroke();
  if (F.hover >= 0) {
    g.beginPath();
    path(F.hover);
    g.fillStyle = 'rgba(255,140,40,0.45)';
    g.fill();
    g.strokeStyle = '#ffb03b';
    g.lineWidth = 2 * lw;
    g.stroke();
  }
}

/** the body mesh of a pair in one picture: thin edges, seams thick orange */
function drawBody(g: CanvasRenderingContext2D, M: { posA: Float32Array; posB: Float32Array; tris: Uint32Array; seams: [number, number][] }, side: 0 | 1, lw: number, e?: number) {
  const P = e === undefined ? (side === 0 ? M.posA : M.posB) : M.posA.map((v, i) => v + (M.posB[i] - v) * e);
  const T = M.tris;
  g.strokeStyle = 'rgba(140,255,160,0.55)';
  g.lineWidth = lw;
  g.beginPath();
  for (let k = 0; k < T.length; k += 3) {
    const a = T[k], b = T[k + 1], c = T[k + 2];
    g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); g.lineTo(P[c * 2], P[c * 2 + 1]); g.closePath();
  }
  g.stroke();
  g.strokeStyle = '#ff9f43';
  g.lineWidth = 2.5 * lw;
  g.beginPath();
  for (const [i, j] of M.seams) { g.moveTo(P[i * 2], P[i * 2 + 1]); g.lineTo(P[j * 2], P[j * 2 + 1]); }
  g.stroke();
}

/** the shown triangle under source point (x, y), or -1 */
function triAt(S: FaceSet, P: Float32Array, tris: number[], x: number, y: number): number {
  const T = faceMesh(S);
  for (const k of tris) {
    const a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2];
    const ax = P[a * 2], ay = P[a * 2 + 1], bx = P[b * 2], by = P[b * 2 + 1], cx = P[c * 2], cy = P[c * 2 + 1];
    const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by), d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy), d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return k;
  }
  return -1;
}

const falloff = (d: number, r: number) => (d >= r ? 0 : (1 - (d / r) ** 2) ** 2);

/** landmark bbox of a picture, padded */
function faceBox(P: Float32Array, n: number, pad = 0.25) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, P[i * 2]); x1 = Math.max(x1, P[i * 2]); y0 = Math.min(y0, P[i * 2 + 1]); y1 = Math.max(y1, P[i * 2 + 1]); }
  const w = x1 - x0, h = y1 - y0;
  return { x0: x0 - w * pad, y0: y0 - h * pad, x1: x1 + w * pad, y1: y1 + h * pad };
}

export const FaceEditor: React.FC<{
  pair: FacePair;
  names: [string, string];
  tp: Record<string, unknown>;
  onParam: (key: string, v: string) => void;
  onClose: () => void;
}> = ({ pair, names, tp, onParam, onClose }) => {
  const onLayering = (v: 'flat' | 'depth') => onParam('layering', v);
  const S = pair.S;
  const ver = useSyncExternalStore(onAssets, assetsVersion);
  const [tool, setTool] = useState<Tool>('select');
  const [radius, setRadius] = useState(40);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState<'A' | 'B' | 'both'>('both');
  const [mesh, setMesh] = useState(false);
  const [outlines, setOutlines] = useState(true);
  const [overlay, setOverlay] = useState(true);
  const [facesOn, setFacesOn] = useState(false);
  const [bodyMesh, setBodyMesh] = useState(false);
  // hide the face landmarks (only the custom points stay: drawn, pickable, box-selectable)
  const [facePts, setFacePts] = useState(() => { try { return localStorage.getItem('mv.fe.facePts') !== '0'; } catch { return true; } });
  const toggleFacePts = (v: boolean) => { setFacePts(v); try { localStorage.setItem('mv.fe.facePts', v ? '1' : '0'); } catch { /* ignore */ } };
  // custom points known in only one of the two pictures get an estimated spot in the other
  useEffect(() => { ensureCustom(S, pair.ia, pair.ib); }, [S, pair.ia, pair.ib]);
  /** the first custom point switches the body layer from plain flow to pins (flow corrected to the points) */
  const customAdded = () => { if ((tp.body ?? 'flow') === 'flow') { onParam('body', 'pins'); setMsg('outside the face → pins (flow corrected to your points)'); setTimeout(() => setMsg(''), 4000); } };
  const [hoverTri, setHoverTri] = useState(-1);
  // triangles touching the selected points (all of them with nothing selected)
  const faceTris = React.useMemo(() => {
    const T = faceMesh(S), out: number[] = [];
    for (let k = 0; k < T.length / 3; k++) if (!sel.size || sel.has(T[k * 3]) || sel.has(T[k * 3 + 1]) || sel.has(T[k * 3 + 2])) out.push(k);
    return out;
  }, [S, sel]);
  const faces: Faces = { on: facesOn, tris: faceTris, hover: facesOn ? hoverTri : -1, setHover: setHoverTri };
  /** hidden / visible only matter with depth layering: switch to it on the first visibility edit */
  const visEdit = () => { if (tp.layering !== 'depth' && depth) { onLayering('depth'); setMsg('layering → depth (hidden / visible only matter there)'); setTimeout(() => setMsg(''), 4000); } };
  const [x, setX] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState('');
  // views: A, B, preview
  // remembered per face pair (this browser): reopening the editor / reloading brings the same framing back
  const viewKey = `mv.fe.views.${S.dir}.${S.files[pair.ia]}|${S.files[pair.ib]}`;
  const [views, setViews] = useState<(View | null)[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(viewKey) ?? 'null');
      if (Array.isArray(v) && v.length === 3) return v.map((x) => (x && [x.cx, x.cy, x.s].every(Number.isFinite) ? x : null));
    } catch { /* ignore */ }
    return [null, null, null];
  });
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        if (views.every((v) => !v)) localStorage.removeItem(viewKey);
        else localStorage.setItem(viewKey, JSON.stringify(views.map((v) => (v ? { cx: +v.cx.toFixed(2), cy: +v.cy.toFixed(2), s: +v.s.toFixed(4) } : null))));
      } catch { /* ignore */ }
    }, 300);
    return () => clearTimeout(t);
  }, [views, viewKey]);
  const [locked, setLocked] = useState(() => { try { return localStorage.getItem('mv.fe.lock') === '1'; } catch { return false; } });
  const lockRef = useRef(locked);
  lockRef.current = locked;
  // locked: the same relative move on every view (offsets set while unlocked are kept)
  const viewFn = (i: number): ViewFn => (op, alt) =>
    setViews((vs) => vs.map((v, k) => (v && (k === i || lockRef.current !== alt) ? op(v) : v)));
  const initView = (i: number, v: View, force = false) => setViews((vs) => (vs[i] && !force ? vs : vs.map((x, k) => (k === i ? v : x))));
  // splitters: A | B (h = share of the width for A), pictures / preview (v = share of the height for the pictures)
  const [split, setSplit] = useState<{ h: number; v: number }>(() => {
    try { return { h: 0.5, v: 0.6, ...JSON.parse(localStorage.getItem('mv.fe.split') ?? '{}') }; } catch { return { h: 0.5, v: 0.6 }; }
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
      try { localStorage.setItem('mv.fe.split', JSON.stringify(last)); } catch { /* ignore */ }
    };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  const toggleLock = () => setLocked((l) => { try { localStorage.setItem('mv.fe.lock', l ? '0' : '1'); } catch { /* ignore */ } return !l; });
  const [dirty, setDirty] = useState(false);
  const undo = useRef<FaceEdits[]>([]);
  const redo = useRef<FaceEdits[]>([]);
  const n = S.nLand;
  const depth = !!S.depth;

  const checkpoint = useCallback(() => { undo.current.push(snapshotEdits(S)); redo.current = []; setDirty(true); }, [S]);
  const doUndo = () => { const e = undo.current.pop(); if (!e) return; redo.current.push(snapshotEdits(S)); restoreEdits(S, e); setDirty(true); };
  const doRedo = () => { const e = redo.current.pop(); if (!e) return; undo.current.push(snapshotEdits(S)); restoreEdits(S, e); setDirty(true); };
  const save = async () => {
    try { await saveEdits(S); setDirty(false); setMsg('saved'); setTimeout(() => setMsg(''), 1500); } catch (err) { setMsg(`save failed: ${err}`); }
  };
  const close = async () => { if (dirty) await save(); onClose(); };

  // ---- selection ops ----------------------------------------------------------------------------------------------
  const sides = (): Side[] => (target === 'A' ? [0] : target === 'B' ? [1] : [0, 1]);
  const fOf = (s: Side) => (s === 0 ? pair.ia : pair.ib);
  const forSel = (fn: (f: number, v: number, P: Float32Array) => void) => {
    if (!sel.size) return;
    checkpoint();
    for (const s of sides()) { const f = fOf(s); const P = facePoints(S, f); for (const v of sel) if (v < CUST) fn(f, v, P); }
  };
  const transformSel = (k: number, deg: number) => {
    if (!sel.size) return;
    checkpoint();
    for (const s of sides()) {
      const f = fOf(s), P = facePoints(S, f);
      const lm = [...sel].filter((u) => u < CUST);
      if (!lm.length) continue;
      let cx = 0, cy = 0;
      for (const v of lm) { cx += P[v * 2]; cy += P[v * 2 + 1]; }
      cx /= lm.length; cy /= lm.length;
      const c = Math.cos((deg * Math.PI) / 180), sn = Math.sin((deg * Math.PI) / 180);
      for (const v of [...sel].filter((u) => u < CUST)) {
        const dx = P[v * 2] - cx, dy = P[v * 2 + 1] - cy;
        editPoint(S, f, v, [cx + k * (dx * c - dy * sn), cy + k * (dx * sn + dy * c)]);
      }
    }
  };
  const nudge = (dx: number, dy: number) => {
    forSel((f, v, P) => editPoint(S, f, v, [P[v * 2] + dx, P[v * 2 + 1] + dy]));
    for (const s of sides()) {
      const f = fOf(s);
      for (const c of customOf(S).pts) { const q = c.at[S.files[f]]; if (q && sel.has(CUST + c.id)) moveCustom(S, c.id, f, [q[0] + dx, q[1] + dy]); }
    }
  };
  const selectRegion = (name: string, add: boolean) => {
    const ids = S.regions?.[name] ?? [];
    setSel((cur) => new Set([...(add ? cur : []), ...ids.filter((v) => v < n)]));
  };

  // ---- keys (captured: the timeline's shortcuts stay quiet while the editor is open) ------------------------------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    // typing in a text / number box keeps its keys; checkboxes, sliders and buttons don't (they keep focus after a click)
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'color'].includes((t as HTMLInputElement).type));
    if (typing) { if (e.key === 'Escape') t.blur(); e.stopPropagation(); return; }
    e.stopPropagation();
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (mod && k === 's') { e.preventDefault(); void save(); return; }
    if (k === 'escape') { void close(); return; }
    if (k === 'v') setTool('select');
    if (k === 'f') setTool('soft');
    if (k === 'l') setTool('layer');
    if (k === 'p') setTool('add');
    if (k === 'e') setTool('seam');
    if (k === 'delete' || k === 'backspace') {
      const ids = [...sel].filter((u) => u >= CUST).map((u) => u - CUST);
      if (ids.length) { checkpoint(); deleteCustom(S, ids); setSel(new Set([...sel].filter((u) => u < CUST))); }
    }
    if (k === 'a' && mod) { e.preventDefault(); setSel(new Set(Array.from({ length: n }, (_, i) => i))); }
    const step = e.shiftKey ? 5 : 1;
    if (k === 'arrowleft') { e.preventDefault(); nudge(-step, 0); }
    if (k === 'arrowright') { e.preventDefault(); nudge(step, 0); }
    if (k === 'arrowup') { e.preventDefault(); nudge(0, -step); }
    if (k === 'arrowdown') { e.preventDefault(); nudge(0, step); }
    if (k === ' ') { e.preventDefault(); setPlaying((p) => !p); }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h, true);
    // the main editor's shortcuts (its undo, play, …) stand down while this is open
    (window as any).__mvModalKeys = true;
    return () => { window.removeEventListener('keydown', h, true); (window as any).__mvModalKeys = false; };
  }, []);

  // ---- preview playback: ping-pong over 2.4 s ---------------------------------------------------------------------
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const t0 = performance.now() - x * 1200;
    const tick = (now: number) => {
      const ph = ((now - t0) / 1200) % 2;
      setX(ph < 1 ? ph : 2 - ph);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const layered = tp.layering === 'depth' && depth;
  const ctx = { S, n, depth, tool, radius, sel, setSel, mesh, outlines, checkpoint, ver, faces, visEdit, pair, layered, bodyMesh, customAdded, facePts };
  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.preventDefault()}>
      <div className="fe-bar">
        <b>Morph points</b>
        <span className="dim">{names[0]} → {names[1]}</span>
        <span className="fe-sep" />
        <span className="fe-group">
          {([['select', 'Select', L.MousePointer2, 'V'], ['soft', 'Soft move', L.Hand, 'F'], ['layer', 'Layer paint', L.Layers, 'L'], ['add', 'Point', L.CirclePlus, 'P'], ['seam', 'Seam', L.Spline, 'E']] as const).map(([t, label, Icon, key]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={`${label} (${key})`} disabled={t === 'layer' && !depth}><Icon /> {label}</button>
          ))}
        </span>
        {tool !== 'select' ? (
          <label className="fe-radius" title="brush radius (source px)">radius <input type="range" min={5} max={200} value={radius} onChange={(e) => setRadius(Number(e.target.value))} /> {radius}</label>
        ) : null}
        <span className="fe-sep" />
        <label title="feature outlines: face oval, lips, eyes, brows, irises, nose"><input type="checkbox" checked={outlines} onChange={(e) => setOutlines(e.target.checked)} /> outlines</label>
        <label title="the triangle mesh between the points (what the warp moves)"><input type="checkbox" checked={mesh} onChange={(e) => setMesh(e.target.checked)} /> mesh</label>
        <label title="show the face landmarks (off: only your custom points — they stay pickable alone)"><input type="checkbox" checked={facePts} onChange={(e) => toggleFacePts(e.target.checked)} /> face points</label>
        <label title="the body mesh: picture-edge anchors + face outline + your custom points, triangulated (seams force edges)"><input type="checkbox" checked={bodyMesh} onChange={(e) => setBodyMesh(e.target.checked)} /> body mesh</label>
        <label title="faces mode: shade the mesh triangles around the selected points (all with nothing selected); hover one to highlight it in every view and follow how it moves"><input type="checkbox" checked={facesOn} onChange={(e) => setFacesOn(e.target.checked)} /> faces</label>
        <button className={locked ? 'on' : ''} onClick={toggleLock} title="lock views: A, B and the preview pan / zoom together (hold Alt to flip this for one gesture)">
          {locked ? <L.Lock /> : <L.LockOpen />} lock views
        </button>
        <button onClick={() => setViews([null, null, null])} title="reset all views: each framed on its face again"><L.Scan /></button>
        <span className="grow" />
        {msg ? <span className="dim">{msg}</span> : null}
        <button onClick={doUndo} title="undo (⌘Z)"><L.Undo2 /></button>
        <button onClick={doRedo} title="redo (⇧⌘Z)"><L.Redo2 /></button>
        <button className={dirty ? 'primary' : ''} onClick={() => void save()} title="write faces.edit.json beside the face set (⌘S)"><L.Save /> Save</button>
        <button onClick={() => void close()} title="close (Esc) — saves first"><L.X /></button>
      </div>
      <div className="fe-bar fe-bar2">
        <span className="dim">Selection · {sel.size}</span>
        <button onClick={() => setSel(new Set(Array.from({ length: n }, (_, i) => i)))}>all</button>
        <button onClick={() => setSel(new Set())}>none</button>
        <button onClick={() => setSel((c) => new Set(Array.from({ length: n }, (_, i) => i).filter((i) => !c.has(i))))}>invert</button>
        {S.regions ? Object.keys(S.regions).map((r) => (
          <button key={r} onClick={(e) => selectRegion(r, e.shiftKey)} title={`select the ${r} (Shift = add)`}>{r}</button>
        )) : <span className="dim">(rerun analyze/faces.py for region groups)</span>}
        <span className="fe-sep" />
        <span className="dim">apply to</span>
        <span className="fe-group">
          {(['A', 'B', 'both'] as const).map((t) => <button key={t} className={target === t ? 'on' : ''} onClick={() => setTarget(t)}>{t}</button>)}
        </span>
        <button onClick={() => transformSel(0.97, 0)} title="shrink the selection about its centre"><L.Minimize2 /></button>
        <button onClick={() => transformSel(1.03, 0)} title="grow the selection about its centre"><L.Maximize2 /></button>
        <button onClick={() => transformSel(1, -2)} title="rotate the selection −2°"><L.RotateCcw /></button>
        <button onClick={() => transformSel(1, 2)} title="rotate the selection +2°"><L.RotateCw /></button>
        <button onClick={() => forSel((f, v) => editPoint(S, f, v, null))} title="move the selected points back to where they were detected"><L.RefreshCcw /> reset</button>
        {depth ? (
          <>
            <span className="fe-sep" />
            <span className="dim">layer</span>
            <button onClick={() => { visEdit(); forSel((f, v) => editVis(S, f, v, 0)); }} title="hidden in that picture: the morph takes these spots from the other picture, and the front of the face covers them"><L.EyeOff /> hidden</button>
            <button onClick={() => { visEdit(); forSel((f, v) => editVis(S, f, v, 1)); }} title="visible in that picture"><L.Eye /> visible</button>
            <button onClick={() => forSel((f, v) => editVis(S, f, v, null))} title="as detected"><L.Wand2 /> auto</button>
          </>
        ) : null}
      </div>
      <div className="fe-body" ref={bodyRef}>
        <div className="fe-panes" style={{ flex: `0 0 ${split.v * 100}%` }} ref={panesRef}>
          <div className="fe-pane-wrap" style={{ flex: `0 0 ${split.h * 100}%` }}>
            <Pane side={0} f={pair.ia} name={`A · ${names[0]}`} {...ctx} view={views[0]} onView={viewFn(0)} initView={(v) => initView(0, v)} />
          </div>
          <div className="fe-split v" onMouseDown={(e) => dragSplit(e, 'h')} title="drag to resize" />
          <div className="fe-pane-wrap" style={{ flex: 1 }}>
            <Pane side={1} f={pair.ib} name={`B · ${names[1]}`} {...ctx} view={views[1]} onView={viewFn(1)} initView={(v) => initView(1, v)} />
          </div>
        </div>
        <div className="fe-split h" onMouseDown={(e) => dragSplit(e, 'v')} title="drag to resize" />
        <div className="fe-preview">
          <Preview pair={pair} x={x} tp={tp} ver={ver} view={views[2]} onView={viewFn(2)} initView={(v, force) => initView(2, v, force)}
            overlay={overlay ? { mesh, outlines, sel, bodyMesh, facePts } : null} setSel={setSel} fm={faces} />
          <div className="fe-pctl">
            <button onClick={() => setPlaying(!playing)} title="play back and forth (Space)">{playing ? <L.Pause /> : <L.Play />}</button>
            <input type="range" min={0} max={1} step={0.001} value={x} onChange={(e) => { setPlaying(false); setX(Number(e.target.value)); }} />
            <span className="dim">{Math.round(x * 100)}%</span>
            <span className="fe-sep" />
            <label title="the in-between points (and the mesh / outlines when those are on) over the preview"><input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> points</label>
            <span className="fe-sep" />
            <span className="dim">outside the face</span>
            <span className="fe-group">
              {(['flow', 'pins', 'mesh'] as const).map((m) => (
                <button key={m} className={(tp.body ?? 'flow') === m ? 'on' : ''} onClick={() => onParam('body', m)}
                  title={m === 'flow' ? 'optical flow (automatic)' : m === 'pins' ? 'optical flow, corrected so your custom points land where placed' : 'only your body mesh: no optical flow, no tearing — areas between points stretch smoothly'}>{m}</button>
              ))}
            </span>
            <span className="fe-sep" />
            <span className="dim">layering</span>
            <span className="fe-group">
              <button className={tp.layering !== 'depth' ? 'on' : ''} onClick={() => onLayering('flat')} title="classic warp + dissolve">flat</button>
              <button className={tp.layering === 'depth' ? 'on' : ''} onClick={() => onLayering('depth')} disabled={!depth}
                title={depth ? 'the front of the face hides its far side; each spot comes from the picture that sees it' : 'needs a face set with depth: rerun analyze/faces.py'}>depth</button>
            </span>
          </div>
          <div className="hint">
            Points are per picture — an edit shows in every morph that picture is in. Same number = same spot of the face, so a selection works on both sides.
            {depth ? ' Red rings = hidden in that picture (layer).' : ''} Scroll = pan · Shift+scroll / pinch = zoom · right-drag / Space-drag = pan · lock views to move all three together (Alt flips it).
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

interface PaneCtx {
  S: FaceSet; n: number; depth: boolean; tool: Tool; radius: number; sel: Set<number>; setSel: (s: Set<number>) => void;
  mesh: boolean; outlines: boolean; checkpoint: () => void; ver: number; faces: Faces; visEdit: () => void;
  pair: FacePair; layered: boolean; bodyMesh: boolean; customAdded: () => void; facePts: boolean;
}

/** one picture with its landmarks: draw + interact */
const Pane: React.FC<PaneCtx & { side: Side; f: number; name: string; view: View | null; onView: ViewFn; initView: (v: View) => void }> = (
  { S, n, depth, tool, radius, sel, setSel, mesh, outlines, checkpoint, ver, faces, visEdit, pair, layered, bodyMesh, customAdded, facePts, side, f, name, view, onView, initView }) => {
  const other = side === 0 ? pair.ib : pair.ia;
  const [seamDrag, setSeamDrag] = useState<{ from: number; x: number; y: number } | null>(null);
  /** this picture's custom points: id, position, placed by hand in both pictures? */
  const customs = () => customOf(S).pts.flatMap((c) => {
    const q = c.at[S.files[f]], o = c.at[S.files[other]];
    // placed = set by hand in this picture (red = still the optical flow's estimate here)
    return q ? [{ id: c.id, x: q[0], y: q[1], placed: q[2] === 1, done: q[2] === 1 && !!o && o[2] === 1 }] : [];
  });
  const meshPos = (M: ReturnType<typeof pairMesh>) => (side === 0 ? M.posA : M.posB);
  const [tip, setTip] = useState<{ v: number; px: number; py: number } | null>(null);
  // which region each landmark belongs to (hover label)
  const regionOf = useRef<Map<number, string> | null>(null);
  if (!regionOf.current) {
    regionOf.current = new Map();
    for (const [k, ids] of Object.entries(S.regions ?? {})) for (const v of ids) if (!regionOf.current.has(v) || k !== 'oval') regionOf.current.set(v, k);
  }
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 400, h: 300 });
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const space = useRef(false);
  const [, force] = useState(0);

  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // start framed on the face
  useEffect(() => {
    if (view || size.w < 10) return;
    initView(frame(faceBox(facePoints(S, f), n), size.w, size.h));
  }, [size.w, size.h, !!view]);
  useEffect(() => {
    const d = (e: KeyboardEvent) => { if (e.key === ' ') space.current = e.type === 'keydown'; };
    window.addEventListener('keydown', d);
    window.addEventListener('keyup', d);
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', d); };
  }, []);

  const toSrc = (px: number, py: number) => (view ? { x: view.cx + (px - size.w / 2) / view.s, y: view.cy + (py - size.h / 2) / view.s } : { x: 0, y: 0 });

  // ---- draw ---------------------------------------------------------------------------------------------------------
  useEffect(() => {
    const c = cv.current;
    if (!c || !view) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr; c.height = size.h * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#141414';
    g.fillRect(0, 0, size.w, size.h);
    g.save();
    g.translate(size.w / 2, size.h / 2);
    g.scale(view.s, view.s);
    g.translate(-view.cx, -view.cy);
    const img = imageFor(`${S.dir}/${S.files[f]}`);
    if (img) g.drawImage(img, 0, 0, S.w, S.h);
    const P = facePoints(S, f), V = faceVis(S, f);
    const lw = 1 / view.s;
    drawGuides(g, S, P, mesh, outlines, lw);
    drawFaces(g, S, P, faces, lw);
    if (bodyMesh || tool === 'seam') drawBody(g, pairMesh(S, pair.ia, pair.ib, layered), side, lw);
    const r = 2.6 / view.s; // constant on screen: zooming in spreads the points apart instead of enlarging them
    for (let v = 0; v < (facePts ? n : 0); v++) {
      const px = P[v * 2], py = P[v * 2 + 1];
      const hidden = V ? V[v] < 0.5 : false;
      g.beginPath();
      g.arc(px, py, r, 0, Math.PI * 2);
      if (sel.has(v)) { g.fillStyle = '#ffd23f'; g.fill(); }
      else if (hidden) { g.strokeStyle = '#ff4d5e'; g.lineWidth = 1.4 * lw; g.stroke(); }
      else { g.fillStyle = 'rgba(80,220,255,0.85)'; g.fill(); }
    }
    // custom points: red in a picture where the spot is still the optical flow's estimate, white where placed by hand
    for (const c of customs()) {
      g.beginPath();
      g.arc(c.x, c.y, r * 1.5, 0, Math.PI * 2);
      g.fillStyle = sel.has(CUST + c.id) ? '#ffd23f' : c.placed ? '#ffffff' : '#ff4d5e';
      g.fill();
      g.strokeStyle = '#000';
      g.lineWidth = lw;
      g.stroke();
    }
    if (seamDrag) {
      const M = pairMesh(S, pair.ia, pair.ib, layered), Q = meshPos(M);
      g.strokeStyle = '#ff9f43';
      g.lineWidth = 2 * lw;
      g.setLineDash([4 * lw, 3 * lw]);
      g.beginPath(); g.moveTo(Q[seamDrag.from * 2], Q[seamDrag.from * 2 + 1]); g.lineTo(seamDrag.x, seamDrag.y); g.stroke();
      g.setLineDash([]);
    }
    if (hover && (tool === 'soft' || tool === 'layer')) {
      g.strokeStyle = tool === 'layer' ? 'rgba(255,90,100,0.8)' : 'rgba(255,255,255,0.7)';
      g.lineWidth = lw;
      g.beginPath(); g.arc(hover.x, hover.y, radius, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
    if (box) {
      g.strokeStyle = '#ffd23f';
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0));
      g.setLineDash([]);
    }
  });

  // ---- input --------------------------------------------------------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }) => { const b = cv.current!.getBoundingClientRect(); return { px: e.clientX - b.left, py: e.clientY - b.top }; };
  const pick = (px: number, py: number): number => {
    if (!view) return -1;
    const P = facePoints(S, f);
    let best = -1, bd = 8;
    const ox = size.w / 2 - view.cx * view.s, oy = size.h / 2 - view.cy * view.s;
    if (facePts) for (let v = 0; v < n; v++) { const d = Math.hypot(P[v * 2] * view.s + ox - px, P[v * 2 + 1] * view.s + oy - py); if (d < bd) { bd = d; best = v; } }
    // custom points win ties (they sit on top)
    for (const c of customs()) { const d = Math.hypot(c.x * view.s + ox - px, c.y * view.s + oy - py); if (d <= bd + 2) { bd = d; best = CUST + c.id; } }
    return best;
  };
  /** the body-mesh vertex near a screen point (index into the pair mesh), or -1 */
  const pickMesh = (px: number, py: number): number => {
    if (!view) return -1;
    const Q = meshPos(pairMesh(S, pair.ia, pair.ib, layered));
    const ox = size.w / 2 - view.cx * view.s, oy = size.h / 2 - view.cy * view.s;
    let best = -1, bd = 10;
    for (let i = 0; i < Q.length / 2; i++) { const d = Math.hypot(Q[i * 2] * view.s + ox - px, Q[i * 2 + 1] * view.s + oy - py); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!view) return;
    const { px, py } = local(e);
    onView(wheelOp(e, px - size.w / 2, py - size.h / 2), e.altKey);
  };
  const onDown = (e: React.MouseEvent) => {
    if (!view) return;
    e.preventDefault();
    const { px, py } = local(e);
    // pan
    if (e.button === 1 || e.button === 2 || space.current) {
      const v0 = view, sx = e.clientX, sy = e.clientY;
      let lx = sx, ly = sy;
    const mv = (ev: MouseEvent) => { onView(panOp(ev.clientX - lx, ev.clientY - ly), ev.altKey); lx = ev.clientX; ly = ev.clientY; };
      const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      return;
    }
    if (e.button !== 0) return;
    const P = facePoints(S, f);
    const s0 = toSrc(px, py);
    const listen = (mv: (ev: MouseEvent) => void, up?: (ev: MouseEvent) => void) => {
      const u = (ev: MouseEvent) => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', u); up?.(ev); };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', u);
    };
    if (tool === 'select') {
      const hit = pick(px, py);
      if (hit >= 0) {
        let cur = sel;
        if (e.shiftKey || e.metaKey || e.ctrlKey) { cur = new Set(sel); if (cur.has(hit)) cur.delete(hit); else cur.add(hit); setSel(cur); return; }
        if (!sel.has(hit)) { cur = new Set([hit]); setSel(cur); }
        // drag the selection (landmarks + custom points of this picture)
        const cs = new Map(customs().map((c) => [CUST + c.id, c] as const));
        const start = new Map([...cur].flatMap((v) => (v < CUST ? [[v, [P[v * 2], P[v * 2 + 1]] as const] as const] : cs.has(v) ? [[v, [cs.get(v)!.x, cs.get(v)!.y] as const] as const] : [])));
        let moved = false;
        listen((ev) => {
          const q = local(ev), s1 = toSrc(q.px, q.py);
          if (!moved) { moved = true; checkpoint(); }
          for (const [v, [ox, oy]] of start) {
            const p: [number, number] = [ox + s1.x - s0.x, oy + s1.y - s0.y];
            if (v < CUST) editPoint(S, f, v, p); else moveCustom(S, v - CUST, f, p);
          }
        });
        return;
      }
      // box select
      const add = e.shiftKey, sub = e.metaKey || e.ctrlKey;
      setBox({ x0: px, y0: py, x1: px, y1: py });
      listen((ev) => { const q = local(ev); setBox({ x0: px, y0: py, x1: q.px, y1: q.py }); }, (ev) => {
        const q = local(ev);
        setBox(null);
        const a = toSrc(Math.min(px, q.px), Math.min(py, q.py)), b = toSrc(Math.max(px, q.px), Math.max(py, q.py));
        const inBox: number[] = [];
        if (facePts) for (let v = 0; v < n; v++) if (P[v * 2] >= a.x && P[v * 2] <= b.x && P[v * 2 + 1] >= a.y && P[v * 2 + 1] <= b.y) inBox.push(v);
        for (const c of customs()) if (c.x >= a.x && c.x <= b.x && c.y >= a.y && c.y <= b.y) inBox.push(CUST + c.id);
        if (Math.abs(q.px - px) < 3 && Math.abs(q.py - py) < 3 && !add && !sub) { setSel(new Set()); return; }
        const next = new Set(add || sub ? sel : []);
        for (const v of inBox) { if (sub) next.delete(v); else next.add(v); }
        setSel(next);
      });
      return;
    }
    if (tool === 'add') {
      // a new custom point here; keep the button down to place it precisely
      checkpoint();
      const id = addCustom(S, f, other, s0.x, s0.y);
      setSel(new Set([CUST + id]));
      customAdded();
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); moveCustom(S, id, f, [s1.x, s1.y]); });
      return;
    }
    if (tool === 'seam') {
      const from = pickMesh(px, py);
      if (from < 0) {
        // on a seam: remove it
        const M = pairMesh(S, pair.ia, pair.ib, layered), Q = meshPos(M);
        const tol = 6 / view.s;
        for (const [i, j] of M.seams) {
          const ax = Q[i * 2], ay = Q[i * 2 + 1], bx = Q[j * 2], by = Q[j * 2 + 1];
          const t = Math.max(0, Math.min(1, ((s0.x - ax) * (bx - ax) + (s0.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
          if (Math.hypot(ax + (bx - ax) * t - s0.x, ay + (by - ay) * t - s0.y) < tol) { checkpoint(); toggleSeam(S, M.keys[i], M.keys[j], false); return; }
        }
        return;
      }
      setSeamDrag({ from, x: s0.x, y: s0.y });
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); setSeamDrag({ from, x: s1.x, y: s1.y }); }, (ev) => {
        setSeamDrag(null);
        const q = local(ev), to = pickMesh(q.px, q.py);
        if (to < 0 || to === from) return;
        const M = pairMesh(S, pair.ia, pair.ib, layered);
        checkpoint();
        toggleSeam(S, M.keys[from], M.keys[to], true);
      });
      return;
    }
    checkpoint();
    if (tool === 'soft') {
      // every point within the radius follows, weighted by its distance from where the drag started
      const w = new Map<number, [number, number, number]>();
      for (let v = 0; v < n; v++) { const k = falloff(Math.hypot(P[v * 2] - s0.x, P[v * 2 + 1] - s0.y), radius); if (k > 0) w.set(v, [P[v * 2], P[v * 2 + 1], k]); }
      listen((ev) => {
        const q = local(ev), s1 = toSrc(q.px, q.py);
        for (const [v, [ox, oy, k]] of w) editPoint(S, f, v, [ox + (s1.x - s0.x) * k, oy + (s1.y - s0.y) * k]);
      });
      return;
    }
    // layer paint
    const val = e.metaKey || e.ctrlKey ? null : e.altKey ? 1 : 0;
    if (val !== null) visEdit();
    const paint = (sx: number, sy: number) => { for (let v = 0; v < n; v++) if (Math.hypot(P[v * 2] - sx, P[v * 2 + 1] - sy) <= radius) editVis(S, f, v, val); };
    paint(s0.x, s0.y);
    listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); setHover(s1); paint(s1.x, s1.y); });
  };
  const onMove = (e: React.MouseEvent) => {
    const { px, py } = local(e);
    if (tool === 'select') {
      if (e.buttons) { setTip(null); return; }
      const v = pick(px, py);
      setTip(v >= 0 ? { v, px, py } : null);
      if (faces.on) { const q = toSrc(px, py); faces.setHover(triAt(S, facePoints(S, f), faces.tris, q.x, q.y)); }
      return;
    }
    setHover(toSrc(px, py));
    force((k) => k + 1);
  };

  return (
    <div className="fe-pane">
      <div className="fe-pane-h">{name}</div>
      <div className="fe-canvas" ref={wrap} data-ver={ver}>
        <canvas ref={cv} style={{ width: size.w, height: size.h, cursor: tool === 'select' ? 'default' : tool === 'add' ? 'copy' : 'crosshair' }}
          onMouseDown={onDown} onMouseMove={onMove} onMouseLeave={() => { setHover(null); setTip(null); faces.setHover(-1); }} onWheel={onWheel} />
        {tip ? (
          <div className="fe-tip" style={{ left: tip.px + 12, top: tip.py + 12 }}>
            <b>#{tip.v}</b>{regionOf.current.get(tip.v) ? ` · ${regionOf.current.get(tip.v)}` : ''}{NAMES[tip.v] ? ` · ${NAMES[tip.v]}` : ''}
            {faceVis(S, f) ? <span className="dim"> · {(faceVis(S, f)![tip.v] * 100).toFixed(0)}% visible</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};

/** the live in-between at progress x; starts framed on the faces, pans / zooms like the panes */
const Preview: React.FC<{
  pair: FacePair; x: number; tp: Record<string, unknown>; ver: number; view: View | null; onView: ViewFn; initView: (v: View, force?: boolean) => void;
  overlay: { mesh: boolean; outlines: boolean; sel: Set<number>; bodyMesh: boolean; facePts: boolean } | null; setSel: (s: Set<number>) => void; fm: Faces;
}> = ({ pair, x, tp, ver, view, onView, initView, overlay, setSel, fm }) => {
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 400, h: 300 });
  const space = useRef(false);
  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const d = (e: KeyboardEvent) => { if (e.key === ' ') space.current = e.type === 'keydown'; };
    window.addEventListener('keydown', d);
    window.addEventListener('keyup', d);
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', d); };
  }, []);
  const S = pair.S;
  const faces = () => {
    const a = faceBox(facePoints(S, pair.ia), S.nLand, 0.45), bb = faceBox(facePoints(S, pair.ib), S.nLand, 0.45);
    return { x0: Math.min(a.x0, bb.x0), y0: Math.min(a.y0, bb.y0), x1: Math.max(a.x1, bb.x1), y1: Math.max(a.y1, bb.y1) };
  };
  useEffect(() => { if (!view && size.w > 10) initView(frame(faces(), size.w, size.h)); }, [size.w, size.h, !!view]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !view) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#141414';
    g.fillRect(0, 0, c.width, c.height);
    const M = new DOMMatrix().translate(c.width / 2, c.height / 2).scale(view.s * dpr).translate(-view.cx, -view.cy);
    drawFacePair(g, pair, x, tp, M, M);
    if (overlay) {
      // where the warp has the points right now (same easing / layering as the morph)
      const P = pairPoints(pair, x, tp);
      g.setTransform(M);
      const lw = 1 / view.s;
      drawGuides(g, S, P, overlay.mesh, overlay.outlines, lw);
      drawFaces(g, S, P, fm, lw);
      const layered = tp.layering === 'depth' && !!S.depth;
      const BM = pairMesh(S, pair.ia, pair.ib, layered);
      const e = pairEase(x, tp);
      if (overlay.bodyMesh) drawBody(g, BM, 0, lw, e);
      // custom points, where the body mesh has them now
      const nb = BM.keys.findIndex((k) => k.startsWith('l'));
      BM.keys.forEach((k, i) => {
        if (!k.startsWith('c')) return;
        g.beginPath();
        g.arc(BM.posA[i * 2] + (BM.posB[i * 2] - BM.posA[i * 2]) * e, BM.posA[i * 2 + 1] + (BM.posB[i * 2 + 1] - BM.posA[i * 2 + 1]) * e, 3 / view.s, 0, Math.PI * 2);
        g.fillStyle = overlay.sel.has(CUST + Number(k.slice(1))) ? '#ffd23f' : '#fff';
        g.fill();
      });
      void nb;
      const r = 2 / view.s;
      for (let v = 0; v < (overlay.facePts ? S.nLand : 0); v++) {
        g.beginPath();
        g.arc(P[v * 2], P[v * 2 + 1], overlay.sel.has(v) ? r * 1.4 : r, 0, Math.PI * 2);
        g.fillStyle = overlay.sel.has(v) ? '#ffd23f' : 'rgba(80,220,255,0.7)';
        g.fill();
      }
    }
    if (box) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = '#ffd23f';
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0));
      g.setLineDash([]);
    }
  }, [x, tp, ver, size.w, size.h, pair, view, overlay?.mesh, overlay?.outlines, overlay?.sel, overlay?.bodyMesh, overlay?.facePts, !!overlay, box, fm.on, fm.tris, fm.hover]);
  const local = (e: { clientX: number; clientY: number }) => { const b = cv.current!.getBoundingClientRect(); return { px: e.clientX - b.left, py: e.clientY - b.top }; };
  const onDown = (e: React.MouseEvent) => {
    if (!view || !(e.button === 0 || e.button === 1 || e.button === 2)) return;
    e.preventDefault();
    const { px, py } = local(e);
    // points showing: left button selects (click / box, Shift adds, Ctrl/Cmd removes) — the in-between positions
    if (overlay && e.button === 0 && !space.current) {
      const P = pairPoints(pair, x, tp);
      const toScr = (v: number) => [(P[v * 2] - view.cx) * view.s + size.w / 2, (P[v * 2 + 1] - view.cy) * view.s + size.h / 2];
      const sel = overlay.sel;
      let hit = -1, bd = 8;
      for (let v = 0; v < (overlay.facePts ? S.nLand : 0); v++) { const [qx, qy] = toScr(v); const d = Math.hypot(qx - px, qy - py); if (d < bd) { bd = d; hit = v; } }
      const add = e.shiftKey, sub = e.metaKey || e.ctrlKey;
      if (hit >= 0) {
        const next = new Set(add || sub ? sel : []);
        if ((add || sub) && sel.has(hit)) next.delete(hit); else next.add(hit);
        setSel(next);
        return;
      }
      setBox({ x0: px, y0: py, x1: px, y1: py });
      const mv = (ev: MouseEvent) => { const q = local(ev); setBox({ x0: px, y0: py, x1: q.px, y1: q.py }); };
      const up = (ev: MouseEvent) => {
        window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
        const q = local(ev);
        setBox(null);
        if (Math.abs(q.px - px) < 3 && Math.abs(q.py - py) < 3) { if (!add && !sub) setSel(new Set()); return; }
        const [ax, bx] = [Math.min(px, q.px), Math.max(px, q.px)], [ay, by] = [Math.min(py, q.py), Math.max(py, q.py)];
        const next = new Set(add || sub ? sel : []);
        for (let v = 0; v < (overlay.facePts ? S.nLand : 0); v++) {
          const [qx, qy] = toScr(v);
          if (qx >= ax && qx <= bx && qy >= ay && qy <= by) { if (sub) next.delete(v); else next.add(v); }
        }
        setSel(next);
      };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      return;
    }
    const sx = e.clientX, sy = e.clientY;
    let lx = sx, ly = sy;
    const mv = (ev: MouseEvent) => { onView(panOp(ev.clientX - lx, ev.clientY - ly), ev.altKey); lx = ev.clientX; ly = ev.clientY; };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  return (
    <div className="fe-prev" ref={wrap}>
      <canvas ref={cv} style={{ width: size.w, height: size.h, cursor: overlay ? 'default' : 'grab' }} onMouseDown={onDown} onContextMenu={(e) => e.preventDefault()}
        onMouseMove={(e) => {
          if (!view || !overlay || !fm.on || e.buttons) return;
          const { px, py } = local(e);
          fm.setHover(triAt(S, pairPoints(pair, x, tp), fm.tris, view.cx + (px - size.w / 2) / view.s, view.cy + (py - size.h / 2) / view.s));
        }}
        onMouseLeave={() => fm.setHover(-1)}
        onWheel={(e) => { if (!view) return; const { px, py } = local(e); onView(wheelOp(e, px - size.w / 2, py - size.h / 2), e.altKey); }} />
      <span className="fe-frame">
        <button onClick={() => initView(frame(faces(), size.w, size.h), true)} title="frame the faces"><L.ScanFace /></button>
        <button onClick={() => initView(frame({ x0: 0, y0: 0, x1: S.w, y1: S.h }, size.w, size.h), true)} title="frame the whole picture"><L.Maximize /></button>
      </span>
    </div>
  );
};
