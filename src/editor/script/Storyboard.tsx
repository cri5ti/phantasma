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
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clock } from '../../core/storyboard';
import { boardCards, cardImages } from '../../core/plan';
import { rowAtLine, rowsOf, timeAtLine, SB_TRACK, type Row } from '../../core/storyboardComp';
import { addLabel, deleteItems, holdPictures, moveItems, parseTime, resetTimes, scaleItems, setSceneEnd, splitItem, settleFixed, sweep, sweepLimit, textEdits, trimItem, wordOp, wordsOfClip, type ResetPart, type TextAction, type WordOp } from '../../core/storyboardOps';
import {
  addCompPictures, addPicTrack, addPictures, addScenePictures, canTrimPic, clipsOnTrack, deletePicTrack, deletePictures, fitIntoScenes, isCropped, isLabel, isPicture, isScriptTrackId, movePictures, movePicTrack,
  picTracks, picturesToNewTrack, renamePicTrack, resetSceneRanges, scalePictures, sceneOfPic, setPicturesTrack, trimPicture, type NewPicture,
} from '../../core/storyboardPics';
import { layerColor } from '../clipColor';
import { tokensOf } from '../../core/storyboardWords';
import { isScenePic, parseClip, sceneRange, type Scene3DClip } from '../../core/scene3dPic';
import { assetsVersion, onAssets } from '../../gen/assets';
import { sceneThumb } from '../../gen/scene3d';
import { openPicture } from '../scene3d/state';
import { InsertDialog, type Insertion } from './InsertDialog';
import type { Comp, Layer, MediaItem } from '../../core/types';
import { openGenerate } from '../plan/gen/popup';
import { addToFootage } from '../plan/gen/verdict';
import { pl } from '../plan/state';
import { clipboardMedia, importMediaFiles, isFileDrag } from '../pasteMedia';
import { cachedRuns, cacheVersion, getPlayer, subscribeCache } from '../previewCache';
import { fmtTime, store, useStore, useTime } from '../store';
import { ViewMenu } from '../ViewMenu';
import { mediaById, showComp } from '../tracks';
import { from3d } from './from3d';
import * as doc from './doc';
import { ensureBoard } from './notes';
import * as sb from './sbSync';
import { wheelZoom } from '../wheelZoom';

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const PPS_MIN = 6, PPS_MAX = 160;
const SNAP_PX = 8;
/** the columns after the time column: the script's (Scenes, Action, Dialogue, Words), then a column per picture track (the top one first,
 *  as Edit lists its tracks). A text column narrower than NARROW pixels writes its text vertically; a picture track narrower than
 *  PIC_NARROW shows each clip as an icon on its colour.
 *  `words` is not a track: it draws the words of the Dialogue column's lines, each timed */
const WORDS = 'sb_words';
const NARROW = 40;
const PIC_NARROW = 48;
type Col = { id: string; name: string; w: number; min: number; pic?: boolean };
const SCRIPT_COLS: Col[] = [
  { id: SB_TRACK.scene, name: 'Scenes', w: 30, min: 14 },
  { id: SB_TRACK.action, name: 'Action', w: 130, min: 14 },
  { id: SB_TRACK.dialogue, name: 'Dialogue', w: 220, min: 14 },
  { id: WORDS, name: 'Words', w: 150, min: 14 },
];
const PIC_W = 120;
/** where the pointer is over the picture tracks while a picture is dragged: a track, or the edge between two (a new track there) */
type Zone = { kind: 'track'; id: string } | { kind: 'gap'; at: number; x: number };
/** a picture clip's icon (a narrow track, the hover card) */
const PicIcon: React.FC<{ l: Layer; className?: string }> = ({ l, className }) => {
  const P = l.kind === 'gen' && l.gen === 'scene3d' ? L.Box : l.kind === 'comp' ? L.Layers : l.kind === 'video' ? L.Film : l.kind === 'image' ? L.Image : l.kind === 'audio' ? L.Music : l.kind === 'gen' ? L.Sparkles : L.Square;
  return <P className={className} />;
};
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
const TOP = 10; // seconds start a little below the column heads
const RULER = 48; // the time column

type Drag =
  | { k: 'move'; ids: string[]; y0: number; x0: number; base: Comp; primary: string }
  | { k: 'trim'; id: string; edge: 'start' | 'end'; y0: number; base: Comp }
  | { k: 'scene'; node: string; y0: number; base: Comp; end0: number }
  | { k: 'word'; id: string; wi: number; mode: 'move' | 'start' | 'end'; y0: number; base: Comp }
  | { k: 'sweep'; t0: number; y0: number; base: Comp; lo: number }
  /** the whole selection scaled proportionally by dragging its top or bottom: about the other end */
  | { k: 'group'; ids: string[]; edge: 'start' | 'end'; y0: number; base: Comp; a: number; b: number; pics: boolean };

interface Menu { x: number; y: number; t: number; id: string; kind: Row['kind'] | 'picture' | 'add' | 'cols' | 'track'; wi?: number; track?: string }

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

/** a text's words (a label: the script's centered line), typed where it is: Enter applies (nothing typed: no text), Esc leaves it as it was */
const LabelInput: React.FC<{ value: string; onCommit: (t: string) => void; onCancel: () => void }> = ({ value, onCommit, onCancel }) => {
  const el = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; if (v === null || v.trim() === value) onCancel(); else onCommit(v.trim()); };
  return (
    <input ref={el} className="sb-lin" defaultValue={value} placeholder="a text: SIX DAYS LATER, he stands up…" spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); } else if (e.key === 'Escape') { e.preventDefault(); finish(null); } }}
      onBlur={(e) => finish(e.currentTarget.value)} />
  );
};

/** set when the stage hands the storyboard over to Edit on purpose: the preview then leaves it open there */
export const handOver = { on: false };

/** the preview plays the open composition: while `on`, the storyboard is the open one (and what was open comes back after) */
export function useStoryboardOpen(on: boolean, sbId: string | undefined) {
  useEffect(() => {
    if (!on || !sbId) return;
    handOver.on = false;
    const before = store.state.comp;
    if (before !== sbId) showComp(sbId);
    return () => {
      if (handOver.on) { handOver.on = false; return; }
      if (store.state.comp === sbId && before !== sbId) showComp(before);
    };
  }, [on, sbId]);
}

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
  // the time over the corner: smaller as the picture gets smaller, not there under 200 px
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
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
      {boxW >= 200 ? <div className="sb-pv-ts" style={{ fontSize: Math.round(Math.max(10, Math.min(32, boxW / 32))) }}>{fmtTime(t)} <small>/ {fmtTime(dur)}</small></div> : null}
      {buffering ? <div className="sb-pv-b">Caching ahead {Math.min(buffering.done, buffering.total)}/{buffering.total}</div> : null}
      {problem ? <div className="sb-pv-p" title={problem}><L.TriangleAlert /> {problem.split('\n')[0]}</div> : null}
      {tools ? createPortal(
        <>
          <button className="sc-hb ico" onClick={() => store.seek(0)} title="to the start (Home)" aria-label="to the start"><L.SkipBack /></button>
          <button className="sc-hb ico" onClick={() => getPlayer().toggle()} title="play / pause (Space)" aria-label="play / pause">{playing ? <L.Pause /> : <L.Play />}</button>
          <span className="sc-tc" title="the playhead / the storyboard's length">{fmtTime(t)} <small>/ {fmtTime(dur)}</small></span>
          <button className="sc-hb ico" onClick={() => getPlayer().requestFullscreen()} title="full screen (double-click the picture; Esc to exit)" aria-label="full screen"><L.Maximize /></button>
          <ViewMenu className="sc-hb ico" />
        </>, tools) : null}
    </div>
  );
};

/** the frames of the storyboard cached for the preview, green as on Edit's ruler: along the time column's right edge, for the
 *  part in view (its own component: it redraws as the cache fills and as the timeline scrolls) */
const CacheStrip: React.FC<{ compId: string; y: (t: number) => number; t0: number; pps: number; scroll: React.RefObject<HTMLDivElement | null> }> = ({ compId, y, t0, pps, scroll }) => {
  useSyncExternalStore(subscribeCache, cacheVersion);
  // (the cache's keys are the open composition's: nothing to show while another one is open)
  const open = useStore((s) => s.comp === compId);
  const fps = useStore((s) => s.project.fps);
  const [, redraw] = useState(0);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => redraw((n) => n + 1)); };
    el.addEventListener('scroll', on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', on); ro.disconnect(); cancelAnimationFrame(raf); };
  }, [scroll]);
  const el = scroll.current;
  if (!open || !el) return null;
  // the seconds in view, and a screen's worth either side
  const a = t0 + (el.scrollTop - el.clientHeight - TOP) / pps, b = t0 + (el.scrollTop + 2 * el.clientHeight) / pps;
  return <>{cachedRuns(Math.max(0, Math.floor(a * fps)), Math.ceil(b * fps)).map(([f0, f1]) => (
    <i key={f0} className="sb-cache" style={{ top: y(f0 / fps), height: Math.max(1, ((f1 + 1 - f0) / fps) * pps) }} />
  ))}</>;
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

/** memoised: the stage renders at every key typed, and the clips are far too many to draw again each time (its props must stay the same) */
export const Storyboard = React.memo<{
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
  /** one chapter at a time: the nodes of the chapter in view — only their scenes are drawn, the time axis starts at the first (null: all) */
  scope?: { title: string; ids: string[] } | null;
  /** no text is on screen (the Storyboard stage): `view` only holds the script's text for edits, so nothing follows its scroll or caret */
  headless?: boolean;
}>(({ comp, view, push, follow, replaced, pvOn, tools, say, scope = null, headless = false }) => {
  const [pps, setPpsState] = useState(() => Math.max(PPS_MIN, Math.min(PPS_MAX, Number(ls.get('mv.script.sb.pps')) || 26)));
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  /** where the time axis starts (the chapter in view's first second) */
  const t0Ref = useRef(0);
  const setPps = (v: number) => { const n = Math.max(PPS_MIN, Math.min(PPS_MAX, v)); ppsRef.current = n; setPpsState(n); ls.set('mv.script.sb.pps', String(n)); };
  const [widths, setWidths] = useState<Record<string, number>>(() => { try { return JSON.parse(ls.get('mv.script.sb.w2') ?? '{}'); } catch { return {}; } });
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(ls.get('mv.script.sb.hide') ?? '[]'); } catch { return []; } });
  const [selWord, setSelWord] = useState<{ id: string; wi: number } | null>(null);
  /** the rectangle being dragged over a column to select the clips in it (screen coordinates) */
  const [marq, setMarq] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  /** a marquee was just dragged: the click that follows it is not a click on the empty column */
  const marqMoved = useRef(false);
  const [followPref, setFollowing] = useState(() => ls.get('mv.script.sb.follow') !== '0');
  const following = followPref && !headless;
  const [sel, setSel] = useState<string[]>([]);
  const [draft, setDraftState] = useState<Comp | null>(null);
  const draftRef = useRef<Comp | null>(null);
  const setDraft = (d: Comp | null) => { draftRef.current = d; setDraftState(d); };
  const [menu, setMenu] = useState<Menu | null>(null);
  /** the Insert menu's dialog: a 3D scene or a composition to pick, for time `t` (on `track`) */
  const [dlg, setDlg] = useState<{ kind: 'scene3d' | 'comp'; t: number; track?: string } | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  /** a text (a label) being made on a picture track: its time range, the words typed once the range is set; or one being edited */
  const [ghost, setGhost] = useState<{ a: number; b: number; typing: boolean; track: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** the time a drag has snapped to (a thin guide line across the tracks) */
  const [snapLine, setSnapLine] = useState<number | null>(null);
  /** a picture dragged onto the edge between two picture tracks: where the new track would go (a line there) */
  const [gap, setGapState] = useState<{ x: number; at: number; top: number; h: number } | null>(null);
  const gapRef = useRef<typeof gap>(null);
  const setGap = (g: typeof gap) => { gapRef.current = g; setGapState(g); };
  const hit = useRef<number | null>(null);
  /** the hover card of a picture: which, and where on screen (next to the clip) */
  const [tip, setTipState] = useState<{ id: string; x: number; y: number; left: boolean } | null>(null);
  const tipTimer = useRef(0);
  const setTip = (t: typeof tip) => { clearTimeout(tipTimer.current); setTipState(t); };
  /** a picture track's head being dragged sideways (its new place in the drawing order), or its name being typed */
  const [headDrag, setHeadDrag] = useState<{ id: string; over: string | null } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** a Shift-drag ripple sweep in progress: where it started and how far (seconds, + opens a pause) */
  const [sw, setSweep] = useState<{ t0: number; d: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const hover = useRef<{ t: number; id: string } | null>(null);
  /** the small + at the right edge of a picture track (quick insert): moved by hand on pointer moves, not through state */
  const plus = useRef<Record<string, HTMLButtonElement | null>>({});
  const ripple = comp.storyboard?.ripple !== false;
  const c = draft ?? comp;
  const colW = (id: string) => widths[id] ?? SCRIPT_COLS.find((x) => x.id === id)?.w ?? PIC_W;
  const saveHidden = (n: string[]) => { setHidden(n); ls.set('mv.script.sb.hide', JSON.stringify(n)); };
  /** the Words column on / off: hiding it gives its width to Dialogue, showing it takes it back (its own width is kept meanwhile) */
  const setWords = (on: boolean) => {
    const w = colW(WORDS), d = colW(SB_TRACK.dialogue);
    const nw = { ...widths, [WORDS]: w, [SB_TRACK.dialogue]: on ? Math.max(SCRIPT_COLS.find((x) => x.id === SB_TRACK.dialogue)!.min, d - w) : Math.min(700, d + w) };
    setWidths(nw); ls.set('mv.script.sb.w2', JSON.stringify(nw));
    saveHidden(on ? hidden.filter((h) => h !== WORDS) : [...hidden.filter((h) => h !== WORDS), WORDS]);
  };
  /** every column there is (the picture tracks top first), and those shown */
  const allCols: Col[] = useMemo(() => [
    ...SCRIPT_COLS.filter((x) => c.tracks.some((t) => t.id === (x.id === WORDS ? SB_TRACK.dialogue : x.id))),
    ...[...picTracks(c)].reverse().map((t) => ({ id: t.id, name: t.name, w: PIC_W, min: 14, pic: true })),
  ], [c.tracks]);
  const cols = allCols.filter((x) => !hidden.includes(x.id));
  // the columns fill the panel: their stored widths are proportions, scaled to the room there is (and kept so as the panel is resized)
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const rawSum = cols.reduce((a, x) => a + colW(x.id), 0);
  const fit = boxW > 0 && rawSum > 0 ? Math.max(0.35, Math.min(3, (boxW - RULER) / rawSum)) : 1;
  /** what a column is drawn at */
  const shownW = (id: string) => Math.max(8, Math.floor(colW(id) * fit));
  const media = useStore((s) => s.media);
  useSyncExternalStore(onAssets, assetsVersion); // (a 3D picture's thumbnail appears once its scene has loaded)

  // ---- what the text holds: the lines and the clips that follow them
  useEffect(() => sb.onSync(() => setRev((r) => r + 1)), []);
  const rows = useMemo(() => rowsOf(comp, doc.toData().nodes), [comp, rev, replaced]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.layer, r])), [rows]);

  // ---- the chapter in view: where it starts and ends (its first and last scene, as the comp has them now)
  const scopeKey = scope ? scope.ids.join('|') : '';
  const scopeSet = useMemo(() => (scope ? new Set(scope.ids) : null), [scopeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const t0 = useMemo(() => {
    if (!scopeSet) return 0;
    let a = Infinity;
    for (const l of comp.layers) if (l.track === SB_TRACK.scene && l.script && scopeSet.has(l.script.node)) a = Math.min(a, l.start);
    return Number.isFinite(a) ? a : 0;
  }, [comp, scopeSet]);
  const t1 = useMemo(() => {
    if (!scopeSet) return c.duration;
    let b = -Infinity;
    for (const l of c.layers) if (l.track === SB_TRACK.scene && l.script && scopeSet.has(l.script.node)) b = Math.max(b, l.end);
    return Number.isFinite(b) ? b : c.duration;
  }, [c, scopeSet]);
  /** a clip of the chapter in view: the script's by its node, a picture by the time it covers */
  const inScope = useCallback((l: Layer) => {
    if (!scopeSet) return true;
    if (isPicture(l)) return l.start < t1 - 1e-6 && l.end > t0 + 1e-6;
    return !!l.script && scopeSet.has(l.script.node);
  }, [scopeSet, t0, t1]);

  const byTrack = useMemo(() => {
    const m = new Map<string, Layer[]>();
    for (const l of c.layers) {
      if (!inScope(l)) continue;
      const k = isPicture(l) || (l.script && l.track) ? l.track ?? null : null; // a column per track
      if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(l);
    }
    return m;
  }, [c, inScope]);
  const scenes = byTrack.get(SB_TRACK.scene) ?? [];
  const sorted = useMemo(() => [...scenes].sort((a, b) => a.start - b.start), [scenes]);
  const height = (t1 - t0 + 4) * pps + TOP;
  const y = (t: number) => TOP + (t - t0) * pps;
  t0Ref.current = t0;

  // ---- commit what a drag or a command made
  const commit = useCallback((next: Comp, label: string) => {
    if (next === comp) return;
    sb.commitSb(next, `Storyboard · ${label}`);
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
    if (!v || !sc || headless) return;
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
    const want = TOP + (t - t0Ref.current) * ppsRef.current - sc.clientHeight / 3;
    chase(sc, Math.max(0, want));
  }, [view, headless]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (following) followText(); }, [following]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { follow.current = followText; return () => { if (follow.current === followText) follow.current = undefined; }; }, [follow, followText]);
  useEffect(() => {
    const v = view.current;
    if (!v || headless) return;
    // the clips follow the text only when the text is scrolled (or edited: the stage calls follow): zooming or editing the clips leaves the view where it is
    const f = () => followText();
    v.scrollDOM.addEventListener('scroll', f, { passive: true });
    return () => v.scrollDOM.removeEventListener('scroll', f);
  }, [view, followText, headless]);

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
  type Pt = { clientX: number; clientY: number; altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };
  /** the picture tracks shown, top first (the columns' order) */
  const picOrder = cols.filter((x) => x.pic).map((x) => x.id);
  /** where `x` is over the picture tracks: on one, or on the edge before / between / after them (a new track goes there) */
  const zoneAt = (x: number): Zone | null => {
    const els = [...(gridRef.current?.querySelectorAll<HTMLElement>('.sb-col[data-track]') ?? [])];
    if (!els.length) return null;
    const rs = els.map((el) => ({ id: el.dataset.track!, r: el.getBoundingClientRect() }));
    const order = picTracks(c).map((t) => t.id); // bottom → top
    const G = 6;
    for (let j = 0; j <= rs.length; j++) {
      const edge = j < rs.length ? rs[j].r.left : rs[rs.length - 1].r.right;
      const lo = j === 0 ? edge - 16 : edge - G, hi = j === rs.length ? edge + 40 : edge + G;
      if (x >= lo && x <= hi) return { kind: 'gap', at: j < rs.length ? order.indexOf(rs[j].id) + 1 : order.indexOf(rs[rs.length - 1].id), x: edge };
    }
    for (const { id, r } of rs) if (x >= r.left && x <= r.right) return { kind: 'track', id };
    return null;
  };
  /** pictures (and texts) dragged sideways onto other tracks: each moves as many columns as the one grabbed did */
  const shiftTracks = (base: Comp, ids: string[], primary: string, to: string): Comp => {
    const p0 = base.layers.find((l) => l.id === primary);
    const from = p0 ? picOrder.indexOf(p0.track ?? '') : -1, dk = picOrder.indexOf(to) - from;
    if (from < 0 || !dk) return base;
    let out = base;
    for (const id of ids) {
      const l = base.layers.find((x) => x.id === id);
      const k = l ? picOrder.indexOf(l.track ?? '') : -1;
      if (k < 0) continue;
      out = setPicturesTrack(out, [id], picOrder[Math.max(0, Math.min(picOrder.length - 1, k + dk))]);
    }
    return out;
  };
  const begin = (d: Drag) => {
    drag.current = d;
    document.body.style.cursor = 'ns-resize';
    // ⌘ / Ctrl turn snapping off. Alt: an action paragraph, a label, a word or a picture may leave what holds it (its scene, its
    // paragraph, its line: the scene or the line grows to hold it); on a spoken line it turns the ripple edit the other way round.
    // Both are read on every move and when the key is pressed or let go mid-drag.
    const mv = (e: Pt) => {
      last = e;
      const dr = drag.current;
      if (!dr) return;
      const dt = (e.clientY - dr.y0) / pps;
      if (Math.abs(e.clientY - dr.y0) < 3 && !draftRef.current && !(dr.k === 'move' && Math.abs(e.clientX - dr.x0) >= 6)) return;
      const snapOff = e.metaKey || e.ctrlKey;
      const alt = e.altKey;
      const rip = ripple !== alt;
      hit.current = null;
      if (dr.k === 'move') {
        const l = dr.base.layers.find((x) => x.id === dr.primary)!;
        const pts = snapPoints(new Set(dr.ids));
        const a = snapTo(l.start + dt, pts, snapOff), b = snapTo(l.end + dt, pts, snapOff);
        // an edge that found a point to snap to wins (the closer one if both did); none snapped: it follows the pointer
        const da = a === l.start + dt ? Infinity : Math.abs(a - (l.start + dt));
        const db = b === l.end + dt ? Infinity : Math.abs(b - (l.end + dt));
        const want = da === Infinity && db === Infinity ? dt : da <= db ? a - l.start : b - l.end;
        hit.current = snapOff || want === dt ? null : da <= db ? a : b;
        if (isPicture(l) || isLabel(l)) {
          // sideways: onto another track, or onto the edge between two for a new one (a few pixels first, so a drag in time stays on its track).
          // A text (a label) moves in time as the script's clip it is: inside its paragraph, else its scene (Alt: out of it)
          const z = Math.abs(e.clientX - dr.x0) >= 6 ? zoneAt(e.clientX) : null;
          let next = isPicture(l) ? movePictures(dr.base, dr.ids, want, alt) : moveItems(dr.base, dr.ids, want, {}, { on: rip }, alt);
          if (z?.kind === 'track') next = shiftTracks(next, dr.ids, dr.primary, z.id);
          const r = scroll.current?.getBoundingClientRect();
          setGap(z?.kind === 'gap' && r ? { x: z.x, at: z.at, top: r.top, h: r.height } : null);
          setDraft(alt && isPicture(l) ? holdPictures(next, sb.sbOpts()) : next);
        } else setDraft(moveItems(dr.base, dr.ids, want, {}, { on: rip }, alt));
      } else if (dr.k === 'sweep') {
        const d = Math.max(dt, dr.lo);
        setSweep({ t0: dr.t0, d });
        setDraft(sweep(dr.base, dr.t0, d));
      } else if (dr.k === 'group') {
        const t = snapTo((dr.edge === 'end' ? dr.b : dr.a) + dt, snapPoints(new Set(dr.ids)), snapOff);
        const anchor = dr.edge === 'end' ? dr.a : dr.b;
        const f = Math.max(0.001, dr.edge === 'end' ? (t - anchor) / (dr.b - dr.a) : (anchor - t) / (dr.b - dr.a));
        setDraft(dr.pics ? (alt ? holdPictures(scalePictures(dr.base, dr.ids, anchor, f, true), sb.sbOpts()) : scalePictures(dr.base, dr.ids, anchor, f)) : scaleItems(dr.base, dr.ids, anchor, f, {}, { on: rip }, alt));
      } else if (dr.k === 'word') {
        const l = dr.base.layers.find((x) => x.id === dr.id)!;
        const ts = wordsOfClip(l);
        const [ws, we] = ts[dr.wi] ?? [0, 0];
        // word edges snap to the edges of the words beside it (seconds from the clip's start)
        const pts = ts.flatMap(([a, b], k) => (k === dr.wi ? [] : [a, b])).map((x) => x + l.start);
        const rel = (v: number) => snapTo(l.start + v, pts, snapOff) - l.start;
        const op: WordOp = dr.mode === 'move'
          ? { k: 'move', dt: Math.abs(rel(ws + dt) - ws) < Math.abs(rel(we + dt) - we) ? rel(ws + dt) - ws : rel(we + dt) - we }
          : dr.mode === 'start' ? { k: 'start', t: rel(ws + dt) } : { k: 'end', t: rel(we + dt) };
        // a word stays inside its line, between its neighbours; Alt: the words after it go along and the line grows to hold them
        setDraft(wordOp(dr.base, dr.id, dr.wi, op, alt));
      } else if (dr.k === 'trim') {
        const l = dr.base.layers.find((x) => x.id === dr.id)!;
        const t = snapTo((dr.edge === 'end' ? l.end : l.start) + dt, snapPoints(new Set([dr.id])), snapOff);
        setDraft(isPicture(l) ? (alt ? holdPictures(trimPicture(dr.base, dr.id, dr.edge, t, true), sb.sbOpts()) : trimPicture(dr.base, dr.id, dr.edge, t)) : trimItem(dr.base, dr.id, dr.edge, t, { on: rip }, {}, alt));
      } else {
        const t = snapTo(dr.end0 + dt, snapPoints(new Set(dr.base.layers.filter((x) => x.script?.node === dr.node).map((x) => x.id))), snapOff);
        setDraft(setSceneEnd(dr.base, dr.node, t, e.shiftKey));
      }
      setSnapLine(hit.current);
    };
    let last: Pt | null = null;
    const keys = (ev: KeyboardEvent) => { if (last && (ev.key === 'Alt' || ev.key === 'Meta' || ev.key === 'Control')) mv({ clientX: last.clientX, clientY: last.clientY, altKey: ev.altKey, shiftKey: ev.shiftKey, metaKey: ev.metaKey, ctrlKey: ev.ctrlKey }); };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', keys);
      window.removeEventListener('keyup', keys);
      document.body.style.cursor = '';
      hit.current = null;
      setSnapLine(null);
      const dr = drag.current;
      drag.current = null;
      let dd = draftRef.current;
      const g = gapRef.current;
      setDraft(null);
      setSweep(null);
      setGap(null);
      // dropped on the edge between two picture tracks: a new track there for what was dragged
      if (dr?.k === 'move' && g) dd = picturesToNewTrack(dd ?? dr.base, dr.ids, g.at);
      if (dd && dr) commit(dd, dr.k === 'move' ? (g ? 'move to a new track' : 'move') : dr.k === 'trim' ? 'trim' : dr.k === 'word' ? 'word timing' : dr.k === 'sweep' ? 'ripple sweep' : dr.k === 'group' ? 'scale selection' : 'scene length');
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', keys);
    window.addEventListener('keyup', keys);
  };

  /** the clip a Shift-click selects from: the last one clicked without Shift */
  const anchor = useRef<string | null>(null);
  /** a click on a clip: it alone is selected; ⌘ / Ctrl toggles it; Shift selects the range from the last clicked one, when that one is
   *  still selected and in the same column: every clip of the column that starts between the two (else it is like a plain click) */
  const pick = (id: string, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    if (e.metaKey || e.ctrlKey) { anchor.current = id; setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])); return; }
    if (e.shiftKey) {
      const a = anchor.current ? c.layers.find((l) => l.id === anchor.current) : undefined;
      const b = c.layers.find((l) => l.id === id);
      if (a && b && a.track === b.track && sel.includes(a.id)) {
        const lo = Math.min(a.start, b.start), hi = Math.max(a.start, b.start);
        setSel(c.layers.filter((l) => l.track === b.track && inScope(l) && l.start >= lo - 1e-6 && l.start <= hi + 1e-6).map((l) => l.id));
        return;
      }
    }
    anchor.current = id;
    setSel([id]);
  };
  const clipDown = (e: React.PointerEvent, l: Layer, zone: 'body' | 'top' | 'bottom') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    if (zone === 'body' && e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // Shift + press on a clip: a click selects the range from the last clicked one (same column), a drag draws a rectangle that adds to it
      const col = (e.currentTarget as HTMLElement).closest('.sb-col') as HTMLElement | null;
      if (col) { marquee(e, col, true, () => pick(l.id, e)); return; }
    }
    // ⌘ / Ctrl + press on a selected clip: it leaves the selection (and is not dragged)
    if (zone === 'body' && (e.metaKey || e.ctrlKey) && sel.includes(l.id)) { pick(l.id, e); return; }
    if (zone === 'body') {
      // pictures and the script's clips are moved separately: a drag takes the selected ones of the kind grabbed
      const kind = (id: string) => { const x = comp.layers.find((q) => q.id === id); return !!x && isPicture(x) === isPicture(l); };
      const ids = sel.includes(l.id) && sel.length > 1 && !(e.shiftKey || e.metaKey || e.ctrlKey) ? sel.filter(kind) : [l.id];
      if (!sel.includes(l.id) || !(sel.length > 1)) pick(l.id, e);
      goTo(rowOf.get(l.id) ?? (isPicture(l) ? rowOf.get(sceneOfPic(comp, l)?.id ?? '') : undefined));
      if (!l.locked) begin({ k: 'move', ids, y0: e.clientY, x0: e.clientX, base: comp, primary: l.id });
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
    anchor.current = l.id;
    setSelWord({ id: l.id, wi });
    goTo(rowOf.get(l.id));
    if (!l.locked) begin({ k: 'word', id: l.id, wi, mode, y0: e.clientY, base: comp });
  };
  /** a word changed from the menu or the keys: it stays between its neighbours (a pause added makes the line longer, pushing what follows
   *  per the ripple edit) */
  const word = (id: string, wi: number, op: WordOp) => commit(wordOp(comp, id, wi, op, op.k === 'pause' || op.k === 'even' ? ripple : false), 'word timing');
  /** zoom the time axis so a clip fills most of the view, and bring it there */
  const fitClip = (l: Layer) => {
    const el = scroll.current;
    if (!el) return;
    const n = Math.max(PPS_MIN, Math.min(PPS_MAX, (el.clientHeight * 0.65) / Math.max(0.5, l.end - l.start)));
    setPps(n);
    requestAnimationFrame(() => { el.scrollTop = Math.max(0, TOP + (l.start - t0) * n - el.clientHeight * 0.15); });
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
  /** the script's own timings again for what is selected (scenes, paragraphs, labels, spoken lines) and what is inside it: the lengths,
   *  where things start (one after another from the start of what holds them), or both. Pictures go along with their scene. */
  const reset = (ids: string[], part: ResetPart) => {
    const live = sb.storyboard() ?? comp;
    const next = resetTimes(live, doc.toData().nodes, ids, part, { on: ripple }, sb.sbOpts());
    if (next === live) { say('Nothing to reset: the timings are the script’s already'); return; }
    commit(next, part === 'dur' ? 'reset lengths' : part === 'start' ? 'reset times in' : 'reset timings');
  };
  /** 3D pictures shown with their whole range again (as copied from the 3D stage): the scene grows if it has to */
  const resetRange = (ids: string[]) => {
    const next = holdPictures(resetSceneRanges(comp, ids), sb.sbOpts());
    if (next !== comp) commit(next, 'reset 3D range');
  };
  /** picture tracks: a new one at `at` among them (0 = the bottom), deleted (asking first when clips are on it), renamed, reordered */
  const newTrack = (at: number) => { const r = addPicTrack(comp, at); commit(r.comp, 'new track'); };
  const dropTrack = (id: string) => {
    const t = comp.tracks.find((x) => x.id === id);
    const on = clipsOnTrack(comp, id);
    const n = on.length, texts = on.filter(isLabel);
    if (!t || picTracks(comp).length <= 1) return;
    if (n && !confirm(`Delete the track “${t.name}” and its ${n} clip${n === 1 ? '' : 's'}?${texts.length ? ` ${texts.length === 1 ? 'Its text is a line' : `${texts.length} of them are lines`} of the script: ${texts.length === 1 ? 'it goes' : 'they go'} from the script too.` : ''}`)) return;
    // its texts are the script's lines: they go from the script as a deleted label does (with no ripple: nothing else moves)
    const r = texts.length ? deleteItems(comp, texts.map((l) => l.id), { on: false }) : { comp, actions: [] };
    commit(deletePicTrack(r.comp, id), 'delete track');
    writeText(r.actions);
    setSel((s) => s.filter((x) => comp.layers.some((l) => l.id === x && l.track !== id)));
  };
  const nameTrack = (id: string, name: string) => { setRenaming(null); const next = renamePicTrack(comp, id, name); if (next !== comp) commit(next, 'rename track'); };
  /** press on a picture track's head: drag it sideways to another place in the drawing order */
  const headDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, .sb-rs')) return;
    const x0 = e.clientX;
    let over: string | null = null, moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 5) return;
      moved = true;
      document.body.style.cursor = 'grabbing';
      const heads = [...document.querySelectorAll<HTMLElement>('.sb-head[data-head]')];
      over = heads.find((h) => { const r = h.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right; })?.dataset.head ?? over;
      setHeadDrag({ id, over });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      setHeadDrag(null);
      if (!moved || !over || over === id) return;
      const to = picTracks(comp).findIndex((t) => t.id === over);
      if (to >= 0) commit(movePicTrack(comp, id, to), 'reorder tracks');
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  /** the timeline in Edit for what is in view: the scene's own when one scene is (selected, or the only one shown), else the whole storyboard */
  const editTarget = (): { id: string; what: string } => {
    const one = selScene?.script?.node ?? (sorted.length === 1 ? sorted[0].script?.node : undefined);
    const sc = one ? sb.sceneComp(one) : undefined;
    return sc ? { id: sc.id, what: `the scene “${sc.name}”` } : { id: sb.masterComp()?.id ?? comp.id, what: 'the whole storyboard' };
  };
  const showCard = (l: Layer) => {
    if (!l.card) return;
    store.set({ mode: 'plan' });
    pl.set({ board: l.card.board, sel: [l.card.id], focus: { id: l.card.id, n: Date.now() } });
  };

  // ---- pictures: pasted, dropped from the OS or from the notes board
  const gridRef = useRef<HTMLDivElement>(null);
  const timeAtY = (clientY: number) => { const r = gridRef.current?.getBoundingClientRect(); return r ? Math.max(t0, t0 + (clientY - r.top - TOP) / pps) : t0; };
  /** hold Shift over the timeline and the playhead follows the pointer: scrub through time without pressing anything */
  const overY = useRef<number | null>(null);
  /** the press on an empty place that a click may follow: where, and whether something was selected before it */
  const downAt = useRef<{ x: number; y: number; had: boolean } | null>(null);
  const scrubOver = (e: React.PointerEvent) => {
    overY.current = e.clientY;
    if (!pvOn || !e.shiftKey || e.buttons) return;
    store.seek(timeAtY(e.clientY));
  };
  const scrubRef = useRef(() => {});
  scrubRef.current = () => { if (pvOn && overY.current !== null) store.seek(timeAtY(overY.current)); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Shift' && !e.repeat && !(e.target as HTMLElement | null)?.closest('input, textarea')) scrubRef.current(); };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
  /** the time bar (the ruler column) is the one place that sets the time: press to put the playhead there, drag to scrub */
  const scrub = (e: React.PointerEvent) => {
    if (!pvOn || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    store.seek(timeAtY(e.clientY));
    const mv = (ev: PointerEvent) => store.seek(timeAtY(ev.clientY));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  /** where a picture goes: at time `t` (the playhead's, or where it was dropped), else at the line the caret is in; shown for as long
   *  as the line it starts on lasts (3 s where no line is) */
  const spotFor = (t: number | null) => {
    const live = sb.storyboard() ?? comp;
    if (t === null) {
      const v = view.current;
      const r = rowAtLine(rows, v ? v.state.doc.lineAt(v.state.selection.main.head).number - 1 : 0);
      return r ? { t: r.start, dur: r.kind === 'scene' ? 3 : Math.max(1, r.end - r.start) } : { t: 0, dur: 3 };
    }
    const on = live.layers.filter((l) => l.script && l.script.line >= 0 && l.params.kind !== 'label' && l.start <= t + 1e-6 && t < l.end - 1e-6);
    const line = on.find((l) => l.gen === 'dialogue') ?? on[0];
    return { t, dur: line ? Math.max(1, line.end - t) : 3 };
  };
  /** new pictures kept inside their scene (cut at its end), or, `free` (Alt), as long as they are with the scene made longer to hold them */
  const fitNew = (next: Comp, ids: string[], free: boolean) => holdPictures(free ? next : fitIntoScenes(next, ids), sb.sbOpts());
  const showAt = (t: number) => {
    const el = scroll.current;
    if (el) requestAnimationFrame(() => { const y0 = y(t); if (y0 < el.scrollTop || y0 > el.scrollTop + el.clientHeight - 40) el.scrollTop = Math.max(0, y0 - el.clientHeight / 3); });
  };
  /** the picture track under the pointer (a drop) */
  const trackAtX = (x: number | undefined) => { if (x === undefined) return undefined; const z = zoneAt(x); return z?.kind === 'track' ? z.id : undefined; };
  /** pictures put on `track` (else the top track free there) */
  const putPictures = (list: { media: MediaItem; name?: string; card?: { board: string; id: string } }[], at: number | null, free: boolean, track?: string) => {
    const live = sb.storyboard();
    if (!live || !list.length) return;
    const w = spotFor(at);
    let t = w.t;
    const made: NewPicture[] = list.map((p) => {
      const dur = p.media.kind === 'video' && p.media.duration > 0 ? p.media.duration : list.length === 1 ? w.dur : 2;
      const one: NewPicture = { media: p.media, start: t, dur, card: p.card, name: p.name ?? p.media.id };
      t += dur;
      return one;
    });
    const r = addPictures(live, made, track);
    const next = fitNew(r.comp, r.ids, free);
    const len = (c2: Comp, id: string) => { const l = c2.layers.find((x) => x.id === id); return l ? l.end - l.start : 0; };
    const cut = r.ids.some((id) => len(next, id) < len(r.comp, id) - 1e-3);
    commit(next, made.length === 1 ? 'add picture' : `add ${made.length} pictures`);
    setSel(r.ids);
    showAt(made[0].start);
    say(`${made.length === 1 ? `Picture added at ${fmt(made[0].start)}` : `${made.length} pictures added from ${fmt(made[0].start)}`}${cut ? ' (cut at the end of its scene: Alt-paste or Alt-drop keeps its whole length, the scene grows)' : ''}`);
  };
  /** a 3D range pasted (what the 3D stage's Copy button put on the clipboard): a picture as long as the range (cropped to its scene) */
  const addScene = async (clip: Scene3DClip, at: number | null, free: boolean, track?: string) => {
    if (!sb.storyboard()) return;
    const known = await fetch('api/blender/files').then((r) => r.json()).then((j) => (j.files as { file: string }[] ?? []).some((f) => f.file === clip.file)).catch(() => true);
    if (!known) { say(`${clip.file} is not in this project`); return; }
    const live = sb.storyboard();
    if (!live) return;
    const w = spotFor(at);
    const r = addScenePictures(live, [{ clip, start: w.t }], track);
    commit(fitNew(settleFixed(r.comp, store.state.project.comps ?? [], sb.sbOpts()), r.ids, free), 'add 3D picture');
    setSel(r.ids);
    showAt(w.t);
    say(`3D picture added at ${fmt(w.t)}, ${((clip.out - clip.in) / clip.fps).toFixed(1)} s (drag its ends to crop it, never past its range; double-click it to change the range in 3D)`);
  };
  /** a composition of the project as a picture, as long as the composition is (and following it if that changes): its scene grows to hold it */
  const addComp = (c: Comp, at: number | null, track?: string) => {
    const live = sb.storyboard();
    if (!live) return;
    const w = spotFor(at);
    const r = addCompPictures(live, [{ comp: c, start: w.t }], track);
    commit(fitNew(settleFixed(r.comp, store.state.project.comps ?? [], sb.sbOpts()), r.ids, true), 'add composition');
    setSel(r.ids);
    showAt(w.t);
    say(`${c.name} added at ${fmt(w.t)}, ${c.duration.toFixed(1)} s (its length is the composition’s: double-click it to open it in Edit)`);
  };
  /** the compositions that can go in: every one but the storyboard itself and those that show it */
  const insertable = () => (store.state.project.comps ?? []).filter((x) => x.id !== comp.id && x.kind !== 'storyboard' && !x.layers.some((l) => l.kind === 'comp' && l.comp === comp.id));
  /** the 3D stage opens on a 3D picture's scene, its range marked: what is changed there goes back into the picture */
  const open3d = (l: Layer) => {
    const r = sceneRange(l);
    if (!r) return;
    void openPicture(l.id, { file: r.file, in: r.in, out: r.out, camera: r.camera || undefined });
    from3d.mode = headless ? 'storyboard' : 'script';
    store.set({ mode: '3d' });
  };
  /** files from the clipboard or the desktop: into the media, then onto the Pictures track */
  const addFiles = async (files: File[], at: number | null, free: boolean, track?: string) => {
    const got = await importMediaFiles(files);
    if (got) putPictures(got.map((media) => ({ media })), at, free, track);
  };
  /** cards from the notes board: the picture of each is put in the footage (as a clip needs footage) and on the track, remembering its card */
  const addCards = async (board: string, ids: string[], at: number | null, free: boolean, track?: string) => {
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
    putPictures(list, at, free, track);
  };
  /** ↑ / ↓: the playhead to the start of the previous / next item of the script (a line, a paragraph, a label) and that item selected */
  const jump = (dir: 1 | -1) => {
    const t = store.time;
    const items = comp.layers.filter((l) => l.script && l.script.line >= 0 && (l.gen === 'dialogue' || l.gen === 'block') && inScope(l)).sort((a, b) => a.start - b.start);
    const eps = 0.02;
    const target = dir > 0 ? items.find((l) => l.start > t + eps) : [...items].reverse().find((l) => l.start < t - eps);
    if (!target) return;
    const here = items.filter((l) => Math.abs(l.start - target.start) < 1e-3);
    const pick = here.find((l) => l.gen === 'dialogue') ?? here[0];
    setSel([pick.id]);
    if (pvOn) store.seek(target.start);
    goTo(rowOf.get(pick.id));
    const el = scroll.current;
    if (el) {
      const yy = y(target.start);
      if (yy < el.scrollTop + 30 || yy > el.scrollTop + el.clientHeight - 60) el.scrollTop = Math.max(0, yy - el.clientHeight * 0.3);
    }
  };
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  // Space plays and pauses, ↑ / ↓ go to the previous / next item, from anywhere but a text box (the clips' own keys, when one is focused, come first)
  useEffect(() => {
    if (!pvOn) return;
    const f = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"], .cm-editor, .fe-modal')) return;
      if (e.key === ' ') { e.preventDefault(); getPlayer().toggle(); }
      else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey) { e.preventDefault(); jumpRef.current(e.key === 'ArrowDown' ? 1 : -1); }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [pvOn]);
  const live = useRef({ addFiles, addCards, addScene, timeAtY, trackAtX });
  live.current = { addFiles, addCards, addScene, timeAtY, trackAtX };

  /** the Generate popup, for a picture at time `t` (it follows the line it covers, like a pasted one) */
  const generateAt = (t: number, track?: string) => {
    if (!sb.storyboard()) return;
    openGenerate({
      board: ensureBoard(),
      title: `Generate a picture · ${fmt(t)}`,
      land: (board, id) => {
        const put = { board, ids: [id], t, track, handled: false };
        window.dispatchEvent(new CustomEvent('mv-card-put', { detail: put }));
        if (!put.handled) pl.toast('The picture is ready, on the script’s notes board (the storyboard is not open)');
      },
    });
  };
  /** a click on the empty part of a picture track: a small menu there (not after a ⌘ / Ctrl-drag: that drew a text's time) */
  const pictureAt = (e: React.MouseEvent, track: string) => {
    if (e.target !== e.currentTarget || e.button !== 0 || marqMoved.current || drewText.current) return;
    setSel([]);
    setMenu({ x: e.clientX, y: e.clientY, t: timeAtY(e.clientY), id: '', kind: 'add', track });
  };

  // ---- texts (labels): a plain line of text over the picture, from a time to a time, on a picture track
  /** the text's line goes into the script (a centered line, `> words <`), its clip onto `track` */
  const makeLabel = (text: string, a: number, b: number, track: string) => {
    setGhost(null);
    push();
    const r = addLabel(sb.storyboard() ?? comp, doc.toData().nodes, text, a, b, sb.sbOpts(), track);
    if (!r) { say('A text needs some words'); return; }
    commit(r.comp, 'add text');
    writeText(r.actions);
  };
  /** a new text on `track` from time `t`, typed where it will lie */
  const textAt = (t: number, track: string) => { setSel([]); setMenu(null); setGhost({ a: t, b: t + sb.scriptTiming().minAction, typing: true, track }); };
  /** a label's words changed in the timeline: the script's line follows; no words: the label goes */
  const retext = (l: Layer, text: string) => {
    setEditing(null);
    if (!l.script) return;
    if (!text.trim()) { del([l.id]); return; }
    writeText([{ do: 'retext', node: l.script.node, index: l.script.line, text }]);
  };
  /** press on a handle of the group's frame: scale the whole selection about the other end */
  const groupDown = (e: React.PointerEvent, edge: 'start' | 'end') => {
    if (e.button !== 0 || !grp || grp.locked) return;
    e.stopPropagation(); e.preventDefault();
    setMenu(null);
    begin({ k: 'group', ids: grp.ids, edge, y0: e.clientY, base: comp, a: grp.a, b: grp.b, pics: grp.pics });
  };
  /** drag a rectangle over a column to select the clips it touches (in this column only). `add`: keep what is selected (Shift).
   *  `click` is what a press that did not move means (a Shift-press on a clip toggles it). */
  const marquee = (e: React.PointerEvent, colEl: HTMLElement, add: boolean, click?: () => void) => {
    const cr = colEl.getBoundingClientRect();
    const x0 = Math.max(cr.left, Math.min(cr.right, e.clientX)), y0 = e.clientY;
    const base = add ? sel : [];
    marqMoved.current = false;
    let moved = false;
    const rectOf = (ev: PointerEvent) => {
      const x1 = Math.max(cr.left, Math.min(cr.right, ev.clientX));
      return { x: Math.min(x0, x1), y: Math.min(y0, ev.clientY), w: Math.abs(x1 - x0), h: Math.abs(ev.clientY - y0) };
    };
    const touched = (r: { x: number; y: number; w: number; h: number }) => {
      const out: string[] = [];
      colEl.querySelectorAll<HTMLElement>('.sb-clip[data-id]').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.right >= r.x && b.left <= r.x + r.w && b.bottom >= r.y && b.top <= r.y + r.h && el.dataset.id) out.push(el.dataset.id);
      });
      return out;
    };
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - y0) < 4) return;
      moved = true;
      const r = rectOf(ev);
      setMarq(r);
      setSel([...new Set([...base, ...touched(r)])]);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      setMarq(null);
      marqMoved.current = moved;
      if (moved) setTimeout(() => { marqMoved.current = false; }, 0); else click?.();
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  /** press on the empty part of a column: a rectangle (⌘ / Ctrl on a picture track: drag out the time of a new text instead) */
  const colDown = (e: React.PointerEvent, colId: string, pic: boolean) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    drewText.current = false;
    if (pic && (e.metaKey || e.ctrlKey)) { labelDown(e, colId); return; }
    marquee(e, e.currentTarget as HTMLElement, false);
  };
  /** a ⌘ / Ctrl-drag was just made on a picture track: the click that follows it opens no menu */
  const drewText = useRef(false);
  const labelDown = (e: React.PointerEvent, track: string) => {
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
      setGhost({ ...range(ev.clientY, ev.altKey), typing: false, track });
      setSnapLine(hit.current);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      if (!moved) return;
      drewText.current = true;
      setTimeout(() => { drewText.current = false; }, 0);
      const r = range(ev.clientY, ev.altKey);
      setSnapLine(null);
      setGhost({ a: r.a, b: Math.max(r.b, r.a + 0.5), typing: true, track });
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const hidePlus = (colId?: string) => { for (const [k, el] of Object.entries(plus.current)) if (el && (!colId || k === colId)) { el.style.display = 'none'; delete el.dataset.t; } };
  /** the + follows the pointer down a picture track: where nothing is, or at the end of a clip (appended after it) */
  const showPlus = (e: React.PointerEvent, colId: string) => {
    const el = plus.current[colId];
    if (!el || e.target === el) return;
    if (drag.current || marq || ghost || e.buttons || e.shiftKey) { hidePlus(colId); return; }
    const t = Math.max(t0, timeAtY(e.clientY));
    const list = byTrack.get(colId) ?? [];
    let at: number | null = null;
    const here = list.filter((l) => l.start <= t + 1e-6 && t < l.end - 1e-6);
    if (!here.length) at = t;
    else {
      // within reach of the end of one: append after it (the nearest end, when several are in view together)
      const ends = here.map((l) => l.end).filter((en) => (en - t) * pps <= 22).sort((a, b) => b - a);
      at = ends.length ? ends[0] : null;
    }
    if (at === null) { hidePlus(colId); return; }
    // right-aligned in the part of the column that is on screen (the columns can be wider than the panel)
    const cr = e.currentTarget.getBoundingClientRect(), vr = scroll.current?.getBoundingClientRect();
    const right = vr ? Math.min(cr.right, vr.left + (scroll.current?.clientWidth ?? vr.width)) : cr.right;
    el.style.left = `${Math.max(0, right - cr.left - 24)}px`;
    el.style.display = 'flex';
    el.style.top = `${y(at) - 10}px`;
    el.dataset.t = String(at);
  };
  const clickPlus = (e: React.MouseEvent, colId: string) => {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    const t = Number(el.dataset.t);
    if (!Number.isFinite(t)) return;
    const r = el.getBoundingClientRect(); // (before it is hidden: a hidden button has no place)
    hidePlus(colId);
    setSel([]);
    setMenu({ x: r.left, y: r.bottom, t, id: '', kind: 'add', track: colId });
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = clipboardMedia(e.clipboardData);
      const tg = e.target as HTMLElement | null;
      if (!files.length || (store.state.mode !== 'script' && store.state.mode !== 'storyboard') || tg?.closest('input, textarea, .fe-modal')) return;
      e.preventDefault();
      void live.current.addFiles(files, store.time, false);
    };
    // a picture made from the Pictures column's Generate: put where it was asked for
    const onPut = (e: Event) => {
      const d = (e as CustomEvent<{ board: string; ids: string[]; t: number; track?: string; handled?: boolean }>).detail;
      d.handled = true;
      void live.current.addCards(d.board, d.ids, d.t, false, d.track);
    };
    const onCards = (e: Event) => {
      const d = (e as CustomEvent<{ board: string; ids: string[]; x: number; y: number; alt: boolean }>).detail;
      const r = scroll.current?.getBoundingClientRect();
      const inside = !!r && d.x >= r.left && d.x <= r.right && d.y >= r.top && d.y <= r.bottom;
      void live.current.addCards(d.board, d.ids, inside ? live.current.timeAtY(d.y) : null, d.alt, inside ? live.current.trackAtX(d.x) : undefined);
    };
    // a 3D range (JSON text): taken in the capture phase, before the script's text editor would paste it as text
    const onScene = (e: ClipboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if ((store.state.mode !== 'script' && store.state.mode !== 'storyboard') || tg?.closest('input, textarea, .fe-modal')) return;
      const clip = parseClip(e.clipboardData?.getData('text/plain') ?? '');
      if (!clip) return;
      e.preventDefault(); e.stopPropagation();
      void live.current.addScene(clip, store.time, false);
    };
    document.addEventListener('paste', onScene, true);
    document.addEventListener('paste', onPaste);
    window.addEventListener('mv-card-drop', onCards);
    window.addEventListener('mv-card-put', onPut);
    return () => { document.removeEventListener('paste', onScene, true); document.removeEventListener('paste', onPaste); window.removeEventListener('mv-card-drop', onCards); window.removeEventListener('mv-card-put', onPut); };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) store.doRedo(); else store.doUndo(); return; }
    if (mod && k === 'y') { e.preventDefault(); store.doRedo(); return; }
    if (mod && k === 'a') { e.preventDefault(); setSel(c.layers.filter((l) => l.gen === 'dialogue' && l.script && l.script.line >= 0 && inScope(l)).map((l) => l.id)); return; }
    if (k === 'escape') { setSel([]); setMenu(null); return; }
    if (pvOn && k === ' ' && !mod) { e.preventDefault(); getPlayer().toggle(); return; }
    if (pvOn && k === 'home') { e.preventDefault(); store.seek(0); return; }
    if ((k === 'delete' || k === 'backspace') && items.length) { e.preventDefault(); del(items.map((l) => l.id)); return; }
    if ((k === 'delete' || k === 'backspace') && pics.length) { e.preventDefault(); delPictures(pics.map((l) => l.id)); return; }
    if (k === 's' && !mod && hover.current) { e.preventDefault(); split(hover.current.id, hover.current.t); return; }
    if (k === 'l' && !mod && sel.length) { e.preventDefault(); toggleLock(sel); return; }
    if ((k === 'arrowup' || k === 'arrowdown') && selWord && sel.includes(selWord.id)) { e.preventDefault(); word(selWord.id, selWord.wi, { k: 'move', dt: (k === 'arrowup' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.02) }); return; }
    if ((k === 'arrowup' || k === 'arrowdown') && e.altKey && (items.length || pics.length)) { e.preventDefault(); nudge((k === 'arrowup' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)); return; }
    if ((k === 'arrowup' || k === 'arrowdown') && !mod && !e.altKey && !e.shiftKey) { e.preventDefault(); jump(k === 'arrowup' ? -1 : 1); return; }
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
      const n = Math.max(PPS_MIN, Math.min(PPS_MAX, cur * wheelZoom(e.deltaY, 0.01)));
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
  for (let t = Math.ceil(t0 / step - 1e-9) * step; t <= t1 + 3; t += step) ticks.push(t);

  const selOne = items.length === 1 && !pics.length ? items[0] : undefined;
  const selPic = pics.length === 1 && !items.length ? pics[0] : undefined;
  const selScene = selLayers.length === 1 && selLayers[0].script?.line === -1 ? selLayers[0] : undefined;
  const total = c.duration;
  const chapterLen = t1 - t0;
  /** the selection as one group: clips of one column (two or more), drawn with a frame whose ends scale them all */
  const grp = useMemo(() => {
    const ls = sel.map((id) => c.layers.find((l) => l.id === id)).filter((l): l is Layer => !!l && (isPicture(l) || (!!l.script && l.script.line >= 0)));
    if (ls.length < 2) return null;
    const pics = ls.every(isPicture);
    if (!pics && (ls.some(isPicture) || !ls.every((l) => l.track === ls[0].track))) return null;
    return { col: ls[0].track ?? '', ids: ls.map((l) => l.id), a: Math.min(...ls.map((l) => l.start)), b: Math.max(...ls.map((l) => l.end)), pics, locked: ls.every((l) => l.locked) };
  }, [sel, c]);

  // lanes: lines on screen together sit side by side in their column (and pictures overlapping on one track)
  const laneOf = (l: Layer) => (typeof l.params.lane === 'number' && l.track === SB_TRACK.dialogue ? l.params.lane : 0);
  const lanes = useMemo(() => {
    const m = new Map<string, { lane: number; of: number }>();
    for (const [track, ls2] of byTrack) {
      const sortedL = [...ls2].sort((a, b) => a.start - b.start);
      // the Action column has no lane of its own in the comp: what overlaps stands side by side, the lowest free lane for each
      const packed = new Map<string, number>();
      if (track === SB_TRACK.action || !isScriptTrackId(track)) {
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

  /** a picture's thumbnail (a 3D scene's: its range's first frame, once loaded) */
  const picThumb = (l: Layer): string | undefined => {
    const scn = sceneRange(l);
    if (scn) return sceneThumb(l);
    const m = media.find((x) => x.id === l.media);
    const tp = m ? m.thumb ?? (m.kind === 'image' ? m.src : undefined) : undefined;
    return tp ? enc(tp) : undefined;
  };
  /** the hover card shows after a short rest on a picture (never while dragging) */
  const tipOn = (e: React.PointerEvent, l: Layer) => {
    if (drag.current || e.buttons || menu) return;
    const r = e.currentTarget.getBoundingClientRect();
    clearTimeout(tipTimer.current);
    const left = r.right + 250 > window.innerWidth;
    tipTimer.current = window.setTimeout(() => setTipState({ id: l.id, x: left ? r.left - 8 : r.right + 8, y: Math.max(8, Math.min(window.innerHeight - 260, r.top)), left }), 280);
  };
  /** a picture: a bar with its thumbnail; on a track too narrow for one, its icon on the colour Edit gives it */
  const picView = (l: Layer, narrow: boolean) => {
    const m = media.find((x) => x.id === l.media);
    const scn = sceneRange(l);
    const isComp = l.kind === 'comp';
    const trim = canTrimPic(l);
    const tp = narrow ? undefined : picThumb(l);
    const ln = lanes.get(l.id) ?? { lane: 0, of: 1 };
    return (
      <div key={l.id} data-id={l.id} className={`sb-clip k-pic ${narrow ? 'icon' : ''} ${scn ? 'k-3d' : ''} ${isComp ? 'k-comp' : ''} ${trim ? '' : 'fixed'} ${sel.includes(l.id) ? 'sel' : ''} ${l.locked ? 'locked' : ''} ${m || scn || isComp || l.kind === 'gen' ? '' : 'missing'}`}
        style={{ top: y(l.start), height: Math.max(8, (l.end - l.start) * pps), left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%`, ...(narrow ? { ['--pc' as string]: layerColor(l) } : {}) }}
        title=""
        onPointerDown={(e) => { setTip(null); clipDown(e, l, 'body'); }}
        onPointerEnter={(e) => tipOn(e, l)}
        onPointerLeave={() => setTip(null)}
        onDoubleClick={() => { if (scn) open3d(l); else if (isComp && l.comp) { if (pvOn) handOver.on = true; store.set({ mode: 'edit' }); showComp(l.comp); } }}
        onContextMenu={(e) => {
          e.preventDefault(); e.stopPropagation();
          setTip(null);
          const rc = e.currentTarget.getBoundingClientRect();
          if (!sel.includes(l.id)) setSel([l.id]);
          setMenu({ x: e.clientX, y: e.clientY, t: l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start), id: l.id, kind: 'picture' });
        }}>
        {trim ? <i className="sb-h top" onPointerDown={(e) => { setTip(null); clipDown(e, l, 'top'); }} /> : null}
        {narrow ? <PicIcon l={l} className="sb-pic-ico" /> : tp ? <div className="sb-pic-img" style={{ backgroundImage: `url("${tp}")` }} /> : null}
        {!narrow && scn ? <L.Box className="sb-3d" /> : null}
        {!narrow && isComp ? <L.Layers className="sb-3d" /> : null}
        {narrow ? null : <span className="sb-pic-t">{l.name}</span>}
        {l.locked ? <L.Lock className="sb-lk" /> : null}
        {trim ? <i className="sb-h bottom" onPointerDown={(e) => { setTip(null); clipDown(e, l, 'bottom'); }} /> : null}
      </div>
    );
  };
  /** the hover card: the picture bigger, what it is, its times */
  const tipView = () => {
    const l = tip ? c.layers.find((x) => x.id === tip.id) : undefined;
    if (!tip || !l || draft) return null;
    const scn = sceneRange(l);
    const m = media.find((x) => x.id === l.media);
    const tp = picThumb(l);
    const sc = sceneOfPic(c, l);
    const kind = scn ? '3D scene' : l.kind === 'comp' ? 'composition' : l.kind === 'gen' ? 'generator' : l.kind;
    return createPortal(
      <div className={`sb-tip ${tip.left ? 'left' : ''}`} style={{ top: tip.y, ...(tip.left ? { right: window.innerWidth - tip.x } : { left: tip.x }) }}>
        <div className="sb-tip-img" style={tp ? { backgroundImage: `url("${tp}")` } : { background: layerColor(l) }}>{tp ? null : <PicIcon l={l} />}</div>
        <b><PicIcon l={l} className="sb-tip-k" />{l.name}</b>
        <small>{kind} · {fmt(l.start)} – {fmt(l.end)} · {(l.end - l.start).toFixed(2)} s</small>
        {scn ? <small>frames {scn.in}–{scn.out - 1} of {scn.from}–{scn.to - 1}{scn.camera ? ` · ${scn.camera}` : ''}{isCropped(l) ? ' · cropped' : ''}</small> : null}
        {sc ? <small>in {String(sc.params.title || sc.name)}</small> : null}
        {l.card ? <small>from a card of the notes</small> : null}
        {!m && !scn && l.kind !== 'comp' && l.kind !== 'gen' ? <small className="bad">its file is missing from the media</small> : null}
      </div>, document.body);
  };

  /** the menu of a clip (and of its words) */
  const clipMenu = (e: React.MouseEvent, l: Layer, kind: Menu['kind'], wi?: number, t?: number) => {
    e.preventDefault(); e.stopPropagation();
    const rc = e.currentTarget.getBoundingClientRect();
    if (!sel.includes(l.id)) setSel([l.id]);
    if (wi !== undefined) setSelWord({ id: l.id, wi });
    setMenu({ x: e.clientX, y: e.clientY, t: t ?? l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start), id: l.id, kind, wi });
  };

  /** the menu of a scene (its block in the Scenes column or the time bar) */
  const sceneMenu = (e: React.MouseEvent, s: Layer) => {
    e.preventDefault(); e.stopPropagation();
    if (!sel.includes(s.id)) setSel([s.id]);
    setMenu({ x: e.clientX, y: e.clientY, t: s.start, id: s.id, kind: 'scene' });
  };
  /** Reset ▸ Duration / Time in / All: the script's own timings for `ids` and what is inside them */
  const resetItems = (ids: string[], what: string) => (
    <div className="sb-sub">
      <button className="sb-sub-b"><L.RotateCcw /> Reset {what} <L.ChevronRight className="sb-sub-c" /></button>
      <div className={`sb-subm ${menu && menu.x > window.innerWidth - 460 ? 'left' : ''}`}>
        <button onClick={() => { reset(ids, 'dur'); setMenu(null); }}><L.MoveVertical /> Duration <small>the script’s lengths</small></button>
        <button onClick={() => { reset(ids, 'start'); setMenu(null); }}><L.ArrowDownToLine /> Time in <small>one after another</small></button>
        <button onClick={() => { reset(ids, 'all'); setMenu(null); }}><L.RotateCcw /> All</button>
      </div>
    </div>
  );
  const clipView = (l: Layer, narrow = false) => {
    if (isPicture(l)) return picView(l, narrow);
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
    // a text on a track too narrow for its words: its icon on the colour Edit gives it
    const icon = label && narrow;
    const rowsFit = Math.max(1, Math.floor((h - (named ? 16 : 6)) / 15));
    return (
      <div key={l.id} data-id={l.id}
        className={`sb-clip k-${dlg ? 'dialogue' : label ? 'label' : 'action'} ${icon ? 'icon' : ''} ${isSel ? 'sel' : ''} ${cur === l.id ? 'cur' : ''} ${est ? 'est' : ''} ${l.locked ? 'locked' : ''}`}
        style={{ top: y(l.start), height: h, left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%`, ...(dlg && color ? { ['--sp' as string]: color } : {}), ...(icon ? { ['--pc' as string]: layerColor(l) } : {}) }}
        title={`${label ? `text · “${String(l.params.text ?? '')}” · ` : ''}${r ? `line ${r.line + 1} · ` : ''}${fmt(l.start)} – ${fmt(l.end)} (${(l.end - l.start).toFixed(1)} s)${label ? ' · double-click to change its words · it stays inside the paragraph it starts in (else its scene): Alt-drag to take it out · drag sideways to another track' : dlg ? '' : ' · it stays inside its scene: Alt-drag past it (the scene grows)'}${est ? ' · the script\'s estimate: drag or type a time to set it' : ''}`}
        onPointerDown={(e) => clipDown(e, l, 'body')}
        onPointerMove={(e) => { const rc = e.currentTarget.getBoundingClientRect(); hover.current = { id: l.id, t: l.start + ((e.clientY - rc.top) / rc.height) * (l.end - l.start) }; }}
        onPointerLeave={() => { hover.current = null; }}
        onDoubleClick={() => { if (dlg) fitClip(l); else if (label) { if (!l.locked) setEditing(l.id); } else goTo(r, true); }}
        onContextMenu={(e) => clipMenu(e, l, r?.kind ?? 'dialogue')}>
        <i className="sb-h top" onPointerDown={(e) => clipDown(e, l, 'top')} />
        {editing === l.id ? <LabelInput value={String(l.params.text ?? '')} onCommit={(t) => retext(l, t)} onCancel={() => setEditing(null)} /> : null}
        {named ? <b className="sb-who">{speaker}{l.params.ext ? <small> ({String(l.params.ext)})</small> : null}</b> : null}
        {editing === l.id ? null : icon ? <L.Type className="sb-pic-ico" /> : <span className="sb-text" style={{ WebkitLineClamp: rowsFit }}>{String(l.params.text ?? l.params.title ?? '')}</span>}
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
      <div key={l.id} data-id={l.id} className={`sb-clip k-words ${sel.includes(l.id) ? 'sel' : ''} ${cur === l.id ? 'cur' : ''} ${l.locked ? 'locked' : ''}`}
        style={{ top: y(l.start), height: Math.max(5, (l.end - l.start) * pps), left: `${(ln.lane / ln.of) * 100}%`, width: `${100 / ln.of}%`, ...(color ? { ['--sp' as string]: color } : {}) }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation(); setMenu(null);
          const col = (e.currentTarget as HTMLElement).closest('.sb-col') as HTMLElement | null;
          if (e.shiftKey && col) { marquee(e, col, true, () => pick(l.id, e)); return; }
          pick(l.id, e); goTo(rowOf.get(l.id));
        }}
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
            title={ripple ? 'Ripple edit is ON: a spoken line made longer or shorter, or moved onto the next one, moves what follows it in its scene (and the scenes after, when it no longer fits). Click to turn it off. Hold Alt while dragging a line to flip it for that drag.' : 'Ripple edit is OFF: clips stay where they are when a line changes (they may overlap). Click to turn it on. Hold Alt while dragging a line to flip it for that drag.'}><L.ArrowDownToLine /></button>
          {headless ? null : (
            <button className={`sc-hb ico ${following ? 'on' : ''}`} onClick={() => { setFollowing(!followPref); ls.set('mv.script.sb.follow', followPref ? '0' : '1'); }} aria-label="follow the text"
              title="Follow: the clips scroll with the text, to the line you are reading"><L.Crosshair /></button>
          )}
          <button className="sc-hb ico" onClick={() => { const t = editTarget(); if (pvOn) handOver.on = true; store.set({ mode: 'edit' }); showComp(t.id); }} aria-label="open in Edit" title={`Open ${editTarget().what} in the Edit timeline (each scene has a timeline of its own)`}><L.SquareArrowOutUpRight /></button>
        </>, tools) : null}
      {scope && !headless ? <div className="sb-chap" title="the storyboard shows only what the text shows (change it with the scope menu in the bar)"><L.BookOpen className="sb-chap-i" /><b>{scope.title}</b><small>{fmt(t0)} – {fmt(t1)} · {clock(chapterLen)}</small></div> : null}
      <div className={`sb-scroll ${pvOn && !sel.length ? 'seek' : ''}`} ref={scroll} data-card-drop="" onPointerMove={scrubOver} onPointerLeave={() => { overY.current = null; }}
        onDragOver={(e) => { if (isFileDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
        onDrop={(e) => {
          if (!isFileDrag(e.dataTransfer)) return;
          const files = clipboardMedia(e.dataTransfer);
          e.preventDefault();
          if (files.length) void addFiles(files, timeAtY(e.clientY), e.altKey, trackAtX(e.clientX));
        }}
        onPointerDown={(e) => {
          const tg = e.target as HTMLElement;
          const bare = tg === e.currentTarget || tg.classList.contains('sb-grid') || tg.classList.contains('sb-ruler') || tg.classList.contains('sb-tick');
          if (e.button !== 0 || !(bare || tg.classList.contains('sb-col'))) { downAt.current = null; return; }
          downAt.current = { x: e.clientX, y: e.clientY, had: sel.length > 0 };
          setSel([]); setMenu(null);
        }}
        onClick={(e) => {
          // a click (not the press) on an empty place puts the playhead there — unless something was selected: that first click only deselects
          const d = downAt.current;
          downAt.current = null;
          if (!d || d.had || !pvOn || e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || marqMoved.current) return;
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
          const tg = e.target as HTMLElement;
          if (!(tg === e.currentTarget || tg.classList.contains('sb-grid') || tg.classList.contains('sb-ruler') || tg.classList.contains('sb-tick') || tg.classList.contains('sb-col'))) return;
          store.seek(timeAtY(e.clientY));
        }}>
        <div className="sb-heads">
          <div className="sb-head sb-ruler-h" title="time"><L.Clock />
            <button className={`sb-colpick ${hidden.length ? 'some' : ''}`} aria-label="choose the columns" title={hidden.length ? `choose the columns (${hidden.length} hidden)` : 'choose the columns'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: Math.max(8, r.left), y: r.bottom + 2, t: 0, id: '', kind: 'cols' }); }}><L.Columns3 /></button>
          </div>
          {cols.map((col) => {
            const w = shownW(col.id);
            const narrow = w < (col.pic ? PIC_NARROW : NARROW);
            const n = col.pic ? clipsOnTrack(c, col.id).length : 0;
            return (
            <div key={col.id} className={`sb-head ${col.pic ? 'pic' : ''} ${narrow ? 'narrow' : ''} ${headDrag?.over === col.id && headDrag.id !== col.id ? 'drop' : ''} ${headDrag?.id === col.id ? 'drag' : ''}`} style={{ width: w }}
              data-head={col.pic ? col.id : undefined}
              title={col.pic ? `${col.name} · ${n} clip${n === 1 ? '' : 's'} — a track: the one on the left is drawn on top. Drag the head to reorder, double-click to rename, right-click for more` : col.name}
              {...(col.pic ? {
                onPointerDown: (e: React.PointerEvent) => headDown(e, col.id),
                onDoubleClick: (e: React.MouseEvent) => { if (!(e.target as HTMLElement).closest('button, .sb-rs')) setRenaming(col.id); },
                onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t: 0, id: '', kind: 'track', track: col.id }); },
              } : {})}>
              {renaming === col.id
                ? <input className="sb-tname" autoFocus defaultValue={col.name} onFocus={(e) => e.target.select()} onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') nameTrack(col.id, e.currentTarget.value); if (e.key === 'Escape') setRenaming(null); }}
                    onBlur={(e) => nameTrack(col.id, e.currentTarget.value)} />
                : <span>{narrow ? col.name[0] : col.name}</span>}
              {col.id === SB_TRACK.dialogue && c.tracks.some((t) => t.id === SB_TRACK.dialogue)
                ? <button className={`sb-wtog ${hidden.includes(WORDS) ? '' : 'on'}`} onClick={() => setWords(hidden.includes(WORDS))} aria-label="the words column" title={hidden.includes(WORDS) ? 'show the Words column (Dialogue gives back the width it took)' : 'hide the Words column (Dialogue takes its width)'}><L.AudioLines /></button> : null}
              <button onClick={() => { if (col.id === WORDS) setWords(false); else saveHidden([...hidden, col.id]); }} title="hide this column"><L.EyeOff /></button>
              <i className="sb-rs" title="drag to resize the column (under 40 px its text turns vertical; a picture track under 48 px shows icons)" onPointerDown={(e) => {
                e.preventDefault(); e.stopPropagation();
                const x0 = e.clientX, w0 = colW(col.id);
                const mv = (ev: PointerEvent) => setWidths((w) => ({ ...w, [col.id]: Math.max(col.min, Math.min(900, w0 + (ev.clientX - x0) / fit)) }));
                const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); setWidths((w) => { ls.set('mv.script.sb.w2', JSON.stringify(w)); return w; }); };
                window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
              }} />
            </div>
            );
          })}
        </div>
        <div className="sb-grid" ref={gridRef} style={{ height }}
          onPointerDownCapture={(e) => {
            // Shift + press on an empty spot of the timeline: the ripple sweep. Drag down to open a pause there (everything after it moves down), up to take one out
            // (on a clip or a handle Shift is the selection, and Alt turns the ripple edit the other way round)
            if (!e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.button !== 0 || (e.target as HTMLElement).closest('input, .sb-clip, .sb-gh, .sb-se, .sb-group, button')) return;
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
                  onPointerDown={(e) => { if (e.button === 0 && !pvOn) { pick(s.id, e); goTo(rowOf.get(s.id)); } }}
                  onContextMenu={(e) => sceneMenu(e, s)}>
                  <button className="sb-clock" title={`${String(s.params.title || s.name)} — the scene's start: click to select it`} onPointerDown={(e) => e.stopPropagation()} onClick={() => { setSel([s.id]); goTo(rowOf.get(s.id)); }}>{fmt(s.start)}</button>
                  <i className={`sb-se ${dragging ? 'on' : ''}`} title="drag to make the scene longer or shorter: its action paragraphs, texts and pictures keep their place in proportion (Shift: its spoken lines too)"
                    onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); setSel([s.id]); begin({ k: 'scene', node: s.script!.node, y0: e.clientY, base: comp, end0: s.end }); }} />
                </div>
              );
            })}
            <CacheStrip compId={comp.id} y={y} t0={t0} pps={pps} scroll={scroll} />
          </div>
          {sorted.map((s) => <div key={s.id} className="sb-sep" style={{ top: y(s.start), left: RULER }} />)}
          {sw ? <div className="sb-sweep" style={{ top: y(sw.t0) }}><b>{sw.d > 0 ? '+' : sw.d < 0 ? '−' : ''}{Math.abs(sw.d).toFixed(1)} s</b></div> : null}
          {pvOn ? <Playhead y={y} scroll={scroll} timeAtY={timeAtY} /> : null}
          {snapLine !== null ? <div className="sb-snap" style={{ top: y(snapLine) }} /> : null}
          {cols.map((col) => {
            const w = shownW(col.id);
            const narrow = w < (col.pic ? PIC_NARROW : NARROW);
            const plusHere = col.pic;
            return (
            <div key={col.id} className={`sb-col ${col.pic ? 't-pic' : `t-${col.id.replace('sb_', '')}`} ${narrow ? 'narrow' : ''}`} style={{ width: w }}
              data-track={col.pic ? col.id : undefined}
              {...(col.pic ? { onClick: (e: React.MouseEvent) => pictureAt(e, col.id), title: 'click on an empty spot to insert there: generate, a text, a composition, a 3D scene (⌘ / Ctrl-drag: a text from a time to a time)' } : {})}
              {...(col.id !== SB_TRACK.scene ? { onPointerDown: (e: React.PointerEvent) => colDown(e, col.id, !!col.pic) } : {})}
              {...(plusHere ? { onPointerMove: (e: React.PointerEvent) => showPlus(e, col.id), onPointerLeave: () => hidePlus(col.id) } : {})}>
              {col.id === SB_TRACK.scene
                ? sorted.map((s) => (
                  <div key={s.id} className={`sb-clip k-scene ${sel.includes(s.id) ? 'sel' : ''} ${s.params.estimated === true ? 'est' : ''}`} style={{ top: y(s.start), height: Math.max(6, (s.end - s.start) * pps) }}
                    onPointerDown={(e) => { if (e.button === 0) { pick(s.id, e); goTo(rowOf.get(s.id)); } }}
                    onContextMenu={(e) => sceneMenu(e, s)}>
                    <span className="sb-text" title={String(s.params.title || s.name)}>{String(s.params.title || s.name)}</span>
                  </div>
                ))
                : col.id === WORDS ? (byTrack.get(SB_TRACK.dialogue) ?? []).map(wordsView)
                : (byTrack.get(col.id) ?? []).map((l) => clipView(l, narrow))}
              {grp && grp.col === col.id ? (
                <div className="sb-group" style={{ top: y(grp.a), height: Math.max(8, (grp.b - grp.a) * pps) }}>
                  <i className="sb-gh top" title="drag to scale the whole selection: everything keeps its place in proportion (Alt: past the scene, which grows)" onPointerDown={(e) => groupDown(e, 'start')} />
                  <small>{grp.ids.length} · {clock(grp.b - grp.a)}</small>
                  <i className="sb-gh bottom" title="drag to scale the whole selection: everything keeps its place in proportion (Alt: past the scene, which grows)" onPointerDown={(e) => groupDown(e, 'end')} />
                </div>
              ) : null}
              {plusHere ? (
                <button className="sb-plus" style={{ display: 'none' }} ref={(el) => { plus.current[col.id] = el; }} aria-label="insert here"
                  title="insert here: generate, a text, a composition, a 3D scene" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => clickPlus(e, col.id)}><L.Plus /></button>
              ) : null}
              {ghost && ghost.track === col.id ? (
                <div className="sb-clip k-label ghost" style={{ top: y(ghost.a), height: Math.max(18, (ghost.b - ghost.a) * pps), left: 0, width: '100%' }}>
                  {ghost.typing ? <LabelInput value="" onCommit={(t) => makeLabel(t, ghost.a, ghost.b, ghost.track)} onCancel={() => setGhost(null)} /> : null}
                </div>
              ) : null}
            </div>
            );
          })}
        </div>
      </div>
      {marq ? <div className="sb-marq" style={{ left: marq.x, top: marq.y, width: marq.w, height: marq.h }} /> : null}
      {gap ? <div className="sb-gapline" style={{ left: gap.x - 2, top: gap.top, height: gap.h }} title="a new track here" /> : null}
      {tipView()}
      {dlg ? (
        <InsertDialog kind={dlg.kind} at={dlg.t} comps={dlg.kind === 'comp' ? insertable() : []} onClose={() => setDlg(null)}
          onPick={(i: Insertion) => { const { t, track } = dlg; setDlg(null); if (i.kind === 'scene3d') void addScene(i.clip, t, false, track); else addComp(i.comp, t, track); }} />
      ) : null}
      {menu ? (
        <div className="sb-menu-back" onPointerDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div className="sb-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 220) }} onPointerDown={(e) => e.stopPropagation()}>
            {menu.kind === 'cols' ? (
              <>
                {allCols.map((x) => {
                  const on = !hidden.includes(x.id);
                  return (
                    <button key={x.id} onClick={() => { if (x.id === WORDS) setWords(!on); else saveHidden(on ? [...hidden, x.id] : hidden.filter((h) => h !== x.id)); }}>
                      <L.Check style={{ opacity: on ? 1 : 0 }} /> {x.name}
                    </button>
                  );
                })}
              </>
            ) : null}
            {menu.kind === 'add' ? (
              <>
                <div className="sb-menu-h">Insert <small>at {fmt(menu.t)}</small></div>
                <button onClick={() => { const { t, track } = menu; setMenu(null); generateAt(t, track); }}><L.Sparkles /> Generate</button>
                {menu.track ? <button onClick={() => { const { t, track } = menu; textAt(t, track!); }}><L.Type /> Text <small>a line of the script</small></button> : null}
                <button onClick={() => { const { t, track } = menu; setMenu(null); setDlg({ kind: 'comp', t, track }); }}><L.Layers /> Composition…</button>
                <button onClick={() => { const { t, track } = menu; setMenu(null); setDlg({ kind: 'scene3d', t, track }); }}><L.Box /> 3D Scene…</button>
              </>
            ) : null}
            {menu.kind === 'picture' ? (
              <>
                {(() => { const l = comp.layers.find((x) => x.id === menu.id); return l && isScenePic(l) ? <button onClick={() => { open3d(l); setMenu(null); }}><L.Box /> Change its range in 3D <small>double-click</small></button> : null; })()}
                {(() => {
                  const ids = (sel.length ? sel : [menu.id]).filter((id) => { const l = comp.layers.find((x) => x.id === id); return !!l && isScenePic(l) && isCropped(l); });
                  return ids.length ? <button onClick={() => { resetRange(ids); setMenu(null); }}><L.RotateCcw /> Reset to the original range <small>its whole 3D clip</small></button> : null;
                })()}
                {comp.layers.find((l) => l.id === menu.id)?.card ? <button onClick={() => { const l = comp.layers.find((x) => x.id === menu.id); if (l) showCard(l); setMenu(null); }}><L.StickyNote /> Show the card</button> : null}
                <button onClick={() => { toggleLock(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Lock /> Lock / unlock <small>L</small></button>
                <div className="sb-sepl" />
                <button className="danger" onClick={() => { delPictures(sel.length ? sel : [menu.id]); setMenu(null); }}><L.Trash2 /> Delete <small>⌫</small></button>
              </>
            ) : null}
            {menu.kind === 'scene' ? (() => {
              const s = comp.layers.find((x) => x.id === menu.id);
              if (!s) return null;
              const ids = sel.length && sel.includes(menu.id) ? sel.filter((id) => comp.layers.some((l) => l.id === id && !!l.script)) : [menu.id];
              const sc = s.script ? sb.sceneComp(s.script.node) : undefined;
              return (
                <>
                  <div className="sb-menu-h">{ids.length > 1 ? `${ids.length} selected` : String(s.params.title || s.name)} <small>{fmt(s.start)} – {fmt(s.end)}</small></div>
                  {resetItems(ids, ids.length > 1 ? 'their timings' : 'its timings')}
                  {sc ? <button onClick={() => { setMenu(null); if (pvOn) handOver.on = true; store.set({ mode: 'edit' }); showComp(sc.id); }}><L.SquareArrowOutUpRight /> Open its timeline in Edit</button> : null}
                  <button onClick={() => { goTo(rowOf.get(menu.id), true); setMenu(null); }}><L.TextCursor /> Go to the scene</button>
                  <button onClick={() => { toggleLock(ids); setMenu(null); }}><L.Lock /> Lock / unlock <small>L</small></button>
                </>
              );
            })() : null}
            {menu.kind === 'track' && menu.track ? (() => {
              const id = menu.track;
              const t = comp.tracks.find((x) => x.id === id);
              if (!t) return null;
              const order = picTracks(comp);
              const k = order.findIndex((x) => x.id === id);
              const n = clipsOnTrack(comp, id).length;
              return (
                <>
                  <div className="sb-menu-h">{t.name} <small>{n} clip{n === 1 ? '' : 's'}</small></div>
                  <button onClick={() => { newTrack(k + 1); setMenu(null); }}><L.ArrowLeftToLine /> New track on the left <small>drawn over it</small></button>
                  <button onClick={() => { newTrack(k); setMenu(null); }}><L.ArrowRightToLine /> New track on the right <small>drawn under it</small></button>
                  <button onClick={() => { setRenaming(id); setMenu(null); }}><L.Pencil /> Rename <small>double-click</small></button>
                  <button disabled={!n} onClick={() => { setSel(clipsOnTrack(comp, id).map((l) => l.id)); setMenu(null); }}><L.MousePointer2 /> Select its clips</button>
                  <button onClick={() => { saveHidden([...hidden, id]); setMenu(null); }}><L.EyeOff /> Hide it</button>
                  <div className="sb-sepl" />
                  <button className="danger" disabled={order.length <= 1} onClick={() => { setMenu(null); dropTrack(id); }}><L.Trash2 /> Delete track{n ? ` + ${n} clip${n === 1 ? '' : 's'}` : ''}</button>
                </>
              );
            })() : null}
            {menu.kind !== 'picture' && menu.kind !== 'add' && menu.kind !== 'cols' && menu.kind !== 'scene' && menu.kind !== 'track' ? (
              <>
            {menu.wi !== undefined ? (
              <>
                <button onClick={() => { word(menu.id, menu.wi!, { k: 'pause', by: 0.2 }); setMenu(null); }}><L.PauseCircle /> Pause before this word <small>+0.2 s</small></button>
                <button onClick={() => { word(menu.id, menu.wi!, { k: 'pause', by: -0.2 }); setMenu(null); }}><L.StepBack /> Shorten the pause before it <small>−0.2 s</small></button>
                <div className="sb-sepl" />
              </>
            ) : null}
            {(() => {
              const l = comp.layers.find((x) => x.id === menu.id);
              if (!l?.script) return null;
              const ids = sel.length && sel.includes(menu.id) ? sel.filter((id) => comp.layers.some((q) => q.id === id && !!q.script)) : [menu.id];
              const what = ids.length > 1 ? 'their timings' : l.params.kind === 'label' ? 'its timing' : l.track === SB_TRACK.action ? 'its timing (and its texts’)' : 'its timing (and its words’)';
              return <>{resetItems(ids, what)}<div className="sb-sepl" /></>;
            })()}
            {(() => {
              const l = comp.layers.find((x) => x.id === menu.id);
              if (!l) return null;
              if (isLabel(l)) return <button disabled={!!l.locked} onClick={() => { setEditing(l.id); setMenu(null); }}><L.Pencil /> Change its words <small>double-click</small></button>;
              return (
                <>
                  {l.gen === 'dialogue' ? <button onClick={() => { word(menu.id, 0, { k: 'even' }); setMenu(null); }}><L.AlignJustify /> Spread the words again</button> : null}
                  <button onClick={() => { split(menu.id, menu.t); setMenu(null); }}><L.Scissors /> Split here <small>{fmt(menu.t)} · S</small></button>
                  {l.gen === 'dialogue' ? <button onClick={() => { fitClip(l); setMenu(null); }}><L.ScanSearch /> Zoom in on its words</button> : null}
                </>
              );
            })()}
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
});

/** the storyboard's own comp for the stage (made on first use) */
export const storyboardComp = () => sb.storyboard();
