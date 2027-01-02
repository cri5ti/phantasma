// How far the work on a card, group or frame is: to do, or done (it fades). A mark set by hand (`BoardItem.status`), like
// the verdict, and nothing else depends on it. Ctrl + T on the board, or a click on the mark, moves it on: none → to do → done → none.
// The Status menu offers the verdict (gen/verdict.ts) with it; the two are separate marks, and an item can have both.
import * as L from 'lucide-react';
import React from 'react';
import { nextStatus, statusOf, type Status } from '../../core/plan';
import { passOn } from '../../core/shots';
import type { BoardItem, Plan } from '../../core/types';
import { store } from '../store';
import { cardsDraft, editBoard } from './actions';
import { own, press } from './gen/VerdictBar';
import type { CardAt } from './gen/verdict';

export const STATUS_ICON: Record<Status, React.ReactNode> = { todo: <L.Square />, done: <L.Check /> };

/** set it, or clear it (`undefined`); one undo step per board, however many cards */
export function setStatus(items: CardAt[], s: Status | undefined) {
  for (const board of new Set(items.map((c) => c.board))) {
    const ids = new Set(items.filter((c) => c.board === board).map((c) => c.id));
    editBoard(board, (d) => {
      for (const c of d.board as BoardItem[]) {
        if (!ids.has(c.id) || c.status === s) continue;
        if (s) c.status = s; else delete c.status;
      }
    }, { label: s === 'todo' ? 'Mark to do' : s === 'done' ? 'Mark done' : 'Clear status' });
  }
}

/** neither a status nor a verdict; one undo step per board */
export function clearMarks(items: CardAt[]) {
  for (const board of new Set(items.map((c) => c.board))) {
    const ids = new Set(items.filter((c) => c.board === board).map((c) => c.id));
    store.edit((p) => {
      for (const c of (cardsDraft(p, board)?.board ?? []) as BoardItem[]) if (ids.has(c.id)) { delete c.status; delete c.verdict; delete c.verdictFrom; }
      passOn(p.plan as Plan | undefined, ids); // (cards cut from their pictures follow)
    }, { scope: 'plan', label: 'Clear status' });
  }
}

/** move them all on together (core/plan.ts: nextStatus) */
export function cycleStatus(items: { at: CardAt; card: BoardItem }[]) {
  if (items.length) setStatus(items.map((c) => c.at), nextStatus(items.map((c) => statusOf(c.card))));
}

/** the mark: in a card's corner, on a frame's or group's label */
export const StatusMark: React.FC<{ b: BoardItem; at: CardAt }> = ({ b, at }) => {
  const s = statusOf(b);
  if (!s) return null;
  return (
    <button className={`bc-status ${s}`} title={`${s === 'todo' ? 'to do — click: done' : 'done — click to clear'} (Ctrl + T)`}
      onMouseDown={press} onDoubleClick={own} onClick={(e) => { own(e); cycleStatus([{ at, card: b }]); }}>{STATUS_ICON[s]}</button>
  );
};
