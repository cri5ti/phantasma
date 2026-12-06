// Plan stage side panel: the tree of boards, with their frames and pages (expand / collapse; drag to reorder; create,
// rename, duplicate, delete — and drop cards on a row to move / Alt-copy them there) and the tag filter for the open board.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { boardsOf, cardTags, MAIN, planTree, type TreeNode } from '../../core/plan';
import { useStore } from '../store';
import { createBoard, deleteBoard, duplicateBoard, placeNode, removeFrame, renameBoard, renameFrame, sendCards, setGlobal, GLOBAL_HINT } from './actions';
import { pl, usePlan } from './state';

const CARDS = 'application/x-mv-plan-cards', NODE = 'application/x-mv-plan-node';
const SHUT = 'mv.plan.collapsed';
const loadShut = () => { try { const v = JSON.parse(localStorage.getItem(SHUT) ?? '[]'); return new Set<string>(Array.isArray(v) ? v : []); } catch { return new Set<string>(); } };

/** the keys of the rows above the one that opens `board` */
function above(nodes: TreeNode[], board: string): string[] | undefined {
  for (const n of nodes) {
    if (n.type !== 'frame' && n.board === board) return [];
    const in_ = above(n.kids, board);
    if (in_) return [n.key, ...in_];
  }
  return undefined;
}
const holds = (n: TreeNode, key: string): boolean => n.key === key || n.kids.some((k) => holds(k, key));

const ICON = { board: <L.LayoutDashboard />, page: <L.FileText />, frame: <L.Frame /> };
const HINT = {
  board: 'a board · click to open · double-click to rename · drag to reorder · drop cards here to move them (Alt = copy)',
  page: 'a page: a board opened by a card · click to open · double-click to rename (renames its card) · drag to reorder · drop cards here to move them (Alt = copy)',
  frame: 'a frame · click to show and select it · double-click to label · drag to reorder · drop cards here to move them into it (Alt = copy)',
};

export const PlanSide: React.FC = () => {
  const project = useStore((s) => s.project);
  const active = usePlan((s) => s.board);
  const sel = usePlan((s) => s.sel);
  const fTags = usePlan((s) => s.tags);
  const any = usePlan((s) => s.any);
  const boards = useMemo(() => boardsOf(project), [project.storyboard?.board, project.plan]);
  const tree = useMemo(() => planTree(project), [project.storyboard?.board, project.plan]);
  const [rename, setRename] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [shut, setShut] = useState(loadShut);
  const keep = (next: Set<string>) => { setShut(next); try { localStorage.setItem(SHUT, JSON.stringify([...next])); } catch { /* ignore */ } };
  const toggle = (key: string) => { const next = new Set(shut); if (!next.delete(key)) next.add(key); keep(next); };
  const cur = boards.find((b) => b.id === active) ?? boards[0];
  // opening a board shows its row
  useEffect(() => {
    const path = above(tree, cur.id);
    if (path?.some((k) => shut.has(k))) keep(new Set([...shut].filter((k) => !path.includes(k))));
  }, [cur.id]);
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    cur.board.forEach((b) => cardTags(b).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [cur.board]);

  // ---- dragging a row: it moves among the rows that share its parent ---------------------------------------------
  const held = useRef<{ node: TreeNode; among: TreeNode[] } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [ins, setIns] = useState<{ key: string; after: boolean } | null>(null);
  /** where the held row would go, pointing at row `n` */
  const aim = (e: React.DragEvent, n: TreeNode) => {
    const h = held.current;
    const to = h?.among.find((x) => holds(x, n.key));
    if (!h || !to || to.key === h.node.key) return null;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { to, after: to.key !== n.key || e.clientY > r.top + r.height / 2 };
  };
  const endDrag = () => { held.current = null; setMoving(null); setIns(null); };

  const dropCards = (e: React.DragEvent, n: TreeNode) => {
    setDropOn(null);
    const raw = e.dataTransfer.getData(CARDS);
    if (!raw) return;
    e.preventDefault();
    const j = JSON.parse(raw) as { board: string; ids: string[] };
    const k = sendCards(j.ids, j.board, n.board, e.altKey, n.frame);
    if (k) pl.toast(`${e.altKey ? 'Copied' : 'Moved'} ${k} card(s) to ${n.name} - Ctrl+Z to undo`);
  };
  const open = (n: TreeNode) => {
    pl.open(n.board);
    if (n.frame) pl.set({ focus: { id: n.frame, fit: true, n: Date.now() } });
  };

  const row = (n: TreeNode, among: TreeNode[], depth: number): React.ReactNode => {
    const on = n.frame ? n.board === cur.id && sel.length === 1 && sel[0] === n.frame : n.board === cur.id;
    const closed = shut.has(n.key);
    return (
      <div key={n.key} className={`ps-node ${ins?.key === n.key ? (ins.after ? 'ins-after' : 'ins-before') : ''}`} style={{ '--ind': `${6 + depth * 13}px` } as React.CSSProperties}>
        <div
          data-board={n.board}
          data-frame={n.frame}
          data-name={n.name}
          className={`ps-board ps-${n.type} ${on ? 'on' : ''} ${dropOn === n.key ? 'drop' : ''} ${moving === n.key ? 'dragging' : ''}`}
          style={{ paddingLeft: 2 + depth * 13 }}
          draggable={rename !== n.key}
          onClick={() => open(n)}
          onDoubleClick={() => setRename(n.key)}
          onDragStart={(e) => { held.current = { node: n, among }; e.dataTransfer.setData(NODE, n.key); e.dataTransfer.effectAllowed = 'move'; setMoving(n.key); }}
          onDragEnd={endDrag}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(CARDS)) { e.preventDefault(); setDropOn(n.key); return; }
            if (!e.dataTransfer.types.includes(NODE)) return;
            const a = aim(e, n);
            if (a) e.preventDefault();
            setIns((o) => (!a ? null : o?.key === a.to.key && o.after === a.after ? o : { key: a.to.key, after: a.after }));
          }}
          onDragLeave={() => setDropOn((d) => (d === n.key ? null : d))}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes(NODE)) return dropCards(e, n);
            e.preventDefault();
            const a = aim(e, n), h = held.current;
            endDrag();
            if (a && h) placeNode(h.node, a.to, a.after);
          }}
          title={HINT[n.type]}
        >
          {n.kids.length ? (
            <button className="ps-twist" title={closed ? 'expand' : 'collapse'} onClick={(e) => { e.stopPropagation(); toggle(n.key); }} onDoubleClick={(e) => e.stopPropagation()}>
              {closed ? <L.ChevronRight /> : <L.ChevronDown />}
            </button>
          ) : <span className="ps-twist" />}
          <span className="ps-kind">{ICON[n.type]}</span>
          {rename === n.key ? (
            <input autoFocus defaultValue={n.frame && n.name === 'Frame' ? '' : n.name} placeholder={n.frame ? 'label' : undefined} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
              onBlur={(e) => { if (n.frame) renameFrame(n.board, n.frame, e.target.value); else renameBoard(n.board, e.target.value); setRename(null); }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); if (e.key === 'Escape') setRename(null); }} />
          ) : <span className="ps-name">{n.name}</span>}
          {n.global ? <span className="ps-global" title={`global references: ${GLOBAL_HINT}`}><L.Globe /></span> : null}
          <i>{n.count}</i>
          <span className="ps-act" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {n.frame ? <button title="delete this frame (what is in it stays)" onClick={() => removeFrame(n.board, n.frame!)}><L.Trash2 /></button> : (
              <>
                <button className={n.global ? 'on' : ''} title={`global references ${n.global ? 'on' : 'off'}: ${GLOBAL_HINT}`} onClick={() => setGlobal(n.board, !n.global)}><L.Globe /></button>
                <button title="duplicate this board" onClick={() => pl.open(duplicateBoard(n.board))}><L.Copy /></button>
                {n.board !== MAIN ? <button title={n.type === 'page' ? 'delete this page (its cards go too; Ctrl+Z brings them back)' : 'delete this board (Ctrl+Z brings it back)'} onClick={() => deleteBoard(n.board)}><L.Trash2 /></button> : null}
              </>
            )}
          </span>
        </div>
        {closed ? null : n.kids.map((k) => row(k, n.kids, depth + 1))}
      </div>
    );
  };

  return (
    <div className="plan-side">
      <div className="ps-h"><b>Boards</b><span className="grow" /><button onClick={() => { const id = createBoard(); pl.open(id); setRename(id); }} title="a new empty board"><L.Plus /> New</button></div>
      <div className="ps-boards" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIns(null); }}>
        {tree.map((n) => row(n, tree, 0))}
      </div>
      {cur.id === MAIN ? <div className="ps-note dim">“{cur.name}” is the main board: the Lyrics stage shows it too.</div> : null}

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
