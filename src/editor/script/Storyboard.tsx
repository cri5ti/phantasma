// The storyboard timeline of the Script stage: the script's time, vertical (down is later), beside the text. A column of
// clocks (a scene's start; drag a scene's end to resize it, click the clock to type a time) and the tracks of the storyboard
// comp (Scenes, Action, Dialogue), every clip proportional to its duration at `pps` pixels a second. The same comp is on
// the Edit timeline; this is a second way to look at it, made for writing: the text beside it follows the clips and the
// clips follow the text (click a clip: its line is selected; scroll or move the caret: the clips scroll with it).
// The operations are pure (core/storyboardOps.ts); a drag works on a draft of the comp and commits one `store.edit` on release.
// Spec: design/script.md ("Storyboard"), .ideas/storyboards1-spec.md §7
import type { EditorView } from '@codemirror/view';
import * as L from 'lucide-react';
import { createPortal } from 'react-dom';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clock, MIN_ACTION } from '../../core/storyboard';
import { boardCards, cardImages } from '../../core/plan';
import { rowAtLine, rowsOf, timeAtLine, SB_TRACK, type Row } from '../../core/storyboardComp';
import { addLabel, deleteItems, moveItems, parseTime, setItemTime, setSceneEnd, splitItem, sweep, sweepLimit, textEdits, trimItem, wordOp, wordsOfClip, type TextAction, type WordOp } from '../../core/storyboardOps';
import {
  addPictures, anchorAt, anchorPictures, deletePictures, isPicture, movePictures, picLane, setPictureTime, trimPicture, type NewPicture,
} from '../../core/storyboardPics';
import { tokensOf } from '../../core/storyboardWords';
import type { Comp, Layer, MediaItem } from '../../core/types';
import { openGenerate } from '../plan/gen/popup';
import { addToFootage } from '../plan/gen/verdict';
import { pl } from '../plan/state';
import { clipboardMedia, importMediaFiles, isFileDrag } from '../pasteMedia';
import { getPlayer } from '../previewCache';
import { fmtTime, store, useStore, useTime } from '../store';
import { mediaById, showComp } from '../tracks';
import * as doc from './doc';
import { ensureBoard } from './notes';
import * as sb from './sbSync';

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const PPS_MIN = 6, PPS_MAX = 160;
const SNAP_PX = 8;
/** the columns after the time column. A text column narrower than NARROW pixels writes its text vertically.
 *  `words` is not a track: it draws the words of the Dialogue column's lines, each timed */
const WORDS = 'sb_words';
const NARROW = 40;
const COLS = [
  { id: SB_TRACK.scene, name: 'Scenes', w: 30, min: 14 },
  { id: SB_TRACK.action, name: 'Action', w: 130, min: 14 },
  { id: SB_TRACK.dialogue, name: 'Dialogue', w: 220, min: 14 },
  { id: WORDS, name: 'Words', w: 150, min: 14 },
  { id: SB_TRACK.pictures, name: 'Pictures', w: 120, min: 30 },
];
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
const TOP = 10; // seconds start a little below the column heads
const RULER = 48; // the time column

type Drag =
  | { k: 'move'; ids: string[]; y0: number; base: Comp; primary: string }
  | { k: 'trim'; id: string; edge: 'start' | 'end'; y0: number; base: Comp }
  | { k: 'scene'; node: string; y0: number; base: Comp; end0: number }
  | { k: 'word'; id: string; wi: number; mode: 'move' | 'start' | 'end'; y0: number; base: Comp }
  | { k: 'sweep'; t0: number; y0: number; base: Comp; lo: number };

interface Menu { x: number; y: number; t: number; id: string; kind: Row['kind'] | 'picture' | 'add'; wi?: number }

const fmt = (t: number) => clock(t, true);

/** a time that can be typed: click it, write "12", "1:05.5", "+3", Enter */
const TimeBox: React.FC<{ value: number; label: string; onCommit: (t: number) => void; title?: string }> = ({ value, label, onCommit, title }) => {
  const [edit, setEdit] = useState<string | null>(null);
  const done = (ok: boolean) => {
    if (ok && edit !== null) { const v = parseTime(edit, value); if (v !== null) onCommit(Math.max(0, v)); }
    setEdit(null);
  };
  return (
    <label className="sb-tb" title={title}>
      <small>{label}</small>
      {edit === null ? (
        <button onClick={() => setEdit(fmt(value))}>{fmt(value)}</button>
      ) : (
        <input autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />
      )}
    </label>
  );
};

/** a label's words, typed where it is: Enter applies (nothing typed: no label), Esc leaves it as it was */
const LabelInput: React.FC<{ value: string; onCommit: (t: string) => void; onCancel: () => void }> = ({ value, onCommit, onCancel }) => {
  const el = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; if (v === null || v.trim() === value) onCancel(); else onCommit(v.trim()); };
  return (
    <input ref={el} className="sb-lin" defaultValue={value} placeholder="a cue: hallway scene, he stands up…" spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); } else if (e.key === 'Escape') { e.preventDefault(); finish(null); } }}
      onBlur={(e) => finish(e.currentTarget.value)} />
  );
};

/** set when the stage hands the storyboard over to Edit on purpose: the preview then leaves it open there */
export const handOver = { on: false };

/** the preview of the storyboard comp: the Edit player (the same engine, silent) borrowed for this panel, with a small transport */
export const PreviewDock: React.FC<{ tools: HTMLElement | null; height?: number }> = ({ tools, height }) => {
  const W = useStore((s) => s.project.width);
  const H = useStore((s) => s.project.height);
  const problem = useStore((s) => s.previewProblem);
  const playing = useStore((s) => s.playing);
  const buffering = useStore((s) => s.buffering);
  const dur = useStore((s) => s.project.comps?.find((c) => c.id === s.comp)?.duration ?? 0);
  const t = useTime();
  const view = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = getPlayer();
    const was = p.canvas, fs = p.fullscreenEl;
    p.attach(view.current);
    p.fullscreenEl = root.current;
    return () => { p.pause(); p.attach(was); p.fullscreenEl = fs; };
  }, []);
  return (
    <div className={`sb-pv ${height ? '' : 'fill'}`} ref={root} style={height ? { height } : undefined}>
      <canvas ref={view} className="sb-pv-c" width={W / 2} height={H / 2}
        onClick={() => getPlayer().toggle()} onDoubleClick={() => { const p = getPlayer(); if (p.isFullscreen()) p.exitFullscreen(); else p.requestFullscreen(); }} />
      <div className="sb-pv-ts">{fmtTime(t)} <small>/ {fmtTime(dur)}</small></div>
      {buffering ? <div className="sb-pv-b">caching ahead {Math.min(buffering.done, buffering.total)}/{buffering.total}</div> : null}
      {problem ? <div className="sb-pv-p" title={problem}><L.TriangleAlert /> {problem.split('\n')[0]}</div> : null}
      {tools ? createPortal(
        <>
          <button className="sc-hb ico" onClick={() => store.seek(0)} title="to the start (Home)" aria-label="to the start"><L.SkipBack /></button>
          <button className="sc-hb ico" onClick={() => getPlayer().toggle()} title="play / pause (Space)" aria-label="play / pause">{playing ? <L.Pause /> : <L.Play />}</button>
          <span className="sc-tc" title="the playhead / the storyboard's length">{fmtTime(t)} <small>/ {fmtTime(dur)}</small></span>
          <button className="sc-hb ico" onClick={() => getPlayer().requestFullscreen()} title="full screen (double-click the picture; Esc to exit)" aria-label="full screen"><L.Maximize /></button>
        </>, tools) : null}
    </div>
  );
};

/** the playhead across the timeline (its own component: it redraws with every frame played) */
const Playhead: React.FC<{ y: (t: number) => number; scroll: React.RefObject<HTMLDivElement | null>; timeAtY: (cy: number) => number }> = ({ y, scroll, timeAtY }) => {
  const t = useTime();
  const playing = useStore((s) => s.playing);
  // playing: the view keeps the playhead in sight
  useEffect(() => {
    const el = scroll.current;
    if (!playing || !el) return;
    const yy = y(t);
    if (yy < el.scrollTop + 30 || yy > el.scrollTop + el.clientHeight * 0.8) el.scrollTop = Math.max(0, yy - el.clientHeight * 0.3);
  }, [t, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const grab = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    store.seek(timeAtY(e.clientY));
    document.body.style.cursor = 'grabbing';
    const mv = (ev: PointerEvent) => store.seek(timeAtY(ev.clientY));
    const up = () => { document.body.style.cursor = ''; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  return (
    <div className="sb-ph" style={{ top: y(t) }}>
      <i className="sb-ph-h" title="the playhead: drag to scrub" onPointerDown={grab} />
    </div>
  );
};

export const Storyboard: React.FC<{
  comp: Comp;
  view: React.MutableRefObject<EditorView | null>;
  /** hand the editor's text over to the script now */
  push: () => void;
  /** the stage calls this when the text's caret or scroll moved */
  follow: React.MutableRefObject<(() => void) | undefined>;
  replaced: number;
  /** the preview above is showing (set from the stage's bar): clicks seek, Space plays */
  pvOn: boolean;
  /** the toolbar slot above, where its buttons go */
  tools: HTMLElement | null;
  say: (m: string) => void;
}> = ({ comp, view, push, follow, replaced, pvOn, tools, say }) => {
  const [pps, setPpsState] = useState(() => Math.max(PPS_MIN, Math.min(PPS_MAX, Number(ls.get('mv.script.sb.pps')) || 26)));
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const setPps = (v: number) => { const n = Math.max(PPS_MIN, Math.min(PPS_MAX, v)); ppsRef.current = n; setPpsState(n); ls.set('mv.script.sb.pps', String(n)); };
  const [widths, setWidths] = useState<Record<string, number>>(() => { try { return JSON.parse(ls.get('mv.script.sb.w2') ?? '{}'); } catch { return {}; } });
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(ls.get('mv.script.sb.hide') ?? '[]'); } catch { return []; } });
  const [selWord, setSelWord] = useState<{ id: string; wi: number } | null>(null);
  const [following, setFollowing] = useState(() => ls.get('mv.script.sb.follow') !== '0');
  const [sel, setSel] = useState<string[]>([]);
  const [draft, setDraftState] = useState<Comp | null>(null);
  const draftRef = useRef<Comp | null>(null);
  const setDraft = (d: Comp | null) => { draftRef.current = d; setDraftState(d); };
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  /** the Action column: a label being made (its time range, the words typed once the range is set) or one being edited */
  const [ghost, setGhost] = useState<{ a: number; b: number; typing: boolean } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** the time a drag has snapped to (a thin guide line across the tracks) */
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const hit = useRef<number | null>(null);
  /** an Alt-drag ripple sweep in progress: where it started and how far (seconds, + opens a pause) */
  const [sw, setSweep] = useState<{ t0: number; d: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const hover = useRef<{ t: number; id: string } | null>(null);
  const ripple = comp.storyboard?.ripple !== false;
  const c = draft ?? comp;
  const colW = (id: string) => widths[id] ?? COLS.find((x) => x.id === id)!.w;
  const cols = COLS.filter((x) => (x.id === SB_TRACK.pictures || c.tracks.some((t) => t.id === (x.id === WORDS ? SB_TRACK.dialogue : x.id))) && !hidden.includes(x.id));
  const media = useStore((s) => s.media);

  // ---- what the text holds: the lines and the clips that follow them
  useEffect(() => { let t: ReturnType<typeof setTimeout> | undefined; const off = doc.onChange(() => { clearTimeout(t); t = setTimeout(() => setRev((r) => r + 1), 300); }); return () => { off(); clearTimeout(t); }; }, []);
  const rows = useMemo(() => rowsOf(comp, doc.toData().nodes), [comp, rev, replaced]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.layer, r])), [rows]);

  const byTrack = useMemo(() => {
    const m = new Map<string, Layer[]>();
    for (const l of c.layers) {
      const k = isPicture(l) ? SB_TRACK.pictures : l.script && l.track ? l.track : null; // every Pictures track shares one column
      if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(l);
    }
    return m;
  }, [c]);
  const scenes = byTrack.get(SB_TRACK.scene) ?? [];
  const sorted = useMemo(() => [...scenes].sort((a, b) => a.start - b.start), [scenes]);
  const height = (c.duration + 4) * pps + TOP;
  const y = (t: number) => TOP + t * pps;

  // ---- commit what a drag or a command made
  const commit = useCallback((next: Comp, label: string) => {
    if (next === comp) return;
    store.edit((d) => { const i = d.comps?.findIndex((x) => x.id === comp.id) ?? -1; if (i >= 0) d.comps![i] = next; }, { label: `Storyboard · ${label}` });
  }, [comp]);

  /** the script text for what a command did to the clips (the comp is already changed) */
  const writeText = useCallback((actions: TextAction[]): number | null => {
    const v = view.current;
    if (!v || !actions.length) return null;
    push();
    const nodes = doc.toData().nodes;
    const edits = actions.map((a) => textEdits(nodes, a)).filter((x): x is NonNullable<typeof x> => !!x);
    if (!edits.length) return null;
    const changes = edits.flatMap((e) => e.edits).sort((a, b) => a.from - b.from);
    const caret = edits.find((e) => e.caret !== undefined)?.caret;
    v.dispatch({ changes, ...(caret !== undefined ? { selection: { anchor: caret }, scrollIntoView: true } : {}), userEvent: 'input.storyboard' });
    if (caret !== undefined) v.focus();
    return caret ?? null;
  }, [view, push]);

  // ---- the text ↔ the clips
  const goTo = (r: Row | undefined, focus = false) => {
    const v = view.current;
    if (!v || !r) return;
    const ln = Math.min(v.state.doc.lines, r.line + 1);
    const pos = v.state.doc.line(ln).from;
    v.dispatch({ selection: { anchor: pos }, scrollIntoView: true, effects: [] });
    const blk = v.lineBlockAt(pos);
    v.scrollDOM.scrollTop = Math.max(0, blk.top - v.scrollDOM.clientHeight / 3);
    if (focus) v.focus();
  };
  /** when the pointer or wheel last worked the clips' own scroll */
  const userScroll = useRef(0);
  const sync = useRef({ rows, following });
  sync.current = { rows, following };
  /** the clips' scroll eases toward where the text says (a little each frame), so the uneven pace of text against time shows as a glide, not steps */
  const chaser = useRef({ target: 0, raf: 0 });
  const chase = (sc: HTMLElement, target: number) => {
    const c = chaser.current;
    c.target = target;
    if (Math.abs(sc.scrollTop - target) > Math.max(600, sc.clientHeight)) { cancelAnimationFrame(c.raf); c.raf = 0; sc.scrollTop = target; return; } // a long way (a click, a jump): there at once
    if (c.raf) return;
    const step = () => {
      c.raf = 0;
      if (performance.now() - userScroll.current < 350) return; // the hand took over
      const d = c.target - sc.scrollTop;
      if (Math.abs(d) < 0.5) { sc.scrollTop = c.target; return; }
      sc.scrollTop += d * 0.35;
      c.raf = requestAnimationFrame(step);
    };
    c.raf = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(chaser.current.raf), []);
  /** the text moved: the clip of the line at the top third (or the caret) is brought to the same height here */
  const followText = useCallback(() => {
    const v = view.current, sc = scroll.current;
    if (!v || !sc) return;
    const { rows: rs, following: on } = sync.current;
    const head = v.state.doc.lineAt(v.state.selection.main.head).number - 1;
    const here = rowAtLine(rs, head);
    setCur((p) => (p === (here?.layer ?? null) ? p : here?.layer ?? null));
    if (!on || drag.current) return;
    // someone is scrolling the clips themselves: the text does not pull them away from the hand
    if (performance.now() - userScroll.current < 350) return;
    const y = v.scrollDOM.getBoundingClientRect().top + v.scrollDOM.clientHeight / 3 - v.documentTop;
    const ref = v.lineBlockAtHeight(y);
    const ln = v.state.doc.lineAt(ref.from).number - 1;
    // between the line's time and the next line's, by how far down the line the reference is: the clips move as smoothly as the text
    // (by whole lines they jumped a hundred pixels at a time)
    const t0 = timeAtLine(rs, ln), t1 = timeAtLine(rs, ln + 1);
    const frac = ref.height > 0 ? Math.max(0, Math.min(1, (y - ref.top) / ref.height)) : 0;
    const t = t1 > t0 ? t0 + (t1 - t0) * frac : t0;
    const want = TOP + t * ppsRef.current - sc.clientHeight / 3;
    chase(sc, Math.max(0, want));
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (following) followText(); }, [following]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { follow.current = followText; return () => { if (follow.current === followText) follow.current = undefined; }; }, [follow, followText]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    // the clips follow the text only when the text is scrolled (or edited: the stage calls follow): zooming or editing the clips leaves the view where it is
    const f = () => followText();
    v.scrollDOM.addEventListener('scroll', f, { passive: true });
    return () => v.scrollDOM.removeEventListener('scroll', f);
  }, [view, followText]);

  // ---- dragging
  const snapPoints = (skip: Set<string>): number[] => {
    const pts = [0, store.time]; // the start, and the playhead
    for (const l of c.layers) { if (!(l.script || isPicture(l)) || skip.has(l.id)) continue; pts.push(l.start, l.end); }
    return pts;
  };
  const snapTo = (t: number, pts: number[], off: boolean): number => {
    if (off) return t;
    let best = t, bd = SNAP_PX / pps, got = false;
    for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; got = true; } }
    hit.current = got ? best : null;
    return best;
  };
  const begin = (d: Drag) => {
    drag.current = d;
    document.body.style.cursor = 'ns-resize';
    const mv = (e: PointerEvent) => {
      const dr = drag.current;
      if (!dr) return;
      const dt = (e.clientY - dr.y0) / pps;
      if (Math.abs(e.clientY - dr.y0) < 3 && !draftRef.current) return;
      const free = e.altKey;
      hit.current = null;
      if (dr.k === 'move') {
        const l = dr.base.layers.find((x) => x.id === dr.primary)!;
        const pts = snapPoints(new Set(dr.ids));
        const a = snapTo(l.start + dt, pts, free), b = snapTo(l.end + dt, pts, free);
        // an edge that found a point to snap to wins (the closer one if both did); none snapped: it follows the pointer
        const da = a === l.start + dt ? Infinity : Math.abs(a - (l.start + dt));
        const db = b === l.end + dt ? Infinity : Math.abs(b - (l.end + dt));
        const want = da === Infinity && db === Infinity ? dt : da <= db ? a - l.start : b - l.end;
        hit.current = free || want === dt ? null : da <= db ? a : b;
        setDraft(isPicture(l) ? movePictures(dr.base, dr.ids, want) : moveItems(dr.base, dr.ids, want, {}, { on: ripple }));
      } else if (dr.k === 'sweep') {
        const d = Math.max(dt, dr.lo);
        setSweep({ t0: dr.t0, d });
        setDraft(sweep(dr.base, dr.t0, d));
      } else if (dr.k === 'word') {
        const l = dr.base.layers.find((x) => x.id === dr.id)!;
        const ts = wordsOfClip(l);
        const [ws, we] = ts[dr.wi] ?? [0, 0];
        // word edges snap to the edges of the words beside it (seconds from the clip's start)
        const pts = ts.flatMap(([a, b], k) => (k === dr.wi ? [] : [a, b])).map((x) => x + l.start);
        const rel = (v: number) => snapTo(l.start + v, pts, free) - l.start;
        const op: WordOp = dr.mode === 'move'
          ? { k: 'move', dt: Math.abs(rel(ws + dt) - ws) < Math.abs(rel(we + dt) - we) ? rel(ws + dt) - ws : rel(we + dt) - we }
          : dr.mode === 'start' ? { k: 'start', t: rel(ws + dt) } : { k: 'end', t: rel(we + dt) };
        setDraft(wordOp(dr.base, dr.id, dr.wi, op, ripple));
      } else if (dr.k === 'trim') {
        const l = dr.base.layers.find((x) => x.id === dr.id)!;
        const t = snapTo((dr.edge === 'end' ? l.end : l.start) + dt, snapPoints(new Set([dr.id])), free);
        setDraft(isPicture(l) ? trimPicture(dr.base, dr.id, dr.edge, t) : trimItem(dr.base, dr.id, dr.edge, t, { on: ripple }));
      } else {
        const t = snapTo(dr.end0 + dt, snapPoints(new Set(dr.base.layers.filter((x) => x.script?.node === dr.node).map((x) => x.id))), free);
        setDraft(setSceneEnd(dr.base, dr.node, t, e.shiftKey));
      }
      setSnapLine(hit.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      hit.current = null;
      setSnapLine(null);
      const dr = drag.current;
      drag.current = null;
      const dd = draftRef.current;
      setDraft(null);
      setSweep(null);
      if (dd && dr) commit(dd, dr.k === 'move' ? 'move' : dr.k === 'trim' ? 'trim' : dr.k === 'word' ? 'word timing' : dr.k === 'sweep' ? 'ripple sweep' : 'scene length');
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  const pick = (id: string, e: React.MouseEvent) => {
    setSel((s) => (e.shiftKey || e.metaKey || e.ctrlKey ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
  };
  const clipDown = (e: React.PointerEvent, l: Layer, zone: 'body' | 'top' | 'bottom') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    if (zone === 'body') {
      // pictures and the script's clips are moved separately: a drag takes the selected ones of the kind grabbed
      const kind = (id: string) => { const x = comp.layers.find((q) => q.id === id); return !!x && isPicture(x) === isPicture(l); };
      const ids = sel.includes(l.id) && sel.length > 1 && !(e.shiftKey || e.metaKey || e.ctrlKey) ? sel.filter(kind) : [l.id];
      if (!sel.includes(l.id) || !(sel.length > 1)) pick(l.id, e);
      goTo(rowOf.get(l.id) ?? (l.anchor ? rowOf.get(l.anchor) : undefined));
      if (!l.locked) begin({ k: 'move', ids, y0: e.clientY, base: comp, primary: l.id });
    } else {
      pick(l.id, e);
      if (!l.locked) begin({ k: 'trim', id: l.id, edge: zone === 'top' ? 'start' : 'end', y0: e.clientY, base: comp });
    }
  };

  const wordDown = (e: React.PointerEvent, l: Layer, wi: number, mode: 'move' | 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    setSel([l.id]);
    setSelWord({ id: l.id, wi });
    goTo(rowOf.get(l.id));
    if (!l.locked) begin({ k: 'word', id: l.id, wi, mode, y0: e.clientY, base: comp });
  };
  const word = (id: string, wi: number, op: WordOp) => commit(wordOp(comp, id, wi, op, ripple), 'word timing');
  /** zoom the time axis so a clip fills most of the view, and bring it there */
  const fitClip = (l: Layer) => {
    const el = scroll.current;
    if (!el) return;
    const n = Math.max(PPS_MIN, Math.min(PPS_MAX, (el.clientHeight * 0.65) / Math.max(0.5, l.end - l.start)));
    setPps(n);
    requestAnimationFrame(() => { el.scrollTop = Math.max(0, TOP + l.start * n - el.clientHeight * 0.15); });
  };

  // ---- commands
  const selLayers = sel.map((id) => comp.layers.find((l) => l.id === id)).filter((l): l is Layer => !!l);
  const items = selLayers.filter((l) => l.script && l.script.line >= 0);
  const pics = selLayers.filter(isPicture);
  const del = (ids: string[]) => {
    const r = deleteItems(comp, ids, { on: ripple });
    if (r.comp === comp) return;
    commit(r.comp, 'delete');
    writeText(r.actions);
    setSel([]);
  };
  const split = (id: string, t: number) => {
    const r = splitItem(comp, id, t);
    if (!r) { say('Move the cut inside the clip: not at its very edge, and it needs two words at least'); return; }
    commit(r.comp, 'split');
    writeText(r.actions);
  };
  const toggleLock = (ids: string[]) => {
    const on = !ids.every((id) => comp.layers.find((l) => l.id === id)?.locked);
    commit({ ...comp, layers: comp.layers.map((l) => (ids.includes(l.id) ? { ...l, locked: on || undefined } : l)) }, on ? 'lock' : 'unlock');
  };
  const setRipple = (on: boolean) => commit({ ...comp, storyboard: { ...comp.storyboard, ripple: on } }, on ? 'ripple on' : 'ripple off');
  const nudge = (dt: number) => { const next = items.length ? moveItems(comp, items.map((l) => l.id), dt, {}, { on: ripple }) : movePictures(comp, pics.map((l) => l.id), dt); commit(next, 'move'); };
  const delPictures = (ids: string[]) => { commit(deletePictures(comp, ids), 'delete pictures'); setSel([]); };
  /** a picture follows the line (or scene) it covers, or is free */
  const setAnchor = (ids: string[], on: boolean) => {
    const l = comp.layers.find((x) => x.id === ids[0]);
    commit(anchorPictures(comp, ids, on && l ? anchorAt(comp, l.start + 0.01) : undefined), on ? 'anchor picture' : 'free picture');
  };
  const showCard = (l: Layer) => {
    if (!l.card) return;
    store.set({ mode: 'plan' });
    pl.set({ board: l.card.board, sel: [l.card.id], focus: { id: l.card.id, n: Date.now() } });
  };

  // ---- pictures: pasted, dropped from the OS or from the notes board
  const gridRef = useRef<HTMLDivElement>(null);
  const timeAtY = (clientY: number) => { const r = gridRef.current?.getBoundingClientRect(); return r ? Math.max(0, (clientY - r.top - TOP) / pps) : 0; };
  /** the time bar (the ruler column) is the one place that sets the time: press to put the playhead there, drag to scrub */
  const scrub = (e: React.PointerEvent) => {
    if (!pvOn || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    store.seek(timeAtY(e.clientY));
    const mv = (ev: PointerEvent) => store.seek(timeAtY(ev.clientY));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  /** where a picture goes: at time `t` (the playhead's, or where it was dropped), else at the line the caret is in; anchored to the line / scene it covers, shown for as long as the line lasts */
  const spotFor = (t: number | null) => {
    const live = sb.storyboard() ?? comp;
    if (t === null) {
      const v = view.current;
      const r = rowAtLine(rows, v ? v.state.doc.lineAt(v.state.selection.main.head).number - 1 : 0);
      return r ? { t: r.start, anchor: r.layer, dur: r.kind === 'scene' ? 3 : Math.max(1, r.end - r.start) } : { t: 0, anchor: undefined as string | undefined, dur: 3 };
    }
    const anchor = anchorAt(live, t);
    const a = live.layers.find((l) => l.id === anchor);
    return { t, anchor, dur: a?.script && a.script.line >= 0 ? Math.max(1, a.end - t) : 3 };
  };
  const putPictures = (list: { media: MediaItem; name?: string; card?: { board: string; id: string } }[], at: number | null, free: boolean) => {
    const live = sb.storyboard();
    if (!live || !list.length) return;
    const w = spotFor(at);
    let t = w.t;
    const made: NewPicture[] = list.map((p) => {
      const dur = p.media.kind === 'video' && p.media.duration > 0 ? p.media.duration : list.length === 1 ? w.dur : 2;
      const one: NewPicture = { media: p.media, start: t, dur, card: p.card, anchor: free ? undefined : w.anchor, name: p.name ?? p.media.id };
      t += dur;
      return one;
    });
    const r = addPictures(live, made);
    commit(r.comp, made.length === 1 ? 'add picture' : `add ${made.length} pictures`);
    setSel(r.ids);
    const el = scroll.current;
    if (el) requestAnimationFrame(() => { const y0 = y(made[0].start); if (y0 < el.scrollTop || y0 > el.scrollTop + el.clientHeight - 40) el.scrollTop = Math.max(0, y0 - el.clientHeight / 3); });
    say(made.length === 1 ? `Picture added at ${fmt(made[0].start)}${made[0].anchor && !free ? ' (it follows its line: Alt-paste for a free one)' : ''}` : `${made.length} pictures added from ${fmt(made[0].start)}`);
  };
  /** files from the clipboard or the desktop: into the media, then onto the Pictures track */
  const addFiles = async (files: File[], at: number | null, free: boolean) => {
    const got = await importMediaFiles(files);
    if (got) putPictures(got.map((media) => ({ media })), at, free);
  };
  /** cards from the notes board: the picture of each is put in the footage (as a clip needs footage) and on the track, remembering its card */
  const addCards = async (board: string, ids: string[], at: number | null, free: boolean) => {
    const cards = boardCards(store.state.project, board).filter((k) => ids.includes(k.id));
    const list: { media: MediaItem; name?: string; card: { board: string; id: string } }[] = [];
    let none = 0;
    for (const card of cards) {
      let m: MediaItem | undefined = card.kind === 'media' ? mediaById(card.media) : undefined;
      if (!m) {
        const src = cardImages(card)[0];
        if (src) { const id = (await addToFootage({ board, id: card.id }, [src]).catch(() => new Map<string, string>())).get(src); m = mediaById(id); }
      }
      if (m) list.push({ media: m, name: card.title?.replace(/^@/, '').trim() || undefined, card: { board, id: card.id } }); else none++;
    }
    if (none) say(`${none === 1 ? 'A card has' : `${none} cards have`} no picture to put on the storyboard`);
    putPictures(list, at, free);
  };
  const live = useRef({ addFiles, addCards, timeAtY });
  live.current = { addFiles, addCards, timeAtY };

  /** the Generate popup, for a picture at time `t` (it follows the line it covers, like a pasted one) */
  const generateAt = (t: number) => {
    if (!sb.storyboard()) return;
    openGenerate({
      board: ensureBoard(),
      title: `Generate a picture · ${fmt(t)}`,
      land: (board, id) => {
        const put = { board, ids: [id], t, handled: false };
        window.dispatchEvent(new CustomEvent('mv-card-put', { detail: put }));
        if (!put.handled) pl.toast('The picture is ready, on the script’s notes board (the storyboard is not open)');
      },
    });
  };
  /** a click on the empty Pictures column: a small menu there */
  const pictureAt = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget || e.button !== 0) return;
    setSel([]);
    setMenu({ x: e.clientX, y: e.clientY, t: timeAtY(e.clientY), id: '', kind: 'add' });
  };

  // ---- labels: a plain line of text over the picture, from a time to a time (the Action column)
  /** the label's line goes into the script, its clip into the comp */
  const makeLabel = (text: string, a: number, b: number) => {
    setGhost(null);
    push();
    const r = addLabel(sb.storyboard() ?? comp, doc.toData().nodes, text, a, b, sb.sbOpts());
    if (!r) { say('A label needs some words'); return; }
    commit(r.comp, 'add label');
    writeText(r.actions);
  };
  /** a label's words changed in the timeline: the script's line follows; no words: the label goes */
  const retext = (l: Layer, text: string) => {
    setEditing(null);
    if (!l.script) return;
    if (!text.trim()) { del([l.id]); return; }
    writeText([{ do: 'retext', node: l.script.node, index: l.script.line, text }]);
  };
  const labelDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const y0 = e.clientY, t0 = timeAtY(y0);
    const pts = snapPoints(new Set());
    const range = (cy: number, alt: boolean) => {
      const t1 = snapTo(timeAtY(cy), pts, alt);
      return { a: Math.min(t0, t1), b: Math.max(t0, t1) };
    };
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - y0) < 5) return;
      moved = true;
      document.body.style.cursor = 'ns-resize';
      setGhost({ ...range(ev.clientY, ev.altKey), typing: false });
      setSnapLine(hit.current);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      if (!moved) return;
      const r = range(ev.clientY, ev.altKey);
      setSnapLine(null);
      setGhost({ a: r.a, b: Math.max(r.b, r.a + 0.5), typing: true });
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  /** a double-click on the empty column: a label of the usual length from there */
  const labelAt = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    const t = timeAtY(e.clientY);
    setSel([]);
    setGhost({ a: t, b: t + MIN_ACTION, typing: true });
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = clipboardMedia(e.clipboardData);
      const tg = e.target as HTMLElement | null;
      if (!files.length || store.state.mode !== 'script' || tg?.closest('input, textarea, .fe-modal')) return;
      e.preventDefault();
      void live.current.addFiles(files, store.time, false);
    };
    // a picture made from the Pictures column's Generate: put where it was asked for
    const onPut = (e: Event) => {
      const d = (e as CustomEvent<{ board: string; ids: string[]; t: number; handled?: boolean }>).detail;
      d.handled = true;
      void live.current.addCards(d.board, d.ids, d.t, false);
    };
    const onCards = (e: Event) => {
      const d = (e as CustomEvent<{ board: string; ids: string[]; x: number; y: number; alt: boolean }>).detail;
      const r = scroll.current?.getBoundingClientRect();
      const inside = !!r && d.x >= r.left && d.x <= r.right && d.y >= r.top && d.y <= r.bottom;
      void live.current.addCards(d.board, d.ids, inside ? live.current.timeAtY(d.y) : null, d.alt);
    };
    document.addEventListener('paste', onPaste);
    window.addEventListener('mv-card-drop', onCards);
    window.addEventListener('mv-card-put', onPut);
    return () => { document.removeEventListener('paste', onPaste); window.removeEventListener('mv-card-drop', onCards); window.removeEventListener('mv-card-put', onPut); };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) store.doRedo(); else store.doUndo(); return; }
    if (mod && k === 'y') { e.preventDefault(); store.doRedo(); return; }
    if (mod && k === 'a') { e.preventDefault(); setSel(c.layers.filter((l) => l.gen === 'dialogue' && l.script && l.script.line >= 0).map((l) => l.id)); return; }
    if (k === 'escape') { setSel([]); setMenu(null); return; }
    if (pvOn && k === ' ' && !mod) { e.preventDefault(); getPlayer().toggle(); return; }
    if (pvOn && k === 'home') { e.preventDefault(); store.seek(0); return; }
    if ((k === 'delete' || k === 'backspace') && items.length) { e.preventDefault(); del(items.map((l) => l.id)); return; }
    if ((k === 'delete' || k === 'backspace') && pics.length) { e.preventDefault(); delPictures(pics.map((l) => l.id)); return; }
    if (k === 's' && !mod && hover.current) { e.preventDefault(); split(hover.current.id, hover.current.t); return; }
    if (k === 'l' && !mod && sel.length) { e.preventDefault(); toggleLock(sel); return; }
    if ((k === 'arrowup' || k === 'arrowdown') && selWord && sel.includes(selWord.id)) { e.preventDefault(); word(selWord.id, selWord.wi, { k: 'move', dt: (k === 'arrowup' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.02) }); return; }
    if ((k === 'arrowup' || k === 'arrowdown') && (items.length || pics.length)) { e.preventDefault(); nudge((k === 'arrowup' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)); return; }
    if (k === '=' || k === '+') { setPps(pps * 1.25); return; }
    if (k === '-') { setPps(pps / 1.25); return; }
  };
  // pinch / ctrl + wheel zooms the time axis, keeping the time under the pointer. The wheel only moves a target; the zoom is applied once
  // a frame, and the scroll that keeps the time under the pointer is set in a layout effect right after the clips were laid out at the
  // new scale (measuring before the redraw, as this did, left the clips sliding)
  const zoom = useRef<{ target: number | null; t: number; y: number; raf: number }>({ target: null, t: 0, y: 0, raf: 0 });
  const drawnPps = useRef(pps);
  useLayoutEffect(() => {
    drawnPps.current = pps;
    const z = zoom.current, el = scroll.current, g = gridRef.current;
    if (z.target === null || !el || !g) return;
    el.scrollTop += g.getBoundingClientRect().top + TOP + z.t * pps - z.y;
    if (z.target === pps) z.target = null;
  }, [pps]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const z = zoom.current;
    const f = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const g = gridRef.current;
      if (!g) return;
      const shown = drawnPps.current; // the scale the clips are drawn at now
      const cur = z.target ?? shown;
      const n = Math.max(PPS_MIN, Math.min(PPS_MAX, cur * Math.exp(-e.deltaY * 0.01)));
      if (n === cur) return;
      // the time under the pointer, measured from the grid itself (the column heads above it are not part of the time axis)
      z.t = Math.max(0, (e.clientY - g.getBoundingClientRect().top - TOP) / shown);
      z.y = e.clientY;
      z.target = n;
      if (!z.raf) z.raf = requestAnimationFrame(() => { z.raf = 0; if (z.target !== null) setPps(z.target); });
    };
    el.addEventListener('wheel', f, { passive: false });
    // the hand is on the clips' scroll (wheel, trackpad, a scrollbar drag, touch): the follow keeps off while it is
    const mark = () => { userScroll.current = performance.now(); };
    el.addEventListener('wheel', mark, { passive: true });
    el.addEventListener('pointerdown', mark, { passive: true });
    el.addEventListener('touchmove', mark, { passive: true });
    let held = 0;
    const hold = (e: PointerEvent) => { if (e.target === el) { held = window.setInterval(mark, 100); } };
    const release = () => { clearInterval(held); held = 0; };
    el.addEventListener('pointerdown', hold); window.addEventListener('pointerup', release);
    return () => { cancelAnimationFrame(z.raf); z.raf = 0; el.removeEventListener('wheel', f); el.removeEventListener('wheel', mark); el.removeEventListener('pointerdown', mark); el.removeEventListener('touchmove', mark); el.removeEventListener('pointerdown', hold); window.removeEventListener('pointerup', release); release(); };
  }, []);

  // ---- the ruler
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * pps >= 54) ?? 600;
  const ticks: number[] = [];
  for (let t = 0; t <= c.duration + 3; t += step) ticks.push(t);

  const selOne = items.length === 1 && !pics.length ? items[0] : undefined;
  const selPic = pics.length === 1 && !items.length ? pics[0] : undefined;
  const picTo = selPic?.anchor ? comp.layers.find((x) => x.id === selPic.anchor) : undefined;
  const selScene = selLayers.length === 1 && selLayers[0].script?.line === -1 ? selLayers[0] : undefined;
  const total = c.duration;

  // lanes: lines on screen together sit side by side in their column (pictures: one lane per Pictures track)
  const laneOf = (l: Layer) => (isPicture(l) ? picLane(l.track) : typeof l.params.lane === 'number' && l.track === SB_TRACK.dialogue ? l.params.lane : 0);
  const lanes = useMemo(() => {
    const m = new Map<string, { lane: number; of: number }>();
    for (const [track, ls2] of byTrack) {
      const sortedL = [...ls2].sort((a, b) => a.start - b.start);
      // the Action column has no lane of its own in the comp: what overlaps stands side by side, the lowest free lane for each
      const packed = new Map<string, number>();
      if (track === SB_TRACK.action) {
        const ends: number[] = [];
        for (const l of sortedL) {
          let k = ends.findIndex((e) => e <= l.start + 1e-6);
          if (k < 0) k = ends.length;
          ends[k] = l.end;
          packed.set(l.id, k);
        }
      }
      const laneIn = (l: Layer) => packed.get(l.id) ?? laneOf(l);
      sortedL.forEach((l) => {
        const group = sortedL.filter((o) => o.start < l.end - 1e-6 && o.end > l.start + 1e-6);
        const lane = laneIn(l);
        m.set(l.id, { lane, of: Math.max(lane + 1, ...group.map((o) => laneIn(o) + 1)) });
      });
    }
    return m;
  }, [byTrack]);

  /** a picture: a bar with its thumbnail */
  const picView = (l: Layer) => {
    const m = media.find((x) => x.id === l.media);
    const tp = m ? m.thumb ?? (m.kind === 'image' ? m.src : undefined) : undefined;
    const ln = lanes.get(l.id) ?? { lane: 0, of: 1 };
    const to = l.anchor ? comp.layers.find((x) => x.id === l.anchor) : undefined;
    const toRow = to ? rowOf.get(to.id) : undefined;
    return (
      <div key={l.id} className={`sb-clip k-pic ${sel.includes(l.id) ? 'sel' : ''} ${l.locked ? 'locked' : ''} ${m ? '' : 'missing'}`}
        style={{ top: y(l.start), height: Math.max(8, (l.end - l.start) * pps), left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%` }}
        title={`${l.name} · ${fmt(l.start)} – ${fmt(l.end)} (${(l.end - l.start).toFixed(1)} s)${to ? ` · follows ${toRow ? `line ${toRow.line + 1}` : 'its scene'}` : ' · free'}${l.card ? ' · from a card' : ''}${m ? '' : ' · its file is missing from the media'}`}
        onPointerDown={(e) => clipDown(e, l, 'body')}
        onDoubleClick={() => { if (to) goTo(toRow, true); }}
        onContextMenu={(e) => {
          e.preventDefault(); e.stopPropagation();
          const rc = e.currentTarget.getBoundingClientRect();
          if (!sel.includes(l.id)) setSel([l.id]);
          setMenu({ x: e.clientX, y: e.clientY, t: l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start), id: l.id, kind: 'picture' });
        }}>
        <i className="sb-h top" onPointerDown={(e) => clipDown(e, l, 'top')} />
        {tp ? <div className="sb-pic-img" style={{ backgroundImage: `url("${enc(tp)}")` }} /> : null}
        <span className="sb-pic-t">{l.name}</span>
        {to ? <L.Link2 className="sb-an" /> : null}
        {l.locked ? <L.Lock className="sb-lk" /> : null}
        <i className="sb-h bottom" onPointerDown={(e) => clipDown(e, l, 'bottom')} />
      </div>
    );
  };

  /** the menu of a clip (and of its words) */
  const clipMenu = (e: React.MouseEvent, l: Layer, kind: Menu['kind'], wi?: number, t?: number) => {
    e.preventDefault(); e.stopPropagation();
    const rc = e.currentTarget.getBoundingClientRect();
    if (!sel.includes(l.id)) setSel([l.id]);
    if (wi !== undefined) setSelWord({ id: l.id, wi });
    setMenu({ x: e.clientX, y: e.clientY, t: t ?? l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start), id: l.id, kind, wi });
  };

  const clipView = (l: Layer) => {
    if (isPicture(l)) return picView(l);
    const r = rowOf.get(l.id);
    const isSel = sel.includes(l.id);
    const h = Math.max(5, (l.end - l.start) * pps);
    const ln = lanes.get(l.id) ?? { lane: 0, of: 1 };
    const speaker = String(l.params.speaker ?? '');
    const color = String(l.params.color ?? '');
    const dlg = l.gen === 'dialogue';
    const est = l.params.estimated === true;
    const named = dlg && speaker && !l.params.cont;
    const label = !dlg && l.params.kind === 'label';
    const rowsFit = Math.max(1, Math.floor((h - (named ? 16 : 6)) / 15));
    return (
      <div key={l.id}
        className={`sb-clip k-${dlg ? 'dialogue' : label ? 'label' : 'action'} ${isSel ? 'sel' : ''} ${cur === l.id ? 'cur' : ''} ${est ? 'est' : ''} ${l.locked ? 'locked' : ''}`}
        style={{ top: y(l.start), height: h, left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%`, ...(dlg && color ? { ['--sp' as string]: color } : {}) }}
        title={`${label ? 'label · ' : ''}${r ? `line ${r.line + 1} · ` : ''}${fmt(l.start)} – ${fmt(l.end)} (${(l.end - l.start).toFixed(1)} s)${label ? ' · double-click to change its words' : ''}${est ? ' · the script\'s estimate: drag or type a time to set it' : ''}`}
        onPointerDown={(e) => clipDown(e, l, 'body')}
        onPointerMove={(e) => { const rc = e.currentTarget.getBoundingClientRect(); hover.current = { id: l.id, t: l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start) }; }}
        onPointerLeave={() => { hover.current = null; }}
        onDoubleClick={() => { if (dlg) fitClip(l); else if (label && !l.locked) setEditing(l.id); else goTo(r, true); }}
        onContextMenu={(e) => clipMenu(e, l, r?.kind ?? 'dialogue')}>
        <i className="sb-h top" onPointerDown={(e) => clipDown(e, l, 'top')} />
        {editing === l.id ? <LabelInput value={String(l.params.text ?? '')} onCommit={(t) => retext(l, t)} onCancel={() => setEditing(null)} /> : null}
        {named ? <b className="sb-who">{speaker}{l.params.ext ? <small> ({String(l.params.ext)})</small> : null}</b> : null}
        {editing === l.id ? null : <span className="sb-text" style={{ WebkitLineClamp: rowsFit }}>{String(l.params.text ?? l.params.title ?? '')}</span>}
        {l.locked ? <L.Lock className="sb-lk" /> : null}
        <i className="sb-h bottom" onPointerDown={(e) => clipDown(e, l, 'bottom')} />
      </div>
    );
  };

  /** the Words column: each spoken line's words, timed, always there — drag a word to move it, its edges to trim it */
  const wordsView = (l: Layer) => {
    if (l.gen !== 'dialogue') return null;
    const toks = tokensOf(String(l.params.text ?? ''));
    const ts = toks.length ? wordsOfClip(l) : null;
    if (!ts || ts.length !== toks.length) return null;
    const ln = lanes.get(l.id) ?? { lane: 0, of: 1 };
    const color = String(l.params.color ?? '');
    return (
      <div key={l.id} className={`sb-clip k-words ${sel.includes(l.id) ? 'sel' : ''} ${cur === l.id ? 'cur' : ''} ${l.locked ? 'locked' : ''}`}
        style={{ top: y(l.start), height: Math.max(5, (l.end - l.start) * pps), left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%`, ...(color ? { ['--sp' as string]: color } : {}) }}
        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); setMenu(null); pick(l.id, e); goTo(rowOf.get(l.id)); }}
        onDoubleClick={() => fitClip(l)}
        onContextMenu={(e) => clipMenu(e, l, 'dialogue')}>
        <div className="sb-words">
          {ts.map(([a, b], k) => (
            <div key={k} className={`sb-w ${selWord?.id === l.id && selWord.wi === k ? 'on' : ''}`} style={{ top: a * pps - 1, height: Math.max(3, (b - a) * pps) }}
              title={`${toks[k]} · ${a.toFixed(2)}–${b.toFixed(2)} s (${((b - a) * 1000).toFixed(0)} ms): drag to move, its edges to trim, right-click for a pause`}
              onPointerDown={(e) => wordDown(e, l, k, 'move')}
              onContextMenu={(e) => clipMenu(e, l, 'dialogue', k, l.start + a)}>
              <i className="sb-wh top" onPointerDown={(e) => wordDown(e, l, k, 'start')} />
              <span>{toks[k]}</span>
              <i className="sb-wh bottom" onPointerDown={(e) => wordDown(e, l, k, 'end')} />
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="sb" tabIndex={0} onKeyDown={onKey} onPointerDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.focus(); }}>
      {tools ? createPortal(
        <>
          <button className={`sc-hb ico ${ripple ? 'on' : ''}`} onClick={() => setRipple(!ripple)} aria-label="ripple edit"
            title={ripple ? 'Ripple edit is ON: a longer or shorter line, a word pushed past its line, or a line moved onto the next one moves what follows it in its scene (and the scenes after, when it no longer fits). Click to turn it off.' : 'Ripple edit is OFF: clips stay where they are when one changes (they may overlap). Click to turn it on.'}><L.ArrowDownToLine /></button>
          <button className={`sc-hb ico ${following ? 'on' : ''}`} onClick={() => { setFollowing(!following); ls.set('mv.script.sb.follow', following ? '0' : '1'); }} aria-label="follow the text"
            title="Follow: the clips scroll with the text, to the line you are reading"><L.Crosshair /></button>
          <button className="sc-hb ico" onClick={() => { if (pvOn) handOver.on = true; store.set({ mode: 'edit' }); showComp(comp.id); }} aria-label="open in Edit" title="Open the storyboard in the Edit timeline"><L.SquareArrowOutUpRight /></button>
        </>, tools) : null}
      <div className="sb-scroll" ref={scroll} data-card-drop=""
        onDragOver={(e) => { if (isFileDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
        onDrop={(e) => {
          if (!isFileDrag(e.dataTransfer)) return;
          const files = clipboardMedia(e.dataTransfer);
          e.preventDefault();
          if (files.length) void addFiles(files, timeAtY(e.clientY), e.altKey);
        }}
        onPointerDown={(e) => {
          const tg = e.target as HTMLElement;
          const bare = tg === e.currentTarget || tg.classList.contains('sb-grid') || tg.classList.contains('sb-ruler') || tg.classList.contains('sb-tick');
          if (e.button !== 0 || !(bare || tg.classList.contains('sb-col'))) return;
          setSel([]); setMenu(null);
        }}>
        <div className="sb-heads">
          <div className="sb-head sb-ruler-h" title="time"><L.Clock /></div>
          {cols.map((col, i) => (
            <div key={col.id} className={`sb-head ${colW(col.id) < NARROW ? 'narrow' : ''}`} style={{ width: colW(col.id) }} title={col.name}>
              <span>{colW(col.id) < NARROW ? col.name[0] : col.name}</span>
              <button onClick={() => { const n = [...hidden, col.id]; setHidden(n); ls.set('mv.script.sb.hide', JSON.stringify(n)); }} title="hide this track"><L.EyeOff /></button>
              <i className="sb-rs" title="drag to resize the column (under 40 px its text turns vertical)" onPointerDown={(e) => {
                e.preventDefault();
                const x0 = e.clientX, w0 = colW(col.id);
                const mv = (ev: PointerEvent) => setWidths((w) => ({ ...w, [col.id]: Math.max(col.min, Math.min(700, w0 + ev.clientX - x0)) }));
                const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); setWidths((w) => { ls.set('mv.script.sb.w2', JSON.stringify(w)); return w; }); };
                window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
              }} />
              {i === cols.length - 1 && hidden.length ? <button className="sb-unhide" onClick={() => { setHidden([]); ls.set('mv.script.sb.hide', '[]'); }} title="show the hidden tracks"><L.Eye /> {hidden.length}</button> : null}
            </div>
          ))}
        </div>
        <div className="sb-grid" ref={gridRef} style={{ height }}
          onPointerDownCapture={(e) => {
            // Alt + press anywhere on the timeline: the ripple sweep. Drag down to open a pause there (everything after it moves down), up to take one out
            if (!e.altKey || e.button !== 0 || (e.target as HTMLElement).closest('input')) return;
            e.preventDefault(); e.stopPropagation();
            setMenu(null);
            const t0 = timeAtY(e.clientY);
            setSweep({ t0, d: 0 });
            begin({ k: 'sweep', t0, y0: e.clientY, base: comp, lo: sweepLimit(comp, t0) });
          }}
          onContextMenu={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('sb-col')) e.preventDefault(); }}>
          <div className="sb-ruler" onPointerDown={scrub} title={pvOn ? 'the time bar: press or drag to set the time' : undefined}>
            {ticks.map((t) => <div key={t} className="sb-tick" style={{ top: y(t) }}>{sorted.some((s) => Math.abs(s.start - t) * pps < 26) ? null : <span>{clock(t)}</span>}</div>)}
            {sorted.map((s, i) => {
              const dragging = drag.current?.k === 'scene' && drag.current.node === s.script!.node;
              return (
                <div key={s.id} className={`sb-scene ${sel.includes(s.id) ? 'sel' : ''} ${i % 2 ? 'odd' : ''}`} style={{ top: y(s.start), height: Math.max(8, (s.end - s.start) * pps) }}
                  onPointerDown={(e) => { if (e.button === 0 && !pvOn) { pick(s.id, e); goTo(rowOf.get(s.id)); } }}>
                  <button className="sb-clock" title={`${String(s.params.title || s.name)} — the scene's start: click to select it`} onPointerDown={(e) => e.stopPropagation()} onClick={() => { setSel([s.id]); goTo(rowOf.get(s.id)); }}>{fmt(s.start)}</button>
                  <i className={`sb-se ${dragging ? 'on' : ''}`} title="drag to make the scene longer or shorter (Shift: scale what is inside)"
                    onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); setSel([s.id]); begin({ k: 'scene', node: s.script!.node, y0: e.clientY, base: comp, end0: s.end }); }} />
                </div>
              );
            })}
          </div>
          {sorted.map((s) => <div key={s.id} className="sb-sep" style={{ top: y(s.start), left: RULER }} />)}
          {sw ? <div className="sb-sweep" style={{ top: y(sw.t0) }}><b>{sw.d > 0 ? '+' : sw.d < 0 ? '−' : ''}{Math.abs(sw.d).toFixed(1)} s</b></div> : null}
          {pvOn ? <Playhead y={y} scroll={scroll} timeAtY={timeAtY} /> : null}
          {snapLine !== null ? <div className="sb-snap" style={{ top: y(snapLine) }} /> : null}
          {cols.map((col) => (
            <div key={col.id} className={`sb-col t-${col.id.replace('sb_', '')} ${colW(col.id) < NARROW ? 'narrow' : ''}`} style={{ width: colW(col.id) }}
              {...(col.id === SB_TRACK.pictures ? { onClick: pictureAt, title: 'click on an empty spot: generate a picture there' } : {})}
              {...(col.id === SB_TRACK.action ? { onPointerDown: labelDown, onDoubleClick: labelAt, title: 'double-click, or drag from a time to a time: a label, a line of text over the picture (a cue like "hallway scene" or "he stands up"; it is a centered line in the script)' } : {})}>
              {col.id === SB_TRACK.scene
                ? sorted.map((s) => (
                  <div key={s.id} className={`sb-clip k-scene ${sel.includes(s.id) ? 'sel' : ''} ${s.params.estimated === true ? 'est' : ''}`} style={{ top: y(s.start), height: Math.max(6, (s.end - s.start) * pps) }}
                    onPointerDown={(e) => { if (e.button === 0) { pick(s.id, e); goTo(rowOf.get(s.id)); } }}>
                    <span className="sb-text" title={String(s.params.title || s.name)}>{String(s.params.title || s.name)}</span>
                  </div>
                ))
                : col.id === WORDS ? (byTrack.get(SB_TRACK.dialogue) ?? []).map(wordsView)
                : (byTrack.get(col.id) ?? []).map(clipView)}
              {col.id === SB_TRACK.action && ghost ? (
                <div className="sb-clip k-label ghost" style={{ top: y(ghost.a), height: Math.max(18, (ghost.b - ghost.a) * pps), left: 0, width: '100%' }}>
                  {ghost.typing ? <LabelInput value="" onCommit={(t) => makeLabel(t, ghost.a, ghost.b)} onCancel={() => setGhost(null)} /> : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
      {menu ? (
        <div className="sb-menu-back" onPointerDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div className="sb-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 220) }} onPointerDown={(e) => e.stopPropagation()}>
            {menu.kind === 'add' ? (
              <button onClick={() => { const t = menu.t; setMenu(null); generateAt(t); }}><L.Sparkles /> Generate <small>a picture at {fmt(menu.t)}</small></button>
            ) : null}
            {menu.kind === 'picture' ? (
              <>
                {comp.layers.find((l) => l.id === menu.id)?.anchor && comp.layers.some((l) => l.id === comp.layers.find((x) => x.id === menu.id)?.anchor)
                  ? <button onClick={() => { setAnchor(sel.length ? sel : [menu.id], false); setMenu(null); }}><L.Unlink2 /> Make it free <small>stays at its time</small></button>
                  : <button onClick={() => { setAnchor(sel.length ? sel : [menu.id], true); setMenu(null); }}><L.Link2 /> Follow the line it covers</button>}
                {comp.layers.find((l) => l.id === menu.id)?.anchor ? <button onClick={() => { const a = comp.layers.find((l) => l.id === menu.id)?.anchor; goTo(a ? rowOf.get(a) : undefined, true); setMenu(null); }}><L.TextCursor /> Go to the line</button> : null}
                {comp.layers.find((l) => l.id === menu.id)?.card ? <button onClick={() => { const l = comp.layers.find((x) => x.id === menu.id); if (l) showCard(l); setMenu(null); }}><L.StickyNote /> Show the card</button> : null}
                <button onClick={() => { toggleLock(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Lock /> Lock / unlock <small>L</small></button>
                <div className="sb-sepl" />
                <button className="danger" onClick={() => { delPictures(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Trash2 /> Delete <small>⌫</small></button>
              </>
            ) : null}
            {menu.kind !== 'picture' && menu.kind !== 'add' ? (
              <>
            {menu.wi !== undefined ? (
              <>
                <button onClick={() => { word(menu.id, menu.wi!, { k: 'pause', by: 0.2 }); setMenu(null); }}><L.PauseCircle /> Pause before this word <small>+0.2 s</small></button>
                <button onClick={() => { word(menu.id, menu.wi!, { k: 'pause', by: -0.2 }); setMenu(null); }}><L.StepBack /> Shorten the pause before it <small>−0.2 s</small></button>
                <div className="sb-sepl" />
              </>
            ) : null}
            {comp.layers.find((l) => l.id === menu.id)?.gen === 'dialogue' ? <button onClick={() => { word(menu.id, 0, { k: 'even' }); setMenu(null); }}><L.AlignJustify /> Spread the words again</button> : null}
            <button onClick={() => { split(menu.id, menu.t); setMenu(null); }}><L.Scissors /> Split here <small>{fmt(menu.t)} · S</small></button>
            <button onClick={() => { const l = comp.layers.find((x) => x.id === menu.id); if (l?.gen === 'dialogue') fitClip(l); setMenu(null); }}><L.ScanSearch /> Zoom in on its words</button>
            <button onClick={() => { goTo(rowOf.get(menu.id), true); setMenu(null); }}><L.TextCursor /> Go to the line</button>
            <button onClick={() => { toggleLock(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Lock /> Lock / unlock <small>L</small></button>
            <div className="sb-sepl" />
            <button className="danger" onClick={() => { del(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Trash2 /> Delete (and its words) <small>⌫</small></button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};

/** the storyboard's own comp for the stage (made on first use) */
export const storyboardComp = () => sb.storyboard();
