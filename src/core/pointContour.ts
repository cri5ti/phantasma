// Authored outlines live on the effect as ordinary animation keys. A tracking job owns only its fitted samples.
import { isAnimated } from './params';
import type { ParamMap } from './types';
import type { XY } from './xform';
import type { TrackFile } from './track';

export interface OutlineKey { t: number; points: XY[] }

export function outlineKeys(params: ParamMap): OutlineKey[] {
  const raw = params.outline;
  if (!isAnimated(raw)) return [];
  return (raw.$k ?? []).flatMap((key) => {
    try {
      const points = JSON.parse(String(key.v));
      return Array.isArray(points) && points.length >= 3 && points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
        ? [{ t: key.t, points: points as XY[] }] : [];
    } catch { return []; }
  }).sort((a, b) => a.t - b.t);
}

function mix(a: XY[], b: XY[], w: number): XY[] {
  return a.map(([x,y], i) => [x + w*(b[i][0]-x), y + w*(b[i][1]-y)]);
}

/**
 * the outline at a time: the drawn keys, moved by how the fitted vertices moved between them.
 * `smooth` (frames, 0 = as fitted) averages the fitted vertices over the frames either side, nearer ones counting more
 * and doubtful ones (low quality) less. At a key the outline is still exactly the drawn one.
 */
export function outlineAt(keys: OutlineKey[], t: number, sourceAt: (time: number) => number, file?: TrackFile | null, smooth = 0): XY[] {
  if (!keys.length) return [];
  const next = keys.findIndex((k) => k.t >= t);
  const b = keys[next < 0 ? keys.length-1 : next];
  const a = next > 0 ? keys[next-1] : b;
  if (Math.abs(t-b.t) < 1e-7) return b.points;
  const w = a === b ? 0 : (t-a.t)/(b.t-a.t);
  const manual = mix(a.points, b.points, w);
  if (!file?.vertices || file.vertices[0]?.length !== manual.length) return manual;
  const verts = file.vertices;
  const frame = (f: number) => mix(verts[Math.floor(f)], verts[Math.ceil(f)], f % 1);
  const R = Math.floor(smooth), sigma = smooth / 2;
  const sample = (at: number) => {
    const f = Math.max(0, Math.min(file.n-1, (sourceAt(at)-file.t0)/file.dt));
    if (!(smooth > 0) || R < 1) return frame(f);
    let w = 0;
    const sum = manual.map(() => [0, 0] as XY);
    for (let o = -R; o <= R; o++) {
      const u = f + o;
      if (u < 0 || u > file.n-1) continue;
      const q = file.data[Math.round(u)*5+4];
      const k = Math.exp(-(o*o)/(2*sigma*sigma)) * (0.1 + (Number.isFinite(q) ? q : 1));
      frame(u).forEach(([x,y], i) => { sum[i][0] += x*k; sum[i][1] += y*k; });
      w += k;
    }
    return w > 0 ? sum.map(([x,y]): XY => [x/w, y/w]) : frame(f);
  };
  const p = sample(t), baseline = mix(sample(a.t), sample(b.t), w);
  return manual.map(([x,y], i) => [x + p[i][0]-baseline[i][0], y + p[i][1]-baseline[i][1]]);
}

export function outlinePose(ref: XY[], points: XY[]) {
  const centre = (p: XY[]): XY => [p.reduce((s,v) => s+v[0],0)/p.length, p.reduce((s,v) => s+v[1],0)/p.length];
  const [cx,cy] = centre(points), [rx,ry] = centre(ref);
  let dot = 0, cross = 0, norm = 0;
  ref.forEach(([x,y],i) => {
    x -= rx; y -= ry;
    const dx = points[i][0]-cx, dy = points[i][1]-cy;
    dot += x*dx + y*dy; cross += x*dy - y*dx; norm += x*x + y*y;
  });
  return { cx, cy, s: Math.hypot(dot,cross)/Math.max(1e-8,norm), r: Math.atan2(cross,dot)*180/Math.PI, q: 1 };
}
