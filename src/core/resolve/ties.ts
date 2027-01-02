// What holds together in a scene: within a group nothing is at an open distance. Pure.
import { facePts, flatPts, FLOOR, type PocScene, type Shot } from './types';

const usable = (s: Shot, p: string) => !!s.marks[p] && !s.loose?.includes(p);

/** what holds together: each point's group (shapes that share corners, touch, stand on the floor, whose sizes are set, or that two pictures
 *  see both). Within one, no distance is open; between two, all is */
export function tiesOf(sc: PocScene): Map<string, string> {
  const up = new Map(sc.points.map((p) => [p.id, p.id]));
  const root = (p: string): string => { let r = p; while (up.get(r) !== r) { const n = up.get(r); if (n === undefined) return r; r = n; } up.set(p, r); return r; };
  const tie = (ps: string[]) => { for (const p of ps.slice(1)) if (up.has(p) && up.has(ps[0])) up.set(root(p), root(ps[0])); };
  for (const s of sc.shapes) { tie(s.pts); const f = s.on && s.on !== FLOOR ? facePts(sc, s.on) : null; if (f) tie([s.pts[0], ...f]); }
  tie(sc.shapes.filter((s) => s.on === FLOOR).map((s) => s.pts[0]));
  for (const p of sc.points) { const f = p.on ? facePts(sc, p.on) : null; if (f) tie([p.id, ...f]); }
  for (const r of sc.rules ?? []) if (r.kind === 'flat') tie([...(facePts(sc, r.a) ?? []), ...(flatPts(sc, r.b) ?? [])]); else if (r.kind === 'on') tie([r.b, ...r.a]);
  const set = sc.measures.filter((m) => m.len);
  for (const m of set) tie([m.a, m.b]);
  tie(set.map((m) => m.a));
  // two pictures that both see two things say how far apart those are
  const seen = new Map<string, Set<string>>();
  for (const s of sc.shots) if (!s.off) { const n = new Map<string, number>(); for (const p of Object.keys(s.marks)) if (up.has(p) && usable(s, p)) n.set(root(p), (n.get(root(p)) ?? 0) + 1); for (const [r, c] of n) if (c > 2) seen.set(r, (seen.get(r) ?? new Set()).add(s.id)); }
  const gs = [...seen];
  gs.forEach(([a, x], i) => { for (const [b, y] of gs.slice(i + 1)) if ([...x].filter((s) => y.has(s)).length > 1) tie([a, b]); });
  return new Map(sc.points.map((p) => [p.id, root(p.id)]));
}
