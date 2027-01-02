// The 3D side: the solved scene and its blocking, turned about freely or seen through a camera (a picture's, or one of one's own, which
// moving about then moves). The pictures' cameras stand in it as frames. The open picture can be thrown onto the surfaces: from a new
// angle that is the first look at what it would show.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { arc, basis, look, slide, withLens } from '../../core/freeCam';
import { bulgeOf } from '../../core/resolve/bulge';
import { hitScene } from '../../core/resolve/objects';
import { add, dist, dot, mul, sub } from '../../core/resolve/solve';
import { posOf } from '../../core/resolve/report';
import { linesOf, ownPoints, type FreeCam, type PocScene, type Pt, type Shot, type V3 } from '../../core/resolve/types';
import { useStore } from '../store';
import { fineOf, TURNS, turnOf, useHands, type Plan, type Spot, type Turn } from '../hands';
import { toast } from '../toast';
import { choose, firstView, imageOf, measured, moveCam, nameOfShot, openMenu, pc, point, sceneNow, slidePoint, takes, throughCam, useChosen, usePc, type Item } from './state';
import { aimOf, BandBox, clicked, litAt, otherAt, Picked, pointAt, takeBand, type Band } from './pick';
import { nearCam, sizeCanvas, turnCam, useBlockout, useBox } from './PicturePane';
import { cornerAt, DrawGhost, drawDown, drawing, drawMove, drawUp, Gizmo, gizAt, holdObject, measureAt, pull, type Grab } from './tools';
import { camVp, coneOf, CONE, fitFrame, itemsOf, makeView } from './view';

/** the open picture, ready to be thrown onto the scene */
export function useThrown(shot: Shot | null, on: boolean) {
  const [img, set] = useState<{ src: string; i: HTMLImageElement } | null>(null);
  const src = on && shot?.cam ? shot.src : null, bulge = shot ? bulgeOf(shot) : 0;
  useEffect(() => { let live = true; if (src) imageOf(src).then((i) => { if (live) set({ src, i }); }, () => {}); return () => { live = false; }; }, [src]);
  return useMemo(() => (src && img?.src === src && shot?.cam ? { key: src, image: img.i, vp: camVp(shot.cam, shot.w / shot.h), bulge } : null), [src, img, shot?.cam, shot?.w, shot?.h, bulge]);
}

type Drag =
  | { kind: 'band'; x: number; y: number }
  /** the camera moves: how, the keys say (none: as it began). `p`: what a camera of one's own goes around */
  | { kind: 'nav'; x: number; y: number; how: Turn; fixed: boolean; p: V3 }
  /** a point along its side */
  | { kind: 'along'; p: string; at: (x: number, y: number) => V3 | null; dx: number; dy: number }
  | { kind: 'obj'; g: Grab } | { kind: 'draw' } | { kind: 'measure' };

const KEYS = 'hold ⌘: orbit · ⇧ drag: pan · hold ⌥: turn in place · pinch: nearer / farther';

export const ScenePane: React.FC<{ sc: PocScene; shot: Shot | null }> = ({ sc, shot }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const box = useBox(wrap);
  const gpu = useBlockout(wrap);
  const tool = usePc((s) => s.tool), sel = usePc((s) => s.sel), gizmo = usePc((s) => s.gizmo), through = usePc((s) => s.through), view = usePc((s) => s.view), thrown = usePc((s) => s.thrown), draft = usePc((s) => s.draft);
  const W = useStore((s) => s.project.width), H = useStore((s) => s.project.height);
  const [hover, setHover] = useState<Pt | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const solved = sc.shots.some((s) => s.cam);

  // a first look, again when the scene is first solved
  const had = useRef<{ id: string; solved: boolean } | null>(null);
  useEffect(() => {
    if (pc.get().view && had.current?.id === sc.id && (had.current.solved || !solved)) return;
    if (!pc.get().view || (had.current && !had.current.solved && solved)) pc.set(firstView(sc));
    had.current = { id: sc.id, solved };
  }, [sc, solved]);

  const seen = throughCam(sc, pc.get()), from = through?.startsWith('shot:') ? sc.shots.find((s) => `shot:${s.id}` === through) ?? null : null;
  const cam = seen ?? view;
  const f = seen ? fitFrame(box.w, box.h, from ? from.w / from.h : W / H, { k: 1, x: 0, y: 0 }, 22) : { x: 0, y: 0, w: Math.max(1, box.w), h: Math.max(1, box.h) };
  const v = useMemo(() => makeView(cam, f), [cam, f.x, f.y, f.w, f.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useRef<{ v: typeof v; sc: PocScene; aim: ReturnType<typeof aimOf> | null }>({ v, sc, aim: null }); live.current = { v, sc, aim: null };

  const { shape: selShape, ids } = useChosen(sc);
  const items = useMemo(() => itemsOf(sc, { shapes: true, alpha: 1, bare: !thrown, sel: ids }), [sc, ids, thrown]);
  const aim = useMemo(() => aimOf(v, sc, posOf(sc), true), [v, sc]);
  live.current.aim = aim;
  const pic = useThrown(shot, thrown);
  useLayoutEffect(() => {
    if (!gpu || !box.w || !v.vp) return;
    const k = sizeCanvas(gpu.canvas, box.w, box.h);
    gpu.draw({ items, vp: v.vp, eye: v.cam!.pos, frame: { x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k }, grid: true, background: [0.055, 0.062, 0.082], picture: pic });
  }, [gpu, items, v, pic, box.w, box.h, f.x, f.y, f.w, f.h]);

  /** moving about: the camera looked through moves; a picture's stays, and the view goes on from there */
  const nav = (fn: (c: FreeCam) => FreeCam) => {
    const u = pc.get();
    const c = throughCam(sceneNow(), u);
    if (c && u.through && !u.through.startsWith('shot:')) { moveCam(u.through, fn); return; }
    const now = c ?? u.view;
    if (now) pc.set({ view: fn(now), through: null });
  };
  const own = () => { const t = pc.get().through; return !!t && !t.startsWith('shot:'); };
  /** the view goes along by so many pixels, and what it turns about with it */
  const along = (dx: number, dy: number) => {
    const u = pc.get(), c = throughCam(sceneNow(), u) ?? u.view;
    if (!c) return;
    const k = live.current.v.scale(u.pivot), { r, u: up } = basis(c);
    nav((q) => slide(q, -dx * k, dy * k));
    if (!own()) pc.set({ pivot: add(u.pivot, add(mul(r, -dx * k), mul(up, dy * k))) });
  };
  /** it turns where it stands; what it turns about stays where it is in the view */
  const head = (dx: number, dy: number, fine: number) => {
    const u = pc.get(), c = throughCam(sceneNow(), u) ?? u.view, f_ = live.current.v.f;
    if (!c) return;
    const k = (36 / (c.lens * Math.max(f_.w, f_.h))) * fine, n = look(c, dx * k, dy * k), a = basis(c), b = basis(n), d = sub(u.pivot, c.pos);
    nav(() => n);
    pc.set({ pivot: add(n.pos, add(add(mul(b.r, dot(d, a.r)), mul(b.u, dot(d, a.u))), mul(b.f, dot(d, a.f)))) });
  };
  const rigAt = (el: Element) => /^shot:(.*)/.exec(el.closest('[data-pick]')?.getAttribute('data-pick') ?? '')?.[1] ?? null;
  const calm = () => { const u = pc.get(); return u.tool === 'select' && !u.draft; };
  const plan = (p: Spot): Plan<Drag> => {
    const { x, y, el, k } = p, u = pc.get(), { v: vw, sc: s } = live.current, giz = calm() && u.sel?.kind === 'object' ? gizAt(el) : null;
    const turn = (how: Turn, fixed = false): Plan<Drag> => ({ look: TURNS[how], hover: how !== 'pan', drag: () => { const r = vw.ray(x, y), hit = r && hitScene(s, r.o, r.d); return { kind: 'nav', x, y, how, fixed, p: hit && hit.t < 30 ? hit.at : u.pivot }; } });
    if (u.menu) return { look: 'plain' };
    if (p.button || k.space) return turn('pan', true);
    if (k.cmd || k.alt) return turn(turnOf(k, 'orbit'));
    if (giz) return { look: 'grab', drag: () => { const g = holdObject(vw, s, u.sel!.id, giz, x, y); return g && { kind: 'obj', g }; } };
    // (without the button Shift does nothing yet: Shift + click goes from one thing to the next)
    if (k.shift) return turn('pan');
    if (u.tool === 'box' || u.tool === 'poly') return { look: drawing() ? 'grabbing' : 'place', now: true, drag: () => (drawDown(vw, x, y) ? { kind: 'draw' } : null) };
    if (u.tool === 'measure') return { look: 'place', now: true, drag: () => ({ kind: 'measure' }) };
    if (u.tool !== 'select') return { look: 'no' }; // (corners are marked, and its camera is moved, on the picture)
    const P = posOf(s), on = rigAt(el) || !takes('point') ? null : pointAt(s, live.current.aim!, vw, P, x, y);
    if (on) return { look: 'grab', drag: () => { const q = vw.px(P.get(on.p)!)!; choose({ kind: 'point', id: on.p }); pc.set({ busy: true }); return { kind: 'along', ...on, dx: q[0] - x, dy: q[1] - y }; } };
    // (marked shapes stay: this view cannot say how far. An object goes along what it stands on)
    const r = el.closest('[data-pick]') || !takes('object') ? null : vw.ray(x, y), id = r && hitScene(s, r.o, r.d)?.obj;
    if (id) return { look: 'grab', drag: () => { const g = holdObject(vw, s, id, 'b0', x, y); return g && { kind: 'obj', g }; } };
    return { look: rigAt(el) ? 'open' : 'select', drag: () => ({ kind: 'band', x, y }) };
  };
  useHands<Drag>(wrap, {
    plan,
    press: (p) => { if (!pc.get().menu) return false; pc.set({ menu: null }); return !p.menu; }, // (a press beside an open menu only closes it)
    click: (p) => {
      const { x, y, el, k } = p, rig = rigAt(el), { sc: s, aim: a } = live.current;
      if (!calm() || (!p.menu && (p.button || k.space || k.cmd || k.alt))) return;
      if (rig) { if (p.menu) openMenu({ kind: 'shot', id: rig }, p.cx, p.cy); else pc.set({ shot: rig }); } else clicked(s, a!, x, y, { shiftKey: k.shift, clientX: p.cx, clientY: p.cy }, p.menu, otherAt(el));
    },
    rest: (p) => {
      if (!p) { setHover(null); point(null); return; }
      const { x, y, el, k } = p, turning = k.cmd || k.alt || k.space;
      setHover(calm() || turning ? null : [x, y]);
      drawMove(live.current.v, x, y, false);
      // what a click here would select
      point(calm() && !turning && !pc.get().menu && !el.closest('[data-giz]') && !rigAt(el) ? litAt(live.current.sc, live.current.aim!, x, y, k.shift, otherAt(el)) : null, 'scene');
    },
    move: (d, { x, y, k }) => {
      const u = pc.get(), { v: vw } = live.current;
      if (u.hot) point(null);
      if (d.kind === 'band') setBand({ a: [d.x, d.y], b: [x, y] });
      else if (d.kind === 'draw') { setHover([x, y]); drawMove(vw, x, y, true); } else if (d.kind === 'measure') setHover([x, y]);
      else if (d.kind === 'obj') pull(vw, d.g, x, y, k.shift);
      else if (d.kind === 'along') { const at = d.at(x + d.dx, y + d.dy); if (at) slidePoint(d.p, at); }
      else if (d.kind === 'nav') {
        const dx = x - d.x, dy = y - d.y, how = d.fixed ? d.how : (d.how = turnOf(k, d.how)), fine = fineOf(k, how);
        d.x = x; d.y = y;
        if (dx || dy) { if (own()) nav((c) => turnCam(c, vw, dx, dy, how, k, d.p)); else if (how === 'pan') along(dx, dy); else if (how === 'pivot') head(dx, dy, fine); else nav((c) => arc(c, u.pivot, -dx * 0.006 * fine, dy * 0.006 * fine)); }
        return TURNS[how];
      }
    },
    up: (d, { x, y }, gone) => {
      const { v: vw, sc: s, aim: a } = live.current;
      if (d.kind === 'draw') drawUp(); else if (d.kind === 'along') slidePoint(d.p, [0, 0, 0], true); else if (d.kind === 'band') { setBand(null); if (!gone) takeBand(s, a!, { a: [d.x, d.y], b: [x, y] }); } else if (d.kind === 'measure' && !gone) measureAt(vw, s, x, y);
      if (pc.get().busy) pc.set({ busy: false });
    },
    pan: along,
    zoom: (by, { x, y }) => {
      const { v: vw, sc: s } = live.current, q = vw.ray(x, y);
      if (!q) return;
      const hit = hitScene(s, q.o, q.d), far = Math.max(0.3, Math.min(hit?.t ?? 99, dist(q.o, pc.get().pivot) * 1.5));
      nav((c) => nearCam(c, vw, by, x, y, far));
    },
    lens: (k) => nav((c) => withLens(c, c.lens * k)),
  });
  useEffect(() => {
    const fit = () => { const s = sceneNow(); if (s) pc.set({ ...firstView(s), through: null }); };
    window.addEventListener('poc-fit', fit);
    return () => window.removeEventListener('poc-fit', fit);
  }, []);

  const rigs = [
    ...sc.shots.filter((s) => s.cam && `shot:${s.id}` !== through).map((s) => ({ key: `shot:${s.id}`, c: s.cam!, a: s.w / s.h, name: nameOfShot(sc, s), on: s.id === shot?.id, own: false })),
    ...sc.angles.filter((a) => a.id !== through).map((a) => ({ key: `angle:${a.id}`, c: a.cam, a: W / H, name: a.name, on: sel?.id === a.id, own: true })),
  ].filter((g) => !cam || dist(g.c.pos, cam.pos) > 0.5); // (one stands inside its own outline)
  const pos = posOf(sc);
  const near = tool === 'measure' && hover ? cornerAt(v, sc, hover[0], hover[1]) : null;
  const fromAt = draft?.kind === 'measure' && pos.get(draft.from) ? v.px(pos.get(draft.from)!) : null;
  return (
    <div ref={wrap} className={`pc-pane pc-scene t-${tool}`} onContextMenu={(e) => e.preventDefault()}
      onDoubleClick={(e) => { if ((e.target as Element).closest('[data-ui]') || tool !== 'select') return; const q = wrap.current!.getBoundingClientRect(), r = v.ray(e.clientX - q.left, e.clientY - q.top), h = r && hitScene(sc, r.o, r.d); if (h && h.t < 60) { pc.set({ pivot: h.at }); toast('Turning about this point'); } }}>
      <svg className="pc-over" width={box.w} height={box.h}>
        {seen ? <path className="pc-mask" fillRule="evenodd" d={`M0 0H${box.w}V${box.h}H0Z M${f.x} ${f.y}h${f.w}v${f.h}h${-f.w}Z`} /> : null}
        {rigs.map((g) => {
          const p = coneOf(g.c, g.a, g.on ? 0.42 : 0.28), at = v.px(p[0]);
          const ls = CONE.map(([a, b]) => v.seg(p[a], p[b]));
          return <g key={g.key} className={`pc-rig ${g.on ? 'on' : ''} ${g.own ? 'own' : ''}`} data-pick={g.key}>{ls.map((l, i) => (l ? <React.Fragment key={i}><line className="fat" x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} /><line x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} /></React.Fragment> : null))}{at ? <text x={at[0] + 8} y={at[1] - 6}>{g.name}</text> : null}</g>;
        })}
        {sc.measures.map((m) => { const a = pos.get(m.a), b = pos.get(m.b), s = a && b && v.seg(a, b); if (!s) return null; return <g key={m.id} className={`pc-len ${m.len ? 'set' : ''} ${sel?.id === m.id ? 'on' : ''}`} data-pick={`measure:${m.id}`}><line className="fat" x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} /><line x1={s[0]} y1={s[1]} x2={s[2]} y2={s[3]} /><text x={(s[0] + s[2]) / 2} y={(s[1] + s[3]) / 2 - 6} textAnchor="middle">{measured(sc, m.a, m.b)!.toFixed(2)} m</text></g>; })}
        {tool === 'measure' ? [...pos].map(([id, p]) => { const q = v.px(p); return q ? <circle key={id} className={`pc-corner ${near === id ? 'on' : ''}`} cx={q[0]} cy={q[1]} r={near === id ? 6 : 3.5} /> : null; }) : null}
        {fromAt && hover ? <g className="pc-ghost"><line className="tail" x1={fromAt[0]} y1={fromAt[1]} x2={hover[0]} y2={hover[1]} /></g> : null}
        {selShape && tool === 'select' ? selShape.pts.map((p) => { const q = aim.spot(p); return q && !aim.behind!(p) ? <circle key={p} className="pc-corner" cx={q[0]} cy={q[1]} r={3} /> : null; }) : null}
        {ownPoints(sc).map((p) => { const q = linesOf(sc, p).length ? aim.spot(p) : null; return q && !aim.behind!(p) ? <circle key={p} className="pc-own" cx={q[0]} cy={q[1]} r={3.5} /> : null; })}
        {band ? <BandBox sc={sc} aim={aim} band={band} /> : null}
        {tool === 'select' ? <Picked sc={sc} aim={aim} v={v} pane="scene" /> : null}
        <DrawGhost v={v} hover={hover} />
        {sel?.kind === 'object' && tool === 'select' ? <Gizmo v={v} sc={sc} id={sel.id} mode={gizmo} /> : null}
      </svg>
      {!solved && !sc.objects.length ? <div className="pc-empty3d"><L.Ruler /><b>Nothing solved yet</b><span>Mark a plane or a cuboid on a picture and the scene appears here.</span></div> : null}
      <div className="pc-hud">
        {seen ? <><span className="held"><L.Video /> {from ? nameOfShot(sc, from) : sc.angles.find((a) => a.id === through)?.name}</span><span>{seen.lens.toFixed(1)} mm</span><button data-ui onClick={() => pc.set({ through: null, view: seen })}>Leave the camera</button></> : <span className="dim">{KEYS} · double-click: orbit about that</span>}
        <span className="grow" />
        {seen && !from ? <span className="dim">{KEYS} · ⌥ scroll: lens</span> : null}
      </div>
    </div>
  );
};
