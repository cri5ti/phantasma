// A family of tests: many made-up scenes of one kind, each solved and held against the truth. It fails when a scene is not sound (sound.ts), when the solver
// missed the best scene for the marks, or when the scenes are farther from the true ones than their kind allows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { it, orderOf } from '../each';
import type { solveScene } from '../../src/core/resolve/solve';
import type { PocScene } from '../../src/core/resolve/types';
import { against, judge, say, type Verdict } from './judge';
import { faults, type Expect } from './sound';
import { dice, prune, type Dice, type World } from './world';

export interface Limits extends Expect {
  /** how many scenes */
  cases?: number;
  /** % the scene may be off (its worst corner): in half of the cases, in nine of ten, and in any */
  off?: [number, number, number?];
  /** % the lens may be off: in half of the cases, in nine of ten */
  lens?: [number, number];
  /** the marks are wrong in more than a slip of the hand (or so few that the equations bend): the lens may be farther off than that explains */
  odds?: false;
  /** % of the picture's width a mark may be off in any case */
  gap?: number;
  /** the marks do not say it all: the solver may miss what starts from the truth, in this many of a hundred cases */
  lost?: number;
  /** why it is known not to work yet */
  todo?: string;
  solve?: (sc: PocScene) => ReturnType<typeof solveScene>;
  /** a scene that is solved already when it comes (built up step by step) */
  solved?: boolean;
  /** more to ask of each scene: what is wrong with it */
  check?: (sc: PocScene, w: World, v: Omit<Verdict, 'ms'>) => string | null | undefined | false;
}
const TIMES = Number(process.env.TEST_CASES ?? 1) || 1, ONE = process.env.TEST_CASE;
const at = (l: number[], q: number) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

export function family(name: string, lim: Limits, make: (d: Dice, n: number) => World | null) {
  const only = ONE?.startsWith(`${name}#`) ? Number(ONE.slice(name.length + 1)) : null;
  if (ONE && only === null) return;
  it(name, () => {
    const seen: { n: number; v: Verdict; wrong: string[] }[] = [];
    const count = Math.round((lim.cases ?? 30) * TIMES);
    for (let n = only ?? 1; n <= (only ?? count); n++) {
      const w = make(dice(n), n);
      if (!w) continue;
      if (!lim.solved) prune(w);
      const v: Verdict = lim.solved ? { ...against(w.sc, w), ms: 0 } : judge(w.sc, w, lim.solve);
      const wrong = faults(w.sc, lim);
      if (!v.whole) wrong.unshift('not all of it is solved');
      if (lim.gap !== undefined && v.gap > lim.gap) wrong.push(`a mark is ${v.gap.toFixed(2)}% of the picture off`);
      if (lim.off?.[2] !== undefined && v.off > lim.off[2]) wrong.push(`it is ${v.off.toFixed(1)}% off`);
      const more = lim.check?.(w.sc, w, v);
      if (more) wrong.push(more);
      if (v.lost > 0.5 + 0.02 * v.best && !(lim.lost && wrong.length === 0)) wrong.push(`the solver missed the best scene (cost ${v.cost.toFixed(1)}, there is one of ${v.best.toFixed(1)})`);
      seen.push({ n, v, wrong });
      if (only) { console.log(`${name}#${n}\n  ${say(v)}\n  ${wrong.join('\n  ') || 'nothing wrong'}`); console.log(show(w.sc, w)); }
    }
    const q = (k: 'off' | 'lens' | 'ms', p: number) => at(seen.map((x) => x.v[k]), p), lost = seen.filter((x) => x.v.lost > 0.5 + 0.02 * x.v.best).length;
    const z = seen.flatMap((x) => x.v.odds), spread = (l: number[]) => (l.length ? Math.sqrt(l.reduce((a, x) => a + x * x, 0) / l.length) : 0);
    const bad = seen.filter((x) => x.wrong.length), over: string[] = [];
    if (only === null) {
      if (process.env.TEST_TABLE) fs.appendFileSync(process.env.TEST_TABLE, `${JSON.stringify({ name, order: orderOf(name), cases: seen.length, bad: bad.length, off: [q('off', 0.5), q('off', 0.9), q('off', 1)], lens: [q('lens', 0.5), q('lens', 0.9)], odds: spread(z), ms: [q('ms', 0.5), q('ms', 1)] })}\n`);
      for (const k of ['off', 'lens'] as const) (lim[k] ?? []).slice(0, 2).forEach((m, i) => { const v = q(k, i ? 0.9 : 0.5); if (m !== undefined && v > m) over.push(`${i ? 'nine of ten cases' : 'half of the cases'} should be within ${m}% (${k === 'off' ? 'place' : 'lens'}), and are within ${v.toFixed(1)}%`); });
      // as large as expected is 1; of so many lenses it comes out larger by chance now and then, by about 1/√2n
      const most = 1.15 + 3 / Math.sqrt(2 * z.length), mean = z.reduce((a, x) => a + x, 0) / (z.length || 1);
      if (lim.odds !== false && z.length > 9) { if (spread(z) > most) over.push(`the lenses are off by ${spread(z).toFixed(2)} times what the slip of the hand explains (at most ${most.toFixed(2)})`); if (Math.abs(mean) > 0.1 + 3 / Math.sqrt(z.length)) over.push(`the lenses are ${mean > 0 ? 'longer' : 'shorter'} than they should be on the whole (${mean.toFixed(2)} of what the slip explains)`); }
      if (lim.lost !== undefined && lost > (lim.lost / 100) * seen.length) over.push(`the solver missed the best scene in ${lost} of ${seen.length} cases`);
    }
    assert.ok(seen.length > 0, 'no case was made');
    if (bad.length || over.length) assert.fail(`${name}: ${bad.length} of ${seen.length} cases are wrong${over.map((x) => `\n  ${x}`).join('')}${bad.slice(0, 5).map((x) => `\n  #${x.n} ${x.wrong.join('; ')}\n      ${say(x.v)}`).join('')}${bad[0] ? `\n  to look into one: npm test -- --case "${name}#${bad[0].n}"` : ''}`);
  }, lim.todo);
}

const f = (p?: readonly number[] | null) => (p ? p.map((x) => x.toFixed(2).padStart(6)).join(' ') : '       nowhere      ');
/** a scene beside the truth, corner by corner */
export function show(sc: PocScene, w: World): string {
  const at = new Map(sc.points.map((p) => [p.id, p.pos]));
  return [
    ...sc.shots.map((h) => { const t = w.cams.get(h.id); return `  ${h.id}: lens ${h.cam?.lens.toFixed(1) ?? '–'} (${t?.lens.toFixed(1)}), at ${f(h.cam?.pos)} (${f(t?.pos)}), tilt ${(((h.cam?.tilt ?? 0) * 180) / Math.PI).toFixed(1)} (${(((t?.tilt ?? 0) * 180) / Math.PI).toFixed(1)})`; }),
    ...sc.shapes.flatMap((s) => [`  ${s.name}${s.kind === 'plane' ? ` (${s.lie})` : ''}${s.on ? ` on ${s.on}` : ''}`, ...s.pts.map((p) => `    ${p.padEnd(11)} ${f(at.get(p))}   true ${f(w.at.get(p))}   ${sc.shots.map((h) => (h.marks[p] ? `${h.marks[p].map((x) => x.toFixed(3)).join(',')}${h.out?.[p] !== undefined ? ` out of view${h.out[p] ? ` along ${h.out[p]}` : ''}` : ''}` : '–')).join('  |  ')}`)]),
  ].join('\n');
}
