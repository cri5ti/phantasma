// Project switcher (top bar): the open project's name opens a menu of every project under the projects root — newest
// first, type to filter, ↑↓ Enter to pick — plus rename, new project and the project manager. Picking one loads its
// page (/p/<name>/) in this tab: same server, the editor's state is per page. Unsaved edits are written first.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { store, useStore } from './store';
import { useDismiss } from './useDismiss';
import { moveView } from './viewState';

interface Row { name: string; title: string; modified: number; other: boolean; tags: string[] }

/** the project folder this page is the editor of (/p/<name>/) */
export function currentFolder(): string {
  const m = location.pathname.match(/^\/p\/([^/]+)\//);
  try { return m ? decodeURIComponent(m[1]) : ''; } catch { return ''; }
}
const urlOf = (name: string) => `/p/${encodeURIComponent(name)}/`;

/** write what is unsaved; false when that failed and the person would rather stay */
async function flush(): Promise<boolean> {
  if (store.state.saveState !== 'saved') await store.save();
  return store.state.saveState !== 'error' || confirm('The project could not be saved. Leave it anyway (the last edits are lost)?');
}

/** leave for another page of the server (another project, the manager) */
async function go(url: string) {
  if (await flush()) location.href = url;
}

/** the manager's endpoints (/api/projects…: not the project's, so absolute) */
async function call(path: string, body: unknown): Promise<{ name: string; url: string }> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

const ago = (ms: number) => {
  const s = (Date.now() - ms) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} d`;
  return new Date(ms).toLocaleDateString();
};

type Mode = 'list' | 'rename' | 'new';

const Menu: React.FC<{ close: () => void; opener: Element | null }> = ({ close, opener }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close, opener);
  const here = currentFolder();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [mode, setMode] = useState<Mode>('list');
  const [text, setText] = useState('');
  const [hi, setHi] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/projects').then((r) => r.json()).then((j) => setRows(j.projects ?? [])).catch(() => setErr('could not list the projects'));
  }, []);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [mode]);

  const list = useMemo(() => {
    const q = mode === 'list' ? text.trim().toLowerCase() : '';
    return (rows ?? [])
      // folders that aren't projects only when searched for
      .filter((p) => (q ? `${p.name} ${p.title} ${p.tags.join(' ')}`.toLowerCase().includes(q) : !p.other || p.name === here))
      .sort((a, b) => b.modified - a.modified);
  }, [rows, text, mode, here]);
  useEffect(() => setHi(0), [text]);

  const to = (m: Mode) => { setErr(''); setMode(m); setText(m === 'rename' ? here : ''); };

  const submit = async () => {
    if (mode === 'list') { const p = list[hi]; if (p && p.name !== here) void go(urlOf(p.name)); return; }
    const name = text.trim();
    if (!name || busy) return;
    setBusy(true);
    setErr('');
    try {
      if (mode === 'new') {
        if (!(await flush())) return;
        location.href = (await call('/api/projects/new', { name })).url;
      } else {
        if (name === here) return close();
        if (!(await flush())) return;
        const r = await call('/api/projects/rename', { name: here, to: name });
        moveView(r.name);
        location.replace(r.url);
      }
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); void submit(); }
    else if (mode === 'list' && e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (mode === 'list' && e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
  };
  useEffect(() => { ref.current?.querySelector('.ps-row.hi')?.scrollIntoView({ block: 'nearest' }); }, [hi]);

  return (
    <div className="ps-menu" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <div className="ps-head">
        {mode === 'list' ? <L.Search /> : mode === 'rename' ? <L.Pencil /> : <L.FolderPlus />}
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={key}
          placeholder={mode === 'list' ? 'Switch to project…' : mode === 'rename' ? 'new folder name' : 'new project folder, e.g. 13 - My Song'}
          spellCheck={false}
          disabled={busy}
        />
        {mode !== 'list' ? <button className="ps-ok" onClick={() => void submit()} disabled={busy || !text.trim()}>{mode === 'rename' ? 'Rename' : 'Create'}</button> : null}
      </div>
      {err ? <div className="ps-err">{err}</div> : null}
      {mode === 'list' ? (
        <div className="ps-list">
          {rows === null ? <div className="ps-dim">loading…</div> : list.length ? list.map((p, i) => (
            <a
              key={p.name}
              href={urlOf(p.name)}
              className={`ps-row ${i === hi ? 'hi' : ''} ${p.name === here ? 'cur' : ''}`}
              onMouseEnter={() => setHi(i)}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); if (p.name !== here) void go(urlOf(p.name)); }}
              title={p.name}
            >
              {p.name === here ? <L.Check /> : <span className="ps-ic" />}
              <span className="ps-name">{p.name}</span>
              <span className="ps-when">{ago(p.modified)}</span>
            </a>
          )) : <div className="ps-dim">no project matches</div>}
        </div>
      ) : (
        <div className="ps-dim ps-note">
          {mode === 'rename'
            ? <>Renames the folder <b>{here}</b> in the projects root; the project’s title follows. Not while a render, job or generation runs in it.</>
            : <>Makes an empty folder in the projects root and opens it — drop the song (and lyrics) in, or start from the Lyrics stage.</>}
        </div>
      )}
      <div className="ps-foot">
        {mode === 'list' ? <>
          <button onClick={() => to('new')}><L.FolderPlus /> New</button>
          <button onClick={() => to('rename')} disabled={!here}><L.Pencil /> Rename</button>
          <button onClick={() => { close(); store.set({ sel: {}, mode: 'edit' }); }} title="the project’s settings (size, fps, song…) in the properties panel"><L.Settings2 /> Settings</button>
          <span className="ps-sp" />
          <button onClick={() => void go('/')} title="the project manager: every project, what each has, tags"><L.LayoutGrid /> All projects</button>
        </> : <button onClick={() => to('list')}><L.ArrowLeft /> Back</button>}
      </div>
    </div>
  );
};

export const ProjectSwitcher: React.FC = () => {
  const name = useStore((s) => s.project.name);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="ps-wrap">
      <button ref={btn} className={`pname ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title="switch project, rename, new project, all projects">
        <span>{name}</span><L.ChevronDown />
      </button>
      {open ? <Menu close={() => setOpen(false)} opener={btn.current} /> : null}
    </span>
  );
};
