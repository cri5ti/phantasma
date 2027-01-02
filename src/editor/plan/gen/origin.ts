// From something generated back to what made it: the card(s) its prompt was on ("the generator card"). From a generated
// card, and from footage in the Media panel (media.json: `made`).
import { madeFrom } from '../../../core/gen';
import { boardCards } from '../../../core/plan';
import type { BoardItem, MediaItem, Project } from '../../../core/types';
import { store } from '../../store';
import { pl } from '../state';
import { fetchJob } from './api';
import { showJob } from './Dialogs';
import { goToCard } from './goto';
import { boardsIn, cardsOfJob } from './watch';

type From = { board: string; cards: string[] };

/** those cards where they are now (they may have been moved to another board), without `self`; undefined: all gone */
function still(p: Project, from: From | undefined, self?: string): From | undefined {
  const ids = (Array.isArray(from?.cards) ? from.cards : []).filter((id) => id !== self);
  if (!from || !ids.length) return undefined;
  const on = [{ id: from.board, board: boardCards(p, from.board) }, ...boardsIn(p)].find((b) => b.board.some((c) => ids.includes(c.id)));
  return on && { board: on.id, cards: ids.filter((id) => on.board.some((c) => c.id === id)) };
}

/** show the cards a generation was made from; without them (deleted, or a prompt written by hand), what the generation was */
async function toGenerator(job: string, from: From | undefined, self?: string) {
  let to = still(store.state.project, from, self);
  // cards made before the generator was noted on them: the generation itself still says
  if (!to && !from) to = still(store.state.project, await fetchJob(job).then((j) => madeFrom(j.spec), () => undefined), self);
  if (!to) return showJob(job);
  goToCard(to.board, to.cards[0]);
  if (to.cards.length > 1) pl.set({ sel: to.cards });
}

/** from a generated card to the card(s) its prompt is on */
export const goToGenerator = (b: BoardItem) => { if (b.source?.job) void toGenerator(b.source.job, b.source.from, b.id); };

export interface Origin { job: string; model: string; prompt?: string; from?: From; card?: { board: string; card: string } }

/** which generation footage came from: as media.json says, else as the card that was added says (footage from before it was noted) */
export function originOf(p: Project, m: MediaItem, takes?: Map<string, { board: string; card: BoardItem }>): Origin | undefined {
  if (m.made?.job) return { job: m.made.job, model: m.made.model, prompt: m.made.prompt, from: m.made.from };
  const t = (takes ?? takesOf(p)).get(m.id);
  const s = t?.card.source;
  return s?.job ? { job: s.job, model: s.model, prompt: s.prompt, from: s.from, card: { board: t!.board, card: t!.card.id } } : undefined;
}
/** footage id → the generated card it was added from */
export function takesOf(p: Project): Map<string, { board: string; card: BoardItem }> {
  const out = new Map<string, { board: string; card: BoardItem }>();
  for (const b of boardsIn(p)) for (const card of b.board) if (card.source?.job && Array.isArray(card.takes)) for (const t of card.takes) if (t?.media) out.set(t.media, { board: b.id, card });
  return out;
}

export const originToGenerator = (o: Origin) => void toGenerator(o.job, o.from);
/** from footage to the generated card it came from (gone: what the generation was) */
export function originToCard(o: Origin) {
  const hit = o.card ?? cardsOfJob(store.state.project, o.job);
  if (hit) goToCard(hit.board, hit.card); else showJob(o.job);
}
