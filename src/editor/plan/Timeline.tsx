// Plan timeline: the whole song blocked out into sections. It starts as one section; double-click (or S) splits it,
// a boundary drags (snapped to bars / beats / seconds and to cues; Alt = free), Enter or a double-click on the label
// names a section, Delete merges it into the one before. Sections are cards (plan.timeline): select them and drag them
// onto a board, where they arrive as references showing their time in / out / length (set here only). Cues are the
// project's cues, the same as on the editor timeline: right-click to add, drag the flag to move. Playback goes through
// the editor's player (it stays mounted under the stage): Space plays / pauses, L loops a section, the view follows.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { boardCards, boardsOf, cardFiles, cardImages, fmt, imageUrl, isAudioSrc, isBlock, isVideoSrc, plainText, refTarget, sectionColor, SECTIONS_MIME, sectionsOf, songEnd, stillOf, TIMELINE, type Section } from '../../core/plan';
import { barLines } from '../../core/storyboard';
import { Tempo } from '../../core/tempo';
import type { BoardItem, Cue, MediaItem, Project } from '../../core/types';
import { addCue, copyLyricLines, moveCue, moveCueEdge } from '../lyricsActions';
import { CUE_ROW_H, CUE_TIP, cueColor, cueDrawOrder, cueLabelRoom, cueTimes, isRange, packCues } from '../../core/cues';
import { CueEditor, cueMeasure } from '../CueEditor';
import { store, useStore } from '../store';
import { EnvStrips, stemsHeight, WAVE_H } from '../tlEnv';
import { tip } from '../Tooltip';
import { useZoomTarget } from '../viewZoom';
import { labelSection, mergeSection, moveBoundary, sectionsToBoard, splitSection } from './actions';
import { blockCards } from './blocks';
import { Img } from './Card';
import { ContextMenu, type MenuItem } from './Menu';
import { canvasView, pl, usePlan } from './state';

/** the ruler's own height (time labels); an expanded cue bar adds its rows above */
const RULER0 = 22;
type SnapMode = 'bar' | 'beat' | 's1' | 's05' | 'off';
const SNAP_LABEL: Record<SnapMode, string> = { bar: 'bars', beat: 'beats', s1: '1 s', s05: '½ s', off: 'free' };
const NO_CUES: Cue[] = [];
/** a reference to a section, where it is */
interface RefSpot { board: string; name: string; id: string; x: number; y: number }
const ls = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

/** a card inside a section's block, as a small preview */
interface Pv { id: string; board: string; kind: 'text' | 'img' | 'video' | 'audio'; src?: string; text?: string; tip: string }
const PV = 34, PV_TEXT = 64, PV_GAP = 3;
const clip20 = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 20 ? `${s.slice(0, 20)}…` : s; };
/** what a card shows in a preview: its picture or clip, else audio, else its first words (a reference: what it shows) */
function previewOf(p: Pick<Project, 'storyboard' | 'plan'>, board: string, c: BoardItem, media: MediaItem[]): Pv | undefined {
  const t = c.kind === 'ref' ? refTarget(p, c.ref) : { board, card: c };
  if (!t || t.board === TIMELINE) return undefined;
  const card = t.card, at = { id: c.id, board };
  const words = plainText(card.text), name = clip20(card.title?.trim() || words) || card.kind;
  if (card.kind === 'media' && card.media) {
    const m = media.find((x) => x.id === card.media);
    if (m) return m.thumb ? { ...at, kind: 'img', src: m.thumb.split('/').map(encodeURIComponent).join('/'), tip: name } : { ...at, kind: m.kind === 'video' ? 'video' : 'img', src: imageUrl(m.src), tip: name };
  }
  if (card.stock?.thumb) return { ...at, kind: 'img', src: card.stock.thumb, tip: name };
  const still = stillOf(card) ?? cardImages(card)[0];
  if (still) return { ...at, kind: isVideoSrc(still) ? 'video' : 'img', src: imageUrl(still), tip: name };
  const audio = cardFiles(card).find(isAudioSrc);
  if (audio) return { ...at, kind: 'audio', tip: card.title?.trim() || audio.split('/').pop() || 'audio' };
  const text = clip20(words || card.title || '');
  return text ? { ...at, kind: 'text', text, tip: words || card.title || '' } : undefined;
}
/** the previews that fit `rows` rows of `width` px, the rest as +N */
function fitPreviews(all: Pv[], width: number, rows: number): { shown: Pv[]; more: number } {
  const wOf = (k: Pv['kind'] | 'more') => (k === 'text' ? PV_TEXT : k === 'more' ? 24 : PV);
  const fits = (kinds: (Pv['kind'] | 'more')[]) => {
    let row = 0, x = 0;
    for (const k of kinds) { const w = wOf(k); if (x && x + w > width) { row++; x = 0; } if (row >= rows) return false; x += w + PV_GAP; }
    return true;
  };
  const kinds = all.map((a) => a.kind);
  if (fits(kinds)) return { shown: all, more: 0 };
  let k = Math.min(all.length, 80);
  while (k > 0 && !fits([...kinds.slice(0, k), 'more'])) k--;
  return { shown: all.slice(0, k), more: all.length - k };
}

/** the cards of a section's blocks as small previews, each one a way to its card: text (its first 20 characters), a
 *  picture or clip (a thumbnail; a clip scrubs as you move across it), audio (an icon) */
const SectionPreviews: React.FC<{ items: Pv[]; width: number; height: number; go: (p: Pv) => void }> = ({ items, width, height, go }) => {
  const rows = Math.floor((height + PV_GAP) / (PV + PV_GAP));
  if (!items.length || rows < 1 || width < PV) return null;
  const { shown, more } = fitPreviews(items, width, rows);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className="psec-pv" onMouseDown={stop} onDoubleClick={stop} onContextMenu={stop}>
      {shown.map((it) => (
        <button key={`${it.board}:${it.id}`} className={it.kind} draggable={false} title={`${it.tip} — click to go to the card`}
          onClick={(e) => { e.stopPropagation(); go(it); }}>
          {it.kind === 'text' ? it.text : it.kind === 'audio' ? <L.AudioLines /> : <Img src={it.src!} alt="" draggable={false} />}
        </button>
      ))}
      {more ? <button className="more" draggable={false} title={`${more} more card${more === 1 ? '' : 's'} in this section's blocks`} onClick={(e) => { e.stopPropagation(); go(items[shown.length]); }}>+{more}</button> : null}
    </div>
  );
};

export const PlanTimeline: React.FC<{ boardId: string }> = ({ boardId }) => {
  const duration = useStore((s) => s.project.duration);
  const timeline = useStore((s) => s.project.plan?.timeline);
  const secs = useMemo(() => sectionsOf({ plan: { boards: [], timeline }, duration }), [timeline, duration]);
  const storyboard = useStore((s) => s.project.storyboard);
  const plan = useStore((s) => s.project.plan);
  const media = useStore((s) => s.media);
  // each section's references on the boards (in board order): what has been planned around so far
  const refsOf = useMemo(() => {
    const m = new Map<string, RefSpot[]>();
    for (const b of boardsOf({ storyboard, plan })) {
      for (const c of b.board) {
        if (!isBlock(c)) continue;
        m.set(c.ref!.id, [...(m.get(c.ref!.id) ?? []), { board: b.id, name: b.name, id: c.id, x: c.x, y: c.y }]);
      }
    }
    return m;
  }, [storyboard, plan]);
  // what is inside each of those blocks (by the block's id): a preview per card
  const previews = useMemo(() => {
    const m = new Map<string, Pv[]>();
    const p = { storyboard, plan };
    for (const spots of refsOf.values()) for (const sp of spots) {
      const cards = boardCards(p, sp.board);
      m.set(sp.id, blockCards(cards, sp.id).sort((a, b) => a.y - b.y || a.x - b.x).flatMap((c) => previewOf(p, sp.board, c, media) ?? []));
    }
    return m;
  }, [refsOf, storyboard, plan, media]);
  /** the last reference jumped to, so the next click on the same section goes on to the next one */
  const cycle = useRef<{ sec: string; order: RefSpot[]; i: number } | null>(null);
  /** go to a section's reference on its board: first the nearest (on the open board, closest to the middle of the view),
   *  then each click the next one (the open board's by distance, then the other boards in order) */
  const openBoard = usePlan((s) => s.board);
  /** go to one reference */
  const goToSpot = (to: RefSpot) => {
    cycle.current = null;
    pl.open(to.board);
    pl.set({ sel: [to.id], focus: { id: to.id, n: Date.now() } });
  };
  const goToRef = (secId: string) => {
    const spots = refsOf.get(secId) ?? [];
    if (!spots.length) return;
    const c = cycle.current;
    const same = c && c.sec === secId && c.order.length === spots.length && c.order.every((o) => spots.some((s) => s.id === o.id));
    let order: RefSpot[], i: number;
    if (same) { order = c.order; i = (c.i + 1) % order.length; }
    else {
      const open = pl.get().board;
      const mid = canvasView.centre?.();
      const here = spots.filter((s) => s.board === open);
      const d = (s: RefSpot) => (mid && mid.board === open ? Math.hypot(s.x + 105 - mid.x, s.y + 40 - mid.y) : s.y * 10 + s.x);
      order = [...here.sort((a, b) => d(a) - d(b)), ...spots.filter((s) => s.board !== open)];
      i = 0;
    }
    cycle.current = { sec: secId, order, i };
    const to = order[i];
    pl.open(to.board);
    pl.set({ sel: [to.id], focus: { id: to.id, n: Date.now() } });
    pl.toast(order.length > 1 ? `reference ${i + 1} of ${order.length} · on “${to.name}” — click again for the next` : `on “${to.name}”`);
  };
  const cues = useStore((s) => s.project.cues) ?? NO_CUES;
  const tempoSecs = useStore((s) => s.project.tempo);
  const audio = useStore((s) => s.audio);
  const daw = useStore((s) => s.project.daw);
  const lyricLines = useStore((s) => s.project.lyrics?.lines);
  const sel = usePlan((s) => s.secSel);
  const selSet = useMemo(() => new Set(sel), [sel]);
  const select = (ids: string[]) => { pl.set({ secSel: ids }); setLyrSel((l) => (l.length ? [] : l)); };
  /** the lyric lines picked in the lyrics strip (Ctrl/Shift+click; Ctrl+C copies them) */
  const [lyrSel, setLyrSel] = useState<string[]>([]);

  // optional strips above the sections, like the editor timeline's: the song's waveform, the DAW overview, the lyrics
  const [view, setView] = useState<{ wave?: boolean; stems?: boolean; lyrics?: boolean }>(() => ({ wave: true, stems: true, ...ls('mv.plan.tl.view', {}) }));
  const flipView = (k: 'wave' | 'stems' | 'lyrics') => setView((v) => { const n = { ...v, [k]: !v[k] }; lsSet('mv.plan.tl.view', n); return n; });
  const nTracks = daw?.tracks.length ?? 0;
  const showWave = !!view.wave && !!audio;
  const showStems = !!view.stems && nTracks > 0;
  const showLyrics = !!view.lyrics && !!lyricLines?.length;
  const ENV_H = (showWave ? WAVE_H : 0) + (showStems ? stemsHeight(nTracks) : 0);
  const LY_H = showLyrics ? 22 : 0;

  const [snap, setSnap] = useState<SnapMode>(() => ls('mv.plan.tl.snap2', 'bar'));
  const [pxs, setPxs] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [scrollX, setScrollX] = useState(0);
  const [viewW, setViewW] = useState(900);
  const [viewH, setViewH] = useState(200);
  const end = songEnd({ duration });
  const tempo = useMemo(() => new Tempo(tempoSecs, audio?.meta.beats ?? [], duration), [tempoSecs, audio, duration]);
  const bars = useMemo(() => barLines(tempo, end), [tempo, end]);
  const beats = useMemo(() => tempo.beatsBetween(0, end).map((b) => b.t), [tempo, end]);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const upd = () => { setScrollX(el.scrollLeft); setViewW(el.clientWidth); setViewH(el.clientHeight); };
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); };
  }, []);

  // the whole song fits the width unless zoomed
  const fitZ = Math.max(2, (viewW - 16) / end);
  const z = pxs ?? fitZ;
  const zRef = useRef(z);
  zRef.current = z;

  // the cue bar (on the ruler): collapsed, cues share one line; expanded (its arrow), each goes on the first row of a
  // band above the time labels where neither it nor its label overlaps another
  const [cuesOpen, setCuesOpen] = useState<boolean>(() => ls('mv.plan.tl.cuesOpen', false));
  const flipCues = () => setCuesOpen((v) => { lsSet('mv.plan.tl.cuesOpen', !v); return !v; });
  const cuePack = useMemo(() => {
    const m = cueMeasure();
    return packCues(cues.map((c) => {
      const x0 = c.t * z, tw = m.measureText(c.label).width;
      return isRange(c) ? { id: c.id, a: x0 - CUE_TIP - 1, b: c.end! * z + CUE_TIP + 1, lb: x0 + tw + 9 }
        : { id: c.id, a: x0 - 7, b: x0 + 7, lb: x0 + 8 + Math.min(220, tw) + 8 };
    }));
  }, [cues, z]);
  const cueBand = cuesOpen && cues.length ? cuePack.rows * CUE_ROW_H + 2 : 0;
  // a range's label runs under its bar from its start on, up to where the next cue in its lane starts (… when cut)
  const cueRoom = useMemo(() => cueLabelRoom(cues, z, cueBand ? cuePack.row : undefined), [cues, z, cueBand, cuePack]);
  const RULER_H = RULER0 + cueBand;
  const TOP = RULER_H + ENV_H + LY_H;
  const pendingScroll = useRef<number | null>(null);
  useLayoutEffect(() => { if (pendingScroll.current != null && body.current) { body.current.scrollLeft = pendingScroll.current; pendingScroll.current = null; } }, [z]);
  const setZoom = (v: number | null) => setPxs(v === null ? null : Math.max(2, Math.min(400, v)));
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const f = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const z0 = zRef.current;
      const z1 = Math.max(2, Math.min(400, z0 * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.01)));
      pendingScroll.current = ((el.scrollLeft + px) / z0) * z1 - px;
      setPxs(z1);
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);
  // ---- focus a section (a click on a reference card's time strip): the view animates to it with 5% either side and
  // loops it; the same click again animates back and puts the loop back — unless the view was moved or zoomed since,
  // which forgets where it was (the next click focuses again) ------------------------------------------------------
  const anim = useRef(0);
  const focusMem = useRef<{ id: string; back: { L: number; R: number; fit: boolean }; at: { z: number; scroll: number }; loop: { inPoint: number | null; outPoint: number | null; loop: boolean }; set: { a: number; b: number } } | null>(null);
  /** animate the visible window to [L1, R1] (s) */
  const animateTo = (L1: number, R1: number, then?: () => void) => {
    const el = body.current;
    if (!el) return;
    const W = el.clientWidth;
    const L0 = el.scrollLeft / zRef.current, R0 = L0 + W / zRef.current;
    const id = ++anim.current, t0 = performance.now(), D = 380;
    const step = (now: number) => {
      if (id !== anim.current) return;
      const k = Math.min(1, (now - t0) / D);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const L = L0 + (L1 - L0) * e, R = R0 + (R1 - R0) * e;
      const zz = Math.max(2, Math.min(400, W / Math.max(0.05, R - L)));
      const same = Math.abs(zz - zRef.current) < 1e-9;
      zRef.current = zz;
      setPxs(zz);
      if (same) el.scrollLeft = Math.max(0, L * zz); else pendingScroll.current = Math.max(0, L * zz);
      if (k < 1) requestAnimationFrame(step);
      else if (then) requestAnimationFrame(() => requestAnimationFrame(then)); // after the last frame has been laid out
    };
    requestAnimationFrame(step);
  };
  const focusSection = (id: string) => {
    const el = body.current;
    const s = secs.find((x) => x.card.id === id);
    if (!el || !s) { if (!s) pl.toast('that section is not on the timeline any more'); return; }
    const m = focusMem.current;
    const unmoved = !!m && Math.abs(zRef.current - m.at.z) / m.at.z < 0.01 && Math.abs(el.scrollLeft - m.at.scroll) < 3;
    const st = store.state;
    if (m && unmoved && m.id === id) {
      // back to where the view was, and the loop as it was (if this one is still set)
      focusMem.current = null;
      animateTo(m.back.L, m.back.R, () => { if (m.back.fit) setPxs(null); });
      if (st.inPoint === m.set.a && st.outPoint === m.set.b) store.set({ inPoint: m.loop.inPoint, outPoint: m.loop.outPoint, loop: m.loop.loop });
      return;
    }
    // focusing one section after another keeps the first "back" (the view before any of them)
    const chain = m && unmoved ? m : null;
    const back = chain?.back ?? { L: el.scrollLeft / zRef.current, R: (el.scrollLeft + el.clientWidth) / zRef.current, fit: pxs === null };
    const loop = chain?.loop ?? { inPoint: st.inPoint, outPoint: st.outPoint, loop: st.loop };
    const pad = (s.end - s.start) * 0.05;
    store.loopRange(s.start, s.end);
    const set = { a: store.state.inPoint ?? s.start, b: store.state.outPoint ?? s.end };
    focusMem.current = null;
    select([s.card.id]);
    animateTo(s.start - pad, s.end + pad, () => { if (body.current) focusMem.current = { id, back, loop, set, at: { z: zRef.current, scroll: body.current.scrollLeft } }; });
  };
  const tlFocus = usePlan((s) => s.tlFocus);
  useEffect(() => { if (!tlFocus) return; pl.set({ tlFocus: null }); focusSection(tlFocus.id); }, [tlFocus?.n]);

  useZoomTarget(true, { label: 'plan timeline', zoomIn: () => setZoom(z * 1.4), zoomOut: () => setZoom(z / 1.4), fit: () => setZoom(null) });

  // ---- playback: the editor's player plays the song; the playhead, the clock and the view follow it ----------------
  const playing = useStore((s) => s.playing);
  const inP = useStore((s) => s.inPoint), outP = useStore((s) => s.outPoint), loopFlag = useStore((s) => s.loop);
  const looping = loopFlag && inP !== null && outP !== null;
  const loopWas = useRef<boolean | null>(null);
  const phRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  /** the section the playhead is in (re-rendered only when that changes) */
  const [nowIdx, setNowIdx] = useState(-1);
  const secsRef = useRef(secs);
  secsRef.current = secs;
  useEffect(() => {
    const upd = () => {
      const t = store.time, x = t * zRef.current;
      if (phRef.current) phRef.current.style.transform = `translateX(${x}px)`;
      if (clockRef.current) clockRef.current.textContent = fmt(t);
      const el = body.current;
      // follow while playing: a page on when the playhead runs off the right edge (or is left behind)
      if (el && store.state.playing && (x > el.scrollLeft + el.clientWidth - 24 || x < el.scrollLeft)) el.scrollLeft = Math.max(0, x - 40);
      const i = secsRef.current.findIndex((s) => t >= s.start && t < s.end);
      setNowIdx((o) => (o === i ? o : i));
    };
    upd();
    return store.subscribeTime(upd);
  }, [z]);
  const player = () => (window as unknown as { __player?: { play(): void; pause(): void } }).__player;
  const play = (from?: number) => {
    const p = player();
    if (!p) { pl.toast('the player is not ready yet'); return; }
    if (from !== undefined) store.seek(from);
    p.play();
  };
  const togglePlay = () => { if (store.state.playing) player()?.pause(); else play(store.time >= end - 0.05 ? 0 : undefined); };
  /** section starts and cues: where ⏮ / ⏭ stop */
  const stops = () => [...new Set([0, ...secs.map((s) => s.start), ...cues.map((c) => c.t), end].map((t) => +t.toFixed(3)))].sort((a, b) => a - b);
  const jump = (dir: -1 | 1) => {
    const t = store.time, st = stops();
    // back: to the start of where we are (or the one before when just past it, so a double press keeps going back)
    const to = dir < 0 ? [...st].reverse().find((x) => x < t - (store.state.playing ? 0.6 : 0.01)) ?? 0 : st.find((x) => x > t + 0.01) ?? end;
    store.seek(Math.min(to, end));
  };
  /** loop a section (the selected one, else the one under the playhead), or stop looping */
  const toggleLoop = (s?: Section) => {
    if (looping && !s) { store.set({ inPoint: null, outPoint: null, ...(loopWas.current !== null ? { loop: loopWas.current } : {}) }); loopWas.current = null; return; }
    const target = s ?? secs.find((x) => x.card.id === sel[0]) ?? secs[nowIdx] ?? (secs.length ? undefined : { start: 0, end } as Section);
    if (!target) return;
    if (loopWas.current === null) loopWas.current = store.state.loop;
    store.loopRange(target.start, target.end, true);
  };

  /** a time pulled to the grid, or to a cue within a few pixels (cues win) */
  const snapT = (t: number, free = false) => {
    t = Math.max(0, Math.min(end, t));
    if (free) return +t.toFixed(3);
    const cue = cues.flatMap(cueTimes).reduce<number | null>((b, c) => (Math.abs(c - t) * z < 8 && (b === null || Math.abs(c - t) < Math.abs(b - t)) ? c : b), null);
    if (cue !== null) return cue;
    if (snap === 'off') return +t.toFixed(3);
    if (snap === 's1') return Math.round(t);
    if (snap === 's05') return Math.round(t * 2) / 2;
    const arr = snap === 'bar' ? bars : beats;
    if (!arr.length) return Math.round(t);
    let best = arr[0];
    for (const x of arr) { if (Math.abs(x - t) < Math.abs(best - t)) best = x; if (x > t + 8) break; }
    return best;
  };
  const tAt = (clientX: number) => (clientX - body.current!.getBoundingClientRect().left + body.current!.scrollLeft) / z;
  const sectionAt = (t: number) => secs.find((s) => t >= s.start && t < s.end) ?? secs[secs.length - 1];

  const split = (t: number) => {
    const id = splitSection(t);
    if (!id) pl.toast('too close to a boundary to split there');
    return id;
  };
  const merge = (ids: string[]) => { if (!ids.length) return; mergeSection(ids); select([]); };
  const toBoard = (ids: string[]) => {
    if (!ids.length) return;
    const made = sectionsToBoard(boardId, ids);
    pl.set({ sel: made, focus: { id: made[0], n: Date.now() } });
    pl.toast(`added ${made.length} section${made.length === 1 ? '' : 's'} to the board as block${made.length === 1 ? '' : 's'}`);
  };

  // ---- boundary drag ------------------------------------------------------------------------------------------
  const dragBoundary = (e: React.MouseEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    body.current?.focus();
    const key = `sec-edge-${secs[i].card.id}-${Date.now()}`;
    const move = (ev: MouseEvent) => moveBoundary(i, snapT(tAt(ev.clientX), ev.altKey), key);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- cues: a diamond (a range: one at each end, with a band between). Drag a diamond to move it (a range's: that
  // end; its band: the whole range) — free, Shift snaps; a click (or right-click) opens the cue editor ---------------
  const [cueEd, setCueEd] = useState<{ id: string; x: number; y: number } | null>(null);
  const dragCue = (e: React.MouseEvent, c: Cue, part: 'start' | 'end' | 'body') => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, t0 = tAt(e.clientX), from = part === 'end' ? c.end! : c.t;
    const anchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let moved = false;
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) < 3) return;
      moved = true;
      const raw = Math.max(0, from + tAt(ev.clientX) - t0);
      const t = ev.shiftKey ? snapT(raw) : raw;
      if (part === 'body' || !isRange(c)) moveCue(c.id, t); else moveCueEdge(c.id, part, t);
      store.seek(t);
    };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      if (!moved) setCueEd({ id: c.id, x: anchor.left + anchor.width / 2, y: anchor.bottom });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const openCue = (e: React.MouseEvent, c: Cue) => { e.preventDefault(); e.stopPropagation(); setCueEd({ id: c.id, x: e.clientX, y: e.clientY }); };
  /** right-click on the song: cues to add here */
  const timeItems = (t: number): MenuItem[] => {
    const g = snapT(t);
    const bar = bars.find((b) => b > g + 0.05);
    return [
      { label: 'Add cue here', hint: fmt(t), icon: <L.Diamond />, run: () => addCue(t) },
      ...(Math.abs(g - t) > 0.0005 ? [{ label: 'Add cue on the grid', hint: fmt(g), icon: <L.Diamond />, run: () => addCue(g) }] : []),
      { label: 'Add range cue here', hint: bar ? 'to the next bar' : '2 s', icon: <L.RectangleHorizontal />, run: () => addCue(g, undefined, bar ?? g + 2) },
    ];
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'c' && (e.ctrlKey || e.metaKey) && lyrSel.length) { e.preventDefault(); copyLyricLines(lyrSel); }
    else if (k === 'escape' && lyrSel.length) { e.stopPropagation(); setLyrSel([]); }
    else if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (k === 'l' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); toggleLoop(); }
    else if (k === 'home') { e.preventDefault(); store.seek(0); }
    else if (k === 's' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); split(hover ?? store.time); }
    else if ((k === 'delete' || k === 'backspace') && sel.length) { e.preventDefault(); e.stopPropagation(); merge(sel); }
    else if ((k === 'enter' || k === 'f2') && sel.length === 1) { e.preventDefault(); setNaming(sel[0]); }
    else if (k === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); select(secs.map((s) => s.card.id)); }
    else if (k === 'escape') { e.stopPropagation(); select([]); }
    else if (k === 'arrowleft' || k === 'arrowright') {
      e.preventDefault();
      const i = secs.findIndex((s) => s.card.id === sel[sel.length - 1]);
      const n = secs[Math.max(0, Math.min(secs.length - 1, i < 0 ? 0 : i + (k === 'arrowleft' ? -1 : 1)))];
      if (n) select(e.shiftKey ? [...new Set([...sel, n.card.id])] : [n.card.id]);
    }
  };

  const clickSection = (e: React.MouseEvent, s: Section) => {
    body.current?.focus();
    const id = s.card.id;
    if (e.ctrlKey || e.metaKey) select(selSet.has(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    else if (e.shiftKey && sel.length) {
      const a = secs.findIndex((x) => x.card.id === sel[sel.length - 1]);
      const [lo, hi] = a < s.i ? [a, s.i] : [s.i, a];
      select([...new Set([...sel, ...secs.slice(lo, hi + 1).map((x) => x.card.id)])]);
    } else if (!selSet.has(id)) select([id]);
  };

  /** the words sung in [a, b) (by where each word starts), a line per lyric line */
  const lyricsIn = (a: number, b: number) => (lyricLines ?? [])
    .map((l) => l.words.filter((w) => w.t >= a - 0.01 && w.t < b - 0.01).map((w) => w.w).join(' ').trim())
    .filter(Boolean).join('\n');
  const copyLyrics = (ids: string[]) => {
    const pick = secs.filter((x) => ids.includes(x.card.id));
    const parts = pick.map((x) => ({ x, text: lyricsIn(x.start, x.end) })).filter((p) => p.text);
    if (!parts.length) { pl.toast(lyricLines?.length ? 'no lyrics are sung in that part of the song' : 'no timed lyrics yet (the Lyrics stage times them)'); return; }
    const text = pick.length === 1 ? parts[0].text : parts.map((p) => `[${p.x.card.title?.trim() || `Section ${p.x.i + 1}`}]\n${p.text}`).join('\n\n');
    const n = text.split('\n').filter((l) => l && !l.startsWith('[')).length;
    void navigator.clipboard.writeText(text).then(() => pl.toast(`copied ${n} lyric line${n === 1 ? '' : 's'}${pick.length > 1 ? ` from ${parts.length} sections` : ''}`), (err) => pl.toast(`not copied: ${err?.message ?? err}`));
  };

  const clickLyric = (e: React.MouseEvent, id: string) => {
    body.current?.focus();
    pl.set({ secSel: [] });
    const all = (lyricLines ?? []).filter((l) => l.words.length).map((l) => l.id);
    if (e.shiftKey && lyrSel.length) {
      const a = all.indexOf(lyrSel[lyrSel.length - 1]), b = all.indexOf(id);
      setLyrSel([...new Set([...lyrSel, ...all.slice(Math.min(a, b), Math.max(a, b) + 1)])]);
    } else if (e.ctrlKey || e.metaKey) setLyrSel(lyrSel.includes(id) ? lyrSel.filter((x) => x !== id) : [...lyrSel, id]);
    else setLyrSel([id]);
  };
  const lyricMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    const ids = lyrSel.includes(id) ? lyrSel : [id];
    setLyrSel(ids);
    setMenu({ x: e.clientX, y: e.clientY, items: [{ label: ids.length > 1 ? `Copy ${ids.length} lyric lines` : 'Copy lyric line', hint: 'clipboard', icon: <L.ClipboardCopy />, run: () => copyLyricLines(ids) }] });
  };

  const sectionMenu = (e: React.MouseEvent, s: Section) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selSet.has(s.card.id)) select([s.card.id]);
    const ids = selSet.has(s.card.id) ? sel : [s.card.id];
    const t = snapT(tAt(e.clientX), e.altKey);
    setMenu({ x: e.clientX, y: e.clientY, items: [
      ...(ids.length === 1 ? [{ input: s.card.title ? `rename “${s.card.title}”…` : 'name this section…', icon: <L.Tag />, onSubmit: (v: string) => labelSection(s.card.id, v) } as MenuItem] : []),
      { label: 'Split here', hint: `${fmt(t)} · S`, icon: <L.Scissors />, run: () => split(t) },
      { label: ids.length > 1 ? `Add ${ids.length} sections to the board` : 'Add to the board', hint: 'as references', icon: <L.SquarePlus />, run: () => toBoard(ids) },
      { label: ids.length > 1 ? `Copy the lyrics of ${ids.length} sections` : 'Copy its lyrics', hint: 'clipboard', icon: <L.ClipboardCopy />, disabled: !lyricLines?.length, title: lyricLines?.length ? 'the words sung in this part of the song, a line per lyric line' : 'no timed lyrics yet', run: () => copyLyrics(ids) },
      { label: 'Play from its start', icon: <L.Play />, run: () => play(s.start) },
      { label: 'Loop this section', hint: 'L', icon: <L.Repeat />, run: () => toggleLoop(s) },
      { label: 'Cue this section', hint: 'a range cue', icon: <L.RectangleHorizontal />, run: () => addCue(s.start, s.card.title?.trim() || `Section ${s.i + 1}`, s.end) },
      { sep: true },
      ...timeItems(tAt(e.clientX)),
      { sep: true },
      { label: ids.length > 1 ? `Merge ${ids.length} sections away` : s.i === 0 ? 'Merge into the next' : 'Merge into the previous', hint: 'Del', icon: <L.Merge />, danger: true, run: () => merge(ids) },
    ] });
  };

  // seconds ruler: a label at least every 56 px
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((x) => x * z >= 56) ?? 600;
  const ticks = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step);
  const W = Math.max(end * z, 10);
  const LANE_H = Math.max(44, viewH - TOP - 6);
  const shown: Section[] = secs.length ? secs : [{ card: { id: '', kind: 'note', tags: [], x: 0, y: 0 }, start: 0, end, i: 0 }];
  const hoverSec = hover !== null ? sectionAt(hover) : undefined;
  const canSplitHover = hover !== null && !!hoverSec && hover - hoverSec.start >= 0.2 && hoverSec.end - hover >= 0.2;

  return (
    <div className="plan-tl">
      <div className="ptl-bar">
        <b><L.CalendarRange /> Timeline</b>
        <span className="ptl-transport">
          <button onClick={() => jump(-1)} title="back to the start of this section or cue (again: the one before)"><L.SkipBack /></button>
          <button className={playing ? 'on' : ''} onClick={togglePlay} title={playing ? 'pause (Space)' : 'play from the playhead (Space) — click the ruler to move it'}>{playing ? <L.Pause /> : <L.Play />}</button>
          <button onClick={() => jump(1)} title="to the next section or cue"><L.SkipForward /></button>
          <button className={looping ? 'on' : ''} onClick={() => toggleLoop()} title={looping ? `looping ${fmt(inP!)}–${fmt(outP!)} — click (or L) to stop looping` : 'loop the selected section, or the one under the playhead (L)'}><L.Repeat /></button>
          <span className="ptl-clock"><span ref={clockRef}>0:00.0</span><i> / {fmt(end)}</i></span>
        </span>
        <span className="dim">{secs.length ? `${secs.length} section${secs.length === 1 ? '' : 's'}` : 'not blocked out yet'}{cues.length ? ` · ${cues.length} cue${cues.length === 1 ? '' : 's'}` : ''}</span>
        {sel.length ? <button className="accent" onClick={() => toBoard(sel)} title="put the selected sections on the open board as references (or drag them there)"><L.SquarePlus /> {sel.length === 1 ? 'Add to board' : `Add ${sel.length} to board`}</button> : null}
        <span className="grow" />
        <button className={showWave ? 'on' : ''} disabled={!audio} onClick={() => flipView('wave')} title={audio ? 'show / hide the song\'s waveform' : 'no analysed audio yet'}><L.AudioWaveform /> Wave</button>
        <button className={showStems ? 'on' : ''} disabled={!nTracks} onClick={() => flipView('stems')} title={nTracks ? 'show / hide the DAW overview: a thin line per track showing when each instrument comes in' : 'no DAW tracks yet'}><L.AlignJustify /> DAW</button>
        <button className={showLyrics ? 'on' : ''} disabled={!lyricLines?.length} onClick={() => flipView('lyrics')} title={lyricLines?.length ? 'show / hide the timed lyrics' : 'no timed lyrics yet'}><L.Mic /> Lyrics</button>
        <label className="chk" title="what boundaries snap to (cues always; hold Alt for free placement)">snap
          <select value={snap} onChange={(e) => { const v = e.target.value as SnapMode; setSnap(v); lsSet('mv.plan.tl.snap2', v); }}>
            {(Object.keys(SNAP_LABEL) as SnapMode[]).map((m) => <option key={m} value={m}>{SNAP_LABEL[m]}</option>)}
          </select>
        </label>
        <button onClick={() => setZoom(z / 1.4)} title="zoom out (ctrl+wheel)"><L.ZoomOut /></button>
        <button onClick={() => setZoom(z * 1.4)} title="zoom in"><L.ZoomIn /></button>
        <button onClick={() => setZoom(null)} title="fit the song"><L.Maximize2 /></button>
      </div>
      <div className="ptl-main">
        <div className="ptl-scroll" ref={body} tabIndex={0} onKeyDown={onKey}
          onMouseMove={(e) => { const y = e.clientY - body.current!.getBoundingClientRect().top; setHover(y > TOP && !(e.target as HTMLElement).closest('.psec-edge') ? snapT(tAt(e.clientX), e.altKey) : null); }}
          onMouseLeave={() => setHover(null)}
          onMouseDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).matches('.ptl-world')) { body.current?.focus(); select([]); } }}
          onContextMenu={(e) => { if (e.defaultPrevented) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: timeItems(tAt(e.clientX)) }); }}>
          <div className="ptl-world" style={{ width: W, height: TOP + LANE_H }}>
            <div className="ptl-ruler" style={{ height: RULER_H, width: W }} title="click: move the playhead · right-click: add a cue"
              onMouseDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('.ptl-cdia, .ptl-cuepill, .ptl-clabel, .ptl-cuex')) store.seek(Math.max(0, tAt(e.clientX))); }}>
              {looping ? <i className="ptl-loop" style={{ left: inP! * z, width: Math.max(2, (outP! - inP!) * z) }} /> : null}
              {ticks.map((t) => <span key={t} style={{ left: t * z, top: cueBand + 4 }}>{fmt(t).replace(/\.0$/, '')}</span>)}
              {cueBand ? <i className="ptl-cueband" style={{ height: cueBand }} /> : null}
              {cues.length ? (
                <button className="ptl-cuex" style={{ left: scrollX + viewW - 20 }} onClick={flipCues}
                  title={cuesOpen ? 'collapse the cues onto one line' : `expand the cues onto rows so none overlap${cuePack.rows > 1 ? ` (${cuePack.rows} rows)` : ''}`}>
                  {cuesOpen ? <L.ChevronDown /> : <L.ChevronRight />}
                </button>
              ) : null}
            </div>
            {ENV_H ? (
              <div className="ptl-env" style={{ top: RULER_H, height: ENV_H, left: scrollX, width: viewW }}>
                <EnvStrips width={viewW} scroll={scrollX} pxs={z} audio={audio} audioDuration={audio?.duration ?? 0} tracks={daw?.tracks ?? []} wave={showWave} stems={showStems} />
              </div>
            ) : null}
            {showLyrics ? (
              <div className="ptl-lyr" style={{ top: RULER_H + ENV_H, height: LY_H, width: W }}>
                {lyricLines!.filter((l) => l.words.length).map((l) => {
                  const t0 = l.words[0].t, t1 = l.words[l.words.length - 1].e;
                  const text = l.words.map((w) => w.w).join(' ');
                  return <span key={l.id} className={lyrSel.includes(l.id) ? 'sel' : ''} style={{ left: t0 * z, width: Math.max(4, (t1 - t0) * z - 2) }}
                    onMouseDown={(e) => { if (e.button === 0) { e.stopPropagation(); clickLyric(e, l.id); } }} onContextMenu={(e) => lyricMenu(e, l.id)}
                    {...tip(text, `${fmt(t0)}–${fmt(t1)} · click = select · Ctrl/Shift+click = several · Ctrl+C = copy`)}>{text}</span>;
                })}
              </div>
            ) : null}
            <svg className="ptl-grid" width={W} height={TOP + LANE_H}>
              {z >= 20 ? beats.map((t, i) => <line key={`b${i}`} x1={t * z} x2={t * z} y1={TOP} y2={TOP + LANE_H} className="beat" />) : null}
              {bars.map((t, i) => <line key={`r${i}`} x1={t * z} x2={t * z} y1={RULER_H} y2={TOP + LANE_H} className="bar" />)}
            </svg>
            {shown.map((s) => {
              const virtual = !s.card.id;
              const on = selSet.has(s.card.id);
              // the open board's references first (so they are the ones shown), then the others in board order
              const all = refsOf.get(s.card.id) ?? [];
              const spots = [...all.filter((x) => x.board === openBoard), ...all.filter((x) => x.board !== openBoard)];
              const refs = spots.length;
              const boardsList = [...new Set(spots.map((x) => x.name))];
              const label = s.card.title?.trim();
              const w = Math.max(4, (s.end - s.start) * z - 2);
              const fits = Math.max(1, Math.min(5, Math.floor((w - 24) / 15)));
              const shownRefs = refs <= fits ? refs : Math.max(0, fits - 1);
              return (
                <div key={s.card.id || 'all'} className={`psec ${on ? 'sel' : ''} ${virtual ? 'virtual' : ''} ${playing && !virtual && s.i === nowIdx ? 'now' : ''} ${refsOf.has(s.card.id) ? 'onboard' : ''}`}
                  style={{ left: s.start * z + 1, width: w, top: TOP + 3, height: LANE_H - 6, ...(virtual ? {} : { '--sc': sectionColor(s) }), '--nref': Math.min(refs, fits) } as React.CSSProperties}
                  draggable={!virtual && naming !== s.card.id}
                  onDragStart={(e) => {
                    const ids = on ? sel : [s.card.id];
                    if (!on) select(ids);
                    e.dataTransfer.setData(SECTIONS_MIME, JSON.stringify({ ids }));
                    e.dataTransfer.setData('text/plain', secs.filter((x) => ids.includes(x.card.id)).map((x) => `${x.card.title ?? `Section ${x.i + 1}`} ${fmt(x.start)}–${fmt(x.end)}`).join('\n'));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onMouseDown={(e) => { if (e.button === 0 && !virtual) clickSection(e, s); else body.current?.focus(); }}
                  onClick={(e) => { if (!virtual && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.detail === 1 && sel.length > 1) select([s.card.id]); }}
                  onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('.psec-name')) split(snapT(tAt(e.clientX), e.altKey)); }}
                  onContextMenu={(e) => { if (virtual) return; sectionMenu(e, s); }}
                  title={virtual ? 'the whole song, not blocked out yet — double-click (or S) to split it into sections' : `${label || `Section ${s.i + 1}`} · ${fmt(s.start)} → ${fmt(s.end)} (${(s.end - s.start).toFixed(2)} s)\ndrag onto a board to plan around it (a reference) · double-click: split here · drag an edge: move the boundary · Enter: name · Del: merge into the previous`}>
                  {naming === s.card.id ? (
                    <input className="psec-in" autoFocus defaultValue={label ?? ''} placeholder={`Section ${s.i + 1}`}
                      onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                      onBlur={(e) => { labelSection(s.card.id, e.target.value); setNaming(null); body.current?.focus(); }}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setNaming(null); body.current?.focus(); } }} />
                  ) : (
                    <span className={`psec-name ${label ? '' : 'dim'}`} onDoubleClick={(e) => { if (virtual) return; e.stopPropagation(); setNaming(s.card.id); }} title={virtual ? undefined : 'double-click to name this section'}>
                      {virtual ? 'Whole song — double-click to split' : label || `Section ${s.i + 1}`}
                    </span>
                  )}
                  {w > 70 ? <span className="psec-time">{fmt(s.start)} · {(s.end - s.start).toFixed(1)} s</span> : null}
                  {!virtual && naming !== s.card.id ? <SectionPreviews items={spots.flatMap((sp) => previews.get(sp.id) ?? [])} width={w - 16} height={LANE_H - 6 - 15 - (w > 70 ? 36 : 22)} go={(it) => goToSpot({ board: it.board, id: it.id } as RefSpot)} /> : null}
                  {refs ? (
                    // one icon per reference on the boards (up to 5, fewer when the block is narrow; the rest as +N)
                    <span className="psec-refs" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                      {spots.slice(0, shownRefs).map((sp) => (
                        <button key={sp.id} className={sp.board === openBoard ? 'here' : ''} draggable={false}
                          onClick={(e) => { e.stopPropagation(); goToSpot(sp); }} title={`a reference on “${sp.name}”${sp.board === openBoard ? ' (this board)' : ''} — click to go there`}>
                          <L.StickyNote />
                        </button>
                      ))}
                      {refs > shownRefs ? (
                        <button className="more" draggable={false} onClick={(e) => { e.stopPropagation(); goToRef(s.card.id); }}
                          title={`${refs} references, on ${boardsList.map((n) => `“${n}”`).join(', ')} — click: the nearest, again: the next`}>+{refs - shownRefs}</button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              );
            })}
            {secs.slice(1).map((s) => (
              <div key={`e${s.card.id}`} className="psec-edge" style={{ left: s.start * z - 4, top: TOP, height: LANE_H }}
                onMouseDown={(e) => { if (e.button === 0) dragBoundary(e, s.i); }}
                onDoubleClick={(e) => { e.stopPropagation(); merge([s.card.id]); }}
                title={`${fmt(s.start)} — drag to move this boundary (snaps to ${SNAP_LABEL[snap]} and cues; Alt: free) · double-click: remove it`} />
            ))}
            {cueDrawOrder(cues).map((c) => {
              const range = isRange(c);
              // its row (expanded), and collapsed, a heavier dark outline when it overlaps another cue
              const y = cueBand ? (cuePack.row.get(c.id) ?? 0) * CUE_ROW_H : 0;
              const ol = !cueBand && cuePack.overlapping.has(c.id);
              const x0 = c.t * z, x1 = range ? c.end! * z : x0;
              const room = range ? cueRoom.get(c.id)! : Infinity;
              const tip = `cue “${c.label}” · ${fmt(c.t)}${range ? ` → ${fmt(c.end!)} (${(c.end! - c.t).toFixed(2)} s)` : ''} — click: edit · drag: move (Shift: snap)`;
              const H = ENV_H + LY_H + LANE_H;
              return (
                <React.Fragment key={c.id}>
                  <i className="ptl-cueline" style={{ left: x0, top: RULER_H, height: H, '--cc': cueColor(c) } as React.CSSProperties} />
                  {range ? <i className="ptl-cueline" style={{ left: x1, top: RULER_H, height: H, '--cc': cueColor(c) } as React.CSSProperties} /> : null}
                  {range ? (
                    // a range: a slim bar with angle-bracket tips on its times; the tips resize, the middle moves it
                    <div className={`ptl-cuepill ${cueEd?.id === c.id ? 'on' : ''} ${ol ? 'ol' : ''}`} style={{ left: x0 - CUE_TIP, width: x1 - x0 + 2 * CUE_TIP, top: y, '--cc': cueColor(c) } as React.CSSProperties}
                      onMouseDown={(e) => { if (e.button === 0) dragCue(e, c, 'body'); }} onContextMenu={(e) => openCue(e, c)} title={tip}>
                      <i className="ptl-cedge l" onMouseDown={(e) => { if (e.button === 0) dragCue(e, c, 'start'); }} />
                      <i className="ptl-cedge r" onMouseDown={(e) => { if (e.button === 0) dragCue(e, c, 'end'); }} />
                    </div>
                  ) : (
                    <div className={`ptl-cdia ${cueEd?.id === c.id ? 'on' : ''} ${ol ? 'ol' : ''}`} style={{ left: x0, top: y + 5, '--cc': cueColor(c) } as React.CSSProperties}
                      onMouseDown={(e) => { if (e.button === 0) dragCue(e, c, 'start'); }} onContextMenu={(e) => openCue(e, c)} title={tip} />
                  )}
                  {room >= 14 ? (
                    <div className={`ptl-clabel ${range ? 'under' : ''}`} style={{ left: range ? x0 + 1 : x1 + 8, top: y + (range ? 9 : 4), maxWidth: range && Number.isFinite(room) ? room - 1 : undefined, '--cc': cueColor(c) } as React.CSSProperties}
                      onMouseDown={(e) => { if (e.button === 0) dragCue(e, c, 'body'); }} onContextMenu={(e) => openCue(e, c)} title={tip}>{c.label}</div>
                  ) : null}
                </React.Fragment>
              );
            })}
            {canSplitHover ? <div className="psec-guide" style={{ left: hover! * z, top: TOP, height: LANE_H }}><span>{fmt(hover!)}</span></div> : null}
            <div className="ptl-ph" ref={phRef} style={{ height: TOP + LANE_H }} />
          </div>
        </div>
      </div>
      {cueEd ? <CueEditor key={cueEd.id} id={cueEd.id} x={cueEd.x} y={cueEd.y} close={() => setCueEd(null)}
        extra={<button onClick={() => { const c = cues.find((q) => q.id === cueEd.id); if (c) { split(c.t); if (isRange(c)) split(c.end!); } }} title="split the plan's sections at this cue (a range: at both ends)"><L.Scissors /></button>} /> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} close={() => setMenu(null)} /> : null}
    </div>
  );
};
