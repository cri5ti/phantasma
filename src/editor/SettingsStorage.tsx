// Settings → Storage: what the project folder takes on disk. One bar split by type (phantasma's own types: footage, audio,
// 3D scenes, renders, the preview cache, source control, …), a list of the types with their folders, and the biggest files.
// The scan is the server's (server/storageApi.ts); the page asks for it when it opens and again on Refresh.
// Below it (Settings → Project → Storage): "Clean now", which applies the Keep limits at once (server/retention.ts).
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { bytesLabel, type Storage } from '../core/storage';
import { clearCache } from './previewCache';
import { openSettings } from './Settings';
import { store } from './store';

/** the open Storage page measures again (after a clean, a folder change) */
const rescans = new Set<() => void>();
const remeasure = () => rescans.forEach((f) => f());

/** one colour a type; the caches are the quiet greys and blues-greys */
const COLOR: Record<string, string> = {
  footage: '#5b8cff', prerenders: '#9b7bff', audio: '#3ddc97', scenes3d: '#ff8a3d', plan: '#ffb03b', script: '#d98ad9',
  morph: '#4fd1c5', html: '#f06a8d', code: '#a3be5a', renders: '#2fa8e0', previewcache: '#5d6b8a', proxies: '#7a8499',
  caches: '#4b5568', history: '#b08a6b', git: '#e0675a', project: '#8a90a0',
};
const color = (id: string) => COLOR[id] ?? '#8a90a0';
const pct = (n: number, of: number) => (of ? (n / of) * 100 : 0);
const pctLabel = (p: number) => (p > 0 && p < 0.1 ? '<0.1%' : p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`);
const dateLabel = (t: number) => {
  const d = new Date(t);
  return d.toLocaleDateString([], d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
};
/** git-annex keeps content under long hashed names: show what it is (its size and kind), not the hash */
const prettyPath = (p: string) => {
  const m = /^(\.git\/annex\/objects)\/.*\/(SHA\d+E?-s\d+)--[0-9a-f]+(\.\w+)?$/i.exec(p);
  return m ? `${m[1]}/…/${m[2]}${m[3] ?? ''}` : p;
};

export const StoragePage: React.FC = () => {
  const [data, setData] = useState<Storage | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [, tick] = useState(0);
  const live = useRef(true);
  const scan = useCallback(() => {
    setBusy(true);
    fetch('api/storage').then((r) => (r.ok ? r.json() : r.json().then((j) => Promise.reject(new Error(j.error ?? r.statusText)))))
      .then((j: Storage) => { if (live.current) { setData(j); setErr(''); } })
      .catch((e) => live.current && setErr(String(e?.message ?? e)))
      .finally(() => live.current && setBusy(false));
  }, []);
  useEffect(() => { live.current = true; scan(); const t = setInterval(() => tick((n) => n + 1), 15000); rescans.add(scan); return () => { live.current = false; clearInterval(t); rescans.delete(scan); }; }, [scan]);
  const show = (id: string) => {
    setOpen(id);
    setTimeout(() => document.getElementById(`st-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  };
  /** the preview's frames, in memory and in _phantasma/fcache (previewCache.ts clearCache), then measured again */
  const [clearing, setClearing] = useState(false);
  const clearFrames = () => {
    setClearing(true);
    clearCache().finally(() => { if (live.current) { setClearing(false); scan(); } });
  };

  if (!data) return err ? <p className="warn"><L.TriangleAlert className="inl" /> {err}</p> : <p className="dim">Measuring the project folder…</p>;
  const label = (id: string) => data.types.find((t) => t.id === id)?.label ?? id;
  const secs = Math.max(0, Math.round((Date.now() - data.at) / 1000));
  const rebuildable = data.cacheBytes;
  return (
    <div className="st">
      <div className="st-head">
        <div className="st-total">{bytesLabel(data.bytes)}</div>
        <div className="dim">
          in {data.files.toLocaleString()} files{data.disk ? <> · {bytesLabel(data.disk.free)} free on the disk</> : null}
        </div>
        <span className="grow" />
        <span className="dim small">{busy ? 'measuring…' : `measured ${secs < 5 ? 'just now' : secs < 60 ? `${secs} s ago` : `${Math.round(secs / 60)} min ago`} (${(data.ms / 1000).toFixed(1)} s)`}</span>
        <button onClick={scan} disabled={busy} title="measure again"><L.RefreshCw className={busy ? 'spin' : ''} /> Refresh</button>
      </div>
      {err ? <p className="warn"><L.TriangleAlert className="inl" /> {err}</p> : null}

      <div className="st-bar" role="img" aria-label="space by type">
        {data.types.map((t) => (
          <button key={t.id} className={open === t.id ? 'on' : ''} style={{ flex: `${t.bytes} 1 0`, background: color(t.id) }} onClick={() => show(t.id)}
            title={`${t.label} · ${bytesLabel(t.bytes)} · ${pctLabel(pct(t.bytes, data.bytes))}`} aria-label={t.label} />
        ))}
      </div>
      <div className="st-legend">
        {data.types.map((t) => (
          <button key={t.id} onClick={() => show(t.id)}><i style={{ background: color(t.id) }} />{t.label}<span className="dim">{bytesLabel(t.bytes)}</span></button>
        ))}
      </div>
      {rebuildable > 0 ? (
        <p className="dim small"><L.RotateCw className="inl" /> {bytesLabel(rebuildable)} ({pctLabel(pct(rebuildable, data.bytes))}) of this is cache that phantasma makes again when it needs it: it can go without losing any work.</p>
      ) : null}

      <h4>By type</h4>
      <div className="st-types">
        {data.types.map((t) => {
          const on = open === t.id;
          return (
            <div key={t.id} id={`st-${t.id}`} className={`st-type ${on ? 'on' : ''}`}>
              <button className="st-row" onClick={() => setOpen(on ? null : t.id)} aria-expanded={on}>
                <L.ChevronRight className="st-chev" />
                <i className="st-sw" style={{ background: color(t.id) }} />
                <span className="st-name"><b>{t.label}</b><span className="dim small">{t.hint}</span></span>
                <span className="st-meter" title={pctLabel(pct(t.bytes, data.bytes))}><i style={{ width: `${Math.max(1.5, pct(t.bytes, data.types[0].bytes))}%`, background: color(t.id) }} /></span>
                <span className="st-num dim">{t.files.toLocaleString()} {t.files === 1 ? 'file' : 'files'}</span>
                <span className="st-num">{bytesLabel(t.bytes)}</span>
                <span className="st-num dim">{pctLabel(pct(t.bytes, data.bytes))}</span>
              </button>
              {on ? (
                <div className="st-parts">
                  {t.parts.slice(0, 12).map((p) => (
                    <div key={p.label} className="st-part">
                      <code className="ell" title={p.label}>{p.label}</code>
                      {p.cache ? <span className="set-tag" title="phantasma makes these again when needed">cache</span> : null}
                      <span className="grow" />
                      <span className="st-num dim">{p.files.toLocaleString()} {p.files === 1 ? 'file' : 'files'}</span>
                      <span className="st-num">{bytesLabel(p.bytes)}</span>
                      <span className="st-num dim">{pctLabel(pct(p.bytes, t.bytes))}</span>
                    </div>
                  ))}
                  {t.parts.length > 12 ? <div className="st-part dim small">+ {t.parts.length - 12} smaller folders</div> : null}
                  {t.id === 'git' ? <div className="st-part"><button onClick={() => openSettings('project-vc')}><L.GitBranch /> Version control: commit, git-annex, reclaim space</button></div> : null}
                  {t.id === 'previewcache' ? (
                    <div className="st-part">
                      <button onClick={clearFrames} disabled={clearing} title="forget every cached preview frame, in memory and on disk (the green bar empties; frames are drawn again as the preview needs them)">
                        <L.Trash2 /> {clearing ? 'Clearing…' : 'Clear the preview cache'}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <h4>Largest files</h4>
      <div className="st-top">
        {data.top.map((f, i) => {
          const shown = prettyPath(f.path);
          const cut = shown.lastIndexOf('/');
          return (
            <div key={f.path} className="st-file">
              <span className="st-rank dim">{i + 1}</span>
              <i className="st-sw" style={{ background: color(f.type) }} title={label(f.type)} />
              <span className="st-path" title={f.path}><span className="dim">{cut >= 0 ? shown.slice(0, cut + 1) : ''}</span>{shown.slice(cut + 1)}</span>
              <span className="st-ftype dim small ell">{label(f.type)}</span>
              <span className="st-num dim">{dateLabel(f.mtime)}</span>
              <span className="st-num">{bytesLabel(f.bytes)}</span>
            </div>
          );
        })}
      </div>
      <p className="dim small">Sizes are the space on disk, as Finder shows it. A file with several hard links counts once. A git-annex file that is a link into <code>.git/annex</code> counts under its own type, and its content is not counted again under Source control.</p>
    </div>
  );
};

/** "Clean now": every Keep limit at once (old backups, automatic snapshots, deleted files, old logs), then measured again */
export const CleanNow: React.FC = () => {
  const [state, setState] = useState<{ busy?: boolean; done?: string; err?: string }>({});
  const clean = async () => {
    setState({ busy: true });
    try {
      await store.save(); // the server reads the limits from the project file
      const r = await fetch('api/storage/clean', { method: 'POST' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      const parts: { label: string; files: number; bytes: number }[] = j.parts ?? [];
      setState({ done: parts.length ? `Freed ${bytesLabel(j.freed?.bytes ?? 0)}: ${parts.map((p) => `${p.label.toLowerCase()} ${p.files ? `(${p.files})` : bytesLabel(p.bytes)}`).join(', ')}.` : 'Nothing to clean: everything is inside the limits.' });
      remeasure();
    } catch (e: any) { setState({ err: String(e?.message ?? e) }); }
  };
  return (
    <p>
      <button onClick={() => void clean()} disabled={state.busy} title="apply the limits above now (they are also applied as these files are written)"><L.Eraser /> {state.busy ? 'Cleaning…' : 'Clean now'}</button>
      {state.done ? <span className="dim small"> {state.done}</span> : null}
      {state.err ? <span className="warn small"> {state.err}</span> : null}
    </p>
  );
};
