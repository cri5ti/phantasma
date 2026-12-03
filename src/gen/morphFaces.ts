// Face tools for a morph (the "faces" option of a Morph transition): face tracking (analysis.ts → analyze/faces.py,
// cached per picture) suggests mesh points on the features, can snap them back onto the tracked spots, and tells which
// side of a turning head each picture sees (→ texture modes). All of it only writes ordinary mesh points / texture
// modes (morph.ts): the morph itself never needs a face.
import { faceOf, type FaceInfo } from './analysis';
import { layerMesh, markChanged, rigOf, setTexMode, srcOf, suggestSpot, triKey, type MorphPair, type RigLayer, type Side } from './morph';

const r2 = (v: number) => +v.toFixed(2);

/** the tracked face of each side (null where not analysed / no face) */
export const facesOf = (P: MorphPair): [FaceInfo | null, FaceInfo | null] => [faceOf(srcOf(P, 0)), faceOf(srcOf(P, 1))];

/** the feature groups the tracker knows (oval, lips, eyes …) */
export const faceRegions = (P: MorphPair) => {
  const [a, b] = facesOf(P);
  return Object.keys((a ?? b)?.edges ?? {});
};

/** the landmarks of a feature group (its outline when it has one), or of all of them */
function landmarksOf(F: FaceInfo, region: string): number[] {
  const out = new Set<number>();
  for (const r of region === 'all' ? Object.keys(F.edges) : [region]) {
    const es = F.edges[r];
    if (es?.length) for (const [p, q] of es) { out.add(p); out.add(q); }
    else for (const v of F.regions[r] ?? []) out.add(v);
  }
  return [...out].filter((v) => v < F.n);
}

/**
 * Points on the tracked feature outlines of a region (or all) into layer L. A picture with a tracked face gets them on
 * its landmarks (placed); one without gets suggested spots (red until placed). Points of the layer that already follow
 * a landmark are completed, not doubled. Returns how many points were added.
 */
export function suggestLandmarks(P: MorphPair, L: RigLayer, region: string): number {
  const R = rigOf(P.D), F = facesOf(P), lead: Side = F[0] ? 0 : 1, Fl = F[lead];
  if (!Fl) return 0;
  const sa = srcOf(P, 0), sb = srcOf(P, 1);
  let n = 0;
  for (const v of landmarksOf(Fl, region)) {
    let p = R.pts.find((q) => q.layer === L.id && q.lm === v);
    if (!p) { p = { id: R.next++, layer: L.id, lm: v, at: {} }; R.pts.push(p); n++; }
    for (const s of [0, 1] as Side[]) {
      const f = F[s], k = s ? sb : sa;
      if (f && !p.at[k]) p.at[k] = [r2(f.lm[v * 2]), r2(f.lm[v * 2 + 1]), 1];
    }
  }
  markChanged(P.D);
  // pictures without a face: suggestions from the mesh just built (+ flow)
  const other: Side = lead === 0 ? 1 : 0;
  if (!F[other] && sa !== sb) {
    for (const p of R.pts) {
      const q = p.at[srcOf(P, lead)];
      if (p.layer !== L.id || p.lm === undefined || !q || p.at[srcOf(P, other)]) continue;
      const g = suggestSpot(P, L, lead, q[0], q[1]);
      p.at[srcOf(P, other)] = [r2(g[0]), r2(g[1]), 0];
    }
    markChanged(P.D);
  }
  return n;
}

/** move points that follow a landmark back onto the tracked spot (in every side with a face); returns how many moved */
export function snapToLandmarks(P: MorphPair, ids: number[]): number {
  const F = facesOf(P), want = new Set(ids);
  let n = 0;
  for (const p of rigOf(P.D).pts) {
    if (!want.has(p.id) || p.lm === undefined) continue;
    for (const s of [0, 1] as Side[]) {
      const f = F[s];
      if (!f || p.lm >= f.n) continue;
      p.at[srcOf(P, s)] = [r2(f.lm[p.lm * 2]), r2(f.lm[p.lm * 2 + 1]), 1];
      n++;
    }
  }
  if (n) markChanged(P.D);
  return n;
}

/**
 * Texture modes from what each picture sees: a triangle whose corners all follow landmarks, seen in one picture but
 * hidden in the other (the far side of a turning head), keeps the pixels of the picture that sees it. Returns how many
 * triangles changed.
 */
export function texFromVisibility(P: MorphPair, L: RigLayer, hidden = 0.35, seen = 0.65): number {
  const [Fa, Fb] = facesOf(P);
  if (!Fa?.vis.length || !Fb?.vis.length) return 0;
  const M = layerMesh(P, L), R = rigOf(P.D);
  const lmOf = new Map(R.pts.filter((p) => p.layer === L.id && p.lm !== undefined).map((p) => [p.id, p.lm!]));
  let n = 0;
  for (let k = 0; k < M.tris.length / 3; k++) {
    const lms = [0, 1, 2].map((c) => lmOf.get(M.ids[M.tris[k * 3 + c]]));
    if (lms.some((v) => v === undefined || v >= Fa.n || v >= Fb.n)) continue;
    const va = lms.reduce((s: number, v) => s + Fa.vis[v!], 0) / 3, vb = lms.reduce((s: number, v) => s + Fb.vis[v!], 0) / 3;
    const m: 0 | 1 | 2 = va >= seen && vb <= hidden ? 1 : vb >= seen && va <= hidden ? 2 : 0;
    if (!m) continue;
    setTexMode(P, L, triKey(M, k), m, true);
    n++;
  }
  if (n) markChanged(P.D);
  return n;
}

/** outline colour per feature group */
const REGION_COL: Record<string, string> = {
  oval: '#ffb03b', lips: '#ff5d8f', 'left eye': '#4dd4ff', 'right eye': '#4dd4ff', 'left iris': '#7cf29a', 'right iris': '#7cf29a',
  'left brow': '#c48bff', 'right brow': '#c48bff', nose: '#f2e05c',
};
/** the tracked feature outlines, in source px (lw = one screen px) */
export function drawFaceGuides(g: CanvasRenderingContext2D, F: FaceInfo, lw: number) {
  g.save();
  g.lineWidth = 1.4 * lw;
  g.globalAlpha = 0.7;
  for (const [k, es] of Object.entries(F.edges)) {
    g.strokeStyle = REGION_COL[k] ?? '#fff';
    g.beginPath();
    for (const [a, b] of es) { g.moveTo(F.lm[a * 2], F.lm[a * 2 + 1]); g.lineTo(F.lm[b * 2], F.lm[b * 2 + 1]); }
    g.stroke();
  }
  g.restore();
}

/** the tracked face's box, padded (framing a view on it) */
export function faceBox(F: FaceInfo, pad = 0.3) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < F.n; i++) { x0 = Math.min(x0, F.lm[i * 2]); x1 = Math.max(x1, F.lm[i * 2]); y0 = Math.min(y0, F.lm[i * 2 + 1]); y1 = Math.max(y1, F.lm[i * 2 + 1]); }
  const w = x1 - x0, h = y1 - y0;
  return { x0: x0 - w * pad, y0: y0 - h * pad, x1: x1 + w * pad, y1: y1 + h * pad };
}
