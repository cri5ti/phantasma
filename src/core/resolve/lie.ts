// Does a plane that was drawn lie or stand: read off the picture. Whichever fits what the picture's camera sees; for a first plane, or when both fit
// about as well, whether two of its sides run up the picture. Pure.
import { bulgeOf } from './bulge';
import { solveScene } from './solve';
import { blankScene, type Pt, type Shot } from './types';

/** `at`: its corners on the picture, going around (null: a hidden one) */
export function lieOf(sh: Shot, at: (Pt | null)[]): 'level' | 'upright' {
  const steep = (i: number, j: number) => { const a = at[i], b = at[j]; return a && b ? Math.abs(b[1] - a[1]) * (sh.h / sh.w) > 2.2 * Math.abs(b[0] - a[0]) : false; };
  const stands = (steep(0, 1) && steep(3, 2)) || (steep(1, 2) && steep(0, 3)) || (at.some((p) => !p) && [[0, 1], [1, 2], [2, 3], [3, 0]].some(([i, j]) => steep(i, j)));
  if (sh.cam) {
    /** how badly it fits what the camera sees, on its own */
    const [a, b] = (['level', 'upright'] as const).map((lie) => solveScene({
      ...blankScene('a', 'a'), shapes: [{ id: 'a', name: 'a', kind: 'plane', lie, pts: ['0', '1', '2', '3'] }], points: [0, 1, 2, 3].map((i) => ({ id: `${i}` })),
      shots: [{ id: sh.id, src: '', w: sh.w, h: sh.h, bulge: bulgeOf(sh), cam: sh.cam, hold: 'camera', marks: Object.fromEntries(at.flatMap((p, i) => (p ? [[`${i}`, p]] : []))) }],
    })?.cost ?? Infinity);
    if (Math.abs(a - b) > 0.25 * Math.min(a, b) + 4) return a < b ? 'level' : 'upright';
  }
  return stands ? 'upright' : 'level';
}
