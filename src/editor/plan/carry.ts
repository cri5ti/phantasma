// Spring-loaded dragging on the Plan stage: hold dragged cards over a card with a page, or over a board in the side
// panel, and after a moment it opens with the cards still in hand. From there they ride along as a floating copy until
// they are let go: on the canvas (they land under the pointer), on a board in the side panel, or anywhere else / Esc
// (they stay where they came from).
import { boardCards, boardExists, GRID, snapTo, withMembers } from '../../core/plan';
import type { BoardItem } from '../../core/types';
import { store } from '../store';
import { boardName, intoItself, moveCards, nextFree, sendCards } from './actions';
import { spotIn } from './frames';
import { pl } from './state';

const HOLD_MS = 1000;
/** how far the pointer may wander and still count as holding still (px) */
const SLACK = 14;

/** the canvas on screen, as far as a drag in progress needs it */
export interface CanvasHandle { board: string; el: HTMLElement; toCanvas: (x: number, y: number) => { x: number; y: number }; zoom: () => number }
let canvas: CanvasHandle | null = null;
export function offerCanvas(h: CanvasHandle) {
  canvas = h;
  return () => { if (canvas === h) canvas = null; };
}

export interface SpringTarget { el: HTMLElement; board: string }

/** what under the pointer can spring open: a card with a page on the canvas showing `shown`, or a board in the side panel.
 *  `held` are the ids of the cards being dragged, which live on board `from`. */
export function springTarget(x: number, y: number, area: HTMLElement | null, shown: string, from: string, held: Set<string>): SpringTarget | null {
  const p = store.state.project;
  const cards = boardCards(p, from).filter((c) => held.has(c.id));
  const open = (el: HTMLElement, board: string | undefined) => (board && board !== shown && boardExists(p, board) && !intoItself(board, cards) ? { el, board } : null);
  for (const hit of document.elementsFromPoint(x, y)) {
    const row = hit.closest<HTMLElement>('.ps-board[data-board]');
    if (row) return open(row, row.dataset.board);
    const el = hit.closest<HTMLElement>('.bcard[data-id]');
    if (!el || !area?.contains(el)) continue;
    if (shown === from && (held.has(el.dataset.id!) || held.has(el.closest<HTMLElement>('.bgroup[data-id]')?.dataset.id ?? ''))) continue; // the cards in hand
    return open(el, boardCards(p, shown).find((c) => c.id === el.dataset.id)?.page);
  }
  return null;
}

/** calls `fire` once the pointer has rested on one target for a moment; the target fills in an outline meanwhile */
export function makeSpring(fire: (board: string) => void) {
  let cur: (SpringTarget & { x: number; y: number; timer: ReturnType<typeof setTimeout> }) | null = null;
  const clear = () => {
    if (!cur) return;
    clearTimeout(cur.timer);
    cur.el.classList.remove('pg-spring');
    cur = null;
  };
  return {
    clear,
    over(t: SpringTarget | null, x: number, y: number) {
      if (t && cur && cur.el === t.el && cur.board === t.board && Math.hypot(x - cur.x, y - cur.y) < SLACK) return;
      clear();
      if (!t) return;
      t.el.classList.add('pg-spring');
      cur = { ...t, x, y, timer: setTimeout(() => { clear(); fire(t.board); }, HOLD_MS) };
    },
  };
}

export interface Held {
  /** the board the cards are on (they stay there until dropped) */
  from: string;
  ids: string[];
  /** each card's place relative to the grabbed one, in board units */
  rel: Map<string, { x: number; y: number }>;
  /** where the grabbed card is held, from its top-left */
  grab: { x: number; y: number };
  /** copies of the cards as drawn, already placed by `rel` */
  ghosts: HTMLElement[];
  snap: boolean;
  zoom: number;
}

/** take the cards along to board `to`; `x`, `y` is the pointer, its button still down */
export function carry(h: Held, to: string, x: number, y: number) {
  const layer = document.createElement('div');
  layer.className = 'pg-carry';
  layer.append(...h.ghosts);
  document.body.append(layer);
  document.body.classList.add('pg-carrying');
  let zoom = h.zoom;
  const at = { x, y };
  const draw = () => {
    zoom = canvas?.zoom() ?? zoom;
    layer.style.transform = `translate(${at.x - h.grab.x * zoom}px, ${at.y - h.grab.y * zoom}px) scale(${zoom})`;
  };
  const show = (board: string) => { pl.open(board); setTimeout(draw, 60); };
  const spring = makeSpring(show);
  const held = () => new Set(withMembers(h.ids, boardCards(store.state.project, h.from)));
  const rowAt = (cx: number, cy: number) => document.elementFromPoint(cx, cy)?.closest<HTMLElement>('.ps-board[data-board]') ?? null;
  const unmark = () => document.querySelectorAll('.ps-board.hot').forEach((n) => n.classList.remove('hot'));

  const done = () => {
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('mouseup', up, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', cancel);
    spring.clear();
    unmark();
    layer.remove();
    document.body.classList.remove('pg-carrying');
  };
  const cancel = () => {
    done();
    pl.open(h.from);
    pl.select(h.ids);
    pl.toast(`The cards stayed on ${boardName(h.from)}`);
  };
  const drop = (e: MouseEvent) => {
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const row = rowAt(e.clientX, e.clientY);
    const target = canvas;
    if (row) {
      done();
      const dest = row.dataset.board!;
      if (dest === h.from && !row.dataset.frame) { pl.open(dest); pl.select(h.ids); return; }
      const frame = row.dataset.frame;
      const n = e.altKey ? sendCards(h.ids, h.from, dest, true, frame) : (() => {
        const free = frame ? spotIn(dest, frame) : nextFree(boardCards(store.state.project, dest));
        const rels = [...h.rel.values()];
        const x0 = Math.min(...rels.map((r) => r.x)), y0 = Math.min(...rels.map((r) => r.y));
        return moveCards(h.ids, h.from, dest, (c: BoardItem) => ({ x: snapTo(free.x + (h.rel.get(c.id)?.x ?? 0) - x0), y: snapTo(free.y + (h.rel.get(c.id)?.y ?? 0) - y0) }), frame);
      })();
      if (n) pl.toast(`${e.altKey ? 'Copied' : 'Moved'} ${n} card(s) to ${boardName(dest)} - Ctrl+Z to undo`);
      return;
    }
    if (!target || !under || !target.el.contains(under)) return cancel();
    done();
    const p = target.toCanvas(e.clientX, e.clientY);
    let ax = p.x - h.grab.x, ay = p.y - h.grab.y;
    if (h.snap && !e.altKey) { ax = Math.round(ax / GRID) * GRID; ay = Math.round(ay / GRID) * GRID; }
    const frame = document.elementsFromPoint(e.clientX, e.clientY).map((q) => q.closest<HTMLElement>('.bframe[data-id]')).find((q) => q && target.el.contains(q))?.dataset.id;
    const n = moveCards(h.ids, h.from, target.board, (c: BoardItem) => ({ x: Math.round(ax + (h.rel.get(c.id)?.x ?? 0)), y: Math.round(ay + (h.rel.get(c.id)?.y ?? 0)) }), frame);
    if (!n) return;
    pl.select(h.ids);
    if (target.board !== h.from) pl.toast(`Moved ${n} card(s) to ${boardName(target.board)} - Ctrl+Z to undo`);
  };
  const move = (e: MouseEvent) => {
    if (!(e.buttons & 1)) return drop(e); // released where we couldn't hear it
    at.x = e.clientX; at.y = e.clientY;
    draw();
    unmark();
    rowAt(at.x, at.y)?.classList.add('hot');
    spring.over(springTarget(at.x, at.y, canvas?.el ?? null, pl.get().board, h.from, held()), at.x, at.y);
  };
  const up = (e: MouseEvent) => { if (e.button === 0) drop(e); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', up, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('blur', cancel);
  draw();
  show(to);
}
