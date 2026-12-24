// The script's storyboard comp in the editor: made from the script when the stage's Storyboard button is first used,
// then kept in step with the text (word delta → clip times, core/storyboardComp.ts), the registry (colours) and the
// ripple mode. One `store.edit` per change, labelled "Storyboard · …"; bursts of typing coalesce into one step.
// Spec: design/script.md ("Storyboard"), .ideas/storyboards1-spec.md
import { entityColor, entityNamed } from '../../core/script';
import { newStoryboard, speakerColor, storyboardOf, syncStoryboard, type SyncOpts } from '../../core/storyboardComp';
import { cleanPace, extract, type Pace } from '../../core/storyboard';
import { store } from '../store';
import * as doc from './doc';

/** speaker → colour, from the script's registry (a speaker nobody registered yet gets a colour from the name) */
export function colorOf(speaker: string): string {
  const e = entityNamed(doc.docUI().index.registry, 'character', speaker);
  return e ? entityColor(e) : speakerColor(speaker);
}

export const sbOpts = (): SyncOpts => ({ colorOf });
export const storyboard = () => storyboardOf(store.state.project);

/** the storyboard comp's id, made from the script if there is none yet (one `store.edit`, so one undo) */
export function ensureStoryboard(pace?: Pace): string | null {
  const have = storyboard();
  if (have) return have.id;
  if (doc.docUI().status !== 'ready') return null;
  const comp = newStoryboard(doc.toData().nodes, { ...sbOpts(), pace: pace ? cleanPace(pace) : undefined });
  store.edit((d) => { (d.comps ??= []).push(comp); }, { label: 'Storyboard · made from the script' });
  return comp.id;
}

/** answer the script as it is now: the comp's clips take the word delta (a no-op when nothing differs) */
export function syncNow(merge = true): boolean {
  const c = storyboard();
  if (!c || doc.docUI().status !== 'ready') return false;
  const nodes = doc.toData().nodes;
  // an empty script never wipes the storyboard: the times in it are work (a script that is still loading, text just cleared)
  if (!extract(nodes).some((s) => s.items.length) && c.layers.some((l) => l.script && l.script.line >= 0)) return false;
  let next = c;
  try { next = syncStoryboard(c, nodes, sbOpts()); } catch (e) { console.error('storyboard sync failed', e); return false; }
  if (next === c) return false;
  store.edit((d) => {
    const i = d.comps?.findIndex((x) => x.id === c.id) ?? -1;
    if (i >= 0) d.comps![i] = next;
  }, { label: 'Storyboard · the script changed', merge: merge ? 'storyboard-sync' : undefined });
  return true;
}

/** keep the comp in step while the stage is open; returns the stop (which syncs once more: the last words typed) */
export function startSync(): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { clearTimeout(t); t = setTimeout(() => syncNow(), 350); };
  const off = doc.onChange(soon);
  soon();
  return () => { off(); clearTimeout(t); syncNow(); };
}
