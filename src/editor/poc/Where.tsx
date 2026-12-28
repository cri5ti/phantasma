// Which corner is meant, while a shape is marked on another picture: how a picture that has it already shows it. A small view of that one, to move
// about in and to zoom like the large ones. Every corner of the shape is in it with its number, also those that are out of view there: beyond the
// picture's edge, or only where the scene has them. It starts with the one that is asked for in sight.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bulgeOf } from '../../core/resolve/bulge';
import { whole } from '../../core/resolve/cuboid';
import { homeOf } from '../../core/resolve/moved';
import { isOut } from '../../core/resolve/open';
import { posOf, seenOn } from '../../core/resolve/report';
import { edgesOf, type PocScene, type Pt, type Shape, type Shot } from '../../core/resolve/types';
import { useHands, type Plan } from '../hands';
import { marksOf, nameOfShot, urlOf } from './state';
import { fitFrame, makeView, pointsOf } from './view';

const W = 300, H = 190;
const within = (m: Pt) => m[0] >= 0 && m[0] <= 1 && m[1] >= 0 && m[1] <= 1;
/** where a picture has a point. `seen`: it is marked there as something one sees; else it is out of view, or was worked out */
interface Spot { m: Pt; seen: boolean; why: string }
function spotsOn(sc: PocScene, s: Shape, h: Shot): Map<string, Spot> {
  const pos = posOf(homeOf(sc)), out = new Map<string, Spot>();
  for (const p of marksOf(sc, s)) {
    const m = h.marks[p], at = m ? null : pos.get(p), w = m ?? (h.cam && at ? seenOn(h, at) : null);
    if (w && w.every((x) => Math.abs(x) < 20)) out.set(p, { m: w, seen: !!m && !isOut(h, p) && within(w), why: !m ? 'not marked here: where the scene has it' : within(w) ? 'out of view: about here' : 'beyond the picture’s edge' });
  }
  // (not solved: a rectangle's fourth corner, by the other three)
  if (s.kind === 'plane') { const q = whole(s.pts.map((p) => out.get(p)?.m ?? null)); s.pts.forEach((p, i) => { if (q && !out.has(p)) out.set(p, { m: q[i], seen: false, why: 'not marked here: about where it should be' }); }); }
  return out;
}

export const Where: React.FC<{ sc: PocScene; s: Shape; not: string; point: string }> = ({ sc, s, not, point }) => {
  const [want, setWant] = useState<string | null>(null);
  const all = useMemo(() => sc.shots.filter((h) => h.id !== not).map((h) => ({ h, at: spotsOn(sc, s, h) })).filter((x) => x.at.size), [sc, s, not]);
  // the first that shows it, else one that at least knows where it would be
  const now = all.find((x) => x.h.id === want) ?? all.find((x) => x.at.get(point)?.seen) ?? all.find((x) => x.at.has(point)) ?? all[0];
  if (!now) return <span className="dim pc-nocrop">Not marked on another picture</span>;
  const i = all.indexOf(now), go = (d: number) => setWant(all[(i + d + all.length) % all.length].h.id), it = now.at.get(point);
  return (
    <>
      <Small key={`${now.h.id} ${s.id}`} sc={sc} s={s} h={now.h} at={now.at} point={point} />
      <div className="pc-where">
        {all.length > 1 ? <button onClick={() => go(-1)} title="another picture that has this shape"><L.ChevronLeft /></button> : null}
        <span>{nameOfShot(sc, now.h)}</span>
        {all.length > 1 ? <button onClick={() => go(1)} title="another picture that has this shape"><L.ChevronRight /></button> : null}
        <em>{!it ? 'nobody knows where it is here' : it.seen ? '' : it.why}</em>
      </div>
    </>
  );
};

const Small: React.FC<{ sc: PocScene; s: Shape; h: Shot; at: Map<string, Spot>; point: string }> = ({ sc, s, h, at, point }) => {
  const wrap = useRef<HTMLDivElement>(null);
  /** the point asked for in the middle, near enough to see its surroundings; out of view, with what is nearest of the shape and the picture */
  const first = () => {
    const base = fitFrame(W, H, h.w / h.h, { k: 1, x: 0, y: 0 }, 0), c = at.get(point), ms = [...at.values()].map((x) => x.m);
    if (c?.seen) {
      const span = Math.max(0.12, ...ms.map((m) => Math.abs(m[0] - c.m[0]))), k = Math.max(1, Math.min(8, W / (span * 2.2) / base.w)), w = base.w * k, hh = base.h * k, edge = (room: number, size: number, x: number) => (size <= room ? 0 : Math.max(-(size - room) / 2, Math.min((size - room) / 2, x)));
      return { k, x: edge(W, w, (0.5 - c.m[0]) * w), y: edge(H, hh, (0.5 - c.m[1]) * hh) };
    }
    const box = [...ms, ...(c ? [c.m] : []), [0.35, 0.35] as Pt, [0.65, 0.65] as Pt], x = [Math.min(...box.map((m) => m[0])), Math.max(...box.map((m) => m[0]))], y = [Math.min(...box.map((m) => m[1])), Math.max(...box.map((m) => m[1]))];
    const k = Math.max(0.05, Math.min(6, (W - 44) / ((x[1] - x[0]) * base.w), (H - 44) / ((y[1] - y[0]) * base.h)));
    return { k, x: (0.5 - (x[0] + x[1]) / 2) * base.w * k, y: (0.5 - (y[0] + y[1]) / 2) * base.h * k };
  };
  const [zoom, setZoom] = useState(first);
  useEffect(() => setZoom(first()), [point]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = fitFrame(W, H, h.w / h.h, zoom, 0), v = makeView(null, f, bulgeOf(h)), px = (p: string) => { const q = at.get(p); return q ? v.at(q.m) : null; };
  const live = useRef(zoom); live.current = zoom;
  useHands<{ x: number; y: number; zx: number; zy: number }>(wrap, {
    plan: ({ x, y }): Plan<{ x: number; y: number; zx: number; zy: number }> => ({ look: 'grab', hover: true, drag: () => ({ x, y, zx: live.current.x, zy: live.current.y }) }),
    move: (d, { x, y }) => setZoom((z) => ({ ...z, x: d.zx + x - d.x, y: d.zy + y - d.y })),
    up: () => {},
    pan: (dx, dy) => setZoom((z) => ({ ...z, x: z.x + dx, y: z.y + dy })),
    zoom: (by, { x, y }) => setZoom((z) => { const k = Math.max(0.05, Math.min(60, z.k * by)), q = k / z.k; return { k, x: x - W / 2 - (x - W / 2 - z.x) * q, y: y - H / 2 - (y - H / 2 - z.y) * q }; }),
  }, '[data-still]');
  const ends = s.pts.flatMap((p) => { const q = px(p); return q ? [q] : []; }), mid = [0, 1].map((k) => ends.reduce((t, q) => t + q[k], 0) / (ends.length || 1));
  const asked = px(point), pts = [...at].sort(([a], [b]) => Number(a === point) - Number(b === point)), off = asked && (asked[0] < 0 || asked[1] < 0 || asked[0] > W || asked[1] > H) ? asked : null;
  // (moved out of sight: which way it is)
  const to = off ? [Math.max(12, Math.min(W - 12, off[0])), Math.max(12, Math.min(H - 12, off[1]))] : null;
  return (
    <div ref={wrap} className="pc-crop" style={{ width: W, height: H }} onDoubleClick={() => setZoom(first())} title="Drag to move it, pinch or ⌘ + scroll to zoom. Double-click: back to the corner">
      <img src={urlOf(h.src)} alt="" draggable={false} style={{ left: f.x, top: f.y, width: f.w, height: f.h }} />
      <svg width={W} height={H}>
        <rect className="frame" x={f.x} y={f.y} width={f.w} height={f.h} />
        {edgesOf(s).map(([a, b], i) => { const p = px(s.pts[a]), q = px(s.pts[b]); return p && q ? <polyline key={i} className={at.get(s.pts[a])!.seen && at.get(s.pts[b])!.seen ? '' : 'guess'} points={pointsOf(v.curve(p, q))} /> : null; })}
        {pts.map(([p, o]) => {
          const q = v.at(o.m), n = s.pts.indexOf(p) + 1, d = [q[0] - mid[0], q[1] - mid[1]], l = Math.hypot(d[0], d[1]) || 1, r = p === point ? 16 : 11, t = [Math.max(7, Math.min(W - 7, q[0] + (d[0] / l) * r)), Math.max(7, Math.min(H - 7, q[1] + (d[1] / l) * r))], far = q[0] < -8 || q[1] < -8 || q[0] > W + 8 || q[1] > H + 8;
          return <g key={p} className={`${p === point ? 'asked' : ''} ${o.seen ? '' : 'out'}`} data-corner={n || 'point'}><circle cx={q[0]} cy={q[1]} r={p === point ? 7 : 3.5} />{n && !far ? <text x={t[0]} y={t[1] + 4} textAnchor="middle">{n}</text> : null}{o.seen ? null : <title>{o.why}</title>}</g>;
        })}
        {off && to ? <g className="to"><circle cx={to[0]} cy={to[1]} r={5} /><path d="M9 0L17 0M13 -4L17 0L13 4" transform={`translate(${to[0]} ${to[1]}) rotate(${(Math.atan2(off[1] - to[1], off[0] - to[0]) * 180) / Math.PI}) translate(-24 0)`} /></g> : null}
      </svg>
    </div>
  );
};
