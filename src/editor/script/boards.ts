// The Plan boards the Script stage makes for its items (a character's, a place's, a note page's, the script's notes).
// A board is kept only while something is on it: it is made when its page (or the notes pane) is shown and taken away again
// when that is left with nothing on it, so looking through the outline leaves no empty boards behind. The making and the taking
// away are not actions of the person (`store.amend`): they are not in the history, and undo never brings an empty board back.
// The board's name is the plain name of the item; `from` marks it (the Plan shows a small script icon that leads back).
import { boardExists, boardsOf, newPlanBoard } from '../../core/plan';
import type { ScriptFrom } from '../../core/types';
import { store } from '../store';
import { pl } from '../plan/state';
import * as doc from './doc';

/** the boards that are on screen now (made by an effect that has not been cleaned up yet): the sweep leaves them alone */
const held = new Set<string>();
export const hold = (id: string) => void held.add(id);
export const release = (id: string) => void held.delete(id);

/** the old way of naming them: "Script · name" */
const OLD = /^Script\s*[·\-–]\s*/i;
export const plainName = (name: string) => name.replace(OLD, '').trim() || name;

/** a new board for a script item (not an undo step) */
export function makeBoard(name: string, from: ScriptFrom): string {
  const b = { ...newPlanBoard(plainName(name)), from };
  store.amend((p) => { (p.plan ??= { boards: [] }).boards.push(b); });
  return b.id;
}

/** a board of the older kind (named "Script · …", no mark) gets its mark and its plain name */
export function adopt(id: string, from: ScriptFrom) {
  const b = store.state.project.plan?.boards.find((x) => x.id === id);
  if (!b || (b.from && !OLD.test(b.name))) return;
  store.amend((p) => {
    const x = p.plan?.boards.find((y) => y.id === id);
    if (!x) return;
    x.from ??= from;
    x.name = plainName(x.name);
  });
}

const cardsOn = (id: string) => store.state.project.plan?.boards.find((b) => b.id === id)?.board.length ?? 0;

/** forget `id` in the script's index (a board that is gone) */
function unlink(id: string) {
  const i = doc.docUI().index;
  const uses = i.notes === id || i.registry.some((e) => e.board === id) || (i.pages ?? []).some((g) => g.board === id);
  if (!uses) return;
  doc.edit((x) => ({
    ...x,
    notes: x.notes === id ? undefined : x.notes,
    registry: x.registry.map((e) => (e.board === id ? { ...e, board: undefined } : e)),
    pages: x.pages?.map((g) => (g.board === id ? { ...g, board: undefined } : g)),
  }));
}

/** take the board away when nothing is on it (and it is not on screen); true when it went */
export function dropIfEmpty(id: string): boolean {
  if (held.has(id) || !boardExists(store.state.project, id) || cardsOn(id)) return false;
  const b = store.state.project.plan?.boards.find((x) => x.id === id);
  if (!b || !b.from) return false; // only what the Script stage made
  const open = pl.get().board === id;
  store.amend((p) => {
    if (!p.plan) return;
    p.plan.boards = p.plan.boards.filter((x) => x.id !== id);
    if (p.plan.order) p.plan.order = p.plan.order.filter((x) => x !== id);
  });
  if (open) pl.open(boardsOf(store.state.project)[0]?.id ?? '');
  unlink(id);
  return true;
}

/** every board of the script's items that has nothing on it (leftovers of a crash, or of a page left open when the editor was closed) */
export function sweep() {
  const i = doc.docUI().index;
  const ids = [i.notes, ...i.registry.map((e) => e.board), ...(i.pages ?? []).map((g) => g.board)].filter((x): x is string => !!x);
  for (const id of ids) dropIfEmpty(id);
}
