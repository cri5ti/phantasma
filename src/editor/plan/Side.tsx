// Plan stage side panel: the tree of boards, with their frames and pages (expand / collapse; drag to reorder; create,
// rename, duplicate, delete — in the row's right-click menu; drop cards on a row to move / Alt-copy them there) and the tag filter for the open board.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { awaitsVerdict, inRejected, verdictState, type VerdictFilter } from '../../core/gen';
import type { BoardItem } from '../../core/types';
import { boardCards, boardsOf, cardTags, isBox, MAIN, planTree, withMembers, type TreeNode } from '../../core/plan';
import { useStore } from '../store';
import { createBoard, deleteBoard, deleteEmptyBoards, duplicateBoard, editBoard, moveBoard, placeNode, removeFrame, renameBoard, renameFrame, sendCards, mediaDirItem, setReach, GLOBAL_HINT, LOCAL_HINT } from './actions';
import { goToCard } from './gen/goto';
import { setVerdict } from './gen/verdict';
import { useIssues, warned } from './check';
import { markSeen, useNews } from './news';
import { ContextMenu, type MenuItem } from './Menu';
import { pl, usePlan } from './state';
import { openInScript } from '../script/goto';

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
/** the keys of every row that has rows under it */
const allKeys = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.kids.length ? [n.key, ...allKeys(n.kids)] : []));
const holds = (n: TreeNode, key: string): boolean => n.key === key || n.kids.some((k) => holds(k, key));

/** a card waiting for the person: an agent's proposal to send (gen/proposal.ts), or a generated result to accept / reject */
interface Waiting { board: string; card: string }

/** for each row, the cards `waits` under it, in order: on its board (a frame: inside it), then in the pages below it */
function waitingByRow(project: Parameters<typeof boardCards>[0], tree: TreeNode[], waits: (c: BoardItem, board: string) => boolean): Map<string, Waiting[]> {
  const out = new Map<string, Waiting[]>();
  const walk = (n: TreeNode): { list: Waiting[]; pages: Waiting[] } => {
    const cards = boardCards(project, n.board);
    const inside = n.frame ? new Set(withMembers([n.frame], cards)) : null;
    const own = cards.filter((c) => waits(c, n.board) && (!inside || inside.has(c.id))).map((c) => ({ board: n.board, card: c.id }));
    const pages: Waiting[] = [];
    for (const k of n.kids) { const r = walk(k); pages.push(...(k.type === 'page' ? r.list : r.pages)); }
    const list = [...own, ...pages];
    if (list.length) out.set(n.key, list);
    return { list, pages };
  };
  tree.forEach(walk);
  return out;
}

const VERDICTS: [VerdictFilter, string, React.ReactNode, string][] = [
  ['approved', 'approved', <L.ThumbsUp />, 'show the cards you approved'],
  ['rejected', 'rejected', <L.ThumbsDown />, 'show the cards you rejected'],
  ['open', 'not judged', <L.CircleDashed />, 'show the generated cards you have not approved or rejected yet'],
];

const ICON = { board: <L.LayoutDashboard />, page: <L.FileText />, frame: <L.Frame /> };
const HINT = {
  board: 'a board · click to open · double-click to rename · right-click for more · drag to reorder, or onto another board to nest it (its middle) · drop cards here to move them (Alt = copy)',
  page: 'a page: a board opened by a card · click to open · double-click to rename (renames its card) · drag to reorder · drop cards here to move them (Alt = copy)',
  frame: 'a frame · click to show and select it · double-click to label · right-click for more · drag to reorder · drop cards here to move them into it (Alt = copy)',
};

export const PlanSide: React.FC = () => {
  const project = useStore((s) => s.project);
  const active = usePlan((s) => s.board);
  const sel = usePlan((s) => s.sel);
  const fTags = usePlan((s) => s.tags);
  const any = usePlan((s) => s.any);
  const fVerdicts = usePlan((s) => s.verdicts);
  const boards = useMemo(() => boardsOf(project), [project.plan]);
  const tree = useMemo(() => planTree(project), [project.plan]);
  const media = useStore((s) => s.media);
  const toSend = useMemo(() => waitingByRow(project, tree, (c) => !!c.proposal), [tree, project.plan]);
  const toJudge = useMemo(() => {
    // (what is in a frame that was rejected as a whole waits for nothing)
    const out = new Map<string, Set<string>>();
    const turnedDown = (board: string) => { let s = out.get(board); if (!s) out.set(board, (s = inRejected(boardCards(project, board)))); return s; };
    return waitingByRow(project, tree, (c, board) => awaitsVerdict(c, media) && !turnedDown(board).has(c.id));
  }, [tree, project.plan, media]);
  const making = useMemo(() => waitingByRow(project, tree, (c) => !!c.gen && !c.gen.error), [tree, project.plan]);
  const news = useNews();
  // (a result nobody judged is counted as that)
  const unseen = useMemo(() => waitingByRow(project, tree, (c, board) => !!news[board]?.[c.id] && !awaitsVerdict(c, media)), [tree, project.plan, news, media]);
  const issues = useIssues();
  const bad = useMemo(() => {
    const by = new Map([...issues].map(([id, l]) => [id, new Set(warned(l).map((i) => i.card.id))]));
    return waitingByRow(project, tree, (c, board) => !!by.get(board)?.has(c.id));
  }, [tree, issues]);
  const [rename, setRename] = useState<string | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; n: TreeNode } | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [shut, setShut] = useState(loadShut);
  const keep = (next: Set<string>) => { setShut(next); try { localStorage.setItem(SHUT, JSON.stringify([...next])); } catch { /* ignore */ } };
  const toggle = (key: string) => { const next = new Set(shut); if (!next.delete(key)) next.add(key); keep(next); };
  const emptyN = boards.filter((b) => b.id !== MAIN && !b.board.length).length;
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
  /** the open board's cards by what the person made of them */
  const verdicts = useMemo(() => {
    const n = { approved: 0, rejected: 0, open: 0 };
    for (const b of cur.board) { const v = isBox(b) ? undefined : verdictState(b); if (v) n[v]++; } // (the filter is for cards)
    return n;
  }, [cur.board]);

  // ---- dragging a row: it moves among the rows that share its parent ---------------------------------------------
  const held = useRef<{ node: TreeNode; among: TreeNode[] } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [ins, setIns] = useState<{ key: string; after: boolean } | null>(null);
  /** where the held row would go, pointing at row `n`. A frame only moves among the rows of its parent. A board or page
   *  goes anywhere but into itself: the middle of a row nests it there, the edges put it before / after that row. */
  const aim = (e: React.DragEvent, n: TreeNode): { to: TreeNode; after: boolean; into: boolean } | null => {
    const h = held.current;
    if (!h) return null;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (h.node.type === 'frame') {
      const to = h.among.find((x) => holds(x, n.key));
      if (!to || to.key === h.node.key) return null;
      return { to, after: to.key !== n.key || e.clientY > r.top + r.height / 2, into: false };
    }
    if (holds(h.node, n.key)) return null;
    const f = (e.clientY - r.top) / r.height;
    if (h.node.board === MAIN) return n.type === 'board' && f !== 0.5 ? { to: n, after: f >= 0.5, into: false } : null; // the default board only reorders
    return { to: n, after: f >= 0.5, into: f > 0.28 && f < 0.72 };
  };
  const endDrag = () => { held.current = null; setMoving(null); setIns(null); setDropOn(null); };

  const dropCards = (e: React.DragEvent, n: TreeNode) => {
    setDropOn(null);
    const raw = e.dataTransfer.getData(CARDS);
    if (!raw) return;
    e.preventDefault();
    const j = JSON.parse(raw) as { board: string; ids: string[] };
    const k = sendCards(j.ids, j.board, n.board, e.altKey, n.frame);
    if (k) pl.toast(`${e.altKey ? 'Copied' : 'Moved'} ${k} card(s) to ${n.name} - Ctrl+Z to undo`);
  };
  /** the badge: to the first proposal under the row, and on to the next at each click */
  const nextWaiting = (list: Waiting[]) => {
    const at = list.findIndex((w) => w.board === cur.id && sel.includes(w.card));
    const w = list[(at + 1) % list.length];
    goToCard(w.board, w.card);
  };
  /** the row's right-click menu: what used to show as buttons on hover */
  const menuItems = (n: TreeNode): MenuItem[] => {
    const rn: MenuItem = { label: 'Rename', icon: <L.Pencil />, run: () => setRename(n.key) };
    // results nobody judged yet, here and below: one verdict for all of them
    const open = toJudge.get(n.key) ?? [];
    const judge: MenuItem[] = open.length ? [
      { label: `Approve ${open.length} result${open.length === 1 ? '' : 's'}`, icon: <L.ThumbsUp />, title: 'mark them all as liked; nothing else changes', run: () => setVerdict(open.map((w) => ({ board: w.board, id: w.card })), 'approved') },
      { label: `Reject ${open.length} result${open.length === 1 ? '' : 's'}`, icon: <L.ThumbsDown />, title: 'fade them all', run: () => setVerdict(open.map((w) => ({ board: w.board, id: w.card })), 'rejected') },
      { sep: true },
    ] : [];
    const fresh = unseen.get(n.key) ?? [];
    if (fresh.length) judge.push({ label: `Mark ${fresh.length} new as seen`, icon: <L.CheckCheck />, title: 'what the AI added or changed, here and in the pages below', run: () => markSeen(fresh) }, { sep: true });
    if (n.frame) return [...judge, rn, { label: 'Hide from the side list', icon: <L.EyeOff />, run: () => editBoard(n.board, (d) => { const f = d.board.find((c) => c.id === n.frame); if (f) delete f.outline; }, { label: 'Hide frame from outline' }) }, { sep: true }, { label: 'Delete frame', icon: <L.Trash2 />, danger: true, title: 'what is in it stays', run: () => removeFrame(n.board, n.frame!) }];
    return [
      ...judge,
      rn,
      { label: 'Global references', icon: <L.Globe />, on: n.global, title: GLOBAL_HINT, run: () => setReach(n.board, n.global ? undefined : 'global') },
      { label: 'Local only references', icon: <L.Lock />, on: n.local, title: LOCAL_HINT, run: () => setReach(n.board, n.local ? undefined : 'local') },
      { ...mediaDirItem(n.board), icon: <L.FolderInput /> },
      { label: 'Duplicate', icon: <L.Copy />, run: () => pl.open(duplicateBoard(n.board)) },
      ...(n.board !== MAIN ? [{ sep: true } as MenuItem, { label: n.type === 'page' ? 'Delete page' : 'Delete board', icon: <L.Trash2 />, danger: true, title: n.type === 'page' ? 'its cards go too; Ctrl+Z brings them back' : 'Ctrl+Z brings it back', run: () => deleteBoard(n.board) } as MenuItem] : []),
    ];
  };
  /** a row's badge for one kind of waiting card (none: nothing shown) */
  const badge = (n: TreeNode, by: Map<string, Waiting[]>, kind: string, icon: React.ReactNode, noun: string, what: string) => {
    const list = by.get(n.key);
    if (!list) return null;
    return (
      <button className={`ps-ask ${kind}`} title={`${list.length} ${noun}${list.length === 1 ? '' : 's'} ${what} — click to go to ${list.length === 1 ? 'it' : 'the first (again: the next)'}`}
        onClick={(e) => { e.stopPropagation(); nextWaiting(list); }} onDoubleClick={(e) => e.stopPropagation()} draggable={false}>
        {icon}{list.length}
      </button>
    );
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
          onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, n }); }}
          onDoubleClick={() => setRename(n.key)}
          onDragStart={(e) => { held.current = { node: n, among }; e.dataTransfer.setData(NODE, n.key); e.dataTransfer.effectAllowed = 'move'; setMoving(n.key); }}
          onDragEnd={endDrag}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(CARDS)) { e.preventDefault(); setDropOn(n.key); return; }
            if (!e.dataTransfer.types.includes(NODE)) return;
            const a = aim(e, n);
            if (a) e.preventDefault();
            setDropOn(a?.into ? n.key : null);
            setIns((o) => (!a || a.into ? null : o?.key === a.to.key && o.after === a.after ? o : { key: a.to.key, after: a.after }));
          }}
          onDragLeave={() => setDropOn((d) => (d === n.key ? null : d))}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes(NODE)) return dropCards(e, n);
            e.preventDefault();
            const a = aim(e, n), h = held.current;
            endDrag();
            if (!a || !h) return;
            if (h.node.type === 'frame') placeNode(h.node, a.to, a.after);
            else if (moveBoard(h.node, a.to, a.into ? 'into' : a.after ? 'after' : 'before') && a.into && shut.has(a.to.key)) { const next = new Set(shut); next.delete(a.to.key); keep(next); }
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
          {n.from ? (
            <button className="ps-script" title={`from the Script: ${n.from.t === 'notes' ? 'its notes' : n.from.t === 'page' ? 'a note page' : 'a character or place'} — click to open it there`}
              onClick={(e) => { e.stopPropagation(); openInScript(n.from!); }} onDoubleClick={(e) => e.stopPropagation()} draggable={false}><L.ScrollText /></button>
          ) : null}
          {n.global ? <span className="ps-global" title={`global references: ${GLOBAL_HINT}`}><L.Globe /></span> : null}
          {n.local ? <span className="ps-global" title={`local only references: ${LOCAL_HINT}`}><L.Lock /></span> : null}
          {badge(n, bad, 'bad', <L.TriangleAlert />, 'card', 'with bad references')}
          {badge(n, making, 'making', <L.Loader />, 'card', 'under generation')}
          {badge(n, toSend, 'send', <L.Bot />, 'request', 'an agent proposed, waiting for you to send or discard')}
          {badge(n, unseen, 'new', null, 'card', 'the AI added or changed since you looked')}
          {badge(n, toJudge, 'judge', <L.ThumbsUp />, 'result', 'made by a generation, waiting for your verdict: approve or reject')}
          <i>{n.count}</i>
        </div>
        {closed ? null : n.kids.map((k) => row(k, n.kids, depth + 1))}
      </div>
    );
  };

  return (
    <div className="plan-side">
      <div className="ps-h ps-tools">
        <button className="icon" onClick={() => { const id = createBoard(); pl.open(id); setRename(id); }} title="a new empty board"><L.Plus /></button>
        <button className="icon" onClick={() => keep(new Set())} title="expand all" disabled={!shut.size}><L.ChevronsUpDown /></button>
        <button className="icon" onClick={() => keep(new Set(allKeys(tree)))} title="collapse all"><L.ChevronsDownUp /></button>
        <span className="grow" />
        <button className={`icon ${more ? 'on' : ''}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMore(more ? null : { x: r.left, y: r.bottom + 2 }); }} title="more"><L.Ellipsis /></button>
      </div>
      <div className="ps-boards" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIns(null); }}>
        {tree.map((n) => row(n, tree, 0))}
      </div>
      {more ? <ContextMenu x={more.x} y={more.y} close={() => setMore(null)} items={[
        { label: `Delete empty${emptyN ? ` (${emptyN})` : ''}`, icon: <L.Trash2 />, danger: true, disabled: !emptyN, title: 'every board and page with no cards on it; the default board stays. Ctrl+Z brings them back', run: () => { const k = deleteEmptyBoards(); pl.toast(`Deleted ${k} empty board${k === 1 ? '' : 's'} - Ctrl+Z to undo`); } },
      ]} /> : null}
      {ctx ? <ContextMenu x={ctx.x} y={ctx.y} items={menuItems(ctx.n)} close={() => setCtx(null)} /> : null}
      {cur.id === MAIN ? <div className="ps-note dim">“{cur.name}” is the main board: the Lyrics stage shows it too.</div> : null}

      {verdicts.approved + verdicts.rejected + verdicts.open || fVerdicts.length ? <>
        <div className="ps-h"><b>Verdict</b><span className="grow" />{fVerdicts.length ? <button onClick={() => pl.set({ verdicts: [] })} title="clear the filter">clear</button> : null}</div>
        <div className="ps-tags ps-verdicts">
          {VERDICTS.map(([v, label, icon, title]) => <span key={v} className={`chip ${fVerdicts.includes(v) ? 'on' : ''}`} title={title} onClick={() => pl.set({ verdicts: fVerdicts.includes(v) ? fVerdicts.filter((x) => x !== v) : [...fVerdicts, v] })}>{icon} {label} <i>{verdicts[v]}</i></span>)}
        </div>
      </> : null}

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
