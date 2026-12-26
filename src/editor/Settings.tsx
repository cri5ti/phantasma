// Settings (the gear in the top bar): a list of sections on the left, the open one on the right. A section is an entry
// in SECTIONS — add new ones there. The first: how outside AI agents connect to the Plan stage over MCP (server/mcp.ts).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useBridge } from './mcpBridge';
import { analyseFile, attachSong } from './importer';
import { StoragePage } from './SettingsStorage';
import { useStore } from './store';
import { useDismiss } from './useDismiss';

interface Section { id: string; group: string; label: string; icon: React.ReactNode; body: React.FC }

const SECTIONS: Section[] = [
  { id: 'project-audio', group: 'Project', label: 'Main audio', icon: <L.Music />, body: () => <MainAudio /> },
  { id: 'project-storage', group: 'Project', label: 'Storage', icon: <L.HardDrive />, body: () => <StoragePage /> },
  { id: 'mcp-plan', group: 'AI agents', label: 'Planner (MCP)', icon: <L.Cable />, body: () => <McpPlanner /> },
];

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
  const sec = SECTIONS.find((s) => s.id === at) ?? SECTIONS[0];
  const go = (id: string) => { try { localStorage.setItem('mv.settings.section', id); } catch { /* ignore */ } setOpen(id); };
  const groups = [...new Set(SECTIONS.map((s) => s.group))];
  const Body = sec.body;
  return (
    <div className="set-bg">
      <div className="set-dlg" ref={ref} role="dialog" aria-label="Settings">
        <nav className="set-nav">
          <div className="set-title">Settings</div>
          {groups.map((g) => (
            <div key={g} className="set-group">
              <div className="set-gname">{g}</div>
              {SECTIONS.filter((s) => s.group === g).map((s) => (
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

// ---- small parts -----------------------------------------------------------------------------------------------

const Copy: React.FC<{ text: string; label?: string }> = ({ text, label }) => {
  const [done, setDone] = useState(false);
  return (
    <button className="set-copy" title="copy" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}>
      {done ? <L.Check /> : <L.Copy />}{label ? <span>{label}</span> : null}
    </button>
  );
};
const Code: React.FC<{ text: string }> = ({ text }) => <div className="set-code"><pre>{text}</pre><Copy text={text} /></div>;
const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

// ---- AI agents · Planner (MCP) -----------------------------------------------------------------------------------

interface Status {
  pages: { project: string; stage?: string; seen: number; target: boolean }[];
  tools: { name: string; description: string; readOnly: boolean; destructive: boolean }[];
  log: { at: number; project: string; tool: string; ok: boolean; text: string }[];
}

/** this page's project folder (the editor lives at /p/<name>/) */
const projectName = () => { try { return decodeURIComponent(/^\/p\/([^/]+)/.exec(location.pathname)?.[1] ?? ''); } catch { return ''; } };

const McpPlanner: React.FC = () => {
  const connected = useBridge((s) => s.connected);
  const calls = useBridge((s) => s.calls);
  const [status, setStatus] = useState<Status | null>(null);
  const [err, setErr] = useState('');
  const [scope, setScope] = useState<'follow' | 'project'>(() => (localStorage.getItem('mv.settings.mcpScope') === 'project' ? 'project' : 'follow'));
  const [client, setClient] = useState<'claude' | 'json' | 'codex'>(() => (localStorage.getItem('mv.settings.mcpClient') as 'claude' | 'json' | 'codex' | null) ?? 'claude');
  useEffect(() => {
    let live = true;
    const poll = () => fetch('/api/mcp/status').then((r) => r.json()).then((j) => { if (live) { setStatus(j); setErr(''); } }).catch((e) => live && setErr(String(e?.message ?? e)));
    void poll();
    const t = setInterval(poll, 3000);
    return () => { live = false; clearInterval(t); };
  }, []);
  const name = projectName();
  const follow = `${location.origin}/mcp`;
  const pinned = `${location.origin}/p/${encodeURIComponent(name)}/mcp`;
  const url = scope === 'project' ? pinned : follow;
  const id = scope === 'project' ? `phantasma-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}` : 'phantasma';
  const snippet = client === 'claude'
    ? `claude mcp add --transport http ${id} ${url}`
    : client === 'codex'
      ? `# ~/.codex/config.toml\n[mcp_servers.${id.replace(/-/g, '_')}]\nurl = "${url}"`
      : JSON.stringify({ mcpServers: { [id]: { type: 'http', url } } }, null, 2);
  const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  const toScope = (v: 'follow' | 'project') => { remember('mv.settings.mcpScope', v); setScope(v); };
  const toClient = (v: 'claude' | 'json' | 'codex') => { remember('mv.settings.mcpClient', v); setClient(v); };
  const target = status?.pages.find((p) => p.target);
  return (
    <div className="set-mcp">
      <p className="dim">Any AI agent that speaks MCP (Claude Code, Codex, Cursor, …) can plan with you: read the song, its lyrics, tempo and keys, explore and search cards, add, edit, move and describe cards and pictures, block out the timeline. The tools run in the editor tab you use, like the Plan chat’s: every change is one undo step (“Agent · …” in the history) and is saved as usual.</p>

      <h4>Status</h4>
      <div className="set-rows">
        <div className="set-row"><span className={`set-dot ${connected ? 'ok' : 'off'}`} />This tab {connected ? 'is ready for agents' : 'is not connected to the server'}</div>
        {err ? <div className="set-row warn"><L.TriangleAlert /> server status: {err}</div> : null}
        {status ? (
          status.pages.length
            ? status.pages.map((p) => <div key={p.project} className="set-row"><L.AppWindow />{p.project}<span className="dim">· {p.stage ?? 'editor'} · used {ago(p.seen)}</span>{p.target ? <span className="set-tag">agents on /mcp act here</span> : null}</div>)
            : <div className="set-row dim">No editor connected.</div>
        ) : null}
      </div>

      <h4>Connect an agent</h4>
      <div className="set-seg">
        <button className={scope === 'follow' ? 'on' : ''} onClick={() => toScope('follow')} title="the agent works on whichever project you used last">The editor I use</button>
        <button className={scope === 'project' ? 'on' : ''} onClick={() => toScope('project')} title="the agent always works on this project">Only “{name}”</button>
      </div>
      <div className="set-url"><code>{url}</code><Copy text={url} label="URL" /></div>
      <p className="dim small">{scope === 'follow' ? `Acts on the project whose editor tab was used last${target ? ` (now: “${target.project}”)` : ''}. With several projects open, each answer says which one it came from.` : `Acts on “${name}” only, while its editor is open.`} Streamable HTTP, no login.</p>
      <div className="set-seg">
        <button className={client === 'claude' ? 'on' : ''} onClick={() => toClient('claude')}>Claude Code</button>
        <button className={client === 'codex' ? 'on' : ''} onClick={() => toClient('codex')}>Codex</button>
        <button className={client === 'json' ? 'on' : ''} onClick={() => toClient('json')}>JSON (Cursor, others)</button>
      </div>
      <Code text={snippet} />
      <p className="dim small"><L.ShieldAlert className="inl" /> The server answers on every network this computer is on, without a login: anyone who can reach {location.host} can use these tools, as they can the editor. Pictures from files on disk can be added only by agents on this computer.</p>

      <h4>Recent agent actions</h4>
      {calls.length || status?.log.length ? (
        <div className="set-rows">
          {(calls.length ? calls.map((c) => ({ at: c.at, tool: c.tool, ok: c.ok, text: c.summary, project: name })) : status!.log).slice(0, 12).map((c, i) => (
            <div key={i} className={`set-row ${c.ok ? '' : 'warn'}`}>{c.ok ? <L.Check /> : <L.TriangleAlert />}<code>{c.tool}</code><span className="grow ell">{c.text}</span><span className="dim">{ago(c.at)}</span></div>
          ))}
        </div>
      ) : <p className="dim">None yet.</p>}

      <h4>Tools ({status?.tools.length ?? '…'})</h4>
      <div className="set-tools">
        {(status?.tools ?? []).map((t) => (
          <details key={t.name}>
            <summary><code>{t.name}</code>{t.readOnly ? <span className="set-tag">reads</span> : null}{t.destructive ? <span className="set-tag warn">can remove</span> : null}</summary>
            <p>{t.description}</p>
          </details>
        ))}
      </div>
    </div>
  );
};

/** the project's song: one of the audio files in the project's root folder (sounds in other folders are never the song) */
const MainAudio: React.FC = () => {
  const cur = useStore((s) => s.project.audio);
  const [files, setFiles] = useState<string[] | null>(null);
  const [state, setState] = useState<{ busy?: string; err?: string }>({});
  useEffect(() => { fetch('api/info').then((r) => r.json()).then((j) => setFiles(j.audio ?? [])).catch(() => setFiles([])); }, []);
  const pick = async (f: string) => {
    if (f === cur) return;
    setState({ busy: 'analysing…' });
    try {
      await analyseFile(f, (pct, detail) => setState({ busy: `${detail}${pct !== null ? ` ${pct}%` : ''}` }));
      await attachSong(f, { label: 'Change the main audio' });
      setState({});
    } catch (e: any) { setState({ err: String(e?.message ?? e) }); }
  };
  return (
    <div>
      <p className="dim">The song of the video: its length, beats and sections. It is picked from the audio files in the project folder itself (not from sub-folders: those are sounds for the timeline, in the Media).</p>
      {files === null ? <span className="dim">…</span> : !files.length ? <span className="dim">No audio file in the project folder yet.</span> : (
        <select value={files.includes(cur) ? cur : ''} disabled={!!state.busy} onChange={(e) => void pick(e.target.value)}>
          {files.includes(cur) ? null : <option value="" disabled>{cur ? `${cur} (not in the folder)` : 'none'}</option>}
          {files.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      )}
      {files && files.length > 1 ? <p className="dim">{files.length} audio files here. Changing the song re-analyses it and takes its length and tempo (clips stay where they are).</p> : null}
      {state.busy ? <p>{state.busy}</p> : null}
      {state.err ? <p className="warn">{state.err}</p> : null}
    </div>
  );
};
