// Where an agent asked the cards of a generation to go (the same words as when it adds or moves cards): into a frame,
// right after a card, into the block of a timeline section, in a new frame (laid out as a column, a row or wrapping
// rows), or — rarely — absolutely at a point. Nothing asked: right after the cards the request is made from, in their
// frame (a free board: the nearest free spot by them). The wish is read and checked when the agent proposes the request,
// and carried out as its proposal card is put on the board.
import { BLOCK_H, BLOCK_W, boardCards, boardLayout, commonFrame, estH, flowKids, flowsOf, FRAME_H, frameMap, GRID, holderMap, isBlock, ROOT, sectionsOf, snapTo, TIMELINE, wOf } from '../../../core/plan';
import { placeCards } from '../../../core/place';
import { uid } from '../../../core/project';
import type { BoardItem } from '../../../core/types';
import { str } from '../../agentTools';
import { store } from '../../store';
import { nextFree } from '../actions';
import type { Placer } from './GenerateBar';

export interface PlaceWish {
  /** absolutely here, out of the auto layout */
  at?: { x: number; y: number };
  /** right after this card, in the frame it is in */
  near?: string;
  /** into this frame (its id), at the end of what it holds */
  in?: string;
  /** a timeline section (its id): into its block on the board, made if there is none */
  block?: string;
  /** a label: the new cards go in a new frame of their own */
  frame?: string;
  /** how the new frame (`frame`) lays them out */
  layout?: 'v' | 'h' | 'wrap';
}

/** the size of a waiting card (watch.ts: GEN_W wide) */
export const GEN_W = 260;
const DIRECTIONS: Record<string, PlaceWish['layout']> = { v: 'v', h: 'h', wrap: 'wrap', column: 'v', row: 'h', grid: 'wrap' };

/** read the placement arguments of a tool call (none given: undefined); errors say what to change */
export function readWish(x: Record<string, unknown>, boardId: string): PlaceWish | undefined {
  const w: PlaceWish = {};
  const lay = x.layout && typeof x.layout === 'object' && !Array.isArray(x.layout) ? (x.layout as Record<string, unknown>) : {};
  const at0 = lay.at ?? x.at;
  if (at0 !== undefined && at0 !== null) {
    const a = at0 as { x?: unknown; y?: unknown };
    if (typeof a !== 'object' || typeof a.x !== 'number' || typeof a.y !== 'number' || !Number.isFinite(a.x) || !Number.isFinite(a.y)) throw new Error('layout.at is { x, y }: two numbers (top-left on the board)');
    w.at = { x: snapTo(a.x), y: snapTo(a.y) };
  }
  const cards = boardCards(store.state.project, boardId) ?? [];
  const near = str(x.after ?? x.near).trim();
  if (near) {
    if (!cards.some((c) => c.id === near)) throw new Error(`after: no card [${near}] on this board`);
    w.near = near;
  }
  const inn = str(x.in).trim();
  if (inn) {
    const f = cards.find((c) => c.kind === 'frame' && c.id === inn) ?? cards.find((c) => c.kind === 'frame' && (c.title ?? '').trim().toLowerCase() === inn.toLowerCase());
    if (!f) throw new Error(`in: no frame "${inn}" on this board (frames: ${cards.filter((c) => c.kind === 'frame').map((c) => `[${c.id}] "${c.title ?? ''}"`).join(', ') || 'none'})`);
    w.in = f.id;
  }
  const block = str(x.block).trim();
  if (block) {
    const secs = sectionsOf(store.state.project);
    const hit = secs.find((s) => s.card.id === block) ?? secs.find((s) => (s.card.title ?? '').trim().toLowerCase() === block.toLowerCase());
    if (!hit) throw new Error(`block: no section "${block}" on the timeline (sections: ${secs.map((s) => `${s.card.id} "${s.card.title ?? ''}"`).join(', ') || 'none yet'})`);
    w.block = hit.card.id;
  }
  const frame = str(x.frame).trim();
  if (frame) w.frame = frame;
  if (w.block && w.frame) throw new Error('block and frame can\'t be combined: a block is already a frame');
  if (w.block && w.in) throw new Error('block and in can\'t be combined: a block is already a frame');
  const dir = str(lay.direction ?? (typeof x.layout === 'string' ? x.layout : '')).trim();
  if (dir) {
    if (!DIRECTIONS[dir]) throw new Error('layout.direction is one of v | h | wrap');
    w.layout = DIRECTIONS[dir];
  }
  return Object.keys(w).length ? w : undefined;
}

/** the wish in words, for the person and the agent */
export function wishText(w: PlaceWish | undefined): string {
  if (!w) return '';
  const where = w.block ? `in the block of section ${w.block}` : w.in ? `in frame [${w.in}]` : w.at ? `absolutely at ${w.at.x}, ${w.at.y}` : w.near ? `right after card [${w.near}]` : 'right after the cards it is made from';
  return [where, w.frame ? `in a new frame "${w.frame}"` : '', w.layout ? `laid out as ${w.layout === 'v' ? 'a column' : w.layout === 'h' ? 'a row' : 'wrapping rows'}` : ''].filter(Boolean).join(', ');
}

/** Where the cards made from `from` go when no canvas is there to ask (an agent's proposal): in an auto layout right
 *  after the last of them, in the frame they are in; on a free board, the nearest free spot right of them. */
export function boardPlacer(boardId: string, from: string[]): Placer {
  const all = boardCards(store.state.project, boardId) ?? [];
  const ids = from.filter((id) => all.some((c) => c.id === id));
  const frame = commonFrame(ids, all);
  const flows = flowsOf(all, boardLayout(store.state.project, boardId));
  const order = flowKids(all, flows, frame ?? ROOT);
  const after = ids.filter((id) => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop();
  return {
    frame, after, shown: () => {},
    spots: (n, aspect) => {
      const held = holderMap(all);
      const top = all.filter((c) => (held.get(c.id) ?? undefined) === frame);
      const size = { w: GEN_W, h: Math.round(Math.min(360, aspect ? GEN_W / aspect : 110) + 70) };
      const src = all.filter((c) => ids.includes(c.id));
      const taken = top.map((c) => ({ x: c.x, y: c.y, w: wOf(c), h: c.kind === 'frame' ? c.h ?? FRAME_H : estH(c) }));
      const box = src.length ? { x: Math.min(...src.map((c) => c.x)), y: Math.min(...src.map((c) => c.y)), w: Math.max(...src.map((c) => c.x + wOf(c))) - Math.min(...src.map((c) => c.x)), h: Math.max(...src.map((c) => c.y + estH(c))) - Math.min(...src.map((c) => c.y)) } : undefined;
      return placeCards({ n, size, taken, from: box ?? { ...nextFree(top), w: size.w, h: size.h } });
    },
  };
}

/** a placer that carries out `w`, falling back on the board's own (`base`) for what it does not say */
export function wishPlacer(boardId: string, w: PlaceWish, base: Placer): Placer {
  const out: Placer = { frame: undefined, spots: () => [], shown: base.shown };
  out.spots = (n, aspect) => {
    const all = boardCards(store.state.project, boardId) ?? [];
    const size = { w: GEN_W, h: Math.round(Math.min(360, aspect ? GEN_W / aspect : 110) + 70) };
    const cols = w.layout === 'h' ? n : w.layout === 'wrap' ? Math.ceil(Math.sqrt(n)) : 1;
    const lay = (o: { x: number; y: number }) => Array.from({ length: n }, (_, i) => ({ x: snapTo(o.x + (i % cols) * (size.w + GRID)), y: snapTo(o.y + Math.floor(i / cols) * (size.h + GRID)) }));
    const held = holderMap(all);
    const top = all.filter((c) => !held.has(c.id));
    /** the cards, laid out as asked, in the free spot nearest `from` (the way the board places what it makes) */
    const free = (from: { x: number; y: number; w: number; h: number } | undefined) => {
      const rows = Math.ceil(n / cols);
      const block = { w: cols * size.w + (cols - 1) * GRID, h: rows * size.h + (rows - 1) * GRID };
      const taken = top.map((c) => ({ x: c.x, y: c.y, w: wOf(c), h: c.kind === 'frame' ? c.h ?? FRAME_H : estH(c) }));
      const at = placeCards({ n: 1, size: block, taken, from })[0];
      return lay(at);
    };
    const near = w.near ? all.find((c) => c.id === w.near) : undefined;
    if (w.near && !near) throw new Error(`the card [${w.near}] is no longer on the board`);
    const start = w.at;

    if (w.block) {
      const sec = sectionsOf(store.state.project).find((s) => s.card.id === w.block);
      if (!sec) throw new Error(`the section [${w.block}] is no longer on the timeline`);
      const had = all.find((c) => isBlock(c) && c.ref!.id === sec.card.id);
      const blk = had ?? { id: uid('f'), kind: 'frame', tags: [], x: (start ?? nextFree(top)).x, y: (start ?? nextFree(top)).y + GRID, w: BLOCK_W, h: BLOCK_H, members: [], ref: { board: TIMELINE, id: sec.card.id } } as BoardItem;
      const kids = all.filter((c) => blk.members?.includes(c.id));
      const y = kids.length ? Math.max(...kids.map((c) => c.y + (c.kind === 'frame' ? c.h ?? FRAME_H : estH(c)))) + GRID : blk.y + GRID;
      out.frame = blk.id;
      out.newBlock = had ? undefined : blk;
      return lay({ x: blk.x + GRID, y: snapTo(y) });
    }
    if (w.frame) { out.wrap = w.frame; out.wrapLayout = w.layout; out.wrapIn = w.in ?? (near ? frameMap(all).get(near.id) : base.frame); }
    // into a frame: at the end of what it holds
    if (w.in && !w.at) {
      const f = all.find((c) => c.id === w.in);
      if (!f) throw new Error(`the frame [${w.in}] is no longer on the board`);
      if (!w.frame) out.frame = f.id;
      const kids = all.filter((c) => f.members?.includes(c.id));
      return lay({ x: f.x + GRID, y: snapTo(kids.length ? Math.max(...kids.map((c) => c.y + estH(c))) + GRID : f.y + GRID) });
    }
    // a point: placed absolutely there, out of the auto layout
    if (w.at) { out.abs = true; return lay(w.at); }
    // next to a card: in an auto layout right after it, in the frame it is in
    if (near) { out.after = near.id; if (!w.frame) out.frame = frameMap(all).get(near.id); return free({ x: near.x, y: near.y, w: wOf(near), h: near.kind === 'frame' ? near.h ?? FRAME_H : estH(near) }); }
    // only a layout or a frame was asked for: start where the board would have put the first
    const first = base.spots(1, aspect)[0] ?? nextFree(top);
    out.after = base.after;
    if (!w.frame) out.frame = base.frame;
    return w.frame || w.layout ? free({ ...first, w: size.w, h: size.h }) : base.spots(n, aspect);
  };
  return out;
}
