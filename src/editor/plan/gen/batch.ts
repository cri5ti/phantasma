// The review of prepared picture / video requests (an agent's proposals, proposal.ts): one dialog (BatchDialog.tsx) with a
// tab for each, sent each by itself or all at once. The requests themselves wait on their proposal cards: closing the
// dialog leaves them there (to send later from the card); discarding removes them. A tiny external store like state.ts.
import { useSyncExternalStore } from 'react';
import type { GenSpec, Preview } from '../../../core/gen';

export interface BatchItem {
  /** the proposal card this is */
  card: string;
  spec: GenSpec;
  preview: Preview;
  /** requests to make from this one (each its own card, each paid for) */
  count: number;
  /** the gateway's name, as the waiting cards say it */
  gateway: string;
  paid: boolean;
  /** references in the words that point nowhere */
  nowhere: string[];
  status: 'ready' | 'sending' | 'sent' | 'error' | 'discarded';
  error?: string;
  /** the agent's request this is (outcome.ts) */
  ticket?: string;
}

export interface Batch { board: string; items: BatchItem[]; tab: number }

let st: Batch | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const useBatch = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => st);

export const batch = {
  get: () => st,
  open(b: Omit<Batch, 'tab'>) { st = { ...b, tab: 0 }; emit(); },
  tab(i: number) { if (st) { st = { ...st, tab: i }; emit(); } },
  /** more for the one open: they go after its tabs (the first of them shown); one already there is not added twice */
  add(items: BatchItem[]) { if (!st) return; const fresh = items.filter((it) => !st!.items.some((x) => x.card === it.card)); st = { ...st, items: [...st.items, ...fresh], tab: st.items.length }; emit(); },
  patch(i: number, p: Partial<BatchItem>) { if (st) { st = { ...st, items: st.items.map((x, j) => (j === i ? { ...x, ...p } : x)) }; emit(); } },
  /** closing leaves what was not sent on its card, to send (or discard) later */
  close() { st = null; emit(); },
};

/** can this one be sent (as it is: the checks of the preview found no error) */
export const sendable = (it: BatchItem) => (it.status === 'ready' || it.status === 'error') && !it.preview.errors.length && !!(it.spec.prompt.trim() || it.spec.refs.some((r) => r.role !== 'off'));
