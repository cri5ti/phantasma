// View state of the properties panel. It lives outside the panels, so selecting another clip keeps the open groups,
// the current property, the search and the scroll position. Open groups are remembered per browser.
import { useRef, useSyncExternalStore } from 'react';

/** what is selected for copying: property rows, or effect cards (of its picture, or of its sound), of one clip or audio track */
export interface Pick {
  layer: string;
  kind: 'prop' | 'fx' | 'sfx';
  /** row ids / effect ids */
  ids: string[];
  /** where a Shift range starts */
  anchor: string;
}

export interface InspState {
  /** the current property's row id (e.g. "p.opacity", "l.start"): the same row in every clip that has it */
  current: string | null;
  /** the arrow keys belong to the current property: the last press was inside the panel */
  armed: boolean;
  /** a Ctrl / ⌘ / Shift selection of rows, or the selected effect cards (null: just the current row) */
  pick: Pick | null;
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

let state: InspState = { current: null, armed: false, pick: null, query: '', keyed: false, open: loadOpen(), mods: {} };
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

/**
 * The selection after a press on `id`: Shift takes the range from the anchor (with Ctrl / ⌘: added), Ctrl / ⌘ toggles,
 * a plain press selects just it. `list` is what is on screen, in order; `seed` counts as selected when nothing is yet
 * (the current row). null = nothing left.
 */
export function pickNext(prev: Pick | null, layer: string, kind: Pick['kind'], id: string, list: string[], mod: { toggle: boolean; range: boolean }, seed?: string | null): Pick | null {
  const was = prev?.layer === layer && prev.kind === kind ? prev : null;
  const from = seed && list.includes(seed) ? seed : null;
  if (mod.range) {
    const wanted = was?.anchor ?? from ?? id;
    const anchor = list.includes(wanted) ? wanted : id;
    const [a, b] = [list.indexOf(anchor), list.indexOf(id)].sort((x, y) => x - y);
    const range = list.slice(a, b + 1);
    return { layer, kind, anchor, ids: mod.toggle && was ? [...new Set([...was.ids, ...range])] : range };
  }
  if (!mod.toggle) return { layer, kind, anchor: id, ids: [id] };
  const base = was ? was.ids : from ? [from] : [];
  const ids = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
  return ids.length ? { layer, kind, anchor: id, ids } : null;
}

export const isFiltering = (s: InspState) => s.keyed || !!s.query.trim();
export const useFiltering = () => useInsp(isFiltering);

/** every word of the query appears somewhere in the row's texts */
export function matches(query: string, ...texts: string[]) {
  const hay = texts.join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
