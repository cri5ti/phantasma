// The eye menu: how the preview is drawn (proxies, resolution, playback, the frame cache) and the zoom of whatever is on
// screen. In the top bar, and in the storyboard preview's bar (Script and Storyboard stages).
import * as L from 'lucide-react';
import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Floating } from './Floating';
import { CACHE_AB, cacheStats, cacheVersion, clearCache, frameBytes, setCacheEnabled, setCacheSecs, setCacheSize, setPlayMode, subscribeCache } from './previewCache';
import { store, useStore } from './store';
import { useZoomTargets, type ZoomTarget } from './viewZoom';

/** the eye menu: how the preview is drawn, and zoom for whatever is on screen */
export const ViewMenu: React.FC<{ /** the button's look where it sits (the top bar's: tb-ico) */ className?: string }> = ({ className = 'tb-ico' }) => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const failed = useStore((s) => s.pcache && s.pcacheStatus?.phase === 'error');
  return (
    <span className="viewbtn-wrap">
      <button ref={btn} className={`${className} ${open ? 'on' : ''} ${failed ? 'err' : ''}`} onClick={() => setOpen(!open)} title="view: proxies, preview cache, resolution, zoom" aria-label="view"><L.Eye /></button>
      {open ? <Floating opener={btn.current} close={() => setOpen(false)} className="view-panel" gap={6} align="end"><ViewPanel /></Floating> : null}
    </span>
  );
};

/** a duration for the view panel's estimates */
const span = (sec: number) => (sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1)} h`);
const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

const MEM_GB = [0.5, 1, 2, 4, 8, 16];
const DISK_GB = [1, 2, 4, 10, 20, 50];

const ViewPanel: React.FC = () => {
  const useProxies = useStore((s) => s.useProxies);
  const previewScale = useStore((s) => s.previewScale);
  const pcache = useStore((s) => s.pcache);
  const pcacheSecs = useStore((s) => s.pcacheSecs);
  const pst = useStore((s) => s.pcacheStatus);
  const memGB = useStore((s) => s.pcacheMemGB);
  const diskGB = useStore((s) => s.pcacheDiskGB);
  const playMode = useStore((s) => s.playMode);
  const bufferSecs = useStore((s) => s.bufferSecs);
  const fps = useStore((s) => s.project.fps);
  const fb = useStore((s) => frameBytes(s));
  useSyncExternalStore(subscribeCache, cacheVersion);
  const cs = cacheStats();
  const zoom = useZoomTargets();
  const holds = (bytes: number, per: number) => span(bytes / per / fps);
  return (
    <>
      <div className="cat">Preview</div>
      <label className="chk"><input type="checkbox" checked={useProxies} onChange={(e) => store.set({ useProxies: e.target.checked })} /> proxies</label>
      <div className="vp-row">
        <span>resolution</span>
        <span className="vp-seg">
          {([[0.25, '¼'], [0.5, '½'], [1, 'full']] as const).map(([v, label]) => <button key={v} className={previewScale === v ? 'on' : ''} onClick={() => store.set({ previewScale: v })} title="preview resolution: the whole picture is drawn at this size (exports draw at full size)">{label}</button>)}
        </span>
      </div>
      <div className="vp-row">
        <span>playback</span>
        <span className="vp-seg">
          <button className={playMode === 'drop' ? 'on' : ''} onClick={() => setPlayMode('drop')} title="the sound never waits: a frame that can't be drawn in time is skipped">drop frames</button>
          <button className={playMode === 'buffer' ? 'on' : ''} onClick={() => setPlayMode('buffer')} title="every frame is shown: when drawing falls behind, playback stops while the next seconds are drawn, then plays on">cache ahead</button>
        </span>
      </div>
      {playMode === 'buffer' ? (
        <div className="vp-row">
          <span>cache ahead</span>
          <select value={bufferSecs} onChange={(e) => setPlayMode('buffer', Number(e.target.value))} title="seconds drawn ahead before playing on (at most what fits in half the memory below)">
            {[1, 2, 3, 5, 10, 20].map((n) => <option key={n} value={n}>{n} s</option>)}
          </select>
        </div>
      ) : null}

      <div className="cat">Frame cache</div>
      <div className="vp-row">
        <label className="chk" title="background fill: while the editor is idle, the next seconds from the playhead are drawn ahead into the frame cache so they play at full speed. Every frame the preview shows is cached anyway (the green bar on the ruler) until something it shows changes."><input type="checkbox" checked={pcache} onChange={(e) => setCacheEnabled(e.target.checked)} /> fill cache</label>
        <select disabled={!pcache} value={pcacheSecs} onChange={(e) => setCacheSecs(Number(e.target.value))} title="what to keep cached: seconds from the playhead, or the whole A/B range (10 s while none is set). With A/B set, nothing outside it is cached.">
          <option value={CACHE_AB}>A/B</option>
          {[5, 10, 20, 30, 60, 120, 300].map((n) => <option key={n} value={n}>{n < 120 ? `${n}s` : `${n / 60} min`}</option>)}
        </select>
      </div>
      {pcache && pst?.phase === 'rendering' ? <div className="pc-st dim">caching{pst.total ? ` ${Math.min(pst.done, pst.total)}/${pst.total}` : '…'}</div> : null}
      <div className="vp-row" title="frames kept in this tab's memory (uncompressed, so they play at once); the least recently seen go first. More memory, more of the song plays without drawing or reading from disk — the tab uses that much more RAM.">
        <span>memory</span>
        <span className="vp-est dim">≈ {holds(memGB * 1024 ** 3, fb.mem)}</span>
        <select value={memGB} onChange={(e) => setCacheSize({ memGB: Number(e.target.value) })}>
          {MEM_GB.map((n) => <option key={n} value={n}>{n < 1 ? `${n * 1024} MB` : `${n} GB`}</option>)}
        </select>
      </div>
      <div className="vp-row" title="frames kept as JPEG files in each project's _phantasma/fcache (they survive a reload); the oldest go first">
        <span>disk</span>
        <span className="vp-est dim">≈ {holds(diskGB * 1024 ** 3, fb.disk)}</span>
        <select value={diskGB} onChange={(e) => setCacheSize({ diskGB: Number(e.target.value) })}>
          {DISK_GB.map((n) => <option key={n} value={n}>{n} GB</option>)}
        </select>
      </div>
      <div className="vp-row pc-st dim">
        <span title="frames in memory · frames on disk (still to write)">{gb(cs.memBytes)} · {cs.diskFrames} on disk{cs.writing ? ` (+${cs.writing})` : ''}</span>
        <button className="link" onClick={() => void clearCache()} title="forget every cached frame (memory and the files in _phantasma/fcache)">clear</button>
      </div>
      {zoom.map((z) => <ZoomRow key={z.label} z={z} />)}
    </>
  );
};

/** a viewport's zoom: a slider (log scale), fit, and 1:1 where the picture has pixels */
const ZoomRow: React.FC<{ z: ZoomTarget }> = ({ z }) => {
  const lo = Math.log(z.min), hi = Math.log(z.max);
  const pos = Math.round(((Math.log(Math.max(z.min, Math.min(z.max, z.value))) - lo) / (hi - lo)) * 1000);
  return (
    <>
      <div className="cat">Zoom · {z.label}</div>
      <div className="vp-row zoom">
        <input type="range" min={0} max={1000} value={pos} onChange={(e) => z.set(Math.exp(lo + (Number(e.target.value) / 1000) * (hi - lo)))} title={`${Math.round(z.value * 100)}%`} />
        <button onClick={z.fit} title="fit"><L.Maximize2 /> Fit</button>
        {z.actual ? <button onClick={() => z.set(z.actual!())} title="one picture pixel per screen pixel (pick the full resolution above to see every pixel)">1:1</button> : null}
      </div>
    </>
  );
};
