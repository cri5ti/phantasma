// The Plan canvas: a free board of cards (notes, shots, characters, locations, styles, images, stock clips, footage).
//   drag on empty space = box-select · wheel / middle-drag / space+drag = pan · ctrl+wheel = zoom
//   click / shift+click = select / toggle · drag a selected card = move the whole selection (snaps to the grid; Alt = free)
//   right-click = everything else (group, combine, link, tag, send to a board, AI …) · Del = delete · Ctrl+A = select all
//   arrows = go to the next card · shift+arrows = move · alt+arrows = resize · Esc = clear · Enter = edit · Ctrl+C / X / V / D = copy, cut, paste, duplicate (right of it; Shift = as reference) · Ctrl+G / Ctrl+Shift+G = group / ungroup
//   paste an image (or drop files) = image cards, or more images in the selected card · #tag in text = tag
//   drag cards onto a board in the side panel to move them there (Alt = copy) · groups lay their cards out vertically, horizontally or wrapped
// One component serves every board (`boardId`); `embedded` is the lyrics drawer, which shows the default board.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { uid } from '../../core/project';
import { cardLabel, edges, GEN_TYPES } from '../../core/lyricBoard';
import {
  bbox, boardCards, cardImages, boardsOf, cardsAsText, cardTags, CLIP_MIME, estH, GRID, GROUP_LAYOUTS, GROUP_W, IMAGE_EXT, imageUrl, isVideoSrc, inlineTags, layoutGroups, MAIN, packCards, parentMap, parsePack, plainText, reading, refCards, refNumbers, refTarget, snapTo, unpackCards, wOf, withImages,
} from '../../core/plan';
import { mediaRef } from '../../core/storyboard';
import type { BoardItem, BoardKind, StockRef } from '../../core/types';
import { VResize } from '../Resizer';
import { aiCards, card, searchAny, task } from '../storyActions';
import { useStockProvider } from '../stock';
import { useZoomTarget } from '../viewZoom';
import { useLLM } from '../usePersist';
import { store, useStore } from '../store';
import { boardView, saveViewSoon } from '../viewState';
import { attachCard, markCardVersion } from '../lyrics/actions';
import { lx } from '../lyrics/state';
import { AI_PRESETS, AskPanel, CleanupMenu, isTextCard, type AiPreset } from './Bars';
import { CardView, GroupView, RefDot, showImage } from './Card';
import { ContextMenu, type MenuItem } from './Menu';
import { openAI } from './AIPanel';
import { Lightbox } from './Lightbox';
import { pin } from './ai';
import { editBoard, grabFrame, imageCards, isImageFile, sendCards, uploadImage } from './actions';
import { pl, usePlan } from './state';
import './plan.css';

// stable fallback: a fresh [] per selector call makes useSyncExternalStore loop forever
const NO_ITEMS: BoardItem[] = [];
const useSyncLx = <T,>(f: (s: ReturnType<typeof lx.get>) => T): T => useSyncExternalStore(lx.subscribe, () => f(lx.get()));

const GAP = GRID;
type Rect = { x: number; y: number; w: number; h: number };
const GEN_KEY = 'mv.board.gen';
const ls = {
  get: (k: string, d: boolean) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1'; } catch { return d; } },
  set: (k: string, v: boolean) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } },
};
const viewKey = (id: string) => `mv.plan.view.${id}`;
const loadView = (id: string) => { try { const v = JSON.parse(localStorage.getItem(viewKey(id)) ?? ''); if (v && Number.isFinite(v.z)) return v as { x: number; y: number; z: number }; } catch { /* ignore */ } return { x: 0, y: 0, z: 1 }; };

/** where among a group's cards (in DOM order) a card dropped at this point goes */
function insertIndex(groupEl: Element, x: number, y: number, skip: Set<string>): number {
  const kids = [...groupEl.querySelectorAll<HTMLElement>('.bg-body > .bcard')].filter((k) => !skip.has(k.dataset.id!));
  if (groupEl.classList.contains('l-wrap')) { // mosaic: DOM order isn't reading order — go before the card under the pointer, else next to the nearest one
    let best = kids.length, d = Infinity;
    for (let i = 0; i < kids.length; i++) {
      const r = kids[i].getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i;
      const dd = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (dd < d) { d = dd; best = (y < r.top + r.height / 2 || (y <= r.bottom && x < r.left + r.width / 2)) ? i : i + 1; }
    }
    return best;
  }
  for (let i = 0; i < kids.length; i++) {
    const r = kids[i].getBoundingClientRect();
    if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) return i;
  }
  return kids.length;
}

interface Props {
  boardId: string;
  embedded?: boolean;
  /** render the toolbar into this element (the Plan stage's header) instead of above the canvas */
  slot?: HTMLElement | null;
  /** extra buttons at the end of the toolbar */
  trail?: React.ReactNode;
}

export const PlanCanvas: React.FC<Props> = ({ boardId, embedded, slot, trail }) => {
  const board = useStore((s) => boardCards(s.project, boardId) ?? NO_ITEMS);
  const plan = useStore((s) => s.project.plan);
  const project = useStore((s) => s.project);
  const boardList = useMemo(() => boardsOf({ plan }).map((b) => ({ id: b.id, name: b.name })), [plan]);
  const lyrics = useStore((s) => s.project.storyboard?.brief.lyrics ?? '');
  const media = useStore((s) => s.media);
  const busy = useStore((s) => s.busy);
  const inLyrics = useStore((s) => s.mode === 'lyrics');
  const [provider] = useStockProvider();
  const [llm] = useLLM();
  const selIds = usePlan((s) => s.sel);
  const fTags = usePlan((s) => s.tags);
  const fAny = usePlan((s) => s.any);
  const fText = usePlan((s) => s.text);
  const focus = usePlan((s) => s.focus);
  const [view, setView] = useState(() => (boardId === MAIN ? boardView.current : loadView(boardId)));
  useEffect(() => {
    if (boardId === MAIN) { boardView.current = view; saveViewSoon(); }
    else try { localStorage.setItem(viewKey(boardId), JSON.stringify(view)); } catch { /* ignore */ }
  }, [view]);
  const [editing, setEditing] = useState<string | null>(null);
  const [showMedia, setShowMedia] = useState(false);
  const [menu, setMenu] = useState<null | 'clean'>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; bg: boolean; at: { x: number; y: number }; img?: { id: string; src: string; el?: HTMLVideoElement } } | null>(null);
  const [ask, setAsk] = useState(false);
  /** the little question after pasting cards: as a copy, a reference or a link */
  const [pp, setPp] = useState<null | { pack: ReturnType<typeof parsePack> & object; at: { x: number; y: number }; sx: number; sy: number; canRef: boolean; canLink: boolean }>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [snapOn, setSnapOn] = useState(() => ls.get('mv.board.snap', true));
  const [gen, setGen] = useState(false);
  const [genTypes, setGenTypes] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(GEN_KEY) ?? '') as string[]; } catch { return ['visual']; } });
  const [genCount, setGenCount] = useState(4);
  const [genText, setGenText] = useState('');
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [rects, setRects] = useState<Map<string, Rect>>(new Map());
  const [over, setOver] = useState(false);
  const selBlock = useSyncLx((x) => x.selBlock);
  const curVersion = useStore((s) => s.project.sheet?.version?.id ?? null);
  const wrap = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const spaceDown = useRef(false);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const pasteN = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;

  const edit = (fn: (d: { board: BoardItem[] }) => void, merge?: string) => editBoard(boardId, fn as never, merge);
  const editItem = (id: string, fn: (b: BoardItem) => void, merge?: string) => edit((d) => { const b = d.board.find((x) => x.id === id); if (b) fn(b); }, merge);
  const setSelIds = (v: string[] | ((s: string[]) => string[])) => pl.select(typeof v === 'function' ? v(pl.get().sel) : v);

  const sel = useMemo(() => new Set(selIds), [selIds]);
  // drop ids that no longer exist (undo, delete)
  useEffect(() => { if (selIds.some((id) => !board.some((b) => b.id === id))) setSelIds((s) => s.filter((id) => board.some((b) => b.id === id))); }, [board]);
  useEffect(() => () => { if (embedded) pl.set({ sel: [] }); }, []);
  const selected = useMemo(() => board.filter((b) => sel.has(b.id)), [board, sel]);
  const parent = useMemo(() => parentMap(board), [board]);
  const refNo = useMemo(() => refNumbers(project), [project.storyboard?.board, project.plan]);
  const byId = useMemo(() => new Map(board.map((b) => [b.id, b])), [board]);
  /** cards with their canvas position as drawn (cards in a group are placed by the group) */
  const abs = (xs: BoardItem[]) => xs.map((b) => { const r = parent.has(b.id) ? rects.get(b.id) : undefined; return r ? { ...b, x: Math.round(r.x), y: Math.round(r.y) } : b; });
  const top = (xs: BoardItem[]) => xs.filter((b) => !parent.has(b.id));
  const running = !!busy && !busy.startsWith('⚠');

  const flash = (m: string) => { setNote(m); setTimeout(() => setNote((n) => (n === m ? null : n)), 4000); };

  // Native, non-passive wheel listener: React's onWheel is passive, so it can't stop the browser's ctrl+wheel page zoom.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      const dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey) {
        setView((v) => {
          // trackpad pinch arrives as ctrl+wheel with small deltas; a mouse wheel sends big ones (clamped so a notch isn't a jump)
          const d = Math.max(-50, Math.min(50, dy));
          const z = Math.max(0.1, Math.min(4, v.z * Math.exp(-d * 0.012)));
          return { z, x: mx - ((mx - v.x) / v.z) * z, y: my - ((my - v.y) / v.z) * z };
        });
      } else if (e.shiftKey && !dx) setView((v) => ({ ...v, x: v.x - dy }));
      else setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const heights = () => {
    const m = new Map<string, number>();
    ref.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((n) => m.set(n.dataset.id!, n.offsetHeight));
    return m;
  };
  const widths = () => {
    const m = new Map<string, number>();
    ref.current?.querySelectorAll<HTMLElement>('[data-id]').forEach((n) => m.set(n.dataset.id!, n.offsetWidth));
    return m;
  };
  /** where every card / group actually is in canvas units (for link lines, box-select, moving cards out of groups); images loading late re-measure through `tick` */
  const measure = () => {
    const w = worldRef.current;
    const m = new Map<string, Rect>();
    if (!w) return m;
    const o = w.getBoundingClientRect();
    const z = viewRef.current.z || 1;
    w.querySelectorAll<HTMLElement>('[data-id]').forEach((n) => { const r = n.getBoundingClientRect(); m.set(n.dataset.id!, { x: (r.left - o.left) / z, y: (r.top - o.top) / z, w: r.width / z, h: r.height / z }); });
    return m;
  };
  const [tick, setTick] = useState(0);
  useLayoutEffect(() => {
    const m = measure();
    setRects((o) => (o.size === m.size && [...m].every(([k, v]) => { const q = o.get(k); return q && Math.abs(q.x - v.x) < 0.5 && Math.abs(q.y - v.y) < 0.5 && Math.abs(q.w - v.w) < 0.5 && Math.abs(q.h - v.h) < 0.5; }) ? o : m));
  }, [board, editing, tick]);

  const fit = (items: BoardItem[] = board) => {
    const el = ref.current;
    if (!el || !items.length) return setView({ x: 0, y: 0, z: 1 });
    const { x0, y0, x1, y1 } = bbox(abs(items), heights(), widths());
    const pad = 24;
    const z = Math.max(0.2, Math.min(1.25, (el.clientWidth - pad * 2) / (x1 - x0), (el.clientHeight - pad * 2) / (y1 - y0)));
    setView({ z, x: pad - x0 * z + (el.clientWidth - pad * 2 - (x1 - x0) * z) / 2, y: pad - y0 * z });
  };

  /** zoom about the middle of the canvas */
  const zoomBy = (f: number) => {
    const el = ref.current;
    if (!el) return;
    const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    setView((v) => { const z = Math.max(0.1, Math.min(4, v.z * f)); return { z, x: mx - ((mx - v.x) / v.z) * z, y: my - ((my - v.y) / v.z) * z }; });
  };
  useZoomTarget(!embedded, { label: 'board', zoomIn: () => zoomBy(1.4), zoomOut: () => zoomBy(1 / 1.4), fit: () => fit() });

  /** Re-layout `groups`; for a selection the layout starts at the selection's top-left and the view stays put. */
  const arrange = (groups: BoardItem[][], label: string, inPlace: boolean) => {
    const items = groups.flat();
    const hs = heights(), ws = widths();
    const bb = inPlace && items.length ? bbox(abs(items), hs, ws) : null;
    const pos = layoutGroups(groups, hs, bb ? { x: bb.x0, y: bb.y0 } : undefined, ws);
    edit((d) => d.board.forEach((b) => { const p = pos.get(b.id); if (p) { b.x = p.x; b.y = p.y; } }));
    flash(`${label} - Ctrl+Z to undo`);
    if (!inPlace) requestAnimationFrame(() => fit(top(board).map((b) => ({ ...b, ...(pos.get(b.id) ?? {}) }))));
  };
  /** delete cards. A group that is deleted without its cards just lets them go (they stay where they are); a group left empty goes too. */
  const remove = (ids: Set<string>, label: string) => {
    if (!ids.size) return;
    const where = new Map(rects);
    edit((d) => {
      for (const g of d.board) {
        if (g.kind !== 'group' || !ids.has(g.id)) continue;
        for (const m of g.members ?? []) {
          const c = d.board.find((x) => x.id === m), r = where.get(m);
          if (c && r && !ids.has(m)) { c.x = Math.round(r.x); c.y = Math.round(r.y); }
        }
      }
      const had = new Set(d.board.filter((g) => g.kind === 'group' && g.members?.length).map((g) => g.id));
      d.board = d.board.filter((b) => !ids.has(b.id));
      for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !ids.has(m));
      d.board = d.board.filter((g) => !(g.kind === 'group' && had.has(g.id) && !g.members?.length));
    });
    setSelIds((s) => s.filter((id) => !ids.has(id)));
    flash(`Removed ${ids.size} ${label} - Ctrl+Z to undo`);
  };

  // ---- groups ----------------------------------------------------------------------------------------------------
  /** a border around the selected cards, laid out as a row, a column, or wrapped — guessed from how they are spread out */
  const makeGroup = () => {
    const cards = abs(selected.filter((b) => b.kind !== 'group'));
    if (!cards.length) return;
    const rs = cards.map((c) => ({ c, r: rects.get(c.id) ?? { x: c.x, y: c.y, w: wOf(c), h: estH(c) } }));
    const x0 = Math.min(...rs.map((q) => q.r.x)), y0 = Math.min(...rs.map((q) => q.r.y));
    const x1 = Math.max(...rs.map((q) => q.r.x + q.r.w)), y1 = Math.max(...rs.map((q) => q.r.y + q.r.h));
    const bw = x1 - x0, bh = y1 - y0;
    const layout: BoardItem['layout'] = rs.length === 1 ? 'v' : bw > bh * 1.4 ? 'h' : bh > bw * 1.4 ? 'v' : 'wrap';
    const order = [...rs].sort((a, b) => (layout === 'h' ? a.r.x - b.r.x || a.r.y - b.r.y : a.r.y - b.r.y || a.r.x - b.r.x)).map((q) => q.c.id);
    const g: BoardItem = { id: uid('g'), kind: 'group', tags: [], x: Math.round(x0 - GRID), y: Math.round(y0 - GRID), layout, members: order, ...(layout === 'wrap' ? { w: Math.max(420, snapTo(bw + GRID * 2)) } : {}) };
    edit((d) => {
      const set = new Set(order);
      for (const o of d.board) if (o.members) o.members = o.members.filter((m) => !set.has(m));
      d.board = d.board.filter((o) => !(o.kind === 'group' && o.members && !o.members.length));
      d.board.push(g);
    });
    setSelIds([g.id]);
    flash(`Grouped ${order.length} card(s) - Ctrl+Z to undo`);
  };
  const ungroup = () => {
    const gs = new Set(selected.filter((b) => b.kind === 'group').map((b) => b.id));
    if (!gs.size) return;
    const inner = [...gs].flatMap((g) => byId.get(g)?.members ?? []);
    remove(gs, 'group(s)');
    setSelIds(inner);
  };
  const setLayout = (layout: NonNullable<BoardItem['layout']>) => edit((d) => d.board.forEach((b) => { if (sel.has(b.id) && b.kind === 'group') { b.layout = layout; if (layout === 'wrap' && !b.w) b.w = GROUP_W; } }));

  const allTags = useMemo(() => {
    const m = new Map<string, number>();
    board.forEach((b) => cardTags(b).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [board]);
  const matches = (b: BoardItem) => {
    if (b.kind === 'group' || b.kind === 'ref') return true;
    const t = cardTags(b);
    return (!fTags.length || (fAny ? fTags.some((x) => t.includes(x)) : fTags.every((x) => t.includes(x)))) &&
      (!fText || `${b.title ?? ''} ${plainText(b.text)} ${t.join(' ')} ${b.stock?.author ?? ''}`.toLowerCase().includes(fText.toLowerCase()));
  };

  const toCanvas = (cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
  };
  const centre = () => { const r = ref.current!.getBoundingClientRect(); return toCanvas(r.left + r.width / 2 - 105, r.top + 40); };
  const place = (p: { x: number; y: number }) => (snapOn ? { x: snapTo(p.x), y: snapTo(p.y) } : { x: Math.round(p.x), y: Math.round(p.y) });
  /** new cards inherit the tags being filtered on, so they stay visible */
  const baseTags = () => [...fTags];

  const add = (b: Partial<BoardItem>, startEditing = false, at?: { x: number; y: number }) => {
    const item: BoardItem = { id: uid('b'), kind: 'note', tags: baseTags(), ...place(at ?? centre()), ...b };
    edit((d) => { d.board.push(item); });
    setSelIds([item.id]);
    if (startEditing) setEditing(item.id);
  };

  // ---- pointer: pan / box-select / move -------------------------------------------------------
  const drag = (move: (ev: MouseEvent) => void, up?: (ev: MouseEvent) => void) => {
    const u = (ev: MouseEvent) => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', u); up?.(ev); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', u);
  };

  const startPan = (cx: number, cy: number) => {
    const v0 = viewRef.current;
    const sx = cx - v0.x, sy = cy - v0.y;
    drag((ev) => setView((v) => ({ ...v, x: ev.clientX - sx, y: ev.clientY - sy })));
  };

  const onBgDown = (e: React.MouseEvent) => {
    const onBg = e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('board-world');
    if (!onBg) return;
    ref.current?.focus();
    if (e.button === 1 || spaceDown.current) { e.preventDefault(); startPan(e.clientX, e.clientY); return; }
    if (e.button !== 0) return;
    // box select (shift/ctrl adds to the current selection)
    e.preventDefault();
    const addTo = e.shiftKey || e.ctrlKey || e.metaKey;
    const base = addTo ? selIds : [];
    const a = toCanvas(e.clientX, e.clientY);
    const hs = heights();
    let moved = false;
    drag(
      (ev) => {
        const b = toCanvas(ev.clientX, ev.clientY);
        moved = moved || Math.abs(b.x - a.x) * view.z > 3 || Math.abs(b.y - a.y) * view.z > 3;
        if (!moved) return;
        const r = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
        setMarquee(r);
        const hit = abs(board).filter((c) => { const q = rects.get(c.id) ?? { x: c.x, y: c.y, w: wOf(c), h: hs.get(c.id) ?? 120 }; return q.x < r.x1 && q.x + q.w > r.x0 && q.y < r.y1 && q.y + q.h > r.y0; }).map((c) => c.id);
        setSelIds([...new Set([...base, ...hit])]);
      },
      () => { setMarquee(null); if (!moved && !addTo) setSelIds([]); },
    );
  };

  const onCardDown = (e: React.MouseEvent, b: BoardItem) => {
    // text boxes own their clicks, double-clicks and drags: don't steal focus (that would end the edit)
    if ((e.target as HTMLElement).closest('button, input, textarea, video, select, .peek-btn, .bc-resize, .bc-edit, .bc-tag')) return;
    ref.current?.focus();
    if (e.button === 2) { e.stopPropagation(); return; }
    if (e.button === 1 || spaceDown.current) { e.preventDefault(); e.stopPropagation(); startPan(e.clientX, e.clientY); return; }
    e.preventDefault();
    e.stopPropagation();
    const spawn = e.altKey ? 'ref' : e.shiftKey && !e.ctrlKey && !e.metaKey ? 'clone' : null;
    const asDot = e.altKey && e.shiftKey; // alt+drag: a reference shown as the card; alt+shift+drag: as a numbered dot
    if (!spawn && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      setSelIds((s) => (s.includes(b.id) ? s.filter((x) => x !== b.id) : [...s, b.id]));
      return;
    }
    const group = sel.has(b.id) ? selIds : [b.id];
    // what moves: the selection, except cards that ride along inside a selected group
    const movers = group.filter((id) => !(parent.has(id) && group.includes(parent.get(id)!)));
    const sx = e.clientX, sy = e.clientY;
    // dragging one of a card's thumbnails off it: the picture becomes a card of its own (drop it on another card to join that one instead)
    const th = spawn || b.kind === 'group' || b.kind === 'ref' ? null : (e.target as HTMLElement).closest<HTMLElement>('.bc-thumbs > *');
    const thSrc = th ? cardImages(b)[[...th.parentElement!.children].indexOf(th)] : undefined;
    if (thSrc && cardImages(b).length > 1) {
      const key = `thumb-${uid('k')}`;
      const stop = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      const mv = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        stop();
        const nc: BoardItem = { id: uid('b'), kind: 'note', tags: [...b.tags], text: `![](${thSrc})`, ...(b.frames?.[thSrc] != null ? { frames: { [thSrc]: b.frames[thSrc] } } : {}), ...toCanvas(sx - 60, sy - 30) };
        nc.x = Math.round(nc.x); nc.y = Math.round(nc.y);
        edit((d) => {
          const x = d.board.find((q) => q.id === b.id);
          if (x) { const w = withImages(x as BoardItem, cardImages(x as BoardItem).filter((i) => i !== thSrc)); if (w.text === undefined) delete x.text; else x.text = w.text; delete x.image; }
          d.board.push(nc);
        }, key);
        setSelIds([nc.id]);
        go([nc.id], [nc], new Set(), nc.id, key, true);
      };
      const up = () => stop();
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
      return;
    }
    if (spawn) {
      // alt+drag: a reference (as a card) to the card(s) is dragged out, alt+shift a numbered dot; shift+drag: a full clone. The originals stay where they are.
      const src = abs(board.filter((x) => movers.includes(x.id)));
      const key = `spawn-${uid('k')}`;
      const stop = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      const mv = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        stop();
        let fresh: BoardItem[];
        if (spawn === 'ref') {
          const cards = src.filter((x) => x.kind !== 'group');
          fresh = refCards(packCards(cards, cards, boardId), { x: 0, y: 0 }, boardId).map((r, i) => ({ ...r, x: cards[i].x, y: cards[i].y, refView: asDot ? 'index' as const : 'card' as const }));
        } else {
          const bb = bbox(src, new Map());
          fresh = unpackCards(packCards(src, board, boardId), { x: bb.x0, y: bb.y0 });
        }
        const inner = new Set(fresh.flatMap((x) => x.members ?? []));
        const top2 = fresh.filter((x) => !inner.has(x.id));
        if (!top2.length) return;
        edit((d) => { d.board.push(...fresh); }, key);
        setSelIds(top2.map((x) => x.id));
        go(top2.map((x) => x.id), top2, new Set(), top2[0].id, key, true);
      };
      const up = () => { stop(); if (spawn === 'clone') setSelIds((s) => (s.includes(b.id) ? s.filter((x) => x !== b.id) : [...s, b.id])); else if (!sel.has(b.id)) setSelIds([b.id]); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
      return;
    }
    if (!sel.has(b.id)) setSelIds([b.id]);
    go(movers, board.filter((x) => movers.includes(x.id)), new Set(board.filter((x) => movers.includes(x.id) && parent.has(x.id)).map((x) => x.id)), movers.includes(b.id) ? b.id : parent.get(b.id)!, `move-${group.join(',').slice(0, 80)}`, false);

    /** the move itself: `items` follow the pointer (spawned copies are already on the board; `fresh` = no side-board drops) */
    function go(movers: string[], items: BoardItem[], lift: Set<string>, anchor: string, key: string, fresh: boolean) {
    const group = movers;
    const orig = new Map((fresh ? items : abs(items)).map((x) => [x.id, { x: x.x, y: x.y }]));
    const o = orig.get(anchor);
    if (!o) return;
    const hasGroup = items.some((x) => x.kind === 'group');
    let started = fresh;
    const hit = (ev: MouseEvent) => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      return { side: fresh ? null : t?.closest<HTMLElement>('[data-board]') ?? null, grp: hasGroup ? null : t?.closest<HTMLElement>('.bgroup[data-id]') ?? null };
    };
    // picture-only cards dropped on another card join it as thumbnails
    const imgOnly = !hasGroup && items.length > 0 && items.every((x) => !['group', 'ref', 'stock', 'media'].includes(x.kind) && cardImages(x).length > 0 && !plainText(x.text) && !x.title);
    const mergeTarget = (ev: MouseEvent): HTMLElement | null => {
      if (!imgOnly) return null;
      for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
        const c = (el as HTMLElement).closest<HTMLElement>('.bcard[data-id]');
        const t = c && byId.get(c.dataset.id!);
        if (c && t && !movers.includes(t.id) && !['group', 'ref', 'stock', 'media'].includes(t.kind)) return c;
      }
      return null;
    };
    const clear = () => { document.querySelectorAll('.bcard.img-drop').forEach((n) => n.classList.remove('img-drop')); setDropGroup(null); document.querySelectorAll('.ps-board.hot').forEach((n) => n.classList.remove('hot')); ref.current?.classList.remove('moving'); };
    drag((ev) => {
      if (!started) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        started = true;
        ref.current?.classList.add('moving');
        if (lift.size) edit((d) => { // leaving the group: the card keeps the spot it is drawn at
          for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !lift.has(m));
          d.board.forEach((x) => { const p = orig.get(x.id); if (p && lift.has(x.id)) { x.x = p.x; x.y = p.y; } });
        }, key);
      }
      const { side, grp } = hit(ev);
      document.querySelectorAll('.ps-board.hot').forEach((n) => n.classList.remove('hot'));
      side?.classList.add('hot');
      document.querySelectorAll('.bcard.img-drop').forEach((n) => n.classList.remove('img-drop'));
      mergeTarget(ev)?.classList.add('img-drop');
      setDropGroup(grp && !movers.includes(grp.dataset.id!) ? grp.dataset.id! : null);
      if (side) return; // hovering a board in the side panel: the cards stay where they are
      // snap the grabbed card, move the rest by the same offset so the group keeps its shape
      let nx = o.x + (ev.clientX - sx) / view.z, ny = o.y + (ev.clientY - sy) / view.z;
      if (snapOn && !ev.altKey) { nx = snapTo(nx); ny = snapTo(ny); } else { nx = Math.round(nx); ny = Math.round(ny); }
      const dx = nx - o.x, dy = ny - o.y;
      edit((d) => d.board.forEach((x) => { const p = orig.get(x.id); if (p) { x.x = p.x + dx; x.y = p.y + dy; } }), key);
    }, (ev) => {
      const { side, grp } = hit(ev);
      clear();
      if (!started) { if (group.length > 1) setSelIds([b.id]); return; } // a plain click on one of several selected cards picks just that one
      if (side?.dataset.board && side.dataset.board !== boardId) {
        edit((d) => d.board.forEach((x) => { const p = orig.get(x.id); if (p && !lift.has(x.id)) { x.x = p.x; x.y = p.y; } }), key);
        const n = sendCards(group, boardId, side.dataset.board, ev.altKey);
        flash(`${ev.altKey ? 'Copied' : 'Moved'} ${n} card(s) to ${boardList.find((q) => q.id === side.dataset.board)?.name} - Ctrl+Z to undo`);
        return;
      }
      const mt = mergeTarget(ev);
      if (mt) {
        const tid = mt.dataset.id!;
        const srcIds = items.map((x) => x.id);
        edit((d) => {
          const t = d.board.find((x) => x.id === tid);
          if (!t) return;
          const imgs = items.flatMap((x) => cardImages(x));
          const w = withImages(t as BoardItem, [...new Set([...cardImages(t as BoardItem), ...imgs])]);
          t.text = w.text; delete t.image;
          for (const x of items) if (x.frames) t.frames = { ...(t.frames ?? {}), ...x.frames };
          for (let i = d.board.length - 1; i >= 0; i--) { const q = d.board[i]; if (srcIds.includes(q.id)) d.board.splice(i, 1); else if (q.members) q.members = q.members.filter((m) => !srcIds.includes(m)); }
        }, key);
        setSelIds([tid]);
        flash('Joined as thumbnails - Ctrl+Z to undo');
        return;
      }
      const gid = grp?.dataset.id;
      if (gid && !movers.includes(gid)) { // dropped on a group: the cards join it, at the spot under the pointer
        const moved = abs(items).sort(reading).map((x) => x.id);
        const at = insertIndex(grp!, ev.clientX, ev.clientY, new Set(moved));
        edit((d) => {
          for (const o2 of d.board) if (o2.members) o2.members = o2.members.filter((m) => !moved.includes(m));
          const g = d.board.find((x) => x.id === gid);
          if (g) { const cur = g.members ?? []; g.members = [...cur.slice(0, at), ...moved, ...cur.slice(at)]; }
        }, key);
      }
    });
    }
  };

  const onResize = (e: React.MouseEvent, b: BoardItem) => {
    e.preventDefault();
    e.stopPropagation();
    const isG = b.kind === 'group';
    const w0 = isG ? b.w ?? GROUP_W : wOf(b), sx = e.clientX;
    // resizing one of several selected cards scales the whole selection: widths and the spacing between the cards, so nothing overlaps
    const all = sel.has(b.id) ? board.filter((x) => sel.has(x.id)) : [b];
    const sizable = (x: BoardItem) => (x.kind !== 'ref' || x.refView === 'card') && (x.kind !== 'group' || x.layout === 'wrap');
    const starts = new Map(all.map((x) => [x.id, { w: x.kind === 'group' ? x.w ?? GROUP_W : wOf(x), x: x.x, y: x.y }]));
    const free = all.filter((x) => !parent.has(x.id));
    const ox = free.length ? Math.min(...free.map((x) => x.x)) : 0, oy = free.length ? Math.min(...free.map((x) => x.y)) : 0;
    const q = (v: number) => (snapOn ? snapTo(v) : Math.round(v));
    drag((ev) => {
      let w = w0 + (ev.clientX - sx) / view.z;
      w = snapOn && !ev.altKey ? snapTo(w) : Math.round(w);
      w = Math.max(isG ? 240 : 120, Math.min(1600, w));
      const f = w / w0;
      edit((d) => d.board.forEach((x) => {
        const s0 = starts.get(x.id);
        if (!s0) return;
        const g = x.kind === 'group';
        if (sizable(x)) {
          const nw = x.id === b.id ? w : Math.max(g ? 240 : 120, Math.min(1600, q(s0.w * f)));
          x.w = !g && nw === 210 ? undefined : nw;
        }
        if (all.length > 1 && !parent.has(x.id)) { x.x = q(ox + (s0.x - ox) * f); x.y = q(oy + (s0.y - oy) * f); }
      }), `resize-${all.map((x) => x.id).join(',').slice(0, 80)}`);
    });
  };

  // ---- clipboard: cards across boards (and projects), images, text -------------------------------------
  const pastePoint = () => {
    const p = hover.current ? toCanvas(hover.current.x, hover.current.y) : centre();
    const k = pasteN.current++;
    return { x: p.x + k * GRID, y: p.y + k * GRID };
  };
  const pasteCards = (items: BoardItem[]) => {
    if (!items.length) return;
    edit((d) => { d.board.push(...items); });
    setSelIds(items.map((b) => b.id));
    flash(`Pasted ${items.length} card(s) - Ctrl+Z to undo`);
  };
  /** more images for a card: they join its text, and the card shows the first big and the rest as thumbnails */
  const addImagesTo = async (id: string, fs: (File | Blob)[]) => {
    try {
      const paths: string[] = [];
      for (const f of fs) paths.push(await uploadImage(f));
      editItem(id, (x) => { x.text = [x.text?.trimEnd(), ...paths.map((q) => `![](${q})`)].filter(Boolean).join('\n'); });
      flash(`Added ${paths.length} image(s) to the card - Ctrl+Z to undo`);
    } catch (e: any) { flash(`image not saved: ${e?.message ?? e}`); }
  };
  /** reorder / drop a card's pictures; they live in its text, so this rewrites the picture lines there */
  const setImages = (id: string, fn: (list: string[]) => string[]) => editItem(id, (x) => {
    const w = withImages(x, fn(cardImages(x)));
    if (w.text === undefined) delete x.text; else x.text = w.text;
    delete x.image;
  });
  /** the one selected card that can hold images (text cards and image cards) */
  const imageHost = () => { const one = selected.length === 1 ? selected[0] : undefined; return one && one.kind !== 'group' && one.kind !== 'ref' && one.kind !== 'stock' && one.kind !== 'media' ? one : undefined; };
  const pasteImages = async (fs: (File | Blob)[], at: { x: number; y: number }) => {
    const host = imageHost();
    if (host) return addImagesTo(host.id, fs);
    try {
      const cs = await imageCards(fs, place(at), baseTags());
      pasteCards(cs);
    } catch (e: any) { flash(`image not saved: ${e?.message ?? e}`); }
  };

  /** the canvas "has the clipboard": focus is on the board (not in a text field), or the pointer is over it and nothing else has focus */
  const owns = () => {
    const a = document.activeElement as HTMLElement | null;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return false;
    if (a?.isContentEditable) return false;
    if (document.querySelector('.hist-host, .lx-modal')) return false;
    return !!wrap.current?.contains(a) || (!!hover.current && (!a || a === document.body));
  };
  const clip = useRef<{ paste: (e: ClipboardEvent) => void }>({ paste: () => {} });
  clip.current = {
    paste: (e) => {
      const dt = e.clipboardData;
      if (!dt) return;
      const pack = parsePack(dt.getData(CLIP_MIME));
      const imgs = [...dt.files].filter((f) => isImageFile(f));
      if (pack) {
        e.preventDefault();
        const here = new Set(board.map((b) => b.id));
        const real = pack.cards.filter((c) => c.kind !== 'group');
        const src = pack.board ? boardCards(store.state.project, pack.board) : [];
        const canRef = !!pack.board && real.length > 0 && real.every((c) => c.kind === 'ref' ? !!refTarget(store.state.project, c.ref) : src.some((x) => x.id === c.id));
        const targets = pack.board === boardId ? real.filter((c) => here.has(c.id)) : [];
        const hosts = selected.filter((b) => b.kind !== 'group' && b.kind !== 'ref');
        const canLink = hosts.length > 0 && targets.some((t) => hosts.some((h) => h.id !== t.id));
        const m = hover.current ?? { x: (ref.current?.getBoundingClientRect().left ?? 0) + 120, y: (ref.current?.getBoundingClientRect().top ?? 0) + 80 };
        setPp({ pack, at: place(pastePoint()), sx: m.x + 6, sy: m.y + 6, canRef, canLink });
        return;
      }
      if (imgs.length) { e.preventDefault(); void pasteImages(imgs, pastePoint()); return; }
      const t = dt.getData('text/plain').trim();
      if (!t) return;
      e.preventDefault();
      const url = /^https?:\/\/\S+$/.test(t) && IMAGE_EXT.test(t.split(/[?#]/)[0]);
      add({ kind: 'note', text: url ? `![](${t})` : t, ...place(pastePoint()) });
    },
  };
  const pasteAs = (how: 'copy' | 'ref' | 'link') => {
    const q = pp;
    if (!q) return;
    setPp(null);
    if (how === 'copy') pasteCards(unpackCards(q.pack, q.at, heights()));
    else if (how === 'ref') { pasteCards(refCards(q.pack, q.at, boardId)); }
    else {
      const targets = q.pack.cards.filter((c) => c.kind !== 'group' && board.some((b) => b.id === c.id)).map((c) => c.id);
      const hosts = new Set(selected.filter((b) => b.kind !== 'group' && b.kind !== 'ref').map((b) => b.id));
      edit((d) => d.board.forEach((x) => { if (hosts.has(x.id)) x.links = [...new Set([...(x.links ?? []), ...targets.filter((t) => t !== x.id)])]; }));
      flash(`Linked ${hosts.size} card(s) to ${targets.length} - Ctrl+Z to undo`);
    }
  };
  useEffect(() => {
    if (!pp) return;
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === 'escape') { e.preventDefault(); e.stopPropagation(); setPp(null); }
      else if (k === 'enter' || k === 'c') { e.preventDefault(); e.stopPropagation(); pasteAs('copy'); }
      else if (k === 'r' && pp.canRef) { e.preventDefault(); e.stopPropagation(); pasteAs('ref'); }
      else if (k === 'l' && pp.canLink) { e.preventDefault(); e.stopPropagation(); pasteAs('link'); }
    };
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.paste-pop')) setPp(null); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('mousedown', down, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('mousedown', down, true); };
  }, [pp]);
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (!owns() || !selected.length || window.getSelection()?.toString()) return; // selected text copies as text
      e.preventDefault();
      const sorted = abs(selected).sort(reading);
      e.clipboardData?.setData(CLIP_MIME, JSON.stringify(packCards(sorted, abs(board), boardId)));
      e.clipboardData?.setData('text/plain', cardsAsText(sorted));
      pasteN.current = 1;
      if (e.type === 'cut') remove(new Set(selIds), 'cut card(s)');
      else flash(`Copied ${sorted.length} card(s) - paste on any board`);
    };
    const onPaste = (e: ClipboardEvent) => { if (owns()) clip.current.paste(e); };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCopy); document.removeEventListener('paste', onPaste); };
  });

  /** Ctrl/Cmd+D: a copy right of the selection (a reference stays a reference); Ctrl/Cmd+Shift+D: always references to the cards (as cards) */
  const duplicate = (asRef = false) => {
    if (!selected.length) return;
    const hs = heights();
    const items = abs(selected);
    const bb = bbox(abs(top(selected)), hs, widths());
    const at = { x: snapTo(bb.x1 + GRID), y: bb.y0 };
    /** add the copies; a copy of a card that sits in a group joins that group right after the original (unless the group itself is copied) */
    const put = (made: BoardItem[], from: BoardItem[]) => {
      if (!made.length) return;
      const inner = new Set(made.flatMap((x) => x.members ?? []));
      const top2 = made.filter((x) => !inner.has(x.id));
      const into = from.flatMap((o, i) => (parent.has(o.id) && !sel.has(parent.get(o.id)!) && made[i] && !inner.has(made[i].id) ? [{ from: o.id, id: made[i].id, g: parent.get(o.id)! }] : []));
      edit((d) => {
        d.board.push(...made);
        for (const j of into) { const g = d.board.find((x) => x.id === j.g); if (g?.members) g.members.splice(g.members.indexOf(j.from) + 1, 0, j.id); }
      });
      setSelIds(top2.map((x) => x.id));
      flash(`Duplicated ${top2.length} card(s) - Ctrl+Z to undo`);
    };
    if (!asRef) { const pack = packCards(items, abs(board)); put(unpackCards(pack, at, hs), pack.cards); return; }
    const cards = items.filter((x) => x.kind !== 'group');
    if (!cards.length) return;
    put(refCards(packCards(cards, cards, boardId), { x: 0, y: 0 }, boardId).map((r, i) => ({
      ...r, x: snapTo(at.x + cards[i].x - bb.x0), y: snapTo(at.y + cards[i].y - bb.y0), refView: cards[i].kind === 'ref' ? cards[i].refView ?? 'index' : 'card',
    })), cards);
  };

  // ---- keyboard: arrows go to the next card, shift+arrows move the selection, alt+arrows resize it ------------------
  /** select the nearest card in a direction (from the last selected one; nothing selected = the top-left card) */
  const navigate = (dir: 'l' | 'r' | 'u' | 'd') => {
    const cands = board.filter((b) => b.kind !== 'group' && matches(b)).map((b) => ({ b, r: rectOf(b) }));
    if (!cands.length) return;
    const from = [...selIds].reverse().map((id) => cands.find((c) => c.b.id === id)).find(Boolean);
    let pick = cands[0];
    if (!from) pick = [...cands].sort((p, q) => p.r.y - q.r.y || p.r.x - q.r.x)[0];
    else {
      const cx = from.r.x + from.r.w / 2, cy = from.r.y + from.r.h / 2;
      let best = Infinity;
      for (const c of cands) {
        if (c === from) continue;
        const dx = c.r.x + c.r.w / 2 - cx, dy = c.r.y + c.r.h / 2 - cy;
        const along = dir === 'r' ? dx : dir === 'l' ? -dx : dir === 'd' ? dy : -dy;
        const across = dir === 'l' || dir === 'r' ? Math.abs(dy) : Math.abs(dx);
        if (along <= 4) continue;
        const score = along + across * 2;
        if (score < best) { best = score; pick = c; }
      }
      if (best === Infinity) return;
    }
    setSelIds([pick.b.id]);
    // keep it in view
    const el = ref.current;
    if (el) {
      const v = viewRef.current, m = 40;
      const x0 = pick.r.x * v.z + v.x, y0 = pick.r.y * v.z + v.y, x1 = x0 + pick.r.w * v.z, y1 = y0 + pick.r.h * v.z;
      const dx = x0 < m ? m - x0 : x1 > el.clientWidth - m ? el.clientWidth - m - x1 : 0;
      const dy = y0 < m ? m - y0 : y1 > el.clientHeight - m ? el.clientHeight - m - y1 : 0;
      if (dx || dy) setView((q) => ({ ...q, x: q.x + dx, y: q.y + dy }));
    }
  };
  /** move the selection by a grid step; a card inside a group moves along the group's order instead */
  const moveSel = (dir: 'l' | 'r' | 'u' | 'd') => {
    if (!selIds.length) return;
    const step = snapOn ? GRID : 10;
    const dx = dir === 'l' ? -step : dir === 'r' ? step : 0, dy = dir === 'u' ? -step : dir === 'd' ? step : 0;
    edit((d) => {
      for (const x of d.board) {
        if (!sel.has(x.id)) continue;
        const gid = parent.get(x.id);
        if (gid) {
          if (sel.has(gid)) continue; // rides with its group
          const g = d.board.find((q) => q.id === gid);
          const m = g?.members;
          const i = m ? m.indexOf(x.id) : -1, j = i + (dir === 'r' || dir === 'd' ? 1 : -1);
          if (m && i >= 0 && j >= 0 && j < m.length) { [m[i], m[j]] = [m[j], m[i]]; }
          continue;
        }
        x.x += dx; x.y += dy;
      }
    }, 'nudge');
  };
  /** wider / narrower by a grid step (wrap groups change their width) */
  const resizeSel = (sign: 1 | -1) => {
    if (!selIds.length) return;
    const step = snapOn ? GRID : 10;
    edit((d) => {
      for (const x of d.board) {
        if (!sel.has(x.id)) continue;
        const isG = x.kind === 'group';
        if (isG && (x.layout ?? 'v') !== 'wrap') continue;
        const w = Math.max(isG ? 240 : 120, Math.min(1600, (isG ? x.w ?? GROUP_W : wOf(x)) + sign * step));
        x.w = !isG && w === 210 ? undefined : w;
      }
    }, 'resize-keys');
  };

  // ---- keyboard (only while the canvas has focus; stops the editor's global shortcuts) ---------------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === ' ') { stop(); spaceDown.current = true; ref.current?.classList.add('panning'); return; }
    if ((k === 'delete' || k === 'backspace') && selIds.length) { stop(); remove(new Set(selIds), 'card(s)'); return; }
    if (ctrl && k === 'a') { stop(); setSelIds(board.filter(matches).map((b) => b.id)); return; }
    if (ctrl && k === 'd') { stop(); duplicate(e.shiftKey); return; }
    if (ctrl && k === 'g') { stop(); if (e.shiftKey) ungroup(); else makeGroup(); return; }
    if (ctrl && (k === 'c' || k === 'x' || k === 'v')) return; // the browser's copy / cut / paste events do the work
    if (k === 'escape' && (selIds.length || ask)) { stop(); setAsk(false); setSelIds([]); return; }
    if ((k === 'enter' || k === 'f2') && selIds.length === 1) { stop(); setEditing(selIds[0]); return; }
    if (k.startsWith('arrow') && !ctrl) {
      stop();
      const dir = k === 'arrowleft' ? 'l' : k === 'arrowright' ? 'r' : k === 'arrowup' ? 'u' : 'd';
      if (e.altKey) resizeSel(dir === 'r' || dir === 'd' ? 1 : -1);
      else if (e.shiftKey) moveSel(dir);
      else navigate(dir);
    }
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); spaceDown.current = false; ref.current?.classList.remove('panning'); }
  };

  // drops: image files, cards from another board, stock refs, media from the list
  const onDrop = (e: React.DragEvent) => {
    setOver(false);
    const at = toCanvas(e.clientX - 105, e.clientY - 20);
    const fs = [...e.dataTransfer.files].filter((f) => isImageFile(f));
    if (fs.length) {
      e.preventDefault();
      const onCard = byId.get((e.target as HTMLElement).closest<HTMLElement>('.bcard[data-id]')?.dataset.id ?? '');
      if (onCard && onCard.kind !== 'group' && onCard.kind !== 'ref' && onCard.kind !== 'stock' && onCard.kind !== 'media') void addImagesTo(onCard.id, fs);
      else void imageCards(fs, place(at), baseTags()).then(pasteCards, (err) => flash(`image not saved: ${err?.message ?? err}`));
      return;
    }
    const cards = e.dataTransfer.getData('application/x-mv-plan-cards');
    if (cards) {
      const j = JSON.parse(cards) as { board: string; ids: string[] };
      if (j.board === boardId) return;
      e.preventDefault();
      const n = sendCards(j.ids, j.board, boardId, e.altKey);
      flash(`${e.altKey ? 'Copied' : 'Moved'} ${n} card(s) here - Ctrl+Z to undo`);
      return;
    }
    // from the AI panel: a picture (a new card, or onto a card to join its pictures) or text (a note card)
    const pic = e.dataTransfer.getData('application/x-mv-chat-image');
    if (pic) {
      e.preventDefault();
      const src = (JSON.parse(pic) as { src: string }).src;
      const onCard = byId.get((e.target as HTMLElement).closest<HTMLElement>('.bcard[data-id]')?.dataset.id ?? '');
      if (onCard && onCard.kind !== 'group' && onCard.kind !== 'ref' && onCard.kind !== 'stock' && onCard.kind !== 'media') { editItem(onCard.id, (x) => { x.text = [x.text?.trimEnd(), `![](${src})`].filter(Boolean).join('\n'); }); flash('Added the picture to the card - Ctrl+Z to undo'); }
      else add({ kind: 'note', text: `![](${src})`, w: 240 }, false, at);
      return;
    }
    const said = e.dataTransfer.getData('application/x-mv-ai-text');
    if (said.trim()) { e.preventDefault(); add({ kind: 'note', text: said.trim(), w: 240 }, false, at); return; }
    const raw = e.dataTransfer.getData('application/x-mv-ref');
    const mid = e.dataTransfer.getData('application/x-mv-media');
    if (!raw && !mid) return;
    e.preventDefault();
    const p = place(at);
    if (raw) {
      const r: StockRef = JSON.parse(raw);
      edit((d) => { d.board.push({ id: uid('b'), kind: 'stock', stock: r, text: r.tags?.join(', '), tags: baseTags(), ...p }); });
    } else edit((d) => { d.board.push({ id: uid('b'), kind: 'media', media: mid, text: mid, tags: baseTags(), ...p }); });
  };

  const searchFrom = (b: BoardItem) => task('Searching stock', async () => {
    const r = await searchAny(provider, plainText(b.text).split(/[.,;]/)[0].slice(0, 80), 'video', 1, 6);
    edit((d) => {
      r.items.forEach((s, i) => d.board.push({ id: uid('b'), kind: 'stock', stock: s, text: plainText(b.text).slice(0, 60), tags: [...b.tags], x: snapTo(b.x + wOf(b) + GAP + (i % 2) * (210 + GAP)), y: snapTo(b.y + Math.floor(i / 2) * 160) }));
    });
  });

  const lyricCards = () => {
    const lines = lyrics.split(/\r?\n/).map((l) => l.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean);
    const have = new Set(board.filter((b) => b.kind === 'lyric').map((b) => b.text));
    const fresh = lines.filter((l) => !have.has(l));
    if (!fresh.length) return;
    edit((d) => { const base = [...d.board]; fresh.forEach((l, i) => { const c = card('lyric', l, ['lyrics'], undefined, base, i); d.board.push({ ...c, x: snapTo(c.x), y: snapTo(c.y) }); }); });
  };

  // ---- selection actions -------------------------------------------------------------------------
  /** Merge the selected text cards into one note (stock/footage/image cards stack underneath it). */
  const combine = () => {
    const sorted = abs(selected.filter((b) => b.kind !== 'group' && b.kind !== 'ref')).sort(reading);
    const texts = sorted.filter(isTextCard);
    const others = sorted.filter((b) => !isTextCard(b));
    if (texts.length + others.length < 2) return;
    const tags = [...new Set(sorted.flatMap((b) => b.tags))];
    const hs = heights();
    const { x0, y0 } = bbox(sorted, hs, widths());
    const allLyrics = texts.length > 0 && texts.every((b) => b.kind === 'lyric');
    const merged: BoardItem | null = texts.length
      ? { id: uid('b'), kind: allLyrics ? 'lyric' : texts.some((b) => b.kind === 'note') ? 'note' : texts[0].kind, text: texts.map((b) => b.text?.trim()).filter(Boolean).join(allLyrics ? '\n' : '\n\n'), tags, x: snapTo(x0), y: snapTo(y0) }
      : null;
    const below = merged ? snapTo(y0 + estH(merged) + GAP) : snapTo(y0);
    const pos = layoutGroups([others], hs, { x: x0, y: below }, widths());
    edit((d) => {
      const drop = new Set(texts.map((b) => b.id));
      d.board = d.board.filter((b) => !drop.has(b.id));
      for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !drop.has(m));
      d.board.forEach((b) => { const p = pos.get(b.id); if (p) { b.x = p.x; b.y = p.y; b.tags = [...new Set([...b.tags, ...tags])]; } });
      if (merged) d.board.push(merged);
    });
    setSelIds([...(merged ? [merged.id] : []), ...others.map((b) => b.id)]);
    flash(`Combined ${texts.length} text card(s)${others.length ? `, stacked ${others.length} clip(s)` : ''} - Ctrl+Z to undo`);
  };

  /** tags live in the text (`#tag`); cards without a text of their own (stock, footage) keep them in the tag list */
  const addTag = (t: string) => {
    const tag = t.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
    if (!tag) return;
    const inText = /^\p{L}[\p{L}\p{N}_/-]*$/u.test(tag);
    edit((d) => d.board.forEach((b) => {
      if (!sel.has(b.id) || b.kind === 'group' || b.kind === 'ref' || cardTags(b).includes(tag)) return;
      if (inText && b.kind !== 'stock' && b.kind !== 'media') b.text = `${(b.text ?? '').trimEnd()}${b.text?.trim() ? ' ' : ''}#${tag}`;
      else b.tags.push(tag);
    }));
  };

  /** AI over the selection: results land next to it (or replace its text cards) and become the new selection. */
  const runAI = async (p: Pick<AiPreset, 'prompt' | 'mode' | 'replace'>) => {
    const src = abs(selected.filter((b) => b.kind !== 'group' && b.kind !== 'ref')).sort(reading);
    if (!src.length || !p.prompt.trim()) return;
    const r = await aiCards(llm, src, p.prompt, p.mode);
    if (!r?.ideas.length) return;
    const hs = heights(), ws = widths();
    const bb = bbox(src, hs, ws);
    const replaced = p.replace ? src.filter(isTextCard) : [];
    const kept = src.filter((b) => !replaced.includes(b));
    const fresh: BoardItem[] = r.ideas.map((i) => ({ id: uid('b'), kind: 'note', text: i.text, tags: i.tags, x: 0, y: 0, source: { model: r.model, at: r.at, prompt: p.prompt.slice(0, 200) } }));
    // replacing: lay out where the selection was (kept clips go after); adding: a new column block to the right
    const origin = p.replace ? { x: bb.x0, y: bb.y0 } : { x: bb.x1 + GAP * 2, y: bb.y0 };
    const cols = Math.max(1, Math.ceil(fresh.length / 6));
    const groups = Array.from({ length: cols }, (_, c) => fresh.slice(c * 6, c * 6 + 6));
    const pos = layoutGroups(p.replace ? [...groups, kept] : groups, hs, origin, ws);
    edit((d) => {
      const drop = new Set(replaced.map((b) => b.id));
      d.board = d.board.filter((b) => !drop.has(b.id));
      for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !drop.has(m));
      d.board.forEach((b) => { const q = pos.get(b.id); if (q && p.replace) { b.x = q.x; b.y = q.y; } });
      fresh.forEach((b) => d.board.push({ ...b, ...pos.get(b.id)! }));
    });
    setSelIds(fresh.map((b) => b.id));
    flash(`${p.replace ? `Replaced ${replaced.length} with` : 'Added'} ${fresh.length} AI card(s) - Ctrl+Z to undo`);
  };

  const toggleGenType = (id: string) => setGenTypes((c) => { const n = c.includes(id) ? c.filter((x) => x !== id) : [...c, id]; try { localStorage.setItem(GEN_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });

  /** AI cards of the chosen types (each its own kind and angle); built on the selection if there is one */
  const generate = async () => {
    if (!genTypes.length && !genText.trim()) return;
    const textCards = board.filter(isTextCard);
    const r = await task('AI: writing cards', async () => {
      const res = await fetch('/api/sheet/board/ask', { method: 'POST', body: JSON.stringify({
        types: genTypes, instruction: genText, count: genCount, provider: llm.provider, model: llm.model, sheet: store.state.project.sheet,
        cards: textCards.map((b) => ({ id: b.id, kind: b.kind, title: b.title, text: b.text, tags: b.tags, links: b.links, pinned: b.pinned })),
        focus: selected.filter(isTextCard).map((b) => b.id),
      }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      return body.cards as { kind: BoardKind; title: string; text: string; tags: string[]; links: string[] }[];
    });
    if (!r?.length) return;
    const at = new Date().toISOString();
    const fresh: BoardItem[] = r.map((c) => ({ id: uid('b'), kind: 'note', title: c.title, text: c.text, tags: c.tags, x: 0, y: 0, source: { model: llm.model ?? llm.provider, at, prompt: (genText || genTypes.join(', ')).slice(0, 200) } }));
    const byTitle = (t: string) => [...board, ...fresh].find((b) => cardLabel(b).toLowerCase() === t.trim().toLowerCase())?.id;
    fresh.forEach((b, i) => { b.links = r[i].links.map(byTitle).filter((x): x is string => !!x && x !== b.id); });
    const hs = heights(), ws = widths();
    const bb = selected.length ? bbox(abs(top(selected)), hs, ws) : board.length ? bbox(abs(top(board)), hs, ws) : null;
    // columns of six, to the right of what it builds on
    const groups = Array.from({ length: Math.ceil(fresh.length / 6) }, (_, c) => fresh.slice(c * 6, c * 6 + 6));
    const pos = layoutGroups(groups, hs, bb ? { x: bb.x1 + GAP * 2, y: bb.y0 } : undefined, ws);
    edit((d) => { fresh.forEach((b) => d.board.push({ ...b, ...pos.get(b.id)! })); });
    setSelIds(fresh.map((b) => b.id));
    setGen(false);
    flash(`Added ${fresh.length} card(s) - Ctrl+Z to undo`);
    requestAnimationFrame(() => fit(fresh.map((b) => ({ ...b, ...pos.get(b.id)! }))));
  };

  // jump to a card from elsewhere (a block's attached card in the lyrics stage, a block on the timeline)
  const reveal = (id: string, startEdit = false) => {
    const c = boardCards(store.state.project, boardId).find((x) => x.id === id);
    const el = ref.current;
    if (!c || !el) return;
    const b = abs([c])[0], r = rects.get(id);
    setSelIds([id]);
    setView((v) => ({ ...v, x: el.clientWidth / 2 - (b.x + (r?.w ?? wOf(b)) / 2) * v.z, y: el.clientHeight / 3 - b.y * v.z }));
    if (startEdit) setEditing(id);
  };
  useEffect(() => {
    const f = (e: Event) => reveal((e as CustomEvent<string>).detail);
    window.addEventListener('mv-board-focus', f);
    return () => window.removeEventListener('mv-board-focus', f);
  }, [boardId]);
  useEffect(() => { if (focus) reveal(focus.id, focus.edit); }, [focus?.n]);

  /** link the selection to its first card (reading order), or unlink them again */
  const linkSel = (on: boolean) => {
    const src = abs(selected.filter((b) => b.kind !== 'group' && b.kind !== 'ref')).sort(reading);
    if (src.length < 2) return;
    const [a, ...rest] = src;
    const ids = new Set(src.map((b) => b.id));
    edit((d) => {
      const get = (id: string) => d.board.find((x) => x.id === id)!;
      if (on) rest.forEach((b) => { const x = get(a.id); x.links = [...new Set([...(x.links ?? []), b.id])]; });
      else d.board.forEach((x) => { if (ids.has(x.id) && x.links) x.links = x.links.filter((l) => !ids.has(l)); });
    });
  };

  const toggleSnap = () => { setSnapOn(!snapOn); ls.set('mv.board.snap', !snapOn); };
  /** is any of this rect on screen */
  const inView = (r: Rect) => {
    const el = ref.current;
    if (!el) return true;
    const x0 = r.x * view.z + view.x, y0 = r.y * view.z + view.y;
    return x0 < el.clientWidth && x0 + r.w * view.z > 0 && y0 < el.clientHeight && y0 + r.h * view.z > 0;
  };
  /** where a link's dot sits: just outside the card, on the side facing `toward` */
  const edgeDot = (r: Rect, toward: { x: number; y: number }) => {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const dx = toward.x - cx, dy = toward.y - cy, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const s = Math.min(r.w / 2 / Math.max(Math.abs(ux), 1e-6), r.h / 2 / Math.max(Math.abs(uy), 1e-6));
    return { x: Math.round(cx + ux * (s + 8)), y: Math.round(cy + uy * (s + 8)) };
  };
  const rectOf = (b: BoardItem): Rect => rects.get(b.id) ?? { x: b.x, y: b.y, w: wOf(b), h: estH(b) };
  const edgesNow = useMemo(() => edges(board), [board]);

  /** where a reference points: open that board and show the card */
  const goToSource = (r: NonNullable<BoardItem['ref']>) => {
    if (r.board !== boardId) pl.open(r.board);
    pl.set({ focus: { id: r.id, n: Date.now() } });
  };
  const renderCard = (b: BoardItem, inGroup: boolean) => {
    if (b.kind === 'ref') {
      const t = refTarget(project, b.ref);
      if (!t || (b.refView ?? 'index') === 'index') {
        return <RefDot key={b.id} b={b} no={refNo.get(b.id) ?? 1} missing={!t} title={t ? cardLabel(t.card) : ''} selected={sel.has(b.id)} inGroup={inGroup}
          onDown={(e) => onCardDown(e, b)} onContext={(e) => openMenu(e, b)} onGo={() => b.ref && goToSource(b.ref)} />;
      }
      // the whole source card, outlined; what is typed into it is written to the source
      const shown: BoardItem = { ...t.card, id: b.id, x: b.x, y: b.y, w: b.w ?? t.card.w, slot: undefined, links: undefined, members: undefined, frames: b.frames };
      return (
        <CardView key={b.id} b={shown} isRef media={shown.kind === 'media' ? media.find((x) => x.id === shown.media) : undefined}
          selected={sel.has(b.id)} dim={false} editing={editing === b.id} allTags={allTags.map(([q]) => q)} inGroup={inGroup}
          onDown={(e) => onCardDown(e, b)} onEdit={(on) => setEditing(on ? b.id : null)}
          onPatch={(fn) => editBoard(t.board, (d) => { const x = d.board.find((q) => q.id === t.card.id); if (x) fn(x as BoardItem); })}
          onResize={(e) => onResize(e, b)} onContext={(e) => openMenu(e, b)} onImageMenu={(e, src) => openMenu(e, b, src)} onPatchOwn={(fn) => editItem(b.id, fn)}
          onLoad={() => setTick((n) => n + 1)} onImage={setZoomImg} />
      );
    }
    return renderPlain(b, inGroup);
  };
  const renderPlain = (b: BoardItem, inGroup: boolean) => (
    <CardView
      key={b.id}
      b={b}
      media={b.kind === 'media' ? media.find((x) => x.id === b.media) : undefined}
      selected={sel.has(b.id)}
      dim={!matches(b)}
      editing={editing === b.id}
      allTags={allTags.map(([t]) => t)}
      inGroup={inGroup}
      onDown={(e) => onCardDown(e, b)}
      onEdit={(on) => setEditing(on ? b.id : null)}
      onPatch={(fn) => editItem(b.id, fn)}
      onResize={(e) => onResize(e, b)}
      onContext={(e) => openMenu(e, b)}
      onImageMenu={(e, src) => openMenu(e, b, src)}
      onLoad={() => setTick((n) => n + 1)}
      onImage={setZoomImg}
    />
  );

  // ---- context menu ---------------------------------------------------------------------------------------------
  const openMenu = (e: React.MouseEvent, b?: BoardItem, img?: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (b && !sel.has(b.id)) setSelIds([b.id]);
    setCtx({ x: e.clientX, y: e.clientY, bg: !b, at: toCanvas(e.clientX - 105, e.clientY - 20), img: b && img ? { id: b.id, src: img, el: (e.currentTarget as HTMLElement).closest('.bc-clip')?.querySelector('video') ?? undefined } : undefined });
  };
  const preset = (mode: string): MenuItem => { const p = AI_PRESETS.find((x) => x.mode === mode)!; return { label: p.label, title: p.prompt, disabled: running, run: () => void runAI(p) }; };
  const menuItems = (): MenuItem[] => {
    if (!ctx) return [];
    if (ctx.img) {
      const { id, src } = ctx.img;
      const list = cardImages(byId.get(id) ?? { text: '' });
      const i = list.indexOf(src);
      const move = (to: number) => setImages(id, (l) => { const n = l.filter((q) => q !== src); n.splice(to, 0, src); return n; });
      const frame = (asCard: boolean) => async () => {
        const v = ctx.img!.el ?? (document.querySelector(`[data-id="${id}"] video`) as HTMLVideoElement | null);
        if (!v) return;
        try {
          const path = await grabFrame(v, src);
          if (asCard) {
            const c = byId.get(id);
            const [card] = await imageCards([await (await fetch(imageUrl(path))).blob()], { x: snapTo((c?.x ?? 0) + wOf(c ?? {}) + 20), y: c?.y ?? 0 }, baseTags());
            pasteCards([{ ...card, text: `![](${path})` }]);
            flash('Frame saved as a new card - Ctrl+Z to undo');
          } else {
            setImages(id, (l) => { const n = l.slice(); n.splice(Math.max(0, n.indexOf(src)) + 1, 0, path); return n; });
            flash('Frame added after the clip - Ctrl+Z to undo');
          }
        } catch (e: any) { flash(`frame not saved: ${e?.message ?? e}`); }
      };
      return [
        ...(isVideoSrc(src) ? [
          { label: 'Grab this frame', icon: <L.Camera />, title: 'save the frame shown now (scrub the clip first) as a picture on this card', run: frame(false) },
          { label: 'Frame as new card', icon: <L.ImagePlus />, run: frame(true) },
          { sep: true } as MenuItem,
        ] : []),
        { label: 'Make main', icon: <L.Star />, disabled: i <= 0, title: 'show this picture first, big', run: () => { move(0); showImage(id, src); } },
        { label: 'Move left', icon: <L.ArrowLeft />, disabled: i <= 0, run: () => move(i - 1) },
        { label: 'Move right', icon: <L.ArrowRight />, disabled: i < 0 || i >= list.length - 1, run: () => move(i + 1) },
        { sep: true },
        { label: 'Delete image', icon: <L.Trash2 />, danger: true, title: 'takes it off the card (the file stays in ideas/)', run: () => setImages(id, (l) => l.filter((q) => q !== src)) },
      ];
    }
    if (ctx.bg) {
      return [
        { label: 'New card here', icon: <L.Plus />, run: () => add({ kind: 'note', text: '' }, true, ctx.at) },
        { label: 'Add images…', icon: <L.ImagePlus />, run: () => files.current?.click() },
        { label: 'Select all', icon: <L.BoxSelect />, hint: 'Ctrl+A', run: () => setSelIds(board.filter(matches).map((b) => b.id)) },
        { label: 'Fit all in view', icon: <L.Maximize2 />, run: () => fit() },
      ];
    }
    const cards = selected.filter((b) => b.kind !== 'group');
    const groups = selected.filter((b) => b.kind === 'group');
    const texts = cards.filter(isTextCard);
    const one = selected.length === 1 ? selected[0] : undefined;
    const others = boardList.filter((b) => b.id !== boardId);
    const out: MenuItem[] = [];
    const refs = selected.filter((b) => b.kind === 'ref');
    if (refs.length) {
      const show = (v: 'index' | 'card') => edit((d) => d.board.forEach((x) => { if (x.kind === 'ref' && sel.has(x.id)) { x.refView = v; if (v === 'card' && !x.w) { const t = refTarget(store.state.project, x.ref); if (t?.card.w) x.w = t.card.w; } } }));
      out.push({ label: 'Show as', icon: <L.Eye />, sub: [
        { label: 'Index', icon: <L.CircleDot />, hint: 'a numbered dot', on: refs.every((r) => (r.refView ?? 'index') === 'index'), run: () => show('index') },
        { label: 'Card', icon: <L.SquareStack />, hint: 'the whole card', on: refs.every((r) => r.refView === 'card'), run: () => show('card') },
      ] });
      if (refs.length === 1 && refs[0].ref) out.push({ label: 'Go to the source', icon: <L.CornerUpLeft />, run: () => goToSource(refs[0].ref!) });
      out.push({ label: 'Make it a copy', icon: <L.CopyPlus />, title: 'replace the reference with an independent copy of the card', run: () => {
        const made: BoardItem[] = [];
        for (const r of refs) { const t = refTarget(store.state.project, r.ref); if (t) made.push({ ...unpackCards(packCards([t.card]), { x: 0, y: 0 })[0], x: r.x, y: r.y }); }
        const gone = new Set(refs.map((r) => r.id));
        edit((d) => { d.board = d.board.filter((x) => !gone.has(x.id)); for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !gone.has(m)); d.board.push(...made); });
        setSelIds(made.map((m) => m.id));
      } });
      out.push({ sep: true });
    }
    if (one && one.kind !== 'group' && one.kind !== 'media') out.push({ label: 'Edit', icon: <L.Pencil />, hint: 'Enter', run: () => setEditing(one.id) });
    if (one?.kind === 'group') {
      out.push({ label: 'Label…', icon: <L.Pencil />, hint: 'Enter', run: () => setEditing(one.id) });
      out.push({ label: 'Layout', icon: <L.LayoutPanelLeft />, sub: GROUP_LAYOUTS.map((l) => ({ label: l.label, icon: l.id === 'v' ? <L.Rows3 /> : l.id === 'h' ? <L.Columns3 /> : <L.LayoutGrid />, on: (one.layout ?? 'v') === l.id, run: () => setLayout(l.id) })) });
    }
    if (cards.length) out.push({ label: 'Pin to AI', icon: <L.Pin />, title: 'keep these cards in the AI panel\'s conversation: their text goes with every message, their pictures can be edited', run: () => { pin(...cards.map((c) => ({ k: 'card' as const, board: boardId, id: c.id }))); openAI(); } });
    if (cards.length) out.push({ label: 'Group', icon: <L.SquareDashed />, hint: 'Ctrl+G', title: 'a border around the selected cards, laid out for you', run: makeGroup });
    if (groups.length) out.push({ label: 'Ungroup', icon: <L.Ungroup />, hint: 'Ctrl+Shift+G', title: 'remove the border; the cards stay where they are', run: ungroup });
    out.push({ sep: true });
    if (cards.length > 1) {
      out.push({ label: 'Combine', icon: <L.Merge />, title: 'merge the text cards into one; clips stack underneath', run: combine });
      out.push({ label: 'Link to the first', icon: <L.Link />, title: 'draw links from the first card (reading order) to the others — shots link to the characters, locations and styles that feed their prompt', run: () => linkSel(true) });
      out.push({ label: 'Unlink', icon: <L.Unlink />, run: () => linkSel(false) });
    }
    if (cards.length) out.push({ input: 'add a #tag…', icon: <L.Tag />, onSubmit: addTag });
    if (cards.length && others.length) {
      out.push({ label: 'Send to board', icon: <L.SendHorizontal />, sub: (['copy', 'move'] as const).map((m) => ({ label: m === 'copy' ? 'Copy to' : 'Move to', icon: m === 'copy' ? <L.Copy /> : <L.MoveRight />, sub: others.map((o) => ({ label: o.name, run: () => { const n = sendCards(selIds, boardId, o.id, m === 'copy'); flash(`${m === 'copy' ? 'Copied' : 'Moved'} ${n} card(s) to ${o.name} - Ctrl+Z to undo`); } })) })) });
    }
    if (texts.length) {
      out.push({ label: 'AI', icon: <L.Sparkles />, sub: [preset('split'), { ...preset('merge'), disabled: running || cards.length < 2 }, preset('shotlist'), preset('prompts'), preset('characters'), preset('locations'), { sep: true }, { label: 'Prompt…', icon: <L.MessageSquare />, run: () => setAsk(true) }] });
    }
    out.push({ sep: true });
    if (one && one.kind !== 'group' && isTextCard(one)) {
      out.push({ label: one.pinned ? 'Unpin from the lyrics AI' : 'Pin for the lyrics AI', icon: <L.Pin />, title: 'pinned cards are always given to the lyrics AI as context', run: () => editItem(one.id, (x) => { x.pinned = !x.pinned || undefined; }) });
      if (inLyrics && selBlock) out.push({ label: 'Attach to the selected block', icon: <L.Paperclip />, run: () => attachCard(selBlock, one.id) });
      if (inLyrics && curVersion) out.push({ label: 'Mark as about this version', icon: <L.GitCommitHorizontal />, run: () => markCardVersion(one.id, curVersion) });
    }
    if (one && isTextCard(one) && plainText(one.text)) out.push({ label: 'Search stock footage', icon: <L.Search />, run: () => void searchFrom(one) });
    out.push({ label: 'Duplicate', icon: <L.CopyPlus />, hint: 'Ctrl+D', run: () => duplicate() },
    { label: 'Duplicate as reference', icon: <L.CopyPlus />, hint: 'Ctrl+Shift+D', run: () => duplicate(true) });
    out.push({ label: 'Zoom to selection', icon: <L.Maximize2 />, run: () => fit(selected) });
    out.push({ sep: true });
    out.push({ label: groups.length && !cards.length ? 'Delete group (keeps the cards)' : 'Delete', icon: <L.Trash2 />, hint: 'Del', danger: true, run: () => remove(new Set(selIds), 'card(s)') });
    return out;
  };

  const scope = top(selected).length ? top(selected) : top(board);
  const bar = (
    <div className="board-bar">
      <button onClick={() => add({ kind: 'note', text: '' }, true)} title="a new card (or double-click the canvas where you want it)"><L.Plus /> Card</button>
      <button onClick={() => files.current?.click()} title="add images — or just paste or drop them on the canvas"><L.ImagePlus /> Images</button>
      <input ref={files} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) void pasteImages(fs, centre()); }} />
      <button className={gen ? 'on' : ''} onClick={() => setGen(!gen)} title="have the AI write cards of the kinds you pick — ideas, characters, locations, shot lists …"><L.Sparkles /> Generate</button>
      {embedded ? <button onClick={lyricCards} disabled={!lyrics.trim()} title="one card per lyric line from the brief"><L.Plus /> Lyric lines</button> : null}
      <button onClick={() => setShowMedia(!showMedia)} className={showMedia ? 'on' : ''}>Footage…</button>
      <input placeholder="filter…" value={fText} onChange={(e) => pl.set({ text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} style={{ width: 90 }} />
      <span className="grow" />
      {note ? <span className="dim board-note">{note}</span> : null}
      <label className="chk" title="snap cards to the 20px grid while dragging (hold Alt for free placement)"><input type="checkbox" checked={snapOn} onChange={toggleSnap} /> snap</label>
      <span className="zoom dim" title="ctrl+wheel to zoom, wheel / middle-drag / space+drag to pan">{Math.round(view.z * 100)}%</span>
      <button onClick={() => fit(selected.length ? selected : undefined)} title={selected.length ? 'zoom to the selection' : 'fit all cards in view'}><L.Maximize2 /></button>
      {embedded ? <button onClick={() => { pl.open(MAIN); store.set({ mode: 'plan' }); }} title="open this board in the Plan stage — more room, more boards, the blocking timeline"><L.PanelsTopLeft /> Plan</button> : null}
      <div className="menu-wrap">
        <button className={menu === 'clean' ? 'on' : ''} onClick={() => setMenu(menu === 'clean' ? null : 'clean')} title={top(selected).length ? 'tidy / clean up the selected cards' : 'tidy and clean up the board'}><L.LayoutGrid /> Tidy{top(selected).length ? ` (${top(selected).length})` : ''} <L.ChevronDown /></button>
        {menu === 'clean' ? <CleanupMenu board={scope} scoped={top(selected).length > 0} matches={matches} filtering={!!(fTags.length || fText)} close={() => setMenu(null)} arrange={arrange} remove={remove} /> : null}
      </div>
      {trail}
    </div>
  );

  return (
    <div className={`board ${embedded ? 'embedded' : 'plan-canvas'}`} ref={wrap}>
      {slot ? createPortal(bar, slot) : bar}
      {gen ? (
        <div className="selbar gen">
          <div className="row">
            <b>Generate</b>
            {GEN_TYPES.map((t) => (
              <button key={t.id} className={genTypes.includes(t.id) ? 'on' : ''} onClick={() => toggleGenType(t.id)} title={t.hint}>{t.label}</button>
            ))}
          </div>
          <div className="row">
            <input style={{ flex: 1, minWidth: 160 }} value={genText} placeholder={selected.length ? `a direction — builds on the ${selected.length} selected card(s)` : 'optional direction — e.g. “darker, more intimate” or “something about leaving a city”'}
              onChange={(e) => setGenText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void generate(); }} />
            <label className="chk" title="cards per type">× <input type="number" min={1} max={12} value={genCount} style={{ width: 44 }} onChange={(e) => setGenCount(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} onKeyDown={(e) => e.stopPropagation()} /></label>
            <button className="accent" disabled={running || (!genTypes.length && !genText.trim())} onClick={() => void generate()}>{running ? 'writing…' : 'Generate'}</button>
            <button onClick={() => setGen(false)}><L.X /></button>
          </div>
          <BriefBox />
        </div>
      ) : null}
      {ask && selected.length ? <AskPanel count={selected.length} running={running} onAI={(p) => void runAI(p)} close={() => setAsk(false)} /> : null}
      {embedded && allTags.length ? (
        <VResize id="board.tags" def={56} min={26} max={400} scroll className="flat"><div className="tagbar">
          {allTags.slice(0, 40).map(([t, n]) => (
            <span key={t} className={`chip ${fTags.includes(t) ? 'on' : ''}`} onClick={() => pl.set({ tags: fTags.includes(t) ? fTags.filter((x) => x !== t) : [...fTags, t] })}>{t} <i>{n}</i></span>
          ))}
          {fTags.length ? <span className="chip clear" onClick={() => pl.set({ tags: [] })}>clear</span> : null}
        </div></VResize>
      ) : null}
      {showMedia ? (
        <VResize id="board.media" def={150} min={60} max={800} scroll className="flat"><div className="board-media">
          {media.map((m) => (
            <div key={m.id} className="thumb" draggable onDragStart={(e) => e.dataTransfer.setData('application/x-mv-media', m.id)} onDoubleClick={() => add({ kind: 'media', media: m.id, text: m.id })} title={`${m.src} — drag onto the board · right-click for options`}
              onContextMenu={(e) => { e.preventDefault(); store.set({ footMenu: { x: e.clientX, y: e.clientY, ref: mediaRef(m) } }); }}>
              {m.thumb ? <img src={'/' + m.thumb.split('/').map(encodeURIComponent).join('/')} /> : null}
              <span>{m.id}</span>
            </div>
          ))}
        </div></VResize>
      ) : null}
      <div
        className={`board-canvas ${snapOn ? 'snap' : ''} ${over ? 'over' : ''}`}
        ref={ref}
        tabIndex={0}
        onMouseDown={onBgDown}
        onContextMenu={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('board-world')) openMenu(e); }}
        onDoubleClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('board-world')) add({ kind: 'note', text: '' }, true, toCanvas(e.clientX - 105, e.clientY - 14)); }}
        onMouseMove={(e) => { hover.current = { x: e.clientX, y: e.clientY }; }}
        onMouseLeave={() => { hover.current = null; }}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={() => { spaceDown.current = false; ref.current?.classList.remove('panning'); }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${GRID * view.z}px ${GRID * view.z}px` }}
      >
        <div className="board-world" ref={worldRef} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          <svg className="board-links" width={1} height={1}>
            {edgesNow.map(([a, b]) => {
              const A = byId.get(a)!, B = byId.get(b)!;
              const ra = rectOf(A), rb = rectOf(B);
              const hit = sel.has(a) || sel.has(b);
              const va = inView(ra), vb = inView(rb);
              const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 }, cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
              const da = edgeDot(ra, cb), db = edgeDot(rb, ca);
              // both ends on screen: the line. One end off screen: it folds into a dot beside the card that is still here.
              const from = va && !vb ? da : !va && vb ? db : ca;
              const d = va && vb ? `M ${ca.x} ${ca.y} L ${cb.x} ${cb.y}` : `M ${from.x} ${from.y} L ${from.x} ${from.y}`;
              return (
                <g key={`${a}${b}`}>
                  <path d={d} style={{ d: `path("${d}")` } as React.CSSProperties} className={hit ? 'hit' : ''} />
                  <LinkDot at={da} on={va && !vb} hit={hit} title={cardLabel(B)} onGo={() => reveal(b)} />
                  <LinkDot at={db} on={vb && !va} hit={hit} title={cardLabel(A)} onGo={() => reveal(a)} />
                </g>
              );
            })}
          </svg>
          {board.filter((g) => g.kind === 'group').map((g) => (
            <GroupView key={g.id} b={g} selected={sel.has(g.id)} editing={editing === g.id} over={dropGroup === g.id}
              onDown={(e) => onCardDown(e, g)} onEdit={(on) => setEditing(on ? g.id : null)} onPatch={(fn) => editItem(g.id, fn)}
              onResize={(e) => onResize(e, g)} onContext={(e) => openMenu(e, g)} onLayout={() => setTick((n) => n + 1)}>
              {(g.members ?? []).map((id) => byId.get(id)).filter((c): c is BoardItem => !!c && c.kind !== 'group').map((b) => renderCard(b, true))}
            </GroupView>
          ))}
          {board.filter((b) => b.kind !== 'group' && !parent.has(b.id)).map((b) => renderCard(b, false))}
          {marquee ? <div className="marquee" style={{ left: marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0 }} /> : null}
        </div>
        {!board.length ? (
          <div className="hint pad board-empty">
            {embedded
              ? 'Empty board. “Suggest ideas” in the Brief tab adds AI ideas here; pin stock from shots; add notes and lyric lines.'
              : 'Empty board. Add a card (Add ▾), paste an image or text (Ctrl+V), drop image files here, or have the AI write cards (Generate). Type #tags inside text to tag it. Right-click for more.'}
            {' '}Drag on empty space to select several cards.
          </div>
        ) : null}
        {over ? <div className="board-drop"><L.ImagePlus /> drop images or cards</div> : null}
      </div>
      {pp ? (
        <div className="paste-pop" style={{ left: pp.sx, top: pp.sy }} onMouseDown={(e) => e.stopPropagation()}>
          <button autoFocus onClick={() => pasteAs('copy')} title="independent copies (Enter)"><L.Copy /> copy</button>
          <button disabled={!pp.canRef} onClick={() => pasteAs('ref')} title={pp.canRef ? 'numbered dots that stand for the originals; show one as the card to edit the original from here (R)' : 'the copied cards are no longer in this project'}><L.CircleDot /> reference</button>
          <button disabled={!pp.canLink} onClick={() => pasteAs('link')} title={pp.canLink ? 'link the selected cards to the copied ones (L)' : 'select the card(s) to link, on the board the cards were copied from'}><L.Link /> link</button>
        </div>
      ) : null}
      {ctx ? <ContextMenu x={ctx.x} y={ctx.y} items={menuItems()} close={() => setCtx(null)} /> : null}
      {zoomImg ? <Lightbox src={zoomImg} onClose={() => setZoomImg(null)} onGrab={(p) => {
        const c = board.find((x) => cardImages(x).includes(zoomImg));
        if (c) { setImages(c.id, (l) => { const n = l.slice(); n.splice(Math.max(0, n.indexOf(zoomImg)) + 1, 0, p); return n; }); flash('Frame added after the clip - Ctrl+Z to undo'); }
      }} /> : null}
    </div>
  );
};

/** the dot a link folds into when the card at its other end is out of view; click to go there */
const LinkDot: React.FC<{ at: { x: number; y: number }; on: boolean; hit: boolean; title: string; onGo: () => void }> = ({ at, on, hit, title, onGo }) => (
  <circle cx={at.x} cy={at.y} r={on ? 4.5 : 0} style={{ r: on ? 4.5 : 0, pointerEvents: on ? 'auto' : 'none' } as React.CSSProperties} className={`link-dot ${hit ? 'hit' : ''}`}
    onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onGo(); }}><title>{`linked to ${title} — click to go there`}</title></circle>
);

/** the director brief and look: what the video is about — sent along with every Generate / "AI" run on cards */
const BriefBox: React.FC = () => {
  const prompt = useStore((s) => s.project.storyboard?.brief.prompt ?? '');
  const style = useStore((s) => s.project.storyboard?.brief.style ?? '');
  const set = (k: 'prompt' | 'style') => (e: React.ChangeEvent<HTMLTextAreaElement>) => store.editSB((d) => { d.brief[k] = e.target.value; }, `brief.${k}`);
  return (
    <details className="brief-box">
      <summary title="sent to the AI with every card generation">Director brief{prompt || style ? <span className="dim"> · {(prompt || style).slice(0, 60)}</span> : <span className="dim"> · not written yet</span>}</summary>
      <textarea rows={3} value={prompt} onChange={set('prompt')} onKeyDown={(e) => e.stopPropagation()} placeholder="What's the video about? Story, characters, places, the feeling it should leave…" />
      <textarea rows={2} value={style} onChange={set('style')} onKeyDown={(e) => e.stopPropagation()} placeholder="Look & style: golden hour, 16mm grain, teal/orange, slow motion, handheld…" />
    </details>
  );
};
