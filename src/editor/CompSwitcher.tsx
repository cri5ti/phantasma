// Timeline switcher in the timeline toolbar: every timeline of the project as a tree (the main one, compositions of
// their own, and under each the compositions it places), click to open one, + to make a new one, the pencil renames.
import * as L from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { compTree, type CompNode } from '../core/timeline';
import { useClickOutside } from './AddMenu';
import { fmtTime, useStore } from './store';
import { duplicateTimeline, newTimeline, renameComp, showComp } from './tracks';

const Row: React.FC<{ n: CompNode; depth: number; open: string | null; pick: (id: string | null) => void; dup: (id: string | null) => void }> = ({ n, depth, open, pick, dup }) => {
  const [edit, setEdit] = useState<string | null>(null);
  const done = () => { if (edit !== null && n.id && edit.trim()) renameComp(n.id, edit.trim()); setEdit(null); };
  return (
    <>
      {edit !== null ? (
        <div className="row comp-rename" style={{ paddingLeft: 6 + depth * 14 }}>
          <input autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={done}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(); if (e.key === 'Escape') setEdit(null); }} />
        </div>
      ) : (
        <button className={n.id === open ? 'on' : ''} style={{ paddingLeft: 6 + depth * 14 }} onClick={() => pick(n.id)}
          title={n.id ? (depth ? `open ${n.name} (placed in the timeline above it)` : `open ${n.name} (a timeline of its own)`) : 'the main timeline (the song)'}>
          {n.id ? (depth ? <L.CornerDownRight /> : n.kind === 'storyboard' ? <L.Clapperboard /> : <L.SquareStack />) : <L.Film />} {n.name}<i>{fmtTime(n.duration)}</i>
          <span className="comp-ren" role="button" title={`duplicate ${n.name} into a new timeline`} onClick={(e) => { e.stopPropagation(); dup(n.id); }}><L.Copy /></span>
          {n.id ? <span className="comp-ren" role="button" title="rename" onClick={(e) => { e.stopPropagation(); setEdit(n.name); }}><L.Pencil /></span> : <span className="comp-ren" />}
        </button>
      )}
      {n.children.map((k) => <Row key={k.id} n={k} depth={depth + 1} open={open} pick={pick} dup={dup} />)}
    </>
  );
};

export const CompSwitcher: React.FC = () => {
  const project = useStore((s) => s.project);
  const open = useStore((s) => s.comp);
  const [show, setShow] = useState(false);
  const ref = useClickOutside(show, () => setShow(false));
  const tree = useMemo(() => compTree(project), [project.layers, project.comps, project.duration]);
  const name = open ? project.comps?.find((c) => c.id === open)?.name ?? '?' : 'Main';
  const pick = (id: string | null) => { showComp(id); setShow(false); };
  const dup = (id: string | null) => { duplicateTimeline(id); setShow(false); };
  return (
    <div className="viewmenu comp-switch" ref={ref}>
      <button className={show ? 'on' : ''} onClick={() => setShow(!show)} title="timelines: switch to another one or make a new one">
        {open ? (project.comps?.find((c) => c.id === open)?.kind === 'storyboard' ? <L.Clapperboard /> : <L.SquareStack />) : <L.Film />} <b>{name}</b><L.ChevronDown className="caret" />
      </button>
      {show ? (
        <div className="popover ctxmenu viewpop comp-pop" onContextMenu={(e) => e.preventDefault()}>
          <div className="cat">Timelines</div>
          {tree.map((n) => <Row key={n.id ?? 'main'} n={n} depth={0} open={open} pick={pick} dup={dup} />)}
          <div className="sep" />
          <button onClick={() => { newTimeline(); setShow(false); }} title="a new empty timeline as long as the song (or the A/B range): place it in another one later, or render it on its own"><L.Plus /> New timeline</button>
        </div>
      ) : null}
    </div>
  );
};
