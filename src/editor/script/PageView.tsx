// A dedicated page of the outline: a character's, a place's, or a free note. A label for it, markdown for whatever
// structured content belongs there (a live markdown editor: MdEditor.tsx; the text is a file of its own, script/characters|locations|other/), and a
// Plan board of its own (made when first wanted). It covers the text while open.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { entityColor } from '../../core/script';
import { PlanCanvas } from '../plan/Canvas';
import { pl } from '../plan/state';
import { Splitter, usePersistedSize } from '../Resizer';
import { dropIfEmpty, hold, release } from './boards';
import * as doc from './doc';
import { MdEditor } from './MdEditor';
import { ensurePageBoard, pageData, patchPage, type PageRef } from './pages';

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

export const PageView: React.FC<{
  pageRef: PageRef;
  onClose: () => void;
  /** a character or place renamed everywhere it is written */
  rename: (id: string, to: string) => void;
  /** how much the text uses it (entities) */
  used: number;
  onDelete?: () => void;
}> = ({ pageRef, onClose, rename, used, onDelete }) => {
  doc.useDoc((s) => s.index); // a rename or a deleted page redraws this
  const replaced = doc.useDoc((s) => s.replaced); // the files were read again: the text is opened again
  const written = doc.useDoc((s) => s.pagesRev); // a tool wrote a page
  const data = pageData(pageRef);
  const [md, setMd] = useState(data?.md ?? '');
  const [opened, setOpened] = useState(0); // counts up with `md`, so the editor is rebuilt with the new text, not the old
  useEffect(() => { const t = pageData(pageRef)?.md ?? ''; setMd(t); latest.current = t; pending.current = false; clearTimeout(timer.current); setOpened((n) => n + 1); }, [replaced, written]); // eslint-disable-line react-hooks/exhaustive-deps
  const [boardOn, setBoardOn] = useState(() => lsGet('mv.script.page.board') !== '0');
  const [boardW, setBoardW] = usePersistedSize('script.page.board', () => 460);
  const [board, setBoard] = useState<string | null>(null);
  const [name, setName] = useState(data?.entity?.name ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(md);
  const pending = useRef(false);
  const refKey = `${pageRef.t}:${pageRef.id}`;

  const flush = () => { clearTimeout(timer.current); if (pending.current) { pending.current = false; patchPage(pageRef, { md: latest.current }); } };
  const typed = (v: string) => { setMd(v); latest.current = v; pending.current = true; clearTimeout(timer.current); timer.current = setTimeout(flush, 400); };
  // leaving the page (or opening another one): what was typed is handed over
  useEffect(() => () => flush(), [refKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // the board: made when the page is shown with it on, and taken away again when the page is left with nothing on it; the Plan UI's current board follows while it is open
  useEffect(() => {
    if (!boardOn) { setBoard(null); return; }
    const b = ensurePageBoard(pageRef);
    setBoard(b);
    if (!b) return;
    hold(b);
    const prev = pl.get().board;
    pl.open(b);
    return () => { pl.open(prev); release(b); dropIfEmpty(b); }; // nothing put on it: no board
  }, [boardOn, refKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) {
    return <div className="sc-page"><div className="sc-pg-head"><button className="sc-hb" onClick={onClose}><L.ArrowLeft /> Script</button><span className="sc-grow" /><span className="sc-pg-kind">this page no longer exists</span></div></div>;
  }
  const e = data.entity;
  const kindName = data.kind === 'character' ? 'Character' : data.kind === 'place' ? 'Location' : 'Note';
  const commitName = () => { const n = name.trim(); if (e && n && n.toUpperCase() !== e.name) rename(e.id, n); else if (e) setName(e.name); };

  return (
    <div className="sc-page">
      <div className="sc-pg-head">
        <button className="sc-hb" onClick={onClose} title="back to the script"><L.ArrowLeft /> Script</button>
        {e ? <i className="sc-pg-dot" style={{ background: entityColor(e) }} /> : <L.StickyNote className="sc-pg-ic" />}
        <span className="sc-pg-kind">{kindName}</span>
        {e ? (
          <>
            <label className="sc-pg-f" title="the label: how it is called here, beside the name (the text keeps the name)">
              <small>Label</small>
              <input value={data.label} placeholder={e.name} onChange={(ev) => patchPage(pageRef, { label: ev.target.value })} />
            </label>
            <label className="sc-pg-f" title="the name as it is written in the script: changing it changes it everywhere">
              <small>Written as</small>
              <input className="up" value={name} onChange={(ev) => setName(ev.target.value)} onBlur={commitName} onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); if (ev.key === 'Escape') { setName(e.name); (ev.target as HTMLInputElement).blur(); } }} />
            </label>
            <small className="sc-pg-use">{used ? `${used} ${data.kind === 'place' ? (used === 1 ? 'scene' : 'scenes') : (used === 1 ? 'line' : 'lines')}` : 'not in the text now'}</small>
          </>
        ) : (
          <label className="sc-pg-f wide" title="the title of the note">
            <small>Title</small>
            <input value={data.title} placeholder="Untitled" onChange={(ev) => patchPage(pageRef, { title: ev.target.value })} />
          </label>
        )}
        <span className="sc-grow" />
        <button className={`sc-hb ${boardOn ? 'on' : ''}`} onClick={() => { setBoardOn(!boardOn); lsSet('mv.script.page.board', boardOn ? '0' : '1'); }} title="the page's board: cards, pictures, references for it (a Plan board of its own)"><L.LayoutGrid /> Board</button>
        {onDelete ? <button className="sc-hb" onClick={onDelete} title="delete this note and its text (its board stays in Plan)"><L.Trash2 /></button> : null}
      </div>
      <div className="sc-pg-body">
        <div className="sc-pg-text">
          <MdEditor key={`${refKey}:${opened}`} value={md} onChange={typed} spot={() => doc.spotOf(pageRef.id)}
            placeholder={'Write whatever belongs on this page. It is markdown, shown as you write it: # headings, - lists, **bold**, *italic*, > quotes, `code`, [links](https://…).\n\nFor a character: who they are, what they want, what they fear, how they speak. For a place: what it looks like, the light, the sounds, what happens there.'} />
        </div>
        {boardOn && board ? (
          <>
            <Splitter dir="x" size={boardW} min={240} max={() => Math.max(300, window.innerWidth - 560)} sign={-1} onSize={setBoardW} />
            <div className="sc-pg-board" style={{ width: boardW }}><PlanCanvas boardId={board} /></div>
          </>
        ) : null}
      </div>
    </div>
  );
};
