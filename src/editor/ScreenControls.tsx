import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { parseCorners } from '../core/screenTrack';
import type { Effect, Layer } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { screenFile } from '../gen/screenData';
import { adoptScreen, screenSource, setScreenSource, sourcesFor, trackScreen } from './screenActions';
import { setScreenEdit } from './ScreenOverlay';
import { useStore } from './store';

/** the Screen pin effect's own section: the footage the screen is in, its corners, and the track */
export const ScreenControls: React.FC<{ layer: Layer; fx: Effect }> = ({ layer, fx }) => {
  useSyncExternalStore(onAssets, assetsVersion);
  useStore((s) => s.media);
  const jobs = useStore((s) => s.jobs);
  const editing = useStore((s) => s.screenEdit?.fx === fx.id);
  const [error, setError] = useState('');
  const src = screenSource(layer, fx), sources = sourcesFor(layer);
  const next = String(fx.params.dataNext ?? '');
  const fitted = screenFile(next);
  const file = screenFile(String(fx.params.data ?? ''));
  // (a track that is there has its own corners: they stand in until some are placed)
  const corners = parseCorners(fx.params.corners) ?? (file ? true : null);
  const job = jobs.find((j) => j.kind === 'screen' && j.meta.key === next && (j.state === 'running' || j.state === 'queued'));
  const failed = jobs.find((j) => j.kind === 'screen' && j.meta.key === next && j.state === 'error');
  useEffect(() => { if (next && fitted && !job) adoptScreen(next); }, [next, fitted, job, layer.id, fx.id]);
  const pct = job && job.total > 0 ? Math.round((100 * job.done) / job.total) : 0;
  return <div className="point-tracker">
    <label>Footage <select value={src?.layer.id ?? ''} onChange={(e) => setScreenSource(layer.id, fx.id, e.target.value)}>
      <option value="" disabled>Choose footage</option>
      {sources.map((s) => <option key={s.layer.id} value={s.layer.id}>{s.layer.name}</option>)}
    </select></label>
    <div className="btns">
      <button className={editing ? 'on' : ''} disabled={!src} onClick={() => setScreenEdit(editing ? null : { layer: layer.id, fx: fx.id })}
        title="Show the screen's four corners on the player and drag them onto its corners. Do it on a frame where the whole screen shows; after the track, dragging a corner fine-tunes that corner on every frame">
        {editing ? 'Finish corners' : corners ? 'Place corners' : 'Place corners…'}</button>
      <button disabled={!src || !corners || !!job} onClick={async () => setError(await trackScreen(layer, fx) ?? '')}
        title="Follow the screen through the footage: a few seconds of work per second of footage, in the background">
        {job ? `Tracking… ${pct}%` : file ? 'Track again' : 'Track screen'}</button>
    </div>
    <div className="hint">{!src ? 'Choose the footage that shows the screen.'
      : job ? (job.detail || 'Following the screen…')
      : file ? `Tracked ${file.n} frames (${(file.n * file.dt).toFixed(1)} s). Drag the corners to fine-tune.`
      : !corners ? 'Move the playhead to a frame where the whole screen shows, then Place corners.'
      : 'Corners placed. Track screen follows them through the footage.'}</div>
    {(error || failed?.error) && <div className="hint err">{error || failed?.error}</div>}
  </div>;
};
