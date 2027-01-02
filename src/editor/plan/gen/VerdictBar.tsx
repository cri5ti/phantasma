// Under a generated picture / clip: approve it (I like it) or reject it (the card fades) — a mark and nothing else — and,
// separately, add it to the footage. Once judged the two buttons go, and an icon in the card's corner says which it was
// (a click on it takes the verdict back). Next to it, a way to the card the prompt is on.
import * as L from 'lucide-react';
import React from 'react';
import { takeOf, verdictOf, type Verdict } from '../../../core/gen';
import { shotsOn, shotsText } from '../../../core/shots';
import type { BoardItem } from '../../../core/types';
import { showInMedia } from '../../mediaActions';
import { useStore } from '../../store';
import { askFootage } from './FootagePop';
import { goToGenerator } from './origin';
import { addCardsToFootage, setVerdict, useAdding, type CardAt } from './verdict';

export const VERDICT_ICON: Record<Verdict, React.ReactNode> = { approved: <L.ThumbsUp />, rejected: <L.ThumbsDown /> };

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
      {!left ? <button className="in" title="in the footage — click to show it in Media; right-click the card to put it on the timeline or move it to another folder"
        onClick={(e) => { const pic = e.currentTarget.closest<HTMLElement>('[data-pic]')?.dataset.pic; showInMedia(takeOf(b, pic && files.includes(pic) ? pic : files[0], media)!); }}><L.Check /> in footage</button> : (
        <button className="foot" disabled={busy} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); askFootage({ x: r.left, y: r.bottom + 4, board: at.board, files: fresh, go: (to) => addCardsToFootage([at], to) }); }}
          title={`add ${files.length > 1 ? (left === files.length ? `the ${files.length} files` : `${left} more file${left > 1 ? 's' : ''}`) : 'it'} to the footage: pick the folder and the name. Cannot be undone`}>
          {busy ? <span className="spin" /> : <L.FilePlus2 />} {busy ? 'adding…' : left < files.length ? `+${left} to footage` : 'To footage'}
        </button>
      )}
    </div>
  );
};

/** the verdict: in a card's corner, on a frame's or group's label */
export const VerdictMark: React.FC<{ b: BoardItem; at: CardAt }> = ({ b, at }) => {
  const v = verdictOf(b);
  if (!v) return null;
  return (
    <button className={`bc-judged ${v}`} title={`${v}${b.verdictFrom ? ', as the picture it was cut from' : ''} — click to take that back (Ctrl / ⌘ + ${v === 'approved' ? 'A' : 'J'})`}
      onMouseDown={press} onDoubleClick={own} onClick={(e) => { own(e); setVerdict([at], null); }}>{VERDICT_ICON[v]}</button>
  );
};

/** how many shots of its pictures were approved, rejected or have a note */
const ShotMarks: React.FC<{ b: BoardItem }> = ({ b }) => {
  const list = shotsOn(b);
  if (!list.length) return null;
  const n = (v: Verdict) => list.filter((s) => s.verdict === v).length, notes = list.filter((s) => s.note && !s.verdict).length;
  return (
    <span className="bc-shots" title={`${shotsText(b)} — open the picture and press G to go through them`}>
      {n('approved') ? <span className="y">{n('approved')} ✓</span> : null}{n('rejected') ? <span className="n">{n('rejected')} ✕</span> : null}{notes ? <span>{notes} ✎</span> : null}
    </span>
  );
};

/** in the corner of a card: to the card it was made from (a generated one), and the verdict it got */
export const CardMarks: React.FC<{ b: BoardItem; at: CardAt }> = ({ b, at }) => {
  return (
    <>
      {b.source?.job && !b.gen ? <button className="bc-origin" title={`go to the card this was generated from${b.source?.model ? ` · ${b.source.model}` : ''}`} onMouseDown={own} onDoubleClick={own} onClick={(e) => { own(e); goToGenerator(b); }}><L.Sparkles /></button> : null}
      <ShotMarks b={b} />
      <VerdictMark b={b} at={at} />
    </>
  );
};
