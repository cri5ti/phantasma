// `/` at the start of a line: the script's commands (.ideas/scripts2.md §4). Each inserts a Fountain element, with a
// placeholder selected, a blank line above it where the format needs one. Skills (`/video_gen`…) join this menu in a later phase.
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { type EditorView } from '@codemirror/view';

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

function source(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\/\w*/);
  if (!m) return null;
  if (m.from !== ctx.state.doc.lineAt(m.from).from) return null;
  return {
    from: m.from,
    validFor: /^\/\w*$/,
    options: COMMANDS.map((c, i) => ({ label: `/${c.name}`, detail: c.detail, boost: COMMANDS.length - i, apply: (view: EditorView, _c: unknown, from: number, to: number) => run(view, c, from, to) })),
  };
}

export const slashMenu = autocompletion({ override: [source], icons: false, activateOnTyping: true, defaultKeymap: true });
