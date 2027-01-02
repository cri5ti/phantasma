// Media panel (edit stage): everything a clip can link to — compositions and footage from the media folders.
// Drag an item onto a track (or between tracks for a new one) · double-click = footage at the playhead / open a comp ·
// right-click = more. The item the selected clip links to is outlined. Timelines exported from DaVinci Resolve / Final Cut
// (FCPXML in the project folder) are listed too: double-click = import as a new composition.
// Three modes: collapsed (a rail; opens as an overlay over the player), docked (its own column), full (the whole width).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { footageUse, useGradient, useSummary, type FootageUse } from '../core/footageUse';
import { Tempo } from '../core/tempo';
import { allLayers, compUses } from '../core/timeline';
import type { Comp, MediaItem } from '../core/types';
import { useDismiss } from './useDismiss';
import { Splitter, startDrag as startResize, usePersistedSize } from './Resizer';
import { fmtLen, fmtTime, store, useStore } from './store';
import { getSetting } from './settingsStore';
import { mediaReveal, reloadMedia, scanFootage } from './mediaActions';
import { TileSplit } from './TileSplit';
import { originOf, originToCard, originToGenerator, takesOf, type Origin } from './plan/gen/origin';
import { pasteTarget } from './pasteMedia';
import { folderToStems } from './importer';
import { stemDocs } from '../core/stems';
import { openStems } from './daw/stemMix';
import { exportTimeline, TIMELINES_CHANGED } from './timelineExport';
import { importTimeline, listTimelines, type TimelineFile } from './timelineImport';
import {
  canPlace, clipSrc, createComp, deleteComp, duplicateComp, findClip, insertSrc, openComp, renameComp, replaceSource,
  setDragSrc, srcKey, DND_SRC, type Src,
} from './tracks';

/** what the item is on disk: its file, or a stem audio's whole folder (core/stems.ts) */
const homeOf = (m: MediaItem) => m.stems ?? m.src;
const folderOf = (m: MediaItem) => { const h = homeOf(m); return h.includes('/') ? h.slice(0, h.lastIndexOf('/')) : ''; };
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
const ls = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

type Remap = [string, string][];
type Kind = 'all' | 'video' | 'image' | 'audio';
type View = 'grid' | 'list' | 'detail';
type SortKey = 'name' | 'folder' | 'kind' | 'size' | 'duration' | 'fps' | 'modified' | 'use' | 'used';

function startDrag(e: React.DragEvent, src: Src, label: string) {
  setDragSrc(src);
  e.dataTransfer.setData(DND_SRC, srcKey(src));
  e.dataTransfer.setData('text/plain', label);
  e.dataTransfer.effectAllowed = 'copy';
}
/** dragging several items: the grabbed thumbnail stacked on two cards, with a count badge */
function multiDragImage(e: React.DragEvent, n: number) {
  const el = e.currentTarget as HTMLElement;
  const img = el.querySelector('img')?.src;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;top:-1000px;left:-1000px;width:132px;height:84px;';
  const card = (dx: number, extra: string) => `<div style="position:absolute;left:${dx}px;top:${dx}px;width:112px;height:63px;border-radius:5px;border:1px solid #0008;box-shadow:0 2px 6px #0007;${extra}"></div>`;
  box.innerHTML = card(16, 'background:#2a3040;') + card(8, 'background:#363d52;') +
    card(0, `background:${img ? `#000 url("${img}") center/cover` : '#4a5168'};outline:2px solid #4a7cff;`) +
    `<div style="position:absolute;right:2px;top:-6px;min-width:24px;height:24px;padding:0 6px;box-sizing:border-box;border-radius:12px;background:#4a7cff;color:#fff;font:700 13px/24px system-ui,sans-serif;text-align:center;box-shadow:0 2px 6px #000a;">${n}</div>`;
  document.body.appendChild(box);
  e.dataTransfer.setDragImage(box, 56, 32);
  setTimeout(() => box.remove(), 0);
}
const endDrag = () => { setDragSrc(null); dragIds = null; };
/** footage ids being dragged (the whole selection when the grabbed item is in it) — dropped on a folder to move them */
let dragIds: string[] | null = null;

/** POST to the media organising API; alerts the server's complaint and returns null on failure */
async function mediaApi<T = any>(path: string, body: unknown): Promise<T | null> {
  try {
    const r = await fetch(`api/media/${path}`, { method: 'POST', body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { alert(j.error ?? `${path} failed`); return null; }
    return j as T;
  } catch { alert(`${path} failed`); return null; }
}

export type MediaMode = 'collapsed' | 'docked' | 'full';

// ---- the columns of the details view: their widths can be dragged, and are kept in this browser ----

/** `track` is the width nobody picked: a number in px, or a share of what is left (never under `min`) */
const COLS: { key: SortKey; label: string; min: number; track: number | string }[] = [
  { key: 'name', label: 'Name', min: 120, track: '2fr' }, { key: 'folder', label: 'Folder', min: 80, track: '2fr' },
  { key: 'kind', label: 'Type', min: 32, track: 56 }, { key: 'size', label: 'Size', min: 32, track: 84 },
  { key: 'duration', label: 'Duration', min: 32, track: 74 }, { key: 'fps', label: 'FPS', min: 32, track: 44 },
  { key: 'modified', label: 'Modified', min: 32, track: 74 }, { key: 'use', label: 'Footage use', min: 60, track: '1.5fr' },
  { key: 'used', label: 'Used', min: 32, track: 44 },
];
type ColWidths = Partial<Record<SortKey, number>>;
const COL_MAX = 1200;
const loadCols = (): ColWidths => {
  try {
    const j = JSON.parse(ls('mv.media.cols', '{}')) ?? {};
    return Object.fromEntries(COLS.filter((c) => Number.isFinite(j[c.key])).map((c) => [c.key, Math.max(c.min, Math.min(COL_MAX, j[c.key]))]));
  } catch { return {}; }
};
/** the grid's columns, and the width under which the list scrolls sideways (thumbnail 44 px, 8 px gaps, 5 px padding) */
const colVars = (w: ColWidths) => ({
  '--mp-cols': ['44px', ...COLS.map((c) => { const t = w[c.key] ?? c.track; return typeof t === 'number' ? `${t}px` : `minmax(${c.min}px, ${t})`; })].join(' '),
  '--mp-cols-w': `${COLS.reduce((n, c) => n + 8 + (w[c.key] ?? (typeof c.track === 'number' ? c.track : c.min)), 44 + 10)}px`,
});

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
  const audio = useStore((s) => s.audio);
  const [hideUsed, setHideUsed] = useState(() => ls('mv.media.hideUsed', '0') === '1');
  // the selected clip's source is "linked"
  const linked = useStore((s) => { const l = findClip(s.sel.layerId, s.project); const src = l && clipSrc(l); return src ? srcKey(src) : null; });
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>(() => ls('mv.media.kind', 'all') as Kind);
  const [view, setViewState] = useState<View>(() => { const v = ls('mv.media.view', 'grid'); return v === 'list' || v === 'detail' ? v : 'grid'; });
  const setView = (v: View) => { setViewState(v); lsSet('mv.media.view', v); };
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(() => ({ key: ls('mv.media.sort', 'name') as SortKey, dir: ls('mv.media.sortdir', '1') === '-1' ? -1 : 1 }));
  /** a second click on a column turns it round; the dates start with the newest */
  const sortBy = (key: SortKey) => { const n = { key, dir: (sort.key === key ? -sort.dir : key === 'modified' ? -1 : 1) as 1 | -1 }; setSort(n); lsSet('mv.media.sort', n.key); lsSet('mv.media.sortdir', String(n.dir)); };
  const [cols, setColsState] = useState(loadCols);
  const setCols = (w: ColWidths) => { setColsState(w); lsSet('mv.media.cols', JSON.stringify(w)); };
  const rowsRef = useRef<HTMLDivElement>(null);
  /** drag a column's right edge. The stretching columns before it keep the width they have, so the edge stays under the
   *  pointer; the ones after it take up the difference. Set on the element while dragging: hundreds of rows need no render */
  const colDown = (e: React.MouseEvent<HTMLElement>, i: number) => {
    const rows = rowsRef.current;
    if (e.button !== 0 || !rows) return;
    const px = [...rows.querySelectorAll<HTMLElement>('.mp-dh')].map((el) => Math.round(el.getBoundingClientRect().width));
    const base: ColWidths = { ...cols };
    COLS.slice(0, i).forEach((c, j) => { if (typeof c.track === 'string') base[c.key] ??= px[j]; });
    let next: ColWidths | null = null;
    startResize(e, 'x', (d) => {
      if (!d && !next) return;
      next = { ...base, [COLS[i].key]: Math.max(COLS[i].min, Math.min(COL_MAX, px[i] + d)) };
      Object.entries(colVars(next)).forEach(([k, v]) => rows.style.setProperty(k, v));
    }, () => { if (next) setCols(next); });
  };
  const [menu, setMenu] = useState<{ x: number; y: number; src: Src; keys: string[] } | null>(null);
  // multi-selection: keys are footage ids / "comp:<id>"; mediaSel stays the primary one (the info line, the timeline link)
  const [selSet, setSelSet] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const [dirs, setDirs] = useState<string[]>([]); // every folder under the media folders (empty ones too)
  const loadDirs = () => fetch('api/media/dirs').then((r) => r.json()).then((j) => setDirs(j.dirs ?? [])).catch(() => null);
  useEffect(() => { if (mode === 'full') loadDirs(); }, [media, mode]);
  const [rubber, setRubber] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folders, setFolders] = useState(false);
  const [recursive, setRecursiveState] = useState(() => ls('mv.media.recursive', '1') === '1'); // folder shows its subfolders' footage too
  const setRecursive = (v: boolean) => { setRecursiveState(v); lsSet('mv.media.recursive', v ? '1' : '0'); };
  // a permanent preview panel on the right (full view) instead of the hover popup
  const [showPrev, setShowPrevState] = useState(() => ls('mv.media.preview', '0') === '1');
  const setShowPrev = (v: boolean) => { hoverEnd(); setShowPrevState(v); lsSet('mv.media.preview', v ? '1' : '0'); };
  const prevOn = showPrev && mode === 'full';
  peekOn = !prevOn;
  const [treeW, setTreeW] = usePersistedSize('media.tree', () => 220);
  const [prevW, setPrevW] = usePersistedSize('media.prev', () => 380);
  const [dir, setDir] = useState<string | null>(null); // full view: only footage under this folder
  const [tiles, setTiles] = useState<MediaItem | null>(null);
  // Ctrl+V of a picture / video (pasteMedia.ts) lands in the folder the full view is showing
  useEffect(() => {
    if (mode !== 'full') return;
    pasteTarget.dir = dir;
    return () => { pasteTarget.dir = null; };
  }, [mode, dir]);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // editing-app timelines in the project folder (looked for again on returning from the other app)
  const [timelines, setTimelines] = useState<TimelineFile[]>([]);
  const [tlSel, setTlSel] = useState<string | null>(null);
  const [tlMenu, setTlMenu] = useState<{ x: number; y: number; file: TimelineFile } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => listTimelines().then((t) => { if (live) setTimelines(t); });
    load();
    window.addEventListener('focus', load);
    window.addEventListener(TIMELINES_CHANGED, load);
    return () => { live = false; window.removeEventListener('focus', load); window.removeEventListener(TIMELINES_CHANGED, load); };
  }, [media]);
  useEffect(() => { if (mediaSel) setTlSel(null); }, [mediaSel]);
  useEffect(() => { if (soundId && soundId !== mediaSel) stopSound(); }, [mediaSel]); // selecting anything else stops the sound
  useEffect(() => () => { stopSound(); hoverEnd(); }, []);
  useEffect(() => { if (peek?.held && peek.m.id !== mediaSel) hoverEnd(); }, [mediaSel]); // … and closes a clip Space plays

  // Media stage: Space plays and pauses the selected sound or video, wherever the focus is (in Edit, Space is the timeline's).
  // A video plays in the preview panel, or without it in the hover popup, which then stays until Esc or another selection.
  useEffect(() => {
    if (mode !== 'full') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (store.state.mode !== 'media' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (window as any).__mvModalKeys) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || tiles || menu || tlMenu || document.querySelector('.fe-modal, [role="dialog"]')) return;
      if (e.key === 'Escape' && peek?.held) { e.preventDefault(); hoverEnd(); return; }
      if (e.key !== ' ') return;
      const sel = store.state.mediaSel;
      const m = sel ? store.state.media.find((x) => x.id === sel) : peek?.shown ? peek.m : undefined;
      if (!m || m.kind === 'image') return;
      e.preventDefault(); // also keeps a focused button from being pressed
      if (e.repeat) return;
      // a focused video's own controls play / pause when the key is let go: that would undo it
      window.addEventListener('keyup', (u) => { if (u.key === ' ') u.preventDefault(); }, { capture: true, once: true });
      if (m.kind === 'audio') { hoverEnd(); toggleSound(m); return; }
      const pane = panelRef.current?.querySelector<HTMLVideoElement>('.mp-pv-media video');
      if (prevOn) { if (pane) toggleVideo(pane); return; }
      const el = listRef.current?.querySelector<HTMLElement>(`[data-src="${CSS.escape(m.id)}"]`);
      if (el) playPeek(m, el);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, prevOn, tiles, menu, tlMenu]);

  // uses per footage id / comp id, across every composition
  const uses = useMemo(() => {
    const m = new Map<string, number>();
    const sounds = new Map(media.filter((x) => x.kind === 'audio').map((x) => [x.src, x.id])); // audio clips name their file
    for (const l of allLayers(project)) {
      const k = l.kind === 'comp' ? `comp:${l.comp}` : l.kind === 'audio' ? sounds.get(l.sound?.src ?? '') : l.media;
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [project.layers, project.comps, media]);

  // the usage bar of each video (list / details): which parts of the file the project shows (core/footageUse.ts) — worked
  // out a moment after the project stops changing, since it walks every frame of the timeline
  const [useBars, setUseBars] = useState<Map<string, { bg: string; tip: string; used: number }>>(() => new Map());
  useEffect(() => {
    if (view === 'grid') return;
    const h = setTimeout(() => {
      try {
        const tempo = new Tempo(project.tempo ?? [], audio?.meta.beats ?? [], project.duration);
        const out = new Map<string, { bg: string; tip: string; used: number }>();
        footageUse({ project, media, audio, tempo }).forEach((u: FootageUse, id) => out.set(id, { bg: useGradient(u.bins), tip: useSummary(u), used: 1 - u.unused }));
        setUseBars(out);
      } catch { setUseBars(new Map()); } // odd project data: no bars, the list still works
    }, 300);
    return () => clearTimeout(h);
  }, [view, project, media, audio]);

  // which generation each generated item came from
  const origins = useMemo(() => {
    const takes = takesOf(project), out = new Map<string, Origin>();
    for (const m of media) { const o = originOf(project, m, takes); if (o) out.set(m.id, o); }
    return out;
  }, [project.plan, media]);

  const needle = q.trim().toLowerCase();
  const onDisk = media;
  const usedCount = onDisk.filter((m) => uses.has(m.id)).length;
  const inDir = (m: MediaItem) => dir === null || (recursive ? m.src.startsWith(dir + '/') : folderOf(m) === dir);
  const footRaw = onDisk.filter((m) => inDir(m) && (kind === 'all' || m.kind === kind) && (!hideUsed || !uses.has(m.id)) && (!needle || m.id.toLowerCase().includes(needle) || m.src.toLowerCase().includes(needle)));
  const foot = view !== 'detail' ? footRaw : [...footRaw].sort((a, b) => {
    const v = (m: MediaItem): string | number => {
      switch (sort.key) {
        case 'folder': return folderOf(m);
        case 'kind': return m.kind;
        case 'size': return m.width * m.height;
        case 'duration': return m.kind === 'image' ? 0 : m.duration;
        case 'fps': return m.kind === 'video' ? m.fps : 0;
        case 'modified': return m.mtime ?? 0;
        case 'use': return m.kind === 'video' ? useBars.get(m.id)?.used ?? 0 : 2; // least used first (pictures last)
        case 'used': return uses.get(m.id) ?? 0;
        default: return m.id;
      }
    };
    const x = v(a), y = v(b);
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir || a.id.localeCompare(b.id);
  });
  const cs = (comps ?? []).filter((c) => dir === null && (!needle || c.name.toLowerCase().includes(needle)));
  const tls = timelines.filter((t) => (dir === null || t.path.startsWith(`${dir}/`)) && (!needle || t.path.toLowerCase().includes(needle)));

  // opened to show one item (showInMedia): saved filters that hide it are off for now
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (mode !== 'full' || store.state.mode !== 'media') return;
    const m = media.find((x) => x.id === mediaReveal.id);
    mediaReveal.id = null;
    if (!m) return;
    if (kind !== m.kind) setKind('all');
    setHideUsed(false);
    setRevealed(true);
  }, []);

  // a clip selected in the timeline scrolls its source into view
  useEffect(() => {
    const key = mediaSel ?? linked;
    if (!key) return;
    listRef.current?.querySelector<HTMLElement>(`[data-src="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [mediaSel, linked, revealed]);

  const order = [...cs.map((c) => `comp:${c.id}`), ...foot.map((m) => m.id)];
  // a selection change that came from elsewhere (a timeline clip) replaces the multi-selection
  useEffect(() => { if (mediaSel) setSelSet((cur) => (cur.has(mediaSel) ? cur : new Set([mediaSel]))); }, [mediaSel]);
  const pick = (src: Src, e?: React.MouseEvent) => {
    const k = srcKey(src);
    if (e && (e.metaKey || e.ctrlKey)) {
      const n = new Set(selSet);
      if (n.has(k)) n.delete(k); else n.add(k);
      anchor.current = k;
      setSelSet(n);
      store.set({ mediaSel: n.has(k) ? k : [...n].pop() ?? null });
    } else if (e?.shiftKey && anchor.current && order.includes(anchor.current)) {
      const a = order.indexOf(anchor.current), b = order.indexOf(k);
      setSelSet(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
      store.set({ mediaSel: k });
    } else {
      anchor.current = k;
      setSelSet(new Set([k]));
      store.set({ mediaSel: k });
    }
  };
  const ctx = (e: React.MouseEvent, src: Src) => {
    e.preventDefault();
    const k = srcKey(src);
    let keys = [...selSet];
    if (!selSet.has(k)) { keys = [k]; anchor.current = k; setSelSet(new Set(keys)); store.set({ mediaSel: k }); }
    setMenu({ x: e.clientX, y: e.clientY, src, keys });
  };

  // drag a rectangle on the empty list area to select what it touches (Ctrl/Cmd/Shift adds to the selection)
  const rubberDown = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || t.closest('[data-src], button, input, .mp-sec, .mp-folders, .mp-scan, .mp-tl')) return;
    const list = listRef.current!;
    const x0 = e.clientX, y0 = e.clientY;
    const add = e.metaKey || e.ctrlKey || e.shiftKey;
    const base = add ? new Set(selSet) : new Set<string>();
    let moved = false;
    const move = (ev: MouseEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      const r = { x: Math.min(x0, ev.clientX), y: Math.min(y0, ev.clientY), w: Math.abs(ev.clientX - x0), h: Math.abs(ev.clientY - y0) };
      setRubber(r);
      const next = new Set(base);
      list.querySelectorAll<HTMLElement>('[data-src]').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.right > r.x && b.left < r.x + r.w && b.bottom > r.y && b.top < r.y + r.h) next.add(el.dataset.src!);
      });
      setSelSet(next);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setRubber(null);
      if (!moved && !add) { setSelSet(new Set()); store.set({ mediaSel: null }); }
      else if (moved) setSelSet((cur) => { const last = [...cur].pop() ?? null; anchor.current = last; store.set({ mediaSel: last }); return cur; });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    e.preventDefault();
  };

  // rewrite the footage id in every clip / board card of the project
  const renameRefs = (from: string, to: string) => store.edit((p) => {
    const visit = (v: any) => {
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === 'object') {
        if (v.kind === 'media' && v.media === from && v.text === from) v.text = to; // (a footage card with no note of its own)
        for (const k of Object.keys(v)) { if (k === 'media' && v[k] === from) v[k] = to; else visit(v[k]); }
      }
    };
    visit(p);
  }, 'media-rename');
  const renameItem = async (id: string) => {
    const m = media.find((x) => x.id === id);
    if (!m) return;
    const file = homeOf(m).split('/').pop()!, base = m.stems ? file : file.replace(/\.[^.]+$/, '');
    const name = prompt(m.stems ? 'Rename stem audio' : 'Rename file', base);
    if (!name || name.trim() === base) return;
    const r = await mediaApi<{ id: string; remap?: Remap }>('rename', { id, name: name.trim() });
    if (!r) return;
    store.followSounds(r.remap ?? []);
    if (r.id !== id) renameRefs(id, r.id);
    await store.save();
    await reloadMedia();
    setSelSet(new Set([r.id]));
    store.set({ mediaSel: r.id });
  };
  const moveTo = async (ids: string[], to: string) => {
    const r = await mediaApi<{ moved: number; clash: string[]; remap?: Remap }>('move', { ids, dir: to });
    if (!r) return;
    store.followSounds(r.remap ?? []); // sound clips name their file by its path
    if (r.clash.length) alert(`Not moved — ${to}/ already has: ${r.clash.join(', ')}`);
    await reloadMedia();
  };
  const newFolder = async (parent: string) => {
    const name = prompt(`New folder in ${parent}/`, '');
    if (!name?.trim()) return;
    if (await mediaApi('mkdir', { path: `${parent}/${name.trim()}` })) { await loadDirs(); setDir(`${parent}/${name.trim()}`); }
  };
  const renameFolder = async (path: string) => {
    const cur = path.split('/').pop()!;
    const name = prompt('Rename folder', cur);
    if (!name?.trim() || name.trim() === cur) return;
    const to = [...path.split('/').slice(0, -1), name.trim()].join('/');
    const r = await mediaApi<{ remap?: Remap }>('rename-folder', { from: path, to });
    if (r) {
      store.followSounds(r.remap ?? []);
      if (dir === path || dir?.startsWith(path + '/')) setDir(to + (dir as string).slice(path.length)); await reloadMedia(); await loadDirs(); }
  };

  const makeStems = async (path: string) => {
    try { await folderToStems(path); } catch (e: any) { alert(e?.message ?? e); return; }
    if (dir === path || dir?.startsWith(path + '/')) setDir(path.slice(0, path.lastIndexOf('/')));
    await loadDirs();
  };
  const deleteFolder = async (path: string) => {
    const inside = media.filter((m) => m.src.startsWith(path + '/'));
    const usedClips = inside.reduce((n, m) => n + (uses.get(m.id) ?? 0), 0);
    if (!confirm(`Permanently delete the folder “${path}” and everything inside it (${inside.length} media file${inside.length === 1 ? '' : 's'})?\n\nThe files are removed from disk — this cannot be undone.${usedClips ? `\n\n${usedClips} clip${usedClips === 1 ? ' is' : 's are'} in the project using ${inside.length === 1 ? 'it' : 'them'}.` : ''}`)) return;
    if (!(await mediaApi('delete-folder', { path }))) return;
    if (dir === path || dir?.startsWith(path + '/')) setDir(null);
    setSelSet(new Set());
    store.set({ mediaSel: null });
    await reloadMedia();
    await loadDirs();
  };

  // permanent: footage files are deleted from disk; compositions (and the clips using them) from the project
  const deleteKeys = async (keys: string[]) => {
    const compIds = keys.filter((k) => k.startsWith('comp:')).map((k) => k.slice(5));
    const ids = keys.filter((k) => !k.startsWith('comp:'));
    if (!keys.length) return;
    const usedClips = ids.reduce((n, id) => n + (uses.get(id) ?? 0), 0) + compIds.reduce((n, id) => n + (uses.get(`comp:${id}`) ?? 0), 0);
    const what = [ids.length ? `${ids.length} footage file${ids.length === 1 ? '' : 's'}` : '', compIds.length ? `${compIds.length} composition${compIds.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    const one = media.find((m) => m.id === ids[0]);
    const first = ids.length === 1 && !compIds.length ? ` (${one ? homeOf(one) + (one.stems ? '/' : '') : ids[0]})` : '';
    const sets = ids.filter((id) => media.find((m) => m.id === id)?.stems).length;
    if (!confirm(`Permanently delete ${what}${first}?${sets ? `\n\n${sets === 1 ? 'A stem audio is' : `${sets} stem audios are`} deleted with all the stems and the DAW session.` : ''}${ids.length ? '\n\nThe files are removed from disk — this cannot be undone.' : ''}${usedClips ? `\n\n${usedClips} clip${usedClips === 1 ? ' is' : 's are'} in the project using ${keys.length === 1 ? 'it' : 'them'}.` : ''}`)) return;
    if (ids.length) {
      const r = await fetch('api/media/delete', { method: 'POST', body: JSON.stringify({ ids }) });
      if (!r.ok) { alert('could not delete the files'); return; }
    }
    compIds.forEach((id) => deleteComp(id));
    setSelSet(new Set());
    store.set({ mediaSel: null });
    await reloadMedia();
  };
  const selItem = mediaSel?.startsWith('comp:') ? undefined : media.find((m) => m.id === mediaSel);
  const selComp = mediaSel?.startsWith('comp:') ? comps?.find((c) => `comp:${c.id}` === mediaSel) : undefined;

  return (
    <div className="media-panel" ref={panelRef} onKeyDown={(e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'Enter' && tlSel && !mediaSel) { e.preventDefault(); importTimeline(tlSel); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selSet.size) { e.preventDefault(); deleteKeys([...selSet]); return; }
      if (e.key.startsWith('Arrow') && !e.metaKey && !e.ctrlKey && !e.altKey && order.length) {
        e.preventDefault();
        hoverEnd();
        const cur = mediaSel && order.includes(mediaSel) ? order.indexOf(mediaSel) : -1;
        const nc = cs.length;
        // columns of the thumbnail grid = how many footage items share the first row
        let cols = 1;
        if (view === 'grid') {
          const els = [...(listRef.current?.querySelectorAll<HTMLElement>('.mp-grid [data-src]') ?? [])];
          cols = Math.max(1, els.filter((el) => el.offsetTop === els[0]?.offsetTop).length);
        }
        let i = cur;
        if (cur < 0) i = 0;
        else if (e.key === 'ArrowLeft') i = Math.max(0, cur - 1);
        else if (e.key === 'ArrowRight') i = Math.min(order.length - 1, cur + 1);
        else if (e.key === 'ArrowUp') i = cur < nc ? Math.max(0, cur - 1) : cur - nc - cols >= 0 ? cur - cols : nc ? nc - 1 : cur;
        else if (e.key === 'ArrowDown') {
          if (cur < nc) i = cur + 1 < order.length ? cur + 1 : cur;
          else if (cur - nc + cols < order.length - nc) i = cur + cols;
          else i = Math.floor((cur - nc) / cols) < Math.floor((order.length - nc - 1) / cols) ? order.length - 1 : cur;
        }
        const k = order[i];
        if (e.shiftKey && anchor.current && order.includes(anchor.current)) {
          const a = order.indexOf(anchor.current);
          setSelSet(new Set(order.slice(Math.min(a, i), Math.max(a, i) + 1)));
        } else { anchor.current = k; setSelSet(new Set([k])); }
        store.set({ mediaSel: k });
        return;
      }
      if (e.key === 'F2' && mediaSel && !mediaSel.startsWith('comp:')) { e.preventDefault(); renameItem(mediaSel); return; }
      if (e.key === 'a' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setSelSet(new Set(order)); return; }
      if (e.key === 'Enter' && mediaSel) { e.preventDefault(); insertSrc(mediaSel.startsWith('comp:') ? { kind: 'comp', id: mediaSel.slice(5) } : { kind: 'media', id: mediaSel }); }
    }} tabIndex={-1}>
      <div className="mp-head">
        <b>Media</b>
        <input className="mp-q" placeholder="filter…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); (e.target as HTMLInputElement).blur(); } }} />
        <span className="mp-modes">
          {([['grid', L.LayoutGrid, 'tiles'], ['list', L.List, 'list'], ['detail', L.Table2, 'details: columns for size, duration, fps…']] as const).map(([v, Ico, tip]) => (
            <button key={v} className={view === v ? 'on' : ''} title={tip} onClick={() => setView(v)}><Ico /></button>
          ))}
        </span>
        {mode === 'full' ? <button className={showPrev ? 'on' : ''} title={showPrev ? 'hide the preview panel (hover popup instead)' : 'show a permanent preview panel on the right'} onClick={() => setShowPrev(!showPrev)}><L.PanelRight /></button> : null}
        <button className={folders ? 'on' : ''} title="media folders: where footage is picked from" onClick={() => setFolders(!folders)}><L.FolderCog /></button>
        <span className="mp-modes">
          {MODES.map(([m, ico, tip]) => <button key={m} className={mode === m ? 'on' : ''} title={tip} onClick={() => setMode(m)}>{(L as any)[ico] ? React.createElement((L as any)[ico]) : null}</button>)}
        </span>
      </div>
      {folders ? <FoldersBox close={() => setFolders(false)} /> : null}
      {scan || (busy && /scann/i.test(busy)) ? <ScanBar scan={scan} /> : null}
      <div className="mp-body">
      {mode === 'full' ? <><FolderTree width={treeW} items={onDisk} dirs={dirs} dir={dir} recursive={recursive} setRecursive={setRecursive} setDir={setDir} onNew={newFolder} onRename={renameFolder} onDelete={deleteFolder} onDrop={moveTo} onStems={makeStems} /><Splitter dir="x" size={treeW} min={120} max={() => Math.max(160, window.innerWidth * 0.5)} sign={1} onSize={setTreeW} /></> : null}
      <div className="mp-list" ref={listRef} onMouseDown={rubberDown}>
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
            <div key={c.id} data-src={k} className={`mp-comp ${selSet.has(k) ? 'sel' : ''} ${linked === k ? 'linked' : ''} ${openId === c.id ? 'open' : ''} ${ok ? '' : 'nope'}`}
              draggable={ok && renaming !== c.id} onDragStart={(e) => startDrag(e, src, c.name)} onDragEnd={endDrag}
              onClick={(e) => pick(src, e)} onDoubleClick={() => openComp(c.id)} onContextMenu={(e) => ctx(e, src)}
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
        {tls.length ? <div className="mp-sec" title="timelines from an editing app (DaVinci Resolve, Final Cut) in the project folder: import one to edit it here"><span>FCPXML files <span className="dim">{tls.length}</span></span></div> : null}
        {tls.map((t) => (
          <div key={t.path} className={`mp-comp mp-tl ${tlSel === t.path ? 'sel' : ''}`}
            onClick={() => { setSelSet(new Set()); store.set({ mediaSel: null }); setTlSel(t.path); }}
            onDoubleClick={() => importTimeline(t.path)}
            onContextMenu={(e) => { e.preventDefault(); setSelSet(new Set()); store.set({ mediaSel: null }); setTlSel(t.path); setTlMenu({ x: e.clientX, y: e.clientY, file: t }); }}
            title={`${t.path}\ntimeline exported from / for DaVinci Resolve / Final Cut (FCPXML) · dbl-click = import as a new composition`}>
            <span className="mp-ico"><L.Clapperboard /></span>
            <span className="mp-name">{t.name}</span>
            <span className="dim">{t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : ''}</span>
          </div>
        ))}
        <div className="mp-sec">
          <span>Footage <span className="dim">{foot.length}{foot.length !== onDisk.length ? ` / ${onDisk.length}` : ''}</span></span>
          <span className="mp-kinds">
            {(['all', 'video', 'image', 'audio'] as Kind[]).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); lsSet('mv.media.kind', k); }}>{k}</button>)}
          </span>
          <button className={hideUsed ? 'on' : ''} onClick={() => { setHideUsed(!hideUsed); lsSet('mv.media.hideUsed', hideUsed ? '0' : '1'); }} title={`${hideUsed ? 'show' : 'hide'} footage already used in the project (${usedCount} used)`}>{hideUsed ? `unused only` : 'hide used'}</button>
          <button className={scan ? 'spinning' : ''} disabled={!!busy} onClick={() => scanFootage()} title="rescan the media folders (probe + thumbnails + proxies)"><L.RefreshCw /></button>
        </div>
        {!foot.length && hideUsed && onDisk.length ? <div className="hint pad">All {onDisk.length} clips are used — <button onClick={() => { setHideUsed(false); lsSet('mv.media.hideUsed', '0'); }}>show used</button></div> : null}
        {!onDisk.length && !needle ? <div className="hint pad">No footage yet. Put videos, pictures or sounds in <code>media/</code> inside the project folder (or add folders with the folder button), then rescan.</div> : null}
        <div ref={rowsRef} className={view === 'grid' ? 'mp-grid' : `mp-rows ${view === 'detail' ? 'mp-detail' : ''}`} style={view === 'detail' ? colVars(cols) as React.CSSProperties : undefined}>
          {view === 'detail' ? (
            <div className="mp-dhead">
              <span />
              {COLS.map(({ key: k, label }, i) => (
                <div key={k} className="mp-dh">
                  <button className={sort.key === k ? 'on' : ''} onClick={() => sortBy(k)}>{label}{sort.key === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button>
                  <i className="mp-colgrip" title="drag to resize the column · double-click to reset it" onMouseDown={(e) => colDown(e, i)}
                    onDoubleClick={() => { const { [k]: _, ...rest } = cols; setCols(rest); }} />
                </div>
              ))}
            </div>
          ) : null}
          {foot.map((m) => <FootItem key={m.id} m={m} view={view} sel={selSet.has(m.id)} linked={linked === m.id} uses={uses.get(m.id) ?? 0} origin={origins.get(m.id)} bar={m.kind === 'video' ? useBars.get(m.id) : undefined} onCtx={ctx} onPick={pick} onDragIds={(id) => { dragIds = selSet.has(id) ? [...selSet].filter((k) => !k.startsWith('comp:')) : [id]; }} />)}
        </div>
      </div>
      {prevOn ? <><Splitter dir="x" size={prevW} min={220} max={() => Math.max(260, window.innerWidth * 0.7)} sign={-1} onSize={setPrevW} /><PreviewPane width={prevW} m={selItem} comp={selComp} count={selSet.size} /></> : null}
      </div>
      <div className="mp-info">
        {selItem ? <>
          <b>{selItem.id}</b>
          <span className="mp-path" title="path relative to the project folder — click to copy" onClick={() => navigator.clipboard?.writeText(homeOf(selItem)).catch(() => null)}>{homeOf(selItem)}{selItem.stems ? '/' : ''}</span>
          <span className="dim">{selItem.kind}{selItem.kind === 'audio' ? ` · ${selItem.duration.toFixed(2)}s` : ` · ${selItem.width}×${selItem.height}`}{selItem.kind === 'video' ? ` · ${selItem.duration.toFixed(2)}s · ${selItem.fps}fps` : ''} · used {uses.get(selItem.id) ?? 0}×{selItem.outside ? ' · outside the media folders (kept: it is used)' : ''}</span>
        </>
          : selComp ? <><b><L.SquareStack /> {selComp.name}</b><span className="dim">{fmtLen(selComp.duration)} · {selComp.tracks.length} tracks · {selComp.layers.length} clips · used {compUses(project, selComp.id).length}×</span></>
            : <span className="dim">drag onto a track · between tracks = new track · Alt+drop on a clip = replace its source · files from outside: drop on the timeline, or Ctrl+V = clip at the playhead</span>}
      </div>
      {menu ? <MediaMenu {...menu} close={() => setMenu(null)} rename={(id) => setRenaming(id)} split={setTiles} del={deleteKeys} renameFile={renameItem} /> : null}
      {tlMenu ? <TimelineMenu {...tlMenu} close={() => setTlMenu(null)} /> : null}
      {rubber ? <div className="mp-rubber" style={{ left: rubber.x, top: rubber.y, width: rubber.w, height: rubber.h }} /> : null}
      {tiles ? <TileSplit m={tiles} onClose={() => setTiles(null)} /> : null}
      <MediaPeek />
    </div>
  );
};

/** full view: a sidebar of the media folders to filter down to — also a drop target for moving footage, with new / rename */
const FolderTree: React.FC<{
  width: number; items: MediaItem[]; dirs: string[]; dir: string | null; setDir: (d: string | null) => void; recursive: boolean; setRecursive: (v: boolean) => void;
  onNew: (parent: string) => void; onRename: (path: string) => void; onDelete: (path: string) => void; onDrop: (ids: string[], to: string) => void; onStems: (path: string) => void;
}> = ({ width, items, dirs, dir, setDir, recursive, setRecursive, onNew, onRename, onDelete, onDrop, onStems }) => {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menuRef, () => setMenu(null));
  const { counts, direct, kids, tops } = useMemo(() => {
    const counts = new Map<string, number>(), direct = new Map<string, number>(), kids = new Map<string, Set<string>>();
    const addPath = (parts: string[], count: boolean) => {
      let path = '';
      for (const p of parts) {
        const next = path ? `${path}/${p}` : p;
        if (count) counts.set(next, (counts.get(next) ?? 0) + 1);
        (kids.get(path) ?? kids.set(path, new Set()).get(path)!).add(next);
        path = next;
      }
    };
    for (const m of items) { const parts = homeOf(m).split('/'); parts.pop(); addPath(parts, true); const d = parts.join('/'); direct.set(d, (direct.get(d) ?? 0) + 1); }
    for (const d of dirs) addPath(d.split('/'), false);
    return { counts, direct, kids, tops: [...(kids.get('') ?? [])].sort() };
  }, [items, dirs]);
  const toggleOpen = (path: string) => setOpen((o) => { const n = new Set(o); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const canDrop = (path: string) => !!dragIds?.length && !!path;
  const row = (path: string, depth: number): React.ReactNode => {
    const ch = [...(kids.get(path) ?? [])].sort();
    const isOpen = open.has(path);
    return (
      <React.Fragment key={path}>
        <div className={`mp-dir ${dir === path ? 'sel' : ''} ${over === path ? 'over' : ''}`} style={{ paddingLeft: 6 + depth * 12 }} title={path}
          onClick={() => setDir(path)}
          onDoubleClick={() => { if (ch.length) toggleOpen(path); }}
          onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, path }); }}
          onDragOver={(e) => { if (canDrop(path)) { e.preventDefault(); setOver(path); } }}
          onDragLeave={() => setOver((o) => (o === path ? null : o))}
          onDrop={(e) => { e.preventDefault(); setOver(null); const ids = dragIds; dragIds = null; if (ids?.length) { onDrop(ids, path); setOpen((o) => new Set(o).add(path)); } }}>
          <span className="mp-twist" onClick={(e) => { e.stopPropagation(); if (ch.length) toggleOpen(path); }} onDoubleClick={(e) => e.stopPropagation()}>
            {ch.length ? (isOpen ? <L.ChevronDown /> : <L.ChevronRight />) : null}
          </span>
          <L.Folder /> <span className="mp-name">{path.split('/').pop()}</span><span className="dim">{(recursive ? counts : direct).get(path) ?? 0}</span>
        </div>
        {isOpen ? ch.map((c) => row(c, depth + 1)) : null}
      </React.Fragment>
    );
  };
  const target = dir || tops[0] || 'media';
  return (
    <div className="mp-tree" style={{ width }}>
      <div className="mp-tree-head">
        <span className="dim">Folders</span>
        <span className="grow" />
        <button className={recursive ? 'on' : ''} title={recursive ? 'showing footage of the subfolders too — click for only the selected folder' : 'showing only the selected folder — click to include subfolders'} onClick={() => setRecursive(!recursive)}><L.ListTree /></button>
        <button title={`new folder in ${target}/`} onClick={() => onNew(target)}><L.FolderPlus /></button>
      </div>
      <div className={`mp-dir ${dir === null ? 'sel' : ''}`} onClick={() => setDir(null)}><L.Layers /> <span className="mp-name">All media</span><span className="dim">{items.length}</span></div>
      {tops.map((t) => row(t, 0))}
      {menu ? (
        <div className="popover ctxmenu" ref={menuRef} style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.min(menu.y, window.innerHeight - 120), bottom: 'auto' }} onContextMenu={(e) => e.preventDefault()}>
          <div className="cat"><L.Folder /> {menu.path}</div>
          <button onClick={() => { const p = menu.path; setMenu(null); onNew(p); }}><L.FolderPlus /> New folder inside…</button>
          {kids.get('') && tops.includes(menu.path) ? null : <button onClick={() => { const p = menu.path; setMenu(null); onRename(p); }}><L.Pencil /> Rename…</button>}
          {!tops.includes(menu.path) && items.some((m) => m.kind === 'audio' && !m.stems && folderOf(m) === menu.path) ? <button onClick={() => { const p = menu.path; setMenu(null); onStems(p); }} title="its sound files become the stems of one audio: one item here, one clip on the timeline, tracks in the DAW"><L.Layers /> Make it one stem audio</button> : null}
          {tops.includes(menu.path) ? null : <button className="danger" onClick={() => { const p = menu.path; setMenu(null); onDelete(p); }}><L.Trash2 /> Delete folder…</button>}
        </div>
      ) : null}
    </div>
  );
};

/** the permanent preview panel: the selected footage, playable */
const PreviewPane: React.FC<{ width: number; m?: MediaItem; comp?: Comp; count: number }> = ({ width, m, comp, count }) => (
  <div className="mp-preview" style={{ width }}>
    {m ? (
      <>
        <div className="mp-pv-media">
          {m.kind === 'video'
            ? <video key={m.id} src={enc(m.proxy ?? m.src)} poster={m.thumb ? enc(m.thumb) : undefined} controls muted loop playsInline />
            : m.kind === 'audio'
              ? <div className="mp-pv-sound">{m.thumb ? <img key={m.id} src={enc(m.thumb)} /> : null}<PlayBtn m={m} big /></div>
              : <img key={m.id} src={enc(m.src)} />}
        </div>
        <div className="mp-pv-meta">
          <b>{m.id}</b>
          <span className="dim">{m.src}</span>
          <span>{m.kind === 'audio' ? `sound · ${m.duration.toFixed(2)}s` : <>{m.width}×{m.height}{m.kind === 'video' ? ` · ${m.duration.toFixed(2)}s · ${m.fps}fps` : ' · image'}</>}</span>
          {count > 1 ? <span className="dim">{count} selected</span> : null}
        </div>
      </>
    ) : comp ? (
      <div className="mp-pv-meta"><b><L.SquareStack /> {comp.name}</b><span className="dim">{fmtLen(comp.duration)} · {comp.tracks.length} tracks · {comp.layers.length} clips</span></div>
    ) : <div className="mp-pv-empty dim">select an item to preview it</div>}
  </div>
);

// ---- playing a sound: one at a time, from the play button on its icon; selecting anything else stops it ----

let sound: HTMLAudioElement | null = null;
let soundId: string | null = null;
let soundOn = false;
const soundListeners = new Set<() => void>();
const soundEmit = () => soundListeners.forEach((l) => l());
const subscribeSound = (l: () => void) => { soundListeners.add(l); return () => void soundListeners.delete(l); };
const getSoundOn = () => (soundOn ? soundId : null);
function stopSound() {
  if (!sound && !soundId) return;
  sound?.pause();
  sound = null; soundId = null; soundOn = false;
  soundEmit();
}
function toggleSound(m: MediaItem) {
  if (sound && soundId === m.id) { if (sound.paused) void sound.play().catch(stopSound); else sound.pause(); return; }
  stopSound();
  const a = new Audio(enc(m.src));
  sound = a; soundId = m.id;
  a.onplay = () => { soundOn = true; soundEmit(); };
  a.onpause = () => { soundOn = false; soundEmit(); };
  a.onended = () => { a.currentTime = 0; soundOn = false; soundEmit(); };
  a.onerror = stopSound;
  void a.play().catch(stopSound);
}

/** play / pause on a sound's icon (a play icon that turns into pause while it sounds) */
const PlayBtn: React.FC<{ m: MediaItem; big?: boolean; onSelect?: () => void }> = ({ m, big, onSelect }) => {
  const on = useSyncExternalStore(subscribeSound, getSoundOn) === m.id;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <button className={`mp-play ${big ? 'big' : ''} ${on ? 'on' : ''}`} draggable={false} title={on ? 'pause' : 'play'} onMouseDown={stop} onDoubleClick={stop} onMouseMove={stop}
      onClick={(e) => { e.stopPropagation(); onSelect?.(); toggleSound(m); }}>
      {on ? <L.Pause /> : <L.Play />}
    </button>
  );
};

// ---- hover preview: a big popup next to the hovered footage; moving across the thumb scrubs, holding still plays ----

/** `held`: Space plays it, so the pointer neither scrubs nor closes it */
interface Peek { m: MediaItem; rect: DOMRect; frac: number; shown: boolean; held?: boolean }
let peek: Peek | null = null;
let peekTimer: ReturnType<typeof setTimeout> | null = null;
const peekListeners = new Set<() => void>();
const setPeek = (p: Peek | null) => { peek = p; peekListeners.forEach((l) => l()); };
const subscribePeek = (l: () => void) => { peekListeners.add(l); return () => void peekListeners.delete(l); };
const getPeek = () => peek;

let peekOn = true; // off while the preview panel is showing
function hoverMove(e: React.MouseEvent<HTMLElement>, m: MediaItem) {
  if (!peekOn || m.kind === 'audio') return; // a sound has nothing to scrub: the preview panel plays it
  if (!getSetting('ui.mediaHover')) return; // Settings → General → Interface
  if (peek?.held && (peek.m.id === m.id || !peekVideo?.paused)) return;
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  el.style.setProperty('--scrub', String(frac));
  if (peek?.m.id === m.id) { setPeek({ ...peek, rect, frac }); return; }
  // a new item: show it after a short hover (not while sweeping across the grid)
  if (peekTimer) clearTimeout(peekTimer);
  setPeek({ m, rect, frac, shown: false });
  peekTimer = setTimeout(() => { if (peek?.m.id === m.id) setPeek({ ...peek, shown: true }); }, getSetting('ui.mediaHoverDelay'));
}
function hoverEnd() {
  if (peekTimer) clearTimeout(peekTimer);
  if (peek) setPeek(null);
}
const hoverLeave = () => { if (!peek?.held) hoverEnd(); };

const toggleVideo = (v: HTMLVideoElement) => { if (v.paused) v.play().catch(() => null); else v.pause(); };
let peekVideo: HTMLVideoElement | null = null; // the popup's, while it shows one
/** Space on a video: play / pause it in the popup, opening it beside its item when it is not there */
function playPeek(m: MediaItem, el: HTMLElement) {
  if (peekTimer) clearTimeout(peekTimer);
  if (peek?.shown && peek.m.id === m.id && peekVideo) { setPeek({ ...peek, held: true }); toggleVideo(peekVideo); return; }
  setPeek({ m, rect: el.getBoundingClientRect(), frac: 0, shown: true, held: true });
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
    if (p.held) { v.play().catch(() => null); return; }
    playTimer.current = setTimeout(() => { if (!peek?.held) vref.current?.play().catch(() => null); }, 450);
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
        {video ? <video key={m.id} ref={(v) => { vref.current = v; peekVideo = v; }} src={src} muted loop playsInline preload="auto" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />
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

/** a date as short as it can be read: today by its time, this year without the year */
const modified = (t: number) => {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
};

/** on generated footage: to the card on the Plan board its prompt is on */
const OriginBtn: React.FC<{ o: Origin }> = ({ o }) => (
  <button className="mp-origin" title={`generated with ${o.model}${o.prompt ? `: “${o.prompt.slice(0, 120)}${o.prompt.length > 120 ? '…' : ''}”` : ''} — click to go to the card it was generated from`} draggable={false}
    onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); hoverEnd(); originToGenerator(o); }}><L.Sparkles /></button>
);

const FootItem: React.FC<{ m: MediaItem; view: View; sel: boolean; linked: boolean; uses: number; origin?: Origin; bar?: { bg: string; tip: string }; onCtx: (e: React.MouseEvent, s: Src) => void; onPick: (s: Src, e?: React.MouseEvent) => void; onDragIds: (id: string) => void }> = ({ m, view, sel, linked, uses, origin, bar, onCtx, onPick, onDragIds }) => {
  const src: Src = { kind: 'media', id: m.id };
  const common = {
    'data-src': m.id,
    draggable: true,
    onDragStart: (e: React.DragEvent) => { hoverEnd(); onDragIds(m.id); startDrag(e, src, m.id); if ((dragIds?.length ?? 0) > 1) multiDragImage(e, dragIds!.length); },
    onDragEnd: endDrag,
    onClick: (e: React.MouseEvent) => onPick(src, e),
    // → place it on the timeline (Esc cancels) · a stem audio opens in the DAW
    onDoubleClick: () => {
      hoverEnd();
      const doc = m.stems ? stemDocs(store.state.project).find((d) => d.dir === m.stems) : undefined;
      if (doc) openStems(doc.id);
      else store.set({ placing: src, mode: 'edit' });
    },
    onContextMenu: (e: React.MouseEvent) => { hoverEnd(); onCtx(e, src); },
    onMouseMove: (e: React.MouseEvent<HTMLDivElement>) => hoverMove(e, m),
    onMouseLeave: hoverLeave,
    onMouseDown: hoverEnd,
    title: undefined,
  };
  // which parts of the file the project shows: blue once, hotter the more often; dark = never (core/footageUse.ts)
  const useBar = m.kind === 'video' ? <span className="mp-use" title={bar?.tip ?? 'footage use: working it out…'}><i style={bar ? { background: bar.bg } : undefined} /></span> : <span className="dim mp-c">—</span>;
  const thumb = <>{m.thumb ? <img src={enc(m.thumb)} draggable={false} /> : <div className="noimg" />}{m.kind === 'audio' ? <PlayBtn m={m} onSelect={() => onPick(src)} /> : null}</>;
  const stems = m.stems ? <span className="mp-stems" title={`a stem audio (${m.stems}/): one sound here and on the timeline, its stems open in the DAW from the right-click menu`}><L.Layers /></span> : null;
  const made = origin ? <OriginBtn o={origin} /> : null;
  if (view === 'detail') {
    const dir = folderOf(m);
    return (
      <div {...common} className={`mp-row mp-drow ${sel ? 'sel' : ''} ${linked ? 'linked' : ''}`}>
        <span className="mp-mini">{thumb}{m.kind === 'video' ? <i className="mp-scrubline" /> : null}</span>
        <span className="mp-name" title={homeOf(m)}>{stems}{made}{m.id}{m.outside ? <> <L.TriangleAlert /></> : null}</span>
        <span className="dim mp-c" title={dir}>{dir || '—'}</span>
        <span className="dim mp-c">{m.stems ? 'stems' : m.kind}</span>
        <span className="dim mp-c">{m.kind === 'audio' ? '—' : `${m.width}×${m.height}`}</span>
        <span className="dim mp-c">{m.kind === 'image' ? '—' : `${m.duration.toFixed(2)}s`}</span>
        <span className="dim mp-c">{m.kind === 'video' ? m.fps : '—'}</span>
        <span className="dim mp-c" title={m.mtime ? `last modified ${new Date(m.mtime).toLocaleString()}` : undefined}>{m.mtime ? modified(m.mtime) : '—'}</span>
        {useBar}
        <span className="dim mp-c">{uses ? `${uses}×` : '—'}</span>
      </div>
    );
  }
  if (view === 'list') {
    return (
      <div {...common} className={`mp-row ${sel ? 'sel' : ''} ${linked ? 'linked' : ''}`}>
        <span className="mp-mini">{thumb}{m.kind === 'video' ? <i className="mp-scrubline" /> : null}</span>
        <span className="mp-name">{stems}{m.id}</span>
        {made}
        {m.kind === 'video' ? useBar : null}
        <span className="dim">{m.kind === 'image' ? 'img' : `${m.duration.toFixed(1)}s`}</span>
          {m.outside ? <span className="mp-out" title="outside the media folders — kept because the project uses it"><L.TriangleAlert /></span> : null}
        {uses ? <b className="used">{uses}</b> : null}
      </div>
    );
  }
  return (
    <div {...common} className={`thumb mp-thumb ${sel ? 'sel' : ''} ${linked ? 'linked' : ''}`}>
      {thumb}
      {m.kind === 'video' ? <i className="mp-scrubline" /> : null}
      <span>{stems}{m.outside ? <><L.TriangleAlert /> </> : null}{m.kind === 'image' ? 'image' : `${m.duration.toFixed(1)}s`}</span>
      {uses ? <b className="used">{uses}</b> : null}
      {made}
    </div>
  );
};

/** right-click on a media item */
const MediaMenu: React.FC<{ x: number; y: number; src: Src; keys: string[]; close: () => void; rename: (id: string) => void; split: (m: MediaItem) => void; del: (keys: string[]) => void; renameFile: (id: string) => void }> = ({ x, y, src, keys, close, rename, split, del, renameFile }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close);
  const s = store.state;
  const clip = findClip(s.sel.layerId);
  const ok = canPlace(src);
  const comp: Comp | undefined = src.kind === 'comp' ? s.project.comps?.find((c) => c.id === src.id) : undefined;
  const m = src.kind === 'media' ? s.media.find((x) => x.id === src.id) : undefined;
  const doc = m?.stems ? stemDocs(s.project).find((d) => d.dir === m.stems) : undefined;
  const origin = m && originOf(s.project, m);
  const n = src.kind === 'comp' ? compUses(s.project, src.id).length : 0;
  const act = (fn: () => void) => () => { fn(); close(); };
  const pos = { left: Math.min(x, window.innerWidth - 260), top: Math.max(8, Math.min(y, window.innerHeight - 280)), bottom: 'auto' as const };
  if (keys.length > 1) {
    return (
      <div className="popover ctxmenu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
        <div className="cat">{keys.length} selected</div>
        <button className="danger" onClick={act(() => del(keys))}><L.Trash2 /> Delete {keys.length} items… <i>Del</i></button>
      </div>
    );
  }
  return (
    <div className="popover ctxmenu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat">{comp ? <><L.SquareStack /> {comp.name}</> : src.id}</div>
      <button disabled={!ok} onClick={act(() => insertSrc(src))}><L.Plus /> Add at the playhead <i>{fmtTime(store.time)}</i></button>
      {clip && clip.kind !== 'gen' ? <button disabled={!ok} onClick={act(() => replaceSource(clip.id, src))}><L.Replace /> Replace source of “{clip.name}” <i>Alt+drop</i></button> : null}
      {comp ? (
        <>
          <button onClick={act(() => openComp(comp.id))}><L.SquareStack /> Open <i>dbl-click</i></button>
          <button onClick={act(() => rename(comp.id))}>Rename</button>
          <button onClick={act(() => duplicateComp(comp.id))}>Duplicate</button>
          <button onClick={act(() => exportTimeline(comp.id))} title="write it as FCPXML to timelines/ — import it in DaVinci Resolve (File ▸ Import ▸ Timeline) or Final Cut"><L.Upload /> Export for DaVinci Resolve</button>
          <button className="danger" onClick={act(() => { if (!n || confirm(`Delete composition “${comp.name}” and the ${n} clip(s) that use it?`)) deleteComp(comp.id); })}>Delete{n ? ` (+ ${n} clip${n === 1 ? '' : 's'})` : ''}</button>
        </>
      ) : null}
      {doc ? <button onClick={act(() => openStems(doc.id))} title="its tracks, blocks, mixer and effects; every clip of it plays the new mix a moment after you leave the DAW"><L.AudioWaveform /> Open the stems in the DAW</button> : null}
      {origin ? <>
        <button onClick={act(() => originToGenerator(origin))} title="the card on the Plan board its prompt is on"><L.Sparkles /> Go to the card it was generated from</button>
        <button onClick={act(() => originToCard(origin))} title="the card on the Plan board that shows it"><L.StickyNote /> Go to the generated card</button>
      </> : null}
      {m?.kind === 'image' ? <button onClick={act(() => split(m))} title="cut a sheet / grid of pictures into new pictures (cols × rows), next to it"><L.Grid3x3 /> Split into tiles…</button> : null}
      {m ? <button onClick={act(() => renameFile(m.id))}><L.Pencil /> Rename… {store.state.mode === 'media' ? <i>F2</i> : null}</button> : null}
      {m ? <button className="danger" onClick={act(() => del([m.id]))}><L.Trash2 /> {m.stems ? 'Delete it and its stems…' : 'Delete file…'} <i>Del</i></button> : null}
      {m ? <button onClick={act(() => store.set({ footMenu: { x, y, media: m.id } }))}><L.Lightbulb /> Plan board…</button> : null}
    </div>
  );
};

/** right-click on a timeline file */
const TimelineMenu: React.FC<{ x: number; y: number; file: TimelineFile; close: () => void }> = ({ x, y, file, close }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close);
  return (
    <div className="popover ctxmenu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 260), top: Math.max(8, Math.min(y, window.innerHeight - 120)), bottom: 'auto' }} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat"><L.Clapperboard /> {file.name}</div>
      <button onClick={() => { close(); importTimeline(file.path); }}><L.Import /> Import as composition <i>dbl-click</i></button>
      <button onClick={() => { close(); navigator.clipboard?.writeText(file.path).catch(() => null); }}><L.Copy /> Copy path</button>
    </div>
  );
};

interface FolderInfo { folders: string[]; configured: boolean; stock: string; defaults: string[]; exists: Record<string, boolean>; dirs: { dir: string; files: number }[] }

/** Media folders: where footage is picked from (saved in the project; changing them rescans). Also on Settings → Project → Storage (no `close`). */
export const FoldersBox: React.FC<{ close?: () => void }> = ({ close }) => {
  const [info, setInfo] = useState<FolderInfo | null>(null);
  const [add, setAdd] = useState('');
  const [err, setErr] = useState('');
  const busy = useStore((s) => s.busy);
  const load = () => fetch('api/media/folders').then((r) => r.json()).then(setInfo).catch(() => setErr('could not read the folders'));
  useEffect(() => { load(); }, []);
  const apply = async (list: string[]) => {
    setErr('');
    store.edit((p) => { p.mediaFolders = [...new Set(list.map((x) => x.trim().replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '')).filter(Boolean))]; }, { label: 'Media folders' });
    await store.save(); // the scan reads the folders from the project file
    try { await scanFootage(); } catch (e: any) { setErr(String(e?.message ?? e)); }
    await reloadMedia();
    load();
  };
  if (!info) return <div className="mp-folders"><span className="dim">{err || '…'}</span></div>;
  const addOne = (f: string) => { if (f && !info.folders.includes(f)) apply([...info.folders, f]); setAdd(''); };
  return (
    <div className="mp-folders">
      <div className="mp-fh"><b>Media folders</b><span className="dim">{info.configured ? 'saved in the project' : 'not set yet — using what earlier scans found'}</span>{close ? <button onClick={close}><L.X /></button> : null}</div>
      {info.folders.map((f) => (
        <div key={f} className="mp-frow">
          <code>{f}/</code>
          {info.exists[f] === false ? <span className="warn">missing</span> : null}
          <span className="grow" />
          <button disabled={!!busy} title="stop picking footage from here (clips already using it keep their footage)" onClick={() => apply(info.folders.filter((x) => x !== f))}><L.X /></button>
        </div>
      ))}
      {info.stock ? <div className="mp-frow dim"><code>{info.stock}/</code><span>stock downloads of an earlier version · still included</span></div> : null}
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

/** progress of a running media scan (refresh, folder change) */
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
