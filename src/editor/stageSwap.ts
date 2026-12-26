// Tab flips between the last two stages used (Plan ↔ Edit until two others have been). The Render screen is not a stage
// of its own here: it hands back to the one it was opened over (RenderScreen.tsx), so it never counts as "the last one".
import { store, type Mode } from './store';

let base: Mode | null = null;
let last: Mode | null = null;

/** follow the open stage (once, at boot — the store exists by then) */
export function trackStages(): () => void {
  base = store.state.mode === 'render' ? null : store.state.mode;
  return store.subscribe(() => {
    const m = store.state.mode;
    if (m === 'render' || m === base) return;
    if (base) last = base;
    base = m;
  });
}

/** the stage Tab goes to from `from`: the one used before this one, else Plan (Edit when already on Plan) */
export function otherStage(from: Mode): Mode {
  if (last && last !== from) return last;
  return from === 'plan' ? 'edit' : 'plan';
}

export function swapStage() {
  store.set({ mode: otherStage(store.state.mode) });
}
