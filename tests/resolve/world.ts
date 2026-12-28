// A made-up place whose truth is known, and pictures of it marked the way one marks them: only the corners that can be seen, a little beside where they are,
// walls that run out of the picture. What the solver makes of the marks is held against the truth (judge.ts).
import { lookAt, type FreeCam, type V3 } from '../../src/core/freeCam';
import { bend } from '../../src/core/resolve/bulge';
import { seenAt } from '../../src/core/resolve/report';
import { camOf } from '../../src/core/resolve/solve';
import { blankScene, CUBE_FACES, edgesOf, facesOf, type CubeShape, type PlaneShape, type PocScene, type Pt, type Shape, type Shot } from '../../src/core/resolve/types';

export type { FreeCam, PocScene, Pt, Shape, Shot, V3 };

/** a chance that is the same every time */
export function dice(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 5; i++) next();
  return {
    next, in: (a: number, b: number) => a + (b - a) * next(), int: (a: number, b: number) => a + Math.floor((b - a + 1) * next()), yes: (p = 0.5) => next() < p,
    pick: <T>(l: readonly T[]): T => l[Math.floor(l.length * next())], bell: () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next()),
    shuffle: <T>(l: readonly T[]): T[] => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor((i + 1) * next()); [a[i], a[j]] = [a[j], a[i]]; } return a; },
  };
}
export type Dice = ReturnType<typeof dice>;

/** the true place: where each point is, and the cameras that took the pictures, by id */
export interface World { sc: PocScene; at: Map<string, V3>; cams: Map<string, FreeCam>; /** where a side was marked that runs out of a picture, by `<picture> <corner>` */ cut: Map<string, V3>; /** the largest slip of the hand on any picture, in thousandths of its width */ slip: number; /** things `prune` leaves though too little is seen of them */ keep?: string[] }
export const world = (): World => ({ sc: blankScene('w', 'w'), at: new Map(), cams: new Map(), cut: new Map(), slip: 0 });

const same = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
type More = Partial<PlaneShape> & Partial<CubeShape> & { /** its corners are those of other shapes where they are in one place */ join?: boolean };
function put(w: World, s: Shape, P: V3[], join?: boolean): Shape {
  s.pts = P.map((p, i) => {
    const had = join ? [...w.at].find(([, q]) => same(p, q))?.[0] : undefined;
    if (had) return had;
    const id = `${s.id}.${i}`;
    w.at.set(id, p); w.sc.points.push({ id });
    return id;
  });
  w.sc.shapes.push(s);
  return s;
}
const rad = (d: number) => (d * Math.PI) / 180;
/** a cuboid: the corner it starts from, its width, depth and height, how far it is turned (degrees) */
export function box(w: World, id: string, o: V3, [x, y, z]: V3, deg = 0, { join, ...more }: More = {}): Shape {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)), q = (a: number, b: number, h: number): V3 => [o[0] + c * a - s * b, o[1] + s * a + c * b, o[2] + h];
  return put(w, { id, kind: 'cube', name: id, pts: [], ...(deg ? { turned: true } : {}), ...more } as Shape, [q(0, 0, z), q(x, 0, z), q(x, y, z), q(0, y, z), q(0, 0, 0), q(x, 0, 0), q(x, y, 0), q(0, y, 0)], join);
}
/** a plane from a corner and its two sides */
export function rect(w: World, id: string, lie: PlaneShape['lie'], o: V3, u: V3, v: V3, { join, ...more }: More = {}): Shape {
  const a = (p: V3, q: V3): V3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
  return put(w, { id, kind: 'plane', name: id, lie, pts: [], ...more } as Shape, [o, a(o, u), a(a(o, u), v), a(o, v)], join);
}
export const wallAlong = (deg: number, l: number): V3 => [l * Math.cos(rad(deg)), l * Math.sin(rad(deg)), 0];

export const LAND = { w: 1672, h: 941 }, TALL = { w: 941, h: 1672 };
/** a camera at a place that looks at another */
export const camera = (pos: V3, to: V3, lens: number, roll = 0, size: { w: number; h: number } = LAND): FreeCam => ({ ...lookAt({ ...camOf([...pos, 0, 0, 0, 0], size), lens }, to), roll: rad(roll) });

export interface Taking {
  size?: { w: number; h: number };
  /** how far beside a corner it is marked, in thousandths of the picture's width (one of 1400 screen pixels is 0.7) */
  slip?: number;
  dice?: Dice;
  only?: string[];
  /** corners not marked, as `<shape>.<number>` */
  skip?: string[];
  /** a cuboid's far corners are not seen (they are hidden by itself): true unless said */
  hidden?: boolean;
  bulge?: number;
  /** corners beyond the picture: marked out there where they would be, left out, marked where their side leaves the picture and said to be out of view
   *  (`said`), or marked there as if they were corners (`cut`) */
  beyond?: 'mark' | 'leave' | 'said' | 'cut';
}
const inside = (m: Pt | null) => !!m && m[0] >= 0 && m[0] <= 1 && m[1] >= 0 && m[1] <= 1;
/** the corners of a cuboid that are not hidden by itself */
export function visible(P: V3[], eye: V3): boolean[] {
  const mid: V3 = [0, 1, 2].map((k) => P.reduce((a, p) => a + p[k] / P.length, 0)) as V3, seen = P.map(() => false);
  for (const f of CUBE_FACES) {
    const [a, b, , d] = f.map((i) => P[i]), u = [0, 1, 2].map((k) => b[k] - a[k]), v = [0, 1, 2].map((k) => d[k] - a[k]);
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const out = n.reduce((s, x, k) => s + x * (a[k] - mid[k]), 0);
    if (out < 0) n = n.map((x) => -x);
    if (n.reduce((s, x, k) => s + x * (eye[k] - a[k]), 0) > 1e-9) f.forEach((i) => { seen[i] = true; });
  }
  return seen;
}

/** a picture of the place with everything on it marked */
export function photo(w: World, id: string, cam: FreeCam, o: Taking = {}): Shot {
  const size = o.size ?? LAND, asp = size.w / size.h, b = o.bulge ?? 0, s: Shot = { id, src: 'x', ...size, marks: {}, ...(b ? { bulge: b } : {}) };
  const see = (p: V3): Pt | null => { const m = seenAt(cam, asp, p); return m && bend(m, size, b); };
  const slip = (m: Pt): Pt => (o.slip && o.dice ? [m[0] + (o.slip * o.dice.bell()) / 1000, m[1] + ((o.slip * o.dice.bell()) / 1000) * asp] : m);
  for (const x of w.sc.shapes) {
    if (o.only && !o.only.includes(x.id)) continue;
    const P = x.pts.map((p) => w.at.get(p)!), seen = x.kind === 'cube' && o.hidden !== false ? visible(P, cam.pos) : P.map(() => true);
    x.pts.forEach((p, i) => {
      if (s.marks[p] || !seen[i] || o.skip?.includes(`${x.id}.${i}`)) return;
      const m = see(P[i]);
      if (inside(m)) { s.marks[p] = slip(m!); return; }
      const how = o.beyond ?? 'leave';
      if (how === 'leave') return;
      if (how === 'mark') { if (m && Math.abs(m[0] - 0.5) < 1.2 && Math.abs(m[1] - 0.5) < 1.5) s.marks[p] = slip(m); return; }
      // where its longest side that starts in the picture leaves it
      const ways = edgesOf(x).flatMap(([a, c]) => (a === i ? [c] : c === i ? [a] : [])).filter((k) => inside(see(P[k]))).map((k) => {
        const f = (t: number): V3 => [0, 1, 2].map((q) => P[k][q] + t * (P[i][q] - P[k][q])) as V3;
        let lo = 0, hi = 1;
        for (let n = 0; n < 40; n++) { const t = (lo + hi) / 2; if (inside(see(f(t)))) lo = t; else hi = t; }
        const e = see(f(lo))!, q = see(P[k])!;
        return { k, e, p: f(lo), l: Math.hypot(e[0] - q[0], (e[1] - q[1]) / asp) };
      }).sort((a, c) => c.l - a.l);
      if (ways[0] && ways[0].l > 0.02) { s.marks[p] = slip(ways[0].e); w.cut.set(`${id} ${p}`, ways[0].p); if (how === 'said') (s.out ??= {})[p] = x.pts[ways[0].k]; } else if (how === 'said') { s.marks[p] = [Math.max(0, Math.min(1, m?.[0] ?? 0.5)), Math.max(0, Math.min(1, m?.[1] ?? 1))]; (s.out ??= {})[p] = ''; }
    });
  }
  w.cams.set(id, cam); w.slip = Math.max(w.slip, o.slip ?? 0);
  w.sc.shots.push(s);
  return s;
}
/** what no picture shows enough of was not drawn: a plane by one of its corners at least and two more or their sides, a cuboid by four. Nor is a cuboid none of
 *  whose feet are seen: nothing says how far away it is (7-trouble has one) */
export function prune(w: World) {
  const { sc } = w, sees = (h: Shot, s: Shape) => {
    if (h.off) return false;
    const got = s.pts.filter((p) => h.marks[p] && h.out?.[p] !== ''), real = got.filter((p) => h.out?.[p] === undefined); return s.kind === 'plane' ? got.length > 2 && real.length > 0 : got.length > 3 && real.length > 2; };
  for (const h of sc.shots) { const keep = new Set(sc.shapes.filter((s) => sees(h, s)).flatMap((s) => s.pts)); for (const r of sc.rules ?? []) if (r.kind === 'on' && r.a.every((p) => keep.has(p))) keep.add(r.b); for (const p of Object.keys(h.marks)) if (!keep.has(p)) { delete h.marks[p]; delete h.out?.[p]; } for (const [p, to] of Object.entries(h.out ?? {})) if (to && !h.marks[to]) h.out![p] = ''; }
  sc.shapes = sc.shapes.filter((s) => sc.shots.some((h) => sees(h, s)) && !(s.kind === 'cube' && s.on && !w.keep?.includes(s.id) && !s.pts.slice(4).some((p) => sc.shots.some((h) => !h.off && h.marks[p] && h.out?.[p] === undefined))));
  const ids = new Set(sc.shapes.map((s) => s.id)), left = new Set(sc.shapes.flatMap((s) => s.pts));
  // (a point on a side is there for as long as the side is)
  if (sc.rules) sc.rules = sc.rules.filter((r) => r.kind !== 'on' || r.a.every((p) => left.has(p)));
  for (const r of sc.rules ?? []) if (r.kind === 'on') left.add(r.b);
  for (const s of sc.shapes) if (s.on && s.on !== '@floor' && !ids.has(s.on.split('#')[0])) delete s.on;
  sc.points = sc.points.filter((p) => left.has(p.id));
  for (const h of sc.shots) for (const p of Object.keys(h.marks)) if (!left.has(p)) { delete h.marks[p]; delete h.out?.[p]; for (const [q, to] of Object.entries(h.out ?? {})) if (to === p) h.out![q] = ''; }
  sc.measures = sc.measures.filter((m) => left.has(m.a) && left.has(m.b));
}
/** set the true length between two corners, times `k` */
export function length(w: World, a: string, b: string, k = 1) { const p = w.at.get(a)!, q = w.at.get(b)!; w.sc.measures.push({ id: `m${w.sc.measures.length}`, a, b, len: k * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) }); }

export interface Room { size?: V3; walls?: ('back' | 'left' | 'right')[]; floor?: boolean }
/** floor and walls that share their corners; x along the back wall, y towards it */
export function room(w: World, { size: [x, y, z] = [4, 3.6, 2.5], walls = ['back', 'right'], floor = true }: Room = {}) {
  if (floor) rect(w, 'floor', 'level', [0, 0, 0], [x, 0, 0], [0, y, 0], { join: true });
  if (walls.includes('back')) rect(w, 'back', 'upright', [0, y, 0], [x, 0, 0], [0, 0, z], { join: true });
  if (walls.includes('right')) rect(w, 'right', 'upright', [x, y, 0], [0, -y, 0], [0, 0, z], { join: true });
  if (walls.includes('left')) rect(w, 'left', 'upright', [0, 0, 0], [0, y, 0], [0, 0, z], { join: true });
}
export { facesOf };
