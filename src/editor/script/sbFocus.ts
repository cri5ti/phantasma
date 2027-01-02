// "Show in the storyboard": the Storyboard stage opened on one scene (or the whole script). Kept apart from the stage itself, so the
// Edit timeline's switcher can call it without loading the script's modules: the choice is remembered where the stage reads it, and
// a stage already on screen hears it as an event.
import { store } from '../store';

export const SB_FOCUS_EVENT = 'mv-storyboard-focus';

/** asked for while the stage was not on screen: the stage takes it once it has its sections (to put the playhead there) */
let pending: { node?: string } | null = null;
export const takePending = (): { node?: string } | null => { const p = pending; pending = null; return p; };

/** the Storyboard stage, showing the scene `node` (none: the whole script) */
export function showInStoryboard(node?: string): void {
  try {
    localStorage.setItem('mv.storyboard.scope', node ? 'scene' : 'script');
    if (node) localStorage.setItem('mv.storyboard.focus', node);
  } catch { /* ignore */ }
  pending = { node };
  window.dispatchEvent(new CustomEvent(SB_FOCUS_EVENT, { detail: { node } }));
  store.set({ mode: 'storyboard' });
}
