// The Plan canvas: a free board of cards (notes, shots, characters, locations, styles, images, footage).
//   drag on empty space = box-select · wheel / middle-drag / space+drag = pan · ctrl+wheel = zoom
//   click / shift+click = select / toggle · drag a selected card = move the whole selection (snaps to the grid; Alt = free)
//   right-click = everything else (group, combine, link, tag, send to a board, AI …) · Del = delete · Ctrl+A = approve (nothing selected: select all) · Ctrl+J = reject
//   drag any edge of a card to resize it (a text card's height can be set by hand) · + / - = bigger / smaller content (nothing selected: zoom)
//   arrows = go to the next card · shift+arrows = move · alt+arrows = resize · Esc = clear · Enter = edit · Ctrl+C / X / V / D = copy, cut, paste, duplicate (right of it; Shift = as reference) · Ctrl+G / Ctrl+Shift+G = group / ungroup
//   paste an image (or drop files) = image cards, or more images in the selected card · #tag in text = tag
//   drag cards onto a board in the side panel to move them there (Alt = copy) · groups lay their cards out vertically, horizontally or wrapped
//   frames: draw one with the toolbar button, or Ctrl+F / right-click → Frame selection · click it to select it, then drag its
//   label to move it with what is in it · resizing moves only its bounds; what lies outside is scrolled to · the space
//   inside a frame is like the board's own, selected or not (drag = box-select)
// One component serves every board (`boardId`); `embedded` is the lyrics drawer, which shows the default board.
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { uid } from '../../core/project';
import { labelsOf, type Labels } from '../../core/boardCheck';
import { cardLabel, edges } from '../../core/lyricBoard';
import { placeCards } from '../../core/place';
import {
  across, asShown, baseTextSize, bbox, BOARD_LAYOUTS, boardCards, boardLayout, FLOW_GAP, flowKids, flowsOf, insertCards, nextInFlow, release, ROOT, siblingW, WRAP_W, type Flow, boardExists, cardFiles, cardImages, boardsOf, cardsAsText, cardTags, CLIP_MIME, commonFrame, enclosingFrame, fitBlock, packFromHtml, estH, FRAME_H, FRAME_MIN_H, FRAME_MIN_W, FRAME_W, frameMap, GRID, GROUP_LAYOUTS, GROUP_W, holderMap, holdersOf, IMAGE_EXT, imageUrl, isAudioSrc, isBox, isVideoSrc, inlineTags, layoutGroups, MAIN, outermost, packCards, pageOwners, pictureOnly, parentMap, parsePack, picsBeside, plainText, reading, refCards, refNumbers, refTarget, setFrame, shiftCards, showsText, snapTo, stepTextSize, TEXT_MAX, TEXT_MIN, textSizeOf, unpackCards, wOf, withImages, withMembers, sectionOfRef, TIMELINE, SECTIONS_MIME, isBlock, blockName, sectionColor, statusOf, type Status,
} from '../../core/plan';
import { awaitsVerdict, canJudge, generatedFiles, takeOf, verdictOf, verdictState, type Verdict } from '../../core/gen';
import { sheetToText } from '../../core/sheet';
import type { BoardItem, BoardKind } from '../../core/types';
import { VResize } from '../Resizer';
import { aiCards, card, task } from '../mediaActions';
import { useZoomTarget } from '../viewZoom';
import { useLLM } from '../usePersist';
import { fmtTime, store, useStore } from '../store';
import { boardView, saveViewSoon } from '../viewState';
import { attachCard, markCardVersion } from '../lyrics/actions';
import { pasteDawBlocks } from '../daw/clipboard';
import { lx } from '../lyrics/state';
import { AI_PRESETS, AskPanel, CleanupMenu, isTextCard, type AiPreset } from './Bars';
import { CardLabels, CardView, GroupView, naturalHeight, RefDot, showImage, type Edge } from './Card';
import { BadRefsButton } from './BadRefs';
import { ContextMenu, type MenuItem } from './Menu';
import { openAI } from './AIPanel';
import { Lightbox } from './Lightbox';
import { pin, pinsFor } from './ai';
import { copyImage, editBoard, flowPlace, sectionBlocks, setBoardLayout, GLOBAL_HINT, LOCAL_HINT, grabFrame, imageCards, isImageFile, mediaDirItem, makePages, setReach, pageFromSelection, sendCards, unmakePage, uploadImage, writeCards } from './actions';
import { carry, makeSpring, offerCanvas, springTarget } from './carry';
import { FrameView } from './Frame';
import { clearMarks, cycleStatus, setStatus, STATUS_ICON } from './Status';
import { VERDICT_ICON } from './gen/VerdictBar';
import { blockStates, makeMain, unmark, type Asset } from './blocks';
import { copyVideoFrame } from '../videoFrame';
import { drawer, frameSeen, intoFrame, scrollIn, seenBoard, showInFrames, takeOff } from './frames';
import { canvasView, pl, usePlan } from './state';
import { cropName, findGrid, loadImage as loadPic, saveCrop } from './imageOps';
import { putPictures } from './tools';
import { showJob } from './gen/Dialogs';
import { takeBarWish } from './gen/state';
import { BatchDialog } from './gen/BatchDialog';
import { sendFromCard } from './gen/PendingCard';
import { discardProposal, reviewProposals } from './gen/proposal';
import { useBatch } from './gen/batch';
import { dismissGen } from '../jobs';
import { skillItems } from './skills/menu';
import { openSkills, refreshSkills, useSkills } from './skills/state';
import { GenerateBar, type Placer } from './gen/GenerateBar';
import { foldBoard, NO_FOLDING, pile, tallyCount, tallyText, type Folding } from '../../core/boardFold';
import { folds, useFolds } from './folds';
import { markSeen, newsOn, useNews } from './news';
import { OutlineView } from './Outline';
import { getSetting, useSetting } from '../settingsStore';
import { checkAgain, GEN_W, runAgain, stopJob, cardById } from './gen/watch';
import { askFootage } from './gen/FootagePop';
import { goToCard } from './gen/goto';
import { goToGenerator } from './gen/origin';
import { addCardsToFootage, addToTimeline, isLooseFile, moveFootage, movePicturesToFootage, placeInEditor, toggleVerdict } from './gen/verdict';
import './plan.css';
import './gen/gen.css';
import { wheelZoom } from '../wheelZoom';

// stable fallback: a fresh [] per selector call makes useSyncExternalStore loop forever
const NO_ITEMS: BoardItem[] = [];
const useSyncLx = <T,>(f: (s: ReturnType<typeof lx.get>) => T): T => useSyncExternalStore(lx.subscribe, () => f(lx.get()));

/** `list` again, or the one handed out last time when it holds the same things (so what is memoised on it stays put) */
function useSame<T>(list: T[]): T[] {
  const last = useRef(list);
  if (last.current !== list && !(last.current.length === list.length && last.current.every((x, i) => x === list[i]))) last.current = list;
  return last.current;
}
function useSameMap<K, V>(map: Map<K, V>): Map<K, V> {
  const last = useRef(map);
  if (last.current !== map && !(last.current.size === map.size && [...map].every(([k, v]) => last.current.has(k) && last.current.get(k) === v))) last.current = map;
  return last.current;
}

/** a reference as the card it shows: the same object while neither changes (what a memoised card is compared by) */
const shown = new WeakMap<BoardItem, WeakMap<BoardItem, BoardItem>>();
function shownMemo(ref: BoardItem, card: BoardItem): BoardItem {
  let m = shown.get(ref);
  if (!m) shown.set(ref, (m = new WeakMap()));
  let v = m.get(card);
  if (!v) m.set(card, (v = asShown(ref, card)));
  return v;
}
const labelSets = new WeakMap<BoardItem[], Labels>();
const labelsMemo = (cards: BoardItem[]) => { let v = labelSets.get(cards); if (!v) labelSets.set(cards, (v = labelsOf(cards))); return v; };

const GAP = GRID;
/** how far out the board can be zoomed */
const MIN_Z = 0.03;
/** the board's own empty space: the world, or the gaps of its own layout */
const isBgEl = (t: HTMLElement) => t.classList.contains('board-world') || t.classList.contains('bflow-root');
/** a card with nothing written in it: no words, no title, no picture */
const isBlankCard = (b: BoardItem) => !plainText(b.text) && !b.title?.trim() && cardFiles(b).length === 0 && !b.media;
type Rect = { x: number; y: number; w: number; h: number };
/** a measured card: where it is, and the part of that which its frames let through (null: scrolled out of sight) */
type Measured = Rect & { vis: Rect | null };
const same = (a: Rect | null, b: Rect | null) => (!a || !b ? a === b : Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);
const meet = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};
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
  const boardList = useMemo(() => boardsOf(project).map((b) => ({ id: b.id, name: b.name, global: b.global, local: b.local })), [project.plan?.main?.board, plan]);
  const { global = false, local = false } = boardList.find((b) => b.id === boardId) ?? {};
  /** this board is a page: the card that opens it (its heading here) and the board it is on */
  const owner = useMemo(() => pageOwners(project).get(boardId), [project.plan?.main?.board, plan, boardId]);
  const headCard = owner?.card;
  const sheet = useStore((s) => (embedded ? s.project.sheet : undefined));
  const lyrics = useMemo(() => (sheet ? sheetToText(sheet) : ''), [sheet]);
  const media = useStore((s) => s.media);
  const busy = useStore((s) => s.busy);
  const inLyrics = useStore((s) => s.mode === 'lyrics');
  const skills = useSkills();
  const [llm] = useLLM('plan'); // the card tools' model (Settings → AI → Models)
  const selIds = usePlan((s) => s.sel);
  const fTags = usePlan((s) => s.tags);
  const fAny = usePlan((s) => s.any);
  const fText = usePlan((s) => s.text);
  const fVerdicts = usePlan((s) => s.verdicts);
  const focus = usePlan((s) => s.focus);
  const [view, setView] = useState(() => (boardId === MAIN ? boardView.current : loadView(boardId)));
  useEffect(() => {
    if (boardId === MAIN) { boardView.current = view; saveViewSoon(); }
    else try { localStorage.setItem(viewKey(boardId), JSON.stringify(view)); } catch { /* ignore */ }
  }, [view]);
  const [editing, setEditing] = useState<string | null>(null);
  // opening a written result takes its generation out of the Jobs panel (pictures and clips: when viewed, Lightbox.tsx)
  useEffect(() => {
    const job = editing ? cardById(editing)?.source?.job : undefined;
    if (job && store.state.gens.some((g) => g.id === job && g.what === 'text')) dismissGen([job]);
  }, [editing]);
  /** cards made to be typed into: discarded if their edit ends with nothing in them */
  const drafts = useRef(new Set<string>());
  const prevEdit = useRef<string | null>(null);
  const [showMedia, setShowMedia] = useState(false);
  const [menu, setMenu] = useState<null | 'clean'>(null);
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; bg: boolean; at: { x: number; y: number }; frame?: string; img?: { id: string; src: string; el?: HTMLVideoElement } } | null>(null);
  const [ask, setAsk] = useState(false);
  /** the little question after pasting cards: as a copy, a reference or a link */
  const [pp, setPp] = useState<null | { pack: ReturnType<typeof parsePack> & object; at: { x: number; y: number }; sx: number; sy: number; canRef: boolean; canLink: boolean }>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [snapOn, setSnapOn] = useState(() => ls.get('mv.board.snap', true));
  const [gen, setGen] = useState(false);
  /** the picture or clip open full screen, and the card it was opened on: the arrow keys step through those beside it */
  const [zoomImg, setZoomImg] = useState<{ src: string; card: string } | null>(null);
  const [rects, setRects] = useState<Map<string, Measured>>(new Map());
  /** cards in hand: out of every auto layout until they are let go */
  const [loose, setLoose] = useState<ReadonlySet<string> | null>(null);
  /** where cards let go now would go in an auto layout: the line that shows it */
  const [dropLine, setDropLine] = useState<Rect | null>(null);
  /** the frame tool: the next drag on the canvas draws a frame */
  const [framing, setFraming] = useState(false);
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
  // when an edit ends the keys go back to the board (unless something else was clicked into), so F2 / arrows / Del work
  // again; and a draft card whose edit ends with nothing written in it goes
  useEffect(() => {
    const was = prevEdit.current;
    prevEdit.current = editing;
    // (a tick later: while the field is blurring, the focus has not landed on what was clicked yet)
    if (was && !editing) setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) ref.current?.focus({ preventScroll: true }); });
    if (!was || was === editing || !drafts.current.has(was)) return;
    drafts.current.delete(was);
    const c = board.find((x) => x.id === was);
    if (!c || c.kind !== 'note' || !isBlankCard(c)) return;
    edit((d) => { d.board = d.board.filter((x) => x.id !== was); for (const g of d.board) if (g.members) g.members = g.members.filter((m) => m !== was); });
    setSelIds((s) => s.filter((id) => id !== was));
  }, [editing]);

  useEffect(() => () => { if (embedded) pl.set({ sel: [] }); }, []);
  const selected = useMemo(() => board.filter((b) => sel.has(b.id)), [board, sel]);
  const parent = useMemo(() => parentMap(board), [board]);
  const refNo = useMemo(() => refNumbers(project), [project.plan?.main?.board, project.plan]);
  const byId = useMemo(() => new Map(board.map((b) => [b.id, b])), [board]);
  /** what a [[mention]] on this board can point at */
  const labels = useSameMap(useMemo(() => labelsOf(board), [board]));
  /** member id → the group or frame it is directly in */
  const held = useMemo(() => holderMap(board), [board]);
  const framed = useMemo(() => frameMap(board), [board]);
  /** the board's own auto layout, and how each frame lays out what is in it (core/plan.ts) */
  const rootLayout = boardLayout(project, boardId);
  const flows = useMemo(() => flowsOf(board, rootLayout, loose ?? undefined), [board, rootLayout, loose]);
  /** placed by a container's layout (a group, a frame or the board): its x / y are not where it is */
  const placedHere = (id: string) => flows.placed.has(id);
  /** cards with their canvas position as drawn (cards in a group are placed by the group, those in a frame move with its scroll) */
  const abs = (xs: BoardItem[]) => { const at = drawer(board, rects); return xs.map((b) => { const p = at(b); return p.x === b.x && p.y === b.y ? b : { ...b, ...p }; }); };
  /** those of `xs` that are not inside another of them */
  const top = (xs: BoardItem[]) => { const set = new Set(outermost(xs.map((b) => b.id), board)); return xs.filter((b) => set.has(b.id)); };
  const running = !!busy && !busy.startsWith('⚠');

  // ---- what is folded away (core/boardFold.ts, folds.ts) and what is new (news.ts) ------------------------------------
  const foldFinished = useSetting('plan.foldFinished'), tuck = useSetting('plan.tuckTakes'), short = useSetting('plan.shortTexts');
  useState(() => folds.enter(boardId, board, media, foldFinished)); // (once: finished shots fold as the board is opened)
  const foldState = useFolds(boardId);
  /** a filter shows what it finds: nothing is folded while one is on */
  const filtering = !!(fTags.length || fText || fVerdicts.length);
  const foldedWas = useRef<Folding>(NO_FOLDING);
  const folding = useMemo(() => {
    if (loose) return foldedWas.current; // (nothing opens or closes under cards in hand)
    return (foldedWas.current = filtering || foldState.all ? { ...NO_FOLDING, short: foldState.all || !short ? NO_FOLDING.short : foldBoard(board, { shut: new Set(), open: foldState.open, tuck: false, short }).short }
      : foldBoard(board, { shut: folds.shutNow(foldState, board, media), open: foldState.open, tuck, short }));
  }, [board, media, foldState, filtering, tuck, short, loose]);
  const isHidden = (id: string) => folding.hidden.has(id);
  const everyNews = useNews();
  const news = everyNews[boardId] ?? newsOn(boardId);
  const fresh = useMemo(() => board.filter((b) => news[b.id]), [board, news]);
  const [outline, setOutline] = useState(false);

  const flash = (m: string) => { setNote(m); setTimeout(() => setNote((n) => (n === m ? null : n)), 4000); };

  // Native, non-passive wheel listener: React's onWheel is passive, so it can't stop the browser's ctrl+wheel page zoom.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let panned = 0;
    const onWheel = (e: WheelEvent) => {
      // over the text of a card with a set height the wheel scrolls the text, over a frame with more than it shows, the
      // frame; a pan already under way carries on across them
      if (!e.ctrlKey && !e.metaKey && e.timeStamp - panned > 200) {
        const across = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
        const t = e.target as HTMLElement;
        if (!across) {
          const box = t.closest?.('.bcard.fixed-h > .bc-fit, .bcard.fixed-h .bc-edit textarea');
          if (box && box.scrollHeight > box.clientHeight + 1) { e.stopPropagation(); return; }
        }
        for (let v = t.closest?.<HTMLElement>('.bf-view.scroll') ?? null; v; v = v.parentElement?.closest<HTMLElement>('.bf-view.scroll') ?? null) {
          if (across ? v.scrollWidth > v.clientWidth + 1 : v.scrollHeight > v.clientHeight + 1) { e.stopPropagation(); return; }
        }
      }
      panned = e.ctrlKey || e.metaKey ? 0 : e.timeStamp;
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
          const z = Math.max(MIN_Z, Math.min(4, v.z * wheelZoom(d, 0.012)));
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
    const m = new Map<string, Measured>();
    if (!w) return m;
    const o = w.getBoundingClientRect();
    const z = viewRef.current.z || 1;
    const rectIn = (n: Element): Rect => { const r = n.getBoundingClientRect(); return { x: (r.left - o.left) / z, y: (r.top - o.top) / z, w: r.width / z, h: r.height / z }; };
    w.querySelectorAll<HTMLElement>('[data-id]').forEach((n) => {
      const r = rectIn(n);
      let vis: Rect | null = r;
      for (let v = n.parentElement?.closest('.bf-view.scroll'); v && vis; v = v.parentElement?.closest('.bf-view.scroll')) vis = meet(vis, rectIn(v));
      m.set(n.dataset.id!, { ...r, vis });
      if (n.classList.contains('bframe')) frameSeen.set(n.dataset.id!, { x: r.x, y: r.y });
    });
    return m;
  };
  /** a marked frame whose top is out of view keeps its label (with the mark) at the top of the view, for as long as any
   *  of the frame shows; a frame inside another stacks its label under that one's */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const bar = wrap.current?.querySelector('.selbar.gb'), o = el.getBoundingClientRect(), z = viewRef.current.z;
    const top = Math.max(o.top, bar ? bar.getBoundingClientRect().bottom : 0);
    const ends = new Map<Element, number>(); // where each stuck frame's label ends, on screen
    el.querySelectorAll<HTMLElement>('.bframe > .bf-label').forEach((label) => {
      const frame = label.parentElement!;
      let by = 0;
      if (label.querySelector(':scope > :is(.bc-status, .bc-judged)')) {
        let min = top;
        for (let p = frame.parentElement; p && p !== el; p = p.parentElement) {
          min = Math.max(min, ends.get(p) ?? 0);
          if (p.classList.contains('bf-view') && p.classList.contains('scroll')) min = Math.max(min, p.getBoundingClientRect().top);
        }
        const f = frame.getBoundingClientRect(), h = label.offsetHeight * z;
        by = Math.max(0, Math.min(min - (f.top - h), f.height));
        if (by) ends.set(frame, f.top - h + by + h);
      }
      label.style.transform = by ? `translateY(${by / z}px)` : '';
      label.classList.toggle('stuck', !!by);
    });
  });
  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((n) => n + 1), []);
  useLayoutEffect(() => {
    const m = measure();
    setRects((o) => (o.size === m.size && [...m].every(([k, v]) => { const q = o.get(k); return q && same(q, v) && same(q.vis, v.vis); }) ? o : m));
  }, [board, editing, tick, folding, news]);

  const fit = (items: BoardItem[] = board.filter((b) => !holderMap(board).has(b.id))) => {
    const el = ref.current;
    if (!el || !items.length) return setView({ x: 0, y: 0, z: 1 });
    const { x0, y0, x1, y1 } = bbox(abs(items), heights(), widths());
    const pad = 24;
    const z = Math.max(MIN_Z, Math.min(1.25, (el.clientWidth - pad * 2) / (x1 - x0), (el.clientHeight - pad * 2) / (y1 - y0)));
    setView({ z, x: pad - x0 * z + (el.clientWidth - pad * 2 - (x1 - x0) * z) / 2, y: pad - y0 * z });
  };

  /** zoom about the middle of the canvas: by a factor, or to a zoom */
  const zoomWith = (to: (z: number) => number) => {
    const el = ref.current;
    if (!el) return;
    const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    setView((v) => { const z = Math.max(MIN_Z, Math.min(4, to(v.z))); return { z, x: mx - ((mx - v.x) / v.z) * z, y: my - ((my - v.y) / v.z) * z }; });
  };
  const zoomBy = (f: number) => zoomWith((z) => z * f);
  useZoomTarget(!embedded, { label: 'board', value: view.z, min: MIN_Z, max: 4, set: (z) => zoomWith(() => z), fit: () => fit() });

  /** Re-layout `groups`; for a selection the layout starts at the selection's top-left and the view stays put. */
  const arrange = (groups: BoardItem[][], label: string, inPlace: boolean) => {
    const items = groups.flat();
    const hs = heights(), ws = widths();
    // tidying inside one frame stays in it
    const frame = enclosingFrame(items.map((b) => b.id), board);
    const into = frame ? byId.get(frame) : undefined;
    const bb = inPlace && items.length ? bbox(abs(items), hs, ws) : null;
    const pos = layoutGroups(groups, hs, bb ? { x: bb.x0, y: bb.y0 } : into ? { x: into.x + GRID, y: into.y + GRID } : undefined, ws);
    // what an auto layout places only changes order: the cards fill the places they had there, in the new order
    const want = items.map((b) => b.id).filter((id) => placedHere(id) && flowOf(flows.in.get(id) ?? ROOT) && byId.get(flows.in.get(id) ?? ROOT)?.kind !== 'group');
    const reorder = new Map<string, string[]>();
    for (const k of new Set(want.map((id) => flows.in.get(id) ?? ROOT))) {
      const kids = flowKids(board, flows, k), mine = want.filter((id) => (flows.in.get(id) ?? ROOT) === k);
      let i = 0;
      reorder.set(k, kids.map((id) => (mine.includes(id) ? mine[i++] : id)));
    }
    edit((d) => {
      for (const [k, order] of reorder) insertCards(d.board, order, k);
      for (const [id, p] of pos) {
        if (want.includes(id)) continue;
        const b = d.board.find((x) => x.id === id);
        if (!b) continue;
        const s = scrollIn(board, framed.get(id));
        shiftCards(d.board, [id], p.x + s.x - b.x, p.y + s.y - b.y); // what is in a frame comes along
      }
    });
    flash(`${label} - Ctrl+Z to undo`);
    if (!inPlace) requestAnimationFrame(() => fit(rootCards.map((b) => ({ ...b, ...(pos.get(b.id) ?? {}) }))));
  };
  /** delete cards. A group or frame that is deleted without its cards just lets them go (they stay where they are); a
   *  group left empty goes too. */
  const remove = (ids: Set<string>, label: string) => {
    if (!ids.size) return;
    edit((d) => takeOff(d, ids, board, rects, flows));
    setSelIds((s) => s.filter((id) => !ids.has(id)));
    flash(`Removed ${ids.size} ${label} - Ctrl+Z to undo`);
  };

  // ---- groups ----------------------------------------------------------------------------------------------------
  /** a border around the selected cards, laid out as a row, a column, or wrapped — guessed from how they are spread out */
  const makeGroup = () => {
    const cards = abs(selected.filter((b) => !isBox(b)));
    if (!cards.length) return;
    const rs = cards.map((c) => ({ c, r: rects.get(c.id) ?? { x: c.x, y: c.y, w: wOf(c), h: estH(c) } }));
    const x0 = Math.min(...rs.map((q) => q.r.x)), y0 = Math.min(...rs.map((q) => q.r.y));
    const x1 = Math.max(...rs.map((q) => q.r.x + q.r.w)), y1 = Math.max(...rs.map((q) => q.r.y + q.r.h));
    const bw = x1 - x0, bh = y1 - y0;
    const layout: BoardItem['layout'] = rs.length === 1 ? 'v' : bw > bh * 1.4 ? 'h' : bh > bw * 1.4 ? 'v' : 'wrap';
    const order = [...rs].sort((a, b) => (layout === 'h' ? a.r.x - b.r.x || a.r.y - b.r.y : a.r.y - b.r.y || a.r.x - b.r.x)).map((q) => q.c.id);
    const frame = enclosingFrame(order, board); // the group goes where its cards all were
    const g: BoardItem = { id: uid('g'), kind: 'group', tags: [], x: Math.round(x0 - GRID), y: Math.round(y0 - GRID), layout, members: order, ...(layout === 'wrap' ? { w: Math.max(420, snapTo(bw + GRID * 2)) } : {}) };
    const anchor = firstInFlow(order);
    edit((d) => {
      const set = new Set(order);
      d.board.push(g);
      if (anchor) insertCards(d.board, [g.id], anchor.container, anchor.id); // where its first card was in the auto layout
      setFrame(d.board, order, undefined);
      for (const o of d.board) if (o.kind === 'group' && o.members && o.id !== g.id) o.members = o.members.filter((m) => !set.has(m));
      d.board = d.board.filter((o) => !(o.kind === 'group' && o.members && !o.members.length));
      intoFrame(d.board, [g.id], frame);
    });
    setSelIds([g.id]);
    flash(`Grouped ${order.length} card(s) - Ctrl+Z to undo`);
  };
  /** of these, the one first in its container's auto layout (none is laid out: undefined) */
  const firstInFlow = (ids: string[]) => {
    for (const k of new Set(ids.map((id) => flows.in.get(id) ?? ROOT))) {
      if (!flowOf(k) || byId.get(k)?.kind === 'group') continue;
      const id = flowKids(board, flows, k).find((x) => ids.includes(x));
      if (id) return { container: k, id };
    }
    return undefined;
  };
  /** how cards are spread out now: side by side (a row), one under another (a column), or both */
  const spread = (rs: Rect[]): 'h' | 'v' | 'wrap' => {
    if (rs.length < 2) return 'v';
    const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
    const bw = Math.max(...rs.map((r) => r.x + r.w)) - x0, bh = Math.max(...rs.map((r) => r.y + r.h)) - y0;
    return bw > bh * 1.4 ? 'h' : bh > bw * 1.4 ? 'v' : 'wrap';
  };
  const ungroup = () => {
    const gs = new Set(selected.filter((b) => b.kind === 'group').map((b) => b.id));
    if (!gs.size) return;
    const inner = [...gs].flatMap((g) => byId.get(g)?.members ?? []);
    remove(gs, 'group(s)');
    setSelIds(inner);
  };
  const setLayout = (layout: NonNullable<BoardItem['layout']>) => edit((d) => d.board.forEach((b) => { if (sel.has(b.id) && b.kind === 'group') { b.layout = layout; if (layout === 'wrap' && !b.w) b.w = GROUP_W; } }));

  // ---- auto layout ------------------------------------------------------------------------------------------------
  /** the board's own layout; going free, everything stays where it is seen */
  const layBoard = (l: NonNullable<BoardItem['layout']>) => {
    const seen = new Map(board.filter((b) => !held.has(b.id)).flatMap((b) => { const r = rects.get(b.id); return r ? [[b.id, { x: r.x, y: r.y }] as const] : []; }));
    setBoardLayout(boardId, l, seen);
  };
  /** a frame's layout (undefined: across the one it is in). Going free, what it held stays where it is seen and the
   *  frame keeps its size; coming from free, it takes what it holds in the order they were seen in. */
  const layFrame = (f: BoardItem, l: BoardItem['layout'] | undefined) => {
    const was = flowOf(f.id) ?? 'free';
    const now = l ?? across(flows.layout.get(flows.in.get(f.id) ?? ROOT) ?? 'h');
    const fr = rects.get(f.id);
    const kids = membersOf(f);
    edit((d) => {
      const x = d.board.find((q) => q.id === f.id);
      if (!x) return;
      if (l) x.layout = l; else delete x.layout;
      if (now === 'free' && was !== 'free' && fr) {
        for (const c of kids) {
          const m = rects.get(c.id), cur = d.board.find((q) => q.id === c.id);
          if (m && cur && placedHere(c.id)) shiftCards(d.board, [c.id], Math.round(m.x - fr.x + f.x) - cur.x, Math.round(m.y - fr.y + f.y) - cur.y);
        }
        x.w = snapTo(fr.w); x.h = snapTo(fr.h);
      } else if (was === 'free' && now !== 'free') {
        const at = (c: BoardItem) => rects.get(c.id) ?? c;
        const order = kids.filter((c) => !c.abs).sort(now === 'v' ? (a, b) => at(a).y - at(b).y || at(a).x - at(b).x : now === 'wrap' ? (a, b) => Math.round(at(a).y / 40) - Math.round(at(b).y / 40) || at(a).x - at(b).x : (a, b) => at(a).x - at(b).x || at(a).y - at(b).y);
        insertCards(d.board, order.map((c) => c.id), f.id);
        delete x.w; // as big as what is in it
      }
    });
  };
  /** out of the auto layout (placed by its own x / y, where it is seen now), or back into it, where it is seen */
  const setAbs = (on: boolean) => {
    const ids = on ? selected.filter((b) => placedHere(b.id) && byId.get(flows.in.get(b.id) ?? ROOT)?.kind !== 'group').map((b) => b.id) : selected.filter((b) => b.abs).map((b) => b.id);
    if (!ids.length) return;
    const back = new Map<string, { ids: string[]; before?: string }>();
    if (!on) for (const id of ids) {
      const k = flows.in.get(id) ?? ROOT, r = rects.get(id);
      if (!flowOf(k)) continue;
      const had = back.get(k);
      if (had) had.ids.push(id); else back.set(k, { ids: [id], before: r ? slotAt(k, { x: r.x + Math.min(r.w, 210) / 2, y: r.y + Math.min(r.h, 40) / 2 }, new Set(ids)).before : undefined });
    }
    edit((d) => {
      for (const id of ids) {
        const c = d.board.find((q) => q.id === id);
        if (!c) continue;
        if (!on) { delete c.abs; continue; }
        const m = rects.get(id), s0 = scrollIn(board, framed.get(id));
        if (m) shiftCards(d.board, [id], Math.round(m.x + s0.x) - c.x, Math.round(m.y + s0.y) - c.y);
        c.abs = true;
      }
      for (const [k, q] of back) insertCards(d.board, q.ids, k, q.before);
    });
    flash(on ? 'Absolutely placed: out of the auto layout, drag it anywhere - Ctrl+Z to undo' : 'Back in the auto layout - Ctrl+Z to undo');
  };
  const layoutIcon = (l: string) => (l === 'v' ? <L.Rows3 /> : l === 'h' ? <L.Columns3 /> : l === 'wrap' ? <L.LayoutGrid /> : <L.Move />);
  /** what the toolbar's layout buttons (and Ctrl / ⌘ + 0…4) lay out: the one selected group or frame, else the group or
   *  frame the selection is in, else the board itself. Keys: 1 row, 2 column, 3 wrap, 4 free, 0 a frame's auto. */
  const layTarget = (): { what: string; name: string; opts: { key: number; label: string; hint: string; icon: React.ReactNode; on: boolean; run: () => void }[] } => {
    const gid = selIds.length && selIds.every((id) => parent.get(id) === parent.get(selIds[0])) ? parent.get(selIds[0]) : undefined;
    const g = selected.length === 1 && selected[0].kind === 'group' ? selected[0] : gid ? byId.get(gid) : undefined;
    if (g?.kind === 'group') {
      const now = g.layout ?? 'v';
      const set = (l: NonNullable<BoardItem['layout']>) => editItem(g.id, (x) => { x.layout = l; if (l === 'wrap' && !x.w) x.w = GROUP_W; });
      return { what: 'Group', name: g.title || 'group', opts: (['h', 'v', 'wrap'] as const).map((id, i) => ({
        key: i + 1, label: GROUP_LAYOUTS.find((l) => l.id === id)!.label, hint: id === 'h' ? 'side by side' : id === 'v' ? 'one under the other' : 'a mosaic in its width', icon: layoutIcon(id), on: now === id, run: () => set(id),
      })) };
    }
    const fid = selIds.length ? commonFrame(selIds, board) : undefined;
    const f = fid ? byId.get(fid) : undefined;
    if (f?.kind === 'frame') {
      const auto = across(flows.layout.get(flows.in.get(f.id) ?? ROOT) ?? 'h');
      return { what: isBlock(f) ? 'Block' : 'Frame', name: isBlock(f) ? blockName(project, f) : f.title || 'frame', opts: [
        ...BOARD_LAYOUTS.map((l, i) => ({ key: i + 1, label: l.label, hint: l.id === 'free' ? 'no auto layout: what is in it stays where it is put, and the frame scrolls' : l.hint, icon: layoutIcon(l.id), on: f.layout === l.id, run: () => layFrame(f, l.id) })),
        { key: 0, label: `Auto (${auto === 'v' ? 'column' : 'wrap'})`, hint: 'across the board or frame it is in: a column on a row, wrapping rows in a column', icon: <span className="lay-auto">A</span>, on: f.layout === undefined, run: () => layFrame(f, undefined) },
      ] };
    }
    return { what: 'Board', name: boardList.find((q) => q.id === boardId)?.name ?? 'board', opts: BOARD_LAYOUTS.map((l, i) => ({ key: i + 1, label: l.label, hint: l.hint, icon: layoutIcon(l.id), on: rootLayout === l.id, run: () => layBoard(l.id) })) };
  };
  /** Ctrl / ⌘ + a digit: lay out the toolbar's target that way */
  const layByKey = (n: number) => {
    const t = layTarget(), o = t.opts.find((q) => q.key === n);
    if (!o) return false;
    if (!o.on) { o.run(); flash(`${t.what} laid out as ${o.label.toLowerCase()} - Ctrl+Z to undo`); }
    return true;
  };

  // ---- frames ----------------------------------------------------------------------------------------------------
  /** the innermost frame showing at a canvas point (not one of `skip`) */
  const frameAt = (p: { x: number; y: number }, skip: Set<string> = new Set()): string | undefined => {
    let best: { id: string; depth: number } | undefined;
    for (const f of board) {
      if (f.kind !== 'frame' || skip.has(f.id)) continue;
      const r = rects.get(f.id)?.vis;
      if (!r || p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) continue;
      const depth = holdersOf(f.id, held).length;
      if (!best || depth >= best.depth) best = { id: f.id, depth };
    }
    return best?.id;
  };
  /** a frame around the selection: a rectangle of its own about the cards, which stay where they are */
  const frameSelection = () => {
    const outer = top(selected);
    if (!outer.length) return;
    const around = enclosingFrame(outer.map((b) => b.id), board);
    const bb = bbox(abs(outer), heights(), widths());
    const x = Math.floor((bb.x0 - GRID) / GRID) * GRID, y = Math.floor((bb.y0 - GRID) / GRID) * GRID;
    const rs = outer.map((b) => rectOf(b));
    const lay = spread(rs);
    const ids = outer.map((b, i) => ({ id: b.id, r: rs[i] })).sort((a, b) => (lay === 'h' ? a.r.x - b.r.x || a.r.y - b.r.y : lay === 'wrap' ? Math.round(a.r.y / 40) - Math.round(b.r.y / 40) || a.r.x - b.r.x : a.r.y - b.r.y || a.r.x - b.r.x)).map((q) => q.id);
    const fw = Math.ceil((bb.x1 + GRID - x) / GRID) * GRID;
    // laid out as they were spread out (a column on a row needs nothing set); a wrap as wide as they were
    const f: BoardItem = { id: uid('f'), kind: 'frame', tags: [], x, y, members: [], ...(lay !== across(flows.layout.get(around ?? ROOT) ?? 'h') ? { layout: lay } : {}), ...(lay === 'wrap' ? { w: fw } : {}), h: Math.ceil((bb.y1 + GRID - y) / GRID) * GRID };
    const seen = new Map(abs(outer).map((b) => [b.id, { x: b.x, y: b.y }]));
    const anchor = firstInFlow(ids);
    edit((d) => {
      if (anchor) { d.board.push(f); insertCards(d.board, [f.id], anchor.container, anchor.id); }
      const set = new Set(ids);
      const had = new Set(d.board.filter((g) => g.kind === 'group' && g.members?.length).map((g) => g.id));
      for (const g of d.board) if (g.kind === 'group' && g.members) g.members = g.members.filter((m) => !set.has(m));
      d.board = d.board.filter((g) => !(g.kind === 'group' && had.has(g.id) && !g.members?.length));
      setFrame(d.board, ids, undefined);
      for (const [id, p] of seen) { const c = d.board.find((q) => q.id === id); if (c) shiftCards(d.board, [id], p.x - c.x, p.y - c.y); }
      if (!anchor) d.board.push(f);
      const m = d.board.find((q) => q.id === f.id)!;
      m.members = ids;
      intoFrame(d.board, [f.id], around);
    });
    setSelIds([f.id]);
    flash(`Framed ${ids.length} - Enter labels the frame - Ctrl+Z to undo`);
  };
  /** the frame tool: drag out a rectangle (a click makes a frame of the usual size); what lies wholly inside joins it */
  const drawFrame = (e: React.MouseEvent) => {
    if (e.button !== 0 || spaceDown.current) return;
    e.preventDefault();
    e.stopPropagation();
    ref.current?.focus({ preventScroll: true });
    const a = toCanvas(e.clientX, e.clientY);
    let r = { x0: a.x, y0: a.y, x1: a.x, y1: a.y };
    let moved = false;
    const quit = () => { stop(); window.removeEventListener('keydown', key, true); setMarquee(null); setFraming(false); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); quit(); } };
    const stop = drag((ev) => {
      const b = toCanvas(ev.clientX, ev.clientY);
      moved = moved || Math.abs(b.x - a.x) * view.z > 5 || Math.abs(b.y - a.y) * view.z > 5;
      if (!moved) return;
      r = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
      setMarquee(r);
    }, () => {
      quit();
      const q = (v: number) => (snapOn ? snapTo(v) : Math.round(v));
      const x = q(r.x0), y = q(r.y0);
      const w = moved ? Math.max(FRAME_MIN_W, q(r.x1) - x) : FRAME_W, h = moved ? Math.max(FRAME_MIN_H, q(r.y1) - y) : FRAME_H;
      newFrame({ x, y, w, h }, moved);
    });
    window.addEventListener('keydown', key, true);
  };
  /** a new frame at a spot on the canvas, in the frame that spot lies in; it takes what is wholly inside it there */
  const newFrame = ({ x, y, w, h }: Rect, sized = true) => {
    const inFrame = (p: { x: number; y: number }, f: string) => { const v = rects.get(f)?.vis; return !!v && p.x >= v.x - 0.5 && p.x <= v.x + v.w + 0.5 && p.y >= v.y - 0.5 && p.y <= v.y + v.h + 0.5; };
    let around = frameAt({ x, y });
    while (around && !inFrame({ x: x + w, y: y + h }, around)) around = framed.get(around);
    const level = board.filter((c) => (around ? held.get(c.id) === around : !held.has(c.id)));
    const taken = level.filter((c) => { const q = rects.get(c.id); return !!q && q.x >= x - 0.5 && q.y >= y - 0.5 && q.x + q.w <= x + w + 0.5 && q.y + q.h <= y + h + 0.5; });
    const order = flowKids(board, flows, around ?? ROOT);
    const take = taken.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id) || a.y - b.y || a.x - b.x).map((c) => c.id);
    // drawn by dragging: that width; else as wide as what goes in it
    const f: BoardItem = { id: uid('f'), kind: 'frame', tags: [], x, y, ...(sized ? { w } : {}), h, members: [] };
    const slot0 = flowOf(around ?? ROOT) ? slotAt(around ?? ROOT, { x, y }, new Set(take)) : undefined;
    edit((d) => {
      d.board.push(f);
      intoFrame(d.board, [f.id], around);
      if (slot0) insertCards(d.board, [f.id], around ?? ROOT, slot0.before);
      // the new frame has the same scroll as its surroundings, and what it takes has that too
      setFrame(d.board, take, f.id);
    });
    setSelIds([f.id]);
  };
  /** Ctrl/Cmd+F: a frame around the selection; nothing selected: an empty one under the pointer, else mid-view */
  const keyFrame = () => {
    if (selected.length) return frameSelection();
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const p = hover.current ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const c = toCanvas(p.x, p.y);
    newFrame({ ...place({ x: c.x - FRAME_W / 2, y: c.y - FRAME_H / 2 }), w: FRAME_W, h: FRAME_H }, false);
    ref.current?.focus({ preventScroll: true });
    flash('New frame - Enter labels it - Ctrl+Z to undo');
  };
  const isFrameKey = (e: KeyboardEvent | React.KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f';
  // on the canvas it is among its keys; elsewhere in the Plan stage (but in a text field) it must work as well, or the
  // browser's find opens
  const frameKey = useRef<(e: KeyboardEvent) => void>(() => {});
  frameKey.current = (e) => {
    if (embedded || e.defaultPrevented || !isFrameKey(e)) return;
    const t = e.target as HTMLElement;
    if (t.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.hist-host, .lx-modal, .gp-back')) return;
    e.preventDefault();
    if (!e.repeat) keyFrame();
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => frameKey.current(e);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  const allTags = useMemo(() => {
    const m = new Map<string, number>();
    board.forEach((b) => cardTags(b).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [board]);
  const tagNames = useSame(allTags.map(([t]) => t));
  /** a function that stays the same between renders (and so lets a card that did not change skip its render) but always
   *  runs the latest one: the cards are memoised, and what they were handed may have read the board as it was */
  const fns = useRef(new Map<string, { cur: (...a: never[]) => unknown; stable: (...a: never[]) => unknown }>());
  const stab = <F extends (...a: never[]) => unknown>(key: string, f: F): F => {
    let e = fns.current.get(key);
    if (!e) { const o: { cur: F; stable: F } = { cur: f, stable: ((...a: never[]) => o.cur(...a)) as F }; fns.current.set(key, (e = o)); }
    e.cur = f;
    return e.stable as F;
  };
  useEffect(() => { const ids = new Set(board.map((b) => b.id)); for (const k of fns.current.keys()) if (!ids.has(k.slice(0, k.indexOf(':')))) fns.current.delete(k); }, [board]);
  const matches = (b: BoardItem) => {
    if (isBox(b) || b.kind === 'ref') return true;
    const t = cardTags(b);
    if (fVerdicts.length) { const v = verdictState(b); if (!v || !fVerdicts.includes(v)) return false; }
    return (!fTags.length || (fAny ? fTags.some((x) => t.includes(x)) : fTags.every((x) => t.includes(x)))) &&
      (!fText || `${b.title ?? ''} ${plainText(b.text)} ${t.join(' ')}`.toLowerCase().includes(fText.toLowerCase()));
  };

  const toCanvas = (cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
  };
  const centre = () => { const r = ref.current!.getBoundingClientRect(); return toCanvas(r.left + r.width / 2 - 105, r.top + 40); };
  // what the timeline's "go to the nearest reference" measures from
  useEffect(() => {
    const f = () => { const r = ref.current?.getBoundingClientRect(); return r ? { board: boardId, ...toCanvas(r.left + r.width / 2, r.top + r.height / 2) } : { board: boardId, x: 0, y: 0 }; };
    canvasView.centre = f;
    return () => { if (canvasView.centre === f) canvasView.centre = null; };
  }, [boardId]);
  const place = (p: { x: number; y: number }) => (snapOn ? { x: snapTo(p.x), y: snapTo(p.y) } : { x: Math.round(p.x), y: Math.round(p.y) });
  /** new cards inherit the tags being filtered on, so they stay visible */
  const baseTags = () => [...fTags];

  /** new cards that just took text from outside: once drawn, one taller than half a screen gets that height and scrolls */
  const tallNew = useRef(new Set<string>());
  /** blocks that grew for new cards: the size they had before, to fit them again once the cards have their real height */
  const refit = useRef(new Map<string, { w?: number; h?: number; key: string }>());
  /** the caps of this pass are not drawn yet: fit the blocks on the next one */
  const capping = useRef(false);
  /** the height joins the edit that brought the text: one undo for both */
  const tallKey = (id: string) => (tallNew.current.has(id) ? `tall-${id}` : undefined);

  /** put new cards on the board: `items` say where they are seen; those that start in a frame join it (`into`: that frame) */
  const put = (items: BoardItem[], merge?: string, into?: string) => {
    const where = new Map<string, string>();
    const inner = holderMap(items);
    for (const c of items) { const f = inner.has(c.id) ? undefined : into ?? frameAt({ x: c.x + 4, y: c.y + 4 }); if (f) where.set(c.id, f); }
    // a block grows to hold what goes in by the cards' estimated heights; a new text card is then drawn and may be cropped
    // to scroll (see tallNew), so the block is fitted again to the heights they really end up with (see `refit`)
    const key = merge ?? `put-${items[0]?.id}`;
    if (items.some((c) => tallNew.current.has(c.id))) {
      for (const id of new Set(where.values())) {
        const f = board.find((c) => c.id === id);
        if (f && isBlock(f)) refit.current.set(id, { w: f.w, h: f.h, key });
      }
    }
    // in an auto layout they go where they were put, in its order, as wide as the cards there
    const flowing = new Map<string, { ids: string[]; before?: string }>();
    for (const c of [...items].sort(reading)) {
      if (inner.has(c.id) || c.abs) continue;
      const k = where.get(c.id) ?? ROOT;
      if (!flowOf(k)) continue;
      const had = flowing.get(k);
      if (had) had.ids.push(c.id); else flowing.set(k, { ids: [c.id], before: slotAt(k, { x: c.x + Math.min(wOf(c), 210) / 2, y: c.y + 14 }).before });
    }
    edit((d) => {
      d.board.push(...items);
      for (const [id, f] of where) intoFrame(d.board, [id], f);
      for (const [k, q] of flowing) flowPlace(boardId, d.board, q.ids, k, { before: q.before, fresh: true });
    }, key);
    const into2 = [...new Set(where.values())].filter((f) => folding.shut.has(f));
    if (into2.length) openFolds(into2);
  };

  const add = (b: Partial<BoardItem>, startEditing = false, at?: { x: number; y: number }, into?: string) => {
    const item: BoardItem = { id: uid('b'), kind: 'note', tags: baseTags(), ...place(at ?? centre()), ...b };
    if (item.text) tallNew.current.add(item.id);
    put([item], tallKey(item.id), into);
    setSelIds([item.id]);
    if (startEditing) { setEditing(item.id); drafts.current.add(item.id); }
  };

  /** where among what `container` lays out a point (board units) falls: the card it goes before (none: at the end),
   *  and the line that shows it. `skip`: cards in hand. */
  const slotAt = (container: string, p: { x: number; y: number }, skip: ReadonlySet<string> = new Set()): { before?: string; line: Rect | null } => {
    const l = folding.shut.has(container) ? 'wrap' : flows.layout.get(container) ?? 'free';
    const kids = flowKids(board, flows, container).filter((id) => !skip.has(id)).flatMap((id) => { const r = rects.get(id); return r ? [{ id, r }] : []; });
    const hit = kids.find(({ r }) => (l === 'v' ? p.y < r.y + r.h / 2 : l === 'h' ? p.x < r.x + r.w / 2 : p.y < r.y || (p.y <= r.y + r.h && p.x < r.x + r.w / 2)));
    const g = (container === ROOT ? FLOW_GAP * 2 : FLOW_GAP) / 2 + 1.5;
    if (hit) return { before: hit.id, line: l === 'v' ? { x: hit.r.x, y: hit.r.y - g, w: hit.r.w, h: 3 } : { x: hit.r.x - g, y: hit.r.y, w: 3, h: hit.r.h } };
    const last = kids[kids.length - 1]?.r;
    if (last) return { line: l === 'v' ? { x: last.x, y: last.y + last.h + g - 3, w: last.w, h: 3 } : { x: last.x + last.w + g - 3, y: last.y, w: 3, h: last.h } };
    const box = container === ROOT ? { x: GRID, y: rootTop, w: 210, h: 0 } : rects.get(container);
    const pad = container === ROOT ? 0 : FLOW_GAP;
    return { line: box ? { x: box.x + pad, y: box.y + pad, w: l === 'v' ? Math.max(40, box.w - pad * 2) : 3, h: l === 'v' ? 3 : 80 } : null };
  };
  /** what a drop at this point goes into: a frame's auto layout, the board's, a free frame (by x / y), or nothing */
  const dropInto = (frm: string | undefined, p: { x: number; y: number }, skip: ReadonlySet<string>) => {
    const c = frm ?? ROOT;
    if (!flowOf(c)) return { container: frm, flow: false as const };
    return { container: c, flow: true as const, ...slotAt(c, p, skip) };
  };

  // ---- pointer: pan / box-select / move -------------------------------------------------------
  /** follow the pointer until the button goes up; returns a way to let go early */
  const drag = (move: (ev: MouseEvent) => void, up?: (ev: MouseEvent) => void) => {
    const stop = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', u); };
    const u = (ev: MouseEvent) => { stop(); up?.(ev); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', u);
    return stop;
  };
  // a drag that sprang here from another board drops its cards through this
  useEffect(() => (embedded || !ref.current ? undefined : offerCanvas({ board: boardId, el: ref.current, toCanvas: (x, y) => toCanvas(x, y), zoom: () => viewRef.current.z })), []);

  const startPan = (cx: number, cy: number) => {
    const v0 = viewRef.current;
    const sx = cx - v0.x, sy = cy - v0.y;
    drag((ev) => setView((v) => ({ ...v, x: ev.clientX - sx, y: ev.clientY - sy })));
  };

  const onBgDown = (e: React.MouseEvent) => {
    const onBg = e.target === e.currentTarget || isBgEl(e.target as HTMLElement);
    if (!onBg) return;
    ref.current?.focus();
    if (e.button === 1 || spaceDown.current) { e.preventDefault(); startPan(e.clientX, e.clientY); return; }
    if (e.button !== 0) return;
    boxSelect(e, e.shiftKey || e.ctrlKey || e.metaKey);
  };
  /** box select (`addTo`: to what is selected, but not `leave`); a frame is taken only when the box goes all the way
   *  around it. `click`: what a press that didn't move means */
  const boxSelect = (e: React.MouseEvent, addTo: boolean, click?: () => void, leave: string[] = []) => {
    e.preventDefault();
    const base = addTo ? selIds.filter((id) => !leave.includes(id)) : [];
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
        const hit = abs(board).filter((c) => {
          if (isHidden(c.id)) return false;
          const m = rects.get(c.id);
          const q = m ? m.vis : { x: c.x, y: c.y, w: wOf(c), h: hs.get(c.id) ?? 120 };
          if (!q) return false;
          return c.kind === 'frame' ? q.x >= r.x0 && q.x + q.w <= r.x1 && q.y >= r.y0 && q.y + q.h <= r.y1 : q.x < r.x1 && q.x + q.w > r.x0 && q.y < r.y1 && q.y + q.h > r.y0;
        }).map((c) => c.id);
        setSelIds([...new Set([...base, ...hit])]);
      },
      () => { setMarquee(null); if (moved) return; if (click) click(); else if (!addTo) setSelIds([]); },
    );
  };
  /** the selected frame that frame `f`'s space belongs to: itself, else a selected one around it */
  const heldFrame = (f: BoardItem) => byId.get([f.id, ...holdersOf(f.id, held)].find((id) => sel.has(id) && byId.get(id)?.kind === 'frame') ?? '');
  /** a press on a frame itself. A click anywhere on it selects it. A drag in the empty space inside box-selects, as on
   *  the board, selected or not; a selected frame is moved by its edge or label only */
  const onFrameDown = (e: React.MouseEvent, f: BoardItem) => {
    if (e.button !== 0 || spaceDown.current) return onCardDown(e, f); // pan, right button
    const edge = !!(e.target as HTMLElement).closest('.bf-edge, .bf-label');
    const adds = e.shiftKey || e.ctrlKey || e.metaKey;
    if (edge && sel.has(f.id)) return onCardDown(e, f);
    e.stopPropagation();
    ref.current?.focus({ preventScroll: true });
    const click = () => setSelIds((s) => (!adds ? [f.id] : s.includes(f.id) ? s.filter((x) => x !== f.id) : [...s, f.id]));
    boxSelect(e, adds, click, [f.id, ...holdersOf(f.id, held)]);
  };
  /** a right-click on a frame: its menu on the edge or label, or inside a selected one; else the board's */
  const onFrameMenu = (e: React.MouseEvent, f: BoardItem, edge: boolean) => {
    const of = edge ? f : heldFrame(f);
    openMenu(e, of, undefined, f.id);
  };

  const onCardDown = (e: React.MouseEvent, b: BoardItem) => {
    // text boxes own their clicks, double-clicks and drags: don't steal focus (that would end the edit)
    if ((e.target as HTMLElement).closest('button, input, textarea, video, select, .peek-btn, .bc-resize, .bc-edit, .bc-tag')) return;
    ref.current?.focus();
    if (e.button === 2) { e.stopPropagation(); return; }
    if (e.button === 1 || spaceDown.current) { e.preventDefault(); e.stopPropagation(); startPan(e.clientX, e.clientY); return; }
    look(b.id);
    e.preventDefault();
    e.stopPropagation();
    const spawn = e.altKey ? 'ref' : e.shiftKey && !e.ctrlKey && !e.metaKey ? 'clone' : null;
    const asDot = e.altKey && e.shiftKey; // alt+drag: a reference shown as the card; alt+shift+drag: as a numbered dot
    if (!spawn && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      setSelIds((s) => (s.includes(b.id) ? s.filter((x) => x !== b.id) : [...s, b.id]));
      return;
    }
    const group = sel.has(b.id) ? selIds : [b.id];
    // what moves: the selection, except cards that ride along inside a selected group or frame
    const movers = outermost(group, board);
    const sx = e.clientX, sy = e.clientY;
    // dragging one of a card's thumbnails off it: the picture becomes a card of its own (drop it on another card to join that one instead)
    const th = spawn || isBox(b) || b.kind === 'ref' ? null : (e.target as HTMLElement).closest<HTMLElement>('.bc-thumbs > *');
    const thSrc = th ? cardImages(b)[[...th.parentElement!.children].indexOf(th)] : undefined;
    if (thSrc && cardImages(b).length > 1) {
      const key = `thumb-${uid('k')}`;
      const stop = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      const mv = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        stop();
        const nc: BoardItem = { id: uid('b'), kind: 'note', tags: [...b.tags], text: `![](${thSrc})`, ...(b.frames?.[thSrc] != null ? { frames: { [thSrc]: b.frames[thSrc] } } : {}), ...toCanvas(sx - 60, sy - 30) }; // on no frame while in hand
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
      const seen = seenBoard(board, movers, rects);
      const src = seen.filter((x) => movers.includes(x.id));
      const key = `spawn-${uid('k')}`;
      const stop = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      const mv = (ev: MouseEvent) => {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        stop();
        let fresh: BoardItem[];
        if (spawn === 'ref') {
          const cards = src.filter((x) => !isBox(x));
          fresh = refCards(packCards(cards, cards, boardId), { x: 0, y: 0 }, boardId).map((r, i) => ({ ...r, x: cards[i].x, y: cards[i].y, refView: asDot ? 'index' as const : 'card' as const }));
        } else {
          const bb = bbox(src, new Map());
          fresh = unpackCards(packCards(src, seen, boardId), { x: bb.x0, y: bb.y0 });
        }
        const inner = holderMap(fresh);
        const top2 = fresh.filter((x) => !inner.has(x.id));
        if (!top2.length) return;
        edit((d) => { d.board.push(...fresh); }, key);
        setSelIds(top2.map((x) => x.id));
        go(top2.map((x) => x.id), fresh, new Set(), top2[0].id, key, true);
      };
      const up = () => { stop(); if (spawn === 'clone') setSelIds((s) => (s.includes(b.id) ? s.filter((x) => x !== b.id) : [...s, b.id])); else if (!sel.has(b.id)) setSelIds([b.id]); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
      return;
    }
    if (!sel.has(b.id)) setSelIds([b.id]);
    const anchor = movers.includes(b.id) ? b.id : holdersOf(b.id, held).find((h) => movers.includes(h))!;
    go(movers, board, new Set(movers.filter((id) => held.has(id))), anchor, `move-${uid('k')}-${group.join(',').slice(0, 80)}`, false);

    /** the move itself: `movers` (the outermost cards in hand) follow the pointer, what is inside them along. `all`: the
     *  board they are on; `lift`: those that leave a group or frame as the drag starts; `fresh`: copies just spawned (no
     *  side-board drops) */
    function go(movers: string[], all: BoardItem[], lift: Set<string>, anchor: string, key: string, fresh: boolean) {
    const group = movers;
    const inHand = new Set(withMembers(movers, all));
    const items = all.filter((x) => movers.includes(x.id));
    const from = fresh ? all : seenBoard(all, movers, rects);
    const orig = new Map(from.filter((x) => inHand.has(x.id)).map((x) => [x.id, { x: x.x, y: x.y }]));
    const o = orig.get(anchor);
    if (!o) return;
    const hasGroup = items.some((x) => x.kind === 'group'), hasFrame = items.some((x) => x.kind === 'frame');
    let started = fresh;
    if (fresh) setLoose(new Set(movers));
    /** where a drop now would go (auto layout), and whether it is placed absolutely (Ctrl / Cmd held) */
    let target: ReturnType<typeof dropInto> | null = null;
    const histAt = store.actions.ptr; // where the history stood before this drag
    let pointer = { x: sx, y: sy };
    let letGo = () => {};
    // holding the cards over a card with a page (or a board in the side panel) opens it, cards still in hand
    const spring = embedded ? null : makeSpring((to) => handOff(to));
    const handOff = (to: string) => {
      const down = toCanvas(sx, sy);
      const rel = new Map(movers.map((id) => { const p = orig.get(id) ?? o; return [id, { x: p.x - o.x, y: p.y - o.y }]; }));
      const ghosts = movers.flatMap((id) => {
        const n = elOf(id);
        if (!n) return [];
        const c = n.cloneNode(true) as HTMLElement;
        [c, ...c.querySelectorAll('[data-id]')].forEach((q) => q.removeAttribute('data-id'));
        const r = rel.get(id)!;
        Object.assign(c.style, { position: 'absolute', left: `${r.x}px`, top: `${r.y}px`, width: `${n.offsetWidth}px` });
        return [c];
      });
      letGo();
      clear();
      if (!fresh) { // put this board back as it was: the cards move only when they are dropped
        if (!takeBack()) edit((d) => d.board.forEach((x) => {
          const was = board.find((q) => q.id === x.id);
          if (!was) return;
          if (orig.has(x.id)) { x.x = was.x; x.y = was.y; }
          if (x.members && was.members && lift.size) x.members = [...was.members];
        }), key);
      }
      carry({ from: boardId, ids: movers, rel, grab: { x: down.x - o.x, y: down.y - o.y }, ghosts, snap: snapOn, zoom: view.z }, to, pointer.x, pointer.y);
    };
    /** the drag, if it is still the latest thing done, taken back */
    const takeBack = () => { const { entries, ptr } = store.actions; if (ptr > histAt && entries.slice(histAt + 1, ptr + 1).every((a) => a.merge === key)) { store.jump(histAt); return true; } return false; };
    /** what is under the pointer: a board or frame in the side panel, else a group, else a frame on the canvas */
    const hit = (ev: MouseEvent) => {
      const under = document.elementsFromPoint(ev.clientX, ev.clientY);
      const find = (q: string) => under.map((t) => t.closest<HTMLElement>(q)).find((t) => t && !inHand.has(t.dataset.id!)) ?? null;
      const side = fresh ? null : under[0]?.closest<HTMLElement>('[data-board]') ?? null;
      const here = !side && !!ref.current?.contains(under[0] ?? null);
      const grp = !here || hasGroup || hasFrame ? null : find('.bgroup[data-id]');
      const frm = !here || grp ? null : find('.bframe[data-id]');
      return { side, grp, frm };
    };
    // picture-only cards dropped on another card join it as thumbnails
    const imgOnly = items.length > 0 && items.every((x) => !['group', 'frame', 'ref', 'media'].includes(x.kind) && cardImages(x).length > 0 && !cardFiles(x).some(isAudioSrc) && !plainText(x.text) && !x.title && !x.page);
    const mergeTarget = (ev: MouseEvent): HTMLElement | null => {
      if (!imgOnly) return null;
      for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
        const c = (el as HTMLElement).closest<HTMLElement>('.bcard[data-id]');
        const t = c && byId.get(c.dataset.id!);
        if (c && t && !movers.includes(t.id) && !['group', 'frame', 'ref', 'media'].includes(t.kind)) return c;
      }
      return null;
    };
    const unmark = () => document.querySelectorAll('.ps-board.hot, [data-card-drop].hot').forEach((n) => n.classList.remove('hot'));
    /** somewhere outside the board that takes cards (`data-card-drop`, e.g. the Script stage's storyboard) */
    const outside = (ev: MouseEvent) => document.elementsFromPoint(ev.clientX, ev.clientY).map((t) => t.closest<HTMLElement>('[data-card-drop]')).find((t) => !!t) ?? null;
    const clear = () => { spring?.clear(); document.querySelectorAll('.bcard.img-drop').forEach((n) => n.classList.remove('img-drop')); setDropGroup(null); unmark(); ref.current?.classList.remove('moving'); setLoose(null); setDropLine(null); };
    /** every card in hand is placed absolutely (its own x / y): those set so, or all with Ctrl / Cmd held */
    const allAbs = (ev: MouseEvent) => ev.ctrlKey || ev.metaKey || items.every((x) => x.abs);
    letGo = drag((ev) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (!started) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        started = true;
        setLoose(new Set(movers)); // out of every auto layout while in hand
        if (lift.size) edit((d) => { // leaving a group or frame: the card keeps the spot it is drawn at
          setFrame(d.board, [...lift], undefined);
          for (const g of d.board) if (g.kind === 'group' && g.members) g.members = g.members.filter((m) => !lift.has(m));
          d.board.forEach((x) => { const p = orig.get(x.id); if (p) { x.x = p.x; x.y = p.y; } });
        }, key);
      }
      ref.current?.classList.add('moving');
      const { side, grp, frm } = hit(ev);
      unmark();
      side?.classList.add('hot');
      outside(ev)?.classList.add('hot');
      document.querySelectorAll('.bcard.img-drop').forEach((n) => n.classList.remove('img-drop'));
      mergeTarget(ev)?.classList.add('img-drop');
      setDropGroup(grp?.dataset.id ?? frm?.dataset.id ?? null);
      spring?.over(springTarget(ev.clientX, ev.clientY, ref.current, boardId, boardId, inHand), ev.clientX, ev.clientY);
      target = side || grp || allAbs(ev) || mergeTarget(ev) ? null : dropInto(frm?.dataset.id, toCanvas(ev.clientX, ev.clientY), inHand);
      const line = target?.flow ? target.line : null;
      setDropLine((o) => (same(o, line) ? o : line));
      if (side) return; // hovering a board in the side panel: the cards stay where they are
      // snap the grabbed card, move the rest by the same offset so the group keeps its shape
      let nx = o.x + (ev.clientX - sx) / view.z, ny = o.y + (ev.clientY - sy) / view.z;
      if (snapOn && !ev.altKey) { nx = snapTo(nx); ny = snapTo(ny); } else { nx = Math.round(nx); ny = Math.round(ny); }
      const dx = nx - o.x, dy = ny - o.y;
      edit((d) => d.board.forEach((x) => { const p = orig.get(x.id); if (p) { x.x = p.x + dx; x.y = p.y + dy; } }), key);
    }, (ev) => {
      const { side, grp, frm } = hit(ev);
      clear();
      if (!started) { if (group.length > 1) setSelIds([b.id]); return; } // a plain click on one of several selected cards picks just that one
      const away = outside(ev);
      if (away) { // dropped on something that takes cards: they stay where they were, the target is told
        edit((d) => d.board.forEach((x) => { const p = orig.get(x.id); if (p) { x.x = p.x; x.y = p.y; } }), key);
        if (!fresh) takeBack();
        window.dispatchEvent(new CustomEvent('mv-card-drop', { detail: { board: boardId, ids: group, x: ev.clientX, y: ev.clientY, alt: ev.altKey } }));
        return;
      }
      const dest = side?.dataset.board;
      if (dest && (dest !== boardId || side!.dataset.frame)) {
        edit((d) => d.board.forEach((x) => { const p = orig.get(x.id); if (p) { x.x = p.x; x.y = p.y; } }), key);
        const n = sendCards(group, boardId, dest, ev.altKey, side!.dataset.frame);
        if (n) flash(`${ev.altKey ? 'Copied' : 'Moved'} ${n} card(s) to ${side!.dataset.name ?? 'the board'} - Ctrl+Z to undo`);
        else if (!fresh) takeBack();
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
      if (gid) { // dropped on a group: the cards join it, at the spot under the pointer
        const moved = items.map((x) => ({ ...x, ...(orig.get(x.id) ?? {}) })).sort(reading).map((x) => x.id);
        const at = insertIndex(grp!, ev.clientX, ev.clientY, new Set(moved));
        edit((d) => {
          setFrame(d.board, moved, undefined);
          for (const o2 of d.board) if (o2.kind === 'group' && o2.members) o2.members = o2.members.filter((m) => !moved.includes(m));
          const g = d.board.find((x) => x.id === gid);
          if (g) { const cur = g.members ?? []; g.members = [...cur.slice(0, at), ...moved, ...cur.slice(at)]; }
        }, key);
        return;
      }
      const fid = frm?.dataset.id;
      const absolute = allAbs(ev);
      const into = absolute ? null : dropInto(fid, toCanvas(ev.clientX, ev.clientY), inHand);
      if (into?.flow) { // into an auto layout, at the line; cards placed absolutely keep their spot
        const flowing = items.filter((x) => !x.abs).map((x) => ({ ...x, ...(orig.get(x.id) ?? {}) })).sort(reading).map((x) => x.id);
        const fixed = items.filter((x) => x.abs).map((x) => x.id);
        edit((d) => { if (fid && fixed.length) intoFrame(d.board, fixed, fid); insertCards(d.board, flowing, into.container, into.before); }, key);
        if (folding.shut.has(into.container)) openFolds([into.container]); // (so that they are not gone from sight)
        return;
      }
      if (absolute && !items.every((x) => x.abs)) edit((d) => d.board.forEach((x) => { if (movers.includes(x.id)) x.abs = true; }), key); // Ctrl / Cmd: out of the auto layout, where it was let go
      if (fid) edit((d) => intoFrame(d.board, movers, fid), key); // let go over a frame: into it, where they are seen
    });
    }
  };

  // ---- size: edges, height, text size ----------------------------------------------------------------------------
  const elOf = (id: string) => ref.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`) ?? null;
  /** the content a node shows (a reference shows its source's) */
  const shownOf = (x: BoardItem) => { if (x.kind !== 'ref') return x; const t = refTarget(store.state.project, x.ref); return t ? asShown(x, t.card) : x; };
  const sizable = (x: BoardItem) => (x.kind !== 'ref' || x.refView === 'card') && (x.kind !== 'group' || x.layout === 'wrap');
  const textual = (x: BoardItem) => sizable(x) && showsText(shownOf(x));
  const clampW = (x: BoardItem, w: number) => (x.kind === 'frame' ? Math.max(FRAME_MIN_W, w) : Math.max(x.kind === 'group' ? 240 : 120, Math.min(1600, w)));
  const setW = (x: BoardItem, w: number) => { if (!isBox(x) && w === 210) delete x.w; else x.w = w; };
  const widthOf = (x: BoardItem) => (x.kind === 'group' ? x.w ?? GROUP_W : x.kind === 'frame' ? x.w ?? Math.round(rects.get(x.id)?.w ?? FRAME_W) : wOf(shownOf(x)));
  const setH = (x: BoardItem, h: number | undefined) => { if (h === undefined) delete x.h; else x.h = h; };
  /** the height a card ends up with at width `w` when `want` is asked for: as much as the content or more snaps back to automatic */
  const fitH = (id: string, w: number, want: number | undefined, fallback: number) => {
    const el = elOf(id);
    if (!el) return { h: want, drawn: want ?? fallback };
    const { nat, min } = naturalHeight(el, w);
    const h = want === undefined ? undefined : Math.max(want, min);
    return h === undefined || h >= nat ? { h: undefined, drawn: nat } : { h, drawn: h };
  };

  useLayoutEffect(() => {
    for (const id of tallNew.current) {
      if (id === editing) continue; // measured once the writing is done
      const b = boardCards(store.state.project, boardId).find((x) => x.id === id);
      if (b && !b.h && showsText(b)) {
        const half = snapTo(window.innerHeight / 2);
        const { h } = fitH(id, wOf(b), half, half);
        if (h) { editItem(id, (x) => { x.h = h; }, tallKey(id)); capping.current = true; }
      }
      tallNew.current.delete(id);
    }
  }, [board, editing]);

  // blocks that grew for new text cards: fitted again to what the cards measure now they are drawn (and cropped)
  useLayoutEffect(() => {
    if (!refit.current.size || tallNew.current.size) return;
    if (capping.current) { capping.current = false; return; }
    const todo = [...refit.current];
    refit.current.clear();
    const hs = heights(), ws = widths();
    for (const [frame, r] of todo) {
      edit((d) => {
        const f = d.board.find((c) => c.id === frame);
        if (!f) return;
        if (r.w === undefined) delete f.w; else f.w = r.w;
        if (r.h === undefined) delete f.h; else f.h = r.h;
        fitBlock(d.board, frame, hs, ws);
      }, r.key);
    }
  }, [board, editing]);

  const onResize = (e: React.MouseEvent, b: BoardItem, edge: Edge) => {
    if (e.button === 1 || spaceDown.current) { e.preventDefault(); e.stopPropagation(); startPan(e.clientX, e.clientY); return; }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // as wide as the column it is in: its width is the column's
    const host = edge.x && !edge.y ? stretchedIn(b) : undefined;
    if (host) return resizeFrame(e, host, edge);
    if (b.kind === 'frame') return resizeFrame(e, b, edge);
    // resizing one of several selected cards scales the whole selection: sizes and the spacing between the cards, so nothing overlaps
    const all = sel.has(b.id) ? board.filter((x) => sel.has(x.id) && x.kind !== 'frame') : [b];
    const starts = new Map(all.map((x) => {
      const text = textual(x) && (editing !== x.id || !!x.h); // a card growing with what is being written has no height to drag
      return [x.id, { w: widthOf(x), h: elOf(x.id)?.offsetHeight ?? estH(x), x: x.x, y: x.y, text, set: text ? x.h : undefined }];
    }));
    const s = starts.get(b.id)!;
    const placed = placedHere(b.id); // placed by its group / auto layout: only its size changes
    // positions scale away from the side opposite the dragged one
    const free = all.filter((x) => !placedHere(x.id)).map((x) => starts.get(x.id)!);
    const ax = edge.x < 0 ? Math.max(...free.map((q) => q.x + q.w)) : Math.min(...free.map((q) => q.x));
    const ay = edge.y < 0 ? Math.max(...free.map((q) => q.y + q.h)) : Math.min(...free.map((q) => q.y));
    const sx = e.clientX, sy = e.clientY;
    const key = `resize-${all.map((x) => x.id).join(',').slice(0, 80)}`;
    let started = false, tall = false;
    drag((ev) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      started = true;
      const dx = (ev.clientX - sx) / view.z, dy = (ev.clientY - sy) / view.z;
      const q = (v: number) => (snapOn && !ev.altKey ? snapTo(v) : Math.round(v));
      let w = s.w, want = s.set;
      if (edge.x) w = edge.x < 0 && !placed ? s.x + s.w - q(s.x + dx) : q(s.w + edge.x * dx);
      if (edge.y && s.text) {
        tall ||= !edge.x || Math.abs(ev.clientY - sy) > 6; // a corner dragged sideways leaves the height alone
        if (tall) want = edge.y < 0 && !placed ? s.y + s.h - q(s.y + dy) : q(s.h + edge.y * dy);
      } else if (edge.y && !edge.x) w = q(s.w * (s.h + edge.y * dy) / s.h); // pictures keep their shape: height drives width
      w = clampW(b, w);
      const fw = w / s.w;
      const main = s.text ? fitH(b.id, w, want, s.h) : { h: undefined, drawn: b.kind === 'group' ? s.h : fitH(b.id, w, undefined, s.h).drawn };
      const fy = edge.y ? main.drawn / s.h : fw;
      const next = new Map(all.map((x) => {
        const q0 = starts.get(x.id)!;
        if (x.id === b.id) return [x.id, { w, h: main.h }];
        const nw = fw === 1 ? q0.w : clampW(x, q(q0.w * fw));
        return [x.id, { w: nw, h: q0.text ? fitH(x.id, nw, tall && s.text ? q(q0.h * fy) : q0.set, q0.h).h : undefined }];
      }));
      edit((d) => d.board.forEach((x) => {
        const q0 = starts.get(x.id), n = next.get(x.id);
        if (!q0 || !n) return;
        if (sizable(x)) {
          if (n.w !== q0.w || x.w !== undefined) setW(x, n.w);
          if (q0.text) setH(x, n.h);
        }
        if (placedHere(x.id)) return;
        const at = (v: number) => (all.length > 1 ? q(v) : Math.round(v));
        if (all.length > 1 || edge.x < 0) x.x = at(ax + (q0.x - ax) * fw);
        if (all.length > 1 || edge.y < 0) x.y = at(ay + (q0.y - ay) * fy);
      }), key);
    });
  };

  /** the column frame `b` is stretched across (its width is that frame's), if it is in one */
  const stretchedIn = (b: BoardItem): BoardItem | undefined => {
    const k = flows.in.get(b.id) ?? ROOT;
    const f = k === ROOT ? undefined : byId.get(k);
    return f?.kind === 'frame' && flowOf(k) === 'v' && placedHere(b.id) && !(b.kind === 'ref' && (b.refView ?? 'index') === 'index') ? f : undefined;
  };
  /** a frame's edges move; what is in it stays where it is. Loose cards it comes to cover entirely join it. A frame with
   *  auto layout only gets wider or narrower: what it lays out follows. */
  const resizeFrame = (e: React.MouseEvent, b: BoardItem, edge: Edge) => {
    if (flowOf(b.id)) return resizeFlowFrame(e, b, edge);
    const s = { x: b.x, y: b.y, w: b.w ?? FRAME_W, h: b.h ?? FRAME_H };
    const sx = e.clientX, sy = e.clientY;
    const key = `resize-${b.id}-${uid('k')}`;
    let started = false;
    if (!sel.has(b.id)) setSelIds([b.id]);
    drag((ev) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      started = true;
      const dx = (ev.clientX - sx) / view.z, dy = (ev.clientY - sy) / view.z;
      const q = (v: number) => (snapOn && !ev.altKey ? snapTo(v) : Math.round(v));
      const w = edge.x ? Math.max(FRAME_MIN_W, edge.x < 0 ? s.x + s.w - q(s.x + dx) : q(s.w + dx)) : s.w;
      const h = edge.y ? Math.max(FRAME_MIN_H, edge.y < 0 ? s.y + s.h - q(s.y + dy) : q(s.h + dy)) : s.h;
      editItem(b.id, (x) => { x.w = w; x.h = h; x.x = edge.x < 0 ? s.x + s.w - w : s.x; x.y = edge.y < 0 ? s.y + s.h - h : s.y; }, key);
    }, () => {
      if (!started) return;
      const cards = boardCards(store.state.project, boardId);
      const f = cards.find((c) => c.id === b.id);
      if (!f) return;
      const now = holderMap(cards), mine = now.get(f.id);
      const sc = scrollIn(cards, mine), m = measure();
      const fx = f.x - sc.x, fy = f.y - sc.y, fw = f.w ?? FRAME_W, fh = f.h ?? FRAME_H;
      const take = cards.filter((c) => {
        const q = c.id !== f.id && now.get(c.id) === mine ? m.get(c.id) : undefined;
        return !!q && q.x >= fx - 0.5 && q.y >= fy - 0.5 && q.x + q.w <= fx + fw + 0.5 && q.y + q.h <= fy + fh + 0.5;
      }).map((c) => c.id);
      if (take.length) edit((d) => setFrame(d.board, take, f.id), key);
    });
  };

  const resizeFlowFrame = (e: React.MouseEvent, b: BoardItem, edge: Edge) => {
    if (!edge.x) return;
    const w0 = Math.round(rects.get(b.id)?.w ?? b.w ?? FRAME_W), x0 = b.x;
    const sx = e.clientX;
    const key = `resize-${b.id}-${uid('k')}`;
    let started = false;
    drag((ev) => {
      if (!started && Math.abs(ev.clientX - sx) < 3) return;
      started = true;
      const dx = (ev.clientX - sx) / view.z;
      const q = (v: number) => (snapOn && !ev.altKey ? snapTo(v) : Math.round(v));
      const w = Math.max(FRAME_MIN_W, q(w0 + edge.x * dx));
      editItem(b.id, (x) => { x.w = w; if (edge.x < 0 && !placedHere(b.id)) x.x = x0 + w0 - w; }, key);
    });
  };

  const setTextSize = (x: BoardItem, size: number) => {
    if (x.kind !== 'ref' && size === baseTextSize(x.kind)) delete x.textSize; // a reference keeps its own, whatever the source's is
    else x.textSize = size;
  };
  /** + / -: bigger or smaller content of the selected cards (a group's cards too): the text size, or for pictures the card itself */
  const zoomContent = (dir: 1 | -1) => {
    // a selected group zooms with its cards; a frame is only a rectangle
    const ids = new Set([...selIds, ...selected.filter((x) => x.kind === 'group').flatMap((g) => g.members ?? [])]);
    edit((d) => d.board.forEach((x) => {
      if (!ids.has(x.id) || isBox(x) || !sizable(x)) return;
      const shown = shownOf(x);
      if (showsText(shown)) { setTextSize(x, stepTextSize(textSizeOf(shown), dir)); return; }
      if (shown.title) setTextSize(x, stepTextSize(textSizeOf(shown), dir)); // a titled picture: the title grows with it
      const w0 = wOf(shown);
      let w = snapOn ? snapTo(w0 * 1.15 ** dir) : Math.round(w0 * 1.15 ** dir);
      if ((w - w0) * dir <= 0) w = w0 + dir * GRID;
      setW(x, clampW(x, w));
    }), `zoom-${selIds.join(',').slice(0, 80)}`);
  };

  // ---- clipboard: cards across boards (and projects), images, text -------------------------------------
  const pastePoint = () => {
    const p = hover.current ? toCanvas(hover.current.x, hover.current.y) : centre();
    const k = pasteN.current++;
    return { x: p.x + k * GRID, y: p.y + k * GRID };
  };
  const pasteCards = (items: BoardItem[]) => {
    if (!items.length) return;
    put(items);
    const inner = holderMap(items);
    setSelIds(items.filter((b) => !inner.has(b.id)).map((b) => b.id));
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
  const takesPictures = (b: BoardItem | undefined) => !!b && !isBox(b) && b.kind !== 'ref' && b.kind !== 'media';
  const imageHost = () => { const one = selected.length === 1 ? selected[0] : undefined; return takesPictures(one) ? one : undefined; };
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
      const audio = pasteDawBlocks(dt);
      if (audio) {
        e.preventDefault();
        const host = imageHost();
        const at = host ? undefined : pastePoint();
        flash('Saving audio…');
        void audio.then((text) => {
          if (host) {
            if (!boardCards(store.state.project, boardId).some((c) => c.id === host.id)) { flash('The card was removed. Paste again to use the audio.'); return; }
            editItem(host.id, (c) => { c.text = [c.text?.trimEnd(), text].filter(Boolean).join('\n'); });
          } else add({ text }, false, at);
          flash('Pasted audio - Ctrl+Z to undo');
        }).catch((err) => flash(`audio not saved: ${err instanceof Error ? err.message : err}`));
        return;
      }
      const pack = parsePack(dt.getData(CLIP_MIME)) ?? packFromHtml(dt.getData('text/html'));
      const imgs = [...dt.files].filter((f) => isImageFile(f));
      if (pack) {
        e.preventDefault();
        const here = new Set(board.map((b) => b.id));
        const real = pack.cards.filter((c) => !isBox(c));
        const src = pack.board ? boardCards(store.state.project, pack.board) : [];
        const canRef = !!pack.board && real.length > 0 && real.every((c) => c.kind === 'ref' ? !!refTarget(store.state.project, c.ref) : src.some((x) => x.id === c.id));
        const targets = pack.board === boardId ? real.filter((c) => here.has(c.id)) : [];
        const hosts = selected.filter((b) => !isBox(b) && b.kind !== 'ref');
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
      const targets = q.pack.cards.filter((c) => !isBox(c) && board.some((b) => b.id === c.id)).map((c) => c.id);
      const hosts = new Set(selected.filter((b) => !isBox(b) && b.kind !== 'ref').map((b) => b.id));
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
      const seen = seenBoard(board, selIds, rects);
      const sorted = seen.filter((c) => sel.has(c.id)).sort(reading);
      const cut = e.type === 'cut';
      const shownPic = sorted.length === 1 ? elOf(sorted[0].id)?.dataset.pic : undefined;
      const done = writeCards(e, sorted, packCards(sorted, seen, boardId), cardsAsText(sorted.filter((c) => !isBox(c))), shownPic);
      pasteN.current = 1;
      if (cut) remove(new Set([...selIds, ...withMembers(selected.filter((c) => c.kind === 'frame').map((c) => c.id), board)]), 'cut card(s)'); // a cut frame goes with what is in it
      else flash(`Copied ${sorted.length} card(s) - paste on any board`);
      done.then((image) => { if (image) flash(`${cut ? 'Cut' : 'Copied'} the image - paste it on a board or in another app`); },
        (err) => flash(`image not copied (${err?.message ?? err}) - the card is on the clipboard`));
    };
    const onPaste = (e: ClipboardEvent) => {
      if (owns()) return clip.current.paste(e);
      // text pasted into a card that has none yet: a new card
      const ta = e.target as HTMLElement;
      if (ta.tagName !== 'TEXTAREA' || !ref.current?.contains(ta) || !e.clipboardData?.getData('text/plain').trim()) return;
      const id = ta.closest<HTMLElement>('.bcard[data-id]')?.dataset.id;
      const c = boardCards(store.state.project, boardId).find((x) => x.id === id);
      if (c && !c.text && !c.h) tallNew.current.add(c.id);
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCopy); document.removeEventListener('paste', onPaste); };
  });

  /** Ctrl/Cmd+D: a copy right of the selection (a reference stays a reference); Ctrl/Cmd+Shift+D: always references to the cards (as cards) */
  const duplicate = (asRef = false) => {
    if (!selected.length) return;
    const hs = heights();
    const seen = seenBoard(board, selIds, rects);
    const items = seen.filter((c) => sel.has(c.id));
    const bb = bbox(top(items), hs, widths());
    const at = { x: snapTo(bb.x1 + GRID), y: bb.y0 };
    /** add the copies; a copy of a card that sits in a group or frame (not itself copied) joins it, in a group right after the original */
    const keep = (made: BoardItem[], from: BoardItem[]) => {
      if (!made.length) return;
      const inner = holderMap(made);
      const top2 = made.filter((x) => !inner.has(x.id));
      const copied = new Set(withMembers(selIds, board));
      const into = from.flatMap((o, i) => { const h = held.get(o.id); return h && !copied.has(h) && made[i] && !inner.has(made[i].id) ? [{ from: o.id, id: made[i].id, h }] : []; });
      // in an auto layout the copies go right after the originals
      const after = new Map<string, string[]>();
      from.forEach((o, i) => {
        const m = made[i], k = flows.in.get(o.id) ?? ROOT;
        if (!m || inner.has(m.id) || !flows.placed.has(o.id) || !flowOf(k) || byId.get(k)?.kind === 'group' || copied.has(k)) return;
        after.set(k, [...(after.get(k) ?? []), m.id]);
      });
      edit((d) => {
        d.board.push(...made);
        for (const j of into) {
          const g = d.board.find((x) => x.id === j.h);
          if (g?.kind === 'group') g.members?.splice(g.members.indexOf(j.from) + 1, 0, j.id);
          else if (g) intoFrame(d.board, [j.id], j.h);
        }
        for (const [k, ids] of after) {
          const order = flowKids(board, flows, k);
          const last = from.map((o) => o.id).filter((id) => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop();
          insertCards(d.board, ids, k, last ? nextInFlow(board, flows, last) : undefined);
        }
      });
      setSelIds(top2.map((x) => x.id));
      flash(`Duplicated ${top2.length} card(s) - Ctrl+Z to undo`);
    };
    if (!asRef) { const pack = packCards(items, seen); keep(unpackCards(pack, at, hs), pack.cards); return; }
    const cards = items.filter((x) => !isBox(x));
    if (!cards.length) return;
    keep(refCards(packCards(cards, cards, boardId), { x: 0, y: 0 }, boardId).map((r, i) => ({
      ...r, x: snapTo(at.x + cards[i].x - bb.x0), y: snapTo(at.y + cards[i].y - bb.y0), refView: cards[i].kind === 'ref' ? cards[i].refView ?? 'index' : 'card',
    })), cards);
  };

  // ---- keyboard: arrows go to the next card, shift+arrows move the selection, alt+arrows resize it ------------------
  /** select the nearest card in a direction (from the last selected one; nothing selected = the top-left card) */
  const navigate = (dir: 'l' | 'r' | 'u' | 'd') => {
    const cands = board.filter((b) => !isBox(b) && !isHidden(b.id) && matches(b)).map((b) => ({ b, r: rectOf(b) }));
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
    look(pick.b.id);
    // keep it in view
    showInFrames(elOf(pick.b.id), view.z);
    const el = ref.current;
    if (el) {
      const v = viewRef.current, m = 40, r = measure().get(pick.b.id) ?? pick.r;
      const x0 = r.x * v.z + v.x, y0 = r.y * v.z + v.y, x1 = x0 + r.w * v.z, y1 = y0 + r.h * v.z;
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
    const movers = outermost(selIds, board); // the rest ride with the group or frame they are in
    edit((d) => {
      for (const id of movers) {
        const k = flows.in.get(id) ?? ROOT;
        if (flows.placed.has(id) && flowOf(k) && byId.get(k)?.kind !== 'group') { // one place earlier / later in the auto layout
          const kids = flowKids(d.board, flowsOf(d.board, rootLayout), k);
          const i = kids.indexOf(id), fwd = dir === 'r' || dir === 'd';
          if (i < 0 || (fwd ? i >= kids.length - 1 : i <= 0)) continue;
          insertCards(d.board, [id], k, fwd ? kids[i + 2] : kids[i - 1]);
          continue;
        }
        const gid = parent.get(id);
        if (gid) {
          const g = d.board.find((q) => q.id === gid);
          const m = g?.members;
          const i = m ? m.indexOf(id) : -1, j = i + (dir === 'r' || dir === 'd' ? 1 : -1);
          if (m && i >= 0 && j >= 0 && j < m.length) { [m[i], m[j]] = [m[j], m[i]]; }
          continue;
        }
        shiftCards(d.board, [id], dx, dy);
      }
    }, 'nudge');
  };
  /** alt+arrows: wider / narrower by a grid step; up / down set a text card's height (wrap groups only change width) */
  const resizeSel = (dir: 'l' | 'r' | 'u' | 'd') => {
    if (!selIds.length) return;
    const step = (snapOn ? GRID : 10) * (dir === 'r' || dir === 'd' ? 1 : -1);
    const next = new Map<string, { w?: number; h?: number; text: boolean }>();
    for (const x of selected) {
      if (!sizable(x)) continue;
      if (x.kind === 'frame') { const vertical = dir === 'u' || dir === 'd'; next.set(x.id, vertical ? { h: Math.max(FRAME_MIN_H, (x.h ?? FRAME_H) + step), text: true } : { w: clampW(x, widthOf(x) + step), text: false }); continue; }
      const text = textual(x), w0 = widthOf(x);
      if (text && (dir === 'u' || dir === 'd')) {
        const drawn = x.h ?? elOf(x.id)?.offsetHeight ?? estH(x);
        next.set(x.id, { h: fitH(x.id, w0, drawn + step, drawn).h, text });
      } else {
        const w = clampW(x, w0 + step);
        next.set(x.id, { w, h: text ? fitH(x.id, w, x.h, estH(x)).h : undefined, text });
      }
    }
    edit((d) => d.board.forEach((x) => {
      const n = next.get(x.id);
      if (!n) return;
      if (n.w !== undefined) setW(x, n.w);
      if (n.text) setH(x, n.h);
    }), 'resize-keys');
  };

  /** what a status on the selection goes to: the cards, groups and frames selected, not what is in them (a reference shown as its card: the source) */
  const markable = () => {
    const out = new Map<string, { at: { board: string; id: string }; card: BoardItem }>();
    for (const x of selected) {
      const t = x.kind === 'ref' ? (x.refView === 'card' ? refTarget(store.state.project, x.ref) : undefined) : { board: boardId, card: x };
      if (t && t.board !== TIMELINE) out.set(`${t.board}/${t.card.id}`, { at: { board: t.board, id: t.card.id }, card: t.card });
    }
    return [...out.values()];
  };
  /** what a verdict on the selection goes to: the same, less what is still to be generated */
  const judgeable = () => markable().filter((m) => canJudge(m.card));

  // ---- folding -----------------------------------------------------------------------------------------------------
  /** what should stay where it is on the screen while the board around it changes size */
  const still = useRef<{ id: string; x: number; y: number } | null>(null);
  const keepStill = (id: string) => { const r = elOf(id)?.getBoundingClientRect(); still.current = r ? { id, x: r.left, y: r.top } : null; };
  useLayoutEffect(() => {
    const s = still.current, r = s && elOf(s.id)?.getBoundingClientRect();
    still.current = null;
    if (s && r && (Math.abs(r.left - s.x) > 0.5 || Math.abs(r.top - s.y) > 0.5)) setView((v) => ({ ...v, x: v.x + s.x - r.left, y: v.y + s.y - r.top }));
  }, [folding, news]);
  const openFolds = (ids: string[]) => { if (ids[0]) keepStill(ids[0].replace(/^pile:/, '')); folds.open(boardId, ids); };
  const foldFrames = (ids: string[]) => {
    if (!ids.length) return;
    keepStill(ids[0]);
    const inside = new Set(withMembers(ids, board).filter((x) => !ids.includes(x)));
    setSelIds((s) => s.filter((x) => !inside.has(x)));
    folds.fold(boardId, ids);
  };
  /** open what a card is put away in */
  const openTo = (id: string) => {
    const now = folds.of(boardId), cards = boardCards(store.state.project, boardId), up = holdersOf(id, holderMap(cards));
    const shut = folds.shutNow(now, cards, media), need = up.filter((k) => shut.has(k));
    const box = up[0] ?? ROOT;
    if (folding.tucked.get(box)?.includes(id) || foldBoard(cards, { shut: new Set(), open: now.open, tuck, short }).hidden.get(id) === box) need.push(pile(box));
    if (need.length) folds.open(boardId, need);
  };
  /** the toolbar's button: everything open, or finished shots, replaced takes and long texts put away */
  const allOpen = foldState.all;
  const toggleFolds = () => {
    const first = selIds.find((id) => elOf(id)) ?? board.find((b) => { const r = rects.get(b.id); return b.kind === 'frame' && r && inView(r); })?.id;
    if (first) keepStill(first);
    if (allOpen) folds.foldFinished(boardId, board, media); else folds.openAll(boardId);
  };
  // a card selected from elsewhere (an agent, the timeline, one just put in) is shown
  useEffect(() => { const gone = selIds.filter((id) => foldedWas.current.hidden.has(id)); if (gone.length && !loose) gone.forEach(openTo); }, [selIds]);

  // ---- what is new: seen once it was selected and left again ---------------------------------------------------------
  const looked = useRef<string | null>(null), pressed = useRef(false);
  /** the person went to this card */
  const look = (id: string) => { const was = looked.current; if (was && was !== id) leave(was); looked.current = newsOn(boardId)[id] ? id : null; };
  const leave = (id: string) => {
    const go = () => {
      if (pressed.current) { setTimeout(go, 150); return; } // (the board does not move under a drag)
      const at = pl.get().sel[0];
      if (at) keepStill(at);
      markSeen([{ board: boardId, card: id }]);
    };
    setTimeout(go, 120);
  };
  useEffect(() => { const id = looked.current; if (id && !selIds.includes(id)) { looked.current = null; leave(id); } }, [selIds]);
  useEffect(() => {
    const down = () => { pressed.current = true; }, up = () => { pressed.current = false; };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mouseup', up, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('mouseup', up, true); if (looked.current) markSeen([{ board: boardId, card: looked.current }]); };
  }, []);
  /** on to the next card with something new: on this board in its order, then on the others */
  const nextNew = () => {
    const walk = (k: string): string[] => flowKids(board, flows, k).concat(board.filter((c) => (flows.in.get(c.id) ?? ROOT) === k && !flows.placed.has(c.id)).map((c) => c.id)).flatMap((id) => [id, ...(byId.get(id)?.members ? walk(id) : [])]);
    const order = walk(ROOT), list = order.filter((id) => newsOn(boardId)[id]);
    const at = Math.max(-1, ...selIds.map((id) => order.indexOf(id)));
    const next = list.find((id) => order.indexOf(id) > at) ?? list.find((id) => !selIds.includes(id));
    if (next) { reveal(next); return; }
    const other = boardList.find((b) => b.id !== boardId && boardCards(project, b.id).some((c) => newsOn(b.id)[c.id]));
    const card = other && boardCards(project, other.id).find((c) => newsOn(other.id)[c.id]);
    if (other && card) goToCard(other.id, card.id);
    else { looked.current = null; markSeen(list.map((card) => ({ board: boardId, card }))); flash(list.length ? 'That was the last new one' : 'Nothing new'); } // (the one it was on)
  };

  // ---- keyboard (only while the canvas has focus; stops the editor's global shortcuts) ---------------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === ' ') { stop(); spaceDown.current = true; ref.current?.classList.add('panning'); return; }
    if ((k === 'delete' || k === 'backspace') && selIds.length) { stop(); remove(new Set(selIds), 'card(s)'); return; }
    // the verdict on the selection; Ctrl+A with nothing selected (or nothing to judge in it) selects all
    if (ctrl && !e.shiftKey && !e.altKey && (k === 'a' || k === 'j')) {
      stop();
      const marks = judgeable();
      if (marks.length) { if (!e.repeat) toggleVerdict(marks, k === 'a' ? 'approved' : 'rejected'); } else if (k === 'a') setSelIds(board.filter((b) => !isHidden(b.id) && matches(b)).map((b) => b.id));
      return;
    }
    if (ctrl && !e.shiftKey && !e.altKey && k === 't') { stop(); if (!e.repeat) cycleStatus(markable()); return; }
    if (isFrameKey(e)) { stop(); if (!e.repeat) keyFrame(); return; }
    if (ctrl && k === 'd') { stop(); duplicate(e.shiftKey); return; }
    if (ctrl && k === 'g') { stop(); if (e.shiftKey) ungroup(); else makeGroup(); return; }
    if (ctrl && !e.shiftKey && !e.altKey && /^[0-4]$/.test(e.key) && layByKey(Number(e.key))) { stop(); return; }
    if (ctrl && (k === 'c' || k === 'x' || k === 'v')) return; // the browser's copy / cut / paste events do the work
    if (k === 'escape' && (selIds.length || ask || framing)) { stop(); if (framing) { setFraming(false); return; } setAsk(false); setSelIds([]); return; }
    if ((k === 'enter' || k === 'f2') && selIds.length === 1) { stop(); setEditing(selIds[0]); return; }
    if (!ctrl && !e.altKey && ['+', '=', '-', '_'].includes(k)) {
      stop();
      const dir = k === '+' || k === '=' ? 1 : -1;
      if (selIds.length) zoomContent(dir); else zoomBy(1.4 ** dir);
      return;
    }
    if (!ctrl && !e.altKey && !e.shiftKey && k === 'n') { stop(); nextNew(); return; }
    if (!ctrl && !e.altKey && !e.shiftKey && k === 'o') { stop(); if (!e.repeat) setOutline(!outline); return; }
    if (!ctrl && !e.altKey && !e.shiftKey && k === 'f') { stop(); if (!e.repeat) { const fs = selected.filter(foldable), on = fs.filter((f) => !folding.shut.has(f.id)).map((f) => f.id); if (!fs.length) toggleFolds(); else if (on.length) foldFrames(on); else openFolds(fs.map((f) => f.id)); } return; }
    if (k.startsWith('arrow') && !ctrl) {
      stop();
      const dir = k === 'arrowleft' ? 'l' : k === 'arrowright' ? 'r' : k === 'arrowup' ? 'u' : 'd';
      if (e.altKey) resizeSel(dir);
      else if (e.shiftKey) moveSel(dir);
      else navigate(dir);
    }
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); spaceDown.current = false; ref.current?.classList.remove('panning'); }
  };

  // drops: image files, cards from another board, media from the list
  const onDrop = (e: React.DragEvent) => {
    setOver(false);
    const at = toCanvas(e.clientX - 105, e.clientY - 20);
    const fs = [...e.dataTransfer.files].filter((f) => isImageFile(f));
    if (fs.length) {
      e.preventDefault();
      const onCard = byId.get((e.target as HTMLElement).closest<HTMLElement>('.bcard[data-id]')?.dataset.id ?? '');
      if (takesPictures(onCard)) void addImagesTo(onCard!.id, fs);
      else void imageCards(fs, place(at), baseTags()).then(pasteCards, (err) => flash(`image not saved: ${err?.message ?? err}`));
      return;
    }
    // sections from the plan timeline: blocks (frames for that part of the song), one under the other
    const secs = e.dataTransfer.getData(SECTIONS_MIME);
    if (secs) {
      e.preventDefault();
      const fresh = sectionBlocks((JSON.parse(secs) as { ids: string[] }).ids, place(toCanvas(e.clientX - 105, e.clientY - 12)));
      if (!fresh.length) return;
      put(fresh);
      setSelIds(fresh.map((r) => r.id));
      flash(`Added ${fresh.length} block${fresh.length === 1 ? '' : 's'} - put cards in ${fresh.length === 1 ? 'it' : 'them'}; their pictures and clips can go on the timeline there - Ctrl+Z to undo`);
      return;
    }
    const cards = e.dataTransfer.getData('application/x-mv-plan-cards');
    if (cards) {
      const j = JSON.parse(cards) as { board: string; ids: string[] };
      if (j.board === boardId) return;
      e.preventDefault();
      const n = sendCards(j.ids, j.board, boardId, e.altKey, frameAt(toCanvas(e.clientX, e.clientY)));
      flash(`${e.altKey ? 'Copied' : 'Moved'} ${n} card(s) here - Ctrl+Z to undo`);
      return;
    }
    // from the AI panel: a picture (a new card, or onto a card to join its pictures) or text (a note card)
    const pic = e.dataTransfer.getData('application/x-mv-chat-image');
    if (pic) {
      e.preventDefault();
      const src = (JSON.parse(pic) as { src: string }).src;
      const onCard = byId.get((e.target as HTMLElement).closest<HTMLElement>('.bcard[data-id]')?.dataset.id ?? '');
      if (onCard && takesPictures(onCard)) { editItem(onCard.id, (x) => { x.text = [x.text?.trimEnd(), `![](${src})`].filter(Boolean).join('\n'); }); flash('Added the picture to the card - Ctrl+Z to undo'); }
      else add({ kind: 'note', text: `![](${src})`, w: 240 }, false, at);
      return;
    }
    const said = e.dataTransfer.getData('application/x-mv-ai-text');
    if (said.trim()) { e.preventDefault(); add({ kind: 'note', text: said.trim(), w: 240 }, false, at); return; }
    const mid = e.dataTransfer.getData('application/x-mv-media');
    if (!mid) return;
    e.preventDefault();
    put([{ id: uid('b'), kind: 'media', media: mid, text: mid, tags: baseTags(), ...place(at) }]);
  };

  const lyricCards = () => {
    const lines = lyrics.split(/\r?\n/).map((l) => l.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean);
    const have = new Set(board.filter((b) => b.kind === 'lyric').map((b) => b.text));
    const fresh = lines.filter((l) => !have.has(l));
    if (!fresh.length) return;
    edit((d) => { const base = [...d.board]; fresh.forEach((l, i) => { const c = card('lyric', l, ['lyrics'], undefined, base, i); d.board.push({ ...c, x: snapTo(c.x), y: snapTo(c.y) }); }); });
  };

  // ---- selection actions -------------------------------------------------------------------------
  /** Merge the selected text cards into one note (footage/image cards stack underneath it). */
  const combine = () => {
    const sorted = abs(selected.filter((b) => !isBox(b) && b.kind !== 'ref')).sort(reading);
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
    const frame = enclosingFrame(sorted.map((b) => b.id), board), sc = scrollIn(board, frame);
    const anchor = firstInFlow(sorted.map((b) => b.id));
    edit((d) => {
      if (merged && anchor) { d.board.push(merged); insertCards(d.board, [merged.id], anchor.container, anchor.id); } // where the first of them was
      const drop = new Set(texts.map((b) => b.id));
      d.board = d.board.filter((b) => !drop.has(b.id));
      for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !drop.has(m));
      setFrame(d.board, [...pos.keys()].filter((id) => !parent.has(id)), frame);
      d.board.forEach((b) => { const p = pos.get(b.id); if (p) { b.x = p.x + sc.x; b.y = p.y + sc.y; b.tags = [...new Set([...b.tags, ...tags])]; } });
      if (merged && !anchor) { d.board.push(merged); intoFrame(d.board, [merged.id], frame); }
    });
    setSelIds([...(merged ? [merged.id] : []), ...others.map((b) => b.id)]);
    flash(`Combined ${texts.length} text card(s)${others.length ? `, stacked ${others.length} clip(s)` : ''} - Ctrl+Z to undo`);
  };

  /** tags live in the text (`#tag`); cards without a text of their own (footage) keep them in the tag list */
  const addTag = (t: string) => {
    const tag = t.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
    if (!tag) return;
    const inText = /^\p{L}[\p{L}\p{N}_/-]*$/u.test(tag);
    edit((d) => d.board.forEach((b) => {
      if (!sel.has(b.id) || isBox(b) || b.kind === 'ref' || cardTags(b).includes(tag)) return;
      if (inText && b.kind !== 'media') { const t = (b.text ?? '').trimEnd(); b.text = `${t}${!t ? '' : /(^|\n)[ \t]*```$/.test(t) ? '\n' : ' '}#${tag}`; }
      else b.tags.push(tag);
    }));
  };

  /** AI over the selection: results land next to it (or replace its text cards) and become the new selection. */
  const runAI = async (p: Pick<AiPreset, 'prompt' | 'mode' | 'replace'>) => {
    const src = abs(selected.filter((b) => !isBox(b) && b.kind !== 'ref')).sort(reading);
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
    const frame = enclosingFrame(src.map((b) => b.id), board), sc = scrollIn(board, frame);
    edit((d) => {
      const drop = new Set(replaced.map((b) => b.id));
      d.board = d.board.filter((b) => !drop.has(b.id));
      for (const g of d.board) if (g.members) g.members = g.members.filter((m) => !drop.has(m));
      if (p.replace) { setFrame(d.board, kept.filter((b) => !parent.has(b.id)).map((b) => b.id), frame); d.board.forEach((b) => { const q = pos.get(b.id); if (q) { b.x = q.x + sc.x; b.y = q.y + sc.y; } }); }
      fresh.forEach((b) => d.board.push({ ...b, ...pos.get(b.id)! }));
      intoFrame(d.board, fresh.map((b) => b.id), frame);
      // in an auto layout: right after the last of the cards they were made from
      const k = frame ?? ROOT;
      if (flowOf(k)) { const order = flowKids(board, flows, k); const last = src.map((b) => b.id).filter((id) => order.includes(id) && !replaced.some((r) => r.id === id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop(); insertCards(d.board, fresh.map((b) => b.id), k, last ? nextInFlow(board, flows, last) : undefined); }
    });
    setSelIds(fresh.map((b) => b.id));
    flash(`${p.replace ? `Replaced ${replaced.length} with` : 'Added'} ${fresh.length} AI card(s) - Ctrl+Z to undo`);
  };

  // ---- generate (gen/) --------------------------------------------------------------------------------------------
  /** picture requests an agent prepared for this board, waiting to be confirmed */
  const prepared = useBatch();
  useEffect(() => {
    const f = () => setGen(true);
    if (takeBarWish()) f();
    window.addEventListener('mv-gen-open', f);
    return () => window.removeEventListener('mv-gen-open', f);
  }, []);
  /** where the waiting cards of a request go (core/place.ts): free spots around the cards it builds on, else mid-view */
  const genPlacer = (from?: string[]): Placer => {
    const ids = from ?? selIds;
    const frame = commonFrame(ids, board); // what is made from cards in a frame goes into it
    // in an auto layout: right after the last of the cards it is made from
    const order = flowKids(board, flows, frame ?? ROOT);
    const after = ids.filter((id) => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)).pop();
    /** how far down the canvas (screen px) the bar covers it */
    const underBar = () => {
      const bar = wrap.current?.querySelector('.selbar.gb'), r = ref.current?.getBoundingClientRect();
      return Math.max(16, (bar && r ? bar.getBoundingClientRect().bottom - r.top : 0) + 16);
    };
    return {
      frame,
      after,
      spots: (n, aspect) => {
        // the board as it is now: sending took a moment
        const cards = boardCards(store.state.project, boardId);
        const m = measure(), holds = holderMap(cards), seen = drawer(cards, m), s = scrollIn(cards, frame);
        /** a card or box where it lies, in the units the new cards are stored in (those of their frame) */
        const boxOf = (c: BoardItem): Rect => {
          const r = m.get(c.id) ?? { ...seen(c), w: wOf(c), h: estH(c) };
          return { x: r.x + s.x, y: r.y + s.y, w: r.w, h: r.h };
        };
        const taken = cards.filter((c) => holds.get(c.id) === frame).map((c) => {
          const r = boxOf(c), label = c.kind === 'frame' && (c.title || isBlock(c)) ? GRID : 0; // a frame's label stands above it
          return { ...r, y: r.y - label, h: r.h + label };
        });
        const head = !frame && headCard ? m.get(headCard.id) : undefined;
        if (head) taken.push(head);
        const src = outermost(ids, cards).filter((id) => id !== frame).flatMap((id) => cards.filter((c) => c.id === id)).map(boxOf);
        const x = Math.min(...src.map((r) => r.x)), y = Math.min(...src.map((r) => r.y));
        const from = src.length ? { x, y, w: Math.max(...src.map((r) => r.x + r.w)) - x, h: Math.max(...src.map((r) => r.y + r.h)) - y } : undefined;
        const f = frame ? cards.find((c) => c.id === frame) : undefined;
        const el = ref.current, v = viewRef.current, under = underBar();
        return placeCards({
          n, from, taken,
          size: { w: GEN_W, h: Math.round(Math.min(360, aspect ? GEN_W / aspect : 110) + 70) },
          frame: f ? { x: f.x, y: f.y, w: f.w ?? FRAME_W, h: f.h ?? FRAME_H, shows: boxOf(f) } : undefined,
          view: el ? { x: -v.x / v.z + s.x, y: (under - v.y) / v.z + s.y, w: el.clientWidth / v.z, h: Math.max(0, el.clientHeight - under) / v.z } : undefined,
        });
      },
      // once drawn: a frame that had to take them past its bounds scrolls to them, then the canvas brings the first
      // out from under the bar
      shown: (made) => requestAnimationFrame(() => requestAnimationFrame(() => {
        for (const id of [...made].reverse()) showInFrames(elOf(id), viewRef.current.z);
        requestAnimationFrame(() => {
          const el = ref.current, r = measure().get(made[0]);
          if (!el || !r) return;
          const v = viewRef.current, under = underBar();
          const sx = r.x * v.z + v.x, sy = r.y * v.z + v.y, sw = r.w * v.z;
          const offX = sx < 0 || sx + sw > el.clientWidth, offY = sy < under || sy > el.clientHeight - 80;
          if (offX || offY) setView({ ...v, x: v.x + (offX ? Math.max(16, Math.min(sx, el.clientWidth - sw - 16)) - sx : 0), y: v.y + (offY ? Math.min(under, el.clientHeight - 120) - sy : 0) });
        });
      })),
    };
  };

  // jump to a card from elsewhere (a block's attached card in the lyrics stage, a block on the timeline)
  const reveal = (id: string, startEdit = false, whole = false) => {
    const cards = boardCards(store.state.project, boardId);
    const c = cards.find((x) => x.id === id);
    if (!c || !ref.current) return;
    openTo(id);
    setOutline(false);
    setSelIds([id]);
    look(id);
    // once drawn: scroll the frames around it, then bring the canvas to it
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      showInFrames(elOf(id), viewRef.current.z);
      requestAnimationFrame(() => {
        const q = measure().get(id) ?? { x: c.x, y: c.y, w: wOf(c), h: estH(c) };
        if (whole) {
          const pad = 40;
          const z = Math.max(MIN_Z, Math.min(1, (el.clientWidth - pad * 2) / q.w, (el.clientHeight - pad * 2) / q.h));
          setView({ z, x: (el.clientWidth - q.w * z) / 2 - q.x * z, y: pad - q.y * z });
        } else setView((v) => { const z = c.kind === 'frame' ? v.z : Math.max(v.z, .7); return { z, x: el.clientWidth / 2 - (q.x + q.w / 2) * z, y: el.clientHeight / 3 - q.y * z }; }); // (near enough to read it)
      });
    });
    if (startEdit) setEditing(id);
  };
  useEffect(() => {
    const f = (e: Event) => reveal((e as CustomEvent<string>).detail);
    window.addEventListener('mv-board-focus', f);
    return () => window.removeEventListener('mv-board-focus', f);
  }, [boardId]);
  useEffect(() => { if (focus && board.some((b) => b.id === focus.id)) { reveal(focus.id, focus.edit, focus.fit); pl.set({ focus: null }); } }, [focus?.n]);

  /** link the selection to its first card (reading order), or unlink them again */
  const linkSel = (on: boolean) => {
    const src = abs(selected.filter((b) => !isBox(b) && b.kind !== 'ref')).sort(reading);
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
  /** where a link meets a card: what shows of it (nothing does when its frame is scrolled elsewhere) */
  const linkEnd = (b: BoardItem) => { const m = rects.get(b.id); return { r: m?.vis ?? rectOf(b), shown: (!m || !!m.vis) && inView(m?.vis ?? rectOf(b)) }; };
  const edgesNow = useMemo(() => edges(board), [board]);

  /** where a reference points: open that board and show the card */
  const goToSource = (r: NonNullable<BoardItem['ref']>) => pl.goTo(r);
  /** cut a picture made of several into one card per cell, next to its card */
  const splitPicture = async (id: string, src: string, rows?: number, cols?: number) => {
    const c = byId.get(id);
    if (!c) return;
    try {
      flash('Splitting…');
      const img = await loadPic(src);
      const g = findGrid(img, { rows, cols });
      if (g.boxes.length < 2) { flash('Only one picture found — try rows × cols'); return; }
      if (g.boxes.length > 64) { flash(`${g.boxes.length} cells is too many — try rows × cols`); return; }
      const paths = await Promise.all(g.boxes.map((b, i) => saveCrop(img, src, b, cropName(src, `r${Math.floor(i / g.cols) + 1}c${(i % g.cols) + 1}`))));
      const made = putPictures(boardId, c, paths, g.boxes, g.cols, [], [], '', `Split a picture into ${paths.length} cards`, { src, w: img.naturalWidth, h: img.naturalHeight });
      setSelIds(made);
      flash(`Split into ${g.rows}×${g.cols} cards${g.how === 'even' ? ' (cut evenly)' : ''} - Ctrl+Z to undo`);
    } catch (e: any) { flash(`not split: ${e?.message ?? e}`); }
  };
  // ---- blocks: what of their cards' pictures / clips is on the editor timeline (blocks.ts) ----
  const blocks = useMemo(() => blockStates(project, boardId, media), [project, boardId, media]);
  const cardBlock = useMemo(() => { const m = new Map<string, string>(); for (const [id, st] of blocks) for (const c of st.cards.keys()) m.set(c, id); return m; }, [blocks]);
  const mainOf = (id: string) => {
    const bid = cardBlock.get(id), st = bid ? blocks.get(bid) : undefined, c = st?.cards.get(id);
    if (!st?.sec || !c) return undefined;
    const toggle = stab(`${id}:main`, (a: Asset) => (c.on.has(a.src) ? unmark(boardId, st.block.id, a) : void makeMain(boardId, st.block.id, a).catch((e) => flash(`not put on the timeline: ${e?.message ?? e}`))));
    return { assets: c.assets, on: c.on, color: sectionColor(st.sec), toggle };
  };
  const blockInfo = (f: BoardItem) => {
    if (!isBlock(f)) return undefined;
    const st = blocks.get(f.id), sec = st?.sec;
    return {
      name: blockName(project, f), color: sec ? sectionColor(sec) : '#888', span: sec ? { start: sec.start, end: sec.end } : undefined,
      marked: st?.marked ?? 0, total: st?.total ?? 0,
      onJump: sec ? () => pl.set({ timeline: true, tlFocus: { id: f.ref!.id, n: Date.now() } }) : undefined,
    };
  };
  const renderCard = (b: BoardItem, inGroup: boolean) => {
    if (b.kind === 'ref') {
      const t = refTarget(project, b.ref);
      if (!t || (b.refView ?? 'index') === 'index') {
        return <RefDot key={b.id} b={b} no={refNo.get(b.id) ?? 1} missing={!t} title={t ? cardLabel(t.card) : ''} selected={sel.has(b.id)} inGroup={inGroup}
          onDown={(e) => onCardDown(e, b)} onContext={(e) => openMenu(e, b)} onGo={() => b.ref && goToSource(b.ref)} />;
      }
      // the whole source card, outlined; what is typed into it is written to the source
      const shown = shownMemo(b, t.card);
      return (
        <CardLabels.Provider key={b.id} value={t.board === boardId ? labels : labelsMemo(boardCards(project, t.board))}>
        <CardView b={shown} isRef main={mainOf(b.id)} judge={t.board === TIMELINE ? undefined : { board: t.board, id: t.card.id }} media={shown.kind === 'media' ? media.find((x) => x.id === shown.media) : undefined}
          selected={sel.has(b.id)} dim={false} editing={editing === b.id} allTags={tagNames} inGroup={inGroup}
          onDown={stab(`${b.id}:down`, (e: React.MouseEvent) => onCardDown(e, b))} onEdit={stab(`${b.id}:edit`, (on: boolean) => setEditing(on ? b.id : null))}
          onPatch={stab(`${b.id}:patch`, (fn: (x: BoardItem) => void) => editBoard(t.board, (d) => { const x = d.board.find((q) => q.id === t.card.id); if (x) fn(x as BoardItem); }))}
          onResize={stab(`${b.id}:size`, (e: React.MouseEvent, edge: Edge) => onResize(e, b, edge))} onContext={stab(`${b.id}:menu`, (e: React.MouseEvent) => openMenu(e, b))}
          onImageMenu={stab(`${b.id}:imgmenu`, (e: React.MouseEvent, src: string) => openMenu(e, b, src))} onPatchOwn={stab(`${b.id}:own`, (fn: (x: BoardItem) => void) => editItem(b.id, fn))}
          onLoad={bump} onImage={stab(`${b.id}:zoom`, (src: string) => setZoomImg({ src, card: b.id }))} />
        </CardLabels.Provider>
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
      allTags={tagNames}
      inGroup={inGroup}
      onDown={stab(`${b.id}:down`, (e: React.MouseEvent) => onCardDown(e, b))}
      onEdit={stab(`${b.id}:edit`, (on: boolean) => setEditing(on ? b.id : null))}
      onPatch={stab(`${b.id}:patch`, (fn: (x: BoardItem) => void) => editItem(b.id, fn, tallKey(b.id)))}
      onResize={stab(`${b.id}:size`, (e: React.MouseEvent, edge: Edge) => onResize(e, b, edge))}
      onContext={stab(`${b.id}:menu`, (e: React.MouseEvent) => openMenu(e, b))}
      onImageMenu={stab(`${b.id}:imgmenu`, (e: React.MouseEvent, src: string) => openMenu(e, b, src))}
      onLoad={bump}
      onImage={stab(`${b.id}:zoom`, (src: string) => setZoomImg({ src, card: b.id }))}
      page={b.page && boardExists(project, b.page) ? { count: boardCards(project, b.page).length, open: stab(`${b.id}:page`, () => pl.open(b.page!)) } : undefined}
      judge={{ board: boardId, id: b.id }}
      main={mainOf(b.id)}
      news={news[b.id]}
      short={folding.short.has(b.id) ? (foldState.open.has(b.id) ? 'open' : folding.short.get(b.id)) : undefined}
      onShort={folding.short.has(b.id) ? stab(`${b.id}:short`, () => { keepStill(b.id); if (folds.of(boardId).open.has(b.id)) folds.close(boardId, [b.id]); else folds.open(boardId, [b.id]); }) : undefined}
    />
  );
  /** a frame that can be folded: it holds something */
  const foldable = (f: BoardItem) => f.kind === 'frame' && !!f.members?.length;
  /** what a container lays out, as it is drawn: less what is put away, with the pile of earlier takes where the first of them was */
  const drawKids = (k: string): React.ReactNode[] => {
    const earlier = folding.tucked.get(k), open = foldState.open.has(pile(k));
    return flowKids(board, flows, k).flatMap((id) => {
      const first = earlier?.[0] === id ? [
        <button key={`pile-${k}`} className={`bf-more pile ${open ? 'open' : ''}`} title={open ? 'put them away again' : 'rejected, and made again since: click to see them'} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); if (k) keepStill(k); if (open) folds.close(boardId, [pile(k)]); else folds.open(boardId, [pile(k)]); }}>
          {open ? <L.ChevronDown /> : <L.ChevronRight />}<span>{takesOf(earlier)} earlier take{takesOf(earlier) === 1 ? '' : 's'}</span>
        </button>] : [];
      return [...first, ...(isHidden(id) ? [] : [renderItem(byId.get(id)!, true)])];
    });
  };
  const takesOf = (ids: string[]) => ids.filter((id) => byId.get(id) && cardFiles(byId.get(id)!).length).length;
  const membersOf = (h: BoardItem) => (h.members ?? []).map((id) => byId.get(id)).filter((c): c is BoardItem => !!c && held.get(c.id) === h.id);
  /** a frame's auto layout (none: it is free) */
  const flowOf = (id: string): Flow | undefined => { const l = flows.layout.get(id); return l && l !== 'free' ? l : undefined; };
  /** `placed`: by the auto layout of what it is in (else where its x / y say) */
  const renderFrame = (f: BoardItem, placed: boolean) => {
    const shut = folding.shut.get(f.id);
    const flow = shut ? 'wrap' : flowOf(f.id);
    const kids = membersOf(f);
    const face = (shut?.face ?? []).flatMap((id) => { const c = byId.get(id); return c && !loose?.has(id) ? [c] : []; });
    const inside = shut ? withMembers([f.id], board).flatMap((id) => byId.get(id) ?? []).filter((c) => isHidden(c.id)) : [];
    const fold = !foldable(f) || filtering ? undefined : {
      shut: !!shut, toggle: () => (shut ? openFolds([f.id]) : foldFrames([f.id])),
      ...(shut ? {
        rest: tallyText(shut.rest), n: tallyCount(shut.rest), w: Math.max(230, face.slice(0, face.length > 3 ? Math.ceil(face.length / 2) : 3).reduce((n, c) => n + wOf(c) + FLOW_GAP, FLOW_GAP)), // (four and more: in two rows)
        waiting: inside.filter((c) => c.proposal || c.gen || c.ask).length, unjudged: inside.filter((c) => awaitsVerdict(c, media)).length, fresh: inside.filter((c) => news[c.id]).length,
      } : {}),
    };
    return (
      <FrameView key={f.id} b={f} board={boardId} selected={sel.has(f.id)} editing={editing === f.id} over={dropGroup === f.id} block={blockInfo(f)} placed={placed} flow={flow} fold={fold}
        flowKids={shut ? face.map((c) => renderItem(c, true)) : flow ? drawKids(f.id) : undefined}
        onDown={(e) => onFrameDown(e, f)} onEdit={(on) => setEditing(on ? f.id : null)}
        onPatch={(fn) => (isBlock(f) ? editBoard(TIMELINE, (d) => { const x = d.board.find((q) => q.id === f.ref!.id); if (x) fn(x as BoardItem); }) : editItem(f.id, fn))}
        onResize={(e, edge) => onResize(e, f, edge)} onContext={(e, edge) => onFrameMenu(e, f, edge)}
        onAddAt={(e) => add({ kind: 'note', text: '' }, true, toCanvas(e.clientX - 105, e.clientY - 14), f.id)}
        onLayout={() => setTick((n) => n + 1)}>
        {shut ? null : renderLevel((flow ? kids.filter((c) => !placedHere(c.id)) : kids).filter((c) => !isHidden(c.id)))}
      </FrameView>
    );
  };
  const renderGroup = (g: BoardItem, placed: boolean) => (
    <GroupView key={g.id} b={g} board={boardId} selected={sel.has(g.id)} editing={editing === g.id} over={dropGroup === g.id} placed={placed}
      onDown={(e) => onCardDown(e, g)} onEdit={(on) => setEditing(on ? g.id : null)} onPatch={(fn) => editItem(g.id, fn)}
      onResize={(e, edge) => onResize(e, g, edge)} onContext={(e) => openMenu(e, g)} onLayout={() => setTick((n) => n + 1)}>
      {membersOf(g).filter((c) => !isBox(c)).map((b) => renderCard(b, true))}
    </GroupView>
  );
  const renderItem = (b: BoardItem, placed: boolean): React.ReactNode => (b.kind === 'frame' ? renderFrame(b, placed) : b.kind === 'group' ? renderGroup(b, placed) : renderCard(b, placed));
  /** what is placed by its own x / y on one level (absolutely positioned, or in a free frame): frames under groups under cards */
  const renderLevel = (items: BoardItem[]): React.ReactNode => [
    ...items.filter((b) => b.kind === 'frame').map((f) => renderFrame(f, false)),
    ...items.filter((b) => b.kind === 'group').map((g) => renderGroup(g, false)),
    ...items.filter((b) => !isBox(b)).map((b) => renderCard(b, false)),
  ];
  const rootFlow = flowOf(ROOT);
  /** where the board's own layout starts: below a page's heading */
  const rootTop = headCard ? GRID + Math.round(rects.get(headCard.id)?.h ?? estH(headCard)) + GRID * 2 : GRID;
  /** the card a page starts with: the page's heading, where the canvas starts. It edits the card on the board it is on. */
  /** is it a card of footage (or a reference to one)? What it shows is the media item's, not a file of the card's own */
  const isFootage = (id: string) => { const c = byId.get(id); return (c?.kind === 'ref' ? refTarget(project, c.ref)?.card : c)?.kind === 'media'; };
  /** the picture in the full-screen viewer, where it is now: the next save files a new one in its board's folder */
  const zoomSrc = (z: { src: string; card: string }) => {
    if (isFootage(z.card)) return z.src;
    const name = z.src.split('/').pop();
    for (const c of [headCard?.id === z.card ? headCard : byId.get(z.card), ...board]) {
      const pics = c ? cardImages(c.kind === 'ref' ? refTarget(project, c.ref)?.card ?? c : c) : [];
      const hit = pics.includes(z.src) ? z.src : pics.find((p) => p.split('/').pop() === name);
      if (hit) return hit;
    }
    return z.src;
  };
  /** the card whose shots are judged in the full-screen viewer: the one that shows the picture (a reference: the card it stands for) */
  const zoomJudge = (z: { src: string; card: string }) => {
    const shows = (c: BoardItem | undefined) => !!c && cardImages(c).includes(z.src) && canJudge(c);
    if (headCard && headCard.id === z.card && shows(headCard)) return { at: { board: owner!.board, id: headCard.id }, card: headCard };
    const real = (c: BoardItem | undefined) => {
      const t = c?.kind === 'ref' ? refTarget(project, c.ref) : c && { board: boardId, card: c };
      return t && t.board !== TIMELINE && shows(t.card) ? { at: { board: t.board, id: t.card.id }, card: t.card } : undefined;
    };
    const first = real(byId.get(z.card));
    if (first) return first;
    for (const c of board) { const r = real(c); if (r) return r; } // (stepped on to a picture of another card)
    return undefined;
  };

  const renderHeader = (h: BoardItem) => (
    <CardLabels.Provider key={`head-${h.id}`} value={labelsOf(boardCards(project, owner!.board))}>
    <CardView
      b={{ ...h, x: GRID, y: GRID }}
      header
      judge={{ board: owner!.board, id: h.id }}
      selected={false}
      dim={false}
      editing={editing === h.id}
      allTags={tagNames}
      onDown={(e) => e.stopPropagation()}
      onEdit={(on) => setEditing(on ? h.id : null)}
      onPatch={(fn) => editBoard(owner!.board, (d) => { const x = d.board.find((q) => q.id === h.id); if (x) fn(x as BoardItem); })}
      onResize={() => { /* the size belongs to the card on the board it is on */ }}
      onContext={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onImageMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onLoad={() => setTick((n) => n + 1)}
      onImage={(src) => setZoomImg({ src, card: h.id })}
    />
    </CardLabels.Provider>
  );

  // ---- context menu ---------------------------------------------------------------------------------------------
  const openMenu = (e: React.MouseEvent, b?: BoardItem, img?: string, inFrame?: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (b && !sel.has(b.id)) setSelIds([b.id]);
    void refreshSkills(); // skill files are edited outside the editor too
    setCtx({ x: e.clientX, y: e.clientY, bg: !b, at: toCanvas(e.clientX - 105, e.clientY - 20), frame: inFrame, img: b && img ? { id: b.id, src: img, el: (e.currentTarget as HTMLElement).closest('.bc-clip')?.querySelector('video') ?? undefined } : undefined });
  };
  const preset = (mode: string): MenuItem => { const p = AI_PRESETS.find((x) => x.mode === mode)!; return { label: p.label, title: p.prompt, disabled: running, run: () => void runAI(p) }; };
  const menuItems = (): MenuItem[] => {
    if (!ctx) return [];
    /** right-clicked on a picture: its own actions first, then everything the card offers (a picture card is all picture) */
    const picture: MenuItem[] = [];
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
      picture.push(
        ...(isLooseFile(src) ? [
          { label: 'Add to footage…', icon: <L.FilePlus2 />, title: 'moves the file itself into a media folder (no copy is left in its board folder); every card showing it follows. Cannot be undone', run: () => askFootage({ x: ctx.x, y: ctx.y, board: boardId, files: [src], go: (to) => movePicturesToFootage([src], boardId, to) }) },
          { sep: true } as MenuItem,
        ] : []),
        ...(!isVideoSrc(src) ? [
          { label: 'Copy image', icon: <L.Copy />, title: 'the picture itself, at full size, to paste anywhere', run: () => void copyImage(src).then(() => flash('Copied the image'), (e) => flash(`image not copied: ${e?.message ?? e}`)) },
          {
            label: 'Split into cards', icon: <L.Grid2x2 />, title: 'a picture made of several (a reference grid, a contact sheet): one new card per picture in it, next to this card',
            sub: [
              { label: 'Find the grid', icon: <L.ScanSearch />, title: 'from the gutters between the pictures', run: () => void splitPicture(id, src) },
              { input: 'rows × cols, e.g. 2x3', icon: <L.Grid3x3 />, onSubmit: (v: string) => { const m = /(\d+)\s*[x×*,\s]\s*(\d+)/i.exec(v); if (m) void splitPicture(id, src, Number(m[1]), Number(m[2])); else flash('write rows × cols, e.g. 2x3'); } },
            ],
          },
          { sep: true } as MenuItem,
        ] : []),
        ...(isVideoSrc(src) ? [
          { label: 'Grab this frame', icon: <L.Camera />, title: 'save the frame shown now (scrub the clip first) as a picture on this card', run: frame(false) },
          { label: 'Frame as new card', icon: <L.ImagePlus />, run: frame(true) },
          { label: 'Copy first frame', icon: <L.ImageDown />, title: 'the first frame of the clip, at the file\'s full resolution, to paste anywhere', run: () => void copyVideoFrame(src, 'first').then(() => flash('Copied the first frame'), (e) => flash(`frame not copied: ${e?.message ?? e}`)) },
          { label: 'Copy last frame', icon: <L.ImageDown />, title: 'the last frame of the clip, at the file\'s full resolution, to paste anywhere', run: () => void copyVideoFrame(src, 'last').then(() => flash('Copied the last frame'), (e) => flash(`frame not copied: ${e?.message ?? e}`)) },
          { sep: true } as MenuItem,
        ] : []),
        ...(list.length > 1 ? [
          { label: 'Make main', icon: <L.Star />, disabled: i <= 0, title: 'show this picture first, big', run: () => { move(0); showImage(id, src); } },
          { label: 'Move left', icon: <L.ArrowLeft />, disabled: i <= 0, run: () => move(i - 1) },
          { label: 'Move right', icon: <L.ArrowRight />, disabled: i < 0 || i >= list.length - 1, run: () => move(i + 1) },
        ] : []),
        { label: 'Delete image', icon: <L.Trash2 />, danger: true, title: 'takes it off the card (the file stays in its board folder)', run: () => setImages(id, (l) => l.filter((q) => q !== src)) },
        { sep: true },
      );
    }
    if (ctx.bg) {
      return [
        { label: 'New card here', icon: <L.Plus />, run: () => add({ kind: 'note', text: '' }, true, ctx.at, ctx.frame) },
        { label: 'Add images…', icon: <L.ImagePlus />, run: () => files.current?.click() },
        { label: 'Select all', icon: <L.BoxSelect />, hint: 'Ctrl+A', run: () => setSelIds(board.filter((b) => !isHidden(b.id) && matches(b)).map((b) => b.id)) },
        { label: 'Fit all in view', icon: <L.Maximize2 />, run: () => fit() },
        { label: allOpen ? 'Fold what is finished' : 'Open everything', icon: allOpen ? <L.FoldVertical /> : <L.UnfoldVertical />, hint: 'F', run: toggleFolds },
        { label: 'Outline', icon: <L.ListTree />, hint: 'O', title: 'the board as a list: its frames, and how far each is', run: () => setOutline(true) },
        ...(fresh.length ? [{ label: `Mark ${fresh.length} new as seen`, icon: <L.CheckCheck />, run: () => markSeen(fresh.map((c) => ({ board: boardId, card: c.id }))) }] : []),
        { sep: true },
        { label: 'Board layout', icon: <L.LayoutPanelLeft />, title: 'how what is on the board itself is laid out', sub: BOARD_LAYOUTS.map((l) => ({ label: l.label, icon: layoutIcon(l.id), title: l.hint, on: rootLayout === l.id, run: () => layBoard(l.id) })) },
        { label: 'Global references', icon: <L.Globe />, on: global, title: GLOBAL_HINT, run: () => setReach(boardId, global ? undefined : 'global') },
        { label: 'Local only references', icon: <L.Lock />, on: local, title: LOCAL_HINT, run: () => setReach(boardId, local ? undefined : 'local') },
        { ...mediaDirItem(boardId), icon: <L.FolderInput /> },
        { label: 'Skills…', icon: <L.WandSparkles />, title: 'the /skills you can call on a card: make, edit, share between projects', run: () => openSkills() },
      ];
    }
    const waiting = selected.length === 1 ? selected[0].gen : undefined;
    const made = selected.length === 1 ? selected[0].source?.job : undefined;
    const cards = selected.filter((b) => !isBox(b));
    const groups = selected.filter((b) => b.kind === 'group');
    const frames = selected.filter((b) => b.kind === 'frame');
    const texts = cards.filter(isTextCard);
    const one = selected.length === 1 ? selected[0] : undefined;
    const others = boardList.filter((b) => b.id !== boardId);
    const out: MenuItem[] = [];
    // an agent's proposed generations: sent from here one at a time, or together
    const proposed = selected.filter((b) => b.proposal);
    if (proposed.length) {
      const sendAll = async () => { for (const p of proposed) await sendFromCard(p.id); };
      out.push(
        { label: proposed.length === 1 ? 'Generate' : `Generate these ${proposed.length}`, icon: <L.Sparkles />, title: 'send what the agent proposed (paid ones cost money)', run: () => void sendAll() },
        { label: 'Review…', icon: <L.Eye />, title: 'the whole request: the prompt as sent, references, parameters, size, price', run: () => void reviewProposals(boardId, proposed.map((p) => p.id)) },
        { label: proposed.length === 1 ? 'Discard' : `Discard these ${proposed.length}`, icon: <L.Trash2 />, danger: true, title: 'nothing is sent', run: () => proposed.forEach((p) => discardProposal(p.id)) },
        { sep: true },
      );
    }
    const refs = selected.filter((b) => b.kind === 'ref');
    if (refs.length) {
      const show = (v: 'index' | 'card') => edit((d) => d.board.forEach((x) => { if (x.kind === 'ref' && sel.has(x.id)) { x.refView = v; if (v === 'card' && !x.w) { const t = refTarget(store.state.project, x.ref); if (t?.card.w) x.w = t.card.w; if (t?.card.h) x.h = t.card.h; } } }));
      out.push({ label: 'Show as', icon: <L.Eye />, sub: [
        { label: 'Index', icon: <L.CircleDot />, hint: 'a numbered dot', on: refs.every((r) => (r.refView ?? 'index') === 'index'), run: () => show('index') },
        { label: 'Card', icon: <L.SquareStack />, hint: 'the whole card', on: refs.every((r) => r.refView === 'card'), run: () => show('card') },
      ] });
      if (refs.length === 1 && refs[0].ref) out.push({ label: 'Go to the source', icon: <L.CornerUpLeft />, run: () => goToSource(refs[0].ref!) });
      out.push({ label: 'Make it a copy', icon: <L.CopyPlus />, title: 'replace the reference with an independent copy of the card', run: () => {
        const made: BoardItem[] = [];
        const takes = new Map<string, string>(); // reference → its copy, to sit where it sat
        for (const r of refs) { const t = refTarget(store.state.project, r.ref); if (t) { const c = { ...unpackCards(packCards([t.card]), { x: 0, y: 0 })[0], x: r.x, y: r.y }; made.push(c); takes.set(r.id, c.id); } }
        const gone = new Set(refs.map((r) => r.id));
        edit((d) => {
          for (const c of made) { const r = [...takes].find(([, v]) => v === c.id)?.[0]; const i = d.board.findIndex((x) => x.id === r); d.board.splice(i < 0 ? d.board.length : i, 0, c); } // in the reference's place
          d.board = d.board.filter((x) => !gone.has(x.id));
          for (const g of d.board) if (g.members) g.members = g.members.flatMap((m) => (!gone.has(m) ? [m] : takes.has(m) ? [takes.get(m)!] : []));
        });
        setSelIds(made.map((m) => m.id));
      } });
      out.push({ sep: true });
    }
    if (one && !isBox(one) && one.kind !== 'media') out.push({ label: pictureOnly(one) ? 'Edit title' : 'Edit', icon: <L.Pencil />, hint: 'Enter', run: () => setEditing(one.id) });
    if (one?.kind === 'frame') {
      const mine = membersOf(one).map((c) => c.id);
      if (isBlock(one)) {
        const sec = blocks.get(one.id)?.sec;
        out.push({ label: 'Rename the section…', icon: <L.Pencil />, hint: 'F2', disabled: !sec, run: () => setEditing(one.id) });
        out.push({ label: 'Show on the plan timeline', icon: <L.LocateFixed />, disabled: !sec, run: () => pl.set({ timeline: true, tlFocus: { id: one.ref!.id, n: Date.now() } }) });
      } else out.push({ label: 'Label…', icon: <L.Pencil />, hint: 'F2', run: () => setEditing(one.id) });
      out.push({ label: 'Show in the side list', icon: <L.PanelLeft />, on: !!one.outline, title: 'give the frame a row in the list of boards at the left: click it there to jump to the frame', run: () => editItem(one.id, (f) => { if (f.outline) delete f.outline; else f.outline = true; }) });
      out.push({ label: 'New card here', icon: <L.Plus />, run: () => add({ kind: 'note', text: '' }, true, ctx.at, one.id) });
      out.push({ label: 'Select what is in it', icon: <L.BoxSelect />, disabled: !mine.length, run: () => setSelIds(mine) });
      const auto = across(flows.layout.get(flows.in.get(one.id) ?? ROOT) ?? 'h');
      out.push({ label: 'Layout', icon: <L.LayoutPanelLeft />, title: 'how the frame lays out what is in it', sub: [
        { label: `Auto (${auto === 'v' ? 'column' : 'wrap'})`, icon: layoutIcon(auto), title: 'across the board or frame it is in: a column on a row, wrapping rows in a column', on: one.layout === undefined, run: () => layFrame(one, undefined) },
        ...BOARD_LAYOUTS.map((l) => ({ label: l.label, icon: layoutIcon(l.id), title: l.id === 'free' ? 'no auto layout: what is in it stays where it is put, and the frame scrolls' : l.hint, on: one.layout === l.id, run: () => layFrame(one, l.id) })),
      ] });
      if (foldable(one)) out.push(folding.shut.has(one.id)
        ? { label: 'Open', icon: <L.UnfoldVertical />, hint: 'F', title: 'show everything in it', run: () => openFolds([one.id]) }
        : { label: 'Fold to its result', icon: <L.FoldVertical />, hint: 'F', title: 'show only its approved clips or pictures; nothing is changed', run: () => foldFrames([one.id]) });
      if (!flowOf(one.id)) out.push({ label: 'Fit around the content', icon: <L.Shrink />, disabled: !mine.length, title: 'move the bounds to just around what is in the frame', run: () => {
        const q = membersOf(one).map((c) => { const m = rects.get(c.id); return { x: c.x, y: c.y, w: m?.w ?? wOf(c), h: m?.h ?? estH(c) }; });
        const x = Math.floor((Math.min(...q.map((r) => r.x)) - GRID) / GRID) * GRID, y = Math.floor((Math.min(...q.map((r) => r.y)) - GRID) / GRID) * GRID;
        editItem(one.id, (f) => { f.x = x; f.y = y; f.w = Math.ceil((Math.max(...q.map((r) => r.x + r.w)) + GRID - x) / GRID) * GRID; f.h = Math.ceil((Math.max(...q.map((r) => r.y + r.h)) + GRID - y) / GRID) * GRID; });
      } });
      out.push({ sep: true });
    }
    if (one?.kind === 'group') {
      out.push({ label: 'Label…', icon: <L.Pencil />, hint: 'Enter', run: () => setEditing(one.id) });
      out.push({ label: 'Layout', icon: <L.LayoutPanelLeft />, sub: GROUP_LAYOUTS.map((l) => ({ label: l.label, icon: l.id === 'v' ? <L.Rows3 /> : l.id === 'h' ? <L.Columns3 /> : <L.LayoutGrid />, on: (one.layout ?? 'v') === l.id, run: () => setLayout(l.id) })) });
    }
    const inside = new Set(withMembers(selIds, board));
    const unseen = fresh.filter((c) => inside.has(c.id));
    if (unseen.length) out.push({ label: unseen.length === 1 ? 'Mark as seen' : `Mark ${unseen.length} as seen`, icon: <L.CheckCheck />, title: 'what the AI added or changed here is no longer shown as new', run: () => markSeen(unseen.map((c) => ({ board: boardId, card: c.id }))) });
    // generated pictures / clips among the selection (a reference shown as its card stands for the source)
    const judged = abs(board.filter((x) => inside.has(x.id))).sort(reading).flatMap((x) => {
      const t = x.kind === 'ref' ? (x.refView === 'card' ? refTarget(project, x.ref) : undefined) : { board: boardId, card: x };
      const files = t ? generatedFiles(t.card) : [];
      return files.length ? [{ node: x.id, at: { board: t!.board, id: t!.card.id }, card: t!.card, files }] : [];
    }).filter((j, i, all) => all.findIndex((o) => o.at.id === j.at.id) === i);
    if (judged.length) {
      const single = judged.length === 1 ? judged[0] : undefined;
      // the picture that was right-clicked, else the one each card is showing
      const picks = judged.map((j) => {
        const shown = ctx.img?.id === j.node ? ctx.img.src : elOf(j.node)?.dataset.pic;
        return { at: j.at, src: shown && j.files.includes(shown) ? shown : j.files[0] };
      });
      const toAdd = judged.filter((j) => j.files.some((s) => !takeOf(j.card, s, media)));
      const n = judged.length;
      out.push({ label: single ? 'Add to timeline at playhead' : `Add ${n} to timeline at playhead`, icon: <L.ListPlus />, hint: fmtTime(store.time), title: `${single ? 'on the open composition' : 'one after the other, in reading order'} — adds it to the footage first`, run: () => addToTimeline(picks) });
      if (single) out.push({ label: 'Place on the timeline…', icon: <L.ArrowDownToLine />, title: 'opens the editor with the clip on the pointer: click a track to place it (adds it to the footage first)', run: () => placeInEditor(picks[0]) });
      out.push({ label: single ? 'Add to footage…' : `Add ${toAdd.length || n} to footage`, icon: <L.FilePlus2 />, disabled: !toAdd.length, title: `links the files into ${single ? 'a media folder, under a name you pick' : 'the board\'s media folder'} (one file on disk, cannot be undone); approving does not do this`, run: () => (single ? askFootage({ x: ctx.x, y: ctx.y, board: single.at.board, files: single.files.filter((f) => !takeOf(single.card, f, media)), go: (to) => addCardsToFootage([single.at], to) }) : addCardsToFootage(toAdd.map((j) => j.at))) });
      // what is footage already: to another folder
      const taken = [...new Set(judged.flatMap((j) => j.files.flatMap((s) => takeOf(j.card, s, media) ?? [])))].flatMap((id) => media.find((m) => m.id === id) ?? []);
      if (taken.length) out.push({ label: taken.length === 1 ? 'Move to Media folder…' : `Move ${taken.length} to Media folder…`, icon: <L.FolderInput />, title: 'moves the footage to another media folder, under another name if you like; clips and cards follow. Cannot be undone', run: () => askFootage({ x: ctx.x, y: ctx.y, board: single?.at.board ?? boardId, files: taken.map((m) => m.src), from: taken[0].src.split('/').slice(0, -1).join('/'), go: (to) => moveFootage(taken.map((m) => m.id), to) }) });
    }
    // the verdict: at hand for generated results, in the Status menu for everything
    const marks = judgeable();
    if (marks.some((j) => generatedFiles(j.card).length)) {
      const m = marks.length, all = (v: 'approved' | 'rejected') => marks.every((j) => verdictOf(j.card) === v);
      const allApproved = all('approved'), allRejected = all('rejected');
      out.push({ label: allApproved ? 'Clear approval' : m === 1 ? 'Approve' : `Approve ${m}`, icon: allApproved ? <L.Undo2 /> : <L.ThumbsUp />, hint: 'Ctrl+A', title: allApproved ? undefined : 'mark as liked; changes nothing else', run: () => toggleVerdict(marks, 'approved') });
      out.push({ label: allRejected ? 'Clear rejection' : m === 1 ? 'Reject' : `Reject ${m}`, icon: allRejected ? <L.Undo2 /> : <L.ThumbsDown />, hint: 'Ctrl+J', title: allRejected ? undefined : 'fade it', run: () => toggleVerdict(marks, 'rejected') });
    }
    const work = markable();
    if (work.length) {
      const pick = (label: string, s: Status, icon: React.ReactNode, title: string): MenuItem => { const on = work.every((w) => statusOf(w.card) === s); return { label, icon, title, on, run: () => setStatus(work.map((w) => w.at), on ? undefined : s) }; };
      const judge = (label: string, v: Verdict, hint: string, title: string): MenuItem => ({ label, icon: VERDICT_ICON[v], hint, title, disabled: !marks.length, on: marks.length > 0 && marks.every((j) => verdictOf(j.card) === v), run: () => toggleVerdict(marks, v) });
      const box = work.some((w) => isBox(w.card)) ? ', with everything in it' : '';
      out.push({ label: 'Status', icon: <L.ListTodo />, sub: [
        pick('To do', 'todo', STATUS_ICON.todo, 'mark it as still to do (Ctrl+T: to do, done, none)'),
        pick('Done', 'done', STATUS_ICON.done, `mark it as done: it fades${box}`),
        { sep: true },
        judge('Approved', 'approved', 'Ctrl+A', 'mark it as liked; changes nothing else'),
        judge('Rejected', 'rejected', 'Ctrl+J', `turn it down: it fades${box}`),
        { sep: true },
        { label: 'None', icon: <L.X />, title: 'take all of these marks off', on: work.every((w) => !statusOf(w.card) && !verdictOf(w.card)), run: () => clearMarks(work.map((w) => w.at)) },
      ] });
    }
    if (work.length) out.push({ sep: true });
    const worded = board.filter((x) => inside.has(x.id) && textual(x));
    if (worded.length) {
      const first = shownOf(worded[0]);
      const ids = new Set(worded.map((x) => x.id));
      const sizeAll = (size: (x: BoardItem) => number) => edit((d) => d.board.forEach((x) => { if (ids.has(x.id)) setTextSize(x, size(shownOf(x))); }), 'text-size');
      out.push({ slider: 'Text size', icon: <L.Type />, value: textSizeOf(first), min: TEXT_MIN, max: TEXT_MAX, step: 0.5,
        onChange: (v) => sizeAll(() => v), onReset: worded.some((x) => textSizeOf(shownOf(x)) !== baseTextSize(shownOf(x).kind)) ? () => sizeAll((x) => baseTextSize(x.kind)) : undefined });
      const auto = worded.every((x) => !x.h);
      out.push({ label: 'Auto height', icon: <L.UnfoldVertical />, on: auto, title: auto ? 'the card is as tall as its text; click to keep the height it has now' : 'make the card as tall as its text again',
        run: () => { const now = new Map(worded.map((x) => [x.id, elOf(x.id)?.offsetHeight])); edit((d) => d.board.forEach((x) => { if (ids.has(x.id)) setH(x, auto ? now.get(x.id) : undefined); })); } });
    }
    if (waiting) {
      out.push(waiting.error ? { label: 'Retry (sends it again)', icon: <L.RotateCw />, run: () => runAgain(waiting.job) } : { label: 'Stop waiting', icon: <L.Square />, run: () => stopJob(waiting.job) });
      if (waiting.error) out.push({ label: 'Check the gateway again', icon: <L.RefreshCw />, title: 'ask about the task it already has — nothing new is sent', run: () => checkAgain(waiting.job) });
    } else if (cards.length || frames.some((f) => f.members?.length)) out.push({ label: 'Generate…', icon: <L.Sparkles />, title: 'text, pictures or video from these cards (@card in the prompt)', run: () => setGen(true) });
    if (made && !waiting) out.push({ label: 'Go to the card it was made from', icon: <L.CornerUpLeft />, title: 'the card its prompt is on', run: () => goToGenerator(selected[0]) });
    if (waiting || made) out.push({ label: 'Generation details…', icon: <L.FileText />, title: 'what was sent, what it cost', run: () => showJob((waiting?.job ?? made)!) });
    if (!waiting && cards.length && !cards.some((c) => c.ask)) out.push(...skillItems(boardId, cards, selIds, skills.list));
    if (cards.length) out.push({ label: 'Pin to AI', icon: <L.Pin />, title: 'keep these cards in the AI panel\'s conversation: their text goes with every message, their pictures can be edited', run: () => { pin(...pinsFor(boardId, cards.map((c) => c.id))); openAI(); } });
    if (cards.length) out.push({ label: 'Group', icon: <L.SquareDashed />, hint: 'Ctrl+G', title: 'a border around the selected cards, laid out for you', run: makeGroup });
    if (selected.length) out.push({ label: 'Frame selection', icon: <L.Frame />, hint: 'Ctrl+F', title: 'a frame around the selection: the cards stay where they are, and move with the frame', run: frameSelection });
    if (groups.length) out.push({ label: 'Ungroup', icon: <L.Ungroup />, hint: 'Ctrl+Shift+G', title: 'remove the border; the cards stay where they are', run: ungroup });
    // nested pages: a card opens a board of its own (its cards are the page's contents, the card is its heading)
    const pageable = cards.filter((c) => !c.page && c.kind !== 'ref');
    if (pageable.length) out.push({ label: pageable.length > 1 ? `Make ${pageable.length} pages` : 'Make it a page', icon: <L.FilePlus />, title: 'the card becomes the heading of a page of its own: cards you put on the page live there, and the card stays here, showing how many', run: () => {
      const made = makePages(boardId, pageable.map((c) => c.id));
      if (made.length) flash(`${made.length === 1 ? 'Page made' : `${made.length} pages made`} — click its counter to open it`);
    } });
    if (selIds.length > 1) out.push({ input: 'page of these cards — title…', icon: <L.FilePlus />, title: 'the selected cards move onto a new page; a card with this title takes their place (pictures included)', onSubmit: (v) => {
      if (pageFromSelection(boardId, selIds, v)) flash(`Page “${v.trim()}” made from ${selIds.length} cards - Ctrl+Z to undo`);
    } });
    const paged = cards.filter((c) => c.page && boardExists(project, c.page));
    if (paged.length === 1) out.push({ label: 'Open page', icon: <L.FolderOpen />, run: () => pl.open(paged[0].page!) });
    if (paged.length) out.push({ label: paged.length > 1 ? 'Remove pages' : 'Remove page', icon: <L.FolderOutput />, title: 'the page goes, its cards move onto this board beside the card (Ctrl+Z undoes it)', run: () => {
      for (const c of paged) unmakePage(boardId, c.id);
      flash(`Removed ${paged.length === 1 ? 'the page' : `${paged.length} pages`} - its cards are on this board - Ctrl+Z to undo`);
    } });
    out.push({ sep: true });
    if (cards.length > 1) {
      out.push({ label: 'Combine', icon: <L.Merge />, title: 'merge the text cards into one; clips stack underneath', run: combine });
      out.push({ label: 'Link to the first', icon: <L.Link />, title: 'draw links from the first card (reading order) to the others — shots link to the characters, locations and styles that feed their prompt', run: () => linkSel(true) });
      out.push({ label: 'Unlink', icon: <L.Unlink />, run: () => linkSel(false) });
    }
    if (cards.length) out.push({ input: 'add a #tag…', icon: <L.Tag />, onSubmit: addTag });
    if (one && !isBox(one) && one.kind !== 'ref') out.push({ input: `title${one.title ? ` (${one.title})` : ''}…`, icon: <L.Type />, onSubmit: (v) => editItem(one.id, (x) => { x.title = v.trim() || undefined; }) });
    if (others.length) {
      out.push({ label: 'Send to board', icon: <L.SendHorizontal />, sub: (['copy', 'move'] as const).map((m) => ({ label: m === 'copy' ? 'Copy to' : 'Move to', icon: m === 'copy' ? <L.Copy /> : <L.MoveRight />, sub: others.map((o) => ({ label: o.name, run: () => { const n = sendCards(selIds, boardId, o.id, m === 'copy'); if (n) flash(`${m === 'copy' ? 'Copied' : 'Moved'} ${n} card(s) to ${o.name} - Ctrl+Z to undo`); } })) })) });
    }
    if (texts.length) {
      out.push({ label: 'AI', icon: <L.Sparkles />, sub: [preset('split'), { ...preset('merge'), disabled: running || cards.length < 2 }, preset('shotlist'), preset('prompts'), preset('characters'), preset('locations'), { sep: true }, { label: 'Prompt…', icon: <L.MessageSquare />, run: () => setAsk(true) }] });
    }
    out.push({ sep: true });
    if (one && !isBox(one) && isTextCard(one)) {
      out.push({ label: one.pinned ? 'Unpin from the lyrics AI' : 'Pin for the lyrics AI', icon: <L.Pin />, title: 'pinned cards are always given to the lyrics AI as context', run: () => editItem(one.id, (x) => { x.pinned = !x.pinned || undefined; }) });
      if (inLyrics && selBlock) out.push({ label: 'Attach to the selected block', icon: <L.Paperclip />, run: () => attachCard(selBlock, one.id) });
      if (inLyrics && curVersion) out.push({ label: 'Mark as about this version', icon: <L.GitCommitHorizontal />, run: () => markCardVersion(one.id, curVersion) });
    }
    const canAbs = selected.some((b) => placedHere(b.id) && byId.get(flows.in.get(b.id) ?? ROOT)?.kind !== 'group'), isAbs = selected.some((b) => b.abs);
    if (canAbs || isAbs) out.push({ label: 'Absolute position', icon: <L.Move />, on: isAbs && !canAbs, title: isAbs && !canAbs ? 'back into the auto layout of what it is in, where it is now' : 'out of the auto layout: placed by hand, on top (or Ctrl / Cmd while letting go of a drag)', run: () => setAbs(!(isAbs && !canAbs)) });
    out.push({ label: 'Duplicate', icon: <L.CopyPlus />, hint: 'Ctrl+D', run: () => duplicate() },
    { label: 'Duplicate as reference', icon: <L.CopyPlus />, hint: 'Ctrl+Shift+D', run: () => duplicate(true) });
    out.push({ label: 'Zoom to selection', icon: <L.Maximize2 />, run: () => fit(selected) });
    out.push({ sep: true });
    const what = !cards.length && frames.length && !groups.length ? 'frame' : !cards.length && groups.length && !frames.length ? 'group' : undefined;
    out.push({ label: what ? `Delete ${what} (keeps the cards)` : picture.length ? 'Delete card' : 'Delete', icon: <L.Trash2 />, hint: 'Del', danger: true, run: () => remove(new Set(selIds), what ?? 'card(s)') });
    if (frames.some((f) => f.members?.length)) out.push({ label: 'Delete with what is in it', icon: <L.Trash2 />, danger: true, run: () => remove(new Set(withMembers(selIds, board)), 'card(s)') });
    return [...picture, ...out];
  };

  const rootCards = board.filter((b) => !held.has(b.id));
  // tidy: the selection, or what is in the one selected frame, or everything on the board itself
  const picked = selected.length === 1 && selected[0].kind === 'frame' ? membersOf(selected[0]) : top(selected);
  const scope = picked.length ? picked : rootCards;
  const wide = withMembers((picked.length ? selected : rootCards).map((b) => b.id), board).filter((id) => { const c = byId.get(id); return c?.kind === 'frame' && c.w !== undefined && !!flowOf(id); });
  const lay = layTarget();
  const layBar = (
    <span className="lay-seg" title={`how the ${lay.what.toLowerCase()} "${lay.name}" lays out what is in it`}>
      <span className="dim">Layout</span>
      {lay.opts.map((o) => (
        <button key={o.key} className={`icon ${o.on ? 'on' : ''}`} title={`${o.label}: ${o.hint} (Ctrl / ⌘ + ${o.key})`}
          onClick={() => { if (!o.on) o.run(); ref.current?.focus({ preventScroll: true }); }}>{o.icon}</button>
      ))}
    </span>
  );
  const bar = (
    <div className="board-bar">
      {owner ? <button onClick={() => pl.open(owner.board)} title="back to the board this page is on"><L.CornerUpLeft /> {boardList.find((q) => q.id === owner.board)?.name ?? 'back'}</button> : null}
      <span className="tb-seg">
        <button className="icon" onClick={() => add({ kind: 'note', text: '' }, true)} title="a new card (or double-click the canvas where you want it)"><L.Plus /></button>
        <button className="icon" onClick={() => files.current?.click()} title="add images — or just paste or drop them on the canvas"><L.ImagePlus /></button>
        <button className={`icon ${framing ? 'on' : ''}`} onClick={() => { setFraming(!framing); ref.current?.focus({ preventScroll: true }); }} title="draw a frame: drag a rectangle on the canvas (Ctrl+F: around the selection, or a new one under the pointer)"><L.Frame /></button>
        <button className={gen ? 'on' : ''} onClick={() => setGen(!gen)} title="generate text, pictures or video — from a prompt and the selected cards"><L.Sparkles /> Generate…</button>
        <button onClick={() => setShowMedia(!showMedia)} className={showMedia ? 'on' : ''}>Footage…</button>
      </span>
      {layBar}
      <input ref={files} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) void pasteImages(fs, centre()); }} />
      {embedded ? <button onClick={lyricCards} disabled={!lyrics.trim()} title="one card per line of the lyric sheet"><L.Plus /> Lyric lines</button> : null}
      <input placeholder="filter…" value={fText} onChange={(e) => pl.set({ text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} style={{ width: 90 }} />
      <span className="grow" />
      {note ? <span className="dim board-note">{note}</span> : null}
      <BadRefsButton boardId={boardId} />
      {fresh.length ? <button className="bn-count" onClick={() => { nextNew(); ref.current?.focus({ preventScroll: true }); }} title="cards the AI added or changed since you looked: go to the next one (N). Right-click the board: mark them all as seen"><i />{fresh.length} new</button> : null}
      <button className={`icon ${outline ? 'on' : ''}`} onClick={() => { setOutline(!outline); ref.current?.focus({ preventScroll: true }); }} title="outline: the board as a list of its frames, and how far each is (O)"><L.ListTree /></button>
      <button className={`icon ${allOpen ? '' : 'on'}`} onClick={() => { toggleFolds(); ref.current?.focus({ preventScroll: true }); }} title={allOpen ? 'everything is open: fold finished shots, replaced takes and long texts (F)' : 'finished shots, replaced takes and long texts are folded: open everything (F)'}>{allOpen ? <L.UnfoldVertical /> : <L.FoldVertical />}</button>
      <button className={`icon ${viewMenu ? 'on' : ''}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setViewMenu(viewMenu ? null : { x: r.left, y: r.bottom + 2 }); }} title={`view: zoom (${Math.round(view.z * 100)}%), fit, snap to the grid`}><L.Eye /> <L.ChevronDown /></button>
      {embedded ? <button onClick={() => { pl.open(MAIN); store.set({ mode: 'plan' }); }} title="open this board in the Plan stage — more room, more boards, the blocking timeline"><L.PanelsTopLeft /> Plan</button> : null}
      <div className="menu-wrap">
        <button className={menu === 'clean' ? 'on' : ''} onClick={() => setMenu(menu === 'clean' ? null : 'clean')} title={picked.length ? 'tidy / clean up the selected cards' : 'tidy and clean up the board'}><L.LayoutGrid /> Tidy{picked.length ? ` (${picked.length})` : ''} <L.ChevronDown /></button>
        {menu === 'clean' ? <CleanupMenu board={scope} scoped={picked.length > 0} matches={matches} filtering={!!(fTags.length || fText || fVerdicts.length)} close={() => setMenu(null)} arrange={arrange} widths={{ n: wide.length, clear: () => edit((d) => { const on = new Set(wide); d.board.forEach((x) => { if (on.has(x.id)) delete x.w; }); }) }} remove={remove} /> : null}
      </div>
      {trail}
    </div>
  );

  return (
    <div className={`board ${embedded ? 'embedded' : 'plan-canvas'}`} ref={wrap}>
      {slot ? createPortal(bar, slot) : bar}
      {gen ? <GenerateBar boardId={boardId} placer={genPlacer} close={() => setGen(false)} /> : null}
      {prepared?.board === boardId ? <BatchDialog /> : null}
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
              onContextMenu={(e) => { e.preventDefault(); store.set({ footMenu: { x: e.clientX, y: e.clientY, media: m.id } }); }}>
              {m.thumb ? <img src={m.thumb.split('/').map(encodeURIComponent).join('/')} /> : null}
              <span>{m.id}</span>
            </div>
          ))}
        </div></VResize>
      ) : null}
      <div
        className={`board-canvas ${snapOn ? 'snap' : ''} ${over ? 'over' : ''} ${framing ? 'framing' : ''}`}
        ref={ref}
        tabIndex={0}
        onMouseDownCapture={framing ? drawFrame : undefined}
        onMouseDown={onBgDown}
        onContextMenu={(e) => { if (e.target === e.currentTarget || isBgEl(e.target as HTMLElement)) openMenu(e); }}
        onDoubleClick={(e) => { if (e.target === e.currentTarget || isBgEl(e.target as HTMLElement)) add({ kind: 'note', text: '' }, true, toCanvas(e.clientX - 105, e.clientY - 14)); }}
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
        <div className="board-world" ref={worldRef} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, '--inv': Math.min(2.5, 1 / view.z) } as React.CSSProperties}>
          <svg className="board-links" width={1} height={1}>
            {edgesNow.map(([a, b]) => {
              // a card that is put away: the line goes to what it is in
              const A = byId.get(folding.hidden.get(a) ?? a), B = byId.get(folding.hidden.get(b) ?? b);
              if (!A || !B || A === B) return null;
              const { r: ra, shown: va } = linkEnd(A), { r: rb, shown: vb } = linkEnd(B);
              const hit = sel.has(a) || sel.has(b);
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
          <CardLabels.Provider value={labels}>
          {headCard ? renderHeader(headCard) : null}
          {rootFlow ? (
            <div className={`bflow-root bflow l-${rootFlow}`} style={{ left: GRID, top: rootTop, width: rootFlow === 'wrap' ? WRAP_W : undefined }}>
              {drawKids(ROOT)}
            </div>
          ) : null}
          {renderLevel(board.filter((b) => !held.has(b.id) && !placedHere(b.id)))}
          </CardLabels.Provider>
          {dropLine ? <div className="flow-slot" style={{ left: dropLine.x, top: dropLine.y, width: dropLine.w, height: dropLine.h }} /> : null}
          {marquee ? <div className={`marquee ${framing ? 'frame' : ''}`} style={{ left: marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0 }} /> : null}
        </div>
        {!board.length && !headCard && !framing ? (
          <div className="hint pad board-empty">
            {embedded
              ? 'Empty board. Add notes and lyric lines, or have the AI write cards.'
              : 'Empty board. Add a card (Add ▾), paste an image or text (Ctrl+V), drop image files here, or have the AI write cards (Generate). Type #tags inside text to tag it. Right-click for more.'}
            {' '}Drag on empty space to select several cards.
          </div>
        ) : null}
        {outline ? <OutlineView boardId={boardId} media={media} news={news} sel={sel} onGo={(id, whole) => reveal(id, false, whole)} close={() => { setOutline(false); ref.current?.focus({ preventScroll: true }); }} /> : null}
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
      {viewMenu ? <ContextMenu x={viewMenu.x} y={viewMenu.y} close={() => setViewMenu(null)} items={[
        { slider: 'Zoom %', icon: <L.ZoomIn />, value: Math.round(view.z * 100), min: 3, max: 400, step: 1, onChange: (v) => zoomWith(() => v / 100), onReset: () => zoomWith(() => 1) },
        { label: 'Fit all in view', icon: <L.Maximize2 />, run: () => fit() },
        { label: 'Zoom to selection', icon: <L.ScanSearch />, disabled: !selected.length, run: () => fit(selected) },
        { sep: true },
        { label: 'Snap to grid', icon: <L.Magnet />, on: snapOn, title: 'snap cards to the 20px grid while dragging (hold Alt for free placement)', run: toggleSnap },
        { sep: true },
        { label: 'ctrl+wheel to zoom, wheel / middle-drag / space+drag to pan', icon: <L.Info />, disabled: true },
      ]} /> : null}
      {zoomImg ? <Lightbox src={zoomSrc(zoomImg)} judge={zoomJudge({ ...zoomImg, src: zoomSrc(zoomImg) })} onClose={() => setZoomImg(null)} onNav={(src) => setZoomImg({ ...zoomImg, src })}
        list={headCard?.id === zoomImg.card ? cardImages(headCard) : picsBeside(project, board, flows, zoomImg.card, rectOf)} onGrab={(p) => {
        const src = zoomSrc(zoomImg), c = board.find((x) => cardImages(x).includes(src));
        if (c) { setImages(c.id, (l) => { const n = l.slice(); n.splice(Math.max(0, n.indexOf(src)) + 1, 0, p); return n; }); flash('Frame added after the clip - Ctrl+Z to undo'); }
        else if (isFootage(zoomImg.card)) { // footage holds no pictures of its own: a card beside it
          const r = rects.get(zoomImg.card);
          add({ kind: 'note', text: `![](${p})`, w: 240 }, false, r && { x: r.x + r.w + GRID, y: r.y }, flows.in.get(zoomImg.card));
          flash('Frame added as a card - Ctrl+Z to undo');
        }
      }} /> : null}
    </div>
  );
};

/** the dot a link folds into when the card at its other end is out of view; click to go there */
const LinkDot: React.FC<{ at: { x: number; y: number }; on: boolean; hit: boolean; title: string; onGo: () => void }> = ({ at, on, hit, title, onGo }) => (
  <circle cx={at.x} cy={at.y} r={on ? 4.5 : 0} style={{ r: on ? 4.5 : 0, pointerEvents: on ? 'auto' : 'none' } as React.CSSProperties} className={`link-dot ${hit ? 'hit' : ''}`}
    onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onGo(); }}><title>{`linked to ${title} — click to go there`}</title></circle>
);

