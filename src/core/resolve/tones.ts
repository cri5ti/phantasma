// The colour a shape or an object has as long as nobody gives it one: a number that stays with it, so that it keeps its colour when others come and
// go. The colours are as far apart as they can be, the first ones most of all, and none is near those of what is selected or pointed at. Pure.
import type { PocScene } from './types';

const TONES = ['#f0a030', '#4b96ff', '#0fd287', '#ffc3ff', '#d2e14b', '#4ba5a5', '#96a500', '#e1694b', '#f0a5a5', '#ffd296', '#a5a5f0', '#a5c387', '#b4965a', '#87f087', '#69a569', '#ffc300'];
/** the colour of a thing: the one it was given, or its automatic one */
export const colorOf = (x: { color?: string; tone?: number }): string => x.color ?? TONES[(x.tone ?? 0) % TONES.length];

/** the scene with a number for each shape and object that has none: the lowest that no other has */
export function withTones(sc: PocScene): PocScene {
  const all = [...sc.shapes, ...sc.objects];
  if (all.every((x) => x.tone !== undefined)) return sc;
  const used = new Set(all.map((x) => x.tone));
  let n = 0;
  const give = <T extends { tone?: number }>(x: T): T => { if (x.tone !== undefined) return x; while (used.has(n)) n++; used.add(n); return { ...x, tone: n }; };
  return { ...sc, shapes: sc.shapes.map(give), objects: sc.objects.map(give) };
}
