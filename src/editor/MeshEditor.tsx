// Manual morph mesh editor ("mesh: manual" on a Morph transition): starts blank — you place the points. The two pictures
// side by side + the live in-between. See gen/meshrig.ts for the model.
//
// Tools:  Select   click / box (Shift adds, Ctrl removes), drag moves (in that picture), arrows nudge (Shift ×5)
//         Point    click to place a point in this picture; the other picture gets a suggestion from the current mesh +
//                  optical flow, red there until you place it by hand
//         Outline  click to add a point to the layer's shape (none = the whole frame): it goes into the closest edge —
//                  pressed right on an edge it starts on the edge, drag to pull it out. Clicking an existing point
//                  adds it the same way; drag moves points; Alt+click removes a point from the outline
//         Seam     drag from one point to another to force that mesh edge; click a seam to remove it
//         Texture  click / drag over triangles: take the pixels from both pictures (A → B), A only or B only
//         Brush / Clone / Eraser   paint the active layer's own pixels of that picture. Brush: Alt+click picks a colour.
//                  Clone: Alt+click sets the source spot — in either picture (from the source layer), then paint
// ⌘C / ⌘V copy / paste the active layer's pixels of the picture under the pointer (edit them in another app).
// Scroll pans, Shift+scroll / pinch zooms, right / Space-drag pans; lock views moves all three (Alt flips it). Esc drops
// the selection (it doesn't close the editor).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { assetsVersion, imageFor, onAssets } from '../gen/assets';
import { facePoints, markChanged, pairEase, saveEdits, type FacePair, type FaceSet } from '../gen/facemorph';
import {
  addLayer, addRigPt, deleteLayer, deleteRigPts, drawRigPair, dropPix, ensureRig, hasLandmarks, layerMesh, outlined, layerOf, moveLayer, moveRigPt,
  pixCanvas, pixChanged, pixDirty, pixRestore, pixSnapshot, pixSource, resuggest, rigOf, savePix, setLayer, setOutline, setTexMode, suggestLandmarks,
  suggestSpot, vertexWeights, edgeKey, pointKey, texEntries, texMode, toggleRigSeam, triAtPoint, triKey, type LayerMesh, type RigLayer,
} from '../gen/meshrig';
import { frame, isTyping, lsGet, lsSet, panOp, useModalKeys, useSize, useSpace, useSplit, useViews, wheelOp, type View, type ViewFn } from './feViews';

type Tool = 'select' | 'add' | 'outline' | 'seam' | 'tex' | 'brush' | 'clone' | 'erase';
type Side = 0 | 1;
const PAINT: Tool[] = ['brush', 'clone', 'erase'];
const TOOLS: [Tool, string, L.LucideIcon, string][] = [
  ['select', 'Select', L.MousePointer2, 'V'], ['add', 'Point', L.CirclePlus, 'P'], ['outline', 'Outline', L.PenTool, 'O'], ['seam', 'Seam', L.Spline, 'E'],
  ['tex', 'Texture', L.Blend, 'T'], ['brush', 'Brush', L.Brush, 'B'], ['clone', 'Clone', L.Stamp, 'S'], ['erase', 'Eraser', L.Eraser, 'X'],
];
const TEX_COL = ['', 'rgba(77,212,255,0.32)', 'rgba(255,159,67,0.32)'];
const TEX_SOLID = ['', 'rgba(77,212,255,0.9)', 'rgba(255,159,67,0.9)'];
type TexTarget = 'face' | 'edge' | 'point';

/** add-point preview: the spot under the pointer (in picture `side`) and where it would be suggested in the other */
interface Ghost { side: Side; x: number; y: number; ox: number; oy: number; link?: number[] }
/** the ghost of a point about to be placed: ring + cross, constant size on screen (red = the suggested spot) */
function drawGhost(g: CanvasRenderingContext2D, x: number, y: number, r: number, lw: number, suggested: boolean) {
  g.save();
  g.strokeStyle = suggested ? 'rgba(255,77,94,0.95)' : 'rgba(255,255,255,0.95)';
  g.lineWidth = 1.5 * lw;
  g.setLineDash([3 * lw, 2 * lw]);
  g.beginPath(); g.arc(x, y, r * 1.4, 0, Math.PI * 2); g.stroke();
  g.setLineDash([]);
  g.beginPath(); g.moveTo(x - r * 3, y); g.lineTo(x - r * 2, y); g.moveTo(x + r * 2, y); g.lineTo(x + r * 3, y);
  g.moveTo(x, y - r * 3); g.lineTo(x, y - r * 2); g.moveTo(x, y + r * 2); g.lineTo(x, y + r * 3); g.stroke();
  g.restore();
}

interface Undo { rig: string; pix?: { layer: string; f: number; data: ImageData | null } }
interface Brush { r: number; hard: number; color: string; cloneLayer: string }
/** clone stamp: the source spot (in picture `side`: A or B) and, once painting started, the fixed offset to it (aligned) */
interface Clone { src: { side: Side; x: number; y: number } | null; off: { dx: number; dy: number } | null }

const tri = (g: CanvasRenderingContext2D, M: LayerMesh, P: Float32Array, k: number) => {
  const T = M.tris, a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2];
  g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); g.lineTo(P[c * 2], P[c * 2 + 1]); g.closePath();
};
const lerpP = (M: LayerMesh, e: number) => M.posA.map((v, i) => v + (M.posB[i] - v) * e);

/** mesh overlay of a layer at positions P: texture tints, edges, seams, outline, hovered triangle */
function drawMesh(g: CanvasRenderingContext2D, S: FaceSet, Ly: RigLayer, M: LayerMesh, P: Float32Array, pair: FacePair, lw: number, o: { mesh: boolean; tints: boolean; hover: string }) {
  const nt = M.tris.length / 3;
  if (o.tints)
    for (const m of [1, 2] as const) {
      g.beginPath();
      for (let k = 0; k < nt; k++) if (texMode(S, Ly, pair.ia, pair.ib, triKey(M, k)) === m) tri(g, M, P, k);
      g.fillStyle = TEX_COL[m];
      g.fill();
    }
  if (o.tints) {
    // the blend itself: per corner a gradient fading from its pull at the corner to nothing at the opposite edge
    const vw = vertexWeights(S, Ly, pair.ia, pair.ib, M);
    for (let k = 0; k < nt; k++) {
      if (texMode(S, Ly, pair.ia, pair.ib, triKey(M, k))) continue;
      const c = [M.tris[k * 3], M.tris[k * 3 + 1], M.tris[k * 3 + 2]];
      if (!c.some((i) => vw[i])) continue;
      g.save();
      g.beginPath(); tri(g, M, P, k); g.clip();
      for (let v = 0; v < 3; v++) {
        const w = vw[c[v]];
        if (!w) continue;
        const i = c[v], j = c[(v + 1) % 3], l = c[(v + 2) % 3];
        const ax = P[i * 2], ay = P[i * 2 + 1], ex = P[j * 2], ey = P[j * 2 + 1], fx = P[l * 2], fy = P[l * 2 + 1];
        const dx = fx - ex, dy = fy - ey, d2 = dx * dx + dy * dy;
        if (!d2) continue;
        const t = ((ax - ex) * dx + (ay - ey) * dy) / d2;
        const gr = g.createLinearGradient(ax, ay, ex + t * dx, ey + t * dy);
        const rgb = w < 0 ? '77,212,255' : '255,159,67';
        gr.addColorStop(0, `rgba(${rgb},${0.6 * Math.abs(w)})`);
        gr.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = gr;
        g.fillRect(Math.min(ax, ex, fx), Math.min(ay, ey, fy), Math.abs(Math.max(ax, ex, fx) - Math.min(ax, ex, fx)) + 1, Math.abs(Math.max(ay, ey, fy) - Math.min(ay, ey, fy)) + 1);
      }
      g.restore();
    }
    // soft changes: the edges / points that pull their surroundings towards A or B
    const ix = new Map(M.ids.map((id, i) => [String(id), i]));
    for (const [k, m] of texEntries(S, Ly, pair.ia, pair.ib)) {
      const v = k.split(',').map((id) => ix.get(id));
      if (v.length > 2 || v.some((i) => i === undefined)) continue;
      g.strokeStyle = g.fillStyle = TEX_SOLID[m];
      g.lineWidth = 3 * lw;
      g.beginPath();
      if (v.length === 2) { g.moveTo(P[v[0]! * 2], P[v[0]! * 2 + 1]); g.lineTo(P[v[1]! * 2], P[v[1]! * 2 + 1]); g.stroke(); }
      else { g.arc(P[v[0]! * 2], P[v[0]! * 2 + 1], 5 * lw, 0, Math.PI * 2); g.fill(); }
    }
  }
  if (o.mesh) {
    g.beginPath();
    for (let k = 0; k < nt; k++) tri(g, M, P, k);
    g.strokeStyle = 'rgba(140,255,160,0.55)';
    g.lineWidth = lw;
    g.stroke();
    g.beginPath();
    for (const [i, j] of M.seams) { g.moveTo(P[i * 2], P[i * 2 + 1]); g.lineTo(P[j * 2], P[j * 2 + 1]); }
    g.strokeStyle = '#ff9f43';
    g.lineWidth = 2.5 * lw;
    g.stroke();
  }
  if (M.outline.length >= 2) {
    g.beginPath();
    M.outline.forEach((v, k) => (k ? g.lineTo(P[v * 2], P[v * 2 + 1]) : g.moveTo(P[v * 2], P[v * 2 + 1])));
    if (M.outline.length >= 3) g.closePath();
    g.strokeStyle = '#4dd4ff';
    g.lineWidth = 2 * lw;
    g.stroke();
  }
  if (o.hover && o.hover.split(',').length < 3) {
    const ix = new Map(M.ids.map((id, i) => [String(id), i]));
    const v = o.hover.split(',').map((id) => ix.get(id));
    if (!v.some((i) => i === undefined)) {
      g.strokeStyle = g.fillStyle = '#ffb03b';
      g.lineWidth = 3 * lw;
      g.beginPath();
      if (v.length === 2) { g.moveTo(P[v[0]! * 2], P[v[0]! * 2 + 1]); g.lineTo(P[v[1]! * 2], P[v[1]! * 2 + 1]); g.stroke(); }
      else { g.arc(P[v[0]! * 2], P[v[0]! * 2 + 1], 5 * lw, 0, Math.PI * 2); g.fill(); }
    }
  } else if (o.hover) {
    for (let k = 0; k < nt; k++) {
      if (triKey(M, k) !== o.hover) continue;
      g.beginPath();
      tri(g, M, P, k);
      g.fillStyle = 'rgba(255,140,40,0.35)';
      g.fill();
      g.strokeStyle = '#ffb03b';
      g.lineWidth = 2 * lw;
      g.stroke();
    }
  }
}

/** one soft dab of the brush / eraser / clone stamp into a layer canvas (source px) */
function dab(g: CanvasRenderingContext2D, tool: Tool, x: number, y: number, b: Brush, clone?: { src: CanvasImageSource; dx: number; dy: number }, tmp?: HTMLCanvasElement) {
  const r = b.r;
  const grad = (c: CanvasRenderingContext2D, cx: number, cy: number, col: string) => {
    const gr = c.createRadialGradient(cx, cy, r * Math.min(0.99, b.hard), cx, cy, r);
    gr.addColorStop(0, col);
    gr.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    return gr;
  };
  const rgba = (hex: string) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},1)`; };
  if (tool === 'clone' && clone && tmp) {
    const d = Math.ceil(r * 2) + 2;
    if (tmp.width !== d) { tmp.width = d; tmp.height = d; }
    const t = tmp.getContext('2d')!;
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, d, d);
    t.drawImage(clone.src, -(x + clone.dx) + d / 2, -(y + clone.dy) + d / 2);
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = grad(t, d / 2, d / 2, 'rgba(0,0,0,1)');
    t.fillRect(0, 0, d, d);
    g.globalCompositeOperation = 'source-over';
    g.drawImage(tmp, x - d / 2, y - d / 2);
    return;
  }
  g.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
  g.fillStyle = grad(g, x, y, tool === 'erase' ? 'rgba(0,0,0,1)' : rgba(b.color));
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = 'source-over';
}

export const MeshEditor: React.FC<{
  pair: FacePair;
  names: [string, string];
  tp: Record<string, unknown>;
  onParam: (key: string, v: string) => void;
  onClose: () => void;
}> = ({ pair, names, tp, onParam, onClose }) => {
  const S = pair.S;
  const ver = useSyncExternalStore(onAssets, assetsVersion);
  const R = rigOf(S);
  const [tool, setTool] = useState<Tool>('add');
  const [active, setActive] = useState('main');
  const Ly = layerOf(S, active);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [texPaint, setTexPaint] = useState<0 | 1 | 2>(1);
  const [texTarget, setTexTarget] = useState<TexTarget>(() => (lsGet('mv.me.texTarget') as TexTarget) || 'face');
  const setTarget = (t: TexTarget) => { lsSet('mv.me.texTarget', t); setTexTarget(t); };
  const [brush, setBrush] = useState<Brush>(() => {
    try { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '', ...JSON.parse(lsGet('mv.me.brush') ?? '{}') }; } catch { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '' }; }
  });
  useEffect(() => { lsSet('mv.me.brush', JSON.stringify(brush)); }, [brush]);
  const clone = useRef<Clone>({ src: null, off: null });
  /** where the clone stamp samples right now (drawn in the source picture's view) */
  const [cloneAt, setCloneAt] = useState<{ x: number; y: number } | null>(null);
  const [show, setShow] = useState(() => {
    try { return { mesh: true, points: true, guides: false, solo: false, ...JSON.parse(lsGet('mv.me.show') ?? '{}') }; } catch { return { mesh: true, points: true, guides: false, solo: false }; }
  });
  const setShowK = (k: keyof typeof show, v: boolean) => setShow((s: typeof show) => { const n = { ...s, [k]: v }; lsSet('mv.me.show', JSON.stringify(n)); return n; });
  const [hoverTri, setHoverTri] = useState('');
  const [ghost, setGhost] = useState<Ghost | null>(null);
  useEffect(() => { if (tool !== 'add' && tool !== 'outline') setGhost(null); }, [tool]);
  const [region, setRegion] = useState('all');
  const [x, setX] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsgS] = useState('');
  const msgT = useRef(0);
  const setMsg = (m: string, ms = 3000) => { setMsgS(m); clearTimeout(msgT.current); if (ms) msgT.current = window.setTimeout(() => setMsgS(''), ms); };
  const { views, setViews, viewFn, initView, locked, toggleLock } = useViews(`mv.fe.views.${S.dir}.${S.files[pair.ia]}|${S.files[pair.ib]}`);
  const { split, bodyRef, panesRef, dragSplit } = useSplit();
  const [dirty, setDirty] = useState(false);
  const undo = useRef<Undo[]>([]);
  const redo = useRef<Undo[]>([]);
  const hoverSide = useRef<Side>(0);
  const fOf = (s: Side) => (s === 0 ? pair.ia : pair.ib);

  useEffect(() => { if (ensureRig(S, pair.ia, pair.ib)) setDirty(true); }, [S, pair.ia, pair.ib]);
  // the layer may be gone after an undo
  useEffect(() => { if (!R.layers.some((l) => l.id === active)) setActive(R.layers[0].id); });

  // ---- undo: the rig as JSON (+ the pixels of the one layer picture a paint stroke touched) -------------------------
  const rigJson = () => JSON.stringify(S.edits?.rig ?? null);
  const checkpoint = (pix?: { layer: string; f: number }) => {
    undo.current.push({ rig: rigJson(), pix: pix ? { ...pix, data: pixSnapshot(S, layerOf(S, pix.layer), pix.f) } : undefined });
    if (undo.current.length > 60) undo.current.shift();
    redo.current = [];
    setDirty(true);
  };
  const restore = (from: React.MutableRefObject<Undo[]>, to: React.MutableRefObject<Undo[]>) => {
    const e = from.current.pop();
    if (!e) return;
    to.current.push({ rig: rigJson(), pix: e.pix ? { ...e.pix, data: pixSnapshot(S, layerOf(S, e.pix.layer), e.pix.f) } : undefined });
    S.edits ??= { faces: {} };
    const rig = JSON.parse(e.rig);
    if (rig) S.edits.rig = rig; else delete S.edits.rig;
    if (e.pix) { const Lp = rigOf(S).layers.find((l) => l.id === e.pix!.layer); if (Lp) pixRestore(S, Lp, e.pix.f, e.pix.data); }
    markChanged(S);
    setDirty(true);
  };
  const doUndo = () => restore(undo, redo);
  const doRedo = () => restore(redo, undo);
  const save = async () => {
    try { await saveEdits(S); await savePix(S); setDirty(false); setMsg('saved', 1500); } catch (err) { setMsg(`save failed: ${err}`, 0); }
  };
  const close = async () => { if (dirty || pixDirty(S)) await save(); onClose(); };

  // ---- pixels: clipboard ---------------------------------------------------------------------------------------------
  const copyPix = async (side: Side) => {
    const src = pixSource(S, Ly, fOf(side));
    if (!src) return;
    const cv = document.createElement('canvas');
    cv.width = S.w; cv.height = S.h;
    cv.getContext('2d')!.drawImage(src.src, 0, 0, S.w, S.h);
    try {
      const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setMsg(`copied ${Ly.name} · ${side ? 'B' : 'A'} (${S.w}×${S.h}) — paste it back with ⌘V`);
    } catch (err) { setMsg(`copy failed: ${err}`); }
  };
  const pasteBlob = async (side: Side, blob: Blob) => {
    const bmp = await createImageBitmap(blob);
    const f = fOf(side), cv = pixCanvas(S, Ly, f);
    if (!cv) return;
    checkpoint({ layer: Ly.id, f });
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, S.w, S.h);
    g.drawImage(bmp, 0, 0, S.w, S.h);
    pixChanged(S, Ly, f);
    setMsg(`pasted into ${Ly.name} · ${side ? 'B' : 'A'}${bmp.width !== S.w || bmp.height !== S.h ? ` (scaled from ${bmp.width}×${bmp.height})` : ''}`);
  };
  const pastePix = async (side: Side) => {
    try {
      for (const it of await navigator.clipboard.read()) {
        const t = it.types.find((x) => x.startsWith('image/'));
        if (t) { await pasteBlob(side, await it.getType(t)); return; }
      }
      setMsg('no picture on the clipboard');
    } catch (err) { setMsg(`paste failed: ${err}`); }
  };
  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      if (isTyping(e.target)) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      void pasteBlob(hoverSide.current, file);
    };
    window.addEventListener('paste', h);
    return () => window.removeEventListener('paste', h);
  });

  // ---- keys ------------------------------------------------------------------------------------------------------
  const nudge = (dx: number, dy: number) => {
    const f = fOf(hoverSide.current);
    const ps = R.pts.filter((p) => sel.has(p.id) && p.at[S.files[f]]);
    if (!ps.length) return;
    checkpoint();
    for (const p of ps) { const q = p.at[S.files[f]]; moveRigPt(S, p.id, f, [q[0] + dx, q[1] + dy]); }
  };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (isTyping(e.target)) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); e.stopPropagation(); return; }
    e.stopPropagation();
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (mod && k === 's') { e.preventDefault(); void save(); return; }
    if (mod && k === 'c') { e.preventDefault(); void copyPix(hoverSide.current); return; }
    if (mod && k === 'v') return; // → the paste event
    if (mod && k === 'a') { e.preventDefault(); setSel(new Set(R.pts.filter((p) => p.layer === Ly.id).map((p) => p.id))); return; }
    if (mod) return;
    if (k === 'escape') { setSel(new Set()); return; } // Esc never closes the editor: it only drops the selection
    const t = TOOLS.find((x) => x[3].toLowerCase() === k);
    if (t) { setTool(t[0]); return; }
    if (k === '[' || k === ']') { setBrush((b) => ({ ...b, r: Math.max(1, Math.min(300, Math.round(b.r * (k === '[' ? 0.85 : 1.18)))) })); return; }
    if (k === 'delete' || k === 'backspace') { if (sel.size) { checkpoint(); deleteRigPts(S, [...sel]); setSel(new Set()); } return; }
    const step = e.shiftKey ? 5 : 1;
    if (k === 'arrowleft') { e.preventDefault(); nudge(-step, 0); }
    if (k === 'arrowright') { e.preventDefault(); nudge(step, 0); }
    if (k === 'arrowup') { e.preventDefault(); nudge(0, -step); }
    if (k === 'arrowdown') { e.preventDefault(); nudge(0, step); }
    if (k === ' ') { e.preventDefault(); setPlaying((p) => !p); }
  };
  useModalKeys(keyRef);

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

  // ---- layers -------------------------------------------------------------------------------------------------------
  const newLayer = () => { checkpoint(); const l = addLayer(S); setActive(l.id); setSel(new Set()); setMsg(`${l.name}: place points (or an outline) for its mesh; paint / paste its own pixels`); };
  const rename = (l: RigLayer) => { const n = prompt('Layer name', l.name); if (n && n.trim()) { checkpoint(); setLayer(S, l.id, { name: n.trim() }); } };
  const suggest = () => {
    checkpoint();
    const n = suggestLandmarks(S, Ly, pair.ia, pair.ib, region);
    setMsg(n ? `${n} points from face tracking (${region}) in ${Ly.name}` : 'those are in already');
  };
  const nPts = R.pts.filter((p) => p.layer === Ly.id && p.at[S.files[pair.ia]] && p.at[S.files[pair.ib]]).length;
  const nRed = R.pts.filter((p) => p.layer === Ly.id && [pair.ia, pair.ib].some((f) => p.at[S.files[f]]?.[2] === 0)).length;

  const [overlays, setOverlays] = useState(() => lsGet('mv.me.overlays') !== '0');
  const toggleOverlays = () => setOverlays((o) => { lsSet('mv.me.overlays', o ? '0' : '1'); return !o; });
  const effShow = overlays ? show : { ...show, mesh: false, points: false, guides: false };
  const ctx: PaneCtx = { S, pair, Ly, tool, sel, setSel, show, hidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone: clone.current, cloneAt, setCloneAt, hoverSide, setMsg, copyPix, pastePix, ghost, setGhost };
  const paintTool = PAINT.includes(tool);
  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.preventDefault()}>
      <div className="fe-bar">
        <b>Morph mesh</b>
        <span className="dim">{names[0]} → {names[1]}</span>
        <span className="fe-group" title="which mesh this morph uses">
          <button onClick={() => onParam('mesh', 'landmarks')} title="the face tracker's landmark mesh (+ optical flow outside the face)">landmarks</button>
          <button className="on" title="only the points you place">manual</button>
        </span>
        <span className="fe-sep" />
        <span className="fe-group">
          {TOOLS.map(([t, label, Icon, key]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={`${label} (${key})`}><Icon /> {label}</button>
          ))}
        </span>
        {tool === 'tex' ? (
          <span className="fe-group" title="what you click: a triangle (hard change), an edge or a point (soft: blends into its surroundings)">
            {([['face', 'faces', L.Triangle, 'a triangle at a time: a hard change at its edges'], ['edge', 'edges', L.Slash, 'an edge: the pixels blend towards A / B around it, no hard transition'], ['point', 'points', L.CircleDot, 'a point: the pixels blend towards A / B around it, no hard transition']] as const).map(([t, l, Icon, tt]) => (
              <button key={t} className={texTarget === t ? 'on' : ''} onClick={() => setTarget(t)} title={tt}><Icon /> {l}</button>
            ))}
          </span>
        ) : null}
        {tool === 'tex' ? (
          <span className="fe-group" title="what the triangles you click take their pixels from (Alt+click = back to both)">
            {([[0, 'A → B'], [1, 'A only'], [2, 'B only']] as const).map(([m, l]) => (
              <button key={m} className={texPaint === m ? 'on' : ''} onClick={() => setTexPaint(m)}
                title={m === 0 ? 'cross-dissolve from A to B (default)' : m === 1 ? 'A only: keeps A\'s pixels all the way (a side of the face that turns away in B); tinted blue' : 'B only: B\'s pixels all the way (a side that only shows in B); tinted orange'}>{l}</button>
            ))}
          </span>
        ) : null}
        {paintTool ? (
          <>
            <label className="fe-radius" title="brush radius (source px) — [ / ]">radius <input type="range" min={1} max={200} value={brush.r} onChange={(e) => setBrush({ ...brush, r: Number(e.target.value) })} /> {brush.r}</label>
            <label className="fe-radius" title="hardness: 0 = soft edge, 1 = hard edge">hard <input type="range" min={0} max={1} step={0.01} value={brush.hard} onChange={(e) => setBrush({ ...brush, hard: Number(e.target.value) })} /></label>
            {tool === 'brush' ? <input type="color" value={brush.color} onChange={(e) => setBrush({ ...brush, color: e.target.value })} title="paint colour (Alt+click in a picture picks one)" /> : null}
            {tool === 'clone' ? (
              <label title="where the clone stamp takes pixels from (Alt+click sets the spot)">from{' '}
                <select value={brush.cloneLayer} onChange={(e) => setBrush({ ...brush, cloneLayer: e.target.value })}>
                  <option value="">this layer</option>
                  <option value="=picture">the picture</option>
                  {R.layers.filter((l) => l.id !== Ly.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
            ) : null}
          </>
        ) : null}
        <span className="grow" />
        {msg ? <span className="dim">{msg}</span> : null}
        <button onClick={doUndo} title="undo (⌘Z)"><L.Undo2 /></button>
        <button onClick={doRedo} title="redo (⇧⌘Z)"><L.Redo2 /></button>
        <button className={dirty ? 'primary' : ''} onClick={() => void save()} title="write faces.edit.json + the layer pixels beside the face set (⌘S)"><L.Save /> Save</button>
        <button onClick={() => void close()} title="close — saves first"><L.X /></button>
      </div>
      <div className="fe-bar fe-bar2">
        <span className="dim">Layers</span>
        <span className="me-layers">
          {R.layers.map((l) => (
            <span key={l.id} className={`me-layer${l.id === Ly.id ? ' on' : ''}${hidden.has(l.id) ? ' off' : ''}`}>
              <button className="me-eye" onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })} title="show / hide (here and in the preview only)">
                {hidden.has(l.id) ? <L.EyeOff /> : <L.Eye />}
              </button>
              <button onClick={() => { setActive(l.id); setSel(new Set()); }} onDoubleClick={() => rename(l)} title={`${l.name}${outlined(S, l, pair.ia, pair.ib) ? ' — inside its outline' : ' — no outline: the whole frame'} (double-click to rename)`}>
                {l.name}{l.pix.length ? <L.Palette className="me-pix" /> : null}
              </button>
            </span>
          ))}
        </span>
        <button onClick={newLayer} title="new layer on top: its own mesh (and outline), its own pixels"><L.Plus /></button>
        <button onClick={() => { checkpoint(); moveLayer(S, Ly.id, -1); }} disabled={R.layers.indexOf(Ly) <= 0} title="move down"><L.ArrowDown /></button>
        <button onClick={() => { checkpoint(); moveLayer(S, Ly.id, 1); }} disabled={R.layers.indexOf(Ly) >= R.layers.length - 1} title="move up"><L.ArrowUp /></button>
        <button onClick={() => { if (confirm(`Delete layer "${Ly.name}" with its points?`)) { checkpoint(); deleteLayer(S, Ly.id); } }} disabled={R.layers.length <= 1} title="delete this layer"><L.Trash2 /></button>
        <label title="inside each triangle the pixels follow the optical flow (corrected so the corners land on your points); off = plain stretch between the points">
          <input type="checkbox" checked={Ly.flow} onChange={(e) => { checkpoint(); setLayer(S, Ly.id, { flow: e.target.checked }); }} /> flow inside
        </label>
        {Ly.outline.length ? <button onClick={() => { checkpoint(); setOutline(S, Ly, []); }} title="remove this layer's outline (it covers the whole frame again)"><L.Eraser /> outline</button> : null}
        <span className="dim">{nPts} points{nRed ? ` · ${nRed} red` : ''}</span>
        {layerMesh(S, Ly, pair.ia, pair.ib).broken ? <span className="warn" title="an outline edge crosses another outline edge or a seam, so the mesh can't follow it there (the layer is still clipped to the outline)">⚠ outline crosses itself</span> : null}
        {hasLandmarks(S) ? (
          <>
            <span className="fe-sep" />
            <select value={region} onChange={(e) => setRegion(e.target.value)} title="which features to suggest">
              <option value="all">all features</option>
              {Object.keys(S.edges ?? S.regions ?? {}).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button onClick={suggest} title="optional: points on the face tracker's feature outlines, in both pictures, into the active layer"><L.ScanFace /> suggest from face tracking</button>
          </>
        ) : null}
        <span className="fe-sep" />
        <button className={show.points ? 'on' : ''} onClick={() => setShowK('points', !show.points)} title="show the points"><L.CircleDot /> points</button>
        <button className={show.mesh ? 'on' : ''} onClick={() => setShowK('mesh', !show.mesh)} title="show the mesh"><L.Triangle /> mesh</button>
        <button className={show.solo ? 'on' : ''} onClick={() => setShowK('solo', !show.solo)} title="the active layer alone, all its pixels (not cut to its mesh)"><L.Layers /> solo</button>
        {hasLandmarks(S) ? <button className={show.guides ? 'on' : ''} onClick={() => setShowK('guides', !show.guides)} title="the face tracker's feature outlines, for reference"><L.ScanFace /> tracking</button> : null}
        <button className={locked ? 'on' : ''} onClick={toggleLock} title="lock views: A, B and the preview pan / zoom together (hold Alt to flip this for one gesture)">{locked ? <L.Lock /> : <L.LockOpen />} lock views</button>
        <button onClick={() => setViews([null, null, null])} title="reset all views"><L.Scan /></button>
      </div>
      <div className="fe-body" ref={bodyRef}>
        <div className="fe-panes" style={{ flex: `0 0 ${split.v * 100}%` }} ref={panesRef}>
          <div className="fe-pane-wrap" style={{ flex: `0 0 ${split.h * 100}%` }}>
            <Pane side={0} name={`A · ${names[0]}`} {...ctx} view={views[0]} onView={viewFn(0)} initView={(v) => initView(0, v)} />
          </div>
          <div className="fe-split v" onMouseDown={(e) => dragSplit(e, 'h')} title="drag to resize" />
          <div className="fe-pane-wrap" style={{ flex: 1 }}>
            <Pane side={1} name={`B · ${names[1]}`} {...ctx} view={views[1]} onView={viewFn(1)} initView={(v) => initView(1, v)} />
          </div>
        </div>
        <div className="fe-split h" onMouseDown={(e) => dragSplit(e, 'v')} title="drag to resize" />
        <div className="fe-preview">
          <Preview {...ctx} show={effShow} x={x} tp={tp} view={views[2]} onView={viewFn(2)} initView={(v, force) => initView(2, v, force)} />
          <div className="fe-pctl">
            <button onClick={() => setPlaying(!playing)} title="play back and forth (Space)">{playing ? <L.Pause /> : <L.Play />}</button>
            <input type="range" min={0} max={1} step={0.001} value={x} onChange={(e) => { setPlaying(false); setX(Number(e.target.value)); }} />
            <span className="dim">{Math.round(x * 100)}%</span>
            <button className={overlays ? 'on' : ''} onClick={toggleOverlays} title="show / hide all overlays (points, mesh, tracking) in the preview only">{overlays ? <L.Eye /> : <L.EyeOff />} overlays</button>
          </div>
          <div className="hint">
            Starts blank: place points where the same feature sits in A and in B — red = only suggested in that picture, drag it onto the feature. Layers stack bottom → top;
            a layer without an outline covers the whole frame; give one an outline for a small mesh (an eyelash, the face over the body) and its own pixels (brush / clone / eraser, or ⌘C → edit elsewhere → ⌘V).
            Texture: blue = A only, orange = B only (they go under the cross-dissolving triangles).
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

interface PaneCtx {
  S: FaceSet; pair: FacePair; Ly: RigLayer; tool: Tool; sel: Set<number>; setSel: (s: Set<number>) => void;
  show: { mesh: boolean; points: boolean; guides: boolean; solo: boolean }; hidden: Set<string>;
  checkpoint: (pix?: { layer: string; f: number }) => void; ver: number; hoverTri: string; setHoverTri: (k: string) => void;
  texPaint: 0 | 1 | 2; texTarget: TexTarget; brush: Brush; setBrush: (b: Brush) => void; clone: Clone; cloneAt: { x: number; y: number } | null; setCloneAt: (p: { x: number; y: number } | null) => void; hoverSide: React.MutableRefObject<Side>;
  setMsg: (m: string, ms?: number) => void; copyPix: (s: Side) => void; pastePix: (s: Side) => void;
  ghost: Ghost | null; setGhost: (g: Ghost | null) => void;
}

/** checkerboard behind transparent pixels */
let checker: CanvasPattern | null = null;
function checkerOf(g: CanvasRenderingContext2D) {
  if (checker) return checker;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const x = c.getContext('2d')!;
  x.fillStyle = '#2a2a2a'; x.fillRect(0, 0, 16, 16);
  x.fillStyle = '#3a3a3a'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
  return (checker = g.createPattern(c, 'repeat'));
}

/** one picture: its layers composited, the active layer's mesh + points; all the tools */
const Pane: React.FC<PaneCtx & { side: Side; name: string; view: View | null; onView: ViewFn; initView: (v: View) => void }> = (props) => {
  const { S, pair, Ly, tool, sel, setSel, show, hidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone, cloneAt, setCloneAt, hoverSide, setMsg, ghost, setGhost, side, name, view, onView, initView } = props;
  const f = side === 0 ? pair.ia : pair.ib, other = side === 0 ? pair.ib : pair.ia, file = S.files[f];
  const R = rigOf(S);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [seamDrag, setSeamDrag] = useState<{ from: number; x: number; y: number } | null>(null);
  const [tip, setTip] = useState<{ id: number; px: number; py: number } | null>(null);
  const tmp = useRef<HTMLCanvasElement | null>(null);
  const mesh = (Lx: RigLayer = Ly) => layerMesh(S, Lx, pair.ia, pair.ib);
  const posOf = (M: LayerMesh) => (side === 0 ? M.posA : M.posB);
  /** the active layer's points in this picture */
  const pts = () => R.pts.flatMap((p) => (p.layer === Ly.id && p.at[file] ? [{ id: p.id, x: p.at[file][0], y: p.at[file][1], placed: p.at[file][2] === 1 }] : []));

  useEffect(() => { if (!view && size.w > 10) initView(frame({ x0: 0, y0: 0, x1: S.w, y1: S.h }, size.w, size.h)); }, [size.w, size.h, !!view]);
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
    const lw = 1 / view.s;
    if (show.solo) { g.fillStyle = checkerOf(g)!; g.save(); g.scale(lw, lw); g.fillRect(0, 0, S.w * view.s, S.h * view.s); g.restore(); }
    // the layers, bottom → top, each cut to its outline (none: the whole frame)
    for (const Lx of R.layers) {
      if (show.solo ? Lx !== Ly : hidden.has(Lx.id)) continue;
      const src = pixSource(S, Lx, f);
      if (!src) continue;
      if (show.solo || !outlined(S, Lx, pair.ia, pair.ib)) { g.drawImage(src.src, 0, 0, S.w, S.h); continue; }
      const M = mesh(Lx), P = posOf(M);
      if (!M.tris.length) continue;
      g.save();
      g.beginPath();
      for (let k = 0; k < M.tris.length / 3; k++) tri(g, M, P, k);
      g.clip();
      // …and inside its outline (like the render)
      if (M.outline.length >= 3) {
        g.beginPath();
        M.outline.forEach((v, k) => (k ? g.lineTo(P[v * 2], P[v * 2 + 1]) : g.moveTo(P[v * 2], P[v * 2 + 1])));
        g.closePath();
        g.clip();
      }
      g.drawImage(src.src, 0, 0, S.w, S.h);
      g.restore();
    }
    if (show.guides && S.edges) {
      const P = facePoints(S, f);
      g.strokeStyle = 'rgba(255,210,63,0.45)';
      g.lineWidth = lw;
      g.beginPath();
      for (const es of Object.values(S.edges)) for (const [a, b] of es) { g.moveTo(P[a * 2], P[a * 2 + 1]); g.lineTo(P[b * 2], P[b * 2 + 1]); }
      g.stroke();
    }
    const M = mesh();
    drawMesh(g, S, Ly, M, posOf(M), pair, lw, { mesh: show.mesh || tool === 'seam' || tool === 'tex', tints: tool === 'tex' || show.mesh, hover: hoverTri });
    const r = 2.8 / view.s; // constant on screen
    if (show.points) {
      // the other layers' points, faint
      g.fillStyle = 'rgba(200,200,200,0.35)';
      for (const p of R.pts) {
        const q = p.at[file];
        if (p.layer === Ly.id || !q || hidden.has(p.layer)) continue;
        g.beginPath(); g.arc(q[0], q[1], r * 0.7, 0, Math.PI * 2); g.fill();
      }
      // red = only suggested in this picture: drag it onto the feature
      for (const p of pts()) {
        g.beginPath();
        g.arc(p.x, p.y, r * 1.4, 0, Math.PI * 2);
        g.fillStyle = sel.has(p.id) ? '#ffd23f' : p.placed ? '#ffffff' : '#ff4d5e';
        g.fill();
        g.strokeStyle = '#000';
        g.lineWidth = lw;
        g.stroke();
      }
      if (tool === 'outline' && M.outline.length) {
        const P = posOf(M), v = M.outline[0];
        g.beginPath(); g.arc(P[v * 2], P[v * 2 + 1], r * 2.6, 0, Math.PI * 2);
        g.strokeStyle = '#4dd4ff'; g.lineWidth = 1.5 * lw; g.stroke();
      }
    }
    if (ghost) {
      const gx = ghost.side === side ? ghost.x : ghost.ox, gy = ghost.side === side ? ghost.y : ghost.oy;
      // outline: the edge it would split (or the last point it would join)
      const ends = (ghost.link ?? []).map((id) => R.pts.find((p) => p.id === id)?.at[file]).filter((q): q is [number, number, number] => !!q);
      if (ends.length) {
        g.save();
        g.strokeStyle = 'rgba(77,212,255,0.9)';
        g.lineWidth = 1.5 * lw;
        g.setLineDash([4 * lw, 3 * lw]);
        g.beginPath();
        for (const q of ends) { g.moveTo(q[0], q[1]); g.lineTo(gx, gy); }
        g.stroke();
        g.restore();
      }
      drawGhost(g, gx, gy, r, lw, ghost.side !== side);
    }
    if (seamDrag) {
      const P = posOf(M);
      g.strokeStyle = '#ff9f43';
      g.lineWidth = 2 * lw;
      g.setLineDash([4 * lw, 3 * lw]);
      g.beginPath(); g.moveTo(P[seamDrag.from * 2], P[seamDrag.from * 2 + 1]); g.lineTo(seamDrag.x, seamDrag.y); g.stroke();
      g.setLineDash([]);
    }
    if (hover && PAINT.includes(tool)) {
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = lw;
      g.beginPath(); g.arc(hover.x, hover.y, brush.r, 0, Math.PI * 2); g.stroke();
      if (brush.hard < 0.98) { g.strokeStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.arc(hover.x, hover.y, brush.r * brush.hard, 0, Math.PI * 2); g.stroke(); }
    }
    // clone source: shown in the picture it samples from (follows the brush, wherever that is)
    const C = clone;
    if (tool === 'clone' && C.src && C.src.side === side) {
      const sx = cloneAt?.x ?? C.src.x, sy = cloneAt?.y ?? C.src.y;
      g.strokeStyle = '#ffd23f';
      g.lineWidth = lw;
      g.beginPath(); g.moveTo(sx - 8 * lw, sy); g.lineTo(sx + 8 * lw, sy); g.moveTo(sx, sy - 8 * lw); g.lineTo(sx, sy + 8 * lw); g.stroke();
      g.beginPath(); g.arc(sx, sy, brush.r, 0, Math.PI * 2); g.setLineDash([3 * lw, 3 * lw]); g.stroke(); g.setLineDash([]);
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
  const scr = (x: number, y: number) => ({ x: (x - view!.cx) * view!.s + size.w / 2, y: (y - view!.cy) * view!.s + size.h / 2 });
  /** the active layer's point near a screen spot, or -1 */
  const pick = (px: number, py: number): number => {
    let best = -1, bd = 9;
    for (const p of pts()) { const q = scr(p.x, p.y); const d = Math.hypot(q.x - px, q.y - py); if (d < bd) { bd = d; best = p.id; } }
    return best;
  };
  /** a mesh vertex (index) near a screen spot, or -1 (seams: the picture-edge anchors count too) */
  const pickVertex = (px: number, py: number): number => {
    const P = posOf(mesh());
    let best = -1, bd = 10;
    for (let i = 0; i < P.length / 2; i++) { const q = scr(P[i * 2], P[i * 2 + 1]); const d = Math.hypot(q.x - px, q.y - py); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const triUnder = (x: number, y: number) => { const M = mesh(); const h = triAtPoint(M, posOf(M), x, y); return h ? triKey(M, h.k) : ''; };
  /** what the texture tool would change here: a triangle, or the closest mesh edge / point (within 10 screen px) */
  const texUnder = (x: number, y: number) => {
    if (texTarget === 'face') return triUnder(x, y);
    const M = mesh(), P = posOf(M), T = M.tris, lim = 10 / (view?.s ?? 1);
    let best = '', bd = lim;
    if (texTarget === 'point') {
      const seen = new Set<number>();
      for (const i of T) {
        if (seen.has(i)) continue;
        seen.add(i);
        const d = Math.hypot(P[i * 2] - x, P[i * 2 + 1] - y);
        if (d < bd) { bd = d; best = pointKey(M, i); }
      }
      return best;
    }
    for (let k = 0; k < T.length; k += 3)
      for (let e = 0; e < 3; e++) {
        const i = T[k + e], j = T[k + ((e + 1) % 3)];
        const ax = P[i * 2], ay = P[i * 2 + 1], bx = P[j * 2], by = P[j * 2 + 1];
        const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0;
        const d = Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y);
        if (d < bd) { bd = d; best = edgeKey(M, i, j); }
      }
    return best;
  };
  /**
   * where a spot joins the active layer's outline: the closest edge (insert index `at`, between outline[a] and
   * outline[b]) and the spot projected onto it (px, py at distance d, source px); fewer than 2 points = appended
   */
  const outlineSlot = (x: number, y: number) => {
    const o = Ly.outline, at = (id: number) => R.pts.find((p) => p.id === id)?.at[file];
    let best = { at: o.length, a: -1, b: -1, px: x, py: y, d: Infinity };
    const n = o.length;
    if (n < 2) return best;
    for (let i = 0; i < (n >= 3 ? n : 1); i++) {
      const j = (i + 1) % n, A = at(o[i]), B = at(o[j]);
      if (!A || !B) continue;
      const vx = B[0] - A[0], vy = B[1] - A[1];
      const t = Math.max(0, Math.min(1, ((x - A[0]) * vx + (y - A[1]) * vy) / (vx * vx + vy * vy || 1)));
      const qx = A[0] + vx * t, qy = A[1] + vy * t, d = Math.hypot(x - qx, y - qy);
      if (d < best.d) best = { at: i + 1, a: i, b: j, px: qx, py: qy, d };
    }
    return best;
  };
  const listen = (mv: (ev: MouseEvent) => void, up?: (ev: MouseEvent) => void) => {
    const u = (ev: MouseEvent) => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', u); up?.(ev); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', u);
  };
  const onWheel = (e: React.WheelEvent) => { if (!view) return; const { px, py } = local(e); onView(wheelOp(e, px - size.w / 2, py - size.h / 2), e.altKey); };

  const onDown = (e: React.MouseEvent) => {
    if (!view) return;
    e.preventDefault();
    const { px, py } = local(e);
    if (e.button === 1 || e.button === 2 || space.current) {
      let lx = e.clientX, ly = e.clientY;
      listen((ev) => { onView(panOp(ev.clientX - lx, ev.clientY - ly), ev.altKey); lx = ev.clientX; ly = ev.clientY; });
      return;
    }
    if (e.button !== 0) return;
    const s0 = toSrc(px, py);
    setGhost(null);

    if (tool === 'select') {
      const hit = pick(px, py);
      if (hit >= 0) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) { const n = new Set(sel); if (n.has(hit)) n.delete(hit); else n.add(hit); setSel(n); return; }
        const cur = sel.has(hit) ? sel : new Set([hit]);
        if (!sel.has(hit)) setSel(cur);
        const start = new Map(pts().filter((p) => cur.has(p.id)).map((p) => [p.id, [p.x, p.y]] as const));
        let moved = false;
        listen((ev) => {
          const q = local(ev), s1 = toSrc(q.px, q.py);
          if (!moved) { moved = true; checkpoint(); }
          for (const [id, [ox, oy]] of start) moveRigPt(S, id, f, [ox + s1.x - s0.x, oy + s1.y - s0.y]);
        }, () => { if (moved) resuggest(S, [...start.keys()], f, other); });
        return;
      }
      const add = e.shiftKey, sub = e.metaKey || e.ctrlKey;
      setBox({ x0: px, y0: py, x1: px, y1: py });
      listen((ev) => { const q = local(ev); setBox({ x0: px, y0: py, x1: q.px, y1: q.py }); }, (ev) => {
        const q = local(ev);
        setBox(null);
        if (Math.abs(q.px - px) < 3 && Math.abs(q.py - py) < 3) { if (!add && !sub) setSel(new Set()); return; }
        const a = toSrc(Math.min(px, q.px), Math.min(py, q.py)), b = toSrc(Math.max(px, q.px), Math.max(py, q.py));
        const next = new Set(add || sub ? sel : []);
        for (const p of pts()) if (p.x >= a.x && p.x <= b.x && p.y >= a.y && p.y <= b.y) { if (sub) next.delete(p.id); else next.add(p.id); }
        setSel(next);
      });
      return;
    }

    if (tool === 'add' || tool === 'outline') {
      const hit = pick(px, py);
      if (tool === 'outline' && hit >= 0) {
        const o = Ly.outline;
        if (e.altKey) { if (o.includes(hit)) { checkpoint(); setOutline(S, Ly, o.filter((i) => i !== hit)); } return; }
        const p0 = pts().find((p) => p.id === hit)!;
        let joined = false;
        if (!o.includes(hit)) {
          // an existing point joins the outline at its closest edge
          checkpoint();
          joined = true;
          const at = outlineSlot(p0.x, p0.y).at;
          setOutline(S, Ly, [...o.slice(0, at), hit, ...o.slice(at)]);
        } else if (o[0] === hit && o.length >= 3) setMsg('outline closed');
        // drag moves it
        setSel(new Set([hit]));
        let moved = false;
        listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); if (!moved) { moved = true; if (!joined) checkpoint(); } moveRigPt(S, hit, f, [p0.x + s1.x - s0.x, p0.y + s1.y - s0.y]); },
          () => { if (moved) resuggest(S, [hit], f, other); });
        return;
      }
      if (hit >= 0) {
        // on an existing point: drag it (like select)
        setSel(new Set([hit]));
        const p0 = pts().find((p) => p.id === hit)!;
        let moved = false;
        listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); if (!moved) { moved = true; checkpoint(); } moveRigPt(S, hit, f, [p0.x + s1.x - s0.x, p0.y + s1.y - s0.y]); },
          () => { if (moved) resuggest(S, [hit], f, other); });
        return;
      }
      checkpoint();
      // outline: the new point goes into the closest edge — onto it when the press is right on the edge (then drag it out)
      const slot = tool === 'outline' ? outlineSlot(s0.x, s0.y) : null;
      const p0 = slot && slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s0;
      const id = addRigPt(S, Ly, f, other, p0.x, p0.y);
      if (slot) { const o = Ly.outline; setOutline(S, Ly, [...o.slice(0, slot.at), id, ...o.slice(slot.at)]); }
      setSel(new Set([id]));
      let moved = false;
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); moved = true; moveRigPt(S, id, f, [p0.x + s1.x - s0.x, p0.y + s1.y - s0.y]); }, () => { if (moved) resuggest(S, [id], f, other); });
      return;
    }

    if (tool === 'seam') {
      const from = pickVertex(px, py);
      const M = mesh(), P = posOf(M);
      if (from < 0) {
        const tol = 6 / view.s;
        for (const [i, j] of M.seams) {
          const ax = P[i * 2], ay = P[i * 2 + 1], bx = P[j * 2], by = P[j * 2 + 1];
          const t = Math.max(0, Math.min(1, ((s0.x - ax) * (bx - ax) + (s0.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
          if (Math.hypot(ax + (bx - ax) * t - s0.x, ay + (by - ay) * t - s0.y) < tol) { checkpoint(); toggleRigSeam(S, Ly, M.ids[i], M.ids[j], false); return; }
        }
        return;
      }
      setSeamDrag({ from, x: s0.x, y: s0.y });
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); setSeamDrag({ from, x: s1.x, y: s1.y }); }, (ev) => {
        setSeamDrag(null);
        const q = local(ev), to = pickVertex(q.px, q.py);
        if (to < 0 || to === from) return;
        const M2 = mesh();
        checkpoint();
        toggleRigSeam(S, Ly, M2.ids[from], M2.ids[to], true);
      });
      return;
    }

    if (tool === 'tex') {
      const m: 0 | 1 | 2 = e.altKey ? 0 : texPaint;
      const done = new Set<string>();
      let first = true;
      const paint = (x: number, y: number) => {
        const k = texUnder(x, y);
        if (!k || done.has(k)) return;
        done.add(k);
        if (texMode(S, Ly, pair.ia, pair.ib, k) === m) return;
        if (first) { checkpoint(); first = false; }
        setTexMode(S, Ly, pair.ia, pair.ib, k, m);
      };
      paint(s0.x, s0.y);
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); paint(s1.x, s1.y); setHoverTri(texUnder(s1.x, s1.y)); });
      return;
    }

    // ---- paint tools ----
    const C = clone;
    if (e.altKey) {
      if (tool === 'clone') { C.src = { side, x: s0.x, y: s0.y }; C.off = null; setCloneAt(null); setMsg(`clone source set in ${side ? 'B' : 'A'} — now paint (in A or B)`); setHover({ ...s0 }); return; }
      if (tool === 'brush') {
        // pick a colour: the layer's pixel here, else the picture's
        const pickFrom = (src: CanvasImageSource) => {
          const c1 = document.createElement('canvas');
          c1.width = c1.height = 1;
          const x1 = c1.getContext('2d', { willReadFrequently: true })!;
          x1.drawImage(src, -Math.floor(s0.x), -Math.floor(s0.y));
          return x1.getImageData(0, 0, 1, 1).data;
        };
        const own = pixSource(S, Ly, f);
        let d = own ? pickFrom(own.src) : null;
        if (!d || d[3] < 128) { const pic = imageFor(`${S.dir}/${file}`); if (pic) d = pickFrom(pic); }
        if (d) setBrush({ ...brush, color: '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('') });
        return;
      }
    }
    const canvas = pixCanvas(S, Ly, f);
    if (!canvas) { setMsg('pixels still loading…'); return; }
    let cl: { src: CanvasImageSource; dx: number; dy: number } | undefined;
    if (tool === 'clone') {
      if (!C.src) { setMsg('Alt+click to set where the clone stamp copies from'); return; }
      if (!C.off) C.off = { dx: C.src.x - s0.x, dy: C.src.y - s0.y };
      // the source picture is where the source spot was set (A or B), whichever picture is painted
      const sf = C.src.side === 0 ? pair.ia : pair.ib;
      const from = brush.cloneLayer === '=picture' ? null : brush.cloneLayer ? R.layers.find((l) => l.id === brush.cloneLayer) : Ly;
      const src = from ? (from === Ly && sf === f ? canvas : pixSource(S, from, sf)?.src) : imageFor(`${S.dir}/${S.files[sf]}`);
      if (!src) return;
      cl = { src, dx: C.off.dx, dy: C.off.dy };
    }
    tmp.current ??= document.createElement('canvas');
    checkpoint({ layer: Ly.id, f });
    const g = canvas.getContext('2d')!;
    let lx = s0.x, ly = s0.y;
    dab(g, tool, lx, ly, brush, cl, tmp.current);
    pixChanged(S, Ly, f);
    const stepLen = Math.max(0.5, brush.r * 0.18);
    listen((ev) => {
      const q = local(ev), s1 = toSrc(q.px, q.py);
      const d = Math.hypot(s1.x - lx, s1.y - ly);
      if (cl) setCloneAt({ x: s1.x + cl.dx, y: s1.y + cl.dy });
      if (d < stepLen) { setHover(s1); return; }
      const n = Math.floor(d / stepLen);
      for (let i = 1; i <= n; i++) dab(g, tool, lx + ((s1.x - lx) * i) / n, ly + ((s1.y - ly) * i) / n, brush, cl, tmp.current!);
      lx = s1.x; ly = s1.y;
      setHover(s1);
      pixChanged(S, Ly, f);
    });
  };
  const onMove = (e: React.MouseEvent) => {
    if (!view) return;
    const { px, py } = local(e);
    const s = toSrc(px, py);
    hoverSide.current = side;
    if (e.buttons) return;
    if (tool === 'clone' && clone.src) setCloneAt(clone.off ? { x: s.x + clone.off.dx, y: s.y + clone.off.dy } : null);
    if (tool === 'select' || tool === 'add' || tool === 'outline') {
      const id = pick(px, py);
      setTip(id >= 0 ? { id, px, py } : null);
      // add-point preview: here, and where the other picture would get it
      if (tool !== 'select' && id < 0) {
        const slot = tool === 'outline' ? outlineSlot(s.x, s.y) : null;
        const q = slot && slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s;
        const [ox, oy] = suggestSpot(S, Ly, f, other, q.x, q.y);
        const link = !slot ? undefined : slot.a >= 0 ? [Ly.outline[slot.a], Ly.outline[slot.b]] : Ly.outline.slice(-1);
        setGhost({ side, x: q.x, y: q.y, ox, oy, link });
      } else setGhost(null);
    } else setTip(null);
    if (tool === 'tex' || show.mesh) setHoverTri(tool === 'tex' ? texUnder(s.x, s.y) : '');
    setHover(s);
  };
  const tipPt = tip ? R.pts.find((p) => p.id === tip.id) : null;
  const own = Ly.pix.includes(file);
  const cursor = tool === 'select' ? 'default' : tool === 'add' || tool === 'outline' ? 'copy' : PAINT.includes(tool) ? 'none' : 'crosshair';
  return (
    <div className="fe-pane" onMouseEnter={() => { hoverSide.current = side; }}>
      <div className="fe-pane-h me-pane-h">
        <span>{name}</span>
        <span className="grow" />
        <span className="dim">{Ly.name}{own ? ' · own pixels' : ''}</span>
        <button onClick={() => props.copyPix(side)} title="copy this layer's pixels of this picture (⌘C over the picture)"><L.Copy /></button>
        <button onClick={() => props.pastePix(side)} title="paste a picture as this layer's pixels (⌘V over the picture); scaled to the picture size"><L.ClipboardPaste /></button>
        <button onClick={() => { checkpoint({ layer: Ly.id, f }); dropPix(S, Ly, f); }} disabled={!own} title="drop this layer's own pixels here (back to the picture)"><L.RotateCcw /></button>
      </div>
      <div className="fe-canvas" ref={wrap} data-ver={ver}>
        <canvas ref={cv} style={{ width: size.w, height: size.h, cursor }}
          onMouseDown={onDown} onMouseMove={onMove} onMouseLeave={(e) => { setHover(null); setTip(null); setHoverTri(''); setGhost(null); if (!e.buttons) setCloneAt(null); }} onWheel={onWheel} />
        {tip && tipPt ? (
          <div className="fe-tip" style={{ left: tip.px + 12, top: tip.py + 12 }}>
            <b>#{tip.id}</b>{tipPt.lm !== undefined ? ` · landmark ${tipPt.lm}` : ''}
            <span className="dim"> · {tipPt.at[file]?.[2] === 1 ? 'placed here' : 'suggested here'} · {tipPt.at[S.files[other]] ? (tipPt.at[S.files[other]][2] === 1 ? 'placed' : 'suggested') : 'not'} in {side ? 'A' : 'B'}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/** the live in-between (the morph as rendered) + the active layer's mesh / points where they are now */
const Preview: React.FC<PaneCtx & { x: number; tp: Record<string, unknown>; view: View | null; onView: ViewFn; initView: (v: View, force?: boolean) => void }> = (props) => {
  const { S, pair, Ly, sel, setSel, show, hidden, ver, hoverTri, setHoverTri, tool, x, tp, view, onView, initView, ghost } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const e = pairEase(x, tp);
  const dissolve = typeof tp.dissolve === 'number' ? tp.dissolve : 1;
  const d = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e) * dissolve + e * (1 - dissolve);
  const all = () => frame({ x0: 0, y0: 0, x1: S.w, y1: S.h }, size.w, size.h);
  useEffect(() => { if (!view && size.w > 10) initView(all()); }, [size.w, size.h, !!view]);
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
    drawRigPair(g, S, pair.ia, pair.ib, e, d, M, hidden);
    if (show.points || show.mesh) {
      g.setTransform(M);
      const lw = 1 / view.s;
      const LM = layerMesh(S, Ly, pair.ia, pair.ib), P = lerpP(LM, e);
      drawMesh(g, S, Ly, LM, P, pair, lw, { mesh: show.mesh, tints: tool === 'tex', hover: hoverTri });
      if (show.points) {
        const r = 2.4 / view.s;
        LM.ids.forEach((id, i) => {
          if (id < 0) return;
          g.beginPath();
          g.arc(P[i * 2], P[i * 2 + 1], sel.has(id) ? r * 1.4 : r, 0, Math.PI * 2);
          g.fillStyle = sel.has(id) ? '#ffd23f' : '#fff';
          g.fill();
        });
      }
    }
    if (ghost) {
      // where the new point would be at this moment of the morph
      g.setTransform(M);
      const [ax, ay, bx, by] = ghost.side === 0 ? [ghost.x, ghost.y, ghost.ox, ghost.oy] : [ghost.ox, ghost.oy, ghost.x, ghost.y];
      drawGhost(g, ax + (bx - ax) * e, ay + (by - ay) * e, 2.4 / view.s, 1 / view.s, false);
    }
    if (box) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = '#ffd23f';
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0));
      g.setLineDash([]);
    }
  });
  const local = (ev: { clientX: number; clientY: number }) => { const b = cv.current!.getBoundingClientRect(); return { px: ev.clientX - b.left, py: ev.clientY - b.top }; };
  const shown = () => {
    const LM = layerMesh(S, Ly, pair.ia, pair.ib), P = lerpP(LM, e);
    return LM.ids.flatMap((id, i) => (id < 0 ? [] : [{ id, x: (P[i * 2] - view!.cx) * view!.s + size.w / 2, y: (P[i * 2 + 1] - view!.cy) * view!.s + size.h / 2 }]));
  };
  const onDown = (ev: React.MouseEvent) => {
    if (!view) return;
    ev.preventDefault();
    const { px, py } = local(ev);
    if (show.points && ev.button === 0 && !space.current) {
      const add = ev.shiftKey, sub = ev.metaKey || ev.ctrlKey;
      let hit = -1, bd = 9;
      for (const p of shown()) { const dd = Math.hypot(p.x - px, p.y - py); if (dd < bd) { bd = dd; hit = p.id; } }
      if (hit >= 0) { const n = new Set(add || sub ? sel : []); if ((add || sub) && sel.has(hit)) n.delete(hit); else n.add(hit); setSel(n); return; }
      setBox({ x0: px, y0: py, x1: px, y1: py });
      const mv = (m: MouseEvent) => { const q = local(m); setBox({ x0: px, y0: py, x1: q.px, y1: q.py }); };
      const up = (m: MouseEvent) => {
        window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
        const q = local(m);
        setBox(null);
        if (Math.abs(q.px - px) < 3 && Math.abs(q.py - py) < 3) { if (!add && !sub) setSel(new Set()); return; }
        const [ax, bx] = [Math.min(px, q.px), Math.max(px, q.px)], [ay, by] = [Math.min(py, q.py), Math.max(py, q.py)];
        const n = new Set(add || sub ? sel : []);
        for (const p of shown()) if (p.x >= ax && p.x <= bx && p.y >= ay && p.y <= by) { if (sub) n.delete(p.id); else n.add(p.id); }
        setSel(n);
      };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      return;
    }
    let lx = ev.clientX, ly = ev.clientY;
    const mv = (m: MouseEvent) => { onView(panOp(m.clientX - lx, m.clientY - ly), m.altKey); lx = m.clientX; ly = m.clientY; };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  const onMove = (ev: React.MouseEvent) => {
    if (!view || ev.buttons || tool !== 'tex') return;
    const { px, py } = local(ev);
    const LM = layerMesh(S, Ly, pair.ia, pair.ib), h = triAtPoint(LM, lerpP(LM, e), view.cx + (px - size.w / 2) / view.s, view.cy + (py - size.h / 2) / view.s);
    setHoverTri(h ? triKey(LM, h.k) : '');
  };
  return (
    <div className="fe-prev" ref={wrap} data-ver={ver}>
      <canvas ref={cv} style={{ width: size.w, height: size.h, cursor: show.points ? 'default' : 'grab' }} onMouseDown={onDown} onMouseMove={onMove}
        onMouseLeave={() => setHoverTri('')} onContextMenu={(ev) => ev.preventDefault()}
        onWheel={(ev) => { if (!view) return; const { px, py } = local(ev); onView(wheelOp(ev, px - size.w / 2, py - size.h / 2), ev.altKey); }} />
      <span className="fe-frame">
        <button onClick={() => initView(all(), true)} title="frame the whole picture"><L.Maximize /></button>
      </span>
    </div>
  );
};
