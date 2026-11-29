// Plan stage side panel: the list of boards (create, rename, reorder, duplicate, delete — and drop cards on one to
// move / Alt-copy them there) and the tag filter for the open board.
import * as L from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { boardsOf, cardTags, MAIN } from '../../core/plan';
import { useStore } from '../store';
import { createBoard, deleteBoard, duplicateBoard, moveBoard, renameBoard, sendCards } from './actions';
import { pl, usePlan } from './state';

export const PlanSide: React.FC = () => {
  const project = useStore((s) => s.project);
  const active = usePlan((s) => s.board);
  const fTags = usePlan((s) => s.tags);
  const any = usePlan((s) => s.any);
  const boards = useMemo(() => boardsOf(project), [project.storyboard?.board, project.plan]);
  const [rename, setRename] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const cur = boards.find((b) => b.id === active) ?? boards[0];
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    cur.board.forEach((b) => cardTags(b).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [cur.board]);

  const onDrop = (e: React.DragEvent, to: string) => {
    setDropOn(null);
    const raw = e.dataTransfer.getData('application/x-mv-plan-cards');
    if (!raw) return;
    e.preventDefault();
    const j = JSON.parse(raw) as { board: string; ids: string[] };
    const n = sendCards(j.ids, j.board, to, e.altKey);
    if (n) pl.toast(`${e.altKey ? 'Copied' : 'Moved'} ${n} card(s) to ${boards.find((b) => b.id === to)?.name} - Ctrl+Z to undo`);
  };

  return (
    <div className="plan-side">
      <div className="ps-h"><b>Boards</b><span className="grow" /><button onClick={() => { const id = createBoard(); pl.open(id); setRename(id); }} title="a new empty board"><L.Plus /> New</button></div>
      <div className="ps-boards">
        {boards.map((b, i) => (
          <div
            key={b.id}
            data-board={b.id}
            className={`ps-board ${b.id === cur.id ? 'on' : ''} ${dropOn === b.id ? 'drop' : ''}`}
            onClick={() => pl.open(b.id)}
            onDoubleClick={() => setRename(b.id)}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-mv-plan-cards')) { e.preventDefault(); setDropOn(b.id); } }}
            onDragLeave={() => setDropOn((d) => (d === b.id ? null : d))}
            onDrop={(e) => onDrop(e, b.id)}
            title="click to open · double-click to rename · drop cards here to move them (Alt = copy)"
          >
            {rename === b.id ? (
              <input autoFocus defaultValue={b.name} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                onBlur={(e) => { renameBoard(b.id, e.target.value); setRename(null); }}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); if (e.key === 'Escape') setRename(null); }} />
            ) : <span className="ps-name">{b.name}</span>}
            <i>{b.board.length}</i>
            <span className="ps-act" onClick={(e) => e.stopPropagation()}>
              <button disabled={i === 0} title="move up" onClick={() => moveBoard(b.id, -1)}><L.ChevronUp /></button>
              <button disabled={i === boards.length - 1} title="move down" onClick={() => moveBoard(b.id, 1)}><L.ChevronDown /></button>
              <button title="duplicate this board" onClick={() => pl.open(duplicateBoard(b.id))}><L.Copy /></button>
              {b.id !== MAIN ? <button title="delete this board (Ctrl+Z brings it back)" onClick={() => deleteBoard(b.id)}><L.Trash2 /></button> : null}
            </span>
          </div>
        ))}
      </div>
      {cur.id === MAIN ? <div className="ps-note dim">“{cur.name}” is the board the Storyboard and Lyrics stages share.</div> : null}

      <div className="ps-h"><b>Tags</b><span className="grow" />
        {fTags.length ? <button onClick={() => pl.set({ tags: [] })} title="clear the filter">clear</button> : null}
        <button className={any ? 'on' : ''} onClick={() => pl.set({ any: !any })} title={any ? 'cards with ANY selected tag (click: must have ALL)' : 'cards with ALL selected tags (click: ANY)'}>{any ? 'any' : 'all'}</button>
      </div>
      <div className="ps-tags">
        {tags.length ? tags.map(([t, n]) => (
          <span key={t} className={`chip ${fTags.includes(t) ? 'on' : ''}`} onClick={() => pl.set({ tags: fTags.includes(t) ? fTags.filter((x) => x !== t) : [...fTags, t] })}>#{t} <i>{n}</i></span>
        )) : <span className="dim">Type <code>#tag</code> anywhere in a card's text — tags collect here so you can filter the board.</span>}
      </div>
    </div>
  );
};
