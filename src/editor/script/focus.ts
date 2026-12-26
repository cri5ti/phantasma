// One chapter at a time in the script text. The whole script stays ONE CodeMirror document (undo, ids, links, the time column and the
// storyboard sync all keep working); what is outside the chapter in view is replaced by a block that draws nothing but a slim
// "← previous chapter" / "next chapter →" bar at the edge, so only that chapter's lines are laid out and drawn. The caret cannot be
// moved into the hidden part by the keyboard or the mouse (a select-all selects the chapter); when something else puts it there
// (an undo, a link) the stage shows the chapter it is in (ScriptScreen.tsx).
// The chapter is named by the ids of its first node and of the node after it, so typing inside it, a new scene or a moved chapter
// keep it right; a missing id never hides anything (no focus: everything shows).
import { EditorSelection, EditorState, RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { nodeField } from './nodes';

export interface Focus {
  /** the node the chapter starts at */
  from: string;
  /** the node after it (null: the end of the script) */
  until: string | null;
  /** the titles on the bars at its edges (none: no bar, there is nothing there) */
  prev?: string;
  next?: string;
}

/** show only this chapter (null: the whole script) */
export const setFocus = StateEffect.define<Focus | null>();

export const focusField = StateField.define<Focus | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setFocus)) v = e.value;
    return v;
  },
});

/** the bars at the edges ask the stage to go to the neighbour chapter */
export const edgeBars = { go: (_dir: 'prev' | 'next') => {} };

/** where the caret may be: the part of the document in view (null: all of it) */
export function visibleRange(state: EditorState): { from: number; to: number } | null {
  const f = state.field(focusField, false);
  if (!f) return null;
  const { nodes } = state.field(nodeField);
  const i = nodes.findIndex((n) => n.id === f.from);
  if (i < 0) return null;
  const j = f.until ? nodes.findIndex((n) => n.id === f.until) : -1;
  // the caret may stand at the end of the chapter's last line (the newline before the next heading is not part of it)
  return { from: nodes[i].from, to: j > i ? Math.max(nodes[i].from, nodes[j].from - 1) : state.doc.length };
}

class Bar extends WidgetType {
  constructor(readonly dir: 'prev' | 'next', readonly title: string) { super(); }
  eq(o: Bar) { return o.dir === this.dir && o.title === this.title; }
  get estimatedHeight() { return 30; }
  toDOM() {
    const b = document.createElement('button');
    b.className = `sc-edge sc-edge-${this.dir}`;
    b.textContent = this.dir === 'prev' ? `← ${this.title}` : `${this.title} →`;
    b.title = this.dir === 'prev' ? 'the chapter before this one' : 'the next chapter';
    b.onclick = (e) => { e.preventDefault(); edgeBars.go(this.dir); };
    const w = document.createElement('div');
    w.className = 'sc-edge-wrap';
    w.append(b);
    return w;
  }
  ignoreEvent() { return true; }
}

function hidden(state: EditorState) {
  const f = state.field(focusField, false);
  const v = visibleRange(state);
  if (!f || !v) return RangeSet.empty as RangeSet<Decoration>;
  const out = [];
  if (v.from > 0) out.push(Decoration.replace({ block: true, widget: new Bar('prev', f.prev ?? 'previous chapter') }).range(0, v.from));
  // the tail is an INLINE replacement at the end of the last line, not a block widget after it: a line followed by a block widget trips
  // CodeMirror's DOM reader (isAtDocEnd never moves on from a widget and fills memory) as soon as that line is typed in
  if (v.to < state.doc.length) out.push(Decoration.replace({ widget: new Bar('next', f.next ?? 'next chapter') }).range(v.to, state.doc.length));
  return Decoration.set(out);
}

export const chapterFocus = [
  focusField,
  EditorView.decorations.compute([focusField, nodeField, 'doc'], (s) => hidden(s)),
  EditorView.atomicRanges.compute([focusField, nodeField, 'doc'], (s) => () => hidden(s)),
  // a selection made by hand stays in the chapter (⌘A selects the chapter, not the script)
  EditorState.transactionFilter.of((tr) => {
    const v = visibleRange(tr.startState);
    if (!v || !tr.selection || tr.docChanged || !tr.isUserEvent('select')) return tr;
    const at = (n: number) => Math.max(v.from, Math.min(v.to, n));
    if (tr.selection.ranges.every((r) => r.from >= v.from && r.to <= v.to)) return tr;
    const main = tr.selection.mainIndex;
    return [tr, { selection: EditorSelection.create(tr.selection.ranges.map((r) => EditorSelection.range(at(r.anchor), at(r.head))), main) }];
  }),
];
