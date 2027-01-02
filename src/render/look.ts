// A clip's look as colour operations for the compositor (gl.ts LOOK): what the page did with an SVG filter (colour
// effects, then the tint) followed by the CSS filter functions (brightness, contrast, saturate, hue-rotate, invert), in
// that order, each clamped like a filter primitive. The blur of the CSS chain sits between the two halves.
import type { GradeSpec } from '../comp/common';
import type { Values } from '../core/params';

export interface LookOp {
  kind: 'mat' | 'lut' | 'vib';
  /** mat: column-major mat4 acting on vec4(rgb, 1) */
  m?: Float32Array;
  /** lut: 64 values per channel */
  tables?: [Float32Array, Float32Array, Float32Array];
  /** vib: vibrance amount */
  v?: number;
}

const tableMemo = new Map<string, Float32Array>();
function table(s: string): Float32Array {
  let t = tableMemo.get(s);
  if (t) return t;
  const v = s.trim().split(/\s+/).map(Number);
  t = new Float32Array(64);
  // (resampled to 64 steps if the table has some other length)
  for (let i = 0; i < 64; i++) {
    const x = (i / 63) * (v.length - 1), k = Math.min(v.length - 2, Math.floor(x));
    t[i] = v.length === 1 ? v[0] : v[k] + (v[k + 1] - v[k]) * (x - k);
  }
  if (tableMemo.size > 500) tableMemo.clear();
  tableMemo.set(s, t);
  return t;
}

/** an feColorMatrix `values` string (4 × 5, rows) as an op (the alpha row is identity in everything we make) */
function svgMatrix(values: string): LookOp {
  const a = values.trim().split(/\s+/).map(Number);
  return affine([[a[0], a[1], a[2], a[4]], [a[5], a[6], a[7], a[9]], [a[10], a[11], a[12], a[14]]]);
}

/** rows [r, g, b] of [kr, kg, kb, offset] */
function affine(rows: number[][]): LookOp {
  const m = new Float32Array(16);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) m[c * 4 + r] = rows[r][c];
    m[12 + r] = rows[r][3];
  }
  m[15] = 1;
  return { kind: 'mat', m };
}

const scale = (k: number, off = 0) => affine([[k, 0, 0, off], [0, k, 0, off], [0, 0, k, off]]);

function saturateRows(s: number): number[][] {
  return [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0],
  ];
}

function hueRows(deg: number): number[][] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [
    [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0],
  ];
}

/** the colour effects (in list order) and then the tint: the url(#…) part of the old filter chain */
export function gradeOps(grades: GradeSpec[], tint: string | null): LookOp[] {
  const ops: LookOp[] = [];
  for (const g of grades) {
    if (g.tables) ops.push({ kind: 'lut', tables: [table(g.tables[0]), table(g.tables[1]), table(g.tables[2])] });
    if (g.matrix) ops.push(svgMatrix(g.matrix));
    if (g.vibrance) ops.push({ kind: 'vib', v: g.vibrance });
    if (g.post) ops.push({ kind: 'lut', tables: [table(g.post[0]), table(g.post[1]), table(g.post[2])] });
  }
  if (tint) ops.push(svgMatrix(tint));
  return ops;
}

/** the CSS filter functions after the blur: brightness, contrast, saturate, hue-rotate, invert */
export function cssOps(c: Values): LookOp[] {
  const ops: LookOp[] = [];
  const n = (k: string, d: number) => (typeof c[k] === 'number' && Number.isFinite(c[k]) ? (c[k] as number) : d);
  const b = n('brightness', 1), k = n('contrast', 1), s = n('saturate', 1), h = n('hue', 0), inv = Math.max(0, Math.min(1, n('invert', 0)));
  if (b !== 1) ops.push(scale(Math.max(0, b)));
  if (k !== 1) ops.push(scale(Math.max(0, k), 0.5 - 0.5 * Math.max(0, k)));
  if (s !== 1) ops.push(affine(saturateRows(Math.max(0, s))));
  if (h) ops.push(affine(hueRows(h)));
  if (inv > 0) ops.push(scale(1 - 2 * inv, inv));
  return ops;
}
