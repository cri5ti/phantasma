// The eye menu: how the preview is drawn (proxies, resolution, playback, the frame cache) and the zoom of whatever is on
// screen. In the top bar, and in the storyboard preview's bar (Script and Storyboard stages).
import * as L from 'lucide-react';
import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Floating } from './Floating';
import { CACHE_AB, cacheStats, cacheVersion, clearDiskCache, clearMemoryCache, frameBytes, setCacheEnabled, setCacheSecs, setCacheSize, setPlayMode, subscribeCache } from './previewCache';
import { store, useStore, outOf } from './store';
import { useSetting } from './settingsStore';
import { useZoomTargets, type ZoomTarget } from './viewZoom';

/** the eye menu: how the preview is drawn, and zoom for whatever is on screen */
export const ViewMenu: React.FC<{ /** the button's look where it sits (the top bar's: tb-ico) */ className?: string }> = ({ className = 'tb-ico' }) => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const fillOn = useSetting('cache.fill');
  const failed = useStore((s) => fillOn && s.pcacheStatus?.phase === 'error');
  return (
    <span className="viewbtn-wrap">
      <button ref={btn} className={`${className} ${open ? 'on' : ''} ${failed ? 'err' : ''}`} onClick={() => setOpen(!open)} title="view: proxies, preview cache, resolution, zoom" aria-label="view"><L.Eye /></button>
      {open ? <Floating opener={btn.current} close={() => setOpen(false)} className="view-panel vp-panel" gap={6} align="end"><ViewPanel /></Floating> : null}
    </span>
  );
};

/** a duration for the view panel's estimates */
const span = (sec: number) => (sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1)} h`);
const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 10 * 1024 ** 2 || b <= 0 ? `${Math.round(b / 1024 ** 2)} MB` : `${(b / 1024 ** 2).toFixed(1)} MB`);

const MEM_GB = [0.5, 1, 2, 4, 8, 16];
const DISK_GB = [1, 2, 4, 10, 20, 50];
/** a choice list with the current value in it (a value typed in Settings may be none of the usual ones) */
const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));

/** the preview resolutions, largest first */
const RES = [[1, 'Full'], [0.5, '1/2'], [0.25, '1/4'], [0.125, '1/8']] as const;
const FILL_SECS = [5, 10, 20, 30, 60, 120, 300];
/** the fill dropdown's "off" choice */
const OFF = -1;

const ViewPanel: React.FC = () => {
  const useProxies = useStore((s) => s.useProxies);
  const previewScale = useStore((s) => s.previewScale);
  // playback and the frame cache are settings (Settings → Playback & render → Preview & cache): this menu writes them
  const pcache = useSetting('cache.fill');
  const pcacheSecs = useSetting('cache.fillSecs');
  const pst = useStore((s) => s.pcacheStatus);
  const memGB = useSetting('cache.memGB');
  const diskGB = useSetting('cache.diskGB');
  const playMode = useSetting('play.mode');
  const bufferSecs = useSetting('play.bufferSecs');
  const fps = useStore((s) => outOf(s).fps);
  const fb = useStore((s) => frameBytes(s));
  useSyncExternalStore(subscribeCache, cacheVersion);
  const cs = cacheStats();
  const zoom = useZoomTargets();
  const holds = (bytes: number, per: number) => span(bytes / per / fps);
  const fill = (v: number) => {
    if (v === OFF) { setCacheEnabled(false); return; }
    setCacheSecs(v);
    if (!pcache) setCacheEnabled(true);
  };
  const filling = pcache && pst?.phase === 'rendering' ? pst : null;
  return (
    <>
      <div className="cat">Preview</div>
      <div className="vp-grid">
        <span className="vp-l">Resolution</span>
        <span className="vp-seg">
          {RES.map(([v, label]) => <button key={v} className={previewScale === v ? 'on' : ''} onClick={() => store.set({ previewScale: v })} title={`the whole picture is drawn at ${v === 1 ? 'full size' : `${label} size`} (exports always draw at full size)`}>{label}</button>)}
        </span>
        <span className="vp-l">Footage</span>
        <span className="vp-seg">
          <button className={useProxies ? '' : 'on'} onClick={() => store.set({ useProxies: false })} title="the original files: sharpest, slowest to decode">Original</button>
          <button className={useProxies ? 'on' : ''} onClick={() => store.set({ useProxies: true })} title="the smaller proxy copies where they exist: faster to decode">Proxies</button>
        </span>
        <span className="vp-l">Playback</span>
        <span className="vp-seg">
          <button className={playMode === 'drop' ? 'on' : ''} onClick={() => setPlayMode('drop')} title="the sound never waits: a frame that can't be drawn in time is skipped">Drop frames</button>
          <button className={playMode === 'buffer' ? 'on' : ''} onClick={() => setPlayMode('buffer')} title="every frame is shown: when drawing falls behind, playback stops while the next seconds are drawn, then plays on">Cache ahead</button>
        </span>
        {playMode === 'buffer' ? (
          <>
            <span className="vp-l">Ahead</span>
            <span className="vp-c">
              <select value={bufferSecs} onChange={(e) => setPlayMode('buffer', Number(e.target.value))} title="seconds drawn ahead before playing on (at most what fits in half the memory below)">
                {withCur([1, 2, 3, 5, 10, 20], bufferSecs).map((n) => <option key={n} value={n}>{n} s</option>)}
              </select>
            </span>
          </>
        ) : null}
      </div>

      <div className="cat">Frame cache</div>
      <div className="vp-grid">
        <span className="vp-l">Fill</span>
        <span className="vp-c">
          <select value={pcache ? pcacheSecs : OFF} onChange={(e) => fill(Number(e.target.value))} title="background fill: while the editor is idle, the next seconds from the playhead (or the whole A/B range) are drawn ahead into the frame cache so they play at full speed. With A/B set, nothing outside it is cached. Every frame the preview shows is cached anyway (the green bar on the ruler) until something it shows changes.">
            <option value={OFF}>Off</option>
            <option value={CACHE_AB}>A/B range</option>
            {withCur(FILL_SECS, pcacheSecs).filter((n) => n !== CACHE_AB).map((n) => <option key={n} value={n}>{n < 120 ? `${n} s` : `${n / 60} min`}</option>)}
          </select>
          {filling ? <span className="vp-est" title="frames drawn into the cache so far">{filling.total ? `${Math.min(filling.done, filling.total)}/${filling.total}` : '…'}</span> : null}
        </span>
        {filling && filling.total ? <span className="vp-bar" title="the background fill's progress"><i style={{ width: `${(100 * Math.min(filling.done, filling.total)) / filling.total}%` }} /></span> : null}
        <span className="vp-l">Memory</span>
        <span className="vp-c" title="frames kept in this tab's memory (uncompressed, so they play at once); the least recently seen go first. More memory, more of the song plays without drawing or reading from disk — the tab uses that much more RAM.">
          <select value={memGB} onChange={(e) => setCacheSize({ memGB: Number(e.target.value) })}>
            {withCur(MEM_GB, memGB).map((n) => <option key={n} value={n}>{n < 1 ? `${n * 1024} MB` : `${n} GB`}</option>)}
          </select>
          <span className="vp-est">≈ {holds(memGB * 1024 ** 3, fb.mem)}</span>
        </span>
        <Usage used={cs.memBytes} of={memGB * 1024 ** 3} what={`${cs.memFrames} frames in this tab's memory`}
          clear={clearMemoryCache} clearTitle="Clear the memory cache: forget the frames kept in this tab's memory (the disk keeps its own)" />
        <span className="vp-l">Disk</span>
        <span className="vp-c" title="frames kept as JPEG files in each project's _phantasma/fcache (they survive a reload); the oldest go first">
          <select value={diskGB} onChange={(e) => setCacheSize({ diskGB: Number(e.target.value) })}>
            {withCur(DISK_GB, diskGB).map((n) => <option key={n} value={n}>{n} GB</option>)}
          </select>
          <span className="vp-est">≈ {holds(diskGB * 1024 ** 3, fb.disk)}</span>
        </span>
        <Usage used={cs.diskBytes} of={diskGB * 1024 ** 3} frames={cs.diskFrames} writing={cs.writing}
          what={`${cs.diskFrames} frames in _phantasma/fcache${cs.writing ? `, ${cs.writing} still to write` : ''}`}
          clear={() => void clearDiskCache()} clearTitle="Clear the disk cache: delete the frames in this project's _phantasma/fcache (memory keeps its own)" />
      </div>
      {zoom.map((z) => <ZoomRow key={z.label} z={z} />)}
    </>
  );
};

/** how much of a cache's room is in use: a meter, the size, and a button that empties it. `used` -1: not known yet (the frame count shows) */
const Usage: React.FC<{ used: number; of: number; frames?: number; writing?: number; what: string; clear: () => void; clearTitle: string }> = ({ used, of, frames, writing, what, clear, clearTitle }) => {
  const known = used >= 0;
  const empty = known ? used <= 0 && !frames : !frames;
  return (
    <span className="vp-use" title={`in use: ${what}`}>
      <span className="vp-meter">{known ? <i style={{ width: `${Math.min(100, (100 * used) / Math.max(1, of))}%` }} /> : null}</span>
      <span className="vp-est">{known ? gb(used) : `${frames ?? 0} frames`}{writing ? ` +${writing}` : ''}</span>
      <button className="vp-x" onClick={clear} disabled={empty} title={clearTitle} aria-label={clearTitle.split(':')[0]}><L.Trash2 /></button>
    </span>
  );
};

/** a viewport's zoom: a slider (log scale), fit, and 1:1 where the picture has pixels */
const ZoomRow: React.FC<{ z: ZoomTarget }> = ({ z }) => {
  const lo = Math.log(z.min), hi = Math.log(z.max);
  const pos = Math.round(((Math.log(Math.max(z.min, Math.min(z.max, z.value))) - lo) / (hi - lo)) * 1000);
  return (
    <>
      <div className="cat">Zoom · {z.label}</div>
      <div className="vp-zoom">
        <input type="range" min={0} max={1000} value={pos} onChange={(e) => z.set(Math.exp(lo + (Number(e.target.value) / 1000) * (hi - lo)))} title={`${Math.round(z.value * 100)}%`} />
        <button onClick={z.fit} title="the whole picture in view"><L.Maximize2 /> Fit</button>
        {z.actual ? <button onClick={() => z.set(z.actual!())} title="one picture pixel per screen pixel (pick Full resolution above to see every pixel)">1:1</button> : null}
      </div>
    </>
  );
};
