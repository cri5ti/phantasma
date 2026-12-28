// Under a generated picture / clip: approve it (I like it) or reject it (the card fades) — a mark and nothing else — and,
// separately, add it to the footage. Once judged the two buttons go, and an icon in the card's corner says which it was
// (a click on it takes the verdict back). Next to it, a way to the card the prompt is on.
import * as L from 'lucide-react';
import React from 'react';
import { takeOf, verdictOf } from '../../../core/gen';
import type { BoardItem } from '../../../core/types';
import { useStore } from '../../store';
import { askFootage } from './FootagePop';
import { goToGenerator } from './origin';
import { addCardsToFootage, setVerdict, useAdding, type CardAt } from './verdict';

export const own = (e: React.SyntheticEvent) => e.stopPropagation();
/** these buttons go away when clicked: the keyboard goes to the board, not to them */
export const press = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.closest<HTMLElement>('.board-canvas')?.focus({ preventScroll: true }); };

export const VerdictBar: React.FC<{ b: BoardItem; at: CardAt; files: string[] }> = ({ b, at, files }) => {
  const media = useStore((s) => s.media);
  const busy = useAdding(at.id);
  const fresh = files.filter((src) => !takeOf(b, src, media));
  const left = fresh.length;
  const v = verdictOf(b);
  if (v === 'rejected') return null;
  return (
    <div className="bc-verdict" onMouseDown={press} onDoubleClick={own}>
      {v ? null : <>
        <button className="yes" onClick={() => setVerdict([at], 'approved')} title="approve (Ctrl / ⌘ + A): mark it as liked. It stays where it is; To footage makes it footage"><L.ThumbsUp /> Approve</button>
        <button className="no" onClick={() => setVerdict([at], 'rejected')} title="reject (Ctrl / ⌘ + J): the card fades"><L.ThumbsDown /> Reject</button>
      </>}
      {!left ? <span className="in" title="in the footage (Media) — right-click to put it on the timeline"><L.Check /> in footage</span> : (
        <button className="foot" disabled={busy} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); askFootage({ x: r.left, y: r.bottom + 4, board: at.board, files: fresh, go: (to) => addCardsToFootage([at], to) }); }}
          title={`add ${files.length > 1 ? (left === files.length ? `the ${files.length} files` : `${left} more file${left > 1 ? 's' : ''}`) : 'it'} to the footage: pick the folder and the name. Cannot be undone`}>
          {busy ? <span className="spin" /> : <L.FilePlus2 />} {busy ? 'adding…' : left < files.length ? `+${left} to footage` : 'To footage'}
        </button>
      )}
    </div>
  );
};

/** in the corner of a card: to the card it was made from (a generated one), and the verdict it got */
export const CardMarks: React.FC<{ b: BoardItem; at: CardAt }> = ({ b, at }) => {
  const v = verdictOf(b);
  return (
    <>
      {b.source?.job && !b.gen ? <button className="bc-origin" title={`go to the card this was generated from${b.source?.model ? ` · ${b.source.model}` : ''}`} onMouseDown={own} onDoubleClick={own} onClick={(e) => { own(e); goToGenerator(b); }}><L.Sparkles /></button> : null}
      {v ? <button className={`bc-judged ${v}`} title={`${v} — click to take that back (Ctrl / ⌘ + ${v === 'approved' ? 'A' : 'J'})`} onMouseDown={press} onDoubleClick={own} onClick={(e) => { own(e); setVerdict([at], null); }}>{v === 'approved' ? <L.ThumbsUp /> : <L.ThumbsDown />}</button> : null}
    </>
  );
};
