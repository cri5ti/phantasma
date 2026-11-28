// Media panel (edit stage): everything a clip can link to — compositions and footage from the media folders.
// Drag an item onto a track (or between tracks for a new one) · double-click = footage at the playhead / open a comp ·
// right-click = more. The item the selected clip links to is outlined.
// Three modes: collapsed (a rail; opens as an overlay over the player), docked (its own column), full (the whole width).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { mediaRef } from '../core/storyboard';
import { allLayers, compUses } from '../core/timeline';
import type { Comp, MediaItem } from '../core/types';
import { useDismiss } from './useDismiss';
import { fmtTime, store, useStore } from './store';
import { reloadMedia, scanFootage } from './storyActions';
import {
  canPlace, clipSrc, createComp, deleteComp, duplicateComp, findClip, insertSrc, openComp, renameComp, replaceSource,
  setDragSrc, srcKey, DND_SRC, type Src,
} from './tracks';

const enc = (p: string) => '/' + p.split('/').map(encodeURIComponent).join('/');
const ls = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

type Kind = 'all' | 'video' | 'image';

function startDrag(e: React.DragEvent, src: Src, label: string) {
  setDragSrc(src);
  e.dataTransfer.setData(DND_SRC, srcKey(src));
  e.dataTransfer.setData('text/plain', label);
  e.dataTransfer.effectAllowed = 'copy';
}
const endDrag = () => setDragSrc(null);

export type MediaMode = 'collapsed' | 'docked' | 'full';

const MODES: [MediaMode, string, string][] = [
  ['collapsed', 'PanelLeftClose', 'collapsed: a rail at the side — opens as an overlay over the player'],
  ['docked', 'PanelLeft', 'docked: its own column next to the player'],
  ['full', 'Maximize2', 'full: the whole width (the timeline stays below for dropping)'],
];

export const MediaPanel: React.FC<{ mode: MediaMode; setMode: (m: MediaMode) => void; overlay?: boolean }> = ({ mode, setMode, overlay }) => {
  const media = useStore((s) => s.media);
  const comps = useStore((s) => s.project.comps);
  const project = useStore((s) => s.project);
  const mediaSel = useStore((s) => s.mediaSel);
  const openId = useStore((s) => s.comp);
  const busy = useStore((s) => s.busy);
  const scan = useStore((s) => s.scan);
  const [hideUsed, setHideUsed] = useState(() => ls('mv.media.hideUsed', '0') === '1');
  // the selected clip's source is "linked"
  const linked = useStore((s) => { const l = findClip(s.sel.layerId, s.project); const src = l && clipSrc(l); return src ? srcKey(src) : null; });
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>(() => ls('mv.media.kind', 'all') as Kind);
  const [view, setView] = useState<'grid' | 'list'>(() => (ls('mv.media.view', 'grid') === 'list' ? 'list' : 'grid'));
  const [menu, setMenu] = useState<{ x: number; y: number; src: Src } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folders, setFolders] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // uses per footage id / comp id, across every composition
  const uses = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of allLayers(project)) {
      const k = l.kind === 'comp' ? `comp:${l.comp}` : l.media;
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [project.layers, project.comps]);

  const needle = q.trim().toLowerCase();
  // streamed storyboard picks aren't footage on disk; they show on the storyboard, not here
  const onDisk = media.filter((m) => !m.remote);
  const usedCount = onDisk.filter((m) => uses.has(m.id)).length;
  const foot = onDisk.filter((m) => (kind === 'all' || m.kind === kind) && (!hideUsed || !uses.has(m.id)) && (!needle || m.id.toLowerCase().includes(needle) || m.src.toLowerCase().includes(needle)));
  const cs = (comps ?? []).filter((c) => !needle || c.name.toLowerCase().includes(needle));

  // a clip selected in the timeline scrolls its source into view
  useEffect(() => {
    const key = mediaSel ?? linked;
    if (!key) return;
    listRef.current?.querySelector<HTMLElement>(`[data-src="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [mediaSel, linked]);

  const pick = (src: Src) => store.set({ mediaSel: srcKey(src) });
  const ctx = (e: React.MouseEvent, src: Src) => { e.preventDefault(); pick(src); setMenu({ x: e.clientX, y: e.clientY, src }); };
  const selItem = mediaSel?.startsWith('comp:') ? undefined : media.find((m) => m.id === mediaSel);
  const selComp = mediaSel?.startsWith('comp:') ? comps?.find((c) => `comp:${c.id}` === mediaSel) : undefined;

  return (
    <div className="media-panel" onKeyDown={(e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'Enter' && mediaSel) { e.preventDefault(); insertSrc(mediaSel.startsWith('comp:') ? { kind: 'comp', id: mediaSel.slice(5) } : { kind: 'media', id: mediaSel }); }
    }} tabIndex={-1}>
      <div className="mp-head">
        <b>Media</b>
        <input className="mp-q" placeholder="filter…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur(); } }} />
        <button className={view === 'list' ? 'on' : ''} title={view === 'grid' ? 'list view' : 'thumbnail view'} onClick={() => { const v = view === 'grid' ? 'list' : 'grid'; setView(v); lsSet('mv.media.view', v); }}>{view === 'grid' ? <L.List /> : <L.LayoutGrid />}</button>
        <button className={folders ? 'on' : ''} title="media folders: where footage is picked from" onClick={() => setFolders(!folders)}><L.FolderCog /></button>
        <span className="mp-modes">
          {MODES.map(([m, ico, tip]) => <button key={m} className={mode === m ? 'on' : ''} title={tip} onClick={() => setMode(m)}>{(L as any)[ico] ? React.createElement((L as any)[ico]) : null}</button>)}
        </span>
      </div>
      {folders ? <FoldersBox close={() => setFolders(false)} /> : null}
      {scan || (busy && /scann/i.test(busy)) ? <ScanBar scan={scan} /> : null}
      <div className="mp-list" ref={listRef}>
        <div className="mp-sec">
          <span>Compositions <span className="dim">{cs.length}</span></span>
          <button onClick={() => { const id = createComp(); setRenaming(id); }} title="new empty composition (length: the A/B range, else 8 s) — or select clips and Nest them"><L.Plus /> New</button>
        </div>
        {!cs.length ? <div className="hint pad">No compositions yet. <b>Nest</b> selected clips (N), or use + New. A composition is a timeline you can place like footage — again and again.</div> : null}
        {cs.map((c) => {
          const src: Src = { kind: 'comp', id: c.id };
          const k = srcKey(src);
          const ok = canPlace(src);
          return (
            <div key={c.id} data-src={k} className={`mp-comp ${mediaSel === k ? 'sel' : ''} ${linked === k ? 'linked' : ''} ${openId === c.id ? 'open' : ''} ${ok ? '' : 'nope'}`}
              draggable={ok && renaming !== c.id} onDragStart={(e) => startDrag(e, src, c.name)} onDragEnd={endDrag}
              onClick={() => pick(src)} onDoubleClick={() => openComp(c.id)} onContextMenu={(e) => ctx(e, src)}
              title={`${c.name} · ${c.duration.toFixed(2)}s · ${c.tracks.length} tracks · ${c.layers.length} clips · used ${uses.get(k) ?? 0}×\n${ok ? 'drag onto a track · dbl-click = open' : 'can’t go inside itself (it contains the open composition)'}`}>
              <span className="mp-ico" style={{ background: c.color ?? 'var(--comp)' }}><L.SquareStack /></span>
              {renaming === c.id ? (
                <input autoFocus defaultValue={c.name} onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { renameComp(c.id, e.target.value.trim() || c.name); setRenaming(null); }}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }} />
              ) : <span className="mp-name">{c.name}</span>}
              <span className="dim">{c.duration.toFixed(1)}s · {c.layers.length}</span>
              {uses.get(k) ? <b className="used">{uses.get(k)}</b> : null}
            </div>
          );
        })}
        <div className="mp-sec">
          <span>Footage <span className="dim">{foot.length}{foot.length !== onDisk.length ? ` / ${onDisk.length}` : ''}</span></span>
          <span className="mp-kinds">
            {(['all', 'video', 'image'] as Kind[]).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); lsSet('mv.media.kind', k); }}>{k}</button>)}
          </span>
          <button className={hideUsed ? 'on' : ''} onClick={() => { setHideUsed(!hideUsed); lsSet('mv.media.hideUsed', hideUsed ? '0' : '1'); }} title={`${hideUsed ? 'show' : 'hide'} footage already used in the project (${usedCount} used)`}>{hideUsed ? `unused only` : 'hide used'}</button>
          <button className={scan ? 'spinning' : ''} disabled={!!busy} onClick={() => scanFootage()} title="rescan the media folders (probe + thumbnails + proxies)"><L.RefreshCw /></button>
        </div>
        {!foot.length && hideUsed && onDisk.length ? <div className="hint pad">All {onDisk.length} clips are used — <button onClick={() => { setHideUsed(false); lsSet('mv.media.hideUsed', '0'); }}>show used</button></div> : null}
        {!onDisk.length && !needle ? <div className="hint pad">No footage yet. Put files in <code>footage/</code> inside the project folder (or add folders with the folder button), then rescan.</div> : null}
        <div className={view === 'grid' ? 'mp-grid' : 'mp-rows'}>
          {foot.map((m) => <FootItem key={m.id} m={m} view={view} sel={mediaSel === m.id} linked={linked === m.id} uses={uses.get(m.id) ?? 0} onCtx={ctx} onPick={pick} />)}
        </div>
      </div>
      <div className="mp-info">
        {selItem ? <>
          <b>{selItem.id}</b>
          <span className="mp-path" title="path relative to the project folder — click to copy" onClick={() => navigator.clipboard?.writeText(selItem.src).catch(() => null)}>{selItem.src}</span>
          <span className="dim">{selItem.kind} · {selItem.width}×{selItem.height}{selItem.kind === 'video' ? ` · ${selItem.duration.toFixed(2)}s · ${selItem.fps}fps` : ''} · used {uses.get(selItem.id) ?? 0}×{selItem.outside ? ' · outside the media folders (kept: it is used)' : ''}</span>
        </>
          : selComp ? <><b><L.SquareStack /> {selComp.name}</b><span className="dim">{fmtTime(selComp.duration)} · {selComp.tracks.length} tracks · {selComp.layers.length} clips · used {compUses(project, selComp.id).length}×</span></>
            : <span className="dim">drag onto a track · between tracks = new track · Alt+drop on a clip = replace its source</span>}
      </div>
      {menu ? <MediaMenu {...menu} close={() => setMenu(null)} rename={(id) => setRenaming(id)} /> : null}
      <MediaPeek />
    </div>
  );
};

// ---- hover preview: a big popup next to the hovered footage; moving across the thumb scrubs, holding still plays ----

interface Peek { m: MediaItem; rect: DOMRect; frac: number; shown: boolean }
let peek: Peek | null = null;
let peekTimer: ReturnType<typeof setTimeout> | null = null;
const peekListeners = new Set<() => void>();
const setPeek = (p: Peek | null) => { peek = p; peekListeners.forEach((l) => l()); };
const subscribePeek = (l: () => void) => { peekListeners.add(l); return () => void peekListeners.delete(l); };
const getPeek = () => peek;

function hoverMove(e: React.MouseEvent<HTMLElement>, m: MediaItem) {
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  el.style.setProperty('--scrub', String(frac));
  if (peek?.m.id === m.id) { setPeek({ ...peek, rect, frac }); return; }
  // a new item: show it after a short hover (not while sweeping across the grid)
  if (peekTimer) clearTimeout(peekTimer);
  setPeek({ m, rect, frac, shown: false });
  peekTimer = setTimeout(() => { if (peek?.m.id === m.id) setPeek({ ...peek, shown: true }); }, 280);
}
function hoverEnd() {
  if (peekTimer) clearTimeout(peekTimer);
  if (peek) setPeek(null);
}

const PEEK_W = 520;

/** the popup: big proxy video at the scrub position; still for ~½ s = plays from there (muted) */
export const MediaPeek: React.FC = () => {
  const p = useSyncExternalStore(subscribePeek, getPeek);
  const vref = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  const playTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const m = p?.m;
  const video = m?.kind === 'video';
  useEffect(() => {
    const v = vref.current;
    if (!p?.shown || !v || !video) return;
    v.pause();
    const at = p.frac * Math.max(0, m!.duration - 0.05);
    if (Math.abs(v.currentTime - at) > 0.02) v.currentTime = at;
    setT(at);
    if (playTimer.current) clearTimeout(playTimer.current);
    playTimer.current = setTimeout(() => { vref.current?.play().catch(() => null); }, 450);
    return () => { if (playTimer.current) clearTimeout(playTimer.current); };
  }, [p?.frac, p?.shown, m?.id]);
  if (!p?.shown || !m) return null;
  const ar = m.width && m.height ? m.height / m.width : 9 / 16;
  const w = Math.min(PEEK_W, window.innerWidth * 0.45);
  const h = Math.min(w * ar, window.innerHeight * 0.6);
  const ww = h / ar;
  // beside the hovered item (right of it when there's room), vertically centred on it, kept on screen
  const left = p.rect.right + 12 + ww < window.innerWidth - 8 ? p.rect.right + 12 : Math.max(8, p.rect.left - ww - 12);
  const top = Math.max(8, Math.min(window.innerHeight - h - 56, p.rect.top + p.rect.height / 2 - h / 2));
  const src = enc(m.kind === 'video' ? m.proxy ?? m.src : m.src);
  return (
    <div className="mp-peek" style={{ left, top, width: ww }}>
      <div className="mp-peek-media" style={{ height: h }}>
        {m.thumb ? <img src={enc(m.thumb)} /> : null}
        {video ? <video key={m.id} ref={vref} src={src} muted loop playsInline preload="auto" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />
          : <img src={src} />}
      </div>
      {video ? <div className="mp-peek-bar"><span style={{ width: `${(t / Math.max(0.01, m.duration)) * 100}%` }} /></div> : null}
      <div className="mp-peek-meta">
        <b>{m.id}</b>
        <span className="dim">{m.src}</span>
        <span>{m.width}×{m.height}{video ? ` · ${t.toFixed(2)} / ${m.duration.toFixed(2)}s` : ' · image'}</span>
      </div>
    </div>
  );
};

const FootItem: React.FC<{ m: MediaItem; view: 'grid' | 'list'; sel: boolean; linked: boolean; uses: number; onCtx: (e: React.MouseEvent, s: Src) => void; onPick: (s: Src) => void }> = ({ m, view, sel, linked, uses, onCtx, onPick }) => {
  const src: Src = { kind: 'media', id: m.id };
  const common = {
    'data-src': m.id,
    draggable: true,
    onDragStart: (e: React.DragEvent) => { hoverEnd(); startDrag(e, src, m.id); },
    onDragEnd: endDrag,
    onClick: () => onPick(src),
    onDoubleClick: () => insertSrc(src),
    onContextMenu: (e: React.MouseEvent) => { hoverEnd(); onCtx(e, src); },
    onMouseMove: (e: React.MouseEvent<HTMLDivElement>) => hoverMove(e, m),
    onMouseLeave: hoverEnd,
    onMouseDown: hoverEnd,
    title: undefined,
  };
  const thumb = m.thumb ? <img src={enc(m.thumb)} draggable={false} /> : <div className="noimg" />;
  if (view === 'list') {
    return (
      <div {...common} className={`mp-row ${sel ? 'sel' : ''} ${linked ? 'linked' : ''}`}>
        <span className="mp-mini">{thumb}{m.kind === 'video' ? <i className="mp-scrubline" /> : null}</span>
        <span className="mp-name">{m.id}</span>
        <span className="dim">{m.kind === 'video' ? `${m.duration.toFixed(1)}s` : 'img'}</span>
          {m.outside ? <span className="mp-out" title="outside the media folders — kept because the project uses it"><L.TriangleAlert /></span> : null}
        {uses ? <b className="used">{uses}</b> : null}
      </div>
    );
  }
  return (
    <div {...common} className={`thumb mp-thumb ${sel ? 'sel' : ''} ${linked ? 'linked' : ''}`}>
      {thumb}
      {m.kind === 'video' ? <i className="mp-scrubline" /> : null}
      <span>{m.outside ? <><L.TriangleAlert /> </> : null}{m.kind === 'video' ? `${m.duration.toFixed(1)}s` : 'image'}</span>
      {uses ? <b className="used">{uses}</b> : null}
    </div>
  );
};

/** right-click on a media item */
const MediaMenu: React.FC<{ x: number; y: number; src: Src; close: () => void; rename: (id: string) => void }> = ({ x, y, src, close, rename }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close);
  const s = store.state;
  const clip = findClip(s.sel.layerId);
  const ok = canPlace(src);
  const comp: Comp | undefined = src.kind === 'comp' ? s.project.comps?.find((c) => c.id === src.id) : undefined;
  const m = src.kind === 'media' ? s.media.find((x) => x.id === src.id) : undefined;
  const n = src.kind === 'comp' ? compUses(s.project, src.id).length : 0;
  const act = (fn: () => void) => () => { fn(); close(); };
  return (
    <div className="popover ctxmenu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 260), top: Math.max(8, Math.min(y, window.innerHeight - 280)), bottom: 'auto' }} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat">{comp ? <><L.SquareStack /> {comp.name}</> : src.id}</div>
      <button disabled={!ok} onClick={act(() => insertSrc(src))}><L.Plus /> Add at the playhead <i>{fmtTime(store.time)}</i></button>
      {clip && clip.kind !== 'gen' ? <button disabled={!ok} onClick={act(() => replaceSource(clip.id, src))}><L.Replace /> Replace source of “{clip.name}” <i>Alt+drop</i></button> : null}
      {comp ? (
        <>
          <button onClick={act(() => openComp(comp.id))}><L.SquareStack /> Open <i>dbl-click</i></button>
          <button onClick={act(() => rename(comp.id))}>Rename</button>
          <button onClick={act(() => duplicateComp(comp.id))}>Duplicate</button>
          <button className="danger" onClick={act(() => { if (!n || confirm(`Delete composition “${comp.name}” and the ${n} clip(s) that use it?`)) deleteComp(comp.id); })}>Delete{n ? ` (+ ${n} clip${n === 1 ? '' : 's'})` : ''}</button>
        </>
      ) : null}
      {m ? <button onClick={act(() => store.set({ footMenu: { x, y, ref: mediaRef(m) } }))}><L.Lightbulb /> Idea board…</button> : null}
    </div>
  );
};

interface FolderInfo { folders: string[]; configured: boolean; stock: string; defaults: string[]; exists: Record<string, boolean>; dirs: { dir: string; files: number }[] }

/** Media folders: where footage is picked from (saved in the project; changing them rescans). */
const FoldersBox: React.FC<{ close: () => void }> = ({ close }) => {
  const [info, setInfo] = useState<FolderInfo | null>(null);
  const [add, setAdd] = useState('');
  const [err, setErr] = useState('');
  const busy = useStore((s) => s.busy);
  const load = () => fetch('/api/media/folders').then((r) => r.json()).then(setInfo).catch(() => setErr('could not read the folders'));
  useEffect(() => { load(); }, []);
  const apply = async (list: string[]) => {
    setErr('');
    store.edit((p) => { p.mediaFolders = [...new Set(list.map((x) => x.trim().replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '')).filter(Boolean))]; });
    await store.save(); // the scan reads the folders from the project file
    try { await scanFootage(); } catch (e: any) { setErr(String(e?.message ?? e)); }
    await reloadMedia();
    load();
  };
  if (!info) return <div className="mp-folders"><span className="dim">{err || '…'}</span></div>;
  const addOne = (f: string) => { if (f && !info.folders.includes(f)) apply([...info.folders, f]); setAdd(''); };
  return (
    <div className="mp-folders">
      <div className="mp-fh"><b>Media folders</b><span className="dim">{info.configured ? 'saved in the project' : 'not set yet — using what earlier scans found'}</span><button onClick={close}><L.X /></button></div>
      {info.folders.map((f) => (
        <div key={f} className="mp-frow">
          <code>{f}/</code>
          {info.exists[f] === false ? <span className="warn">missing</span> : null}
          <span className="grow" />
          <button disabled={!!busy} title="stop picking footage from here (clips already using it keep their footage)" onClick={() => apply(info.folders.filter((x) => x !== f))}><L.X /></button>
        </div>
      ))}
      <div className="mp-frow dim"><code>{info.stock}/</code><span>stock downloads · always included</span></div>
      <div className="mp-frow">
        <input list="mp-dirs" placeholder="add a folder (relative to the project)…" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addOne(add.trim()); }} />
        <datalist id="mp-dirs">{info.dirs.filter((d) => !info.folders.includes(d.dir)).map((d) => <option key={d.dir} value={d.dir}>{d.files} media files</option>)}</datalist>
        <button disabled={!add.trim() || !!busy} onClick={() => addOne(add.trim())}><L.Plus /> Add</button>
      </div>
      {info.dirs.some((d) => d.files && !info.folders.includes(d.dir)) ? (
        <div className="mp-sugg">
          {info.dirs.filter((d) => d.files && !info.folders.includes(d.dir) && d.dir !== info.stock).map((d) => <button key={d.dir} disabled={!!busy} onClick={() => addOne(d.dir)} title={`${d.files} media files`}><L.Plus /> {d.dir}/ <span className="dim">{d.files}</span></button>)}
        </div>
      ) : null}
      {!info.configured || info.folders.join() !== info.defaults.join() ? <button className="mp-reset" disabled={!!busy} onClick={() => apply(info.defaults)}>Only {info.defaults.map((d) => `${d}/`).join(', ')}</button> : null}
      {err ? <div className="hint err">{err}</div> : null}
    </div>
  );
};

const PHASES: Record<string, string> = { start: 'starting', probe: 'reading files', thumbs: 'thumbnails', proxies: 'building proxies' };

/** progress of a running media scan (refresh, folder change, stock download) */
const ScanBar: React.FC<{ scan: { phase: string; done: number; total: number; file: string } | null }> = ({ scan }) => {
  const frac = scan && scan.total ? Math.min(1, scan.done / scan.total) : null;
  return (
    <div className="mp-scan" title={scan?.file || undefined}>
      <div className="mp-scan-txt">
        <span>{scan ? PHASES[scan.phase] ?? scan.phase : 'scanning'}{scan && scan.total ? ` ${scan.done}/${scan.total}` : '…'}</span>
        <span className="dim">{scan?.file ? scan.file.split('/').pop() : ''}</span>
      </div>
      <div className={`mp-scan-bar ${frac === null ? 'indet' : ''}`}><span style={frac === null ? undefined : { width: `${Math.round(frac * 100)}%` }} /></div>
    </div>
  );
};
