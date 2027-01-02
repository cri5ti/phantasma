import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { outlineAt, outlineKeys } from '../core/pointContour';
import { sourceTime } from '../core/remap';
import type { Effect, Layer } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { trackFile } from '../gen/trackData';
import { editEffect } from './effectActions';
import { store, useStore, useTime, outOf } from './store';
import { setTrackEdit, setTrackShow } from './TrackOverlay';
import { openLegacyOutline, refit, savedTimes, setSource, sourceOf, sourcesFor, writeOutline } from './trackActions';
import { adoptRefit } from './trackProgress';
import { useSetting } from './settingsStore';

export const TrackControls: React.FC<{ layer: Layer; fx: Effect }> = ({layer,fx}) => {
  const defPasses = useSetting('track.passes');
  const passes = Number(fx.params.passes) || defPasses; // unset: Settings → Stages → Tracking
  useSyncExternalStore(onAssets,assetsVersion);
  useStore(s=>s.media);
  const jobs = useStore(s=>s.jobs);
  const editing = useStore(s=>s.trackEdit?.fx===fx.id);
  const shown = useStore(s=>s.trackShow);
  const time = useTime();
  const [error,setError] = useState('');
  const src = sourceOf(layer,fx), sources = sourcesFor(layer);
  const keys = outlineKeys(fx.params);
  const next = String(fx.params.dataNext ?? '');
  const fitted = trackFile(next);
  const file = trackFile(String(fx.params.data ?? ''));
  const job = jobs.find(j=>j.kind==='track' && j.meta.key===next && (j.state==='running' || j.state==='queued'));
  const failed = jobs.find(j=>j.kind==='track' && j.meta.key===next && j.state==='error');
  useEffect(() => { if (next && fitted && !job) adoptRefit(next); }, [next,fitted,job,layer.id,fx.id]);
  const inClip = !!src && time >= src.layer.start && time < src.layer.end;
  const legacy = !keys.length && fx.params.bw !== undefined;
  const times = legacy && src ? savedTimes(fx, src.layer, file) : keys.map(k => k.t);
  const fps = useStore((s) => outOf(s).fps);
  return <div className="point-tracker">
    <label>Footage <select value={src?.layer.id ?? ''} onChange={e=>setSource(layer.id,fx.id,e.target.value)}>
      <option value="" disabled>Choose footage</option>
      {sources.map(s=><option key={s.layer.id} value={s.layer.id}>{s.layer.name}</option>)}
    </select></label>
    <div className="btns">
      <button className={editing ? 'on' : ''} disabled={!src || (legacy && !!fx.params.data && !file)} onClick={()=>{
        if (!editing && legacy) openLegacyOutline(layer,fx);
        setTrackEdit(layer.id,fx.id,editing ? null : 'draw');
      }}>{editing ? 'Finish editing' : keys.length || legacy ? 'Edit points' : 'Trace outline'}</button>
      <button disabled={!inClip || !keys.length} onClick={()=>{
        if (src) writeOutline(layer.id,fx.id,time,outlineAt(keys,time,t=>sourceTime(src.layer,t,src.item.duration),file,Number(fx.params.smooth)||0));
      }}>Key this frame</button>
    </div>
    <label className="check" title="Draw the tracked outline over the player while you are not editing it">
      <input type="checkbox" checked={shown} onChange={e=>setTrackShow(e.target.checked)}/> Show outline on player</label>
    {!!times.length && <>
      <div className="hint">Manual keys · {times.length}</div>
      <div className="point-keys btns">{times.map(t=><button key={t}
        className={Math.abs(t-time)<0.5/fps ? 'on' : ''} title="Go to this manual key" onClick={()=>store.seek(t)}>◆ {Math.round(t*fps)}</button>)}</div>
    </>}
    {!!keys.length && <>
      <div className="btns"><label>Passes <select value={passes} onChange={e=>editEffect(layer.id,fx.id,p=>{p.params.passes=Number(e.target.value);})}>
        {[1,2,3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
        <button disabled={!!job} onClick={async()=>setError(await refit(layer,fx) ?? '')}>{job ? 'Fitting…' : 'Refit between keys'}</button></div>
    </>}
    {(error || failed?.error) && <div className="hint err">{error || failed?.error}</div>}
  </div>;
};
