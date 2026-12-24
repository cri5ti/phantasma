// What became of the requests an agent prepared (agent.ts waits on these). A prepared request is a TICKET: it waits on a
// proposal card (proposal.ts) for the person, then it is sent (and has jobs and waiting cards) or it is cancelled (the
// proposal was discarded or deleted). Tickets live in memory, but each is written on its card (the proposal, then the
// waiting card, then the result's source), so after a reload `restoreTickets` finds them again and an agent can still
// wait for one.
import type { Expect, GenWhat } from '../../../core/gen';

export interface Ticket {
  id: string;
  /** where the person confirms it */
  via: 'bar' | 'batch';
  what: GenWhat;
  board: string;
  /** the prompt as the agent wrote it (a line to tell requests apart) */
  prompt: string;
  /** requests this ticket makes (count) */
  count: number;
  paid: boolean;
  /** how long it is expected to take, from the earlier ones like it */
  expect?: Expect;
  state: 'awaiting' | 'sent' | 'cancelled';
  /** why it was cancelled */
  why?: string;
  /** the last time sending it failed (the person can try again, so it stays awaiting) */
  error?: string;
  /** the jobs it made, and the waiting cards that show them (same order) */
  jobs: string[];
  cards: string[];
  /** the proposal card it waits on, until it is sent */
  card?: string;
}

const tickets = new Map<string, Ticket>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let n = 0;

export const subscribeTickets = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
export const ticketOf = (id: string) => tickets.get(id);
export const allTickets = () => [...tickets.values()];

/** tickets as their cards say after a reload (ids kept); those already known stay as they are */
export function restoreTickets(list: Ticket[]) {
  let changed = false;
  for (const t of list) if (!tickets.has(t.id)) { tickets.set(t.id, t); changed = true; }
  if (changed) emit();
}

export function newTicket(t: Pick<Ticket, 'via' | 'what' | 'board' | 'prompt' | 'count' | 'paid' | 'expect' | 'card'>): Ticket {
  const k: Ticket = { ...t, id: `req${++n}-${Math.random().toString(36).slice(2, 6)}`, state: 'awaiting', jobs: [], cards: [] };
  tickets.set(k.id, k);
  // a page that stays open for days must not collect them: keep the last 60
  if (tickets.size > 60) for (const id of [...tickets.keys()].slice(0, tickets.size - 60)) tickets.delete(id);
  emit();
  return k;
}

const set = (id: string | undefined, p: Partial<Ticket>) => {
  const t = id ? tickets.get(id) : undefined;
  if (!t) return;
  tickets.set(id!, { ...t, ...p });
  emit();
};

/** the person sent it: these are its jobs and cards */
export const ticketSent = (id: string | undefined, jobs: string[], cards: string[]) => set(id, { state: 'sent', jobs, cards, error: undefined, card: undefined });
/** it waits on this proposal card */
export const ticketCard = (id: string | undefined, card: string) => set(id, { card });
/** sending failed (the request stays open: the person may try again) */
export const ticketError = (id: string | undefined, error: string) => { if (id && tickets.get(id)?.state === 'awaiting') set(id, { error }); };
/** it will not be sent */
export function ticketCancel(id: string | undefined, why: string) { if (id && tickets.get(id)?.state === 'awaiting') set(id, { state: 'cancelled', why }); }
/** every request still waiting for the person (on one screen) is off */
export function cancelAwaiting(via: Ticket['via'], why: string) {
  for (const t of tickets.values()) if (t.via === via && t.state === 'awaiting') ticketCancel(t.id, why);
}
