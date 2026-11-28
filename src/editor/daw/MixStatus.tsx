// Top-bar chip for the DAW mix that feeds the video: busy (loading / mixing / analysing), stale, or failed.
import * as L from 'lucide-react';
import React from 'react';
import { feedsVideo } from '../../core/daw';
import { store, useStore } from '../store';
import { currentHash, ensureMix, useMix } from './mixdown';

const LABEL = { loading: 'loading stems', mixing: 'mixing', saving: 'saving mix', analysing: 'analysing mix' } as const;

export const MixStatus: React.FC = () => {
  const m = useMix();
  const feeds = useStore((s) => feedsVideo(s.project));
  const daw = useStore((s) => s.project.daw);
  const mode = useStore((s) => s.mode);
  if (!feeds || !m.known) return null;
  const stale = m.hash !== currentHash();
  void daw; // re-render when the session changes (stale check)
  if (m.phase === 'error') {
    return <button className="mixstat err" onClick={() => void ensureMix(true)} title={`the DAW mix failed: ${m.error} — click to retry`}><L.TriangleAlert /> DAW mix</button>;
  }
  if (m.phase !== 'idle') return <span className="mixstat busy" title="the video plays the previous mix until this one lands"><span className="spin" /> {LABEL[m.phase]}…</span>;
  if (stale) {
    return mode === 'daw'
      ? <span className="mixstat dim" title="the DAW changed: the video's mix updates when you leave the DAW stage"><L.AudioLines /> mix updates on leave</span>
      : <button className="mixstat" onClick={() => void ensureMix()} title="the DAW changed since the last mix — click to mix now"><L.AudioLines /> remix</button>;
  }
  const st = m.stats;
  return (
    <span className="mixstat ok" title={`the video plays the DAW mix${st ? ` — mixed in ${(st.mixMs / 1000).toFixed(1)} s, analysed in ${(st.anMs / 1000).toFixed(1)} s, peak ${st.peakDb.toFixed(1)} dBFS` : ''}`}
      onClick={() => store.set({ mode: 'daw' })}>
      <L.AudioLines /> DAW mix{st && st.peakDb > -0.05 ? <b className="warn"> clips</b> : null}
    </span>
  );
};
