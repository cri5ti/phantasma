// From a generation (the Jobs panel, the history) to the card it was made for.
import { store } from '../../store';
import { seenGen } from '../../jobs';
import { pl } from '../state';
import { showJob } from './Dialogs';
import { cardsOfJob } from './watch';

/** show the card — on the open board if it is there; without one, what the generation was and what it made */
export function goToGen(id: string) {
  seenGen([id]);
  const hit = cardsOfJob(store.state.project, id, pl.get().board);
  if (!hit) return showJob(id);
  store.set({ mode: 'plan' });
  pl.open(hit.board);
  pl.set({ sel: [hit.card], focus: { id: hit.card, n: Date.now() } });
}

/** show a card on its board, selected */
export function goToCard(board: string, card: string) {
  store.set({ mode: 'plan' });
  pl.open(board);
  pl.set({ sel: [card], focus: { id: card, n: Date.now() } });
}
