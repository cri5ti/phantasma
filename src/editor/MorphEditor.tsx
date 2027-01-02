// Morph editor (a Morph transition between two pictures): the two pictures side by side + the live in-between. You
// place the points; nothing is required up front. See gen/morph.ts for the model.
//
// Tools:  Select   click / box (Shift adds, Ctrl removes), drag moves (in that picture), arrows nudge (Shift ×5)
//         Point    click to place a point in this picture; the other picture gets a suggestion from the current mesh +
//                  optical flow, red there until you place it by hand
//         Outline  click to add a point to the layer's shape (none = the whole frame): it goes into the closest edge —
//                  pressed right on an edge it starts on the edge, drag to pull it out. Clicking an existing point
//                  adds it the same way; drag moves points; Alt+click removes a point from the outline (Alt+drag moves it)
//         Hole     the opposite: click points around what to cut out of the layer (an eye, a mouth — what's behind shows
//                  through). They build one hole until it's closed (click its first point, or Enter); the next click
//                  starts another. Press on a closed hole's edge to add a point there, drag moves, Alt+click removes (Alt+drag moves)
//         Seam     drag from one point to another to force that mesh edge (edges may cross: something folding behind
//                  something else; where they cross in both pictures they join there). Its ends snap onto the layer's
//                  points (not the mesh's own vertices: picture-edge anchors, crossings), else onto another seam, which
//                  is split there by a new point (shown while drawing; in the other picture it's on the seam too), else
//                  a new point is made (suggested in the other picture). Alt: no snapping, no splitting. Nothing is
//                  left selected. Kind: plain, straight (the warp keeps it a straight line: no flow bends it), vertical /
//                  horizontal (also keeps its two points aligned in both pictures). Click a seam: it takes the chosen
//                  kind (the same kind: removed); Alt+click removes it
//         Texture  click / drag over triangles: take the pixels from both pictures (A → B), A only or B only
//         Z-index  click / drag over triangles: put them on the current level (Alt+click: back to 0, Shift+click: take
//                  the level under the pointer). Higher is in front, across layers too
//         Brush / Clone / Eraser   paint the active layer's own pixels of that picture. Brush: Alt+click picks a colour.
//                  Clone: Alt+click (target cursor) sets the source spot — in either picture (from the source layer), then paint
//         Keep / Drop / Hidden   paint the active layer's mask in that picture. Keep / Drop paint its alpha, the layer's
//                  matte (to 1 / to 0; Shift or Alt swaps them); Hidden marks where it goes on but this picture can't
//                  see it (reconstructed from the other picture / inpainted; Shift erases). Refine rewrites the alpha from
//                  a rough one, and it can be painted on afterwards (gen/morphOps.ts, analyze/segworker.py) — see
//                  design/morph.md
// While the button is down placing or dragging a point (or a seam's end) the preview pane splits in two zoomed views,
// A | B, 8× the zoom of each picture's pane and centred on that point there (red = only suggested, following live).
// Holding Alt shows them before pressing too (Point, Outline, Hole, Seam): at the point under the pointer, else where a
// click would draw. Alt also keeps what's drawn from snapping (seams: onto points and seams; Outline / Hole: onto edges).
// Picture edges: a point placed or dragged (one at a time) within 8 screen px of the picture's edge goes onto it (both
// near a corner; the edge lights up), and is suggested onto the same edge in the other picture. Alt: free here too.
// Dragged points move at half the pointer's speed, for fine placing. F (or the corner button): the preview full screen.
// Views of A / B (M cycles): original (the picture as it is, outside the active layer's matte dimmed — the mask brushes'
// default), layers (everything composited), solo (the active layer's cut-out).
// Overlays (toggles in the top bar): points, mesh, seams, mask paint, z-index (layers washed with each level's colour,
// the active layer's raised / lowered triangles numbered, the scale in a bar). Seams turn on with the Seam tool and
// z-index with its tool (each can still be switched off there; leaving the tool goes back to the toggle). The preview
// shows the same overlays, carried to where things are at its moment; its eye button hides them all there.
// Z-index (− / + or the keys - =): the current level, which the Z-index tool paints. With the Select tool, − / + move
// the triangles whose three corners are selected. Edits go to both pictures, or to one only (the z-index bar) so that a
// part goes behind another during the morph.
// Layout: the tools in a rail on the left; the top bar has the icon toggles (layer panel, matte bar, flow bar, faces),
// the overlay toggles, the view buttons and the current tool's options. Layer panel: add (blank) / duplicate (⌘J) / order / delete, and the
// active layer's parent (hierarchy) and depth per picture, order by depth. Matte bar: refine, carry the matte A ↔ B,
// mesh from the matte, hidden parts (find / fill from the other picture / inpaint). Flow bar: flow inside, the pair's
// flow and its engine, the layer's own flow, the motion overlay.
// Under the preview, along its progress slider: the active layer's opacity and each of its holes' opacity (100% = cut
// right through) and feather (soft edge, picture A px), as a value or keyframes over this morph. Drag the slider of a row to set it (once keyed: a key at the
// playhead), ◇ adds / removes a key, double-click the row adds one there, drag keys to retime, Alt+click removes one.
// Faces (optional): a toolbar of its own — face tracking per picture (cached), points suggested on
// the features, snapping points back onto them, texture modes from what each picture sees, tracking guides.
// ⌘C / ⌘V copy / paste the active layer's pixels of the picture under the pointer (edit them in another app).
// Scroll pans, Shift+scroll / pinch zooms, right / Space-drag pans; lock views moves all three (Alt flips it).
// Cmd / Ctrl + scroll over A, B or the preview scrubs the morph's time. Esc drops
// the selection (it doesn't close the editor).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { isAnimated, keyAt, removeKey, setKey, setValue } from '../core/params';
import type { Easing, ParamValue, Prim } from '../core/types';
import { uploadKeyMattes } from '../gen/keyedPicture';
import { analysisDone, analysisJob, analysisReady, faceStatus, flowEngineOf, flowGuideHash, flowKeyIds, flowStatus, type FlowEngine, mapStatus, runAnalysis, watchAnalysis, type FaceInfo } from '../gen/analysis';
import { assetsVersion, imageFor, onAssets } from '../gen/assets';
import {
  addLayer, addRigPt, animKey, opacityAt, setKeyed, keyedAt, holeCuts, cutHoles, FEATHER_MAX, deleteLayer, deleteRigPts, drawRigPair, dropPix, duplicateLayer, setHoles, edgeKey, ensureRig, fitBA, layerDraws, layerMesh, layerOf, markChanged,
  layerKey, morphAmounts, moveLayer, moveRigPt, outlined, pixCanvas, pixChanged, pixDirty, pixRestore, pixSnapshot, pixSource, pointKey, resuggest, rigOf, saveRig,
  savePix, setLayer, setOutline, setTexMode, srcOf, suggestSpot, texEntries, texMode, toggleRigSeam, triAtPoint, triKey, vertexWeights,
  ancestors, descendants, depthOf, flowGuide, guideCurrent, followChildren, lineOf, setLine, type LineKind, layerFlowTag, moveDepth, resetDepth, setParent,
  paintFaces, surfaceZ, trisPath, warpOver, Z_MAX, type RigPt,
  type Keyed, type LayerMesh, type MorphPair, type RefineMethod, type RigLayer, type Side,
} from '../gen/morph';
import { dropMask, dropMatte, hasMatte, matteCanvas, maskVersion, setMatte, layerMasked, layerTex, maskCanvas, maskChanged, maskRestore, maskSnapshot, masksDirty, saveMasks } from '../gen/morphMask';
import { autoMesh, buildFaceLayers, matteLead, fillFromOther, findHidden, inpaintHidden, maskDab, maskOverlay, orderByDepth, propagateMatte, refineCut, startAlpha, type MaskPaint } from '../gen/morphOps';
import { drawFaceGuides, faceBox, faceRegions, facesOf, snapToLandmarks, suggestLandmarks, texFromVisibility } from '../gen/morphFaces';
import { drawLegend, drawMotion, MOTIONS, motionField, type MotionKind, type MotionShow } from './morphMotion';
import { setSetting, useSetting } from './settingsStore';
import { Z_LEVELS, zColor, zName, zTint, zWash } from './zRamp';
import { EasePicker } from './Easing';
import { frame, isTyping, useAlt, lsGet, lsSet, panOp, useModalKeys, useSize, useSpace, useSplit, useViews, useWheelScrub, wheelOp, type View, type ViewFn } from './feViews';
import { ContextMenu, type MenuItem } from './plan/Menu';
import './plan/plan.css';

type Tool = 'select' | 'add' | 'outline' | 'hole' | 'seam' | 'tex' | 'z' | 'brush' | 'clone' | 'erase' | 'keep' | 'drop' | 'hide';
const MASKT: Tool[] = ['keep', 'drop', 'hide'];
const PAINT: Tool[] = ['brush', 'clone', 'erase', ...MASKT];
const TOOLS: [Tool, string, L.LucideIcon, string, string][] = [
  ['select', 'Select', L.MousePointer2, 'V', 'click / box (Shift adds, Ctrl removes), drag moves, arrows nudge'],
  ['add', 'Point', L.MapPinPlus, 'P', 'click to place a point; the other picture gets a suggestion (red until you place it). Hold Alt to zoom in before pressing'],
  ['outline', 'Outline', L.PenTool, 'O', 'click points around the layer\'s shape: only what\'s inside stays. Alt+click removes one. Hold Alt to zoom in before pressing'],
  ['hole', 'Hole', L.CircleDashed, 'C', 'click points around what to cut out (an eye, a mouth); close it on its first point or with Enter. Alt+click removes one. Hold Alt to zoom in before pressing'],
  ['seam', 'Seam', L.Spline, 'E', 'drag point to point to force that mesh edge (edges may cross); an end on another seam splits it there. Alt: zoom in, no snapping / splitting'],
  ['tex', 'Texture', L.Blend, 'T', 'which picture the triangles / edges / points take their pixels from'],
  ['z', 'Z-index', L.BringToFront, 'Z', 'paint triangles with the current level (Alt: 0, Shift: pick up) — higher is in front'],
  ['brush', 'Brush', L.Brush, 'B', 'paint the layer\'s own pixels (Alt+click picks a colour)'],
  ['clone', 'Clone', L.Stamp, 'S', 'clone stamp (Alt+click sets the source)'],
  ['erase', 'Eraser', L.Eraser, 'X', 'erase the layer\'s own pixels'],
];
/** the mask brushes (a group of their own in the toolbar) */
const MASK_TOOLS: [Tool, string, L.LucideIcon, string, string][] = [
  ['keep', 'Keep', L.CirclePlus, 'K', 'paint what belongs to the layer: its matte there is 1 (rough paint can then be refined)'],
  ['drop', 'Drop', L.CircleMinus, 'D', 'paint what doesn\'t belong to the layer: its matte there is 0'],
  ['hide', 'Hidden', L.EyeOff, 'H', 'where the layer goes on but this picture can\'t see it (behind something, out of view): reconstructed from the other picture / inpainted, and the blend trusts the other picture there'],
];
const ALL_TOOLS = [...TOOLS, ...MASK_TOOLS];
const HOLE_COL = '#ff6fb5';
/** the kinds of seam the Seam tool draws */
type SeamKind = 'plain' | LineKind;
const SEAM_KINDS: [SeamKind, string, string][] = [
  ['plain', 'plain', 'a forced mesh edge (the flow still bends it)'],
  ['straight', '— straight', 'the warp keeps it a straight line: along it the pixels move on the line between its two points, no flow bends it'],
  ['vertical', '↕ vertical', 'straight, and vertical in both pictures (its two points keep the same x): door frames, poles, walls'],
  ['horizontal', '↔ horizontal', 'straight, and horizontal in both pictures (its two points keep the same y): horizons, tables, shelves'],
];
/** what the A / B panes show */
type PaneView = 'picture' | 'layers' | 'solo';
const VIEWS: [PaneView, string, L.LucideIcon, string][] = [
  ['picture', 'original', L.Image, 'the picture as it is; outside the active layer\'s matte dimmed'],
  ['layers', 'layers', L.SquareStack, 'every layer composited (each cut to its matte / outline) — what the morph starts / ends on'],
  ['solo', 'solo', L.SquareDashed, 'the active layer alone on a checkerboard: its cut-out (a matted layer) or all its pixels'],
];
interface Show { mesh: boolean; points: boolean; seams: boolean; z: boolean; guides: boolean; mask: boolean; view: PaneView; paintView: PaneView; motion: MotionShow }
const METHODS: [RefineMethod, string, string][] = [
  ['sam', 'AI cut', 'SAM 2.1 finds the object the mask roughly covers, then the edge is matted (ViTMatte)'],
  ['matte', 'edge only', 'the mask\'s shape stays; only its edge is matted (soft hair / lash edges)'],
  ['grabcut', 'GrabCut', 'colour-based cut starting from the mask (no model), then the edge is matted'],
];
const TEX_COL = ['', 'rgba(77,212,255,0.32)', 'rgba(255,159,67,0.32)'];
const TEX_SOLID = ['', 'rgba(77,212,255,0.9)', 'rgba(255,159,67,0.9)'];
type TexTarget = 'face' | 'edge' | 'point';
/** which pictures a z-index edit goes to: both, or only the one it's made in */
type ZScope = 'both' | 'one';
const other = (s: Side): Side => (s === 0 ? 1 : 0);
const AB = (s: Side) => (s ? 'B' : 'A');

/** add-point preview: the spot under the pointer (in picture `side`) and where it would be suggested in the other */
interface Ghost { side: Side; x: number; y: number; ox: number; oy: number; link?: number[]; col?: string }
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

/** the point held with the button down, in picture `side`: its id, or (a seam's loose end) the spot (x, y), `other` =
 * where that is in the other picture (default: as suggested); `seam` = the seam being dragged out */
interface Held { side: Side; id: number | null; x: number; y: number; other?: Spot2; seam?: SeamDrawn }
type Spot2 = [number, number];
/** where an end of a seam being drawn lands: on point `id`, on another seam (`split`: its two point ids and where they
 * are, per picture — it gets a new point there), or anywhere (a new point). `at`: the spot, per picture */
interface SeamEnd { at: [Spot2, Spot2]; id?: number; split?: { a: number; b: number; ends: [[Spot2, Spot2], [Spot2, Spot2]] } }
interface SeamDrawn { from: SeamEnd; to: SeamEnd; col: string }
const SPLIT_COL = '#ffd23f';
const EDGE_COL = '#4dffd2';
/** a spot snapped onto the picture's edge(s): they light up (nothing when it is on none) */
function drawEdgeSnap(g: CanvasRenderingContext2D, pic: { w: number; h: number }, x: number, y: number, lw: number) {
  const { w, h } = pic, on: [number, number, number, number][] = [];
  if (x === 0 || x === w) on.push([x, 0, x, h]);
  if (y === 0 || y === h) on.push([0, y, w, y]);
  if (!on.length) return;
  g.save();
  g.setLineDash([]);
  g.strokeStyle = EDGE_COL; g.lineWidth = 3 * lw;
  g.beginPath(); for (const [a, b, c, d] of on) { g.moveTo(a, b); g.lineTo(c, d); } g.stroke();
  g.lineWidth = 2 * lw; g.strokeRect(x - 6 * lw, y - 6 * lw, 12 * lw, 12 * lw);
  g.restore();
}
const seamCol = (k: SeamKind) => (k === 'plain' ? '#ff9f43' : '#c48bff');
/** what an end snapped to, in picture `side`: a ring on a point; the seam it splits lit up, with the new point on it */
function drawSnap(g: CanvasRenderingContext2D, e: SeamEnd, side: Side, lw: number) {
  const [x, y] = e.at[side];
  g.save();
  g.setLineDash([]);
  if (e.split) {
    const [p, q] = e.split.ends[side];
    g.strokeStyle = SPLIT_COL; g.lineWidth = 3 * lw;
    g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(x, y); g.lineTo(q[0], q[1]); g.stroke();
    g.beginPath(); g.arc(x, y, 7 * lw, 0, Math.PI * 2);
    g.fillStyle = SPLIT_COL; g.fill();
    g.strokeStyle = '#000'; g.lineWidth = 1.5 * lw; g.stroke();
    g.beginPath(); g.moveTo(x - 4 * lw, y); g.lineTo(x + 4 * lw, y); g.moveTo(x, y - 4 * lw); g.lineTo(x, y + 4 * lw); g.stroke();
    g.font = `700 ${11 * lw}px system-ui, sans-serif`;
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.lineWidth = 3 * lw; g.strokeText('split', x + 11 * lw, y - 11 * lw); g.fillText('split', x + 11 * lw, y - 11 * lw);
  } else if (e.id !== undefined) {
    g.strokeStyle = '#fff'; g.lineWidth = 2 * lw;
    g.beginPath(); g.arc(x, y, 8 * lw, 0, Math.PI * 2); g.stroke();
  }
  g.restore();
}
/** a seam being dragged out, in picture `side` */
function drawSeamDrawn(g: CanvasRenderingContext2D, d: SeamDrawn, pic: { w: number; h: number }, side: Side, lw: number) {
  const [x0, y0] = d.from.at[side], [x1, y1] = d.to.at[side];
  g.save();
  g.strokeStyle = d.col; g.lineWidth = 2 * lw; g.setLineDash([4 * lw, 3 * lw]);
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  g.restore();
  for (const e of [d.from, d.to]) {
    // a new point comes where an end is on nothing
    if (e.id === undefined && !e.split) { drawEdgeSnap(g, pic, ...e.at[side], lw); drawGhost(g, e.at[side][0], e.at[side][1], 2.8 * lw, lw, false); }
    else drawSnap(g, e, side, lw);
  }
}
/** how much the zoomed views magnify their picture's pane */
const ZOOM = 8;
/** how far a held point moves for the pointer's movement: less than 1, to place it finely */
const DRAG = 0.5;
/** where the held point is in picture `side`: the point, or a seam's loose end (there / as suggested in the other) */
function heldSpot(P: MorphPair, L: RigLayer, h: Held, side: Side): { x: number; y: number; placed: boolean } | null {
  if (h.id !== null) {
    const q = rigOf(P.D).pts.find((p) => p.id === h.id)?.at[srcOf(P, side)];
    return q ? { x: q[0], y: q[1], placed: q[2] === 1 } : null;
  }
  if (h.side === side) return { x: h.x, y: h.y, placed: true };
  const [x, y] = h.other ?? suggestSpot(P, L, h.side, h.x, h.y);
  return { x, y, placed: false };
}
/** what a zoomed view shows over the picture: the same as the panes */
interface Overlays { show: Show; tool: Tool; sel: Set<number>; hoverTri: string; hoverHole: number; seam?: SeamDrawn }
/**
 * A zoomed view filling a w × h canvas (css px), `s` css px per source px, centred on source spot (x, y): the layer's
 * pixels (uncut, so what's being traced stays visible), the mesh and shape as the panes show them, the points around, a
 * seam being dragged out, and a crosshair.
 */
function drawZoom(g: CanvasRenderingContext2D, w: number, h: number, P: MorphPair, L: RigLayer, side: Side, at: { x: number; y: number; placed: boolean }, s: number, o: Overlays) {
  const { x, y } = at, lw = 1 / s, cx = w / 2, cy = h / 2, col = at.placed ? '#ffffff' : '#ff4d5e';
  const pic = P.pics[side], file = pic.src, M = layerMesh(P, L), Q = side === 0 ? M.posA : M.posB;
  g.save();
  g.translate(cx, cy); g.scale(s, s); g.translate(-x, -y);
  // checkerboard under the picture's transparent parts
  g.save(); g.beginPath(); g.rect(0, 0, pic.w, pic.h); g.clip(); g.fillStyle = checkerOf(g)!; g.translate(x, y); g.scale(lw, lw); g.fillRect(-cx, -cy, w, h); g.restore();
  g.imageSmoothingEnabled = false; // the picture's own pixels
  const src = pixSource(P, L, side);
  // the picture itself as it is (screen and all) rather than its despilled copy; own pixels as they are
  const raw = src && !src.own ? imageFor(file) : src?.src;
  if (raw) g.drawImage(raw, 0, 0, pic.w, pic.h);
  drawMesh(g, P, L, M, Q, lw, { ...meshLook(o.show, o.tool), hover: o.hoverTri, hole: o.hoverHole, z: o.show.z ? M.fz[side] : undefined });
  if (o.show.points) {
    for (const p of rigOf(P.D).pts) {
      const q = p.layer === L.id ? p.at[file] : undefined;
      if (!q || Math.hypot(q[0] - x, q[1] - y) * s < 1) continue; // (not the one under the crosshair)
      g.beginPath(); g.arc(q[0], q[1], 4 * lw, 0, Math.PI * 2);
      g.strokeStyle = o.sel.has(p.id) ? '#ffd23f' : q[2] === 1 ? '#ffffff' : '#ff4d5e'; g.lineWidth = 1.5 * lw; g.stroke();
    }
  }
  if (o.seam) drawSeamDrawn(g, o.seam, pic, side, lw);
  drawEdgeSnap(g, pic, x, y, lw);
  g.restore();
  // crosshair (open in the middle: the spot stays visible), dark under light so it shows on anything
  for (const [style, width] of [['rgba(0,0,0,0.7)', 3], [col, 1]] as const) {
    g.strokeStyle = style; g.lineWidth = width;
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(cx + dx * 5, cy + dy * 5); g.lineTo(cx + dx * 32, cy + dy * 32); }
    g.stroke();
  }
  g.fillStyle = col; g.fillRect(cx - 1, cy - 1, 2, 2);
  const label = `${AB(side)} · ${at.placed ? 'placed' : 'suggested'}`;
  g.font = '600 11px system-ui, sans-serif';
  g.fillStyle = 'rgba(0,0,0,0.65)'; g.fillRect(6, 6, g.measureText(label).width + 12, 20);
  g.fillStyle = col; g.fillText(label, 12, 20);
}

/** one half of the zoomed views (kept in the layout while idle, so it has its size the moment the button goes down) */
const ZoomView: React.FC<{ P: MorphPair; Ly: RigLayer; held: Held | null; side: Side; view: View | null } & Omit<Overlays, 'seam'>> = ({ P, Ly, held, side, view, show, tool, sel, hoverTri, hoverHole }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  useEffect(() => {
    const c = cv.current;
    if (!c || !held || !view) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#141414';
    g.fillRect(0, 0, size.w, size.h);
    const at = heldSpot(P, Ly, held, side);
    if (at) drawZoom(g, size.w, size.h, P, Ly, side, at, view.s * ZOOM, { show, tool, sel, hoverTri, hoverHole, seam: held.seam });
  });
  return <div className="me-zoom" ref={wrap}><canvas ref={cv} style={{ width: size.w, height: size.h }} /></div>;
};

/** a canvas an edit touches: the layer's own pixels or its mask of one picture */
interface Target { layer: string; side: Side; kind?: 'pix' | 'mask' }
interface Undo { rig: string; px: (Target & { data: ImageData | null })[] }
interface Brush { r: number; hard: number; color: string; cloneLayer: string }
/** clone stamp: the source spot (in picture `side`: A or B) and, once painting started, the fixed offset to it (aligned) */
interface Clone { src: { side: Side; x: number; y: number } | null; off: { dx: number; dy: number } | null }

const tri = (g: CanvasRenderingContext2D, M: LayerMesh, Q: Float32Array, k: number) => {
  const T = M.all, a = T[k * 3], b = T[k * 3 + 1], c = T[k * 3 + 2];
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

/** the level of each triangle at morph amount e (as the render stacks them) */
const levelsAt = (M: LayerMesh, e: number) => Array.from(M.fz[0], (z, k) => Math.round(z + (M.fz[1][k] - z) * e));

/** mesh overlay of a layer at positions Q: texture tints / z-index colours (`z`: a level per triangle), edges, seams,
 * outline, hovered triangle */
function drawMesh(g: CanvasRenderingContext2D, P: MorphPair, Ly: RigLayer, M: LayerMesh, Q: Float32Array, lw: number, o: { mesh: boolean; tints: boolean; seams: boolean; hover: string; hole?: number; z?: ArrayLike<number> }) {
  const nt = M.all.length / 3; // holes included
  if (o.z) {
    // raised / lowered faces (level 0 is the wash under them, left alone)
    for (const v of new Set(Array.from(o.z))) {
      if (!v) continue;
      g.beginPath(); trisPath(g, Q, M.all, (k) => o.z![k] === v);
      g.fillStyle = zColor(v, 0.3); g.fill();
      g.strokeStyle = zColor(v); g.lineWidth = 2 * lw; g.stroke();
    }
  }
  /** the level written in the middle of each of those (where the triangle is big enough on screen) */
  const numbers = () => {
    if (!o.z) return;
    g.save();
    g.font = `700 ${11 * lw}px system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let k = 0; k < nt; k++) {
      const v = o.z[k];
      if (!v) continue;
      const [a, b, c] = [M.all[k * 3], M.all[k * 3 + 1], M.all[k * 3 + 2]];
      if (Math.abs((Q[b * 2] - Q[a * 2]) * (Q[c * 2 + 1] - Q[a * 2 + 1]) - (Q[b * 2 + 1] - Q[a * 2 + 1]) * (Q[c * 2] - Q[a * 2])) < 500 * lw * lw) continue;
      const x = (Q[a * 2] + Q[b * 2] + Q[c * 2]) / 3, y = (Q[a * 2 + 1] + Q[b * 2 + 1] + Q[c * 2 + 1]) / 3;
      g.beginPath(); g.arc(x, y, 9 * lw, 0, Math.PI * 2);
      g.fillStyle = 'rgba(0,0,0,0.75)'; g.fill();
      g.strokeStyle = zColor(v); g.lineWidth = 2 * lw; g.stroke();
      g.fillStyle = '#fff'; g.fillText(zName(v), x, y + 0.5 * lw);
    }
    g.restore();
  };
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
      const c = [M.all[k * 3], M.all[k * 3 + 1], M.all[k * 3 + 2]];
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
    g.strokeStyle = o.z ? 'rgba(255,255,255,0.35)' : 'rgba(140,255,160,0.55)';
    g.lineWidth = lw;
    g.stroke();
  }
  if (o.seams) {
    const lineAt = new Set(M.lines.map(([i, j]) => `${Math.min(i, j)},${Math.max(i, j)}`));
    g.beginPath();
    for (const [i, j] of M.seams) if (!lineAt.has(`${Math.min(i, j)},${Math.max(i, j)}`)) { g.moveTo(Q[i * 2], Q[i * 2 + 1]); g.lineTo(Q[j * 2], Q[j * 2 + 1]); }
    g.strokeStyle = '#ff9f43';
    g.lineWidth = 2.5 * lw;
    g.stroke();
  }
  // straight lines: violet, with their kind at the middle
  if (o.seams && M.lines.length) {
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
  if (M.holes.length) {
    g.strokeStyle = HOLE_COL;
    g.fillStyle = 'rgba(255,111,181,0.3)';
    M.holes.forEach((h, i) => {
      if (h.length < 2) return;
      g.lineWidth = (i === o.hole ? 4 : 2) * lw;
      g.beginPath();
      h.forEach((v, k) => (k ? g.lineTo(Q[v * 2], Q[v * 2 + 1]) : g.moveTo(Q[v * 2], Q[v * 2 + 1])));
      if (h.length >= 3) g.closePath();
      if (i === o.hole) g.fill();
      g.stroke();
    });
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
  numbers();
}

/** how the mesh shows with these toggles and this tool (the z-index overlay and the Texture / Seam / Z-index tools need
 * it) */
const meshLook = (show: Show, tool: Tool) => ({ mesh: show.mesh || show.z || tool === 'seam' || tool === 'tex' || tool === 'z', tints: !show.z && (tool === 'tex' || show.mesh), seams: show.seams });

/** where a point shows (a picture, or the preview), and whether it was placed by hand there */
interface Spot { x: number; y: number; placed: boolean }
/**
 * The mesh and the points over picture A / B or over the preview — one drawing for all three: the active layer's mesh as
 * the toggles and the tool have it (`Q` = its vertices there, `levels` = its triangles' z-index there), the points
 * (`spot`: where one shows, null = not there) and where the shape being drawn starts. `s` = screen px per unit.
 */
function drawOverlays(g: CanvasRenderingContext2D, o: {
  P: MorphPair; Ly: RigLayer; M: LayerMesh; Q: Float32Array; levels: ArrayLike<number>; s: number; show: Show; look: ReturnType<typeof meshLook>;
  tool: Tool; sel: Set<number>; hidden: Set<string>; hoverTri: string; hoverHole: number; openHole: number; spot: (p: RigPt) => Spot | null;
}) {
  const { P, Ly, M, Q, show, tool, sel } = o, lw = 1 / o.s, r = 2.8 / o.s; // constant on screen
  drawMesh(g, P, Ly, M, Q, lw, { ...o.look, hover: o.hoverTri, hole: o.hoverHole, z: show.z ? o.levels : undefined });
  if (!show.points) return;
  const R = rigOf(P.D);
  // the other layers' points, faint
  g.fillStyle = 'rgba(200,200,200,0.35)';
  for (const p of R.pts) {
    const q = p.layer === Ly.id || o.hidden.has(p.layer) ? null : o.spot(p);
    if (!q) continue;
    g.beginPath(); g.arc(q.x, q.y, r * 0.7, 0, Math.PI * 2); g.fill();
  }
  // red = only suggested there: drag it onto the feature
  for (const p of R.pts) {
    const q = p.layer === Ly.id ? o.spot(p) : null;
    if (!q) continue;
    g.beginPath(); g.arc(q.x, q.y, r * 1.4, 0, Math.PI * 2);
    g.fillStyle = sel.has(p.id) ? '#ffd23f' : q.placed ? '#ffffff' : '#ff4d5e';
    g.fill();
    g.strokeStyle = '#000'; g.lineWidth = lw; g.stroke();
  }
  // where the shape being drawn starts (a hole: click there to close it)
  const start = tool === 'outline' ? M.outline[0] : tool === 'hole' && o.openHole >= 0 ? M.holes[o.openHole]?.[0] : undefined;
  if (start !== undefined) {
    g.beginPath(); g.arc(Q[start * 2], Q[start * 2 + 1], r * 2.6, 0, Math.PI * 2);
    g.strokeStyle = tool === 'hole' ? HOLE_COL : '#4dd4ff'; g.lineWidth = 1.5 * lw; g.stroke();
  }
}

/** the point about to be placed, at (x, y), with the edges it would join (an outline / hole: the one it splits) */
function drawPlacing(g: CanvasRenderingContext2D, s: number, x: number, y: number, suggested: boolean, ends: Spot[], col = 'rgba(77,212,255,0.9)') {
  const lw = 1 / s;
  if (ends.length) {
    g.save();
    g.strokeStyle = col;
    g.lineWidth = 1.5 * lw;
    g.setLineDash([4 * lw, 3 * lw]);
    g.beginPath();
    for (const q of ends) { g.moveTo(q.x, q.y); g.lineTo(x, y); }
    g.stroke();
    g.restore();
  }
  drawGhost(g, x, y, 2.8 / s, lw, suggested);
}

/** Alt on the clone stamp: a target to pick the source spot with (hot spot in its open middle) */
const TARGET_CURSOR = (() => {
  const shape = '<circle cx="16" cy="16" r="9"/><path d="M16 2v10M16 20v10M2 16h10M20 16h10"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" fill="none"><g stroke="#000" stroke-width="3.5" stroke-linecap="round">${shape}</g><g stroke="#ffd23f" stroke-width="1.5" stroke-linecap="round">${shape}</g><circle cx="16" cy="16" r="1" fill="#ffd23f"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, crosshair`;
})();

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
  const [sideOpen, setSideOpenS] = useState(() => lsGet('mv.me.side') !== '0');
  const setSideOpen = (v: boolean) => { lsSet('mv.me.side', v ? '1' : '0'); setSideOpenS(v); };
  const [matteOpen, setMatteOpenS] = useState(() => lsGet('mv.me.matteBar') === '1');
  const setMatteOpen = (v: boolean) => { lsSet('mv.me.matteBar', v ? '1' : '0'); setMatteOpenS(v); };
  const [flowOpen, setFlowOpenS] = useState(() => lsGet('mv.me.flowBar') === '1');
  const setFlowOpen = (v: boolean) => { lsSet('mv.me.flowBar', v ? '1' : '0'); setFlowOpenS(v); };
  // the hole being drawn (the loop of layer `layer` holding point `id`): the Hole tool adds to it until it's closed
  const [holeAt, setHoleAt] = useState<{ layer: string; id: number } | null>(null);
  const openHole = holeAt && holeAt.layer === Ly.id ? Ly.holes.findIndex((h) => h.pts.includes(holeAt.id)) : -1;
  useEffect(() => { setHoleAt(null); }, [tool, Ly.id]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [texPaint, setTexPaint] = useState<0 | 1 | 2>(1);
  const [seamKind, setSeamKindS] = useState<SeamKind>(() => (SEAM_KINDS.some((k) => k[0] === lsGet('mv.me.seamKind')) ? lsGet('mv.me.seamKind') as SeamKind : 'plain'));
  const setSeamKind = (k: SeamKind) => { lsSet('mv.me.seamKind', k); setSeamKindS(k); };
  const [texTarget, setTexTarget] = useState<TexTarget>(() => (lsGet('mv.me.texTarget') as TexTarget) || 'face');
  const setTarget = (t: TexTarget) => { lsSet('mv.me.texTarget', t); setTexTarget(t); };
  // z-index: the current level (what the Z-index tool paints) and which pictures edits go to
  const [curZ, setCurZS] = useState(0);
  const setCurZ = (z: number) => setCurZS(Math.max(-Z_MAX, Math.min(Z_MAX, z)));
  const [zScope, setZScopeS] = useState<ZScope>(() => (lsGet('mv.me.zScope') === 'one' ? 'one' : 'both'));
  const setZScope = (v: ZScope) => { lsSet('mv.me.zScope', v); setZScopeS(v); };
  /** the picture the pointer was in last (what "this picture only" means for the − / + buttons) */
  const [lastSide, setLastSide] = useState<Side>(0);
  const [brush, setBrush] = useState<Brush>(() => {
    try { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '', ...JSON.parse(lsGet('mv.me.brush') ?? '{}') }; } catch { return { r: 20, hard: 0.5, color: '#c08a70', cloneLayer: '' }; }
  });
  useEffect(() => { lsSet('mv.me.brush', JSON.stringify(brush)); }, [brush]);
  const clone = useRef<Clone>({ src: null, off: null });
  /** where the clone stamp samples right now (drawn in the source picture's view) */
  const [cloneAt, setCloneAt] = useState<{ x: number; y: number } | null>(null);
  const [show, setShow] = useState<Show>(() => {
    const d: Show = { mesh: true, points: true, seams: true, z: false, guides: true, mask: true, view: 'layers', paintView: 'picture', motion: 'off' };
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
  // the seams and z-index overlays come on with their tool (switched off there only until the tool changes)
  const [autoOff, setAutoOff] = useState(false);
  useEffect(() => { setAutoOff(false); }, [tool]);
  const seamsOn = tool === 'seam' ? !autoOff : show.seams;
  const zOn = tool === 'z' ? !autoOff : show.z;
  const toggleSeams = () => (tool === 'seam' ? setAutoOff(!autoOff) : setShowK('seams', !show.seams));
  const toggleZ = () => (tool === 'z' ? setAutoOff(!autoOff) : setShowK('z', !show.z));
  /** the toggles as they apply with this tool */
  const look: Show = { ...show, seams: seamsOn, z: zOn };
  const [hoverTri, setHoverTri] = useState('');
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  /** what holding Alt zooms on before a press: under the pointer with a point / seam drawing tool */
  const [aim, setAim] = useState<Held | null>(null);
  const alt = useAlt();
  const zoomed = held ?? (alt ? aim : null);
  useEffect(() => { setAim(null); }, [tool]);
  useEffect(() => { if (tool !== 'add' && tool !== 'outline' && tool !== 'hole') setGhost(null); }, [tool]);
  const [x, setX] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const seek = (v: number) => { setPlaying(false); setX(v); };
  /** Cmd / Ctrl + scroll over a canvas: 1000 px of it is the whole morph */
  const scrub = useWheelScrub((px) => { setPlaying(false); setX((v) => Math.max(0, Math.min(1, v + px / 1000))); });
  const [keysOpen, setKeysOpenS] = useState(() => lsGet('mv.me.keys') !== '0');
  const setKeysOpen = (v: boolean) => { lsSet('mv.me.keys', v ? '1' : '0'); setKeysOpenS(v); };
  /** the hole (of the active layer) a keyframe row points at */
  const [hoverHole, setHoverHole] = useState(-1);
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

  // ---- mattes: the layer panel's menu (copy / paste / delete a layer's alpha) -----------------------------------------
  const [matteMenu, setMatteMenu] = useState<{ x: number; y: number; layer: string; sides: Side[] } | null>(null);
  const copyMatte = async (Lx: RigLayer, side: Side) => {
    const cv = matteCanvas(P, Lx, side);
    if (!cv) return;
    try {
      const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setMsg(`copied the matte of ${Lx.name} · ${AB(side)} (grey, ${cv.width}×${cv.height}) — right-click a layer to paste it`);
    } catch (err) { setMsg(`copy failed: ${err}`); }
  };
  const pasteMatte = async (id: string, side: Side) => {
    try {
      for (const it of await navigator.clipboard.read()) {
        const t = it.types.find((x) => x.startsWith('image/'));
        if (!t) continue;
        const bmp = await createImageBitmap(await it.getType(t), { colorSpaceConversion: 'none' });
        const Lx = layerOf(D, id), { w, h } = P.pics[side];
        if (!setMatte(P, Lx, side, bmp, () => checkpoint({ layer: Lx.id, side, kind: 'mask' }))) { setMsg('mask still loading…'); return; }
        setMsg(`pasted as the matte of ${Lx.name} · ${AB(side)}${bmp.width !== w || bmp.height !== h ? ` (scaled from ${bmp.width}×${bmp.height})` : ''} — ⌘Z takes it back`, 6000);
        return;
      }
      setMsg('no picture on the clipboard');
    } catch (err) { setMsg(`paste failed: ${err}`); }
  };
  const deleteMattes = (Lx: RigLayer, sides: Side[]) => {
    const had = sides.filter((s) => hasMatte(P, Lx, s));
    if (!had.length) return;
    checkpoint(had.map((s) => ({ layer: Lx.id, side: s, kind: 'mask' as const })));
    for (const s of had) dropMatte(P, Lx, s);
    setMsg(`deleted the matte of ${Lx.name} · ${had.map(AB).join(' + ')} — ⌘Z takes it back`);
  };
  const matteItems = (Lx: RigLayer, sides: Side[]): MenuItem[] => {
    const had = sides.filter((s) => hasMatte(P, Lx, s));
    const items: MenuItem[] = sides.flatMap((s, i): MenuItem[] => [
      ...(i ? [{ sep: true } as MenuItem] : []),
      { label: `Copy matte ${AB(s)}`, icon: <L.Copy />, disabled: !had.includes(s), title: 'to the clipboard as a grey picture (white = the layer)', run: () => void copyMatte(Lx, s) },
      { label: `Paste matte ${AB(s)}`, icon: <L.ClipboardPaste />, title: 'the picture on the clipboard becomes this matte: its transparency when it has any, else its brightness; scaled to the picture size', run: () => void pasteMatte(Lx.id, s) },
      { label: `Delete matte ${AB(s)}`, icon: <L.Trash2 />, danger: true, disabled: !had.includes(s), run: () => deleteMattes(Lx, [s]) },
    ]);
    if (sides.length > 1 && had.length > 1) items.push({ sep: true }, { label: `Delete matte ${sides.map(AB).join(' + ')}`, icon: <L.Trash2 />, danger: true, run: () => deleteMattes(Lx, sides) });
    return items;
  };
  const openMatteMenu = (e: React.MouseEvent, Lx: RigLayer, sides: Side[]) => {
    e.preventDefault(); e.stopPropagation();
    setActive(Lx.id); setSel(new Set());
    setMatteMenu({ x: e.clientX, y: e.clientY, layer: Lx.id, sides });
  };

  // ---- keys ------------------------------------------------------------------------------------------------------
  const nudge = (dx: number, dy: number) => {
    const s = hoverSide.current, k = srcOf(P, s);
    const ps = R.pts.filter((p) => sel.has(p.id) && p.at[k]);
    if (!ps.length) return;
    checkpoint();
    for (const p of ps) { const q = p.at[k]; moveRigPt(P, p.id, s, [q[0] + dx, q[1] + dy]); }
  };
  // z-index: − / + move the triangles between selected points (Select tool, all three corners), else the current level
  const zSides = (s: Side): Side[] => (zScope === 'both' ? [0, 1] : [s]);
  const zMesh = layerMesh(P, Ly);
  const zSel = tool === 'select' && sel.size >= 3 ? Array.from({ length: zMesh.all.length / 3 }, (_, k) => k).filter((k) => [0, 1, 2].every((c) => sel.has(zMesh.ids[zMesh.all[k * 3 + c]]))) : [];
  const zSelVals = [...new Set(zSel.flatMap((k) => zSides(lastSide).map((s) => zMesh.fz[s][k])))];
  const setSelZ = (level: (was: number) => number) => { checkpoint(); paintFaces(P, Ly, zSel, zSides(hoverSide.current), level); };
  const stepZ = (d: number) => { if (zSel.length) setSelZ((was) => was + d); else setCurZ(curZ + d); };
  /** a click on the scale: that level for the selected triangles (Select tool), and as the current one */
  const pickZ = (z: number) => { setCurZ(z); if (zSel.length) setSelZ(() => z); };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (document.querySelector('.ease-menu')) return; // the open easing list takes the keys
    if (isTyping(e.target)) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); e.stopPropagation(); return; }
    e.stopPropagation();
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (mod && k === 's') { e.preventDefault(); void save(); return; }
    if (mod && k === 'c') { e.preventDefault(); void copyPix(hoverSide.current); return; }
    if (mod && k === 'v') return; // → the paste event
    if (mod && k === 'a') { e.preventDefault(); setSel(new Set(R.pts.filter((p) => p.layer === Ly.id).map((p) => p.id))); return; }
    if (mod && k === 'j') { e.preventDefault(); void duplicate(); return; }
    if (mod) return;
    if (k === '-' || k === '=' || k === '+') { e.preventDefault(); stepZ(k === '-' ? -1 : 1); return; }
    if (k === 'escape') { setSel(new Set()); setHoleAt(null); return; } // Esc never closes the editor
    if (k === 'enter' && openHole >= 0) { e.preventDefault(); setHoleAt(null); return; }
    const t = ALL_TOOLS.find((x) => x[3].toLowerCase() === k);
    if (t) { setTool(t[0]); return; }
    if (k === 'f') { toggleFull(); return; }
    if (k === 'm') { const i = VIEWS.findIndex((v) => v[0] === paneView); setPaneView(VIEWS[(i + 1) % VIEWS.length][0]); return; }
    // [ / ]: the brush radius, with Shift its hardness (e.key is { / } then)
    const br = k === '[' || k === '{' ? -1 : k === ']' || k === '}' ? 1 : 0;
    if (br && e.shiftKey) {
      const hard = Math.max(0, Math.min(1, Math.round((brush.hard + br * 0.1) * 100) / 100));
      setBrush({ ...brush, hard }); setMsg(`hardness ${Math.round(hard * 100)}%`, 1500); return;
    }
    if (br) { setBrush((b) => ({ ...b, r: Math.max(1, Math.min(300, Math.round(b.r * (br < 0 ? 0.85 : 1.18)))) })); return; }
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
  // which engine computes flows: UFM (dense matching of two photos) when set up, else RAFT; a flow made by the other is stale
  const enginePref: FlowEngine = useSetting('morph.engine'); // Settings → Stages → Tracking → Morph
  const setEnginePref = (v: FlowEngine) => setSetting('morph.engine', v);
  const engine: FlowEngine = enginePref === 'ufm' && ready?.ufm ? 'ufm' : 'raft';
  // pre-warping by the placed points helps RAFT with big motions; UFM handles those itself and does slightly worse
  // pre-warped (measured on 4 pairs), so it runs unguided — the points still pin the result where the morph is drawn
  const pairGuide = engine === 'raft' ? flowGuide(P, R.layers[0]) : null;
  // the green screen keys a flow is computed with (the keyed-out screen doesn't count), per picture; changed = stale
  const flowKeys = (Lx: RigLayer) => ([0, 1] as Side[]).flatMap((s) => { const k = layerKey(P, Lx, s); return k ? [{ src: srcOf(P, s), key: k }] : []; });
  const keyChanged = (Lx: RigLayer, tag?: string) => {
    const had = flowKeyIds(sa, sb, tag);
    return !!had && [sa, sb].some((f) => (had[f] ?? '') !== (flowKeys(Lx).find((k) => k.src === f)?.key.matteId ?? ''));
  };
  const flStale = fl === 'ok' && ((engine === 'raft' ? !guideCurrent(P, R.layers[0], flowGuideHash(sa, sb)) : flowGuideHash(sa, sb) !== null) || flowEngineOf(sa, sb) !== engine || keyChanged(R.layers[0]));
  const computeFlow = async (force: boolean) => {
    try {
      const keys = await uploadKeyMattes(flowKeys(R.layers[0]));
      const err = await runAnalysis({ flows: [[sa, sb]], guides: pairGuide ? [pairGuide] : [], engine, force, keys });
      if (err) setMsg(err, 6000);
    } catch (e) { setMsg(`flow failed: ${(e as Error).message}`, 0); }
  };

  // ---- mattes, pairing, occlusion, depth (gen/morphOps.ts) -------------------------------------------------------------
  const [busy, setBusy] = useState('');
  /** one longer operation at a time; its message (or error) shows in the bar */
  const run = async (label: string, f: () => Promise<string | void> | string | void) => {
    if (busy) { setMsg(`busy: ${busy}`); return; }
    setBusy(label);
    try { const m = await f(); if (m) setMsg(m, 6000); } catch (err) { setMsg(`${label} failed: ${(err as Error)?.message ?? err}`, 0); } finally { setBusy(''); }
  };
  const duplicate = () => run('duplicate layer', async () => {
    const from = Ly.name;
    const l = await duplicateLayer(D, Ly.id, () => checkpoint());
    if (!l) return;
    setActive(l.id); setSel(new Set());
    return `${l.name}: right above ${from}, with its points, shape, mattes and pixels`;
  });
  const masked = layerMasked(P, Ly) === true;
  // which pictures' clips have a green screen key (and the layer takes it)
  const keyedSides = ([0, 1] as Side[]).filter((s) => P.pics[s].key);
  const keyed = !Ly.noKey && keyedSides.length > 0;
  const setNoKey = (off: boolean) => { checkpoint(); setLayer(D, Ly.id, { noKey: off || undefined }); };
  const effHidden = useMemo(() => new Set([...hidden, ...R.layers.filter((l) => ancestors(D, l).some((a) => hidden.has(a.id))).map((l) => l.id)]), [hidden, ver]);
  const refine = (s: Side, L: RigLayer = Ly) => run(`refine ${L.name} · ${AB(s)}`, async () => {
    if (!ready?.seg) return 'needs .venv-seg (setup at the top of analyze/segworker.py)';
    const ms = await refineCut(P, L, s, () => checkpoint({ layer: L.id, side: s, kind: 'mask' }));
    return `${L.name} · ${AB(s)} refined (${(ms / 1000).toFixed(1)} s) — touch it up with keep / drop, ⌘Z takes it back`;
  });
  const setRefine = (patch: Partial<RigLayer['refine']>) => { checkpoint(); setLayer(D, Ly.id, { refine: { ...Ly.refine, ...patch } }); };
  const carry = (from: Side) => run(`${AB(from)} → ${AB(other(from))}`, async () => {
    const to = other(from);
    checkpoint({ layer: Ly.id, side: to, kind: 'mask' });
    if (!propagateMatte(P, Ly, from)) return `no matte in ${AB(from)} yet: paint keep (K) there`;
    if (Ly.refine.method !== 'matte' && ready?.seg) await refineCut(P, Ly, to);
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
  const layerGuide = engine === 'raft' ? flowGuide(P, Ly, layerFlowTag(D, Ly)) : null;
  const lflStale = lfl === 'ok' && ((engine === 'raft' ? !guideCurrent(P, Ly, flowGuideHash(sa, sb, layerFlowTag(D, Ly)), layerFlowTag(D, Ly)) : flowGuideHash(sa, sb, layerFlowTag(D, Ly)) !== null) || flowEngineOf(sa, sb, layerFlowTag(D, Ly)) !== engine || keyChanged(Ly, layerFlowTag(D, Ly)));
  const layerFlow = (force: boolean) => run('layer flow', async () => {
    await saveMasks(D, new Set(R.layers.map((l) => l.id)));
    const keys = await uploadKeyMattes(flowKeys(Ly));
    const err = await runAnalysis({ layerFlows: [{ a: sa, b: sb, rig: D.id, layer: Ly.id }], guides: layerGuide ? [layerGuide] : [], engine, force, keys });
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
  // the preview on the whole screen (its own overlays toggle: off, to just watch)
  const previewRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [fullOverlays, setFullOverlays] = useState(false);
  useEffect(() => {
    const h = () => setFull(!!previewRef.current && document.fullscreenElement === previewRef.current);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else previewRef.current?.requestFullscreen().catch((err) => setMsg(`full screen failed: ${(err as Error).message}`));
  };
  const overlaid = full ? fullOverlays : overlays;
  const F = faces ? facesOf(P) : [null, null] as [null, null];
  const ctx: PaneCtx = { scrub, curZ, setCurZ, zSides, setLastSide, setHeld, setAim, alt, hoverHole, openHole, setHoleAt, P, Ly, tool, seamKind, sel, setSel, show: look, paneView, hidden: effHidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone: clone.current, cloneAt, setCloneAt, hoverSide, setMsg, copyPix, pastePix, ghost, setGhost, faces: F, refine, busy };
  const paintTool = PAINT.includes(tool);
  /** frame both pictures' faces (and the preview on A's) */
  const frameFaces = () => {
    const sizes = [document.querySelectorAll('.fe-canvas')[0], document.querySelectorAll('.fe-canvas')[1], document.querySelector('.fe-prev')].map((el) => ({ w: el?.clientWidth ?? 400, h: el?.clientHeight ?? 300 }));
    F.forEach((f, i) => { if (f) initView(i, frame(faceBox(f), sizes[i].w, sizes[i].h), true); });
    const f0 = F[0] ?? F[1];
    if (f0) initView(2, frame(faceBox(f0), sizes[2].w, sizes[2].h), true);
  };
  // what the bar toggles flag (a dot): something in there is out of date
  const noMatte = masked && both.length > 1 ? both.filter((s) => !Ly.mask.includes(srcOf(P, s))) : [];
  const flowAttn = flStale || (Ly.lflow && lflStale);
  const stats = `${nPts} points${nRed ? ` · ${nRed} red` : ''}`;
  const toolOptions = tool === 'seam' ? (
    <span className="fe-group" title="the kind of seam you draw (drag point → point); click a seam to give it this kind (the same kind: removed), Alt+click removes it">
      {SEAM_KINDS.map(([k, l, tt]) => <button key={k} className={seamKind === k ? 'on' : ''} onClick={() => setSeamKind(k)} title={tt}>{l}</button>)}
    </span>
  ) : tool === 'tex' ? (
    <>
      <span className="fe-group" title="what you click: a triangle (hard change), an edge or a point (soft: blends into its surroundings)">
        {([['face', 'triangles', L.Triangle, 'a triangle at a time: a hard change at its edges'], ['edge', 'edges', L.Slash, 'an edge: the pixels blend towards A / B around it, no hard transition'], ['point', 'points', L.CircleDot, 'a point: the pixels blend towards A / B around it, no hard transition']] as const).map(([t, l, Icon, tt]) => (
          <button key={t} className={texTarget === t ? 'on' : ''} onClick={() => setTarget(t)} title={`${l} — ${tt}`}><Icon /></button>
        ))}
      </span>
      <span className="fe-group" title="what the triangles you click take their pixels from (Alt+click = back to both)">
        {([[0, 'A → B'], [1, 'A only'], [2, 'B only']] as const).map(([m, l]) => (
          <button key={m} className={texPaint === m ? 'on' : ''} onClick={() => setTexPaint(m)}
            title={m === 0 ? 'cross-dissolve from A to B (default)' : m === 1 ? 'A only: keeps A\'s pixels all the way (something that turns away in B); tinted blue' : 'B only: B\'s pixels all the way (something that only shows in B); tinted orange'}>{l}</button>
        ))}
      </span>
    </>
  ) : paintTool ? (
    <>
      <label className="fe-radius" title="brush radius (source px) — [ / ]">radius <input type="range" min={1} max={200} value={brush.r} onChange={(e) => setBrush({ ...brush, r: Number(e.target.value) })} /> {brush.r}</label>
      <label className="fe-radius" title="hardness: 0 = soft edge, 1 = hard edge — Shift+[ / ]">hard <input type="range" min={0} max={1} step={0.01} value={brush.hard} onChange={(e) => setBrush({ ...brush, hard: Number(e.target.value) })} /></label>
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
  ) : tool === 'outline' && Ly.outline.length ? (
    <button onClick={() => { checkpoint(); setOutline(D, Ly, []); }} title="remove this layer's outline — it covers the whole frame again (its points stay)"><L.Trash2 /> outline</button>
  ) : tool === 'hole' && Ly.holes.length ? (
    <>
      {openHole >= 0 ? <button className="primary" onClick={() => setHoleAt(null)} title="close the hole being drawn (Enter) — the next click starts another"><L.Check /> close hole</button> : null}
      <button onClick={() => { checkpoint(); setHoles(D, Ly, []); setHoleAt(null); }} title="remove every hole of this layer (their points stay)"><L.Trash2 /> holes ({Ly.holes.length})</button>
    </>
  ) : null;
  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.preventDefault()}>
      <div className="fe-bar">
        <b>Morph</b>
        <span className="fe-group">
          <button className={sideOpen ? 'on' : ''} onClick={() => setSideOpen(!sideOpen)} title={`Layers — show / hide the layer panel (${R.layers.length})`}><L.Layers /></button>
          <button className={`${matteOpen ? 'on' : ''}${noMatte.length ? ' me-attn' : ''}`} onClick={() => setMatteOpen(!matteOpen)}
            title={`Matte — the active layer's mask: refine, carry A ↔ B, mesh from it, hidden parts${noMatte.length ? `. No matte in ${noMatte.map(AB).join(' + ')}` : ''}`}><L.VenetianMask /></button>
          <button className={`${flowOpen ? 'on' : ''}${flowAttn ? ' me-attn' : ''}`} onClick={() => setFlowOpen(!flowOpen)}
            title={`Flow — optical flow of the pair and of the layer, motion overlay${flowAttn ? '. Out of date: compute it again' : fl === 'missing' ? '. Not computed yet' : ''}`}><L.Waves /></button>
          <button className={faces ? 'on' : ''} onClick={() => onParam('faces', !faces)}
            title="Faces — face tools: track the faces in both pictures (cached per picture) to suggest points on the features, snap points back onto them and pick textures by what each picture sees"><L.ScanFace /></button>
        </span>
        <span className="fe-sep" />
        <span className="fe-group">
          <button className={show.points ? 'on' : ''} onClick={() => setShowK('points', !show.points)} title="show the points"><L.CircleDot /></button>
          <button className={show.mesh ? 'on' : ''} onClick={() => setShowK('mesh', !show.mesh)} title="show the mesh"><L.Triangle /></button>
          <button className={seamsOn ? 'on' : ''} onClick={toggleSeams} title="show the seams — orange: forced edges, violet: straight lines. On by itself with the Seam tool"><L.Spline /></button>
          <button className={show.mask ? 'on' : ''} onClick={() => setShowK('mask', !show.mask)} title="show the mask — the active layer's: green its matte, blue hidden"><L.Highlighter /></button>
          <button className={zOn ? 'on' : ''} onClick={toggleZ} title="show the z-index — the layers washed with each level's colour, the active layer's triangles off level 0 outlined and numbered, the scale below. On by itself with the Z-index tool"><L.Rainbow /></button>
        </span>
        <span className="fe-group">
          {VIEWS.map(([v, l, Icon, t]) => <button key={v} className={paneView === v ? 'on' : ''} onClick={() => setPaneView(v)} title={`View: ${l} (M cycles) — ${t}${painting ? '. Remembered separately for the mask brushes' : ''}`}><Icon /></button>)}
        </span>
        <span className="fe-group">
          <button className={locked ? 'on' : ''} onClick={toggleLock} title="lock views — A, B and the preview pan / zoom together (hold Alt to flip this for one gesture)">{locked ? <L.Lock /> : <L.LockOpen />}</button>
          <button onClick={() => setViews([null, null, null])} title="reset all views"><L.Scan /></button>
        </span>
        <span className="fe-sep" />
        <span className="fe-group me-z" title={zSel.length ? 'z-index of the triangles between the selected points (higher = in front) — − / + move them (keys - =)' : 'current z-index (higher = in front): what the Z-index tool paints — − / + (keys - =)'}>
          <span className="dim">z{zSel.length ? ` · ${zSel.length} △${zScope === 'one' ? ` ${AB(lastSide)}` : ''}` : ''}</span>
          <button onClick={() => stepZ(-1)} disabled={zSel.length ? zSelVals.every((v) => v <= -Z_MAX) : curZ <= -Z_MAX}><L.Minus /></button>
          {zSel.length && zSelVals.length > 1 ? <span className="me-z-v" title="different levels">mix</span> : <span className="me-z-v" style={{ background: zColor(zSel.length ? zSelVals[0] : curZ) }}>{zName(zSel.length ? zSelVals[0] : curZ)}</span>}
          <button onClick={() => stepZ(1)} disabled={zSel.length ? zSelVals.every((v) => v >= Z_MAX) : curZ >= Z_MAX}><L.Plus /></button>
        </span>
        {toolOptions ? <><span className="fe-sep" />{toolOptions}</> : null}
        <span className="me-msg dim" title={msg || stats}>{msg || stats}</span>
        {layerMesh(P, Ly).broken ? <span className="warn" title="an outline / hole edge can't be made: points of this layer sit on top of each other">⚠ edge missing</span> : null}
        <AnalysisNote />
        {busy ? <span className="dim"><L.Loader className="spin" /> {busy}…</span> : null}
        <button onClick={doUndo} title="undo (⌘Z)"><L.Undo2 /></button>
        <button onClick={doRedo} title="redo (⇧⌘Z)"><L.Redo2 /></button>
        <button className={dirty ? 'primary' : ''} onClick={() => void save()} title={`save (⌘S) — the mesh (morph/${D.id}.json) + the layer pixels and masks`}><L.Save /></button>
        <button onClick={() => void close()} title="close — saves first"><L.X /></button>
      </div>
      {matteOpen ? (
        <div className="fe-bar fe-bar2">
          <MatteBar P={P} Ly={Ly} masked={masked} busy={busy} seg={!!ready?.seg} both={both}
            keyedSides={keyedSides} keyed={keyed} setNoKey={setNoKey} refine={refine} setRefine={setRefine} carry={carry} meshFromMatte={meshFromMatte} hiddenFind={hiddenFind} hiddenFill={hiddenFill} hiddenInpaint={hiddenInpaint} />
        </div>
      ) : null}
      {flowOpen ? (
        <div className="fe-bar fe-bar2">
          <span className="dim"><L.Waves /> flow</span>
          <label title="inside each triangle the pixels follow the optical flow between the two pictures (corrected so the corners land on your points); off, or without flow = plain stretch between the points">
            <input type="checkbox" checked={Ly.flow} onChange={(e) => { checkpoint(); setLayer(D, Ly.id, { flow: e.target.checked }); }} /> inside triangles
          </label>
          {fl === 'ok' ? (
            <button className={flStale ? 'primary' : ''} onClick={(e) => void computeFlow(e.shiftKey)} disabled={running || !ready?.flow}
              title={flStale ? `computed ${flowEngineOf(sa, sb) !== engine ? `with ${flowEngineOf(sa, sb)?.toUpperCase()}` : keyChanged(R.layers[0]) ? 'with another green screen key' : 'before the placed points changed'} — compute it again with ${engine.toUpperCase()}${pairGuide ? `, guided by ${pairGuide.n} points of ${R.layers[0].name}` : ''}`
                : `flow of this pair computed with ${engine.toUpperCase()} (cached)${pairGuide ? `, guided by ${pairGuide.n} placed points` : ''}. Shift+click computes it again`}>
              <L.Waves /> {flStale ? 'pair ↻' : 'pair ✓'}
            </button>
          ) : (
            <button onClick={() => void computeFlow(false)} disabled={running || !ready?.flow || fl === 'loading'}
              title={ready?.flow ? `compute the optical flow between the two pictures (analyze/pairflow.py) — the pixels inside the triangles follow it, new points get better suggestions${pairGuide ? `. Guided by the ${pairGuide.n} points of ${R.layers[0].name} placed in both: big motions come from them, the detail from the flow` : ''}` : 'needs .venv-flow (setup at the top of analyze/morph.py)'}>
              <L.Waves /> compute pair
            </button>
          )}
          <select value={engine} onChange={(e) => setEnginePref(e.target.value as FlowEngine)} title="what computes the flows — UFM: dense matching made for two different photos (pose / expression / light), with where both see the same thing; RAFT: video optical flow (small motions, one scene)">
            <option value="ufm" disabled={!ready?.ufm}>UFM{ready?.ufm ? '' : ' (needs .venv-ufm)'}</option>
            <option value="raft">RAFT</option>
          </select>
          <span className="fe-sep" />
          <button disabled={!!busy || running || (!masked && !keyed) || !ready?.flow || both.length < 2} onClick={(e) => void layerFlow(e.shiftKey)}
            className={lflStale ? 'primary' : ''}
            title={ready?.flow ? `${!masked && !keyed ? 'needs a matte on this layer. ' : lflStale ? 'this layer\'s placed points or the green screen key changed since — compute again. ' : lfl === 'ok' ? 'computed — Shift+click computes it again. ' : ''}optical flow of this layer alone (on its mattes, so what moves around it doesn't pull on it)` : 'needs .venv-flow (setup at the top of analyze/morph.py)'}>
            <L.Waves /> {lflStale ? 'layer ↻' : lfl === 'ok' ? 'layer ✓' : 'compute layer'}
          </button>
          <label title="this layer uses its own flow instead of the pair's">
            <input type="checkbox" checked={Ly.lflow} disabled={lfl !== 'ok'} onChange={(e) => { checkpoint(); setLayer(D, Ly.id, { lflow: e.target.checked }); }} /> use own
          </label>
          <span className="fe-sep" />
          <select value={show.motion} onChange={(e) => setShowK('motion', e.target.value as MotionShow)} title={MOTIONS.find((m) => m[0] === show.motion)?.[2]}>
            {MOTIONS.map(([v, l, t]) => <option key={v} value={v} title={t}>{l}</option>)}
          </select>
        </div>
      ) : null}
      {zOn || tool === 'z' ? (
        <div className="fe-bar fe-bar2">
          <span className="dim"><L.Rainbow /> z-index</span>
          <span className="me-zscale">
            <span className="dim">back</span>
            {Z_LEVELS.map((z) => {
              const used = R.layers.some((l) => layerDraws(P, l) && [0, 1].some((s) => layerMesh(P, l).fz[s].includes(z)));
              return <button key={z} className={`${(zSel.length ? zSelVals.includes(z) : curZ === z) ? 'on' : ''}${used ? ' used' : ''}`} style={{ background: zColor(z) }} onClick={() => pickZ(z)}
                title={`level ${zName(z)}${used ? ' (in use)' : ''} — ${zSel.length ? 'put the selected triangles on it' : 'make it the current one'}`}>{zName(z)}</button>;
            })}
            <span className="dim">front</span>
          </span>
          <span className="fe-sep" />
          <span className="fe-group" title="where z-index edits go">
            <button className={zScope === 'both' ? 'on' : ''} onClick={() => setZScope('both')} title="both pictures — the same level through the whole morph">A + B</button>
            <button className={zScope === 'one' ? 'on' : ''} onClick={() => setZScope('one')} title="this picture only (the one you paint in / were in last) — where A and B differ, the level changes during the morph: something goes behind">this picture</button>
          </span>
          <span className="fe-sep" />
          <button disabled={!Ly.faces.length} onClick={() => { checkpoint(); Ly.faces = []; markChanged(D); }} title={`every triangle of ${Ly.name} back to level 0 (all pictures)`}><L.RotateCcw /> layer</button>
        </div>
      ) : null}
      {faces ? (
        <FaceBar P={P} Ly={Ly} sel={sel} checkpoint={checkpoint} setMsg={setMsg} guides={show.guides} setGuides={(v) => setShowK('guides', v)} frameFaces={frameFaces}
          faceLayers={faceLayers} busy={busy} seg={!!ready?.seg} />
      ) : null}
      <div className="me-main">
      <div className="me-rail" data-tips="right">
        {TOOLS.map(([t, label, Icon, key, tt]) => (
          <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={`${label} (${key}) — ${tt}`}><Icon /></button>
        ))}
        <span className="me-rail-sep" />
        {MASK_TOOLS.map(([t, label, Icon, key, tt]) => (
          <button key={t} className={`me-mt-${t}${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} title={`${label} mask (${key}) — ${tt}. While painting: ${t === 'hide' ? 'Shift erases' : 'Shift or Alt swaps keep ↔ drop'}`}><Icon /></button>
        ))}
      </div>
      {sideOpen ? (
        <div className="me-side">
          <div className="me-side-head"><span className="dim"><L.Layers /> Layers</span><button onClick={() => setSideOpen(false)} title="collapse"><L.PanelLeftClose /></button></div>
          <div className="me-side-tools">
            <button onClick={newLayer} title="new blank layer on top: its own mesh (and outline), its own pixels"><L.Plus /></button>
            <button onClick={() => void duplicate()} disabled={!!busy} title="duplicate layer (⌘J) — a copy right above, with its points, outline, holes, seams, mattes and pixels"><L.CopyPlus /></button>
            <button onClick={() => { checkpoint(); moveLayer(D, Ly.id, 1); }} disabled={R.layers.indexOf(Ly) >= R.layers.length - 1} title="move up"><L.ArrowUp /></button>
            <button onClick={() => { checkpoint(); moveLayer(D, Ly.id, -1); }} disabled={R.layers.indexOf(Ly) <= 0} title="move down"><L.ArrowDown /></button>
            <button onClick={() => { if (confirm(`Delete layer "${Ly.name}" with its points?`)) { checkpoint(); deleteLayer(D, Ly.id); } }} disabled={R.layers.length <= 1} title="delete this layer"><L.Trash2 /></button>
          </div>
          <div className="me-layers">
          {R.layers.map((l) => {
            const matted = both.some((s) => hasMatte(P, l, s));
            return (
            <div key={l.id} className="me-item" onContextMenu={(e) => openMatteMenu(e, l, both)}>
            <span className={`me-layer${l.id === Ly.id ? ' on' : ''}${hidden.has(l.id) || !layerDraws(P, l) ? ' off' : ''}`}>
              <button className="me-eye" onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })} title="show / hide (here and in the preview only)">
                {hidden.has(l.id) ? <L.EyeOff /> : <L.Eye />}
              </button>
              <button onClick={() => { setActive(l.id); setSel(new Set()); }} onDoubleClick={() => rename(l)}
                title={`${l.name}${!layerDraws(P, l) ? ' — no points in these two pictures: left out of this morph' : outlined(P, l) ? ' — inside its outline' : ' — no outline: the whole frame'}${l.holes.length ? `, ${l.holes.length} hole${l.holes.length > 1 ? 's' : ''}` : ''} (double-click to rename)`}>
                {l.parent ? <span className="dim">{'↳'.repeat(Math.min(3, ancestors(D, l).length))}</span> : null}{l.name}{l.holes.length ? <L.CircleDashed className="me-pix" /> : null}{l.pix.length ? <L.Palette className="me-pix" /> : null}
              </button>
            </span>
            {matted ? (
              <div className="me-matte">
                <span className="dim" title={`${l.name}'s matte (alpha) — right-click: copy / paste / delete`}><L.VenetianMask /> matte</span>
                {both.map((s) => (
                  <MatteThumb key={s} P={P} Ly={l} side={s} onClick={() => { setActive(l.id); setSel(new Set()); }} onMenu={(e) => openMatteMenu(e, l, [s])} />
                ))}
              </div>
            ) : null}
            </div>
            );
          })}
          </div>
          <div className="me-props">
            <div className="me-row" title="parent — hierarchy: a child's points are suggested through its parent's warp first (it follows the parent, with its own deformation on top); hiding a parent hides its children">
              <L.Network />
              <select value={Ly.parent ?? ''} disabled={Ly === R.layers[0]} onChange={(e) => { checkpoint(); if (!setParent(D, Ly.id, e.target.value || null)) setMsg('that would make a loop'); }}>
                <option value="">no parent</option>
                {R.layers.filter((l) => l !== Ly && !descendants(D, Ly).includes(l)).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            {both.map((s) => (
              <div key={s} className="me-row" title={`depth in ${AB(s)} — rank ${depthOf(D, Ly, srcOf(P, s))} (higher = in front); the order changes during the morph where A and B differ (ears behind the head while it turns)`}>
                <L.Mountain /> <span className="grow">depth {AB(s)}</span>
                <button onClick={() => { checkpoint(); moveDepth(D, Ly.id, srcOf(P, s), 1); }} title={`one step to the front in ${AB(s)}`}><L.ArrowUp /></button>
                <button onClick={() => { checkpoint(); moveDepth(D, Ly.id, srcOf(P, s), -1); }} title={`one step back in ${AB(s)}`}><L.ArrowDown /></button>
              </div>
            ))}
            <div className="me-row">
              <span className="grow" />
              <button onClick={() => void byDepth()} disabled={!!busy || !ready?.seg} title={ready?.seg ? 'order by depth — each picture\'s layers by a depth estimate (Depth Anything V2, cached per picture): matted / outlined layers by their median depth, whole-frame ones at the back' : 'needs .venv-seg (setup at the top of analyze/segworker.py)'}><L.Wand2 /></button>
              <button onClick={() => { checkpoint(); resetDepth(D); }} disabled={!R.layers.some((l) => Object.keys(l.z).length)} title="reset depth — back to the stack order in both pictures"><L.RotateCcw /></button>
            </div>
          </div>
        </div>
      ) : null}
      {matteMenu ? <ContextMenu x={matteMenu.x} y={matteMenu.y} items={matteItems(layerOf(D, matteMenu.layer), matteMenu.sides)} close={() => setMatteMenu(null)} /> : null}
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
        <div className="fe-preview" ref={previewRef}>
          <div className="me-stage">
            <Preview {...ctx} overlays={overlaid} x={x} tp={tp} full={full} toggleFull={toggleFull} view={views[2]} onView={viewFn(2)} initView={(v, force) => initView(2, v, force)} />
            <div className="me-zooms" style={{ visibility: zoomed ? 'visible' : 'hidden' }}>
              {([0, 1] as Side[]).map((sd) => <ZoomView key={sd} P={P} Ly={Ly} held={zoomed} side={sd} view={views[sd]} show={look} tool={tool} sel={sel} hoverTri={hoverTri} hoverHole={hoverHole} />)}
            </div>
          </div>
          <div className="fe-pctl me-pctl">
            <button onClick={() => setPlaying(!playing)} title="play back and forth (Space)">{playing ? <L.Pause /> : <L.Play />}</button>
            <input type="range" min={0} max={1} step={0.001} value={x} title="the morph's time — or Cmd / Ctrl + scroll over A, B or the preview" onChange={(e) => {
              // dragging near a keyframe of the active layer lands on it (single steps don't)
              const v = Number(e.target.value);
              const near = [Ly.op, ...Ly.holes.flatMap((h) => [h.op, h.feather])].flatMap((o) => { const r = o[animKey(P)]; return isAnimated(r) ? r.$k ?? [] : []; }).find((k) => Math.abs(k.t - v) < 0.006);
              seek(near && Math.abs(v - x) > 0.0015 ? near.t : v);
            }} />
            <span className="me-pctl-end">
              <span className="dim">{Math.round(x * 100)}%</span>
              <span className="grow" />
              {full ? null : <button className={keysOpen ? 'on' : ''} onClick={() => setKeysOpen(!keysOpen)} title="opacity keyframes — the active layer's opacity and its holes', over the morph"><L.Diamond /></button>}
              <button className={overlaid ? 'on' : ''} onClick={() => (full ? setFullOverlays(!fullOverlays) : toggleOverlays())} title="overlays — show / hide them all (as toggled in the top bar) in the preview only">{overlaid ? <L.Eye /> : <L.EyeOff />}</button>
            </span>
          </div>
          {keysOpen && !full ? (
            <div className="me-kfs">
              <KeyRow P={P} o={Ly.op} {...OPACITY} label={Ly.name} tip={`opacity of layer ${Ly.name} in this morph`} x={x} seek={seek} checkpoint={checkpoint} />
              {Ly.holes.map((h, i) => (h.pts.length < 3 ? null : (
                <React.Fragment key={`${Ly.id}.${i}`}>
                  <KeyRow P={P} o={h.op} {...OPACITY} label={`hole ${i + 1}`} tip={`opacity of hole ${i + 1} — 100%: cut right through, 0%: filled`} x={x} seek={seek} checkpoint={checkpoint}
                    onHover={(on) => setHoverHole(on ? i : -1)} />
                  <KeyRow P={P} o={h.feather} {...FEATHER} label="feather" tip={`feather of hole ${i + 1} — the width of its soft edge, centred on the loop (picture A px)`} x={x} seek={seek} checkpoint={checkpoint}
                    onHover={(on) => setHoverHole(on ? i : -1)} />
                </React.Fragment>
              )))}
            </div>
          ) : null}
        </div>
      </div>
      </div>
    </div>,
    document.body,
  );
};

/** a kind of keyed value: its default and range, how the slider shows it (shown = value × k + unit) */
interface Kind { def: number; max: number; k: number; unit: string; reset: string }
const OPACITY: Kind = { def: 1, max: 1, k: 100, unit: '%', reset: '100%' };
const FEATHER: Kind = { def: 0, max: FEATHER_MAX, k: 1, unit: 'px', reset: 'a hard edge' };

/** one value over the morph: its keyframes along the progress slider + the value at the playhead */
const KeyRow: React.FC<Kind & {
  P: MorphPair; o: Keyed; label: string; tip: string; x: number; seek: (x: number) => void; checkpoint: () => void; onHover?: (on: boolean) => void;
}> = ({ P, o, def, max, k: scale, unit, reset, label, tip, x, seek, checkpoint, onHover }) => {
  const raw = o[animKey(P)];
  const keys = isAnimated(raw) ? raw.$k ?? [] : [];
  const here = keyAt(raw, x);
  const valueAt = (t: number) => keyedAt(P, o, t, def, 0, max);
  const v = valueAt(x), shown = Math.round(v * scale);
  const set = (n: ParamValue | undefined) => setKeyed(P, o, n, def);
  const track = useRef<HTMLDivElement>(null);
  /** a slider gesture is one undo step: armed on press, spent by its first change */
  const armed = useRef(true);
  const tAt = (clientX: number) => { const b = track.current!.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (clientX - b.left - 8) / Math.max(1, b.width - 16))) * 1000) / 1000; };
  const keyUnder = (clientX: number) => { const b = track.current!.getBoundingClientRect(); return keys.find((k) => Math.abs(b.left + 8 + k.t * (b.width - 16) - clientX) < 7); };
  const [hot, setHot] = useState<number | null>(null);
  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const hit = keyUnder(e.clientX), x0 = e.clientX, from = raw;
    if (hit && e.altKey) { checkpoint(); set(removeKey(raw, hit.t)); return; }
    seek(hit ? hit.t : tAt(e.clientX));
    let moved = false;
    const mv = (m: MouseEvent) => {
      if (!moved && Math.abs(m.clientX - x0) < 3) return;
      const t = tAt(m.clientX);
      if (hit) {
        if (!moved) checkpoint();
        // from the keys as they were: dragging across another key doesn't eat it
        set(setKey(removeKey(from, hit.t), t, hit.v, hit.e));
      }
      moved = true;
      seek(t);
    };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  return (
    <div className="me-kf">
      <span className="me-kf-name" title={tip} onMouseEnter={() => onHover?.(true)} onMouseLeave={() => onHover?.(false)}>{label}</span>
      <div className="me-kf-track" ref={track} onMouseDown={onDown}
        onMouseMove={(e) => setHot(keyUnder(e.clientX)?.t ?? null)} onMouseLeave={() => setHot(null)}
        onDoubleClick={(e) => { const t = tAt(e.clientX); if (!keyUnder(e.clientX)) { checkpoint(); set(setKey(raw, t, valueAt(t))); seek(t); } }}
        title="double-click adds a keyframe — drag one to retime it, Alt+click removes it">
        <i className="me-kf-head" style={{ left: `calc(8px + ${x} * (100% - 16px))` }} />
        {keys.map((k) => <i key={k.t} className={`me-kf-key${here === k ? ' on' : ''}${hot === k.t ? ' hot' : ''}`} style={{ left: `calc(8px + ${k.t} * (100% - 16px))` }} />)}
      </div>
      <span className="me-kf-ctl">
        <input type="range" min={0} max={max * scale} step={1} value={shown} title={tip}
          onPointerDown={() => { armed.current = true; }} onKeyDown={(e) => { if (!e.repeat) armed.current = true; }}
          onChange={(e) => { if (armed.current) { checkpoint(); armed.current = false; } seek(x); set(setValue(raw, x, Number(e.target.value) / scale, false)); }} />
        <span className="me-kf-v">{shown}{unit}</span>
        <button className={here ? 'on' : ''} onClick={() => { checkpoint(); set(here ? removeKey(raw, here.t) : setKey(raw, x, v)); seek(x); }}
          title={here ? 'remove this keyframe' : 'add a keyframe at the playhead'}><L.Diamond /></button>
        <EasePicker value={here?.e ?? 'easeInOut'} disabled={!here} title="easing from this keyframe to the next"
          onChange={(v) => { if (!here) return; checkpoint(); set(setKey(raw, here.t, here.v, v as Easing)); }} />
        <button disabled={raw === undefined} onClick={() => { checkpoint(); set(undefined); }} title={`reset — no keyframes, ${reset}`}><L.RotateCcw /></button>
      </span>
    </div>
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
        title={!ready?.faceVenv ? 'needs .venv-face (setup at the top of analyze/faces.py)' : !ready?.face ? 'needs the face model face_landmarker.task (its download command: Settings → Machine → Python & models)'
          : needs ? 'track the faces of the pictures not analysed yet (cached per picture: a picture used in other morphs is done once)' : 'track both faces again (Shift+click: same)'}>
        <L.ScanFace /> {needs ? 'analyse' : 're-analyse'}
      </button>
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

/** a layer's matte of one picture, small (white = the layer); an empty slot where that picture has none */
const MatteThumb: React.FC<{ P: MorphPair; Ly: RigLayer; side: Side; onClick: () => void; onMenu: (e: React.MouseEvent) => void }> = ({ P, Ly, side, onClick, onMenu }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const has = !!hasMatte(P, Ly, side), ver = maskVersion(P, Ly, side);
  const { w, h } = P.pics[side], k = Math.min(44 / w, 30 / h), tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
  useEffect(() => {
    const g = ref.current?.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, tw * 2, th * 2);
    const m = matteCanvas(P, Ly, side, tw * 2, th * 2);
    if (m) g.drawImage(m, 0, 0);
  }, [P, Ly.id, side, has, ver, tw, th]);
  return (
    <button className={`me-thumb${has ? '' : ' none'}`} onClick={onClick} onContextMenu={onMenu}
      title={has ? `matte of ${Ly.name} · ${AB(side)} — right-click: copy / paste / delete` : `no matte in ${AB(side)} — right-click to paste one`}>
      <canvas ref={ref} width={tw * 2} height={th * 2} style={{ width: tw, height: th }} />
      <i>{AB(side)}</i>
    </button>
  );
};

/** the active layer's matte: refine, carry A ↔ B, mesh from it, hidden parts */
const MatteBar: React.FC<{
  P: MorphPair; Ly: RigLayer; masked: boolean; busy: string; seg: boolean; both: Side[];
  /** the pictures whose clips have a green screen key, whether this layer takes it, and the switch */
  keyedSides: Side[]; keyed: boolean; setNoKey: (off: boolean) => void;
  refine: (s: Side) => void; setRefine: (p: Partial<RigLayer['refine']>) => void; carry: (from: Side) => void; meshFromMatte: () => void;
  hiddenFind: () => void; hiddenFill: () => void; hiddenInpaint: () => void;
}> = ({ P, Ly, masked, busy, seg, both, keyedSides, keyed, setNoKey, refine, setRefine, carry, meshFromMatte, hiddenFind, hiddenFill, hiddenInpaint }) => {
  const r = Ly.refine;
  const noSeg = 'needs .venv-seg (setup at the top of analyze/segworker.py)';
  return (
    <>
      <span className="dim" title="the active layer's matte: the alpha you paint (Keep / Drop); a refine rewrites it, and you can paint on after"><L.VenetianMask /> matte</span>
      <select value={r.method} onChange={(e) => setRefine({ method: e.target.value as RefineMethod })} title={METHODS.find((m) => m[0] === r.method)?.[2]}>
        {METHODS.map(([m, l, t]) => <option key={m} value={m} title={t}>{l}</option>)}
      </select>
      <label className="fe-radius" title="edge band (px): how far either side of the edge the matting decides (wider for hair)">edge <input type="range" min={0} max={40} value={r.edge} onChange={(e) => setRefine({ edge: Number(e.target.value) })} /> {r.edge}</label>
      {both.map((s) => (
        <button key={s} disabled={!!busy || !seg || !Ly.mask.includes(srcOf(P, s))} onClick={() => refine(s)}
          title={!seg ? noSeg : `refine ${AB(s)}'s mask: the result replaces it (also what you touched up by hand; ⌘Z takes it back)`}><L.WandSparkles /> {AB(s)}</button>
      ))}
      {both.length > 1 ? (
        <>
          <button disabled={!!busy || !masked} onClick={() => carry(0)} title="carry A's matte into B through the current warp (mesh + flow) as B's mask (replacing it), then refine it there"><L.ArrowRightLeft /> A→B</button>
          <button disabled={!!busy || !masked} onClick={() => carry(1)} title="carry B's matte into A"><L.ArrowRightLeft /> B→A</button>
        </>
      ) : null}
      {masked && both.length > 1 && both.some((s) => !Ly.mask.includes(srcOf(P, s))) ? (
        <span className="warn" title="a matted layer is see-through where a picture has no matte: carry the matte over (A→B / B→A) or paint keep there">
          ⚠ no matte in {both.filter((s) => !Ly.mask.includes(srcOf(P, s))).map(AB).join(' + ')}
        </span>
      ) : null}
      {keyedSides.length ? (
        <label title={`the green screen key of the clip${keyedSides.length > 1 ? 's' : ''} (${keyedSides.map(AB).join(' + ')}; set in the clip's inspector) is part of this layer's matte. Off: this layer ignores it — e.g. one with a pasted background of its own`}>
          <input type="checkbox" checked={!Ly.noKey} onChange={(e) => setNoKey(!e.target.checked)} /> green screen {keyedSides.map(AB).join(' + ')}
        </label>
      ) : null}
      <button disabled={!masked && !keyed} onClick={meshFromMatte} title="this layer's mesh from its matte: points just outside it (its outline when it's one blob) + a few inside, placed in the picture where the matte is biggest; the other picture gets suggested spots, snapped onto its matte's edge. Replaces the points it made before"><L.Hexagon /> mesh from matte</button>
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
  /** the Hole tool: the loop of the active layer being drawn (index, -1 = none) + naming it by one of its points */
  openHole: number; setHoleAt: (h: { layer: string; id: number } | null) => void; hoverHole: number;
  /** a point is held with the button down (the preview pane shows it zoomed) */
  setHeld: (h: Held | null) => void;
  /** the pointer is here, about to draw (what Alt zooms on) */
  setAim: (h: Held | null) => void;
  /** Alt is held: nothing snaps */
  alt: boolean;
  /** takes a wheel event that scrubs the morph's time (true) */
  scrub: (e: React.WheelEvent) => boolean;
  /** z-index: the current level, the pictures an edit made in side s goes to */
  curZ: number; setCurZ: (z: number) => void; zSides: (s: Side) => Side[]; setLastSide: (s: Side) => void;
  texPaint: 0 | 1 | 2; texTarget: TexTarget; brush: Brush; setBrush: (b: Brush) => void; clone: Clone; cloneAt: { x: number; y: number } | null; setCloneAt: (p: { x: number; y: number } | null) => void; hoverSide: React.MutableRefObject<Side>;
  setMsg: (m: string, ms?: number) => void; copyPix: (s: Side) => void; pastePix: (s: Side) => void;
  ghost: Ghost | null; setGhost: (g: Ghost | null) => void;
  /** the tracked faces (faces on and analysed), per side */
  faces: [FaceInfo | null, FaceInfo | null];
  /** refine side s now */
  refine: (s: Side) => void; busy: string;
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
  const { scrub, curZ, setCurZ, zSides, setLastSide, setHeld, setAim, alt, hoverHole, openHole, setHoleAt, P, Ly, tool, seamKind, sel, setSel, show, paneView, hidden, checkpoint, ver, hoverTri, setHoverTri, texPaint, texTarget, brush, setBrush, clone, cloneAt, setCloneAt, hoverSide, setMsg, ghost, setGhost, faces, side, name, view, onView, initView } = props;
  const D = P.D, pic = P.pics[side], file = pic.src, oside = other(side), ofile = srcOf(P, oside);
  const R = rigOf(D);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** the seam being drawn here */
  const [seamDrag, setSeamDrag] = useState<SeamDrawn | null>(null);
  /** the one point being dragged here */
  const [dragId, setDragId] = useState<number | null>(null);
  /** where the pointer last was (without a button), for Alt to take effect without moving it */
  const pointer = useRef<{ px: number; py: number } | null>(null);
  const [tip, setTip] = useState<{ id: number; px: number; py: number } | null>(null);
  const tmp = useRef<HTMLCanvasElement | null>(null);
  const holeBuf = useRef<HTMLCanvasElement | null>(null);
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
    const solo = paneView === 'solo', zView = show.z;
    if (solo) { g.fillStyle = checkerOf(g)!; g.save(); g.scale(lw, lw); g.fillRect(0, 0, pic.w * view.s, pic.h * view.s); g.restore(); }
    if (paneView === 'picture') {
      // the picture as it is; outside the active layer's matte dimmed (what the matte keeps, seen in place)
      const im = imageFor(file);
      if (im) g.drawImage(im, 0, 0, pic.w, pic.h);
      const vis = layerTex(P, Ly, side, pixSource(P, Ly, side))?.vis;
      if (vis) g.drawImage(dimOutside(vis, pic.w, pic.h), 0, 0, pic.w, pic.h);
    }
    // the layers, back → front in this picture (by z-index level, then layer order), each cut to its matte, else its
    // outline (none: the whole frame)
    const order = paneView === 'picture' ? [] : [...R.layers].sort((a, b) => depthOf(D, a, file) - depthOf(D, b, file) || R.layers.indexOf(a) - R.layers.indexOf(b));
    const items = order.filter((Lx) => (solo ? Lx === Ly : !hidden.has(Lx.id) && layerDraws(P, Lx))).flatMap((Lx, rank) => {
      const z = mesh(Lx).fz[side], levels = [...new Set(Array.from(z))];
      return (levels.length ? levels : [0]).map((level) => ({ Lx, rank, level, split: levels.length > 1 }));
    });
    for (const { Lx, level, split } of items.sort((a, b) => a.level - b.level || a.rank - b.rank)) {
      const src = layerTex(P, Lx, side, pixSource(P, Lx, side));
      if (!src) continue;
      const M = mesh(Lx), Q = posOf(M);
      const whole = solo || src.masked || !outlined(P, Lx);
      if (!whole && !M.tris.length && !M.holeTris.length) continue;
      // composited: as the morph starts (A) / ends (B); solo: the layer's shape, its holes cut right through
      const alpha = solo ? 1 : opacityAt(P, Lx.op, side);
      if (alpha <= 0) continue;
      const T = g.getTransform(), k = side === 0 ? 1 : 1 / fitBA(P).a;
      const cuts = holeCuts(P, Lx, M, side, (i) => { const q = T.transformPoint(new DOMPoint(Q[i * 2], Q[i * 2 + 1])); return [q.x, q.y]; }, view.s * dpr * k, solo);
      // with holes (or washed with its level's colour): on a canvas of its own, then laid over the rest
      let t = g;
      if (cuts.length || zView) {
        const buf = (holeBuf.current ??= document.createElement('canvas'));
        buf.width = c.width; buf.height = c.height;
        t = buf.getContext('2d')!;
        t.setTransform(T);
      }
      t.save();
      if (t === g) t.globalAlpha = alpha;
      if (!whole || split) {
        t.beginPath();
        trisPath(t, Q, M.all, split ? (k) => M.fz[side][k] === level : undefined);
        t.clip();
      }
      t.drawImage(src.src, 0, 0, pic.w, pic.h);
      t.restore();
      if (t !== g) {
        cutHoles(t, cuts);
        if (zView) { t.globalCompositeOperation = 'source-atop'; t.fillStyle = zColor(level, zWash(level)); t.setTransform(1, 0, 0, 1, 0, 0); t.fillRect(0, 0, t.canvas.width, t.canvas.height); t.globalCompositeOperation = 'source-over'; }
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalAlpha = alpha;
        g.drawImage(t.canvas, 0, 0);
        g.restore();
      }
    }
    // the active layer's mask (green: its matte · blue: hidden)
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
    const spot = (p: RigPt): Spot | null => { const q = p.at[file]; return q ? { x: q[0], y: q[1], placed: q[2] === 1 } : null; };
    drawOverlays(g, { P, Ly, M, Q: posOf(M), levels: M.fz[side], s: view.s, show, look: meshLook(show, tool), tool, sel, hidden, hoverTri, hoverHole, openHole, spot });
    const r = 2.8 / view.s; // constant on screen
    if (ghost) {
      const mine = ghost.side === side;
      // the edges it would join: an outline / hole's
      const ends = (ghost.link ?? []).flatMap((id) => { const p = R.pts.find((q) => q.id === id), q = p && spot(p); return q ? [q] : []; });
      drawPlacing(g, view.s, mine ? ghost.x : ghost.ox, mine ? ghost.y : ghost.oy, !mine, ends, ghost.col);
    }
    if (seamDrag) drawSeamDrawn(g, seamDrag, pic, side, lw);
    // the Seam tool about to start: what a drag from here would snap to / split
    else if (tool === 'seam' && hover && !alt) { const q = scr(hover.x, hover.y), end = seamEnd(q.x, q.y, true); drawSnap(g, end, side, lw); if (!end.split) drawEdgeSnap(g, pic, ...end.at[side], lw); }
    // a point about to be placed / being dragged that sits on the picture's edge
    if (ghost) drawEdgeSnap(g, pic, ...((ghost.side === side ? [ghost.x, ghost.y] : [ghost.ox, ghost.oy]) as Spot2), lw);
    const moving = dragId === null ? undefined : R.pts.find((p) => p.id === dragId)?.at[file];
    if (moving) drawEdgeSnap(g, pic, moving[0], moving[1], lw);
    // (no brush ring while the clone stamp picks its source: the target cursor shows the spot)
    if (hover && PAINT.includes(tool) && !(tool === 'clone' && alt)) {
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
  /** a spot within 8 screen px of the picture's edge goes onto it (onto both near a corner) */
  const toEdge = (p: { x: number; y: number }) => {
    const t = 8 / view!.s, { w, h } = pic;
    if (p.x < -t || p.y < -t || p.x > w + t || p.y > h + t) return p;
    const on = (v: number, max: number) => (Math.abs(v) < t ? 0 : Math.abs(v - max) < t ? max : v);
    return { x: on(p.x, w), y: on(p.y, h) };
  };
  /** the piece of a seam closest to a screen spot (within 8 px), and the spot projected onto it; `skip` leaves seams out */
  const seamNear = (px: number, py: number, skip?: (a: number, b: number) => boolean) => {
    const M = mesh(), Q = posOf(M), s = toSrc(px, py);
    let best: { a: number; b: number; x: number; y: number } | null = null, bd = 8 / view!.s;
    for (const [n, [i, j]] of M.seams.entries()) {
      const [a, b] = M.seamIds[n];
      if (skip?.(a, b)) continue;
      const ax = Q[i * 2], ay = Q[i * 2 + 1], vx = Q[j * 2] - ax, vy = Q[j * 2 + 1] - ay;
      const t = Math.max(0, Math.min(1, ((s.x - ax) * vx + (s.y - ay) * vy) / (vx * vx + vy * vy || 1)));
      const x = ax + vx * t, y = ay + vy * t, d = Math.hypot(x - s.x, y - s.y);
      if (d < bd) { bd = d; best = { a, b, x, y }; }
    }
    return best;
  };
  /** a seam end at a screen spot (`from`: the seam's other end). With `snap`: onto a point, else a seam, else the
   * picture's edge */
  const seamEnd = (px: number, py: number, snap: boolean, from?: SeamEnd): SeamEnd => {
    const both = (here: Spot2, there: Spot2): [Spot2, Spot2] => (side === 0 ? [here, there] : [there, here]);
    if (snap) {
      const id = pick(px, py), p = id !== from?.id ? R.pts.find((q) => q.id === id) : undefined;
      if (p) { const q = p.at[file], o = p.at[ofile] ?? q; return { id, at: both([q[0], q[1]], [o[0], o[1]]) }; }
      // not a seam that already ends at the other end, or the one that end splits
      const hit = seamNear(px, py, (a, b) => a === from?.id || b === from?.id || (a === from?.split?.a && b === from?.split?.b));
      if (hit) {
        const M = mesh(), Q = posOf(M), O = side === 0 ? M.posB : M.posA;
        const [i, j] = [M.ids.indexOf(hit.a), M.ids.indexOf(hit.b)];
        const spot = (Z: Float32Array, k: number): Spot2 => [Z[k * 2], Z[k * 2 + 1]];
        const a = spot(Q, i), b = spot(Q, j), c = spot(O, i), d = spot(O, j);
        // (right at one of its ends there is nothing to split)
        if (Math.min(Math.hypot(hit.x - a[0], hit.y - a[1]), Math.hypot(hit.x - b[0], hit.y - b[1])) * view!.s > 6) {
          const vx = b[0] - a[0], vy = b[1] - a[1], t = ((hit.x - a[0]) * vx + (hit.y - a[1]) * vy) / (vx * vx + vy * vy || 1);
          const ends = side === 0 ? [[a, b], [c, d]] : [[c, d], [a, b]];
          return { at: both([hit.x, hit.y], [c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t]), split: { a: hit.a, b: hit.b, ends: ends as [[Spot2, Spot2], [Spot2, Spot2]] } };
        }
      }
    }
    const s = snap ? toEdge(toSrc(px, py)) : toSrc(px, py);
    return { at: both([s.x, s.y], suggestSpot(P, Ly, side, s.x, s.y)) };
  };
  /** the point at a seam end, made when it has none: a seam it lands on is split there (both halves keep its kind) */
  const seamPoint = (e: SeamEnd): number => {
    if (e.id !== undefined) return e.id;
    const id = addRigPt(P, Ly, side, ...e.at[side]);
    if (e.split) {
      const { a, b } = e.split, kind = lineOf(Ly, a, b);
      if (file !== ofile) moveRigPt(P, id, oside, e.at[oside], false); // on the seam there too
      toggleRigSeam(D, Ly, a, b, false);
      for (const [x, y] of [[a, id], [id, b]]) { toggleRigSeam(D, Ly, x, y, true); if (kind) setLine(D, Ly, x, y, kind); }
    }
    return id;
  };
  const triUnder = (x: number, y: number) => { const M = mesh(); const h = triAtPoint(M, posOf(M), x, y, M.all, M.fz[side]); return h ? triKey(M, h.k) : ''; };
  /** what the texture tool would change here: a triangle (the front one), or the closest mesh edge / point (within 10
   * screen px) */
  const texUnder = (x: number, y: number) => {
    if (texTarget === 'face') return triUnder(x, y);
    const M = mesh(), Q = posOf(M), T = M.all, lim = 10 / (view?.s ?? 1);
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
  const loopSlot = (o: number[], x: number, y: number) => {
    const at = (id: number) => R.pts.find((p) => p.id === id)?.at[file];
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
  const outlineSlot = (x: number, y: number) => loopSlot(Ly.outline, x, y);
  /** where a Hole tool spot goes: into the hole being drawn (its closest edge), else the closed hole whose edge it is
   * on, else a new one (h = -1) */
  const holeSlot = (x: number, y: number) => {
    if (openHole >= 0) return { h: openHole, ...loopSlot(Ly.holes[openHole].pts, x, y) };
    let best = { h: -1, at: 0, a: -1, b: -1, px: x, py: y, d: Infinity };
    Ly.holes.forEach((o, h) => { const s = loopSlot(o.pts, x, y); if (s.d * view!.s < 8 && s.d < best.d) best = { h, ...s }; });
    return best;
  };
  /** point id into hole h at index `at` (h = -1: it starts a new hole, which stays open) */
  const intoHole = (h: number, at: number, id: number) => {
    setHoles(D, Ly, h < 0 ? [...Ly.holes, { pts: [id], op: {}, feather: {} }] : Ly.holes.map((o, k) => (k === h ? { ...o, pts: [...o.pts.slice(0, at), id, ...o.pts.slice(at)] } : o)));
    if (h < 0) setHoleAt({ layer: Ly.id, id });
  };
  const listen = (mv: (ev: MouseEvent) => void, up?: (ev: MouseEvent) => void) => {
    const u = (ev: MouseEvent) => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', u); up?.(ev); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', u);
  };
  const onWheel = (e: React.WheelEvent) => { if (scrub(e) || !view) return; const { px, py } = local(e); onView(wheelOp(e, px - size.w / 2, py - size.h / 2), e.altKey); };
  /** hold point `id` (zoomed in the preview pane) until the button comes up */
  const hold = (id: number | null, more?: Partial<Held>) => {
    setHeld({ side, id, x: 0, y: 0, ...more });
    const end = () => { setHeld(null); window.removeEventListener('mouseup', end); window.removeEventListener('blur', end); };
    window.addEventListener('mouseup', end); window.addEventListener('blur', end);
  };
  /** move the one point being dragged here to (x, y): onto the picture's edge when near it, unless `free` */
  const movePoint = (id: number, x: number, y: number, free: boolean) => {
    const q = free ? { x, y } : toEdge({ x, y });
    setDragId(id);
    moveRigPt(P, id, side, [q.x, q.y]);
  };
  /** drag point `id` (from where it is now); the other picture's suggestion follows along. With `tap` (Alt on a point),
   * it only starts moving after a few px, and letting go before that calls it */
  const dragPoint = (id: number, x0: number, y0: number, s0: { x: number; y: number }, first: () => void, tap?: () => void) => {
    let moved = false;
    hold(id);
    listen((ev) => {
      const q = local(ev), s1 = toSrc(q.px, q.py);
      if (!moved) { if (tap && Math.hypot(s1.x - s0.x, s1.y - s0.y) * view!.s < 3) return; moved = true; first(); }
      movePoint(id, x0 + (s1.x - s0.x) * DRAG, y0 + (s1.y - s0.y) * DRAG, ev.altKey); resuggest(P, [id], side);
    }, () => { setDragId(null); if (moved) followChildren(P, Ly, side); else tap?.(); });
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
    setAim(null);
    setTip(null);

    if (tool === 'select') {
      const hit = pick(px, py);
      if (hit >= 0) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) { const n = new Set(sel); if (n.has(hit)) n.delete(hit); else n.add(hit); setSel(n); return; }
        const cur = sel.has(hit) ? sel : new Set([hit]);
        if (!sel.has(hit)) setSel(cur);
        const start = new Map(pts().filter((p) => cur.has(p.id)).map((p) => [p.id, [p.x, p.y]] as const));
        let moved = false;
        hold(hit);
        listen((ev) => {
          const q = local(ev), s1 = toSrc(q.px, q.py);
          if (!moved) { moved = true; checkpoint(); }
          for (const [id, [ox, oy]] of start) {
            const x = ox + (s1.x - s0.x) * DRAG, y = oy + (s1.y - s0.y) * DRAG;
            if (start.size === 1) movePoint(id, x, y, ev.altKey);
            else moveRigPt(P, id, side, [x, y]); // a group keeps its shape
          }
          resuggest(P, [...start.keys()], side);
        }, () => { setDragId(null); if (moved) followChildren(P, Ly, side); });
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

    if (tool === 'hole') {
      const hit = pick(px, py);
      if (hit < 0) {
        checkpoint();
        // onto the edge when the press is right on one (then drag it out)
        const slot = holeSlot(s0.x, s0.y);
        const p0 = e.altKey ? s0 : toEdge(slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s0);
        const id = addRigPt(P, Ly, side, p0.x, p0.y);
        intoHole(slot.h, slot.at, id);
        setSel(new Set([id]));
        dragPoint(id, p0.x, p0.y, s0, () => {});
        return;
      }
      const hj = Ly.holes.findIndex((h) => h.pts.includes(hit));
      const p0 = pts().find((p) => p.id === hit)!;
      const closes = hj >= 0 && hj === openHole && Ly.holes[hj].pts[0] === hit && Ly.holes[hj].pts.length >= 3;
      const close = () => { setHoleAt(null); setMsg('hole closed'); };
      if (e.altKey) {
        dragPoint(hit, p0.x, p0.y, s0, () => checkpoint(), () => {
          if (hj < 0) return;
          if (closes) { close(); return; }
          checkpoint();
          const rest = Ly.holes[hj].pts.filter((i) => i !== hit);
          setHoles(D, Ly, Ly.holes.map((o, k) => (k === hj ? { ...o, pts: rest } : o)));
          if (hj === openHole) setHoleAt(rest.length ? { layer: Ly.id, id: rest[0] } : null);
        });
        return;
      }
      let joined = false;
      if (hj < 0) {
        // an existing point joins a hole
        checkpoint();
        joined = true;
        const slot = holeSlot(p0.x, p0.y);
        intoHole(slot.h, slot.at, hit);
      } else if (closes) close();
      else if (openHole < 0 && Ly.holes[hj].pts.length < 3) setHoleAt({ layer: Ly.id, id: hit }); // an unfinished one: go on with it
      setSel(new Set([hit]));
      dragPoint(hit, p0.x, p0.y, s0, () => { if (!joined) checkpoint(); });
      return;
    }

    if (tool === 'add' || tool === 'outline') {
      const hit = pick(px, py);
      if (tool === 'outline' && hit >= 0) {
        const o = Ly.outline;
        const p0 = pts().find((p) => p.id === hit)!;
        if (e.altKey) {
          dragPoint(hit, p0.x, p0.y, s0, () => checkpoint(), () => { if (o.includes(hit)) { checkpoint(); setOutline(D, Ly, o.filter((i) => i !== hit)); } });
          return;
        }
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
      const p0 = e.altKey ? s0 : toEdge(slot && slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s0);
      const id = addRigPt(P, Ly, side, p0.x, p0.y);
      if (slot) { const o = Ly.outline; setOutline(D, Ly, [...o.slice(0, slot.at), id, ...o.slice(slot.at)]); }
      setSel(new Set([id]));
      dragPoint(id, p0.x, p0.y, s0, () => {});
      return;
    }

    if (tool === 'seam') {
      // pressed on a seam (not on a point): a click there changes / removes it, a drag starts from a new point on it
      const onSeam = pick(px, py) < 0 ? seamNear(px, py) : null;
      const from = seamEnd(px, py, !e.altKey), col = seamCol(seamKind);
      const dragged = (q: { px: number; py: number }) => Math.hypot(q.px - px, q.py - py) >= 4;
      const show = (to: SeamEnd) => {
        const seam = { from, to, col }, [x, y] = to.at[side];
        setSeamDrag(seam);
        setHeld({ side, id: to.id ?? null, x, y, other: to.at[oside], seam });
      };
      hold(null);
      show(from);
      let last = { px, py }, free = e.altKey;
      const follow = () => { setHover(toSrc(last.px, last.py)); show(dragged(last) ? seamEnd(last.px, last.py, !free, from) : from); };
      // Alt pressed / let go mid-drag takes effect at once
      const key = (ev: KeyboardEvent) => { if (ev.key === 'Alt') { free = ev.type === 'keydown'; follow(); } };
      window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
      listen((ev) => { last = local(ev); free = ev.altKey; follow(); }, (ev) => {
        window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true);
        setSeamDrag(null);
        const q = local(ev);
        if (!dragged(q)) {
          if (onSeam) {
            const { a, b } = onSeam, was = lineOf(Ly, a, b) ?? 'plain';
            checkpoint();
            // Alt / the same kind again: removed; else it takes the chosen kind
            if (e.altKey || was === seamKind) toggleRigSeam(D, Ly, a, b, false);
            else setLine(D, Ly, a, b, seamKind === 'plain' ? null : seamKind);
          } else if (pick(px, py) < 0) { checkpoint(); seamPoint(from); } // a lone point, like the Point tool
          return;
        }
        const to = seamEnd(q.px, q.py, !ev.altKey, from);
        checkpoint();
        const a = seamPoint(from), b = seamPoint(to);
        toggleRigSeam(D, Ly, a, b, true);
        if (seamKind !== 'plain') setLine(D, Ly, a, b, seamKind);
        setSel(new Set()); // so either end can be moved on its own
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

    if (tool === 'z') {
      // Shift: take the level under the pointer · Alt: back to 0
      if (e.shiftKey) { const v = surfaceZ(P, Ly, side, s0.x, s0.y); setCurZ(v); setMsg(`current z-index ${zName(v)}`); return; }
      const z = e.altKey ? 0 : curZ, sides = zSides(side);
      const done = new Set<string>();
      let first = true;
      const paint = (x: number, y: number) => {
        const M = mesh(), h = triAtPoint(M, posOf(M), x, y, M.all, M.fz[side]);
        if (!h || done.has(triKey(M, h.k))) return;
        done.add(triKey(M, h.k));
        if (sides.every((s) => M.fz[s][h.k] === z)) return;
        if (first) { checkpoint(); first = false; }
        paintFaces(P, Ly, [h.k], sides, () => z);
      };
      paint(s0.x, s0.y);
      listen((ev) => { const q = local(ev), s1 = toSrc(q.px, q.py); paint(s1.x, s1.y); setHoverTri(triUnder(s1.x, s1.y)); });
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
      // Shift / Alt: keep ↔ drop · Shift on hidden: erase it
      const swap = e.shiftKey || e.altKey;
      const kind: MaskPaint = tool === 'keep' ? (swap ? 'drop' : 'keep') : tool === 'drop' ? (swap ? 'keep' : 'drop') : e.shiftKey ? 'unhide' : 'hide';
      // drop on a layer without a matte: it starts from the layer's shape, in both pictures
      const start = kind === 'drop' && layerMasked(P, Ly) === false;
      if (!start && !maskCanvas(P, Ly, side) && Ly.mask.includes(srcOf(P, side))) { setMsg('mask still loading…'); return; }
      checkpoint((start ? [0, 1] as Side[] : [side]).map((s) => ({ layer: Ly.id, side: s, kind: 'mask' as const })));
      if (start && !startAlpha(P, Ly)) { setMsg('mask still loading…'); return; }
      const mc = maskCanvas(P, Ly, side, true);
      if (!mc) { setMsg('mask still loading…'); return; }
      const g = mc.getContext('2d')!;
      let lx = s0.x, ly = s0.y;
      maskDab(g, kind, lx, ly, brush.r, brush.hard);
      maskChanged(P, Ly, side);
      const stepLen = Math.max(0.5, brush.r * 0.25);
      listen((ev) => {
        const q = local(ev), s1 = toSrc(q.px, q.py), d = Math.hypot(s1.x - lx, s1.y - ly);
        setHover(s1);
        if (d < stepLen) return;
        const n = Math.floor(d / stepLen);
        for (let i = 1; i <= n; i++) maskDab(g, kind, lx + ((s1.x - lx) * i) / n, ly + ((s1.y - ly) * i) / n, brush.r, brush.hard);
        lx = s1.x; ly = s1.y;
        maskChanged(P, Ly, side);
      });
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
    hoverSide.current = side;
    if (e.buttons) return;
    pointer.current = { px, py };
    hovering(px, py, e.altKey);
  };
  /** the pointer at a screen spot, no button down */
  const hovering = (px: number, py: number, free: boolean) => {
    if (!view) return;
    const s = toSrc(px, py);
    if (tool === 'clone' && clone.src) setCloneAt(clone.off ? { x: s.x + clone.off.dx, y: s.y + clone.off.dy } : null);
    /** what Alt zooms on: the point under the pointer, else the spot a click would draw at */
    const aimAt = (id: number, q: { x: number; y: number }) => setAim({ side, id: id >= 0 ? id : null, x: q.x, y: q.y });
    if (tool === 'seam') aimAt(-1, s); // (zoomed = Alt = not snapping)
    if (tool === 'select' || tool === 'add' || tool === 'outline' || tool === 'hole') {
      const id = pick(px, py);
      setTip(id >= 0 ? { id, px, py } : null);
      if (tool !== 'select' && id >= 0) aimAt(id, s);
      // add-point preview: here, and where the other picture would get it
      if (tool !== 'select' && id < 0) {
        const hs = tool === 'hole' ? holeSlot(s.x, s.y) : null;
        const slot = hs ?? (tool === 'outline' ? outlineSlot(s.x, s.y) : null);
        const loop = hs ? Ly.holes[hs.h]?.pts ?? [] : Ly.outline;
        const q = free ? s : toEdge(slot && slot.d * view.s < 8 ? { x: slot.px, y: slot.py } : s);
        const [ox, oy] = suggestSpot(P, Ly, side, q.x, q.y);
        const link = !slot ? undefined : slot.a >= 0 ? [loop[slot.a], loop[slot.b]] : loop.slice(-1);
        setGhost({ side, x: q.x, y: q.y, ox, oy, link, ...(hs ? { col: HOLE_COL } : {}) });
        aimAt(-1, q);
      } else setGhost(null);
    } else setTip(null);
    if (tool === 'tex' || tool === 'z' || show.mesh) setHoverTri(tool === 'tex' ? texUnder(s.x, s.y) : tool === 'z' ? triUnder(s.x, s.y) : '');
    setHover(s);
  };
  useEffect(() => { if (pointer.current && (tool === 'add' || tool === 'outline' || tool === 'hole')) hovering(pointer.current.px, pointer.current.py, alt); }, [alt]);
  const tipPt = tip ? R.pts.find((p) => p.id === tip.id) : null;
  const own = Ly.pix.includes(file);
  const cursor = tool === 'clone' && alt ? TARGET_CURSOR : tool === 'select' ? 'default' : tool === 'add' || tool === 'outline' || tool === 'hole' ? 'copy' : PAINT.includes(tool) ? 'none' : 'crosshair';
  return (
    <div className="fe-pane" onMouseEnter={() => { hoverSide.current = side; setLastSide(side); }}>
      <div className="fe-pane-h me-pane-h">
        <span title={name}>{name.split(' · ')[0]}</span>
        <span className="grow" />
        <span className="dim">{Ly.name}{own ? ' · own pixels' : ''}{Ly.mask.includes(file) ? ' · mask' : ''}</span>
        {Ly.mask.includes(file) ? (
          <>
            <button onClick={() => props.refine(side)} disabled={!!props.busy} title="refine this picture's mask (the result replaces it; ⌘Z takes it back)"><L.WandSparkles /></button>
            <button onClick={() => { if (confirm(`Clear ${Ly.name}'s mask (and matte) in this picture?`)) { checkpoint({ layer: Ly.id, side, kind: 'mask' }); dropMask(P, Ly, side); } }} title="clear this picture's mask"><L.CircleMinus /></button>
          </>
        ) : null}
        <button onClick={() => props.copyPix(side)} title="copy this layer's pixels of this picture (⌘C over the picture)"><L.Copy /></button>
        <button onClick={() => props.pastePix(side)} title="paste a picture as this layer's pixels (⌘V over the picture); scaled to the picture size"><L.ClipboardPaste /></button>
        <button onClick={() => { checkpoint({ layer: Ly.id, side }); dropPix(P, Ly, side); }} disabled={!own} title="drop this layer's own pixels here (back to the picture)"><L.RotateCcw /></button>
      </div>
      <div className="fe-canvas" ref={wrap} data-ver={ver}>
        <canvas ref={cv} style={{ width: size.w, height: size.h, cursor }}
          onMouseDown={onDown} onMouseMove={onMove} onMouseLeave={(e) => { pointer.current = null; setHover(null); setTip(null); setHoverTri(''); setGhost(null); setAim(null); if (!e.buttons) setCloneAt(null); }} onWheel={onWheel} />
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

/** the live in-between (the morph as rendered, in A's frame) + the same overlays as A / B, where things are now
 * (`overlays` off: none) */
const Preview: React.FC<PaneCtx & { overlays: boolean; x: number; tp: Record<string, unknown>; full: boolean; toggleFull: () => void; view: View | null; onView: ViewFn; initView: (v: View, force?: boolean) => void }> = (props) => {
  const { P, Ly, sel, setSel, hidden, ver, hoverTri, setHoverTri, hoverHole, openHole, tool, x, tp, full, toggleFull, initView, ghost, faces, overlays } = props;
  const show: Show = overlays ? props.show : { ...props.show, points: false, mesh: false, seams: false, mask: false, z: false, guides: false, motion: 'off' };
  /** a canvas per picture for the overlays drawn in its px, then carried into the preview */
  const scratch = useRef<{ cv: HTMLCanvasElement[]; n: number }>({ cv: [], n: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const size = useSize(wrap);
  const space = useSpace();
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const { e, d } = morphAmounts(x, tp);
  const A = P.pics[0];
  const all = () => frame({ x0: 0, y0: 0, x1: A.w, y1: A.h }, size.w, size.h);
  // full screen has a view of its own (null = the whole picture, whatever the screen); the pane's stays as it was
  const [fullView, setFullView] = useState<View | null>(null);
  useEffect(() => { setFullView(null); }, [full]);
  const view = full ? fullView ?? (size.w > 10 ? all() : null) : props.view;
  const onView: ViewFn = full ? (op) => setFullView((v) => op(v ?? all())) : props.onView;
  useEffect(() => { if (!full && !props.view && size.w > 10) initView(all()); }, [size.w, size.h, !!props.view, full]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !view) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = full ? '#000' : '#141414';
    g.fillRect(0, 0, c.width, c.height);
    const M = new DOMMatrix().translate(c.width / 2, c.height / 2).scale(view.s * dpr).translate(-view.cx, -view.cy);
    const MB = M.multiply(fitBA(P)), lw = 1 / view.s;
    drawRigPair(g, P, x, e, d, M, MB, hidden, show.z ? zTint : undefined);
    // the pictures' own overlays carried to this moment: the mask paint of both (cross-faded), motion and face tracking
    // of the nearer one
    const near: Side = e < 0.5 ? 0 : 1;
    if (show.mask) {
      for (const s of [0, 1] as Side[]) {
        const mc = maskCanvas(P, Ly, s), a = s ? e : 1 - e;
        if (!mc || a <= 0) continue;
        g.globalAlpha = a;
        warpOver(g, P, Ly, s, e, maskOverlay(mc, `${ver}`), ver, M, MB);
        g.globalAlpha = 1;
      }
    }
    let motionMax = 0;
    const [kind, style] = show.motion.split('-') as [MotionKind, 'color' | 'arrows'];
    const Fm = show.motion === 'off' ? null : motionField(P, Ly, near, kind);
    const tracked = show.guides ? faces[near] : null;
    if (Fm || tracked) {
      const pic = P.pics[near], S = scratch.current, cv = (S.cv[near] ??= document.createElement('canvas'));
      cv.width = pic.w; cv.height = pic.h;
      const c = cv.getContext('2d')!, own = lw / (near ? fitBA(P).a : 1); // one screen px in that picture's px
      if (Fm) { motionMax = Fm.max; drawMotion(c, Fm, style, pic.w, pic.h, own, { x0: 0, y0: 0, x1: pic.w, y1: pic.h }); }
      if (tracked) drawFaceGuides(c, tracked, own);
      warpOver(g, P, Ly, near, e, cv, ++S.n, M, MB);
    }
    const LM = layerMesh(P, Ly), F = fitBA(P);
    /** a point where it is now (B's spot laid into A's frame); placed: as in the nearer picture */
    const spot = (p: RigPt): Spot | null => {
      const a = p.at[srcOf(P, 0)], b = p.at[srcOf(P, 1)];
      if (!a || !b) return null;
      const q = F.transformPoint(new DOMPoint(b[0], b[1]));
      return { x: a[0] + (q.x - a[0]) * e, y: a[1] + (q.y - a[1]) * e, placed: (near ? b : a)[2] === 1 };
    };
    g.setTransform(M);
    if (overlays || hoverHole >= 0)
      drawOverlays(g, { P, Ly, M: LM, Q: midPos(P, LM, e), levels: levelsAt(LM, e), s: view.s, show, look: overlays ? meshLook(show, tool) : { mesh: false, tints: false, seams: false }, tool, sel, hidden, hoverTri: overlays ? hoverTri : '', hoverHole, openHole, spot });
    if (ghost) {
      // where the new point would be at this moment of the morph
      const at = (ax: number, ay: number, bx: number, by: number): Spot => { const q = F.transformPoint(new DOMPoint(bx, by)); return { x: ax + (q.x - ax) * e, y: ay + (q.y - ay) * e, placed: true }; };
      const q = ghost.side === 0 ? at(ghost.x, ghost.y, ghost.ox, ghost.oy) : at(ghost.ox, ghost.oy, ghost.x, ghost.y);
      const ends = (ghost.link ?? []).flatMap((id) => { const p = rigOf(P.D).pts.find((c) => c.id === id), v = p && spot(p); return v ? [v] : []; });
      drawPlacing(g, view.s, q.x, q.y, ghost.side !== near, ends, ghost.col);
    }
    if (motionMax) { g.setTransform(dpr, 0, 0, dpr, 0, 0); drawLegend(g, 12, size.h - 56, motionMax); }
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
    const LM = layerMesh(P, Ly), h = triAtPoint(LM, midPos(P, LM, e), view.cx + (px - size.w / 2) / view.s, view.cy + (py - size.h / 2) / view.s, LM.all, levelsAt(LM, e));
    setHoverTri(h ? triKey(LM, h.k) : '');
  };
  return (
    <div className="fe-prev" ref={wrap} data-ver={ver}>
      <canvas ref={cv} style={{ width: size.w, height: size.h, cursor: show.points ? 'default' : 'grab' }} onMouseDown={onDown} onMouseMove={onMove}
        onMouseLeave={() => setHoverTri('')} onContextMenu={(ev) => ev.preventDefault()}
        onWheel={(ev) => { if (props.scrub(ev) || !view) return; const { px, py } = local(ev); onView(wheelOp(ev, px - size.w / 2, py - size.h / 2), ev.altKey); }} />
      <span className="fe-frame">
        <button onClick={toggleFull} title={full ? 'leave full screen (F)' : 'full screen (F) — watch the morph on the whole screen'}>{full ? <L.Minimize /> : <L.Maximize />}</button>
      </span>
    </div>
  );
};
