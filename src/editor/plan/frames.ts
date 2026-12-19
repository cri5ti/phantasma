// Frames in the editor: how far each overflowing frame is scrolled (a view setting, not part of the project), and the
// moves in and out of them. A card's x / y are board units as if nothing were scrolled; it is drawn that much less by
// the scroll of every frame around it.
import { bbox, boardCards, fitBlock, frameMap, framesAround, GRID, holderMap, holdersOf, outermost, parentMap, setFrame, shiftCards, snapTo, withMembers } from '../../core/plan';
import type { BoardItem } from '../../core/types';
import { store } from '../store';

export const scrolls = new Map<string, { x: number; y: number }>();
type Pt = { x: number; y: number };

/** the scroll that applies to what is directly in `frame`: its own and that of the frames around it */
export function scrollIn(cards: BoardItem[], frame: string | undefined): Pt {
  const out = { x: 0, y: 0 };
  if (!frame) return out;
  for (const f of [frame, ...framesAround(frame, cards)]) { const s = scrolls.get(f); if (s) { out.x += s.x; out.y += s.y; } }
  return out;
}

/** where cards are drawn, in board units. Cards in a group are placed by the group: `rects` (as measured) says where. */
export function drawer(cards: BoardItem[], rects: Map<string, Pt>): (b: BoardItem) => Pt {
  const grouped = parentMap(cards), framed = frameMap(cards);
  return (b) => {
    if (grouped.has(b.id)) { const r = rects.get(b.id); return r ? { x: Math.round(r.x), y: Math.round(r.y) } : { x: b.x, y: b.y }; }
    const s = scrollIn(cards, framed.get(b.id));
    return { x: Math.round(b.x - s.x), y: Math.round(b.y - s.y) };
  };
}
export const drawnAt = (cards: BoardItem[], b: BoardItem, rects: Map<string, Pt>) => drawer(cards, rects)(b);

/** a copy of the board with each outermost card of `ids` put where it is seen, what is inside it moving along: what a
 *  drag or a copy of them starts from */
export function seenBoard(cards: BoardItem[], ids: string[], rects: Map<string, Pt>): BoardItem[] {
  const held = holderMap(cards), grouped = parentMap(cards), seen = drawer(cards, rects);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const move = new Map<string, Pt>();
  for (const id of outermost(ids, cards)) {
    const b = byId.get(id);
    if (!b || !held.has(id)) continue;
    const at = seen(b);
    for (const m of withMembers([id], cards)) move.set(m, { x: at.x - b.x, y: at.y - b.y });
  }
  return cards.map((c) => {
    if (grouped.has(c.id) && rects.has(c.id)) return { ...c, ...seen(c) };
    const d = move.get(c.id);
    return d ? { ...c, x: c.x + d.x, y: c.y + d.y } : c;
  });
}

/** cards whose x / y say where they are drawn go into a frame (none: nothing changes). Works on a draft. */
export function intoFrame(cards: BoardItem[], ids: string[], frame: string | undefined) {
  if (!frame || !cards.some((c) => c.id === frame && c.kind === 'frame')) return;
  const s = scrollIn(cards, frame);
  const around = new Set([frame, ...holdersOf(frame, holderMap(cards))]);
  const go = ids.filter((id) => !around.has(id));
  shiftCards(cards, go, s.x, s.y);
  setFrame(cards, go, frame);
  fitBlock(cards, frame); // a block grows to hold what goes in
}

/** take cards off a board. What a removed group or frame held, and is not removed with it, stays where it is seen, in
 *  the nearest frame that remains; a group left empty goes too. `before` is the board as it is on screen. */
export function takeOff(d: { board: BoardItem[] }, ids: Set<string>, before: BoardItem[], rects: Map<string, Pt>) {
  const held = holderMap(before);
  const frames = new Set(before.filter((c) => c.kind === 'frame').map((c) => c.id));
  for (const c of before) {
    const h = held.get(c.id);
    if (!h || ids.has(c.id) || !ids.has(h)) continue;
    const stays = holdersOf(c.id, held).find((f) => frames.has(f) && !ids.has(f));
    const at = drawnAt(before, c, rects), s = scrollIn(before, stays);
    const now = d.board.find((x) => x.id === c.id);
    if (!now) continue;
    shiftCards(d.board, [c.id], at.x + s.x - now.x, at.y + s.y - now.y);
    setFrame(d.board, [c.id], stays);
  }
  const had = new Set(d.board.filter((g) => g.kind === 'group' && g.members?.length).map((g) => g.id));
  d.board = d.board.filter((b) => !ids.has(b.id));
  for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !ids.has(m));
  d.board = d.board.filter((g) => !(g.kind === 'group' && had.has(g.id) && !g.members?.length));
}

/** where (as drawn) something sent into a frame lands: below what is in it */
export function spotIn(boardId: string, frame: string): Pt {
  const cards = boardCards(store.state.project, boardId);
  const f = cards.find((c) => c.id === frame);
  if (!f) return { x: GRID, y: GRID };
  const held = frameMap(cards);
  const kids = cards.filter((c) => held.get(c.id) === frame);
  const s = scrollIn(cards, frame);
  const at = kids.length ? (() => { const bb = bbox(kids, new Map()); return { x: snapTo(bb.x0), y: snapTo(bb.y1 + GRID) }; })() : { x: f.x + GRID, y: f.y + GRID };
  return { x: at.x - s.x, y: at.y - s.y };
}

/** scroll the frames around a card's element until the card shows. `zoom`: screen px per board unit */
export function showInFrames(el: HTMLElement | null, zoom: number) {
  for (let v = el?.parentElement?.closest<HTMLElement>('.bf-view.scroll'); v; v = v.parentElement?.closest<HTMLElement>('.bf-view.scroll')) {
    const rv = v.getBoundingClientRect(), r = el!.getBoundingClientRect();
    const by = (a0: number, a1: number, v0: number, v1: number) => (a0 < v0 ? (a0 - v0) / zoom - 8 : a1 > v1 ? Math.min((a1 - v1) / zoom + 8, (a0 - v0) / zoom - 8) : 0);
    v.scrollLeft += by(r.left, r.right, rv.left, rv.right);
    v.scrollTop += by(r.top, r.bottom, rv.top, rv.bottom);
  }
}
