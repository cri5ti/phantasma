// The picture side: a reference picture to mark on. Corners are placed on it (outside it too: a corner beyond the frame, or behind
// something), dragged with a loupe, and the scene solves as they move. Over it: what is marked, where the scene puts it (the gap is what
// does not fit), what is not marked here yet, the lengths, and the blocked objects through the picture's own camera.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { arc, look, shift, slide, withLens } from '../../core/freeCam';
import { bowsOf, bulgeOf, missOf, sameEdge } from '../../core/resolve/bulge';
import { homeOf, shiftsOf, wholeOf } from '../../core/resolve/moved';
import { hitScene } from '../../core/resolve/objects';
import { isOut, unseen } from '../../core/resolve/open';
import { fitOf, gapsOf, posOf } from '../../core/resolve/report';
import { edgesOf, facesOf, linesOf, ownPoints, type FreeCam, type PocScene, type Pt, type Shot, type V3 } from '../../core/resolve/types';
import { uid } from '../../core/project';
import { Blockout } from '../../render/blockout';
import { toast } from '../toast';
import { fitCuboid, whole, type CuboidFit } from '../../core/resolve/cuboid';
import { fineOf, TURNS, turnOf, useHands, type Keys, type Plan, type Spot, type Turn } from '../hands';
import { act, addCuboid, addPlane, choose, imageOf, joinPoints, markNext, marksOf, measured, nameOfItems, moveCam, pc, point, pullLine, remember, reportOf, sceneNow, takes, tells, urlOf, useChosen, useHue, usePc, type Corner, type Item } from './state';
import { backSide, BandBox, clicked, faceOver, litAt, onSight, otherAt, Picked, takeBand, type Aim, type Band } from './pick';
import { Where } from './Where';
import { DrawGhost, drawDown, drawing as pulling, drawMove, drawUp, Gizmo, gizAt, holdObject, pull, type Grab } from './tools';
import { fitFrame, itemsOf, makeView, pointsOf, type View } from './view';

export function useBox(ref: React.RefObject<HTMLElement | null>) {
  const [box, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const go = () => set({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(go);
    ro.observe(el); go();
    return () => ro.disconnect();
  }, [ref]);
  return box;
}
/** a renderer on a canvas of its own inside `host` (a lost context cannot be asked for again from the same canvas) */
export function useBlockout(host: React.RefObject<HTMLElement | null>): Blockout | null {
  const [gpu, set] = useState<Blockout | null>(null);
  useLayoutEffect(() => {
    const cv = document.createElement('canvas');
    cv.className = 'pc-gl';
    host.current!.prepend(cv);
    let g: Blockout | null = null;
    try { g = new Blockout(cv); } catch (e: any) { toast(`The 3D view could not start: ${e?.message ?? e}`); }
    set(g);
    return () => { g?.dispose(); cv.remove(); };
  }, [host]);
  return gpu;
}
export function sizeCanvas(cv: HTMLCanvasElement, w: number, h: number): number {
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  cv.style.width = `${w}px`; cv.style.height = `${h}px`;
  return dpr;
}

/** a camera moved by the pointer, as in the 3D stage: around `p`, along with it, or turned where it stands */
export function turnCam(c: FreeCam, v: View, dx: number, dy: number, how: Turn, k: Keys, p: V3): FreeCam {
  const fine = fineOf(k, how), r = (36 / (c.lens * Math.max(v.f.w, v.f.h))) * fine; // (radians a pixel is, about)
  if (how === 'orbit') return arc(c, p, -dx * 0.005 * fine, dy * 0.005 * fine);
  if (how === 'pan') { const s = v.scale(p); return slide(c, -dx * s, dy * s); }
  return look(c, dx * r, dy * r);
}
/** …and brought nearer to what is at a pixel, `far` metres away: `k` times as large then */
export function nearCam(c: FreeCam, v: View, k: number, x: number, y: number, far: number): FreeCam {
  const r = v.ray(x, y)!, m = far * (1 - 1 / k);
  return shift(c, [r.d[0] * m, r.d[1] * m, r.d[2] * m]);
}

const LOUPE = 132, NEARBY = 10;
/** how near the picture can be looked at: screen pixels to one of its own */
const NEAREST = 64;

/** the picture around the pointer, larger: a corner is placed on the pixel, not near it. `px`: screen pixels to one of the
 *  picture's: zoomed in far, it enlarges less, or it would show a pixel or two */
const Loupe: React.FC<{ src: string; v: View; at: Pt; W: number; H: number; px: number }> = ({ src, v, at, W, H, px }) => {
  const z = Math.max(1, Math.min(4, 32 / px)), x = at[0] - v.f.x, y = at[1] - v.f.y;
  const left = at[0] + 24 + LOUPE > W ? at[0] - 24 - LOUPE : at[0] + 24, top = at[1] - 24 - LOUPE < 0 ? Math.min(H - LOUPE, at[1] + 24) : at[1] - 24 - LOUPE;
  return <div className="pc-loupe" style={{ left, top, width: LOUPE, height: LOUPE, backgroundImage: `url("${urlOf(src)}")`, backgroundSize: `${v.f.w * z}px ${v.f.h * z}px`, backgroundPosition: `${LOUPE / 2 - x * z}px ${LOUPE / 2 - y * z}px` }}><i /><b /></div>;
};

/** the place on a drawn line nearest to a pixel */
function onLine(q: Pt[], x: number, y: number): Pt {
  let best = q[0], bd = Infinity;
  for (let i = 1; i < q.length; i++) {
    const [a, b] = [q[i - 1], q[i]], ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1))), p: Pt = [a[0] + t * ux, a[1] + t * uy], d = Math.hypot(p[0] - x, p[1] - y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** the corner of a drawn face that a press at a place is about, and how far that is from the face's outline (0: inside it) */
function nearFace(q: (Pt | null)[], x: number, y: number): { from: number; d: number; edge: [number, number] | null } | null {
  let from = -1, bd = Infinity, d = Infinity, edge: [number, number] | null = null;
  q.forEach((p, i) => {
    if (!p) return;
    const c = Math.hypot(p[0] - x, p[1] - y), n = q[(i + 1) % 4];
    if (c < bd) { bd = c; from = i; }
    if (!n) return;
    const ux = n[0] - p[0], uy = n[1] - p[1], t = Math.max(0, Math.min(1, ((x - p[0]) * ux + (y - p[1]) * uy) / (ux * ux + uy * uy || 1))), k = Math.hypot(p[0] + t * ux - x, p[1] + t * uy - y);
    if (k < d) { d = k; edge = [i, (i + 1) % 4]; }
  });
  if (from < 0) return null;
  const f = whole(q);
  // (an edge under the pointer: its nearer end; inside the face: the nearest corner)
  if (f && f.every((p, i) => { const n = f[(i + 1) % 4], m = f[(i + 2) % 4], side = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); return side(p, n, [x, y]) * side(p, n, m) >= 0; })) return { from, d: 0, edge: d < 12 && bd > 14 ? edge : null };
  if (edge && d < 24) { const [a, b] = edge as [number, number]; from = Math.hypot(q[a]![0] - x, q[a]![1] - y) < Math.hypot(q[b]![0] - x, q[b]![1] - y) ? a : b; }
  return { from, d, edge: d < 12 && bd > 14 ? edge : null };
}

/** a cuboid being drawn: its first face, what can be pulled out of it, and the rest of it while that is pulled */
const CuboidGhost: React.FC<{ v: View; face: (Pt | null)[]; fit: CuboidFit | null; pull: { from: number; to: Pt } | null; near: ReturnType<typeof nearFace> }> = ({ v, face, fit, pull, near }) => {
  const f = whole(face);
  if (!f) return null;
  const to = pull ? v.at(pull.to) : null, o = pull ? f[pull.from] : null;
  // until it is worked out, the face moved along
  const far = pull && to && o ? f.map((p, i): Pt => { const s = fit?.seen[i + 4]; return i === pull.from ? to : s ? v.at(s) : [p[0] + to[0] - o[0], p[1] + to[1] - o[1]]; }) : null;
  const quad = (k: Pt[]) => pointsOf(v.ring(k)), line = (a: Pt, b: Pt, c = '') => <polyline className={c} points={pointsOf(v.curve(a, b))} />;
  return (
    <g>
      {far ? f.map((_, i) => { const n = (i + 1) % 4; return <polygon key={i} className="side" points={quad([f[i], f[n], far[n], far[i]])} />; }) : <polygon className="side" points={quad(f)} />}
      {line(f[3], f[0])}
      {face.map((p, i) => (p ? null : <g key={i}>{line(f[i], f[(i + 1) % 4], 'tail')}{line(f[i], f[(i + 3) % 4], 'tail')}</g>))}
      {far ? far.map((p, i) => { const n = far[(i + 1) % 4], own = i === pull!.from; return <g key={i}>{line(f[i], p, own ? '' : 'tail')}{line(p, n, 'tail')}{own ? <circle cx={p[0]} cy={p[1]} r={4} /> : <circle className="open" cx={p[0]} cy={p[1]} r={4} />}</g>; }) : null}
      {near && !pull ? (near.edge ? line(f[near.edge[0]], f[near.edge[1]], 'hot') : <circle className="ring" cx={f[near.from][0]} cy={f[near.from][1]} r={9} />) : null}
    </g>
  );
};

type Drag =
  | { kind: 'pan'; x: number; y: number; zx: number; zy: number }
  /** a rectangle around corners (`add`: they go with those that are selected) */
  | { kind: 'band'; x: number; y: number; add: boolean }
  | { kind: 'mark'; point: string; dx: number; dy: number }
  /** a line being pulled onto the edge it should lie on */
  | { kind: 'bow'; a: string; b: string; of?: string; dx: number; dy: number }
  | { kind: 'cam'; x: number; y: number; p: V3 }
  | { kind: 'obj'; g: Grab }
  | { kind: 'place' }
  /** a cuboid's corner being pulled out of its face: from `dx, dy` off the pointer */
  | { kind: 'pull'; from: number; dx: number; dy: number }
  | { kind: 'draw' };
/** what a press here would do. `view`: it moves the picture itself */
interface Act extends Plan<Drag> { view?: boolean }

export const PicturePane: React.FC<{ sc: PocScene; shot: Shot }> = ({ sc, shot }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const box = useBox(wrap);
  const gpu = useBlockout(wrap);
  const tool = usePc((s) => s.tool), sel = usePc((s) => s.sel), draft = usePc((s) => s.draft), marking = usePc((s) => s.marking), fresh = usePc((s) => s.fresh), gizmo = usePc((s) => s.gizmo), solid = usePc((s) => s.solid);
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 });
  const [hover, setHover] = useState<Pt | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [held, setHeld] = useState(false); // (a corner is being placed or dragged: the loupe shows)
  const [failed, setFailed] = useState(false);
  const pull_ = useRef<CuboidFit | null>(null); // (the last fit: the next goes on from it)
  useEffect(() => { setZoom({ k: 1, x: 0, y: 0 }); setFailed(false); imageOf(shot.src).catch(() => setFailed(true)); }, [shot.id, shot.src]);

  const f = fitFrame(box.w, box.h, shot.w / shot.h, zoom, 28);
  const bulge = bulgeOf(shot);
  const v = useMemo(() => makeView(shot.cam ?? null, f, bulge), [shot.cam, bulge, f.x, f.y, f.w, f.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useRef({ v, sc, shot, zoom }); live.current = { v, sc, shot, zoom };

  const hue = useHue(), { items: chosen_, shape: selS, ids } = useChosen(sc), selShape = selS?.id ?? null;
  const items = useMemo(() => itemsOf(sc, { shapes: false, alpha: solid, sel: ids }), [sc, solid, ids]);
  useLayoutEffect(() => {
    if (!gpu || !box.w) return;
    const k = sizeCanvas(gpu.canvas, box.w, box.h);
    gpu.draw({ items: v.vp ? items : [], vp: v.vp ?? new Float32Array(16), eye: v.cam?.pos ?? [0, 0, 0], frame: { x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k }, bulge });
  }, [gpu, items, v, box.w, box.h, f.x, f.y, f.w, f.h]);

  /** a mark near the pointer (not one of the corners being drawn) */
  const nearMark = (x: number, y: number, skip?: string): string | null => {
    let best: string | null = null, bd = NEARBY;
    for (const [p, m] of Object.entries(live.current.shot.marks)) { if (p === skip) continue; const q = live.current.v.at(m), d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = p; } }
    return best;
  };

  const placeAt = (x: number, y: number) => {
    const u = pc.get(), { v: vw, shot: sh, sc: s } = live.current;
    if (u.marking) { markNext(vw.mark(x, y)); return; }
    const near = nearMark(x, y);
    if (u.tool === 'plane' || u.tool === 'cube') {
      const pts: Corner[] = [...(u.draft?.kind === u.tool && u.draft.shot === sh.id ? u.draft.pts : []), near ? { id: near } : vw.mark(x, y)];
      pc.set({ draft: { kind: u.tool, shot: sh.id, pts } });
      if (pts.length === 4) finishMarks(pts);
      return;
    }
    if (u.tool === 'measure') {
      let id = near;
      if (!id) {
        // on a surface that is solved: a point of its own there
        const r = vw.ray(x, y), hit = r && hitScene(s, r.o, r.d, { objects: false, floor: false });
        if (!hit?.face) { toast(sh.cam ? 'Measure from corner to corner, or on a solved surface' : 'Measure from corner to corner (or anywhere on a surface, once this picture is solved)'); return; }
        id = uid('p');
        const face = hit.face, m = vw.mark(x, y), key = id;
        act('Point on a surface', (d) => { d.points.push({ id: key, on: face, pos: hit.at }); d.shots.find((q) => q.id === sh.id)!.marks[key] = m; }, u.draft?.kind === 'measure' ? {} : { back: { draft: null } });
      }
      if (u.draft?.kind !== 'measure') { pc.set({ draft: { kind: 'measure', from: id, own: id !== near } }); return; }
      const from = u.draft.from;
      if (from === id) return;
      const had = sceneNow()?.measures.find((m) => (m.a === from && m.b === id) || (m.a === id && m.b === from)), key = had?.id ?? uid('m'), to = id;
      if (!had) { act('Measure', (d) => { d.measures.push({ id: key, a: from, b: to }); }); remember({ tool: 'measure', draft: u.draft, sel: null }, to === near ? 1 : 2); }
      pc.set({ draft: null, sel: { kind: 'measure', id: key }, tool: 'select' });
    }
  };

  /** a corner, of the shape that is selected when it has it */
  const corner = (p: string): Item => { const own = pc.get().sel?.of ?? pc.get().sel?.id, all = live.current.sc.shapes.filter((q) => q.pts.includes(p)); return { kind: 'point', id: p, of: (all.find((q) => q.id === own) ?? all[0])?.id }; };
  const markOf = (el: Element) => (takes('point') ? el.closest('[data-mark]')?.getAttribute('data-mark') ?? el.closest('[data-ghost]')?.getAttribute('data-ghost') ?? null : null), marked = (p: string) => !!live.current.shot.marks[p];
  /** what a drag takes hold of here: a corner, a line of the selected shape that shows the lens's bend, an object, a handle of the selected one */
  const under = ({ x, y, el }: Spot): { slack?: number; drag: () => Drag | null } | null => {
    const u = pc.get(), { v: vw, sc: s, shot: sh } = live.current, giz = gizAt(el), mk = markOf(el);
    const obj = (id: string, handle: string) => (): Drag | null => { const g = holdObject(vw, s, id, handle, x, y); return g && { kind: 'obj', g }; };
    if (giz && u.sel?.kind === 'object') return { drag: obj(u.sel.id, giz) };
    if (mk) return {
      drag: () => {
        // (it moves with the pointer from where it was taken hold of; a corner not marked here yet is taken from where the scene puts it)
        const at = sh.marks[mk] ? vw.at(sh.marks[mk]) : [x, y];
        choose(corner(mk)); pc.set({ busy: true }); setHeld(true);
        return { kind: 'mark', point: mk, dx: at[0] - x, dy: at[1] - y };
      },
    };
    const line = takes('edge') ? el.closest('[data-line]')?.getAttribute('data-line') : null;
    if (line) {
      const [a, b] = line.split('|'), had = el.closest('[data-bow]') && sh.bows?.find((w) => sameEdge(w, a, b)), of = el.closest('[data-pick^="shape:"]')?.getAttribute('data-pick')?.slice(6) ?? selShape ?? undefined;
      if (tells(sh, a, b)) return {
        slack: 2, // (a bulge is a matter of a few pixels)
        drag: () => { const p = had ? vw.at(had.at) : onLine(vw.curve(vw.at(sh.marks[a]), vw.at(sh.marks[b])), x, y); pc.set({ busy: true }); setHeld(true); return { kind: 'bow', a, b, of, dx: p[0] - x, dy: p[1] - y }; },
      };
    }
    const r = takes('object') ? vw.ray(x, y) : null, hit = r && hitScene(s, r.o, r.d, { shapes: false, floor: false });
    return hit?.obj ? { drag: obj(hit.obj, 'b0') } : null;
  };
  /** nothing is being marked or drawn */
  const calm = () => { const u = pc.get(); return u.tool === 'select' && !u.marking && !u.draft; };
  const plan = (p: Spot): Act => {
    const { x, y, el, k } = p, u = pc.get(), { v: vw, sc: s, shot: sh, zoom: z } = live.current;
    const view: Act = { look: 'grab', view: true, hover: true, drag: () => ({ kind: 'pan', x, y, zx: z.x, zy: z.y }) };
    if (u.menu) return { look: 'plain' };
    if (p.button || k.space) return view;
    if (!u.marking && u.tool === 'camera') {
      if (!sh.cam) return { look: 'no', now: true, drag: () => { toast('This picture has no camera yet: mark a plane or a cuboid'); return null; } };
      return {
        look: TURNS[turnOf(k, 'pivot')], hover: k.cmd || k.alt,
        drag: () => { const r = vw.ray(vw.f.x + vw.f.w / 2, vw.f.y + vw.f.h / 2)!, hit = hitScene(s, r.o, r.d); pc.set({ busy: true }); return { kind: 'cam', x, y, p: hit?.at ?? [r.o[0] + r.d[0] * 3, r.o[1] + r.d[1] * 3, r.o[2] + r.d[2] * 3] }; },
      };
    }
    if (k.cmd) return view;
    const d = u.draft;
    if (!u.marking && u.tool === 'cube' && d?.kind === 'cube' && d.shot === sh.id && d.pts.length === 4) {
      // its face is there: a corner or an edge of it is pulled out, and the corner across from the nearest one goes along
      const q = d.pts.map((c) => { const m = !c ? null : Array.isArray(c) ? c : sh.marks[c.id]; return m ? vw.at(m) : null; }), g = nearFace(q, x, y), far = !!g && g.d > 24;
      if (!g) return { look: 'plain' };
      return {
        look: far ? 'place' : 'grab', now: far,
        drag: () => {
          pull_.current = null;
          if (far) { pc.set({ draft: { ...d, pull: { from: g.from, to: vw.mark(x, y) } } }); setHover([x, y]); }
          setHeld(true);
          return { kind: 'pull', from: g.from, dx: far ? 0 : q[g.from]![0] - x, dy: far ? 0 : q[g.from]![1] - y };
        },
      };
    }
    if (u.marking || u.tool === 'plane' || u.tool === 'cube' || u.tool === 'measure') return { look: 'place', now: true, drag: () => { setHeld(true); setHover([x, y]); return { kind: 'place' }; } };
    if (u.tool !== 'select') return { look: pulling() ? 'grabbing' : vw.cam ? 'place' : 'no', now: true, drag: () => (drawDown(vw, x, y) ? { kind: 'draw' } : null) };
    // (with Shift a rectangle can start anywhere)
    const h = !k.shift || gizAt(el) ? under(p) : null;
    if (h) return { look: 'grab', ...h };
    return { look: k.shift ? 'add' : 'select', drag: () => ({ kind: 'band', x, y, add: k.shift }) };
  };
  useHands<Drag, Act>(wrap, {
    plan,
    press: (p) => { if (!pc.get().menu) return false; pc.set({ menu: null }); return !p.menu; }, // (a press beside an open menu only closes it)
    click: (p) => {
      const { x, y, el, k } = p, { sc: s, shot: sh } = live.current, e = { shiftKey: k.shift, clientX: p.cx, clientY: p.cy };
      if (!calm()) return;
      if (p.menu) { clicked(s, aimNow.current!, x, y, e, true, otherAt(el)); return; }
      if (p.button || k.space || k.cmd) return;
      const mk = markOf(el), bow = takes('edge') ? el.closest('[data-bow]')?.getAttribute('data-line') : null, [a, b] = bow?.split('|') ?? [];
      if (mk && !k.shift) choose(corner(mk)); else if (bow && !k.shift && sh.bows?.some((w) => sameEdge(w, a, b))) pc.set({ sel: { kind: 'bow', id: bow, of: selShape ?? undefined } }); else clicked(s, aimNow.current!, x, y, e, false, otherAt(el));
    },
    rest: (p, now) => {
      if (!p) { setHover(null); point(null); return; }
      const { x, y, el, k } = p, { v: vw, sc: s } = live.current;
      setHover(calm() || now!.view ? null : [x, y]);
      drawMove(vw, x, y, false);
      // what a click here would select
      const mk = markOf(el), free = calm() && !now!.view && now!.look !== 'plain';
      point(!free ? null : mk && !k.shift ? corner(mk) : el.closest(takes('edge') ? '[data-bow], [data-giz]' : '[data-giz]') ? null : litAt(s, aimNow.current!, x, y, k.shift, otherAt(el)), 'picture');
    },
    move: (d, p) => {
      const { x, y, k } = p, u = pc.get(), { v: vw, shot: sh } = live.current;
      if (u.hot) point(null);
      if (d.kind === 'pan') setZoom((z) => ({ ...z, x: d.zx + x - d.x, y: d.zy + y - d.y }));
      else if (d.kind === 'band') setBand({ a: [d.x, d.y], b: [x, y] });
      else if (d.kind === 'draw') { setHover([x, y]); drawMove(vw, x, y, true); } else if (d.kind === 'pull') {
        setHover([x + d.dx, y + d.dy]);
        if (u.draft?.kind === 'cube') pc.set({ draft: { ...u.draft, pull: { from: d.from, to: vw.mark(x + d.dx, y + d.dy) } } });
      } else if (d.kind === 'mark') {
        setHover([x, y]);
        const m = vw.mark(x + d.dx, y + d.dy);
        act('Move a corner', (q) => { q.shots.find((s) => s.id === sh.id)!.marks[d.point] = m; }, { merge: `poc-mark-${sh.id}-${d.point}`, solve: 'quick' });
      } else if (d.kind === 'bow') { setHover([x, y]); pullLine(sh.id, d.a, d.b, vw.mark(x + d.dx, y + d.dy)); } else if (d.kind === 'cam') {
        const dx = x - d.x, dy = y - d.y, how = turnOf(k, 'pivot');
        d.x = x; d.y = y;
        if (dx || dy) moveCam(`shot:${sh.id}`, (c) => turnCam(c, vw, dx, dy, how, k, d.p));
        return TURNS[how];
      } else if (d.kind === 'obj') pull(vw, d.g, x, y, k.shift); else setHover([x, y]);
    },
    up: (d, { x, y, k }, gone) => {
      const { v: vw, shot: sh, sc: s } = live.current;
      setHeld(false);
      if (d.kind === 'place') { if (!gone) placeAt(x, y); } else if (d.kind === 'band') { setBand(null); if (!gone) takeBand(s, aimNow.current!, { a: [d.x, d.y], b: [x, y] }, marked, d.add); } else if (d.kind === 'pull') {
        const u = pc.get(), near = nearMark(x + d.dx, y + d.dy);
        if (u.draft?.kind !== 'cube') return;
        if (gone || !u.draft.pull) { pc.set({ draft: { ...u.draft, pull: undefined } }); return; }
        const face = u.draft.pts, own = near && !face.some((c) => c && !Array.isArray(c) && c.id === near) ? { id: near } : u.draft.pull.to;
        addCuboid(sh.id, face, d.from, own);
      } else if (d.kind === 'draw') drawUp(); else if (d.kind === 'mark') {
        // let go: solved all the way, in the same undo step
        const join = nearMark(x + d.dx, y + d.dy, d.point);
        act('Move a corner', () => {}, { merge: `poc-mark-${sh.id}-${d.point}`, solve: 'warm' });
        if (join && k.alt) joinPoints([d.point], join);
      } else if (d.kind === 'bow') { pullLine(sh.id, d.a, d.b, vw.mark(x + d.dx, y + d.dy), true); pc.set({ sel: { kind: 'bow', id: `${d.a}|${d.b}`, of: d.of } }); }
      if (pc.get().busy) pc.set({ busy: false });
    },
    pan: (dx, dy) => {
      const { v: vw, sc: s, shot: sh } = live.current;
      if (pc.get().tool !== 'camera' || !sh.cam) { setZoom((z) => ({ ...z, x: z.x + dx, y: z.y + dy })); return; }
      const r = vw.ray(vw.f.x + vw.f.w / 2, vw.f.y + vw.f.h / 2)!, n = vw.scale(hitScene(s, r.o, r.d)?.at ?? [r.o[0] + r.d[0] * 3, r.o[1] + r.d[1] * 3, r.o[2] + r.d[2] * 3]);
      moveCam(`shot:${sh.id}`, (c) => slide(c, -dx * n, dy * n));
    },
    zoom: (by, { x, y }) => {
      const { v: vw, sc: s, shot: sh } = live.current, { clientWidth: w, clientHeight: h } = wrap.current!;
      if (pc.get().tool === 'camera' && sh.cam) { const q = vw.ray(x, y)!, hit = hitScene(s, q.o, q.d); moveCam(`shot:${sh.id}`, (c) => nearCam(c, vw, by, x, y, Math.min(20, hit?.t ?? 3))); return; }
      const most = Math.max(12, (NEAREST * sh.w * live.current.zoom.k) / vw.f.w);
      // what is under the pointer stays there
      setZoom((z) => { const k = Math.max(0.2, Math.min(most, z.k * by)), q = k / z.k; return { k, x: x - w / 2 - (x - w / 2 - z.x) * q, y: y - h / 2 - (y - h / 2 - z.y) * q }; });
    },
    lens: tool === 'camera' && shot.cam ? (k) => moveCam(`shot:${live.current.shot.id}`, (c) => withLens(c, c.lens * k)) : undefined,
  });
  useEffect(() => {
    const fit = () => setZoom({ k: 1, x: 0, y: 0 });
    window.addEventListener('poc-fit', fit);
    return () => window.removeEventListener('poc-fit', fit);
  }, []);

  // ---- what is drawn over it
  // (what is marked is drawn where the picture has it, also when it was moved by hand since)
  const home = useMemo(() => homeOf(sc), [sc]), pos = useMemo(() => posOf(home), [home]);
  const gaps = useMemo(() => new Map(gapsOf(home, shot).map((g) => [g.point, g])), [home, shot]);
  const rep = reportOf(wholeOf(sc)).shots.get(shot.id);
  const selBow = sel?.kind === 'bow' ? sel.id.split('|') : null, one = chosen_.length < 2, picked = new Set(chosen_.flatMap((q) => (q.kind === 'point' ? [q.id] : [])));
  const spot = (p: string): { q: Pt; here: boolean } | null => { const m = shot.marks[p]; if (m) return { q: v.at(m), here: true }; const w = pos.get(p), q = w && v.px(w); return q ? { q, here: false } : null; };
  const drawing = tool === 'plane' || tool === 'cube' || tool === 'measure' || !!marking;
  const mShape = marking ? sc.shapes.find((s) => s.id === marking.shape) : null, mPts = mShape ? marksOf(sc, mShape) : [];
  const shapes = [...sc.shapes].map((s) => {
    const q = s.pts.map(spot), here = s.pts.filter((p) => shot.marks[p]).length;
    const face = facesOf(s).map((fc) => fc.pts.map((p) => q[s.pts.indexOf(p)])).filter((k) => k.every(Boolean)) as { q: Pt }[][];
    const xs = q.filter(Boolean) as { q: Pt }[], size = xs.length ? (Math.max(...xs.map((k) => k.q[0])) - Math.min(...xs.map((k) => k.q[0]))) * (Math.max(...xs.map((k) => k.q[1])) - Math.min(...xs.map((k) => k.q[1]))) : 0;
    return { s, q, here, face, size };
  }).sort((a, b) => b.size - a.size);
  const aim: Aim = {
    spot: (p) => spot(p)?.q ?? null, line: (a, b) => v.curve(a, b),
    on: (a, b, x, y) => {
      const p = spot(a), q = spot(b), [A, B] = [a, b].map((k) => pos.get(k)), by = shiftsOf(sc).get(a);
      if (!p || !q) return {};
      const m = onLine(v.curve(p.q, q.q), x, y), r = v.ray(...m), at = A && B && r ? onSight(A, B, r) : null;
      return { m: v.mark(...m), ...(at ? { at: by ? [at[0] + by[0], at[1] + by[1], at[2] + by[2]] as V3 : at } : {}) };
    },
    behind: (p, q, _x, _y, s) => !!q && backSide(s, p, q, pos, shot.cam?.pos),
    px: v.px,
    face: (x, y, bare) => { const r = bare ? null : v.ray(x, y), h = r && hitScene(sc, r.o, r.d, { shapes: false, floor: false }); return h?.obj ? { it: { kind: 'object', id: h.obj }, at: h.at, n: h.n } : faceOver(v, sc, shapes.map((k) => ({ s: k.s, q: k.q.map((p) => p?.q ?? null), bare: !k.here })), x, y); },
  };
  const aimNow = useRef<Aim | null>(null); aimNow.current = aim;
  /** the marks, those of what is selected over the others: two can lie on one place */
  const own = new Set(ownPoints(sc)), marks = Object.entries(shot.marks).map(([p, m]) => ({ p, m, rank: sel?.id === p ? 2 : selS?.pts.includes(p) ? 1 : 0 })).sort((a, b) => a.rank - b.rank);

  // the cuboid as it would be while a corner is pulled out of its face
  const pulled = useMemo(() => {
    if (draft?.kind !== 'cube' || !draft.pull || draft.shot !== shot.id) return null;
    const face = draft.pts.map((c) => (!c ? null : Array.isArray(c) ? c : shot.marks[c.id] ?? null));
    return (pull_.current = fitCuboid(sc, shot, face, draft.pull.from, draft.pull.to, pull_.current) ?? pull_.current);
  }, [draft, sc, shot]);
  const dp = draft && (draft.kind === 'plane' || draft.kind === 'cube') && draft.shot === shot.id ? draft : null;
  const dq = dp?.pts.map((c) => (!c ? null : Array.isArray(c) ? v.at(c) : shot.marks[c.id] ? v.at(shot.marks[c.id]) : null)) ?? [];
  const from = draft?.kind === 'measure' ? spot(draft.from) : null;
  const snap = hover && drawing && !marking ? nearMark(hover[0], hover[1]) : null;
  const hint = marking ? null : tool === 'plane' ? ['Click its four corners, going around', 'X: a corner you cannot see · ⌘Z: one back'] : tool === 'cube' ? ((dp?.pts.length ?? 0) < 4 ? ['Click the four corners of any face you see, going around', 'X: a corner you cannot see · ⌘Z: one back'] : ['Now drag a corner or an edge of this face out, along the cuboid’s depth', 'the other faces follow · ⌘Z: one corner back']) : tool === 'measure' ? [draft?.kind === 'measure' ? 'Click where it ends' : 'Click where the segment starts', 'on a corner, or anywhere on a solved surface'] : tool === 'box' ? ['Drag its footprint on a surface, then move and click for the height', ''] : tool === 'poly' && draft?.kind === 'edge' ? ['Move the way the plane is to go, then click', 'Esc: not at all'] : tool === 'poly' && draft?.kind === 'poly' && draft.out ? ['Move to pull the face out, then click', 'onto a corner: as far as that one · Esc: not at all'] : tool === 'poly' ? ['Click its outline on a surface; the first corner or Enter closes it', 'then move and click for the height'] : tool === 'camera' ? ['hold ⌘: around · ⇧ drag: along · hold ⌥: turn in place · pinch: nearer / farther · ⌥ scroll: lens', '⇧ with ⌘ or ⌥: finer. The camera is then held where you put it'] : fresh && selShape === fresh && one && shot.cam && selS!.pts.filter((p) => shot.marks[p]).length < (selS!.kind === 'cube' ? 7 : 4) ? ['Drag any hollow corner to where the picture has it', selS!.kind === 'cube' ? 'the more of them, the better the camera · B: another cuboid' : 'and any other that is off'] : null;

  return (
    <div ref={wrap} className={`pc-pane pc-picture t-${marking ? 'mark' : tool}`} onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => { if (!(e.target as Element).closest('[data-ui], [data-mark]') && tool === 'select' && !marking) setZoom({ k: 1, x: 0, y: 0 }); }}>
      {failed ? <div className="pc-lost"><L.ImageOff /> {shot.src} is not there any more</div> : <img className="pc-img" src={urlOf(shot.src)} draggable={false} style={{ left: f.x, top: f.y, width: f.w, height: f.h }} alt="" />}
      <svg className="pc-over" width={box.w} height={box.h}>
        {shapes.map(({ s, q, here, face }) => {
          const on = ids.has(s.id), of = !on && one && selShape === s.id, only = marking && marking.shape !== s.id;
          if (!q.some(Boolean)) return null;
          return (
            <g key={s.id} className={`pc-shape ${on ? 'on' : of ? 'of' : ''} ${here ? '' : 'away'} ${only || (drawing && !on && !of) ? 'dim' : ''} ${s.color ? 'hued' : hue(s) ? 'toned' : ''}`} style={hue(s) ? ({ '--c': hue(s) } as React.CSSProperties) : undefined}>
              {face.map((k, i) => <polygon key={i} data-pick={`shape:${s.id}`} points={pointsOf(v.ring(k.map((p) => p.q)))} />)}
              {edgesOf(s).map(([a, b], i) => { const p = q[a], r = q[b]; if (!p || !r) return null; const l = pointsOf(v.curve(p.q, r.q)), open = unseen(sc, s.pts[a], s.pts[b]), mine = selShape === s.id && one && p.here && r.here && !open; return <g key={i} className={open ? 'open' : ''} data-pick={`shape:${s.id}`} data-line={mine ? `${s.pts[a]}|${s.pts[b]}` : undefined}><polyline className="fat" points={l} /><polyline className={p.here && r.here ? '' : 'guess'} points={l} />{mine && tells(shot, s.pts[a], s.pts[b]) ? <title>drag: pull it onto the edge it should lie on, where the lens bends that</title> : open ? <title>not seen: a corner of it is out of view</title> : null}</g>; })}
              {on || of || !here ? (() => { const c = q.filter(Boolean) as { q: Pt }[]; const x = c.reduce((t, k) => t + k.q[0], 0) / c.length, y = c.reduce((t, k) => t + k.q[1], 0) / c.length; return <text x={x} y={y} textAnchor="middle">{s.name}</text>; })() : null}
            </g>
          );
        })}
        {sc.measures.map((m) => {
          const a = spot(m.a), b = spot(m.b), l = m.len ?? measured(sc, m.a, m.b);
          if (!a || !b) return null;
          return <g key={m.id} className={`pc-len ${m.len ? 'set' : ''} ${sel?.id === m.id ? 'on' : ''}`} data-pick={`measure:${m.id}`}><polyline className="fat" points={pointsOf(v.curve(a.q, b.q))} /><polyline points={pointsOf(v.curve(a.q, b.q))} /><text x={(a.q[0] + b.q[0]) / 2} y={(a.q[1] + b.q[1]) / 2 - 7} textAnchor="middle">{l === null ? '?' : `${l.toFixed(2)} m`}</text></g>;
        })}
        {/* the selected shape's lines can be pulled: a handle in the middle, or where one was pulled to */}
        {!drawing && tool === 'select' && selShape && one ? edgesOf(sc.shapes.find((s) => s.id === selShape)!).map(([i, k]) => {
          const pts = sc.shapes.find((s) => s.id === selShape)!.pts, a = pts[i], b = pts[k];
          if (!tells(shot, a, b) || unseen(sc, a, b)) return null;
          const w = bowsOf(shot).find((x) => sameEdge(x, a, b)), l = v.curve(v.at(shot.marks[a]), v.at(shot.marks[b]));
          if (!w && Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) < 90) return null;
          const m = l.length >> 1, q: Pt = w ? v.at(w.at) : l.length % 2 ? l[m] : [(l[m - 1][0] + l[m][0]) / 2, (l[m - 1][1] + l[m][1]) / 2], to = w ? onLine(l, q[0], q[1]) : q, miss = w ? missOf(shot, w) : 0;
          return (
            <g key={`${a}|${b}`} className={`pc-bow ${w ? fitOf(miss) : 'free'} ${selBow && sameEdge({ a, b }, selBow[0], selBow[1]) ? 'on' : ''}`} data-line={`${a}|${b}`} data-bow="">
              {w && Math.hypot(to[0] - q[0], to[1] - q[1]) > 3 ? <line x1={q[0]} y1={q[1]} x2={to[0]} y2={to[1]} /> : null}
              <circle className="grab" cx={q[0]} cy={q[1]} r={10} /><path d={`M${q[0]} ${q[1] - 5.5}l5.5 5.5l-5.5 5.5l-5.5 -5.5Z`} />
              <title>{w ? `pulled here: every line of this picture bends with it${miss > 0.1 ? ` (it passes ${miss.toFixed(2)} % of the picture’s width away: the pulled lines do not quite agree)` : ''}` : 'drag: pull the line onto the edge it should lie on, where the lens bends that'}</title>
            </g>
          );
        }) : null}
        {/* …and where it was put by hand */}
        {!drawing && selS?.moved && v.vp ? (() => { const at = posOf(sc); return <g className="pc-put">{edgesOf(selS).map(([i, j], n) => { const a = at.get(selS.pts[i]), b = at.get(selS.pts[j]), q = a && b && v.seg(a, b); return q ? <polyline key={n} points={pointsOf(v.curve([q[0], q[1]], [q[2], q[3]]))} /> : null; })}</g>; })() : null}
        {marks.map(({ p, m }) => {
          const q = v.at(m), g = gaps.get(p), end = isOut(shot, p), loose = shot.loose?.includes(p), to = g?.at ? v.at(g.at) : null, fit = !g ? 'none' : loose ? 'loose' : fitOf(g.gap);
          const show = !drawing || snap === p || marking;
          return (
            <g key={p} className={`pc-mark ${fit} ${end ? (shot.out![p] ? 'soft' : 'soft lost') : ''} ${picked.has(p) ? 'on' : ''} ${own.has(p) ? 'own' : ''} ${show ? '' : 'dim'}`} data-mark={p}>
              {to && g && g.gap > 0.25 && Math.hypot(to[0] - q[0], to[1] - q[1]) > 4 ? <><line x1={q[0]} y1={q[1]} x2={to[0]} y2={to[1]} /><circle className="to" cx={to[0]} cy={to[1]} r={2.5} /></> : null}
              <circle className="grab" cx={q[0]} cy={q[1]} r={11} /><circle className="dot" cx={q[0]} cy={q[1]} r={picked.has(p) ? 6 : 4.5} />
              <title>{end ? `out of view: ${shot.out![p] ? 'only the direction of its side counts' : 'where it was marked does not count'}. ` : ''}{!g ? 'not solved yet' : g.role && typeof g.role === 'string' ? '' : `${loose ? 'ignored · ' : ''}${g.gap.toFixed(2)} % of the picture’s width from where the scene puts it`}</title>
            </g>
          );
        })}
        {/* corners the scene knows and this picture does not have yet: drag one to where it is here */}
        {!drawing && shot.cam ? [...new Set([...(selS ? marksOf(sc, selS) : []), ...own])].filter((p) => !shot.marks[p] && (selS || linesOf(sc, p).length)).map((p) => { const w = pos.get(p), q = w && v.px(w); return q ? <g key={p} className={`pc-mark away ${own.has(p) ? 'own' : ''}`} data-ghost={p}><circle className="grab" cx={q[0]} cy={q[1]} r={11} /><circle className="dot" cx={q[0]} cy={q[1]} r={4.5} /><title>not marked here: drag it to where this picture has it</title></g> : null; }) : null}
        {band ? <BandBox sc={sc} aim={aim} band={band} ok={marked} /> : null}
        {tool === 'select' && !marking ? <Picked sc={sc} aim={aim} v={v} pane="picture" /> : null}
        {dp ? (
          <g className="pc-ghost">
            {dp.kind === 'cube' && dq.length === 4 ? <CuboidGhost v={v} face={dq} fit={pulled} pull={dp.pull ?? null} near={!dp.pull && hover ? nearFace(dq, hover[0], hover[1]) : null} /> : null}
            {dq.map((p, i) => { if (!p) return null; const n = i < 3 ? dq[i + 1] : null; return <g key={i}>{n ? <polyline points={pointsOf(v.curve(p, n))} /> : null}<circle cx={p[0]} cy={p[1]} r={4} /></g>; })}
            {hover && dq.length < 4 && dq.length && dq[dq.length - 1] ? <polyline className="tail" points={pointsOf(v.curve(dq[dq.length - 1]!, hover))} /> : null}
            {hover && dq.length === 3 && dq[0] ? <polyline className="tail" points={pointsOf(v.curve(dq[0]!, hover))} /> : null}
          </g>
        ) : null}
        {from && hover ? <g className="pc-ghost"><polyline className="tail" points={pointsOf(v.curve(from.q, hover))} /><circle cx={from.q[0]} cy={from.q[1]} r={4} /></g> : null}
        {v.cam ? <DrawGhost v={v} hover={hover} /> : null}
        {v.cam && sel?.kind === 'object' && tool === 'select' ? <Gizmo v={v} sc={sc} id={sel.id} mode={gizmo} /> : null}
      </svg>
      {hover && (drawing || held) && !(tool === 'cube' && dq.length === 4 && !held) ? <Loupe src={shot.src} v={v} at={hover} W={box.w} H={box.h} px={f.w / shot.w} /> : null}
      {mShape && marking && mPts[marking.at] ? (
        <div className="pc-card" data-ui>
          <b>{marking.at < mShape.pts.length ? `${mShape.name}: corner ${marking.at + 1} of ${mShape.pts.length}` : nameOfItems(sc, [{ kind: 'point', id: mPts[marking.at] }])}</b>
          <Where sc={sc} s={mShape} not={shot.id} point={mPts[marking.at]} />
          <span className="dim">Click the same {marking.at < mShape.pts.length ? 'corner' : 'point'} on this picture.</span>
          <div className="pc-row"><button onClick={() => markNext(null)} title="cannot be seen here (X)">Skip</button><button onClick={() => pc.set({ marking: null })} title="Esc">Done</button></div>
        </div>
      ) : null}
      {hint ? <div className="pc-hint"><b>{hint[0]}</b>{hint[1] ? <span>{hint[1]}</span> : null}</div> : null}
      <div className="pc-hud">
        {shot.cam ? <><span><L.Video /> {shot.cam.lens.toFixed(1)} mm{rep?.lensSlack && rep.lensSlack > 0.5 ? ` ± ${rep.lensSlack > shot.cam.lens ? '?' : rep.lensSlack.toFixed(0)}` : ''}</span><span>{shot.cam.pos[2].toFixed(2)} m high</span><span className={`fit ${fitOf(rep?.gap ?? 0)}`}>marks {(rep?.gap ?? 0).toFixed(2)} % off</span>{Math.abs(bulge) > 0.0005 ? <span>bulge {(100 * bulge).toFixed(1)} %</span> : null}{shot.hold ? <span className="held"><L.Lock /> {shot.hold === 'lens' ? 'lens held' : 'camera held'}</span> : null}</> : <span>{rep?.missing ?? 'Not solved'}</span>}
        <span className="grow" />
        <span className="dim">{Math.round((f.w / shot.w) * 100)} %</span>
      </div>
    </div>
  );
};

/** the corners being drawn are enough: a plane (3 or 4 of 4). A cuboid's face still has to be pulled out */
export function finishMarks(given?: Corner[]) {
  const d = pc.get().draft;
  if (d?.kind !== 'plane' && d?.kind !== 'cube') return;
  const pts = given ?? d.pts;
  if (pts.length === 4 && pts.filter(Boolean).length < 3) { toast('Only one of the four corners can be hidden'); pc.set({ draft: { ...d, pts: pts.slice(0, 3) } }); return; }
  if (d.kind === 'plane') { if (pts.length === 4) addPlane(d.shot, pts); else toast('A plane needs its four corners (one can be hidden: X)'); return; }
  if (!given) toast(pts.length === 4 ? 'Drag a corner or an edge of the face out to give it its depth' : 'A cuboid starts with the four corners of one of its faces (one can be hidden: X)');
}
