// Graph editor in the timeline: a row under a track that draws the value curves of the params switched into it (the graph
// button on a keyframe row, or next to a param's name in the Inspector). Keys drag in time and value, bezier keys show
// handles, double-click adds a key, right-click has the easings and handle kinds. Time runs with the timeline.
// The graph view (GraphView) is the same lane over the whole timeline, with every track's graphed params in it.
import { pathLocked } from './templateActions';
import { onFrame } from '../core/frames';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { handlesAt, type Handle } from '../core/curve';
import { baseAt, insertKey, isAnimated, segNumber, setKey, sortedKeys, type ParamDef } from '../core/params';
import type { Animated, Keyframe, Layer, ParamValue } from '../core/types';
import {
  deleteKeys, graphId, isNumberRow, paramKeys, pathDef, rowPath, sameKey, writeKeys, type KeyRow, paramMap } from './dopesheet';
import { effectsOf } from '../core/effects';
import { EASE_LABELS } from './Easing';
import { fmtTime, store, useStore, useTime, type KeyRef, outNow } from './store';
import { findClip } from './tracks';
import { useDismiss } from './useDismiss';

export const GRAPH_H = 150;
export const GRAPH_MIN = 64;
export const GRAPH_MAX = 600;
const PAD = 14;
/** the track id of the graph view's lane: not one track's */
const ALL = '*';
const NO_CLIPS: Layer[] = [];
const EPS = 1e-4;
const COLORS = ['#ffb03b', '#4dd4ff', '#7ee081', '#ff6fa8', '#b595ff', '#ffe156', '#ff7a59', '#5bd8c4'];
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const r4 = (x: number) => +x.toFixed(4);
const num = (v: number) => String(+v.toFixed(Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 10 ? 2 : 3));

// ---- what is in the graphs -------------------------------------------------------------------------

/** the track whose graph was just given a param: its row scrolls into view */
let reveal: string | null = null;

/** put a param into the graph on screen, or take it out: the graph view's while it is open, else the one under its track */
export function toggleGraph(track: string, path: string) {
  const id = graphId(track, path), inView = store.state.graphMode;
  const g = inView ? store.state.viewGraph : store.state.graph;
  const on = g.includes(id), next = on ? g.filter((x) => x !== id) : [...g, id];
  if (!on) {
    if (inView) graphView.set(ALL, { active: id });
    else { reveal = track; graphView.set(track, { active: path }); }
  }
  store.set(inView ? { viewGraph: next } : { graph: next });
}

/** the graphed rows of a track, in the order they were switched on (a row keeps its colour as others come) */
export function graphRows(track: string, graph: string[], rows: () => KeyRow[]): KeyRow[] {
  const paths = graph.filter((x) => x.startsWith(`${track}|`)).map((x) => x.slice(track.length + 1));
  if (!paths.length) return [];
  const all = rows();
  return paths.flatMap((p) => all.filter((r) => r.path === p && isNumberRow(r)));
}

export const graphColor = (i: number) => COLORS[i % COLORS.length];

/** how each track's graph is looked at: the param its axis belongs to, and one value axis for all or one each */
interface View { active?: string; shared?: boolean; /** bumps when the hand-set ranges change */ rev?: number }
/** the value ranges last drawn in the graph view: what stays when it stops fitting by itself */
const held = new Map<string, [number, number]>();
let revs = 0;
const views = new Map<string, View>();
const subs = new Set<() => void>();
const NO_VIEW: View = {};
const graphView = {
  get: (track: string) => views.get(track) ?? NO_VIEW,
  set: (track: string, v: View) => {
    const old = views.get(track) ?? NO_VIEW;
    if (Object.entries(v).every(([k, x]) => old[k as keyof View] === x)) return;
    if (v.shared !== undefined) held.clear();
    views.set(track, { ...old, ...v });
    subs.forEach((f) => f());
  },
  sub: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
};
const useView = (track: string) => useSyncExternalStore(graphView.sub, () => graphView.get(track));

// ---- curves ----------------------------------------------------------------------------------------

/** one clip's curve of a param */
interface Part { layer: Layer; raw: Animated; keys: Keyframe[]; def?: ParamDef }
interface Series { /** unique in its lane (the path; in the graph view, track | path) */ id: string; path: string; track?: string; label: string; group: string; color: string; parts: Part[]; lo: number; hi: number }
/** a param to draw; the graph view's rows each bring their track's clips */
export type GraphRow = KeyRow & { id?: string; track?: string; clips?: Layer[] };

function partsOf(path: string, clips: Layer[]): Part[] {
  return clips.flatMap((l) => {
    const raw: ParamValue | undefined = paramMap(l, path)?.[path.slice(path.lastIndexOf('.') + 1)];
    return isAnimated(raw) && raw.$k?.length ? [{ layer: l, raw, keys: sortedKeys(raw), def: pathDef(l, path) }] : [];
  });
}

/** the values a series reaches: keys, the curve between them (overshoot) and the ends of its handles */
function extent(parts: Part[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const see = (v: number) => { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  for (const p of parts) {
    p.keys.forEach((k, i) => {
      see(Number(k.v));
      const h = handlesAt(p.keys, i);
      if (h.hi && k.hi) see(Number(k.v) + h.hi[1]);
      if (h.ho && k.ho) see(Number(k.v) + h.ho[1]);
      const n = p.keys[i + 1];
      if (n) for (let s = 1; s < 16; s++) see(segNumber(p.keys, i, k.t + ((n.t - k.t) * s) / 16));
    });
  }
  return [lo, hi];
}

/** the values a series reaches between two times (all of them when none of it is in there) */
function extentIn(parts: Part[], from: number, to: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const see = (v: number) => { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  for (const p of parts) {
    const a = Math.max(from, Math.min(p.layer.start, p.keys[0].t)), b = Math.min(to, Math.max(p.layer.end, p.keys[p.keys.length - 1].t));
    if (a > b) continue;
    see(Number(baseAt(p.raw, a, 0)));
    see(Number(baseAt(p.raw, b, 0)));
    p.keys.forEach((k, i) => {
      if (k.t >= from && k.t <= to) {
        see(Number(k.v));
        const h = handlesAt(p.keys, i);
        if (h.hi && k.hi) see(Number(k.v) + h.hi[1]);
        if (h.ho && k.ho) see(Number(k.v) + h.ho[1]);
      }
      const n = p.keys[i + 1];
      if (!n || n.t < a || k.t > b) return;
      const s0 = Math.max(a, k.t), s1 = Math.min(b, n.t);
      for (let s = 0; s <= 16; s++) { const t = s0 + ((s1 - s0) * s) / 16; if (t < n.t) see(segNumber(p.keys, i, t)); }
    });
  }
  return [lo, hi]; // infinite: nothing of it in there
}

/** a range with some height even when every value is the same */
function widen([lo, hi]: [number, number], def?: ParamDef): [number, number] {
  if (!Number.isFinite(lo)) return [0, 1];
  if (hi - lo > 1e-6) return [lo, hi];
  const span = def?.min !== undefined && def.max !== undefined && def.max - def.min < 1000 ? (def.max - def.min) * 0.2 : Math.max(1, Math.abs(lo) * 0.5);
  return [lo - span / 2, hi + span / 2];
}

type Ranges = Map<string, [number, number]>;

/** `view`: the graph view's time span, fitted to when `auto` (else the ranges stay as last drawn) */
function seriesOf(rows: GraphRow[], clips: Layer[], shared: boolean, frozen: Ranges | null, view?: { from: number; to: number; auto: boolean }): Series[] {
  const list = rows.map((r, i) => {
    const parts = partsOf(r.path, r.clips ?? clips);
    const [lo, hi] = view ? extentIn(parts, view.from, view.to) : extent(parts);
    return { id: r.id ?? r.path, path: r.path, track: r.track, label: r.label, group: r.group, color: graphColor(i), parts, lo, hi };
  });
  // which curves share a value axis: all of them, or in the graph view those of one property (two opacities compare)
  const axis = (s: typeof list[number]) => (shared ? '' : view ? `${s.group}|${s.label}` : s.id);
  const fits = new Map<string, [number, number]>();
  const fit = (s: typeof list[number], lo: number, hi: number) => {
    const was = fits.get(axis(s)) ?? [Infinity, -Infinity];
    fits.set(axis(s), [Math.min(was[0], lo), Math.max(was[1], hi)]);
  };
  list.forEach((s) => fit(s, s.lo, s.hi));
  // none of an axis' curves in view: all of their values
  const empty = new Set([...fits].filter(([, [lo]]) => !Number.isFinite(lo)).map(([k]) => k));
  list.forEach((s) => { if (empty.has(axis(s))) fit(s, ...extent(s.parts)); });
  return list.map((s) => {
    const [lo, hi] = frozen?.get(s.id) ?? (view && !view.auto ? held.get(s.id) : undefined) ?? widen(fits.get(axis(s))!, s.parts[0]?.def);
    if (view) held.set(s.id, [lo, hi]);
    return { ...s, lo, hi };
  });
}

/** a value kept to what the param allows (a key that is already outside stays free to be where it was) */
function legal(v: number, def: ParamDef | undefined, was: number): number {
  if (def?.min !== undefined) v = Math.max(Math.min(def.min, was), v);
  if (def?.max !== undefined) v = Math.min(Math.max(def.max, was), v);
  return def?.step !== undefined && def.step >= 1 && Number.isInteger(def.step) ? Math.round(v) : r4(v);
}

/** the graph button beside a param's name in the Inspector: only for a clip's (or its masks' / effects') keyframed numbers */
export const ParamGraphButton: React.FC<{ id: string; raw: ParamValue | undefined }> = ({ id, raw }) => {
  const inView = useStore((s) => s.graphMode);
  const graph = useStore((s) => (s.graphMode ? s.viewGraph : s.graph));
  const layerId = useStore((s) => s.sel.layerId);
  const l = layerId ? findClip(layerId) : undefined;
  if (!l?.track || !isAnimated(raw) || !raw.$k?.length || !raw.$k.every((k) => typeof k.v === 'number')) return null;
  // the row must be this very param (the panel also shows params that are no clip's: camera, transitions)
  let path: string | undefined;
  const m = id.match(/^m(\d+)\.(.+)$/);
  if (id.startsWith('p.') && l.params[id.slice(2)] === raw) path = id;
  else if (m && l.masks[+m[1]]?.params[m[2]] === raw) path = `m.${l.masks[+m[1]].id}.${m[2]}`;
  else if (id.startsWith('fx.')) {
    const key = id.slice(id.lastIndexOf('.') + 1);
    const e = effectsOf(l).find((x) => x.params[key] === raw);
    if (e) path = `e.${e.id}.${key}`;
  } else if (id.startsWith('sfx.')) {
    const p = rowPath(l, id);
    if (p && paramMap(l, p)?.[p.slice(p.lastIndexOf('.') + 1)] === raw) path = p;
  }
  if (!path) return null;
  const on = graph.includes(graphId(l.track, path));
  return (
    <button className={`gr-btn ${on ? 'on' : ''}`} aria-pressed={on} title={`${on ? 'take out of' : 'show the curve in'} the ${inView ? 'graph view' : 'graph under the track'}`}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); toggleGraph(l.track!, path); }}><L.ChartSpline /></button>
  );
};

// ---- the row head (the track heads column) ---------------------------------------------------------

const Value: React.FC<{ parts: Part[] }> = ({ parts }) => {
  const t = useTime();
  const p = parts.find((x) => t >= x.layer.start && t < x.layer.end) ?? parts[0];
  return <span className="gr-val">{p ? num(Number(baseAt(p.raw, t, 0))) : ''}</span>;
};

export const GraphHead: React.FC<{ track: string; rows: KeyRow[]; clips: Layer[]; height: number }> = ({ track, rows, clips, height }) => {
  const view = useView(track);
  const active = rows.some((r) => r.path === view.active) ? view.active : rows[0]?.path;
  const close = () => store.set({ graph: store.state.graph.filter((x) => !x.startsWith(`${track}|`)) });
  return (
    <div className="gr-head" style={{ height }} onClick={(e) => e.stopPropagation()}>
      <div className="gr-bar">
        <L.ChartSpline />
        <span>Graph</span>
        <button className={view.shared ? 'on' : ''} onClick={() => graphView.set(track, { shared: !view.shared })}
          title={view.shared ? 'One value axis for all curves — click to let each curve fill the height' : 'Each curve fills the height — click for one value axis for all'}><L.Ruler /></button>
        <button onClick={close} title="close the graph"><L.X /></button>
      </div>
      <div className="gr-list">
        {rows.map((r, i) => (
          <div key={r.path} className={`gr-item ${active === r.path ? 'on' : ''}`} title={`${r.group} › ${r.label}\nclick = its values on the axis, drawn on top · dbl-click = select all its keys`}
            onClick={() => graphView.set(track, { active: r.path })}
            onDoubleClick={() => { const ks = r.keys.map((k) => ({ layer: k.layer, path: r.path, t: k.k.t })); store.set({ keySel: ks, sel: { layerId: ks[0]?.layer } }); }}>
            <i style={{ background: graphColor(i) }} />
            <span className="gr-name">{r.label}</span>
            <Value parts={partsOf(r.path, clips)} />
            <button onClick={(e) => { e.stopPropagation(); toggleGraph(track, r.path); }} title="take out of the graph"><L.X /></button>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---- the curves (the lanes) ------------------------------------------------------------------------

type Side = 'hi' | 'ho';
type Hit =
  | { kind: 'handle'; s: Series; p: Part; i: number; side: Side }
  | { kind: 'key'; s: Series; p: Part; i: number }
  | { kind: 'curve'; s: Series; p: Part; t: number; v: number };

interface Props {
  track: string;
  rows: GraphRow[];
  clips: Layer[];
  top: number;
  width: number;
  height: number;
  zoom: number;
  scroll: number;
  /** the timeline's snapping of a time */
  snap: (t: number, alt: boolean) => number;
  /** snapping for a drag of these keys (shows where it snaps until endSnap) */
  keySnap: (moving: KeyRef[], dup: boolean) => (t: number, alt: boolean) => number;
  endSnap: () => void;
  /** open the keyframe menu (the selection is set) */
  onKeyMenu: (x: number, y: number) => void;
}

const refOf = (s: Series, p: Part, i: number): KeyRef => ({ layer: p.layer.id, path: s.path, t: p.keys[i].t });
const liveSel = () => store.state.keySel;

function follow(move: (e: MouseEvent) => void, up: () => void) {
  const done = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', done); up(); };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', done);
}

export const GraphLane: React.FC<Props> = ({ track, rows, clips, top, width, height, zoom, scroll, snap, keySnap, endSnap, onKeyMenu }) => {
  const view = useView(track);
  const keySel = useStore((s) => s.keySel);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ ranges: Ranges; at?: { ref: KeyRef; side?: Side } } | null>(null);
  const [marq, setMarq] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; lx: number; ly: number } | null>(null);
  const shared = !!view.shared;
  const unified = track === ALL;
  const auto = useStore((s) => s.graphAuto);
  const from = unified ? scroll : 0, to = unified ? scroll + width / zoom : 0;
  const series = useMemo(() => seriesOf(rows, clips, shared, drag?.ranges ?? null, unified ? { from, to, auto } : undefined),
    [rows, clips, shared, drag?.ranges, unified, from, to, auto, view.rev]);
  const active = series.find((s) => s.id === view.active) ?? series[0];

  useEffect(() => {
    if (reveal !== track) return;
    reveal = null;
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [rows.length]);

  const X = (t: number) => (t - scroll) * zoom;
  const T = (x: number) => x / zoom + scroll;
  const inner = Math.max(1, height - 2 * PAD);
  const Y = (s: Series, v: number) => PAD + ((s.hi - v) / (s.hi - s.lo)) * inner;
  const V = (s: Series, y: number) => s.hi - ((y - PAD) / inner) * (s.hi - s.lo);
  const selected = (s: Series, p: Part, i: number) => keySel.some((r) => sameKey(r, refOf(s, p, i)));
  /** the active curve last: drawn on top, found first */
  const drawn = [...series.filter((s) => s !== active), ...(active ? [active] : [])];
  const span = (p: Part): [number, number] => [Math.min(p.layer.start, p.keys[0].t), Math.max(p.layer.end, p.keys[p.keys.length - 1].t)];

  /** the handles on show: of selected keys, on their bezier sides */
  const handles = drawn.flatMap((s) => s.parts.flatMap((p) => p.keys.flatMap((k, i) => {
    if (!selected(s, p, i)) return [];
    const h = handlesAt(p.keys, i);
    return (['hi', 'ho'] as const).flatMap((side) => (h[side] ? [{ s, p, i, side, x: X(k.t + h[side]![0]), y: Y(s, Number(k.v) + h[side]![1]) }] : []));
  })));

  const hitAt = (x: number, y: number): Hit | null => {
    let best: Hit | null = null, bd = 8;
    for (const h of handles) { const d = Math.hypot(h.x - x, h.y - y); if (d <= bd) { bd = d; best = { kind: 'handle', s: h.s, p: h.p, i: h.i, side: h.side }; } }
    if (best) return best;
    bd = 9;
    for (const s of drawn) for (const p of s.parts) p.keys.forEach((k, i) => {
      const d = Math.hypot(X(k.t) - x, Y(s, Number(k.v)) - y);
      if (d <= bd) { bd = d; best = { kind: 'key', s, p, i }; }
    });
    if (best) return best;
    bd = 7;
    for (const s of drawn) for (const p of s.parts) {
      const [a, b] = span(p);
      // a few times around the pointer: a steep stretch is close sideways, not straight above or below
      for (let dx = -6; dx <= 6; dx += 1) {
        const t = T(x + dx);
        if (t < a || t > b) continue;
        const v = Number(baseAt(p.raw, t, 0));
        const d = Math.hypot(dx, Y(s, v) - y);
        if (d <= bd) { bd = d; best = { kind: 'curve', s, p, t, v }; }
      }
    }
    return best;
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const rangesNow = (): Ranges => new Map(series.map((s) => [s.id, [s.lo, s.hi]]));

  // ---- the graph view's values by hand: Alt + drag or scroll stretches them, plain scroll then moves them ------------
  /** `from`, each range stretched (f < 1) or squeezed about the value at height y, moved by `dy` pixels */
  const byHand = (from: Ranges, y: number, f: number, dy = 0) => {
    for (const [id, [lo, hi]] of from) {
      const v = hi - ((y - PAD) / inner) * (hi - lo), d = (dy / inner) * (hi - lo);
      if ((hi - lo) * f < 1e-6 || (hi - lo) * f > 1e9) continue;
      held.set(id, [v + (lo - v) * f - d, v + (hi - v) * f - d]);
    }
    store.set({ graphAuto: false });
    graphView.set(track, { rev: ++revs });
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e) => {
    if (!unified || e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    if (!e.altKey && auto) return;
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey) byHand(rangesNow(), local(e).y, Math.exp(px * 0.004));
    else byHand(rangesNow(), 0, 1, px);
  };
  useEffect(() => {
    const el = box.current!, on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  // ---- drag keys: time and value, from the keys as they were when it began ---------------------------
  const dragKeys = (e: React.MouseEvent, s: Series, p: Part, i: number) => {
    const ref = refOf(s, p, i);
    let sel = liveSel();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      store.set({ keySel: selected(s, p, i) ? sel.filter((k) => !sameKey(k, ref)) : [...sel, ref], sel: { layerId: p.layer.id } });
      return;
    }
    if (!selected(s, p, i)) sel = [ref];
    store.set({ keySel: sel, sel: { layerId: p.layer.id } });
    if (p.layer.locked || pathLocked(p.layer, s.path)) return;
    const lists = new Map<string, { layer: string; path: string; keys: Keyframe[]; at: number[]; s?: Series; def?: ParamDef }>();
    for (const r of sel) {
      const id = `${r.layer}|${r.path}`;
      let l = lists.get(id);
      if (!l) {
        const of = series.find((x) => x.path === r.path && x.parts.some((q) => q.layer.id === r.layer));
        const part = of?.parts.find((x) => x.layer.id === r.layer);
        if (part && (part.layer.locked || pathLocked(part.layer, r.path))) continue;
        lists.set(id, (l = { layer: r.layer, path: r.path, keys: paramKeys(r.layer, r.path), at: [], s: part ? of : undefined, def: part?.def }));
      }
      const j = l.keys.findIndex((k) => Math.abs(k.t - r.t) < EPS);
      if (j >= 0) l.at.push(j);
    }
    const moving = [...lists.values()].filter((l) => l.at.length);
    const minT = Math.min(...moving.flatMap((l) => l.at.map((j) => l.keys[j].t)));
    const kt = p.keys[i].t, sx = e.clientX, sy = e.clientY;
    const merge = `graph-keys-${Date.now()}`;
    const dup = e.altKey;
    const ranges = rangesNow();
    let moved = false;
    const snapKey = keySnap(sel, dup);
    let last: { dt: number; at: KeyRef[] } = { dt: 0, at: sel };
    /** the lists with the picked keys moved (a key under a moved one goes) */
    const build = (dt: number, dy: number) => {
      const fps = outNow().fps;
      const refs: KeyRef[] = [];
      const out = moving.map((l) => {
        const picked = l.at.map((j) => {
          const k = l.keys[j];
          const nv = l.s && typeof k.v === 'number' && dy ? legal(k.v - (dy / inner) * (l.s.hi - l.s.lo), l.def, k.v) : k.v;
          return { ...k, t: Math.max(0, onFrame(k.t + dt, fps)), v: nv };
        });
        const rest = l.keys.filter((k, j) => (dup || !l.at.includes(j)) && !picked.some((q) => Math.abs(q.t - k.t) < 1e-3));
        for (const q of picked) refs.push({ layer: l.layer, path: l.path, t: q.t });
        return { layer: l.layer, path: l.path, keys: [...picked, ...rest].sort((a, b) => a.t - b.t) };
      });
      writeKeys(out, merge);
      store.set({ keySel: refs });
      return refs;
    };
    setDrag({ ranges, at: { ref } });
    follow((ev) => {
      let dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } // Shift: only time, or only value
      // a few px of slack sideways, so that changing a value doesn't retime the key
      if (Math.abs(dx) < 4) endSnap();
      const dt = Math.abs(dx) < 4 ? 0 : Math.max(-minT, snapKey(kt + dx / zoom, ev.altKey && !dup) - kt);
      const refs = build(dt, dy);
      const mine = refs.find((r) => r.layer === ref.layer && r.path === ref.path && Math.abs(r.t - r4(kt + dt)) < 1e-3);
      last = { dt, at: refs };
      setDrag({ ranges, at: mine ? { ref: mine } : undefined });
    }, () => {
      setDrag(null);
      endSnap();
      if (!moved) store.seek(kt);
    });
  };

  // ---- drag a handle ------------------------------------------------------------------------------
  const dragHandle = (e: React.MouseEvent, s: Series, p: Part, i: number, side: Side) => {
    if (p.layer.locked || pathLocked(p.layer, s.path)) return;
    const keys = paramKeys(p.layer.id, s.path);
    const eff = handlesAt(keys, i);
    const other: Side = side === 'hi' ? 'ho' : 'hi';
    const dir = side === 'ho' ? 1 : -1;
    const len = side === 'ho' ? keys[i + 1].t - keys[i].t : keys[i].t - keys[i - 1].t;
    const oLen = side === 'ho' ? (i > 0 ? keys[i].t - keys[i - 1].t : 0) : (i < keys.length - 1 ? keys[i + 1].t - keys[i].t : 0);
    const merge = `graph-handle-${Date.now()}`;
    const ranges = rangesNow();
    const broken = !!keys[i].br || e.altKey; // Alt: let this handle move on its own
    const sx = e.clientX, sy = e.clientY;
    const ref = refOf(s, p, i);
    let moved = false;
    setDrag({ ranges, at: { ref, side } });
    follow((ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      const at = local(ev);
      const k = keys[i];
      const dt = dir * Math.max(len * 0.001, Math.min(len, dir * (T(at.x) - k.t)));
      const dv = ev.shiftKey ? 0 : V(s, at.y) - Number(k.v); // Shift: level
      const n: Keyframe = { ...k };
      if (eff.hi) n.hi = [r4(eff.hi[0]), +eff.hi[1].toFixed(6)];
      if (eff.ho) n.ho = [r4(eff.ho[0]), +eff.ho[1].toFixed(6)];
      n[side] = [+dt.toFixed(6), +dv.toFixed(6)];
      if (broken) n.br = true;
      else {
        const o = eff[other];
        if (o) {
          // in line with this one, as long on screen as it was
          const sc = inner / (s.hi - s.lo);
          const mine = Math.hypot(dt * zoom, dv * sc) || 1, theirs = Math.hypot(o[0] * zoom, o[1] * sc);
          let h: Handle = [(-dt * theirs) / mine, (-dv * theirs) / mine];
          if (Math.abs(h[0]) > oLen) h = [h[0] * (oLen / Math.abs(h[0])), h[1] * (oLen / Math.abs(h[0]))];
          n[other] = [+h[0].toFixed(6), +h[1].toFixed(6)];
        }
      }
      writeKeys([{ layer: p.layer.id, path: s.path, keys: keys.map((q, j) => (j === i ? n : q)) }], merge);
    }, () => setDrag(null));
  };

  // ---- add keys -----------------------------------------------------------------------------------
  const addKey = (x: number, y: number) => {
    const hit = hitAt(x, y);
    if (hit && hit.kind !== 'curve') return;
    const s = hit?.s ?? active;
    if (!s) return;
    const t = onFrame(Math.max(0, hit ? hit.t : T(x)), outNow().fps);
    const p = hit?.p ?? s.parts.find((q) => { const [a, b] = span(q); return t >= a && t <= b; });
    if (!p || p.layer.locked || pathLocked(p.layer, s.path)) return;
    const raw = { ...p.raw, $k: paramKeys(p.layer.id, s.path) };
    // on the curve: as it is; elsewhere: where the pointer is
    const next = hit ? insertKey(raw, t, 0) : setKey(raw, t, legal(V(s, y), p.def, Number(baseAt(raw, t, 0))), raw.$k.filter((k) => k.t < t).pop()?.e);
    writeKeys([{ layer: p.layer.id, path: s.path, keys: next.$k! }]);
    graphView.set(track, { active: s.id });
    store.set({ keySel: [{ layer: p.layer.id, path: s.path, t }], sel: { layerId: p.layer.id } });
  };

  const onDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    if (IS_MAC && e.ctrlKey) return; // a right-click: the context menu handles it
    const { x, y } = local(e);
    const hit = hitAt(x, y);
    if (hit) graphView.set(track, { active: hit.s.id });
    if (hit?.kind === 'handle') { dragHandle(e, hit.s, hit.p, hit.i, hit.side); return; }
    if (hit?.kind === 'key') { dragKeys(e, hit.s, hit.p, hit.i); return; }
    if (e.detail === 2) { addKey(x, y); return; }
    if (unified && e.altKey) {
      const start = rangesNow(), sy = e.clientY;
      let moved = false;
      follow((ev) => {
        if (!moved && Math.abs(ev.clientY - sy) < 3) return;
        moved = true;
        byHand(start, y, Math.exp((sy - ev.clientY) * 0.006));
      }, () => { if (!moved) store.seek(snap(T(x), true)); });
      return;
    }
    // empty space: a box picks keys, a click deselects and moves the playhead
    const add = e.shiftKey || e.ctrlKey || e.metaKey, alt = e.altKey;
    let b = { x0: x, y0: y, x1: x, y1: y }, dragged = false;
    follow((ev) => {
      const at = local(ev);
      b = { ...b, x1: at.x, y1: at.y };
      if (!dragged && Math.hypot(b.x1 - x, b.y1 - y) < 4) return;
      dragged = true;
      setMarq(b);
    }, () => {
      setMarq(null);
      if (!dragged) {
        if (!add) store.set({ keySel: [] });
        store.seek(snap(T(x), alt));
        return;
      }
      const hits: KeyRef[] = [];
      for (const s of series) for (const p of s.parts) p.keys.forEach((k, i) => {
        const kx = X(k.t), ky = Y(s, Number(k.v));
        if (kx >= Math.min(b.x0, b.x1) && kx <= Math.max(b.x0, b.x1) && ky >= Math.min(b.y0, b.y1) && ky <= Math.max(b.y0, b.y1)) hits.push(refOf(s, p, i));
      });
      const base = add ? liveSel().filter((k) => !hits.some((h) => sameKey(h, k))) : [];
      store.set({ keySel: [...base, ...hits], ...(hits[0] ? { sel: { layerId: hits[0].layer } } : {}) });
    });
  };

  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = local(e);
    const hit = hitAt(x, y);
    if (hit) graphView.set(track, { active: hit.s.id });
    if (hit && hit.kind !== 'curve') {
      if (!selected(hit.s, hit.p, hit.i)) store.set({ keySel: [refOf(hit.s, hit.p, hit.i)], sel: { layerId: hit.p.layer.id } });
      onKeyMenu(e.clientX, e.clientY);
      return;
    }
    setMenu({ x: e.clientX, y: e.clientY, lx: x, ly: y });
  };

  // ---- drawing --------------------------------------------------------------------------------------
  const hit = hover && !drag && !marq ? hitAt(hover.x, hover.y) : null;

  /** the curve of one clip: `main` between its keys, `ext` the level run before the first and after the last */
  const paths = (s: Series, p: Part) => {
    const f = (x: number) => x.toFixed(1);
    const at = (t: number, v: number) => `${f(X(t))} ${f(Y(s, v))}`;
    const [a, b] = span(p);
    const first = p.keys[0], last = p.keys[p.keys.length - 1];
    let ext = '', main = '';
    if (a < first.t) ext += `M${at(a, Number(first.v))}L${at(first.t, Number(first.v))}`;
    if (b > last.t) ext += `M${at(last.t, Number(last.v))}L${at(b, Number(last.v))}`;
    for (let i = 0; i < p.keys.length - 1; i++) {
      const k = p.keys[i], n = p.keys[i + 1];
      if (X(n.t) < -20 || X(k.t) > width + 20) continue;
      const v0 = Number(k.v), v1 = Number(n.v);
      main += `M${at(k.t, v0)}`;
      if (k.e === 'hold') main += `L${at(n.t, v0)}L${at(n.t, v1)}`;
      else if (k.e === 'holdNext') main += `L${at(k.t, v1)}L${at(n.t, v1)}`;
      else if (k.e !== 'linear' && k.e !== undefined) {
        const ta = Math.max(k.t, T(-20)), tb = Math.min(n.t, T(width + 20));
        if (ta > k.t) main += `M${at(ta, segNumber(p.keys, i, ta))}`;
        const N = Math.max(2, Math.min(600, Math.ceil(((tb - ta) * zoom) / 2)));
        for (let j = 1; j <= N; j++) { const t = ta + ((tb - ta) * j) / N; main += `L${at(t, t >= n.t ? v1 : segNumber(p.keys, i, t))}`; }
      } else main += `L${at(n.t, v1)}`;
    }
    return { main, ext };
  };

  const ticks = (() => {
    if (!active) return [];
    const range = active.hi - active.lo;
    const raw = (range * 30) / inner;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? mag * 10;
    const lo = V(active, height - 2), hi = V(active, 2);
    const out: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi && out.length < 60; v += step) out.push(+v.toPrecision(12));
    return out;
  })();

  /** the point the pointer is on (or the dragged one): crosshair and what it is */
  const focus = (() => {
    const at = drag?.at;
    if (at) {
      const s = series.find((x) => x.path === at.ref.path && x.parts.some((q) => q.layer.id === at.ref.layer)), p = s?.parts.find((x) => x.layer.id === at.ref.layer);
      const i = p?.keys.findIndex((k) => Math.abs(k.t - at.ref.t) < 1e-3) ?? -1;
      if (!s || !p || i < 0) return null;
      return describe(s, p, i, at.side);
    }
    if (!hit) return null;
    if (hit.kind === 'curve') return { s: hit.s, x: X(hit.t), y: Y(hit.s, hit.v), text: `${hit.s.label}  ${num(hit.v)}`, sub: `${fmtTime(hit.t)} · double-click: add a key`, ghost: true };
    return describe(hit.s, hit.p, hit.i, hit.kind === 'handle' ? hit.side : undefined);
  })();

  function describe(s: Series, p: Part, i: number, side?: Side) {
    const k = p.keys[i], v = Number(k.v);
    if (side) {
      const h = handlesAt(p.keys, i)[side];
      if (!h) return null;
      const speed = Math.abs(h[0]) > 1e-9 ? `${num(h[1] / h[0])} /s` : 'vertical';
      return { s, x: X(k.t + h[0]), y: Y(s, v + h[1]), text: `speed ${speed}`, sub: k.br ? 'free handle · Shift: level' : 'drag · Alt: this side only · Shift: level', ghost: false };
    }
    return { s, x: X(k.t), y: Y(s, v), text: `${s.label}  ${num(v)}`, sub: `${fmtTime(k.t)} · ${i === p.keys.length - 1 ? 'last key' : EASE_LABELS[k.e ?? 'linear'] ?? k.e}`, ghost: false };
  }

  const cursor = drag ? 'grabbing' : hit?.kind === 'key' || hit?.kind === 'handle' ? 'grab' : hit?.kind === 'curve' ? 'copy' : 'crosshair';
  const hot = hit?.kind === 'curve' ? hit.p : null;

  return (
    <div className="gr-lane" ref={box} style={{ top, height, width, cursor }}
      onMouseDown={onDown} onContextMenu={onMenu}
      onMouseMove={(e) => { if (!menu) setHover(local(e)); }} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height}>
        {active ? ticks.map((v) => (
          <g key={v} className={`gr-tick ${v === 0 ? 'zero' : ''}`}>
            <line x1={0} x2={width} y1={Y(active, v)} y2={Y(active, v)} />
            <text x={4} y={Y(active, v) - 2} style={shared || series.length < 2 ? undefined : { fill: active.color }}>{num(v)}</text>
          </g>
        )) : null}
        {drawn.map((s) => s.parts.map((p) => {
          const d = paths(s, p);
          return (
            <g key={`${s.id}:${p.layer.id}`} className={`gr-curve ${s === active ? 'active' : ''} ${hot === p && hit?.s === s ? 'hot' : ''}`} style={{ color: s.color }}>
              <path className="ext" d={d.ext} />
              <path d={d.main} />
            </g>
          );
        }))}
        {handles.map((h) => {
          const k = h.p.keys[h.i];
          const on = (hit?.kind === 'handle' && hit.p === h.p && hit.s === h.s && hit.i === h.i && hit.side === h.side)
            || (drag?.at?.side === h.side && sameKey(drag.at.ref, refOf(h.s, h.p, h.i)));
          return (
            <g key={`${h.s.id}:${h.p.layer.id}:${h.i}:${h.side}`} className={`gr-handle ${on ? 'on' : ''} ${k.br ? 'free' : k[h.side] ? 'set' : 'auto'}`}>
              <line x1={X(k.t)} y1={Y(h.s, Number(k.v))} x2={h.x} y2={h.y} />
              <circle cx={h.x} cy={h.y} r={on ? 5.5 : 3.5} />
            </g>
          );
        })}
        {focus ? (
          <g className="gr-cross" style={{ color: focus.s.color }}>
            <line x1={0} x2={width} y1={focus.y} y2={focus.y} />
            <line x1={focus.x} x2={focus.x} y1={0} y2={height} />
            {focus.ghost ? <circle className="ghost" cx={focus.x} cy={focus.y} r={4.5} /> : <circle className="halo" cx={focus.x} cy={focus.y} r={10} />}
          </g>
        ) : null}
        {drawn.map((s) => s.parts.map((p) => p.keys.map((k, i) => {
          const x = X(k.t);
          if (x < -12 || x > width + 12) return null;
          const y = Y(s, Number(k.v));
          const sel = selected(s, p, i);
          const on = (hit?.kind === 'key' && hit.s === s && hit.p === p && hit.i === i) || (!!drag?.at && !drag.at.side && sameKey(drag.at.ref, refOf(s, p, i)));
          const r = on ? 6.5 : 4.5;
          const shape = k.e === 'bezier' || (i > 0 && p.keys[i - 1].e === 'bezier') ? <circle cx={x} cy={y} r={r} />
            : k.e === 'hold' || k.e === 'holdNext' ? <rect x={x - r + 0.5} y={y - r + 0.5} width={2 * r - 1} height={2 * r - 1} />
              : <path d={`M${x} ${y - r - 1}L${x + r + 1} ${y}L${x} ${y + r + 1}L${x - r - 1} ${y}Z`} />;
          return <g key={`${s.id}:${p.layer.id}:${i}`} className={`gr-key ${sel ? 'sel' : ''} ${on ? 'on' : ''}`} style={{ color: s.color }}>{shape}</g>;
        })))}
        {marq ? <rect className="gr-box" x={Math.min(marq.x0, marq.x1)} y={Math.min(marq.y0, marq.y1)} width={Math.abs(marq.x1 - marq.x0)} height={Math.abs(marq.y1 - marq.y0)} /> : null}
      </svg>
      {focus ? (
        <div className="gr-tip" style={{
          borderColor: focus.s.color,
          ...(focus.x > width - 230 ? { right: width - focus.x + 12 } : { left: focus.x + 12 }),
          ...(focus.y > height - 48 ? { bottom: height - focus.y + 8 } : { top: focus.y + 8 }),
        }}>
          <b>{focus.text}</b>
          <span>{focus.sub}</span>
        </div>
      ) : null}
      {!series.some((s) => s.parts.length) ? <div className="gr-empty">{unified ? 'switch on the graph button of a property in the list' : 'no keyframes to draw'}</div> : null}
      {menu ? <LaneMenu {...menu} track={track} series={series} active={active} shared={shared} hit={hitAt(menu.lx, menu.ly)} add={() => addKey(menu.lx, menu.ly)} close={() => setMenu(null)} /> : null}
    </div>
  );
};

// ---- the graph view: every track's graphed params in one lane, in place of the timeline's rows --------------------

/** a track in the list: every keyframed param of its clips */
export interface GraphTrack { id: string; name: string; rows: KeyRow[]; clips: Layer[] }

type ViewProps = Omit<Props, 'track' | 'rows' | 'clips' | 'top' | 'height'> & {
  tracks: GraphTrack[];
  headWidth: number;
  /** drawn over the lane: the playhead, the snap line */
  children?: React.ReactNode;
};

export const GraphView: React.FC<ViewProps> = ({ tracks, headWidth, children, ...lane }) => {
  const graph = useStore((s) => s.viewGraph);
  const view = useView(ALL);
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(200);
  useEffect(() => {
    const el = box.current!, ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // the graphed ones, in the list's order: what is drawn, and where each one's colour comes from
  const rows = useMemo<GraphRow[]>(() => tracks.flatMap((tr) => tr.rows
    .filter((r) => isNumberRow(r) && graph.includes(graphId(tr.id, r.path)))
    .map((r) => ({ ...r, id: graphId(tr.id, r.path), track: tr.id, clips: tr.clips }))), [tracks, graph]);
  const active = rows.some((r) => r.id === view.active) ? view.active : rows[0]?.id;
  return (
    <div className="gv" ref={box}>
      <div className="gv-heads" style={{ width: headWidth }}>
        {tracks.filter((tr) => tr.rows.length).map((tr) => (
          <React.Fragment key={tr.id}>
            <div className="gv-track">{tr.name}</div>
            {tr.rows.map((r) => {
              const id = graphId(tr.id, r.path), at = rows.findIndex((x) => x.id === id);
              return (
                <div key={r.path} className={`gr-item ${active === id ? 'on' : ''}`} title={`${r.group} › ${r.label} · ${r.keys.length} keys\nclick = select all its keys, draw it on top`}
                  onClick={(e) => {
                    if (at >= 0) graphView.set(ALL, { active: id });
                    const ks = r.keys.map((k) => ({ layer: k.layer, path: r.path, t: k.k.t }));
                    store.set({ keySel: e.shiftKey || e.ctrlKey || e.metaKey ? [...liveSel(), ...ks] : ks, sel: { layerId: ks[0]?.layer } });
                  }}>
                  <i style={{ background: at >= 0 ? graphColor(at) : 'transparent' }} />
                  <span className="dgroup">{r.group}</span>
                  <span className="gr-name">{r.label}</span>
                  {isNumberRow(r) ? <Value parts={partsOf(r.path, tr.clips)} /> : null}
                  {isNumberRow(r)
                    ? <button className={`gr-btn ${at >= 0 ? 'on' : ''}`} style={at >= 0 ? { color: graphColor(at) } : undefined} aria-pressed={at >= 0}
                        title={at >= 0 ? 'take out of the graph' : 'show the curve in the graph'} onClick={(e) => { e.stopPropagation(); toggleGraph(tr.id, r.path); }}><L.ChartSpline /></button>
                    : <span className="gr-btn-gap" />}
                </div>
              );
            })}
          </React.Fragment>
        ))}
        {!tracks.some((tr) => tr.rows.length) ? <div className="gv-track">no keyframes yet</div> : null}
      </div>
      <div className="gv-lane">
        <GraphLane {...lane} track={ALL} rows={rows} clips={NO_CLIPS} top={0} height={height} />
        {children}
      </div>
    </div>
  );
};

/** right-click away from the keys */
const LaneMenu: React.FC<{
  x: number; y: number; track: string; series: Series[]; active?: Series; shared: boolean; hit: Hit | null; add: () => void; close: () => void;
}> = ({ x, y, track, series, active, shared, hit, add, close }) => {
  const ref = useRef<HTMLDivElement>(null);
  const keySel = useStore((s) => s.keySel);
  useDismiss(ref, close);
  const s = hit?.s ?? active;
  const act = (fn: () => void) => () => { fn(); close(); };
  const keysOfSeries = (list: Series[]) => list.flatMap((q) => q.parts.flatMap((p) => p.keys.map((_, i) => refOf(q, p, i))));
  const pick = (refs: KeyRef[]) => store.set({ keySel: refs, ...(refs[0] ? { sel: { layerId: refs[0].layer } } : {}) });
  const here = keySel.filter((k) => series.some((q) => q.path === k.path && q.parts.some((p) => p.layer.id === k.layer)));
  return (
    <div className="popover ctxmenu keymenu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 250), top: Math.max(8, Math.min(y, window.innerHeight - 260)) }}
      onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <div className="cat">Graph{s ? ` · ${s.label}` : ''}</div>
      <button onClick={act(add)}><L.Plus /> Add key here <i>dbl-click</i></button>
      {s ? <button onClick={act(() => pick(keysOfSeries([s])))}>Select its keys</button> : null}
      {series.length > 1 ? <button onClick={act(() => pick(keysOfSeries(series)))}>Select all graphed keys</button> : null}
      {here.length ? <button className="danger" onClick={act(() => deleteKeys(here))}>Delete {here.length} selected key{here.length === 1 ? '' : 's'} <i>Del</i></button> : null}
      <div className="sep" />
      <button onClick={act(() => graphView.set(track, { shared: !shared }))}>{shared ? <L.SquareCheck /> : <L.Square />} One value axis for all</button>
      {s ? <button onClick={act(() => toggleGraph(s.track ?? track, s.path))}>Take {s.label} out</button> : null}
      {track === ALL
        ? <button onClick={act(() => store.set({ graphMode: false }))}><L.X /> Leave the graph view</button>
        : <button onClick={act(() => store.set({ graph: store.state.graph.filter((q) => !q.startsWith(`${track}|`)) }))}><L.X /> Close graph</button>}
    </div>
  );
};
