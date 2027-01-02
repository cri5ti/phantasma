// What people do wrong, and pictures that do not agree: the solver must not lose the rest over it, must say what is wrong, and must never fall over.
import assert from 'node:assert/strict';
import { it } from '../each';
import { hints, report } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { edgesOf, facesOf, readPoc, type PocScene, type Pt } from '../../src/core/resolve/types';
import { family } from './family';
import { compare } from './judge';
import { DESK, facing, looking, office } from './places';
import { faults } from './sound';
import { apart, change } from './steps';
import { box, camera, dice, length, photo, prune, rect, room, world, type Dice, type World } from './world';

const furnished = (d: Dice, o: { beyond?: 'said' | 'cut' | 'mark'; slip?: number } = {}): World => { const w = world(); room(w, { walls: ['back', 'left', 'right'] }); box(w, 'desk', ...DESK, 0, { on: 'floor' }); box(w, 'cabinet', [3.3, 1.6, 0], [0.6, 1, 0.9], 0, { on: 'floor' }); rect(w, 'poster', 'upright', [1, 3.6, 1.2], [1.4, 0, 0], [0, 0, 0.9], { on: 'back' }); photo(w, 'p', facing(d, d.in(18, 24)), { slip: o.slip ?? 1, dice: d, beyond: o.beyond ?? 'said' }); prune(w); return w; };
const solved = (w: World) => { applySolved(w.sc, solveScene(w.sc)); return w; };
const real = (w: World) => { const h = w.sc.shots[0]; return Object.keys(h.marks).filter((p) => h.out?.[p] === undefined); };
/** how often something is so, of the cases that were made: said when it is less than `least` (a share) */
function often(name: string, count: number, least: number, make: (d: Dice, n: number) => string | null | undefined | false) {
  it(name, () => {
    let n = 0; const not: string[] = [];
    for (let i = 1; i <= count; i++) { const r = make(dice(i), i); if (r === null) continue; n++; if (r) not.push(`#${i} ${r}`); }
    assert.ok(n >= count / 2, `only ${n} cases were made`);
    assert.ok(not.length <= (1 - least) * n + 1e-6, `${not.length} of ${n} are not so (at most ${Math.round((1 - least) * n)}):\n${not.slice(0, 6).map((x) => `  ${x}`).join('\n')}`);
  });
}

// ---- one thing wrong ------------------------------------------------------------------------------------------------------------

/** one corner of the desk, the cabinet or the poster is marked far off */
const slipped = (d: Dice): { w: World; p: string } | null => { const w = furnished(d), l = real(w).filter((p) => /^(desk|cabinet|poster)/.test(p)); if (l.length < 9) return null; const p = d.pick(l), h = w.sc.shots[0], a = d.in(0, 6.28), r = d.in(0.04, 0.1); h.marks[p] = [h.marks[p][0] + r * Math.cos(a), h.marks[p][1] + r * Math.sin(a) * (h.w / h.h)]; return { w, p }; };
often('trouble/one corner marked far off: the rest stays where it is', 20, 0.85, (d) => {
  const x = slipped(d);
  if (!x) return null;
  const s = x.p.split('.')[0]; solved(x.w);
  const c = compare({ ...x.w.sc, shapes: x.w.sc.shapes.filter((q) => q.id !== s) }, x.w);
  return (c.off > 15 || c.lens > 20) && `${x.p}: the rest is ${c.off.toFixed(0)}% off, the lens ${c.lens.toFixed(0)}%`;
});
often('trouble/one corner marked far off: it is said which one', 16, 0.75, (d) => { const x = slipped(d); if (!x) return null; solved(x.w); const l = hints(x.w.sc); return !l.some((h) => h.id === `mark:p:${x.p}`) && `${x.p}: ${l.map((h) => h.id).join(', ') || 'nothing is said'}`; });
often('trouble/a thing that is turned but was not said to be: that is said', 16, 0.8, (d) => {
  const w = world(); room(w, { walls: ['back', 'left', 'right'] }); box(w, 'desk', [1.3, 2.3, 0], [1.4, 0.7, 0.74], d.in(12, 40), { on: 'floor' }); photo(w, 'p', facing(d, 20), { slip: 1, dice: d, beyond: 'said' }); prune(w);
  const s = w.sc.shapes.find((x) => x.id === 'desk'); if (!s || s.kind !== 'cube' || s.pts.filter((p) => real(w).includes(p)).length < 6) return null;
  delete s.turned; solved(w);
  const l = hints(w.sc); return !l.some((h) => h.id === 'turn:desk') && `${l.map((h) => h.id).join(', ') || 'nothing is said'}`;
});
often('trouble/walls the picture cuts off, marked as if they ended there: that is said', 10, 0.8, (d) => { const w = furnished(d, { beyond: 'cut' }); if (!w.cut.size) return null; solved(w); if (report(w.sc).worst < 0.5) return null; const l = hints(w.sc); return !l.some((h) => h.id.startsWith('cut')) && `${l.map((h) => h.id).join(', ') || 'nothing is said'}`; });
often('trouble/a length set wrong beside two that are right bends nothing else, and is named', 10, 0.8, (d) => {
  const w = solved(furnished(d)), was = compare(w.sc, w), s = w.sc.shapes.find((x) => x.id === 'cabinet'); if (!s) return null;
  if (!w.sc.shapes.some((x) => x.id === 'poster') || !w.sc.shapes.some((x) => x.id === 'desk')) return null;
  length(w, 'desk.0', 'desk.1'); length(w, 'poster.0', 'poster.1'); length(w, 'cabinet.0', 'cabinet.1', 1.5); change({ sc: w.sc }, () => {});
  if (!hints(w.sc).some((h) => h.id === `len:${w.sc.measures[2].id}`)) return `it is not said: ${hints(w.sc).map((h) => h.id).join(', ') || 'nothing is'}`;
  const now = compare({ ...w.sc, measures: [], shapes: w.sc.shapes.filter((x) => x.id !== 'cabinet' && x.id !== 'desk') }, w), bad = faults(w.sc, { lengths: false, still: false });
  return (bad.length > 0 || now.lens > was.lens + 60) && `${bad.join('; ')} the lens is ${now.lens.toFixed(0)}% off`;
});
often('trouble/corners put by hand that contradict each other leave a scene, and that is said', 8, 0.85, (d) => {
  const w = solved(furnished(d)); w.sc.pins = [{ p: 'desk.2', q: 'desk.0', shot: 'p', k: 1.6, corner: true }, { p: 'desk.0', q: 'desk.2', shot: 'p', k: 1.4, corner: true }];
  if (!w.sc.shapes.some((s) => s.id === 'desk')) return null;
  change({ sc: w.sc }, () => {}); const bad = faults(w.sc, { still: false }), l = hints(w.sc);
  return (bad.length > 0 || !l.some((h) => h.id.startsWith('pin'))) && `${bad.join('; ')} ${l.map((h) => h.id).join(', ') || 'nothing is said'}`;
});
it('trouble/nothing is said of a scene in which nothing is wrong', () => { for (let n = 1; n <= 10; n++) { const w = solved(furnished(dice(n))); assert.deepEqual(hints(w.sc).map((h) => h.id), [], `case ${n}`); } });

// ---- too little to go by --------------------------------------------------------------------------------------------------------

family('trouble/a thing whose feet are out of view does not disturb the rest', { off: [2, 6], lens: [3, 8], check: (sc) => !sc.shapes.some((s) => s.id === 'chair') && 'the chair is gone' }, (d) => {
  const w = furnished(d), h = w.sc.shots[0]; box(w, 'chair', [d.in(0.8, 1.8), 1.2, 0], [0.5, 0.5, 0.9], d.in(10, 80), { on: 'floor' });
  const other = world(); other.at = w.at; other.sc.shapes = w.sc.shapes; photo(other, 'p', w.cams.get('p')!, { slip: 1, dice: d, beyond: 'said', only: ['chair'] });
  const g = other.sc.shots[0], top = ['chair.0', 'chair.1', 'chair.2', 'chair.3'].filter((p) => g.marks[p] && g.out?.[p] === undefined), feet = ['chair.4', 'chair.5', 'chair.6', 'chair.7'];
  if (top.length < 4 || feet.some((p) => g.marks[p] && g.out?.[p] === undefined)) return null;
  Object.assign(h.marks, g.marks); h.out = { ...h.out, ...g.out }; for (const [k, v] of other.cut) w.cut.set(k, v);
  w.keep = ['chair'];
  // (how far away the chair is, nothing says: it is not held against the truth, but it has to be there)
  for (const p of [...top, ...feet]) w.at.delete(p);
  return w;
});
it('trouble/two pictures that share nothing: one is left out, and the other is right', () => {
  for (let n = 1; n <= 8; n++) {
    const d = dice(n), w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); photo(w, 'q', looking(d), { slip: 1, dice: d, beyond: 'said' }); prune(w); solved(w);
    const on = w.sc.shots.filter((h) => h.cam); assert.ok(on.length >= 1, `case ${n}: no picture has a camera`);
    if (on.length === 2) { assert.ok(report(w.sc).worst < 1.5, `case ${n}: both are placed, and do not fit`); continue; }
    const one = structuredClone(w.sc); one.shots = one.shots.filter((h) => h.cam); one.shapes = one.shapes.filter((s) => s.pts.every((p) => one.points.some((q) => q.id === p && q.pos)));
    const c = compare(one, w); assert.ok(c.lens < 12 && c.gap < 0.6, `case ${n}: the lens is ${c.lens.toFixed(0)}% off, a mark ${c.gap.toFixed(1)}%`); assert.ok(report(w.sc).shots.get(w.sc.shots.find((h) => !h.cam)!.id)!.missing, 'and it is said that it is missing');
  }
});
it('trouble/a picture of another place does not pull the first one down', () => {
  for (let n = 1; n <= 8; n++) {
    const d = dice(n), w = furnished(d), alone = solved(structuredClone(w)), h = structuredClone(w.sc.shots[0]); h.id = 'q'; delete h.cam; for (const p of Object.keys(h.marks)) h.marks[p] = [d.in(0.05, 0.95), d.in(0.05, 0.95)]; delete h.out;
    w.sc.shots.push(h); solved(w);
    assert.ok(faults(w.sc, { still: false }).filter((x) => !/^q|of q$/.test(x)).length === 0, `case ${n}: ${faults(w.sc, { still: false }).join('; ')}`);
    assert.ok(report(w.sc).worst > 1.5 || !w.sc.shots[1].cam, 'it is not said that they do not fit'); if (!w.sc.shots[1].cam) { assert.match(report(w.sc).shots.get('q')!.missing!, /do not fit/); assert.ok(apart(alone.sc, w.sc, [], true) < 1, `case ${n}: the scene is ${apart(alone.sc, w.sc, [], true).toFixed(1)}% from the one without it`); } assert.ok(alone.sc.shots[0].cam);
    // left out, all is as it was
    h.off = true; change({ sc: w.sc }, () => {}); assert.ok(apart(alone.sc, w.sc, [], true) < 1, `case ${n}: with it left out the scene is ${apart(alone.sc, w.sc, [], true).toFixed(1)}% from the one without it`);
  }
});

// ---- nonsense ------------------------------------------------------------------------------------------------------------------

/** a scene that makes no sense, but is one */
function nonsense(d: Dice): PocScene {
  const w = world(); if (d.yes(0.3)) office(w); else { room(w); box(w, 'desk', ...DESK, 0, { on: 'floor' }); if (d.yes()) box(w, 'chair', [1, 1.6, 0], [0.5, 0.5, 0.9], 30); }
  for (let k = d.int(0, 2); k >= 0; k--) photo(w, `s${k}`, d.yes(0.6) ? facing(d) : camera([d.in(-3, 5), d.in(-3, 5), d.in(-1, 4)], [d.in(-2, 5), d.in(-1, 5), d.in(0, 2)], d.in(8, 200)), { slip: d.pick([0, 1, 10, 100]), dice: d, beyond: d.pick(['mark', 'leave', 'said', 'cut']) });
  const sc = w.sc, ids = sc.points.map((p) => p.id), any = () => d.pick(ids), id = (n: number) => `n${n}`;
  const faces = () => d.pick(sc.shapes.flatMap((s) => facesOf(s).map((f) => f.ref))), edge = (): [string, string] => { const s = d.pick(sc.shapes), [i, j] = d.pick(edgesOf(s)); return [s.pts[i], s.pts[j]]; };
  for (let k = d.int(0, 6); k > 0; k--) d.pick([
    () => { const h = d.pick(sc.shots); h.marks[any()] = [d.in(-1, 2), d.in(-1, 2)]; },
    () => { const h = d.pick(sc.shots), l = Object.keys(h.marks); if (l.length > 1) h.marks[d.pick(l)] = [...h.marks[d.pick(l)]] as Pt; },
    () => { const h = d.pick(sc.shots); (h.out ??= {})[any()] = d.pick(['', any()]); },
    () => { const h = d.pick(sc.shots); h.loose = [any(), any(), any()]; },
    () => { sc.measures.push({ id: id(k), a: any(), b: any(), len: d.pick([0.001, 1, 5000]) }); },
    () => { (sc.rules ??= []).push({ id: id(k), kind: 'flat', a: faces(), b: d.pick([faces(), [any(), any()]]) }); },
    () => { (sc.rules ??= []).push({ id: id(k), kind: d.pick(['square', 'along'] as const), a: edge(), b: edge() }); },
    () => { (sc.pins ??= []).push({ p: any(), q: any(), shot: d.pick(sc.shots).id, k: d.pick([0.01, 1, 50]), ...(d.yes() ? { corner: true as const } : {}) }); },
    () => { d.pick(sc.shapes).on = d.pick([faces(), '@floor', 'nowhere', 'nowhere#3']); },
    () => { const s = d.pick(sc.shapes); if (s.kind === 'plane') { s.lie = d.pick(['level', 'upright', 'any'] as const); s.skew = d.yes(); } },
    () => { const s = d.pick(sc.shapes); s.pts = d.shuffle(s.pts); },
    () => { const h = d.pick(sc.shots); h.hold = d.pick(['camera', 'lens'] as const); if (d.yes()) h.cam = camera([d.in(-3, 5), d.in(-3, 5), 1], [1, 1, 1], d.in(10, 80)); },
    () => { d.pick(sc.shots).off = true; },
    () => { d.pick(sc.shapes).moved = [d.in(-1, 1), 0, d.in(-1, 1)]; },
    () => { sc.points.push({ id: id(k), on: faces() }); d.pick(sc.shots).marks[id(k)] = [d.next(), d.next()]; },
  ])();
  return sc;
}
const finite = (v: unknown): boolean => (typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) ? v.every(finite) : v && typeof v === 'object' ? Object.values(v).every(finite) : true);
for (const part of [1, 2, 3, 4]) it(`trouble/nonsense never makes it fall over, come to nowhere or go on forever (${part})`, () => {
  const count = 12 * (Number(process.env.TEST_CASES ?? 1) || 1);
  for (let n = 1; n <= count; n++) {
    const d = dice(1000 * part + n), sc = nonsense(d), t = process.cpuUsage(), where = `case ${1000 * part + n}`;
    let r: ReturnType<typeof solveScene>;
    try { r = solveScene(sc); applySolved(sc, r); applySolved(sc, solveScene(sc, 'quick')); report(sc); } catch (e) { throw new Error(`${where}: ${(e as Error).stack}`); }
    const ms = process.cpuUsage(t).user / 1000; // (of the processor: the clock also counts what else the computer is doing)
    assert.ok(finite(sc.points.map((p) => p.pos ?? 0)) && finite(sc.shots.map((h) => h.cam ?? 0)), `${where}: something is not a number`);
    assert.ok(ms < 15000, `${where} took ${(ms / 1000).toFixed(1)} s`);
    if (n % 8 === 0) { try { hints(sc); } catch (e) { throw new Error(`${where}, hints: ${(e as Error).stack}`); } }
  }
});
it('trouble/whatever a project file holds instead of scenes, it opens and solves', () => {
  for (const v of [null, 3, 'x', [], {}, { scenes: 5 }, { scenes: [null, 1, {}] }, { scenes: [{ id: 'a', shots: [{ id: 's' }], shapes: [{ kind: 'cube' }, { kind: 'plane', pts: ['x'] }, { kind: 'ball' }], points: [{}, { id: 'x', pos: ['a'] }], measures: [{}], pins: [{}], rules: [{ kind: 'flat' }] }] }]) {
    const doc = readPoc(v); assert.ok(Array.isArray(doc.scenes));
    for (const sc of doc.scenes) { applySolved(sc, solveScene(sc)); report(sc); hints(sc); }
  }
});

