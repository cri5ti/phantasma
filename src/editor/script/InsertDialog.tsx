// The storyboard's Insert menu: pick a 3D scene (a .blend of the project: the whole scene, or one of its shots) or a composition of
// the project to put on the Preview column. Both have a length of their own: they go in as long as they are.
// Spec: design/script.md ("Storyboard")
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { shortClock } from '../../core/storyboard';
import { clipSeconds, type Scene3DClip } from '../../core/scene3dPic';
import type { Comp } from '../../core/types';
import { readBlend } from '../../render/sceneFiles';
import { markerFrames, shotRange } from '../scene3d/state';

type Shot = { name: string; clip: Scene3DClip };

/** what the dialog hands back */
export type Insertion = { kind: 'scene3d'; clip: Scene3DClip } | { kind: 'comp'; comp: Comp };

export const InsertDialog: React.FC<{ kind: 'scene3d' | 'comp'; at: number; comps: Comp[]; onPick: (i: Insertion) => void; onClose: () => void }> = ({ kind, at, comps, onPick, onClose }) => {
  const [files, setFiles] = useState<{ file: string }[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [shots, setShots] = useState<Shot[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  useEffect(() => {
    if (kind !== 'scene3d') return;
    fetch('api/blender/files').then((r) => r.json()).then((j) => setFiles(j.files ?? [])).catch(() => setFiles([]));
  }, [kind]);

  /** a .blend chosen: read it (Blender does, once per saved version) and list what can go in: the whole scene, then each shot */
  const open = async (f: string) => {
    setFile(f); setShots(null); setError(''); setBusy(`Reading ${f.split('/').pop()} with Blender…`);
    try {
      const { scene } = await readBlend(f, setBusy);
      const info = scene.meta.scene;
      const stem = f.split('/').pop()!.replace(/\.blend$/i, '');
      const mk = (name: string, a: number, b: number): Shot => ({ name, clip: { file: f, in: a, out: b, fps: info.fps, name: name === 'Whole scene' ? stem : `${stem} · ${name}` } });
      const out: Shot[] = [mk('Whole scene', info.frameStart, info.frameEnd + 1)];
      const marks = markerFrames(scene);
      if (marks.length) {
        for (const m of marks) {
          const r = shotRange(scene, m);
          const nm = scene.meta.markers.find((k) => k.frame === m)?.name || `frame ${m}`;
          if (r.b > r.a) out.push(mk(nm, r.a, r.b));
        }
      }
      setShots(out);
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
    setBusy('');
  };

  return (
    <>
      <div className="sc-pop-back" onMouseDown={onClose} />
      <div className="sc-pop sb-dlg" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
        <div className="sc-pop-h">
          {kind === 'comp' ? 'Insert a composition' : file ? <button className="sb-dlg-back" onClick={() => { setFile(null); setShots(null); setError(''); }} title="back to the files"><L.ChevronLeft /></button> : null}
          {kind === 'comp' ? null : file ? file.split('/').pop() : 'Insert a 3D scene'}
          <small>at {shortClock(at)} · its length is its own: it cannot be stretched{kind === 'comp' ? ' (the composition’s length; it follows if that changes)' : ' (change the range in the 3D stage)'}</small>
        </div>
        <div className="sc-ver-list">
          {kind === 'comp' ? (
            !comps.length ? <div className="sc-empty">no other composition in this project</div> : comps.map((c) => (
              <button key={c.id} className="sb-dlg-i" onClick={() => onPick({ kind: 'comp', comp: c })}>
                <L.Layers /><span className="sb-dlg-t"><b>{c.name}</b><small>{shortClock(c.duration)}{c.layers.length ? ` · ${c.layers.length} clip${c.layers.length === 1 ? '' : 's'}` : ' · empty'}</small></span>
              </button>
            ))
          ) : !file ? (
            files === null ? <div className="sc-empty">looking for .blend files…</div>
              : !files.length ? <div className="sc-empty">no .blend file in this project</div>
              : files.map((f) => (
                <button key={f.file} className="sb-dlg-i" onClick={() => void open(f.file)}>
                  <L.Box /><span className="sb-dlg-t"><b>{f.file.split('/').pop()}</b><small>{f.file}</small></span>
                </button>
              ))
          ) : busy ? <div className="sc-empty"><L.LoaderCircle className="sb-spin" /> {busy}</div>
            : error ? <div className="sc-empty sb-dlg-err"><L.TriangleAlert /> {error}</div>
            : (shots ?? []).map((s) => (
              <button key={s.name} className="sb-dlg-i" onClick={() => onPick({ kind: 'scene3d', clip: s.clip })}>
                <L.Clapperboard /><span className="sb-dlg-t"><b>{s.name}</b><small>{shortClock(clipSeconds(s.clip))} · frames {s.clip.in}–{s.clip.out - 1}</small></span>
              </button>
            ))}
        </div>
      </div>
    </>
  );
};
