// Blocking timeline: put cards on a time grid (bars / beats / seconds of the song) to plan ahead — which shot lands
// where, in how many lanes. Select cards on the canvas, then hover this timeline: a ghost shows where they would go
// (snapped), a click puts them there; "+" adds them after the last block. Blocks are the cards' `slot`; the canvas, this
// view and the inspector share the selection.
import * as L from 'lucide-react';
import { EnvStrips, stemsHeight, WAVE_H } from '../tlEnv';
import React, { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import { cardLabel } from '../../core/lyricBoard';
import { CLIP_MIME, isBox, packCards, cardsAsText, cardTags, plainText, boardCards, cardImages, defaultDur, fmt, freeLane, imageUrl, isVideoSrc, promptPack, slottable, slotted } from '../../core/plan';
import { barLines } from '../../core/storyboard';
import { Tempo } from '../../core/tempo';
import type { BoardItem, MediaItem } from '../../core/types';
import { refThumb } from '../stock';
import { CardView } from './Card';
import { uid } from '../../core/project';
import { nextFree, writeCards } from './actions';
import { useStore } from '../store';
import { editBoard } from './actions';
import { useZoomTarget } from '../viewZoom';
import { pl, usePlan } from './state';

const LANE_DEFAULT = 52;
const RULER_H = 22;
type SnapMode = 'bar' | 'beat' | 's1' | 's05' | 'off';
const SNAP_LABEL: Record<SnapMode, string> = { bar: 'bars', beat: 'beats', s1: '1 s', s05: '½ s', off: 'free' };
const NO_ITEMS: BoardItem[] = [];

/** a video clip's resting frame as the block's picture (an <img> can't show a video) */
const TlClip: React.FC<{ src: string; at?: number }> = ({ src, at = 0 }) => (
  <video className="ptl-img" src={`${src}#t=0.001`} muted playsInline preload="metadata" draggable={false}
    onLoadedMetadata={(e) => { const v = e.currentTarget; if (at && v.duration) v.currentTime = at * Math.max(0, v.duration - 0.05); }} />
);

const thumbOf = (b: BoardItem, media: MediaItem[]): string | null => {
  const i = cardImages(b)[0];
  if (i) return imageUrl(i);
  if (b.stock) return refThumb(b.stock) ?? null;
  const m = b.kind === 'media' ? media.find((x) => x.id === b.media) : undefined;
  return m?.thumb ? '/' + m.thumb.split('/').map(encodeURIComponent).join('/') : null;
};

export const PlanTimeline: React.FC<{ boardId: string }> = ({ boardId }) => {
  const cards = useStore((s) => boardCards(s.project, boardId) ?? NO_ITEMS);
  const duration = useStore((s) => s.project.duration);
  const tempoSecs = useStore((s) => s.project.tempo);
  const audio = useStore((s) => s.audio);
  const daw = useStore((s) => s.project.daw);
  // optional views above the lanes (like the editor timeline's toggles): the song's waveform and the DAW overview (a thin line per track showing when each instrument is in)
  const [view, setView] = useState<{ wave?: boolean; stems?: boolean; lyrics?: boolean }>(() => { try { return { wave: true, stems: true, ...JSON.parse(localStorage.getItem('mv.plan.tl.view') ?? '{}') }; } catch { return { wave: true, stems: true }; } });
  const flipView = (k: 'wave' | 'stems' | 'lyrics') => setView((v) => { const n = { ...v, [k]: !v[k] }; try { localStorage.setItem('mv.plan.tl.view', JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const nTracks = daw?.tracks.length ?? 0;
  const showWave = !!view.wave && !!audio;
  const showStems = !!view.stems && nTracks > 0;
  const STEMS_H = showStems ? stemsHeight(nTracks) : 0;
  const lyricLines = useStore((s) => s.project.lyrics?.lines);
  const showLyrics = !!view.lyrics && !!lyricLines?.length;
  const ENV_H = (showWave ? WAVE_H : 0) + STEMS_H;
  // alt + scroll over the lyrics strip makes it taller: the lines wrap onto more rows
  const [lyH, setLyH] = useState(() => { try { const v = Number(localStorage.getItem('mv.plan.tl.lyh')); return v >= 22 && v <= 300 ? v : 22; } catch { return 22; } });
  const LY_H = showLyrics ? lyH : 0;
  const geo = useRef({ ly: [0, 0] as [number, number], setLyH });
  const SEC_H = ENV_H + LY_H;
  const media = useStore((s) => s.media);
  const sel = usePlan((s) => s.sel);
  const [snap, setSnap] = useState<SnapMode>(() => { try { return (localStorage.getItem('mv.plan.tl.snap') as SnapMode) || 'bar'; } catch { return 'bar'; } });
  const [pxs, setPxs] = useState<number | null>(() => { try { const v = Number(localStorage.getItem('mv.plan.tl.z')); return v > 0 ? v : null; } catch { return null; } });
  const [hover, setHover] = useState<{ t: number; lane: number } | null>(null);
  // double-click a block: the card itself opens over it, editable like on the canvas (text, #tags, pasted pictures) — the block is the card, so edits are the card's
  const [pop, setPop] = useState<{ id: string; x: number; y: number; editing: boolean } | null>(null);
  const popCard = pop ? cards.find((c) => c.id === pop.id) : undefined;
  useEffect(() => {
    if (!pop) return;
    const f = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.ptl-pop')) { (document.activeElement as HTMLElement | null)?.blur?.(); setPop(null); } };
    window.addEventListener('mousedown', f, true);
    return () => window.removeEventListener('mousedown', f, true);
  }, [!!pop]);
  const allTags = useMemo(() => [...new Set(cards.flatMap(cardTags))], [cards]);
  const body = useRef<HTMLDivElement>(null);
  // the overview strips draw only what is visible: track the scroll position and the viewport width
  const [scrollX, setScrollX] = useState(0);
  const [viewW, setViewW] = useState(900);
  // each row has its own height: alt + drag (or alt + scroll, a two-finger drag on a trackpad) on a row resizes just that row
  const [laneHs, setLaneHs] = useState<number[]>(() => { try { const v = JSON.parse(localStorage.getItem('mv.plan.tl.lanes') ?? '[]'); return Array.isArray(v) ? v.map((n) => (Number(n) >= 28 && Number(n) <= 400 ? Number(n) : LANE_DEFAULT)) : []; } catch { return []; } });
  const hsRef = useRef(laneHs);
  hsRef.current = laneHs;
  const laneH = (i: number) => laneHs[i] ?? LANE_DEFAULT;
  const laneTop = (i: number) => { let t = 0; for (let k = 0; k < i; k++) t += laneH(k); return t; };
  /** which row a y (inside the lanes area) falls in */
  const laneAt = (y: number, hs = laneHs) => { let t = 0, i = 0; for (;; i++) { const h = hs[i] ?? LANE_DEFAULT; if (y < t + h) return Math.max(0, i); t += h; } };
  const setLane = (i: number, h: number) => setLaneHs((o) => {
    const n = [...o];
    for (let k = 0; k <= i; k++) n[k] = n[k] ?? LANE_DEFAULT;
    n[i] = Math.round(Math.max(28, Math.min(400, h)));
    try { localStorage.setItem('mv.plan.tl.lanes', JSON.stringify(n)); } catch { /* ignore */ }
    return n;
  });
  geo.current.ly = [RULER_H + ENV_H, RULER_H + ENV_H + LY_H];
  const SEC_Hr = useRef(SEC_H);
  SEC_Hr.current = SEC_H;
  const dur = Math.max(30, duration);

  const tempo = useMemo(() => new Tempo(tempoSecs, audio?.meta.beats ?? [], duration), [tempoSecs, audio, duration]);
  const bars = useMemo(() => barLines(tempo, dur), [tempo, dur]);
  const beats = useMemo(() => tempo.beatsBetween(0, dur).map((b) => b.t), [tempo, dur]);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const upd = () => { setScrollX(el.scrollLeft); setViewW(el.clientWidth); };
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); };
  }, []);

  // first open: fit the whole song into the width
  useEffect(() => { if (pxs === null && body.current) setPxs(Math.max(4, Math.min(120, (body.current.clientWidth - 24) / dur))); }, [pxs, dur]);
  const z = pxs ?? 12;
  const zRef = useRef(z);
  zRef.current = z;
  const pendingScroll = useRef<number | null>(null);
  useLayoutEffect(() => { if (pendingScroll.current != null && body.current) { body.current.scrollLeft = pendingScroll.current; pendingScroll.current = null; } }, [z]);
  const setZoom = (v: number | ((o: number) => number)) => setPxs((o) => { const n = Math.max(2, Math.min(240, typeof v === 'function' ? v(o ?? 12) : v)); try { localStorage.setItem('mv.plan.tl.z', String(n)); } catch { /* ignore */ } return n; });

  // native (non-passive) wheel: ctrl/cmd = zoom time, alt = row height
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const f = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const yy = e.clientY - r.top + el.scrollTop;
        const [ly0, ly1] = geo.current.ly;
        if (ly1 > ly0 && yy >= ly0 && yy < ly1) {
          const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
          geo.current.setLyH((o) => { const n = Math.round(Math.max(22, Math.min(300, o - Math.max(-60, Math.min(60, d)) * 0.6))); try { localStorage.setItem('mv.plan.tl.lyh', String(n)); } catch { /* ignore */ } return n; });
          return;
        }
        const lane = laneAt(e.clientY - r.top + el.scrollTop - RULER_H - SEC_Hr.current, hsRef.current);
        const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        setLaneHs((o) => {
          const n = [...o];
          for (let k = 0; k <= lane; k++) n[k] = n[k] ?? LANE_DEFAULT;
          n[lane] = Math.round(Math.max(28, Math.min(400, n[lane] - Math.max(-60, Math.min(60, d)) * 0.6)));
          try { localStorage.setItem('mv.plan.tl.lanes', JSON.stringify(n)); } catch { /* ignore */ }
          return n;
        });
      } else if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // zoom around the pointer: the time under it stays under it
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const z0 = zRef.current;
        const z1 = Math.max(2, Math.min(240, z0 * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.01)));
        const t = (el.scrollLeft + px) / z0;
        zRef.current = z1;
        setZoom(z1);
        pendingScroll.current = t * z1 - px;
      }
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);

  const placed = useMemo(() => slotted(cards), [cards]);
  const lanes = Math.max(3, ...placed.map((c) => c.slot!.lane + 2));
  const end = Math.max(dur, ...placed.map((c) => c.slot!.start + c.slot!.dur + 2));
  const selSet = useMemo(() => new Set(sel), [sel]);
  /** the selected cards that are not on the timeline yet — what a click here would add */
  const pending = useMemo(() => cards.filter((c) => selSet.has(c.id) && !c.slot && slottable(c)).sort((a, b) => a.y - b.y || a.x - b.x), [cards, selSet]);
  const pendingDur = pending.reduce((n, c) => n + defaultDur(c), 0);
  const lastEnd = placed.length ? Math.max(...placed.map((b) => b.slot!.start + b.slot!.dur)) : 0;

  const snapT = (t: number, off = false) => {
    if (off || snap === 'off') return Math.max(0, +t.toFixed(3));
    if (snap === 's1') return Math.max(0, Math.round(t));
    if (snap === 's05') return Math.max(0, Math.round(t * 2) / 2);
    const arr = snap === 'bar' ? bars : beats;
    if (!arr.length) return Math.max(0, Math.round(t));
    let best = arr[0];
    for (const x of arr) { if (Math.abs(x - t) < Math.abs(best - t)) best = x; if (x > t + 4) break; }
    return Math.max(0, best);
  };
  /** snap a duration so the block's end lands on the grid too */
  const snapDur = (start: number, d: number, off = false) => Math.max(0.2, +(snapT(start + d, off) - start).toFixed(3)) || 0.5;

  const edit = (fn: (d: { board: BoardItem[] }) => void, merge?: string) => editBoard(boardId, fn as never, merge);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = body.current!.getBoundingClientRect();
    return { t: (e.clientX - r.left + body.current!.scrollLeft) / z, lane: laneAt(e.clientY - r.top + body.current!.scrollTop - RULER_H - SEC_H) };
  };

  /** put cards on the timeline from `t`, one after another, in `lane` (bumped to a free lane when occupied) */
  const place = (ids: string[], t: number, lane: number) => {
    const src = ids.map((id) => cards.find((c) => c.id === id)).filter((c): c is BoardItem => !!c);
    if (!src.length) return;
    const ignore = new Set(ids);
    edit((d) => {
      let x = snapT(t);
      for (const c of src) {
        const dd = c.slot?.dur ?? defaultDur(c);
        const l = freeLane(d.board as BoardItem[], x, dd, lane, ignore);
        const item = d.board.find((b) => b.id === c.id);
        if (item) item.slot = { start: x, dur: dd, lane: l };
        x += dd;
      }
    });
  };
  const unplace = (ids: string[]) => edit((d) => d.board.forEach((b) => { if (ids.includes(b.id)) delete b.slot; }));

  // ---- block drag: move (time + lane) / resize ----------------------------------------------------------------
  const startDrag = (e: React.MouseEvent, c: BoardItem, mode: 'move' | 'l' | 'r') => {
    e.preventDefault();
    e.stopPropagation();
    body.current?.focus();
    let ids = sel.includes(c.id) ? sel : [c.id];
    if (e.shiftKey || e.ctrlKey || e.metaKey) { ids = selSet.has(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id]; pl.select(ids); if (!ids.includes(c.id)) return; }
    else if (!selSet.has(c.id)) pl.select([c.id]);
    const group = placed.filter((b) => ids.includes(b.id));
    const orig = new Map(group.map((b) => [b.id, { ...b.slot! }]));
    const o = orig.get(c.id)!;
    const sx = e.clientX, sy = e.clientY;
    const key = `slot-${c.id}`;
    const move = (ev: MouseEvent) => {
      const dt = (ev.clientX - sx) / z, dl = laneAt(laneTop(o.lane) + (ev.clientY - sy) + laneH(o.lane) / 2) - o.lane;
      const free = ev.altKey;
      edit((d) => {
        if (mode === 'move') {
          const ns = snapT(o.start + dt, free);
          const shift = ns - o.start;
          d.board.forEach((b) => { const s = orig.get(b.id); if (s && b.slot) b.slot = { start: Math.max(0, +(s.start + shift).toFixed(3)), dur: s.dur, lane: Math.max(0, s.lane + dl) }; });
        } else if (mode === 'r') {
          const b = d.board.find((x) => x.id === c.id);
          if (b?.slot) b.slot = { ...b.slot, dur: snapDur(o.start, Math.max(0.2, o.dur + dt), free) };
        } else {
          const b = d.board.find((x) => x.id === c.id);
          if (b?.slot) { const ns = Math.min(o.start + o.dur - 0.2, snapT(o.start + dt, free)); b.slot = { ...b.slot, start: Math.max(0, ns), dur: +(o.start + o.dur - Math.max(0, ns)).toFixed(3) }; }
        }
      }, key);
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Ctrl+C with the timeline focused copies the selected cards like the canvas does — paste them there as copies, references or links
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || !body.current?.contains(a) || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || window.getSelection()?.toString()) return;
      const picked = cards.filter((c) => selSet.has(c.id) && !isBox(c));
      if (!picked.length) return;
      const done = writeCards(e, picked, packCards(picked, cards, boardId), cardsAsText(picked));
      pl.toast(`copied ${picked.length} card(s) — paste on the canvas as a copy or a reference`);
      done.then((image) => { if (image) pl.toast('copied the image — paste it on the canvas or in another app'); },
        (err) => pl.toast(`image not copied (${err?.message ?? err}) — the card is on the clipboard`));
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  });

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if ((k === 'delete' || k === 'backspace') && sel.length) { e.preventDefault(); e.stopPropagation(); unplace(sel.filter((id) => placed.some((c) => c.id === id))); }
    if (k === 'escape') { e.stopPropagation(); setHover(null); pl.select([]); }
  };

  useZoomTarget(true, { label: 'blocking timeline', zoomIn: () => setZoom((v) => v * 1.4), zoomOut: () => setZoom((v) => v / 1.4), fit: () => setPxs(null) });

  const copyPack = () => {
    void navigator.clipboard.writeText(promptPack(placed, cards)).then(() => pl.toast(`copied the prompt pack for ${placed.length} card(s)`), () => pl.toast('clipboard not available'));
  };

  // seconds ruler: a label at least every 56 px
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * z >= 56) ?? 600;
  const ticks = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step);
  const W = end * z;
  return (
    <div className="plan-tl">
      <div className="ptl-bar">
        <b><L.CalendarRange /> Blocking</b>
        <span className="dim">{placed.length} blocked</span>
        {pending.length ? <button className="accent" onClick={() => { place(pending.map((c) => c.id), lastEnd, 0); }} title={`put ${pending.length === 1 ? cardLabel(pending[0]) : `the ${pending.length} selected cards`} on the timeline after the last block — or hover the timeline and click where it should go`}><L.Plus /> {pending.length === 1 ? cardLabel(pending[0]).slice(0, 24) : `${pending.length} cards`}</button> : null}
        <span className="grow" />
        <button className={showWave ? 'on' : ''} disabled={!audio} onClick={() => flipView('wave')} title={audio ? 'show / hide the song\'s waveform above the rows' : 'no analysed audio yet'}><L.AudioWaveform /> Wave</button>
        <button className={showStems ? 'on' : ''} disabled={!nTracks} onClick={() => flipView('stems')} title={nTracks ? 'show / hide the DAW overview: a thin line per track showing when each instrument comes in' : 'no DAW tracks yet'}><L.AlignJustify /> DAW</button>
        <button className={showLyrics ? 'on' : ''} disabled={!lyricLines?.length} onClick={() => flipView('lyrics')} title={lyricLines?.length ? 'show / hide the timed lyrics above the rows' : 'no timed lyrics yet'}><L.Mic /> Lyrics</button>
        <label className="chk" title="what a drag snaps to (hold Alt for free placement)">snap
          <select value={snap} onChange={(e) => { const v = e.target.value as SnapMode; setSnap(v); try { localStorage.setItem('mv.plan.tl.snap', v); } catch { /* ignore */ } }}>
            {(Object.keys(SNAP_LABEL) as SnapMode[]).map((m) => <option key={m} value={m}>{SNAP_LABEL[m]}</option>)}
          </select>
        </label>
        <button onClick={() => setZoom((v) => v / 1.4)} title="zoom out (ctrl+wheel) · alt+drag a row resizes it"><L.ZoomOut /></button>
        <button onClick={() => setZoom((v) => v * 1.4)} title="zoom in"><L.ZoomIn /></button>
        <button onClick={() => setPxs(null)} title="fit the song"><L.Maximize2 /></button>
        <button className="accent" onClick={copyPack} disabled={!placed.length} title="copy every blocked card's prompt, timing and reference images as markdown — in time order"><L.ClipboardCopy /> Prompt pack</button>
      </div>
      <div className="ptl-main">
        <div className="ptl-scroll" ref={body} tabIndex={0} onKeyDown={onKey}
          onMouseMove={(e) => { if (!pending.length) { if (hover) setHover(null); return; } const p = at(e); setHover({ t: snapT(p.t, e.altKey), lane: p.lane }); }}
          onMouseLeave={() => setHover(null)}
          onDoubleClick={(e) => { // like double-clicking the canvas: a new card, here on the timeline, opened for writing
            const t = e.target as HTMLElement;
            if (t.closest('.ptl-block, .ptl-pop, .ptl-ruler, .ptl-env')) return;
            const p = at(e);
            const id = uid('b');
            const home = nextFree(cards);
            const start = snapT(p.t, e.altKey);
            const dd = defaultDur({ kind: 'note' } as BoardItem);
            const lane = freeLane(cards, start, dd, p.lane, new Set());
            edit((d) => { d.board.push({ id, kind: 'note', tags: [], x: home.x, y: home.y, text: '', slot: { start, dur: dd, lane } } as BoardItem); });
            pl.select([id]);
            setPop({ id, x: Math.max(8, Math.min(window.innerWidth - 300, e.clientX - 20)), y: Math.max(8, Math.min(window.innerHeight - 260, e.clientY + 10)), editing: true });
          }}
          onMouseDown={(e) => {
            body.current?.focus();
            if (e.altKey && !(e.target as HTMLElement).closest('.ptl-block')) { // alt+drag: this row's height
              const r = body.current!.getBoundingClientRect();
              const lane = laneAt(e.clientY - r.top + body.current!.scrollTop - RULER_H - SEC_H);
              const h0 = laneH(lane), sy = e.clientY;
              e.preventDefault();
              const move = (ev: MouseEvent) => setLane(lane, h0 + ev.clientY - sy);
              const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
              window.addEventListener('mousemove', move);
              window.addEventListener('mouseup', up);
              return;
            }
            const bg = e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('ptl-lanes') || (e.target as HTMLElement).classList.contains('ptl-lane') || (e.target as HTMLElement).closest('.ptl-ghost');
            if (!bg) return;
            if (pending.length && hover) { place(pending.map((c) => c.id), hover.t, hover.lane); setHover(null); } else pl.select([]);
          }}>
          <div className="ptl-world" style={{ width: W, height: RULER_H + SEC_H + laneTop(lanes) }}>
            <div className="ptl-ruler" style={{ height: RULER_H }}>
              {ticks.map((t) => <span key={t} style={{ left: t * z }}>{fmt(t).replace(/\.0$/, '')}</span>)}
            </div>
            {showLyrics ? (
              <div className={`ptl-lyr ${lyH > 24 ? 'wrap' : ''}`} style={{ top: RULER_H + ENV_H, height: LY_H, width: W }} title="the song's lyrics, a line each — alt + scroll here shows more lines, wrapped">
                {lyricLines!.filter((l) => l.words.length).map((l) => {
                  const t0 = l.words[0].t, t1 = l.words[l.words.length - 1].e;
                  return <span key={l.id} style={{ left: t0 * z, width: Math.max(4, (t1 - t0) * z - 2) }}>{l.words.map((w) => w.w).join(' ')}</span>;
                })}
              </div>
            ) : null}
            {SEC_H ? (
              <div className="ptl-env" style={{ top: RULER_H, height: ENV_H, left: scrollX, width: viewW, display: ENV_H ? undefined : 'none' }}>
                <EnvStrips width={viewW} scroll={scrollX} pxs={z} audio={audio} audioDuration={audio?.duration ?? 0} tracks={daw?.tracks ?? []} wave={showWave} stems={showStems} />
              </div>
            ) : null}
            <svg className="ptl-grid" width={W} height={RULER_H + SEC_H + laneTop(lanes)}>
              {z >= 20 ? beats.map((t, i) => <line key={`b${i}`} x1={t * z} x2={t * z} y1={RULER_H + SEC_H} y2={RULER_H + SEC_H + laneTop(lanes)} className="beat" />) : null}
              {bars.map((t, i) => <line key={`r${i}`} x1={t * z} x2={t * z} y1={RULER_H} y2={RULER_H + SEC_H + laneTop(lanes)} className="bar" />)}
            </svg>
            <div className="ptl-lanes" style={{ top: RULER_H + SEC_H }}>
              {Array.from({ length: lanes }, (_, i) => <div key={i} className="ptl-lane" style={{ top: laneTop(i), height: laneH(i) }} />)}
              {placed.map((c) => {
                const s = c.slot!;
                const th = thumbOf(c, media);
                const touches = (t: number, far: (o: { start: number; dur: number }) => number) => placed.some((o) => o !== c && o.slot!.lane === s.lane && Math.abs(far(o.slot!) - t) * z < 8);
                return (
                  <div key={c.id} className={`ptl-block ${selSet.has(c.id) ? 'sel' : ''}`}
                    style={{ left: s.start * z, width: Math.max(8, s.dur * z - 1), top: laneTop(s.lane) + 3, height: laneH(s.lane) - 6 }}
                    onMouseDown={(e) => startDrag(e, c, 'move')}
                    onDoubleClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop({ id: c.id, x: Math.max(8, Math.min(window.innerWidth - 300, r.left)), y: Math.max(8, Math.min(window.innerHeight - 260, r.bottom + 4)), editing: true }); }}
                    title={`${cardLabel(c)} · ${fmt(s.start)}–${fmt(s.start + s.dur)} (${s.dur.toFixed(2)} s) — drag to move, edges to resize, double-click to edit the card here, Del to unplace`}>
                    <i className={`h l ${touches(s.start, (o) => o.start + o.dur) ? 'in' : ''}`} onMouseDown={(e) => startDrag(e, c, 'l')} />
                    {th ? (isVideoSrc(th) ? <TlClip src={th} at={c.frames?.[cardImages(c)[0]]} /> : <img className="ptl-img" src={th} loading="lazy" draggable={false} />) : null}
                    {th && !plainText(c.text) ? null : <span className={`ptl-t ${th ? 'over' : ''}`}>{plainText(c.text) ? <span className="ptl-lines">{plainText(c.text)}</span> : <b>{cardLabel(c)}</b>}</span>}
                    <button title="remove from the timeline (the card stays on the board)" onMouseDown={(e) => e.stopPropagation()} onClick={() => unplace([c.id])}><L.X /></button>
                    <i className={`h r ${touches(s.start + s.dur, (o) => o.start) ? 'in' : ''}`} onMouseDown={(e) => startDrag(e, c, 'r')} />
                  </div>
                );
              })}
              {hover && pending.length ? <div className="ptl-ghost" style={{ left: hover.t * z, width: Math.max(12, pendingDur * z - 1), top: laneTop(hover.lane) + 3, height: laneH(hover.lane) - 6 }}><span>{pending.length === 1 ? cardLabel(pending[0]) : `${pending.length} cards`} · {fmt(hover.t)}</span></div> : null}
            </div>
            {!placed.length ? <div className="ptl-empty dim">Select cards on the canvas, then hover here and click where they should go — cards on lanes, in time, snapped to bars.</div> : null}
          </div>
        </div>
      </div>
      {pop && popCard ? (
        <div className="ptl-pop" style={{ left: pop.x, top: pop.y }} onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('textarea')) setPop(null); }}>
          <div className="ptl-pop-h"><span className="grow" />
            <button title="show this card on the board" onClick={() => { pl.set({ sel: [popCard.id], focus: { id: popCard.id, edit: false, n: Date.now() } }); setPop(null); }}><L.LocateFixed /></button>
            <button title="close" onClick={() => setPop(null)}><L.X /></button>
          </div>
          <CardView b={{ ...popCard, x: 0, y: 0, h: undefined, slot: undefined }} media={popCard.kind === 'media' ? media.find((x) => x.id === popCard.media) : undefined}
            selected={false} dim={false} editing={pop.editing} allTags={allTags} inGroup
            onDown={() => {}} onEdit={(on) => setPop((p) => (p ? { ...p, editing: on } : p))}
            onPatch={(fn) => edit((d) => { const x = d.board.find((q) => q.id === popCard.id); if (x) fn(x); })}
            onResize={() => {}} onContext={(e) => e.preventDefault()} onImageMenu={(e) => e.preventDefault()} onLoad={() => {}} onImage={() => {}} />
        </div>
      ) : null}
    </div>
  );
};
