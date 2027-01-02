// A cuboid from any one of its faces and one corner pulled out of it. A cuboid's corners are kept top first (types.ts, CubeShape), so
// what has to be found is which of its faces was drawn: its top, its underside or a side, and which way up a side is. Each is solved
// for that cuboid alone (with the picture's camera, when it has one) and the likeliest kept; what the other corners look like on the
// picture comes with it. Pure.
import { bulgeOf } from './bulge';
import { seenOn } from './report';
import { applySolved, solveScene, isSquare } from './solve';
import { blankScene, type CubeShape, type PocScene, type Pt, type Shot, type V3 } from './types';

/** corners of the drawn face are 0–3, going around; 4–7 are the ones across from them */
type Order = number[];
export interface CuboidFit {
  /** a cuboid's eight corners (top, then under), as numbers of the drawn ones */
  order: Order;
  turned: boolean;
  cost: number;
  /** where the picture has all eight, by the drawn numbers (null: behind the camera) */
  seen: (Pt | null)[];
  /** the little scene it was solved in, to go on from */
  scene: PocScene;
}

/** the corner of a face that cannot be seen, by the three that can */
export function whole(face: (Pt | null)[]): Pt[] | null {
  const gone = face.findIndex((p) => !p);
  if (gone < 0) return face as Pt[];
  if (face.filter(Boolean).length < 3) return null;
  const [a, b, c] = [1, 2, 3].map((k) => face[(gone + k) % 4]!);
  return face.map((p, k) => (k === gone ? [a[0] + c[0] - b[0], a[1] + c[1] - b[1]] : p!)) as Pt[];
}

/** the ways it can stand: up on a picture is up in the scene, along anything that is upright there */
function ways(face: Pt[], from: number, to: Pt): Order[] {
  const y = (...k: number[]) => k.reduce((s, i) => s + face[i][1], 0);
  return [
    to[1] >= face[from][1] ? [0, 1, 2, 3, 4, 5, 6, 7] : [4, 5, 6, 7, 0, 1, 2, 3],
    y(0, 3) <= y(1, 2) ? [0, 3, 7, 4, 1, 2, 6, 5] : [1, 2, 6, 5, 0, 3, 7, 4],
    y(0, 1) <= y(3, 2) ? [0, 1, 5, 4, 3, 2, 6, 7] : [3, 2, 6, 7, 0, 1, 5, 4],
  ];
}

/** a picture taken from very low or high is less likely than another way for the cuboid to stand (radians; up is rarer than down) */
const tilted = (t: number) => { const d = Math.max(0, Math.abs(t) * 57.3 - 20) / 12; return d * d * (t > 0 ? 2 : 1); };

/** the cuboid with this face whose corner `from` has its other end at `to`. `was`: the fit of a moment ago, while it is being pulled */
export function fitCuboid(sc: PocScene, shot: Shot, drawn: (Pt | null)[], from: number, to: Pt, was?: CuboidFit | null): CuboidFit | null {
  const face = whole(drawn);
  if (!face) return null;
  const others = sc.shapes.some((s) => isSquare(s) && s.pts.some((p) => sc.points.find((q) => q.id === p)?.pos));
  const marks: Record<string, Pt> = { [`c${from + 4}`]: to }, bulge = bulgeOf(shot);
  drawn.forEach((p, i) => { if (p) marks[`c${i}`] = p; });
  const solve = (order: Order, turned: boolean, start?: PocScene): CuboidFit | null => {
    const shape: CubeShape = { id: 'c', name: 'c', kind: 'cube', pts: order.map((i) => `c${i}`), ...(turned ? { turned: true } : {}) };
    const one: PocScene = {
      ...blankScene('c', 'c'), shapes: [shape], points: start ? start.points.map((p) => ({ ...p })) : [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `c${i}` })),
      shots: [{ id: 's', src: '', w: shot.w, h: shot.h, marks, bulge, ...(shot.cam ? { cam: shot.cam, hold: 'camera' as const } : start?.shots[0].cam ? { cam: start.shots[0].cam } : {}) }],
    };
    const r = solveScene(one, start ? 'quick' : 'full');
    if (!r) return null;
    applySolved(one, r);
    const cam = one.shots[0].cam;
    if (!cam) return null;
    // (a held camera is not moved to the new cuboid's floor: the cuboid's own height is told from it)
    return { order, turned, cost: r.cost + (shot.cam ? 0 : tilted(cam.tilt)), seen: [], scene: one };
  };
  const see = (f: CuboidFit): CuboidFit => { const pic = f.scene.shots[0]; return { ...f, seen: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const p = f.scene.points.find((q) => q.id === `c${i}`)?.pos; return p ? seenOn(pic, p as V3) : null; }) }; };
  // (with no camera yet a few steps on from the last fit would wander off: that one is done from nothing, for the way it stood)
  if (was) { const f = solve(was.order, was.turned, shot.cam ? was.scene : undefined); if (f && f.cost < was.cost * 1.5 + 60) return see(f); }
  const got = ways(face, from, to).flatMap((o) => (shot.cam && others ? [solve(o, false), solve(o, true)] : [solve(o, false)])).filter((f): f is CuboidFit => !!f);
  if (!got.length) return null;
  // square to the room unless that plainly does not fit
  const best = (t: boolean) => got.filter((f) => f.turned === t).sort((a, b) => a.cost - b.cost)[0];
  const sq = best(false), tu = best(true);
  return see(!sq || (tu && sq.cost > 4 * tu.cost + 250) ? tu : sq);
}

/** the same corners with the next of its sides up, for one read the wrong way: `top` by where `shot` has them, or else as they stand */
export function tipped(s: CubeShape, y: (p: string) => number | null): string[] {
  const p = s.pts, turn = (a: number[], b: number[]) => { const h = (k: number[]) => { const v = k.map((i) => y(p[i])).filter((q): q is number => q !== null); return v.length ? v.reduce((m, q) => m + q, 0) / v.length : 0; }; return (h(a) <= h(b) ? [...a, ...b] : [...b, ...a]).map((i) => p[i]); };
  // the edges 1–2, 2–3 and 1–5 take turns at being upright (written so that three of these come back to where it was)
  return turn([0, 3, 7, 4], [1, 2, 6, 5]);
}
