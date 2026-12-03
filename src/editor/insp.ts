// View state of the properties panel. It lives outside the panels, so selecting another clip keeps the open groups,
// the current property, the search and the scroll position. Open groups are remembered per browser.
import { useRef, useSyncExternalStore } from 'react';

export interface InspState {
  /** the current property's row id (e.g. "p.opacity", "l.start"): the same row in every clip that has it */
  current: string | null;
  /** the arrow keys belong to the current property: the last press was inside the panel */
  armed: boolean;
  query: string;
  /** list only properties that have keyframes */
  keyed: boolean;
  /** groups the user opened / closed, by id; the others follow their default */
  open: Record<string, boolean>;
  /** rows with the modulation editor open */
  mods: Record<string, boolean>;
}

const OPEN_KEY = 'mv.insp.open';
const loadOpen = (): Record<string, boolean> => {
  try {
    const o = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}');
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
};

let state: InspState = { current: null, armed: false, query: '', keyed: false, open: loadOpen(), mods: {} };
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };

export const insp = {
  get state() { return state; },
  set(patch: Partial<InspState>) {
    if ((Object.keys(patch) as (keyof InspState)[]).every((k) => state[k] === patch[k])) return;
    state = { ...state, ...patch };
    subs.forEach((f) => f());
  },
  setOpen(id: string, v: boolean) {
    insp.set({ open: { ...state.open, [id]: v } });
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(state.open)); } catch { /* storage off */ }
  },
};

/** a slice of the panel state; the selector must return a primitive or a stored reference */
export function useInsp<T>(sel: (s: InspState) => T): T {
  const ref = useRef(sel);
  ref.current = sel;
  return useSyncExternalStore(subscribe, () => ref.current(state));
}

export const isFiltering = (s: InspState) => s.keyed || !!s.query.trim();
export const useFiltering = () => useInsp(isFiltering);

/** every word of the query appears somewhere in the row's texts */
export function matches(query: string, ...texts: string[]) {
  const hay = texts.join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
