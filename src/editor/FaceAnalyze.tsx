// Run analyze/faces.py from the editor: pick the green-screen grid sheet(s), the grid and a name; the cut-outs + faces.json
// land in footage/faces/<name>/ (an ordinary media folder), then the media is rescanned so the pictures can morph.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { assetUrl } from '../gen/assets';
import { forgetMissingSets } from '../gen/facemorph';
import { scanFootage } from './storyActions';

interface Job { running: boolean; log: string[]; code: number | null; name: string }

export const FaceAnalyze: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [files, setFiles] = useState<string[]>([]);
  const [ready, setReady] = useState<{ venv: boolean; ready: boolean } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [grid, setGrid] = useState(false);
  const [cols, setCols] = useState(2), [rows, setRows] = useState(3);
  const [look, setLook] = useState('');
  const [name, setName] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState('');
  const [rescanned, setRescanned] = useState(false);
  const logEl = useRef<HTMLPreElement>(null);

  useEffect(() => {
    fetch('/api/faces/sheets').then((r) => r.json()).then((j) => { setFiles(j.files); setReady({ venv: j.venv, ready: j.ready }); }).catch(() => setErr('could not list the pictures'));
    fetch('/api/faces/analyze').then((r) => r.json()).then((j: Job) => { if (j.running) setJob(j); }).catch(() => {});
  }, []);
  // follow a running analysis
  useEffect(() => {
    if (!job?.running) return;
    const t = setInterval(() => fetch('/api/faces/analyze').then((r) => r.json()).then(setJob).catch(() => {}), 700);
    return () => clearInterval(t);
  }, [job?.running]);
  useEffect(() => { logEl.current?.scrollTo(0, 1e9); }, [job?.log.length]);
  // finished OK: pick the new pictures up as footage
  useEffect(() => {
    if (!job || job.running || job.code !== 0 || rescanned) return;
    setRescanned(true);
    forgetMissingSets();
    void scanFootage().then(() => forgetMissingSets());
  }, [job?.running, job?.code]);

  const run = async () => {
    setErr(''); setRescanned(false);
    const r = await fetch('/api/faces/analyze', { method: 'POST', body: JSON.stringify({ sheets: picked, grid, cols, rows, name }) });
    const j = await r.json();
    if (!r.ok) { setErr(j.error ?? 'failed'); return; }
    setJob({ running: true, log: [], code: null, name });
  };
  const toggle = (f: string) => setPicked((p) => (p.includes(f) ? p.filter((x) => x !== f) : [...p, f]));
  const num = (v: number, set: (n: number) => void) => (
    <input type="number" min={1} max={20} value={v} style={{ width: 50 }} onKeyDown={(e) => e.stopPropagation()}
      onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 20) set(n); }} />
  );
  const done = job && !job.running;
  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.stopPropagation()}>
      <div className="fe-bar">
        <b>Analyze faces</b>
        <span className="dim">grid sheet(s) of green-screen faces → cut-outs + landmarks for Morph</span>
        <span className="grow" />
        <button onClick={onClose} title="close"><L.X /> close</button>
      </div>
      <div style={{ padding: 14, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760 }}>
        {ready && !ready.venv ? <div className="hint warn">No <code>.venv-face</code> yet. Set it up once (the commands are at the top of <code>analyze/faces.py</code>), then come back.</div> : null}
        {ready && ready.venv && !ready.ready ? <div className="hint warn">The face model <code>~/.cache/mvgen/face_landmarker.task</code> wasn't found; the analysis will fail without it (download command at the top of <code>analyze/faces.py</code>).</div> : null}
        <div>Pictures <span className="dim">(tick one or more; they're numbered in the order you tick them)</span></div>
        <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 4 }}>
          {files.length ? files.map((f) => (
            <label key={f} style={{ display: 'flex', gap: 6, padding: '2px 8px', cursor: 'pointer' }}>
              <input type="checkbox" checked={picked.includes(f)} onChange={() => toggle(f)} /> <span onMouseEnter={() => setLook(f)}>{f}</span>{picked.includes(f) ? <span className="dim"> · #{picked.indexOf(f) + 1}</span> : null}
            </label>
          )) : <div className="hint pad">No pictures found in the project folder.</div>}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <label title="off: each picture is one face. on: each picture is a sheet of green-screen faces with label tags, cut into a grid"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> sheet: split into a grid</label>
          {grid ? <>{num(cols, setCols)} <span className="dim">columns ×</span> {num(rows, setRows)} <span className="dim">rows</span></> : null}
          <span style={{ marginLeft: 12 }}>Name</span>
          <input value={name} placeholder={picked[0] ? (picked.length === 1 ? picked[0].replace(/^.*\//, '').replace(/\.[^.]+$/, '') : 'faces') : 'faces'}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ width: 160 }} />
        </div>
        {look || picked.length ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(picked.length ? picked : [look]).map((f) => (
              <div key={f} style={{ position: 'relative', height: 90, background: 'repeating-conic-gradient(#2a2a2a 0 25%, #1c1c1c 0 50%) 0 0 / 12px 12px' }} title={f}>
                <img src={assetUrl(f)} style={{ height: 90, display: 'block' }} draggable={false} />
                {grid ? <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', backgroundImage: 'linear-gradient(to right, rgba(255,210,63,.9) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,210,63,.9) 1px, transparent 1px)', backgroundSize: `${100 / cols}% ${100 / rows}%` }} /> : null}
              </div>
            ))}
          </div>
        ) : null}
        <div className="hint">Writes <code>footage/faces/{name || '<name>'}/</code> (the faces + <code>faces.json</code>) and rescans the media. Takes a while; it needs a face in every picture (or grid cell). Pictures of different sizes are fitted to the first one; a picture with its own transparency keeps it.</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="on" disabled={!picked.length || !!job?.running || (ready ? !ready.venv : true)} onClick={run}>
            {job?.running ? <><L.Loader className="spin" /> analyzing…</> : <><L.ScanFace /> analyze</>}
          </button>
          {err ? <span className="warn">{err}</span> : null}
          {done ? (job!.code === 0 ? <span>{rescanned ? 'done: the new pictures are in the media panel' : 'done'}</span> : <span className="warn">failed (exit {job!.code})</span>) : null}
        </div>
        {job ? <pre ref={logEl} style={{ maxHeight: 260, overflow: 'auto', fontSize: 11, background: 'var(--bg-2)', padding: 8, margin: 0, whiteSpace: 'pre-wrap' }}>{job.log.join('\n')}</pre> : null}
      </div>
    </div>,
    document.body,
  );
};
