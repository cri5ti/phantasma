// A frame on the canvas: a dotted rectangle, with an optional label, around cards, groups and other frames. With auto
// layout (the usual) it lays them out itself — a row, a column, or rows wrapping in its width — and is as big as they
// are; cards set absolute sit on top, where their own x / y say. A `free` frame lays nothing out: they keep their own
// places; moving the frame moves them, resizing it moves only its bounds, and what then lies outside is reached with
// the frame's scrollbars. A frame is selected by a click on it; only then is it resized, and dragged by its label or
// edge. A drag in the space inside it is like one on the board's own: it box-selects.
import * as L from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { fmt, FRAME_H, FRAME_W, statusOf, type Flow } from '../../core/plan';
import { verdictOf } from '../../core/gen';
import type { BoardItem } from '../../core/types';
import { Handles, type Edge } from './Card';
import { scrolls } from './frames';
import { StatusMark } from './Status';
import { VerdictMark } from './gen/VerdictBar';

const PAD = 10;

/** a folded frame: what it does not show, in words, and what of that wants looking at */
export interface FoldInfo { shut: boolean; rest?: string; n?: number; w?: number; waiting?: number; unjudged?: number; fresh?: number; toggle: () => void }

/** a block: the section it stands for, what of it is on the editor timeline, and the jump to it on the plan timeline */
export interface BlockInfo {
  name: string;
  color: string;
  /** unset: the section is gone */
  span?: { start: number; end: number };
  /** assets on the timeline in the section / assets in the block */
  marked: number;
  total: number;
  /** zoom the plan timeline to the section and loop it (again: back) */
  onJump?: () => void;
}
const SIDES = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'];
/** a frame with auto layout is as tall as what it holds: only its width is set by hand */
const FLOW_SIDES = ['w', 'e'];
/** the strips along the edges that select a frame (a selected one has resize handles there) */
const EDGES = ['n', 's', 'w', 'e'];

export const FrameView: React.FC<{
  b: BoardItem;
  /** the board it is on */
  board: string;
  selected: boolean;
  editing: boolean;
  /** cards are held over it */
  over: boolean;
  children: React.ReactNode;
  /** a press on the frame itself (its edge, its label, or empty space inside it) */
  onDown: (e: React.MouseEvent) => void;
  onEdit: (on: boolean) => void;
  onPatch: (fn: (x: BoardItem) => void) => void;
  onResize: (e: React.MouseEvent, edge: Edge) => void;
  /** a right-click on it; `edge`: on its edge or label */
  onContext: (e: React.MouseEvent, edge: boolean) => void;
  /** double-click on empty space inside it */
  onAddAt: (e: React.MouseEvent) => void;
  /** what is inside moved (scrolled, or the scrollbars came or went) */
  onLayout: () => void;
  /** it is a block (its label is the section's; renaming it renames the section) */
  block?: BlockInfo;
  /** its auto layout (unset: free — what is in it keeps its own place) */
  flow?: Flow;
  /** what the auto layout places, in order (`children` are then what is absolutely positioned) */
  flowKids?: React.ReactNode;
  /** placed by the auto layout of the board or frame it is in (not by its own x / y) */
  placed?: boolean;
  /** whether it is folded to its result, and the switch (unset: there is nothing in it to fold) */
  fold?: FoldInfo;
}> = ({ b, board, selected, editing, over, children, onDown, onEdit, onPatch, onResize, onContext, onAddAt, onLayout, block, flow, flowKids, placed, fold }) => {
  const w = b.w ?? FRAME_W, h = b.h ?? FRAME_H;
  const status = statusOf(b);
  const verdict = verdictOf(b);
  const twist = fold ? (
    <button className="bf-fold" title={fold.shut ? 'open it: everything in it' : 'fold it to its result'} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); fold.toggle(); }}>{fold.shut ? <L.ChevronRight /> : <L.ChevronDown />}</button>
  ) : null;
  const mark = status || verdict ? <><VerdictMark b={b} at={{ board, id: b.id }} /><StatusMark b={b} at={{ board, id: b.id }} /></> : null;
  const view = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  /** whether the content reaches past the bounds; `nx`, `ny`: how far left of / above them; `sw`, `sh`: the scrolled
   *  size. Unset until measured, so a frame drawn anew keeps its scroll. */
  const [lay, setLay] = useState<{ over: boolean; nx: number; ny: number; sw: number; sh: number } | null>(null);

  useLayoutEffect(() => {
    const p = pane.current;
    if (!p || flow) { if (flow) setLay((o) => (o ? null : o)); return; } // laid out: as big as its content, nothing to scroll
    const run = () => {
      let x0 = 0, y0 = 0, x1 = w, y1 = h;
      for (const k of [...p.children] as HTMLElement[]) {
        const l = k.offsetLeft - b.x, t = k.offsetTop - b.y;
        x0 = Math.min(x0, l); y0 = Math.min(y0, t);
        x1 = Math.max(x1, l + k.offsetWidth); y1 = Math.max(y1, t + k.offsetHeight);
      }
      const out = x0 < -0.5 || y0 < -0.5 || x1 > w + 0.5 || y1 > h + 0.5;
      const nx = x0 < -0.5 ? Math.ceil(PAD - x0) : 0, ny = y0 < -0.5 ? Math.ceil(PAD - y0) : 0;
      // the scrolled size: to the far end of the content, and at least far enough to rest on the frame's own corner
      const next = { over: out, nx, ny, sw: x1 > w + 0.5 ? Math.ceil(nx + x1 + PAD) : nx ? Math.ceil(nx + w) : 0, sh: y1 > h + 0.5 ? Math.ceil(ny + y1 + PAD) : ny ? Math.ceil(ny + h) : 0 };
      setLay((o) => (o && o.over === next.over && o.nx === next.nx && o.ny === next.ny && o.sw === next.sw && o.sh === next.sh ? o : next));
    };
    run();
    const ro = new ResizeObserver(run);
    [...p.children].forEach((k) => ro.observe(k));
    return () => ro.disconnect();
  });
  // The scroll is counted from the frame's own corner, so it holds when the content starts reaching further left or
  // up, and when the frame is drawn anew. Otherwise the element's own scroll is the truth (typing, say, moves it).
  const from = useRef<{ nx: number; ny: number } | null>(null);
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || !lay) return;
    if (!lay.over) { from.current = null; scrolls.delete(b.id); el.scrollLeft = 0; el.scrollTop = 0; return; }
    if (from.current?.nx !== lay.nx || from.current?.ny !== lay.ny) {
      const s = scrolls.get(b.id) ?? { x: 0, y: 0 };
      el.scrollLeft = lay.nx + s.x;
      el.scrollTop = lay.ny + s.y;
      from.current = { nx: lay.nx, ny: lay.ny };
    }
    scrolls.set(b.id, { x: el.scrollLeft - lay.nx, y: el.scrollTop - lay.ny });
  }, [lay]);
  useLayoutEffect(() => { onLayout(); }, [lay]);
  const { over: spills, nx, ny, sw, sh } = lay ?? { over: false, nx: 0, ny: 0, sw: 0, sh: 0 };

  /** the event is the frame's own: not a card's or a nested frame's */
  const own = (e: React.SyntheticEvent) => { const t = e.target as HTMLElement; return t === e.currentTarget || t === view.current || t === pane.current || t.parentElement === view.current; };
  const onScrollbar = (e: React.MouseEvent) => { const el = view.current; return !!el && e.target === el && (e.nativeEvent.offsetX >= el.clientWidth || e.nativeEvent.offsetY >= el.clientHeight); };
  // (laid out: as wide as what it holds, unless it has a width of its own; rows wrap at WRAP_W then)
  const size: React.CSSProperties = fold?.shut ? { maxWidth: fold.w } : flow ? { width: b.w } : { width: w, height: h };
  return (
    <div
      data-id={b.id}
      className={`bframe ${flow ? `bflow l-${flow} ${b.w && !fold?.shut ? 'fixed' : 'hug'}` : ''} ${fold?.shut ? 'shut' : ''} ${placed ? 'placed' : ''} ${b.title || block || mark ? 'labelled' : ''} ${status === 'done' ? 'st-done' : ''} ${verdict ?? ''} ${selected ? 'sel' : ''} ${over ? 'over' : ''} ${block ? 'block' : ''} ${block && !block.span ? 'gone' : ''}`}
      style={{ left: placed ? undefined : b.x, top: placed ? undefined : b.y, ...size, '--blk': block?.color } as React.CSSProperties}
      onMouseDown={(e) => { if (!own(e)) return; if (onScrollbar(e)) { e.stopPropagation(); return; } onDown(e); }}
      onContextMenu={(e) => { const t = e.target as HTMLElement; if (own(e)) onContext(e, false); else if (t.parentElement === e.currentTarget && t.classList.contains('bc-resize')) onContext(e, true); }}
      onDoubleClick={(e) => { if (!own(e)) return; e.stopPropagation(); if (!onScrollbar(e)) onAddAt(e); }}
    >
      {editing ? (
        <input className="bf-label" autoFocus placeholder={block ? 'section name' : 'label (optional)'} defaultValue={block ? block.name : b.title ?? ''}
          onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (block ? block.name : b.title ?? '')) onPatch((x) => { x.title = v || undefined; }); onEdit(false); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLElement).blur(); }} />
      ) : block ? (
        <div className="bf-label bf-block" onMouseDown={(e) => { e.stopPropagation(); onDown(e); }} onContextMenu={(e) => { e.stopPropagation(); onContext(e, true); }} onDoubleClick={(e) => { e.stopPropagation(); if (block.span) onEdit(true); }}
          title={block.span ? `the section “${block.name}” of the plan timeline: what is put in it is planned for this part of the song\n${selected ? 'drag to move the block' : 'click to select the block'} · double-click to rename the section` : 'the section this block stood for is gone from the plan timeline'}>
          {twist}
          <i className="dot" />
          {mark}
          <b>{block.name}</b>
          {block.span ? <span className="t">{fmt(block.span.start)} → {fmt(block.span.end)} · {(block.span.end - block.span.start).toFixed(1)} s</span> : null}
          {block.total ? <span className={`n ${block.marked ? 'on' : ''}`} title={`${block.marked} of the ${block.total} picture(s) / clip(s) in it ${block.marked === 1 ? 'is' : 'are'} on the editor timeline in this section`}><L.Film />{block.marked}/{block.total}</span> : null}
          {block.onJump ? (
            <button className="go" title="zoom the plan timeline to this section and loop it (Space plays) · click again: back to where it was"
              onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); block.onJump!(); }}>
              <L.LocateFixed />
            </button>
          ) : null}
        </div>
      ) : b.title || mark ? (
        <div className="bf-label" onMouseDown={(e) => { e.stopPropagation(); onDown(e); }} onContextMenu={(e) => { e.stopPropagation(); onContext(e, true); }} onDoubleClick={(e) => { e.stopPropagation(); onEdit(true); }} title={selected ? 'drag to move the frame · double-click to rename' : 'click to select the frame · double-click to rename'}>{twist}{mark}{b.title}</div>
      ) : selected ? ( // no label to move it by: a grip in its place
        <div className="bf-label bf-grip" onMouseDown={(e) => { e.stopPropagation(); onDown(e); }} onContextMenu={(e) => { e.stopPropagation(); onContext(e, true); }} onDoubleClick={(e) => { e.stopPropagation(); onEdit(true); }} title="drag to move the frame · double-click to label it"><L.GripHorizontal /></div>
      ) : null}
      {flow ? <>
        {flowKids}
        {fold?.shut ? (
          <button className="bf-more" title="open it: everything in it" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); fold.toggle(); }}>
            <L.ChevronRight /><span>{fold.n ? `${fold.n} more` : 'open'}{fold.rest ? <i>{fold.rest}</i> : null}</span>
            {fold.waiting ? <b className="wait">{fold.waiting} waiting</b> : null}{fold.unjudged ? <b className="judge">{fold.unjudged} to judge</b> : null}{fold.fresh ? <b className="new">{fold.fresh} new</b> : null}
          </button>
        ) : !React.Children.count(flowKids) ? <div className="bf-empty dim">{over ? '' : 'drop cards here'}</div> : null}
        <div className="bf-pane" ref={pane} style={{ left: -b.x, top: -b.y }}>{children}</div>
      </> : (
        <div className={`bf-view ${spills ? 'scroll' : ''}`} ref={view}
          onScroll={(e) => { if (!spills || e.target !== view.current) return; const el = view.current!; scrolls.set(b.id, { x: el.scrollLeft - nx, y: el.scrollTop - ny }); onLayout(); }}>
          <div className="bf-pane" ref={pane} style={{ left: nx - b.x, top: ny - b.y }}>{children}</div>
          {spills ? <div className="bf-size" style={{ width: sw || 1, height: sh || 1 }} /> : null}
        </div>
      )}
      {selected ? <Handles sides={flow ? FLOW_SIDES : SIDES} title={flow ? 'drag the side to change the width: what is in it follows (its height is that of what it holds)' : 'drag any edge to resize the frame'} onResize={onResize} /> : EDGES.map((s) => (
        <div key={s} className={`bf-edge ${s}`} title="click to select the frame" onMouseDown={(e) => { e.stopPropagation(); onDown(e); }} onContextMenu={(e) => { e.stopPropagation(); onContext(e, true); }} onDoubleClick={(e) => e.stopPropagation()} />
      ))}
    </div>
  );
};
