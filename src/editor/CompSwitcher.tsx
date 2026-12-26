// Timeline switcher in the timeline toolbar: every timeline of the project as a tree (the main one, compositions of
// their own, and under each the compositions it places), click to open one, + to make a new one, the pencil renames.
// A TreePick: type to search, ↑ ↓ to move, ← → to fold, Enter opens.
import * as L from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { compTree, type CompNode } from '../core/timeline';
import { Floating } from './Floating';
import { fmtTime, store, useStore } from './store';
import { showInStoryboard } from './script/sbFocus';
import { duplicateTimeline, newTimeline, renameComp, showComp } from './tracks';
import { TreePick, type TreeItem } from './TreePick';

/** the scene a storyboard timeline is of (none: the storyboard's master, every scene in a row) */
const sbScene = (id: string | null): string | undefined => (id ? store.state.project.comps?.find((c) => c.id === id)?.storyboard?.scene : undefined);
/** the main timeline's row (its comp id is null) */
const MAIN = '';

export const CompSwitcher: React.FC = () => {
  const project = useStore((s) => s.project);
  const open = useStore((s) => s.comp);
  const [show, setShow] = useState(false);
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const close = () => { setShow(false); setEdit(null); };
  const btn = useRef<HTMLButtonElement>(null);
  const tree = useMemo(() => compTree(project), [project.layers, project.comps, project.duration]);
  const name = open ? project.comps?.find((c) => c.id === open)?.name ?? '?' : 'Main';
  const pick = (id: string | null) => { showComp(id); close(); };
  const dup = (id: string | null) => { duplicateTimeline(id); close(); };
  const done = () => { if (edit?.name.trim()) renameComp(edit.id, edit.name.trim()); setEdit(null); };
  const item = (n: CompNode, depth: number): TreeItem => ({
    id: n.id ?? MAIN,
    label: n.name,
    icon: n.id ? (depth ? <L.CornerDownRight /> : <L.SquareStack />) : <L.Film />,
    title: n.id ? (depth ? `open ${n.name} (placed in the timeline above it)` : `open ${n.name} (a timeline of its own)`) : 'the main timeline (the song)',
    hint: fmtTime(n.duration),
    actions: (
      <>
        {n.kind === 'storyboard' ? (
          <span className="comp-sb" role="button" title={sbScene(n.id) ? `a storyboard timeline (the scene “${n.name}”): click to show it in the storyboard` : 'the storyboard (every scene one after another): click to show it in the storyboard'}
            onClick={(e) => { e.stopPropagation(); close(); showInStoryboard(sbScene(n.id)); }}><L.Clapperboard /></span>
        ) : null}
        <span className="comp-ren" role="button" title={`duplicate ${n.name} into a new timeline`} onClick={(e) => { e.stopPropagation(); dup(n.id); }}><L.Copy /></span>
        {n.id ? <span className="comp-ren" role="button" title="rename" onClick={(e) => { e.stopPropagation(); setEdit({ id: n.id!, name: n.name }); }}><L.Pencil /></span> : <span className="comp-ren" />}
      </>
    ),
    replace: edit && edit.id === n.id ? (
      <input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onBlur={done}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(); if (e.key === 'Escape') setEdit(null); }} />
    ) : undefined,
    children: n.children.map((k) => item(k, depth + 1)),
  });
  return (
    <div className="viewmenu comp-switch">
      <button ref={btn} className={show ? 'on' : ''} onClick={() => (show ? close() : setShow(true))} title="timelines: switch to another one or make a new one">
        {open ? (project.comps?.find((c) => c.id === open)?.kind === 'storyboard' ? <L.Clapperboard /> : <L.SquareStack />) : <L.Film />} <b>{name}</b><L.ChevronDown className="caret" />
      </button>
      {show ? (
        <Floating opener={btn.current} close={close} className="popover ctxmenu comp-pop">
          <div className="cat">Timelines</div>
          <TreePick items={tree.map((n) => item(n, 0))} value={open ?? MAIN} onPick={(it) => pick(it.id === MAIN ? null : it.id)} onClose={close}
            storeKey="timelines" placeholder="Search timelines…" label="timelines" />
          <div className="sep" />
          <button onClick={() => { newTimeline(); close(); }} title="a new empty timeline as long as the song (or the A/B range): place it in another one later, or render it on its own"><L.Plus /> New timeline</button>
        </Floating>
      ) : null}
    </div>
  );
};
