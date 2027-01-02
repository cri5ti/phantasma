// Basic picture editing for cards, in the page (canvas): find the grid of a contact sheet / reference grid (one picture
// made of several), cut it into its cells, crop regions. Results are saved to ideas/ (uploadImage) as new files; the
// source is never changed. Used by the AI's tools (plan/tools.ts) and the picture's right-click menu.
import { imageUrl, isVideoSrc } from '../../core/plan';
import { uploadImage } from './actions';

export interface Box { x: number; y: number; w: number; h: number }

export async function loadImage(src: string): Promise<HTMLImageElement> {
  if (isVideoSrc(src)) throw new Error(`${src} is a video clip, not a picture`);
  const img = new Image();
  img.decoding = 'async';
  img.src = imageUrl(src);
  await img.decode().catch(() => { throw new Error(`could not load ${src}`); });
  return img;
}

/** the picture, scaled so its longest side is at most `max` px, as pixels (large enough to keep a thin gutter) */
function sample(img: HTMLImageElement, max = 1600) {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return { k, w, h, d: ctx.getImageData(0, 0, w, h).data };
}

/** how uniform each line (a column, or a row) is: the colour variance along it, and its mean colour */
function lineStats(s: ReturnType<typeof sample>, axis: 'x' | 'y', from = 0, to = axis === 'x' ? s.h : s.w) {
  const n = axis === 'x' ? s.w : s.h;
  const out: { v: number; c: [number, number, number] }[] = [];
  for (let i = 0; i < n; i++) {
    let r = 0, g = 0, b = 0, r2 = 0, g2 = 0, b2 = 0, m = 0;
    for (let j = from; j < to; j++) {
      const p = ((axis === 'x' ? j * s.w + i : i * s.w + j) << 2);
      const R = s.d[p], G = s.d[p + 1], B = s.d[p + 2];
      r += R; g += G; b += B; r2 += R * R; g2 += G * G; b2 += B * B; m++;
    }
    const mr = r / m, mg = g / m, mb = b / m;
    out.push({ v: r2 / m - mr * mr + g2 / m - mg * mg + b2 / m - mb * mb, c: [mr, mg, mb] });
  }
  return out;
}

type Stat = { v: number; c: [number, number, number] };
const dist = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const FLAT = 40, SAME = 40;

/** runs of near-uniform lines (any colour) */
function bands(stats: { v: number }[]) {
  const sorted = stats.map((x) => x.v).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 1;
  const thr = Math.max(12, Math.min(90, median * 0.06));
  const out: [number, number][] = [];
  let start = -1;
  stats.forEach((x, i) => {
    if (x.v <= thr) { if (start < 0) start = i; }
    else if (start >= 0) { out.push([start, i]); start = -1; }
  });
  if (start >= 0) out.push([start, stats.length]);
  return out;
}

/** the gutter colour: that of the widest uniform band in either direction (a gradient inside a picture is uniform
 *  along a line too, so only lines of the gutters' colour count as gutters or border) */
function gutterColour(cs: Stat[], rs: Stat[]): [number, number, number] | null {
  let best: { n: number; c: [number, number, number] } | null = null;
  for (const st of [cs, rs]) for (const [a, b] of bands(st)) {
    const n = b - a;
    if (best && n <= best.n) continue;
    const c: [number, number, number] = [0, 0, 0];
    for (let i = a; i < b; i++) for (let k = 0; k < 3; k++) c[k] += st[i].c[k] / n;
    best = { n, c };
  }
  return best?.c ?? null;
}

/** per line (a column for 'x', a row for 'y'), the share of its pixels in [from, to) that are of the gutter colour */
function cover(s: ReturnType<typeof sample>, axis: 'x' | 'y', bg: [number, number, number], from = 0, to = axis === 'x' ? s.h : s.w) {
  const n = axis === 'x' ? s.w : s.h;
  const out = new Float32Array(n);
  const lim = SAME * SAME;
  for (let i = 0; i < n; i++) {
    let hit = 0;
    for (let j = from; j < to; j++) {
      const p = ((axis === 'x' ? j * s.w + i : i * s.w + j) << 2);
      const dr = s.d[p] - bg[0], dg = s.d[p + 1] - bg[1], db = s.d[p + 2] - bg[2];
      if (dr * dr + dg * dg + db * db < lim) hit++;
    }
    out[i] = hit / Math.max(1, to - from);
  }
  return out;
}
/** a line is a gutter when nearly all of it is of the gutter colour (a little is crossed by anti-aliasing or a label) */
const GUTTER = 0.9;

/** the spans between gutters along one axis: what is left once the gutters are taken out, without slivers (a header
 *  line, a stray strip) */
function spans(cv: Float32Array): [number, number][] {
  const n = cv.length;
  const cells: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const g = i === n || cv[i] >= GUTTER;
    if (!g && start < 0) start = i;
    else if (g && start >= 0) { cells.push([start, i]); start = -1; }
  }
  const sizes = cells.map(([a, b]) => b - a).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  return cells.filter(([a, b]) => b - a >= Math.max(n * 0.06, median * 0.35));
}

/** even spans over [a, b) */
const even = (a: number, b: number, k: number): [number, number][] => Array.from({ length: k }, (_, i) => [a + ((b - a) * i) / k, a + ((b - a) * (i + 1)) / k]);

/** `k` spans over [a, b): even cuts, each moved to the best gutter near it (rows and columns need not be the same size) */
function snapped(cv: Float32Array, a: number, b: number, k: number): [number, number][] {
  const out: [number, number][] = [];
  const step = (b - a) / k;
  let at = a;
  for (let i = 1; i < k; i++) {
    const e = Math.round(a + step * i), win = Math.max(2, Math.round(step * 0.3));
    let best = e;
    for (let j = Math.max(a, e - win); j <= Math.min(b - 1, e + win); j++) if (cv[j] > cv[best] + 1e-6 || (Math.abs(cv[j] - cv[best]) <= 1e-6 && Math.abs(j - e) < Math.abs(best - e))) best = j;
    if (cv[best] < 0.6) { out.push([at, e]); at = e; continue; }
    // the whole gutter: the lines around the best one that are nearly as plain
    const bar = Math.max(0.6, cv[best] * 0.9);
    let g0 = best, g1 = best + 1;
    while (g0 > at + 1 && cv[g0 - 1] >= bar) g0--;
    while (g1 < b - 1 && cv[g1] >= bar) g1++;
    out.push([at, g0]); at = g1;
  }
  out.push([at, b]);
  return out;
}

/** trim a cell's plain border (uniform rows / columns at its edges), up to 15% a side */
function trimBox(s: ReturnType<typeof sample>, [x0, x1]: [number, number], [y0, y1]: [number, number], bg: [number, number, number] | null): Box {
  const X0 = Math.round(x0), X1 = Math.round(x1), Y0 = Math.round(y0), Y1 = Math.round(y1);
  const cols = lineStats(s, 'x', Y0, Y1).slice(X0, X1), rows = lineStats(s, 'y', X0, X1).slice(Y0, Y1);
  // border: uniform lines of the gutters' colour (no gutters known: nothing is trimmed)
  const flat = (x: Stat) => !!bg && x.v < FLAT && dist(x.c, bg) < SAME;
  let l = 0, r = cols.length, t = 0, b = rows.length;
  while (l < cols.length * 0.15 && flat(cols[l])) l++;
  while (r > cols.length * 0.85 && flat(cols[r - 1])) r--;
  while (t < rows.length * 0.15 && flat(rows[t])) t++;
  while (b > rows.length * 0.85 && flat(rows[b - 1])) b--;
  return { x: X0 + l, y: Y0 + t, w: Math.max(1, r - l), h: Math.max(1, b - t) };
}

export interface GridFound { rows: number; cols: number; boxes: Box[]; /** found from the gutters, or cut evenly */ how: 'gutters' | 'even' }

/** Grids whose pictures are only a hairline apart: thin black or white lines right across, looked for at full size (made
 *  smaller, they blur away). A line has to stand out from what is beside it, and the pictures have to be about the same size. */
function hairGrid(img: HTMLImageElement, trim: boolean): GridFound | null {
  const s = sample(img, 4096);
  const cut = (axis: 'x' | 'y', bg: [number, number, number]): [number, number][] => {
    const cv = cover(s, axis, bg), n = cv.length, out: [number, number][] = [];
    let at = 0;
    for (let i = 0; i < n; i++) {
      if (cv[i] < GUTTER) continue;
      let j = i; while (j < n && cv[j] >= GUTTER) j++;
      const edge = i < n * 0.05 || j > n * 0.95;
      if (edge || (j - i <= Math.max(4, n * 0.01) && cv[i - 4] < 0.7 && cv[j + 3] < 0.7)) {
        // (the lines beside it are half of its colour)
        if (i - 1 - at >= n * 0.06) out.push([at, i - 1]);
        at = Math.min(n, j + 1);
      }
      i = j;
    }
    if (n - at >= n * 0.06) out.push([at, n]);
    const sizes = out.map(([a, b]) => b - a);
    return Math.max(...sizes) <= Math.min(...sizes) * 1.15 ? out : [[0, n]];
  };
  let best: GridFound | null = null;
  for (const bg of [[0, 0, 0], [255, 255, 255]] as [number, number, number][]) {
    const xs = cut('x', bg), ys = cut('y', bg), n = xs.length * ys.length;
    if (n < 2 || n <= (best?.boxes.length ?? 0)) continue;
    const boxes = ys.flatMap((y) => xs.map((x) => (trim ? trimBox(s, x, y, bg) : { x: x[0], y: y[0], w: x[1] - x[0], h: y[1] - y[0] })));
    best = { rows: ys.length, cols: xs.length, how: 'gutters', boxes: boxes.map((b) => ({ x: Math.round(b.x / s.k), y: Math.round(b.y / s.k), w: Math.round(b.w / s.k), h: Math.round(b.h / s.k) })) };
  }
  return best;
}

/**
 * The cells of a picture made of several (row by row, in full-size pixels). Without rows / cols, the grid is found from
 * the gutters; with them, the gutters are used if that many cells are found, else the picture (its outer margin
 * trimmed) is cut evenly.
 */
export function findGrid(img: HTMLImageElement, o: { rows?: number; cols?: number; trim?: boolean } = {}): GridFound {
  let found: GridFound | undefined, why: unknown;
  try { found = gutterGrid(img, o); } catch (e) { why = e; }
  // as many pictures as asked for are there
  if (found?.how === 'gutters' && (o.rows || o.cols)) return found;
  const thin = hairGrid(img, o.trim !== false);
  // (the gutters may show in one direction only: the hairlines count when they cut it finer)
  if (thin && (!o.rows || thin.rows === o.rows) && (!o.cols || thin.cols === o.cols)
    && (found?.how !== 'gutters' || (thin.rows >= found.rows && thin.cols >= found.cols && thin.boxes.length > found.boxes.length))) return thin;
  if (found) return found;
  throw why;
}

function gutterGrid(img: HTMLImageElement, o: { rows?: number; cols?: number; trim?: boolean }): GridFound {
  const s = sample(img);
  const bg = gutterColour(lineStats(s, 'x'), lineStats(s, 'y'));
  if (!bg && !o.rows && !o.cols) throw new Error('no grid found in this picture — give rows and cols to cut it evenly');
  let xs: [number, number][], ys: [number, number][];
  let how: GridFound['how'] = 'gutters';
  if (!bg) {
    xs = even(0, s.w, o.cols ?? 1); ys = even(0, s.h, o.rows ?? 1); how = 'even';
  } else {
    // rows first across the whole width; then columns only where the rows are (a header or caption band above the
    // grid does not break its vertical gutters); then rows again within the columns
    const outer = (sp: [number, number][], n: number): [number, number] => (sp.length ? [sp[0][0], sp[sp.length - 1][1]] : [0, n]);
    const [y0, y1] = outer(spans(cover(s, 'y', bg)), s.h);
    const cx = cover(s, 'x', bg, y0, y1);
    const [x0, x1] = outer(spans(cx), s.w);
    const cy = cover(s, 'y', bg, x0, x1);
    const [ya, yb] = outer(spans(cy), s.h);
    const pick = (cv: Float32Array, a: number, b: number, want?: number) => {
      const sp = spans(cv).filter(([p, q]) => q > a && p < b);
      if (!want ? sp.length > 0 : sp.length === want) return sp;
      if (!want) return null;
      how = 'even';
      return snapped(cv, a, b, want);
    };
    const X = pick(cx, x0, x1, o.cols), Y = pick(cy, ya, yb, o.rows);
    if (!X || !Y || X.length * Y.length < 2) {
      if (!o.rows && !o.cols) throw new Error('no grid found in this picture — give rows and cols to cut it evenly');
      xs = X ?? [[x0, x1]]; ys = Y ?? [[ya, yb]];
    } else { xs = X; ys = Y; }
  }
  const boxes: Box[] = [];
  for (const y of ys) for (const x of xs) {
    const b = o.trim === false ? { x: x[0], y: y[0], w: x[1] - x[0], h: y[1] - y[0] } : trimBox(s, x, y, bg);
    boxes.push({ x: Math.round(b.x / s.k), y: Math.round(b.y / s.k), w: Math.round(b.w / s.k), h: Math.round(b.h / s.k) });
  }
  return { rows: ys.length, cols: xs.length, boxes, how };
}

/** `rows × cols` as a person writes it ("2x3", "2 × 3"); undefined: not that, or more than 64 cells */
export function parseGrid(v: string): { rows: number; cols: number } | undefined {
  const m = /(\d+)\s*[x×*,\s]\s*(\d+)/i.exec(v), rows = Number(m?.[1]), cols = Number(m?.[2]);
  return m && rows * cols >= 2 && rows * cols <= 64 ? { rows, cols } : undefined;
}

/** the cells to look at one by one: as asked, else as found from the gutters (null: no grid found) */
export function shotsOf(img: HTMLImageElement, want?: { rows: number; cols: number }): GridFound | null {
  if (want) return findGrid(img, want);
  try { const g = findGrid(img); return g.boxes.length >= 2 && g.boxes.length <= 64 ? g : null; } catch { return null; }
}

/** boxes given as fractions of the picture (0–1) → pixels, kept inside it */
export function fromFractions(img: HTMLImageElement, boxes: Box[]): Box[] {
  const W = img.naturalWidth, H = img.naturalHeight;
  return boxes.map((b) => {
    const x = Math.max(0, Math.min(1, b.x)) * W, y = Math.max(0, Math.min(1, b.y)) * H;
    return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.max(1, Math.min(W - x, b.w * W))), h: Math.round(Math.max(1, Math.min(H - y, b.h * H))) };
  });
}

/** save a region of the picture as a new file in ideas/ (png stays png; anything else becomes jpeg) */
export async function saveCrop(img: HTMLImageElement, src: string, b: Box, name: string): Promise<string> {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, b.w); cv.height = Math.max(1, b.h);
  cv.getContext('2d')!.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  const png = /\.png$/i.test(src.split(/[?#]/)[0]);
  const blob = await new Promise<Blob>((ok, fail) => cv.toBlob((x) => (x ? ok(x) : fail(new Error('could not encode the crop'))), png ? 'image/png' : 'image/jpeg', 0.92));
  return uploadImage(blob, name);
}

/** a base name for crops of `src` */
export const cropName = (src: string, tag: string) => `${(src.split('/').pop() ?? 'image').replace(/\.[a-z0-9]+$/i, '').replace(/-[0-9a-f]{8}$/i, '')}-${tag}`;
