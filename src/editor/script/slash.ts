// `/` at the start of a line: the script's commands (.ideas/scripts2.md §4). Each inserts a Fountain element, with a
// placeholder selected, a blank line above it where the format needs one. Skills (`/video_gen`…) join this menu in a later phase.
// `/character` goes on to a list of the characters, nearest first (`castFrom`); `/character jo` narrows it.
import { autocompletion, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { type EditorView } from '@codemirror/view';
import { classify } from '../../core/fountain';
import { docUI } from './doc';

interface Cmd { name: string; detail: string; template: string; select?: string; blankAbove?: boolean }

const COMMANDS: Cmd[] = [
  { name: 'scene', detail: 'scene heading', template: 'INT. LOCATION - DAY', select: 'LOCATION', blankAbove: true },
  { name: 'character', detail: 'character cue, then the speech', template: 'CHARACTER\n', select: 'CHARACTER', blankAbove: true },
  { name: 'chapter', detail: 'chapter / song section heading', template: '# CHAPTER', select: 'CHAPTER', blankAbove: true },
  { name: 'beat', detail: 'one-line synopsis', template: '= ' },
  { name: 'note', detail: 'a note in the text', template: '[[]]', select: '' },
  { name: 'transition', detail: 'CUT TO:', template: 'CUT TO:', blankAbove: true },
  { name: 'title', detail: 'centered title', template: '> TITLE <', select: 'TITLE' },
  { name: 'action', detail: 'a label over the picture: a centered line the storyboard shows (he stands up)', template: '> label <', select: 'label', blankAbove: true },
  { name: 'lyrics', detail: 'a sung line', template: '~ ' },
];

function run(view: EditorView, c: Cmd, from: number, to: number) {
  const line = view.state.doc.lineAt(from);
  const above = line.number > 1 ? view.state.doc.line(line.number - 1).text.trim() !== '' : false;
  const pre = c.blankAbove && above ? '\n' : '';
  const insert = pre + c.template;
  let anchor = from + insert.length, head = anchor;
  if (c.select !== undefined) {
    const at = c.select === '' ? c.template.indexOf(']]') : c.template.indexOf(c.select);
    anchor = from + pre.length + at; head = anchor + c.select.length;
  }
  view.dispatch({ changes: { from, to, insert }, selection: { anchor, head }, userEvent: 'input.complete' });
}

export type CastGroup = 'This chapter' | 'Earlier' | 'Later' | 'No lines yet';
const GROUPS: CastGroup[] = ['This chapter', 'Earlier', 'Later', 'No lines yet'];

/** the characters as seen from line `at` (0-based): the ones of its chapter first, then those of the chapters before, then after,
 *  then the known ones who never speak. In each group the latest cue above comes first, then the nearest one below. */
export function castFrom(text: string, at: number, known: { name: string; aliases: string[] }[] = []): { name: string; group: CastGroup }[] {
  const lines = classify(text);
  let start = 0, end = lines.length;
  for (let i = Math.min(at, lines.length - 1); i >= 0; i--) if (lines[i].kind === 'chapter') { start = i; break; }
  for (let i = at + 1; i < lines.length; i++) if (lines[i].kind === 'chapter') { end = i; break; }
  const seen = new Set<string>();
  const out: { name: string; group: CastGroup }[] = [];
  const add = (i: number, group: CastGroup) => {
    const l = lines[i];
    if (l.kind !== 'character' || !l.speaker || !l.nameAt || seen.has(l.speaker)) return;
    seen.add(l.speaker);
    // a name forced with @ (McAVOY) is only a cue with its @
    out.push({ name: (l.text.startsWith('@') ? '@' : '') + l.text.slice(...l.nameAt), group });
  };
  for (let i = Math.min(at, lines.length) - 1; i >= start; i--) add(i, 'This chapter');
  for (let i = at + 1; i < end; i++) add(i, 'This chapter');
  for (let i = start - 1; i >= 0; i--) add(i, 'Earlier');
  for (let i = end; i < lines.length; i++) add(i, 'Later');
  for (const k of known) if (![k.name, ...k.aliases].some((n) => seen.has(n.toUpperCase()))) out.push({ name: k.name, group: 'No lines yet' });
  return out;
}

const cue = (name: string): Cmd => ({ name: 'character', detail: '', template: `${name}\n`, blankAbove: true });
const castAt = (ctx: { state: CompletionContext['state'] }, pos: number) =>
  castFrom(ctx.state.doc.toString(), ctx.state.doc.lineAt(pos).number - 1, docUI().index.registry.filter((e) => e.kind === 'character'));

/** `/character` or `/character jo`: whose line it is */
function characters(ctx: CompletionContext, from: number, typed: string): CompletionResult | null {
  const q = typed.trim().toUpperCase();
  const cast = castAt(ctx, from);
  // a word of the name starts with what is typed
  const hits = cast.filter((c) => { const n = c.name.replace(/^@/, '').toUpperCase(); return n.startsWith(q) || n.split(/[\s.'-]+/).some((w) => w.startsWith(q)); });
  const options: Completion[] = hits.map((c) => ({
    label: c.name.replace(/^@/, ''), section: { name: c.group, rank: GROUPS.indexOf(c.group) },
    apply: (view, _c, f, t) => run(view, cue(c.name), f, t),
  }));
  if (!cast.some((c) => c.name.replace(/^@/, '').toUpperCase() === q)) options.push({
    label: q ? `New character: ${q}` : 'New character…', section: { name: 'New', rank: GROUPS.length },
    apply: (view, _c, f, t) => run(view, q ? cue(q) : COMMANDS.find((c) => c.name === 'character')!, f, t),
  });
  return { from, filter: false, options }; // no validFor: asked again at every key
}

function source(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = ctx.state.sliceDoc(line.from, ctx.pos);
  const ch = /^\/character(?:\s+(.*))?$/i.exec(before);
  if (ch) return characters(ctx, line.from, ch[1] ?? '');
  if (!/^\/\w*$/.test(before)) return null;
  return {
    from: line.from,
    validFor: (t) => /^\/\w*$/.test(t) && !/^\/character$/i.test(t),
    options: COMMANDS.map((c, i) => ({
      label: `/${c.name}`, detail: c.detail, boost: COMMANDS.length - i,
      apply: (view: EditorView, _c: unknown, from: number, to: number) => {
        if (c.name !== 'character' || !castAt(view, from).length) return run(view, c, from, to);
        const insert = '/character ';
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
        startCompletion(view);
      },
    })),
  };
}

export const slashMenu = autocompletion({ override: [source], icons: false, activateOnTyping: true, defaultKeymap: true });
