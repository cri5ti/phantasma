// The morph editor's motion overlay: where each spot of a picture goes in the other one, drawn over it.
//   flow   the optical flow as computed (the active layer's own when it uses one, else the pair's); where the flow
//          doesn't come back to itself (low confidence) it's drawn dark / dashed
//   warp   what the morph really does with a spot of the active layer: its mesh + the flow corrected onto the points
//          (else its parents', else the frame's) — gen/morph.ts suggestSpot
// Shown as a colour field (the usual flow colour wheel: hue = direction, brightness = distance; a legend gives the
// distance at full brightness) or as arrows (from a spot to where it goes, at true length). The shift is relative to the
// frame: a spot "staying" means landing on the same spot of the other picture's frame (pictures of different sizes).
import { confAt, flowAt, type FlowGrid } from '../gen/analysis';
import { flowFrom, suggestSpot, type MorphPair, type RigLayer, type Side } from '../gen/morph';

export type MotionKind = 'flow' | 'warp';
export type MotionShow = 'off' | 'flow-color' | 'flow-arrows' | 'warp-color' | 'warp-arrows';
export const MOTIONS: [MotionShow, string, string][] = [
  ['off', 'motion: off', 'no motion overlay'],
  ['flow-color', 'flow · colour', 'the optical flow as a colour field: hue = direction, brightness = distance (legend in the corner); dark = the flow doesn\'t agree with itself there'],
  ['flow-arrows', 'flow · arrows', 'the optical flow as arrows: from a spot to where it goes in the other picture; dashed = low confidence'],
  ['warp-color', 'warp · colour', 'what the morph does with the active layer (mesh + flow corrected onto the points), as a colour field'],
  ['warp-arrows', 'warp · arrows', 'what the morph does with the active layer, as arrows'],
];

/** where spot (x, y) of side s goes (other picture's px), and how much to trust it */
function sampler(P: MorphPair, L: RigLayer, s: Side, kind: MotionKind): ((x: number, y: number) => [number, number, number]) | null {
  const o = P.pics[1 - s], f = P.pics[s];
  const kx = o.w / f.w, ky = o.h / f.h;
  if (kind === 'flow') {
    const G: FlowGrid | null = flowFrom(P, s, L);
    if (!G) return null;
    return (x, y) => { const [dx, dy] = flowAt(G, x, y); return [x + dx - x * kx, y + dy - y * ky, confAt(G, x, y)]; };
  }
  return (x, y) => { const [qx, qy] = suggestSpot(P, L, s, x, y); return [qx - x * kx, qy - y * ky, 1]; };
}

interface Field { key: string; gw: number; gh: number; st: number; d: Float32Array; max: number }
const fields = new Map<string, Field>();
const gridIds = new WeakMap<object, number>();
let gridN = 0;
const idOf = (o: object | null) => { if (!o) return 0; let n = gridIds.get(o); if (!n) gridIds.set(o, (n = ++gridN)); return n; };

/** the field sampled on a grid (≤ ~160 columns), cached until the mesh / flow changes */
export function motionField(P: MorphPair, L: RigLayer, s: Side, kind: MotionKind): Field | null {
  const smp = sampler(P, L, s, kind);
  if (!smp) return null;
  const { w, h } = P.pics[s];
  const key = `${kind}|${L.id}|${s}|${P.D.ver}|${idOf(flowFrom(P, s, L))}|${P.pics[0].src}|${P.pics[1].src}`;
  const ck = `${P.D.id}|${L.id}|${s}|${kind}`;
  const have = fields.get(ck);
  if (have?.key === key) return have;
  const st = Math.max(2, Math.round(Math.max(w, h) / 160));
  const gw = Math.ceil(w / st), gh = Math.ceil(h / st);
  const d = new Float32Array(gw * gh * 3);
  const mags: number[] = [];
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const [dx, dy, c] = smp((i + 0.5) * st, (j + 0.5) * st);
      const k = (j * gw + i) * 3;
      d[k] = dx; d[k + 1] = dy; d[k + 2] = c;
      mags.push(Math.hypot(dx, dy));
    }
  mags.sort((a, b) => a - b);
  const f: Field = { key, gw, gh, st, d, max: Math.max(1, mags[Math.floor(mags.length * 0.95)] ?? 1) };
  fields.set(ck, f);
  return f;
}

/** the flow colour of a shift: hue = direction, value = distance / max (saturated); [r, g, b] 0..255 */
export function wheel(dx: number, dy: number, max: number, dark = false): [number, number, number] {
  const hue = ((Math.atan2(dy, dx) / (2 * Math.PI)) + 1) % 1, v = Math.min(1, Math.hypot(dx, dy) / max) * (dark ? 0.35 : 1);
  const sat = dark ? 0.25 : 1;
  const i = Math.floor(hue * 6), fr = hue * 6 - i, p = v * (1 - sat), q = v * (1 - fr * sat), t = v * (1 - (1 - fr) * sat);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [r * 255, g * 255, b * 255];
}

const images = new WeakMap<Field, HTMLCanvasElement>();
/** the field as a picture (one pixel per sample; drawn scaled up, smoothed) */
export function motionImage(F: Field): HTMLCanvasElement {
  const have = images.get(F);
  if (have) return have;
  const c = document.createElement('canvas');
  c.width = F.gw; c.height = F.gh;
  const img = new ImageData(F.gw, F.gh);
  for (let k = 0; k < F.gw * F.gh; k++) {
    const [r, g, b] = wheel(F.d[k * 3], F.d[k * 3 + 1], F.max, F.d[k * 3 + 2] < 0.5);
    img.data[k * 4] = r; img.data[k * 4 + 1] = g; img.data[k * 4 + 2] = b; img.data[k * 4 + 3] = 255;
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  images.set(F, c);
  return c;
}

/** a field value at (x, y) (bilinear over the samples): [dx, dy, conf] */
function at(F: Field, x: number, y: number): [number, number, number] {
  const gx = Math.max(0, Math.min(F.gw - 1.001, x / F.st - 0.5)), gy = Math.max(0, Math.min(F.gh - 1.001, y / F.st - 0.5));
  const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
  const v = (c: number) => {
    const g = (ii: number, jj: number) => F.d[(Math.min(F.gh - 1, jj) * F.gw + Math.min(F.gw - 1, ii)) * 3 + c];
    return (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy;
  };
  return [v(0), v(1), v(2)];
}

/**
 * Draw the overlay into g (in the picture's px; lw = one screen px, view box = what's on screen) — colour field or
 * arrows about every `gap` screen px.
 */
export function drawMotion(g: CanvasRenderingContext2D, F: Field, style: 'color' | 'arrows', w: number, h: number, lw: number, box: { x0: number; y0: number; x1: number; y1: number }) {
  g.save();
  if (style === 'color') {
    g.globalAlpha = 0.72;
    g.imageSmoothingEnabled = true;
    g.drawImage(motionImage(F), 0, 0, w, h);
    g.restore();
    return;
  }
  const gap = 26 * lw;
  const x0 = Math.max(gap / 2, Math.floor(box.x0 / gap) * gap + gap / 2), y0 = Math.max(gap / 2, Math.floor(box.y0 / gap) * gap + gap / 2);
  g.lineCap = 'round';
  for (let y = y0; y < Math.min(h, box.y1); y += gap)
    for (let x = x0; x < Math.min(w, box.x1); x += gap) {
      const [dx, dy, c] = at(F, x, y);
      const L = Math.hypot(dx, dy);
      const [r, gg, b] = wheel(dx, dy, F.max);
      g.strokeStyle = g.fillStyle = `rgba(${r | 0},${gg | 0},${b | 0},${c < 0.5 ? 0.55 : 0.95})`;
      g.lineWidth = 1.6 * lw;
      g.setLineDash(c < 0.5 ? [3 * lw, 3 * lw] : []);
      if (L < 0.75 * lw) { g.beginPath(); g.arc(x, y, 1.4 * lw, 0, Math.PI * 2); g.fill(); continue; }
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx, y + dy); g.stroke();
      g.setLineDash([]);
      const a = Math.atan2(dy, dx), hl = Math.min(6 * lw, L * 0.4);
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x + dx - hl * Math.cos(a - 0.45), y + dy - hl * Math.sin(a - 0.45));
      g.lineTo(x + dx - hl * Math.cos(a + 0.45), y + dy - hl * Math.sin(a + 0.45));
      g.closePath(); g.fill();
    }
  g.restore();
}

let legendCv: HTMLCanvasElement | null = null;
/** the colour wheel legend (screen px, bottom-left of the pane): direction ↔ hue, edge = `max` px */
export function drawLegend(g: CanvasRenderingContext2D, x: number, y: number, max: number) {
  const R = 22;
  if (!legendCv) {
    legendCv = document.createElement('canvas');
    legendCv.width = legendCv.height = R * 2;
    const img = new ImageData(R * 2, R * 2);
    for (let j = 0; j < R * 2; j++)
      for (let i = 0; i < R * 2; i++) {
        const dx = i - R + 0.5, dy = j - R + 0.5, k = (j * R * 2 + i) * 4;
        if (Math.hypot(dx, dy) > R) continue;
        const [r, gg, b] = wheel(dx, dy, R);
        img.data[k] = r; img.data[k + 1] = gg; img.data[k + 2] = b; img.data[k + 3] = 255;
      }
    legendCv.getContext('2d')!.putImageData(img, 0, 0);
  }
  g.save();
  g.fillStyle = 'rgba(0,0,0,0.6)';
  g.fillRect(x - 4, y - 4, R * 2 + 70, R * 2 + 8);
  g.drawImage(legendCv, x, y);
  g.fillStyle = '#ddd';
  g.font = '11px system-ui, sans-serif';
  g.fillText('edge =', x + R * 2 + 6, y + R - 2);
  g.fillText(`${max < 10 ? max.toFixed(1) : Math.round(max)} px`, x + R * 2 + 6, y + R + 12);
  g.restore();
}
