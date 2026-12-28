// The script editor that is on screen, for what changes the text from outside the stage's UI (the script_ tools):
// a change dispatched to it is in its undo history and everything that follows the text reacts as to typing.
import type { EditorView } from '@codemirror/view';

export interface LiveEditor {
  view: EditorView;
  /** hand the editor's text to doc.ts now */
  push: () => void;
  /** the `DocUI.replaced` it was built from: a different one means the editor is about to be rebuilt */
  replaced: number;
}

export let live: LiveEditor | null = null;
export const setLive = (l: LiveEditor | null) => { live = l; };
