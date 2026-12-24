// Frames in the editor: how far each overflowing frame is scrolled (a view setting, not part of the project), and the
// moves in and out of them. A card's x / y are board units as if nothing were scrolled; it is drawn that much less by
// the scroll of every frame around it.
import { bbox, boardCards, fitBlock, flowKids, frameMap, framesAround, GRID, holderMap, holdersOf, insertCards, outermost, ROOT, setFrame, shiftCards, snapTo, withMembers, type Flows } from '../../core/plan';
import type { BoardItem } from '../../core/types';
import { store } from '../store';

export const scrolls = new Map<string, { x: number; y: number }>();
/** where each frame was last drawn (its top-left, board units), set as the canvas measures: a frame laid out by the
 *  board or by the frame it is in is not drawn where its own x / y say */
export const frameSeen = new Map<string, { x: number; y: number }>();
type Pt = { x: number; y: number };

/** what turns a spot as drawn into the x / y of something directly in `frame` (x / y are board units as if the frame
 *  were drawn at its own x / y and nothing were scrolled): the frame's scroll, and how far from its own x / y it is drawn */
export function scrollIn(cards: BoardItem[], frame: string | undefined): Pt {
  const out = { x: 0, y: 0 };
  if (!frame) return out;
  const f = cards.find((c) => c.id === frame), at = frameSeen.get(frame);
  if (f && at) { const s = scrolls.get(frame); return { x: f.x - at.x + (s?.x ?? 0), y: f.y - at.y + (s?.y ?? 0) }; }
  for (const id of [frame, ...framesAround(frame, cards)]) { const s = scrolls.get(id); if (s) { out.x += s.x; out.y += s.y; } }
  return out;
}

/** where cards are drawn, in board units: as measured (`rects`), else where their x / y and their frames' scroll say */
export function drawer(cards: BoardItem[], rects: Map<string, Pt>): (b: BoardItem) => Pt {
  const framed = frameMap(cards);
  return (b) => {
    const r = rects.get(b.id);
    if (r) return { x: Math.round(r.x), y: Math.round(r.y) };
    const s = scrollIn(cards, framed.get(b.id));
    return { x: Math.round(b.x - s.x), y: Math.round(b.y - s.y) };
  };
}
export const drawnAt = (cards: BoardItem[], b: BoardItem, rects: Map<string, Pt>) => drawer(cards, rects)(b);

/** a copy of the board with each outermost card of `ids` put where it is seen, what is inside it moving along: what a
 *  drag or a copy of them starts from */
export function seenBoard(cards: BoardItem[], ids: string[], rects: Map<string, Pt>): BoardItem[] {
  const seen = drawer(cards, rects);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const move = new Map<string, Pt>();
  for (const id of outermost(ids, cards)) {
    const b = byId.get(id);
    if (!b) continue;
    const at = seen(b);
    if (at.x === b.x && at.y === b.y) continue;
    for (const m of withMembers([id], cards)) move.set(m, { x: at.x - b.x, y: at.y - b.y });
  }
  return cards.map((c) => {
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
 *  the nearest frame that remains — where the removed one was in that frame's (or the board's) layout; a group left
 *  empty goes too. `before` is the board as it is on screen, `flows` its layout. */
export function takeOff(d: { board: BoardItem[] }, ids: Set<string>, before: BoardItem[], rects: Map<string, Pt>, flows?: Flows) {
  const held = holderMap(before);
  const frames = new Set(before.filter((c) => c.kind === 'frame').map((c) => c.id));
  // what a removed box laid out takes its place, in its order
  const inPlace = new Map<string, string[]>();
  for (const c of before) {
    const h = held.get(c.id);
    if (!h || ids.has(c.id) || !ids.has(h)) continue;
    const stays = holdersOf(c.id, held).find((f) => frames.has(f) && !ids.has(f));
    const at = drawnAt(before, c, rects), s = scrollIn(before, stays);
    const now = d.board.find((x) => x.id === c.id);
    if (!now) continue;
    shiftCards(d.board, [c.id], at.x + s.x - now.x, at.y + s.y - now.y);
    setFrame(d.board, [c.id], stays);
    if (flows?.placed.has(c.id) && flows.layout.get(stays ?? ROOT) !== 'free') {
      // the outermost removed box it was in: they go where that one was
      const gone = [h, ...holdersOf(h, held)].filter((x) => ids.has(x) && (holdersOf(x, held).find((f) => frames.has(f) && !ids.has(f)) ?? ROOT) === (stays ?? ROOT)).pop()!;
      inPlace.set(gone, [...(inPlace.get(gone) ?? []), c.id]);
    }
  }
  for (const [gone, kids] of inPlace) {
    const stays = holdersOf(gone, held).find((f) => frames.has(f) && !ids.has(f)) ?? ROOT;
    const order = flows ? flowKids(before, flows, flows.in.get(kids[0]) ?? ROOT) : [];
    kids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    insertCards(d.board, kids, stays, gone);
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
