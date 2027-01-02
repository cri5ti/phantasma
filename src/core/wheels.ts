// Colour wheels: three numbers (red, green, blue) as a point on a disc and a master, and back.
//   master   the mean of the three, from their neutral
//   colour   what sets them apart: a vector with red at 105°, green at 225° and blue at 345° (as on a vectorscope)
// On the disc the distance from the centre grows with the square root of the strength: the same hand movement changes
// less near the centre, where most corrections are.
export type Rgb3 = [number, number, number];
export type Point = { x: number; y: number };

const dir = (deg: number): Point => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });
const AXES = [dir(105), dir(225), dir(345)];

export const masterOf = (v: Rgb3, neutral: number) => (v[0] + v[1] + v[2]) / 3 - neutral;

/** the colour as a vector (x right, y up), in the values' own unit */
export const colourOf = (v: Rgb3): Point => ({
  x: (2 / 3) * (v[0] * AXES[0].x + v[1] * AXES[1].x + v[2] * AXES[2].x),
  y: (2 / 3) * (v[0] * AXES[0].y + v[1] * AXES[1].y + v[2] * AXES[2].y),
});

/** the three numbers for a master and a colour */
export const valuesOf = (neutral: number, master: number, c: Point): Rgb3 => AXES.map((a) => neutral + master + c.x * a.x + c.y * a.y) as Rgb3;

/** where the colour sits on a disc of radius 1 whose rim stands for `full` (stronger ones stay on the rim) */
export function onDisc(c: Point, full: number): Point {
  const len = Math.hypot(c.x, c.y);
  if (!(len > 1e-9)) return { x: 0, y: 0 };
  const r = Math.min(1, Math.sqrt(len / full));
  return { x: (c.x / len) * r, y: (c.y / len) * r };
}

/** the colour for a place on the disc */
export function fromDisc(p: Point, full: number): Point {
  const r = Math.hypot(p.x, p.y), k = (r > 1 ? 1 / r : r) * full;
  return { x: p.x * k, y: p.y * k };
}
