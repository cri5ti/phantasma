// Which edges of a triangle soup a wireframe draws. A soup (every 3 vertices one triangle, no index) has no idea what was a quad
// in the modeller: drawing every triangle edge would show each quad's diagonal. An edge is left out when it is shared by exactly
// two triangles that lie in one plane and it is the longest side of both — the diagonal of a flat quad. Everything else (the quad's
// own sides, creases, borders, a flat grid's cells) is drawn. Pure: no DOM.

/**
 * One byte per soup vertex (the same for a triangle's three): bit k set = the edge opposite the triangle's vertex k is drawn.
 * `pos`: x y z per vertex (n vertices). `ids`: when the mesh already has welded vertex numbers (a deforming mesh's), one per soup
 * vertex; otherwise vertices at the same place are taken as one. Meshes over `maxTris` triangles draw every edge (hashing millions
 * of edges is not worth a wireframe).
 */
export function wireMask(pos: ArrayLike<number>, n: number, ids?: ArrayLike<number> | null, maxTris = 400_000): Uint8Array {
  const out = new Uint8Array(n).fill(7);
  const nt = Math.floor(n / 3);
  if (nt === 0 || nt > maxTris) return out;

  // welded vertex numbers
  const vid = new Uint32Array(nt * 3);
  let nv = 0;
  if (ids) {
    for (let i = 0; i < vid.length; i++) { vid[i] = ids[i]; if (vid[i] >= nv) nv = vid[i] + 1; }
  } else {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < vid.length; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const K = 131071, sx = K / ((x1 - x0) || 1), sy = K / ((y1 - y0) || 1), sz = K / ((z1 - z0) || 1);
    const seen = new Map<number, number>();
    for (let i = 0; i < vid.length; i++) {
      // 17 bits a coordinate: exact in a double, and equal positions always land in the same cell
      const key = Math.floor((pos[i * 3] - x0) * sx) * 17179869184 + Math.floor((pos[i * 3 + 1] - y0) * sy) * 131072 + Math.floor((pos[i * 3 + 2] - z0) * sz);
      let v = seen.get(key);
      if (v === undefined) { v = seen.size; seen.set(key, v); }
      vid[i] = v;
    }
    nv = seen.size;
  }

  // per triangle: its normal; per half-edge h = t * 3 + k (the edge opposite vertex k): its length², and the half-edge it meets
  const nrm = new Float32Array(nt * 3), len2 = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = t * 9;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const e1x = pos[a + 3] - ax, e1y = pos[a + 4] - ay, e1z = pos[a + 5] - az;
    const e2x = pos[a + 6] - ax, e2y = pos[a + 7] - ay, e2z = pos[a + 8] - az;
    const x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x;
    const l = Math.hypot(x, y, z);
    if (l > 0) { nrm[t * 3] = x / l; nrm[t * 3 + 1] = y / l; nrm[t * 3 + 2] = z / l; }
    for (let k = 0; k < 3; k++) {
      const p = a + ((k + 1) % 3) * 3, q = a + ((k + 2) % 3) * 3;
      len2[t * 3 + k] = (pos[p] - pos[q]) ** 2 + (pos[p + 1] - pos[q + 1]) ** 2 + (pos[p + 2] - pos[q + 2]) ** 2;
    }
  }
  const twin = new Int32Array(nt * 3).fill(-1); // -1 a border, -2 more than two triangles meet here
  const first = new Map<number, number>();
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      const a = vid[t * 3 + ((k + 1) % 3)], b = vid[t * 3 + ((k + 2) % 3)];
      const key = a < b ? a * nv + b : b * nv + a;
      const h = t * 3 + k, o = first.get(key);
      if (o === undefined) first.set(key, h);
      else if (twin[o] === -1) { twin[o] = h; twin[h] = o; }
      else { twin[o] = -2; twin[h] = -2; }
    }
  }
  const longest = (h: number) => {
    const t = Math.floor(h / 3) * 3;
    return len2[h] >= Math.max(len2[t], len2[t + 1], len2[t + 2]) * 0.9999;
  };
  for (let h = 0; h < nt * 3; h++) {
    const o = twin[h];
    if (o < 0 || twin[o] !== h) continue;
    const t = Math.floor(h / 3), u = Math.floor(o / 3);
    if (nrm[t * 3] * nrm[u * 3] + nrm[t * 3 + 1] * nrm[u * 3 + 1] + nrm[t * 3 + 2] * nrm[u * 3 + 2] < 0.9995) continue;
    if (!longest(h) || !longest(o)) continue;
    const k = h % 3;
    for (let c = 0; c < 3; c++) out[t * 3 + c] &= ~(1 << k);
  }
  return out;
}
