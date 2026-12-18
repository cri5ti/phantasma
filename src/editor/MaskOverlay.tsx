// Path mask controls on the player (the pen button in the transport bar, or on a path mask in the Inspector): the mask's
// shapes, their points and curve handles editable.
//   drawing a shape (+ shape):  click = a corner point · click and drag = a smooth point, the drag pulls its handles out
//                               click the first point / Enter / double-click = close · Esc = stop
//   otherwise:  drag a point, a handle or (inside a shape) the whole shape · click an edge = add a point there
//               double-click a point = corner ↔ smooth · Alt+drag a handle = move it alone · Alt+click / right-click a point = delete it
//               Delete = delete the shape · Esc = deselect, then hide the controls
// Coordinates: an SVG in stage units over the letterboxed player; getScreenCTM handles fit + zoom / pan. Points live in the
// mask's space (the clip's, or the canvas's): maskFrame carries them to the player, and back for editing.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { inside, nearestOnEdge, shapePts, smoothHandles, splitAt, svgPath, type Pt } from '../core/maskPath';
import { containerOf } from '../core/timeline';
import type { MaskPoint, MaskShape } from '../core/types';
import { addShape, editPts, editTopology, maskFrame, removeShape, round1, setMaskEdit } from './maskEdit';
import { store, useStore, useTempo, useTime } from './store';
import { hideTip, tip } from './toast';

type Which = 'i' | 'o';
type Drag =
  | { kind: 'pt'; shape: string; i: number; start: Pt; base: Pt }
  | { kind: 'shape'; shape: string; start: Pt; base: Pt[] }
  | { kind: 'handle'; shape: string; i: number; which: Which; alt: boolean }
  | { kind: 'pull'; shape: string; i: number };

/** what is under the pointer */
type Hit =
  | { k: 'handle'; shape: string; i: number; which: Which }
  | { k: 'pt'; shape: string; i: number }
  | { k: 'edge'; shape: string; seg: number; t: number; q: Pt }
  | { k: 'shape'; shape: string };
type Hot = (Hit | { k: 'first' }) & { alt: boolean };
const hotKey = (h: Hot | null) => (h ? JSON.stringify(h) : '');

const HELP = [
  'Mask controls on the player',
  'Click: a corner point · click and drag: a curve · click the first point, Enter or double-click: close the shape · Esc: stop',
  'Drag a point, a handle or a whole shape · click an edge: add a point · double-click a point: corner ↔ smooth',
  'Alt+click a point: delete it · Alt+drag a handle: move it alone · Delete: delete the shape · Esc: deselect, then hide the controls',
  'Drag the empty player to pan a zoomed view. The mask button under the player shows / hides all this.',
  'Keyframes: the ◇ on a shape’s Path row (Inspector). With keys, moving points sets a key at the playhead.',
];

export const MaskOverlay: React.FC<{ zoom: number }> = () => {
  // (`zoom` only re-renders us when the view zooms, so the handles keep their size on screen)
  const on = useStore((s) => s.maskEdit && !s.xform && s.meshEdit === 'off' && !s.keyView);
  return on ? <Editor /> : null;
};

const Editor: React.FC = () => {
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId));
  const mask = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId)?.masks.find((m) => m.id === s.sel.maskId));
  const shapeId = useStore((s) => s.sel.shapeId);
  const drawing = useStore((s) => s.maskDraw);
  useStore((s) => s.project.camera);
  const W = useStore((s) => s.project.width);
  const H = useStore((s) => s.project.height);
  const t = useTime();
  const tempo = useTempo();
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastDown = useRef({ at: 0, x: 0, y: 0 });
  const [hover, setHover] = useState<Pt | null>(null);
  const [hot, setHot] = useState<Hot | null>(null);
  const [dragging, setDragging] = useState(false);
  const [k, setK] = useState(1); // stage units per screen px
  const path = layer && mask?.kind === 'path' ? mask : null;
  const layerId = layer?.id, maskId = path?.id;
  // each shape's path as it is at the playhead (points stored in an older form are read as they are, and rewritten when edited)
  const shapes = (path?.shapes ?? []).map((s) => ({ ...s, pts: shapePts(s, path?.params, t) }));

  // the handles keep their size on screen at any zoom
  const measure = () => {
    const m = svg.current?.getScreenCTM();
    const v = m ? 1 / Math.max(1e-6, Math.hypot(m.a, m.b)) : 1;
    setK((prev) => (Math.abs(prev - v) > prev * 0.002 ? v : prev));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    if (!svg.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(svg.current);
    return () => ro.disconnect();
  }, []);

  // how to use it: once ever, until closed
  useEffect(() => {
    tip('mask', HELP);
    return hideTip;
  }, []);

  // keys ahead of the editor's shortcuts (Delete would delete the clip, Esc clears the selection)
  const live = useRef({ shapes, shapeId, drawing, layerId, maskId });
  live.current = { shapes, shapeId, drawing, layerId, maskId };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const { shapes, shapeId, drawing, layerId, maskId } = live.current;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) return;
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (!layerId || !maskId) return;
      if (e.key === 'Enter' && drawing) { eat(); finish(layerId, maskId, shapes.find((s) => s.id === drawing)); }
      else if (e.key === 'Escape') {
        eat();
        if (drawing) finish(layerId, maskId, shapes.find((s) => s.id === drawing));
        else if (shapeId) store.set({ sel: { ...store.state.sel, shapeId: undefined } });
        else setMaskEdit(false);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && shapeId && shapes.some((s) => s.id === shapeId)) { eat(); removeShape(layerId, maskId, shapeId); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  if (!layer || !path || !layerId || !maskId) return <div className="mesh-msg">select a path mask (Inspector → Masks) to edit its shapes here</div>;
  let M = maskFrame(layer, path, t, tempo);
  let inv = M.inverse();
  if (![inv.a, inv.b, inv.c, inv.d, inv.e, inv.f].every(Number.isFinite)) { M = new DOMMatrix(); inv = M; }
  const fwd = (p: Pt): Pt => { const q = M.transformPoint(new DOMPoint(p[0], p[1])); return [q.x, q.y]; };
  const lin = (v: Pt, a: Pt): Pt => fwd([a[0] + v[0], a[1] + v[1]]); // a handle's end on the player
  const scale = Math.sqrt(Math.abs(M.a * M.d - M.b * M.c)) || 1; // mask space → stage

  const toLocal = (e: React.PointerEvent | PointerEvent): Pt => {
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    const r = inv.transformPoint(new DOMPoint(q.x, q.y));
    return [round1(r.x), round1(r.y)];
  };
  const r = 5.5 * k; // a point, in stage units: 5.5 screen px
  const tolPt = (11 * k) / scale, tolEdge = (7 * k) / scale; // reach, in the mask's space
  const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // (a keyframed path takes an edit as a key at the playhead; adding and removing points is done in all its keys)
  const edit = (id: string, fn: (pts: MaskPoint[], s: MaskShape) => void, merge?: string, plain = false) => editPts(layerId, maskId, id, fn, merge, plain);
  const topo = (id: string, fn: (pts: MaskPoint[]) => MaskPoint[]) => editTopology(layerId, maskId, id, fn);
  const select = (id: string) => store.set({ sel: { ...store.state.sel, shapeId: id } });
  // the selected shape first, then from the top of the stack down
  const order = [...shapes].reverse().sort((a, b) => +(b.id === shapeId) - +(a.id === shapeId));

  /** what is at p: the handles of the selected shape, then points, edges, the inside of a shape */
  const pick = (p: Pt): Hit | null => {
    const sel = shapes.find((s) => s.id === shapeId);
    if (sel) {
      for (let i = 0; i < sel.pts.length; i++) {
        for (const which of ['o', 'i'] as Which[]) {
          const h = sel.pts[i][which];
          if (h && dist(p, [sel.pts[i].x + h[0], sel.pts[i].y + h[1]]) < tolPt) return { k: 'handle', shape: sel.id, i, which };
        }
      }
    }
    for (const s of order) {
      const i = s.pts.findIndex((q) => dist(p, [q.x, q.y]) < tolPt);
      if (i >= 0) return { k: 'pt', shape: s.id, i };
    }
    let best: Hit | null = null, bd = tolEdge;
    for (const s of order) {
      if (s.pts.length < 3) continue;
      const hit = nearestOnEdge(p, s.pts);
      if (hit && hit.d < bd) { bd = hit.d; best = { k: 'edge', shape: s.id, seg: hit.seg, t: hit.t, q: hit.q }; }
    }
    if (best) return best;
    const within = order.find((s) => s.pts.length >= 3 && inside(p, s.pts));
    return within ? { k: 'shape', shape: within.id } : null;
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 1) return; // middle = pan the view
    e.stopPropagation();
    e.preventDefault();
    const p = toLocal(e);
    // (pointer events carry no click count)
    const twice = e.timeStamp - lastDown.current.at < 400 && Math.hypot(e.clientX - lastDown.current.x, e.clientY - lastDown.current.y) < 6;
    lastDown.current = { at: twice ? 0 : e.timeStamp, x: e.clientX, y: e.clientY };
    const grab = () => { svg.current?.setPointerCapture(e.pointerId); setDragging(true); };
    if (drawing) {
      const s = shapes.find((x) => x.id === drawing);
      if (!s) return store.set({ maskDraw: null });
      if (e.button === 2 || twice || (s.pts.length >= 3 && dist(p, [s.pts[0].x, s.pts[0].y]) < tolPt)) return finish(layerId, maskId, s);
      topo(s.id, (pts) => [...pts, { x: p[0], y: p[1] }]);
      drag.current = { kind: 'pull', shape: s.id, i: s.pts.length };
      return grab();
    }
    const hit = pick(p);
    if (!hit) {
      // empty (only a mask without shapes gets here): start one
      if (!shapes.length) addShape(layerId, maskId, [{ x: p[0], y: p[1] }], true);
      return;
    }
    const s = shapes.find((x) => x.id === hit.shape)!;
    if (hit.k === 'handle') {
      if (e.button !== 0) return;
      drag.current = { kind: 'handle', shape: s.id, i: hit.i, which: hit.which, alt: e.altKey };
      return grab();
    }
    select(s.id);
    if (hit.k === 'pt') {
      const i = hit.i;
      if (e.altKey || e.button === 2) {
        if (s.pts.length <= 3) removeShape(layerId, maskId, s.id);
        else topo(s.id, (pts) => pts.filter((_, j) => j !== i));
        return setHot(null);
      }
      if (twice) {
        // corner ↔ smooth
        edit(s.id, (pts) => {
          if (pts[i].i || pts[i].o) { delete pts[i].i; delete pts[i].o; } else Object.assign(pts[i], smoothHandles(pts, i));
        });
        return;
      }
      drag.current = { kind: 'pt', shape: s.id, i, start: p, base: [s.pts[i].x, s.pts[i].y] };
      return grab();
    }
    if (e.button === 2) return;
    if (hit.k === 'edge') {
      // a new point there, under the pointer, to be dragged
      const at = splitAt(s.pts, hit.seg, hit.t);
      const q = at[hit.seg + 1];
      topo(s.id, (pts) => splitAt(pts, hit.seg, hit.t));
      drag.current = { kind: 'pt', shape: s.id, i: hit.seg + 1, start: p, base: [q.x, q.y] };
      return grab();
    }
    drag.current = { kind: 'shape', shape: s.id, start: p, base: s.pts.map((q) => [q.x, q.y] as Pt) };
    grab();
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const p = toLocal(e);
    if (!d) {
      if (drawing) {
        setHover(p);
        const first = shapes.find((x) => x.id === drawing)?.pts[0];
        const near = first && (shapes.find((x) => x.id === drawing)?.pts.length ?? 0) >= 3 && dist(p, [first.x, first.y]) < tolPt;
        const next: Hot | null = near ? { k: 'first', alt: false } : null;
        if (hotKey(next) !== hotKey(hot)) setHot(next);
        return;
      }
      const h = pick(p);
      const next: Hot | null = h ? { ...h, alt: e.altKey } : null;
      if (hotKey(next) !== hotKey(hot)) setHot(next);
      return;
    }
    e.stopPropagation();
    const merge = `${maskId}.${d.shape}.drag`;
    if (d.kind === 'pt') {
      const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      edit(d.shape, (pts) => { const q = pts[d.i]; if (q) { q.x = round1(d.base[0] + dx); q.y = round1(d.base[1] + dy); } }, merge);
    } else if (d.kind === 'shape') {
      const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      edit(d.shape, (pts) => { if (pts.length === d.base.length) pts.forEach((q, i) => { q.x = round1(d.base[i][0] + dx); q.y = round1(d.base[i][1] + dy); }); }, merge);
    } else if (d.kind === 'pull') {
      edit(d.shape, (pts) => {
        const q = pts[d.i];
        if (!q) return;
        const o: Pt = [round1(p[0] - q.x), round1(p[1] - q.y)];
        // a click that barely moves stays a corner
        if (Math.hypot(o[0], o[1]) < tolPt * 0.4) { delete q.o; delete q.i; } else { q.o = o; q.i = [-o[0], -o[1]]; }
      }, merge, true);
    } else {
      edit(d.shape, (pts) => {
        const q = pts[d.i];
        if (!q) return;
        const h: Pt = [round1(p[0] - q.x), round1(p[1] - q.y)];
        const len = Math.hypot(h[0], h[1]);
        const other: Which = d.which === 'o' ? 'i' : 'o';
        if (len < 0.5) delete q[d.which]; else q[d.which] = h;
        // smooth: the other handle stays as long as it was and turns to face away
        if (!d.alt && len >= 0.5 && q[other]) { const f = Math.hypot(q[other]![0], q[other]![1]) / len; q[other] = [round1(-h[0] * f), round1(-h[1] * f)]; }
      }, merge);
    }
  };
  const onUp = () => { drag.current = null; setDragging(false); };

  const draft = drawing ? shapes.find((s) => s.id === drawing) : undefined;
  const lastPt = draft?.pts[draft.pts.length - 1];
  const last = lastPt ? fwd([lastPt.x, lastPt.y]) : null;
  const hv = hover ? fwd(hover) : null;
  const picked = shapes.find((s) => s.id === shapeId);
  const hotShape = hot && hot.k !== 'first' ? hot.shape : undefined;
  const ghost = hot?.k === 'edge' && !dragging ? fwd(hot.q) : null;
  return (
    <>
      <svg
        ref={svg}
        style={{ '--px': k } as React.CSSProperties}
        className={`mask-overlay ${drawing ? 'drawing' : ''} ${!shapes.length ? 'empty' : ''} ${dragging ? 'dragging' : ''}`}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => { setHover(null); setHot(null); }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {shapes.map((s) => {
          const d = svgPath(s.pts, s.id !== drawing && s.pts.length >= 3, fwd);
          return (
            <React.Fragment key={s.id}>
              <path d={d} className={`mshape ${s.op} ${s.id === shapeId ? 'sel' : ''} ${s.id === hotShape ? 'hot' : ''} ${s.enabled ? '' : 'off'}`} />
              {s.id !== drawing && s.pts.length >= 3 ? <path d={d} className="medge" /> : null}
            </React.Fragment>
          );
        })}
        {drawing && last && hv ? <line x1={last[0]} y1={last[1]} x2={hv[0]} y2={hv[1]} className="mrubber" /> : null}
        {picked ? picked.pts.map((q, i) => (['o', 'i'] as Which[]).map((w) => {
          const h = q[w];
          if (!h) return null;
          const [ax, ay] = fwd([q.x, q.y]), [hx, hy] = lin(h, [q.x, q.y]);
          const on = hot?.k === 'handle' && hot.shape === picked.id && hot.i === i && hot.which === w;
          return (
            <g key={`${i}${w}`}>
              <line x1={ax} y1={ay} x2={hx} y2={hy} className="mhandle-line" />
              <circle cx={hx} cy={hy} r={r * 0.65} className={`mhandle ${picked.op} ${on ? 'hot' : ''}`} />
            </g>
          );
        })) : null}
        {shapes.map((s) => s.pts.map((q, i) => {
          const [x, y] = fwd([q.x, q.y]);
          const smooth = !!(q.i || q.o);
          const on = (hot?.k === 'pt' && hot.shape === s.id && hot.i === i) || (hot?.k === 'first' && s.id === drawing && i === 0);
          const del = on && hot?.k === 'pt' && hot.alt;
          const cls = `mpt ${s.op} ${s.id === shapeId ? 'sel' : ''} ${i === 0 && s.id === drawing ? 'first' : ''} ${on ? 'hot' : ''} ${del ? 'del' : ''}`;
          const rr = s.id === shapeId ? r : r * 0.7;
          // smooth points are round, corners square
          return smooth ? <circle key={`${s.id}${i}`} cx={x} cy={y} r={rr} className={cls} /> : <rect key={`${s.id}${i}`} x={x - rr} y={y - rr} width={rr * 2} height={rr * 2} className={cls} />;
        }))}
        {ghost ? (
          <g>
            <circle cx={ghost[0]} cy={ghost[1]} r={r * 0.9} className="mghost" />
            <path d={`M${ghost[0] - r * 0.5},${ghost[1]}H${ghost[0] + r * 0.5}M${ghost[0]},${ghost[1] - r * 0.5}V${ghost[1] + r * 0.5}`} className="mghost-plus" />
          </g>
        ) : null}
        {/* the reach of every point and handle (bigger than they are drawn); they take the pointer, the rest of the player pans */}
        {!drawing ? shapes.flatMap((s) => s.pts.map((q, i) => {
          const [x, y] = fwd([q.x, q.y]);
          const hs = s.id === shapeId ? (['o', 'i'] as Which[]).flatMap((w) => (q[w] ? [<circle key={`h${s.id}${i}${w}`} cx={lin(q[w]!, [q.x, q.y])[0]} cy={lin(q[w]!, [q.x, q.y])[1]} r={11 * k} className="mhit handle" />] : [])) : [];
          return [<circle key={`${s.id}${i}`} cx={x} cy={y} r={11 * k} className={`mhit ${hot?.k === 'pt' && hot.alt ? 'alt' : ''}`} />, ...hs];
        })) : draft && draft.pts.length >= 3 ? <circle cx={fwd([draft.pts[0].x, draft.pts[0].y])[0]} cy={fwd([draft.pts[0].x, draft.pts[0].y])[1]} r={11 * k} className="mhit first" /> : null}
      </svg>
    </>
  );
};

/** stop drawing a shape: it closes (dropping a point doubled by a double-click), or is gone when it has fewer than 3 points */
function finish(layerId: string, maskId: string, s: { id: string; pts: MaskPoint[] } | undefined) {
  store.set({ maskDraw: null });
  if (!s) return;
  const pts = s.pts.filter((p, i) => !i || Math.hypot(p.x - s.pts[i - 1].x, p.y - s.pts[i - 1].y) > 1);
  if (pts.length < 3) return removeShape(layerId, maskId, s.id);
  if (pts.length !== s.pts.length) editTopology(layerId, maskId, s.id, () => pts);
}
