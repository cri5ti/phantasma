// The script's storyboard in the editor: made from the script when the stage's Storyboard button is first used, then kept in step
// with the text (word delta → clip times, core/storyboardComp.ts), the registry (colours) and the ripple mode.
// It is stored as one comp per scene and a master (core/storyboardScenes.ts); everything here works on the scenes combined into one
// comp (`storyboard()`), and `commitSb` cuts an edited one back into the scenes: one `store.edit` per change, labelled
// "Storyboard · …"; bursts of typing coalesce into one step.
// Spec: design/script.md ("Storyboard", "One timeline per scene"), .ideas/storyboards1-spec.md
import { entityColor, entityNamed, type ScriptNode } from '../../core/script';
import { newStoryboard, speakerColor, syncStoryboard, type SyncOpts } from '../../core/storyboardComp';
import { applyCombined, combine, isOldStoryboard, masterOf, sceneCompOf, syncMaster } from '../../core/storyboardScenes';
import { cleanPace, extract, type Pace, type Timing } from '../../core/storyboard';
import { alignProject } from '../../core/frames';
import { settleFixed } from '../../core/storyboardOps';
import type { Comp } from '../../core/types';
import { store } from '../store';
import { getSetting, setSetting } from '../settingsStore';
import * as doc from './doc';

/** speaker → colour, from the script's registry (a speaker nobody registered yet gets a colour from the name) */
export function colorOf(speaker: string): string {
  const e = entityNamed(doc.docUI().index.registry, 'character', speaker);
  return e ? entityColor(e) : speakerColor(speaker);
}

/** the project's script timing: pauses and least lengths (Settings → Project → Lyrics → Script timing) */
export const scriptTiming = (): Timing => ({
  gapSame: getSetting('script.gapSame'), gapOther: getSetting('script.gapOther'), gapLine: getSetting('script.gapLine'),
  minLine: getSetting('script.minLine'), minAction: getSetting('script.minAction'), emptyScene: getSetting('script.emptyScene'),
});
/** the project's script pace (Settings → Project → Lyrics → Script pace, or the Script's pace button), with its timing */
export const scriptPace = (): Pace => ({ ...cleanPace({ speech: getSetting('script.paceSpeech'), reading: getSetting('script.paceReading') }), timing: scriptTiming() });
/** change the project's script pace (kept in its limits) */
export function setScriptPace(p: Partial<Pace>) {
  const n = cleanPace({ ...scriptPace(), ...p });
  setSetting('script.paceSpeech', n.speech);
  setSetting('script.paceReading', n.reading);
}

export const sbOpts = (): SyncOpts => ({ colorOf, timing: scriptTiming() });
/** the storyboard: every scene's comp laid end to end in one comp (the master's id), or undefined */
export const storyboard = (): Comp | undefined => combine(store.state.project.comps);
/** the master comp (what the preview plays: the scenes one after another) */
export const masterComp = (): Comp | undefined => masterOf(store.state.project.comps);
/** a scene's own comp (what Edit opens for it) */
export const sceneComp = (node: string): Comp | undefined => sceneCompOf(store.state.project.comps, node);

/** the storyboard is `next` now (a combined comp): cut into its scenes and written, one undo step. False when nothing changed. */
export function commitSb(next: Comp, label: string, merge?: string): boolean {
  const comps = store.state.project.comps ?? [];
  let out = comps;
  try { out = applyCombined(comps, next); } catch (e) { console.error('storyboard write failed', e); return false; }
  if (out === comps) return false;
  // the store puts every edited comp on the frame grid and the master places the scenes again (its edit rules): what only differed by
  // that (the scenes cut back with their times rounded, which the grid puts back where they were) is no change, and makes no undo step
  const p = store.state.project;
  const grid = syncMaster(p, alignProject({ ...p, comps: out }, p)).comps ?? [];
  if (grid.length === comps.length && grid.every((c, i) => c === comps[i] || JSON.stringify(c) === JSON.stringify(comps[i]))) return false;
  store.edit((d) => { d.comps = out as typeof d.comps; }, { label, merge });
  return true;
}

/** the storyboard comp's id (the master's), made from the script if there is none yet (one `store.edit`, so one undo) */
export function ensureStoryboard(pace: Pace = scriptPace()): string | null {
  const have = storyboard();
  if (have) return have.id;
  if (doc.docUI().status !== 'ready') return null;
  const comp = newStoryboard(doc.toData().nodes, { ...sbOpts(), pace: cleanPace(pace) });
  commitSb(comp, 'Storyboard · made from the script');
  return storyboard()?.id ?? null;
}

/** a storyboard of one comp for the whole script (before scenes had their own) is cut into scenes, one undo step */
export function migrateNow(): boolean {
  const m = masterComp();
  if (!m || !isOldStoryboard(m)) return false;
  return commitSb(m, 'Storyboard · one timeline per scene');
}

/** the script as the last sync saw it (so the sync knows what was written where, timed or not) */
let last: ScriptNode[] | null = null;

/** answer the script as it is now: the comp's clips take the word delta (a no-op when nothing differs) */
export function syncNow(merge = true): boolean {
  const c = storyboard();
  if (!c || doc.docUI().status !== 'ready') return false;
  const nodes = doc.toData().nodes;
  // an empty script never wipes the storyboard: the times in it are work (a script that is still loading, text just cleared)
  if (!extract(nodes).some((s) => s.items.length) && c.layers.some((l) => l.script && l.script.line >= 0)) return false;
  let next = c;
  const prev = last;
  last = nodes;
  try { next = syncStoryboard(c, nodes, { ...sbOpts(), prev: prev ?? undefined }); } catch (e) { console.error('storyboard sync failed', e); return false; }
  if (next === c) return false;
  return commitSb(next, 'Storyboard · the script changed', merge ? 'storyboard-sync' : undefined);
}

/** the lengths that follow something else: a composition's picture is as long as the composition, a 3D scene's as its frames, and a
 *  scene nobody timed that holds only such pictures is as long as they last; and the master places the scenes as long as they are now
 *  (a scene comp made longer in Edit). One undo step per change. */
export function settleNow(): boolean {
  const c = storyboard();
  if (!c) return false;
  let next = c;
  try { next = settleFixed(c, store.state.project.comps ?? [], sbOpts()); } catch (e) { console.error('storyboard settle failed', e); return false; }
  return commitSb(next, 'Storyboard · lengths of compositions, 3D scenes and scenes', 'storyboard-fixed');
}

/** a sync that waits for its moment */
let due: ReturnType<typeof setTimeout> | undefined;
const synced = new Set<() => void>();
/** call `fn` after every sync, whether it changed the comp or not (the lines may stand elsewhere in the text); returns the stop */
export const onSync = (fn: () => void) => { synced.add(fn); return () => void synced.delete(fn); };
const run = () => { clearTimeout(due); due = undefined; syncNow(); synced.forEach((f) => f()); };
/** the sync that waits is done now (nothing waits: nothing to do) */
export const syncPending = () => { if (due !== undefined) run(); };

const SOON = 350;
/** how long the typing must rest before the storyboard follows it (Script stage) */
export const TYPING_REST = 2500;

/** keep the comp in step while the stage is open, `rest` ms after the last change of the text; returns the stop (which syncs once
 *  more: the last words typed) */
export function startSync(rest = SOON): () => void {
  migrateNow();
  const wait = (ms: number) => { clearTimeout(due); due = setTimeout(run, ms); };
  // only what the storyboard is made from counts: the script's save state is told through the same `onChange`
  let was = doc.current();
  const off = doc.onChange(() => {
    const now = doc.current();
    const text = now.text !== was.text || now.marks !== was.marks, names = now.index.registry !== was.index.registry;
    was = now;
    if (text) wait(rest); else if (names) wait(SOON);
  });
  wait(SOON);
  // the project changed (a composition got longer, a picture was moved): the lengths that follow it are worked out again
  let seen = store.state.project;
  let u: ReturnType<typeof setTimeout> | undefined;
  const offStore = store.subscribe(() => {
    if (store.state.project === seen) return;
    seen = store.state.project;
    clearTimeout(u);
    u = setTimeout(() => settleNow(), 0);
  });
  u = setTimeout(() => settleNow(), 0);
  return () => { off(); offStore(); clearTimeout(u); run(); };
}
