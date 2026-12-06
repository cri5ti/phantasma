// Under a generated picture / clip: accept it into the footage, or reject it (the card fades and is tagged).
import * as L from 'lucide-react';
import React from 'react';
import { isRejected, takeOf } from '../../../core/gen';
import type { BoardItem } from '../../../core/types';
import { useStore } from '../../store';
import { acceptCards, setRejected, useAccepting, type CardAt } from './verdict';

export const VerdictBar: React.FC<{ b: BoardItem; at: CardAt; files: string[] }> = ({ b, at, files }) => {
  const media = useStore((s) => s.media);
  const busy = useAccepting(at.id);
  const left = files.filter((src) => !takeOf(b, src, media)).length;
  const rejected = isRejected(b);
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className="bc-verdict" onMouseDown={own} onDoubleClick={own}>
      {!left && !rejected ? <span className="in" title="in the footage (Media) — right-click to put it on the timeline"><L.Check /> in footage</span> : (
        <>
          <button className="yes" disabled={busy} onClick={() => acceptCards([at])} title={`accept: ${files.length > 1 ? `the ${files.length} files become` : 'it becomes'} footage (footage/generated/)`}>
            {busy ? <span className="spin" /> : <L.Check />} {busy ? 'adding…' : left && left < files.length ? `Accept ${left} more` : 'Accept'}
          </button>
          <button className={`no ${rejected ? 'on' : ''}`} disabled={busy} onClick={() => setRejected([at], !rejected)} title={rejected ? 'rejected — click to take that back' : 'reject: the card fades and is tagged #rejected'}>
            <L.X /> {rejected ? 'Rejected' : 'Reject'}
          </button>
        </>
      )}
    </div>
  );
};
