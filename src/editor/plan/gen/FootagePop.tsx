// "To footage": a small popup that asks where in the media folders the file goes and what it is called. It starts at the
// board's own folder (Plan: `mediaDir`) and the file's name, so Enter is enough; it can also set the board's folder.
// The same popup moves what is footage already to another folder (`from`), starting where it is now.
// Mounted once, with the dialogs of Generate (Dialogs.tsx).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { mediaName } from '../../../core/gen';
import { boardMediaDir, boardsOf } from '../../../core/plan';
import { store } from '../../store';
import { setMediaDir } from '../actions';
import type { FootagePlace } from './verdict';

interface Ask { x: number; y: number; board: string; files: string[]; /** they are footage: move them, out of this folder */ from?: string; go: (to: FootagePlace) => void }
let ask: Ask | null = null;
const subs = new Set<() => void>();
const show = (v: Ask | null) => { ask = v; subs.forEach((f) => f()); };
/** ask where these files go, next to a point of the screen */
export const askFootage = (a: Ask) => show(a);

interface Folders { dirs: string[]; accepted: string | null; roots: string[] }
export const mediaFolderList = async (): Promise<Folders> => {
  const [d, f] = await Promise.all(['api/media/dirs', 'api/media/folders'].map((u) => fetch(u).then((r) => r.json())));
  return { dirs: d.dirs ?? [], accepted: f.accepted ?? null, roots: f.folders ?? [] };
};
/** a folder as the person wrote it, as a path in the media folders (server/mediaFolders.ts: footageDir) */
const inMedia = (dir: string, f: Folders) => {
  const v = dir.trim().replace(/^\.?\/+|\/+$/g, '');
  if (!v || !f.accepted || f.roots.some((r) => v === r || v.startsWith(`${r}/`))) return v;
  const root = f.roots.find((r) => f.accepted === r || f.accepted!.startsWith(`${r}/`));
  return root ? `${root}/${v}` : v;
};
const stem = (src: string) => src.split('/').pop()!.replace(/\.[^.]+$/, '');

const Pop: React.FC<{ a: Ask }> = ({ a }) => {
  const ref = useRef<HTMLDivElement>(null);
  const p = store.state.project;
  const own = boardMediaDir(p, a.board);
  const board = boardsOf(p).find((b) => b.id === a.board)?.name ?? '';
  const [f, setF] = useState<Folders | null>(null);
  const [dir, setDir] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const many = a.files.length > 1;
  const [name, setName] = useState(many ? '' : stem(a.files[0]));
  const [keep, setKeep] = useState(false);
  const [err, setErr] = useState('');
  const [pos, setPos] = useState({ left: a.x, top: a.y });
  useEffect(() => { mediaFolderList().then(setF, () => setErr('the media folders could not be read')); }, []);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(a.x, window.innerWidth - r.width - 6)), top: Math.max(6, a.y + r.height + 6 > window.innerHeight ? a.y - r.height - 26 : a.y) });
  }, [f, a]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) show(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); show(null); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, []);
  const usual = f ? inMedia(own ?? '', f) || f.accepted || '' : '';
  const start = f ? a.from || usual : '';
  const cur = dir ?? start;
  const byName = f && board && f.accepted ? inMedia(board.replace(/[\\/:*?"<>|]+/g, ' ').trim(), f) : '';
  const options = f ? [...new Set([start, usual, f.accepted ?? '', byName, ...f.dirs].filter(Boolean))] : [];
  const isNew = (d: string) => !!f && !f.dirs.includes(d);
  const final = mediaName(name);
  const go = () => {
    if (!f || !cur.trim()) return;
    const to = inMedia(cur, f);
    if (keep) setMediaDir(a.board, to);
    // a name left as it was is the file's own
    a.go({ dir: to, ...(final && (many || final !== mediaName(stem(a.files[0]))) ? { name: final } : {}) });
    show(null);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div className="ftp" ref={ref} style={pos} role="dialog" aria-label={a.from !== undefined ? 'Move to a media folder' : 'Add to the footage'} onMouseDown={stop} onDoubleClick={stop} onContextMenu={stop} onPaste={stop} onWheel={stop}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); go(); } }}>
      <label>
        <span>folder</span>
        {typing ? <input className="ftp-dir" autoFocus value={dir ?? ''} placeholder="scene 2" spellCheck={false} onChange={(e) => setDir(e.target.value)} />
          : <select className="ftp-dir" value={cur} disabled={!f} onChange={(e) => { if (e.target.value === '+') { setTyping(true); setDir(''); } else setDir(e.target.value); }}>
            {options.map((d) => <option key={d} value={d}>{d}{isNew(d) ? ' (new)' : ''}</option>)}
            <option value="+">new folder…</option>
          </select>}
      </label>
      <label>
        <span>name</span>
        <input className="ftp-name" autoFocus={!many} value={name} placeholder={many ? 'their own names' : stem(a.files[0])} spellCheck={false} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} title="a name that is taken gets a few extra characters" />
      </label>
      <label className="chk" title={`what goes to the footage from “${board}” and its pages starts at this folder`}><input type="checkbox" checked={keep || (!!f && !!own && inMedia(own, f) === inMedia(cur, f))} disabled={!f || (!!own && inMedia(own, f) === inMedia(cur, f))} onChange={(e) => setKeep(e.target.checked)} /> <span>always, for “{board}”</span></label>
      {err ? <div className="gb-err">{err}</div> : null}
      <div className="ftp-foot">
        <button onClick={() => show(null)}>Cancel</button>
        <button className="accent" disabled={!f || !cur.trim()} onClick={go}>{a.from !== undefined ? <L.FolderInput /> : <L.FilePlus2 />} {a.from !== undefined ? 'Move' : 'Add'}{many ? ` ${a.files.length}` : ''}</button>
      </div>
    </div>,
    document.body,
  );
};

export const FootagePop: React.FC = () => {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => ask);
  useEffect(() => () => { ask = null; }, []);
  return v ? <Pop key={v.files.join()} a={v} /> : null;
};
