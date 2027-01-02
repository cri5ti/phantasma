// A scene as it comes about in the editor: one change after the other, each solved the way the editor does it (src/editor/poc/state.ts, `act`).
import { lay } from './judge';
import { homeOf } from '../../src/core/resolve/moved';
import { applySolved, doubtful, knownOf, solveScene, type Known } from '../../src/core/resolve/solve';
import type { PocScene, V3 } from '../../src/core/resolve/types';

export interface Session { sc: PocScene; known?: Known }
/** a change that is done: on from what is solved, and from nothing where that leaves a doubt */
export function change(s: Session, fn: (sc: PocScene) => void) {
  fn(s.sc);
  let r = solveScene(s.sc, 'only-warm');
  if (!r || doubtful(s.sc, r, s.known)) { r = solveScene(s.sc, 'warm', undefined, { known: s.known }); if (r) s.known = knownOf(s.sc, r); } else if (!s.known || r.cost < s.known.cost) s.known = knownOf(s.sc, r);
  applySolved(s.sc, r);
}
/** a step of a drag: a few steps on */
export function drag(s: Session, fn: (sc: PocScene) => void) { fn(s.sc); const r = solveScene(s.sc, 'quick'); if (r) applySolved(s.sc, r); }

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** how far apart two solutions of one scene are: the worst corner, % of the scene's size (`but`: shapes that do not count; `laid`: one laid onto the other,
 *  so that a scene that moved as a whole did not change) */
export function apart(a: PocScene, b: PocScene, but: string[] = [], laid = false): number {
  const pts = (sc: PocScene) => new Map(homeOf(sc).points.filter((p) => p.pos && sc.shapes.some((s) => !but.includes(s.id) && s.pts.includes(p.id))).map((p) => [p.id, p.pos!])), A = pts(a), B = pts(b), all = [...A.values()];
  if (!all.length) return Infinity;
  const size = Math.max(...[0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k]))));
  const common = [...A.keys()].filter((p) => B.has(p)), go = laid ? lay(common.map((p) => B.get(p)!), common.map((p) => A.get(p)!)).go : (p: V3) => p;
  return Math.max(...[...A].map(([p, v]) => { const at = B.get(p), q = at && go(at); return q ? (100 * dist(v, q)) / size : Infinity; }));
}
