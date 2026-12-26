// The markdown editor of a page: a slim toolbar over a CodeMirror live preview (mdLive.ts). Uncontrolled: `value` is what it
// opens with; `onChange` hears every edit. Give it a new `key` to open other text.
import * as L from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { insertPictures, insertTable, makeLink, mdExtensions, toggleLine, toggleWrap, type PageSpot } from './mdLive';

export const MdEditor: React.FC<{ value: string; onChange: (text: string) => void; placeholder?: string; className?: string; /** the page it edits: where its pictures are filed */ spot?: () => PageSpot | null }> = ({ value, onChange, placeholder, className, spot }) => {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const where = useRef(spot);
  where.current = spot;

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: value, extensions: mdExtensions({ placeholder, onChange: (t) => change.current(t), spot: () => where.current?.() ?? null }) }),
    });
    view.current = v;
    return () => { v.destroy(); view.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (f: (v: EditorView) => boolean) => (e: React.MouseEvent) => { e.preventDefault(); const v = view.current; if (v) f(v); };
  const btn = (icon: React.ReactNode, tip: string, f: (v: EditorView) => boolean) => <button type="button" title={tip} onMouseDown={(e) => e.preventDefault()} onClick={run(f)}>{icon}</button>;

  return (
    <div className={`sc-md ${className ?? ''}`}>
      <div className="sc-md-bar">
        {btn(<L.Heading1 />, 'heading 1 (⌘⌥1)', (v) => toggleLine(v, '# '))}
        {btn(<L.Heading2 />, 'heading 2 (⌘⌥2)', (v) => toggleLine(v, '## '))}
        {btn(<L.Heading3 />, 'heading 3 (⌘⌥3)', (v) => toggleLine(v, '### '))}
        <i />
        {btn(<L.Bold />, 'bold (⌘B)', (v) => toggleWrap(v, '**'))}
        {btn(<L.Italic />, 'italic (⌘I)', (v) => toggleWrap(v, '*'))}
        {btn(<L.Strikethrough />, 'strikethrough (⌘⇧X)', (v) => toggleWrap(v, '~~'))}
        {btn(<L.Code />, 'code (⌘E)', (v) => toggleWrap(v, '`'))}
        <i />
        {btn(<L.List />, 'bulleted list (⌘⇧8)', (v) => toggleLine(v, '- '))}
        {btn(<L.ListOrdered />, 'numbered list (⌘⇧7)', (v) => toggleLine(v, '1. '))}
        {btn(<L.ListChecks />, 'checklist', (v) => toggleLine(v, '- [ ] '))}
        {btn(<L.Quote />, 'quote (⌘⇧9)', (v) => toggleLine(v, '> '))}
        <i />
        {btn(<L.Link />, 'link (⌘K) — ⌘-click a link to open it', makeLink)}
        {btn(<L.Table />, 'table (Tab moves between cells)', insertTable)}
        {btn(<L.ImagePlus />, 'picture — or paste or drop one into the text', () => { pick.current?.click(); return true; })}
        {btn(<L.Minus />, 'rule', (v) => { const l = v.state.doc.lineAt(v.state.selection.main.head); const ins = l.text.trim() ? `\n\n---\n` : '---\n'; v.dispatch({ changes: { from: l.text.trim() ? l.to : l.from, to: l.to, insert: ins } }); v.focus(); return true; })}
        <input ref={pick} type="file" accept="image/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; const v = view.current; if (v && fs.length) void insertPictures(v, fs); }} />
      </div>
      <div className="sc-md-scroll" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); const v = view.current; if (v) { v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); } } }}>
        <div className="sc-md-host" ref={host} />
      </div>
    </div>
  );
};
