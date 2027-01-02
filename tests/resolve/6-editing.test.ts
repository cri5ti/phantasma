// Scenes as they come about: drawn one thing after the other, corners dragged about, things put somewhere by hand. Where it ends must not depend on how it got there.
import assert from 'node:assert/strict';
import { it } from '../each';
import { fitCuboid } from '../../src/core/resolve/cuboid';
import { lieOf } from '../../src/core/resolve/lie';
import { homeOf } from '../../src/core/resolve/moved';
import { livePins, pinCorner, roomOf, slide } from '../../src/core/resolve/pins';
import { moveShape } from '../../src/core/resolve/place';
import { posOf } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import { edgesOf, facesOf, type PocScene, type Pt, type V3 } from '../../src/core/resolve/types';
import { family } from './family';
import { compare } from './judge';
import { around, DESK, facing, office } from './places';
import { faults } from './sound';
import { apart, change, drag, type Session } from './steps';
import { box, camera, dice, length, photo, prune, room, world, type Dice, type World } from './world';

const small = (d: Dice): World => { const w = world(); room(w); box(w, 'desk', ...DESK, 0, { on: 'floor' }); box(w, 'chair', [d.in(0.7, 1.6), 1.7, 0], [0.5, 0.5, 0.9], d.in(15, 70), { on: 'floor' }); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); prune(w); return w; };
/** enough of it is seen to say where it all is */
const enough = (w: World) => Object.keys(w.sc.shots[0].marks).filter((p) => w.sc.shots[0].out?.[p] === undefined).length > 5;
const clear = (sc: PocScene) => { for (const h of sc.shots) if (!h.hold) delete h.cam; for (const p of sc.points) delete p.pos; };
const solved = (w: World) => { applySolved(w.sc, solveScene(w.sc)); return w; };

// ---- one after the other ------------------------------------------------------------------------------------------------------

/** draw it all again, a shape at a time, in this order: each with its marks on every picture that has them */
function redraw(w: World, order: string[]) {
  const all = structuredClone(w.sc), s: Session = { sc: w.sc };
  clear(s.sc); s.sc.shapes = []; s.sc.points = []; for (const h of s.sc.shots) { h.marks = {}; delete h.out; }
  for (const id of order) change(s, (sc) => {
    const x = all.shapes.find((q) => q.id === id)!;
    sc.shapes.push(structuredClone(x));
    for (const p of x.pts) { if (!sc.points.some((q) => q.id === p)) sc.points.push({ id: p }); for (const h of sc.shots) { const from = all.shots.find((q) => q.id === h.id)!; if (from.marks[p]) h.marks[p] = [...from.marks[p]]; if (from.out?.[p] !== undefined) (h.out ??= {})[p] = from.out[p]; } }
    // (what a corner out of view runs to may not be drawn yet, nor what a thing stands on)
    for (const h of sc.shots) for (const [p, to] of Object.entries(h.out ?? {})) h.out![p] = to && !h.marks[to] ? '' : to || (all.shots.find((q) => q.id === h.id)!.out![p] && h.marks[all.shots.find((q) => q.id === h.id)!.out![p]] ? all.shots.find((q) => q.id === h.id)!.out![p] : '');
    for (const q of sc.shapes) { const on = all.shapes.find((y) => y.id === q.id)!.on; if (on && on !== '@floor' && !sc.shapes.some((y) => y.id === on.split('#')[0])) delete q.on; else if (on) q.on = on; }
  });
  return w;
}
family('editing/drawn one by one, the room first', { solved: true, off: [2, 6, 25], lens: [3, 8] }, (d) => { const w = small(d); return enough(w) ? redraw(w, w.sc.shapes.map((s) => s.id)) : null; });
family('editing/drawn one by one, in any order', { solved: true, off: [2, 6], lens: [3, 8] }, (d) => { const w = small(d); return enough(w) ? redraw(w, d.shuffle(w.sc.shapes.map((s) => s.id))) : null; });
family('editing/an office drawn one by one', { cases: 16, solved: true, off: [2.5, 7], lens: [3, 8] }, (d) => { const w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); prune(w); return redraw(w, d.shuffle(w.sc.shapes.map((s) => s.id))); });
/** corners both pictures show */
const both = (sc: PocScene) => Object.keys(sc.shots[0].marks).filter((p) => sc.shots.every((h) => h.marks[p] && h.out?.[p] === undefined)).length;
family('editing/a second picture comes later', { cases: 16, solved: true, off: [2, 6], lens: [3, 8] }, (d) => {
  const w = small(d); photo(w, 'q', facing(d), { slip: 1, dice: d, beyond: 'said' }); prune(w);
  if (both(w.sc) < 5) return null;
  const q = w.sc.shots.pop()!, s: Session = { sc: w.sc };
  change(s, () => {});
  // (its corners are marked one shape after the other)
  change(s, (sc) => { sc.shots.push({ ...q, marks: {}, out: undefined }); });
  for (const x of s.sc.shapes) change(s, (sc) => { const h = sc.shots[1]; for (const p of x.pts) if (q.marks[p]) { h.marks[p] = q.marks[p]; if (q.out?.[p] !== undefined) (h.out ??= {})[p] = q.out[p] && !q.marks[q.out[p]] ? '' : q.out[p]; } });
  return w;
});

// ---- corners dragged ----------------------------------------------------------------------------------------------------------

family('editing/a corner dragged far away and back leaves the scene as it was', { solved: true, still: false, off: [2, 6], lens: [3, 8], check: (_, w) => { const f = (w as World & { far: number }).far; return f > 1 && `it came back ${f.toFixed(1)}% of the scene off`; } }, (d) => {
  const w = small(d);
  if (!enough(w)) return null;
  solved(w);
  const s: Session = { sc: w.sc }, was = structuredClone(w.sc), h = w.sc.shots[0], p = d.pick(Object.keys(h.marks).filter((q) => h.out?.[q] === undefined)), m: Pt = [...h.marks[p]], by: Pt = [d.in(-0.25, 0.25), d.in(-0.3, 0.3)];
  change(s, () => {});
  for (let k = 1; k <= 8; k++) drag(s, () => { h.marks[p] = [m[0] + (by[0] * k) / 8, m[1] + (by[1] * k) / 8]; });
  change(s, () => {});
  for (let k = 7; k >= 0; k--) drag(s, () => { h.marks[p] = [m[0] + (by[0] * k) / 8, m[1] + (by[1] * k) / 8]; });
  change(s, () => { h.marks[p] = m; });
  return Object.assign(w, { far: apart(was, w.sc, [], true) });
});
family('editing/a corner marked wrong, then put right', { solved: true, off: [2, 6], lens: [3, 8] }, (d) => {
  const w = small(d);
  if (!enough(w)) return null;
  const h = w.sc.shots[0], p = d.pick(Object.keys(h.marks).filter((q) => h.out?.[q] === undefined)), m: Pt = [...h.marks[p]], wrong: Pt = [m[0] + d.in(0.05, 0.12) * d.pick([-1, 1]), m[1] + d.in(0.05, 0.12) * d.pick([-1, 1])];
  h.marks[p] = wrong;
  const s: Session = { sc: w.sc };
  change(s, () => {});
  for (let k = 1; k <= 6; k++) drag(s, () => { h.marks[p] = [wrong[0] + ((m[0] - wrong[0]) * k) / 6, wrong[1] + ((m[1] - wrong[1]) * k) / 6]; });
  change(s, () => {});
  return w;
});
it('editing/while a corner is dragged the scene follows smoothly, without a jump', () => {
  let worst = 0, where = '';
  for (let n = 1; n <= 16; n++) {
    const d = dice(n), w = solved(small(d)), s: Session = { sc: w.sc }, h = w.sc.shots[0], p = d.pick(Object.keys(h.marks).filter((q) => h.out?.[q] === undefined)), m: Pt = [...h.marks[p]], a = d.in(0, 6.28);
    for (let k = 1; k <= 15; k++) { const was = structuredClone(w.sc); drag(s, () => { h.marks[p] = [m[0] + 0.002 * k * Math.cos(a), m[1] + 0.002 * k * Math.sin(a)]; }); const f = apart(was, w.sc); if (f > worst) { worst = f; where = `case ${n}, ${p}, step ${k}`; } }
  }
  assert.ok(worst < 5, `a corner moved by a five hundredth of the picture moves the scene by ${worst.toFixed(1)}% (${where})`);
});
family('editing/a thing taken away and drawn again', { solved: true, off: [2, 6], lens: [3, 8] }, (d) => {
  const w = solved(small(d)), s: Session = { sc: w.sc }, ids = w.sc.shapes.filter((x) => x.on).map((x) => x.id), id = d.pick(ids), x = w.sc.shapes.find((q) => q.id === id)!, own = (x?.pts ?? []).filter((p) => !w.sc.shapes.some((q) => q !== x && q.pts.includes(p))), h = w.sc.shots[0], marks = { ...h.marks }, out = { ...h.out };
  if (!x) return null;
  change(s, (sc) => { sc.shapes = sc.shapes.filter((q) => q.id !== id); sc.points = sc.points.filter((p) => !own.includes(p.id)); for (const p of own) { delete h.marks[p]; delete h.out?.[p]; } });
  change(s, (sc) => { sc.shapes.push(x); for (const p of own) { sc.points.push({ id: p }); if (marks[p]) h.marks[p] = marks[p]; if (out[p] !== undefined) h.out![p] = out[p]; } });
  return w;
});

// ---- what must make no difference ----------------------------------------------------------------------------------------------

/** the same scene written down otherwise comes out the same: how far off the true one each is */
const alike = (name: string, other: (w: World, d: Dice) => void, most = 0.3) => it(`editing/${name} makes no difference`, () => {
  for (let n = 1; n <= 12; n++) {
    const a = solved(small(dice(n))), b = small(dice(n)); other(b, dice(n + 100)); solved(b);
    const x = compare(a.sc, a), y = compare(b.sc, b);
    assert.deepEqual(faults(b.sc), [], `case ${n}`);
    assert.ok(Math.abs(x.off - y.off) < most && Math.abs(x.lens - y.lens) < most, `case ${n}: ${x.off.toFixed(2)}% off and the lens ${x.lens.toFixed(2)}%, or else ${y.off.toFixed(2)}% and ${y.lens.toFixed(2)}%`);
  }
});
alike('in which order things are in the list', (w, d) => { w.sc.shapes = d.shuffle(w.sc.shapes); w.sc.points = d.shuffle(w.sc.points); for (const h of w.sc.shots) h.marks = Object.fromEntries(d.shuffle(Object.entries(h.marks))); });
alike('from which corner a thing was drawn, and which way around', (w, d) => {
  for (const s of w.sc.shapes) {
    const k = d.int(0, 3), back = d.yes(), go = (l: string[]) => { const r = [0, 1, 2, 3].map((i) => l[(i + k) % 4]); return back ? [r[0], r[3], r[2], r[1]] : r; };
    s.pts = s.kind === 'plane' ? go(s.pts) : [...go(s.pts.slice(0, 4)), ...go(s.pts.slice(4))];
  }
});
alike('how large the picture file is', (w) => { for (const h of w.sc.shots) { h.w *= 2; h.h *= 2; } });
it('editing/a picture turned left for right gives the scene turned left for right', () => {
  for (let n = 1; n <= 12; n++) {
    const a = solved(small(dice(n))), b = small(dice(n));
    for (const h of b.sc.shots) for (const [p, m] of Object.entries(h.marks)) h.marks[p] = [1 - m[0], m[1]];
    solved(b);
    const A = posOf(a.sc), B = posOf(b.sc), side = (P: Map<string, V3>, p: string, q: string) => Math.hypot(...P.get(p)!.map((v, k) => v - P.get(q)![k])), all = a.sc.shapes.flatMap((s) => edgesOf(s).map(([i, j]) => [s.pts[i], s.pts[j]] as const)), size = Math.max(...all.map(([p, q]) => side(A, p, q))), k = Math.max(...all.map(([p, q]) => side(B, p, q))) / size;
    for (const [p, q] of all) assert.ok(Math.abs(side(B, p, q) / k - side(A, p, q)) < 0.004 * size, `case ${n}: ${p}–${q} is ${side(A, p, q).toFixed(3)}, and ${(side(B, p, q) / k).toFixed(3)} the other way around`);
    assert.ok(Math.abs(a.sc.shots[0].cam!.lens / b.sc.shots[0].cam!.lens - 1) < 0.004);
  }
});

// ---- drawn, and read off the picture -------------------------------------------------------------------------------------------

it('editing/a plane that is drawn is read as lying or standing, as it is', () => {
  let n = 0; const wrong: string[] = [];
  for (let i = 1; i <= 40; i++) {
    const d = dice(i), w = world(); office(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'mark' });
    const h = w.sc.shots[0]; h.cam = { ...w.cams.get('p')! };
    for (const s of w.sc.shapes) for (const f of s.id === 'laptop' ? [] : facesOf(s)) { const at = f.pts.map((p) => h.marks[p] ?? null); if (at.some((m) => !m || m[0] < 0 || m[0] > 1 || m[1] < 0 || m[1] > 1)) continue; n++; const is = Math.abs(w.at.get(f.pts[0])![2] - w.at.get(f.pts[2])![2]) < 1e-9 ? 'level' : 'upright', got = lieOf(h, at); if (got !== is) wrong.push(`#${i} ${f.ref} is ${is}`); }
  }
  assert.ok(n > 100 && wrong.length <= 0.03 * n, `${wrong.length} of ${n} are read wrong: ${wrong.slice(0, 8).join(', ')}`);
});
for (const known of [true, false]) it(`editing/a cuboid drawn from any of its faces is that cuboid${known ? '' : ', also as the first thing on a picture'}`, () => {
  let n = 0; const wrong: string[] = [];
  for (let i = 1; i <= (known ? 30 : 12); i++) {
    const d = dice(i), w = world(); if (known) office(w); else box(w, 'desk', [0, 0, 0], [d.in(0.6, 1.8), d.in(0.5, 0.9), d.in(0.4, 1)]);
    if (known) photo(w, 'p', facing(d), { slip: 1, dice: d }); else around(w, d, { slip: 1, up: [12, 38], lens: d.in(24, 45), roll: 0 });
    const h = w.sc.shots[0]; if (known) { h.cam = { ...w.cams.get('p')! }; for (const p of w.sc.points) p.pos = w.at.get(p.id); }
    for (const s of w.sc.shapes) {
      if (s.kind !== 'cube' || (known && s.id === 'laptop')) continue; // (3 cm high: a pixel)
      for (const f of facesOf(s)) {
        const on = f.pts.map((p) => h.marks[p] ?? null);
        if (on.some((m) => !m)) continue;
        for (const from of [0, 1, 2, 3]) {
          // the edge that leaves the face at this corner
          const p = s.pts.indexOf(f.pts[from]), far = edgesOf(s).flatMap(([a, b]) => (a === p ? [b] : b === p ? [a] : [])).find((q) => !f.pts.includes(s.pts[q]))!, end = h.marks[s.pts[far]];
          if (!end) continue;
          n++;
          const fit = fitCuboid(known ? { ...w.sc, shapes: w.sc.shapes.filter((x) => x !== s) } : { ...w.sc, shapes: [] }, h, on, from, end), all = [...f.pts, ...f.pts.map((q) => { const a = s.pts.indexOf(q); return s.pts[edgesOf(s).flatMap(([x, y]) => (x === a ? [y] : y === a ? [x] : [])).find((y) => !f.pts.includes(s.pts[y]))!]; })];
          const top = fit && fit.order.slice(0, 4).map((k) => w.at.get(all[k])![2]), under = fit && fit.order.slice(4).map((k) => w.at.get(all[k])![2]);
          if (!top || !under || Math.min(...top) <= Math.max(...under)) wrong.push(`#${i} ${f.ref} from ${from}${fit ? '' : ' (none)'}`);
          break;
        }
      }
    }
  }
  assert.ok(n > (known ? 60 : 25) && wrong.length <= (known ? 0.03 : 0.12) * n, `${wrong.length} of ${n} are read wrong: ${wrong.slice(0, 8).join(', ')}`);
});

// ---- put somewhere by hand -----------------------------------------------------------------------------------------------------

it('editing/a thing moved by hand stays there, and nothing else goes along', () => {
  for (let n = 1; n <= 8; n++) {
    const w = solved(small(dice(n))), s: Session = { sc: w.sc }, was = structuredClone(w.sc), by: V3 = [0.4, -0.3, 0];
    if (!w.sc.shapes.some((x) => x.id === 'chair')) continue;
    moveShape(w.sc, 'chair', by);
    for (let k = 0; k < 3; k++) change(s, () => {});
    const A = posOf(was), B = posOf(w.sc), off = (id: string, t: V3) => Math.max(...w.sc.shapes.find((x) => x.id === id)!.pts.map((p) => Math.hypot(...B.get(p)!.map((v, i) => v - A.get(p)![i] - t[i]))));
    assert.ok(off('chair', by) < 0.02, `case ${n}: the chair is ${off('chair', by).toFixed(3)} m from where it was put`); for (const id of ['floor', 'desk']) assert.ok(off(id, [0, 0, 0]) < 0.02, `case ${n}: ${id} went along by ${off(id, [0, 0, 0]).toFixed(3)} m`);
    moveShape(w.sc, 'chair', [0, 0, 0]);
    assert.ok(apart(was, homeOf(w.sc)) < 0.5, 'and back');
  }
});
it('editing/a thing that floats slides along the line of sight, and stays where it was slid to', () => {
  for (let n = 1; n <= 8; n++) for (const k of [0.8, 1.25]) {
    const d = dice(n), w = world(); room(w); box(w, 'desk', ...DESK, 0, { on: 'floor' }); box(w, 'lamp', [1.8, 2.2, 1.5], [0.4, 0.4, 0.3]); photo(w, 'p', facing(d, 20), { slip: 1, dice: d, beyond: 'said' }); prune(w); solved(w);
    if (!w.sc.shapes.some((x) => x.id === 'lamp')) continue;
    assert.equal(roomOf(w.sc, 'lamp'), 'free'); assert.equal(roomOf(w.sc, 'desk'), 'free');
    const eye = w.sc.shots[0].cam!.pos, far = (sc: PocScene) => Math.hypot(...posOf(sc).get('lamp.0')!.map((v, i) => v - sc.shots[0].cam!.pos[i])), was = structuredClone(w.sc), a = Math.hypot(...posOf(was).get('lamp.0')!.map((v, i) => v - eye[i])), s: Session = { sc: w.sc };
    slide(w.sc, 'lamp', 'p', k); assert.equal(livePins(w.sc).length, 1);
    change(s, () => {});
    assert.ok(Math.abs(far(w.sc) / a / k - 1) < 0.01, `case ${n}: put at ${k} times as far, it is at ${(far(w.sc) / a).toFixed(3)}`);
    assert.ok(apart(was, w.sc, ['lamp']) < 0.6, `case ${n}: the rest moved by ${apart(was, w.sc, ['lamp']).toFixed(1)}%`);
    assert.deepEqual(faults(w.sc), [], `case ${n}`);
  }
});
it('editing/a corner put at another distance is there', () => {
  // (a wall seen straight on: its picture is the same for many, so the statement is what decides)
  const w = world(); box(w, 'a', [0, 0, 0], [1.2, 0.8, 0.7]); photo(w, 'p', camera([-0.8, -2.8, 1.7], [0.6, 0.4, 0.3], 30)); solved(w);
  const far = (p: string) => Math.hypot(...posOf(w.sc).get(p)!.map((v, i) => v - w.sc.shots[0].cam!.pos[i])), k = (far('a.2') / far('a.0')) * 1.03;
  pinCorner(w.sc, 'a.2', 'a.0', 'p', k); change({ sc: w.sc }, () => {});
  assert.ok(Math.abs(far('a.2') / far('a.0') / k - 1) < 0.003, `it is ${(far('a.2') / far('a.0')).toFixed(3)} times as far, put at ${k.toFixed(3)}`); assert.deepEqual(faults(w.sc), []);
});
it('editing/a length that is set grows the scene, and nothing else about it changes', () => {
  for (let n = 1; n <= 8; n++) {
    const w = solved(small(dice(n))), was = compare(w.sc, w), s: Session = { sc: w.sc };
    change(s, () => length(w, 'desk.0', 'desk.1', 2.5));
    const P = posOf(w.sc), l = Math.hypot(...P.get('desk.0')!.map((v, i) => v - P.get('desk.1')![i])), now = compare({ ...w.sc, measures: [] }, w);
    assert.ok(Math.abs(l / 4.5 - 1) < 0.002, `the side set to 4.5 m is ${l.toFixed(3)}`); assert.ok(Math.abs(now.off - was.off) < 0.3 && Math.abs(now.lens - was.lens) < 0.3, `case ${n}: ${was.off.toFixed(2)} → ${now.off.toFixed(2)}% off`); assert.deepEqual(faults(w.sc), []);
  }
});
it('editing/a scene solved again and again stays where it is', () => {
  for (let n = 1; n <= 8; n++) { const w = solved(small(dice(n))), was = structuredClone(w.sc), s: Session = { sc: w.sc }; for (let k = 0; k < 6; k++) change(s, () => {}); applySolved(w.sc, solveScene(w.sc, 'full')); assert.ok(apart(was, w.sc) < 0.5, `case ${n}: moved by ${apart(was, w.sc).toFixed(2)}%`); }
});
