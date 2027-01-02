// Cinematic bands: black bars (letterbox, or pillarbox for a narrow ratio) that crop the clip's picture to a wider or
// narrower frame — 2.39:1 on a 16:9 picture, say. A plain pixel step of the clip's effect stack: what is above it has
// run on the picture, what is below it (grain, glow) works on the picture with its bands. The bands are drawn over
// the picture, so every pixel keeps its place; they cover it, they don't scale it.
import type { ParamDef, Values } from '../../core/params';

export const BANDS_PARAMS: ParamDef[] = [
  { key: 'ratio', label: 'Aspect ratio', type: 'number', default: 2.39, min: 1, max: 4, step: 0.01, group: 'Effect', hint: 'width ÷ height of what stays visible: 2.39 scope · 2.35 · 2.2 (70 mm) · 2 · 1.85 flat · 1.78 (16:9) · 1.33 (4:3) · 1 square. Wider than the picture: bars above and below; narrower: bars at the sides' },
  { key: 'amount', label: 'Amount', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Effect', hint: 'how far the bands have closed in: 0 = none, 1 = the full ratio. Key it to slide the bands in or out' },
  { key: 'shift', label: 'Position', type: 'number', default: 0, min: -1, max: 1, step: 0.01, group: 'Effect', hint: 'moves the visible window inside the picture: −1 = all the bar on the far side (shows the top / left), 1 = all on the near side. 0 = centred' },
  { key: 'color', label: 'Colour', type: 'color', default: '#000000', group: 'Effect' },
  { key: 'opacity', label: 'Opacity', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Effect', hint: 'below 1 the picture shows through the bands' },
  { key: 'soft', label: 'Softness', type: 'number', default: 0, min: 0, max: 200, step: 1, group: 'Effect', hint: 'the inner edge of the bands fades out over this many stage px; 0 = a hard edge' },
];

export interface BandsSpec {
  /** bar thickness in picture px: top, bottom, left, right */
  t: number; b: number; l: number; r: number;
  color: string;
  opacity: number;
  /** the fade width, picture px */
  soft: number;
}

/** an evaluated effect as a spec for a picture of w × h px, `px` of them per stage px (null: no bands) */
export function bandsSpec(v: Values, w: number, h: number, px: number): BandsSpec | null {
  const n = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const ratio = Math.max(0.1, n(v.ratio, 2.39)), amount = Math.min(1, Math.max(0, n(v.amount, 1)));
  const opacity = Math.min(1, Math.max(0, n(v.opacity, 1))), shift = Math.min(1, Math.max(-1, n(v.shift, 0)));
  if (amount <= 0 || opacity <= 0 || w <= 0 || h <= 0) return null;
  const sides = { t: 0, b: 0, l: 0, r: 0 };
  const split = (total: number) => [total * (1 - shift) / 2 * amount, total * (1 + shift) / 2 * amount];
  if (ratio > w / h) [sides.t, sides.b] = split(h - w / ratio);
  else [sides.l, sides.r] = split(w - h * ratio);
  if (sides.t + sides.b + sides.l + sides.r < 0.01) return null;
  return { ...sides, color: typeof v.color === 'string' && v.color ? v.color : '#000000', opacity, soft: Math.max(0, n(v.soft, 0)) * px };
}

/** '#rgb' / '#rrggbb' as an rgba() string (black when it isn't one) */
function rgba(hex: string, a: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(hex);
  const h = m ? (m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]) : '000000';
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}

/** `img` (w × h) with the bands drawn over it, into `out` (same size) */
export function applyBands(s: BandsSpec, img: CanvasImageSource, w: number, h: number, out: CanvasRenderingContext2D) {
  out.clearRect(0, 0, w, h);
  out.drawImage(img, 0, 0, w, h);
  out.globalAlpha = s.opacity;
  // one bar: from its outer edge `at` inwards over `len` px, then the fade across `soft` more; axis x or y, dir ±1
  const bar = (len: number, horizontal: boolean, far: boolean) => {
    if (len <= 0) return;
    const total = horizontal ? h : w, side = horizontal ? w : h;
    const from = far ? total : 0, dir = far ? -1 : 1;
    const solid = Math.min(len, total), fade = Math.min(s.soft, total - solid);
    out.fillStyle = s.color;
    const rect = (a: number, b: number) => horizontal ? out.fillRect(0, Math.min(a, b), side, Math.abs(b - a)) : out.fillRect(Math.min(a, b), 0, Math.abs(b - a), side);
    rect(from, from + dir * solid);
    if (fade > 0.5) {
      const g = horizontal ? out.createLinearGradient(0, from + dir * solid, 0, from + dir * (solid + fade)) : out.createLinearGradient(from + dir * solid, 0, from + dir * (solid + fade), 0);
      g.addColorStop(0, rgba(s.color, 1));
      g.addColorStop(1, rgba(s.color, 0));
      out.fillStyle = g;
      rect(from + dir * solid, from + dir * (solid + fade));
    }
  };
  bar(s.t, true, false);
  bar(s.b, true, true);
  bar(s.l, false, false);
  bar(s.r, false, true);
  out.globalAlpha = 1;
}
