// Rooms: walls and floors that share corners and run out of the picture, and what stands in them. One picture.
import { family } from './family';
import { DESK, facing, office } from './places';
import { box, camera, length, photo, rect, room, wallAlong, world, type Dice, type Taking, type World } from './world';

const shot = (w: World, d: Dice, o: Taking = {}) => { photo(w, 'p', facing(d), { slip: 1, dice: d, beyond: 'said', ...o }); return w; };
const furnish = (w: World, d: Dice) => { box(w, 'desk', ...DESK, 0, { on: 'floor' }); box(w, 'chair', [d.in(0.6, 2.4), d.in(1.4, 1.9), 0], [0.5, 0.5, 0.9], d.in(10, 80), { on: 'floor' }); return w; };

family('rooms/floor and back wall, all corners in view', { off: [1, 4], lens: [4, 15] }, (d) => { const w = world(); rect(w, 'floor', 'level', [0, 0, 0], [4, 0, 0], [0, 3, 0], { join: true }); rect(w, 'back', 'upright', [0, 3, 0], [4, 0, 0], [0, 0, 2.5], { join: true }); photo(w, 'p', camera([d.in(-1, 5), d.in(-7, -5), d.in(1.5, 3)], [2, 1.5, 0.9], d.in(24, 32), d.in(-2, 2)), { slip: 1, dice: d, beyond: 'mark' }); return w; });
family('rooms/floor and two walls, marked exactly', { off: [0.2, 3], lens: [1, 18] }, (d) => { const w = world(); room(w); return shot(w, d, { slip: 0 }); });
family('rooms/floor and two walls', { off: [1, 4], lens: [4, 15] }, (d) => { const w = world(); room(w); return shot(w, d); });
family('rooms/floor and three walls', { off: [1, 4], lens: [4, 15] }, (d) => { const w = world(); room(w, { walls: ['back', 'left', 'right'] }); return shot(w, d); });
family('rooms/corners marked beyond the picture', { off: [1, 4], lens: [3, 12] }, (d) => { const w = world(); room(w, { walls: ['back', 'left', 'right'] }); return shot(furnish(w, d), d, { beyond: 'mark' }); });
family('rooms/a desk that stands on the floor', { off: [1.5, 5], lens: [3, 8] }, (d) => { const w = world(); room(w); box(w, 'desk', ...DESK, 0, { on: 'floor' }); return shot(w, d); });
family('rooms/a desk that nothing ties to the room', { off: [1.5, 5], lens: [3, 8] }, (d) => { const w = world(); room(w); box(w, 'desk', [1.2, 2.7, 0.68], [1.8, 0.8, 0.06]); return shot(w, d); });
family('rooms/a desk and a turned chair', { off: [1.5, 5], lens: [3, 8] }, (d) => { const w = world(); room(w); return shot(furnish(w, d), d); });
family('rooms/a furnished office', { cases: 16, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); return shot(w, d); });
family('rooms/a furnished office, marked exactly', { cases: 16, off: [0.3, 1.5], lens: [1, 4] }, (d) => { const w = world(); office(w); return shot(w, d, { slip: 0 }); });
family('rooms/a furnished office, marked carelessly', { cases: 20, off: [8, 22], lens: [8, 25] }, (d) => { const w = world(); office(w); return shot(w, d, { slip: 4 }); });
family('rooms/a furnished office through a lens that bulges', { cases: 16, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); return shot(w, d, { bulge: d.in(0.05, 0.15) }); });
family('rooms/a furnished office, the desk set to its size', { cases: 16, off: [2.5, 6], lens: [3, 8] }, (d) => { const w = world(); office(w); shot(w, d); length(w, 'desk.0', 'desk.1'); length(w, 'desk.1', 'desk.2'); return w; });
family('rooms/things on a table, no room at all', { off: [3.5, 7], lens: [3, 10] }, (d) => {
  const w = world(); rect(w, 'table', 'level', [0, 0, 0], [1.6, 0, 0], [0, 0.8, 0]);
  box(w, 'book', [0.2, 0.3, 0], [0.24, 0.17, 0.04], d.in(5, 40), { on: 'table' }); box(w, 'second', [0.7, 0.2, 0], [0.24, 0.17, 0.05], 0, { on: 'table' }); rect(w, 'screen', 'upright', [0.6, 0.7, 0.1], wallAlong(d.in(-20, 20), 0.6), [0, 0, 0.35], { turned: true });
  photo(w, 'p', camera([d.in(-0.3, 1.9), d.in(-1.6, -1.1), d.in(0.5, 1)], [0.8, 0.4, 0.1], d.in(24, 40), d.in(-2, 2)), { slip: 1, dice: d }); return w;
});
family('rooms/a picture frame that leans, and a floor that is no rectangle', { off: [6, 14], lens: [4, 12] }, (d) => {
  const w = world(), lean = d.in(0.25, 0.5); room(w, { walls: ['back'], floor: false }); rect(w, 'floor', 'level', [0, 0, 0], [4, 0, 0], [0, 3.6, 0], { skew: true });
  w.at.set('floor.0', [-0.4, 0.5, 0]); w.at.set('floor.1', [3.6, 0.2, 0]); w.at.set('floor.2', [4.2, 3.6, 0]);
  box(w, 'desk', ...DESK, 0, { on: 'floor' }); rect(w, 'frame', 'any', [d.in(0.3, 2.2), 1.4, 0], [1.4, 0, 0], [0, lean, 1]); (w.sc.rules ??= []).push({ id: 'r', kind: 'flat', a: 'floor', b: ['frame.0', 'frame.1'] });
  photo(w, 'p', camera([d.in(1, 3), d.in(-3, -2), d.in(1.3, 2)], [2, 3, 0.7], d.in(22, 30), d.in(-1.5, 1.5)), { slip: 1, dice: d, beyond: 'mark' }); return w;
});
