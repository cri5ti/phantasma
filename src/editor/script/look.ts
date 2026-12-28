// The Script stage's look: every line of the script gets the classes and colour variables of its element (chapter, scene
// heading, action, character cue, dialogue…), and a few marks inside lines (INT / EXT, time of day, a cue's name and
// extension, notes, mentions of the cast). The fonts and spacing are CSS (script.css, `.sc-look-*`); this only says what is what.
// Spec: .ideas/scripts2.md §3.7
import { type EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';
import { classify, detect, hueOf, NOTE_RE, type Line } from '../../core/fountain';

/** the colour of a name (a character) or a place; the registry will give an own colour later */
export const nameColor = (name: string) => `hsl(${hueOf(name)} 62% 68%)`;
export const placeColor = (name: string) => `hsl(${hueOf(name)} 48% 56%)`;

/** the registry's colours (by written name, aliases included); a name the registry does not know yet gets the derived one */
export interface Colors { chars: Map<string, string>; places: Map<string, string> }
export const setColors = StateEffect.define<Colors>();
const colors = StateField.define<Colors>({
  create: () => ({ chars: new Map(), places: new Map() }),
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setColors)) return e.value; return v; },
});
const charCol = (c: Colors, n: string) => c.chars.get(n.toUpperCase()) ?? nameColor(n);
const placeCol = (c: Colors, n: string) => c.places.get(n.toUpperCase()) ?? placeColor(n);

const lineDeco = (cls: string, style?: string, attrs?: Record<string, string>) =>
  Decoration.line({ attributes: { class: cls, ...(style ? { style } : {}), ...(attrs ?? {}) } });
const mark = (cls: string, style?: string, title?: string) => Decoration.mark({ class: cls, ...(style || title ? { attributes: { ...(style ? { style } : {}), ...(title ? { title } : {}) } } : {}) });

interface M { from: number; to: number; deco: Decoration }

/** the places of the headings, as they may be written in the text (longest first; ' or ’) */
const placesRe = (names: string[]) => (names.length
  ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]")).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  : null);

function build(state: EditorState): DecorationSet {
  const text = state.doc.toString();
  const col = state.field(colors);
  const lines = classify(text);
  const found = detect(text);
  const cast = found.characters.map((c) => c.name);
  const placeRe = placesRe(found.locations.map((p) => p.name));
  const castRe = cast.length ? new RegExp(`\\b(${[...cast].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi') : null;
  const b = new RangeSetBuilder<Decoration>();
  let scene: { color: string; tod?: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l: Line = lines[i];
    const ln = state.doc.line(i + 1);
    if (l.kind === 'chapter') scene = null;
    else if (l.kind === 'heading') scene = { color: placeCol(col, l.places?.[0]?.name ?? l.place ?? l.title ?? ''), tod: l.tod };
    const cls = ['sc-l', `sc-k-${l.kind}`];
    let style = '';
    if (scene && l.kind !== 'chapter') { cls.push('sc-in'); style += `--sc:${scene.color};`; }
    if (l.speaker) style += `--ec:${charCol(col, l.speaker)};`;
    const attrs: Record<string, string> = {};
    if (l.kind === 'heading') {
      if (l.tod) attrs['data-tod'] = /NIGHT|DUSK|EVENING/.test(l.tod) ? 'night' : /DAY|MORNING|NOON|AFTERNOON/.test(l.tod) ? 'day' : /DAWN|SUNRISE/.test(l.tod) ? 'dawn' : 'other';
      if (l.ie) attrs['data-ie'] = l.ie;
    }
    b.add(ln.from, ln.from, lineDeco(cls.join(' '), style || undefined, attrs));
    if (l.kind === 'blank' || l.kind === 'boneyard' || !ln.length) continue;
    const ms: M[] = [];
    const add = (a: number, z: number, d: Decoration) => { if (z > a) ms.push({ from: ln.from + a, to: ln.from + z, deco: d }); };
    if (l.kind === 'heading') {
      if (l.text.startsWith('.') && !l.text.startsWith('..')) add(0, 1, mark('sc-hash')); // a forced heading's dot
      if (l.prefix) add(l.prefix[0], l.prefix[1], mark('sc-ie', undefined, 'double-click to change INT / EXT'));
      for (const p of l.places ?? []) add(p.at[0], p.at[1], mark('sc-place', `--sc:${placeCol(col, p.name)}`, 'F2 — rename this place everywhere'));
      if (l.todAt) add(l.todAt[0], l.todAt[1], mark('sc-tod', undefined, 'double-click to change the time of day'));
    } else if (l.kind === 'character') {
      if (l.nameAt) add(l.nameAt[0], l.nameAt[1], mark('sc-name', `color:var(--ec)`, 'F2 — rename this character everywhere'));
      if (l.extAt) add(l.extAt[0], l.extAt[1], mark('sc-ext'));
    } else if (l.kind === 'chapter') {
      const h = /^#+\s*/.exec(l.text);
      if (h) add(0, h[0].length, mark('sc-hash'));
    } else if (l.kind === 'lyric') add(0, 1, mark('sc-tilde'));
    // notes, and the places and cast named in action and speech
    const notes: [number, number][] = [];
    for (const m of l.text.matchAll(NOTE_RE)) { notes.push([m.index!, m.index! + m[0].length]); add(m.index!, m.index! + m[0].length, mark('sc-note')); }
    const named: [number, number][] = [];
    if (placeRe && (l.kind === 'action' || l.kind === 'dialogue' || l.kind === 'lyric' || l.kind === 'synopsis')) {
      for (const m of l.text.matchAll(placeRe)) {
        const a = m.index!, z = a + m[0].length;
        if (notes.some(([x, y]) => a < y && z > x)) continue;
        if (!/\s/.test(m[0]) && !/^\p{Lu}/u.test(m[0])) continue; // "the car" is not the place CAR
        named.push([a, z]);
        add(a, z, mark('sc-pment', `--pc:${placeCol(col, m[0].replace(/’/g, "'"))}`));
      }
    }
    if (castRe && (l.kind === 'action' || l.kind === 'dialogue' || l.kind === 'lyric' || l.kind === 'synopsis')) {
      for (const m of l.text.matchAll(castRe)) {
        const a = m.index!, z = a + m[0].length;
        if (notes.some(([x, y]) => a >= x && z <= y) || named.some(([x, y]) => a < y && z > x)) continue;
        add(a, z, mark('sc-ment', `--ec:${charCol(col, m[0])}`));
      }
    }
    ms.sort((x, y) => x.from - y.from || x.to - y.to);
    for (const m of ms) b.add(m.from, m.to, m.deco);
  }
  return b.finish();
}

const field = StateField.define<DecorationSet>({
  create: build,
  update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setColors)) ? build(tr.state) : v),
  provide: (f) => EditorView.decorations.from(f),
});

export const scriptLook: Extension = [colors, field, EditorView.darkTheme.of(true)];
