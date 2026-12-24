// Under a generated picture / clip: approve it (I like it) or reject it (the card fades) — a mark and nothing else —
// and, separately, add it to the footage.
import * as L from 'lucide-react';
import React from 'react';
import { takeOf, verdictOf } from '../../../core/gen';
import type { BoardItem } from '../../../core/types';
import { useStore } from '../../store';
import { addCardsToFootage, setVerdict, useAdding, type CardAt } from './verdict';

export const VerdictBar: React.FC<{ b: BoardItem; at: CardAt; files: string[] }> = ({ b, at, files }) => {
  const media = useStore((s) => s.media);
  const busy = useAdding(at.id);
  const left = files.filter((src) => !takeOf(b, src, media)).length;
  const v = verdictOf(b);
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className="bc-verdict" onMouseDown={own} onDoubleClick={own}>
      <button className={`yes ${v === 'approved' ? 'on' : ''}`} onClick={() => setVerdict([at], v === 'approved' ? null : 'approved')}
        title={v === 'approved' ? 'approved — click to take that back' : 'approve: mark it as liked (tag #approved). It stays where it is; use Add to footage to make it footage'}>
        <L.ThumbsUp /> {v === 'approved' ? 'Approved' : 'Approve'}
      </button>
      <button className={`no ${v === 'rejected' ? 'on' : ''}`} onClick={() => setVerdict([at], v === 'rejected' ? null : 'rejected')}
        title={v === 'rejected' ? 'rejected — click to take that back' : 'reject: the card fades and is tagged #rejected'}>
        <L.ThumbsDown /> {v === 'rejected' ? 'Rejected' : 'Reject'}
      </button>
      {!left ? <span className="in" title="in the footage (Media) — right-click to put it on the timeline"><L.Check /> in footage</span> : (
        <button className="foot" disabled={busy} onClick={() => addCardsToFootage([at])}
          title={`add to the footage: ${files.length > 1 ? `${left === files.length ? `the ${files.length} files are` : `${left} more file${left > 1 ? 's' : ''} are`} copied` : 'it is copied'} into footage/generated/ and shows in Media. Cannot be undone`}>
          {busy ? <span className="spin" /> : <L.FilePlus2 />} {busy ? 'adding…' : left < files.length ? `+${left} to footage` : 'To footage'}
        </button>
      )}
    </div>
  );
};
