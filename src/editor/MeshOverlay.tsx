// Mesh deform overlay on the player (Inspector → Mesh → ✎ Mesh / ⤧ Animate).
//   Mesh mode:    click empty space = add a point · drag a point = move it · Alt+click (or right-click) = delete it
//   Animate mode: drag a point (or anywhere, with a falloff radius) = key the deform at the playhead
// Coordinates: an SVG in stage units over the letterboxed player; getScreenCTM handles fit + zoom / pan.
import React, { useRef, useState, useSyncExternalStore } from 'react';
import { containerOf } from '../core/timeline';
import type { Pt } from '../core/mesh';
import { assetsVersion, onAssets } from '../gen/assets';
import { addMeshPoint, keyDeform, meshCtx, moveMeshPoint, removeMeshPoint, type MeshCtx } from './meshEdit';
import { store, useStore, useTempo, useTime, outOf } from './store';

type Drag =
  | { kind: 'move'; i: number; start: Pt; at: Pt }
  | { kind: 'deform'; start: Pt; base: number[]; w: number[] };

export const MeshOverlay: React.FC = () => {
  const mode = useStore((s) => s.meshEdit);
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId));
  useStore((s) => s.project.camera);
  const W = useStore((s) => outOf(s).width);
  const H = useStore((s) => outOf(s).height);
  const radius = useStore((s) => s.meshRadius);
  const t = useTime();
  const tempo = useTempo();
  useSyncExternalStore(onAssets, assetsVersion);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);

  if (mode === 'off' || !layer || layer.gen !== 'mesh') return null;
  const ctx = meshCtx(layer, t, tempo, mode === 'animate');
  if (typeof ctx === 'string') return <div className="mesh-msg">{ctx}</div>;
  const { mesh, M } = ctx;
  const inv = M.inverse();
  const animate = mode === 'animate';
  // drawn positions: rest points in mesh mode, deformed in animate mode
  const pos = mesh.pts.map(([x, y], i) => (animate ? [x + ctx.off[i * 2], y + ctx.off[i * 2 + 1]] : [x, y]) as Pt);
  const stage = pos.map(([x, y]) => M.transformPoint(new DOMPoint(x, y)));
  const k = Math.sqrt(Math.abs(M.a * M.d - M.b * M.c)) || 1; // source px → stage px

  const toStage = (e: React.PointerEvent | PointerEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [q.x, q.y] as Pt;
  };
  const toSrc = (e: React.PointerEvent | PointerEvent): Pt => {
    const [x, y] = toStage(e);
    const q = inv.transformPoint(new DOMPoint(x, y));
    return [q.x, q.y];
  };
  const hit = (e: React.PointerEvent): number => {
    const [x, y] = toStage(e);
    const tol = 14 / Math.max(0.05, svg.current!.getScreenCTM()!.a); // ~14 screen px
    let best = -1, bd = tol;
    stage.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 1) return; // middle = pan the view
    e.stopPropagation();
    e.preventDefault();
    const i = hit(e);
    const p = toSrc(e);
    if (!animate) {
      if (i >= 0 && (e.altKey || e.button === 2)) return removeMeshPoint(layer, ctx, i);
      if (i < 0) return addMeshPoint(layer, ctx, p);
      drag.current = { kind: 'move', i, start: p, at: mesh.pts[i] };
    } else {
      const c = i >= 0 ? pos[i] : p;
      const w = pos.map(([x, y], j) => {
        if (radius <= 0) return j === i ? 1 : 0;
        const d = Math.hypot(x - c[0], y - c[1]) / radius;
        return j === i ? 1 : d >= 1 ? 0 : (1 - d * d) ** 2;
      });
      if (!w.some((v) => v > 0)) return;
      drag.current = { kind: 'deform', start: p, base: ctx.off.slice(), w };
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = toSrc(e);
    setHover(p);
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
    if (d.kind === 'move') moveMeshPoint(layer, ctx, d.i, [d.at[0] + dx, d.at[1] + dy], false);
    else keyDeform(layer, store.time, d.base.map((v, j) => v + d.w[j >> 1] * (j & 1 ? dy : dx)), `${layer.id}.deform.drag`);
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'move') {
      const p = toSrc(e);
      moveMeshPoint(layer, ctx, d.i, [d.at[0] + p[0] - d.start[0], d.at[1] + p[1] - d.start[1]], true);
    }
  };

  const tri = mesh.tris.map(([a, b, c]) => `M${stage[a].x},${stage[a].y}L${stage[b].x},${stage[b].y}L${stage[c].x},${stage[c].y}Z`).join('');
  // source rect outline (rest)
  const rect = [[0, 0], [ctx.sw, 0], [ctx.sw, ctx.sh], [0, ctx.sh]].map(([x, y]) => M.transformPoint(new DOMPoint(x, y)));
  const hv = hover ? M.transformPoint(new DOMPoint(hover[0], hover[1])) : null;
  const moved = animate ? ctx.off.map((v, j) => (j & 1 ? 0 : Math.hypot(v, ctx.off[j + 1]))).filter((_, j) => !(j & 1)) : [];
  return (
    <svg
      ref={svg}
      className={`mesh-overlay ${mode}`}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <path d={rect.map((q, i) => `${i ? 'L' : 'M'}${q.x},${q.y}`).join('') + 'Z'} className="mesh-bounds" />
      <path d={tri} className="mesh-tris" />
      {stage.map((q, i) => (
        <circle key={i} cx={q.x} cy={q.y} r={animate && moved[i] > 0.5 ? 7 : 5.5} className={animate && moved[i] > 0.5 ? 'mesh-pt moved' : 'mesh-pt'} />
      ))}
      {animate && hv && radius > 0 ? <circle cx={hv.x} cy={hv.y} r={radius * k} className="mesh-radius" /> : null}
      {ctx.turned ? <text x={W / 2} y={40} className="mesh-warn">layer is turned in 3D here: the mesh overlay shows it flat</text> : null}
    </svg>
  );
};
