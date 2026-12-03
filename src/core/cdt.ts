// Constrained Delaunay triangulation for small point sets (a few hundred points): Bowyer–Watson Delaunay, then each
// constraint edge ("seam") is forced in by flipping the edges that cross it (Sloan). Used by the morph's body mesh,
// where seams let the user decide how the triangles run (like Spine's mesh edges).

export type Tri = [number, number, number];

const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

function inCircle(P: Float64Array, a: number, b: number, c: number, x: number, y: number): boolean {
  const ax = P[a * 2] - x, ay = P[a * 2 + 1] - y, bx = P[b * 2] - x, by = P[b * 2 + 1] - y, cx = P[c * 2] - x, cy = P[c * 2 + 1] - y;
  const det = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
  return orient(P[a * 2], P[a * 2 + 1], P[b * 2], P[b * 2 + 1], P[c * 2], P[c * 2 + 1]) > 0 ? det > 0 : det < 0;
}

/** Delaunay triangles of points (x,y interleaved), counter-clockwise in a y-up sense (positive orient) */
export function delaunay(pts: ArrayLike<number>): Tri[] {
  const n = pts.length / 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, pts[i * 2]); x1 = Math.max(x1, pts[i * 2]); y0 = Math.min(y0, pts[i * 2 + 1]); y1 = Math.max(y1, pts[i * 2 + 1]); }
  const d = Math.max(x1 - x0, y1 - y0, 1) * 20, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const P = new Float64Array((n + 3) * 2);
  for (let i = 0; i < n * 2; i++) P[i] = pts[i];
  P.set([mx - d, my - d, mx + d, my - d, mx, my + d], n * 2);
  let tris: Tri[] = [[n, n + 1, n + 2]];
  for (let i = 0; i < n; i++) {
    const x = P[i * 2], y = P[i * 2 + 1];
    const bad: Tri[] = [], keep: Tri[] = [];
    for (const t of tris) (inCircle(P, t[0], t[1], t[2], x, y) ? bad : keep).push(t);
    // boundary of the cavity: edges of bad triangles not shared by another bad triangle
    const cnt = new Map<string, [number, number]>();
    const seen = new Map<string, number>();
    for (const t of bad) for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const k = u < v ? `${u},${v}` : `${v},${u}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      cnt.set(k, [u, v]);
    }
    tris = keep;
    for (const [k, [u, v]] of cnt) {
      if (seen.get(k) !== 1) continue;
      const t: Tri = [u, v, i];
      if (orient(P[u * 2], P[u * 2 + 1], P[v * 2], P[v * 2 + 1], x, y) < 0) { t[0] = v; t[1] = u; }
      tris.push(t);
    }
  }
  return tris.filter((t) => t[0] < n && t[1] < n && t[2] < n);
}

const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);

/** do segments (a,b) and (c,d) cross properly (not just touch at an end)? */
function crosses(P: ArrayLike<number>, a: number, b: number, c: number, d: number): boolean {
  if (a === c || a === d || b === c || b === d) return false;
  const o1 = orient(P[a * 2], P[a * 2 + 1], P[b * 2], P[b * 2 + 1], P[c * 2], P[c * 2 + 1]);
  const o2 = orient(P[a * 2], P[a * 2 + 1], P[b * 2], P[b * 2 + 1], P[d * 2], P[d * 2 + 1]);
  const o3 = orient(P[c * 2], P[c * 2 + 1], P[d * 2], P[d * 2 + 1], P[a * 2], P[a * 2 + 1]);
  const o4 = orient(P[c * 2], P[c * 2 + 1], P[d * 2], P[d * 2 + 1], P[b * 2], P[b * 2 + 1]);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** how many pairs of constraints cross each other in this shape */
export function crossingCount(pts: ArrayLike<number>, constraints: [number, number][]): number {
  let n = 0;
  for (let i = 0; i < constraints.length; i++)
    for (let j = i + 1; j < constraints.length; j++) if (crosses(pts, constraints[i][0], constraints[i][1], constraints[j][0], constraints[j][1])) n++;
  return n;
}

/** a vertex made where constraint i (at t along it) crosses constraint j (at s) */
export interface Crossing { x: number; y: number; i: number; t: number; j: number; s: number }

/**
 * Constraints that cross each other (or run through a point) cut into pieces that don't: every crossing gets a vertex
 * (index n, n + 1 …; one within `tol` of a point takes that point). `chains[i]` = constraint i as the vertices along it,
 * from its one end to the other.
 */
export function planarize(pts: ArrayLike<number>, constraints: [number, number][], tol = 0.5): { added: Crossing[]; chains: number[][] } {
  const n = pts.length / 2, P = Array.from(pts), added: Crossing[] = [];
  const cuts: [number, number][][] = constraints.map(() => []); // per constraint: [t, vertex]
  constraints.forEach(([a, b], i) => {
    const dx = P[b * 2] - P[a * 2], dy = P[b * 2 + 1] - P[a * 2 + 1], l2 = dx * dx + dy * dy;
    if (!l2) return;
    for (let v = 0; v < n; v++) {
      if (v === a || v === b) continue;
      const t = ((P[v * 2] - P[a * 2]) * dx + (P[v * 2 + 1] - P[a * 2 + 1]) * dy) / l2;
      if (t > 1e-6 && t < 1 - 1e-6 && Math.abs((P[v * 2] - P[a * 2]) * dy - (P[v * 2 + 1] - P[a * 2 + 1]) * dx) / l2 < 1e-6) cuts[i].push([t, v]);
    }
  });
  const side = (a: number, b: number, c: number) => orient(P[a * 2], P[a * 2 + 1], P[b * 2], P[b * 2 + 1], P[c * 2], P[c * 2 + 1]);
  for (let i = 0; i < constraints.length; i++)
    for (let j = i + 1; j < constraints.length; j++) {
      const [a, b] = constraints[i], [c, d] = constraints[j];
      if (!crosses(P, a, b, c, d)) continue;
      const t = side(c, d, a) / (side(c, d, a) - side(c, d, b)), s = side(a, b, c) / (side(a, b, c) - side(a, b, d));
      const x = P[a * 2] + (P[b * 2] - P[a * 2]) * t, y = P[a * 2 + 1] + (P[b * 2 + 1] - P[a * 2 + 1]) * t;
      let v = 0;
      while (v < P.length / 2 && Math.hypot(P[v * 2] - x, P[v * 2 + 1] - y) > tol) v++;
      if (v === P.length / 2) { P.push(x, y); added.push({ x, y, i, t, j, s }); }
      if (v !== a && v !== b) cuts[i].push([t, v]);
      if (v !== c && v !== d) cuts[j].push([s, v]);
    }
  const chains = constraints.map(([a, b], i) => [a, ...cuts[i].sort((p, q) => p[0] - q[0]).map((c) => c[1]), b].filter((v, k, all) => !k || v !== all[k - 1]));
  return { added, chains };
}

/**
 * Delaunay + constraint edges forced in by flipping. A constraint that crosses an earlier one (or a point) is skipped
 * (cut them up with `planarize` first to keep them all).
 * Returns the triangles and the constraints that made it in.
 */
export function cdt(pts: ArrayLike<number>, constraints: [number, number][]): { tris: Tri[]; edges: [number, number][] } {
  const tris = delaunay(pts);
  const fixed = new Set<string>();
  const done: [number, number][] = [];
  const edgeTris = () => {
    const m = new Map<string, number[]>();
    tris.forEach((t, i) => { for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) { const k = ek(u, v); (m.get(k) ?? m.set(k, []).get(k)!).push(i); } });
    return m;
  };
  let m = edgeTris(); // rebuilt after flips only
  for (const [a, b] of constraints) {
    if (a === b) continue;
    if (!m.has(ek(a, b))) {
      // the edges crossing a→b, in a queue: flip a convex one; if its new diagonal still crosses, it goes to the back
      const queue: [number, number][] = [];
      let blocked = false;
      for (const k of m.keys()) {
        const [u, v] = k.split(',').map(Number);
        if (crosses(pts, a, b, u, v)) { if (fixed.has(k) || m.get(k)!.length !== 2) blocked = true; queue.push([u, v]); }
      }
      let stall = 0;
      while (!blocked && queue.length && stall <= queue.length * 2 + 4) {
        const [u, v] = queue.shift()!;
        const ts = m.get(ek(u, v));
        if (!ts || ts.length !== 2) { stall++; continue; }
        const t1 = tris[ts[0]], t2 = tris[ts[1]];
        const p = t1.find((x) => x !== u && x !== v)!, q = t2.find((x) => x !== u && x !== v)!;
        if (orient(pts[p * 2], pts[p * 2 + 1], pts[q * 2], pts[q * 2 + 1], pts[u * 2], pts[u * 2 + 1]) * orient(pts[p * 2], pts[p * 2 + 1], pts[q * 2], pts[q * 2 + 1], pts[v * 2], pts[v * 2 + 1]) >= 0) {
          queue.push([u, v]); // not convex (yet): later
          stall++;
          continue;
        }
        stall = 0;
        const mk = (x: number, y: number, z: number): Tri => (orient(pts[x * 2], pts[x * 2 + 1], pts[y * 2], pts[y * 2 + 1], pts[z * 2], pts[z * 2 + 1]) > 0 ? [x, y, z] : [x, z, y]);
        tris[ts[0]] = mk(p, q, u);
        tris[ts[1]] = mk(p, q, v);
        m = edgeTris();
        if (crosses(pts, a, b, p, q)) queue.push([p, q]);
      }
      m = edgeTris();
    }
    if (m.has(ek(a, b))) { fixed.add(ek(a, b)); done.push([a, b]); }
  }
  return { tris, edges: done };
}
