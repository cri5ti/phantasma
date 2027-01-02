// What can be said of things besides where their corners are: each makes the scene what it says, and none bends it when it is true.
import assert from 'node:assert/strict';
import { missedBy, posOf } from '../../src/core/resolve/report';
import { applySolved, solveScene } from '../../src/core/resolve/solve';
import type { Rule } from '../../src/core/resolve/types';
import { family } from './family';
import { facing, office } from './places';
import { box, camera, length, photo, rect, room, wallAlong, world, type Dice, type World } from './world';
import { it } from '../each';

const base = (d: Dice, more?: (w: World) => void) => { const w = world(); room(w); box(w, 'desk', [1.2, 2.8, 0], [1.8, 0.8, 0.74], 0, { on: 'floor' }); more?.(w); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); return w; };
const say = (w: World, r: Omit<Rule, 'id'>) => { (w.sc.rules ??= []).push({ ...r, id: `r${w.sc.rules.length}` } as Rule); };
const apart = (w: World, a: string, b: string) => { const P = posOf(w.sc), p = P.get(a), q = P.get(b); return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : NaN; };

family('said/a window lies in the wall', { off: [2, 6], lens: [3, 9] }, (d) => base(d, (w) => { rect(w, 'window', 'upright', [4, 2.9, 1], [0, -1, 0], [0, 0, 1], { on: 'right' }); rect(w, 'poster', 'upright', [1.4, 3.6, 1.2], [0.8, 0, 0], [0, 0, 0.6], { on: 'back' }); }));
family('said/things stand on the floor, which is not marked', { off: [2, 7], lens: [4, 12] }, (d) => { const w = world(); box(w, 'desk', [1.2, 2.8, 0], [1.8, 0.8, 0.74], 0, { on: '@floor' }); box(w, 'stool', [1.6, 1.8, 0], [0.4, 0.4, 0.5], d.in(10, 70), { on: '@floor' }); rect(w, 'back', 'upright', [0.8, 3.6, 0], [2.4, 0, 0], [0, 0, 1.7], { on: '@floor' }); photo(w, 'p', camera([d.in(0.5, 3), d.in(-0.8, 0.2), d.in(1.3, 1.8)], [2, 3.2, 0.6], d.in(20, 28)), { slip: 1, dice: d }); return w; });
family('said/a stack of books on a desk on a floor', { cases: 20, off: [4.5, 10], lens: [3, 9] }, (d) => base(d, (w) => { box(w, 'one', [1.5, 2.95, 0.74], [0.3, 0.22, 0.05], 0, { on: 'desk#0' }); box(w, 'two', [1.52, 2.96, 0.79], [0.26, 0.2, 0.06], d.in(4, 15), { on: 'one#0' }); box(w, 'three', [1.55, 2.97, 0.85], [0.2, 0.17, 0.04], 0, { on: 'two#0' }); }));
family('said/the desk touches the back wall', { off: [2, 6], lens: [3, 9], check: (sc) => { const m = missedBy(sc, sc.rules![0]); return m && m.m > 0.01 && `the desk is ${(100 * m.m).toFixed(1)} cm off the wall`; } }, (d) => { const w = world(); room(w); box(w, 'desk', [1.2, 2.8, 0.7], [1.8, 0.8, 0.05]); photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said' }); say(w, { kind: 'flat', a: 'back', b: ['desk.2', 'desk.3'] }); return w; });
family('said/two turned shelves run alike, a third is square to them', { off: [3.5, 12], lens: [3, 10], check: (sc) => { const m = sc.rules!.map((r) => missedBy(sc, r)!.deg); return Math.max(...m) > 0.5 && `off by ${Math.max(...m).toFixed(1)}°`; } }, (d) => { const t = d.in(15, 60), w = base(d, (x) => { rect(x, 'a', 'upright', [1.3, 2.9, 0.9], wallAlong(t, 0.5), [0, 0, 0.3], { turned: true }); rect(x, 'b', 'upright', [2.2, 2.9, 0.9], wallAlong(t, 0.5), [0, 0, 0.3], { turned: true }); rect(x, 'c', 'upright', [1.7, 3.3, 1.3], wallAlong(t - 90, 0.4), [0, 0, 0.3], { turned: true }); }); say(w, { kind: 'along', a: ['a.0', 'a.1'], b: ['b.0', 'b.1'] }); say(w, { kind: 'square', a: ['a.0', 'a.1'], b: ['c.0', 'c.1'] }); return w; });
family('said/two things apart, each with a length of its own', { off: [4, 10], lens: [5, 14] }, (d) => { const w = world(); box(w, 'near', [0, 0, 0], [0.5, 0.5, 0.5]); box(w, 'far', [0.8, 1.6, 0.4], [0.7, 0.4, 0.6]); photo(w, 'p', camera([d.in(-1, 1.6), d.in(-2.6, -2), d.in(1, 1.7)], [0.6, 0.8, 0.4], d.in(24, 32)), { slip: 1, dice: d }); length(w, 'near.0', 'near.1'); length(w, 'far.0', 'far.1'); return w; });
family('said/the lens is known', { off: [2, 6], lens: [0.01, 0.01] }, (d) => { const w = base(d); w.sc.shots[0].hold = 'lens'; w.sc.shots[0].cam = { ...w.cams.get('p')!, pos: [0, 0, 0], pan: 0, tilt: 0, roll: 0 }; return w; });
family('said/the camera is held where it was', { off: [2, 6], lens: [0.01, 0.01], check: (sc, w) => { const a = sc.shots[0].cam!, b = w.cams.get('p')!; return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]) + Math.abs(a.pan - b.pan) > 1e-9 && 'the camera moved'; } }, (d) => { const w = base(d); w.sc.shots[0].hold = 'camera'; w.sc.shots[0].cam = { ...w.cams.get('p')! }; return w; });
family('said/a wrong mark that is set aside does nothing', { off: [2, 6], lens: [3, 14] }, (d) => { const w = base(d), h = w.sc.shots[0], p = ['desk.0', 'desk.1', 'desk.3'].find((x) => h.marks[x] && h.out?.[x] === undefined)!; if (!p) return null; h.marks[p] = [h.marks[p][0] + 0.2, h.marks[p][1] - 0.15]; h.loose = [p]; return w; });
family('said/a picture that is left out does nothing', { off: [2, 6], lens: [3, 9] }, (d) => { const w = base(d), h = photo(w, 'q', facing(d), { beyond: 'mark' }); for (const p of Object.keys(h.marks)) h.marks[p] = [d.next(), d.next()]; h.off = true; w.cams.delete('q'); return w; });

it('said/a door turned on its hinge keeps the angle it is seen at', () => {
  for (const deg of [20, 45, 70]) {
    const w = world(); office(w); rect(w, 'door', 'upright', [0.4, 2.4, 0], wallAlong(deg, 0.8), [0, 0, 2], { turned: true, on: '@floor' }); photo(w, 'p', camera([2.4, -0.6, 1.5], [1.6, 3, 0.9], 20), { beyond: 'said' });
    applySolved(w.sc, solveScene(w.sc));
    const P = posOf(w.sc), a = P.get('door.0')!, b = P.get('door.1')!, r = P.get('floor.3')!, s = P.get('floor.2')!, turn = ((Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(s[1] - r[1], s[0] - r[0])) * 180) / Math.PI;
    assert.ok(Math.abs(turn - deg) < 1.5, `turned ${turn.toFixed(1)}°, truly ${deg}°`);
  }
});
it('said/lengths of one shape scale all that is tied to it, and only once', () => {
  const w = world(); office(w); photo(w, 'p', camera([1.4, -0.6, 1.5], [2.1, 3.4, 0.9], 22), { beyond: 'said' }); photo(w, 'q', camera([2.8, -0.4, 1.6], [1.8, 3.4, 0.9], 24), { beyond: 'said' });
  length(w, 'desk.0', 'desk.1'); applySolved(w.sc, solveScene(w.sc));
  for (const [a, b, l] of [['desk.0', 'desk.1', 1.8], ['desk.1', 'desk.2', 0.8], ['cabinet.0', 'cabinet.3', 1], ['window.0', 'window.3', 1.1], ['laptop.0', 'laptop.1', 0.34], ['desk.0', 'cabinet.0', Math.hypot(2.1, 1.1, 0.16)]] as const) assert.ok(Math.abs(apart(w, a, b) / l - 1) < 0.01, `${a}–${b} is ${apart(w, a, b).toFixed(3)} m, truly ${l.toFixed(3)}`);
  w.sc.measures[0].len = 3.6; applySolved(w.sc, solveScene(w.sc));
  assert.ok(Math.abs(apart(w, 'cabinet.0', 'cabinet.3') / 2 - 1) < 0.01, 'the length set to twice as much: everything is twice as large');
});
