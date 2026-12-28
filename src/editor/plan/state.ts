// Plan stage UI state: which board is open, the selection (shared by canvas, timeline and inspector), filters, panels.
// A tiny external store (like lyrics/state.ts); board / panel choices persist per browser.
import { useSyncExternalStore } from 'react';
import { MAIN, TIMELINE } from '../../core/plan';
import type { VerdictFilter } from '../../core/gen';
import type { BoardItem } from '../../core/types';

export interface PlanUI {
  board: string;
  sel: string[];
  /** tag filter: cards must have all / any of these */
  tags: string[];
  any: boolean;
  /** cards with any of these verdicts (`open`: generated, not judged) */
  verdicts: VerdictFilter[];
  text: string;
  side: boolean;
  inspector: boolean;
  /** the AI side panel (ideas / images) */
  ai: boolean;
  timeline: boolean;
  /** the sections selected on the plan timeline (its own selection: they are not on a board) */
  secSel: string[];
  /** a request to the plan timeline: focus this section (zoom to it, loop it) — or, the second time, go back */
  tlFocus: { id: string; n: number } | null;
  /** a card the canvas should scroll to / start editing */
  focus: { id: string; edit?: boolean; /** zoom to it (a frame) */ fit?: boolean; n: number } | null;
  toast: string | null;
}

const PERSIST: (keyof PlanUI)[] = ['board', 'side', 'inspector', 'ai', 'timeline', 'any'];
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(`mv.plan.${k}`); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };

let st: PlanUI = {
  board: load('board', MAIN), sel: [], tags: [], verdicts: [], any: load('any', false), text: '',
  side: load('side', true), inspector: load('inspector', true), ai: load('ai', false), timeline: load('timeline', true), secSel: [], tlFocus: null, focus: null, toast: null,
};
const subs = new Set<() => void>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const pl = {
  get: () => st,
  set(p: Partial<PlanUI>) {
    st = { ...st, ...p };
    for (const k of PERSIST) if (k in p) try { localStorage.setItem(`mv.plan.${k}`, JSON.stringify(p[k])); } catch { /* ignore */ }
    subs.forEach((f) => f());
  },
  /** open a board; the selection and filters belong to the board you leave */
  open(id: string) { if (id !== st.board) pl.set({ board: id, sel: [], tags: [], verdicts: [], text: '' }); },
  /** show what a reference stands for: its card on its board, or its section on the timeline */
  goTo(r: NonNullable<BoardItem['ref']>) {
    if (r.board === TIMELINE) { pl.set({ timeline: true, secSel: [r.id] }); return; }
    if (r.board !== st.board) pl.open(r.board);
    pl.set({ focus: { id: r.id, n: Date.now() } });
  },
  select(ids: string[]) { if (st.sel.length !== ids.length || st.sel.some((x, i) => x !== ids[i])) pl.set({ sel: ids }); },
  toast(m: string) { pl.set({ toast: m }); clearTimeout(toastTimer); toastTimer = setTimeout(() => pl.set({ toast: null }), 4000); },
  subscribe: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
};

/** the open canvas' view: the board point at the middle of what is on screen (set by the canvas while it is mounted) */
export const canvasView: { centre: (() => { board: string; x: number; y: number }) | null } = { centre: null };

export function usePlan<T>(sel: (s: PlanUI) => T): T {
  return useSyncExternalStore(pl.subscribe, () => sel(st));
}
