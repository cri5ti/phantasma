// Morph editor (a Morph transition between two pictures): the two pictures side by side + the live in-between. You
// place the points; nothing is required up front. See gen/morph.ts for the model.
//
// Tools:  Select   click / box (Shift adds, Ctrl removes), drag moves (in that picture), arrows nudge (Shift ×5)
//         Point    click to place a point in this picture; the other picture gets a suggestion from the current mesh +
//                  optical flow, red there until you place it by hand
//         Outline  click to add a point to the layer's shape (none = the whole frame): it goes into the closest edge —
//                  pressed right on an edge it starts on the edge, drag to pull it out. Clicking an existing point
//                  adds it the same way; drag moves points; Alt+click removes a point from the outline
//         Seam     drag from one point to another to force that mesh edge (nothing crosses it); its ends snap onto
//                  points within ~10 screen px, else a new point is made there (suggested in the other picture). Kind: plain, straight
//                  (the warp keeps it a straight line: no flow bends it), vertical / horizontal (also keeps its two
//                  points aligned in both pictures). Click a seam: it takes the chosen kind (the same kind: removed);
//                  Alt+click removes it
//         Texture  click / drag over triangles: take the pixels from both pictures (A → B), A only or B only
//         Brush / Clone / Eraser   paint the active layer's own pixels of that picture. Brush: Alt+click picks a colour.
//                  Clone: Alt+click sets the source spot — in either picture (from the source layer), then paint
//         Keep / Drop / Hidden   paint the active layer's mask in that picture (Shift = erase that paint, Alt = keep ↔ drop): roughly over
//                  the object (keep), over what isn't it (drop: always cut), over where it goes on but this picture
//                  can't see it (hidden: reconstructed from the other picture / inpainted). Refine turns the rough
//                  paint into a soft matte (gen/morphOps.ts, analyze/segworker.py) — see design/morph.md
// Views of A / B (M cycles): original (the picture as it is + the active layer's mask paint, outside its matte dimmed —
// the mask brushes' default), layers (everything composited), solo (the active layer's cut-out).
// The Matte bar (a masked layer): refine, carry the matte A ↔ B, mesh from the matte, the layer's own flow, hidden
// parts (find / fill from the other picture / inpaint). Layers: parent (hierarchy), depth per picture, order by depth.
// Faces (optional, the "faces" tickbox): a toolbar of its own — face tracking per picture (cached), points suggested on
// the features, snapping points back onto them, texture modes from what each picture sees, tracking guides.
// ⌘C / ⌘V copy / paste the active layer's pixels of the picture under the pointer (edit them in another app).
// Scroll pans, Shift+scroll / pinch zooms, right / Space-drag pans; lock views moves all three (Alt flips it). Esc drops
// the selection (it doesn't close the editor).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { Prim } from '../core/types';
import { analysisDone, analysisJob, analysisReady, faceStatus, flowGuideHash, flowStatus, mapStatus, runAnalysis, watchAnalysis, type FaceInfo } from '../gen/analysis';
import { assetsVersion, imageFor, onAssets } from '../gen/assets';
import {
  addLayer, addRigPt, deleteLayer, deleteRigPts, drawRigPair, dropPix, edgeKey, ensureRig, fitBA, layerDraws, layerMesh, layerOf, markChanged,
  morphAmounts, moveLayer, moveRigPt, outlined, pixCanvas, pixChanged, pixDirty, pixRestore, pixSnapshot, pixSource, pointKey, resuggest, rigOf, saveRig,
  savePix, setLayer, setOutline, setTexMode, srcOf, suggestSpot, texEntries, texMode, toggleRigSeam, triAtPoint, triKey, vertexWeights,
  ancestors, descendants, depthOf, flowGuide, followChildren, lineOf, setLine, type LineKind, layerFlowTag, moveDepth, resetDepth, setParent,
  type LayerMesh, type MorphPair, type RefineMethod, type RigLayer, type Side,
} from '../gen/morph';
import { cutStale, dropMask, layerMasked, layerTex, maskCanvas, maskChanged, maskRestore, maskSnapshot, masksDirty, saveMasks } from '../gen/morphMask';
import { autoMesh, buildFaceLayers, matteLead, fillFromOther, findHidden, inpaintHidden, maskDab, maskOverlay, orderByDepth, propagateMatte, refineCut, type MaskPaint } from '../gen/morphOps';
import { drawFaceGuides, faceBox, faceRegions, facesOf, snapToLandmarks, suggestLandmarks, texFromVisibility } from '../gen/morphFaces';
import { drawLegend, drawMotion, MOTIONS, motionField, type MotionKind, type MotionShow } from './morphMotion';
import { frame, isTyping, lsGet, lsSet, panOp, useModalKeys, useSize, useSpace, useSplit, useViews, wheelOp, type View, type ViewFn } from './feViews';

type Tool = 'select' | 'add' | 'outline' | 'seam' | 'tex' | 'brush' | 'clone' | 'erase' | MaskPaint;
const MASKT: Tool[] = ['keep', 'drop', 'hide'];
const PAINT: Tool[] = ['brush', 'clone', 'erase', ...MASKT];
const TOOLS: [Tool, string, L.LucideIcon, string][] = [
  ['select', 'Select', L.MousePointer2, 'V'], ['add', 'Point', L.CirclePlus, 'P'], ['outline', 'Outline', L.PenTool, 'O'], ['seam', 'Seam', L.Spline, 'E'],
  ['tex', 'Texture', L.Blend, 'T'], ['brush', 'Brush', L.Brush, 'B'], ['clone', 'Clone', L.Stamp, 'S'], ['erase', 'Eraser', L.Eraser, 'X'],
];
/** the mask brushes (a group of their own in the toolbar) */
const MASK_TOOLS: [Tool, string, L.LucideIcon, string, string][] = [
  ['keep', 'Keep', L.CirclePlus, 'K', 'paint roughly over the object: the layer\'s matte comes from it (refined, or as painted)'],
  ['drop', 'Drop', L.CircleMinus, 'D', 'paint over what is not the object: always cut out, and a hint for the refine'],
  ['hide', 'Hidden', L.EyeOff, 'H', 'where the layer goes on but this picture can\'t see it (behind something, out of view): reconstructed from the other picture / inpainted, and the blend trusts the other picture there'],
];
const ALL_TOOLS = [...TOOLS, ...MASK_TOOLS.map(([t, l, i, k]) => [t, l, i, k] as [Tool, string, L.LucideIcon, string])];
/** the kinds of seam the Seam tool draws */
type SeamKind = 'plain' | LineKind;
const SEAM_KINDS: [SeamKind, string, string][] = [
  ['plain', 'plain', 'a forced mesh edge: no triangle crosses it (the flow still bends it)'],
  ['straight', '— straight', 'the warp keeps it a straight line: along it the pixels move on the line between its two points, no flow bends it'],
  ['vertical', '↕ vertical', 'straight, and vertical in both pictures (its two points keep the same x): door frames, poles, walls'],
  ['horizontal', '↔ horizontal', 'straight, and horizontal in both pictures (its two points keep the same y): horizons, tables, shelves'],
];
/** what the A / B panes show */
type PaneView = 'picture' | 'layers' | 'solo';
const VIEWS: [PaneView, string, L.LucideIcon, string][] = [
  ['picture', 'original', L.Image, 'the picture as it is, with the active layer\'s mask paint; outside its matte dimmed'],
  ['layers', 'layers', L.Layers, 'every layer composited (each cut to its matte / outline) — what the morph starts / ends on'],
  ['solo', 'solo', L.SquareDashed, 'the active layer alone on a checkerboard: its cut-out (a matted layer) or all its pixels'],
];
interface Show { mesh: boolean; points: boolean; guides: boolean; mask: boolean; view: PaneView; paintView: PaneView; motion: MotionShow }
const METHODS: [RefineMethod, string, string][] = [
  ['sam', 'AI cut', 'SAM 2.1 finds the object your keep paint covers (drop paint = not it), then the edge is matted (ViTMatte)'],
  ['matte', 'paint + edge', 'the paint is the shape; only its edge is matted (soft hair / lash edges)'],
  ['grabcut', 'GrabCut', 'colour-based cut from the paint (no model), then the edge is matted'],
  ['paint', 'as painted', 'no refine: the keep paint (minus drop) is the matte'],
];
const TEX_COL = ['', 'rgba(77,212,255,0.32)', 'rgba(255,159,67,0.32)'];
const TEX_SOLID = ['', 'rgba(77,212,255,0.9)', 'rgba(255,159,67,0.9)'];
type TexTarget = 'face' | 'edge' | 'point';
const other = (s: Side): Side => (s === 0 ? 1 : 0);
const AB = (s: Side) => (s ? 'B' : 'A');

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

/** a canvas an edit touches: the layer's own pixels or its mask of one picture */
interface Target { layer: string; side: Side; kind?: 'pix' | 'mask' }
interface Undo { rig: string; px: (Target & { data: ImageData | null })[] }
interface Brush { r: number; hard: number; color: string; cloneLayer: string }
/** clone stamp: the source spot (in picture `side`: A or B) and, once painting started, the fixed offset to it (aligned) */
interface Clone { src: { side: Side; x: number; y: number } | null; off: { dx: number; dy: number } | null }

const tri = (g: CanvasRenderingContext2D, M: LayerMesh, Q: Float32Array, k: number) => {
  const T = M.tris, a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2];
  g.moveTo(Q[a * 2], Q[a * 2 + 1]); g.lineTo(Q[b * 2], Q[b * 2 + 1]); g.lineTo(Q[c * 2], Q[c * 2 + 1]); g.closePath();
};
/** the mesh at morph amount e, in A's frame (B laid into it) — where the preview draws it */
function midPos(P: MorphPair, M: LayerMesh, e: number): Float32Array {
  const F = fitBA(P), q = new DOMPoint(), o = new Float32Array(M.posA.length);
  for (let i = 0; i < o.length; i += 2) {
    q.x = M.posB[i]; q.y = M.posB[i + 1];
    const r = F.transformPoint(q);
    o[i] = M.posA[i] + (r.x - M.posA[i]) * e; o[i + 1] = M.posA[i + 1] + (r.y - M.posA[i + 1]) * e;
  }
  return o;
}

/** mesh overlay of a layer at positions Q: texture tints, edges, seams, outline, hovered triangle */
function drawMesh(g: CanvasRenderingContext2D, P: MorphPair, Ly: RigLayer, M: LayerMesh, Q: Float32Array, lw: number, o: { mesh: boolean; tints: boolean; hover: string }) {
  const nt = M.tris.length / 3;
  if (o.tints) {
    for (const m of [1, 2] as const) {
      g.beginPath();
      for (let k = 0; k < nt; k++) if (texMode(P, Ly, triKey(M, k)) === m) tri(g, M, Q, k);
      g.fillStyle = TEX_COL[m];
      g.fill();
    }
    // the blend itself: per corner a gradient fading from its pull at the corner to nothing at the opposite edge
    const vw = vertexWeights(P, Ly, M);
    for (let k = 0; k < nt; k++) {
      if (texMode(P, Ly, triKey(M, k))) continue;
      const c = [M.tris[k * 3], M.tris[k * 3 + 1], M.tris[k * 3 + 2]];
      if (!c.some((i) => vw[i])) continue;
      g.save();
      g.beginPath(); tri(g, M, Q, k); g.clip();
      for (let v = 0; v < 3; v++) {
        const w = vw[c[v]];
        if (!w) continue;
        const i = c[v], j = c[(v + 1) % 3], l = c[(v + 2) % 3];
        const ax = Q[i * 2], ay = Q[i * 2 + 1], ex = Q[j * 2], ey = Q[j * 2 + 1], fx = Q[l * 2], fy = Q[l * 2 + 1];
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
    for (const [k, m] of texEntries(P, Ly)) {
      const v = k.split(',').map((id) => ix.get(id));
      if (v.length > 2 || v.some((i) => i === undefined)) continue;
      g.strokeStyle = g.fillStyle = TEX_SOLID[m];
      g.lineWidth = 3 * lw;
      g.beginPath();
      if (v.length === 2) { g.moveTo(Q[v[0]! * 2], Q[v[0]! * 2 + 1]); g.lineTo(Q[v[1]! * 2], Q[v[1]! * 2 + 1]); g.stroke(); }
      else { g.arc(Q[v[0]! * 2], Q[v[0]! * 2 + 1], 5 * lw, 0, Math.PI * 2); g.fill(); }
    }
  }
  if (o.mesh) {
    g.beginPath();
    for (let k = 0; k < nt; k++) tri(g, M, Q, k);
    g.strokeStyle = 'rgba(140,255,160,0.55)';
    g.lineWidth = lw;
    g.stroke();
    const lineAt = new Set(M.lines.map(([i, j]) => `${Math.min(i, j)},${Math.max(i, j)}`));
    g.beginPath();
    for (const [i, j] of M.seams) if (!lineAt.has(`${Math.min(i, j)},${Math.max(i, j)}`)) { g.moveTo(Q[i * 2], Q[i * 2 + 1]); g.lineTo(Q[j * 2], Q[j * 2 + 1]); }
    g.strokeStyle = '#ff9f43';
    g.lineWidth = 2.5 * lw;
    g.stroke();
  }
  // straight lines (always shown): violet, with their kind at the middle
  if (M.lines.length) {
    g.save();
    g.strokeStyle = '#c48bff';
    g.lineWidth = 2.5 * lw;
    g.beginPath();
    for (const [i, j] of M.lines) { g.moveTo(Q[i * 2], Q[i * 2 + 1]); g.lineTo(Q[j * 2], Q[j * 2 + 1]); }
    g.stroke();
    g.font = `${12 * lw}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [i, j, kind] of M.lines) {
      const x = (Q[i * 2] + Q[j * 2]) / 2, y = (Q[i * 2 + 1] + Q[j * 2 + 1]) / 2;
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.beginPath(); g.arc(x, y, 7 * lw, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c48bff';
      g.fillText(kind === 'vertical' ? '↕' : kind === 'horizontal' ? '↔' : '—', x, y + 0.5 * lw);
    }
    g.restore();
  }
  if (M.outline.length >= 2) {
    g.beginPath();
    M.outline.forEach((v, k) => (k ? g.lineTo(Q[v * 2], Q[v * 2 + 1]) : g.moveTo(Q[v * 2], Q[v * 2 + 1])));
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
      if (v.length === 2) { g.moveTo(Q[v[0]! * 2], Q[v[0]! * 2 + 1]); g.lineTo(Q[v[1]! * 2], Q[v[1]! * 2 + 1]); g.stroke(); }
      else { g.arc(Q[v[0]! * 2], Q[v[0]! * 2 + 1], 5 * lw, 0, Math.PI * 2); g.fill(); }
    }
  } else if (o.hover) {
    for (let k = 0; k < nt; k++) {
      if (triKey(M, k) !== o.hover) continue;
      g.beginPath();
      tri(g, M, Q, k);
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

/** a small status + action button for an analysis (face tracking of a picture / flow of the pair) */
const AnalysisNote: React.FC = () => {
  const job = analysisJob();
  if (!job) return null;
  if (job.running) return <span className="dim" title={job.log.join('\n')}><L.Loader className="spin" /> analysing… {job.log.at(-1) ?? ''}</span>;
  return job.code ? <span className="warn" title={job.log.join('\n')}>analysis failed (exit {job.code}) — hover for the log</span> : null;
};

export const MorphEditor: React.FC<{
  P: MorphPair;
  names: [string, string];
  tp: Record<string, unknown>;
  onParam: (key: string, v: Prim) => void;
  onClose: () => void;
}> = ({ P, names, tp, onParam, onClose }) => {
  const D = P.D;
  const ver = useSyncExternalStore(onAssets, assetsVersion);
  const R = rigOf(D);
  const faces = tp.faces === true;
  const [tool, setTool] = useState<Tool>('add');
  const [active, setActive] = useState(R.layers[0].id);
  const Ly = layerOf(D, active);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [texPaint, setTexPaint] = useState<0 | 1 | 2>(1);
  const [seamKind, setSeamKindS] = useState<SeamKind>(() => (SEAM_KINDS.some((k) => k[0] === lsGet('mv.me.seamKind')) ? lsGet('mv.me.seamKind') as SeamKind : 'plain'));
  const setSeamKind = (k: SeamKind) => { lsSet('mv.me.seamKind', k); setSeamKindS(k); };
  const [texTarget, setTexTarget] = useState<TexTarget>(() => (lsGet('mv.me.texTarget') as TexTarget) || 'face');
  const setTarget = (t: TexTarget) => { lsSet('mv.me.texTarget', t); setTexTarget(t); };
  const [brush, setBrush] = useState<Brush>(() => {
    try { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '', ...JSON.parse(lsGet('mv.me.brush') ?? '{}') }; } catch { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '' }; }
  });
  useEffect(() => { lsSet('mv.me.brush', JSON.stringify(brush)); }, [brush]);
  const clone = useRef<Clone>({ src: null, off: null });
  /** where the clone stamp samples right now (drawn in the source picture's view) */
  const [cloneAt, setCloneAt] = useState<{ x: number; y: number } | null>(null);
  const [show, setShow] = useState<Show>(() => {
    const d: Show = { mesh: true, points: true, guides: true, mask: true, view: 'layers', paintView: 'picture', motion: 'off' };
    try {
      const j = { ...d, ...JSON.parse(lsGet('mv.me.show') ?? '{}') };
      return { ...j, view: VIEWS.some((v) => v[0] === j.view) ? j.view : 'layers', paintView: VIEWS.some((v) => v[0] === j.paintView) ? j.paintView : 'picture', motion: MOTIONS.some((m) => m[0] === j.motion) ? j.motion : 'off' } as Show;
    } catch { return d; }
  });
  const setShowK = <K extends keyof Show>(k: K, v: Show[K]) => setShow((s: Show) => { const n = { ...s, [k]: v }; lsSet('mv.me.show', JSON.stringify(n)); return n; });
  // the panes' view: the mask brushes keep a view of their own (the original picture, by default)
  const painting = MASKT.includes(tool);
  const paneView = painting ? show.paintView : show.view;
  const setPaneView = (v: PaneView) => setShowK(painting ? 'paintView' : 'view', v);
  const [hoverTri, setHoverTri] = useState('');
  const [ghost, setGhost] = useState<Ghost | null>(null);
  useEffect(() => { if (tool !== 'add' && tool !== 'outline') setGhost(null); }, [tool]);
  const [x, setX] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsgS] = useState('');
  const msgT = useRef(0);
  const setMsg = (m: string, ms = 3000) => { setMsgS(m); clearTimeout(msgT.current); if (ms) msgT.current = window.setTimeout(() => setMsgS(''), ms); };
  const { views, setViews, viewFn, initView, locked, toggleLock } = useViews(`mv.fe.views.${D.id}.${srcOf(P, 0)}|${srcOf(P, 1)}`);
  const { split, bodyRef, panesRef, dragSplit } = useSplit();
  const [dirty, setDirty] = useState(false);
  const undo = useRef<Undo[]>([]);
  const redo = useRef<Undo[]>([]);
  const hoverSide = useRef<Side>(0);

  useEffect(() => { watchAnalysis(); }, []);
  useEffect(() => { if (ensureRig(P)) setDirty(true); }, [P]);
  // the layer may be gone after an undo
  useEffect(() => { if (!R.layers.some((l) => l.id === active)) setActive(R.layers[0].id); });

  // ---- undo: the rig as JSON (+ the pixels of the one layer picture a paint stroke touched) -------------------------
  const rigJson = () => JSON.stringify(D.rig);
  const snap = (t: Target) => ({ ...t, data: t.kind === 'mask' ? maskSnapshot(P, layerOf(D, t.layer), t.side) : pixSnapshot(P, layerOf(D, t.layer), t.side) });
  const checkpoint = (t?: Target | Target[]) => {
    undo.current.push({ rig: rigJson(), px: (t ? (Array.isArray(t) ? t : [t]) : []).map(snap) });
    if (undo.current.length > 60) undo.current.shift();
    redo.current = [];
    setDirty(true);
  };
  const restore = (from: React.MutableRefObject<Undo[]>, to: React.MutableRefObject<Undo[]>) => {
    const e = from.current.pop();
    if (!e) return;
    to.current.push({ rig: rigJson(), px: e.px.map(snap) });
    D.rig = JSON.parse(e.rig);
    for (const x of e.px) {
      const Lp = rigOf(D).layers.find((l) => l.id === x.layer);
      if (!Lp) continue;
      if (x.kind === 'mask') { const rev = Lp.mrev[srcOf(P, x.side)]; maskRestore(P, Lp, x.side, x.data); if (rev !== undefined) Lp.mrev[srcOf(P, x.side)] = rev; }
      else pixRestore(P, Lp, x.side, x.data);
    }
    markChanged(D);
    setDirty(true);
  };
  const doUndo = () => restore(undo, redo);
  const doRedo = () => restore(redo, undo);
  const save = async () => {
    try { await saveMasks(D, new Set(rigOf(D).layers.map((l) => l.id))); await saveRig(D); await savePix(D); setDirty(false); setMsg('saved', 1500); } catch (err) { setMsg(`save failed: ${err}`, 0); }
  };
  const close = async () => { if (dirty || pixDirty(D) || masksDirty(D)) await save(); onClose(); };

  // ---- pixels: clipboard ---------------------------------------------------------------------------------------------
  const copyPix = async (side: Side) => {
    const src = pixSource(P, Ly, side);
    if (!src) return;
    const { w, h } = P.pics[side];
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d')!.drawImage(src.src, 0, 0, w, h);
    try {
      const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setMsg(`copied ${Ly.name} · ${AB(side)} (${w}×${h}) — paste it back with ⌘V`);
    } catch (err) { setMsg(`copy failed: ${err}`); }
  };
  const pasteBlob = async (side: Side, blob: Blob) => {
    const bmp = await createImageBitmap(blob);
    const cv = pixCanvas(P, Ly, side);
    if (!cv) return;
    const { w, h } = P.pics[side];
    checkpoint({ layer: Ly.id, side });
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    pixChanged(P, Ly, side);
    setMsg(`pasted into ${Ly.name} · ${AB(side)}${bmp.width !== w || bmp.height !== h ? ` (scaled from ${bmp.width}×${bmp.height})` : ''}`);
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
    const s = hoverSide.current, k = srcOf(P, s);
    const ps = R.pts.filter((p) => sel.has(p.id) && p.at[k]);
    if (!ps.length) return;
    checkpoint();
    for (const p of ps) { const q = p.at[k]; moveRigPt(P, p.id, s, [q[0] + dx, q[1] + dy]); }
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
    const t = ALL_TOOLS.find((x) => x[3].toLowerCase() === k);
    if (t) { setTool(t[0]); return; }
    if (k === 'm') { const i = VIEWS.findIndex((v) => v[0] === paneView); setPaneView(VIEWS[(i + 1) % VIEWS.length][0]); return; }
    if (k === '[' || k === ']') { setBrush((b) => ({ ...b, r: Math.max(1, Math.min(300, Math.round(b.r * (k === '[' ? 0.85 : 1.18)))) })); return; }
    if (k === 'delete' || k === 'backspace') { if (sel.size) { checkpoint(); deleteRigPts(D, [...sel]); setSel(new Set()); } return; }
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
  const newLayer = () => { checkpoint(); const l = addLayer(D); setActive(l.id); setSel(new Set()); setMsg(`${l.name}: place points (or an outline) for its mesh; paint / paste its own pixels`); };
  const rename = (l: RigLayer) => { const n = prompt('Layer name', l.name); if (n && n.trim()) { checkpoint(); setLayer(D, l.id, { name: n.trim() }); } };
  const [sa, sb] = [srcOf(P, 0), srcOf(P, 1)];
  const nPts = R.pts.filter((p) => p.layer === Ly.id && p.at[sa] && p.at[sb]).length;
  const nRed = R.pts.filter((p) => p.layer === Ly.id && [sa, sb].some((f) => p.at[f]?.[2] === 0)).length;
  const fl = flowStatus(sa, sb);
  const ready = analysisReady();
  const running = !!analysisJob()?.running;
  // the pair's flow is guided by the bottom layer's points placed in both pictures; stale once they change
  const pairGuide = flowGuide(P, R.layers[0]);
  const flStale = fl === 'ok' && flowGuideHash(sa, sb) !== (pairGuide?.hash ?? null);
  const computeFlow = async (force: boolean) => { const err = await runAnalysis({ flows: [[sa, sb]], guides: pairGuide ? [pairGuide] : [], force }); if (err) setMsg(err, 6000); };

  // ---- mattes, pairing, occlusion, depth (gen/morphOps.ts) -------------------------------------------------------------
  const [busy, setBusy] = useState('');
  /** one longer operation at a time; its message (or error) shows in the bar */
  const run = async (label: string, f: () => Promise<string | void> | string | void) => {
    if (busy) { setMsg(`busy: ${busy}`); return; }
    setBusy(label);
    try { const m = await f(); if (m) setMsg(m, 6000); } catch (err) { setMsg(`${label} failed: ${(err as Error)?.message ?? err}`, 0); } finally { setBusy(''); }
  };
  const masked = layerMasked(P, Ly) === true;
  const effHidden = useMemo(() => new Set([...hidden, ...R.layers.filter((l) => ancestors(D, l).some((a) => hidden.has(a.id))).map((l) => l.id)]), [hidden, ver]);
  const refine = (s: Side, L: RigLayer = Ly) => run(`refine ${L.name} · ${AB(s)}`, async () => {
    if (!ready?.seg) return 'needs .venv-seg (setup at the top of analyze/segworker.py)';
    const ms = await refineCut(P, L, s);
    setDirty(true);
    return `${L.name} · ${AB(s)} refined (${(ms / 1000).toFixed(1)} s)`;
  });
  const onMaskStroke = (s: Side) => { if (Ly.refine.auto && Ly.refine.method !== 'paint' && ready?.seg) void refine(s); };
  const setRefine = (patch: Partial<RigLayer['refine']>) => { checkpoint(); setLayer(D, Ly.id, { refine: { ...Ly.refine, ...patch } }); };
  const carry = (from: Side) => run(`${AB(from)} → ${AB(other(from))}`, async () => {
    const to = other(from);
    checkpoint({ layer: Ly.id, side: to, kind: 'mask' });
    if (!propagateMatte(P, Ly, from)) return `no matte in ${AB(from)} yet: paint keep (K) there`;
    if (Ly.refine.method !== 'paint' && Ly.refine.method !== 'matte' && ready?.seg) await refineCut(P, Ly, to);
    return `matte of ${AB(from)} carried into ${AB(to)} — touch it up there with keep / drop`;
  });
  const meshFromMatte = () => {
    const lead = matteLead(P, Ly);
    if (lead === null) { setMsg('no matte yet: paint keep (K) over the object'); return; }
    checkpoint();
    const n = autoMesh(P, Ly, lead);
    setMsg(n ? `${n} points from the matte in ${AB(lead)} — red = suggested in ${AB(other(lead))}, drag them onto the feature` : 'no matte to follow');
  };
  const lfl = flowStatus(sa, sb, layerFlowTag(D, Ly));
  const layerGuide = flowGuide(P, Ly, layerFlowTag(D, Ly));
  const lflStale = lfl === 'ok' && flowGuideHash(sa, sb, layerFlowTag(D, Ly)) !== (layerGuide?.hash ?? null);
  const layerFlow = (force: boolean) => run('layer flow', async () => {
    await saveMasks(D, new Set(R.layers.map((l) => l.id)));
    const err = await runAnalysis({ layerFlows: [{ a: sa, b: sb, rig: D.id, layer: Ly.id }], guides: layerGuide ? [layerGuide] : [], force });
    if (err) return err;
    if (!(await analysisDone())) return 'layer flow failed — hover the analysis note for the log';
    if (!Ly.lflow) { checkpoint(); setLayer(D, Ly.id, { lflow: true }); }
    return `${Ly.name}: own flow computed`;
  });
  const both: Side[] = sa === sb ? [0] : [0, 1];
  const hiddenFind = () => {
    checkpoint(both.map((s) => ({ layer: Ly.id, side: s, kind: 'mask' as const })));
    const n = both.map((s) => findHidden(P, Ly, s));
    setMsg(`hidden: ${n.map((k, i) => `${AB(both[i])} ${k} px`).join(' · ')} (blue) — fill from the other picture, inpaint the rest`);
  };
  const hiddenFill = () => {
    checkpoint(both.map((s) => ({ layer: Ly.id, side: s })));
    const r = both.map((s) => fillFromOther(P, Ly, s));
    setMsg(r.map(([f, m], i) => `${AB(both[i])}: ${f} px from ${AB(other(both[i]))}${m ? `, ${m} px seen by neither` : ''}`).join(' · '));
  };
  const hiddenInpaint = () => run('inpaint', async () => {
    if (!ready?.seg) return 'needs .venv-seg (setup at the top of analyze/segworker.py)';
    checkpoint(both.map((s) => ({ layer: Ly.id, side: s })));
    const n: number[] = [];
    for (const s of both) n.push(await inpaintHidden(P, Ly, s));
    return n.some((k) => k) ? `inpainted ${n.map((k, i) => `${AB(both[i])} ${k} px`).join(' · ')}` : 'nothing hidden is left unseen by both pictures';
  });
  /** a per-picture map: computed when missing, then loaded */
  const ensureMaps = async (kind: 'depth' | 'parse'): Promise<string | null> => {
    const need = [...new Set([sa, sb])].filter((x) => mapStatus(kind, x) !== 'ok');
    if (need.length) {
      const err = await runAnalysis(kind === 'depth' ? { depth: need } : { parse: need });
      if (err) return err;
      if (!(await analysisDone())) return `${kind} failed — hover the analysis note for the log`;
    }
    for (let i = 0; i < 200 && [sa, sb].some((x) => mapStatus(kind, x) !== 'ok'); i++) await new Promise((r) => setTimeout(r, 100));
    return [sa, sb].every((x) => mapStatus(kind, x) === 'ok') ? null : `no ${kind} map`;
  };
  const byDepth = () => run('depth order', async () => {
    const err = await ensureMaps('depth');
    if (err) return err;
    checkpoint();
    return orderByDepth(P) ? 'layers ordered by depth in A and in B (the order changes through the morph where they differ)' : 'no depth map yet';
  });
  const faceLayers = () => run('face layers', async () => {
    const err = await ensureMaps('parse');
    if (err) return err;
    checkpoint();
    const made = buildFaceLayers(P);
    if (typeof made === 'string') return made;
    setDirty(true);
    if (ready?.seg) for (const L of made) for (const s of both) { setBusy(`refining ${L.name} · ${AB(s)}`); await refineCut(P, L, s); }
    return `${made.length} face layers: ${made.map((l) => l.name).join(', ')} — check each one's matte (mask), refine / touch up with keep / drop`;
  });

  const [overlays, setOverlays] = useState(() => lsGet('mv.me.overlays') !== '0');
  const toggleOverlays = () => setOverlays((o) => { lsSet('mv.me.overlays', o ? '0' : '1'); return !o; });
  const effShow = overlays ? show : { ...show, mesh: false, points: false, guides: false };
  const F = faces ? facesOf(P) : [null, null] as [null, null];
  const ctx: PaneCtx = { P, Ly, tool, seamKind, sel, setSel, show, paneView, hidden: effHidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone: clone.current, cloneAt, setCloneAt, hoverSide, setMsg, copyPix, pastePix, ghost, setGhost, faces: F, onMaskStroke, refine, busy };
  const paintTool = PAINT.includes(tool);
  /** frame both pictures' faces (and the preview on A's) */
  const frameFaces = () => {
    const sizes = [document.querySelectorAll('.fe-canvas')[0], document.querySelectorAll('.fe-canvas')[1], document.querySelector('.fe-prev')].map((el) => ({ w: el?.clientWidth ?? 400, h: el?.clientHeight ?? 300 }));
    F.forEach((f, i) => { if (f) initView(i, frame(faceBox(f), sizes[i].w, sizes[i].h), true); });
    const f0 = F[0] ?? F[1];
    if (f0) initView(2, frame(faceBox(f0), sizes[2].w, sizes[2].h), true);
  };
  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.preventDefault()}>
      <div className="fe-bar">
        <b>Morph</b>
        <span className="dim" title={`mesh “${D.id}” (morph/${D.id}.json) — transitions naming the same mesh share their points per picture`}>{names[0]} → {names[1]} · mesh {D.id}</span>
        <label title="face tools: track the faces in both pictures (cached per picture) to suggest points on the features, snap points back onto them and pick textures by what each picture sees">
          <input type="checkbox" checked={faces} onChange={(e) => onParam('faces', e.target.checked)} /> <L.ScanFace /> faces
        </label>
        <span className="fe-sep" />
        <span className="fe-group">
          {TOOLS.map(([t, label, Icon, key]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={`${label} (${key})`}><Icon /> {label}</button>
          ))}
        </span>
        <span className="fe-group" title="the active layer's mask — while painting: Shift erases that paint, Alt swaps keep ↔ drop">
          {MASK_TOOLS.map(([t, label, Icon, key, tt]) => (
            <button key={t} className={`me-mt-${t}${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} title={`${label} (${key}) — ${tt}`}><Icon /> {label}</button>
          ))}
        </span>
        {tool === 'seam' ? (
          <span className="fe-group" title="the kind of seam you draw (drag point → point); click a seam to give it this kind (the same kind: removed), Alt+click removes it">
            {SEAM_KINDS.map(([k, l, tt]) => <button key={k} className={seamKind === k ? 'on' : ''} onClick={() => setSeamKind(k)} title={tt}>{l}</button>)}
          </span>
        ) : null}
        {tool === 'tex' ? (
          <span className="fe-group" title="what you click: a triangle (hard change), an edge or a point (soft: blends into its surroundings)">
            {([['face', 'triangles', L.Triangle, 'a triangle at a time: a hard change at its edges'], ['edge', 'edges', L.Slash, 'an edge: the pixels blend towards A / B around it, no hard transition'], ['point', 'points', L.CircleDot, 'a point: the pixels blend towards A / B around it, no hard transition']] as const).map(([t, l, Icon, tt]) => (
              <button key={t} className={texTarget === t ? 'on' : ''} onClick={() => setTarget(t)} title={tt}><Icon /> {l}</button>
            ))}
          </span>
        ) : null}
        {tool === 'tex' ? (
          <span className="fe-group" title="what the triangles you click take their pixels from (Alt+click = back to both)">
            {([[0, 'A → B'], [1, 'A only'], [2, 'B only']] as const).map(([m, l]) => (
              <button key={m} className={texPaint === m ? 'on' : ''} onClick={() => setTexPaint(m)}
                title={m === 0 ? 'cross-dissolve from A to B (default)' : m === 1 ? 'A only: keeps A\'s pixels all the way (something that turns away in B); tinted blue' : 'B only: B\'s pixels all the way (something that only shows in B); tinted orange'}>{l}</button>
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
        {busy ? <span className="dim"><L.Loader className="spin" /> {busy}…</span> : null}
        <button className={dirty ? 'primary' : ''} onClick={() => void save()} title={`write the mesh (morph/${D.id}.json) + the layer pixels and masks (⌘S)`}><L.Save /> Save</button>
        <button onClick={() => void close()} title="close — saves first"><L.X /></button>
      </div>
      <div className="fe-bar fe-bar2">
        <span className="dim">Layers</span>
        <span className="me-layers">
          {R.layers.map((l) => (
            <span key={l.id} className={`me-layer${l.id === Ly.id ? ' on' : ''}${hidden.has(l.id) || !layerDraws(P, l) ? ' off' : ''}`}>
              <button className="me-eye" onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })} title="show / hide (here and in the preview only)">
                {hidden.has(l.id) ? <L.EyeOff /> : <L.Eye />}
              </button>
              <button onClick={() => { setActive(l.id); setSel(new Set()); }} onDoubleClick={() => rename(l)}
                title={`${l.name}${!layerDraws(P, l) ? ' — no points in these two pictures: left out of this morph' : outlined(P, l) ? ' — inside its outline' : ' — no outline: the whole frame'} (double-click to rename)`}>
                {l.parent ? <span className="dim">{'↳'.repeat(Math.min(3, ancestors(D, l).length))}</span> : null}{l.name}{l.pix.length ? <L.Palette className="me-pix" /> : null}{l.mask.length ? <L.CirclePlus className="me-pix" /> : null}
              </button>
            </span>
          ))}
        </span>
        <button onClick={newLayer} title="new layer on top: its own mesh (and outline), its own pixels"><L.Plus /></button>
        <button onClick={() => { checkpoint(); moveLayer(D, Ly.id, -1); }} disabled={R.layers.indexOf(Ly) <= 0} title="move down"><L.ArrowDown /></button>
        <button onClick={() => { checkpoint(); moveLayer(D, Ly.id, 1); }} disabled={R.layers.indexOf(Ly) >= R.layers.length - 1} title="move up"><L.ArrowUp /></button>
        <button onClick={() => { if (confirm(`Delete layer "${Ly.name}" with its points?`)) { checkpoint(); deleteLayer(D, Ly.id); } }} disabled={R.layers.length <= 1} title="delete this layer"><L.Trash2 /></button>
        <label title="inside each triangle the pixels follow the optical flow between the two pictures (corrected so the corners land on your points); off, or without flow = plain stretch between the points">
          <input type="checkbox" checked={Ly.flow} onChange={(e) => { checkpoint(); setLayer(D, Ly.id, { flow: e.target.checked }); }} /> flow inside
        </label>
        {fl === 'ok' ? (
          <button className={flStale ? 'primary' : ''} onClick={(e) => void computeFlow(e.shiftKey)} disabled={running || !ready?.flow}
            title={flStale ? `the points placed in both pictures changed since the flow was computed — compute it again, guided by them (${pairGuide?.n ?? 0} points of ${R.layers[0].name})`
              : `optical flow of this pair is computed (cached)${pairGuide ? `, guided by ${pairGuide.n} placed points` : ''}. Shift+click computes it again`}>
            <L.Waves /> {flStale ? 'flow ↻' : 'flow ✓'}
          </button>
        ) : (
          <button onClick={() => void computeFlow(false)} disabled={running || !ready?.flow || fl === 'loading'}
            title={ready?.flow ? `compute the optical flow between the two pictures (RAFT, analyze/pairflow.py) — the pixels inside the triangles follow it, new points get better suggestions${pairGuide ? `. Guided by the ${pairGuide.n} points of ${R.layers[0].name} placed in both: big motions come from them, the detail from the flow` : ''}` : 'needs .venv-flow (setup at the top of analyze/morph.py)'}>
            <L.Waves /> compute flow
          </button>
        )}
        {Ly.outline.length ? <button onClick={() => { checkpoint(); setOutline(D, Ly, []); }} title="remove this layer's outline (it covers the whole frame again)"><L.Eraser /> outline</button> : null}
        <span className="dim">{nPts} points{nRed ? ` · ${nRed} red` : ''}</span>
        {layerMesh(P, Ly).broken ? <span className="warn" title="an outline edge crosses another outline edge or a seam, so the mesh can't follow it there (the layer is still clipped to the outline)">⚠ outline crosses itself</span> : null}
        <span className="fe-sep" />
        <button className={show.points ? 'on' : ''} onClick={() => setShowK('points', !show.points)} title="show the points"><L.CircleDot /> points</button>
        <button className={show.mesh ? 'on' : ''} onClick={() => setShowK('mesh', !show.mesh)} title="show the mesh"><L.Triangle /> mesh</button>
        <span className="fe-group" title={`what A and B show (M cycles)${painting ? ' — remembered separately for the mask brushes' : ''}`}>
          {VIEWS.map(([v, l, Icon, t]) => <button key={v} className={paneView === v ? 'on' : ''} onClick={() => setPaneView(v)} title={t}><Icon /> {l}</button>)}
        </span>
        <select value={show.motion} onChange={(e) => setShowK('motion', e.target.value as MotionShow)} title={MOTIONS.find((m) => m[0] === show.motion)?.[2]}>
          {MOTIONS.map(([v, l, t]) => <option key={v} value={v} title={t}>{l}</option>)}
        </select>
        <button className={show.mask ? 'on' : ''} onClick={() => setShowK('mask', !show.mask)} title="show the active layer's mask paint in A / B: green keep, red drop, blue hidden"><L.CirclePlus /> mask</button>
        <button className={locked ? 'on' : ''} onClick={toggleLock} title="lock views: A, B and the preview pan / zoom together (hold Alt to flip this for one gesture)">{locked ? <L.Lock /> : <L.LockOpen />} lock views</button>
        <button onClick={() => setViews([null, null, null])} title="reset all views"><L.Scan /></button>
        {!faces ? <AnalysisNote /> : null}
      </div>
      <div className="fe-bar fe-bar2">
        <span className="dim" title="hierarchy: a child's points are suggested through its parent's warp first (it follows the parent, with its own deformation on top); hiding a parent hides its children"><L.Network /> parent</span>
        <select value={Ly.parent ?? ''} disabled={Ly === R.layers[0]} onChange={(e) => { checkpoint(); if (!setParent(D, Ly.id, e.target.value || null)) setMsg('that would make a loop'); }}>
          <option value="">none</option>
          {R.layers.filter((l) => l !== Ly && !descendants(D, Ly).includes(l)).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="fe-sep" />
        <span className="dim" title="depth per picture: which layer is in front in A and in B — the order changes during the morph where they differ (ears behind the head while it turns)"><L.Mountain /> depth</span>
        {both.map((s) => (
          <span key={s} className="fe-group" title={`${Ly.name} in ${AB(s)}: rank ${depthOf(D, Ly, srcOf(P, s))} (higher = in front)`}>
            {AB(s)} <button onClick={() => { checkpoint(); moveDepth(D, Ly.id, srcOf(P, s), -1); }} title={`one step back in ${AB(s)}`}><L.ArrowDown /></button>
            <button onClick={() => { checkpoint(); moveDepth(D, Ly.id, srcOf(P, s), 1); }} title={`one step to the front in ${AB(s)}`}><L.ArrowUp /></button>
          </span>
        ))}
        <button onClick={() => { checkpoint(); resetDepth(D); }} disabled={!R.layers.some((l) => Object.keys(l.z).length)} title="back to the stack order in both pictures"><L.RotateCcw /></button>
        <button onClick={() => void byDepth()} disabled={!!busy || !ready?.seg} title={ready?.seg ? 'order the layers in each picture by a depth estimate (Depth Anything V2, cached per picture): matted / outlined layers by their median depth, whole-frame ones at the back' : 'needs .venv-seg (setup at the top of analyze/segworker.py)'}><L.Mountain /> by depth</button>
        <span className="fe-sep" />
        <MatteBar P={P} Ly={Ly} masked={masked} busy={busy} seg={!!ready?.seg} flowReady={!!ready?.flow} lfl={lfl} lflStale={lflStale} running={running}
          refine={refine} setRefine={setRefine} carry={carry} meshFromMatte={meshFromMatte} layerFlow={layerFlow}
          setLflow={(v) => { checkpoint(); setLayer(D, Ly.id, { lflow: v }); }} hiddenFind={hiddenFind} hiddenFill={hiddenFill} hiddenInpaint={hiddenInpaint} both={both} />
      </div>
      {faces ? (
        <FaceBar P={P} Ly={Ly} sel={sel} checkpoint={checkpoint} setMsg={setMsg} guides={show.guides} setGuides={(v) => setShowK('guides', v)} frameFaces={frameFaces}
          faceLayers={faceLayers} busy={busy} seg={!!ready?.seg} />
      ) : null}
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
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** the face tools (only with "faces" on): tracking per picture, suggestions from it */
const FaceBar: React.FC<{
  P: MorphPair; Ly: RigLayer; sel: Set<number>; checkpoint: () => void; setMsg: (m: string, ms?: number) => void;
  guides: boolean; setGuides: (v: boolean) => void; frameFaces: () => void; faceLayers: () => void; busy: string; seg: boolean;
}> = ({ P, Ly, sel, checkpoint, setMsg, guides, setGuides, frameFaces, faceLayers, busy, seg }) => {
  const [region, setRegion] = useState('all');
  const st = [faceStatus(srcOf(P, 0)), faceStatus(srcOf(P, 1))];
  const F = facesOf(P);
  const ready = analysisReady();
  const running = !!analysisJob()?.running;
  const any = !!(F[0] || F[1]);
  const label = (s: Side) => ({ ok: 'tracked', noface: 'no face found', missing: 'not analysed', loading: '…' })[st[s]];
  const analyse = async (force: boolean) => {
    const srcs = ([0, 1] as Side[]).filter((s) => force || st[s] === 'missing').map((s) => srcOf(P, s));
    const err = await runAnalysis({ faces: [...new Set(srcs.length ? srcs : [srcOf(P, 0), srcOf(P, 1)])], force: force || !srcs.length });
    if (err) setMsg(err, 6000);
  };
  const needs = st.some((s) => s === 'missing');
  const selLm = [...sel].filter((id) => rigOf(P.D).pts.find((p) => p.id === id)?.lm !== undefined);
  return (
    <div className="fe-bar fe-bar2 fe-facebar">
      <span className="dim"><L.ScanFace /> Faces</span>
      <span className={st[0] === 'ok' ? '' : 'dim'}>A: {label(0)}</span>
      <span className={st[1] === 'ok' ? '' : 'dim'}>B: {label(1)}</span>
      <button className={needs ? 'primary' : ''} onClick={(e) => void analyse(e.shiftKey || !needs)} disabled={running || !ready?.face}
        title={!ready?.faceVenv ? 'needs .venv-face (setup at the top of analyze/faces.py)' : !ready?.face ? 'needs the face model ~/.cache/mvgen/face_landmarker.task (download command at the top of analyze/faces.py)'
          : needs ? 'track the faces of the pictures not analysed yet (cached per picture: a picture used in other morphs is done once)' : 'track both faces again (Shift+click: same)'}>
        <L.ScanFace /> {needs ? 'analyse' : 're-analyse'}
      </button>
      <AnalysisNote />
      {any ? (
        <>
          <span className="fe-sep" />
          <select value={region} onChange={(e) => setRegion(e.target.value)} title="which features">
            <option value="all">all features</option>
            {faceRegions(P).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button onClick={() => { checkpoint(); const n = suggestLandmarks(P, Ly, region); setMsg(n ? `${n} points on the ${region === 'all' ? 'features' : region} in ${Ly.name}` : 'those are in already'); }}
            title="points on the tracked feature outlines into the active layer — on the landmarks where a face is tracked, suggested (red) where not">
            <L.Sparkles /> suggest points
          </button>
          <button disabled={!selLm.length} onClick={() => { checkpoint(); const n = snapToLandmarks(P, selLm); setMsg(`${n} spots back on the tracking`); }}
            title="move the selected points that follow a landmark back onto the tracked spot (both pictures)">
            <L.Magnet /> snap to tracking{selLm.length ? ` (${selLm.length})` : ''}
          </button>
          <button disabled={!F[0]?.vis.length || !F[1]?.vis.length} onClick={() => { checkpoint(); const n = texFromVisibility(P, Ly); setMsg(n ? `${n} triangles keep the picture that sees them` : 'no triangle is seen by one picture only'); }}
            title="where a turning head shows a part in one picture only, those triangles keep that picture's pixels (A only / B only) instead of dissolving into the other side">
            <L.Eye /> texture by visibility
          </button>
          <button className={guides ? 'on' : ''} onClick={() => setGuides(!guides)} title="show the tracked feature outlines"><L.ScanFace /> tracking</button>
          <button onClick={frameFaces} title="zoom every view onto the face"><L.Focus /> frame faces</button>
        </>
      ) : null}
      <span className="fe-sep" />
      <button onClick={faceLayers} disabled={!!busy || !seg}
        title={seg ? 'face preset: layers head › eyes › lids, lips, brows, hair — masks from face parsing (cached per picture; lids from the tracking) in both pictures, refined, each with a mesh from its matte. Layers of those names are repainted' : 'needs .venv-seg (setup at the top of analyze/segworker.py)'}>
        <L.Shapes /> face layers
      </button>
    </div>
  );
};

/** the active layer's matte: refine, carry A ↔ B, mesh from it, its own flow, hidden parts */
const MatteBar: React.FC<{
  P: MorphPair; Ly: RigLayer; masked: boolean; busy: string; seg: boolean; flowReady: boolean; lfl: 'ok' | 'missing' | 'loading'; lflStale: boolean; running: boolean; both: Side[];
  refine: (s: Side) => void; setRefine: (p: Partial<RigLayer['refine']>) => void; carry: (from: Side) => void; meshFromMatte: () => void;
  layerFlow: (force: boolean) => void; setLflow: (v: boolean) => void; hiddenFind: () => void; hiddenFill: () => void; hiddenInpaint: () => void;
}> = ({ P, Ly, masked, busy, seg, flowReady, lfl, lflStale, running, both, refine, setRefine, carry, meshFromMatte, layerFlow, setLflow, hiddenFind, hiddenFill, hiddenInpaint }) => {
  const r = Ly.refine;
  const stale = both.filter((s) => cutStale(Ly, srcOf(P, s)) || (Ly.mask.includes(srcOf(P, s)) && !Ly.cut[srcOf(P, s)]));
  const noSeg = 'needs .venv-seg (setup at the top of analyze/segworker.py)';
  return (
    <>
      <span className="dim" title="the active layer's matte: its shape from the mask you paint (Keep / Drop), refined into a soft edge"><L.CirclePlus /> matte</span>
      <select value={r.method} onChange={(e) => setRefine({ method: e.target.value as RefineMethod })} title={METHODS.find((m) => m[0] === r.method)?.[2]}>
        {METHODS.map(([m, l, t]) => <option key={m} value={m} title={t}>{l}</option>)}
      </select>
      {r.method !== 'paint' ? (
        <>
          <label className="fe-radius" title="edge band (px): how far either side of the edge the matting decides (wider for hair)">edge <input type="range" min={0} max={40} value={r.edge} onChange={(e) => setRefine({ edge: Number(e.target.value) })} /> {r.edge}</label>
          <label title="refine after every stroke"><input type="checkbox" checked={r.auto} onChange={(e) => setRefine({ auto: e.target.checked })} /> auto</label>
          {both.map((s) => (
            <button key={s} className={stale.includes(s) ? 'primary' : ''} disabled={!!busy || !seg} onClick={() => refine(s)}
              title={!seg ? noSeg : `refine the mask of ${AB(s)} into its matte${stale.includes(s) ? ' — the mask changed since the last refine' : ''}`}><L.WandSparkles /> {AB(s)}</button>
          ))}
        </>
      ) : null}
      {both.length > 1 ? (
        <>
          <button disabled={!!busy || !masked} onClick={() => carry(0)} title="carry A's matte into B through the current warp (mesh + flow) as B's mask, then refine it there"><L.ArrowRightLeft /> A→B</button>
          <button disabled={!!busy || !masked} onClick={() => carry(1)} title="carry B's matte into A"><L.ArrowRightLeft /> B→A</button>
        </>
      ) : null}
      {masked && both.length > 1 && both.some((s) => !Ly.mask.includes(srcOf(P, s)) && !Ly.cut[srcOf(P, s)]) ? (
        <span className="warn" title="a matted layer is see-through where a picture has no matte: carry the matte over (A→B / B→A) or paint keep there">
          ⚠ no matte in {both.filter((s) => !Ly.mask.includes(srcOf(P, s)) && !Ly.cut[srcOf(P, s)]).map(AB).join(' + ')}
        </span>
      ) : null}
      <button disabled={!masked} onClick={meshFromMatte} title="this layer's mesh from its matte: points just outside it (its outline when it's one blob) + a few inside, placed in the picture where the matte is biggest; the other picture gets suggested spots, snapped onto its matte's edge. Replaces the points it made before"><L.Hexagon /> mesh from matte</button>
      <label title="this layer uses its own optical flow (computed on its mattes, so what moves around it doesn't pull on it)">
        <input type="checkbox" checked={Ly.lflow} disabled={lfl !== 'ok'} onChange={(e) => setLflow(e.target.checked)} /> own flow
      </label>
      <button disabled={!!busy || running || !masked || !flowReady || both.length < 2} onClick={(e) => layerFlow(e.shiftKey)}
        className={lflStale ? 'primary' : ''}
        title={flowReady ? `${lflStale ? 'this layer\'s placed points changed since — compute again. ' : lfl === 'ok' ? 'computed — Shift+click computes it again. ' : ''}optical flow of this layer alone (RAFT on its mattes, guided by its points placed in both pictures, analyze/pairflow.py)` : 'needs .venv-flow (setup at the top of analyze/morph.py)'}>
        <L.Waves /> {lflStale ? 'layer flow ↻' : lfl === 'ok' ? 'layer flow ✓' : 'layer flow'}
      </button>
      <span className="fe-sep" />
      <span className="dim" title="hidden: where the layer goes on but a picture can't see it (blue paint) — behind a layer in front, or only seen by the other picture"><L.EyeOff /> hidden</span>
      <button onClick={hiddenFind} title="mark it from the layers in front (a matted layer: where the other picture shows it and this one doesn't) — adds to the hidden paint"><L.ScanLine /> find</button>
      <button disabled={both.length < 2} onClick={hiddenFill} title="fill the hidden parts from the other picture (carried through the warp) into this layer's own pixels"><L.PaintBucket /> fill</button>
      <button disabled={!!busy || !seg} onClick={hiddenInpaint} title={seg ? 'inpaint (LaMa) what is hidden in a picture and the other one doesn\'t show either' : noSeg}><L.Bandage /> inpaint</button>
    </>
  );
};

interface PaneCtx {
  P: MorphPair; Ly: RigLayer; tool: Tool; seamKind: SeamKind; sel: Set<number>; setSel: (s: Set<number>) => void;
  show: Show; paneView: PaneView; hidden: Set<string>;
  checkpoint: (t?: Target | Target[]) => void; ver: number; hoverTri: string; setHoverTri: (k: string) => void;
  texPaint: 0 | 1 | 2; texTarget: TexTarget; brush: Brush; setBrush: (b: Brush) => void; clone: Clone; cloneAt: { x: number; y: number } | null; setCloneAt: (p: { x: number; y: number } | null) => void; hoverSide: React.MutableRefObject<Side>;
  setMsg: (m: string, ms?: number) => void; copyPix: (s: Side) => void; pastePix: (s: Side) => void;
  ghost: Ghost | null; setGhost: (g: Ghost | null) => void;
  /** the tracked faces (faces on and analysed), per side */
  faces: [FaceInfo | null, FaceInfo | null];
  /** a mask stroke ended in side s (auto refine) / refine side s now */
  onMaskStroke: (s: Side) => void; refine: (s: Side) => void; busy: string;
}

/** a matte as a dark veil over everything outside it (cached per matte) */
const dims = new WeakMap<Uint8Array, HTMLCanvasElement>();
function dimOutside(vis: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const have = dims.get(vis);
  if (have) return have;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const d = new ImageData(w, h);
  for (let i = 0; i < vis.length; i++) d.data[i * 4 + 3] = Math.round((255 - vis[i]) * 0.6);
  c.getContext('2d')!.putImageData(d, 0, 0);
  dims.set(vis, c);
  return c;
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
  const { P, Ly, tool, seamKind, sel, setSel, show, paneView, hidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone, cloneAt, setCloneAt, hoverSide, setMsg, ghost, setGhost, faces, side, name, view, onView, initView, onMaskStroke } = props;
  const D = P.D, pic = P.pics[side], file = pic.src, oside = other(side), ofile = srcOf(P, oside);
  const R = rigOf(D);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** a seam being drawn: from point id (an edge anchor: negative), to (x, y) — snapped onto a point there */
  const [seamDrag, setSeamDrag] = useState<{ from: number; x: number; y: number; snap: boolean } | null>(null);
  const [tip, setTip] = useState<{ id: number; px: number; py: number } | null>(null);
  const tmp = useRef<HTMLCanvasElement | null>(null);
  const mesh = (Lx: RigLayer = Ly) => layerMesh(P, Lx);
  const posOf = (M: LayerMesh) => (side === 0 ? M.posA : M.posB);
  /** the active layer's points in this picture */
  const pts = () => R.pts.flatMap((p) => (p.layer === Ly.id && p.at[file] ? [{ id: p.id, x: p.at[file][0], y: p.at[file][1], placed: p.at[file][2] === 1 }] : []));

  useEffect(() => { if (!view && size.w > 10) initView(frame({ x0: 0, y0: 0, x1: pic.w, y1: pic.h }, size.w, size.h)); }, [size.w, size.h, !!view]);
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
    const solo = paneView === 'solo';
    if (solo) { g.fillStyle = checkerOf(g)!; g.save(); g.scale(lw, lw); g.fillRect(0, 0, pic.w * view.s, pic.h * view.s); g.restore(); }
    if (paneView === 'picture') {
      // the picture as it is; outside the active layer's matte dimmed (what the matte keeps, seen in place)
      const im = imageFor(file);
      if (im) g.drawImage(im, 0, 0, pic.w, pic.h);
      const vis = layerTex(P, Ly, side, pixSource(P, Ly, side))?.vis;
      if (vis) g.drawImage(dimOutside(vis, pic.w, pic.h), 0, 0, pic.w, pic.h);
    }
    // the layers, back → front in this picture, each cut to its matte, else its outline (none: the whole frame)
    const order = paneView === 'picture' ? [] : [...R.layers].sort((a, b) => depthOf(D, a, file) - depthOf(D, b, file) || R.layers.indexOf(a) - R.layers.indexOf(b));
    for (const Lx of order) {
      if (solo ? Lx !== Ly : hidden.has(Lx.id) || !layerDraws(P, Lx)) continue;
      const src = layerTex(P, Lx, side, pixSource(P, Lx, side));
      if (!src) continue;
      if (solo || src.masked || !outlined(P, Lx)) { g.drawImage(src.src, 0, 0, pic.w, pic.h); continue; }
      const M = mesh(Lx), Q = posOf(M);
      if (!M.tris.length) continue;
      g.save();
      g.beginPath();
      for (let k = 0; k < M.tris.length / 3; k++) tri(g, M, Q, k);
      g.clip();
      // …and inside its outline (like the render)
      if (M.outline.length >= 3) {
        g.beginPath();
        M.outline.forEach((v, k) => (k ? g.lineTo(Q[v * 2], Q[v * 2 + 1]) : g.moveTo(Q[v * 2], Q[v * 2 + 1])));
        g.closePath();
        g.clip();
      }
      g.drawImage(src.src, 0, 0, pic.w, pic.h);
      g.restore();
    }
    // the active layer's mask paint (green keep · red drop · blue hidden)
    if (show.mask) { const mc = maskCanvas(P, Ly, side); if (mc) g.drawImage(maskOverlay(mc, `${ver}`), 0, 0, pic.w, pic.h); }
    // motion overlay: where each spot goes in the other picture (flow as computed / the morph's warp)
    let motionMax = 0;
    if (show.motion !== 'off') {
      const [kind, style] = show.motion.split('-') as [MotionKind, 'color' | 'arrows'];
      const Fm = motionField(P, Ly, side, kind);
      if (Fm) {
        motionMax = Fm.max;
        const hw = size.w / 2 / view.s, hh = size.h / 2 / view.s;
        drawMotion(g, Fm, style, pic.w, pic.h, lw, { x0: view.cx - hw, y0: view.cy - hh, x1: view.cx + hw, y1: view.cy + hh });
      }
    }
    if (show.guides && faces[side]) drawFaceGuides(g, faces[side]!, lw);
    const M = mesh();
    drawMesh(g, P, Ly, M, posOf(M), lw, { mesh: show.mesh || tool === 'seam' || tool === 'tex', tints: tool === 'tex' || show.mesh, hover: hoverTri });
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
        const Q = posOf(M), v = M.outline[0];
        g.beginPath(); g.arc(Q[v * 2], Q[v * 2 + 1], r * 2.6, 0, Math.PI * 2);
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
      const Q = posOf(M), i = M.ids.indexOf(seamDrag.from);
      if (i >= 0) {
        g.strokeStyle = seamKind === 'plain' ? '#ff9f43' : '#c48bff';
        g.lineWidth = 2 * lw;
        g.setLineDash([4 * lw, 3 * lw]);
        g.beginPath(); g.moveTo(Q[i * 2], Q[i * 2 + 1]); g.lineTo(seamDrag.x, seamDrag.y); g.stroke();
        g.setLineDash([]);
        // the end: snapped onto a point (ring) or a new point there (cross)
        if (seamDrag.snap) { g.beginPath(); g.arc(seamDrag.x, seamDrag.y, r * 2.6, 0, Math.PI * 2); g.stroke(); }
        else drawGhost(g, seamDrag.x, seamDrag.y, r, lw, false);
      }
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
    if (motionMax) drawLegend(g, 12, size.h - 56, motionMax);
    else if (show.motion !== 'off') { g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(8, size.h - 30, 210, 22); g.fillStyle = '#ddd'; g.font = '11px system-ui, sans-serif'; g.fillText(show.motion.startsWith('flow') ? 'no flow computed for this pair / layer' : 'no warp', 14, size.h - 15); }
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
    const Q = posOf(mesh());
    let best = -1, bd = 10;
    for (let i = 0; i < Q.length / 2; i++) { const q = scr(Q[i * 2], Q[i * 2 + 1]); const d = Math.hypot(q.x - px, q.y - py); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const triUnder = (x: number, y: number) => { const M = mesh(); const h = triAtPoint(M, posOf(M), x, y); return h ? triKey(M, h.k) : ''; };
  /** what the texture tool would change here: a triangle, or the closest mesh edge / point (within 10 screen px) */
  const texUnder = (x: number, y: number) => {
    if (texTarget === 'face') return triUnder(x, y);
    const M = mesh(), Q = posOf(M), T = M.tris, lim = 10 / (view?.s ?? 1);
    let best = '', bd = lim;
    if (texTarget === 'point') {
      const seen = new Set<number>();
      for (const i of T) {
        if (seen.has(i)) continue;
        seen.add(i);
        const d = Math.hypot(Q[i * 2] - x, Q[i * 2 + 1] - y);
        if (d < bd) { bd = d; best = pointKey(M, i); }
      }
      return best;
    }
    for (let k = 0; k < T.length; k += 3)
      for (let e = 0; e < 3; e++) {
        const i = T[k + e], j = T[k + ((e + 1) % 3)];
        const ax = Q[i * 2], ay = Q[i * 2 + 1], bx = Q[j * 2], by = Q[j * 2 + 1];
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
  /** drag point `id` (from where it is now); re-suggest the other picture after */
  const dragPoint = (id: number, x0: number, y0: number, s0: { x: number; y: number }, first: () => void) => {
    let moved = false;
    listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); if (!moved) { moved = true; first(); } moveRigPt(P, id, side, [x0 + s1.x - s0.x, y0 + s1.y - s0.y]); },
      () => { if (moved) { resuggest(P, [id], side); followChildren(P, Ly, side); } });
  };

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
          for (const [id, [ox, oy]] of start) moveRigPt(P, id, side, [ox + s1.x - s0.x, oy + s1.y - s0.y]);
        }, () => { if (moved) { resuggest(P, [...start.keys()], side); followChildren(P, Ly, side); } });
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
        if (e.altKey) { if (o.includes(hit)) { checkpoint(); setOutline(D, Ly, o.filter((i) => i !== hit)); } return; }
        const p0 = pts().find((p) => p.id === hit)!;
        let joined = false;
        if (!o.includes(hit)) {
          // an existing point joins the outline at its closest edge
          checkpoint();
          joined = true;
          const at = outlineSlot(p0.x, p0.y).at;
          setOutline(D, Ly, [...o.slice(0, at), hit, ...o.slice(at)]);
        } else if (o[0] === hit && o.length >= 3) setMsg('outline closed');
        // drag moves it
        setSel(new Set([hit]));
        dragPoint(hit, p0.x, p0.y, s0, () => { if (!joined) checkpoint(); });
        return;
      }
      if (hit >= 0) {
        // on an existing point: drag it (like select)
        setSel(new Set([hit]));
        const p0 = pts().find((p) => p.id === hit)!;
        dragPoint(hit, p0.x, p0.y, s0, () => checkpoint());
        return;
      }
      checkpoint();
      // outline: the new point goes into the closest edge — onto it when the press is right on the edge (then drag it out)
      const slot = tool === 'outline' ? outlineSlot(s0.x, s0.y) : null;
      const p0 = slot && slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s0;
      const id = addRigPt(P, Ly, side, p0.x, p0.y);
      if (slot) { const o = Ly.outline; setOutline(D, Ly, [...o.slice(0, slot.at), id, ...o.slice(slot.at)]); }
      setSel(new Set([id]));
      dragPoint(id, p0.x, p0.y, s0, () => {});
      return;
    }

    if (tool === 'seam') {
      const from = pickVertex(px, py);
      const M = mesh(), Q = posOf(M);
      if (from < 0) {
        // on a seam: it takes the chosen kind / goes; elsewhere: a new point starts one (below)
        const tol = 6 / view.s;
        for (const [i, j] of M.seams) {
          const ax = Q[i * 2], ay = Q[i * 2 + 1], bx = Q[j * 2], by = Q[j * 2 + 1];
          const t = Math.max(0, Math.min(1, ((s0.x - ax) * (bx - ax) + (s0.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
          if (Math.hypot(ax + (bx - ax) * t - s0.x, ay + (by - ay) * t - s0.y) >= tol) continue;
          const a = M.ids[i], b = M.ids[j], was = lineOf(Ly, a, b) ?? 'plain';
          checkpoint();
          // Alt / the same kind again: removed; else it takes the chosen kind
          if (e.altKey || was === seamKind) toggleRigSeam(D, Ly, a, b, false);
          else setLine(D, Ly, a, b, seamKind === 'plain' ? null : seamKind);
          return;
        }
      }
      // from a point (snapped within ~10 screen px), else a new point right there
      let fromId: number, made = false;
      if (from >= 0) fromId = M.ids[from];
      else { checkpoint(); made = true; fromId = addRigPt(P, Ly, side, s0.x, s0.y); }
      const vpos = (i: number) => { const Q2 = posOf(mesh()); return { x: Q2[i * 2], y: Q2[i * 2 + 1] }; };
      const end = (px2: number, py2: number) => {
        const to = pickVertex(px2, py2), M2 = mesh();
        return to >= 0 && M2.ids[to] !== fromId ? { id: M2.ids[to], ...vpos(to), snap: true } : { id: null, ...toSrc(px2, py2), snap: false };
      };
      setSeamDrag({ from: fromId, x: s0.x, y: s0.y, snap: false });
      listen((ev) => { const q = local(ev), t = end(q.px, q.py); setSeamDrag({ from: fromId, x: t.x, y: t.y, snap: t.snap }); }, (ev) => {
        setSeamDrag(null);
        const q = local(ev), t = end(q.px, q.py);
        // released where it started: a lone new point (like the Point tool), or nothing
        if (!t.snap && Math.hypot(q.px - px, q.py - py) < 4) return;
        if (!made) checkpoint();
        // to a point, else a new point where it was released
        const toId = t.id ?? addRigPt(P, Ly, side, t.x, t.y);
        toggleRigSeam(D, Ly, fromId, toId, true);
        if (seamKind !== 'plain') setLine(D, Ly, fromId, toId, seamKind);
        setSel(new Set([fromId, toId].filter((i) => i >= 0)));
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
        if (texMode(P, Ly, k) === m) return;
        if (first) { checkpoint(); first = false; }
        setTexMode(P, Ly, k, m);
      };
      paint(s0.x, s0.y);
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); paint(s1.x, s1.y); setHoverTri(texUnder(s1.x, s1.y)); });
      return;
    }

    // ---- paint tools ----
    const C = clone;
    if (e.altKey) {
      if (tool === 'clone') { C.src = { side, x: s0.x, y: s0.y }; C.off = null; setCloneAt(null); setMsg(`clone source set in ${AB(side)} — now paint (in A or B)`); setHover({ ...s0 }); return; }
      if (tool === 'brush') {
        // pick a colour: the layer's pixel here, else the picture's
        const pickFrom = (src: CanvasImageSource) => {
          const c1 = document.createElement('canvas');
          c1.width = c1.height = 1;
          const x1 = c1.getContext('2d', { willReadFrequently: true })!;
          x1.drawImage(src, -Math.floor(s0.x), -Math.floor(s0.y));
          return x1.getImageData(0, 0, 1, 1).data;
        };
        const own = pixSource(P, Ly, side);
        let d = own ? pickFrom(own.src) : null;
        if (!d || d[3] < 128) { const im = imageFor(file); if (im) d = pickFrom(im); }
        if (d) setBrush({ ...brush, color: '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('') });
        return;
      }
    }
    if (MASKT.includes(tool)) {
      const mc = maskCanvas(P, Ly, side, true);
      if (!mc) { setMsg('mask still loading…'); return; }
      checkpoint({ layer: Ly.id, side, kind: 'mask' });
      // Shift: erase this paint · Alt: the other one of keep / drop
      const g = mc.getContext('2d')!, erase = e.shiftKey;
      const kind: MaskPaint = e.altKey && tool === 'keep' ? 'drop' : e.altKey && tool === 'drop' ? 'keep' : (tool as MaskPaint);
      let lx = s0.x, ly = s0.y;
      maskDab(g, kind, erase, lx, ly, brush.r, brush.hard);
      maskChanged(P, Ly, side);
      const stepLen = Math.max(0.5, brush.r * 0.25);
      listen((ev) => {
        const q = local(ev), s1 = toSrc(q.px, q.py), d = Math.hypot(s1.x - lx, s1.y - ly);
        setHover(s1);
        if (d < stepLen) return;
        const n = Math.floor(d / stepLen);
        for (let i = 1; i <= n; i++) maskDab(g, kind, erase, lx + ((s1.x - lx) * i) / n, ly + ((s1.y - ly) * i) / n, brush.r, brush.hard);
        lx = s1.x; ly = s1.y;
        maskChanged(P, Ly, side);
      }, () => onMaskStroke(side));
      return;
    }
    const canvas = pixCanvas(P, Ly, side);
    if (!canvas) { setMsg('pixels still loading…'); return; }
    let cl: { src: CanvasImageSource; dx: number; dy: number } | undefined;
    if (tool === 'clone') {
      if (!C.src) { setMsg('Alt+click to set where the clone stamp copies from'); return; }
      if (!C.off) C.off = { dx: C.src.x - s0.x, dy: C.src.y - s0.y };
      // the source picture is where the source spot was set (A or B), whichever picture is painted
      const sf = C.src.side;
      const from = brush.cloneLayer === '=picture' ? null : brush.cloneLayer ? R.layers.find((l) => l.id === brush.cloneLayer) : Ly;
      const src = from ? (from === Ly && sf === side ? canvas : pixSource(P, from, sf)?.src) : imageFor(srcOf(P, sf));
      if (!src) return;
      cl = { src, dx: C.off.dx, dy: C.off.dy };
    }
    tmp.current ??= document.createElement('canvas');
    checkpoint({ layer: Ly.id, side });
    const g = canvas.getContext('2d')!;
    let lx = s0.x, ly = s0.y;
    dab(g, tool, lx, ly, brush, cl, tmp.current);
    pixChanged(P, Ly, side);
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
      pixChanged(P, Ly, side);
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
        const [ox, oy] = suggestSpot(P, Ly, side, q.x, q.y);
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
        <span className="dim">{Ly.name}{own ? ' · own pixels' : ''}{Ly.cut[file] ? (cutStale(Ly, file) ? ' · matte (mask changed)' : ' · matte') : Ly.mask.includes(file) ? ' · mask' : ''}</span>
        {Ly.mask.includes(file) ? (
          <>
            <button onClick={() => props.refine(side)} disabled={!!props.busy || Ly.refine.method === 'paint'} title="refine this picture's mask into its matte"><L.WandSparkles /></button>
            <button onClick={() => { if (confirm(`Clear ${Ly.name}'s mask (and matte) in this picture?`)) { checkpoint({ layer: Ly.id, side, kind: 'mask' }); dropMask(P, Ly, side); } }} title="clear this picture's mask + matte"><L.CircleMinus /></button>
          </>
        ) : null}
        <button onClick={() => props.copyPix(side)} title="copy this layer's pixels of this picture (⌘C over the picture)"><L.Copy /></button>
        <button onClick={() => props.pastePix(side)} title="paste a picture as this layer's pixels (⌘V over the picture); scaled to the picture size"><L.ClipboardPaste /></button>
        <button onClick={() => { checkpoint({ layer: Ly.id, side }); dropPix(P, Ly, side); }} disabled={!own} title="drop this layer's own pixels here (back to the picture)"><L.RotateCcw /></button>
      </div>
      <div className="fe-canvas" ref={wrap} data-ver={ver}>
        <canvas ref={cv} style={{ width: size.w, height: size.h, cursor }}
          onMouseDown={onDown} onMouseMove={onMove} onMouseLeave={(e) => { setHover(null); setTip(null); setHoverTri(''); setGhost(null); if (!e.buttons) setCloneAt(null); }} onWheel={onWheel} />
        {tip && tipPt ? (
          <div className="fe-tip" style={{ left: tip.px + 12, top: tip.py + 12 }}>
            <b>#{tip.id}</b>{tipPt.lm !== undefined ? ` · landmark ${tipPt.lm}` : ''}
            <span className="dim"> · {tipPt.at[file]?.[2] === 1 ? 'placed here' : 'suggested here'} · {tipPt.at[ofile] ? (tipPt.at[ofile][2] === 1 ? 'placed' : 'suggested') : 'not'} in {AB(oside)}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/** the live in-between (the morph as rendered, in A's frame) + the active layer's mesh / points where they are now */
const Preview: React.FC<PaneCtx & { x: number; tp: Record<string, unknown>; view: View | null; onView: ViewFn; initView: (v: View, force?: boolean) => void }> = (props) => {
  const { P, Ly, sel, setSel, show, hidden, ver, hoverTri, setHoverTri, tool, x, tp, view, onView, initView, ghost } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const { e, d } = morphAmounts(x, tp);
  const A = P.pics[0];
  const all = () => frame({ x0: 0, y0: 0, x1: A.w, y1: A.h }, size.w, size.h);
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
    drawRigPair(g, P, e, d, M, M.multiply(fitBA(P)), hidden);
    if (show.points || show.mesh) {
      g.setTransform(M);
      const lw = 1 / view.s;
      const LM = layerMesh(P, Ly), Q = midPos(P, LM, e);
      drawMesh(g, P, Ly, LM, Q, lw, { mesh: show.mesh, tints: tool === 'tex', hover: hoverTri });
      if (show.points) {
        const r = 2.4 / view.s;
        LM.ids.forEach((id, i) => {
          if (id < 0) return;
          g.beginPath();
          g.arc(Q[i * 2], Q[i * 2 + 1], sel.has(id) ? r * 1.4 : r, 0, Math.PI * 2);
          g.fillStyle = sel.has(id) ? '#ffd23f' : '#fff';
          g.fill();
        });
      }
    }
    if (ghost) {
      // where the new point would be at this moment of the morph (B's spot laid into A's frame)
      g.setTransform(M);
      const [ax, ay, bx, by] = ghost.side === 0 ? [ghost.x, ghost.y, ghost.ox, ghost.oy] : [ghost.ox, ghost.oy, ghost.x, ghost.y];
      const q = fitBA(P).transformPoint(new DOMPoint(bx, by));
      drawGhost(g, ax + (q.x - ax) * e, ay + (q.y - ay) * e, 2.4 / view.s, 1 / view.s, false);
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
    const LM = layerMesh(P, Ly), Q = midPos(P, LM, e);
    return LM.ids.flatMap((id, i) => (id < 0 ? [] : [{ id, x: (Q[i * 2] - view!.cx) * view!.s + size.w / 2, y: (Q[i * 2 + 1] - view!.cy) * view!.s + size.h / 2 }]));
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
    const LM = layerMesh(P, Ly), h = triAtPoint(LM, midPos(P, LM, e), view.cx + (px - size.w / 2) / view.s, view.cy + (py - size.h / 2) / view.s);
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
