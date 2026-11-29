import { removeTransition } from './transitionActions';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { MV, type MVProps } from '../comp/MV';
import { cloneLayer } from '../core/project';
import { containerOf } from '../core/timeline';
import { Inspector } from './Inspector';
import { Splitter, startDrag, usePersistedSize } from './Resizer';
import { PlanScreen } from './plan/PlanScreen';
import { withStreamed } from '../core/storyboard';
import { checkNewFootage } from './storyActions';
import { resumeFlowWatch } from './flowActions';
import { cachedBitmap, setCacheEnabled, setCacheSecs, skipLive, startPreviewCache } from './previewCache';
import { FindScreen, closeFind, openFind } from './FindScreen';
import { RenderScreen, RenderStatus, closeRender, openRender } from './RenderScreen';
import { FootageMenu } from './FootageMenu';
import { MediaPanel, type MediaMode } from './MediaPanel';
import { HoverPeek, PeekOverlay } from './Peek';
import { groupLayers, groupOf, pruneGroups, selectedLayerIds, ungroup } from './groups';
import { clipboardKind, copyClips, hasClips, pasteClips } from './clipClipboard';
import { isTyping } from './feViews';
import { clipboardMedia, pasteMediaFiles } from './pasteMedia';
import { copyKeys, deleteKeys, hasClipKeys, pasteKeys } from './dopesheet';
import { StoryOverlay } from './StoryOverlay';
import { MeshOverlay } from './MeshOverlay';
import { StoryPanel } from './StoryPanel';
import { fmtTime, store, tempoNow, useStore, useTempo, useTime } from './store';
import { cur, deleteClips, editCur, exitComp, findClip, nestSelection, setEditMode, shiftClipKeys } from './tracks';
import { Timeline, visibleClipIds } from './Timeline';
import { useZoomPan } from './useZoomPan';
import { LyricsScreen } from './lyrics/LyricsScreen';
import { DawScreen } from './daw/DawScreen';
import { MixStatus } from './daw/MixStatus';
import { TooltipHost } from './Tooltip';
import { HistoryHost, toggleHistory } from './history/HistoryPanel';
import { lx } from './lyrics/state';
import { startMixWatch, useMix } from './daw/mixdown';
import { feedsVideo } from '../core/daw';

const Preview: React.FC = () => {
  const project = useStore((s) => s.project);
  const media = useStore((s) => s.media);
  const useProxies = useStore((s) => s.useProxies);
  const previewScale = useStore((s) => s.previewScale);
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const loop = useStore((s) => s.loop);
  const mode = useStore((s) => s.mode);
  const sbOverlay = useStore((s) => s.sbOverlay);
  const hasShots = useStore((s) => !!s.project.storyboard?.shots.length);
  const comp = useStore((s) => s.comp);
  const dur = useStore((s) => containerOf(s.project, s.comp).duration);
  const ref = useRef<PlayerRef>(null);
  const fps = project.fps;
  // the player shows the open composition (a comp plays on its own, the song from its audition point)
  const total = Math.max(1, Math.ceil(dur * fps));

  // picks that aren't downloaded yet stream from the CDN (low res) until the local file lands
  const sbData = project.storyboard;
  const allMedia = useMemo(() => withStreamed(sbData, media), [sbData, media]);
  // the DAW mix as the song: the bounced version on disk (null = none yet → silent until the first bounce lands)
  const mix = useMix();
  const mixVersion = feedsVideo(project) ? mix.hash : undefined;
  const inputProps = useMemo<MVProps>(
    () => ({ project, media: allMedia, assetBase: '/', useProxies, renderScale: previewScale, maskScale: 0.35, comp, skip: skipLive, mixVersion }),
    [project, allMedia, useProxies, previewScale, comp, mixVersion],
  );
  const peek = useStore((s) => s.peek);
  const zp = useZoomPan();

  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const onFrame = (e: { detail: { frame: number } }) => store.setTime(e.detail.frame / fps);
    const onPlay = () => store.set({ playing: true });
    const onPause = () => store.set({ playing: false });
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('seeked', onFrame);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    store.seekHandler = (t) => p.seekTo(Math.round(t * fps));
    (window as any).__player = p;
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('seeked', onFrame);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
    };
  }, [fps]);

  // A/B range: either point alone means "from A to the end" / "from the start to B"
  const ranged = inP !== null || outP !== null;
  const inFrame = ranged ? Math.round((inP ?? 0) * fps) : undefined;
  const outFrame = ranged ? Math.min(total - 1, Math.round((outP ?? dur) * fps)) : undefined;

  return (
    <div className="preview">
      <div className="pv-view" ref={zp.viewRef}>
      <div className="pv-zoom" ref={zp.zoomRef}>
      <Player
        ref={ref}
        component={MV}
        inputProps={inputProps}
        durationInFrames={total}
        fps={fps}
        compositionWidth={project.width}
        compositionHeight={project.height}
        style={{ width: '100%', height: '100%' }}
        loop={loop}
        inFrame={inFrame !== undefined && outFrame !== undefined && inFrame < outFrame ? inFrame : undefined}
        outFrame={inFrame !== undefined && outFrame !== undefined && inFrame < outFrame ? outFrame : undefined}
        clickToPlay={false}
        doubleClickToFullscreen
        spaceKeyToPlayOrPause={false}
        bufferStateDelayInMilliseconds={300}
        acknowledgeRemotionLicense
      />
      {mode === 'story' && sbOverlay && hasShots && !comp ? <StoryOverlay /> : null}
      {mode === 'edit' ? <MeshOverlay /> : null}
      <CacheOverlay />
      </div>
      </div>
      {mode === 'edit' ? (
        <button className="fs-btn" title="full screen (Esc to exit)" onClick={() => ref.current?.requestFullscreen()}><L.Maximize /></button>
      ) : null}
      {zp.zoom > 1 ? (
        <button className="zoom-btn" title={`zoomed to ${Math.round(zp.zoom * 100)}% — back to fit (pinch / ctrl+wheel zooms, drag or two-finger scroll pans)`} onClick={zp.reset}>
          100%
        </button>
      ) : null}
      {peek && mode !== 'find' ? <PeekOverlay r={peek} /> : null}
    </div>
  );
};

/** Draws cached frames over the player while playing through them (the live composition is skipped there). */
const CacheOverlay: React.FC = () => {
  const on = useStore((s) => s.pcache);
  const ref = useRef<HTMLCanvasElement>(null);
  const W = useStore((s) => s.project.width);
  const H = useStore((s) => s.project.height);
  useEffect(() => {
    if (!on) return;
    const draw = () => {
      const cv = ref.current;
      if (!cv) return;
      const f = Math.floor(store.time * store.state.project.fps);
      const b = skipLive(f) ? cachedBitmap(f) : null;
      cv.style.display = b ? 'block' : 'none';
      if (!b) return;
      if (cv.width !== b.width || cv.height !== b.height) { cv.width = b.width; cv.height = b.height; }
      cv.getContext('2d')!.drawImage(b, 0, 0);
    };
    draw();
    const a = store.subscribeTime(draw);
    const b = store.subscribe(draw);
    return () => { a(); b(); };
  }, [on]);
  if (!on) return null;
  // same box as the player's composition (letterboxed to its aspect)
  return <canvas ref={ref} className="cache-overlay" width={W} height={H} style={{ display: 'none' }} />;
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
  const compName = useStore((s) => (s.comp ? containerOf(s.project, s.comp) as { name: string } : null)?.name);
  const loop = useStore((s) => s.loop);
  const autoKey = useStore((s) => s.autoKey);
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const mode = useStore((s) => s.mode);
  const sbOverlay = useStore((s) => s.sbOverlay);
  const sbMotion = useStore((s) => s.sbMotion);
  const p = () => (window as any).__player as PlayerRef | undefined;
  return (
    <div className="transport">
      <button onClick={() => store.seek(0)}><L.SkipBack /></button>
      <button className="play" onClick={() => p()?.toggle()}>{playing ? <L.Pause /> : <L.Play />}</button>
      <span className="tc">{compName ? <span className="comp-tag" title="playing a composition on its own — Esc goes back out"><L.SquareStack /> {compName}</span> : null}{fmtTime(t)} <span className="dim">/ {fmtTime(dur)} · f{Math.round(t * project.fps)}</span></span>
      <BeatLamp />
      <span className="grow" />
      {mode === 'story' ? (
        <>
          <label className="chk" title="show storyboard thumbs over the render"><input type="checkbox" checked={sbOverlay} onChange={(e) => store.set({ sbOverlay: e.target.checked })} /> thumbs</label>
          <label className="chk" title="play the candidates' preview clips (streams from the stock CDN)"><input type="checkbox" checked={sbMotion} onChange={(e) => store.set({ sbMotion: e.target.checked })} /> motion</label>
        </>
      ) : null}
      <LoopControls t={t} />
      <label className="chk" title="when on, changing an un-animated param creates a keyframe"><input type="checkbox" checked={autoKey} onChange={(e) => store.set({ autoKey: e.target.checked })} /> auto-key</label>
    </div>
  );
};

const TopBar: React.FC = () => {
  const name = useStore((s) => s.project.name);
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const useProxies = useStore((s) => s.useProxies);
  const previewScale = useStore((s) => s.previewScale);
  const mode = useStore((s) => s.mode);
  const sideOff = useStore((s) => s.sideOff);
  const pcache = useStore((s) => s.pcache);
  const pcacheSecs = useStore((s) => s.pcacheSecs);
  const pst = useStore((s) => s.pcacheStatus);
  return (
    <div className="topbar">
      <span className="logo">phantasma</span>
      <span className="pname" onClick={() => store.set({ sel: {} })} title="project settings">{name}</span>
      <span className={`save ${saveState}`}>{saveState}</span>
      <button disabled={!canUndo} onClick={() => store.doUndo()} title="Ctrl+Z"><L.Undo2 /></button>
      <button disabled={!canRedo} onClick={() => store.doRedo()} title="Ctrl+Y"><L.Redo2 /></button>
      <button onClick={() => openStageHistory()} title="history (H) — snapshots of this stage and every action of the session"><L.History /></button>
      <div className="modes" title="Tab switches stage">
        <button className={mode === 'lyrics' ? 'on' : ''} onClick={() => store.set({ mode: 'lyrics' })} title="write the lyrics: structure, layers, AI, versions">Lyrics</button>
        <button className={mode === 'daw' ? 'on' : ''} onClick={() => store.set({ mode: 'daw' })} title="DAW: the song's stems as tracks — blocks, grid, mixer, effects">DAW</button>
        <button className={mode === 'plan' ? 'on' : ''} onClick={() => store.set({ mode: 'plan' })} title="Plan: idea boards — references, characters, shots, prompts — and a blocking timeline">Plan</button>
        <button className={mode === 'media' ? 'on' : ''} onClick={() => store.set({ mode: 'media' })} title="Media: the whole media browser, full page">Media</button>
        <button className={mode === 'story' ? 'on' : ''} onClick={() => store.set({ mode: 'story' })}>Storyboard</button>
        <button className={mode === 'edit' ? 'on' : ''} onClick={() => store.set({ mode: 'edit' })}>Edit</button>
        <button className={mode === 'find' ? 'on' : ''} onClick={() => openFind()} title="full-screen footage search (F)">Find footage</button>
        <button className={mode === 'render' ? 'on' : ''} onClick={() => openRender()} title="render settings, progress and outputs">Render</button>
      </div>
      <span className="grow" />
      <label className="chk"><input type="checkbox" checked={useProxies} onChange={(e) => store.set({ useProxies: e.target.checked })} /> proxies</label>
      <label className="chk" title="preview cache: while paused, the next seconds from the playhead render in the background (draft quality) and then play at full speed — the green bar on the ruler. For heavy timelines."><input type="checkbox" checked={pcache} onChange={(e) => setCacheEnabled(e.target.checked)} /> cache</label>
      {pcache ? (
        <>
          <select value={pcacheSecs} onChange={(e) => setCacheSecs(Number(e.target.value))} title="how many seconds from the playhead to keep cached">
            {[5, 10, 20, 30, 60].map((n) => <option key={n} value={n}>{n}s</option>)}
          </select>
          {pst?.phase === 'bundling' ? <span className="pc-st dim">bundling…</span>
            : pst?.phase === 'rendering' ? <span className="pc-st dim">caching{pst.total ? ` ${Math.min(pst.done, pst.total)}/${pst.total}` : '…'}</span>
              : pst?.phase === 'error' ? <span className="pc-st warn" title={pst.error}>cache error</span> : null}
        </>
      ) : null}
      <select value={previewScale} onChange={(e) => store.set({ previewScale: Number(e.target.value) })} title="generator resolution in preview">
        <option value={0.25}>¼ res</option>
        <option value={0.5}>½ res</option>
        <option value={1}>full res</option>
      </select>
      <button className={`side-tog ${sideOff ? '' : 'on'}`} onClick={() => setSideOff(!sideOff)} title={sideOff ? 'dock the properties panel' : 'hide the properties panel (more room for the player)'}>{sideOff ? <><L.PanelRightOpen /> Properties</> : <><L.PanelRightClose /> Properties</>}</button>
      <MixStatus />
      <RenderStatus />
    </div>
  );
};

/** the history panel for the open stage: lyrics → the sheet, DAW → the session, the rest → the timeline */
export function openStageHistory() {
  const m = store.state.mode;
  if (m === 'lyrics') return lx.set({ panel: lx.get().panel === 'library' ? null : 'library' });
  toggleHistory(m === 'daw' ? 'daw' : m === 'plan' ? 'plan' : m === 'story' ? 'story' : 'timeline');
}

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
      if (s.placing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); store.set({ placing: null }); return; } // cancel "place footage"
      if (s.mode === 'lyrics' || s.mode === 'daw' || s.mode === 'media') return; // the lyrics and DAW stages own their keys
      if (s.mode === 'plan') {
        // the Plan stage: its canvas and timeline handle their own keys; only history is global
        const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); store.doUndo(); }
        else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); store.doRedo(); }
        else if (k === 'h' && !ctrl) openStageHistory();
        else if (k === 'tab' && !ctrl) { e.preventDefault(); store.set({ mode: 'story' }); }
        return;
      }
      const fps = s.project.fps;
      const player = (window as any).__player as PlayerRef | undefined;
      const tempo = tempoNow();
      const c = cur(s.project);
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (k === ' ') { e.preventDefault(); player?.toggle(); return; }
      if (k === 'f' && !ctrl && !e.altKey && !e.shiftKey && player) { e.preventDefault(); if (player.isFullscreen()) player.exitFullscreen(); else player.requestFullscreen(); return; }
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); store.doUndo(); return; }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); store.doRedo(); return; }
      if (ctrl && k === 's') { e.preventDefault(); store.save(); return; }
      if (ctrl && k === 'a' && !e.shiftKey && !e.altKey) {
        // select every clip the timeline is showing
        e.preventDefault();
        const ids = visibleClipIds();
        store.set({ sel: ids.length ? { layerId: ids[ids.length - 1], layerIds: ids } : {}, keySel: [] });
        return;
      }
      // keyframes: copy the dopesheet selection, paste at the playhead (onto the selected layer)
      // (the OS clipboard gets a note too, so an older picture on it doesn't win the next Ctrl+V — see onPaste)
      if (ctrl && k === 'c' && !e.shiftKey && !window.getSelection()?.toString()) {
        if (s.keySel.length) { e.preventDefault(); const n = copyKeys(s.keySel); clipboardKind.last = 'keys'; osNote(`${n} keyframe(s)`); return; }
        if (selectedLayerIds().length) { const n = copyClips(); if (n) { e.preventDefault(); osNote(`${n} clip(s)`); return; } }
      }
      // Ctrl+V: handled in onPaste (a picture / video on the OS clipboard becomes footage; else clips / keyframes)
      const lw = s.sel.lyric;
      if (lw && lw.word !== undefined && e.altKey && (k === 'arrowleft' || k === 'arrowright')) {
        // nudge the selected word 10 ms (Shift: 50 ms), kept between its neighbours
        e.preventDefault();
        const step = (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 0.05 : 0.01);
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
          const b = tempo.at(store.time + dir * 1e-3);
          const spb = 60 / b.bpm;
          const target = dir > 0 ? store.time + (1 - b.phase) * spb : store.time - (b.phase < 0.02 ? spb : b.phase * spb);
          store.seek(target + 1e-4);
        } else store.seek(store.time + dir / fps);
        return;
      }
      if (k === 'home') { store.seek(0); return; }
      if (k === 'end') { store.seek(c.duration); return; }
      if (k === '[' || k === ']') {
        const bounds = [0, ...tempo.sections.map((x) => x.start), ...(s.comp ? [] : [...s.project.markers.map((m) => m.t), ...(s.project.cues ?? []).map((cu) => cu.t)])].sort((a, b) => a - b);
        const tgt = k === ']' ? bounds.find((b) => b > store.time + 0.01) : [...bounds].reverse().find((b) => b < store.time - 0.01);
        if (tgt !== undefined) store.seek(tgt);
        return;
      }
      if (k === 'tab' && !ctrl) { e.preventDefault(); if (s.mode === 'find') closeFind(); else if (s.mode === 'render') closeRender(); else store.set({ mode: s.mode === 'story' ? 'edit' : 'story' }); return; }
      if (k === 'f' && e.shiftKey && !ctrl && (s.mode === 'edit' || s.mode === 'story')) { openFind(); return; }
      if (k === 'h' && !ctrl && (s.mode === 'edit' || s.mode === 'story')) { openStageHistory(); return; }
      if (s.mode === 'find' && k === 'escape' && s.peek) { store.set({ peek: null }); return; }
      if (s.mode === 'find' || s.mode === 'render') return; // those screens own the remaining keys (Esc closes it)
      if (s.sel.shotId && (k === 'delete' || k === 'backspace')) {
        // remove the shot; its time goes to the previous shot (or the next one for the first)
        const id = s.sel.shotId;
        store.editSB((d) => {
          const sh = [...d.shots].sort((a, b) => a.start - b.start);
          const i = sh.findIndex((x) => x.id === id);
          if (i < 0) return;
          if (sh[i - 1] && Math.abs(sh[i - 1].end - sh[i].start) < 1e-3) sh[i - 1].end = sh[i].end;
          else if (sh[i + 1] && Math.abs(sh[i + 1].start - sh[i].end) < 1e-3) sh[i + 1].start = sh[i].start;
          d.shots = d.shots.filter((x) => x.id !== id);
        });
        store.set({ sel: {} });
        return;
      }
      if (s.sel.shotId && k === 's' && !ctrl) {
        const t = +store.time.toFixed(3);
        store.editSB((d) => {
          const i = d.shots.findIndex((x) => x.id === s.sel.shotId);
          const sh = d.shots[i];
          if (!sh || t <= sh.start + 0.2 || t >= sh.end - 0.2) return;
          const c = { ...JSON.parse(JSON.stringify(sh)), id: `sh${Math.random().toString(36).slice(2, 8)}`, start: t, transition: 'cut', fade: 0 };
          sh.end = t;
          d.shots.splice(i + 1, 0, c);
        });
        return;
      }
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
              const nt = { id: `t${Math.random().toString(36).slice(2, 8)}`, name: `${d.tracks[i]?.name ?? 'V'} copy` };
              d.tracks.splice(i + 1, 0, nt);
              copy.track = nt.id;
            }
            d.layers.push(copy as any);
          });
          store.set({ sel: { layerId: copy.id } });
        }
        return;
      }
      if (k === 's' && !ctrl) {
        // split selected layer at playhead
        const l = findClip(s.sel.layerId);
        const t = store.time;
        if (l && t > l.start + 0.02 && t < l.end - 0.02) {
          const right = cloneLayer(l);
          right.name = l.name;
          right.start = t;
          delete right.trans; // the new cut starts as a plain cut
          // keep the footage / composition continuous across the cut
          if (l.kind === 'video' || l.kind === 'comp') {
            const off = typeof l.params.offset === 'number' ? l.params.offset : 0;
            const sp = l.kind === 'video' && typeof l.params.speed === 'number' ? l.params.speed : 1;
            right.params = { ...right.params, offset: off + (t - l.start) * sp };
          }
          editCur((d) => {
            const x = d.layers.find((y) => y.id === l.id)!;
            x.end = t;
            x.fadeOut = 0;
            right.fadeIn = 0;
            d.layers.push(right as any);
            // the new half stays in the same groups
            d.groups?.forEach((g) => { if (g.layerIds.includes(l.id)) g.layerIds.push(right.id); });
          });
          store.set({ sel: { layerId: right.id } });
        }
        return;
      }
      if (k === 'm' && !s.comp) { store.edit((p) => { p.markers.push({ t: +store.time.toFixed(3), label: `M${p.markers.length + 1}` }); p.markers.sort((a, b) => a.t - b.t); }); return; }
      if (k === 'i') { store.set({ inPoint: e.shiftKey ? null : store.time }); return; }
      if (k === 'o') { store.set({ outPoint: e.shiftKey ? null : store.time }); return; }
      if (k === 'l') { store.set({ loop: !s.loop }); return; }
      if (k === 'a') { store.set({ autoKey: !s.autoKey }); return; }
      if (k === 't') {
        const taps = [...s.taps.filter((x) => store.time - x < 20), store.time];
        const si = s.project.tempo.findIndex((x) => store.time >= x.start && store.time < x.end);
        store.set({ taps, sel: si >= 0 ? { section: si } : s.sel });
        return;
      }
      if (k === 'escape') {
        if (s.peek) { store.set({ peek: null }); return; }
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
      if (s.mode === 'lyrics' || s.mode === 'daw' || s.mode === 'plan' || document.querySelector('.fe-modal, .hist-host')) return;
      // a picture / video from outside → new footage in a media folder, then "place it on the timeline"
      const files = clipboardMedia(e.clipboardData);
      if (files.length) { e.preventDefault(); void pasteMediaFiles(files); return; }
      if (s.mode === 'media') return;
      const wantClips = hasClips() && (clipboardKind.last === 'clips' || !hasClipKeys());
      if (wantClips) { e.preventDefault(); pasteClips(store.time); return; }
      if (hasClipKeys()) { e.preventDefault(); pasteKeys(store.time); }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); };
  }, []);
}

/** properties (right) panel docked or hidden — persisted per browser */
function setSideOff(off: boolean) {
  store.set({ sideOff: off });
  try { localStorage.setItem('mv.side.off', off ? '1' : '0'); } catch { /* ignore */ }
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

// pane sizes persist per browser; the side pane remembers a width per stage
const PANE_DEFAULTS = { tl: () => Math.round(window.innerHeight * 0.38), edit: () => 360, story: () => Math.max(420, Math.round(window.innerWidth * 0.34)), media: () => 300 };

export const App: React.FC = () => {
  useShortcuts();
  // clips dropped into the project folder while the editor was in the background
  useEffect(() => {
    resumeFlowWatch(); // optical flow jobs still running from before a reload
    startMixWatch(); // the DAW mix feeding the video: re-bounced after DAW edits
    startPreviewCache();
    const f = () => { if (document.visibilityState === 'visible') checkNewFootage(); };
    window.addEventListener('focus', f);
    document.addEventListener('visibilitychange', f);
    return () => { window.removeEventListener('focus', f); document.removeEventListener('visibilitychange', f); };
  }, []);
  const mode = useStore((s) => s.mode);
  const [tlH, setTlH] = usePersistedSize('tl', PANE_DEFAULTS.tl);
  const [sideEdit, setSideEdit] = usePersistedSize('edit', PANE_DEFAULTS.edit);
  const [sideStory, setSideStory] = usePersistedSize('story', PANE_DEFAULTS.story);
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
  const mediaOff = mediaMode !== 'docked';
  const side = mode === 'story' ? sideStory : sideEdit;
  const setSide = mode === 'story' ? setSideStory : setSideEdit;
  const sideOff = useStore((s) => s.sideOff);
  // the Media panel sits left of the player on the edit stage
  const withMedia = mode !== 'story' && mode !== 'lyrics' && mode !== 'daw' && mode !== 'media';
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
            ? <button className={`media-rail ${peekMedia ? 'on' : ''}`} onClick={() => (mediaMode === 'full' ? setMediaMode('docked') : setPeekMedia(!peekMedia))} title={mediaMode === 'full' ? 'dock the Media panel' : 'open the Media panel over the player'}>Media <L.ChevronRight /></button>
            : <div className="media-pane"><MediaPanel mode={mediaMode} setMode={setMediaMode} /></div>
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
          <Transport />
        </div>
        {sideOff ? <div /> : <Splitter dir="x" size={sideCol} min={200} max={sideMax} sign={-1} onSize={setSide} />}
        {sideOff
          ? <button className="side-rail" onClick={() => setSideOff(false)} title="dock the properties panel"><L.ChevronLeft /> Properties</button>
          : <div className={`side ${mode === 'story' ? 'wide' : ''}`}>{mode === 'story' ? <StoryPanel /> : <Inspector />}</div>}
      </div>
      <Splitter dir="y" size={tlH} min={120} max={() => window.innerHeight - 38 - 200} sign={-1} onSize={setTlH} />
      <Timeline />
      {mode === 'find' ? <FindScreen /> : null}
      {mode === 'render' ? <RenderScreen /> : null}
      {mode === 'lyrics' ? <LyricsScreen /> : null}
      {mode === 'daw' ? <DawScreen /> : null}
      {mode === 'plan' ? <PlanScreen /> : null}
      {mode === 'media' ? <div className="media-pane media-screen"><MediaPanel mode="full" setMode={(m) => { setMediaMode(m); store.set({ mode: 'edit' }); }} overlay /></div> : null}
      <HoverPeek />
      <TooltipHost />
      <HistoryHost />
      <FootageMenu />
    </div>
  );
};
