import { removeTransition } from './transitionActions';
import { keyBeside } from './Props';
import { cueTimes } from '../core/cues';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cloneLayer } from '../core/project';
import { isRemapped } from '../core/remap';
import { containerOf, hasInPoint, playRate } from '../core/timeline';
import type { Track } from '../core/types';
import { Inspector } from './Inspector';
import { tagDigit, tagSelectedClips } from './tagActions';
import { Splitter, startDrag, usePersistedSize } from './Resizer';
import { PlanScreen } from './plan/PlanScreen';
import { swapStage, trackStages } from './stageSwap';
// the Script stage brings its own editor (CodeMirror): loaded when the stage is first opened
const ScriptScreen = React.lazy(() => import('./script/ScriptScreen').then((m) => ({ default: m.ScriptScreen })));
const PocScreen = React.lazy(() => import('./poc/PocScreen').then((m) => ({ default: m.PocScreen })));
const StoryboardScreen = React.lazy(() => import('./script/StoryboardScreen').then((m) => ({ default: m.StoryboardScreen })));
import { AiLogHost, BusyToast } from './AiLog';
import { checkNewFootage } from './mediaActions';
import { startJobsWatch } from './jobs';
import { getPlayer, startPreviewCache } from './previewCache';
import type { Player } from '../render/player';
import { RenderScreen, closeRender } from './RenderScreen';
import { FootageMenu } from './FootageMenu';
import { MediaPanel, type MediaMode } from './MediaPanel';
import { MediaScreen } from './MediaScreen';
import { groupLayers, groupOf, selectedLayerIds, ungroup } from './groups';
import { clipboardKind, copyClips, hasClips, pasteClips } from './clipClipboard';
import { copyFromPanel, deletePickedEffects, pastePanelClip, readPanelClip } from './propClipboard';
import { Toast, toast } from './toast';
import { isTyping } from './feViews';
import { addFilesToTimeline, clipboardMedia, pasteMediaFiles } from './pasteMedia';
import { clipboardScene, pasteSceneToTimeline } from './pasteScene';
import { copyKeys, deleteKeys, hasClipKeys, layerTracks, pasteKeys } from './dopesheet';
import { AreaCircles } from './AreaOverlay';
import { areasOn } from './areaMatch';
import { compareAt, savedScopes, swapCompare, toggleCompare, toggleScopes } from './compare';
import { CompareView } from './CompareView';
import { Scopes } from './Scopes';
import { MeshOverlay } from './MeshOverlay';
import { MaskOverlay } from './MaskOverlay';
import { copyMask, pasteMask, readMaskClip } from './maskClipboard';
import { setMaskEdit } from './maskEdit';
import { KeyOverlay } from './KeyOverlay';
import { ScreenOverlay } from './ScreenOverlay';
import { TrackOverlay } from './TrackOverlay';
import { toggleTransform, TransformOverlay } from './TransformOverlay';
import { EffectMenuHost } from './EffectMenu';
import { MasterVolume } from './MasterVolume';
import { Frozen, fmtTime, store, tempoNow, useStore, useTempo, useTime, outOf, outNow } from './store';
import { getSetting, useSetting } from './settingsStore';
import { cutTemplate } from '../core/templates';
import { cur, deleteClips, editCur, exitComp, exitIsolation, findClip, nestSelection, setEditMode, shiftClipKeys } from './tracks';
import { Timeline, visibleClipIds } from './Timeline';
import { useZoomPan, ZOOM_MAX, ZOOM_MIN } from './useZoomPan';
import { LyricsScreen } from './lyrics/LyricsScreen';
import { DawScreen } from './daw/DawScreen';
import { WaveScreen } from './wave/WaveScreen';
import { Scene3DScreen } from './scene3d/Scene3DScreen';
import { SkillDialogs } from './plan/skills/Dialog';
import { GenDialogs } from './plan/gen/Dialogs';
import { GeneratePopup } from './plan/gen/popup';
import { TooltipHost } from './Tooltip';
import { HistoryHost } from './history/HistoryPanel';
import { ShortcutsHost, openShortcuts } from './Shortcuts';
import { SettingsHost } from './Settings';
import { TopBar, openStageHistory, setSideOff } from './TopBar';
import { useZoomTarget } from './viewZoom';
import { startMixWatch } from './daw/mixdown';
import { startStemWatch } from './daw/stemMix';

// the panels of the editor proper take no props, so while a stage is open over them (Frozen) nothing redraws them
const PanelInspector = React.memo(Inspector);
const PanelTimeline = React.memo(Timeline);
const PanelMedia = React.memo(MediaPanel);

const Preview: React.FC = () => {
  const mode = useStore((s) => s.mode);
  const W = useStore((s) => outOf(s).width);
  const H = useStore((s) => outOf(s).height);
  const problem = useStore((s) => s.previewProblem);
  const xform = useStore((s) => s.xform && s.mode === 'edit');
  const buffering = useStore((s) => s.buffering);
  const comparing = useStore((s) => s.mode === 'edit' && compareAt(s) !== null), areas = useStore(areasOn);
  const zp = useZoomPan(mode === 'edit' ? ZOOM_MIN : 1);
  useZoomTarget(mode === 'edit', {
    label: 'player', value: zp.zoom, min: ZOOM_MIN, max: ZOOM_MAX,
    set: (z) => zp.zoomTo(z, true), fit: zp.reset, actual: () => zp.actualSize(W, H),
  });
  const view = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // the preview's player draws the open composition with the renderer exports use (render/player.ts, previewCache.ts)
  useEffect(() => {
    const p = getPlayer();
    p.attach(view.current);
    p.fullscreenEl = root.current;
    return () => p.attach(null);
  }, []);

  return (
    <div className={`preview ${xform ? 'xforming' : ''} ${comparing ? 'comparing' : ''} ${areas ? 'areas' : ''}`} ref={root} onDoubleClick={(e) => { if (e.target === view.current) { const p = getPlayer(); if (p.isFullscreen()) p.exitFullscreen(); else p.requestFullscreen(); } }}>
      <div className="pv-view" ref={zp.viewRef}>
      <div className="pv-zoom" ref={zp.zoomRef}>
      <canvas ref={view} className="pv-canvas" width={W / 2} height={H / 2} />
      {mode === 'edit' ? <TransformOverlay zoom={zp.zoom} /> : null}
      {mode === 'edit' ? <MeshOverlay /> : null}
      {mode === 'edit' ? <MaskOverlay zoom={zp.zoom} /> : null}
      {mode === 'edit' ? <KeyOverlay /> : null}
      <TrackOverlay />
      <ScreenOverlay />
      {comparing ? <AreaCircles side="own" zoom={zp.zoom} /> : null}
      </div>
      </div>
      {comparing ? <CompareView zoomRef={zp.twinRef} zoom={zp.zoom} /> : null}
      {buffering ? <div className="pv-buffering">Caching ahead {Math.min(buffering.done, buffering.total)}/{buffering.total}</div> : null}
      {problem ? <div className="pv-problem" title={problem}><L.TriangleAlert /> {problem.split('\n')[0]}</div> : null}
      {mode === 'edit' ? (
        <button className="fs-btn" title="full screen (F, Esc to exit)" onClick={() => getPlayer().requestFullscreen()}><L.Maximize /></button>
      ) : null}
      {zp.zoom !== 1 ? (
        <button className="zoom-btn" title={`zoomed to ${Math.round(zp.zoom * 100)}% — back to fit (pinch / ctrl+wheel zooms, drag or two-finger scroll pans)`} onClick={zp.reset}>
          100%
        </button>
      ) : null}
    </div>
  );
};

const BeatLamp: React.FC = () => {
  const t = useTime();
  const tempo = useTempo();
  const b = tempo.at(t);
  const bpb = b.section?.beatsPerBar ?? 4;
  const flash = Math.exp(-b.sinceBeat / 0.12);
  return (
    <div className="beatlamp" title="beat grid indicator — check it pulses on the kick">
      {Array.from({ length: bpb }, (_, i) => (
        <span key={i} className={i === b.beatInBar ? (i === 0 ? 'bar' : 'on') : ''} style={{ opacity: i === b.beatInBar ? 0.4 + 0.6 * flash : 0.25 }} />
      ))}
      <span className="bpm">{b.bpm.toFixed(1)}</span>
      <span className="secname">{b.section?.label ?? ''}</span>
    </div>
  );
};

/** Loop toggle + A/B points. Click A/B = set at playhead · Shift+click = clear · Ctrl+click = jump there. */
const LoopControls: React.FC<{ t: number }> = ({ t }) => {
  const loop = useStore((s) => s.loop);
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const dur = useStore((s) => containerOf(s.project, s.comp).duration);
  const ranged = inP !== null || outP !== null;
  const a = inP ?? 0, b = outP ?? dur;
  const point = (which: 'inPoint' | 'outPoint', v: number | null) => (e: React.MouseEvent) => {
    if (e.shiftKey) return store.set({ [which]: null } as any);
    if (e.ctrlKey || e.metaKey) return v !== null && store.seek(v);
    store.set({ [which]: +t.toFixed(3) } as any);
  };
  return (
    <div className={`loopctl ${loop ? 'on' : ''}`}>
      <button className={`loopbtn ${loop ? 'on' : ''}`} onClick={() => store.set({ loop: !loop })} title={`loop ${ranged ? 'A→B' : 'the whole song'} (L)`}><L.Repeat /></button>
      <button className={`ab ${inP !== null ? 'set' : ''}`} onClick={point('inPoint', inP)} title="A: set at playhead (I) · Shift+click clears · Ctrl+click jumps there">A <span>{inP !== null ? fmtTime(inP) : '—'}</span></button>
      <button className={`ab ${outP !== null ? 'set' : ''}`} onClick={point('outPoint', outP)} title="B: set at playhead (O) · Shift+click clears · Ctrl+click jumps there">B <span>{outP !== null ? fmtTime(outP) : '—'}</span></button>
      {ranged ? <span className="dim len" title="loop length">{(b - a).toFixed(2)}s</span> : null}
      {ranged ? <button className="ab clr" onClick={() => store.clearLoopRange()} title="clear A/B (Shift+I, Shift+O)"><L.X /></button> : null}
    </div>
  );
};

const Transport: React.FC = () => {
  const t = useTime();
  const playing = useStore((s) => s.playing);
  const project = useStore((s) => s.project);
  const dur = useStore((s) => containerOf(s.project, s.comp).duration);
  const autoKey = useStore((s) => s.autoKey);
  const timeFormat = useSetting('ui.timeFormat'); // re-render when the time format changes
  const xform = useStore((s) => s.xform);
  const maskOn = useStore((s) => s.maskEdit);
  const comparing = useStore((s) => compareAt(s) !== null);
  const scopes = useStore((s) => !!s.scopes);
  const editing = useStore((s) => s.mode === 'edit');
  const isolated = useStore((s) => (s.isolate ? containerOf(s.project, s.comp).layers.find((l) => l.id === s.isolate)?.name : undefined));
  const p = () => (window as any).__player as Player | undefined;
  return (
    <div className={`transport ${editing && isolated !== undefined ? 'isolating' : ''}`}>
      <button onClick={() => store.seek(0)}><L.SkipBack /></button>
      <button className="play" onClick={() => p()?.toggle()}>{playing ? <L.Pause /> : <L.Play />}</button>
      <span className="tc">{fmtTime(t)} <span className="dim">/ {fmtTime(dur)}{timeFormat === 'frames' ? '' : ` · f${Math.round(t * outNow().fps)}`}</span></span>
      <BeatLamp />
      <span className="grow" />
      {editing && isolated !== undefined ? (
        <button className="isobtn" onClick={exitIsolation} title={`showing “${isolated}” alone — back to the full composition (Esc)`}><L.X /> exit isolation</button>
      ) : null}
      {editing ? (
        <button className={`xfbtn ${xform ? 'on' : ''}`} onClick={toggleTransform}
          aria-label="transform" title="transform the selected clip on the player (R): drag to move · corners scale · knob rotates · drag the target to place the transform center"><L.Move3D /></button>
      ) : null}
      {editing ? (
        <button className={`xfbtn ${maskOn ? 'on' : ''}`} onClick={() => setMaskEdit(!maskOn)}
          aria-label="mask" title="show / hide the mask controls on the player: the points and curve handles of the selected path mask (Inspector → Masks)"><L.PenTool /></button>
      ) : null}
      {editing ? (
        <button className={`xfbtn ${comparing ? 'on' : ''}`} onClick={toggleCompare}
          aria-label="compare" title="compare two frames side by side (X): a blue marker stays at this frame while you move the playhead · drag the marker in the ruler · Shift+X swaps the two"><L.Columns2 /></button>
      ) : null}
      {editing ? (
        <button className={`xfbtn ${scopes ? 'on' : ''}`} onClick={toggleScopes}
          aria-label="scopes" title="the RGB waveform of the picture, of the frame on screen or over time (W)"><L.ChartArea /></button>
      ) : null}
      <MasterVolume />
      <LoopControls t={t} />
      <label className="chk" title="when on, changing an un-animated param creates a keyframe"><input type="checkbox" checked={autoKey} onChange={(e) => store.set({ autoKey: e.target.checked })} /> auto-key</label>
    </div>
  );
};

/** put a note on the OS clipboard for an in-app copy (clips / keyframes live in memory) */
const osNote = (what: string) => { navigator.clipboard?.writeText(`mvgen: ${what}`).catch(() => {}); };

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((window as any).__mvModalKeys) return; // a full-screen editor (morph points) owns the keys
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      const s = store.state;
      if (s.matchPick && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); store.set({ matchPick: null }); toast('Match shot cancelled'); return; }
      if (areasOn(s) && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); store.set({ areas: s.areas!.first ? { first: null } : null }); return; } // the half picked area, then the areas
      if (s.placing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); store.set({ placing: null }); return; } // cancel "place footage"
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !(e.target as HTMLElement | null)?.isContentEditable) { e.preventDefault(); openShortcuts(); return; }
      // Tab: to the stage used before this one (Plan ↔ Edit until two others have been), from every stage — the Script text
      // included; other text being edited, a menu of completions or a dialog keep their Tab
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && s.mode !== 'render') {
        const t = e.target as HTMLElement;
        if ((!t.isContentEditable || t.closest('.cm-editor')) && !document.querySelector('.cm-tooltip-autocomplete, [role="dialog"]')) { e.preventDefault(); swapStage(); return; }
      }
      if (s.mode === 'lyrics' || s.mode === 'script' || s.mode === 'storyboard' || s.mode === 'daw' || s.mode === 'wave' || s.mode === '3d' || s.mode === 'poc' || s.mode === 'media') return; // the lyrics, Script, DAW, Wave, 3D and POC stages own their keys
      if (s.mode === 'plan') {
        // the Plan stage: its canvas and timeline handle their own keys; only history is global
        const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); store.doUndo(); }
        else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); store.doRedo(); }
        else if (k === 'h' && !ctrl) openStageHistory();
        return;
      }
      const fps = outOf(s).fps;
      const player = (window as any).__player as Player | undefined;
      const tempo = tempoNow();
      const c = cur(s.project);
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (k === ' ') { e.preventDefault(); player?.toggle(); return; }
      if (k === 'f' && !ctrl && !e.altKey && !e.shiftKey && player) { e.preventDefault(); if (player.isFullscreen()) player.exitFullscreen(); else player.requestFullscreen(); return; }
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); store.doUndo(); return; }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); store.doRedo(); return; }
      if (ctrl && k === 's') { e.preventDefault(); store.save(); return; }
      if (k === 'x' && !ctrl && !e.altKey) { e.preventDefault(); if (e.shiftKey) swapCompare(); else toggleCompare(); return; }
      if (k === 'w' && !ctrl && !e.altKey && !e.shiftKey) { e.preventDefault(); toggleScopes(); return; }
      if (ctrl && k === 'a' && !e.shiftKey && !e.altKey) {
        // select every clip the timeline is showing
        e.preventDefault();
        const ids = visibleClipIds();
        store.set({ sel: ids.length ? { layerId: ids[ids.length - 1], layerIds: ids } : {}, keySel: [] });
        return;
      }
      // what the properties panel selects (effects, property rows) goes as JSON, and so does the selected path mask; else
      // keyframes: copy the dopesheet selection, paste at the playhead (onto the selected layer)
      // (the OS clipboard gets a note too, so an older picture on it doesn't win the next Ctrl+V — see onPaste)
      if (ctrl && k === 'c' && !e.shiftKey && !window.getSelection()?.toString()) {
        if (copyFromPanel() || copyMask()) { e.preventDefault(); return; }
        if (s.keySel.length) { e.preventDefault(); const n = copyKeys(s.keySel); clipboardKind.last = 'keys'; osNote(`${n} keyframe(s)`); return; }
        const lyr = s.sel.lyricLines?.length ? s.sel.lyricLines : s.sel.lyric ? [s.sel.lyric.line] : [];
        if (lyr.length) { e.preventDefault(); import('./lyricsActions').then(({ copyLyricLines }) => copyLyricLines(lyr, s.sel.lyric?.word)); return; }
        if (selectedLayerIds().length) { const n = copyClips(); if (n) { e.preventDefault(); osNote(`${n} clip(s)`); return; } }
      }
      // Ctrl+V: handled in onPaste (a picture / video on the OS clipboard becomes footage + a clip; else clips / keyframes)
      const lw = s.sel.lyric;
      if (lw && lw.word !== undefined && e.altKey && (k === 'arrowleft' || k === 'arrowright')) {
        // nudge the selected word (Settings → Stages → Edit: 10 ms, Shift 50 ms), kept between its neighbours
        e.preventDefault();
        const step = (k === 'arrowleft' ? -1 : 1) * getSetting(e.shiftKey ? 'edit.lyricNudgeShiftMs' : 'edit.lyricNudgeMs') / 1000;
        store.edit((p) => {
          const flat = p.lyrics?.lines.flatMap((l) => l.words.map((w) => ({ l, w }))) ?? [];
          const line = p.lyrics?.lines.find((x) => x.id === lw.line);
          const w = line?.words[lw.word!];
          if (!w) return;
          const k2 = flat.findIndex((f) => f.w === w);
          const lo = k2 > 0 ? flat[k2 - 1].w.e : 0, hi = k2 < flat.length - 1 ? flat[k2 + 1].w.t : p.duration;
          const d = Math.max(lo - w.t, Math.min(hi - w.e, step));
          w.t = +(w.t + d).toFixed(3); w.e = +(w.e + d).toFixed(3); w.src = 'manual';
          store.seek(w.t);
        }, `nudge-${lw.line}-${lw.word}`);
        return;
      }
      if (lw && s.sel.lyricLines && s.sel.lyricLines.length > 1 && (k === 'delete' || k === 'backspace')) {
        const gone = new Set(s.sel.lyricLines);
        store.edit((p) => { if (p.lyrics) p.lyrics.lines = p.lyrics.lines.filter((x) => !gone.has(x.id)); });
        store.set({ sel: {} });
        return;
      }
      if (lw && (k === 'delete' || k === 'backspace')) {
        store.edit((p) => {
          const line = p.lyrics?.lines.find((x) => x.id === lw.line);
          if (!line || !p.lyrics) return;
          if (lw.word !== undefined) line.words.splice(lw.word, 1);
          if (lw.word === undefined || !line.words.length) p.lyrics.lines = p.lyrics.lines.filter((x) => x.id !== line.id);
        });
        store.set({ sel: {} });
        return;
      }
      if (k === 'c' && !ctrl) { import('./lyricsActions').then(({ addCue }) => addCue(store.time)); return; }
      if (k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault();
        const dir = k === 'arrowleft' ? -1 : 1;
        if (e.shiftKey) {
          // the next beat on another frame
          const target = keyBeside(tempo.beatsBetween(store.time - 8, store.time + 8).map((b) => b.t), store.time, dir);
          if (target !== undefined) store.seek(target);
        } else store.seek(store.time + (dir * Math.max(1, Math.round(getSetting('edit.nudgeFrames')))) / fps); // Settings → Stages → Edit
        return;
      }
      if (k === 'home') { store.seek(0); return; }
      if (k === 'end') { store.seek(c.duration); return; }
      if (k === '[' || k === ']') {
        const bounds = [0, ...tempo.sections.map((x) => x.start), ...(s.comp ? [] : [...s.project.markers.map((m) => m.t), ...(s.project.cues ?? []).flatMap(cueTimes)])].sort((a, b) => a - b);
        const tgt = keyBeside(bounds, store.time, k === ']' ? 1 : -1);
        if (tgt !== undefined) store.seek(tgt);
        return;
      }
      if (k === 'tab' && !ctrl) { e.preventDefault(); if (s.mode === 'render') closeRender(); else swapStage(); return; }
      if (k === 'h' && !ctrl && s.mode === 'edit') { openStageHistory(); return; }
      if (s.mode === 'render') return; // that screen owns the remaining keys (Esc closes it)
      const digit = tagDigit(e);
      if (digit !== null && tagSelectedClips(digit)) { e.preventDefault(); return; }
      // edit modes: V = normal (select / move), B = ripple
      if (k === 'v' && !ctrl) { setEditMode('normal'); return; }
      if (k === 'b' && !ctrl) { setEditMode('ripple'); return; }
      if (k === 'n' && !ctrl) {
        // nest the selected clips into a new composition (precompose)
        const ids = selectedLayerIds();
        if (ids.length) nestSelection(ids);
        return;
      }
      if (ctrl && k === 'g') {
        e.preventDefault();
        if (e.shiftKey) {
          const g = s.sel.groupId ?? (s.sel.layerId ? groupOf(s.project, s.sel.layerId)?.id : undefined);
          if (g) ungroup(g);
        } else groupLayers(selectedLayerIds());
        return;
      }
      if ((k === 'delete' || k === 'backspace') && deletePickedEffects()) { e.preventDefault(); return; }
      if ((k === 'delete' || k === 'backspace') && s.keySel.length) {
        // dopesheet keys win over the layer
        deleteKeys(s.keySel);
        return;
      }
      if ((k === 'delete' || k === 'backspace') && s.sel.trans) {
        // a selected cut: remove its transition (the clips stay)
        removeTransition(s.sel.trans);
        return;
      }
      if (k === 'delete' || k === 'backspace') {
        const ids = new Set(selectedLayerIds());
        if (ids.size) deleteClips([...ids]); // ripple mode pulls what follows back
        return;
      }
      if (ctrl && k === 'd') {
        e.preventDefault();
        const l = findClip(s.sel.layerId);
        if (l) {
          // the copy goes right after the original on the same track when there's room, else right above it
          const copy = cloneLayer(l);
          const len = l.end - l.start;
          const free = !c.layers.some((x) => x.track === l.track && x.start < l.end + len - 1e-6 && x.end > l.end + 1e-6);
          if (free) { copy.start = l.end; copy.end = l.end + len; }
          if (free) shiftClipKeys(copy, copy.start - l.start);
          editCur((d) => {
            if (!free) {
              const i = d.tracks.findIndex((tr) => tr.id === l.track);
              const nt: Track = { id: `t${Math.random().toString(36).slice(2, 8)}`, name: `${d.tracks[i]?.name ?? 'V'} copy`, ...(d.tracks[i]?.kind ? { kind: d.tracks[i].kind } : {}) };
              d.tracks.splice(i + 1, 0, nt);
              copy.track = nt.id;
            }
            d.layers.push(copy as any);
          });
          store.set({ sel: { layerId: copy.id } });
        }
        return;
      }
      if (k === 'r' && !ctrl && !e.altKey && !e.shiftKey) { toggleTransform(); return; }
      if (k === 's' && !ctrl) {
        // split selected layer at playhead
        const l = findClip(s.sel.layerId);
        const t = store.time;
        const half = 0.5 / outOf(s).fps;
        if (l && t > l.start + half && t < l.end - half) {
          const right = cloneLayer(l);
          right.name = l.name;
          right.start = t;
          delete right.trans; // the new cut starts as a plain cut
          // keep the footage / composition continuous across the cut (a time remap already is: its keys are in place)
          if (hasInPoint(l) && !isRemapped(l)) {
            const off = typeof l.params.offset === 'number' ? l.params.offset : 0;
            const sp = playRate(l);
            right.params = { ...right.params, offset: off + (t - l.start) * sp };
          }
          editCur((d) => {
            const x = d.layers.find((y) => y.id === l.id)!;
            x.end = t;
            x.fadeOut = 0;
            right.fadeIn = 0;
            cutTemplate(x, right);
            d.layers.push(right as any);
            // the new half stays in the same groups
            d.groups?.forEach((g) => { if (g.layerIds.includes(l.id)) g.layerIds.push(right.id); });
          });
          store.set({ sel: { layerId: right.id }, ...(s.isolate === l.id ? { isolate: right.id } : {}) }); // the playhead is on the new half
        }
        return;
      }
      if (k === 'm' && !s.comp) { store.edit((p) => { p.markers.push({ t: +store.time.toFixed(3), label: `M${p.markers.length + 1}` }); p.markers.sort((a, b) => a.t - b.t); }); return; }
      if (k === 'i') { store.set({ inPoint: e.shiftKey ? null : store.time }); return; }
      if (k === 'o') { store.set({ outPoint: e.shiftKey ? null : store.time }); return; }
      if (k === 'l') { store.set({ loop: !s.loop }); return; }
      if ((k === 'j' || k === 'k') && !ctrl && !e.altKey && s.mode === 'edit') {
        // J / K: the previous / next keyframe of the selected clips
        const ts = selectedLayerIds().flatMap((id) => { const l = findClip(id); return l ? layerTracks(l).flatMap((tr) => tr.keys.map((q) => q.t)) : []; }).sort((a, b) => a - b);
        const tgt = keyBeside(ts, store.time, k === 'k' ? 1 : -1);
        if (tgt !== undefined) store.seek(tgt);
        return;
      }
      if (k === 'a') { store.set({ autoKey: !s.autoKey }); return; }
      if (k === 't') {
        const taps = [...s.taps.filter((x) => store.time - x < 20), store.time];
        const si = s.project.tempo.findIndex((x) => store.time >= x.start && store.time < x.end);
        store.set({ taps, sel: si >= 0 ? { section: si } : s.sel });
        return;
      }
      if (k === 'escape') {
        if (s.isolate && s.mode === 'edit') { exitIsolation(); return; }
        // first Esc clears the selection, the next one leaves a focused group
        if (s.keySel.length) { store.set({ keySel: [] }); return; }
        if (!Object.keys(s.sel).length && s.focusGroup) { store.set({ focusGroup: null }); return; }
        // with nothing selected, Esc backs out of an open composition
        if (!Object.keys(s.sel).length && s.comp) { exitComp(); return; }
        store.set({ sel: {} });
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if ((window as any).__mvModalKeys || e.defaultPrevented || isTyping(e.target) || (e.target as HTMLElement)?.isContentEditable) return;
      const s = store.state;
      if (s.mode === 'lyrics' || s.mode === 'script' || s.mode === 'storyboard' || s.mode === 'daw' || s.mode === 'wave' || s.mode === '3d' || s.mode === 'poc' || s.mode === 'plan' || document.querySelector('.fe-modal, .hist-host')) return;
      // a picture / video from outside → new footage in a media folder, and (with the timeline showing) a clip at the
      // playhead; from the other screens, "place it on the timeline"
      const files = clipboardMedia(e.clipboardData);
      if (files.length) {
        e.preventDefault();
        if (s.mode === 'edit') void addFilesToTimeline(files, { t: +store.time.toFixed(3) });
        else void pasteMediaFiles(files);
        return;
      }
      // a 3D range copied in the 3D stage → a 3D scene clip at the playhead
      const scene = s.mode === 'edit' ? clipboardScene(e.clipboardData?.getData('text/plain') ?? '') : null;
      if (scene) { e.preventDefault(); void pasteSceneToTimeline(scene, store.time); return; }
      if (s.mode === 'media') return;
      // a path mask → over the selected one, or a new one on the selected clips
      const mask = readMaskClip(e.clipboardData?.getData('text/plain') ?? '');
      if (mask) { e.preventDefault(); if (s.mode === 'edit') pasteMask(mask); return; }
      // effects / properties copied in the panel (or effect JSON from anywhere) → onto the selected clips
      const panel = readPanelClip(e.clipboardData?.getData('text/plain') ?? '');
      if (panel) { e.preventDefault(); if (s.mode === 'edit') pastePanelClip(panel); return; }
      const wantClips = hasClips() && (clipboardKind.last === 'clips' || !hasClipKeys());
      if (wantClips) { e.preventDefault(); pasteClips(store.time); return; }
      if (hasClipKeys()) { e.preventDefault(); pasteKeys(store.time); }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); };
  }, []);
}

const RAIL = 26;
const GAP = 5;
/** the player column never gets narrower than this */
const STAGE_MIN = 240;

function useWindowWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return w;
}

// pane sizes persist per browser
const PANE_DEFAULTS = { tl: () => Math.round(window.innerHeight * 0.38), edit: () => 360, media: () => 300 };

export const App: React.FC = () => {
  useShortcuts();
  useEffect(() => trackStages(), []);
  useEffect(() => { store.set({ scopes: savedScopes() }); }, []);
  // clips dropped into the project folder while the editor was in the background
  useEffect(() => {
    startJobsWatch(); // background jobs (flow, analysis, render, scans), also those still running from before a reload
    startMixWatch(); // the DAW mix feeding the video: re-bounced after DAW edits
    startStemWatch(); // stem audios: their mix.wav follows their session
    startPreviewCache();
    const f = () => { if (document.visibilityState === 'visible') checkNewFootage(); };
    window.addEventListener('focus', f);
    document.addEventListener('visibilitychange', f);
    return () => { window.removeEventListener('focus', f); document.removeEventListener('visibilitychange', f); };
  }, []);
  const mode = useStore((s) => s.mode);
  const [tlH, setTlH] = usePersistedSize('tl', PANE_DEFAULTS.tl);
  const [side, setSide] = usePersistedSize('edit', PANE_DEFAULTS.edit);
  const [mediaW, setMediaW] = usePersistedSize('media', PANE_DEFAULTS.media);
  const [mediaMode, setMediaModeState] = useState<MediaMode>(() => {
    try { const m = localStorage.getItem('mv.media.mode'); return m === 'collapsed' || m === 'full' ? m : 'docked'; } catch { return 'docked'; }
  });
  // collapsed: the rail opens the panel as an overlay over the player (click outside / Esc closes it)
  const [peekMedia, setPeekMedia] = useState(false);
  const setMediaMode = (m: MediaMode) => { setMediaModeState(m); setPeekMedia(false); try { localStorage.setItem('mv.media.mode', m); } catch { /* ignore */ } };
  const floatRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!peekMedia) return;
    const down = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (floatRef.current?.contains(el) || el.closest('.media-rail, .popover')) return;
      setPeekMedia(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPeekMedia(false); };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [peekMedia]);
  // F2 on the Edit stage, text fields included: hides the panel / drawer if it shows, else brings back what it hid
  // (captured, so it wins over the panel's own keys — renaming with F2 is for the Media stage)
  const f2Hid = useRef<MediaMode | null>(null);
  useEffect(() => {
    if (mode !== 'edit') return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (window as any).__mvModalKeys) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const back = f2Hid.current;
      f2Hid.current = null;
      if (mediaMode !== 'collapsed') { f2Hid.current = mediaMode; setMediaMode('collapsed'); }
      else if (peekMedia) setPeekMedia(false);
      else if (back) setMediaMode(back);
      else setPeekMedia(true);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const mediaOff = mediaMode !== 'docked';
  const sideOff = useStore((s) => s.sideOff);
  // the Media panel sits left of the player on the edit stage
  /** another stage is open over the editor: its panels stop following the project (store.ts, Frozen) */
  const under = mode !== 'edit';
  const withMedia = mode !== 'lyrics' && mode !== 'script' && mode !== 'storyboard' && mode !== 'daw' && mode !== 'wave' && mode !== '3d' && mode !== 'poc' && mode !== 'media';
  // Columns in plain pixels (the player takes the rest), so a splitter drag maps 1:1 to the pane. Each pane is
  // clamped so the player keeps STAGE_MIN; the stored sizes stay as dragged and come back when there's room.
  const winW = useWindowWidth();
  const sideCol = sideOff ? RAIL : Math.max(200, Math.min(side, winW - (withMedia ? (mediaOff ? RAIL : 180) : 0) - 2 * GAP - STAGE_MIN));
  const mediaCol = !withMedia ? 0 : mediaOff ? RAIL : Math.max(160, Math.min(mediaW, winW - sideCol - 2 * GAP - STAGE_MIN));
  const cols = [
    ...(withMedia ? [`${mediaCol}px`, `${mediaOff ? 0 : GAP}px`] : []),
    `minmax(${STAGE_MIN}px, 1fr)`, `${sideOff ? 0 : GAP}px`, `${sideCol}px`,
  ].join(' ');
  const mediaMax = () => window.innerWidth - (store.state.sideOff ? RAIL : side) - 2 * GAP - STAGE_MIN;
  const sideMax = () => window.innerWidth - (withMedia ? (mediaOff ? RAIL : mediaW) : 0) - 2 * GAP - STAGE_MIN;
  const peekW = Math.max(220, Math.min(mediaW, winW - RAIL - 40));
  return (
    <div className={`app mode-${mode}`} style={{ '--tl-h': `${tlH}px`, '--side-w': `${sideCol}px`, '--media-w': `${mediaCol}px` } as React.CSSProperties}>
      <TopBar />
      <div className={`mid ${withMedia ? 'with-media' : ''}`} style={{ gridTemplateColumns: cols }}>
        {withMedia ? (
          mediaOff
            ? <button className={`media-rail ${peekMedia ? 'on' : ''}`} onClick={() => { f2Hid.current = null; if (mediaMode === 'full') setMediaMode('docked'); else setPeekMedia(!peekMedia); }} title={mediaMode === 'full' ? 'dock the Media panel' : 'open the Media panel over the player (F2)'}>Media <L.ChevronRight /></button>
            : <div className="media-pane"><Frozen.Provider value={under}><PanelMedia mode={mediaMode} setMode={setMediaMode} /></Frozen.Provider></div>
        ) : null}
        {withMedia ? (mediaOff ? <div /> : <Splitter dir="x" size={mediaCol} min={160} max={mediaMax} sign={1} onSize={setMediaW} />) : null}
        {withMedia && (mediaMode === 'full' || (mediaMode === 'collapsed' && peekMedia)) ? (
          <div ref={floatRef} className={`media-pane media-float ${mediaMode === 'full' ? 'full' : 'peek'}`} style={mediaMode === 'full' ? undefined : { width: peekW }}>
            <MediaPanel mode={mediaMode} setMode={setMediaMode} overlay />
            {mediaMode !== 'full' ? (
              <div className="float-grip" title="drag to resize · double-click to reset" onDoubleClick={() => setMediaW(null)}
                onMouseDown={(e) => { const w0 = peekW; startDrag(e, 'x', (d) => setMediaW(Math.round(Math.max(220, Math.min(window.innerWidth - RAIL - 40, w0 + d)))), () => {}); }} />
            ) : null}
          </div>
        ) : null}
        <div className="stage">
          <Preview />
          <Scopes />
          <Transport />
        </div>
        {sideOff ? <div /> : <Splitter dir="x" size={sideCol} min={200} max={sideMax} sign={-1} onSize={setSide} />}
        {sideOff
          ? <button className="side-rail" onClick={() => setSideOff(false)} title="dock the properties panel"><L.ChevronLeft /> Properties</button>
          : <div className="side"><Frozen.Provider value={under}><PanelInspector /></Frozen.Provider></div>}
      </div>
      <Splitter dir="y" size={tlH} min={120} max={() => window.innerHeight - 38 - 200} sign={-1} onSize={setTlH} />
      <Frozen.Provider value={under}><PanelTimeline /></Frozen.Provider>
      {mode === 'render' ? <RenderScreen /> : null}
      {mode === 'lyrics' ? <LyricsScreen /> : null}
      {mode === 'script' ? <React.Suspense fallback={null}><ScriptScreen /></React.Suspense> : null}
      {mode === 'storyboard' ? <React.Suspense fallback={null}><StoryboardScreen /></React.Suspense> : null}
      {mode === 'daw' ? <DawScreen /> : null}
      {mode === 'wave' ? <WaveScreen /> : null}
      {mode === '3d' ? <Scene3DScreen /> : null}
      {mode === 'poc' ? <React.Suspense fallback={null}><PocScreen /></React.Suspense> : null}
      {mode === 'plan' ? <PlanScreen /> : null}
      {mode === 'media' ? <MediaScreen setMediaMode={setMediaMode} /> : null}
      <EffectMenuHost />
      <TooltipHost />
      <HistoryHost />
      <AiLogHost />
      <ShortcutsHost />
      <SettingsHost />
      <SkillDialogs />
      <GenDialogs />
      <GeneratePopup />
      <BusyToast />
      <Toast />
      <FootageMenu />
    </div>
  );
};
