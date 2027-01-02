// Small plans written out by hand, for the tests of names and checks.
import { namesOf, type Place } from '../../src/core/planNames';
import type { BoardItem, Plan, PlanBoard } from '../../src/core/types';

export const card = (id: string, title?: string, text?: string, more: Partial<BoardItem> = {}): BoardItem =>
  ({ id, kind: 'note', tags: [], x: 0, y: 0, ...(title ? { title } : {}), ...(text ? { text } : {}), ...more });
export const frame = (id: string, members: string[], more: Partial<BoardItem> = {}) => card(id, id, undefined, { kind: 'frame', members, ...more });
/** a reference card: stands for `to` on `board` */
export const ref = (id: string, board: string, to: string) => card(id, undefined, undefined, { kind: 'ref', ref: { board, id: to } });
export const board = (id: string, cards: BoardItem[], more: Partial<PlanBoard> = {}): PlanBoard => ({ id, name: id, board: cards, ...more });
export const plan = (boards: PlanBoard[], more: Partial<Plan> = {}): { plan: Plan } => ({ plan: { boards, ...more } });

/** what `@name` stands for at a place: the card's id, 'ambiguous', or nothing */
export const at = (p: { plan: Plan }, name: string, place: Place) => { const f = namesOf(p).find(name, place); return f && (f.hit?.card.id ?? 'ambiguous'); };
