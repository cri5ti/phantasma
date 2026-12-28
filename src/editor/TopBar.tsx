// Top bar: project switcher · import (+) and the stages (centred; a ▾ picks which optional ones show) · view menu | history | log (jobs, with the AI log inside) | shortcuts | settings | properties | full screen.
import { openSongDaw } from './daw/stemMix';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { closeAiLog } from './AiLog';
import { toggleHistory } from './history/HistoryPanel';
import { ImportButton } from './ImportPanel';
import { JobsButton } from './JobsPanel';
import { LoadBar } from './LoadBar';
import { ProjectSwitcher } from './ProjectSwitcher';
import { lx } from './lyrics/state';
import { pl, usePlan } from './plan/state';
import { RenderStatus, openRender } from './RenderScreen';
import { toggleSettings } from './Settings';
import { toggleShortcuts } from './Shortcuts';
import { store, useStore, type Mode } from './store';
import { Floating } from './Floating';
import { ViewMenu } from './ViewMenu';

/** the history of the open stage: lyrics → the sheet's library, DAW → the session, Plan → boards, the rest → the timeline */
export function openStageHistory() {
  const m = store.state.mode;
  closeAiLog();
  if (m === 'lyrics') return lx.set({ panel: lx.get().panel === 'library' ? null : 'library' });
  toggleHistory(m === 'daw' ? (store.state.stems ? 'stems' : 'daw') : m === 'wave' ? 'wave' : m === 'poc' ? 'poc' : m === 'plan' ? 'plan' : 'timeline');
}

/** properties (right) panel docked or hidden — persisted per browser */
export function setSideOff(off: boolean) {
  store.set({ sideOff: off });
  try { localStorage.setItem('mv.side.off', off ? '1' : '0'); } catch { /* ignore */ }
}

const STAGES: { mode: Mode; label: string; icon: React.ReactNode; tip: string }[] = [
  { mode: 'plan', label: 'Plan', icon: <L.Lightbulb />, tip: 'Plan: idea boards — references, characters, shots, prompts — and a blocking timeline' },
  { mode: 'lyrics', label: 'Lyrics', icon: <L.MicVocal />, tip: 'write the lyrics: structure, layers, AI, versions, word timing' },
  { mode: 'script', label: 'Script', icon: <L.ScrollText />, tip: 'Script: write the story as text — chapters, scenes, characters, places — next to the song and the plan' },
  { mode: 'storyboard', label: 'Storyboard', icon: <L.Clapperboard />, tip: 'Storyboard: the script laid out in time — the timeline beside a big preview. The same storyboard as in Script, without the text' },
  { mode: 'daw', label: 'DAW', icon: <L.AudioWaveform />, tip: 'DAW: the song’s stems as tracks — blocks, grid, mixer, effects' },
  { mode: 'wave', label: 'Wave', icon: <L.AudioLines />, tip: 'Wave: one piece of audio (a DAW block, or the song) edited down to the sample — cuts, copy / paste, levels on a curve, fades — until you bake it' },
  { mode: '3d', label: '3D', icon: <L.Box />, tip: '3D: a Blender scene from the project, seen through its cameras, with a timeline to scrub through it' },
  { mode: 'poc', label: 'POC', icon: <L.Ruler />, tip: 'POC: a 3D scene worked out from reference pictures — mark planes, cubes and lengths, get the cameras, then block with shapes and set new angles' },
  { mode: 'media', label: 'Media', icon: <L.Images />, tip: 'Media: the project’s footage' },
  { mode: 'edit', label: 'Edit', icon: <L.Film />, tip: 'Edit: the video timeline and player' },
  { mode: 'render', label: 'Render', icon: <L.Clapperboard />, tip: 'render settings, progress and outputs' },
];

/** the stages that can be hidden from the bar (Media, Edit and Render are always there); Plan is on by default, the others off */
const OPTIONAL: Mode[] = ['plan', 'lyrics', 'script', 'storyboard', 'daw', 'wave', '3d', 'poc'];
/** before projects kept their own: the one choice of this browser, still the start for a project that has none */
const SHOWN_KEY = 'mv.stages.shown';
const fromLocal = (): Mode[] => {
  try { const v = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? 'null'); if (Array.isArray(v)) return v.filter((m: Mode) => OPTIONAL.includes(m)); } catch { /* ignore */ }
  return ['plan'];
};
/** the optional stages this project shows (what it holds is checked: anything unknown is ignored) */
const shownOf = (p: { stages?: unknown }): Mode[] => Array.isArray(p.stages) ? p.stages.filter((m): m is Mode => OPTIONAL.includes(m as Mode)) : fromLocal();
const setStageShown = (m: Mode, on: boolean) => {
  const now = shownOf(store.state.project);
  const next = on ? [...now.filter((x) => x !== m), m] : now.filter((x) => x !== m);
  // amend, not edit: a view choice is no step in the history, and undo does not take it back
  store.amend((p) => { p.stages = next; });
};
const useShownStages = (): Mode[] => {
  const stages = useStore((s) => s.project.stages);
  return useMemo(() => shownOf({ stages }), [stages]);
};

/** the ▾ at the end of the stages: which optional stages the bar shows */
const StagePicker: React.FC = () => {
  const [open, setOpen] = useState(false);
  const on = useShownStages();
  const mode = useStore((s) => s.mode);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="viewbtn-wrap stagepick">
      <button ref={btn} className={`tb-ico tb-mini ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title="choose which stages show in the bar" aria-label="choose stages"><L.ChevronDown /></button>
      {open ? (
        <Floating opener={btn.current} close={() => setOpen(false)} className="view-panel stagepick-panel" gap={6}>
          <div className="cat">Show in the bar</div>
          {STAGES.filter((s) => OPTIONAL.includes(s.mode)).map((s) => (
            <label key={s.mode} className="chk" title={mode === s.mode ? 'open now: it shows until you leave it' : s.tip}>
              <input type="checkbox" checked={on.includes(s.mode)} onChange={(e) => setStageShown(s.mode, e.target.checked)} /> {s.icon}{s.label}
            </label>
          ))}
          <div className="dim">Media, Edit and Render are always there.</div>
        </Floating>
      ) : null}
    </span>
  );
};

const Stages: React.FC = () => {
  const mode = useStore((s) => s.mode);
  const on = useShownStages();
  return (
    <nav className="stages">
      <ImportButton />
      {STAGES.filter((s) => !OPTIONAL.includes(s.mode) || on.includes(s.mode) || s.mode === mode).map((s) => (
        <button key={s.mode} className={`stage-tab s-${s.mode} ${mode === s.mode ? 'on' : ''}`} onClick={() => (s.mode === 'render' ? openRender() : s.mode === 'daw' ? openSongDaw() : store.set({ mode: s.mode }))} title={s.tip}>
          {s.icon}<span>{s.label}</span>
        </button>
      ))}
      <StagePicker />
    </nav>
  );
};

/** properties of the open page: the right panel on Edit and DAW, the card inspector on Plan */
const PropsToggle: React.FC = () => {
  const mode = useStore((s) => s.mode);
  const sideOff = useStore((s) => s.sideOff);
  const insp = usePlan((s) => s.inspector);
  const plan = mode === 'plan';
  const has = plan || mode === 'edit' || mode === 'daw' || mode === 'wave' || mode === '3d' || mode === 'poc';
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
  return (
    <div className="topbar">
      <div className="tb-left">
        <img className="logo" src="/phantasma-logo.svg#svgView(viewBox(16,20,492,180))" width={93} height={34} alt="phantasma" />
        <ProjectSwitcher />
        {saveState === 'error' ? <span className="save error" title="the project could not be saved">not saved</span> : null}
        <LoadBar />
      </div>
      <Stages />
      <div className="tb-right">
        <RenderStatus />
        <ViewMenu />
        <span className="tb-sep" />
        <button className="tb-ico" onClick={openStageHistory} title="history (H) — snapshots of this stage and every action of the session" aria-label="history"><L.History /></button>
        <span className="tb-sep" />
        <JobsButton />
        <span className="tb-sep" />
        <button className="tb-ico" onClick={toggleShortcuts} title="keyboard shortcuts of this page (?)" aria-label="keyboard shortcuts"><L.Keyboard /></button>
        <button className="tb-ico" onClick={toggleSettings} title="settings: AI agents (MCP), …" aria-label="settings"><L.Settings /></button>
        <PropsToggle />
        <FullscreenToggle />
      </div>
    </div>
  );
};
