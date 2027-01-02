// The markdown editor of the pages (a character, a place, a note): CodeMirror 6 with the markdown parser, and a live preview —
// the text is styled where it stands (headings sized, bold, italic, code, quotes, lists with bullets, checkboxes, links, rules,
// tables drawn as tables, pictures drawn in place), and the marks (`#`, `**`, `` ` ``, `[](…)`) are hidden except on the line or
// inside the element the caret is in. What is stored is plain markdown: nothing here changes the text, only how it looks.
// A picture pasted or dropped is written to the project (script/img/, server/scriptApi.ts) and goes in as `![](img/<file>)`.
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, Facet, type EditorState, type Extension, type Range, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, placeholder, WidgetType } from '@codemirror/view';
import { task } from '../mediaActions';
import { asStorable, clipboardMedia } from '../pasteMedia';

const HIDE = Decoration.replace({});
const dim = Decoration.mark({ class: 'md-mark' });

class Bullet extends WidgetType {
  constructor(readonly text: string, readonly width: number, readonly ordered: boolean) { super(); }
  eq(o: Bullet) { return o.text === this.text && o.width === this.width && o.ordered === this.ordered; }
  toDOM() {
    const s = document.createElement('span');
    s.className = `md-bullet ${this.ordered ? 'num' : ''}`;
    s.style.width = `${this.width}em`;
    s.textContent = this.text;
    return s;
  }
}
class Check extends WidgetType {
  constructor(readonly done: boolean) { super(); }
  eq(o: Check) { return o.done === this.done; }
  toDOM(view: EditorView) {
    const b = document.createElement('input');
    b.type = 'checkbox';
    b.checked = this.done;
    b.className = 'md-check';
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const at = view.posAtDOM(b);
      const cur = view.state.sliceDoc(at, at + 3);
      if (/^\[[ xX]\]$/.test(cur)) view.dispatch({ changes: { from: at + 1, to: at + 2, insert: /x/i.test(cur) ? ' ' : 'x' } });
    });
    return b;
  }
  ignoreEvent() { return true; }
}
class Rule extends WidgetType {
  toDOM() { const h = document.createElement('span'); h.className = 'md-hr'; return h; }
  eq() { return true; }
}

// ---- tables ---------------------------------------------------------------------------------------------------------

interface Cell { text: string; /** where the cell's text starts, from the start of the table */ at: number; /** the cell between its pipes */ s: number; e: number }
interface ParsedTable { head: Cell[]; align: string[]; rows: Cell[][] }

/** the cells of one table line (`| a | b |`), `\|` kept inside a cell */
function splitRow(line: string, base: number): Cell[] {
  const cells: Cell[] = [];
  const first = line.search(/\S/);
  let s = first >= 0 && line[first] === '|' ? first + 1 : 0;
  const add = (from: number, to: number) => {
    const raw = line.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    cells.push({ text: raw.trim(), at: base + from + (raw.trim() ? lead : Math.min(1, raw.length)), s: base + from, e: base + to });
  };
  for (let j = s; j < line.length; j++) {
    if (line[j] === '\\') j++;
    else if (line[j] === '|') { add(s, j); s = j + 1; }
  }
  if (line.slice(s).trim()) add(s, line.length);
  return cells;
}

export function parseTable(src: string): ParsedTable | null {
  const lines = src.split('\n');
  if (lines.length < 2) return null;
  const at: number[] = [];
  let o = 0;
  for (const l of lines) { at.push(o); o += l.length + 1; }
  const head = splitRow(lines[0], at[0]);
  const align = splitRow(lines[1], at[1]).map((c) => (/^:-+:$/.test(c.text) ? 'center' : /^-+:$/.test(c.text) ? 'right' : /^:-+$/.test(c.text) ? 'left' : ''));
  const rows = lines.slice(2).map((l, i) => splitRow(l, at[i + 2])).filter((r) => r.length);
  return { head, align, rows };
}

/** the inline marks of a table cell, as DOM (`code`, **bold**, *italic*, ~~struck~~, [links](…)) */
function inlineInto(parent: HTMLElement, text: string) {
  const re = /(`[^`]+`)|(\*\*(.+?)\*\*)|(~~(.+?)~~)|(\*(.+?)\*)|(\[([^\]]*)\]\(([^)\s]+)[^)]*\))/g;
  let at = 0, m: RegExpExecArray | null;
  const el = (tag: string, cls: string, t: string) => { const e = document.createElement(tag); if (cls) e.className = cls; inlineInto(e, t); return e; };
  while ((m = re.exec(text))) {
    if (m.index > at) parent.append(text.slice(at, m.index).replace(/\\\|/g, '|'));
    if (m[1]) { const c = document.createElement('code'); c.className = 'md-code'; c.textContent = m[1].slice(1, -1); parent.append(c); }
    else if (m[2]) parent.append(el('b', 'md-b', m[3]));
    else if (m[4]) parent.append(el('s', 'md-s', m[5]));
    else if (m[6]) parent.append(el('i', 'md-i', m[7]));
    else { const a = el('a', 'md-link', m[9]); a.setAttribute('data-url', m[10]); parent.append(a); }
    at = m.index + m[0].length;
  }
  if (at < text.length) parent.append(text.slice(at).replace(/\\\|/g, '|'));
}

/** a table that is not being edited: drawn as a table; a click puts the caret in the cell's text, which shows the lines again */
class TableW extends WidgetType {
  constructor(readonly src: string) { super(); }
  eq(o: TableW) { return o.src === this.src; }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'md-tablew';
    const t = parseTable(this.src);
    if (!t) { wrap.textContent = this.src; return wrap; }
    const table = document.createElement('table');
    const row = (cells: Cell[], tag: 'th' | 'td') => {
      const tr = document.createElement('tr');
      for (let i = 0; i < t.head.length; i++) {
        const c = cells[i];
        const td = document.createElement(tag);
        if (t.align[i]) td.style.textAlign = t.align[i];
        if (c) { td.setAttribute('data-at', String(c.at)); inlineInto(td, c.text); }
        tr.append(td);
      }
      return tr;
    };
    const th = document.createElement('thead'); th.append(row(t.head, 'th'));
    const tb = document.createElement('tbody'); for (const r of t.rows) tb.append(row(r, 'td'));
    table.append(th, tb);
    wrap.append(table);
    wrap.addEventListener('mousedown', (e) => {
      const el = e.target as HTMLElement;
      const a = el.closest('a.md-link');
      if (a && (e.metaKey || e.ctrlKey)) { openUrl(a.getAttribute('data-url') ?? ''); e.preventDefault(); return; }
      e.preventDefault();
      const cell = el.closest('[data-at]');
      view.dispatch({ selection: { anchor: view.posAtDOM(wrap) + (cell ? Number(cell.getAttribute('data-at')) : 0) } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() { return true; }
}

function openUrl(url: string) {
  const href = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : /^www\./i.test(url) ? `https://${url}` : '';
  if (href) window.open(href, '_blank', 'noopener');
}

// ---- pictures ---------------------------------------------------------------------------------------------------------

/** the page being edited: its pictures are files in a folder of their own beside it (script/characters/john/), written in the text by their
 *  name alone — so a rename of the page, which moves the folder, never breaks them. A function: the page's file name can change while it is open */
export interface PageSpot { dir: string; stem: string }
export const pageSpot = Facet.define<() => PageSpot | null, () => PageSpot | null>({ combine: (v) => v[0] ?? (() => null) });
/** a picture's address in the text, as the page's folder files it (`img/x.png` of an older page, and web addresses, as they are) */
const filed = (u: string, spot: PageSpot | null) => (spot && !/^([a-z][a-z0-9+.-]*:|\/|\.?\/?img\/)/i.test(u) ? `pic/${spot.dir}/${spot.stem}/${u.replace(/^\.?\//, '')}` : u);

const IMG_RE = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)$/;
/** where a page's picture is: `img/x.png` is a file of the project's script folder; other addresses are used as they are */
const imgSrc = (u: string) => (/^([a-z][a-z0-9+.-]*:|\/)/i.test(u) ? u : `api/script/${u.replace(/^\.?\//, '').split('/').map((x) => encodeURIComponent(decodeURIComponent(x))).join('/')}`);

/** a picture, in place of its `![](…)`; `preview` is the one shown under the line while the caret is on the source */
class ImgW extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly mode: 'inline' | 'block' | 'preview') { super(); }
  eq(o: ImgW) { return o.src === this.src && o.alt === this.alt && o.mode === this.mode; }
  toDOM(view: EditorView) {
    const w = document.createElement(this.mode === 'inline' ? 'span' : 'div');
    w.className = `md-img ${this.mode}`;
    const i = new Image();
    i.alt = this.alt;
    i.draggable = false;
    i.addEventListener('load', () => view.requestMeasure());
    i.addEventListener('error', () => { w.classList.add('broken'); w.textContent = `⚠ ${this.src} was not found`; view.requestMeasure(); });
    i.src = imgSrc(this.src);
    w.append(i);
    if (this.mode !== 'preview') w.addEventListener('mousedown', (e) => { e.preventDefault(); view.dispatch({ selection: { anchor: view.posAtDOM(w) } }); view.focus(); });
    return w;
  }
  ignoreEvent() { return true; }
}

const lineDeco = (cls: string, style?: string) => Decoration.line({ attributes: { class: cls, ...(style ? { style } : {}) } });

/** the decorations of the visible part of the document */
function build(state: EditorState, ranges: readonly { from: number; to: number }[]): DecorationSet {
  const out: Range<Decoration>[] = [];
  const sel = state.selection.ranges;
  const touches = (from: number, to: number) => sel.some((r) => r.from <= to && r.to >= from);
  const spot = state.facet(pageSpot);
  const lineTouched = (pos: number) => { const l = state.doc.lineAt(pos); return touches(l.from, l.to); };
  const doneLines = new Set<number>();
  const line = (pos: number, deco: Decoration) => {
    const l = state.doc.lineAt(pos);
    out.push(deco.range(l.from));
    return l;
  };
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const code = new Set<number>(); // the lines of code blocks: a blank one there is kept as it is
  for (const { from, to } of ranges) {
    tree.iterate({
      from, to,
      enter: (n) => {
        const name = n.name;
        let m: RegExpExecArray | null;
        if ((m = /^ATXHeading(\d)$/.exec(name))) {
          const l = line(n.from, lineDeco(`md-h md-h${m[1]}`));
          const hot = touches(l.from, l.to);
          const mark = n.node.getChild('HeaderMark');
          if (mark) out.push((hot ? dim : HIDE).range(mark.from, Math.min(l.to, mark.to + (state.sliceDoc(mark.to, mark.to + 1) === ' ' ? 1 : 0))));
        } else if ((m = /^SetextHeading(\d)$/.exec(name))) {
          const first = state.doc.lineAt(n.from);
          for (let ln = first.number; ln <= state.doc.lineAt(n.to).number; ln++) out.push(lineDeco(`md-h md-h${m[1]}`).range(state.doc.line(ln).from));
        } else if (name === 'Blockquote') {
          for (let ln = state.doc.lineAt(n.from).number; ln <= state.doc.lineAt(n.to).number; ln++) out.push(lineDeco('md-quote').range(state.doc.line(ln).from));
        } else if (name === 'QuoteMark') {
          const l = state.doc.lineAt(n.from);
          const end = Math.min(l.to, n.to + (state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0));
          out.push((lineTouched(n.from) ? dim : HIDE).range(n.from, end));
        } else if (name === 'FencedCode' || name === 'CodeBlock') {
          const a = state.doc.lineAt(n.from).number, z = state.doc.lineAt(n.to).number;
          for (let ln = a; ln <= z; ln++) code.add(ln);
          for (let ln = a; ln <= z; ln++) out.push(lineDeco(`md-codeline ${ln === a ? 'first' : ''} ${ln === z ? 'last' : ''}`).range(state.doc.line(ln).from));
          if (name === 'FencedCode') for (const c of n.node.getChildren('CodeMark')) { const l = state.doc.lineAt(c.from); if (!touches(n.from, n.to)) out.push(Decoration.mark({ class: 'md-fence' }).range(l.from, l.to)); else out.push(dim.range(c.from, c.to)); }
        } else if (name === 'ListMark') {
          const item = n.node.parent; // ListItem
          const l = state.doc.lineAt(n.from);
          if (!item || doneLines.has(l.from) || state.doc.lineAt(item.from).from !== l.from) return;
          doneLines.add(l.from);
          let depth = 0;
          for (let p = item.parent; p; p = p.parent) if (p.name === 'BulletList' || p.name === 'OrderedList') depth++;
          const ordered = item.parent?.name === 'OrderedList';
          const task = item.getChild('Task');
          const width = (depth - 1) * 1.6 + 1.7;
          const contentFrom = Math.min(l.to, n.to + (state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0));
          out.push(lineDeco('md-li', `padding-left:${width}em;text-indent:-${width}em`).range(l.from));
          const hot = touches(l.from, contentFrom) || !/^\s*$/.test(state.sliceDoc(l.from, n.from)); // under a quote mark the marker shows as it is written
          if (!hot) out.push(Decoration.replace({ widget: new Bullet(task ? '' : ordered ? state.sliceDoc(n.from, n.to) : depth % 2 ? '•' : '◦', width, ordered) }).range(l.from, contentFrom));
          else out.push(dim.range(n.from, n.to));
        } else if (name === 'TaskMarker') {
          const l = state.doc.lineAt(n.from);
          const txt = state.sliceDoc(n.from, n.to);
          if (!touches(l.from, n.to)) out.push(Decoration.replace({ widget: new Check(/x/i.test(txt)) }).range(n.from, n.to));
          else out.push(dim.range(n.from, n.to));
          if (/x/i.test(txt)) {
            const task = n.node.parent;
            if (task) out.push(Decoration.mark({ class: 'md-done' }).range(Math.min(task.to, n.to + 1), task.to));
          }
        } else if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'Strikethrough') {
          const hot = touches(n.from, n.to);
          out.push(Decoration.mark({ class: name === 'StrongEmphasis' ? 'md-b' : name === 'Emphasis' ? 'md-i' : 'md-s' }).range(n.from, n.to));
          for (const c of n.node.getChildren(name === 'Strikethrough' ? 'StrikethroughMark' : 'EmphasisMark')) out.push((hot ? dim : HIDE).range(c.from, c.to));
        } else if (name === 'InlineCode') {
          const hot = touches(n.from, n.to);
          out.push(Decoration.mark({ class: 'md-code' }).range(n.from, n.to));
          for (const c of n.node.getChildren('CodeMark')) out.push((hot ? dim : HIDE).range(c.from, c.to));
        } else if (name === 'Link') {
          const marks = n.node.getChildren('LinkMark');
          const url = n.node.getChild('URL');
          const hot = touches(n.from, n.to);
          out.push(Decoration.mark({ class: 'md-link', attributes: url ? { 'data-url': state.sliceDoc(url.from, url.to), title: `${state.sliceDoc(url.from, url.to)}  (⌘-click to open)` } : {} }).range(n.from, n.to));
          if (marks.length >= 2) {
            if (hot) { for (const c of marks) out.push(dim.range(c.from, c.to)); if (url) out.push(dim.range(url.from, url.to)); }
            else {
              out.push(HIDE.range(marks[0].from, marks[0].to));
              const tail = marks[1].from; // `](url "title")`: hidden
              if (n.to > tail) out.push(HIDE.range(tail, n.to));
            }
          }
        } else if (name === 'URL' && n.node.parent?.name !== 'Link' && n.node.parent?.name !== 'Image') {
          out.push(Decoration.mark({ class: 'md-link', attributes: { 'data-url': state.sliceDoc(n.from, n.to) } }).range(n.from, n.to));
        } else if (name === 'HorizontalRule') {
          const l = state.doc.lineAt(n.from);
          if (touches(l.from, l.to)) out.push(lineDeco('md-hrline').range(l.from));
          else out.push(Decoration.replace({ widget: new Rule() }).range(n.from, n.to));
        } else if (name === 'Table') {
          if (n.node.parent?.name === 'Document' && !touches(n.from, n.to)) {
            out.push(Decoration.replace({ widget: new TableW(state.sliceDoc(n.from, n.to)), block: true }).range(n.from, n.to));
            return false;
          }
          for (let ln = state.doc.lineAt(n.from).number; ln <= state.doc.lineAt(n.to).number; ln++) out.push(lineDeco('md-table').range(state.doc.line(ln).from));
        } else if (name === 'Image') {
          const src = state.sliceDoc(n.from, n.to);
          const im = IMG_RE.exec(src);
          if (!im) return;
          const l = state.doc.lineAt(n.from);
          const alone = l.text.trim() === src;
          if (touches(alone ? l.from : n.from, alone ? l.to : n.to)) {
            out.push(dim.range(n.from, n.to));
            if (alone) out.push(Decoration.widget({ widget: new ImgW(filed(im[2], spot()), im[1], 'preview'), block: true, side: 1 }).range(l.to));
          } else out.push(Decoration.replace({ widget: new ImgW(filed(im[2], spot()), im[1], alone ? 'block' : 'inline') }).range(n.from, n.to));
          return false;
        } else if (name === 'TableDelimiter') {
          out.push(dim.range(n.from, n.to));
        } else if (name === 'TableHeader') {
          out.push(Decoration.mark({ class: 'md-th' }).range(n.from, n.to));
        }
      },
    });
  }
  // a blank line between paragraphs is a gap, not a whole empty line
  for (let ln = 1; ln <= state.doc.lines; ln++) { const l = state.doc.line(ln); if (!l.text.trim() && !code.has(ln)) out.push(lineDeco('md-blank').range(l.from)); }
  return Decoration.set(out, true);
}

const preview = StateField.define<DecorationSet>({
  create: (state) => build(state, [{ from: 0, to: state.doc.length }]),
  update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? build(tr.state, [{ from: 0, to: tr.state.doc.length }]) : value),
  // block widgets (tables, pictures under their source) must come from a field; the replaced ranges must not trap the caret:
  // it steps over a hidden mark like over any other character
  provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((view) => view.state.field(f))],
});

// ---- editing commands ----------------------------------------------------------------------------------------------

/** wrap the selection in `mark` (`**`), or take it off when it is already wrapped; with nothing selected the caret goes between a pair */
export function toggleWrap(view: EditorView, mark: string): boolean {
  const { state } = view;
  view.dispatch(state.changeByRange((rr) => {
    const n = mark.length;
    // a selection that starts at the start of a heading, list item or quote wraps the words, not the `# `
    const ln = state.doc.lineAt(rr.from);
    const pre = rr.from === ln.from && !rr.empty ? LINE_PREFIX.exec(ln.text) : null;
    const r = pre && rr.from + pre[0].length < rr.to ? EditorSelection.range(rr.from + pre[0].length, rr.to) : rr;
    const before = state.sliceDoc(Math.max(0, r.from - n), r.from), after = state.sliceDoc(r.to, r.to + n);
    if (before === mark && after === mark) return { changes: [{ from: r.from - n, to: r.from }, { from: r.to, to: r.to + n }], range: EditorSelection.range(r.from - n, r.to - n) };
    const txt = state.sliceDoc(r.from, r.to);
    if (txt.length >= 2 * n && txt.startsWith(mark) && txt.endsWith(mark)) return { changes: { from: r.from, to: r.to, insert: txt.slice(n, -n) }, range: EditorSelection.range(r.from, r.to - 2 * n) };
    return { changes: [{ from: r.from, insert: mark }, { from: r.to, insert: mark }], range: r.empty ? EditorSelection.cursor(r.from + n) : EditorSelection.range(r.from + n, r.to + n) };
  }));
  view.focus();
  return true;
}

/** a link: the selection becomes `[text](url)` with the url selected */
export function makeLink(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  const text = state.sliceDoc(r.from, r.to) || 'text';
  const ins = `[${text}](url)`;
  const urlFrom = r.from + text.length + 3;
  view.dispatch({ changes: { from: r.from, to: r.to, insert: ins }, selection: { anchor: urlFrom, head: urlFrom + 3 } });
  view.focus();
  return true;
}

const LINE_PREFIX = /^(\s*)(#{1,6} |> |[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;
/** set (or take off) a prefix on every line the selection touches: `# `, `> `, `- `, `1. `, `- [ ] ` */
export function toggleLine(view: EditorView, prefix: string): boolean {
  const { state } = view;
  const seen = new Set<number>();
  const changes: { from: number; to: number; insert: string }[] = [];
  const lines = [];
  for (const r of state.selection.ranges) for (let ln = state.doc.lineAt(r.from).number; ln <= state.doc.lineAt(r.to).number; ln++) if (!seen.has(ln)) { seen.add(ln); lines.push(state.doc.line(ln)); }
  const numbered = prefix === '1. ';
  const allHave = lines.every((l) => (numbered ? /^\s*\d+[.)] /.test(l.text) : l.text.startsWith(prefix)));
  let n = 0;
  for (const l of lines) {
    const old = LINE_PREFIX.exec(l.text);
    const lead = old ? old[1].length : 0;
    const oldEnd = old ? old[0].length : 0;
    const ins = allHave ? '' : numbered ? `${++n}. ` : prefix;
    if (l.text.trim() === '' && !allHave && lines.length > 1) continue;
    changes.push({ from: l.from + lead, to: l.from + oldEnd, insert: ins });
  }
  view.dispatch({ changes });
  view.focus();
  return true;
}

/** where a block (a table, a picture) goes for the caret at `pos`: after its line, or on it when it is empty, with the blank lines it needs around */
function blockSpot(state: EditorState, pos: number): { from: number; to: number; pre: string; post: string } {
  const l = state.doc.lineAt(Math.min(pos, state.doc.length));
  const next = l.number < state.doc.lines ? state.doc.line(l.number + 1).text.trim() : '';
  if (l.text.trim()) return { from: l.to, to: l.to, pre: '\n\n', post: next ? '\n' : '' };
  const prev = l.number > 1 ? state.doc.line(l.number - 1).text.trim() : '';
  return { from: l.from, to: l.to, pre: prev ? '\n' : '', post: next ? '\n' : '' };
}

/** a table with a header and one empty row, at the caret (below the line it is on); the first header is selected */
export function insertTable(view: EditorView): boolean {
  const { state } = view;
  const b = blockSpot(state, state.selection.main.head);
  const tpl = '| Column | Column | Column |\n| --- | --- | --- |\n|  |  |  |\n';
  const a = b.from + b.pre.length + 2;
  view.dispatch({ changes: { from: b.from, to: b.to, insert: b.pre + tpl + b.post }, selection: { anchor: a, head: a + 6 } });
  view.focus();
  return true;
}

/** Tab / Shift-Tab inside a table: to the next / previous cell (a new row after the last one) */
function tableTab(view: EditorView, dir: 1 | -1): boolean {
  const { state } = view;
  const sel = state.selection.main;
  let node = syntaxTree(state).resolveInner(sel.head, -1) as { name: string; from: number; to: number; parent: any };
  while (node && node.name !== 'Table') node = node.parent;
  if (!node) return false;
  const t = parseTable(state.sliceDoc(node.from, node.to));
  if (!t) return false;
  const cells = [...t.head, ...t.rows.flat()];
  const rel = sel.head - node.from;
  let cur = cells.findIndex((c) => c.s <= rel && rel <= c.e);
  if (cur < 0) cur = dir > 0 ? -1 : cells.length;
  const next = cur + dir;
  if (next < 0) return true;
  if (next >= cells.length) {
    const row = '|' + '  |'.repeat(t.head.length);
    view.dispatch({ changes: { from: node.to, insert: '\n' + row }, selection: { anchor: node.to + 3 } });
    return true;
  }
  const c = cells[next];
  view.dispatch({ selection: { anchor: node.from + c.at, head: node.from + c.at + c.text.length }, scrollIntoView: true });
  return true;
}

// ---- pictures: pasted, dropped, picked --------------------------------------------------------------------------------

/** the picture is written into the page's folder (script/characters/john/; script/img/ for a text with no page) and the name to write in the text comes back */
async function uploadPicture(f: File, i: number, spot: PageSpot | null): Promise<string> {
  const { blob, name } = await asStorable(f, i);
  const r = await fetch(`api/script/img?${new URLSearchParams({ name, ...(spot ? { dir: spot.dir, stem: spot.stem } : {}) })}`, { method: 'PUT', body: blob });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `writing ${name} failed`);
  return j.path as string;
}

/** upload the pictures and put them in the text on lines of their own, after the line at `at` (the caret when not given) */
export async function insertPictures(view: EditorView, files: File[], at?: number): Promise<void> {
  const spot = view.state.facet(pageSpot)();
  const paths = await task(`Adding ${files.length === 1 ? 'a picture' : `${files.length} pictures`} to the page…`, () => Promise.all(files.map((f, i) => uploadPicture(f, i, spot))));
  if (!paths?.length) return;
  const { state } = view;
  const b = blockSpot(state, at ?? state.selection.main.head);
  const ins = b.pre + paths.map((q) => `![](${q})`).join('\n\n') + '\n' + b.post;
  view.dispatch({ changes: { from: b.from, to: b.to, insert: ins }, selection: { anchor: b.from + ins.length }, scrollIntoView: true });
  view.focus();
}

/** a table copied from a spreadsheet (tab-separated lines, the same number of columns on each) as a markdown table */
function tsvToTable(text: string): string | null {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  if (lines.length < 2) return null;
  const rows = lines.map((l) => l.split('\t'));
  const cols = rows[0].length;
  if (cols < 2 || rows.some((r) => r.length !== cols)) return null;
  const cell = (c: string) => c.trim().replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
  const row = (r: string[]) => `| ${r.map(cell).join(' | ')} |`;
  return [row(rows[0]), `| ${rows[0].map(() => '---').join(' | ')} |`, ...rows.slice(1).map(row)].join('\n') + '\n';
}

const clipboard = EditorView.domEventHandlers({
  paste(e, view) {
    const pics = clipboardMedia(e.clipboardData).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name));
    if (pics.length) { e.preventDefault(); void insertPictures(view, pics); return true; }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const sel = view.state.selection.main;
    // a link pasted over some words makes them the link's text
    if (!sel.empty && /^(https?:\/\/|www\.)\S+$/i.test(text.trim())) {
      e.preventDefault();
      const words = view.state.sliceDoc(sel.from, sel.to);
      if (!/\n/.test(words)) { view.dispatch({ changes: { from: sel.from, to: sel.to, insert: `[${words}](${text.trim()})` } }); return true; }
    }
    const table = text.includes('\t') ? tsvToTable(text) : null;
    if (table) {
      e.preventDefault();
      const b = blockSpot(view.state, sel.from);
      view.dispatch({ changes: { from: b.from, to: b.to, insert: b.pre + table + b.post }, scrollIntoView: true });
      return true;
    }
    return false;
  },
  drop(e, view) {
    const pics = clipboardMedia(e.dataTransfer).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name));
    if (!pics.length) return false;
    e.preventDefault();
    const at = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined;
    void insertPictures(view, pics, at);
    return true;
  },
});

export const mdKeys = keymap.of([
  { key: 'Tab', run: (v) => tableTab(v, 1) },
  { key: 'Shift-Tab', run: (v) => tableTab(v, -1) },
  { key: 'Mod-b', run: (v) => toggleWrap(v, '**') },
  { key: 'Mod-i', run: (v) => toggleWrap(v, '*') },
  { key: 'Mod-e', run: (v) => toggleWrap(v, '`') },
  { key: 'Mod-Shift-x', run: (v) => toggleWrap(v, '~~') },
  { key: 'Mod-k', run: makeLink },
  { key: 'Mod-Alt-1', run: (v) => toggleLine(v, '# ') },
  { key: 'Mod-Alt-2', run: (v) => toggleLine(v, '## ') },
  { key: 'Mod-Alt-3', run: (v) => toggleLine(v, '### ') },
  { key: 'Mod-Shift-7', run: (v) => toggleLine(v, '1. ') },
  { key: 'Mod-Shift-8', run: (v) => toggleLine(v, '- ') },
  { key: 'Mod-Shift-9', run: (v) => toggleLine(v, '> ') },
]);

/** ⌘ / ctrl + click on a link opens it */
const openLinks = EditorView.domEventHandlers({
  mousedown(e) {
    if (!(e.metaKey || e.ctrlKey)) return false;
    const url = (e.target as HTMLElement).closest?.('.md-link')?.getAttribute('data-url');
    if (!url) return false;
    e.preventDefault();
    openUrl(url);
    return true;
  },
});

export function mdExtensions(o: { placeholder?: string; onChange: (text: string) => void; spot?: () => PageSpot | null }): Extension[] {
  return [
    ...(o.spot ? [pageSpot.of(o.spot)] : []),
    history(),
    drawSelection(),
    markdown({ base: markdownLanguage }),
    preview,
    mdKeys,
    keymap.of([...markdownKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap]),
    openLinks,
    clipboard,
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', 'aria-label': 'markdown' }),
    ...(o.placeholder ? [placeholder(mdPlaceholder(o.placeholder))] : []),
    EditorView.updateListener.of((u) => { if (u.docChanged) o.onChange(u.state.doc.toString()); }),
  ];
}

function mdPlaceholder(text: string) {
  const d = document.createElement('div');
  d.className = 'md-ph';
  for (const para of text.split('\n\n')) { const p = document.createElement('p'); p.textContent = para; d.appendChild(p); }
  return d;
}
