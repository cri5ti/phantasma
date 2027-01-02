// Matching two frames by areas (areaMatch.ts): the circles on both halves of the split player, and the strip under them with
// the colours of each pair, the amount and what goes with it.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Color, Spot } from '../core/areaMatch';
import { frameAt } from '../core/frames';
import { amountOf, areaLock, areaProblem, areasOn, changeAreas, clipOf, firstOf, matchedBy, moveArea, pickArea, saveAreas, setAmount, showPair, standing, toggleAreas, warmAreas, type Side } from './areaMatch';
import { compareFrame } from './compare';
import { Slider } from './Slider';
import { outOf, useStore, useTime } from './store';

/** the radius of a plain click, as the last one was drawn */
let lastR = 0.035;
const MIN_R = 0.004;
/** how far (px) the pointer moves before a press is a drag */
const SLACK = 4;

const css = (c: Color) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;
/** the pair the pointer is over in the strip */
const hot = { i: -1, subs: new Set<() => void>(), set(i: number) { if (i !== hot.i) { hot.i = i; hot.subs.forEach((f) => f()); } } };
const useHot = () => { const [, draw] = useState(0); useEffect(() => { const f = () => draw((n) => n + 1); hot.subs.add(f); return () => void hot.subs.delete(f); }, []); return hot.i; };

/** the circles on one half; it takes every press while the areas are open */
export const AreaCircles: React.FC<{ side: Side; zoom: number }> = ({ side, zoom }) => {
  const on = useStore(areasOn);
  return on ? <Circles side={side} zoom={zoom} /> : null;
};

const Circles: React.FC<{ side: Side; zoom: number }> = ({ side, zoom }) => {
  const W = useStore((s) => outOf(s).width), H = useStore((s) => outOf(s).height), fps = useStore((s) => outOf(s).fps);
  const t = useTime(), playing = useStore((s) => s.playing);
  const own = useStore((s) => clipOf(s, 'own', t)), ref = useStore((s) => clipOf(s, 'ref', t));
  const first = useStore(firstOf), mark = useStore(compareFrame);
  const over = useHot();
  const svg = useRef<SVGSVGElement>(null);
  /** the circle being drawn or moved, where the pointer has it */
  const [drag, setDrag] = useState<{ i: number; spot: Spot } | null>(null);
  // stage units per screen pixel: numbers and grips keep their size
  const [k, setK] = useState(1);
  const measure = () => { const a = svg.current?.getScreenCTM()?.a; if (a) setK((was) => (Math.abs(1 / a - was) > 1e-4 ? 1 / a : was)); };
  useLayoutEffect(measure, [zoom, W, H]);
  useEffect(() => { const ro = new ResizeObserver(measure); ro.observe(svg.current!); return () => ro.disconnect(); }, []);

  const pairs = matchedBy(own)?.areas.pairs ?? [];
  const here = side === 'own' ? own : ref, frame = side === 'own' ? frameAt(t, fps) : mark ?? 0;
  /** is this the frame it was picked in? elsewhere the thing may have moved on: the circle is faint */
  const live = (at: number) => !!here && Math.abs(frameAt(here.start + at + 1e-4, fps) - frame) < 1;
  const circles = [
    ...pairs.flatMap((p, i) => (side === 'own' ? [{ i, spot: p.own as Spot, live: live(p.own.t) }] : p.ref.clip === ref?.id ? [{ i, spot: p.ref as Spot, live: live(p.ref.t) }] : [])),
    ...(first?.side === side && first.clip === here?.id ? [{ i: pairs.length, spot: first as Spot, live: live(first.t) }] : []),
  ].map((c) => (drag?.i === c.i ? { ...c, spot: drag.spot, live: true } : c));
  if (drag && !circles.some((c) => c.i === drag.i)) circles.push({ i: drag.i, spot: drag.spot, live: true });

  /** a press followed to its release; `move` gets the pointer in shares of the frame, and its way from the press in px */
  const follow = (e: React.PointerEvent, move: (x: number, y: number, far: number) => void, end: (kept: boolean) => void) => {
    e.stopPropagation(); e.preventDefault();
    const el = svg.current!, inv = el.getScreenCTM()!.inverse(), x0 = e.clientX, y0 = e.clientY;
    const at = (ev: { clientX: number; clientY: number }) => { const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(inv); return [q.x / W, q.y / H] as const; };
    el.setPointerCapture(e.pointerId);
    const go = (ev: PointerEvent) => move(...at(ev), Math.hypot(ev.clientX - x0, ev.clientY - y0));
    const stop = (ev: Event) => { el.removeEventListener('pointermove', go); el.removeEventListener('pointerup', stop); el.removeEventListener('pointercancel', stop); setDrag(null); end(ev.type === 'pointerup'); };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
    return at(e);
  };
  const clampR = (r: number) => Math.max(MIN_R, Math.min(0.5, r));
  const radius = (c: Spot, x: number, y: number) => clampR(Math.hypot(((x - c.x) * W) / H, y - c.y));

  /** …stays in sight while its colour is read */
  const pick = (i: number, spot: Spot) => { setDrag({ i, spot }); void pickArea(side, spot).finally(() => setDrag((d) => (d?.spot === spot ? null : d))); };

  const draw = (e: React.PointerEvent) => {
    if (e.button !== 0 || playing) return;
    const i = pairs.length;
    let spot: Spot;
    const [x, y] = follow(e, (px, py, far) => { spot = { ...spot, r: far > SLACK ? radius(spot, px, py) : lastR }; setDrag({ i, spot }); }, (kept) => {
      if (!kept || spot.x < 0 || spot.x > 1 || spot.y < 0 || spot.y > 1) return;
      lastR = spot.r;
      pick(i, spot);
    });
    spot = { x, y, r: lastR };
    setDrag({ i, spot });
  };
  const grab = (i: number, from: Spot, size: boolean) => (e: React.PointerEvent) => {
    if (e.button !== 0 || playing || !own) return;
    const pending = i >= pairs.length, to = pending ? null : moveArea(own.id, i, side);
    let spot = { x: from.x, y: from.y, r: from.r }, moved = false;
    const [x0, y0] = follow(e, (x, y, far) => {
      if (!moved && far <= SLACK / 2) return;
      moved = true;
      spot = size ? { ...spot, r: radius(spot, x, y) } : { ...spot, x: Math.max(0, Math.min(1, from.x + x - x0)), y: Math.max(0, Math.min(1, from.y + y - y0)) };
      setDrag({ i, spot }); to?.(spot);
    }, (kept) => { if (moved && size) lastR = spot.r; if (moved && kept && pending) pick(i, spot); });
  };
  return (
    <svg ref={svg} className={`area-overlay ${playing ? 'playing' : ''}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onPointerDown={draw}>
      <rect className="area-all" width={W} height={H} />
      {playing ? null : circles.map(({ i, spot, live: now }) => {
        const cx = spot.x * W, cy = spot.y * H, r = spot.r * H, tag = { x: cx + (r + 9 * k) * 0.72, y: cy - (r + 9 * k) * 0.72 };
        return (
          <g key={i} className={`area ${now ? '' : 'away'} ${over === i ? 'hot' : ''} ${i >= pairs.length ? 'open' : ''}`}>
            <circle className="area-size" cx={cx} cy={cy} r={r + 3 * k} onPointerDown={grab(i, spot, true)}><title>drag: a bigger or smaller circle</title></circle>
            <circle className="area-ring under" cx={cx} cy={cy} r={r} />
            <circle className="area-ring" cx={cx} cy={cy} r={r} onPointerDown={grab(i, spot, false)}><title>{now ? 'drag: move it' : 'picked in another frame of this clip · drag: pick it in this one'}</title></circle>
            <circle className="area-dot" cx={tag.x} cy={tag.y} r={8 * k} />
            <text x={tag.x} y={tag.y} fontSize={11 * k} dy={3.8 * k}>{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
};

/** under the two pictures: what to do next, the pairs, and the correction they make */
export const AreaStrip: React.FC = () => {
  const t = useTime();
  const own = useStore((s) => clipOf(s, 'own', t)), ref = useStore((s) => clipOf(s, 'ref', t));
  const first = useStore(firstOf);
  const problem = useStore((s) => areaProblem(s, own, ref)), lock = useStore((s) => areaLock(s, own));
  const playing = useStore((s) => s.playing), m = matchedBy(own);
  const at = frameAt(t, useStore((s) => outOf(s).fps)), fx = m?.fx.id;
  useEffect(() => { if (!fx || !own || playing) return; const w = setTimeout(() => warmAreas(own), 250); return () => clearTimeout(w); }, [fx, at, playing]);
  useEffect(() => () => hot.set(-1), []);
  const id = own?.id ?? '';
  const rows = m ? standing(m.fx, m.areas, t) : [];
  const amount = m ? amountOf(m.fx, t) : 1;
  const hint = first ? `Now the same thing on the ${first.side === 'ref' ? 'right' : 'left'} · Esc: start over`
    : problem ? problem : m ? 'Press on both pictures to add another' : 'Press on something that is in both pictures, first in one, then in the other · drag out for a bigger circle';
  return (
    <div className="area-strip" onDoubleClick={(e) => e.stopPropagation()}>
      {m && own ? (
        <>
          <span className="area-clip" title={`the clip that is corrected: “${own.name}”. It has a Color correction of its own for this, after its other effects`}>{own.name}</span>
          {rows.map((r, i) => (
            <span key={i} className="area-chip" onMouseEnter={() => hot.set(i)} onMouseLeave={() => hot.set(-1)}>
              <button className="area-pair" onClick={() => showPair(id, i)} title={`area ${i + 1}: the reference, and this clip now\noff by ${r.before.toFixed(1)} before, ${r.after.toFixed(1)} now (1 = just visible side by side)\nclick: go to the two frames it was picked in`}>
                <b>{i + 1}</b><i style={{ background: css(r.ref) }} /><i style={{ background: css(r.now) }} />
              </button>
              <button className="area-x" disabled={!!lock} onClick={() => { hot.set(-1); void changeAreas(id, (a) => ({ ...a, pairs: a.pairs.filter((_, k) => k !== i) })); }} title={`remove area ${i + 1}`} aria-label={`remove area ${i + 1}`}><L.X /></button>
            </span>
          ))}
          <label className="area-amount" inert={!!lock} title="how much of the correction applies: the Amount of its Color correction, which can have keyframes">
            <span>Amount</span><Slider value={amount} min={0} max={1} step={0.01} onChange={(v) => setAmount(id, m.fx.id, v)} /><em>{Math.round(amount * 100)}%</em>
          </label>
          <label className="area-light" inert={!!lock} title="off: only the colours are matched, and each area keeps its own brightness. For shots that are meant to be lighter or darker">
            <input type="checkbox" checked={m.areas.light} onChange={(e) => { const light = e.target.checked; void changeAreas(id, (a) => ({ ...a, light })); }} /> Brightness
          </label>
          <button disabled={!!lock} onClick={() => void changeAreas(id, (a) => a, true)} title="read the colours again, when either clip was graded since" aria-label="read the colours again"><L.RefreshCw /></button>
          <button disabled={!!lock} onClick={() => void changeAreas(id, (a) => ({ ...a, pairs: [] }))} title="throw it away: remove all areas and the correction" aria-label="remove all areas"><L.Trash2 /></button>
        </>
      ) : null}
      {m && own ? <button className="area-save" disabled={!!lock} onClick={() => saveAreas(id)} title="keep the correction, clear the areas and close this. It stays on the clip as a Color correction; undo brings the areas back"><L.Check /> Save</button> : null}
      <span className={`area-hint ${problem && !first ? 'bad' : ''}`}>{hint}</span>
    </div>
  );
};

/** the button in the middle of the split player */
export const AreaButton: React.FC = () => {
  const on = useStore(areasOn);
  return <button className={on ? 'on' : ''} onClick={toggleAreas} aria-pressed={on} aria-label="match areas" title="match areas: mark the same things in both pictures (a jacket, a wall, skin) and the clip on the right is corrected to look like the one on the left"><L.CircleDotDashed /></button>;
};
