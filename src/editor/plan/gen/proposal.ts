// Requests an agent prepared (MCP: plan_prepare_generation / _batch) wait on cards of their own — proposals — until the
// person sends them or throws them away; nothing is sent before that. The card is saved with the project, so a proposal
// outlives the dialog it was first shown in, and a reload. Each is sent by itself (on the card, or in the review
// dialog), so a run of proposals can be stopped as soon as one turns out wrong. Sent, the card becomes the waiting card
// of its generation (watch.ts: sendProposal), where it was.
import { fmtCost, timesCost, type GenSpec, type Preview } from '../../../core/gen';
import { uid } from '../../../core/project';
import type { BoardItem, Project } from '../../../core/types';
import { editBoard } from '../actions';
import { pl } from '../state';
import { fetchPreview } from './api';
import { batch, type BatchItem } from './batch';
import { ticketCancel, ticketCard } from './outcome';
import { aspectOf, boardOfCard, boardsIn, cardById, GEN_W, putCards } from './watch';
import { boardPlacer, wishPlacer, type PlaceWish } from './wish';

export interface Proposed {
  spec: GenSpec;
  preview: Preview;
  count: number;
  /** the gateway's name, as the cards say it */
  gateway: string;
  paid: boolean;
  /** the agent's request (outcome.ts) */
  ticket: string;
  /** where the agent asked for the card */
  wish?: PlaceWish;
}

/** a proposal card on the board for each request — where its wish says, else right after the cards it is made from —
 *  in one undo step. Returns the cards' ids, in order. */
export function propose(boardId: string, items: Proposed[], label: string): string[] {
  const cards: BoardItem[] = items.map((it) => {
    const aspect = aspectOf(it.spec);
    const cost = fmtCost(timesCost(it.preview.cost, it.count));
    return {
      id: uid('b'), kind: 'note', tags: [], x: 0, y: 0, w: GEN_W,
      proposal: { spec: it.spec, count: it.count, gateway: it.gateway, paid: it.paid, ...(cost ? { cost } : {}), ...(aspect ? { aspect: +aspect.toFixed(4) } : {}), ticket: it.ticket, at: new Date().toISOString() },
    };
  });
  // several going to the same place follow one another, in order
  const chain = new Map<string, string>();
  editBoard(boardId, (d) => {
    items.forEach((it, i) => {
      const base = boardPlacer(boardId, it.spec.from?.cards ?? []);
      let at = it.wish ? wishPlacer(boardId, it.wish, base) : base;
      const spot = at.spots(1, aspectOf(it.spec))[0] ?? { x: 0, y: 0 };
      const key = `${at.frame ?? ''}|${at.after ?? ''}|${at.wrap ?? ''}`;
      if (!at.wrap && chain.has(key)) at = { ...at, after: chain.get(key) };
      const c = { ...cards[i], x: spot.x + (at.abs ? 0 : i * GRID_STEP), y: spot.y };
      cards[i] = c;
      putCards(boardId, d as { board: BoardItem[] }, [c], at);
      if (!at.wrap) chain.set(key, c.id);
    });
  }, { label });
  cards.forEach((c, i) => ticketCard(items[i].ticket, c.id));
  return cards.map((c) => c.id);
}
/** free boards: proposals made together step right so they do not cover each other */
const GRID_STEP = GEN_W + 20;

/** take a proposal off the board; nothing is sent (an agent waiting for it is told) */
export function discardProposal(cardId: string, why = 'the person discarded it without sending it') {
  const board = boardOfCard(cardId);
  const c = cardById(cardId);
  if (!board || !c?.proposal) return;
  ticketCancel(c.proposal.ticket, why);
  editBoard(board, (d) => {
    d.board = d.board.filter((x) => x.id !== cardId);
    for (const g of d.board) if (g.members) g.members = g.members.filter((m) => m !== cardId);
  }, { label: 'Discard a proposed generation' });
}

/** what the review dialog shows for a proposal card */
export function reviewItem(card: BoardItem, preview: Preview): BatchItem {
  const p = card.proposal!;
  return { card: card.id, spec: p.spec, preview, count: p.count, gateway: p.gateway, paid: p.paid, nowhere: [], status: 'ready', ticket: p.ticket };
}

/** open the review dialog on proposals of a board (the preview of each is asked for again: prices move) */
export async function reviewProposals(boardId: string, ids: string[], tab = 0) {
  const cards = ids.map((id) => cardById(id)).filter((c): c is BoardItem => !!c?.proposal);
  if (!cards.length) return;
  try {
    const previews = await Promise.all(cards.map((c) => fetchPreview(c.proposal!.spec)));
    pl.open(boardId);
    batch.open({ board: boardId, items: cards.map((c, i) => reviewItem(c, previews[i])) });
    batch.tab(Math.min(tab, cards.length - 1));
  } catch (e) { pl.toast(`can't show the request: ${e instanceof Error ? e.message : e}`); }
}

/** the proposals waiting on a board, in board order */
export const proposalsOn = (cards: BoardItem[]) => cards.filter((c) => c.proposal).map((c) => c.id);

/** every proposal in the project, board by board (the Jobs panel's "to approve") */
export const allProposals = (p: Pick<Project, 'plan'>) => boardsIn(p).flatMap((b) => b.board.filter((c) => c.proposal).map((card) => ({ board: b.id, card })));
