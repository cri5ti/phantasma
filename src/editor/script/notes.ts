// The script's notes board: an ordinary Plan board (named "Notes", marked as the script's: boards.ts) that the Script stage
// shows beside the text. A note is a card on it; a link (core/script.ts ScriptLink) ties some words of the script to a card.
// The board is made when it is needed, its id kept in the script's index (`notes`), and taken away when nothing is on it.
import { uid } from '../../core/project';
import { boardExists, ROOT, snapTo } from '../../core/plan';
import type { BoardItem } from '../../core/types';
import { cardsNow, editBoard, flowPlace, nextFree } from '../plan/actions';
import { store } from '../store';
import { adopt, makeBoard } from './boards';
import * as doc from './doc';

/** the notes board's id; makes the board when there is none (call from an effect or a handler, never while rendering) */
export function ensureBoard(): string {
  const have = doc.docUI().index.notes;
  if (have && boardExists(store.state.project, have)) { adopt(have, { t: 'notes' }); return have; }
  const id = makeBoard('Notes', { t: 'notes' });
  doc.edit((i) => ({ ...i, notes: id }));
  return id;
}

/** a new note card on the board, holding the quoted words; returns its id */
export function addNote(board: string, quote: string): string {
  const id = uid('b');
  const at = nextFree(cardsNow(board));
  const card: BoardItem = { id, kind: 'note', text: `> ${quote.replace(/\s+/g, ' ').trim().slice(0, 240)}\n\n`, tags: [], x: snapTo(at.x), y: snapTo(at.y) };
  editBoard(board, (d) => {
    const b = d.board as BoardItem[];
    b.push(card);
    flowPlace(board, b, [id], ROOT, { fresh: true });
  }, { label: 'Script note' });
  return id;
}

/** the text a card holds, for the links list */
export const cardText = (board: string, id: string) => {
  const c = cardsNow(board).find((x) => x.id === id);
  if (!c) return null;
  return (c.title || c.text || '').replace(/^>\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 80) || '(empty card)';
};
