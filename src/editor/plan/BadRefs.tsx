// The board toolbar's check: how many cards of the open board have bad references (quiet when none has). A click lists
// them: click one to go to it, ✕ to dismiss its warning, or dismiss them all; what was dismissed is under "x dismissed",
// to bring back.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import type { BadRef, CardIssues } from '../../core/boardCheck';
import { anchorOf, Popover, type Anchor } from '../PickMenu';
import { dismissed, dismissIssues, restoreIssues, useIssues, warned } from './check';
import { pl } from './state';

const Row: React.FC<{ i: CardIssues; refs: BadRef[]; children: React.ReactNode }> = ({ i, refs, children }) => (
  <div className="br-it" title="click to go to the card" onClick={() => pl.set({ sel: [i.card.id], focus: { id: i.card.id, n: Date.now() } })}>
    <div className="br-what">
      <b>{i.name}</b>
      <div>{refs.map((r) => <span key={r.key} className="br-ref" title={r.why}>{r.ref}</span>)}</div>
    </div>
    <span onClick={(e) => e.stopPropagation()}>{children}</span>
  </div>
);

export const BadRefsButton: React.FC<{ boardId: string }> = ({ boardId }) => {
  const all = useIssues().get(boardId);
  const list = warned(all), hidden = dismissed(all);
  const [open, setOpen] = useState<{ anchor: Anchor; opener: Element } | null>(null);
  const [more, setMore] = useState(false);
  const close = () => { setOpen(null); setMore(false); };
  const n = list.length;
  return (
    <>
      <button className={`br-open ${n ? 'bad' : 'icon'} ${open ? 'on' : ''}`}
        title={`${n ? `${n} card${n === 1 ? ' has' : 's have'} bad references` : 'no bad references on this board'}${hidden.length ? ` (${hidden.length} dismissed)` : ''}`}
        onClick={(e) => (open ? close() : setOpen({ anchor: anchorOf(e.currentTarget), opener: e.currentTarget }))}><L.TriangleAlert />{n ? ` ${n}` : null}</button>
      {open ? (
        <Popover anchor={open.anchor} opener={open.opener} close={close}>
          <div className="br">
            <div className="br-h">{n ? 'Cards with bad references' : 'No bad references on this board'}</div>
            {n ? (
              <div className="br-list">
                {list.map((i) => (
                  <Row key={i.card.id} i={i} refs={i.open}>
                    <button className="icon" title="dismiss: stop warning about this card (a new bad reference on it warns again)" onClick={() => dismissIssues(boardId, [i])}><L.X /></button>
                  </Row>
                ))}
              </div>
            ) : null}
            {n || hidden.length ? (
              <div className="br-foot">
                {hidden.length ? <button className={`br-more ${more ? 'on' : ''}`} title={more ? 'hide what was dismissed' : 'show what was dismissed, to bring it back'} onClick={() => setMore(!more)}>{hidden.length} dismissed</button> : null}
                <span className="grow" />
                {n ? <button onClick={() => dismissIssues(boardId, list)} title="stop warning about all of these">Dismiss all</button> : null}
              </div>
            ) : null}
            {more && hidden.length ? (
              <div className="br-list br-hidden">
                {hidden.map((i) => (
                  <Row key={i.card.id} i={i} refs={i.dismissed}>
                    <button className="icon" title="undismiss: warn about this card again" onClick={() => restoreIssues(boardId, [i])}><L.Undo2 /></button>
                  </Row>
                ))}
              </div>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </>
  );
};
