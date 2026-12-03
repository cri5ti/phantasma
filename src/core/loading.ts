// What is still loading in the background, for the editor's load bar (editor/LoadBar.tsx). Loaders report here;
// nothing waits on it (a render ignores it). Counts run per busy spell: from the first load until all have been idle
// for a moment, so loads that follow each other (a mesh, then its pictures, then their flow) read as one.

export interface LoadingState { active: number; done: number; total: number; what: string[] }

const SPELL_GAP = 600;
const open = new Map<string, number>();
let active = 0, done = 0, total = 0, idleAt = 0;
let state: LoadingState = { active, done, total, what: [] };
const subs = new Set<() => void>();
let pending = false;

function changed() {
  state = { active, done, total, what: [...open.keys()] };
  if (pending) return;
  pending = true;
  // deferred: loads often start while React is rendering, where a subscriber must not set state
  setTimeout(() => { pending = false; subs.forEach((f) => f()); });
}

/** a load of this kind ("pictures", "audio analysis") began; call the result when it ends (either way) */
export function loadStarted(what: string): () => void {
  if (!active && Date.now() - idleAt > SPELL_GAP) done = total = 0;
  active++; total++;
  open.set(what, (open.get(what) ?? 0) + 1);
  changed();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active--; done++;
    const n = open.get(what)! - 1;
    if (n) open.set(what, n); else open.delete(what);
    if (!active) idleAt = Date.now();
    changed();
  };
}

/** report a promise as a load of this kind; returns it unchanged */
export function tracked<T>(what: string, p: Promise<T>): Promise<T> {
  const end = loadStarted(what);
  p.then(end, end);
  return p;
}

export const loadingState = () => state;
export const subscribeLoading = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
