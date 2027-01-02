// The open board as an outline, over the canvas: its frames in order, what is in each and how far it is. The same tree agents read with
// plan_get_outline (core/boardOutline.ts). A click goes to the frame or card on the board.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { faceOf, madeOn, tallyText } from '../../core/boardFold';
import type { CardNews } from '../../core/boardNews';
import { outlineHead, outlineOf, type OutlineNode } from '../../core/boardOutline';
import { blockName, boardCards, boardLayout, cardImages, imageUrl, isBlock, isVideoSrc, withMembers } from '../../core/plan';
import { isApproved, isRejected } from '../../core/gen';
import type { MediaItem } from '../../core/types';
import { useStore } from '../store';
import { Img } from './Card';

export const OutlineView: React.FC<{ boardId: string; media: MediaItem[]; news: Record<string, CardNews>; sel: ReadonlySet<string>; onGo: (id: string, whole: boolean) => void; close: () => void }> = ({ boardId, media, news, sel, onGo, close }) => {
  const project = useStore((s) => s.project);
  const cards = boardCards(project, boardId);
  const tree = useMemo(() => outlineOf(cards, boardLayout(project, boardId), { media, fresh: (id) => !!news[id], nameOf: (c) => (isBlock(c) ? blockName(project, c) : undefined) }), [cards, project.plan, media, news]);
  const made = madeOn(cards);
  /** frames whose cards are listed: those that hold no frames start shut */
  const [flip, setFlip] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const isOpen = (n: OutlineNode) => n.kids.some((k) => k.kind !== 'card') !== flip.has(n.card.id);
  const toggle = (id: string) => { const s = new Set(flip); if (!s.delete(id)) s.add(id); setFlip(s); };
  const row = (n: OutlineNode, depth: number): React.ReactNode => {
    const c = n.card, frame = n.kind !== 'card', open = frame && isOpen(n);
    const pics = frame ? faceOf(withMembers([c.id], cards).filter((id) => id !== c.id), made).slice(0, 4).flatMap((id) => { const s = made.byId.get(id); return s ? cardImages(s).slice(0, 1) : []; }) : cardImages(c).slice(0, 1);
    const ok = isApproved(c), no = isRejected(c);
    return (
      <React.Fragment key={c.id}>
        <div className={`bo-row ${frame ? 'frame' : ''} ${n.finished || n.status === 'done' ? 'finished' : ''} ${no ? 'no' : ''} ${sel.has(c.id) ? 'sel' : ''}`} onClick={() => onGo(c.id, frame)} title="show it on the board">
          <div className="bo-main" style={{ paddingLeft: depth * 18 }}>
          {n.kids.length ? <button className="bo-twist" onClick={(e) => { e.stopPropagation(); toggle(c.id); }} title={open ? 'collapse' : 'expand'}>{open ? <L.ChevronDown /> : <L.ChevronRight />}</button> : <span className="bo-twist" />}
          <span className="bo-state">{n.finished || ok || n.status === 'done' ? <L.Check className="ok" /> : no ? <L.X className="no" /> : n.status === 'todo' ? <L.Circle className="todo" /> : null}</span>
          <b className={c.kind === 'ref' ? 'dim' : ''}>{n.name || (frame ? 'no label' : c.kind === 'ref' ? 'reference' : 'card')}</b>
          <span className="bo-what">{frame ? tallyText(n.tally!) || 'empty' : c.kind === 'ref' ? '' : n.prompt ? 'prompt' : n.medium === 'text' ? 'text' : n.medium}</span>
          {n.waiting ? <i className="wait">{frame ? `${n.waiting} waiting` : 'waiting'}</i> : null}
          {n.unjudged ? <i className="judge">{frame ? `${n.unjudged} to judge` : 'to judge'}</i> : null}
          {n.fresh ? <i className="new">{frame ? `${n.fresh} new` : 'new'}</i> : null}
          </div>
          <span className="bo-pics">{pics.map((src) => (isVideoSrc(src) ? <video key={src} src={`${imageUrl(src)}#t=0.1`} preload="metadata" muted /> : <Img key={src} className="" src={imageUrl(src)} alt="" loading="lazy" draggable={false} />))}</span>
        </div>
        {open ? n.kids.map((k) => row(k, depth + 1)) : null}
      </React.Fragment>
    );
  };
  return (
    <div className="bo" ref={box} tabIndex={-1} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape' || (e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div className="bo-head"><span>{outlineHead(tree) || 'nothing on this board yet'}</span><button onClick={close} title="back to the board (O or Esc)"><L.X /></button></div>
      <div className="bo-list">{tree.map((n) => row(n, 0))}</div>
    </div>
  );
};
