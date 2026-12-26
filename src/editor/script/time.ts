// The estimated time column of the Script stage: beside the text, at the first line of every chapter, scene, dialogue line
// and action paragraph, the second at which it would start if the script were spoken and read at the pace chosen. Read
// only until a storyboard exists: it shows what `core/storyboard.ts` estimates (the first timing a storyboard would be
// seeded with), and once the storyboard comp exists, the comp's own times (`layoutFromComp`). Click a time to type another
// (`onPick`; the stage makes the storyboard if there is none). An action paragraph nobody timed shows "-", dimmed.
// The column shows durations only (where something starts follows from what is before it).
// Spec: .ideas/storyboards1-spec.md §4.1 (SB0)
import { RangeSet, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, gutter, GutterMarker } from '@codemirror/view';
import { shortClock as clock, extract, marks, seed, type Layout, type Mark, type Pace } from '../../core/storyboard';
import type { ScriptNode } from '../../core/script';

class TimeMarker extends GutterMarker {
  constructor(readonly m: Mark) { super(); }
  eq(o: TimeMarker) { return o.m.kind === this.m.kind && o.m.t === this.m.t && o.m.dur === this.m.dur && o.m.label === this.m.label && o.m.set === this.m.set && o.m.node === this.m.node && o.m.index === this.m.index; }
  toDOM() {
    const { kind, t, dur, label } = this.m;
    const e = document.createElement('div');
    e.className = `sc-tm sc-tm-${kind}${this.m.set ? '' : ' sc-tm-unset'}`;
    const b = document.createElement('b');
    // how long it lasts: a chapter, a scene, a line of dialogue, an action paragraph (the start is not shown: it follows from what is before)
    b.textContent = this.m.set ? clock(dur) : '-';
    e.append(b);
    const name = kind === 'chapter' ? label || 'chapter' : kind === 'scene' ? label || 'scene' : kind === 'action' ? 'action' : kind === 'label' ? 'label' : label || kind;
    e.title = !this.m.set ? 'an action paragraph has no time until you give it one: click to type how long it lasts, and it becomes a block in the storyboard\'s Action column'
      : `${name}: lasts ${clock(dur)} (starts at ${clock(t)}${kind === 'scene' || kind === 'chapter' ? ', calculated' : ''}) · click to type how long`;
    return e;
  }
}

/** the marks of a layout on a text (null: none) */
export const setTimes = StateEffect.define<Mark[] | null>();

const field = StateField.define<RangeSet<TimeMarker>>({
  create: () => RangeSet.empty,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setTimes)) continue;
      if (!e.value) { v = RangeSet.empty; continue; }
      const b = new RangeSetBuilder<TimeMarker>();
      const doc = tr.state.doc;
      const seen = new Set<number>();
      for (const m of [...e.value].sort((x, y) => x.line - y.line)) {
        if (m.line < 0 || m.line >= doc.lines || seen.has(m.line)) continue; // a chapter and its first item can share a line: the first wins
        seen.add(m.line);
        b.add(doc.line(m.line + 1).from, doc.line(m.line + 1).from, new TimeMarker(m));
      }
      v = b.finish();
    }
    return v;
  },
});

/** the time column: how long each chapter, scene, line and paragraph lasts. `onPick` hears a click on one (the mark, and the box
 *  to put an input over). */
export const timeColumn = (onPick: (m: Mark, box: DOMRect) => void): Extension => [field, gutter({
  class: 'sc-timecol',
  markers: (v) => v.state.field(field),
  initialSpacer: () => new TimeMarker({ line: 0, kind: 'scene', t: 3599, dur: 3599, node: '', index: -1, set: true }),
  domEventHandlers: {
    mousedown(view, line, ev) {
      if ((ev as MouseEvent).button !== 0) return false;
      let hit: Mark | undefined;
      view.state.field(field).between(line.from, line.from, (_a, _b, v) => { hit = v.m; return false; });
      if (!hit) return false;
      const tg = ev.target as HTMLElement | null;
      const el = tg?.closest('.sc-tm b, .sc-tm') as HTMLElement | null;
      if (!el) return false;
      onPick(hit, el.getBoundingClientRect());
      ev.preventDefault();
      return true;
    },
  },
})];

/** show the times of a layout (null: clear) and hand the layout back for the outline and the total */
export function showLayout(view: EditorView, layout: Layout | null): Layout | null {
  view.dispatch({ effects: setTimes.of(layout ? marks(layout) : null) });
  return layout;
}

/** the script's estimate at a pace, before any storyboard exists */
export const estimateOf = (nodes: ScriptNode[], pace: Pace): Layout => seed(extract(nodes), pace);
