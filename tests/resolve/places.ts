// Places and points of view the tests share.
import { LAND } from './world';
import { box, camera, photo, rect, room, wallAlong, type Dice, type Room, type Taking, type V3, type World } from './world';

/** a picture of all there is from around it: near enough to fill the frame */
export function around(w: World, d: Dice, o: Taking & { lens?: number; id?: string; up?: [number, number]; from?: number; roll?: number } = {}) {
  const P = [...w.at.values()], m = [0, 1, 2].map((k) => P.reduce((a, p) => a + p[k], 0) / P.length) as V3, r = Math.max(...P.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1], p[2] - m[2])));
  const size = o.size ?? LAND, lens = o.lens ?? d.in(20, 60), az = ((o.from ?? d.in(0, 360)) * Math.PI) / 180, el = (d.in(...(o.up ?? [10, 42])) * Math.PI) / 180, far = r * (lens / 18) * d.in(1.2, 1.9) * (size.h > size.w ? 1.2 : 1);
  return photo(w, o.id ?? 'p', camera([m[0] + far * Math.cos(az) * Math.cos(el), m[1] + far * Math.sin(az) * Math.cos(el), m[2] + far * Math.sin(el)], m, lens, o.roll ?? d.in(-2, 2), size), { beyond: 'mark', dice: d, ...o });
}
/** somebody standing in the room with their back to where it is open, looking at the back wall */
export const facing = (d: Dice, lens = d.in(18, 32)) => camera([d.in(0.6, 3.2), d.in(-0.6, 0.7), d.in(1.1, 1.8)], [d.in(1.3, 2.9), 3.4, d.in(0.6, 1.1)], lens, d.in(-1.5, 1.5));
/** …at the other end of it, looking back at where that one stood: the two see no corner both */
export const looking = (d: Dice, lens = d.in(18, 28)) => camera([d.in(1.2, 2.8), 3.45, d.in(1.3, 1.7)], [d.in(1.4, 2.6), 0, d.in(0.7, 1)], lens, d.in(-1.5, 1.5));
/** …and in its far left corner, looking across the desk at the cabinet and the window */
export const across = (d: Dice, lens = d.in(18, 24)) => camera([d.in(0.2, 0.6), d.in(2.9, 3.4), d.in(1.4, 1.8)], [3.9, d.in(1.7, 2.1), d.in(0.7, 0.9)], lens, d.in(-1.5, 1.5));
export const DESK: [V3, V3] = [[1.2, 2.7, 0], [1.8, 0.8, 0.74]];
/** a room with a desk against its back wall, a cabinet at the right one with a window over it, a laptop and a screen on the desk */
export function office(w: World, o: Room = {}) {
  room(w, { walls: ['back', 'left', 'right'], ...o });
  box(w, 'desk', ...DESK, 0, { on: 'floor' });
  box(w, 'cabinet', [3.3, 1.6, 0], [0.6, 1, 0.9], 0, { on: 'floor' });
  rect(w, 'window', 'upright', [4, 2.6, 1], [0, -1.2, 0], [0, 0, 1.1], { on: 'right' });
  box(w, 'laptop', [1.7, 2.9, 0.74], [0.34, 0.24, 0.03], 12, { on: 'desk#0' });
  rect(w, 'screen', 'upright', [2.2, 3.3, 0.95], wallAlong(-8, 0.6), [0, 0, 0.35], { turned: true });
}
