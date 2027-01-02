// Comparing two frames side by side: a second marker on the timeline (store.compare), whose frame stands next to the
// playhead's on the player (CompareView.tsx) and in the scopes (Scopes.tsx). View state only: nothing of it is saved.
import { frameAt } from '../core/frames';
import { containerOf } from '../core/timeline';
import { outOf, store, type UIState } from './store';

export type ScopeMode = 'overlay' | 'parade' | 'time';

/** the marker's time in the open composition, or null (none, or it was set in another one) */
export const compareAt = (s: UIState): number | null => (s.compare && s.compare.comp === s.comp ? s.compare.t : null);

/** the frame the marker is on */
export function compareFrame(s: UIState): number | null {
  const t = compareAt(s);
  if (t === null) return null;
  const fps = outOf(s).fps, last = Math.max(0, Math.ceil(containerOf(s.project, s.comp).duration * fps - 1e-6) - 1);
  return Math.max(0, Math.min(last, frameAt(t, fps)));
}

export const setCompare = (t: number | null) => store.set(t === null ? { compare: null, areas: null } : { compare: { comp: store.state.comp, t: +Math.max(0, t).toFixed(3) } });
/** on with the marker at the playhead, or off */
export const toggleCompare = () => setCompare(compareAt(store.state) === null ? store.time : null);
/** the playhead goes to the marker, and the marker to where the playhead was */
export function swapCompare() {
  const t = compareAt(store.state), now = store.time;
  if (t === null) return;
  setCompare(now);
  if (store.state.areas?.first) store.set({ areas: { first: null } }); // (its side is the other one now)
  store.seek(t);
}

/** the marker's frame as last drawn, for the scopes */
export const shot = { canvas: null as HTMLCanvasElement | null, subs: new Set<() => void>() };
export const shotDrawn = () => shot.subs.forEach((f) => f());

const KEY = 'mv.scopes';
const MODES: ScopeMode[] = ['overlay', 'parade', 'time'];
let last: ScopeMode = 'overlay';
/** how the scopes were left in this browser */
export function savedScopes(): ScopeMode | null {
  try {
    const [mode, on] = (localStorage.getItem(KEY) ?? '').split(' ');
    const m = MODES.find((x) => x === mode);
    if (m) last = m;
    return m && on === 'on' ? m : null;
  } catch { return null; }
}
export function setScopes(mode: ScopeMode | null) {
  if (mode) last = mode;
  store.set({ scopes: mode });
  try { localStorage.setItem(KEY, `${last} ${mode ? 'on' : 'off'}`); } catch { /* storage off */ }
}
export const toggleScopes = () => setScopes(store.state.scopes ? null : last);
