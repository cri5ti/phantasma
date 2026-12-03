// Non-blocking "still loading" sign: a hairline progress bar along the top of the window and a few words in the top bar.
// The app stays usable; until it goes away, pictures, meshes or the audio features may still be missing.
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { loadingState, subscribeLoading } from '../core/loading';

/** shorter loads than this show nothing; it also stays this long after the last one ends (no flicker) */
const SHOW_AFTER = 150, HIDE_AFTER = 400;

export const LoadBar: React.FC = () => {
  const s = useSyncExternalStore(subscribeLoading, loadingState);
  const busy = s.active > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(busy), busy ? SHOW_AFTER : HIDE_AFTER);
    return () => clearTimeout(t);
  }, [busy]);
  if (!shown) return null;
  const frac = s.total ? s.done / s.total : 0;
  const what = s.what.join(', ');
  return (
    <>
      <div className="loadbar" role="progressbar" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done}>
        <span style={{ width: `${Math.max(6, frac * 100)}%` }} />
      </div>
      <span className="loadbar-text" title={`loading in the background: ${what || 'finishing'} (${s.done}/${s.total})`}>
        <i className="spin" />{what ? `loading ${what}` : 'loading'}
      </span>
    </>
  );
};
