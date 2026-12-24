// The Generate bar as a popup, for the stages that have no Plan board in front of them (the script's storyboard, the Edit
// timeline): the request is made exactly as on a board (same bar, same gateways, same jobs, same waiting cards — they land
// on `board`), and once a picture is there it is handed to `land`, which puts it where the person clicked.
import React, { useSyncExternalStore } from 'react';
import { cardImages } from '../../../core/plan';
import { cardsNow, nextFree } from '../actions';
import { pl } from '../state';
import { Modal } from './Dialogs';
import { GenerateBar, type Placer } from './GenerateBar';
import { gen } from './state';
import { boardOfCard, cardById } from './watch';

export interface GenAsk {
  /** the board the waiting cards go on */
  board: string;
  /** what the picture is for: "Picture at 0:12" */
  title: string;
  /** a picture of this request is ready (its card): put it where it was asked for */
  land: (board: string, card: string) => void | Promise<void>;
}

let ask: GenAsk | null = null;
const subs = new Set<() => void>();
const set = (a: GenAsk | null) => { ask = a; subs.forEach((f) => f()); };

/** open the Generate bar as a popup (on the Images tab) */
export function openGenerate(a: GenAsk) {
  gen.set({ what: 'image' });
  pl.set({ sel: [] }); // `@card` would otherwise mean cards of whatever board was last open
  set(a);
}

// ---- pictures on their way -------------------------------------------------------------------------------------------
const waiting = new Map<string, GenAsk>();
let timer: ReturnType<typeof setInterval> | undefined;

function poll() {
  for (const [id, a] of [...waiting]) {
    const card = cardById(id);
    if (!card) { waiting.delete(id); continue; }
    if (card.gen) { if (card.gen.error !== undefined) waiting.delete(id); continue; }
    waiting.delete(id);
    const board = boardOfCard(id);
    if (!board) continue;
    if (!cardImages(card).length) continue; // text or nothing: it stays a card
    Promise.resolve(a.land(board, id)).catch((e) => pl.toast(`not placed: ${e instanceof Error ? e.message : e}`));
  }
  if (!waiting.size) { clearInterval(timer); timer = undefined; }
}
function expect(ids: string[], a: GenAsk) {
  for (const id of ids) waiting.set(id, a);
  timer ??= setInterval(poll, 800);
}

/** the waiting cards go in the free spot of the board (an auto layout places them by itself) */
const placer = (a: GenAsk): Placer => ({
  spots: (n) => {
    const at = nextFree(cardsNow(a.board));
    return Array.from({ length: n }, (_, i) => ({ x: at.x + i * 40, y: at.y + i * 40 }));
  },
  shown: (ids) => expect(ids, a),
});

export const GeneratePopup: React.FC = () => {
  const a = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => ask);
  if (!a) return null;
  return (
    <Modal title={a.title} sticky onClose={() => set(null)}>
      <GenerateBar boardId={a.board} placer={() => placer(a)} close={() => set(null)} />
    </Modal>
  );
};
