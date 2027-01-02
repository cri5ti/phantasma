// Timeline: ruler / tempo / audio, lyrics lane, group rows, and the open composition's tracks.
// A track row holds any number of clips; drag clips across tracks, drop media from the Media panel onto a track, or
// onto the edge between two tracks (or the empty strip below them) to make a new track there.
import { setCompare } from './compare';
import { CompareMark } from './CompareView';
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { templateOf } from '../core/templates';
import { lockedBy } from './templateActions';
import { allKeyTimes, EASINGS, isAnimated, shiftKeys } from '../core/params';
import { isRemapped, sourceTime } from '../core/remap';
import { REMAP_BAR_ROOM, RemapBar } from './RemapBar';
import { onFrame } from '../core/frames';
import type { Tempo } from '../core/tempo';
import { auditionOf, clipLoops, containerOf, fitsTrack, flowCovers, footageLen, hasInPoint, insertIndex, isAudioClip, isAudioTrack, newTrack, overlaps, playRate, rippleClamp, rippleSet, sourceLen, trimLimits, type Container } from '../core/timeline';
import type { Cue, Easing, Group, Layer, LyricLine, MediaItem, ParamMap, Track } from '../core/types';
import { tagOf } from '../core/tags';
import { getGen } from '../gen/registry';
import { layerColor } from './clipColor';
import { feedsVideo } from '../core/daw';
import { lyricBlocks, projectLyrics } from '../core/dawLyrics';
import { assetsVersion, onAssets } from '../gen/assets';
import { isShaderTrans, prevClip, transWindows } from '../core/transitions';
import { transName } from '../comp/transDefs';
import { addTransition, canExplode, editTransition, explodeSequence, removeTransition, rippleCut, rollCut, transRoom } from './transitionActions';
import { AddMenu } from './AddMenu';
import { Floating } from './Floating';
import { useInsp } from './insp';
import { AnalyzersMenu, ClipMark, RulerMark, useIssueMarks } from './Analyzers';
import { deleteKeys, graphId, isNumberRow, keyDrag, layerTracks, paramKeys, rowPath, sameKey, setEase, setHandles, toggleDope, trackKeyRows, type KeyRow } from './dopesheet';
import { GRAPH_H, GRAPH_MAX, GRAPH_MIN, graphColor, GraphHead, GraphLane, graphRows, GraphView, toggleGraph } from './Graph';
import { EASE_LABELS, EaseIcon } from './Easing';
import { useDismiss } from './useDismiss';
import { toast } from './toast';
import { copyVideoFrame } from './videoFrame';
import { matchProblem, matchShot } from './matchShot';
import { cachedRuns, cacheVersion, subscribeCache } from './previewCache';
import { addCue, copyLyricLines, moveCue, moveCueEdge, removeCue, renameCue } from './lyricsActions';
import { classify, importFiles, takeFolders } from './importer';
import { addFilesToTimeline, clipboardMedia, isFileDrag, type DropSpot } from './pasteMedia';
import { effectsOf, paramMaps } from '../core/effects';
import { effectDef } from '../comp/effects';
import { anchorOf } from './PickMenu';
import { editGroup, groupLayers, groupOf, groupSpan, selectedLayerIds, setMembersEnabled, shiftGroup, ungroup } from './groups';
import { cloneLayer } from '../core/project';
import { fmtTime, maxZoom, store, useCompAudio, useStore, useTempo, type KeyRef, outOf, outNow, viewNow } from './store';
import { getSetting, useSetting } from './settingsStore';
import { wheelZoom } from './wheelZoom';
import { drawStems, drawWave, stemsHeight } from './tlEnv';
import { openClip, openSong } from './wave/state';
import { openSongDaw, openStemsClip, stemsOfClip } from './daw/stemMix';
import { addAudioClips, mergeAudio, setSound, splitAudio, splitOf } from './clipSoundActions';
import { ClipWave } from './ClipWave';
import { pickSounds } from './soundPicker';
import { MenuHost } from './lyrics/menus';
import { sectionColor, sectionsOf } from '../core/plan';
import { CUE_ROW_H, CUE_TIP, cueColor, cueDrawOrder, cueLabelRoom, cueTimes, isRange, packCues } from '../core/cues';
import { CueEditor, cueMeasure, fitCueLabel } from './CueEditor';
import { pl } from './plan/state';
import { generateOnTrack } from './generateHere';
import { CompSwitcher } from './CompSwitcher';
import {
  addTrack, canPlace, clipFromSrc, compact, compNav, cur, deleteClips, deleteTrack, dragSrc, DND_SRC, isSound, placeSound, editCur, editTrack, exitComp, findClip, setEditMode, shiftClips,
  exitIsolation, isolateClip, mediaById, moveTrack, nestSelection, openComp, placeClip, replaceSource, shiftClipKeys, srcSpan, unnest, type Src,
} from './tracks';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const HEAD_W = 210;
/** the ruler's own height (time labels, A/B, markers); an expanded cue bar adds its rows above */
const RULER0 = 22;
const TEMPO_H0 = 26;
const WAVE_H0 = 46;
const ROW_H = 30;
/** dopesheet key row */
const SUB_H = 20;
const LYR_LINE_H = 24;
const LYR_WORD_H = 26;
/** px around a track boundary that means "new track here" when dropping */
const EDGE = 5;
/** empty strip under the bottom track: drop there for a new bottom track */
const DROP_PAD = 26;
const NO_CUES: Cue[] = [];
const NO_GROUPS: Group[] = [];


function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

let tempoRef: Tempo | null = null;
/** ids of the clips in the rows the timeline is showing (Cmd/Ctrl+A) — set by the mounted Timeline */
export let visibleClipIds: () => string[] = () => [];

/** Collect snap targets (in seconds, on the open composition's clock). */
/**
 * [time, isClipEdge]: clip edges / fades pull harder than markers and beats (see snap). What snaps: Settings → Stages
 * → Edit (the start and the end always do).
 */
function snapTargets(exclude?: string | Set<string>): [number, boolean][] {
  const ex = typeof exclude === 'string' ? new Set([exclude]) : exclude ?? new Set<string>();
  const s = store.state;
  const c = containerOf(s.project, s.comp);
  const tempo = tempoRef;
  const pts: [number, boolean][] = [[0, false], [c.duration, false]];
  if (getSetting('edit.snapPlayhead')) pts.push([store.time, false]);
  if (getSetting('edit.snapSections')) tempo?.sections.forEach((x) => pts.push([x.start, false], [x.end, false]));
  if (!s.comp && getSetting('edit.snapMarkers')) {
    s.project.markers.forEach((m) => pts.push([m.t, false]));
    s.project.cues?.forEach((cu) => cueTimes(cu).forEach((t) => pts.push([t, false])));
  }
  const edges = getSetting('edit.snapClips'), fades = getSetting('edit.snapFades');
  if (edges || fades) c.layers.forEach((l) => {
    if (ex.has(l.id)) return;
    if (edges) pts.push([l.start, true], [l.end, true]);
    // fade boundaries: where a fade-in reaches full opacity / a fade-out begins
    if (fades && l.fadeIn > 0) pts.push([l.start + l.fadeIn, false]);
    if (fades && l.fadeOut > 0) pts.push([l.end - l.fadeOut, false]);
  });
  if (tempo && getSetting('edit.snapBeats')) {
    const W = 3000 / s.zoom;
    tempo.beatsBetween(s.scroll - 5, s.scroll + W).forEach((b) => pts.push([b.t, false]));
  }
  return pts;
}

/** where a dragged time ends up: pulled to what is near (see magnet), on a whole frame */
const snap = (t: number, exclude?: string | Set<string>, alt = false) => onFrame(magnet(t, exclude, alt), outNow().fps);

/**
 * where the start of a dragged span [a, b] ends up: whichever end something pulls (the start wins), on a whole frame
 */
function snapSpan(a: number, b: number, exclude?: string | Set<string>, alt = false): number {
  const ma = magnet(a, exclude, alt), mb = magnet(b, exclude, alt);
  return onFrame(mb !== b && ma === a ? mb - (b - a) : ma, outNow().fps);
}

/**
 * a trimmed clip edge: the edge of the clip's own source (footage / composition end or start) pulls first and from
 * further off, ahead of anything on the timeline
 */
function snapTrim(t: number, own: number | null, exclude?: string | Set<string>, alt = false): number {
  const s = store.state;
  if (own !== null && s.snap && !alt && Math.abs(t - own) < 24 / s.zoom) return onFrame(own, outOf(s).fps);
  return snap(t, exclude, alt);
}

/** t pulled to a nearby edge / marker / beat (song data — tempo, cues, lyrics — isn't tied to frames) */
function magnet(t: number, exclude?: string | Set<string>, alt = false): number {
  const s = store.state;
  if (!s.snap || alt) return t;
  // other clips' edges are a strong magnet (so clips butt up against each other); markers, beats… pull lightly
  const thr = getSetting('edit.snapPx') / s.zoom, strong = getSetting('edit.snapEdgePx') / s.zoom; // Settings → Stages → Edit
  let best = t, bd = thr, sBest = t, sd = strong;
  for (const [p, edge] of snapTargets(exclude)) {
    const d = Math.abs(p - t);
    if (edge && d < sd) { sd = d; sBest = p; }
    if (d < bd) { bd = d; best = p; }
  }
  return sd < strong ? sBest : best;
}

/** dragging a clip into a neighbour on its track: it stays put against the edge until pushed well past it (then it overlaps) */
function resistOverlap(layers: Layer[], track: string | undefined, skip: Set<string>, a: number, b: number, dt: number, px: number): number {
  for (let pass = 0; pass < 2; pass++) {
    for (const n of layers) {
      if (n.track !== track || skip.has(n.id)) continue;
      const s0 = a + dt, e0 = b + dt;
      const ov = Math.min(e0, n.end) - Math.max(s0, n.start);
      if (ov <= 1e-6) continue;
      const res = Math.min(px, 0.5 * (b - a), 0.5 * (n.end - n.start));
      if (ov >= res) continue;
      const left = e0 - n.start, right = n.end - s0; // how far to back out, either way
      dt = left <= right ? dt - left : dt + right;
    }
  }
  return dt;
}

/** where a pointer is over the track rows: on a track, or on a boundary = "insert a new track at index" (0 = bottom) */
type Zone = { kind: 'track'; id: string } | { kind: 'gap'; index: number; y: number };
/** `ch` = height of the clip row (Alt+drag changes it per track), `h` = whole row incl. dopesheet key rows */
/** `graph` = the params drawn in the graph under it, `gh` = that graph's height (0 = none) */
interface Row { t: Track; index: number; top: number; h: number; ch: number; open: boolean; keyRows: KeyRow[]; graph: KeyRow[]; gh: number; clips: Layer[] }

// ---- per-track clip row heights (a view setting: kept in this browser, not in the project) -------------------------
const TRACK_H_KEY = 'mv.tl.trackH';
const ROW_MIN = 22, ROW_MAX = 240;
const loadTrackH = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(TRACK_H_KEY) ?? '{}'); } catch { return {}; } };
const saveTrackH = (v: Record<string, number>) => { try { localStorage.setItem(TRACK_H_KEY, JSON.stringify(v)); } catch { /* ignore */ } };

function zoneAt(y: number, rows: Row[], nTracks: number): Zone | null {
  if (!rows.length) return { kind: 'gap', index: nTracks, y: 0 };
  const first = rows[0], last = rows[rows.length - 1];
  if (y < first.top + EDGE) return { kind: 'gap', index: first.index + 1, y: first.top };
  const bottom = last.top + last.h;
  if (y > bottom - EDGE) return { kind: 'gap', index: last.index, y: bottom };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i > 0 && Math.abs(y - r.top) < EDGE) return { kind: 'gap', index: r.index + 1, y: r.top };
    if (y >= r.top && y < r.top + r.h) return { kind: 'track', id: r.t.id };
  }
  return null;
}

/** the media list's item an audio clip plays */
const soundItem = (l: Layer) => store.state.media.find((m) => m.kind === 'audio' && m.src === l.sound?.src);
/** double-click on an audio clip */
const openSound = (l: Layer) => { if (stemsOfClip(l)) openStemsClip(l); else void openClip(l.id); };

export const Timeline: React.FC = () => {
  const project = useStore((s) => s.project);
  const compId = useStore((s) => s.comp);
  const trail = useStore((s) => s.compTrail);
  const c = useStore((s) => containerOf(s.project, s.comp));
  const dur = c.duration;
  const inComp = !!compId;
  const zoom = useStore((s) => s.zoom);
  const scroll = useStore((s) => s.scroll);
  const timeFormat = useSetting('ui.timeFormat'); // the ruler's labels and the clips' tooltips
  const audio = useCompAudio();
  const sel = useStore((s) => s.sel);
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const snapOn = useStore((s) => s.snap);
  const loopOn = useStore((s) => s.loop);
  const localMedia = useStore((s) => s.media);
  const trackSel = useStore((s) => s.trackSel);
  const tempo = useTempo();
  tempoRef = tempo;
  const cacheVer = useSyncExternalStore(subscribeCache, cacheVersion);
  // generator thumbnails appear once their files have loaded
  useSyncExternalStore(onAssets, assetsVersion);
  const fps = outOf({ project, comp: store.state.comp }).fps;

  // small ticks in the ruler header hide the tempo map / audio / lyrics layers for more room
  const [hid, setHid] = useState<{ tempo?: boolean; audio?: boolean; stems?: boolean; lyrics?: boolean; plan?: boolean; hiddenTracks?: boolean }>(() => {
    try { return JSON.parse(localStorage.getItem('mvgen.tl.hidden') ?? '{}'); } catch { return {}; }
  });
  const flip = (k: 'tempo' | 'audio' | 'stems' | 'lyrics' | 'plan' | 'hiddenTracks') => setHid((h) => {
    const n = { ...h, [k]: !h[k] };
    try { localStorage.setItem('mvgen.tl.hidden', JSON.stringify(n)); } catch { /* ignore */ }
    return n;
  });
  const timelineOn = useStore((s) => s.mode === 'edit');
  const [viewOpen, setViewOpen] = useState(false);
  const viewBtn = useRef<HTMLButtonElement>(null);
  const TEMPO_H = hid.tempo ? 0 : TEMPO_H0;
  const WAVE_H = hid.audio ? 0 : WAVE_H0;
  // the DAW feeding the video: its stems as a line per track under the audio (like the DAW's overview strip)
  const dawFeeds = !inComp && feedsVideo(project);
  const STEMS_H = dawFeeds && !hid.stems ? stemsHeight(project.daw?.tracks.length ?? 0) : 0;
  // the cue bar (in the ruler): collapsed, cues share one line; expanded (the arrow in the ruler's header), each goes
  // on the first row of a band above the time labels where neither it nor its label overlaps another. A range is a slim
  // bar with its label under it, from its start on to the right: whole, or cut (…) where the next cue in its lane starts
  const [cuesOpen, setCuesOpen] = useState(() => { try { return localStorage.getItem('mvgen.tl.cuesOpen') === '1'; } catch { return false; } });
  const flipCues = () => setCuesOpen((v) => { try { localStorage.setItem('mvgen.tl.cuesOpen', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const cueList = project.cues ?? NO_CUES;
  const cuePack = useMemo(() => {
    const m = cueMeasure();
    return packCues(cueList.map((cu) => {
      const x0 = cu.t * zoom, tw = m.measureText(cu.label).width;
      return isRange(cu) ? { id: cu.id, a: x0 - CUE_TIP - 1, b: cu.end! * zoom + CUE_TIP + 1, lb: x0 + tw + 7 }
        : { id: cu.id, a: x0 - 7, b: x0 + 7, lb: x0 + 8 + Math.min(222, tw) + 6 };
    }));
  }, [cueList, zoom]);
  /** each cue's label as shown (cut to fit) and its width */
  const cueLabels = useMemo(() => {
    const m = cueMeasure();
    const room = cueLabelRoom(cueList, zoom, cuesOpen ? cuePack.row : undefined);
    return new Map(cueList.map((cu) => {
      const text = fitCueLabel(cu.label, isRange(cu) ? room.get(cu.id)! - 7 : 220);
      return [cu.id, { text, w: text ? m.measureText(text).width : 0 }];
    }));
  }, [cueList, zoom, cuesOpen, cuePack]);
  const showCues = !inComp && cueList.length > 0;
  const cueBand = showCues && cuesOpen ? cuePack.rows * CUE_ROW_H + 2 : 0;
  const RULER_H = RULER0 + cueBand;
  const TOP_H = RULER_H + TEMPO_H + WAVE_H + STEMS_H;

  const mainRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const playheadRefs = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const [width, setWidth] = useState(800);
  const groups = c.groups ?? NO_GROUPS;
  const focusGroup = useStore((s) => s.focusGroup);
  const focus = groups.find((g) => g.id === focusGroup);
  const groupRows = groups.length ? Math.max(...groups.map((g) => g.row ?? 0)) + 1 : 0;
  const memberOf = useMemo(() => new Map(groups.flatMap((g) => g.layerIds.map((id) => [id, g] as const))), [groups]);
  // clips the timeline shows: focus = only that group's; otherwise collapsed groups hide their members
  const shown = (l: Layer) => (focus ? focus.layerIds.includes(l.id) : !memberOf.get(l.id)?.collapsed);
  const GTOP = groupRows * ROW_H;
  const dope = useStore((s) => s.dope);
  const kfView = useStore((s) => s.kfView);
  const curProp = useInsp((s) => s.current);
  const graphMode = useStore((s) => s.graphMode);
  const graphAuto = useStore((s) => s.graphAuto);
  const keySel = useStore((s) => s.keySel);
  const graphed = useStore((s) => s.graph);
  const [trackH, setTrackH] = useState<Record<string, number>>(loadTrackH);
  const saveH = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // rows top-down: one per track (+ its dopesheet key rows when expanded); focus hides tracks without members
  const rows = useMemo<Row[]>(() => {
    let y = GTOP;
    const out: Row[] = [];
    for (let index = c.tracks.length - 1; index >= 0; index--) {
      const t = c.tracks[index];
      const clips = c.layers.filter((l) => l.track === t.id && shown(l));
      if (focus && !clips.length) continue;
      if (hid.hiddenTracks && t.hidden) continue; // the "hide hidden tracks" toggle: tracks switched off (eye) leave the list too
      const open = dope.includes(t.id);
      let all: KeyRow[] | undefined;
      const allRows = () => (all ??= trackKeyRows(clips));
      const keyRows = open ? allRows() : [];
      const graph = graphRows(t.id, graphed, allRows);
      const gh = graph.length ? Math.round(trackH[`g:${t.id}`] ?? GRAPH_H) : 0;
      const n = open ? Math.max(1, keyRows.length) : 0; // an empty expanded track gets one hint row
      const ch = Math.round(trackH[t.id] ?? ROW_H);
      const r: Row = { t, index, top: y, open, keyRows, graph, gh, clips, ch, h: ch + n * SUB_H + gh };
      y += r.h;
      out.push(r);
    }
    return out;
  }, [c.tracks, c.layers, focus, memberOf, dope, graphed, GTOP, trackH, hid.hiddenTracks]);
  const rowsRef = useRef(rows);
  // the graph view's list: each track's keyframed params
  const graphTracks = useMemo(() => (graphMode ? rows.map((r) => ({ id: r.t.id, name: r.t.name, rows: trackKeyRows(r.clips), clips: r.clips })) : []), [graphMode, rows]);
  // tracks with something keyframed, and whether all of them are expanded (the toolbar's "all keyframes")
  const keyed = useMemo(() => c.tracks.filter((t) => c.layers.some((l) => l.track === t.id && layerHasKeys(l))).map((t) => t.id), [c.tracks, c.layers]);
  const allKeysOpen = keyed.length > 0 && keyed.every((id) => dope.includes(id));
  const keyMode = allKeysOpen ? 'rows' : kfView;
  const [keysOpen, setKeysOpen] = useState(false);
  const keysBtn = useRef<HTMLButtonElement>(null);
  const setKeyMode = (m: typeof keyMode) => {
    store.set(m === 'rows' ? { kfView: 'off', dope: [...new Set([...dope, ...keyed])] } : { kfView: m, dope: [] });
    setKeysOpen(false);
  };
  // the current property's name, from the first clip that has it keyframed
  const propLabel = useMemo(() => {
    for (const l of curProp ? c.layers : []) {
      const path = rowPath(l, curProp!);
      const tr = path ? layerTracks(l).find((x) => x.path === path) : undefined;
      if (tr) return tr.label;
    }
    return null;
  }, [c.layers, curProp]);
  /** the times of the diamonds on a clip */
  const diamonds = (l: Layer, isSel: boolean): number[] => {
    if (kfView === 'prop') {
      const path = curProp ? rowPath(l, curProp) : undefined;
      return path ? paramKeys(l.id, path).map((k) => k.t) : [];
    }
    return kfView === 'all' || isSel || keySel.some((k) => k.layer === l.id) ? [...new Set(paramMaps(l).flatMap(allKeyTimes))] : [];
  };
  rowsRef.current = rows;
  visibleClipIds = () => rowsRef.current.flatMap((r) => r.clips.map((l) => l.id));
  const rowsBottom = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].h : GTOP;
  const lanesH = Math.max(rowsBottom + DROP_PAD, 120);
  const trackById = useMemo(() => new Map(c.tracks.map((t) => [t.id, t])), [c.tracks]);
  const isSelLayer = (id: string) => sel.layerId === id || !!sel.layerIds?.includes(id);
  const locked = (l: Layer) => !!l.locked || !!trackById.get(l.track ?? '')?.locked;

  useLayoutEffect(() => {
    const el = mainRef.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => store.set({ viewW: width }), [width]); // (the scope over time shows the same stretch)

  const X = (t: number) => (t - scroll) * zoom;
  const T = (x: number) => x / zoom + scroll;
  /** zoom about the playhead when it is in view, else about the middle */
  const zoomBy = (k: number) => {
    const s = store.state;
    const z = Math.max(1, Math.min(maxZoom(outOf(s).fps), s.zoom * k));
    const px = (store.time - s.scroll) * s.zoom;
    const x = px >= 0 && px <= width ? px : width / 2;
    store.set({ zoom: z, scroll: Math.max(0, s.scroll + x / s.zoom - x / z) });
  };

  // ---- entering a composition fits it to the view (leaving restores the outer view: exitComp) -----------------
  const shownComp = useRef(compId);
  useEffect(() => {
    if (compId !== shownComp.current && !compNav.restoring) store.set({ zoom: Math.max(1, Math.min(maxZoom(fps), (width - 40) / Math.max(0.5, dur))), scroll: 0 });
    shownComp.current = compId;
    compNav.restoring = false;
  }, [compId]);

  // ---- top canvas: ruler, tempo sections, waveform ---------------------------------
  useEffect(() => {
    const cv = topRef.current!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = TOP_H * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, TOP_H);
    const fg = cssVar('--fg-dim');
    const t0 = scroll, t1 = T(width);

    // ruler ticks
    ctx.fillStyle = cssVar('--bg-2');
    ctx.fillRect(0, 0, width, RULER_H);
    // past the end of a composition
    if (X(dur) < width) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(Math.max(0, X(dur)), 0, width, TOP_H); }
    // labels every `major` frames, counted within each second: steps under a second are the ones that divide it
    const second = Math.max(1, Math.round(fps)), framePx = zoom / fps;
    const steps = [...Array.from({ length: second - 1 }, (_, i) => i + 1).filter((n) => second % n === 0), ...[1, 2, 5, 10, 15, 30, 60].map((n) => n * second)];
    const major = steps.find((n) => n * framePx >= (n < second ? 44 : 70)) ?? 60 * second;
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    if (framePx >= 6) {
      ctx.globalAlpha = 0.3;
      for (let f = Math.floor(t0 * fps); f <= t1 * fps; f++) {
        const x = Math.round(X(f / fps)) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, RULER_H - 4); ctx.lineTo(x, RULER_H); ctx.stroke();
      }
    }
    const group = Math.max(second, major);
    for (let base = Math.floor((t0 * fps) / group) * group; base <= t1 * fps; base += group) {
      for (let k = 0; k < group; k += major) {
        const t = (base + k) / fps;
        const x = Math.round(X(t)) + 0.5;
        if (x < -80 || x > width) continue;
        ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo(x, RULER_H - 8); ctx.lineTo(x, RULER_H); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillText(k ? `${k}f` : fmtTime(t).replace(/\.00$/, ''), x + 3, cueBand + 11);
      }
    }
    if (inP !== null || outP !== null) {
      const a = X(inP ?? 0), b = X(outP ?? dur);
      ctx.fillStyle = loopOn ? 'rgba(255,176,59,0.32)' : 'rgba(255,200,60,0.18)';
      ctx.fillRect(a, 0, b - a, RULER_H);
      // draggable A / B flags
      ctx.font = 'bold 9px system-ui, sans-serif';
      ([['A', inP], ['B', outP]] as const).forEach(([lbl, v]) => {
        if (v === null) return;
        const x = Math.round(X(v)) + 0.5;
        if (x < -20 || x > width + 20) return;
        ctx.fillStyle = '#ffb03b';
        ctx.fillRect(x - 0.5, 0, 1.5, RULER_H);
        const w = 12;
        ctx.fillRect(lbl === 'A' ? x : x - w, RULER_H - 11, w, 11);
        ctx.fillStyle = '#111';
        ctx.fillText(lbl, lbl === 'A' ? x + 3 : x - w + 3, RULER_H - 2);
      });
      ctx.font = '10px ui-monospace, monospace';
    }
    // preview cache: green where frames are cached with their current content
    for (const [a, b] of cachedRuns(Math.floor(t0 * fps), Math.ceil(t1 * fps))) {
      ctx.fillStyle = '#3ddc97';
      ctx.fillRect(X(a / fps), RULER_H - 3, Math.max(1, ((b + 1 - a) / fps) * zoom), 3);
    }
    if (!inComp) {
      // markers
      project.markers.forEach((m) => {
        const x = X(m.t);
        if (x < -50 || x > width) return;
        ctx.fillStyle = '#ffcf40';
        ctx.beginPath(); ctx.moveTo(x, RULER_H); ctx.lineTo(x - 5, RULER_H - 7); ctx.lineTo(x + 5, RULER_H - 7); ctx.fill();
        ctx.fillText(m.label, x + 6, RULER_H - 2);
      });
      // cues: a diamond with its label beside it, or a range: a slim bar with angle-bracket tips and its label under it.
      // Ranges first, then points, each by time, so a later start sits on top; collapsed, the ones that overlap get a
      // heavier dark outline
      ctx.font = '600 10px system-ui, sans-serif';
      const heavyAll = !cueBand;
      const shape = (path: () => void, col: string, heavy: boolean) => {
        path();
        if (heavy) { ctx.lineWidth = 3.5; ctx.strokeStyle = '#05060a'; ctx.stroke(); ctx.fillStyle = col; ctx.fill(); }
        else { ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#0d0f16'; ctx.stroke(); }
      };
      const drawn = cueDrawOrder(cueList).map((cu) => {
        const x0 = Math.round(X(cu.t)) + 0.5, x1 = isRange(cu) ? Math.round(X(cu.end!)) + 0.5 : x0;
        return { cu, x0, x1, y: cueBand ? (cuePack.row.get(cu.id) ?? 0) * CUE_ROW_H : 0, lab: cueLabels.get(cu.id) ?? { text: '', w: 0 } };
      }).filter(({ x0, x1, lab }) => Math.max(x1, x0 + lab.w) >= -10 && x0 <= width + 10);
      // the time lines first (each from its row down), so no line crosses another cue's shape
      drawn.forEach(({ cu, x0, x1, y }) => {
        ctx.fillStyle = cueColor(cu);
        ctx.fillRect(x0 - 0.5, y, 1, RULER_H - y);
        if (x1 > x0) ctx.fillRect(x1 - 0.5, y, 1, RULER_H - y);
      });
      drawn.forEach(({ cu, x0, x1, y, lab }) => {
        const col = cueColor(cu);
        const heavy = heavyAll && cuePack.overlapping.has(cu.id);
        if (x1 > x0) {
          shape(() => { ctx.beginPath(); ctx.moveTo(x0 - CUE_TIP, y + 5); ctx.lineTo(x0, y + 2); ctx.lineTo(x1, y + 2); ctx.lineTo(x1 + CUE_TIP, y + 5); ctx.lineTo(x1, y + 8); ctx.lineTo(x0, y + 8); ctx.closePath(); }, col, heavy);
          if (lab.text) {
            ctx.fillStyle = '#0d0f16cc'; ctx.fillRect(x0 + 1, y + 9, lab.w + 6, 11);
            ctx.fillStyle = col; ctx.fillText(lab.text, x0 + 4, y + 18);
          }
        } else {
          shape(() => { ctx.beginPath(); ctx.moveTo(x0, y + 3); ctx.lineTo(x0 + 6, y + 9); ctx.lineTo(x0, y + 15); ctx.lineTo(x0 - 6, y + 9); ctx.closePath(); }, col, heavy);
          if (lab.text) {
            ctx.fillStyle = '#0d0f16cc'; ctx.fillRect(x0 + 8, y + 4, lab.w + 6, 12);
            ctx.fillStyle = col; ctx.fillText(lab.text, x0 + 11, y + 13.5);
          }
        }
      });
      if (cueBand) { ctx.fillStyle = cssVar('--line'); ctx.fillRect(0, cueBand - 1, width, 1); }
    }

    // tempo sections (a comp shows the song's grid at its audition point)
    const ty = RULER_H;
    if (TEMPO_H) tempo.sections.forEach((s, i) => {
      const a = X(s.start), b = X(s.end);
      if (b < 0 || a > width) return;
      ctx.fillStyle = s.color ?? '#5b8cff';
      ctx.globalAlpha = sel.section === i && !inComp ? 0.75 : 0.4;
      ctx.fillRect(a, ty + 1, b - a - 1, TEMPO_H - 2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.font = '11px system-ui, sans-serif';
      ctx.save();
      ctx.beginPath(); ctx.rect(a, ty, b - a - 2, TEMPO_H); ctx.clip();
      ctx.fillText(`${s.label}  ${s.bpm.toFixed(1)}`, Math.max(a, 0) + 4, ty + 17);
      ctx.restore();
    });
    if (TEMPO_H && !tempo.sections.length) {
      ctx.fillStyle = fg;
      ctx.font = '11px system-ui';
      ctx.fillText('no tempo map — using detected beats (Seed from analysis in the toolbar)', 6, ty + 17);
    }

    // waveform + the DAW overview strip (shared with the Plan timeline)
    const wy = RULER_H + TEMPO_H;
    drawWave(ctx, { y: wy, h: WAVE_H, width, T, audio, duration: inComp ? dur : audio?.duration ?? 0,
      pendingMsg: dawFeeds ? 'the DAW mix appears here once it is bounced (leave the DAW stage, or click the mix chip in the top bar)' : undefined });
    if (STEMS_H && project.daw) drawStems(ctx, { y: RULER_H + TEMPO_H + WAVE_H, h: STEMS_H, width, X, tracks: project.daw.tracks });
  }, [width, zoom, scroll, tempo, project.markers, project.cues, dur, audio, sel.section, inP, outP, loopOn, TEMPO_H, WAVE_H, STEMS_H, inComp, cacheVer, project, cueBand, cuePack, cueLabels, timeFormat]);

  // ---- lanes background: beat grid ---------------------------------------------
  useEffect(() => {
    const cv = gridRef.current;
    if (!cv) return; // the graph view
    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = lanesH * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, lanesH);
    const beats = tempo.beatsBetween(scroll, T(width));
    const showBeats = beats.length < width / 4;
    const grid = cssVar('--grid');
    let lastX = -1e9;
    for (const b of beats) {
      if (!b.bar && !showBeats) continue;
      const x = Math.round(X(b.t)) + 0.5;
      if (x - lastX < 9) continue; // keep the grid readable when zoomed out
      lastX = x;
      ctx.strokeStyle = grid;
      ctx.globalAlpha = b.bar ? 0.9 : 0.35;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, lanesH); ctx.stroke();
    }
    // zoomed in far enough: a line per frame
    if (zoom / fps >= 8) {
      ctx.strokeStyle = grid;
      ctx.globalAlpha = 0.3;
      for (let f = Math.floor(scroll * fps); f <= T(width) * fps; f++) {
        const x = Math.round(X(f / fps)) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, lanesH); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    tempo.sections.forEach((s) => {
      const x = Math.round(X(s.start)) + 0.5;
      ctx.strokeStyle = s.color ?? '#5b8cff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, lanesH); ctx.stroke();
      ctx.lineWidth = 1;
    });
    if (GTOP) {
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.fillRect(0, 0, width, GTOP);
    }
    ctx.fillStyle = cssVar('--line');
    for (let i = 1; i <= groupRows; i++) ctx.fillRect(0, i * ROW_H - 1, width, i === groupRows ? 2 : 1);
    for (const r of rows) {
      if (r.t.hidden) {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(0, r.top, width, r.h);
      }
      if (trackSel === r.t.id) {
        ctx.fillStyle = 'rgba(91,140,255,0.06)';
        ctx.fillRect(0, r.top, width, r.ch);
      }
      if (r.open) {
        // dopesheet key rows: slightly darker band + faint separators
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(0, r.top + r.ch, width, r.h - r.ch - r.gh);
        ctx.fillStyle = cssVar('--line');
        ctx.globalAlpha = 0.45;
        for (let k = 1; k < (r.h - r.ch - r.gh) / SUB_H; k++) ctx.fillRect(0, r.top + r.ch + k * SUB_H - 1, width, 1);
        ctx.globalAlpha = 1;
      }
      if (r.gh) {
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(0, r.top + r.h - r.gh, width, r.gh);
        ctx.fillStyle = cssVar('--line');
        ctx.fillRect(0, r.top + r.h - r.gh - 1, width, 1);
      }
      ctx.fillStyle = cssVar('--line');
      ctx.fillRect(0, r.top + r.h - 1, width, 1);
    }
    // past the end of the composition
    if (X(dur) < width) { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(Math.max(0, X(dur)), 0, width, lanesH); }
    if (inP !== null || outP !== null) {
      const a = X(inP ?? 0), b = X(outP ?? dur);
      ctx.fillStyle = loopOn ? 'rgba(255,176,59,0.07)' : 'rgba(255,200,60,0.035)';
      ctx.fillRect(a, 0, b - a, lanesH);
      ctx.fillStyle = 'rgba(255,176,59,0.6)';
      if (inP !== null) ctx.fillRect(Math.round(a), 0, 1, lanesH);
      if (outP !== null) ctx.fillRect(Math.round(b), 0, 1, lanesH);
    }
    if (!inComp) {
      (project.cues ?? []).forEach((cu) => {
        const col = cueColor(cu);
        const x0 = Math.round(X(cu.t)) + 0.5, x1 = isRange(cu) ? Math.round(X(cu.end!)) + 0.5 : x0;
        if (x1 < 0 || x0 > width) return;
        if (x1 > x0) { ctx.fillStyle = col; ctx.globalAlpha = 0.07; ctx.fillRect(x0, 0, x1 - x0, lanesH); }
        ctx.strokeStyle = col; ctx.globalAlpha = 0.6; ctx.setLineDash([3, 3]);
        for (const x of x1 > x0 ? [x0, x1] : [x0]) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, lanesH); ctx.stroke(); }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      });
    }
  }, [width, zoom, scroll, fps, tempo, lanesH, rows, groupRows, project.cues, inP, outP, loopOn, dur, inComp, trackSel, graphMode]);

  // ---- focus a group: zoom to it (and back when leaving) -----------------------------
  const preFocus = useRef<{ zoom: number; scroll: number } | null>(null);
  useEffect(() => {
    const st = store.state;
    if (focus) {
      const sp = groupSpan(project, focus);
      if (!sp) return;
      if (!preFocus.current) preFocus.current = { zoom: st.zoom, scroll: st.scroll };
      const z = Math.max(1, Math.min(600, (width - 80) / Math.max(0.5, sp.b - sp.a)));
      store.set({ zoom: z, scroll: Math.max(0, sp.a - 40 / z) });
      if (store.time < sp.a || store.time >= sp.b) store.seek(sp.a);
    } else if (preFocus.current) {
      store.set(preFocus.current);
      preFocus.current = null;
    }
  }, [focusGroup]);

  // ---- playhead (imperative, no re-render) ----------------------------------------
  useEffect(() => {
    const upd = () => {
      const s = store.state;
      const x = (store.time - s.scroll) * s.zoom;
      const fw = s.zoom / outOf(s).fps; // zoomed in: shade the frame being shown
      playheadRefs.forEach((r) => { if (r.current) { r.current.style.transform = `translateX(${x}px)`; r.current.style.setProperty('--frame-w', `${fw >= 6 ? fw : 0}px`); } });
      // follow during playback
      if (s.playing && (x > width - 40 || x < 0)) store.set({ scroll: Math.max(0, store.time - 20 / s.zoom) });
    };
    upd();
    return store.subscribeTime(upd);
  }, [zoom, scroll, width, fps, graphMode]);

  // ---- wheel: zoom / scroll ---------------------------------------------------------
  useEffect(() => {
    const el = mainRef.current!.parentElement!.parentElement!;
    const onWheel = (e: WheelEvent) => {
      const s = store.state;
      const rect = mainRef.current!.getBoundingClientRect();
      if ((e.target as HTMLElement).closest?.('.popover')) return;
      // Alt + scroll (two-finger trackpad drag / wheel) over a track — its head or its lane: that track's height,
      // Shift too = every track. Fingers down = taller.
      if (e.altKey && lanesRef.current) {
        const y = e.clientY - lanesRef.current.getBoundingClientRect().top;
        const row = rowsRef.current.find((r) => y >= r.top && y < r.top + r.h);
        if (row) {
          e.preventDefault();
          // Shift turns a vertical wheel into a horizontal one on some systems: take whichever axis moved
          const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
          const px = e.deltaMode === 1 ? d * 16 : d;
          // over the track's graph: the graph's height instead (kept as "g:<track>")
          const graph = row.gh > 0 && y >= row.top + row.h - row.gh;
          const ids = !e.shiftKey ? [row.t.id] : graph ? rowsRef.current.filter((r) => r.gh).map((r) => r.t.id) : cur().tracks.map((t) => t.id);
          const key = (id: string) => (graph ? `g:${id}` : id);
          setTrackH((curH) => {
            const next = { ...curH };
            const h = Math.max(graph ? GRAPH_MIN : ROW_MIN, Math.min(graph ? GRAPH_MAX : ROW_MAX, (curH[key(row.t.id)] ?? (graph ? GRAPH_H : ROW_H)) - px * 0.5));
            for (const id of ids) next[key(id)] = h;
            clearTimeout(saveH.current);
            saveH.current = setTimeout(() => saveTrackH(Object.fromEntries(Object.entries(next).map(([k, v]) => [k, Math.round(v)]))), 300);
            return next;
          });
          return;
        }
      }
      if (e.clientX < rect.left) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const mx = e.clientX - rect.left;
        const tm = mx / s.zoom + s.scroll;
        const z = Math.max(1, Math.min(maxZoom(outOf(s).fps), s.zoom * wheelZoom(e.deltaY, 0.0015)));
        store.set({ zoom: z, scroll: Math.max(0, tm - mx / z) });
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.clientY - rect.top < TOP_H || (e.target as HTMLElement).closest?.('.tl-lyrics')) {
        e.preventDefault();
        const d = (e.deltaX || e.deltaY) / s.zoom;
        store.set({ scroll: Math.max(0, Math.min(store.duration - Math.min(2, 200 / s.zoom), s.scroll + d)) });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---- top interactions ---------------------------------------------------------------
  /** the tiny cue editor (a click on a cue) */
  const [cueEd, setCueEd] = useState<{ id: string; x: number; y: number } | null>(null);
  /** the cue under (x, y) in the ruler: its diamonds and a range's tips first, then a range's bar or its label — the
   *  topmost first; expanded, only the cues on the row under y */
  const cueHit = (x: number, y: number): { cue: Cue; part: 'start' | 'end' | 'body' } | undefined => {
    if (inComp || y >= RULER_H || (cueBand && y >= cueBand)) return undefined;
    const row = Math.floor(y / CUE_ROW_H);
    const cues = cueDrawOrder(cueList).reverse().filter((cu) => !cueBand || cuePack.row.get(cu.id) === row);
    const ry = y - (cueBand ? row * CUE_ROW_H : 0);
    for (const cue of cues) {
      if (!isRange(cue)) { if (Math.abs(X(cue.t) - x) < 7 && ry < 17) return { cue, part: 'start' }; continue; }
      if (ry > 11) continue;
      if (Math.abs(X(cue.t) - x) < 5) return { cue, part: 'start' };
      if (Math.abs(X(cue.end!) - x) < 5) return { cue, part: 'end' };
    }
    for (const cue of cues) {
      if (!isRange(cue)) continue;
      const lw = cueLabels.get(cue.id)?.w ?? 0;
      if ((ry <= 11 && x > X(cue.t) && x < X(cue.end!)) || (lw && ry > 8 && ry < 21 && x > X(cue.t) && x < X(cue.t) + lw + 7)) return { cue, part: 'body' };
    }
    return undefined;
  };
  const onTopDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const rect = topRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const t = T(x);
    const inTempo = y >= RULER_H && y < RULER_H + TEMPO_H;
    const abHit = y < RULER_H ? ((inP !== null && Math.abs(X(inP) - x) < 6) ? 'inPoint' : (outP !== null && Math.abs(X(outP) - x) < 6) ? 'outPoint' : null) : null;
    if (abHit && e.button === 0) {
      let which: 'inPoint' | 'outPoint' = abHit;
      const move = (ev: MouseEvent) => {
        const nt = +Math.max(0, Math.min(dur, snap(T(ev.clientX - rect.left), undefined, ev.altKey))).toFixed(3);
        const s = store.state;
        // dragging A past B (or B past A) swaps them
        const other = which === 'inPoint' ? s.outPoint : s.inPoint;
        if (other !== null && (which === 'inPoint' ? nt > other : nt < other)) which = which === 'inPoint' ? 'outPoint' : 'inPoint';
        store.set({ [which]: nt } as any);
        store.seek(nt);
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      return;
    }
    const hit = cueHit(x, y);
    if (hit && e.button === 0) {
      // drag a diamond (a range's: that end) or a range's band (the whole range) — free, Shift snaps; a click opens the editor
      const { cue, part } = hit;
      const sx = e.clientX, t0 = T(x), from = part === 'end' ? cue.end! : cue.t;
      let moved = false;
      const move = (ev: MouseEvent) => {
        if (!moved && Math.abs(ev.clientX - sx) < 3) return;
        moved = true;
        const raw = Math.max(0, from + T(ev.clientX - rect.left) - t0);
        const nt = ev.shiftKey ? magnet(raw) : raw;
        if (part === 'body' || !isRange(cue)) moveCue(cue.id, nt); else moveCueEdge(cue.id, part, nt);
        store.seek(nt);
      };
      const up = () => {
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
        if (!moved) setCueEd({ id: cue.id, x: rect.left + X(part === 'end' ? cue.end! : cue.t), y: rect.top + RULER_H });
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      return;
    }
    // the tempo map is edited on the main timeline (a comp shows it shifted, read-only)
    if (inTempo && project.tempo.length && !inComp) {
      // boundary drag?
      const bi = project.tempo.findIndex((s, i) => i > 0 && Math.abs(X(s.start) - x) < 5);
      if (bi > 0) {
        const move = (ev: MouseEvent) => {
          const nt = magnet(T(ev.clientX - rect.left), undefined, ev.altKey);
          store.edit((p) => {
            const lo = p.tempo[bi - 1].start + 0.1, hi = p.tempo[bi].end - 0.1;
            const v = +Math.max(lo, Math.min(hi, nt)).toFixed(3);
            p.tempo[bi].start = v;
            p.tempo[bi - 1].end = v;
          }, `tempo-boundary-${bi}`);
        };
        const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        return;
      }
      const i = project.tempo.findIndex((s) => t >= s.start && t < s.end);
      if (i >= 0) store.set({ sel: { section: i } });
      if (e.detail === 2 && i >= 0) {
        store.edit((p) => {
          const cs = p.tempo[i];
          const at = +magnet(t).toFixed(3);
          if (at <= cs.start + 0.1 || at >= cs.end - 0.1) return;
          p.tempo.splice(i + 1, 0, { ...cs, start: at, label: `${cs.label}b` });
          cs.end = at;
        });
      }
      return;
    }
    // scrub
    store.seek(snap(t, undefined, e.altKey));
    const move = (ev: MouseEvent) => store.seek(Math.max(0, T(ev.clientX - rect.left)));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const onTopMove = (e: React.MouseEvent) => {
    const rect = topRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const ch = cueHit(x, y);
    if (ch) { topRef.current!.style.cursor = ch.part === 'body' ? 'grab' : 'ew-resize'; return; }
    const onCue = y < RULER_H && ((inP !== null && Math.abs(X(inP) - x) < 6) || (outP !== null && Math.abs(X(outP) - x) < 6));
    if (onCue) { topRef.current!.style.cursor = 'ew-resize'; return; }
    const inTempo = y >= RULER_H && y < RULER_H + TEMPO_H && !inComp;
    const onBoundary = inTempo && project.tempo.some((s, i) => i > 0 && Math.abs(X(s.start) - x) < 5);
    topRef.current!.style.cursor = onBoundary ? 'col-resize' : inTempo ? 'pointer' : 'text';
  };

  // ---- insertion line / drop ghost (shared by clip drags and media drops) ----------------------------------------
  const [ghost, setGhost] = useState<{ zone: Zone; a: number; b: number; label: string; ok: boolean; replace?: string } | null>(null);
  const laneY = (clientY: number) => clientY - lanesRef.current!.getBoundingClientRect().top;
  // ripple drag: the clips that follow along (outlined)
  const [rippling, setRippling] = useState<Set<string> | null>(null);
  const editMode = useStore((s) => s.editMode);
  const isolate = useStore((s) => s.isolate);
  const matching = useStore((s) => !!s.matchPick);
  /** pressing on any other item brings the full composition back */
  /** "Match shot" is waiting for the reference: this click picks it (true = the click was used) */
  const pickMatch = (e: React.MouseEvent, id: string) => {
    const pick = store.state.matchPick;
    if (!pick || e.button !== 0) return false;
    const targets = pick.ids;
    e.stopPropagation();
    e.preventDefault();
    if (targets.includes(id)) { toast('That clip is being matched: click the clip to match it to'); return true; }
    store.set({ matchPick: null });
    void matchShot(targets, id, pick.cut);
    return true;
  };
  const leaveIsolation = (e: React.MouseEvent, id?: string) => { if (e.button === 0 && isolate && isolate !== id) exitIsolation(); };

  // ---- clip drag: time (snapping) + track (vertical; onto a boundary = new track there) ------------------------------
  const onClipDown = (e: React.MouseEvent, l: Layer, mode: 'move' | 'l' | 'r', dupDone = false) => {
    e.stopPropagation();
    if (e.button !== 0) return; // right-click opens the menu, never drags
    // diamonds on every clip: a drag in a clip's lower half is a box over the keys, the upper half still moves the clip
    if (mode === 'move' && kfView !== 'off' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.detail < 2) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      if (e.clientY > r.top + r.height / 2) { e.preventDefault(); marquee(e, () => store.set({ sel: { layerId: l.id } })); return; }
    }
    // Ctrl/Cmd+click toggles; Shift+click selects a range (on release) — Shift+drag is a ripple edit for that drag
    const shiftHeld = e.shiftKey && !e.ctrlKey && !e.metaKey;
    const shiftSelect = () => { if (!(mode === 'move' && rangeSel(l.id))) toggleLayerSel(l.id); };
    if (e.ctrlKey || e.metaKey) { toggleLayerSel(l.id); return; }
    if (shiftHeld && locked(l)) { shiftSelect(); return; }
    if (e.detail === 2 && mode === 'move') {
      // double-click: open a composition; any other clip is isolated (footage also shows in the Media panel)
      if (l.kind === 'comp' && l.comp) openComp(l.comp, l);
      else if (l.kind === 'audio') openSound(l); // a stem audio opens in the DAW, any other sound in the Wave editor
      else {
        if (l.media) store.set({ mediaSel: l.media });
        isolateClip(l.id, T(e.clientX - lanesRef.current!.getBoundingClientRect().left));
      }
      return;
    }
    if (e.altKey && mode === 'move' && !dupDone && !locked(l)) {
      // alt-drag: copies (of the whole selection when the grabbed clip is in it) are made in place and dragged;
      // the originals stay behind
      const picked = selectedLayerIds();
      const src = (picked.length > 1 && picked.includes(l.id) ? picked : [l.id])
        .map((id) => findClip(id)).filter((x): x is Layer => !!x && !x.locked);
      const copies = src.map((x) => cloneLayer(x));
      editCur((d) => { d.layers.push(...(copies as any[])); });
      const grabbed = copies[src.findIndex((x) => x.id === l.id)] ?? copies[0];
      store.set({ sel: { layerId: grabbed.id, layerIds: copies.length > 1 ? copies.map((x) => x.id) : undefined } });
      onClipDown(e, grabbed, 'move', true);
      return;
    }
    const c = cur(store.state.project); // fresh: copies may just have been added
    const multi = selectedLayerIds();
    const together = mode === 'move' && multi.length > 1 && multi.includes(l.id);
    if (!together && !shiftHeld) store.set({ sel: { layerId: l.id } });
    if (locked(l)) return;
    const sx = e.clientX;
    const orig = { start: l.start, end: l.end, offset: typeof l.params.offset === 'number' ? l.params.offset : 0 };
    const tIndex = (id?: string) => c.tracks.findIndex((t) => t.id === id);
    const merge = `clip-${mode}-${l.id}-${Date.now()}`;
    let lastDt = 0;
    let pendingGap: number | null = null;
    let moved = false;
    const ripple = store.state.editMode === 'ripple' || shiftHeld;
    if (together) {
      // several selected clips move as one (snapping on the grabbed clip, keys follow; tracks shift by the same rows);
      // ripple: everything after the earliest of them follows in time (on its own track)
      const selIds = new Set(multi);
      const sel0 = c.layers.filter((x) => selIds.has(x.id));
      const minStart = Math.min(...sel0.map((x) => x.start));
      const ids = ripple ? new Set([...selIds, ...rippleSet(c, minStart, selIds)]) : selIds;
      if (ripple) setRippling(ids);
      const idx0 = new Map(sel0.map((x) => [x.id, tIndex(x.track)]));
      const lo = Math.min(...idx0.values()), hi = Math.max(...idx0.values());
      const grab = tIndex(l.track);
      const move = (ev: MouseEvent) => {
        if (!moved && Math.abs(ev.clientX - sx) < 2 && Math.abs(laneY(ev.clientY) - laneY(e.clientY)) < 3) return;
        moved = true;
        let dt = (ev.clientX - sx) / zoom;
        dt = snap(orig.start + dt, ids, ev.altKey) - orig.start;
        dt = Math.max(-minStart, dt);
        if (ripple) dt = rippleClamp(c, ids, dt);
        dt = onFrame(dt, fps);
        const shift = dt - lastDt;
        lastDt = dt;
        const z = zoneAt(laneY(ev.clientY), rows, c.tracks.length);
        const over = z?.kind === 'track' ? tIndex(z.id) : grab;
        const dRow = Math.max(-lo, Math.min(c.tracks.length - 1 - hi, over - grab));
        editCur((d) => d.layers.forEach((x) => {
          if (!ids.has(x.id) || x.locked) return;
          x.start = +(x.start + shift).toFixed(4);
          x.end = +(x.end + shift).toFixed(4);
          shiftClipKeys(x as any, shift);
          const ti = idx0.has(x.id) ? idx0.get(x.id)! + dRow : -1;
          if (d.tracks[ti] && !d.tracks[ti].locked && fitsTrack(x, d.tracks[ti])) x.track = d.tracks[ti].id;
        }), merge);
      };
      const up = () => { setRippling(null); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); if (!moved && shiftHeld) shiftSelect(); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      return;
    }
    // ripple: clips after this one (every track) follow — a move shifts what starts at/after it, a trim what starts
    // after its end; they never run back into clips that stay
    const self = new Set([l.id]);
    const after = ripple ? rippleSet(c, orig.start, self, mode === 'move') : new Set<string>();
    if (ripple && after.size) setRippling(after);
    const sp = playRate(l);
    let lastShift = 0; // how far the followers have been moved so far
    const moveFollowers = (d: Parameters<Parameters<typeof editCur>[0]>[0], to: number) => { shiftClips(d, after, to - lastShift); lastShift = to; };
    const remapped = isRemapped(l); // trims leave a time remap's keys (and so the picture at each moment) where they are
    let lastCut = 0; // ripple head trim of a remapped clip: how far its time keys have moved up so far
    // as the clip was when grabbed: where its source runs out / begins, and how far the edges may be pulled
    const { media } = store.state, project = viewNow();
    const srcLen = footageLen(l, project, media);
    const rate = sp > 0 ? sp : 1;
    const srcStart = srcLen !== null && orig.offset > 0 ? l.start - onFrame(orig.offset / rate, fps) : null;
    const limits = trimLimits(l, project, media);
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) < 2 && Math.abs(laneY(ev.clientY) - laneY(e.clientY)) < 3) return;
      moved = true;
      let dt = (ev.clientX - sx) / zoom;
      if (mode === 'move') {
        const skip = new Set([l.id, ...after]);
        dt = Math.max(-orig.start, snapSpan(orig.start + dt, orig.end + dt, skip, ev.altKey) - orig.start);
        const z0 = zoneAt(laneY(ev.clientY), rows, c.tracks.length);
        // audio clips stay among the audio tracks, the others among the video ones (a gap between the two is theirs only on its own side)
        const z = z0?.kind === 'track' && !fitsTrack(l, trackById.get(z0.id)) ? null : z0;
        // hard to overlap a neighbour on the target track (Alt / snap off = free)
        if (store.state.snap && !ev.altKey && !ripple) dt = Math.max(-orig.start, resistOverlap(c.layers, z?.kind === 'track' ? z.id : l.track, skip, orig.start, orig.end, dt, 36 / zoom));
        if (ripple) dt = rippleClamp(c, skip, dt);
        dt = onFrame(dt, fps);
        const shift = dt - lastDt;
        lastDt = dt;
        pendingGap = z?.kind === 'gap' ? z.index : null;
        setGhost(z?.kind === 'gap' ? { zone: z, a: orig.start + dt, b: orig.end + dt, label: 'new track', ok: true } : null);
        editCur((d) => {
          const x = d.layers.find((y) => y.id === l.id)!;
          x.start = +(orig.start + dt).toFixed(4);
          x.end = +(orig.end + dt).toFixed(4);
          shiftClipKeys(x as any, shift);
          if (z?.kind === 'track' && z.id !== x.track && !d.tracks.find((t) => t.id === z.id)?.locked) x.track = z.id;
          if (ripple) moveFollowers(d, dt);
        }, merge);
      } else {
        editCur((d) => {
          const x = d.layers.find((y) => y.id === l.id)!;
          const hasIn = hasInPoint(x) && !remapped;
          const skip = new Set([l.id, ...after]);
          if (mode === 'l') {
            // trimming the head moves the in-point too, so the picture stays where it was (footage / comps)
            const ns = Math.max(0, limits.minStart, Math.min(orig.end - 1 / fps, snapTrim(orig.start + dt, srcStart, skip, ev.altKey)));
            if (ripple) {
              // ripple head trim: the clip keeps its place and loses (or gains) the time at its head; what follows
              // closes up behind it
              let cut = ns - orig.start;
              cut = onFrame(-rippleClamp(c, after, -cut, self), fps);
              x.start = orig.start;
              x.end = +(orig.end - cut).toFixed(4);
              if (hasIn) x.params.offset = +Math.max(0, orig.offset + cut * sp).toFixed(4);
              if (remapped) { x.params.time = shiftKeys({ time: x.params.time }, lastCut - cut).time; lastCut = cut; }
              moveFollowers(d, -cut);
            } else {
              x.start = ns;
              if (hasIn) x.params.offset = +Math.max(0, orig.offset + (ns - orig.start) * sp).toFixed(4);
            }
          } else {
            let ne = Math.max(orig.start + 1 / fps, Math.min(limits.maxEnd, snapTrim(orig.end + dt, srcLen === null ? null : orig.start + srcLen, skip, ev.altKey)));
            if (ripple) {
              const delta = onFrame(rippleClamp(c, after, ne - orig.end, self), fps);
              ne = +(orig.end + delta).toFixed(4);
              moveFollowers(d, delta);
            }
            x.end = ne;
          }
        }, merge);
      }
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setGhost(null);
      setRippling(null);
      if (!moved && shiftHeld) shiftSelect();
      if (pendingGap !== null) {
        const at = pendingGap;
        editCur((d) => {
          const x = d.layers.find((y) => y.id === l.id);
          if (!x) return;
          const t = newTrack(d as Container, undefined, isAudioClip(x) ? 'audio' : undefined);
          d.tracks.splice(insertIndex(d as Container, t.kind, at), 0, t);
          x.track = t.id;
        }, merge);
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- fade handles: the small squares on the top edge drag the fade length (the full-height grips trim) ----------
  const onFadeDown = (e: React.MouseEvent, l: Layer, which: 'in' | 'out') => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    store.set({ sel: { layerId: l.id } });
    if (locked(l) || lockedBy(l)) return;
    const rect = lanesRef.current!.getBoundingClientRect();
    const merge = `fade-${which}-${l.id}-${Date.now()}`;
    const move = (ev: MouseEvent) => {
      const t = snap(T(ev.clientX - rect.left), l.id, ev.altKey);
      editCur((d) => {
        const x = d.layers.find((y) => y.id === l.id);
        if (!x) return;
        const len = x.end - x.start;
        if (which === 'in') x.fadeIn = +Math.max(0, Math.min(len - x.fadeOut, t - x.start)).toFixed(3);
        else x.fadeOut = +Math.max(0, Math.min(len - x.fadeIn, x.end - t)).toFixed(3);
      }, merge);
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- transitions: the band across a cut (body = roll the cut, ends = each side's length; Shift = both sides) -------
  const onTransDown = (e: React.MouseEvent, l: Layer, part: 'body' | 'a' | 'b') => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    store.set({ sel: { trans: l.id } });
    const from = prevClip(c.layers, l);
    if (!from || !l.trans || locked(l) || locked(from)) return;
    const rect = lanesRef.current!.getBoundingClientRect();
    const sx = e.clientX;
    const cut0 = l.start;
    const merge = `trans-${part}-${l.id}-${Date.now()}`;
    const skip = new Set([l.id, from.id]);
    let moved = false;
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) < 2) return;
      moved = true;
      if (part === 'body') {
        (ev.shiftKey ? rippleCut : rollCut)(l.id, snap(cut0 + (ev.clientX - sx) / zoom, skip, ev.altKey), merge); // Shift: ripple the right side
        return;
      }
      const t = snap(T(ev.clientX - rect.left), skip, ev.altKey);
      const room = transRoom(cur().layers, cur().layers.find((x) => x.id === l.id)!);
      editTransition(l.id, (tr) => {
        const v = part === 'a' ? cut0 - t : t - cut0;
        if (ev.shiftKey) {
          const both = Math.max(0, Math.min(v, room.a, room.b));
          tr.a = both;
          tr.b = both;
        } else if (part === 'a') tr.a = Math.max(0, Math.min(room.a, v));
        else tr.b = Math.max(0, Math.min(room.b, v));
      }, merge);
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const onEdgeDown = (e: React.MouseEvent, l: Layer) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    if (e.detail === 2) { addTransition(l.id); return; }
    store.set({ sel: { trans: l.id } }); // click: the transition panel for this cut (add one there)
    // drag: roll the cut — the left clip's end and the right clip's start move together, the total stays the same
    const from = prevClip(c.layers, l);
    if (!from || locked(l) || locked(from)) return;
    const sx = e.clientX, cut0 = l.start;
    const merge = `roll-${l.id}-${Date.now()}`;
    const skip = new Set([l.id, from.id]);
    let moved = false;
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) < 3) return;
      moved = true;
      (ev.shiftKey ? rippleCut : rollCut)(l.id, snap(cut0 + (ev.clientX - sx) / zoom, skip, ev.altKey), merge);
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const wins = transWindows(c.layers);

  /** Shift+click: select every clip between the previously selected one and this one, in time order */
  const rangeSel = (id: string): boolean => {
    const anchor = store.state.sel.layerId;
    if (!anchor || anchor === id) return false;
    const order = rowsRef.current.flatMap((r) => r.clips).sort((a, b) => a.start - b.start || a.end - b.end);
    const i = order.findIndex((x) => x.id === anchor), j = order.findIndex((x) => x.id === id);
    if (i < 0 || j < 0) return false;
    const ids = order.slice(Math.min(i, j), Math.max(i, j) + 1).map((x) => x.id);
    store.set({ sel: { layerId: id, layerIds: ids } });
    return true;
  };

  const toggleLayerSel = (id: string) => {
    const cs = selectedLayerIds();
    const next = cs.includes(id) ? cs.filter((x) => x !== id) : [...cs, id];
    store.set({ sel: next.length ? { layerId: next[next.length - 1], layerIds: next } : {} });
  };

  // ---- media panel → timeline (HTML5 drag & drop) ----------------------------------------------------------------
  const dropAt = (e: { clientX: number; clientY: number; altKey: boolean; target: EventTarget }, from?: Src | null) => {
    const src = from ?? dragSrc;
    if (!src) return null;
    const rect = lanesRef.current!.getBoundingClientRect();
    // Alt means "replace" here, so snapping stays on
    const t = +Math.max(0, snap(T(e.clientX - rect.left))).toFixed(3);
    const [a, b] = srcSpan(src, t);
    const zone = zoneAt(e.clientY - rect.top, rows, c.tracks.length);
    // Alt over a clip: replace its source instead of adding a clip
    const under = e.altKey ? (e.target as HTMLElement).closest<HTMLElement>('[data-layer]')?.dataset.layer : undefined;
    return { src, a, b, zone, under };
  };
  const onLanesDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(DND_SRC)) return;
    const d = dropAt(e);
    if (!d || !d.zone) return;
    e.preventDefault();
    const ok = canPlace(d.src) && (isSound(d.src) || !(d.zone.kind === 'track' && isAudioTrack(trackById.get(d.zone.id))));
    e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    const label = d.src.kind === 'comp' ? `${project.comps?.find((x) => x.id === d.src.id)?.name ?? ''}` : d.src.id;
    setGhost({ zone: d.zone, a: d.a, b: d.b, label, ok, replace: d.under });
  };
  const onLanesDrop = (e: React.DragEvent) => {
    const d = dropAt(e);
    setGhost(null);
    if (!d || !d.zone || !canPlace(d.src)) return;
    if (isSound(d.src)) { e.preventDefault(); placeSound(d.src, d.a, d.zone.kind === 'track' ? d.zone.id : undefined); return; }
    if (d.zone.kind === 'track' && isAudioTrack(trackById.get(d.zone.id))) return;
    e.preventDefault();
    if (d.under && replaceSource(d.under, d.src)) { store.set({ sel: { layerId: d.under } }); return; }
    const l = clipFromSrc(d.src, d.a, d.b);
    if (!l) return;
    if (d.zone.kind === 'gap') placeClip(l, { newTrackAt: d.zone.index });
    else placeClip(l, { track: d.zone.id });
  };

  // ---- files from outside (desktop, another window) → media + clips in one drop -------------------------------------
  /** anywhere on the timeline takes them: over the tracks they go where pointed; elsewhere the track is picked for them */
  const fileSpot = (e: React.DragEvent): { spot: DropSpot; zone: Zone | null } => {
    const lanes = lanesRef.current, el = e.target as HTMLElement;
    if (!lanes) return { spot: { t: +store.time.toFixed(3) }, zone: null }; // the graph view: at the playhead
    const rect = lanes.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const t = x >= 0 ? +Math.max(0, snap(T(x))).toFixed(3) : +store.time.toFixed(3); // over the track heads: the playhead
    const head = el.closest<HTMLElement>('[data-track]')?.dataset.track;
    const zone: Zone | null = lanes.contains(el) ? zoneAt(e.clientY - rect.top, rows, c.tracks.length)
      : head ? { kind: 'track', id: head } : el.closest('.droppad') ? zoneAt(Infinity, rows, c.tracks.length) : null; // the pad = below the bottom track
    const replace = e.altKey ? el.closest<HTMLElement>('[data-layer]')?.dataset.layer : undefined;
    return { spot: { t, replace, ...(zone?.kind === 'gap' ? { newTrackAt: zone.index } : zone ? { track: zone.id } : {}) }, zone };
  };
  const onFileDragOver = (e: React.DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    // only the types are known until the drop (and some, like .mkv, come without one)
    const types = [...e.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => i.type);
    const ok = !types.length || types.some((x) => !x || x.startsWith('image/') || x.startsWith('video/') || x.startsWith('audio/') || x.includes('zip'));
    e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    const { spot, zone: at } = fileSpot(e);
    const [a, b] = srcSpan({ kind: 'media', id: '' }, spot.t); // lengths aren't known yet: a picture's
    // only sounds: they land on an audio track, so the ghost shows one (the pointed one, else the topmost, else a new one below)
    const sounds = types.length > 0 && types.every((x) => x.startsWith('audio/'));
    const audio = c.tracks.filter(isAudioTrack);
    const zone: Zone | null = !sounds ? at : at?.kind === 'track' && isAudioTrack(trackById.get(at.id)) ? at : audio.length ? { kind: 'track', id: audio[audio.length - 1].id } : rows.length ? { kind: 'gap', index: rows[rows.length - 1].index, y: rows[rows.length - 1].top + rows[rows.length - 1].h } : at;
    const label = !ok ? 'not something to import' : sounds ? (types.length > 1 ? `${types.length} sounds` : 'new sound') : types.length && types.every((x) => x.includes('zip')) ? 'import — song, stems…' : types.length > 1 ? `${types.length} files` : types[0]?.startsWith('video/') ? 'new video' : 'new picture';
    setGhost(zone ? { zone, a, b, label, ok, replace: sounds ? undefined : spot.replace } : null);
  };
  const onFileDrop = (e: React.DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    setGhost(null);
    const files = clipboardMedia(e.dataTransfer);
    const { spot, zone } = fileSpot(e);
    // sounds become audio clips, like pictures and videos become clips: on the audio track pointed at, else on a free one
    // (or a new one). Zips (stems, songs…) can't be clips: the Import panel takes them and asks what they are
    const onAudio = zone?.kind === 'track' && isAudioTrack(trackById.get(zone.id));
    // folders (stems) are read from the event itself; what is left are the loose files
    const dirs = takeFolders(e.dataTransfer, { spot: { at: spot.t, track: onAudio && zone?.kind === 'track' ? zone.id : undefined } });
    const others = [...e.dataTransfer.files].filter((f) => !files.includes(f) && !dirs.has(f.name));
    const sounds = others.filter((f) => classify(f) === 'audio');
    const rest = others.filter((f) => !sounds.includes(f));
    if (sounds.length) importFiles(sounds, { sound: { at: spot.t, track: onAudio && zone?.kind === 'track' ? zone.id : undefined } });
    if (rest.length) importFiles(rest, { spot: { at: spot.t, track: onAudio && zone?.kind === 'track' ? zone.id : undefined } }); // (a zip of stems can become one clip here)
    if (files.length) void addFilesToTimeline(files, onAudio ? { t: spot.t } : spot);
  };

  // ---- group clips: drag = move members (and keys) in time; vertical = change group row; dbl-click = focus ----
  const onGroupDown = (e: React.MouseEvent, g: Group) => {
    e.stopPropagation();
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    store.set({ sel: { groupId: g.id } });
    if (e.detail === 2) { store.set({ focusGroup: focusGroup === g.id ? null : g.id }); return; }
    const sp = groupSpan(project, g);
    if (!sp) return;
    const sx = e.clientX, sy = e.clientY, row0 = g.row ?? 0;
    const ids = new Set(g.layerIds);
    let lastDt = 0;
    const move = (ev: MouseEvent) => {
      let dt = (ev.clientX - sx) / zoom;
      dt = onFrame(Math.max(-sp.a, snapSpan(sp.a + dt, sp.b + dt, ids, ev.altKey) - sp.a), fps);
      const shift = dt - lastDt;
      lastDt = dt;
      const row = Math.max(0, Math.min(groupRows, row0 + Math.round((ev.clientY - sy) / ROW_H)));
      store.edit((p) => shiftGroup(p, g.id, shift, row), `group-move-${g.id}`);
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  /** a diamond on a clip: every param keyed at that time. Shift/Ctrl adds or removes them, so that keys of several clips move together */
  const onKeyDown = (e: React.MouseEvent, l: Layer, kt: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (IS_MAC && e.ctrlKey) return;
    const only = kfView === 'prop' && curProp ? rowPath(l, curProp) : undefined;
    const refs: KeyRef[] = layerTracks(l).filter((tr) => !only || tr.path === only).flatMap((tr) => tr.keys.filter((k) => Math.abs(k.t - kt) < 1e-3).map((k) => ({ layer: l.id, path: tr.path, t: k.t })));
    pickKeys(e, refs, kt, l.id);
  };

  // "place footage" mode: the source follows the pointer as a ghost; a click places it (Shift keeps placing)
  const placing = useStore((s) => s.placing);
  const placeDrag = useRef(false); // dragging out the length of the clip being placed
  const onPlaceMove = (e: React.MouseEvent) => {
    if (!placing || placeDrag.current) return;
    const d = dropAt(e, placing);
    if (!d || !d.zone) { setGhost(null); return; }
    const label = d.src.kind === 'comp' ? `${project.comps?.find((x) => x.id === d.src.id)?.name ?? ''}` : d.src.id;
    setGhost({ zone: d.zone, a: d.a, b: d.b, label, ok: canPlace(d.src), replace: d.under });
  };
  const onPlaceDown = (e: React.MouseEvent) => {
    if (!placing || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const d = dropAt(e, placing);
    if (!d || !d.zone || !canPlace(d.src)) { setGhost(null); return; }
    const zone = d.zone, src = d.src, under = d.under, keep = e.shiftKey;
    const x0 = e.clientX;
    const rect = lanesRef.current!.getBoundingClientRect();
    // click = the source's natural length; click and drag to the right = the length you drag out (videos / comps stop at their own length)
    const natural = srcSpan(src, d.a)[1];
    const limit = src.kind === 'comp' || mediaById(src.id)?.kind === 'video' ? natural : Infinity;
    let b = d.b, dragged = false;
    placeDrag.current = true;
    const label = src.kind === 'comp' ? `${project.comps?.find((x) => x.id === src.id)?.name ?? ''}` : src.id;
    const move = (ev: MouseEvent) => {
      if (!dragged && Math.abs(ev.clientX - x0) < 4) return;
      dragged = true;
      const t = +Math.max(0, snap(T(ev.clientX - rect.left))).toFixed(3);
      b = Math.min(limit, Math.max(d.a + 1 / fps, t));
      setGhost({ zone, a: d.a, b, label, ok: true });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setGhost(null);
      placeDrag.current = false;
      if (!store.state.placing) return; // Esc during the drag cancels
      if (isSound(src)) placeSound(src, d.a, zone.kind === 'track' ? zone.id : undefined);
      else if (!dragged && under && replaceSource(under, src)) store.set({ sel: { layerId: under } });
      else {
        const l = clipFromSrc(src, d.a, dragged ? b : d.b);
        if (l) { if (zone.kind === 'gap') placeClip(l, { newTrackAt: zone.index }); else placeClip(l, { track: zone.id }); }
      }
      if (!keep) store.set({ placing: null });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const onLaneDown = (e: React.MouseEvent) => {
    if (e.button === 0) marquee(e);
  };
  /** drag a box over the lanes: it picks clips and keys. `onClick`: what a press that didn't move does instead */
  const marquee = (e: React.MouseEvent, onClick?: () => void) => {
    const rect = mainRef.current!.getBoundingClientRect();
    const lane = lanesRef.current!.getBoundingClientRect();
    const x0 = e.clientX - lane.left, y0 = e.clientY - lane.top;
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const alt = e.altKey;
    // a click on a track's empty space targets that track (new clips go there)
    const z = zoneAt(laneY(e.clientY), rows, c.tracks.length);
    const click = () => {
      store.set({ sel: {}, keySel: [], ...(z?.kind === 'track' ? { trackSel: z.id } : {}) });
      store.seek(snap(T(x0 + lane.left - rect.left), undefined, alt));
    };
    let b = { x0, y0, x1: x0, y1: y0 };
    let dragged = false;
    const move = (ev: MouseEvent) => {
      b = { x0, y0, x1: ev.clientX - lane.left, y1: ev.clientY - lane.top };
      if (!dragged && Math.abs(b.x1 - x0) < 4 && Math.abs(b.y1 - y0) < 4) return;
      dragged = true;
      setBox(b);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setBox(null);
      if (!dragged) { (onClick ?? click)(); return; }
      // marquee: every clip the box touches (Shift/Ctrl/⌘ adds to the selection)
      const [xa, xb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)];
      const [ya, yb] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
      const hit: string[] = [];
      for (const r of rowsRef.current) {
        if (r.top + r.ch < ya || r.top > yb) continue;
        for (const l of r.clips) if (X(l.end) >= xa && X(l.start) <= xb) hit.push(l.id);
      }
      const next = add ? [...new Set([...selectedLayerIds(), ...hit])] : hit;
      // the keys of the open key rows the box touches come along: they can then be moved / eased / deleted together
      const keys = keysInBox(xa, xb, ya, yb);
      const keySel = add ? [...liveSel().filter((k) => !keys.some((h) => sameKey(h, k))), ...keys] : keys;
      store.set({ keySel, sel: next.length ? { layerId: next[next.length - 1], layerIds: next } : keys[0] ? { layerId: keys[0].layer } : {} });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- dopesheet: pick / drag keys, box-select on the key rows, right-click menu ------------------------------------
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [keyMenu, setKeyMenu] = useState<{ x: number; y: number } | null>(null);
  const liveSel = () => store.state.keySel.filter((k) => cur().layers.some((x) => x.id === k.layer));

  /** keys whose diamond the box (lane coordinates) touches, over every open key row */
  const keysInBox = (xa: number, xb: number, ya: number, yb: number): KeyRef[] => {
    const hits: KeyRef[] = [];
    for (const r of rowsRef.current) r.keyRows.forEach((kr, i) => {
      const top = r.top + r.ch + i * SUB_H;
      if (top + SUB_H < ya || top > yb) return;
      for (const k of kr.keys) if (X(k.k.t) + 5 >= xa && X(k.k.t) - 5 <= xb) hits.push({ layer: k.layer, path: kr.path, t: k.k.t });
    });
    // with diamonds on every clip, a box over a track's clips picks theirs too
    if (kfView !== 'off') for (const r of rowsRef.current) {
      if (r.top + r.ch < ya || r.top > yb) continue;
      for (const l of r.clips) {
        const only = kfView === 'prop' && curProp ? rowPath(l, curProp) : undefined;
        const at = diamonds(l, isSelLayer(l.id)).filter((t) => X(t) + 5 >= xa && X(t) - 5 <= xb);
        if (!at.length) continue;
        for (const tr of layerTracks(l)) if (!only || tr.path === only) for (const k of tr.keys) {
          const ref = { layer: l.id, path: tr.path, t: k.t };
          if (at.includes(k.t) && !hits.some((h) => sameKey(h, ref))) hits.push(ref);
        }
      }
    }
    return hits;
  };

  const onDKeyDown = (e: React.MouseEvent, layerId: string, path: string, kt: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (IS_MAC && e.ctrlKey) return; // ctrl-click is a right-click on macOS: the context menu handles it
    pickKeys(e, [{ layer: layerId, path, t: kt }], kt);
  };

  /** where a dragged key would snap, drawn as a line over the lanes */
  const [snapLine, setSnapLine] = useState<number | null>(null);
  /**
   * snapping for one key drag: to the other keyframes on screen first (diamonds, key rows, graphs), then to what
   * everything else snaps to. `moving` keys don't count, unless copies move (`dup`) and they stay behind.
   */
  const keySnap = (moving: KeyRef[], dup: boolean, own?: string) => {
    const seen: KeyRef[] = [];
    // the graph view: what is drawn there
    if (graphMode) for (const tr of graphTracks) for (const kr of tr.rows) if (store.state.viewGraph.includes(graphId(tr.id, kr.path))) seen.push(...kr.keys.map((k) => ({ layer: k.layer, path: kr.path, t: k.k.t })));
    for (const r of graphMode ? [] : rowsRef.current) {
      for (const kr of [...r.keyRows, ...r.graph]) seen.push(...kr.keys.map((k) => ({ layer: k.layer, path: kr.path, t: k.k.t })));
      for (const l of r.clips) {
        const at = diamonds(l, isSelLayer(l.id));
        if (!at.length) continue;
        const only = kfView === 'prop' && curProp ? rowPath(l, curProp) : undefined;
        for (const tr of layerTracks(l)) if (!only || tr.path === only) seen.push(...tr.keys.filter((k) => at.includes(k.t)).map((k) => ({ layer: l.id, path: tr.path, t: k.t })));
      }
    }
    const times = seen.filter((r) => X(r.t) >= 0 && X(r.t) <= width && (dup || !moving.some((m) => sameKey(m, r)))).map((r) => r.t);
    return (raw: number, alt: boolean): number => {
      const s = store.state;
      if (!s.snap || alt) { setSnapLine(null); return snap(raw, own, alt); }
      let near: number | undefined, d = getSetting('edit.snapPx') / s.zoom;
      for (const t of times) if (Math.abs(t - raw) < d) { d = Math.abs(t - raw); near = t; }
      const out = near ?? snap(raw, own);
      setSnapLine(near !== undefined || magnet(raw, own) !== raw ? out : null);
      return out;
    };
  };

  /**
   * mouse down on keys (`refs`: what the pressed diamond stands for): select them, or add / remove them with Shift/Ctrl,
   * then drag the whole selection. A drag leaves the playhead where it is; a plain click moves it to the key.
   * `own`: a clip whose edges don't snap (its own diamonds).
   */
  const pickKeys = (e: React.MouseEvent, refs: KeyRef[], kt: number, own?: string) => {
    if (!refs.length) return;
    const has = (list: KeyRef[], r: KeyRef) => list.some((k) => sameKey(k, r));
    let selKeys = liveSel();
    const all = refs.every((r) => has(selKeys, r));
    // the clips the keys are on stay selected, so their diamonds stay on screen
    const clipsSel = (keys: KeyRef[]) => {
      const ids = [...new Set(keys.map((k) => k.layer))];
      return ids.length ? { layerId: refs[0].layer, layerIds: ids } : {};
    };
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      selKeys = all ? selKeys.filter((k) => !has(refs, k)) : [...selKeys, ...refs.filter((r) => !has(selKeys, r))];
      store.set({ keySel: selKeys, sel: clipsSel(selKeys) });
      return;
    }
    if (!all) selKeys = refs;
    store.set({ keySel: selKeys, sel: clipsSel(selKeys) });
    let drag: ReturnType<typeof keyDrag> | undefined;
    let moved = false;
    const sx = e.clientX;
    const merge = `dkeys-${Date.now()}`;
    // alt-drag: duplicate (a copy stays behind). Alt is taken, so snapping stays on for this drag.
    const dup = e.altKey;
    let snapKey: ReturnType<typeof keySnap> | undefined;
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) < 3) return;
      moved = true;
      const raw = kt + (ev.clientX - sx) / store.state.zoom;
      // snap the grabbed key
      const tgt = Math.max(0, (snapKey ??= keySnap(selKeys, dup, own))(raw, ev.altKey && !dup));
      store.set({ keySel: (drag ??= keyDrag(selKeys, dup, merge))(tgt - kt) });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setSnapLine(null);
      if (!moved) store.seek(kt);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const onTrackDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const lane = (e.currentTarget as HTMLElement).closest('.tl-lanes')!.getBoundingClientRect();
    const x0 = e.clientX - lane.left, y0 = e.clientY - lane.top;
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    let b = { x0, y0, x1: x0, y1: y0 };
    const move = (ev: MouseEvent) => {
      b = { x0, y0, x1: ev.clientX - lane.left, y1: ev.clientY - lane.top };
      setBox(b);
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setBox(null);
      if (Math.abs(b.x1 - b.x0) < 3 && Math.abs(b.y1 - b.y0) < 3) {
        // a click on an empty key row: like the lanes — deselect keys + seek
        if (!add) store.set({ keySel: [] });
        store.seek(snap(T(x0), undefined, ev.altKey));
        return;
      }
      const [xa, xb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)];
      const [ya, yb] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
      const hits = keysInBox(xa, xb, ya, yb);
      const base = add ? liveSel().filter((k) => !hits.some((h) => sameKey(h, k))) : [];
      store.set({ keySel: [...base, ...hits], ...(hits[0] ? { sel: { layerId: hits[0].layer } } : {}) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- track heads: reorder (drag), rename (dbl-click), toggles ---------------------------------------------------
  const [dragTrack, setDragTrack] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const toggleTrack = (id: string, key: 'hidden' | 'solo' | 'locked') => editTrack(id, (t) => { t[key] = !t[key] || undefined; });

  const visible = (l: Layer) => X(l.end) > 0 && X(l.start) < width;
  const marks = useIssueMarks(compId ?? null, c.layers);

  // ---- right-click: cues at the exact time under the pointer --------------------------------------
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; t: number; target?: MenuTarget } | null>(null);
  const onContext = (e: React.MouseEvent) => {
    const rect = mainRef.current!.getBoundingClientRect();
    const onHead = (e.target as HTMLElement).closest<HTMLElement>('[data-track]');
    if ((e.clientX < rect.left && !onHead) || (e.target as HTMLElement).closest('input, textarea')) return;
    e.preventDefault();
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-layer], [data-group], [data-shot], [data-line], [data-track]');
    let target: MenuTarget | undefined = el?.dataset.layer ? { kind: 'layer', id: el.dataset.layer } : el?.dataset.group ? { kind: 'group', id: el.dataset.group }
      : el?.dataset.line ? { kind: 'line', id: el.dataset.line } : el?.dataset.track ? { kind: 'track', id: el.dataset.track } : undefined;
    // empty space on a track row: the track
    if (!target && lanesRef.current?.contains(e.target as Node)) {
      const z = zoneAt(laneY(e.clientY), rows, c.tracks.length);
      if (z?.kind === 'track') target = { kind: 'track', id: z.id };
    }
    // keep a multi-selection when right-clicking one of its clips
    if (target?.kind === 'layer' && !isSelLayer(target.id)) store.set({ sel: { layerId: target.id } });
    if (target?.kind === 'group') store.set({ sel: { groupId: target.id } });
    setCtxMenu({ x: e.clientX, y: e.clientY, t: Math.max(0, Math.min(dur, T(Math.max(0, e.clientX - rect.left)))), target });
  };

  const crumbs = trail.map((x) => (x.comp ? project.comps?.find((k) => k.id === x.comp)?.name ?? '?' : 'Main'));

  return (
    <div className={`timeline ${editMode === 'ripple' ? 'ripple-mode' : ''}`} onContextMenu={onContext}
      onDragOver={onFileDragOver} onDrop={onFileDrop} onDragLeave={(e) => { if (isFileDrag(e.dataTransfer) && !e.currentTarget.contains(e.relatedTarget as Node)) setGhost(null); }}>
      <div className="tl-toolbar">
        <span className={`crumb ${inComp ? 'comp-crumb' : 'main-crumb'}`} title={inComp ? (trail.length ? 'the open composition — Esc goes back out' : 'a timeline of its own') : 'the main timeline'}>
          {trail.length ? <button onClick={() => exitComp()} title="back out (Esc)"><L.ArrowLeft /></button> : null}
          {crumbs.map((n, i) => <React.Fragment key={i}><button className="link" onClick={() => exitComp(i)}>{n}</button><span><L.ChevronRight /></span></React.Fragment>)}
          <CompSwitcher />
          {inComp ? <span className="dim">{dur.toFixed(2)}s</span> : null}
        </span>
        <span className="editmodes" title="edit mode">
          <button className={editMode === 'normal' ? 'on' : ''} onClick={() => setEditMode('normal')} title="Normal (V): clips move, trim and delete on their own"><L.MoveHorizontal /></button>
          <button className={editMode === 'ripple' ? 'on' : ''} onClick={() => setEditMode('ripple')} title="Ripple (B): moving, trimming or deleting a clip shifts everything after it, on every track (it never runs into clips that stay)"><L.ArrowRightToLine /></button>
        </span>
        <AddMenu />
        <span className="sep" />
        <div className="viewmenu">
          <button ref={viewBtn} className={viewOpen ? 'on' : ''} onClick={() => setViewOpen(!viewOpen)} title="view: snapping and zoom"><L.ZoomIn /><L.ChevronDown className="caret" /></button>
          {viewOpen ? (
            <Floating opener={viewBtn.current} close={() => setViewOpen(false)} className="popover ctxmenu viewpop">
              <button onClick={() => store.set({ snap: !snapOn })} title="snap clips and the playhead to edges, markers and beats — hold Alt while dragging to turn it off for that drag">{snapOn ? <L.SquareCheck /> : <L.Square />} Snap</button>
              <div className="sep" />
              <button onClick={() => { store.set({ zoom: Math.max(1, (width - 20) / dur), scroll: 0 }); setViewOpen(false); }}><L.Maximize /> Fit to window</button>
              <button onClick={() => zoomBy(1.5)}><L.ZoomIn /> Zoom in <i>ctrl+wheel</i></button>
              <button onClick={() => zoomBy(1 / 1.5)}><L.ZoomOut /> Zoom out</button>
            </Floating>
          ) : null}
        </div>
        <button className={graphMode ? 'on' : ''} onClick={() => store.set({ graphMode: !graphMode })} aria-pressed={graphMode} aria-label="graph view"
          title={graphMode ? 'back to the tracks' : 'graph view: one graph of the keyframed properties, in place of the tracks'}><L.ChartSpline /></button>
        {graphMode ? (
          <button className={graphAuto ? 'on' : ''} onClick={() => store.set({ graphAuto: !graphAuto })} aria-pressed={graphAuto} aria-label="auto fit"
            title={graphAuto ? 'auto fit: the values in view fill the height — Alt + drag or scroll sets it by hand' : 'auto fit is off (the height is set by hand) — click to fit again'}><L.UnfoldVertical /></button>
        ) : null}
        <div className="viewmenu" style={graphMode ? { display: 'none' } : undefined}>
          <button ref={keysBtn} className={keyMode === 'off' && !keysOpen ? '' : 'on'} onClick={() => setKeysOpen(!keysOpen)} title="which keyframes the timeline shows" aria-label="keyframes view">
            {keyMode === 'rows' ? <L.Rows3 /> : <L.Diamond />}<L.ChevronDown className="caret" />
          </button>
          {keysOpen ? (
            <Floating opener={keysBtn.current} close={() => setKeysOpen(false)} className="popover ctxmenu keyspop">
              {([
                ['off', 'Selected clips', 'diamonds on the selected clips only'],
                ['all', 'All keyframes', 'diamonds on every clip'],
                ['prop', `Selected property${propLabel ? ` · ${propLabel}` : ''}`, 'diamonds on every clip for the property last clicked in the Properties panel'],
                ['rows', 'Expand all rows', 'the keyframe rows of every track that has keys'],
              ] as const).map(([m, label, hint]) => (
                <button key={m} title={hint} disabled={m === 'rows' && !keyed.length} onClick={() => setKeyMode(m)}>
                  {keyMode === m ? <L.Check /> : <span className="nocheck" />} {label}
                </button>
              ))}
              {keyMode === 'prop' && !propLabel ? <div className="cat">{curProp ? 'no clip has keys on this property' : 'click a property in Properties'}</div> : null}
            </Floating>
          ) : null}
        </div>
        <AnalyzersMenu />
        {!project.tempo.length && audio && !inComp ? (
          <button className="accent" onClick={() => import('../core/project').then(({ tempoFromAnalysis }) => store.edit((p) => { p.tempo = tempoFromAnalysis(audio.meta); }))}>
            Seed tempo map from analysis
          </button>
        ) : null}
        <span className="sep" />
        <button onClick={() => addTrack(c.tracks.length)} title="new empty video track on top" aria-label="new track"><L.Plus /></button>
        <button onClick={() => store.set({ trackSel: addTrack(c.tracks.filter(isAudioTrack).length, undefined, 'audio') })} title="new audio track (below the video ones): sounds, voices, music — each its own level, pan and effects" aria-label="new audio track"><L.Volume2 /></button>
        <button onClick={() => compact()} title="pack clips onto as few tracks as possible (what you see in the player doesn't change)"><L.FoldVertical /></button>
        {focus ? (
          <span className="crumb" style={{ borderColor: focus.color }}>
            <button onClick={() => store.set({ focusGroup: null })} title="show all clips (Esc)"><L.ArrowLeft /> All</button>
            <span><L.ChevronRight /></span>
            <b style={{ color: focus.color }}>{focus.name}</b>
            <span className="dim">{focus.layerIds.length} clips · timeline filter only — everything still plays</span>
          </span>
        ) : null}
        <span className="grow" />
        {placing ? <span className="placing-hint"><L.MousePointerClick /> Placing <b>{placing.kind === 'comp' ? project.comps?.find((x) => x.id === placing.id)?.name ?? 'composition' : placing.id}</b> — click on a track, drag to set the length (Shift = keep placing, Alt over a clip = replace) · <kbd>Esc</kbd> cancels <button onClick={() => store.set({ placing: null })}><L.X /></button></span> : null}
      </div>
      <div className="tl-top">
        <div className="tl-heads-top" style={{ width: HEAD_W }}>
          <div className={`layer-ticks ${cueBand ? 'tall' : ''}`} style={{ height: RULER_H }}>
            {showCues ? (
              <button className="cue-x" onClick={flipCues} title={cuesOpen ? 'collapse the cues onto one line' : `expand the cues onto rows so none overlap${cuePack.rows > 1 ? ` (${cuePack.rows} rows)` : ''}`}>
                {cuesOpen ? <L.ChevronDown /> : <L.ChevronRight />}
              </button>
            ) : null}
            {([['tempo', 'Tempo map'], ['audio', 'Audio'], ...(dawFeeds ? [['stems', 'DAW stems']] as const : []), ['lyrics', 'Lyrics'], ['plan', 'Plan sections'], ['hiddenTracks', 'Hidden tracks']] as const).map(([k, name]) => (
              <button key={k} className={hid[k] ? 'off' : ''} title={`${hid[k] ? 'show' : 'hide'} ${name}`} onClick={() => flip(k)}>{name[0]}</button>
            ))}
          </div>
          {TEMPO_H ? <div className="rowlabel" style={{ height: TEMPO_H }}>Tempo map{inComp ? <span className="dim">&nbsp;· song</span> : null}</div> : null}
          {WAVE_H ? <div className="rowlabel" style={{ height: WAVE_H, cursor: inComp ? undefined : 'pointer' }} title={inComp ? undefined : dawFeeds ? 'the DAW mix — double-click to open the DAW (double-click a block there to edit its waveform)' : 'the song — double-click to edit it in the Wave editor (right-click the timeline: A–B only)'}
            onDoubleClick={() => { if (inComp) return; if (dawFeeds) openSongDaw(); else void openSong(inP !== null && outP !== null && outP > inP ? { a: inP, b: outP } : undefined); }}>Audio{inComp ? <span className="dim">&nbsp;· from {fmtTime(store.state.audio ? auditionFor(compId!) : 0)}</span> : dawFeeds ? <span className="dim">&nbsp;· DAW mix</span> : null}</div> : null}
          {STEMS_H ? <div className="rowlabel" style={{ height: STEMS_H, cursor: 'pointer' }} title="the DAW's stems, a line per track — double-click to open the DAW" onDoubleClick={() => openSongDaw()}>Stems</div> : null}
        </div>
        <div className="tl-canvas-wrap" ref={mainRef}>
          <canvas ref={topRef} style={{ width, height: TOP_H, display: 'block' }} onMouseDown={onTopDown} onMouseMove={onTopMove} />
          {marks.loose.map((i, n) => (X(i.t1) > 0 && X(i.t0) < width ? <RulerMark key={`ar${i.analyzer}${i.t0}${n}`} i={i} x0={X(i.t0)} x1={X(i.t1)} height={RULER_H} /> : null))}
          <CompareMark zoom={zoom} scroll={scroll} height={TOP_H} grip snap={(v, alt) => snap(v, undefined, alt)} />
            <div className="playhead" ref={playheadRefs[0]} style={{ height: TOP_H }} />
        </div>
      </div>
      {/* one grid row (the grid is toolbar · top · these lanes · tracks): the lyrics lane and the plan lane (P) */}
      <div className="tl-extra">
        {!inComp && !hid.lyrics && project.lyrics?.lines.length ? <LyricsLane lines={project.lyrics.lines} width={width} zoom={zoom} scroll={scroll} sel={sel.lyric} multi={sel.lyricLines} /> : null}
        {!inComp && !hid.plan && project.plan?.timeline?.board.length ? <PlanLane width={width} zoom={zoom} scroll={scroll} /> : null}
      </div>
      <MenuHost />
      {ctxMenu ? <TimelineMenu {...ctxMenu} zoom={zoom} close={() => setCtxMenu(null)} editCue={(id) => setCueEd({ id, x: ctxMenu.x, y: ctxMenu.y })} /> : null}
      {cueEd ? <CueEditor key={cueEd.id} id={cueEd.id} x={cueEd.x} y={cueEd.y} close={() => setCueEd(null)} /> : null}
      {keyMenu ? <KeyMenu {...keyMenu} close={() => setKeyMenu(null)} /> : null}
      <div className="tl-scroll">
        {graphMode ? (
          <GraphView tracks={graphTracks} headWidth={HEAD_W} width={width} zoom={zoom} scroll={scroll} snap={(t, alt) => snap(t, undefined, alt)} keySnap={keySnap} endSnap={() => setSnapLine(null)} onKeyMenu={(x, y) => setKeyMenu({ x, y })}>
            {snapLine !== null ? <div className="snapline" style={{ left: X(snapLine), height: '100%' }} /> : null}
            <CompareMark zoom={zoom} scroll={scroll} height="100%" />
            <div className="playhead" ref={playheadRefs[1]} style={{ height: '100%' }} />
          </GraphView>
        ) : <div className="tl-rows" style={{ height: lanesH }}>
          <div className="tl-heads" style={{ width: HEAD_W }}>
            {Array.from({ length: groupRows }, (_, r) => (
              <div key={`gr${r}`} className="head grouprow" style={{ height: ROW_H }}>
                <span className="lname"><L.Group /> Groups{groupRows > 1 ? ` · row ${r + 1}` : ''}</span>
                <span className="lblend">{groups.filter((g) => (g.row ?? 0) === r).length}</span>
              </div>
            ))}
            {rows.map(({ t, open, keyRows, graph, gh, clips, index, ch }) => (
              <React.Fragment key={t.id}>
                <div
                  data-track={t.id}
                  className={`head track ${isAudioTrack(t) ? 'audio' : ''} ${trackSel === t.id ? 'target' : ''} ${t.hidden ? 'off' : ''} ${dragTrack && dragTrack !== t.id && isAudioTrack(t) === isAudioTrack(trackById.get(dragTrack)) ? 'droptarget' : ''}`}
                  style={{ height: ch, borderLeftColor: t.color ?? (trackSel === t.id ? 'var(--accent-2)' : 'var(--bg-3)') }}
                  draggable={renaming !== t.id}
                  onDragStart={(e) => { setDragTrack(t.id); e.dataTransfer.setData('application/x-mv-track', t.id); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragEnd={() => setDragTrack(null)}
                  onDragOver={(e) => { if (dragTrack && isAudioTrack(t) === isAudioTrack(trackById.get(dragTrack))) e.preventDefault(); }}
                  onDrop={(e) => { if (dragTrack && dragTrack !== t.id && isAudioTrack(t) === isAudioTrack(trackById.get(dragTrack))) { e.preventDefault(); moveTrack(dragTrack, index); } setDragTrack(null); }}
                  onClick={(e) => {
                    // click = target this track for new clips · Ctrl/Shift+click = select all its clips
                    if (e.ctrlKey || e.metaKey || e.shiftKey) { const ids = clips.map((x) => x.id); store.set({ sel: ids.length ? { layerId: ids[0], layerIds: ids } : {}, trackSel: t.id }); }
                    else store.set({ trackSel: trackSel === t.id ? null : t.id });
                  }}
                  title={`${t.name} · ${clips.length} clip${clips.length === 1 ? '' : 's'}\nclick = target for new clips · Ctrl/Shift+click = select its clips · drag = reorder · Alt+scroll = track height (+Shift = all tracks) · dbl-click name = rename · right-click = more`}
                >
                  {isAudioTrack(t) ? <span className="ico dtog-gap" /> : <button className={`ico dtog ${open ? 'open' : ''} ${clips.some(layerHasKeys) ? 'has' : ''}`} title={open ? 'collapse keyframe rows' : 'expand keyframe rows (dopesheet)'} onClick={(e) => { e.stopPropagation(); toggleDope(t.id); }}>{open ? <L.ChevronDown /> : <L.ChevronRight />}</button>}
                  {isAudioTrack(t)
                    ? <button className={`ico ${t.hidden ? '' : 'on'}`} title={t.hidden ? 'unmute track' : 'mute track'} onClick={(e) => { e.stopPropagation(); toggleTrack(t.id, 'hidden'); }}>{t.hidden ? <L.VolumeX /> : <L.Volume2 />}</button>
                    : <button className={`ico ${t.hidden ? '' : 'on'}`} title={t.hidden ? 'show track' : 'hide track'} onClick={(e) => { e.stopPropagation(); toggleTrack(t.id, 'hidden'); }}>{t.hidden ? <L.EyeOff /> : <L.Eye />}</button>}
                  <button className={`ico ${t.solo ? 'solo' : ''}`} title={isAudioTrack(t) ? 'solo track (only the soloed audio tracks are heard)' : 'solo track'} onClick={(e) => { e.stopPropagation(); toggleTrack(t.id, 'solo'); }}>S</button>
                  <button className={`ico ${t.locked ? 'lock' : ''}`} title={t.locked ? 'unlock track' : 'lock track (clips can\'t move or trim)'} onClick={(e) => { e.stopPropagation(); toggleTrack(t.id, 'locked'); }}>{t.locked ? <L.Lock /> : <L.LockOpen />}</button>
                  {renaming === t.id ? (
                    <input className="tname" autoFocus defaultValue={t.name} onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => { editTrack(t.id, (x) => { x.name = e.target.value.trim() || x.name; }); setRenaming(null); }}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }} />
                  ) : <span className="lname" onDoubleClick={(e) => { e.stopPropagation(); setRenaming(t.id); }}>{t.name}</span>}
                  {!c.layers.some((l) => l.track === t.id) && (isAudioTrack(t) || c.tracks.some((x) => x.id !== t.id && !isAudioTrack(x)))
                    ? <button className="ico tdel" title="delete empty track" onClick={(e) => { e.stopPropagation(); deleteTrack(t.id); }} onDoubleClick={(e) => e.stopPropagation()}><L.Trash2 /></button>
                    : <span className="lblend">{clips.length || ''}</span>}
                </div>
                {open && !keyRows.length ? <div className="head dhead empty" style={{ height: SUB_H }}>no keyframes — add them from the Inspector</div> : null}
                {keyRows.map((kr) => (
                  <div key={kr.path} className="head dhead" style={{ height: SUB_H }} title={`${kr.group} › ${kr.label} · ${kr.keys.length} keys\nclick = select all its keys`}
                    onClick={(e) => {
                      const ks = kr.keys.map((k) => ({ layer: k.layer, path: kr.path, t: k.k.t }));
                      store.set({ keySel: e.shiftKey || e.ctrlKey || e.metaKey ? [...liveSel(), ...ks] : ks, sel: { layerId: ks[0]?.layer } });
                    }}>
                    <span className="dgroup">{kr.group}</span><span className="lname">{kr.label}</span><span className="dcount">{kr.keys.length}</span>
                    {isNumberRow(kr) ? (() => {
                      const at = graph.findIndex((g) => g.path === kr.path);
                      return (
                        <button className={`gr-btn ${at >= 0 ? 'on' : ''}`} style={at >= 0 ? { color: graphColor(at) } : undefined} aria-pressed={at >= 0}
                          title={at >= 0 ? 'take out of the graph' : 'show the curve in a graph under the track'}
                          onClick={(e) => { e.stopPropagation(); toggleGraph(t.id, kr.path); }}><L.ChartSpline /></button>
                      );
                    })() : <span className="gr-btn-gap" />}
                  </div>
                ))}
                {gh ? <GraphHead track={t.id} rows={graph} clips={clips} height={gh} /> : null}
              </React.Fragment>
            ))}
            <div className="head droppad" style={{ height: DROP_PAD }} title="drop media here for a new bottom track"><L.Plus /></div>
          </div>
          <div className={`tl-lanes ${kfView !== 'off' ? 'kfpick' : ''} ${placing ? 'placing' : ''} ${matching ? 'matching' : ''} ${isolate ? 'isolating' : ''}`} ref={lanesRef} style={{ width, height: lanesH }} onMouseDown={onLaneDown} onMouseDownCapture={onPlaceDown} onMouseMove={onPlaceMove}
            onDragOver={onLanesDragOver} onDrop={onLanesDrop}
            onDragLeave={(e) => { if (!lanesRef.current?.contains(e.relatedTarget as Node)) setGhost(null); }}
            onMouseLeave={() => { if (placing) setGhost(null); }}>
            <canvas ref={gridRef} style={{ width, height: lanesH, position: 'absolute', left: 0, top: 0 }} />
            {groups.map((g) => {
              const sp = groupSpan(project, g);
              if (!sp || X(sp.b) < 0 || X(sp.a) > width) return null;
              const allOff = c.layers.filter((l) => g.layerIds.includes(l.id)).every((l) => !l.enabled);
              return (
                <div key={g.id} data-group={g.id}
                  className={`gclip ${sel.groupId === g.id ? 'sel' : ''} ${focus && focus.id !== g.id ? 'dimmed' : ''} ${focus?.id === g.id ? 'focused' : ''} ${allOff ? 'off' : ''}`}
                  style={{ left: X(sp.a), width: Math.max(8, (sp.b - sp.a) * zoom), top: (g.row ?? 0) * ROW_H + 3, height: ROW_H - 7, ['--gc' as any]: g.color ?? '#e0a040' }}
                  onMouseDownCapture={leaveIsolation}
                  onMouseDown={(e) => onGroupDown(e, g)}
                  title={`${g.name} · ${g.layerIds.length} clips · ${fmtTime(sp.a)} → ${fmtTime(sp.b)}\ndrag = move all · drag up/down = group row · dbl-click = focus`}>
                  <button className="gtog" onClick={(e) => { e.stopPropagation(); editGroup(g.id, (x) => { x.collapsed = !x.collapsed; }); }} title={g.collapsed ? 'expand: show the clips' : 'collapse: hide the clips'}>{g.collapsed ? <L.ChevronRight /> : <L.ChevronDown />}</button>
                  <button className="gtog" onClick={(e) => { e.stopPropagation(); setMembersEnabled(g.id, allOff); }} title="toggle all members visible">{allOff ? <L.EyeOff /> : <L.Eye />}</button>
                  <span className="clabel">{g.name} <span className="dim">· {g.layerIds.length}</span></span>
                </div>
              );
            })}
            {rows.map(({ t, top, open, keyRows, ch }) => (open ? keyRows.map((kr, i) => (
              <div key={`${t.id}:${kr.path}`} className="dtrack" style={{ top: top + ch + i * SUB_H, height: SUB_H, width }} onMouseDown={onTrackDown}>
                {kr.keys.map((kk, j) => {
                  const k = kk.k;
                  const x = X(k.t);
                  if (x < -10 || x > width + 10) return null;
                  const ref = { layer: kk.layer, path: kr.path, t: k.t };
                  const on = keySel.some((s) => sameKey(s, ref));
                  const next = kr.keys[j + 1];
                  return (
                    <React.Fragment key={`${kk.layer}:${k.t}:${j}`}>
                      {next && next.layer === kk.layer && k.e !== 'hold' && k.e !== 'holdNext' && typeof k.v === 'number' && k.v !== next.k.v ? <div className="dspan" style={{ left: x, width: X(next.k.t) - x }} /> : null}
                      <div className={`dkey e-${k.e ?? 'easeInOut'} ${on ? 'on' : ''}`} style={{ left: x - 6 }}
                        onMouseDown={(e) => onDKeyDown(e, kk.layer, kr.path, k.t)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!on) store.set({ keySel: [ref], sel: { layerId: kk.layer } });
                          setKeyMenu({ x: e.clientX, y: e.clientY });
                        }}
                        title={`${kr.label} @ ${fmtTime(k.t)} = ${typeof k.v === 'number' ? +k.v.toFixed(4) : k.v}\nease → ${EASE_LABELS[k.e ?? 'easeInOut']}\ndrag = move · alt-drag = duplicate · shift/ctrl = add · ${IS_MAC ? 'ctrl/right' : 'right'}-click = ease / delete · ${IS_MAC ? '⌘' : 'ctrl'}+C / V = copy / paste at playhead`} />
                    </React.Fragment>
                  );
                })}
              </div>
            )) : null))}
            {box ? <div className="dbox" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} /> : null}
            {rows.map(({ t, top, clips, ch }) => {
              // overlaps on one track: the later clip draws on top (a transition when it fades in)
              const sorted = [...clips].sort((a, b) => a.start - b.start);
              const xf = sorted.flatMap((a, i) => sorted.slice(i + 1).filter((b) => overlaps(a, b)).map((b) => ({ a: Math.max(a.start, b.start), b: Math.min(a.end, b.end), k: `${a.id}:${b.id}` })));
              return (
                <React.Fragment key={`c${t.id}`}>
                  {sorted.map((l) => {
                    if (!visible(l)) return null;
                    const a = X(l.start), b = X(l.end);
                    const isSel = isSelLayer(l.id);
                    const grp = memberOf.get(l.id);
                    const tag = tagOf(project, l);
                    const fl = sourceLen(l, project, localMedia);
                    const loops = clipLoops(l);
                    const beyond = fl !== null && l.end - l.start > fl + 0.02;
                    const holds = l.kind === 'video' && l.params.hold === true;
                    const keys = diamonds(l, isSel);
                    const m = mediaById(l.media);
                    // footage: its thumbnail · generators that have a picture (faces, backgrounds, images): that
                    const gref = !m && l.kind === 'gen' ? getGen(l.gen)?.thumb?.(l.params as Record<string, unknown>) : undefined;
                    const gm = gref ? mediaById(gref) : undefined;
                    const tpath = m ? m.thumb ?? (m.kind === 'image' ? m.src : undefined) : gm ? gm.thumb ?? gm.src : gref;
                    const thumb = tpath ? enc(tpath) : undefined;
                    const tall = ch > ROW_H;
                    const compName = l.kind === 'comp' ? project.comps?.find((k) => k.id === l.comp)?.name : undefined;
                    const remapped = isRemapped(l);
                    const playLen = !remapped ? null : (l.kind === 'comp' ? project.comps?.find((k) => k.id === l.comp)?.duration : m?.duration) || null;
                    const srcLabel = l.kind === 'comp' ? `composition “${compName ?? 'missing'}”` : l.kind === 'audio' ? `sound ${l.sound?.src ?? ''}` : l.media ? `media ${l.media}` : `generator ${getGen(l.gen)?.name ?? l.gen}`;
                    const gainDb = l.kind === 'audio' ? l.sound?.gain ?? 0 : 0;
                    return (
                      <div
                        key={l.id}
                        data-layer={l.id}
                        className={`clip k-${l.kind} ${tag ? 'tagged' : ''} ${tall && thumb ? 'tall' : ''} ${isSel ? 'sel' : ''} ${rippling?.has(l.id) ? 'rip' : ''} ${l.enabled ? '' : 'off'} ${locked(l) ? 'locked' : ''} ${ghost?.replace === l.id ? 'replace' : ''} ${t.hidden ? 'hiddentrack' : ''} ${isolate === l.id ? 'iso' : ''}`}
                        style={{ left: a, width: Math.max(4, b - a), top: top + 3, height: ch - 7, background: tag?.color ?? layerColor(l), boxShadow: grp && !isSel ? `inset 0 -2px 0 ${grp.color}` : undefined }}
                        onMouseDownCapture={(e) => { if (!pickMatch(e, l.id)) leaveIsolation(e, l.id); }}
                        onMouseDown={(e) => onClipDown(e, l, 'move')}
                        title={`${l.name}  ${fmtTime(l.start)} → ${fmtTime(l.end)}\n${srcLabel}${templateOf(project, l) ? ` · template “${templateOf(project, l)!.name}”` : ''}${tag ? ` · tag ${tag.n}${tag.label ? ` “${tag.label}”` : ''}` : ''}${fl !== null ? `
source ${fl.toFixed(2)} s${beyond ? (loops ? ' - loops after the dashed line' : holds ? ' - the last frame is held after the dashed line' : ' - nothing after the dashed line (loop is off)') : ''}` : ''}${remapped ? `\ntime remap: source ${sourceTime(l, l.start, playLen).toFixed(2)} s → ${sourceTime(l, l.end, playLen).toFixed(2)} s${ch - 7 >= REMAP_BAR_ROOM ? '' : ' (a taller row, alt+wheel, labels the speeds)'}` : ''}${l.kind === 'comp' ? '\ndbl-click = open the composition' : l.kind === 'audio' ? stemsOfClip(l) ? '\ndbl-click = open its stems in the DAW' : '\ndbl-click = edit it in the Wave editor' : '\ndbl-click = isolate (this clip alone on the player)'}\ndrag = move (up/down = other track, onto a track edge = new track) · Alt+drop media on it = replace the source`}
                      >
                        {thumb && b - a > 30 ? <div className="cthumb" style={{ backgroundImage: `url("${thumb}")` }} /> : null}
                        {l.kind === 'audio' && l.sound ? <ClipWave l={l} project={project} zoom={zoom} scroll={scroll} viewW={width} height={ch - 7} color="rgba(255,255,255,0.55)" /> : null}
                        <div className={`grip l ${sorted.some((o) => o !== l && Math.abs(o.end - l.start) * zoom < 8) ? 'in' : ''}`} onMouseDown={(e) => onClipDown(e, l, 'l')} />
                        {l.fadeIn > 0 ? <div className="fade in" style={{ width: Math.min(b - a, l.fadeIn * zoom) }} title={`fade in ${l.fadeIn.toFixed(2)}s — full opacity from ${fmtTime(l.start + l.fadeIn)}`}><FadeRamp up /></div> : null}
                        {l.fadeOut > 0 ? <div className="fade out" style={{ width: Math.min(b - a, l.fadeOut * zoom) }} title={`fade out ${l.fadeOut.toFixed(2)}s — starts at ${fmtTime(l.end - l.fadeOut)}`}><FadeRamp /></div> : null}
                        {b - a > 16 ? (
                          <>
                            <div className={`fh in ${l.fadeIn > 0 ? 'set' : ''}`} style={{ left: Math.max(0, Math.min(b - a - 7, l.fadeIn * zoom - 3.5)) }} onMouseDown={(e) => onFadeDown(e, l, 'in')} title={`fade in ${l.fadeIn.toFixed(2)}s — drag to change (snaps; Alt = free)`} />
                            <div className={`fh out ${l.fadeOut > 0 ? 'set' : ''}`} style={{ left: Math.max(0, Math.min(b - a - 7, b - a - l.fadeOut * zoom - 3.5)) }} onMouseDown={(e) => onFadeDown(e, l, 'out')} title={`fade out ${l.fadeOut.toFixed(2)}s — drag to change (snaps; Alt = free)`} />
                          </>
                        ) : null}
                        {remapped ? <RemapBar l={l} zoom={zoom} x={a} view={width} room={ch - 7} len={playLen} loops={loops} /> : null}
                        {beyond ? <div className={`beyond ${loops ? 'loop' : holds ? 'hold' : 'empty'}`} style={{ left: fl! * zoom }} /> : null}
                        {beyond && loops ? Array.from({ length: Math.min(40, Math.ceil((l.end - l.start) / fl!) - 1) }, (_, i) => i + 2).filter((n) => n * fl! < l.end - l.start - 0.02).map((n) => <div key={n} className="loopmark" style={{ left: n * fl! * zoom }} />) : null}
                        <span className="clabel">{l.kind === 'comp' ? <><L.SquareStack /> </> : null}{templateOf(project, l) ? <><L.LayoutTemplate aria-label="template" /> </> : null}{effectsOf(l).length ? <b className={`fxtag ${effectsOf(l).some((e) => e.enabled) ? '' : 'off'}`} title={`effects: ${effectsOf(l).map((e) => `${effectDef(e.type)?.name ?? e.type}${e.enabled ? '' : ' (off)'}`).join(' → ')}`}>fx</b> : null}{l.sound?.on && l.kind === 'video' ? <><L.Volume2 className="sndtag" /> </> : null}{l.kind === 'video' && l.sound?.split && splitOf(l) ? <><L.Unlink className="sndtag split" /> </> : null}{l.kind === 'audio' && gainDb ? <b className="fxtag" title="the clip's level">{gainDb > 0 ? '+' : ''}{gainDb.toFixed(1)} dB</b> : null}{l.params.flow === true && m ? (flowCovers(m.flow, l, m) ? <b className="flowtag" title={`optical flow ×${m.flow!.factor}`}>≈</b> : <b className="flowtag missing" title={m.flow ? 'optical flow is on, but this clip shows source outside the computed range — recompute (Inspector → Media)' : 'optical flow is on but not computed yet (Inspector → Media)'}>≈?</b>) : null}{l.name}</span>
                        {keys.map((kt) => (
                          <div key={kt} className={`key ${keySel.some((s) => s.layer === l.id && Math.abs(s.t - kt) < 1e-3) ? 'on' : ''}`} style={{ left: (kt - l.start) * zoom - 5 }} onMouseDown={(e) => onKeyDown(e, l, kt)} title={`key @ ${fmtTime(kt)}\ndrag = move · alt-drag = duplicate · shift/ctrl = add`} />
                        ))}
                        <div className={`grip r ${sorted.some((o) => o !== l && Math.abs(o.start - l.end) * zoom < 8) ? 'in' : ''}`} onMouseDown={(e) => onClipDown(e, l, 'r')} />
                      </div>
                    );
                  })}
                  {sorted.flatMap((l) => (visible(l) ? (marks.byClip.get(l.id) ?? []).map((i, n) => (
                    X(i.t1) > 0 && X(i.t0) < width ? <ClipMark key={`an${l.id}${i.analyzer}${i.t0}${n}`} i={i} slot={Math.min(n, 2)} x0={X(Math.max(i.t0, l.start))} x1={X(Math.min(i.t1, l.end))} top={top + 3} height={ch - 7} /> : null
                  )) : []))}
                  {xf.map((o) => (X(o.b) > 0 && X(o.a) < width ? <div key={o.k} className={`xfade${isAudioTrack(t) ? ' mix' : ''}`} style={{ left: X(o.a), width: Math.max(2, (o.b - o.a) * zoom), top: top + 3, height: ch - 7 }} title={isAudioTrack(t) ? 'overlap: both sounds play, mixed' : 'overlap: the later clip draws on top (its fade-in makes it a crossfade)'} /> : null))}
                  {sorted.map((l) => {
                    // the cut between this clip and the one before it: a transition band, or a small knob to add one
                    const prev = prevClip(c.layers, l);
                    if (!prev) return null;
                    const cx = X(l.start);
                    const tsel = sel.trans === l.id;
                    if (!l.trans) {
                      if (cx < -10 || cx > width + 10) return null;
                      return <div key={`e${l.id}`} className={`tedge-bar ${tsel ? 'sel' : ''}`} style={{ left: cx - 3, top: top + 3, height: ch - 7 }} onMouseDown={(e) => onEdgeDown(e, l)}
                        title={`cut ${prev.name} → ${l.name} @ ${fmtTime(l.start)}\nclick = select the cut (transition panel) · dbl-click = add the last used transition · drag = move the cut (both clips resize, total length stays)`}><i className="tedge" /></div>;
                    }
                    const w = wins.get(l.id);
                    const a = w ? w.a : l.trans.a, bb = w ? w.b : l.trans.b;
                    const x0 = X(l.start - a), x1 = X(l.start + bb);
                    if (x1 < -10 || x0 > width + 10) return null;
                    const shaderT = isShaderTrans(l.trans.type);
                    return (
                      <div key={`t${l.id}`} className={`trans t-${shaderT ? 'shader' : l.trans.type} ${tsel ? 'sel' : ''}`}
                        style={{ left: x0, width: Math.max(6, x1 - x0), top: top + ch - 4 - 11, height: 11 }}
                        onMouseDown={(e) => onTransDown(e, l, 'body')}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); store.set({ sel: { trans: l.id } }); }}
                        title={`${transName(l.trans.type)} ${prev.name} → ${l.name}: ${(a + bb).toFixed(2)}s (${a.toFixed(2)} before the cut, ${bb.toFixed(2)} after)\ndrag = move the cut · drag an end = that side (Shift = both sides) · Del = remove`}>
                        <div className="cutline" style={{ left: cx - x0 }} />
                        {x1 - x0 > 44 ? <span className="tlabel">{l.trans.type === 'morph' ? '⧓' : l.trans.type === 'smoothcut' ? '≋' : shaderT ? '◈' : '⨯'} {(a + bb).toFixed(1)}s</span> : null}
                        <div className="th a" onMouseDown={(e) => onTransDown(e, l, 'a')} />
                        <div className="th b" onMouseDown={(e) => onTransDown(e, l, 'b')} />
                      </div>
                    );
                  })}
                </React.Fragment>
              );
            })}
            {rows.map((r) => (r.gh ? (
              <GraphLane key={`g${r.t.id}`} track={r.t.id} rows={r.graph} clips={r.clips} top={r.top + r.h - r.gh} height={r.gh}
                width={width} zoom={zoom} scroll={scroll} snap={(t, alt) => snap(t, undefined, alt)} keySnap={keySnap} endSnap={() => setSnapLine(null)} onKeyMenu={(x, y) => setKeyMenu({ x, y })} />
            ) : null))}
            {ghost ? (
              ghost.zone.kind === 'gap' ? (
                <>
                  <div className="insline" style={{ top: ghost.zone.y - 1 }} />
                  <div className={`ghost ${ghost.ok ? '' : 'bad'}`} style={{ left: X(ghost.a), width: Math.max(6, (ghost.b - ghost.a) * zoom), top: ghost.zone.y - (ROW_H - 7) / 2, height: ROW_H - 7 }}><L.Plus /> {ghost.label}</div>
                </>
              ) : ghost.replace ? null : (
                <div className={`ghost ${ghost.ok ? '' : 'bad'}`} style={{ left: X(ghost.a), width: Math.max(6, (ghost.b - ghost.a) * zoom), top: (rows.find((r) => ghost.zone.kind === 'track' && r.t.id === ghost.zone.id)?.top ?? 0) + 3, height: (rows.find((r) => ghost.zone.kind === 'track' && r.t.id === ghost.zone.id)?.ch ?? ROW_H) - 7 }}>{ghost.label}</div>
              )
            ) : null}
            {snapLine !== null ? <div className="snapline" style={{ left: X(snapLine), height: lanesH }} /> : null}
            <CompareMark zoom={zoom} scroll={scroll} height={lanesH} />
            <div className="playhead" ref={playheadRefs[1]} style={{ height: lanesH }} />
          </div>
        </div>}
      </div>
    </div>
  );
};

/** the opacity ramp drawn across a fade: rising for a fade-in, falling for a fade-out */
const FadeRamp: React.FC<{ up?: boolean }> = ({ up }) => (
  <svg className="framp" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
    <line x1="0" y1={up ? 100 : 0} x2="100" y2={up ? 0 : 100} vectorEffect="non-scaling-stroke" />
  </svg>
);

const auditionFor = (id: string) => auditionOf(store.state.project, id);

const layerHasKeys = (l: Layer) => paramMaps(l).some((m) => allKeyTimes(m).length > 0);


/** right-click on a keyframe (dopesheet or graph): easing and bezier handles for the selected keys, delete */
const KeyMenu: React.FC<{ x: number; y: number; close: () => void }> = ({ x, y, close }) => {
  const ref = useRef<HTMLDivElement>(null);
  const keySel = useStore((s) => s.keySel);
  useStore((s) => s.project); // the ticks follow the keys
  useDismiss(ref, close);
  const [top, setTop] = useState(y);
  useLayoutEffect(() => setTop(Math.max(8, Math.min(y, window.innerHeight - ref.current!.offsetHeight - 8))), [x, y]);
  const act = (fn: () => void) => () => { fn(); close(); };
  const keys = keySel.flatMap((r) => paramKeys(r.layer, r.path).filter((k) => Math.abs(k.t - r.t) < 1e-4));
  const all = (f: (k: (typeof keys)[number]) => boolean) => keys.length > 0 && keys.every(f);
  const tick = (on: boolean) => (on ? <i><L.Check /></i> : null);
  const smooth = all((k) => k.e === 'bezier');
  const numbers = keys.some((k) => typeof k.v === 'number');
  return (
    <div className="popover ctxmenu keymenu" ref={ref} style={{ left: Math.min(x, window.innerWidth - 250), top, maxHeight: window.innerHeight - 16 }} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat">{keySel.length} key{keySel.length === 1 ? '' : 's'} · ease to the next key</div>
      {EASINGS.map((e) => <button key={e} onClick={act(() => setEase(keySel, e))}><EaseIcon e={e} /> {EASE_LABELS[e]}{tick(all((k) => (k.e ?? 'linear') === e))}</button>)}
      <div className="sep" />
      <div className="cat">Curve through the key{keySel.length === 1 ? '' : 's'} · both sides</div>
      <button onClick={act(() => setHandles(keySel, 'auto'))} title="bezier on both sides, handles set by themselves"><EaseIcon e="bezier" /> Smooth (auto){tick(smooth && all((k) => !k.hi && !k.ho))}</button>
      {numbers ? (
        <>
          <button onClick={act(() => setHandles(keySel, 'aligned'))} title="handles you can drag in the graph, kept in one line"><L.Spline /> Aligned handles{tick(smooth && all((k) => !!(k.hi || k.ho) && !k.br))}</button>
          <button onClick={act(() => setHandles(keySel, 'free'))} title="each handle on its own: the curve may turn a corner"><L.Unlink /> Free handles{tick(smooth && all((k) => !!k.br))}</button>
          <button onClick={act(() => setHandles(keySel, 'flat'))} title="level handles: the value comes to rest at the key"><L.Minus /> Flat handles</button>
        </>
      ) : null}
      <div className="sep" />
      <button className="danger" onClick={act(() => deleteKeys(keySel))}>Delete <i>Del</i></button>
    </div>
  );
};

// ---- cue context menu -------------------------------------------------------------------------------

type MenuTarget = { kind: 'layer' | 'group' | 'line' | 'track'; id: string };

/** what a right-clicked item spans, for "loop this" */
function targetSpan(tg: MenuTarget): { name: string; a: number; b: number } | null {
  const p = store.state.project;
  if (tg.kind === 'layer') { const l = findClip(tg.id); return l ? { name: `clip “${l.name}”`, a: l.start, b: l.end } : null; }
  if (tg.kind === 'track') return null;
  if (tg.kind === 'group') { const g = cur(p).groups?.find((x) => x.id === tg.id); const sp = g && groupSpan(p, g); return g && sp ? { name: `group “${g.name}”`, a: sp.a, b: sp.b } : null; }
  const l = p.lyrics?.lines.find((x) => x.id === tg.id);
  // a little air around a sung line
  return l?.words.length ? { name: 'this lyric line', a: Math.max(0, l.words[0].t - 0.25), b: Math.min(p.duration, l.words[l.words.length - 1].e + 0.25) } : null;
}

/** the song (or its A–B stretch) in the Wave editor; with the DAW mix as the song, its blocks are edited there instead */
const WaveItems: React.FC<{ act: (fn: () => void) => () => void; inP: number | null; outP: number | null }> = ({ act, inP, outP }) => {
  const p = store.state.project;
  if (store.state.comp || !p.audio && !p.daw?.tracks.length) return null;
  if (feedsVideo(p)) return <><div className="cat">Audio</div><button onClick={act(() => openSongDaw())}><L.AudioLines /> Edit the audio… <i>double-click a DAW block</i></button></>;
  const ab = inP !== null && outP !== null && outP > inP;
  const pending = (p.waves ?? []).some((w) => w?.of === 'song' && w.from?.src === p.audio);
  return (
    <>
      <div className="cat">Audio{pending ? ' · an edit waits to be baked' : ''}</div>
      {ab ? <button onClick={act(() => void openSong({ a: inP!, b: outP! }))}><L.AudioLines /> Edit A–B in the Wave editor <i>{(outP! - inP!).toFixed(2)}s</i></button> : null}
      <button onClick={act(() => void openSong())}><L.AudioLines /> {pending ? 'Open the song’s edit' : 'Edit the song in the Wave editor'}</button>
    </>
  );
};

/** Right-click menu: loop the clicked layer/line, A/B points, cues — all at the exact time under the pointer. */
const TimelineMenu: React.FC<{ x: number; y: number; t: number; zoom: number; close: () => void; target?: MenuTarget; editCue: (id: string) => void }> = ({ x, y, t, zoom, close, target, editCue }) => {
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const span = target ? targetSpan(target) : null;
  const section = store.state.comp ? undefined : store.state.project.tempo.find((s) => t >= s.start && t < s.end);
  const ref = useRef<HTMLDivElement>(null);
  const cues = useStore((s) => s.project.cues) ?? NO_CUES;
  const gap = (c: Cue) => Math.min(...cueTimes(c).map((v) => Math.abs(v - t)));
  const near = (cues.filter((c) => gap(c) * zoom < 6).sort((a, b) => gap(a) - gap(b))[0] ?? cues.find((c) => isRange(c) && t > c.t && t < c.end!)) as Cue | undefined;
  const [label, setLabel] = useState(near?.label ?? '');
  useDismiss(ref, close);
  const tempo = tempoRef;
  const beat = tempo ? tempo.beatsBetween(t - 2, t + 2).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0]?.t : undefined;
  const ph = store.time;
  const fmt3 = (v: number) => { const m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(3).padStart(6, '0')}`; };
  const act = (fn: () => void) => () => { fn(); close(); };
  // keep the menu on screen
  const left = Math.min(x, window.innerWidth - 250), top = Math.max(8, Math.min(y, window.innerHeight - (near ? 440 : 330)));
  return (
    <div className="popover ctxmenu" ref={ref} style={{ left, top, maxHeight: window.innerHeight - top - 8 }} onContextMenu={(e) => e.preventDefault()}>
      <ClipItems target={target} at={t} act={act} />
      <TrackItems target={target} at={t} act={act} />
      <GroupItems target={target} act={act} />
      {target?.kind === 'line' ? (() => {
        const sl = store.state.sel;
        const ids = sl.lyricLines?.includes(target.id) ? sl.lyricLines : [target.id];
        return <button onClick={act(() => copyLyricLines(ids))}><L.ClipboardCopy /> Copy {ids.length > 1 ? `${ids.length} lyric lines` : 'lyric line'} <i>Ctrl+C</i></button>;
      })() : null}
      <WaveItems act={act} inP={inP} outP={outP} />
      <div className="cat">Loop</div>
      {span ? (
        <>
          <button onClick={act(() => store.loopRange(span.a, span.b))}><L.Repeat /> Loop {span.name} <i>{(span.b - span.a).toFixed(2)}s</i></button>
          <button onClick={act(() => store.loopRange(span.a, span.b, true))}><L.Repeat /> Loop {span.name} + play</button>
        </>
      ) : null}
      {section ? <button onClick={act(() => store.loopRange(section.start, section.end))}><L.Repeat /> Loop section “{section.label}” <i>{(section.end - section.start).toFixed(1)}s</i></button> : null}
      <button onClick={act(() => store.set({ inPoint: +t.toFixed(3), ...(outP !== null && outP <= t ? { outPoint: null } : {}) }))}>Set A here <i>{fmt3(t)}</i></button>
      <button onClick={act(() => store.set({ outPoint: +t.toFixed(3), ...(inP !== null && inP >= t ? { inPoint: null } : {}) }))}>Set B here <i>{fmt3(t)}</i></button>
      {inP !== null || outP !== null ? <button className="danger" onClick={act(() => store.clearLoopRange())}>Clear A/B</button> : null}
      <div className="sep" />
      {near ? (
        <>
          <div className="cat">Cue “{near.label}” · {fmt3(near.t)}</div>
          <div className="row">
            <input value={label} autoFocus onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { renameCue(near.id, label || near.label); close(); } }} />
            <button onClick={act(() => renameCue(near.id, label || near.label))}>Rename</button>
          </div>
          <button onClick={act(() => editCue(near.id))}>Edit cue… <i>colour, range</i></button>
          <button onClick={act(() => store.seek(near.t))}>Go to cue</button>
          <button onClick={act(() => moveCue(near.id, ph))}>Move cue to playhead <i>{fmt3(ph)}</i></button>
          <button className="danger" onClick={act(() => removeCue(near.id))}>Remove cue</button>
          <div className="sep" />
        </>
      ) : null}
      <button onClick={act(() => addCue(t))}>Add cue here <i>{fmt3(t)}</i></button>
      <button onClick={act(() => { const c = addCue(t, undefined, t + 4); editCue(c.id); })}>Add range cue here <i>4 s</i></button>
      {beat !== undefined && Math.abs(beat - t) > 0.0005 ? <button onClick={act(() => addCue(beat))}>Add cue on nearest beat <i>{fmt3(beat)}</i></button> : null}
      <button onClick={act(() => addCue(ph))}>Add cue at playhead <i>{fmt3(ph)}</i></button>
      <button onClick={act(() => store.seek(t))}>Move playhead here</button>
      <button onClick={act(() => setCompare(t))}><L.Columns2 /> Compare with this frame <i>X</i></button>
      {cues.length ? <button className="danger" onClick={act(() => store.edit((p) => { p.cues = []; }))}>Clear all cues <i>{cues.length}</i></button> : null}
    </div>
  );
};

// ---- plan lane (P): the sections the song was blocked out into on the Plan stage ------------------------------

const PlanLaneView: React.FC<{ width: number; zoom: number; scroll: number }> = ({ width, zoom, scroll }) => {
  const timeline = useStore((s) => s.project.plan?.timeline);
  const duration = useStore((s) => s.project.duration);
  const secs = useMemo(() => sectionsOf({ plan: { boards: [], timeline }, duration }), [timeline, duration]);
  const laneRef = useRef<HTMLDivElement>(null);
  const phRef = useRef<HTMLDivElement>(null);
  const X = (t: number) => (t - scroll) * zoom;
  useEffect(() => {
    const upd = () => { if (phRef.current) phRef.current.style.transform = `translateX(${(store.time - store.state.scroll) * store.state.zoom}px)`; };
    upd();
    return store.subscribeTime(upd);
  }, [zoom, scroll]);
  const tAt = (e: React.MouseEvent) => (e.clientX - laneRef.current!.getBoundingClientRect().left) / zoom + scroll;
  const open = (id?: string) => { pl.set({ timeline: true, ...(id ? { secSel: [id] } : {}) }); store.set({ mode: 'plan' }); };
  return (
    <div className="tl-plan" style={{ height: 22 }}>
      <div className="rowlabel" style={{ width: HEAD_W, height: 22 }} title="the Plan stage's sections — double-click to open the plan timeline (P in the header hides this row)" onDoubleClick={() => open()}>
        Plan <span className="dim">&nbsp;{secs.length} section{secs.length === 1 ? '' : 's'}</span>
      </div>
      <div className="tl-plan-lane" ref={laneRef} style={{ width, height: 22 }}
        onMouseDown={(e) => { if (e.button === 0) store.seek(Math.max(0, tAt(e))); }}>
        {secs.map((s) => (X(s.end) > 0 && X(s.start) < width ? (
          <div key={s.card.id} className="tlp-sec" style={{ left: X(s.start), width: Math.max(2, (s.end - s.start) * zoom - 1), '--sc': sectionColor(s) } as React.CSSProperties}
            onDoubleClick={() => open(s.card.id)}
            title={`${s.card.title?.trim() || `Section ${s.i + 1}`} · ${fmtTime(s.start)} → ${fmtTime(s.end)} (${(s.end - s.start).toFixed(2)} s)\nclick: move the playhead · double-click: open it on the Plan stage`}>
            {s.card.title?.trim() || <span className="dim">Section {s.i + 1}</span>}
          </div>
        ) : null))}
        <div className="playhead" ref={phRef} style={{ height: 22 }} />
      </div>
    </div>
  );
};
const PlanLane = React.memo(PlanLaneView);

// ---- lyrics lane: lines, expanding to per-word timing ------------------------------------------------

const lsGet = (k: string, d: boolean) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1'; } catch { return d; } };
const lsSet = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } };

/** Edit one word (by line id + index) as a draft; times are kept ordered and non-overlapping by the caller. */
function editWord(lineId: string, wi: number, fn: (w: { w: string; t: number; e: number; src?: string; p?: number }) => void, merge?: string) {
  store.edit((p) => {
    const l = p.lyrics?.lines.find((x) => x.id === lineId);
    const w = l?.words[wi];
    if (w) { fn(w); w.src = 'manual'; }
  }, merge);
}

const LyricsLaneView: React.FC<{ lines: LyricLine[]; width: number; zoom: number; scroll: number; sel?: { line: string; word?: number }; multi?: string[] }> = ({ lines, width, zoom, scroll, sel, multi }) => {
  const [open, setOpen] = useState(() => lsGet('mv.tl.lyricsWords', true));
  const laneRef = useRef<HTMLDivElement>(null);
  const phRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ line: string; word: number } | null>(null);
  const X = (t: number) => (t - scroll) * zoom;
  const T = (x: number) => x / zoom + scroll;
  const H = LYR_LINE_H + (open ? LYR_WORD_H : 0);

  useEffect(() => {
    const upd = () => { if (phRef.current) phRef.current.style.transform = `translateX(${(store.time - store.state.scroll) * store.state.zoom}px)`; };
    upd();
    return store.subscribeTime(upd);
  }, [zoom, scroll]);

  // lyrics that follow a DAW vocal stem: the stretches none of its blocks play are shaded (words can still go there —
  // a hand-set word rides with its line — but a whole line needs a word over a block, or it would drop out)
  const daw = useStore((s) => s.project.daw), waves = useStore((s) => s.project.waves);
  const stem = useMemo(() => {
    if (!daw?.lyrics) return null;
    const refs = projectLyrics(daw, waves).refs;
    const spans = lyricBlocks(daw, daw.lyrics.src, waves).map((b) => [b.start, b.start + b.dur]);
    const gaps: [number, number][] = [];
    let end = 0;
    for (const [a, b] of spans) { if (a > end + 1e-3) gaps.push([end, a]); end = Math.max(end, b); }
    gaps.push([end, Infinity]);
    return { refs, gaps };
  }, [daw, waves]);
  /** the timeline window of the block a word maps through (none when the lyrics aren't on a stem) */
  const blockOf = (lineId: string, wi: number) => {
    const b = stem?.refs.get(lineId)?.[wi]?.block;
    return b ? { lo: b.start, hi: b.start + b.dur } : null;
  };
  // flat word list for neighbour limits across line boundaries
  const flat = useMemo(() => lines.flatMap((l) => l.words.map((w, i) => ({ line: l.id, i, w }))), [lines]);
  const neighbours = (lineId: string, wi: number) => {
    const k = flat.findIndex((f) => f.line === lineId && f.i === wi);
    return { prevEnd: k > 0 ? flat[k - 1].w.e : 0, nextStart: k < flat.length - 1 ? flat[k + 1].w.t : store.state.project.duration };
  };
  const timeAt = (ev: MouseEvent) => {
    const t = T(ev.clientX - laneRef.current!.getBoundingClientRect().left);
    return ev.shiftKey ? magnet(t) : t; // lyrics are precise by default; Shift snaps to beats/cues
  };
  const drag = (move: (ev: MouseEvent) => void) => {
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const onWordDown = (e: React.MouseEvent, line: LyricLine, wi: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const w = line.words[wi];
    const x = e.clientX - laneRef.current!.getBoundingClientRect().left;
    const mode = Math.abs(x - X(w.t)) < 5 ? 'l' : Math.abs(x - X(w.e)) < 5 ? 'r' : 'move';
    store.set({ sel: { lyric: { line: line.id, word: wi } } });
    store.seek(mode === 'r' ? w.e : w.t);
    const { prevEnd, nextStart } = neighbours(line.id, wi);
    const t0 = timeAt(e.nativeEvent), o = { t: w.t, e: w.e };
    const key = `lyr-${line.id}-${wi}-${mode}`;
    drag((ev) => {
      const t = timeAt(ev);
      editWord(line.id, wi, (x) => {
        if (mode === 'l') x.t = +Math.max(prevEnd, Math.min(x.e - 0.03, t)).toFixed(3);
        else if (mode === 'r') x.e = +Math.min(nextStart, Math.max(x.t + 0.03, t)).toFixed(3);
        else {
          const d = Math.max(prevEnd - o.t, Math.min(nextStart - o.e, t - t0));
          x.t = +(o.t + d).toFixed(3);
          x.e = +(o.e + d).toFixed(3);
        }
      }, key);
      store.seek(mode === 'r' ? store.state.project.lyrics!.lines.find((l) => l.id === line.id)!.words[wi].e : store.state.project.lyrics!.lines.find((l) => l.id === line.id)!.words[wi].t);
    });
  };

  /** Which edge of the line (start a / end b) the pointer is on; none for lines too narrow to have grab handles. */
  const lineEdge = (clientX: number, a: number, b: number): 'l' | 'r' | null => {
    if ((b - a) * zoom < 24) return null;
    const x = clientX - laneRef.current!.getBoundingClientRect().left;
    return Math.abs(x - X(a)) < 6 ? 'l' : Math.abs(x - X(b)) < 6 ? 'r' : null;
  };

  const onLineDown = (e: React.MouseEvent, line: LyricLine) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd+click toggles a line, Shift+click selects the lines between the primary one and this (Ctrl+C copies them)
      const cur = multi?.length ? multi : sel ? [sel.line] : [];
      let next: string[];
      if (e.shiftKey && sel) {
        const a = lines.findIndex((l) => l.id === sel.line), b = lines.findIndex((l) => l.id === line.id);
        next = lines.slice(Math.min(a, b), Math.max(a, b) + 1).map((l) => l.id);
      } else next = cur.includes(line.id) ? cur.filter((x) => x !== line.id) : [...cur, line.id];
      const primary = next.includes(line.id) ? line.id : next[next.length - 1];
      store.set({ sel: next.length ? { lyric: { line: primary }, lyricLines: next.length > 1 ? next : undefined } : {} });
      return;
    }
    store.set({ sel: { lyric: { line: line.id } } });
    const a = line.words[0].t, b = line.words[line.words.length - 1].e;
    store.seek(a);
    if (e.detail === 2) { setOpen(true); lsSet('mv.tl.lyricsWords', true); return; }
    // drag the whole line (all its words), kept between the neighbouring lines
    const li = lines.findIndex((l) => l.id === line.id);
    const lo = li > 0 ? lines[li - 1].words[lines[li - 1].words.length - 1].e : 0;
    const hi = li < lines.length - 1 ? lines[li + 1].words[0].t : store.state.project.duration;
    const orig = line.words.map((w) => ({ t: w.t, e: w.e }));
    const t0 = timeAt(e.nativeEvent);
    const edge = lineEdge(e.clientX, a, b);
    if (edge) {
      // resize: the opposite edge stays put, every word's start/end (and the gaps between them) scales proportionally
      const minLen = 0.05 * line.words.length;
      drag((ev) => {
        const t = timeAt(ev);
        const anchor = edge === 'l' ? b : a;
        const moved = edge === 'l' ? Math.max(lo, Math.min(b - minLen, t)) : Math.min(hi, Math.max(a + minLen, t));
        const k = Math.abs(moved - anchor) / (b - a);
        store.edit((p) => {
          const l = p.lyrics?.lines.find((x) => x.id === line.id);
          l?.words.forEach((w, i) => {
            w.t = +(anchor + (orig[i].t - anchor) * k).toFixed(3);
            w.e = +(anchor + (orig[i].e - anchor) * k).toFixed(3);
            w.src = 'manual';
          });
        }, `lyr-line-resize-${line.id}-${edge}`);
        store.seek(moved);
      });
      return;
    }
    // ...and, on a vocal stem, with some word's middle still over its block (a line off every block drops out)
    const keeps = stem ? line.words.flatMap((w, i) => { const k = blockOf(line.id, i), m = (w.t + w.e) / 2; return k ? [[k.lo - m, k.hi - m - 1e-3]] : []; }) : [];
    drag((ev) => {
      let d = Math.max(lo - a, Math.min(hi - b, timeAt(ev) - t0));
      if (keeps.length && !keeps.some(([x, y]) => d >= x && d <= y)) {
        d = keeps.map(([x, y]) => (d < x ? x : y)).reduce((best, v) => (Math.abs(v - d) < Math.abs(best - d) ? v : best));
        d = Math.max(lo - a, Math.min(hi - b, d));
      }
      store.edit((p) => {
        const l = p.lyrics?.lines.find((x) => x.id === line.id);
        l?.words.forEach((w, i) => { w.t = +(orig[i].t + d).toFixed(3); w.e = +(orig[i].e + d).toFixed(3); w.src = 'manual'; });
      }, `lyr-line-${line.id}`);
      store.seek(a + d);
    });
  };

  const commitEdit = (v: string) => {
    if (!editing) return;
    const { line, word } = editing;
    setEditing(null);
    const parts = v.trim().split(/\s+/).filter(Boolean);
    store.edit((p) => {
      const l = p.lyrics?.lines.find((x) => x.id === line);
      const w = l?.words[word];
      if (!l || !w) return;
      if (!parts.length) { l.words.splice(word, 1); if (!l.words.length) p.lyrics!.lines = p.lyrics!.lines.filter((x) => x.id !== line); return; }
      // typing several words splits the slot evenly
      const d = (w.e - w.t) / parts.length;
      l.words.splice(word, 1, ...parts.map((x, i) => ({ w: x, t: +(w.t + i * d).toFixed(3), e: +(w.t + (i + 1) * d).toFixed(3), src: 'manual' as const, p: 1 })));
    });
  };

  const vis = (a: number, b: number) => X(b) > 0 && X(a) < width;
  return (
    <div className="tl-lyrics" style={{ height: H }}>
      <div className="rowlabel" style={{ width: HEAD_W, height: H }}>
        <button className="ico" onClick={() => { setOpen(!open); lsSet('mv.tl.lyricsWords', !open); }} title={open ? 'collapse words' : 'show per-word timing'}>{open ? <L.ChevronDown /> : <L.ChevronRight />}</button>
        Lyrics <span className="dim">&nbsp;{lines.length} lines{open ? ' · words' : ''}</span>
      </div>
      <div className="lyr-lane" ref={laneRef} style={{ width, height: H }}
        onMouseDown={(e) => { if (e.button === 0) store.seek(T(e.clientX - laneRef.current!.getBoundingClientRect().left)); }}>
        {lines.map((l) => {
          if (!l.words.length) return null;
          const a = l.words[0].t, b = l.words[l.words.length - 1].e;
          if (!vis(a, b)) return null;
          const on = sel?.line === l.id || !!multi?.includes(l.id);
          const li = lines.indexOf(l), grabs = (b - a) * zoom >= 24;
          const freeL = grabs && !lines.slice(0, li).some((o) => o.words.length && (a - o.words[o.words.length - 1].e) * zoom < 8);
          const freeR = grabs && !lines.slice(li + 1).some((o) => o.words.length && (o.words[0].t - b) * zoom < 8);
          return (
            <div key={l.id} data-line={l.id} className={`lyr-line ${on && (sel?.word === undefined || sel.line !== l.id) ? 'sel' : on ? 'part' : ''}`}
              style={{ left: X(a), width: Math.max(3, (b - a) * zoom), height: LYR_LINE_H - 4 }}
              onMouseDown={(e) => onLineDown(e, l)}
              onMouseMove={(e) => { e.currentTarget.style.cursor = lineEdge(e.clientX, a, b) ? 'ew-resize' : 'grab'; }}
              title={`${fmtTime(a)}–${fmtTime(b)}${l.section ? ` · ${l.section}` : ''}\n${l.words.map((w) => w.w).join(' ')}\ndrag = move the line · drag an edge = resize, scaling all words proportionally · dbl-click = show words\nCtrl/Shift+click = select several · Ctrl+C = copy them`}>
              <span>{l.words.map((w) => w.w).join(' ')}</span>
              {freeL ? <i className="lyr-edge l" /> : null}
              {freeR ? <i className="lyr-edge r" /> : null}
            </div>
          );
        })}
        {open && stem ? stem.gaps.map(([a, b]) => vis(a, b) ? (
          <div key={`gap-${a}`} className="lyr-gap" style={{ left: X(a), width: (Math.min(b, store.state.project.duration) - a) * zoom, top: LYR_LINE_H, height: LYR_WORD_H - 4 }}
            title={`${fmtTime(a)}–${fmtTime(Math.min(b, store.state.project.duration))}: the lyrics' stem doesn't play here (a gap between its blocks in the DAW) — a word placed here rides with its line`} />
        ) : null) : null}
        {open ? lines.flatMap((l) => l.words.map((w, wi) => {
          if (!vis(w.t, w.e)) return null;
          const on = sel?.line === l.id && sel.word === wi;
          const isEd = editing?.line === l.id && editing.word === wi;
          const { prevEnd, nextStart } = neighbours(l.id, wi);
          return (
            <div key={`${l.id}-${wi}`} className={`lyr-word src-${w.src ?? 'asr'} ${on ? 'sel' : ''}`}
              style={{ left: X(w.t), width: Math.max(2, (w.e - w.t) * zoom), top: LYR_LINE_H, height: LYR_WORD_H - 4, opacity: w.src === 'asr' && (w.p ?? 1) < 0.8 ? 0.75 : 1 }}
              onMouseDown={(e) => onWordDown(e, l, wi)}
              onMouseMove={(e) => {
                const x = e.clientX - laneRef.current!.getBoundingClientRect().left;
                e.currentTarget.style.cursor = Math.abs(x - X(w.t)) < 5 || Math.abs(x - X(w.e)) < 5 ? 'ew-resize' : 'grab';
              }}
              onDoubleClick={(e) => { e.stopPropagation(); setEditing({ line: l.id, word: wi }); }}
              title={`“${w.w}”  ${fmtTime(w.t)} → ${fmtTime(w.e)}  (${w.src ?? 'asr'}${w.p !== undefined ? `, ${Math.round(w.p * 100)}%` : ''})\ndrag = move · edges = trim · dbl-click = edit text · Alt+←/→ nudges ${getSetting('edit.lyricNudgeMs')} ms`}>
              {isEd ? (
                <input autoFocus defaultValue={w.w} onMouseDown={(e) => e.stopPropagation()}
                  onBlur={(e) => commitEdit(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitEdit((e.target as HTMLInputElement).value); if (e.key === 'Escape') setEditing(null); e.stopPropagation(); }} />
              ) : <span>{w.w}</span>}
              {(w.t - prevEnd) * zoom >= 8 ? <i className="lyr-edge l" /> : null}
              {(nextStart - w.e) * zoom >= 8 ? <i className="lyr-edge r" /> : null}
            </div>
          );
        })) : null}
        <div className="playhead" ref={phRef} style={{ height: H }} />
      </div>
    </div>
  );
};
/** memoised: hundreds of words, and the timeline re-renders for much that doesn't concern them (loads, jobs) */
const LyricsLane = React.memo(LyricsLaneView);

/** group-related right-click items for a layer or group target */
const GroupItems: React.FC<{ target?: MenuTarget; act: (fn: () => void) => () => void }> = ({ target, act }) => {
  const p = store.state.project;
  if (!target || (target.kind !== 'layer' && target.kind !== 'group')) return null;
  const sel = selectedLayerIds();
  const g = target.kind === 'group' ? cur(p).groups?.find((x) => x.id === target.id) : groupOf(p, target.id);
  const focused = store.state.focusGroup;
  return (
    <>
      <div className="cat">Group</div>
      {target.kind === 'layer' ? (
        <button onClick={act(() => groupLayers(sel.length ? sel : [target.id]))}><L.Group /> Group {sel.length > 1 ? `${sel.length} selected clips` : 'this clip'} <i>Ctrl+G</i></button>
      ) : null}
      {g ? (
        <>
          <button onClick={act(() => store.set({ focusGroup: focused === g.id ? null : g.id }))}>{focused === g.id ? <><L.ArrowLeft /> Leave focus</> : <><L.Focus /> Focus “{g.name}”</>} <i>dbl-click</i></button>
          <button onClick={act(() => editGroup(g.id, (x) => { x.collapsed = !x.collapsed; }))}>{g.collapsed ? <><L.ChevronRight /> Expand</> : <><L.ChevronDown /> Collapse</>} “{g.name}”</button>
          {target.kind === 'layer' ? <button onClick={act(() => editCur((d) => { const x = d.groups?.find((y) => y.id === g.id); if (x) x.layerIds = x.layerIds.filter((id) => id !== target.id); d.groups = d.groups?.filter((y) => y.layerIds.length); }))}>Remove clip from group</button> : null}
          <button className="danger" onClick={act(() => ungroup(g.id))}>Ungroup “{g.name}” <i>Ctrl+Shift+G</i></button>
        </>
      ) : null}
      <div className="sep" />
    </>
  );
};

/** clip items for a right-clicked clip: on/off, solo, lock, its source (open comp, reveal, un-nest), nest, delete */
/** a clip's first / last / current (at the playhead) frame (as it is trimmed, sped up or remapped on the timeline) onto the clipboard, from the source file at full size */
function copyFrame(l: Layer, m: MediaItem, which: 'first' | 'last' | 'current') {
  const fps = outNow().fps || 30;
  const at = which === 'first' ? l.start : which === 'last' ? l.end - 0.5 / fps : store.time;
  const t = sourceTime(l, Math.min(Math.max(l.start, at), Math.max(l.start, l.end - 0.5 / fps)), m.duration);
  copyVideoFrame(m.src, t, m.fps).then(
    () => toast(`Copied the ${which} frame of “${l.name}” (${m.width}×${m.height})`),
    (e) => toast(`⚠ frame not copied: ${e?.message ?? e}`),
  );
}

const ClipItems: React.FC<{ target?: MenuTarget; at: number; act: (fn: () => void) => () => void }> = ({ target, at, act }) => {
  if (target?.kind !== 'layer') return null;
  const l = findClip(target.id);
  if (!l) return null;
  const sel = selectedLayerIds();
  const ids = sel.length ? sel : [l.id];
  const set = (key: 'enabled' | 'solo' | 'locked', v: boolean) => editCur((c) => c.layers.forEach((x) => { if (ids.includes(x.id)) (x as any)[key] = v || (key === 'enabled' ? false : undefined); }));
  const many = ids.length > 1 ? ` ${ids.length} clips` : '';
  /** the other selected clips: what "match to this shot" grades */
  const matchTo = sel.filter((id) => id !== l.id);
  const mv = l.kind === 'video' && l.media ? store.state.media.find((m) => m.id === l.media && m.kind === 'video') : undefined;
  return (
    <>
      <div className="cat">Clip{many ? ` ·${many}` : ` “${l.name}”`}</div>
      {l.kind === 'comp' && l.comp ? <button onClick={act(() => openComp(l.comp!, l))}><L.SquareStack /> Open composition <i>dbl-click</i></button> : null}
      {l.media || l.kind === 'comp' ? <button onClick={act(() => store.set({ mediaSel: l.kind === 'comp' ? `comp:${l.comp}` : l.media! }))}>Show in Media panel</button> : null}
      {l.kind === 'video' && !(l.sound?.split && splitOf(l)) ? <button onClick={act(() => void setSound(ids, !l.sound?.on))} title="the video's own audio, mixed with the song (extracted to a WAV the first time)">{l.sound?.on ? <L.VolumeX /> : <L.Volume2 />} Sound {l.sound?.on ? 'off' : 'on'}{many}</button> : null}
      {l.kind === 'video' && l.media && !(l.sound?.split && splitOf(l)) ? <button onClick={act(() => void splitAudio(ids))} title="the video's sound becomes an audio clip on its own track (same place, speed and fades) and the video goes silent: trim it, move it, give it a level, pan and effects, edit it in Wave"><L.Split /> Split audio to its own track{many}</button> : null}
      {l.kind === 'video' && l.sound?.split && splitOf(l) ? <button onClick={act(() => mergeAudio(ids))} title="delete the audio clip split off this one and let the video play its sound again"><L.Undo2 /> Put the audio back on the clip{many}</button> : null}
      {l.kind === 'video' && l.sound?.split && splitOf(l) ? <button onClick={act(() => store.set({ sel: { layerId: l.sound!.split! } }))}><L.Volume2 /> Select its audio clip</button> : null}
      {l.kind === 'audio' && stemsOfClip(l) ? <button onClick={act(() => openStemsClip(l))} title="its tracks, blocks, mixer and effects; the clip plays the new mix a moment after you leave the DAW"><L.AudioWaveform /> Open its stems in the DAW <i>dbl-click</i></button> : null}
      {l.kind === 'audio' && soundItem(l) ? <button onClick={act(() => store.set({ mediaSel: soundItem(l)!.id }))}>Show in Media panel</button> : null}
      {(l.kind === 'video' && l.sound?.src) || l.kind === 'audio' ? <button onClick={act(() => void openClip(l.id))} title="cuts, copy / paste, levels on a curve, down to the sample"><L.AudioLines /> Edit {l.kind === 'audio' ? 'in Wave' : 'its sound in Wave'} {l.kind === 'audio' && !stemsOfClip(l) ? <i>dbl-click</i> : null}</button> : null}
      {mv ? (
        <>
          <button onClick={act(() => copyFrame(l, mv, 'first'))} title="the first frame this clip shows, at the file's full resolution, as an image on the clipboard"><L.ImageDown /> Copy first frame</button>
          <button onClick={act(() => copyFrame(l, mv, 'last'))} title="the last frame this clip shows, at the file's full resolution, as an image on the clipboard"><L.ImageDown /> Copy last frame</button>
          {store.time >= l.start && store.time < l.end ? (
            <button onClick={act(() => copyFrame(l, mv, 'current'))} title="the frame this clip shows at the playhead, at the file's full resolution, as an image on the clipboard"><L.ImageDown /> Copy current frame</button>
          ) : null}
        </>
      ) : null}
      {l.kind !== 'audio' && matchTo.length && !matchProblem(l) ? (
        <button onClick={act(() => { void matchShot(matchTo, l.id, true); })} title="the same, judged by the frames where each selected clip meets this one (the end of one, the start of the other), so the picture carries on across the cut">
          <L.Pipette /> Match {matchTo.length > 1 ? `${matchTo.length} selected clips` : 'the selected clip'} at the cut
        </button>
      ) : null}
      {l.kind !== 'audio' && matchTo.length && !matchProblem(l) ? (
        <button onClick={act(() => { void matchShot(matchTo, l.id); })} title="grade the selected clips (colour cast, tones, saturation) to look like this one: their Color correction is set from a few frames of each">
          <L.Pipette /> Match {matchTo.length > 1 ? `${matchTo.length} selected clips` : 'the selected clip'} to this shot
        </button>
      ) : null}
      {l.kind !== 'audio' ? <button onClick={(e) => {
        // this menu makes way for the effects dropdown, in its place
        const at = anchorOf(e.currentTarget);
        act(() => store.set({ ...(ids.includes(store.state.sel.layerId ?? '') ? {} : { sel: { layerId: l.id } }), fxMenu: { anchor: { ...at, bottom: at.top }, ids } }))();
      }}><L.Sparkles /> Add effect{many}… <i>▸</i></button> : null}
      {l.kind === 'audio' ? null : store.state.isolate === l.id
        ? <button onClick={act(exitIsolation)}><L.ArrowLeft /> Exit isolation <i>Esc</i></button>
        : <button onClick={act(() => isolateClip(l.id, at))} title="this clip alone on the player, the others faded; click another clip to go back"><L.Focus /> Isolate{l.kind === 'comp' ? '' : <i>dbl-click</i>}</button>}
      <button onClick={act(() => set('enabled', !l.enabled))}>{l.kind === 'audio' ? (l.enabled ? <><L.VolumeX /> Mute</> : <><L.Volume2 /> Unmute</>) : l.enabled ? <><L.EyeOff /> Disable</> : <><L.Eye /> Enable</>}{many}</button>
      <button onClick={act(() => set('solo', !l.solo))}>{l.solo ? 'Unsolo' : 'Solo'}{many}</button>
      <button onClick={act(() => set('locked', !l.locked))}>{l.locked ? 'Unlock' : 'Lock'}{many}</button>
      {l.kind !== 'audio' && prevClip(cur().layers, l) ? (l.trans
        ? <><button onClick={act(() => store.set({ sel: { trans: l.id } }))}>Edit transition in <i>{transName(l.trans.type)}</i></button>
          <button onClick={act(() => removeTransition(l.id))}>Remove transition in</button></>
        : <button onClick={act(() => addTransition(l.id))} title="from the clip right before it on this track — the last used type and settings">Add transition in</button>) : null}
      {canExplode(l) ? <button onClick={act(() => { explodeSequence(l.id).catch((err) => alert(String(err))); })} title="one image clip per background, Cross fades in between (same timing)"><L.Scissors /> Convert to clips + transitions</button> : null}
      {l.kind !== 'audio' ? <button onClick={act(() => nestSelection(ids))}><L.SquareStack /> Nest{many || ' clip'} into a composition <i>N</i></button> : null}
      {l.kind === 'comp' ? <button disabled={isRemapped(l)} onClick={act(() => unnest(l.id))} title={isRemapped(l) ? 'not while Time remap is on: the clips inside can\'t take over its timing' : "put the composition's clips back here (trimmed to this clip) and remove the comp clip"}><L.Ungroup /> Un-nest (contents back here)</button> : null}
      <button className="danger" onClick={act(() => deleteClips(ids, false))}>Delete{many || ' clip'} <i>{store.state.editMode === 'ripple' ? '' : 'Del'}</i></button>
      <button className="danger" onClick={act(() => deleteClips(ids, true))} title="delete and pull everything after it back by its length (all tracks)">Ripple delete{many} <i>{store.state.editMode === 'ripple' ? 'Del' : ''}</i></button>
      <div className="sep" />
    </>
  );
};

/** track items (head or empty space on a track, or the track of a right-clicked clip) */
const TrackItems: React.FC<{ target?: MenuTarget; /** where in time the menu was opened */ at: number; act: (fn: () => void) => () => void }> = ({ target, at, act }) => {
  const c = cur();
  const id = target?.kind === 'track' ? target.id : target?.kind === 'layer' ? findClip(target.id)?.track : undefined;
  const i = c.tracks.findIndex((t) => t.id === id);
  if (i < 0) return null;
  const t = c.tracks[i];
  const n = c.layers.filter((l) => l.track === t.id).length;
  return (
    <>
      <div className="cat">Track “{t.name}” · {n} clip{n === 1 ? '' : 's'}</div>
      {!isAudioTrack(t) ? <button onClick={act(() => generateOnTrack(t.id, at))} title="the Generate popup: the picture lands on this track, here"><L.Sparkles /> Generate a picture here…</button> : null}
      <button onClick={act(() => addTrack(i + 1, undefined, isAudioTrack(t) ? 'audio' : undefined))}><L.Plus /> New {isAudioTrack(t) ? 'audio ' : ''}track above</button>
      <button onClick={act(() => addTrack(i, undefined, isAudioTrack(t) ? 'audio' : undefined))}><L.Plus /> New {isAudioTrack(t) ? 'audio ' : ''}track below</button>
      {!isAudioTrack(t) ? <button onClick={act(() => addTrack(c.tracks.filter(isAudioTrack).length, undefined, 'audio'))}><L.Volume2 /> New audio track</button> : null}
      {isAudioTrack(t) ? <button onClick={(e) => { const x = e.clientX, y = e.clientY; act(() => void pickSounds(t.id, x, y))(); }} title="sound files of the project as clips on this track, at the playhead"><L.FilePlus /> Add sounds…</button> : null}
      <button onClick={act(() => editTrack(t.id, (x) => { x.hidden = !x.hidden || undefined; }))}>{isAudioTrack(t) ? (t.hidden ? <><L.Volume2 /> Unmute track</> : <><L.VolumeX /> Mute track</>) : t.hidden ? <><L.Eye /> Show track</> : <><L.EyeOff /> Hide track</>}</button>
      <button onClick={act(() => editTrack(t.id, (x) => { x.locked = !x.locked || undefined; }))}>{t.locked ? 'Unlock track' : 'Lock track'}</button>
      <button onClick={act(() => { const ids = c.layers.filter((l) => l.track === t.id).map((l) => l.id); store.set({ sel: ids.length ? { layerId: ids[0], layerIds: ids } : {} }); })} disabled={!n}>Select its clips</button>
      <button onClick={act(() => compact())}><L.FoldVertical /> Compact all tracks</button>
      <button className="danger" disabled={c.tracks.filter((x) => !isAudioTrack(x)).length <= 1 && !isAudioTrack(t) && !n} onClick={act(() => { if (!n || confirm(`Delete track “${t.name}” and its ${n} clip(s)?`)) deleteTrack(t.id); })}>Delete track{n ? ` + ${n} clip${n === 1 ? '' : 's'}` : ''}</button>
      <div className="sep" />
    </>
  );
};
