// A scene of the POC stage: reference pictures of one place, what was marked on them (planes, cubes, measured segments), the
// cameras and points the solver found (solve.ts), and the blocking built on top (objects, new camera angles). Lives in the project
// file (`project.poc`). Space is the 3D stage's (src/core/freeCam.ts): metres, Z up, X and Y along the walls of the room.
import type { FreeCam, V3 } from '../freeCam';
import { withTones } from './tones';
export type { FreeCam, V3 };
export type Pt = [number, number];

/** a line pulled onto the edge it should lie on: the straight edge between two corners passes `at` on this picture (bulge.ts) */
export interface Bow { a: string; b: string; at: Pt }

/** a reference picture and the camera that took it */
export interface Shot {
  id: string;
  /** project-relative path */
  src: string;
  name?: string;
  /** pixels */
  w: number;
  h: number;
  /** where a point is on the picture: 0…1 from its top left (outside is fine: a corner beyond the frame), by point id */
  marks: Record<string, Pt>;
  /** points whose mark is kept but not used by the solver */
  loose?: string[];
  /** corners that are out of view here: the mark only lies on the line of a side that runs out of view (the point at that side's other end), or says
   *  nothing (''). See open.ts */
  out?: Record<string, string>;
  /** the solved camera, or the one set by hand */
  cam?: FreeCam;
  /** how much its lens bends straight edges, typed (bulge.ts); without it, as the pulled lines say */
  bulge?: number;
  bows?: Bow[];
  /** what the solver may not change: the lens, or the whole camera */
  hold?: 'lens' | 'camera';
  /** how much its marks count (1) */
  trust?: number;
  /** left out of the solve */
  off?: boolean;
}

/** a face of a shape: `<shape id>` for a plane, `<shape id>#<face>` for one of a cube's six (CUBE_FACES) */
export type FaceRef = string;
/** what a shape can stand on without the floor being marked: all that stands on it stands at one height */
export const FLOOR: FaceRef = '@floor';

export interface ScenePoint {
  id: string;
  /** where it is in the scene, once solved */
  pos?: V3;
  /** a point of its own (the end of a measured segment) lies on this face */
  on?: FaceRef;
  /** it was the same corner as this one until its shape was moved off by hand: solved as one, as long as both are marked alike */
  same?: string;
}

export interface PlaneShape {
  id: string;
  kind: 'plane';
  name: string;
  /** the corners, in order around */
  pts: string[];
  /** level: a floor, a table top; upright: a wall, a window; any: tilted */
  lie: 'level' | 'upright' | 'any';
  /** not square to the room (turned about the vertical) */
  turned?: boolean;
  /** four corners of a flat surface, but not a rectangle */
  skew?: boolean;
  /** given by hand; without it, the automatic one of `tone` (tones.ts) */
  color?: string;
  tone?: number;
  /** it lies in this face (a window in a wall), or stands on the FLOOR (a wall) */
  on?: FaceRef;
  /** how far it was moved by hand from where it is solved (moved.ts) */
  moved?: V3;
}
export interface CubeShape {
  id: string;
  kind: 'cube';
  name: string;
  /** the top's corners in order around (0–3), then the ones under them (4–7) */
  pts: string[];
  turned?: boolean;
  /** given by hand; without it, the automatic one of `tone` (tones.ts) */
  color?: string;
  tone?: number;
  /** it stands on this face (or FLOOR) */
  on?: FaceRef;
  /** how far it was moved by hand from where it is solved (moved.ts) */
  moved?: V3;
}
export type Shape = PlaneShape | CubeShape;

/** a segment between two points; with `len` its length is set, not only read */
export interface Measure { id: string; a: string; b: string; len?: number }

/** a distance put by hand (pins.ts): seen from a picture's camera, `p` is `k` times as far away as `q`. `corner`: both are of one shape */
export interface Pin { p: string; q: string; shot: string; k: number; corner?: true }

/** something said of two things: a face, or a corner or an edge by its points, lies in the plane of a face (`flat`), or two edges, each by its ends,
 *  are at right angles (`square`) or run alike (`along`), or a point lies on the line of an edge (`on`: a point put on a side, or a corner that is
 *  on another shape's) */
export type Rule = { id: string; kind: 'on'; a: [string, string]; b: string } | { id: string; kind: 'flat'; a: FaceRef; b: FaceRef | string[] } | { id: string; kind: 'square' | 'along'; a: [string, string]; b: [string, string] };

/** what an object is made of; objects that name the same solid are instances of it */
export type Solid = { id: string; kind: 'box'; size: V3 } | { id: string; kind: 'poly'; pts: Pt[]; h: number };
export interface Obj {
  id: string;
  name: string;
  solid: string;
  pos: V3;
  /** radians, about X then Y then Z */
  rot: V3;
  scale: V3;
  /** given by hand; without it, the automatic one of `tone` (tones.ts) */
  color?: string;
  tone?: number;
  hidden?: boolean;
  /** it is not in the pictures: they are not thrown onto it */
  added?: boolean;
  /** what it stands on, and goes along with: a face, the FLOOR or another object (`obj:<id>`, place.ts) */
  on?: string;
  /** the shape it was made of, which is not shown any more: its marks still help to find the camera */
  from?: string;
}
/** a camera of one's own */
export interface Angle { id: string; name: string; cam: FreeCam }

export interface PocScene {
  id: string;
  name: string;
  shots: Shot[];
  points: ScenePoint[];
  shapes: Shape[];
  measures: Measure[];
  pins?: Pin[];
  rules?: Rule[];
  solids: Solid[];
  objects: Obj[];
  angles: Angle[];
}
export interface PocDoc { scenes: PocScene[] }

export const CUBE_FACES: [number, number, number, number][] = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
export const FACE_NAMES = ['top', 'bottom', 'side 1', 'side 2', 'side 3', 'side 4'];
export const CUBE_EDGES: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
export const PLANE_EDGES: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0]];
export const edgesOf = (s: Shape) => (s.kind === 'plane' ? PLANE_EDGES : CUBE_EDGES);

/** the point ids of a face's corners, in order around (null: no such face any more) */
export function facePts(sc: Pick<PocScene, 'shapes'>, ref: FaceRef | undefined): string[] | null {
  if (!ref) return null;
  const [id, f] = ref.split('#');
  const s = sc.shapes.find((x) => x.id === id);
  if (!s) return null;
  if (s.kind === 'plane') return s.pts;
  const q = CUBE_FACES[Number(f ?? 0)];
  return q ? q.map((i) => s.pts[i]) : null;
}
/** the points of what lies in a face's plane: another face's, or those that are named (null: not there any more) */
export const flatPts = (sc: Pick<PocScene, 'shapes' | 'points'>, b: FaceRef | string[]): string[] | null => (typeof b === 'string' ? facePts(sc, b) : b.length && b.every((p) => sc.points.some((q) => q.id === p)) ? b : null);
type Lined = Pick<PocScene, 'shapes' | 'points' | 'rules'>;
/** the lines a point was said to lie on, each by the ends of its side */
export const linesOf = (sc: Pick<PocScene, 'rules'>, p: string): [string, string][] => (sc.rules ?? []).flatMap((r) => (r.kind === 'on' && r.b === p ? [r.a] : []));
/** the points that are no shape's corner: put on a side, or on a surface as the end of a measured segment */
export const ownPoints = (sc: Pick<PocScene, 'shapes' | 'points'>): string[] => { const c = new Set(sc.shapes.flatMap((s) => s.pts)); return sc.points.flatMap((p) => (c.has(p.id) ? [] : [p.id])); };
/** …and those on the sides of one shape */
export const pointsOn = (sc: Lined, s: Shape): string[] => (sc.rules?.some((r) => r.kind === 'on') ? ownPoints(sc).filter((p) => linesOf(sc, p).some((l) => l.every((k) => s.pts.includes(k)))) : []);
export const facesOf = (s: Shape): { ref: FaceRef; pts: string[] }[] =>
  s.kind === 'plane' ? [{ ref: s.id, pts: s.pts }] : CUBE_FACES.map((q, i) => ({ ref: `${s.id}#${i}`, pts: q.map((k) => s.pts[k]) }));

export function faceName(sc: Pick<PocScene, 'shapes'>, ref: FaceRef): string {
  if (ref === FLOOR) return 'the floor';
  const [id, f] = ref.split('#');
  const s = sc.shapes.find((x) => x.id === id);
  return !s ? '—' : s.kind === 'plane' ? s.name : `${s.name}, ${FACE_NAMES[Number(f ?? 0)]}`;
}

// ---- reading what a project holds ------------------------------------------------------------------------------------------

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nums = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(num);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && typeof x.id === 'string') : []);

export const blankScene = (id: string, name: string): PocScene => ({ id, name, shots: [], points: [], shapes: [], measures: [], solids: [], objects: [], angles: [] });

const tone = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
const hue = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
const outs = (x: any, has: Set<string>): Record<string, string> | undefined => { const o = x.out && typeof x.out === 'object' ? Object.entries(x.out).filter(([p, to]) => has.has(p) && p !== to && nums(x.marks?.[p], 2) && (to === '' || has.has(to as string))) : []; return o.length ? (Object.fromEntries(o) as Record<string, string>) : undefined; };
const camOk = (c: any): boolean => !!c && nums(c.pos, 3) && [c.pan, c.tilt, c.roll, c.lens, c.shiftX, c.shiftY, c.sensorW, c.sensorH, c.near, c.far].every(num);

/** the scenes of a project file, whatever is in it: what cannot be read is left out, so the stage never fails on it */
function clean(v: unknown): PocDoc {
  const scenes = list((v as any)?.scenes).map((s): PocScene => {
    const points = list(s.points).map((p) => (p.pos === undefined || nums(p.pos, 3) ? p : { ...p, pos: undefined })) as ScenePoint[];
    const has = new Set(points.map((p) => p.id));
    const shapes = list(s.shapes).filter((x) => (x.kind === 'plane' || x.kind === 'cube') && Array.isArray(x.pts) && x.pts.length === (x.kind === 'plane' ? 4 : 8) && x.pts.every((p: string) => has.has(p)))
      .map((x) => ({ ...x, name: String(x.name ?? x.kind), ...(x.kind === 'plane' && !['level', 'upright', 'any'].includes(x.lie) ? { lie: 'any' } : {}), open: undefined, moved: nums(x.moved, 3) ? x.moved : undefined, color: hue(x.color), tone: tone(x.tone) })) as Shape[];
    const solids = list(s.solids).filter((x) => (x.kind === 'box' && nums(x.size, 3)) || (x.kind === 'poly' && num(x.h) && Array.isArray(x.pts) && x.pts.length >= 3 && x.pts.every((p: unknown) => nums(p, 2)))) as Solid[];
    return withTones({
      id: s.id, name: String(s.name ?? 'Scene'), points, shapes, solids,
      shots: list(s.shots).filter((x) => typeof x.src === 'string' && num(x.w) && num(x.h) && x.w > 0 && x.h > 0).map((x) => ({
        ...x, marks: Object.fromEntries(Object.entries(x.marks ?? {}).filter(([k, m]) => has.has(k) && nums(m, 2))), cam: camOk(x.cam) ? x.cam : undefined,
        loose: Array.isArray(x.loose) ? x.loose : undefined,
        out: outs(x, has), cut: undefined,
        bulge: num(x.bulge) ? Math.max(-0.15, Math.min(0.3, x.bulge)) : undefined,
        bows: Array.isArray(x.bows) ? x.bows.filter((b: any) => b && has.has(b.a) && has.has(b.b) && nums(b.at, 2)) : undefined,
      })) as Shot[],
      measures: list(s.measures).filter((m) => has.has(m.a) && has.has(m.b) && (m.len === undefined || (num(m.len) && m.len > 0))) as Measure[],
      pins: Array.isArray(s.pins) ? s.pins.filter((g: any) => g && has.has(g.p) && has.has(g.q) && g.p !== g.q && typeof g.shot === 'string' && num(g.k) && g.k > 0) : undefined,
      rules: Array.isArray(s.rules) ? s.rules.filter((r: any) => r && typeof r.id === 'string' && (r.kind === 'flat' ? facePts({ shapes }, r.a) && (typeof r.b === 'string' || Array.isArray(r.b)) && flatPts({ shapes, points }, r.b) : r.kind === 'on' ? Array.isArray(r.a) && r.a.length === 2 && r.a[0] !== r.a[1] && [...r.a, r.b].every((p: string) => has.has(p)) && !r.a.includes(r.b) : ['square', 'along'].includes(r.kind) && [r.a, r.b].every((e) => Array.isArray(e) && e.length === 2 && e.every((p: string) => has.has(p))))) : undefined,
      objects: list(s.objects).filter((o) => solids.some((x) => x.id === o.solid) && nums(o.pos, 3) && nums(o.rot, 3) && nums(o.scale, 3)).map((o, _, all) => ({ ...o, tone: tone(o.tone), from: shapes.some((x) => x.id === o.from) ? o.from : undefined, on: typeof o.on === 'string' && o.on !== `obj:${o.id}` && (o.on === FLOOR || facePts({ shapes }, o.on) || all.some((x) => `obj:${x.id}` === o.on)) ? o.on : undefined })) as Obj[],
      angles: list(s.angles).filter((a) => camOk(a.cam)) as Angle[],
    });
  });
  return { scenes };
}
const memo = new WeakMap<object, PocDoc>();
const NONE: PocDoc = { scenes: [] };
export function readPoc(v: unknown): PocDoc {
  if (!v || typeof v !== 'object') return NONE;
  let d = memo.get(v);
  if (!d) memo.set(v, (d = clean(v)));
  return d;
}
