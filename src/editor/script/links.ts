// Where the script's links are inside the editor's text. A link ties some words to a card on the notes board (core/script.ts
// ScriptLink holds it on disk, as node-local offsets + the quote); here the words are a range that the editor maps through
// every change: typing before them moves them, typing inside keeps them, deleting all of them makes the link an orphan
// (kept, not drawn — the list shows it so it can be re-attached).
// Spec: .ideas/scripts2.md §5, design/script.md
import { type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';
import type { Placed } from '../../core/script';

/** replace every placed link (the editor was built or rebuilt) */
export const setPlaced = StateEffect.define<Placed[]>();
export const addPlaced = StateEffect.define<Placed>();
export const dropPlaced = StateEffect.define<string>();
/** a link gets other words (re-attach) */
export const movePlaced = StateEffect.define<Placed>();

export const linkField = StateField.define<Placed[]>({
  create: () => [],
  update(v, tr) {
    let out = v;
    if (tr.docChanged) {
      out = out.map((p) => {
        if (p.orphan) return p;
        const from = tr.changes.mapPos(p.from, 1), to = tr.changes.mapPos(p.to, -1);
        return to <= from ? { ...p, from, to: from, orphan: true } : { ...p, from, to };
      });
    }
    for (const e of tr.effects) {
      if (e.is(setPlaced)) out = e.value;
      else if (e.is(addPlaced)) out = [...out.filter((p) => p.id !== e.value.id), e.value];
      else if (e.is(dropPlaced)) out = out.filter((p) => p.id !== e.value);
      else if (e.is(movePlaced)) out = out.map((p) => (p.id === e.value.id ? e.value : p));
    }
    return out;
  },
});

const deco = (id: string) => Decoration.mark({ class: 'sc-linked', attributes: { 'data-link': id, title: 'tied to a note — click to show it' } });

const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    const changed = tr.docChanged || tr.effects.some((e) => e.is(setPlaced) || e.is(addPlaced) || e.is(dropPlaced) || e.is(movePlaced));
    if (!changed) return v;
    const b = new RangeSetBuilder<Decoration>();
    const ps = tr.state.field(linkField).filter((p) => !p.orphan && p.to > p.from).sort((a, b) => a.from - b.from || a.to - b.to);
    for (const p of ps) b.add(p.from, p.to, deco(p.id));
    return b.finish();
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const links: Extension = [linkField, marks];

/** the links whose words contain this position */
export const linksAt = (placed: Placed[], pos: number) => placed.filter((p) => !p.orphan && pos >= p.from && pos <= p.to);
