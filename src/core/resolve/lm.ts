// Levenberg–Marquardt for the scene resolver: unknowns in one array, residuals in blocks that each say which unknowns they read.
// Derivatives are taken numerically a block at a time (a mark reads one camera and one point: ten unknowns of hundreds), so a
// solve is milliseconds and a new kind of constraint is one function. Pure.

export interface Block {
  /** the unknowns it reads (indexes into x) */
  idx: number[];
  /** how many residuals it writes */
  n: number;
  f: (x: Float64Array, out: Float64Array) => void;
  /** Cauchy scale: a residual vector much longer than this counts less and less (a wrong mark does not bend the scene) */
  soft?: number;
}

/** Cholesky of a symmetric n×n (lower half used, in place); false when it is not positive definite */
export function cholesky(a: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) {
    let d = a[j * n + j];
    for (let k = 0; k < j; k++) d -= a[j * n + k] ** 2;
    if (!(d > 1e-300)) return false;
    d = Math.sqrt(d);
    a[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j];
      const ri = i * n, rj = j * n;
      for (let k = 0; k < j; k++) s -= a[ri + k] * a[rj + k];
      a[ri + j] = s / d;
    }
  }
  return true;
}
export function cholSolve(l: Float64Array, n: number, b: Float64Array) {
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= l[i * n + k] * b[k]; b[i] = s / l[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= l[k * n + i] * b[k]; b[i] = s / l[i * n + i]; }
}

const MAXN = 64;
const r0 = new Float64Array(MAXN), r1 = new Float64Array(MAXN);

export function costOf(x: Float64Array, blocks: Block[]): number {
  let c = 0;
  for (const b of blocks) {
    b.f(x, r0);
    let s = 0;
    for (let i = 0; i < b.n; i++) s += r0[i] * r0[i];
    c += b.soft ? b.soft ** 2 * Math.log1p(s / b.soft ** 2) : s;
  }
  return Number.isFinite(c) ? c : Infinity;
}

/** JᵀJ and Jᵀr over the unknowns that may move (`col[i]` = the column of unknown i, −1: held) */
function normal(x: Float64Array, blocks: Block[], col: Int32Array, n: number, A: Float64Array, g: Float64Array): number {
  A.fill(0); g.fill(0);
  let cost = 0;
  const J: Float64Array[] = [];
  for (const b of blocks) {
    b.f(x, r0);
    let s = 0;
    for (let i = 0; i < b.n; i++) s += r0[i] * r0[i];
    const w = b.soft ? 1 / (1 + s / b.soft ** 2) : 1;
    cost += b.soft ? b.soft ** 2 * Math.log1p(s / b.soft ** 2) : s;
    const base = Float64Array.from(r0.subarray(0, b.n));
    const cols: number[] = [];
    let m = 0;
    for (const i of b.idx) {
      if (col[i] < 0) continue;
      const h = 1e-6 * Math.max(1, Math.abs(x[i])), was = x[i];
      const d = (J[m] ??= new Float64Array(MAXN));
      x[i] = was + h; b.f(x, r0);
      x[i] = was - h; b.f(x, r1);
      x[i] = was;
      for (let k = 0; k < b.n; k++) d[k] = (r0[k] - r1[k]) / (2 * h);
      cols.push(col[i]); m++;
    }
    for (let p = 0; p < m; p++) {
      const jp = J[p], cp = cols[p];
      let gs = 0;
      for (let k = 0; k < b.n; k++) gs += jp[k] * base[k];
      g[cp] += w * gs;
      for (let q = 0; q <= p; q++) {
        const jq = J[q], cq = cols[q];
        let t = 0;
        for (let k = 0; k < b.n; k++) t += jp[k] * jq[k];
        if (cp >= cq) A[cp * n + cq] += w * t; else A[cq * n + cp] += w * t;
      }
    }
  }
  return cost;
}

const columns = (size: number, held?: Set<number>): { col: Int32Array; free: number[] } => {
  const col = new Int32Array(size).fill(-1), free: number[] = [];
  for (let i = 0; i < size; i++) if (!held?.has(i)) { col[i] = free.length; free.push(i); }
  return { col, free };
};

/** changes x to a (local) least-squares solution; returns its cost */
export function solveLM(x: Float64Array, blocks: Block[], o: { iters?: number; held?: Set<number>; tol?: number } = {}): number {
  const { col, free } = columns(x.length, o.held);
  const n = free.length;
  if (!n || !blocks.length) return costOf(x, blocks);
  const A = new Float64Array(n * n), M = new Float64Array(n * n), g = new Float64Array(n), d = new Float64Array(n);
  let lam = 1e-3, cost = normal(x, blocks, col, n, A, g);
  const saved = new Float64Array(x.length);
  for (let it = 0; it < (o.iters ?? 30); it++) {
    let done = false, stepped = false;
    for (let tries = 0; tries < 9; tries++) {
      M.set(A);
      for (let i = 0; i < n; i++) M[i * n + i] += lam * (A[i * n + i] + 1e-6) + 1e-9;
      if (!cholesky(M, n)) { lam = Math.max(1e-6, lam * 10); continue; }
      for (let i = 0; i < n; i++) d[i] = -g[i];
      cholSolve(M, n, d);
      saved.set(x);
      for (let i = 0; i < n; i++) x[free[i]] += d[i];
      const c = costOf(x, blocks);
      if (c < cost) {
        done = cost - c < (o.tol ?? 1e-7) * (1 + cost);
        lam = Math.max(1e-12, lam * 0.2);
        stepped = true;
        break;
      }
      x.set(saved);
      lam *= 6;
      if (lam > 1e12) break;
    }
    if (!stepped) break;
    cost = normal(x, blocks, col, n, A, g);
    if (done) break;
  }
  return cost;
}

/** how well x is pinned down: the covariance of the unknowns for marks placed with an error of one unit (null: held); a tiny ridge
 *  stands in for what nothing pins down at all, which then comes out as a huge number, not a failure */
export function covariance(x: Float64Array, blocks: Block[], held?: Set<number>): (i: number, j: number) => number {
  const { col, free } = columns(x.length, held);
  const n = free.length;
  const A = new Float64Array(n * n), g = new Float64Array(n);
  normal(x, blocks, col, n, A, g);
  for (let i = 0; i < n; i++) A[i * n + i] += 1e-5;
  if (!cholesky(A, n)) return () => Infinity;
  const inv = new Float64Array(n * n), e = new Float64Array(n);
  for (let j = 0; j < n; j++) { e.fill(0); e[j] = 1; cholSolve(A, n, e); inv.set(e, j * n); }
  return (i, j) => (col[i] < 0 || col[j] < 0 ? 0 : inv[col[i] * n + col[j]]);
}
