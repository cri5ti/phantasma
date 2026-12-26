// From another stage to an item of the Script stage: the Plan's script icon on a board leads back to the character, place,
// note page or notes it was made for. The stage opens (it is built when shown), and takes the wish when its script is ready.
import type { ScriptFrom } from '../../core/types';
import { store } from '../store';

let want: ScriptFrom | null = null;

export function openInScript(from: ScriptFrom) {
  want = from;
  store.set({ mode: 'script' });
}

/** the item to open, once (null: none asked for) */
export function takeWanted(): ScriptFrom | null {
  const w = want;
  want = null;
  return w;
}
