// What this browser remembers about how the stages look (panel sizes, zooms, what is folded or shown), cleared by
// Settings → General → Interface → Reset view state. Only the look: what holds work or a choice stays (the last
// transition, tool values, filters and sorting, render choices, the open board or file, snap / grid switches, tips).
// A new remembered size or zoom belongs here too.
import { stopViewSync } from './viewState';

/** whole families: every key that starts with one of these */
const VIEW_PREFIXES = [
  'mv.pane.', //         every splitter / grip (Resizer.tsx usePersistedSize)
  'mv.view.', //         per project: the stage, the playhead, the timeline's zoom and scroll (viewState.ts)
  'mv.plan.view.', //    each board's pan and zoom (plan/Canvas.tsx)
  'mv.fe.views.', //     the morph editor's views (feViews.ts)
  'mv.treepick.', //     folded branches of the tree pickers (TreePick.tsx)
  'mv.3d.freecam', //    where the free camera stands, per project page (scene3d/state.ts)
];

/** single keys */
const VIEW_KEYS = [
  // Edit
  'mv.tl.trackH', 'mvgen.tl.hidden', 'mvgen.tl.cuesOpen', 'mv.tl.lyricsWords', 'mv.side.off', 'mv.insp.open',
  'mv.media.mode', 'mv.media.view', 'mv.media.preview',
  // Plan
  'mv.plan.side', 'mv.plan.inspector', 'mv.plan.ai', 'mv.plan.timeline', 'mv.plan.collapsed', 'mv.plan.tl.view', 'mv.plan.tl.cuesOpen',
  // Script and Storyboard
  'mv.script.zoom', 'mv.script.notes', 'mv.script.outline', 'mv.script.outline.shut', 'mv.script.index.open', 'mv.script.page.board',
  'mv.script.sb', 'mv.script.sb.pv', 'mv.script.sb.pps', 'mv.script.sb.w2', 'mv.script.sb.hide',
  'mv.storyboard.focus', 'mv.storyboard.scope',
  // Lyrics
  'mv.lx.zoom', 'mv.lx.chat', 'mv.lx.lanes',
  // DAW and Wave
  'mv.daw.pps', 'mv.daw.trackH', 'mv.daw.waveZoom', 'mv.wave.vzoom',
  // morph editor
  'mv.fe.split', 'mv.me.side', 'mv.me.matteBar', 'mv.me.flowBar',
];

/** forget the remembered view of every stage (takes effect on the next reload); returns how many keys went */
export function resetViewState(): number {
  let n = 0;
  try {
    const all = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k);
    for (const k of all) {
      if (VIEW_KEYS.includes(k) || VIEW_PREFIXES.some((p) => k.startsWith(p))) { localStorage.removeItem(k); n++; }
    }
  } catch { /* storage off */ }
  stopViewSync(); // or the open project's view is written back when the page goes
  return n;
}

/** the how-to tips show again, each the next time its tool is used (toast.tsx tip) */
export function resetTips(): number {
  let n = 0;
  try {
    const all = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k);
    for (const k of all) if (k.startsWith('mv.tip.')) { localStorage.removeItem(k); n++; }
  } catch { /* storage off */ }
  return n;
}
