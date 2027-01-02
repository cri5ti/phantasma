// Choosing reference pictures: the Plan's (by board, the inbox too), those on the script's location and character pages, and the
// footage's stills. Several at once; files from outside go in by drop, paste or the file dialog.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { addShots, pc, sceneNow, uploadPictures, urlOf } from './state';

interface Pic { src: string; group: string }
const IMG = /\.(png|jpe?g|webp|avif|gif)$/i;

async function planPics(): Promise<Pic[]> {
  const r = await fetch('api/plan/images').then((x) => x.json());
  return (r.files as { path: string }[]).filter((f) => IMG.test(f.path)).map((f) => { const d = f.path.split('/').slice(0, -1).join('/'); return { src: f.path, group: d === 'ideas' ? 'Plan · not on a board' : d === 'boards/_shared' ? 'Plan · on several boards' : `Plan · ${d.replace(/^boards\//, '').replaceAll('/', ' › ')}` }; });
}
async function scriptPics(): Promise<Pic[]> {
  const r = await fetch('api/script').then((x) => x.json());
  return ((r.docs ?? []) as { dir: string; stem: string; text: string }[]).flatMap((d) => [...d.text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => decodeURIComponent(m[1])).filter((p) => IMG.test(p) && !/^([a-z]+:|\/)/i.test(p) && !p.includes('..')).map((p) => ({ src: `script/${d.dir}/${d.dir === 'locations' && !p.includes('/') ? `${d.stem}/` : ''}${p}`, group: `Script · ${d.stem.replaceAll('-', ' ')}` })));
}

export const AddPictures: React.FC = () => {
  const media = useStore((s) => s.media);
  const [pics, setPics] = useState<Pic[] | null>(null);
  const [q, setQ] = useState('');
  const [on, setOn] = useState<string[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const close = () => pc.set({ adding: false });
  useEffect(() => {
    let live = true;
    void Promise.allSettled([scriptPics(), planPics()]).then((r) => { if (live) setPics(r.flatMap((x) => (x.status === 'fulfilled' ? x.value : []))); });
    return () => { live = false; };
  }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true); }, []);
  const have = new Set(sceneNow()?.shots.map((s) => s.src));
  const groups = useMemo(() => {
    const all = [...(pics ?? []), ...media.filter((m) => m.kind === 'image').map((m) => ({ src: m.src, group: 'Footage' }))], g = new Map<string, Pic[]>(), seen = new Set<string>(), s = q.trim().toLowerCase();
    for (const p of all) { if (seen.has(p.src) || (s && !`${p.src} ${p.group}`.toLowerCase().includes(s))) continue; seen.add(p.src); g.set(p.group, [...(g.get(p.group) ?? []), p]); }
    // places first
    return [...g].sort(([a], [b]) => Number(/location/i.test(b)) - Number(/location/i.test(a)));
  }, [pics, media, q]);
  const flip = (src: string) => setOn((l) => (l.includes(src) ? l.filter((x) => x !== src) : [...l, src]));
  return (
    <div className="pc-dialog" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="pc-dlg">
        <header><b>Reference pictures</b><input autoFocus placeholder="filter by board, place or file name…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && on.length) void addShots(on); }} /><button onClick={() => file.current?.click()}><L.Upload /> From this computer</button><button title="close (Esc)" onClick={close}><L.X /></button>
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length) void uploadPictures(f); }} /></header>
        <div className="pc-dlg-list">
          {pics === null ? <p className="dim">Looking for pictures…</p> : !groups.length ? <p className="dim">{q ? 'No picture matches.' : 'There are no pictures in this project yet. Drop some on the stage, or choose files.'}</p> : null}
          {groups.map(([name, list]) => (
            <section key={name}>
              <h5>{name}</h5>
              <div className="pc-grid">{list.map((p) => <button key={p.src} className={`${on.includes(p.src) ? 'on' : ''}`} disabled={have.has(p.src)} title={have.has(p.src) ? 'already in this scene' : p.src} onClick={() => flip(p.src)} onDoubleClick={() => void addShots([...new Set([...on, p.src])])}><img src={urlOf(p.src)} loading="lazy" alt="" draggable={false} />{on.includes(p.src) ? <i>{on.indexOf(p.src) + 1}</i> : null}</button>)}</div>
            </section>
          ))}
        </div>
        <footer><span className="dim">Different angles of the same place. The first one leads.</span><span className="grow" /><button onClick={close}>Cancel</button><button className="accent" disabled={!on.length} onClick={() => void addShots(on)}>Add {on.length || ''} picture{on.length === 1 ? '' : 's'}</button></footer>
      </div>
    </div>
  );
};
