// Settings (the gear in the top bar): a list of pages on the left, the open one on the right. A page is an entry in
// SECTIONS; one without a group is a top-level page. Most pages are drawn from the settings' definitions
// (src/core/settings, settings/Fields.tsx); their values live in ~/.phantasma/settings.json (this computer) or the
// project's phantasma.json (Project pages). MCP: how outside AI agents connect (server/mcp.ts). Status: what phantasma
// can use on this machine and how it is set up (StatusPage.tsx).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { StatusPage } from './StatusPage';
import { useDismiss } from './useDismiss';
import { InterfacePage, KeyboardPage, NewProjectPage } from './settings/GeneralPages';
import { ProjectAudioPage, ProjectGenerationPage, ProjectLyricsPage, ProjectStoragePage, ProjectVcPage } from './settings/ProjectPages';
import { AiGenerationPage, AiKeysPage, AiModelsPage } from './settings/AiPages';
import { McpPage } from './settings/McpPage';
import { AudioPage, PreviewPage, RenderPage } from './settings/PlaybackPages';
import { PerformancePage, PythonPage, ToolsPage } from './settings/MachinePages';
import { AnalyzersPage, DawStagePage, EditStagePage, PlanStagePage, ServerPage, Stage3dPage, TrackingPage } from './settings/StagesPages';

/** `group`: listed under that heading; without one, a top-level page */
interface Section { id: string; group?: string; label: string; icon: React.ReactNode; body: React.FC }

const SECTIONS: Section[] = [
  { id: 'general-interface', group: 'General', label: 'Interface', icon: <L.MonitorCog />, body: InterfacePage },
  { id: 'general-keyboard', group: 'General', label: 'Keyboard', icon: <L.Keyboard />, body: KeyboardPage },
  { id: 'general-new', group: 'General', label: 'New projects', icon: <L.FilePlus2 />, body: NewProjectPage },

  { id: 'project-audio', group: 'Project', label: 'Main audio', icon: <L.Music />, body: ProjectAudioPage },
  { id: 'project-lyrics', group: 'Project', label: 'Lyrics & script', icon: <L.ScrollText />, body: ProjectLyricsPage },
  { id: 'project-generation', group: 'Project', label: 'Generation', icon: <L.Sparkles />, body: ProjectGenerationPage },
  { id: 'project-storage', group: 'Project', label: 'Storage', icon: <L.HardDrive />, body: ProjectStoragePage },
  { id: 'project-vc', group: 'Project', label: 'Version control', icon: <L.GitBranch />, body: ProjectVcPage },

  { id: 'ai-keys', group: 'AI', label: 'Accounts & keys', icon: <L.KeyRound />, body: AiKeysPage },
  { id: 'ai-models', group: 'AI', label: 'Models', icon: <L.Brain />, body: AiModelsPage },
  { id: 'ai-generation', group: 'AI', label: 'Generation', icon: <L.Wand2 />, body: AiGenerationPage },
  { id: 'mcp', group: 'AI', label: 'Agents & MCP', icon: <L.Cable />, body: McpPage },

  { id: 'playback-preview', group: 'Playback & render', label: 'Preview & cache', icon: <L.MonitorPlay />, body: PreviewPage },
  { id: 'playback-render', group: 'Playback & render', label: 'Render', icon: <L.Clapperboard />, body: RenderPage },
  { id: 'playback-audio', group: 'Playback & render', label: 'Audio', icon: <L.Volume2 />, body: AudioPage },

  { id: 'machine-tools', group: 'Machine', label: 'Tools', icon: <L.Wrench />, body: ToolsPage },
  { id: 'machine-python', group: 'Machine', label: 'Python & models', icon: <L.Boxes />, body: PythonPage },
  { id: 'machine-performance', group: 'Machine', label: 'Performance', icon: <L.Gauge />, body: PerformancePage },

  { id: 'stages-edit', group: 'Stages', label: 'Edit', icon: <L.Film />, body: EditStagePage },
  { id: 'stages-plan', group: 'Stages', label: 'Plan', icon: <L.LayoutDashboard />, body: PlanStagePage },
  { id: 'stages-daw', group: 'Stages', label: 'Wave & DAW', icon: <L.AudioLines />, body: DawStagePage },
  { id: 'stages-3d', group: 'Stages', label: '3D', icon: <L.Box />, body: Stage3dPage },
  { id: 'stages-tracking', group: 'Stages', label: 'Tracking & flow', icon: <L.Crosshair />, body: TrackingPage },
  { id: 'stages-analyzers', group: 'Stages', label: 'Analyzers', icon: <L.TriangleAlert />, body: AnalyzersPage },

  { id: 'server', label: 'Server', icon: <L.Server />, body: ServerPage },
  { id: 'status', label: 'Status', icon: <L.Activity />, body: () => <StatusPage api="api/status" /> },
];
/** sections that were renamed: an old id (remembered, or passed to openSettings) opens the new one */
const ALIAS: Record<string, string> = { 'mcp-plan': 'mcp', 'ai-agents': 'mcp' };

let open: string | null = null;
const subs = new Set<() => void>();
const setOpen = (v: string | null) => { open = v; subs.forEach((f) => f()); };
/** open Settings (at a section; default: the one open last) */
export const openSettings = (section?: string) => setOpen(section ?? localStorage.getItem('mv.settings.section') ?? SECTIONS[0].id);
export const toggleSettings = () => (open ? setOpen(null) : openSettings());

const Dialog: React.FC<{ at: string }> = ({ at }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(null));
  useEffect(() => {
    // the pages' own keys stay quiet underneath
    const was = (window as any).__mvModalKeys;
    (window as any).__mvModalKeys = true;
    return () => { (window as any).__mvModalKeys = was; };
  }, []);
  const sec = SECTIONS.find((s) => s.id === (ALIAS[at] ?? at)) ?? SECTIONS[0];
  const go = (id: string) => { try { localStorage.setItem('mv.settings.section', id); } catch { /* ignore */ } setOpen(id); };
  // the nav in SECTIONS order: a run of sections of one group under its heading, top-level pages without one
  const blocks: { group?: string; items: Section[] }[] = [];
  for (const s of SECTIONS) { const last = blocks[blocks.length - 1]; if (last && last.group === s.group) last.items.push(s); else blocks.push({ group: s.group, items: [s] }); }
  const Body = sec.body;
  return (
    <div className="set-bg">
      <div className="set-dlg" ref={ref} role="dialog" aria-label="Settings">
        <nav className="set-nav">
          <div className="set-title">Settings</div>
          {blocks.map((b) => (
            <div key={b.items[0].id} className="set-group">
              {b.group ? <div className="set-gname">{b.group}</div> : null}
              {b.items.map((s) => (
                <button key={s.id} className={`set-item ${s.id === sec.id ? 'on' : ''}`} onClick={() => go(s.id)}>{s.icon}<span>{s.label}</span></button>
              ))}
            </div>
          ))}
        </nav>
        <main className="set-main">
          <div className="set-h"><b>{sec.label}</b><span className="grow" /><button onClick={() => setOpen(null)} title="close (Esc)" aria-label="close"><L.X /></button></div>
          <div className="set-body"><Body /></div>
        </main>
      </div>
    </div>
  );
};

export const SettingsHost: React.FC = () => {
  const at = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => open);
  return at ? <Dialog at={at} /> : null;
};
