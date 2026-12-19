// Top bar: project switcher · import (+) and the stages (centred) · view menu | undo, redo, history | AI log | jobs | shortcuts | properties | full screen.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { closeAiLog, toggleAiLog, useAiLogOpen } from './AiLog';
import { toggleHistory } from './history/HistoryPanel';
import { ImportButton } from './ImportPanel';
import { JobsButton } from './JobsPanel';
import { LoadBar } from './LoadBar';
import { ProjectSwitcher } from './ProjectSwitcher';
import { lx } from './lyrics/state';
import { pl, usePlan } from './plan/state';
import { CACHE_AB, setCacheEnabled, setCacheSecs } from './previewCache';
import { RenderStatus, openRender } from './RenderScreen';
import { toggleShortcuts } from './Shortcuts';
import { store, useStore, type Mode } from './store';
import { useDismiss } from './useDismiss';
import { useZoomTargets } from './viewZoom';

/** the history of the open stage: lyrics → the sheet's library, DAW → the session, Plan → boards, the rest → the timeline */
export function openStageHistory() {
  const m = store.state.mode;
  closeAiLog();
  if (m === 'lyrics') return lx.set({ panel: lx.get().panel === 'library' ? null : 'library' });
  toggleHistory(m === 'daw' ? 'daw' : m === 'plan' ? 'plan' : 'timeline');
}

/** properties (right) panel docked or hidden — persisted per browser */
export function setSideOff(off: boolean) {
  store.set({ sideOff: off });
  try { localStorage.setItem('mv.side.off', off ? '1' : '0'); } catch { /* ignore */ }
}

const STAGES: { mode: Mode; label: string; icon: React.ReactNode; tip: string }[] = [
  { mode: 'plan', label: 'Plan', icon: <L.Lightbulb />, tip: 'Plan: idea boards — references, characters, shots, prompts — and a blocking timeline' },
  { mode: 'lyrics', label: 'Lyrics', icon: <L.MicVocal />, tip: 'write the lyrics: structure, layers, AI, versions, word timing' },
  { mode: 'daw', label: 'DAW', icon: <L.AudioWaveform />, tip: 'DAW: the song’s stems as tracks — blocks, grid, mixer, effects' },
  { mode: 'media', label: 'Media', icon: <L.Images />, tip: 'Media: the project’s footage, and the stock browser' },
  { mode: 'edit', label: 'Edit', icon: <L.Film />, tip: 'Edit: the video timeline and player' },
  { mode: 'render', label: 'Render', icon: <L.Clapperboard />, tip: 'render settings, progress and outputs' },
];

const Stages: React.FC = () => {
  const mode = useStore((s) => s.mode);
  return (
    <nav className="stages">
      <ImportButton />
      {STAGES.map((s) => (
        <button key={s.mode} className={`stage-tab s-${s.mode} ${mode === s.mode ? 'on' : ''}`} onClick={() => (s.mode === 'render' ? openRender() : store.set({ mode: s.mode }))} title={s.tip}>
          {s.icon}<span>{s.label}</span>
        </button>
      ))}
    </nav>
  );
};

/** the eye menu: how the preview is drawn, and zoom for whatever is on screen */
const ViewMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const failed = useStore((s) => s.pcache && s.pcacheStatus?.phase === 'error');
  return (
    <span className="viewbtn-wrap">
      <button className={`tb-ico ${open ? 'on' : ''} ${failed ? 'err' : ''}`} onClick={() => setOpen(!open)} title="view: proxies, preview cache, resolution, zoom" aria-label="view"><L.Eye /></button>
      {open ? <ViewPanel close={() => setOpen(false)} /> : null}
    </span>
  );
};

const ViewPanel: React.FC<{ close: () => void }> = ({ close }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close);
  const useProxies = useStore((s) => s.useProxies);
  const previewScale = useStore((s) => s.previewScale);
  const pcache = useStore((s) => s.pcache);
  const pcacheSecs = useStore((s) => s.pcacheSecs);
  const pst = useStore((s) => s.pcacheStatus);
  const zoom = useZoomTargets();
  return (
    <div className="view-panel" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <div className="cat">Preview</div>
      <label className="chk"><input type="checkbox" checked={useProxies} onChange={(e) => store.set({ useProxies: e.target.checked })} /> proxies</label>
      <div className="vp-row">
        <span>resolution</span>
        <span className="vp-seg">
          {([[0.25, '¼'], [0.5, '½'], [1, 'full']] as const).map(([v, label]) => <button key={v} className={previewScale === v ? 'on' : ''} onClick={() => store.set({ previewScale: v })} title="generator resolution in preview">{label}</button>)}
        </span>
      </div>
      <div className="vp-row">
        <label className="chk" title="preview cache: while paused, the next seconds from the playhead render in the background (draft quality) and then play at full speed — the green bar on the ruler. For heavy timelines."><input type="checkbox" checked={pcache} onChange={(e) => setCacheEnabled(e.target.checked)} /> cache</label>
        <select disabled={!pcache} value={pcacheSecs} onChange={(e) => setCacheSecs(Number(e.target.value))} title="what to keep cached: seconds from the playhead, or the whole A/B range (10 s while none is set). With A/B set, nothing outside it is cached.">
          <option value={CACHE_AB}>A/B</option>
          {[5, 10, 20, 30, 60].map((n) => <option key={n} value={n}>{n}s</option>)}
        </select>
      </div>
      {pcache && pst?.phase === 'bundling' ? <div className="pc-st dim">bundling…</div>
        : pcache && pst?.phase === 'rendering' ? <div className="pc-st dim">caching{pst.total ? ` ${Math.min(pst.done, pst.total)}/${pst.total}` : '…'}</div>
          : pcache && pst?.phase === 'error' ? <div className="pc-st warn" title={pst.error}>cache error</div> : null}
      {zoom.map((z) => (
        <React.Fragment key={z.label}>
          <div className="cat">Zoom · {z.label}</div>
          <div className="vp-row zoom">
            <button onClick={z.zoomOut} title="zoom out"><L.ZoomOut /> Out</button>
            <button onClick={z.zoomIn} title="zoom in"><L.ZoomIn /> In</button>
            <button onClick={z.fit} title="fit"><L.Maximize2 /> Fit</button>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
};

/** properties of the open page: the right panel on Edit and DAW, the card inspector on Plan */
const PropsToggle: React.FC = () => {
  const mode = useStore((s) => s.mode);
  const sideOff = useStore((s) => s.sideOff);
  const insp = usePlan((s) => s.inspector);
  const plan = mode === 'plan';
  const has = plan || mode === 'edit' || mode === 'daw';
  const on = has && (plan ? insp : !sideOff);
  const label = !has ? 'no properties panel on this page' : on ? 'hide the properties panel (F4)' : 'show the properties panel (F4)';
  const toggle = () => (plan ? pl.set({ inspector: !insp }) : setSideOff(!sideOff));
  // F4 from anywhere, text fields included (captured: they keep their keys to themselves)
  useEffect(() => {
    if (!has) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat) { e.preventDefault(); e.stopPropagation(); toggle(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  return (
    <button className={`tb-ico ${on ? 'on' : ''}`} disabled={!has} onClick={toggle} title={label} aria-label={label}>
      {on ? <L.PanelRightClose /> : <L.PanelRightOpen />}
    </button>
  );
};

/** the whole app in full screen (the browser's own, so Esc also leaves it) */
const FullscreenToggle: React.FC = () => {
  const [full, setFull] = useState(() => document.fullscreenElement === document.documentElement);
  useEffect(() => {
    const h = () => setFull(document.fullscreenElement === document.documentElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => { /* refused by the browser */ });
  };
  const label = full ? 'exit full screen' : 'full screen';
  return (
    <button className={`tb-ico ${full ? 'on' : ''}`} onClick={toggle} title={label} aria-label={label}>
      {full ? <L.Minimize /> : <L.Maximize />}
    </button>
  );
};

export const TopBar: React.FC = () => {
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const aiOpen = useAiLogOpen();
  return (
    <div className="topbar">
      <div className="tb-left">
        <img className="logo" src="/phantasma-logo.svg#svgView(viewBox(16,20,492,180))" width={93} height={34} alt="phantasma" />
        <ProjectSwitcher />
        <span className={`save ${saveState}`}>{saveState}</span>
        <LoadBar />
      </div>
      <Stages />
      <div className="tb-right">
        <RenderStatus />
        <ViewMenu />
        <span className="tb-sep" />
        <button className="tb-ico" disabled={!canUndo} onClick={() => store.doUndo()} title="undo (Ctrl+Z)" aria-label="undo"><L.Undo2 /></button>
        <button className="tb-ico" disabled={!canRedo} onClick={() => store.doRedo()} title="redo (Ctrl+Y)" aria-label="redo"><L.Redo2 /></button>
        <button className="tb-ico" onClick={openStageHistory} title="history (H) — snapshots of this stage and every action of the session" aria-label="history"><L.History /></button>
        <span className="tb-sep" />
        <button className={`tb-ai ${aiOpen ? 'on' : ''}`} onClick={toggleAiLog} title="AI log: every request to a model, with its prompt and response"><L.Bot /> <span>AI log</span></button>
        <span className="tb-sep" />
        <JobsButton />
        <span className="tb-sep" />
        <button className="tb-ico" onClick={toggleShortcuts} title="keyboard shortcuts of this page (?)" aria-label="keyboard shortcuts"><L.Keyboard /></button>
        <PropsToggle />
        <FullscreenToggle />
      </div>
    </div>
  );
};
