// A request that uses cards the person rejected: said in red wherever the request is shown (the bar, its preview, an agent's
// proposal and the review). Worked out from the boards as they are now, so rejecting a card marks the proposals that use it.
import * as L from 'lucide-react';
import React, { useMemo } from 'react';
import { rejectedIn, type GenSpec, type RejectedRef } from '../../../core/gen';
import { withFootage } from '../../../core/plan';
import { store } from '../../store';
import { useNames } from '../Card';

const NONE: RejectedRef[] = [];
export function useRejected(spec: GenSpec | null | undefined): RejectedRef[] {
  const names = useNames(); // made again when a board changes in any way but its layout
  return useMemo(() => (spec ? rejectedIn(withFootage(store.state.project, store.state.media), spec) : NONE), [spec, names]);
}

/** is this file one of them */
export const isRejectedRef = (list: RejectedRef[], src: string) => list.some((r) => r.srcs.includes(src));

export const RejectedLines: React.FC<{ list: RejectedRef[] }> = ({ list }) => <>{list.map((r) => <div key={`${r.board}/${r.card}`} className="gb-err gb-rejected"><L.ThumbsDown /> <span>{r.why}</span></div>)}</>;

/** on a tab of the review */
export const RejectedMark: React.FC<{ spec: GenSpec }> = ({ spec }) => {
  const list = useRejected(spec);
  return list.length ? <span className="gb-err" title={list.map((r) => r.why).join('\n')}><L.ThumbsDown /></span> : null;
};
