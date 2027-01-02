// The third view: the scene from one of its sides, without perspective, to put right what a picture leaves open. A picture says on which
// line of sight a corner lies, not how far along it. A shape is moved freely (src/core/resolve/place.ts), with only what stands on it, and catches
// its line of sight: along that it grows with its distance, which the picture cannot tell. A corner of the selected shape is put where it is on its
// line, and the shape and the camera are solved to that (src/core/resolve/pins.ts). Objects and cameras move here too.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lookAt, shift } from '../../core/freeCam';
import { hitScene, matrixOf, meshOf, apply } from '../../core/resolve/objects';
import { homeOf, wholeOf } from '../../core/resolve/moved';
import { againstOf, pinCorner, sightOf } from '../../core/resolve/pins';
import { canSlide } from '../../core/resolve/place';
import { edgeOpen, openings } from '../../core/resolve/open';
import { posOf, seenOn, sizeOf } from '../../core/resolve/report';
import { add, dist, dot, len, mul, sub, type Still } from '../../core/resolve/solve';
import { edgesOf, facesOf, linesOf, ownPoints, type FreeCam, type PocScene, type Pt, type Shape, type Shot, type V3 } from '../../core/resolve/types';
import { useStore } from '../store';
import { toast } from '../toast';
import { useHands, type Look, type Plan, type Spot } from '../hands';
import { act, awayOf, choose, cornerPins, measured, moveCam, nameOfShot, openMenu, pc, point, placeShape, sceneNow, slidePoint, slideShape, takes, useChosen, useHue, usePc, type Item } from './state';
import { backSide, BandBox, clicked, faceOver, litAt, onSight, otherAt, Picked, pointAt, takeBand, targetAt, type Aim, type Band } from './pick';
import { sizeCanvas, useBlockout, useBox } from './PicturePane';
import { useThrown } from './ScenePane';
import { cornerAt, DrawGhost, drawDown, drawing, drawMove, drawUp, Gizmo, gizAt, holdObject, measureAt, pull, type Grab } from './tools';
import { coneOf, CONE, itemsOf, makeSide, pointsOf, sideAxes, SIDES, type SideName, type View } from './view';

type Drag =
  | { kind: 'pan'; x: number; y: number; c: V3 }
  /** a shape: `h` is where it is solved to be, at the place it was taken hold of, and `off` how far it was moved from there. `far`: it can slide along its
   *  line of sight; `t`: how many times as far away it is by now */
  | { kind: 'slide'; id: string; shot: Shot | null; h: V3; off: V3; far: boolean; t: number; dx: number; dy: number; line: boolean }
  /** `moved`: it could go somewhere */
  | { kind: 'corner'; p: string; q: string; shot: string; still: Still; dx: number; dy: number; moved: boolean; told: boolean }
  /** a point along its side: from `dx, dy` off the pointer */
  | { kind: 'along'; p: string; at: (x: number, y: number) => V3 | null; dx: number; dy: number; told: boolean }
  | { kind: 'cam'; target: string; x: number; y: number }
  | { kind: 'aim'; target: string; at: V3 }
  | { kind: 'band'; x: number; y: number; add: boolean }
  | { kind: 'obj'; g: Grab } | { kind: 'draw' } | { kind: 'measure' };
/** what a press here would do. `view`: it moves the view itself */
interface Act extends Plan<Drag> { view?: boolean }
type Hold = { look?: Look; drag: () => Drag | null } | null;

/** the nearest place on a segment: its distance in pixels and how far along it is */
const onSeg = (a: Pt, b: Pt, x: number, y: number) => { const ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1))); return { t, d: Math.hypot(a[0] + t * ux - x, a[1] + t * uy - y) }; };
/** how many times as far from the eye as `p` the place on their line is that is nearest to a pixel (null: the line runs into the screen) */
function alongSight(v: View, eye: V3, p: V3, x: number, y: number): number | null {
  const a = v.px(eye)!, b = v.px(p)!, ux = b[0] - a[0], uy = b[1] - a[1], l = Math.hypot(ux, uy);
  if (l < Math.max(14, (0.07 * dist(p, eye)) / v.scale(p))) return null;
  return ((x - a[0]) * ux + (y - a[1]) * uy) / (l * l);
}
/** where a shape is taken hold of (null: it is not under the pointer) */
function holdOf(v: View, sc: PocScene, s: Shape, x: number, y: number): V3 | null {
  const pos = posOf(sc), r = v.ray(x, y)!, hit = hitScene({ ...sc, shapes: [s] }, r.o, r.d, { objects: false, floor: false });
  if (hit) return hit.at;
  let best: V3 | null = null, bd = 8;
  for (const [i, j] of edgesOf(s)) {
    const a = pos.get(s.pts[i]), b = pos.get(s.pts[j]);
    if (!a || !b) continue;
    const { t, d } = onSeg(v.px(a)!, v.px(b)!, x, y);
    if (d < bd) { bd = d; best = add(a, mul(sub(b, a), t)); }
  }
  return best;
}
/** how near, in pixels, its line of sight (or the place it is solved to be) catches a shape that is dragged */
const CATCH = 10;
const END_ON = 'From this side you look along its line of sight. Take another side, such as Top';

export const OrthoPane: React.FC<{ sc: PocScene; shot: Shot | null }> = ({ sc, shot }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const box = useBox(wrap);
  const gpu = useBlockout(wrap);
  const side = usePc((s) => s.side), tool = usePc((s) => s.tool), sel = usePc((s) => s.sel), draft = usePc((s) => s.draft), gizmo = usePc((s) => s.gizmo), thrown = usePc((s) => s.thrown);
  const W = useStore((s) => s.project.width), H = useStore((s) => s.project.height);
  const [hover, setHover] = useState<Pt | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [held, setHeld] = useState<{ id: string; at: Pt } | null>(null); // (what is being dragged, for its label)
  const aimNow = useRef<Aim | null>(null);

  // the front is the side the pictures were taken from; it does not flip while a camera near a corner of the room is solved
  const turn = useRef<{ id: string; q: number } | null>(null), pan = sc.shots.find((s) => s.cam)?.cam?.pan;
  if (pan !== undefined) { const want = pan / (Math.PI / 2), was = turn.current; if (was?.id !== sc.id || Math.abs(((((want - was.q + 2) % 4) + 4) % 4) - 2) > 0.7) turn.current = { id: sc.id, q: Math.round(want) }; }
  const quarter = turn.current?.id === sc.id ? turn.current.q : 0;
  const axes = useMemo(() => sideAxes(side, quarter), [side, quarter]);

  // each side keeps its own place and zoom; the first look takes everything in
  const [views, setViews] = useState<Record<string, { c: V3; k: number }>>({});
  const key = `${sc.id} ${side} ${quarter}`;
  const fitted = (): { c: V3; k: number } | null => {
    const all: V3[] = [...posOf(sc).values(), ...sc.shots.flatMap((s) => (s.cam ? [s.cam.pos] : [])), ...sc.angles.map((a) => a.cam.pos)];
    for (const o of sc.objects) { const s = sc.solids.find((x) => x.id === o.solid), m = matrixOf(o); if (s) { const l = meshOf(s).lines; for (let i = 0; i < l.length; i += 3) all.push(apply(m, l[i], l[i + 1], l[i + 2])); } }
    if (!all.length || !box.w) return null;
    const span = (a: V3) => { const v = all.map((p) => dot(p, a)); return [Math.min(...v), Math.max(...v)]; }, x = span(axes.r), y = span(axes.u), z = span(axes.d), mid = (s: number[]) => (s[0] + s[1]) / 2;
    return { c: add(add(mul(axes.r, mid(x)), mul(axes.u, mid(y))), mul(axes.d, mid(z))), k: Math.max(4, Math.min(2000, Math.min((box.w - 70) / Math.max(0.5, x[1] - x[0]), (box.h - 84) / Math.max(0.5, y[1] - y[0])))) };
  };
  const seen = views[key] ?? fitted() ?? { c: [0, 0, 1] as V3, k: 60 };
  const solved = sc.points.some((p) => p.pos) || sc.objects.length > 0;
  useLayoutEffect(() => { if (!views[key] && solved && box.w) { const f = fitted(); if (f) setViews((s) => ({ ...s, [key]: f })); } }); // eslint-disable-line react-hooks/exhaustive-deps
  const v = useMemo(() => makeSide(axes, seen.c, seen.k, Math.max(1, box.w), Math.max(1, box.h)), [axes, seen.c[0], seen.c[1], seen.c[2], seen.k, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useRef({ v, sc, shot, seen, key, fitted }); live.current = { v, sc, shot, seen, key, fitted };
  const setView = (f: (s: { c: V3; k: number }) => { c: V3; k: number }) => { const { key: k, seen: now } = live.current; setViews((s) => ({ ...s, [k]: f(s[k] ?? now) })); };

  const { items: chosen_, shape: selShape, ids } = useChosen(sc);
  const items = useMemo(() => itemsOf(sc, { shapes: true, alpha: 1, bare: !thrown, sel: ids }), [sc, ids, thrown]), hue = useHue();
  const pic = useThrown(shot, thrown);
  useLayoutEffect(() => {
    if (!gpu || !box.w) return;
    const k = sizeCanvas(gpu.canvas, box.w, box.h);
    gpu.draw({ items, vp: v.vp!, eye: v.cam!.pos, frame: { x: 0, y: 0, w: box.w * k, h: box.h * k }, picture: pic });
  }, [gpu, items, v, pic, box.w, box.h]);

  const pos = useMemo(() => posOf(sc), [sc]), solvedAt = useMemo(() => posOf(homeOf(sc)), [sc]), open = useMemo(() => openings(sc), [sc]);
  const sight = selShape ? sightOf(sc, selShape, shot?.id) : null;
  const picking = useRef({ selShape, sight }); picking.current = { selShape, sight };

  /** the camera that can be moved here: a picture's while its tool is on, or the selected one of one's own */
  const camNow = (): { target: string; c: FreeCam } | null => {
    const u = pc.get(), { sc: s, shot: h } = live.current;
    if (u.tool === 'camera') return h?.cam ? { target: `shot:${h.id}`, c: h.cam } : null;
    const a = u.tool === 'select' && u.sel?.kind === 'angle' ? s.angles.find((x) => x.id === u.sel!.id) : null;
    return a ? { target: a.id, c: a.cam } : null;
  };
  const aimOf = (c: FreeCam): V3 => coneOf(c, 1, 92 / seen.k).slice(1).reduce((a, p) => add(a, mul(p, 0.25)), [0, 0, 0] as V3);
  /** the corner of the selected shape under the pointer: of two behind each other, one that is marked on the picture, then the nearer */
  const dotAt = (x: number, y: number): string | null => {
    const { selShape: s, sight: h } = picking.current;
    if (!s) return null;
    const P = posOf(live.current.sc), Q = s.pts.flatMap((p) => { const at = P.get(p); return at ? [live.current.v.px(at)!] : []; }), ext = [0, 1].map((i) => Math.max(...Q.map((q) => q[i])) - Math.min(...Q.map((q) => q[i]))).sort((a, b) => a - b);
    // (a small shape keeps room between its corners to be taken as a whole)
    const r = Math.max(4, Math.min(9, ext[0] > 6 ? ext[0] / 3 : ext[1] / 5));
    const c = s.pts.flatMap((p) => { const at = P.get(p), q = at && live.current.v.px(at); return q && Math.hypot(q[0] - x, q[1] - y) < r ? [{ p, rank: (h?.marks[p] ? 0 : 1000) + dot(at!, live.current.v.dir!) }] : []; });
    return c.sort((a, b) => a.rank - b.rank)[0]?.p ?? null;
  };

  const pickAt_ = (el: Element) => el.closest('[data-pick]')?.getAttribute('data-pick') ?? '', shotAt = (el: Element) => /^shot:(.*)/.exec(pickAt_(el))?.[1] ?? null;
  const calm = () => { const u = pc.get(); return u.tool === 'select' && !u.draft; };
  /** a camera that can be moved: with its tool on, the picture's, wherever it is taken hold of; else one of one's own that is under the pointer */
  const rigUnder = ({ x, y, el }: Spot): Hold => {
    const u = pc.get(), { v: vw } = live.current, cam = camNow(), on = pickAt_(el), other = otherAt(el);
    if (cam) {
      const aim = aimOf(cam.c), q = vw.px(aim)!, at = vw.px(cam.c.pos)!;
      if (Math.hypot(q[0] - x, q[1] - y) < 11 && Math.hypot(q[0] - at[0], q[1] - at[1]) > 12) return { look: 'pivot', drag: () => { pc.set({ busy: true }); return { kind: 'aim', target: cam.target, at: aim }; } };
      if (u.tool === 'camera' || on === `angle:${cam.target}` || Math.hypot(at[0] - x, at[1] - y) < 12) return { drag: () => { pc.set({ busy: true }); return { kind: 'cam', target: cam.target, x, y }; } };
    }
    return u.tool === 'select' && other?.kind === 'angle' ? { drag: () => { choose(other); pc.set({ busy: true }); return { kind: 'cam', target: other.id, x, y }; } } : null;
  };
  /** what a drag takes hold of here: a handle of the selected object, a camera, the corner that is selected, a shape, an object */
  const under = (p: Spot): Hold => {
    const { x, y, el } = p, u = pc.get(), { v: vw, sc: s, shot: open } = live.current, { selShape: mine, sight: h } = picking.current, giz = gizAt(el), rig = giz ? null : rigUnder(p);
    const obj = (id: string, handle: string) => (): Drag | null => { const g = holdObject(vw, s, id, handle, x, y); return g && { kind: 'obj', g }; };
    if (giz && u.sel?.kind === 'object') return { drag: obj(u.sel.id, giz) };
    if (rig) return rig;
    // (a corner bends the camera, and all that is solved from it: only one that is selected is taken, else its shape is)
    const c = takes('point') ? dotAt(x, y) : null, q = c && h?.cam && u.sel?.kind === 'point' && u.sel.id === c ? againstOf(s, c) : null;
    if (c && q) return { drag: () => { const P = posOf(homeOf(s)), at = vw.px(P.get(c)!)!; return { kind: 'corner', p: c, q, shot: h!.id, still: { shot: h!.id, at: [...h!.cam!.pos], p: q, far: dist(P.get(q)!, h!.cam!.pos) }, dx: at[0] - x, dy: at[1] - y, moved: false, told: false }; } };
    const P_ = posOf(s), dot_ = c || !takes('point') ? null : pointAt(s, aimNow.current!, vw, P_, x, y);
    if (dot_) return { drag: () => { const q = vw.px(P_.get(dot_.p)!)!; choose({ kind: 'point', id: dot_.p }); pc.set({ busy: true }); return { kind: 'along', ...dot_, dx: q[0] - x, dy: q[1] - y, told: false }; } };
    if (!takes('object')) return null;
    const r = vw.ray(x, y)!, hit = hitScene(s, r.o, r.d, { shapes: false, floor: false }), first = hit?.obj && u.sel?.id === hit.obj;
    if (first) return { drag: obj(hit!.obj!, 'b0') };
    // the selected shape comes first, also where a smaller one lies on it
    const slide = (z: Shape, g: V3) => ({
      drag: (): Drag => {
        const at = vw.px(g)!, off: V3 = z.moved ?? [0, 0, 0];
        if (z.id !== mine?.id) choose({ kind: 'shape', id: z.id });
        pc.set({ busy: true });
        return { kind: 'slide', id: z.id, shot: sightOf(s, z, open?.id), h: sub(g, off), off, far: canSlide(wholeOf(s), z.id), t: 1, dx: at[0] - x, dy: at[1] - y, line: false };
      },
    });
    const g = mine && holdOf(vw, s, mine, x, y);
    if (mine && g) return slide(mine, g);
    const t = targetAt(s, aimNow.current!, x, y, false)?.it, z = t && s.shapes.find((k) => k.id === (t.kind === 'shape' ? t.id : t.of)), g2 = z && holdOf(vw, s, z, x, y);
    return t?.kind === 'object' ? { drag: obj(t.id, 'b0') } : z && g2 ? slide(z, g2) : null;
  };
  const plan = (p: Spot): Act => {
    const { x, y, el, k } = p, u = pc.get(), { v: vw } = live.current, view: Act = { look: 'grab', view: true, hover: true, drag: () => ({ kind: 'pan', x, y, c: live.current.seen.c }) };
    if (u.menu) return { look: 'plain' };
    if (p.button || k.space || k.cmd) return view;
    if (u.tool === 'camera') { const r = rigUnder(p); return r ? { look: 'grab', ...r } : { look: 'no' }; }
    if (u.tool === 'box' || u.tool === 'poly') return { look: drawing() ? 'grabbing' : 'place', now: true, drag: () => (drawDown(vw, x, y) ? { kind: 'draw' } : null) };
    if (u.tool === 'measure') return { look: 'place', now: true, drag: () => ({ kind: 'measure' }) };
    if (u.tool !== 'select') return { look: 'no' }; // (corners are marked on a picture)
    // (with Shift a rectangle can start anywhere)
    const h = calm() && (!k.shift || gizAt(el)) && !shotAt(el) ? under(p) : null;
    if (h) return { look: 'grab', ...h };
    return { look: k.shift ? 'add' : shotAt(el) ? 'open' : 'select', drag: () => ({ kind: 'band', x, y, add: k.shift }) };
  };
  const click = (p: Spot) => {
    const { x, y, el, k } = p, rig = shotAt(el);
    if (!calm() || (!p.menu && (p.button || k.space || k.cmd))) return;
    if (rig) { if (p.menu) openMenu({ kind: 'shot', id: rig }, p.cx, p.cy); else pc.set({ shot: rig }); } else clicked(live.current.sc, aimNow.current!, x, y, { shiftKey: k.shift, clientX: p.cx, clientY: p.cy }, p.menu, otherAt(el));
  };
  const rest = (p: Spot | null, now: Act | null) => {
    if (!p) { setHover(null); point(null); return; }
    const { x, y, el, k } = p;
    setHover(calm() || k.cmd || k.space ? null : [x, y]);
    drawMove(live.current.v, x, y, false);
    // what a click here would select
    point(calm() && !now!.view && now!.look !== 'plain' && !shotAt(el) && !gizAt(el) ? litAt(live.current.sc, aimNow.current!, x, y, k.shift, otherAt(el)) : null, 'side');
  };
  const move = (d: Drag, { x, y, k: k_ }: Spot): Look | void => {
    const u = pc.get(), { v: vw, sc: s } = live.current;
    if (u.hot) point(null);
    if (d.kind === 'band') { setBand({ a: [d.x, d.y], b: [x, y] }); return; }
    if (d.kind === 'measure') { setHover([x, y]); return; }
    if (d.kind === 'draw') { setHover([x, y]); drawMove(vw, x, y, true); return; }
    const say = (o: { told: boolean }, t: string) => { if (!o.told) toast(t); o.told = true; };
    const inPlane = (dx: number, dy: number): V3 => add(mul(axes.r, dx / seen.k), mul(axes.u, -dy / seen.k));
    if (d.kind === 'pan') {
      setView((q) => ({ k: q.k, c: sub(d.c, inPlane(x - d.x, y - d.y)) }));
    } else if (d.kind === 'slide') {
      const mine = s.shapes.find((q) => q.id === d.id);
      if (!mine) return;
      const eye = d.shot?.cam?.pos, P: Pt = [x + d.dx, y + d.dy], t0 = eye ? alongSight(vw, eye, d.h, ...P) : null, t = t0 === null ? null : Math.max(0.05, Math.min(20, t0));
      const on = eye && t !== null ? add(eye, mul(sub(d.h, eye), t)) : null, near = (p: V3 | null) => { const q = !k_.alt && p && vw.px(p); return !!q && Math.hypot(q[0] - P[0], q[1] - P[1]) < CATCH; };
      const k = d.far && t !== null ? t : 1, base = d.far && on ? on : d.h, b = vw.px(base)!, z = vw.dir!;
      // on its line of sight; where its distance is known, in the place it is solved to be, else straight over or under that line; else anywhere
      d.line = d.far && near(on);
      let by: V3 = d.line || (!d.far && near(d.h)) ? [0, 0, 0] : inPlane(...((): [number, number] => { const l = !d.far && near(on) ? ((d.line = true), vw.px(on!)!) : P; return [l[0] - b[0], l[1] - b[1]]; })());
      // (what stands on something is not lifted off it by a shaky hand)
      if (mine.on && !k_.alt && !z[2] && Math.abs(by[2]) * seen.k < CATCH) by = [by[0], by[1], 0];
      // (how far it was moved into or out of the screen, in another view, stays)
      placeShape(d.id, d.shot?.id ?? null, k / d.t, add(by, mul(z, dot(d.off, z))));
      d.t = k;
      setHeld({ id: d.id, at: [x, y] });
    } else if (d.kind === 'along') {
      const at = d.at(x + d.dx, y + d.dy);
      if (at) slidePoint(d.p, at); else say(d, 'From this side you look along the side it is on. Take another view, such as Top');
    } else if (d.kind === 'corner') {
      const h = s.shots.find((q) => q.id === d.shot), P = posOf(homeOf(s)), at = P.get(d.p), q = P.get(d.q);
      if (!h?.cam || !at || !q) return;
      // a held camera leaves a right-angled shape no choice: each of its corners is where its line of sight has it. Only a tilted plane can give
      const mine = s.shapes.find((z) => z.pts.includes(d.p)), tight = h.hold === 'camera' && !(mine?.kind === 'plane' && mine.lie === 'any');
      const eye = h.cam.pos, base = dist(q, eye) || 1, how = { merge: `poc-pin-${d.p}`, solve: 'quick' as const, still: d.still };
      if (k_.alt) {
        // off its line: the mark on the picture goes along
        const c = vw.px(at)!, to = add(at, inPlane(x + d.dx - c[0], y + d.dy - c[1])), m = seenOn(h, to);
        if (!m) return;
        if (!d.moved) { d.moved = true; pc.set({ busy: true, sel: { kind: 'point', id: d.p } }); }
        act('Put a corner', (z) => { z.shots.find((k) => k.id === h.id)!.marks[d.p] = m; if (tight) z.pins = z.pins?.filter((g) => !(g.corner && g.p === d.p)); else pinCorner(z as PocScene, d.p, d.q, h.id, dist(to, eye) / base); }, how);
      } else {
        if (tight) { say(d, 'The camera is held, and seen from there this corner can only be here. Release the camera, drag the whole shape, or hold ⌥ to move the corner’s mark along'); return; }
        const t = alongSight(vw, eye, at, x + d.dx, y + d.dy);
        if (t === null) { say(d, END_ON); return; }
        if (!d.moved) { d.moved = true; pc.set({ busy: true, sel: { kind: 'point', id: d.p } }); }
        act('Put a corner', (z) => pinCorner(z as PocScene, d.p, d.q, h.id, (Math.max(0.2, Math.min(5, t)) * dist(at, eye)) / base), how);
      }
      setHeld({ id: d.p, at: [x, y] });
    } else if (d.kind === 'cam') { const m = inPlane(x - d.x, y - d.y); d.x = x; d.y = y; moveCam(d.target, (c) => shift(c, m)); } else if (d.kind === 'aim') {
      const q = vw.px(d.at)!, to = add(d.at, inPlane(x - q[0], y - q[1]));
      // (from above only the way it faces changes, not how far it looks up or down)
      moveCam(d.target, (c) => (vw.dir![2] ? { ...c, pan: Math.atan2(-(to[0] - c.pos[0]), to[1] - c.pos[1]) } : lookAt(c, to)));
    } else if (d.kind === 'obj') pull(vw, d.g, x, y, k_.shift, k_.alt);
    if (d.kind === 'aim') return 'pivot';
  };
  const up = (d: Drag, { x, y }: Spot, gone: boolean) => {
    setHeld(null);
    if (d.kind === 'draw') drawUp();
    else if (d.kind === 'band') { setBand(null); if (!gone) takeBand(live.current.sc, aimNow.current!, { a: [d.x, d.y], b: [x, y] }, undefined, d.add); } else if (d.kind === 'measure') { if (!gone) measureAt(live.current.v, live.current.sc, x, y); } else if (d.kind === 'slide') {
      if (d.far && d.shot) {
        const shot_ = d.shot.id;
        // the lowest corner is the floor again: the views go along, so nothing jumps
        const z = () => sceneNow()?.shots.find((h) => h.id === shot_)?.cam?.pos[2] ?? 0, was = z();
        slideShape(d.id, shot_, 1, { end: true });
        const dz = z() - was, u = pc.get(), up_ = (p: V3): V3 => [p[0], p[1], p[2] + dz];
        if (Math.abs(dz) > 1e-9) { setViews((s) => Object.fromEntries(Object.entries(s).map(([k, q]) => [k, k.startsWith(`${sc.id} `) ? { ...q, c: up_(q.c) } : q]))); pc.set({ pivot: up_(u.pivot), view: u.view && { ...u.view, pos: up_(u.view.pos) } }); }
      }
    } else if (d.kind === 'along') slidePoint(d.p, [0, 0, 0], true); else if (d.kind === 'corner' && d.moved) act('Put a corner', () => {}, { merge: `poc-pin-${d.p}`, solve: 'warm', still: d.still });
    if (pc.get().busy) pc.set({ busy: false });
  };
  const drag = useHands<Drag, Act>(wrap, {
    plan, click, rest, move, up,
    press: (p) => { if (!pc.get().menu) return false; pc.set({ menu: null }); return !p.menu; }, // (a press beside an open menu only closes it)
    pan: (dx, dy) => { const { r, u } = axesNow.current; setView((q) => ({ k: q.k, c: add(q.c, add(mul(r, -dx / q.k), mul(u, dy / q.k))) })); },
    // what is under the pointer stays there
    zoom: (by, p) => { const { r, u } = axesNow.current, el = wrap.current!, x = p.x - el.clientWidth / 2, y = el.clientHeight / 2 - p.y; setView((q) => { const k = Math.max(4, Math.min(4000, q.k * by)), m = 1 / q.k - 1 / k; return { k, c: add(q.c, add(mul(r, x * m), mul(u, y * m))) }; }); },
  });
  useEffect(() => {
    const fit = () => { const f = live.current.fitted(); if (f) setView(() => f); };
    window.addEventListener('poc-fit', fit);
    return () => window.removeEventListener('poc-fit', fit);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const axesNow = useRef(axes); axesNow.current = axes;

  // ---- what is drawn
  const step = [0.01, 0.05, 0.1, 0.5, 1, 5, 10].find((s) => s * seen.k >= 16) ?? 50;
  const rules = useMemo(() => {
    const out: React.ReactNode[] = [], line = (a: V3, n: number, len: number, across: boolean, i: number) => {
      const at = Math.round(n / step) * step, whole = Math.abs(at - Math.round(at)) < 1e-6, zero = Math.abs(at) < 1e-6, p = across ? len / 2 + (at - dot(seen.c, a)) * seen.k : len / 2 - (at - dot(seen.c, a)) * seen.k;
      const c = `${whole || step >= 1 ? 'm' : ''} ${zero && a[2] ? 'floor' : ''}`;
      out.push(across ? <line key={`x${i}`} className={c} x1={p} x2={p} y1={0} y2={box.h} /> : <line key={`y${i}`} className={c} x1={0} x2={box.w} y1={p} y2={p} />);
    };
    for (const [a, len, across] of [[axes.r, box.w, true], [axes.u, box.h, false]] as const) { const m = dot(seen.c, a), n = len / seen.k / 2; for (let i = Math.ceil((m - n) / step); i <= Math.floor((m + n) / step); i++) line(a, i * step, len, across, i); }
    return out;
  }, [axes, seen.c[0], seen.c[1], seen.c[2], seen.k, box.w, box.h, step]); // eslint-disable-line react-hooks/exhaustive-deps

  const shapes = sc.shapes.flatMap((s) => {
    const q = s.pts.map((p) => { const at = pos.get(p); return at ? v.px(at)! : null; });
    if (q.some((p) => !p)) return [];
    // the smaller lies over the larger, and one seen from its edge over all
    const Q = q as Pt[], area = (f: Pt[]) => Math.abs(f.reduce((a, p, i) => { const n = f[(i + 1) % f.length]; return a + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
    return [{ s, q: Q, size: Math.max(...facesOf(s).map((f) => area(f.pts.map((p) => Q[s.pts.indexOf(p)])))) }];
  }).sort((a, b) => b.size - a.size);
  const aim: Aim = {
    spot: (p) => { const at = pos.get(p); return at ? v.px(at) : null; }, line: (a, b) => [a, b], corner: dotAt, on: (a, b, x, y) => { const p = pos.get(a), q = pos.get(b), r = v.ray(x, y); return p && q && r ? { at: onSight(p, q, r) } : {}; }, behind: (p, q, _x, _y, s) => !!q && backSide(s, p, q, pos, v.cam!.pos),
    px: v.px,
    face: (x, y, bare) => { const u = faceOver(v, sc, shapes, x, y); if (u || bare) return u; const r = v.ray(x, y)!, h = hitScene(sc, r.o, r.d, { shapes: false, floor: false }); return h?.obj ? { it: { kind: 'object', id: h.obj }, at: h.at, n: h.n } : null; },
  };
  aimNow.current = aim;
  const cam = camNow(), eye = sight?.cam?.pos, pins = cornerPins(sc);
  const rigs = [
    ...sc.shots.filter((s) => s.cam).map((s) => ({ key: `shot:${s.id}`, c: s.cam!, a: s.w / s.h, name: nameOfShot(sc, s), on: s.id === shot?.id, own: false })),
    ...sc.angles.map((a) => ({ key: `angle:${a.id}`, c: a.cam, a: W / H, name: a.name, on: sel?.id === a.id, own: true })),
  ];
  const ray = (p: V3) => { const a = v.px(eye!)!, b = v.px(p)!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); return l < 6 ? null : { x1: a[0], y1: a[1], x2: a[0] + ((b[0] - a[0]) / l) * 4000, y2: a[1] + ((b[1] - a[1]) / l) * 4000 }; };
  const fromAt = draft?.kind === 'measure' && pos.get(draft.from) ? v.px(pos.get(draft.from)!) : null, near = tool === 'measure' && hover ? cornerAt(v, sc, hover[0], hover[1]) : null;
  const d = drag.current, grabbed = held && eye && d?.kind === 'slide' && d.line ? d.h : null;
  const away = held && selShape ? awayOf(sc, selShape, shot?.id) : null;
  const text = tool === 'camera' ? (cam ? 'drag: move the picture’s camera · its ring: where it looks' : 'this picture has no camera yet') : tool === 'plane' || tool === 'cube' ? 'corners are marked on a picture' : sel?.kind === 'angle' ? 'drag the camera, or its ring: where it looks' : sel?.kind === 'object' ? 'drag it, or its handles' : sel?.kind === 'point' && !selShape ? 'drag the point along its side' : sel?.kind === 'point' ? 'drag the corner: the camera and the scene follow (⌥: off its line)' : 'hold ⌘: move the view · drag a shape: move it (⌥: no snapping) · click a corner, then drag that';
  return (
    <div ref={wrap} className={`pc-pane pc-ortho t-${tool}`} onContextMenu={(e) => e.preventDefault()}>
      <svg className="pc-rule" width={box.w} height={box.h}>{rules}</svg>
      <svg className="pc-over" width={box.w} height={box.h}>
        {selShape && eye && tool === 'select' && chosen_.length < 2 ? selShape.pts.map((p) => { const at = solvedAt.get(p), l = at && ray(at); return l && (sight!.marks[p] || held?.id === p) ? <line key={p} className={`pc-sight ${held?.id === p ? 'on' : ''}`} {...l} /> : null; }) : null}
        {grabbed && d?.kind === 'slide' ? (() => { const l = ray(grabbed); return l ? <line className="pc-sight on" {...l} /> : null; })() : null}
        {selShape?.moved && tool === 'select' ? (() => {
          const q = selShape.pts.map((p) => { const at = solvedAt.get(p); return at ? v.px(at) : null; });
          return q.every(Boolean) ? <g className="pc-home">{edgesOf(selShape).map(([a, b], i) => <polyline key={i} points={pointsOf([q[a]!, q[b]!])} />)}</g> : null;
        })() : null}
        {shapes.map(({ s, q }) => (
          <g key={s.id} className={`pc-shape ${ids.has(s.id) ? 'on' : chosen_.length < 2 && selShape?.id === s.id ? 'of' : ''} ${s.color ? 'hued' : hue(s) ? 'toned' : ''}`} style={hue(s) ? ({ '--c': hue(s) } as React.CSSProperties) : undefined} data-pick={`shape:${s.id}`}>
            {facesOf(s).map((f, i) => <polygon key={i} points={pointsOf(f.pts.map((p) => q[s.pts.indexOf(p)]))} />)}
            {edgesOf(s).map(([a, b], i) => <g key={i} className={edgeOpen(open, s, a, b) ? 'open' : ''}><polyline className="fat" points={pointsOf([q[a], q[b]])} /><polyline points={pointsOf([q[a], q[b]])} /></g>)}
            <title>{s.name}</title>
          </g>
        ))}
        {rigs.map((g) => {
          const p = coneOf(g.c, g.a, 40 / seen.k).map((x) => v.px(x)!), me = cam && (cam.target === g.key.slice(g.key.indexOf(':') + 1) || cam.target === g.key), aim = me ? v.px(aimOf(g.c))! : null;
          return (
            <g key={g.key} className={`pc-rig ${g.on ? 'on' : ''} ${g.own ? 'own' : ''} ${me ? 'mine' : ''}`} data-pick={g.key}>
              {CONE.map(([a, b], i) => <React.Fragment key={i}><line className="fat" x1={p[a][0]} y1={p[a][1]} x2={p[b][0]} y2={p[b][1]} /><line x1={p[a][0]} y1={p[a][1]} x2={p[b][0]} y2={p[b][1]} /></React.Fragment>)}
              {aim && Math.hypot(aim[0] - p[0][0], aim[1] - p[0][1]) > 12 ? <><line x1={p[0][0]} y1={p[0][1]} x2={aim[0]} y2={aim[1]} strokeDasharray="3 3" /><circle className="aim" cx={aim[0]} cy={aim[1]} r={6} /></> : null}
              <text x={p[0][0] + 8} y={p[0][1] - 6}>{g.name}</text>
            </g>
          );
        })}
        {sc.measures.map((m) => { const a = pos.get(m.a), b = pos.get(m.b); if (!a || !b) return null; const p = v.px(a)!, q = v.px(b)!; return <g key={m.id} className={`pc-len ${m.len ? 'set' : ''} ${sel?.id === m.id ? 'on' : ''}`} data-pick={`measure:${m.id}`}><line className="fat" x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} /><line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} /><text x={(p[0] + q[0]) / 2} y={(p[1] + q[1]) / 2 - 6} textAnchor="middle">{measured(sc, m.a, m.b)!.toFixed(2)} m</text></g>; })}
        {selShape && tool === 'select' ? selShape.pts.map((p) => {
          const at = solvedAt.get(p), now = pos.get(p), q = now && v.px(now), g = pins.find((x) => x.p === p), Q = g && solvedAt.get(g.q), o = g && sc.shots.find((h) => h.id === g.shot)?.cam?.pos;
          if (!q || !at) return null;
          // where it was put, when the rest does not let it get there
          const to = g && Q && o && !selShape.moved ? v.px(add(o, mul(sub(at, o), (g.k * dist(Q, o)) / (dist(at, o) || 1))))! : null;
          return (
            <g key={p} className={`pc-corner-dot ${sel?.id === p || held?.id === p ? 'on' : ''} ${g ? 'put' : ''}`}>
              {to && Math.hypot(to[0] - q[0], to[1] - q[1]) > 3 ? <><line x1={q[0]} y1={q[1]} x2={to[0]} y2={to[1]} /><circle className="to" cx={to[0]} cy={to[1]} r={4} /></> : null}
              {g ? <circle className="ring" cx={q[0]} cy={q[1]} r={8} /> : null}<circle className="dot" cx={q[0]} cy={q[1]} r={4.5} />
              <title>{g ? 'put by hand: the shape and the camera are solved to it' : 'click it, then drag: this corner is really here on its line of sight'}</title>
            </g>
          );
        }) : null}
        {ownPoints(sc).map((p) => { const at = linesOf(sc, p).length ? pos.get(p) : null, q = at && v.px(at); return q ? <circle key={p} className="pc-own" cx={q[0]} cy={q[1]} r={3.5} /> : null; })}
        {tool === 'measure' ? [...pos].map(([id, p]) => { const q = v.px(p)!; return <circle key={id} className={`pc-corner ${near === id ? 'on' : ''}`} cx={q[0]} cy={q[1]} r={near === id ? 6 : 3.5} />; }) : null}
        {fromAt && hover ? <g className="pc-ghost"><line className="tail" x1={fromAt[0]} y1={fromAt[1]} x2={hover[0]} y2={hover[1]} /></g> : null}
        {band ? <BandBox sc={sc} aim={aim} band={band} /> : null}
        {tool === 'select' ? <Picked sc={sc} aim={aim} v={v} pane="side" /> : null}
        <DrawGhost v={v} hover={hover} />
        {sel?.kind === 'object' && tool === 'select' ? <Gizmo v={v} sc={sc} id={sel.id} mode={gizmo} /> : null}
        {held && away && selShape ? <text className="pc-say" textAnchor={held.at[0] > box.w - 260 ? 'end' : 'start'} x={held.at[0] + (held.at[0] > box.w - 260 ? -16 : 16)} y={Math.max(16, held.at[1] - 12)}>{selShape.name}: {selShape.moved ? `${(100 * len(selShape.moved)).toFixed(1)} cm from ${d?.kind === 'slide' && d.far ? 'its line of sight' : 'where the marks have it'}` : `${away.d.toFixed(2)} m away`} · {sizeOf(sc, selShape, pos)?.map((n) => n.toFixed(2)).join(' × ')} m</text> : null}
      </svg>
      <span className="pc-seg pc-sides" data-ui>{SIDES.map((s) => <button key={s.id} className={side === s.id ? 'on' : ''} title={s.help} onClick={() => pc.set({ side: s.id as SideName })}>{s.name}</button>)}</span>
      {!solved ? <div className="pc-empty3d"><L.Square /><span>The solved scene from its sides appears here.</span></div> : null}
      <div className="pc-hud"><span className="dim">{text}</span><span className="grow" /><span className="dim">grid {step < 1 ? `${Math.round(step * 100)} cm` : `${step} m`}</span></div>
    </div>
  );
};
