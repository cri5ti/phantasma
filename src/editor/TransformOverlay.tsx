// Transform HUD on the player (transport bar → transform, or R). It drives the clip's ordinary params:
//   drag inside the frame   Offset X/Y            (Shift: one axis · snaps back to 0)
//   drag a corner           Scale
//   drag the knob           Rotation              (Shift: 15° steps)
//   drag the target         Center X/Y            (the picture stays put; snaps to corners / edges · double-click: middle)
// Alt / ⌘ switches snapping off. Values are written like a typed one: onto the key at the playhead when animated.
// Coordinates: an SVG in stage units over the letterboxed player (getScreenCTM handles fit + zoom / pan); the drags are
// worked out in the space before the project camera.
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Player as PlayerRef } from '../render/player';
import { lockedBy } from './templateActions';
import { CAMERA_PARAMS, cameraMatrix, cameraState, COMMON_PARAMS, COMP_PARAMS, mediaRect, MEDIA_PARAMS, VIDEO_PARAMS } from '../comp/common';
import { trackedCommon } from '../comp/effects/track';
import { baseAt, easeForKey, evalParams, isAnimated, setValue, type Values } from '../core/params';
import { containerOf } from '../core/timeline';
import type { Layer, ParamValue } from '../core/types';
import { depthAt, facing, invert3, layerHomography, movePivot, project3, type LayerXform, type XY } from '../core/xform';
import { assetsVersion, onAssets } from '../gen/assets';
import { getGen } from '../gen/registry';
import { compShift, store, useStore, useTempo, useTime, outOf } from './store';
import { compOutput } from '../core/output';

export function toggleTransform() {
  const on = !store.state.xform;
  // one tool at a time on the player
  store.set(on ? { xform: true, meshEdit: 'off', keyView: null, maskEdit: false, maskDraw: null, trackEdit: null, screenEdit: null } : { xform: false });
  try { localStorage.setItem('mv.xform', on ? '1' : '0'); } catch { /* ignore */ }
}

export const TransformOverlay: React.FC<{ zoom: number }> = () => {
  // (`zoom` only re-renders us when the view zooms, so the handles keep their size on screen)
  const on = useStore((s) => s.xform && !s.keyView && !s.trackEdit && !s.screenEdit);
  return on ? <Hud /> : null;
};

type Tool = 'move' | 'scale' | 'rotate' | 'pivot';
type Key = 'x' | 'y' | 'z' | 'scale' | 'rotation' | 'pivotX' | 'pivotY';
const DIGITS: Record<Key, number> = { x: 2, y: 2, z: 2, scale: 4, rotation: 2, pivotX: 4, pivotY: 4 };
const DEF = Object.fromEntries(COMMON_PARAMS.map((d) => [d.key, d]));

/** a constant, or a whole curve, moved by `d` */
function offsetAll(raw: ParamValue | undefined, d: number, fallback: number, digits: number): ParamValue {
  const add = (v: unknown) => +((typeof v === 'number' ? v : fallback) + d).toFixed(digits);
  if (!isAnimated(raw)) return add(raw);
  return { ...raw, ...(raw.v !== undefined || !raw.$k?.length ? { v: add(raw.v) } : {}), ...(raw.$k ? { $k: raw.$k.map((k) => ({ ...k, v: add(k.v) })) } : {}) };
}

const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];

const Hud: React.FC = () => {
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId));
  const meshOn = useStore((s) => s.meshEdit !== 'off');
  const template = useStore(() => lockedBy(layer)?.name);
  const W = useStore((s) => outOf(s).width);
  const H = useStore((s) => outOf(s).height);
  const camera = useStore((s) => (s.comp ? undefined : s.project.camera));
  const duration = useStore((s) => s.project.duration);
  const media = useStore((s) => s.media);
  const audio = useStore((s) => s.audio);
  const t = useTime();
  const tempo = useTempo();
  useSyncExternalStore(onAssets, assetsVersion); // shader generators declare their params once loaded
  const svg = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(1); // stage units per screen px
  const [area, setArea] = useState<number[] | null>(null); // the preview pane in stage units: x0 y0 x1 y1
  const [dragging, setDragging] = useState<Tool | null>(null);
  const stop = useRef<(() => void) | null>(null);

  const measure = () => {
    const m = svg.current?.getScreenCTM();
    const v = m ? 1 / Math.max(1e-6, Math.hypot(m.a, m.b)) : 1;
    setK((prev) => (Math.abs(prev - v) > prev * 0.002 ? v : prev));
    const pane = svg.current?.closest('.preview')?.getBoundingClientRect();
    if (!m || !pane) return;
    const inv = m.inverse();
    const a = new DOMPoint(pane.left, pane.top).matrixTransform(inv), b = new DOMPoint(pane.right, pane.bottom).matrixTransform(inv);
    const next = [a.x, a.y, b.x, b.y];
    setArea((prev) => (prev && next.every((n, i) => Math.abs(n - prev[i]) < v) ? prev : next));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    if (!svg.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(svg.current);
    return () => ro.disconnect();
  }, [layer?.id]);
  useEffect(() => () => stop.current?.(), []);

  if (meshOn && layer?.gen === 'mesh') return null; // the mesh overlay has the player
  if (!layer) return <div className="mesh-msg xf-msg">select a clip to transform it</div>;
  if (template) return <div className="mesh-msg xf-msg">placed by the template “{template}”: edit the template to move it</div>;
  if (t < layer.start || t >= layer.end) return <div className="mesh-msg xf-msg">move the playhead onto the clip to transform it</div>;

  const ec = { t, audio: audio?.shifted(compShift()) ?? null, tempo, layerStart: layer.start, layerEnd: layer.end };
  // (a clip following a motion track is shown where the track puts it; dragging works on from there)
  const layers = store.state.comp ? containerOf(store.state.project, store.state.comp).layers : store.state.project.layers;
  const c = trackedCommon(layer, evalParams(layer.params, COMMON_PARAMS, ec), ec, { layers, media: new Map(media.map((m) => [m.id, m])), W, H }) as Values & LayerXform;
  const cam = camera
    ? cameraMatrix(cameraState(evalParams(camera, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: duration })), c.depth, W, H)
    : new DOMMatrix();
  const camInv = cam.inverse();
  const Hm = layerHomography(c, W, H);
  const inv = invert3(Hm);
  const through = (m: DOMMatrix, [x, y]: XY): XY => { const p = m.transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };
  const show = (local: XY) => through(cam, project3(Hm, local));

  // the picture before the transform: a footage clip's fitted (maybe mirrored) rect, else the whole stage
  const footage = layer.kind === 'video' || layer.kind === 'image';
  let rect = { x: 0, y: 0, w: W, h: H };
  if (footage) {
    const m = evalParams(layer.params, layer.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS, ec);
    const item = media.find((x) => x.id === layer.media);
    const r = mediaRect(m, item?.width ?? 0, item?.height ?? 0, W, H);
    rect = m.flipX ? { ...r, x: W - r.x - r.w } : r;
  } else if (layer.kind === 'comp') {
    const sub = store.state.project.comps?.find((x) => x.id === layer.comp);
    if (sub) { const o = compOutput(store.state.project, sub); rect = mediaRect(evalParams(layer.params, COMP_PARAMS, ec), o.width, o.height, W, H); }
  }
  // some generators have params of their own under the transform's names (x / y as a fraction of the stage, rotation):
  // moving drives theirs, and a handle that would turn or scale twice over is left out
  const gen = layer.kind === 'gen' ? getGen(layer.gen) : undefined;
  const own = new Set(gen?.params.map((d) => d.key));
  const ownMove = own.has('x') && own.has('y');
  const genAt = ownMove ? evalParams(layer.params, gen!.params, ec) : null;

  const corners: XY[] = ([[0, 0], [1, 0], [1, 1], [0, 1]] as XY[]).map(([u, v]) => show([rect.x + u * rect.w, rect.y + v * rect.h]));
  const pivotLocal: XY = [c.pivotX * W, c.pivotY * H];
  const pivot = show(pivotLocal);
  const mid: XY = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
  const centre = show([rect.x + rect.w / 2, rect.y + rect.h / 2]);
  const up = sub(mid, centre);
  const len = Math.hypot(...up);
  const dir: XY = len > 1e-3 ? [up[0] / len, up[1] / len] : [0, -1];
  const knobAt = (side: number): XY => [mid[0] + dir[0] * 22 * k * side, mid[1] + dir[1] * 22 * k * side];
  const inPane = ([x, y]: XY) => !area || (x > area[0] + 6 * k && y > area[1] + 6 * k && x < area[2] - 6 * k && y < area[3] - 6 * k);
  const seen = ([x, y]: XY) => !area || (x >= area[0] && y >= area[1] && x <= area[2] && y <= area[3]);
  /**
   * A whole handle for a point: nudged off the pane's edge when the point is in view, else slid in towards the center
   * (scaling and turning work from anywhere on that line).
   */
  const reach = (p: XY): XY => {
    if (!area || inPane(p)) return p;
    if (seen(p)) return [0, 1].map((i) => Math.max(area[i] + 7 * k, Math.min(area[i + 2] - 7 * k, p[i]))) as XY;
    const from = inPane(pivot) ? pivot : inPane(centre) ? centre : null;
    if (!from) return p;
    let f = 1;
    for (const i of [0, 1]) {
      const lo = area[i] + 7 * k, hi = area[i + 2] - 7 * k;
      if (p[i] > hi) f = Math.min(f, (hi - from[i]) / (p[i] - from[i]));
      if (p[i] < lo) f = Math.min(f, (lo - from[i]) / (p[i] - from[i]));
    }
    return [from[0] + (p[0] - from[0]) * f, from[1] + (p[1] - from[1]) * f];
  };
  // outside the frame, or just inside it when the pane has no room there (a full-frame clip)
  const knob = inPane(knobAt(1)) ? knobAt(1) : inPane(knobAt(-1)) ? knobAt(-1) : reach(mid);

  const toStage = (e: { clientX: number; clientY: number }): XY => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };

  /** what a drag starts from; every move is worked out from here, so nothing drifts */
  const begin = () => {
    (window as any).__player && ((window as any).__player as PlayerRef).pause();
    const at = store.time;
    const raw = { ...layer.params } as Record<string, ParamValue | undefined>;
    const autoKey = store.state.autoKey;
    const id = layer.id, merge = `${id}.xform.${Date.now()}`;
    const touched = new Set<Key>();
    const base = (key: Key) => Number(baseAt(raw[key], at, DEF[key].default));
    /** new values as differences from the shown ones (modulation stays on top) */
    const write = (delta: Partial<Record<Key, number>>, wholeCurve: Key[] = []) => {
      const next: [Key, ParamValue | undefined][] = [];
      for (const [key, d] of Object.entries(delta) as [Key, number][]) {
        const n = ownMove && (key === 'x' || key === 'y') ? 4 : DIGITS[key]; // stage fractions, not px
        if (Math.abs(d) < 0.5 * 10 ** -n) {
          if (touched.has(key)) next.push([key, raw[key]]);
          continue;
        }
        touched.add(key);
        if (wholeCurve.includes(key)) next.push([key, offsetAll(raw[key], d, Number(DEF[key].default), n)]);
        else next.push([key, setValue(raw[key], at, +(base(key) + d).toFixed(n), autoKey, easeForKey(DEF[key], raw[key], at))]);
      }
      if (!next.length) return;
      store.edit((dp) => {
        const l = containerOf(dp, store.state.comp).layers.find((x) => x.id === id) as Layer | undefined;
        if (!l) return;
        for (const [key, v] of next) {
          if (v === undefined) delete l.params[key];
          else l.params[key] = v;
        }
      }, merge);
    };
    return { raw, autoKey, base, write };
  };
  type Start = ReturnType<typeof begin>;

  /** the center to a layer-local point, the picture staying where it is */
  const placePivot = (s: Start, local: XY) => {
    const lim = (v: number) => Math.max(-0.5, Math.min(1.5, v));
    const px = lim(local[0] / W), py = lim(local[1] / H);
    const to = movePivot(c, px, py, W, H);
    let dx = to.x - c.x, dy = to.y - c.y;
    if (ownMove) {
      // x / y are the generator's own, in stage fractions and inside the layer's scale / rotation
      if (!inv) return;
      const p = project3(Hm, pivotLocal);
      const d = sub(project3(inv, p), project3(inv, [p[0] - dx, p[1] - dy]));
      dx = d[0] / W;
      dy = d[1] / H;
    }
    // keying the center keys the offsets with it; a constant center takes the whole offset curve along
    const keyed = s.autoKey || [s.raw.pivotX, s.raw.pivotY].some((v) => isAnimated(v) && !!v.$k?.length);
    s.write({ pivotX: px - c.pivotX, pivotY: py - c.pivotY, x: dx, y: dy, z: to.z - c.z }, keyed ? [] : ['x', 'y', 'z']);
  };

  const down = (tool: Tool) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    stop.current?.();
    const from = { x: e.clientX, y: e.clientY };
    const p0 = through(camInv, toStage(e));
    const P = project3(Hm, pivotLocal);
    let s: Start | null = null;
    let angle = Math.atan2(p0[1] - P[1], p0[0] - P[0]), turned = 0;
    const move = (ev: PointerEvent) => {
      if (!s) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 3) return; // a click changes nothing
        s = begin();
        setDragging(tool);
      }
      const at = toStage(ev);
      const p = through(camInv, at);
      const snap = !(ev.altKey || ev.metaKey);
      if (tool === 'move') {
        let d = sub(p, p0);
        if (ev.shiftKey) d = Math.abs(d[0]) > Math.abs(d[1]) ? [d[0], 0] : [0, d[1]];
        const grab: XY = inv ? project3(inv, p0) : pivotLocal;
        if (ownMove) {
          if (!inv) return;
          const l = sub(project3(inv, [p0[0] + d[0], p0[1] + d[1]]), grab);
          s.write({ x: l[0] / W, y: l[1] / H });
        } else {
          const w = inv ? depthAt(Hm, grab) : 1;
          let x = c.x + d[0] * w, y = c.y + d[1] * w;
          if (snap && Math.abs(x) < 6 * k) x = 0;
          if (snap && Math.abs(y) < 6 * k) y = 0;
          // an axis Shift holds stays untouched (no snapping it away)
          s.write({ x: ev.shiftKey && !d[0] ? 0 : x - c.x, y: ev.shiftKey && !d[1] ? 0 : y - c.y });
        }
      } else if (tool === 'scale') {
        const a = sub(p0, P), b = sub(p, P);
        const n = a[0] * a[0] + a[1] * a[1];
        if (n < 16 * k * k) return; // this corner sits on the center
        let v = c.scale * Math.max(0, (a[0] * b[0] + a[1] * b[1]) / n);
        if (snap && Math.abs(v - 1) < 0.015) v = 1;
        s.write({ scale: Math.min(Math.max(DEF.scale.max!, c.scale), v) - c.scale });
      } else if (tool === 'rotate') {
        const now = Math.atan2(p[1] - P[1], p[0] - P[0]);
        let step = now - angle;
        step -= Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
        angle = now;
        turned += step;
        let v = c.rotation + (turned * 180) / Math.PI * facing(c);
        if (ev.shiftKey) v = Math.round(v / 15) * 15;
        s.write({ rotation: v - c.rotation });
      } else {
        if (!inv) return;
        let local = project3(inv, p);
        if (snap) {
          let best = 9 * k;
          for (const u of [0, 0.5, 1]) {
            for (const v of [0, 0.5, 1]) {
              for (const q of [[rect.x + u * rect.w, rect.y + v * rect.h], [u * W, v * H]] as XY[]) {
                const sq = show(q), dist = Math.hypot(sq[0] - at[0], sq[1] - at[1]);
                if (dist < best) { best = dist; local = q; }
              }
            }
          }
        }
        placePivot(s, local);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      stop.current = null;
      setDragging(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    stop.current = up;
  };

  const path = corners.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join('') + 'Z';
  const stem = own.has('rotation') ? '' : `M${mid[0]},${mid[1]}L${knob[0]},${knob[1]}`;
  const anchor = genAt ? show([Number(genAt.x) * W, Number(genAt.y) * H]) : null;
  const cursor = (p: XY) => {
    const a = ((Math.atan2(p[1] - centre[1], p[0] - centre[0]) * 180) / Math.PI + 180) % 180;
    return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
  };
  const n = (v: number, d = 0) => v.toFixed(d);
  const read = dragging === 'scale' ? `scale ${n(c.scale, 3)}`
    : dragging === 'rotate' ? `rotation ${n(c.rotation, 1)}°`
      : dragging === 'pivot' ? `center ${n(c.pivotX, 3)} · ${n(c.pivotY, 3)}`
        : dragging === 'move' ? (ownMove ? `x ${n(Number(genAt!.x), 3)} · y ${n(Number(genAt!.y), 3)}` : `offset ${n(c.x)} · ${n(c.y)}`) : '';
  return (
    <>
      <svg ref={svg} className="xf-overlay" style={{ '--px': k } as React.CSSProperties} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onContextMenu={(e) => e.preventDefault()}>
        <path d={path} className="xf-box xf-hit" onPointerDown={down('move')} />
        <path d={path + stem} className="xf-line xf-shadow" />
        <path d={path + stem} className="xf-line" />
        {anchor ? <path d={`M${anchor[0] - 7 * k},${anchor[1]}h${14 * k}M${anchor[0]},${anchor[1] - 7 * k}v${14 * k}`} className="xf-anchor" /> : null}
        {own.has('scale') ? null : corners.map((corner, i) => {
          const p = reach(corner);
          return <rect key={i} className={`xf-handle xf-hit ${seen(corner) ? '' : 'pulled'}`} x={p[0] - 5 * k} y={p[1] - 5 * k} width={10 * k} height={10 * k} style={{ cursor: cursor(p) }} onPointerDown={down('scale')} />;
        })}
        {own.has('rotation') ? null : <circle className="xf-handle xf-rot xf-hit" cx={knob[0]} cy={knob[1]} r={5.5 * k} onPointerDown={down('rotate')} />}
        <g className="xf-pivot xf-hit" onPointerDown={down('pivot')} onDoubleClick={(e) => { e.stopPropagation(); placePivot(begin(), [W / 2, H / 2]); }}>
          <circle cx={pivot[0]} cy={pivot[1]} r={8 * k} />
          <path d={`M${pivot[0] - 13 * k},${pivot[1]}h${9 * k}m${8 * k},0h${9 * k}M${pivot[0]},${pivot[1] - 13 * k}v${9 * k}m0,${8 * k}v${9 * k}`} />
          <circle cx={pivot[0]} cy={pivot[1]} r={1.5 * k} />
        </g>
      </svg>
      {read ? <div className="mesh-msg xf-msg">{read}</div> : null}
    </>
  );
};
