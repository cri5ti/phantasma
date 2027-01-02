// Settings → AI → Agents & MCP: how outside AI agents connect to the editor (server/mcp.ts), and the agents' limits.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useBridge } from '../mcpBridge';
import { Fields } from './Fields';
import { Code, Copy, ago } from './parts';

interface Status {
  pages: { project: string; stage?: string; seen: number; target: boolean }[];
  tools: { name: string; description: string; readOnly: boolean; destructive: boolean }[];
  log: { at: number; project: string; tool: string; ok: boolean; text: string }[];
}

/** this page's project folder (the editor lives at /p/<name>/) */
const projectName = () => { try { return decodeURIComponent(/^\/p\/([^/]+)/.exec(location.pathname)?.[1] ?? ''); } catch { return ''; } };

export const McpPage: React.FC = () => {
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
      <p className="dim">Any AI agent that speaks MCP (Claude Code, Codex, Cursor, …) can work in the editor with you. In the Plan it reads the song, its lyrics, tempo and keys, searches, adds, edits and describes cards and pictures, blocks out the timeline and proposes generations. On the Edit timeline it places, trims and splits clips and sets their effects, transitions, tracks and compositions. In the Wave stage it edits audio. The tools run in the editor tab you use, like the chats’: every change is one undo step (“Agent · …” in the history) and is saved as usual.</p>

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

      <Fields page="ai-agents" />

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
