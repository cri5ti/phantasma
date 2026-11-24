// Mesh geometry for deform layers: points in source pixels, Delaunay triangles, barycentric lookups.
// Stored in the layer params as JSON ("mesh") + a keyframeable offset vector per point ("deform", see params.ts vec:).

export type Pt = [number, number];
export type Tri = [number, number, number];

export interface MeshData {
  pts: Pt[];
  tris: Tri[];
}

/** The mesh from its param string; an empty / invalid value gives the full source rect as two triangles. */
export function parseMesh(raw: unknown, w: number, h: number): MeshData {
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const m = JSON.parse(raw) as MeshData;
      if (Array.isArray(m.pts) && Array.isArray(m.tris) && m.pts.length >= 3) return m;
    } catch {
      /* fall through */
    }
  }
  return rectMesh(w, h);
}

export const rectMesh = (w: number, h: number): MeshData => ({ pts: [[0, 0], [w, 0], [w, h], [0, h]], tris: [[0, 1, 2], [0, 2, 3]] });

export const fmtMesh = (m: MeshData) =>
  JSON.stringify({ pts: m.pts.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]), tris: m.tris });

/** Delaunay triangulation (Bowyer–Watson). Fine for the few hundred points a deform mesh has. */
export function delaunay(pts: Pt[]): Tri[] {
  const n = pts.length;
  if (n < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const d = Math.max(maxX - minX, maxY - minY) * 20 + 1;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const P: Pt[] = [...pts, [cx - d, cy - d], [cx + d, cy - d], [cx, cy + d]];
  type T = { a: number; b: number; c: number; x: number; y: number; r2: number };
  const circ = (a: number, b: number, c: number): T => {
    const [ax, ay] = P[a], [bx, by] = P[b], [qx, qy] = P[c];
    const D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by)) || 1e-12;
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / D;
    return { a, b, c, x: ux, y: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris: T[] = [circ(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const [px, py] = P[i];
    const bad: T[] = [], keep: T[] = [];
    for (const t of tris) ((px - t.x) ** 2 + (py - t.y) ** 2 < t.r2 * (1 + 1e-9) ? bad : keep).push(t);
    // boundary of the cavity = edges used by exactly one bad triangle
    const edges = new Map<string, [number, number]>();
    for (const t of bad) {
      for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as [number, number][]) {
        const k = u < v ? `${u},${v}` : `${v},${u}`;
        if (edges.has(k)) edges.delete(k);
        else edges.set(k, [u, v]);
      }
    }
    for (const [u, v] of edges.values()) keep.push(circ(u, v, i));
    tris = keep;
  }
  return tris.filter((t) => t.a < n && t.b < n && t.c < n).map((t) => [t.a, t.b, t.c] as Tri);
}

/** Barycentric weights of p in triangle (a, b, c), or null if degenerate. */
export function bary(p: Pt, a: Pt, b: Pt, c: Pt): [number, number, number] | null {
  const v0x = b[0] - a[0], v0y = b[1] - a[1], v1x = c[0] - a[0], v1y = c[1] - a[1], v2x = p[0] - a[0], v2y = p[1] - a[1];
  const den = v0x * v1y - v1x * v0y;
  if (Math.abs(den) < 1e-9) return null;
  const v = (v2x * v1y - v1x * v2y) / den;
  const w = (v0x * v2y - v2x * v0y) / den;
  return [1 - v - w, v, w];
}

/** The triangle containing p (with weights), or null when p is outside the mesh. */
export function locate(m: MeshData, p: Pt): { tri: Tri; w: [number, number, number] } | null {
  for (const tri of m.tris) {
    const w = bary(p, m.pts[tri[0]], m.pts[tri[1]], m.pts[tri[2]]);
    if (w && w[0] >= -1e-6 && w[1] >= -1e-6 && w[2] >= -1e-6) return { tri, w };
  }
  return null;
}

/** New mesh with an extra point; every deform vector gets an offset for it interpolated from the old mesh. */
export function addPoint(m: MeshData, p: Pt, deforms: number[][]): { mesh: MeshData; deforms: number[][] } {
  const hit = locate(m, p);
  const pts = [...m.pts, p];
  const out = deforms.map((d) => {
    let ox = 0, oy = 0;
    if (hit) for (let k = 0; k < 3; k++) { ox += hit.w[k] * (d[hit.tri[k] * 2] ?? 0); oy += hit.w[k] * (d[hit.tri[k] * 2 + 1] ?? 0); }
    return [...d.slice(0, m.pts.length * 2), ox, oy];
  });
  return { mesh: { pts, tris: delaunay(pts) }, deforms: out };
}

export function removePoint(m: MeshData, i: number, deforms: number[][]): { mesh: MeshData; deforms: number[][] } {
  const pts = m.pts.filter((_, j) => j !== i);
  return { mesh: { pts, tris: delaunay(pts) }, deforms: deforms.map((d) => d.filter((_, j) => j >> 1 !== i)) };
}

/**
 * A starting mesh: the source rect corners + edge points, plus a grid of points over the opaque area of the image
 * (alpha sampled from `alphaAt`, 0..1), so the triangles follow the subject.
 */
export function gridMesh(w: number, h: number, cols: number, alphaAt?: (x: number, y: number) => number): MeshData {
  const pts: Pt[] = [];
  const step = w / Math.max(1, cols);
  const rows = Math.max(1, Math.round(h / step));
  const sy = h / rows;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = i * step, y = j * sy;
      const edge = i === 0 || j === 0 || i === cols || j === rows;
      // interior points only where there's something to bend (with a margin)
      if (edge || !alphaAt || [[0, 0], [-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]].some(([dx, dy]) => alphaAt(x + dx * step, y + dy * sy) > 0.05)) {
        pts.push([x, y]);
      }
    }
  }
  return { pts, tris: delaunay(pts) };
}
