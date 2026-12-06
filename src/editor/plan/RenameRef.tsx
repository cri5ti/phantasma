// An `@name` that stands for nothing, listed in red at the top of its card: a click offers the names that can be seen
// from there (or a new one, typed) to write in its place.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import { renameRef } from '../../core/gen';
import { cardImages, imageUrl, plainText, stillOf } from '../../core/plan';
import type { Names, Place } from '../../core/planNames';
import { anchorOf, Popover, type Anchor } from '../PickMenu';
import { editBoard } from './actions';
import { atOptions } from './Card';

const swallow = (e: React.SyntheticEvent) => e.stopPropagation();

export const BadRefChip: React.FC<{ name: string; names: Names; place: Place }> = ({ name, names, place }) => {
  const [open, setOpen] = useState<{ anchor: Anchor; opener: Element } | null>(null);
  return (
    // (the popup is drawn on the page itself, but its events still come up through here: none are the card's)
    <span style={{ display: 'contents' }} onMouseDown={swallow} onClick={swallow} onDoubleClick={swallow} onKeyDown={swallow} onPaste={swallow} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <button className="bc-refchip bad" title={`${names.missing(name)}\nclick to rename it`}
        onClick={(e) => setOpen(open ? null : { anchor: anchorOf(e.currentTarget), opener: e.currentTarget })}>
        <L.CircleHelp /><b>{name}</b>
      </button>
      {open ? (
        <Popover anchor={open.anchor} opener={open.opener} close={() => setOpen(null)}>
          <RenameRef name={name} names={names} place={place} close={() => setOpen(null)} />
        </Popover>
      ) : null}
    </span>
  );
};

const RenameRef: React.FC<{ name: string; names: Names; place: Place; close: () => void }> = ({ name, names, place, close }) => {
  const [typed, setTyped] = useState('');
  /** the row picked with the arrows (-1: none, Enter takes what is typed) */
  const [row, setRow] = useState(-1);
  const options = atOptions(names, place).filter((h) => h.card?.id !== place.card);
  const to = typed.trim().replace(/^@\s*/, '');
  const ok = !!to && !/[@#[\]\n]/.test(to);

  const apply = (next: string) => {
    close();
    editBoard(place.board, (d) => {
      const c = d.board.find((x) => x.id === place.card);
      if (c?.text) c.text = renameRef(c.text, cardImages(c), names, place, name, next);
    }, { label: `Rename @${name} to @${next}` });
  };

  return (
    <div className="rr">
      <div className="rr-h">replace <b>@{name}</b> with</div>
      <label className="rr-name">Rename:
        <input autoFocus value={typed} placeholder="new name" spellCheck={false}
          onChange={(e) => { setTyped(e.target.value); setRow(-1); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) { e.preventDefault(); setRow(e.key === 'ArrowDown' ? (row + 1) % options.length : (row <= 0 ? options.length : row) - 1); }
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (row >= 0 && options[row]) apply(options[row].name); else if (ok) apply(to); }
          }} />
      </label>
      <div className="rr-list">
        {options.map((h, i) => {
          const pic = h.card && !h.clash ? stillOf(h.card) : undefined;
          return (
            <div key={h.name} ref={i === row ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} className={`bc-pop-it ${i === row ? 'on' : ''}`} onMouseEnter={() => setRow(i)} onClick={() => apply(h.name)}>
              {pic ? <img src={imageUrl(pic)} alt="" draggable={false} /> : h.clash ? <L.TriangleAlert className="amb" /> : <L.StickyNote />}
              <b>@{h.name}</b>
              <i>{h.clash ? 'several cards have this name' : plainText(h.card?.text).replace(/\s+/g, ' ').slice(0, 28)}</i>
              {h.page ? <small title={`on the page “${h.page}”`}><L.FileText />{h.page}</small> : null}
            </div>
          );
        })}
        {!options.length ? <div className="bc-pop-none">no named cards to see from here — give a card a title like <b>@maya</b></div> : null}
      </div>
    </div>
  );
};
