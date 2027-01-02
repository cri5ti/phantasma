// Points on a side, on the pictures. Such a point is on the line of the side in the scene (the solver holds it there), and so it is on a picture that
// has both ends of the side marked: its mark keeps to the line between them as the lens draws it, wherever it is dragged, and goes along when that
// line moves. A corner of another shape that was said to be on the side was marked for itself: it is held to the line only when it is moved. Pure.
import { bend, bulgeOf, unbend } from './bulge';
import { tellsWay } from './open';
import { linesOf, ownPoints, type PocScene, type Pt, type Shot } from './types';

type Line = [string, string];
/** does a picture show where a side runs */
export const lineHere = (h: Shot, [a, b]: Line): boolean => !!h.marks[a] && !!h.marks[b] && !h.loose?.some((p) => p === a || p === b) && tellsWay(h, a, b);
/** the line through two marks: a place on it by its share of the way, the share of the place nearest to a mark, and how far off that is (in widths) */
function lineOn(h: Shot, [a, b]: Line) {
  const k = bulgeOf(h), r = h.h / h.w, flat = (m: Pt): Pt => { const p = unbend(m, h, k); return [p[0], p[1] * r]; };
  const p = flat(h.marks[a]), q = flat(h.marks[b]), d = [q[0] - p[0], q[1] - p[1]], l2 = d[0] ** 2 + d[1] ** 2 || 1e-12;
  const at = (t: number): Pt => bend([p[0] + d[0] * t, (p[1] + d[1] * t) / r], h, k);
  return { at, of: (m: Pt) => { const c = flat(m), t = ((c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1]) / l2; return { t, off: Math.hypot(p[0] + d[0] * t - c[0], p[1] + d[1] * t - c[1]) }; } };
}
/** the place on a side, as a picture has it, by its share of the way */
export const lineAt = (h: Shot, l: Line, t: number): Pt => lineOn(h, l).at(t);

const same = (a: Pt | undefined, b: Pt | undefined) => (!a || !b ? a === b : Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9);
const ON = 0.0015, inside = (t: number) => t > -1e-6 && t < 1 + 1e-6;
/** after an edit: the marks of points on sides are on them again. Changes `sc`; `was`: before the edit */
export function keepOnLines(was: PocScene, sc: PocScene) {
  const lined = new Set((sc.rules ?? []).flatMap((r) => (r.kind === 'on' ? [r.b] : [])));
  if (!lined.size) return;
  const own = new Set(ownPoints(sc));
  for (const h of sc.shots) {
    const w = was.shots.find((x) => x.id === h.id);
    for (const p of lined) {
      const m = h.marks[p], lines = m ? linesOf(sc, p).filter((l) => lineHere(h, l)) : [];
      if (!m || !lines.length) continue;
      const mine = own.has(p), put = !same(m, w?.marks[p]), before = linesOf(was, p), had = (l: Line) => (w && w.marks[p] && before.some((k) => k[0] === l[0] && k[1] === l[1]) && lineHere(w, l) ? lineOn(w, l).of(w.marks[p]) : null);
      let to: Pt = m;
      if (lines.length > 1) {
        // on two sides: where they cross
        if (!mine && !put) continue;
        const on = lines.map((l) => lineOn(h, l));
        for (let i = 0; i < 80; i++) for (const o of on) to = o.at(o.of(to).t);
      } else {
        const [l] = lines, o = lineOn(h, l), old = had(l), now = o.of(m);
        if (put || (mine && (!old || old.off > ON))) to = o.at(mine && (!old || inside(old.t)) ? Math.max(0, Math.min(1, now.t)) : now.t);
        else if (old && old.off <= ON && !(same(h.marks[l[0]], w!.marks[l[0]]) && same(h.marks[l[1]], w!.marks[l[1]]) && bulgeOf(h) === bulgeOf(w!))) to = o.at(old.t);
      }
      if (!same(to, m) && to.every(Number.isFinite)) h.marks[p] = to;
    }
  }
}
