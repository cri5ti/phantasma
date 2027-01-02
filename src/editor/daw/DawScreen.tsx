// DAW stage: stems as tracks cut into blocks (silence skipped), on a tempo grid; mixer (mute / solo / volume / pan,
// colours) and per-track effects. Layout: transport + grid header · track heads | arrange (ruler, lanes, overview)
// | inspector (block, track, effects, session). The session is saved in the project (`project.daw`), undoable.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { blockEnd, DAW_COLORS, GRID_STEPS, isDawTempo } from '../../core/daw';
import type { DawTrack } from '../../core/types';
import { MenuHost, askText, openMenu } from '../lyrics/menus';
import { Splitter, usePersistedSize } from '../Resizer';
import { store, useStore } from '../store';
import { Arrange, RULER_H, scrollBy, viewWidth, zoomAt, zoomFit } from './Arrange';
import { engine } from './engine';
import { AddFx, FxRack } from './Fx';
import { KeyClockCtx, type KeyClock } from '../ParamField';
import { Unfiltered } from '../Props';
import { insp } from '../insp';
import { copyFromPanel, deletePickedEffects, pasteOntoTrack, readPanelClip, setDawTrack } from '../propClipboard';
import { Knob, fmtValue } from './Knob';
import { tip } from '../Tooltip';
import { alignBest, lyricsTools } from '../lyricsActions';
import { detachLyrics, followLyrics, transcribeTrack } from './lyrics';
import { toggleHistory } from '../history/HistoryPanel';
import {
  addEmptyTrack, addTracks, blockById, copySelection, dawTempo, dawOf, deleteSelection, detectTempo, duplicate, dw, editDaw, editTrack, hasSession, listFiles,
  loadAll, moveTrack, openDoc, paste, reorderTrack, redetect, removeTrack, selectAll, session, snap, songLength, splitSmart, useDw, useEngine, usesSongTempo,
  type DawFiles,
} from './state';
import { openSongDaw, openStems, takeStart } from './stemMix';
import { stemDocs } from '../../core/stems';
import { onTick, startTick, stopTick } from './wave';
import { writeDawBlocks } from './clipboard';
import { isWaveSrc, waveIdOf } from '../../core/wave';
import { bake, edits, openBlock } from '../wave/state';
import { getSetting, useSetting } from '../settingsStore';
import { uploadStems } from '../importer';
import './daw.css';

const fmtClock = (t: number) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
const fmtBars = (t: number) => {
  const i = dawTempo().at(t + 1e-6);
  const sub = Math.floor(i.phase * 4) + 1;
  return `${i.barIndex + 1}.${i.beatInBar + 1}.${sub}`;
};

function togglePlay() {
  if (engine.playing) return engine.stop();
  (window as any).__player?.pause?.();
  // looping with the playhead outside the loop: start at the loop
  const { loop, looping } = dw.get();
  const p = engine.position();
  engine.play(looping && loop && (p < loop.a || p >= loop.b) ? loop.a : p);
}

/** I / O: loop start / end at the playhead */
function setLoopEdge(edge: 'a' | 'b') {
  const t = snap(engine.position());
  const l = dw.get().loop ?? { a: 0, b: songLength() };
  const n = edge === 'a' ? { a: t, b: Math.max(l.b, t + 0.05) } : { a: Math.min(l.a, t - 0.05), b: t };
  dw.set({ loop: { a: Math.max(0, n.a), b: n.b }, looping: true });
}

// ---- header ---------------------------------------------------------------------------------------------

const Header: React.FC<{ files: DawFiles | null }> = ({ files }) => {
  useEngine();
  const daw = useStore(dawOf);
  const hasSongFile = useStore((s) => !!s.project.audio);
  const mv = useSetting('audio.mainSong');
  const hasSongTempo = useStore((s) => s.project.tempo.length > 0 && !isDawTempo(s.project.tempo));
  const grid = useDw((s) => s.grid);
  const snapOn = useDw((s) => s.snap);
  const tool = useDw((s) => s.tool);
  const looping = useDw((s) => s.looping);
  const loop = useDw((s) => s.loop);
  const waveZoom = useDw((s) => s.waveZoom);
  const pos = useRef<HTMLSpanElement>(null);
  const bars = useRef<HTMLSpanElement>(null);
  useEffect(() => onTick((t) => {
    if (pos.current) pos.current.textContent = fmtClock(t);
    if (bars.current) bars.current.textContent = fmtBars(t);
  }), []);
  const own = !usesSongTempo();
  const doc = useStore((s) => s.stems);
  const loading = daw ? [...new Set(daw.tracks.map((t) => t.src))].filter((s) => engine.status.get(s) === 'loading').length : 0;
  const errors = daw ? daw.tracks.filter((t) => engine.status.get(t.src) === 'error').length : 0;
  const setBpm = (v: number) => { if (v >= 30 && v <= 300) editDaw((d) => { d.bpm = +v.toFixed(3); }, 'daw-bpm'); };
  const drums = daw?.tracks.find((t) => /drum/i.test(t.name)) ?? daw?.tracks.find((t) => /perc/i.test(t.name)) ?? daw?.tracks[0];
  return (
    <div className="dw-header">
      <SessionPick />
      <button className="dw-tb" onClick={() => engine.seek(dw.get().range?.a ?? 0)} {...tip('To the start', 'Or to the start of the selected range', 'Enter')}><L.SkipBack /></button>
      <button className={`dw-tb play ${engine.playing ? 'on' : ''}`} onClick={togglePlay} {...tip('Play / pause', 'With the loop on and the playhead outside it, playback starts at the loop', 'Space')}>{engine.playing ? <L.Pause /> : <L.Play />}</button>
      <button className={`dw-tb loop ${looping ? 'on' : ''}`} onClick={() => dw.set({ looping: !looping, loop: loop ?? { a: 0, b: songLength() } })}
        {...tip(`Loop${loop ? ` ${fmtBars(loop.a)} → ${fmtBars(loop.b)}` : ''}`, "Follows the selected blocks or range. Drag the ruler's top strip to draw one; I / O set its ends at the playhead", ['L'])}><L.Repeat /></button>
      <span className="dw-pos"><span ref={bars} className="bars">1.1.1</span><span ref={pos} className="clock dim">0:00.00</span></span>
      <span className="sep" />
      {hasSongTempo && !doc ? (
        <label className="chk" title="run the grid on the song's tempo map (Edit stage), or on this session's own bpm">
          <input type="checkbox" checked={!own} onChange={(e) => editDaw((d) => { d.songTempo = e.target.checked; })} /> song tempo
        </label>
      ) : null}
      {own ? (
        <>
          <label className="dw-bpm" title="grid tempo">
            <input type="number" value={(daw ?? session()).bpm} min={30} max={300} step={0.5} onChange={(e) => setBpm(Number(e.target.value))} onKeyDown={(e) => e.stopPropagation()} /> bpm
          </label>
          <button className="dw-tb sm" onClick={() => setBpm((daw ?? session()).bpm / 2)} title="half tempo">½×</button>
          <button className="dw-tb sm" onClick={() => setBpm((daw ?? session()).bpm * 2)} title="double tempo">2×</button>
          <select value={(daw ?? session()).beatsPerBar} onChange={(e) => editDaw((d) => { d.beatsPerBar = Number(e.target.value); })} title="beats per bar">
            {[2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}/4</option>)}
          </select>
          <button className="dw-tb" disabled={!drums || !engine.peaks.get(drums.src)} onClick={() => drums && detectTempo(drums.src)} {...tip('Detect tempo', `bpm and bar 1 from ${drums?.name ?? 'a stem'}`)}><L.Wand2 /></button>
          <button className="dw-tb" onClick={() => { const t = engine.position(); editDaw((d) => { const bar = (60 / d.bpm) * d.beatsPerBar; d.offset = +((((t % bar) + bar) % bar).toFixed(4)); }); }} {...tip('Bar 1 at the playhead', 'Moves the grid, not the audio')}><L.Crosshair /></button>
          <span className="dw-nudge" {...tip('Nudge the grid', '10 ms per click, 1 ms with Shift')}>
            <button className="dw-tb sm" onClick={(e) => editDaw((d) => { d.offset = +(d.offset - (e.shiftKey ? 0.001 : 0.01)).toFixed(4); }, 'daw-nudge')}><L.ChevronLeft /></button>
            <button className="dw-tb sm" onClick={(e) => editDaw((d) => { d.offset = +(d.offset + (e.shiftKey ? 0.001 : 0.01)).toFixed(4); }, 'daw-nudge')}><L.ChevronRight /></button>
          </span>
        </>
      ) : <span className="dim">{Math.round(dawTempo().at(engine.position()).bpm * 10) / 10} bpm</span>}
      <span className="sep" />
      <select value={grid} onChange={(e) => dw.set({ grid: e.target.value })} title="snap grid">
        <option value="auto">Grid: auto</option>
        {GRID_STEPS.filter((g) => g.id !== 'off').map((g) => <option key={g.id} value={g.id}>Grid: {g.label}</option>)}
      </select>
      <button className={`dw-tb ${snapOn ? 'on' : ''}`} onClick={() => dw.set({ snap: !snapOn })} {...tip('Snap to the grid', 'Hold Alt while dragging to place freely', 'G')}><L.Magnet /></button>
      <span className="sep" />
      <button className={`dw-tb ${tool === 'select' ? 'on' : ''}`} onClick={() => dw.set({ tool: 'select' })} {...tip('Select', 'Click to select, drag to move (also to another track — hold Shift to keep the timing), edges trim, top corners fade', 'V')}><L.MousePointer2 /></button>
      <button className={`dw-tb ${tool === 'split' ? 'on' : ''}`} onClick={() => dw.set({ tool: 'split' })} {...tip('Split', 'Click a block to cut it at the (snapped) pointer. Double-click with the select tool does the same', 'C')}><L.Scissors /></button>
      <button className={`dw-tb ${tool === 'sweep' ? 'on' : ''}`} onClick={() => dw.set({ tool: 'sweep' })} {...tip('Sweep', 'Drag right from a point to insert time on every track, left to remove the time before it — like ripple. Hold Shift for just the grabbed track', 'B')}><L.MoveHorizontal /></button>
      <span className="sep" />
      <button className="dw-tb" onClick={() => zoomAt(1 / 1.5, viewWidth() / 2)} {...tip('Zoom out', undefined, '−')}><L.ZoomOut /></button>
      <button className="dw-tb" onClick={() => zoomAt(1.5, viewWidth() / 2)} {...tip('Zoom in', 'Or ⌘ / Ctrl + wheel (pinch) at the pointer', '+')}><L.ZoomIn /></button>
      <button className="dw-tb" onClick={() => zoomFit(viewWidth())} {...tip('Fit the song', undefined, 'Shift+Z')}><L.Maximize2 /></button>
      <button className="dw-tb" onClick={() => dw.set({ trackH: Math.max(32, dw.get().trackH - 16) })} {...tip('Shorter tracks', 'Alt + wheel over the lanes sets the height')}><L.FoldVertical /></button>
      <button className="dw-tb" onClick={() => dw.set({ trackH: Math.min(240, dw.get().trackH + 16) })} {...tip('Taller tracks', 'Alt + wheel over the lanes sets the height')}><L.UnfoldVertical /></button>
      <button className={`dw-tb ${waveZoom !== 1 ? 'on' : ''}`} onClick={() => dw.set({ waveZoom: 1 })} onWheel={(e) => dw.set({ waveZoom: Math.max(0.25, Math.min(32, +(waveZoom * Math.exp(-e.deltaY * 0.004)).toFixed(3))) })}
        {...tip('Waveform scale', 'Every track. Alt+Shift+drag on the lanes (up = taller) or scroll here; click resets to ×1')}><L.AudioWaveform /> ×{waveZoom < 10 ? waveZoom.toFixed(1) : Math.round(waveZoom)}</button>
      <span className="grow" />
      {loading ? <span className="dim">decoding {loading} stem{loading > 1 ? 's' : ''}…</span> : null}
      {errors ? <span className="err">{errors} stem{errors > 1 ? 's' : ''} failed to load</span> : null}
      {doc || !mv ? null : <label className="chk dw-tovideo" {...tip('Mix → video', `The Edit stage, audio-reactive layers and the render play this mix${hasSongFile ? ' instead of the song file' : ''}. It's bounced and analysed a moment after you leave the DAW stage`)}>
        <input type="checkbox" checked={!!daw?.toVideo} onChange={(e) => editDaw((d) => { d.toVideo = e.target.checked; })} /> mix → video
      </label>}
      <button className="dw-tb" onClick={(e) => addTrackMenu(e.clientX, e.clientY, files)} {...tip('Add a track', doc ? 'From the computer, this audio’s folder, stems/ or the project folder' : 'From an audio file in stems/ or the project folder')}><L.Plus /> Track</button>
      <button className="dw-tb" onClick={() => toggleHistory(doc ? 'stems' : 'daw')} {...tip('History', 'Snapshots of the DAW session (save stable versions, fork, compare) and every action of this session', 'H')}><L.History /></button>
    </div>
  );
};

/** which session is open: the song's, or a stem audio's (one sound on the timeline), with the way back */
const SessionPick: React.FC = () => {
  const docs = stemDocs(useStore((s) => s.project)).sort((a, b) => a.name.localeCompare(b.name));
  const open = useStore((s) => s.stems);
  if (!docs.length) return null;
  return (
    <>
      {open ? <button className="dw-tb" onClick={() => store.set({ mode: 'edit' })} {...tip('Back to the timeline', 'The clips of this audio play the new mix a moment later')}><L.ArrowLeft /> Timeline</button> : null}
      <select className={`dw-session ${open ? 'on' : ''}`} value={open ?? ''} title="the session the DAW shows: the song's, or a stem audio's" onChange={(e) => { e.currentTarget.blur(); if (e.target.value) openStems(e.target.value); else openSongDaw(); }}>
        <option value="">Song</option>
        <optgroup label="Stem audios">{docs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>
      </select>
      <span className="sep" />
    </>
  );
};

/** audio files from the computer into the open stem audio's folder, a track each */
function stemsFromComputer() {
  const doc = openDoc();
  if (!doc) return;
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = '.wav,.mp3,.flac,.m4a,.aac,.ogg,audio/*';
  el.multiple = true;
  el.onchange = () => { void uploadStems([...(el.files ?? [])], doc.dir).then((paths) => { if (paths.length) addTracks(paths, doc.id); }).catch((e) => store.set({ busy: `⚠ ${e?.message ?? e}` })); };
  el.click();
}

async function addTrackMenu(x: number, y: number, files: DawFiles | null) {
  const f = files ?? (await listFiles(true));
  const used = new Set(session().tracks.map((t) => t.src));
  const doc = openDoc();
  const mine: string[] = doc ? await fetch(`api/stems/files?${new URLSearchParams({ dir: doc.dir })}`).then((r) => r.json()).then((j) => j.files ?? []).catch(() => []) : [];
  const all = [...mine, ...f.stems, ...f.audio.filter((a) => !f.stems.includes(a))];
  const fresh = (doc ? mine : f.stems).filter((s) => !used.has(s));
  openMenu(x, y, [
    { head: 'Add a track' },
    { label: 'Empty track', hint: 'no audio — move or paste blocks onto it', on: () => addEmptyTrack() },
    ...(doc ? [{ label: 'From the computer…', hint: `copied to ${doc.dir}/`, on: stemsFromComputer }] : []),
    '-',
    ...(fresh.length > 1 ? [{ label: `All new stems (${fresh.length})`, on: () => addTracks(fresh) }, '-' as const] : []),
    ...all.map((s) => ({ label: s, hint: used.has(s) ? 'in use' : undefined, on: () => addTracks([s]) })),
    ...(all.length ? [] : [{ label: 'no audio files found — put stems in stems/', disabled: true }]),
  ]);
}

// ---- track heads ----------------------------------------------------------------------------------------

const meters = new Map<string, HTMLElement>();
const peaksHeld = new Map<string, number>();

function trackMenu(t: DawTrack, x: number, y: number) {
  const s = session(), i = s.tracks.findIndex((x) => x.id === t.id);
  openMenu(x, y, [
    { head: t.name },
    { label: 'Rename…', on: () => askText(x, y, 'Track name', t.name, (v) => v.trim() && editTrack(t.id, (d) => { d.name = v.trim(); })) },
    { head: 'Colour' },
    ...DAW_COLORS.map((c) => ({ label: c, color: c, on: () => editTrack(t.id, (d) => { d.color = c; }) })),
    '-',
    { label: 'Re-detect blocks from the stem', hint: 'replaces this track\'s blocks', disabled: !t.src || !engine.peaks.get(t.src), on: () => redetect(t.id) },
    { label: 'Add empty track below', on: () => addEmptyTrack(t.id) },
    { label: 'Move up', disabled: i <= 0, on: () => moveTrack(t.id, -1) },
    { label: 'Move down', disabled: i >= s.tracks.length - 1, on: () => moveTrack(t.id, 1) },
    '-',
    { label: 'Delete track', on: () => removeTrack(t.id) },
  ]);
}

/** the track being dragged by its grip (drag-reorder) */
let dragTrack: string | null = null;
type Drop = { id: string; after: boolean } | null;

const TrackHead: React.FC<{ t: DawTrack; h: number; focused: boolean; drop: Drop; setDrop: (d: Drop) => void }> = ({ t, h, focused, drop, setDrop }) => {
  const st = t.src ? engine.status.get(t.src) : undefined;
  const meterRef = (el: HTMLElement | null) => { if (el) meters.set(t.id, el); else meters.delete(t.id); };
  return (
    <div className={`dw-th ${focused ? 'on' : ''} ${t.mute ? 'muted' : ''} ${drop?.id === t.id ? (drop.after ? 'drop-after' : 'drop-before') : ''}`} style={{ height: h, '--c': t.color } as React.CSSProperties}
      onDragOver={(e) => {
        if (!dragTrack) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        if (drop?.id !== t.id || drop.after !== after) setDrop({ id: t.id, after });
      }}
      onDrop={(e) => { e.preventDefault(); if (dragTrack && drop) reorderTrack(dragTrack, drop.id, drop.after); dragTrack = null; setDrop(null); }}
      onMouseDown={() => dw.set({ track: t.id })} onContextMenu={(e) => { e.preventDefault(); trackMenu(t, e.clientX, e.clientY); }}>
      <div className="dw-thcol" onClick={(e) => { e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ head: 'Colour' }, ...DAW_COLORS.map((c) => ({ label: c, color: c, on: () => editTrack(t.id, (d) => { d.color = c; }) }))]); }} title="track colour" />
      <div className="dw-thmain">
        <div className="dw-throw">
          <span className="dw-grip" draggable title="drag to reorder the tracks"
            onMouseDown={(e) => e.stopPropagation()}
            onDragStart={(e) => {
              dragTrack = t.id; dw.set({ track: t.id });
              e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.name);
              const head = (e.currentTarget as HTMLElement).closest('.dw-th');
              if (head) e.dataTransfer.setDragImage(head, 16, 12);
            }}
            onDragEnd={() => { dragTrack = null; setDrop(null); }}><L.GripVertical /></span>
          <span className="dw-thname" title={`${t.src || 'empty track'} — double-click to rename, right-click for more`}
            onDoubleClick={(e) => askText(e.clientX, e.clientY, 'Track name', t.name, (v) => v.trim() && editTrack(t.id, (d) => { d.name = v.trim(); }))}>
            {t.name}
          </span>
          {st === 'loading' ? <L.Loader2 className="dw-spin dim" /> : st === 'error' ? <L.TriangleAlert className="err" /> : null}
          <button className={`dw-ms m ${t.mute ? 'on' : ''}`} onMouseDown={(e) => e.stopPropagation()} onClick={() => editTrack(t.id, (d) => { d.mute = !d.mute; })} {...tip('Mute', undefined, 'M')}>M</button>
          <button className={`dw-ms s ${t.solo ? 'on' : ''}`} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => {
            // Alt/⌘-click: exclusive solo
            if (e.altKey || e.metaKey) editDaw((d) => { const on = !t.solo; d.tracks.forEach((x) => { x.solo = x.id === t.id ? on : false; }); });
            else editTrack(t.id, (d) => { d.solo = !d.solo; });
          }} {...tip('Solo', 'Alt-click: solo only this track', 'Shift+M')}>S</button>
        </div>
        {h >= 54 ? (
          <div className="dw-throw">
            <input type="range" className="dw-vol" min={-48} max={6} step={0.1} value={t.volume} style={{ accentColor: t.color }}
              onMouseDown={(e) => e.stopPropagation()} onDoubleClick={() => editTrack(t.id, (d) => { d.volume = 0; })}
              onChange={(e) => editTrack(t.id, (d) => { d.volume = Number(e.target.value); }, `vol-${t.id}`)} title={`volume ${fmtValue(t.volume, 'dB')} dB — double-click: 0 dB`} />
            <span className="dw-db">{t.volume <= -48 ? '-∞' : fmtValue(t.volume, 'dB')}</span>
            <Knob value={t.pan} min={-1} max={1} def={0} step={0.01} size={24} unit="pan" bipolar color={t.color} title="pan — drag · double-click: centre"
              onChange={(v) => editTrack(t.id, (d) => { d.pan = v; }, `pan-${t.id}`)} />
          </div>
        ) : null}
        {h >= 90 && t.fx.length ? <div className="dw-thfx dim">{t.fx.map((f) => <span key={f.id} className={f.on ? '' : 'off'}>{f.type.toUpperCase()}</span>)}</div> : null}
      </div>
      <div className="dw-meter"><i ref={meterRef} /></div>
    </div>
  );
};

const Heads: React.FC = () => {
  const daw = useStore(dawOf);
  const trackH = useDw((s) => s.trackH);
  const scrollY = useDw((s) => s.scrollY);
  const focus = useDw((s) => s.track);
  useEngine();
  const [drop, setDrop] = useState<Drop>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const f = (e: WheelEvent) => { e.preventDefault(); scrollBy(0, e.deltaY); };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);
  // meters: peak with a 300 ms hold + fall
  useEffect(() => onTick(() => {
    // the scale: from the floor to +6 dB; the clip light (Settings → Playback & render → Audio → Meters)
    const floor = getSetting('meter.floorDb'), clipAt = getSetting('meter.clipDb');
    const set = (id: string, el: HTMLElement | null | undefined) => {
      if (!el) return;
      const db = engine.level(id === '_m' ? undefined : id);
      const prev = peaksHeld.get(id) ?? -96;
      const v = Math.max(db, prev - 1.2);
      peaksHeld.set(id, v);
      const pct = Math.max(0, Math.min(100, ((v - floor) / (6 - floor)) * 100));
      el.style.height = `${pct}%`;
      el.classList.toggle('clip', v > clipAt);
    };
    meters.forEach((el, id) => set(id, el));
    set('_m', meters.get('_m'));
  }), []);
  return (
    <div className="dw-left">
      <div className="dw-rpad" style={{ height: RULER_H }}>
        <span className="dim">{daw?.tracks.length ?? 0} tracks</span>
      </div>
      <div className="dw-heads" ref={ref}>
        <div style={{ transform: `translateY(${-scrollY}px)` }}>
          {daw?.tracks.map((t) => <TrackHead key={t.id} t={t} h={trackH} focused={t.id === focus} drop={drop} setDrop={setDrop} />)}
        </div>
      </div>
      <MasterHead />
    </div>
  );
};

const MasterHead: React.FC = () => {
  const master = useStore((s) => dawOf(s)?.master ?? 0);
  return (
    <div className="dw-master" onMouseDown={() => dw.set({ track: null })}>
      <span className="dw-thname">Master</span>
      <input type="range" className="dw-vol" min={-48} max={6} step={0.1} value={master} onDoubleClick={() => editDaw((d) => { d.master = 0; })}
        onChange={(e) => editDaw((d) => { d.master = Number(e.target.value); }, 'daw-master')} title="master volume — double-click: 0 dB" />
      <span className="dw-db">{fmtValue(master, 'dB')}</span>
      <div className="dw-meter"><i ref={(el) => { if (el) meters.set('_m', el); else meters.delete('_m'); }} /></div>
    </div>
  );
};

// ---- inspector ------------------------------------------------------------------------------------------

/** the effects' keyframes are on the session's clock: found and set at the DAW's playhead */
const DAW_CLOCK: KeyClock = {
  useTime: () => {
    const [t, set] = useState(() => engine.position());
    useEffect(() => onTick(set), []);
    return t;
  },
  seek: (t) => engine.seek(t),
  useAutoKey: () => false,
};

const Side: React.FC = () => {
  const daw = useStore(dawOf);
  const stems = useStore((s) => s.stems);
  const focus = useDw((s) => s.track);
  const sel = useDw((s) => s.sel);
  const range = useDw((s) => s.range);
  const detect = useDw((s) => s.detect);
  useEngine();
  const t = daw?.tracks.find((x) => x.id === focus);
  const blocks = sel.map(blockById).filter((x): x is NonNullable<ReturnType<typeof blockById>> => !!x);
  const editBlocks = (fn: (b: import('../../core/types').DawBlock) => void, merge?: string) => {
    const ids = new Set(sel);
    editDaw((d) => { for (const tr of d.tracks) for (const b of tr.blocks) if (ids.has(b.id)) fn(b); }, merge);
  };
  const b0 = blocks[0]?.b;
  // ⌘C / Delete are the effects' after a press in here, the blocks' after one elsewhere
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setDawTrack(focus); }, [focus]);
  useEffect(() => {
    const press = (e: MouseEvent) => insp.set({ armed: !!root.current?.contains(e.target as Node) });
    window.addEventListener('mousedown', press, true);
    return () => { window.removeEventListener('mousedown', press, true); insp.set({ armed: false, pick: null }); };
  }, []);
  return (
    <div className="dw-side" ref={root}>
      {range ? (
        <section>
          <h4>Range</h4>
          <div className="dim">{fmtBars(range.a)} → {fmtBars(range.b)} · {(range.b - range.a).toFixed(2)} s · {range.tracks.length} track{range.tracks.length > 1 ? 's' : ''}</div>
          <div className="dw-row">
            <button onClick={() => splitSmart()} title="S">Split at edges</button>
            <button onClick={() => deleteSelection()} title="Delete">Cut out</button>
            <button onClick={() => duplicate()} title="⌘D">Duplicate</button>
          </div>
        </section>
      ) : null}
      {blocks.length ? (
        <section>
          <h4>{blocks.length > 1 ? `${blocks.length} blocks` : 'Block'}</h4>
          {blocks.length === 1 ? <div className="dim mono">{isWaveSrc(b0!.src) ? `wave edit ‘${edits().find((w) => `wave:${w.id}` === b0!.src)?.name ?? '?'}’ · not baked` : b0!.src.split('/').pop()} · {fmtClock(b0!.start)} → {fmtClock(blockEnd(b0!))} ({b0!.dur.toFixed(2)} s)</div> : null}
          <div className="dw-knobs">
            <Knob label="Gain" value={b0?.gain ?? 0} min={-24} max={12} def={0} step={0.1} unit="dB" bipolar color={blocks[0].t.color} onChange={(v) => editBlocks((b) => { b.gain = v || undefined; }, `bgain-${sel.join()}`)} />
            <Knob label="Fade in" value={b0?.fadeIn ?? 0} min={0} max={Math.max(0.01, Math.min(8, b0?.dur ?? 1))} def={0} step={0.001} unit="s" color={blocks[0].t.color}
              onChange={(v) => editBlocks((b) => { b.fadeIn = Math.min(v, b.dur - (b.fadeOut ?? 0)) || undefined; }, `bfi-${sel.join()}`)} />
            <Knob label="Fade out" value={b0?.fadeOut ?? 0} min={0} max={Math.max(0.01, Math.min(8, b0?.dur ?? 1))} def={0} step={0.001} unit="s" color={blocks[0].t.color}
              onChange={(v) => editBlocks((b) => { b.fadeOut = Math.min(v, b.dur - (b.fadeIn ?? 0)) || undefined; }, `bfo-${sel.join()}`)} />
          </div>
          <div className="dw-row">
            <button className={b0?.mute ? 'on' : ''} onClick={() => editBlocks((b) => { b.mute = !b0?.mute || undefined; })}>{b0?.mute ? 'Unmute' : 'Mute'}</button>
            {blocks.length === 1 && b0!.src ? <button onClick={() => openBlock(b0!.id)} {...tip('Edit the waveform', 'Open the block in the Wave editor: cuts, copy / paste, levels on a curve, down to the sample', 'double-click')}><L.AudioLines /> Waveform</button> : null}
            {blocks.length === 1 && isWaveSrc(b0!.src) ? <button onClick={() => void bake(waveIdOf(b0!.src))} {...tip('Bake the wave edit', 'Render it into a WAV; the block plays that file')}>Bake</button> : null}
            <button onClick={() => splitSmart()} title="S">Split at playhead</button>
            <button onClick={() => duplicate()} title="⌘D">Duplicate</button>
            <button onClick={() => deleteSelection()} title="Delete">Delete</button>
          </div>
        </section>
      ) : null}
      {t ? (
        <section style={{ '--c': t.color } as React.CSSProperties}>
          <h4><span className="dw-dot" /> {t.name}</h4>
          <div className="dw-swatches">
            {DAW_COLORS.map((c) => <button key={c} className={c === t.color ? 'on' : ''} style={{ background: c }} onClick={() => editTrack(t.id, (d) => { d.color = c; })} />)}
          </div>
          <div className="dw-knobs">
            <Knob label="Volume" value={t.volume} min={-48} max={6} def={0} step={0.1} unit="dB" color={t.color} onChange={(v) => editTrack(t.id, (d) => { d.volume = v; }, `vol-${t.id}`)} />
            <Knob label="Pan" value={t.pan} min={-1} max={1} def={0} step={0.01} unit="pan" bipolar color={t.color} onChange={(v) => editTrack(t.id, (d) => { d.pan = v; }, `pan-${t.id}`)} />
            <div className="dw-msbig">
              <button className={`dw-ms m ${t.mute ? 'on' : ''}`} onClick={() => editTrack(t.id, (d) => { d.mute = !d.mute; })}>M</button>
              <button className={`dw-ms s ${t.solo ? 'on' : ''}`} onClick={() => editTrack(t.id, (d) => { d.solo = !d.solo; })}>S</button>
            </div>
          </div>
          <div className="dim mono">{t.src || 'empty track'} · {t.blocks.length} blocks</div>
          <h5 className="dw-fxtitle"><span>Effects{t.fx.length ? ` (${t.fx.length})` : ''}</span><AddFx to={[{ scope: 'dfx', id: t.id }]} /></h5>
          <div className="dw-fx">
            <KeyClockCtx.Provider value={DAW_CLOCK}><Unfiltered.Provider value><FxRack host={{ scope: 'dfx', id: t.id, color: t.color, fx: t.fx }} /></Unfiltered.Provider></KeyClockCtx.Provider>
          </div>
          {t.src && !stems ? <><h5>Lyrics</h5><LyricsBox t={t} /></> : null}
          <h5>Blocks from silence</h5>
          <div className="dw-detect">
            <label title="quieter than this counts as silence">threshold <input type="number" value={detect.threshold} step={1} min={-90} max={-10} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => dw.set({ detect: { ...detect, threshold: Number(e.target.value) } })} /> dB</label>
            <label title="shorter silences don't split a block">min gap <input type="number" value={detect.minGap} step={0.1} min={0.05} max={10} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => dw.set({ detect: { ...detect, minGap: Number(e.target.value) } })} /> s</label>
            <button disabled={!engine.peaks.get(t.src)} onClick={() => redetect(t.id)} title="replaces this track's blocks">Re-detect</button>
            <button disabled={!daw?.tracks.every((x) => !x.src || engine.peaks.get(x.src))} onClick={() => daw?.tracks.filter((x) => x.src).forEach((x, i) => redetect(x.id, i ? 'daw-redetect-all' : undefined))} title="replaces every track's blocks">All tracks</button>
          </div>
        </section>
      ) : (
        <section>
          <h4>Session</h4>
          <div className="dim">{daw?.tracks.length ?? 0} tracks · {fmtClock(songLength())} · click a track for its mixer and effects</div>
        </section>
      )}
    </div>
  );
};

const LyricsBox: React.FC<{ t: DawTrack }> = ({ t }) => {
  const dl = useStore((s) => s.project.daw?.lyrics);
  const projected = useStore((s) => s.project.lyrics);
  const hasSheet = useStore((s) => !!s.project.sheet?.blocks.some((b) => b.lines.some((l) => l.text.trim())));
  const busy = useStore((s) => s.busy);
  const [tools, setTools] = useState<{ openai: boolean; stemTranscript: boolean } | null>(null);
  useEffect(() => {
    void Promise.all([lyricsTools().catch(() => null), transcriptOf()]).then(([tl, tr]) => setTools({ openai: !!tl?.openai, stemTranscript: tr?.stem === t.src }));
  }, [t.src, busy]);
  const following = dl?.src === t.src;
  const other = dl && !following ? session().tracks.find((x) => x.src === dl.src) : null;
  const running = !!busy && !busy.startsWith('⚠');
  const words = dl?.lines.reduce((a, l) => a + l.words.length, 0) ?? 0;
  const played = projected?.lines.reduce((a, l) => a + l.words.length, 0) ?? 0;
  const timed = projected?.lines.length ?? 0;
  const go = (f: () => Promise<unknown>) => () => void f().catch((e) => store.set({ busy: `⚠ ${e?.message ?? e}` }));
  const text = hasSheet ? 'the lyric sheet' : 'nothing yet — Whisper’s own words';
  return (
    <div className="dw-lyr">
      {following ? (
        <>
          <div>The lyrics follow this track: <b>{dl!.lines.length}</b> lines, {words} words{played !== words ? <span className="dim"> ({played} in the arrangement)</span> : null}{dl!.source?.model ? <span className="dim"> · {dl!.source.model}</span> : null}</div>
          <div className="dim">Move, split, sweep or duplicate its blocks and the words come along. Fine-tune them on the Edit stage’s Lyrics lane — the edits land back on this stem.</div>
        </>
      ) : other ? (
        <div className="dim">The lyrics follow <b>{other.name}</b>.</div>
      ) : (
        <div className="dim">Let this stem carry the lyrics: its blocks then move the words on the video timeline too.{timed ? ` The ${timed} timed lines you have are kept.` : ''}</div>
      )}
      <div className="dw-row">
        {!following ? <button onClick={() => followLyrics(t)} {...tip(other ? 'Follow this track instead' : 'Follow this track', timed ? 'Keeps the lyrics already timed on the video timeline, now carried by this stem' : 'Then transcribe it to get word timings')}>{other ? 'Follow this instead' : 'Follow this track'}</button> : null}
        <button className="accent" disabled={running || !tools?.openai} onClick={go(() => transcribeTrack(t))}
          {...tip('Transcribe + align', `Whisper transcribes this stem (much cleaner than the full mix) with word timings, then aligns ${text} to it. Replaces the words on this stem${tools && !tools.openai ? '. Needs OPENAI_API_KEY in .env' : ''}`)}><L.Mic /> Transcribe + align</button>
        {following ? <button disabled={running || !tools?.stemTranscript} onClick={go(() => alignBest())} {...tip('Re-align', `The saved transcript of this stem against ${text} — no API call; use after fixing the lyrics`)}><L.ArrowLeftRight /> Re-align</button> : null}
        {following ? <button onClick={() => detachLyrics()} {...tip('Detach', 'Stop following: the video timeline keeps the lyrics exactly as they are now')}>Detach</button> : null}
      </div>
      {running && busy ? <div className="dim">{busy}…</div> : busy?.startsWith('⚠') ? <div className="err">{busy.slice(2)}</div> : null}
    </div>
  );
};

const transcriptOf = () => fetch('api/lyrics/transcript').then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<{ stem?: string } | null>;

// ---- keys -----------------------------------------------------------------------------------------------

function useKeys() {
  useEffect(() => {
    const takesText = (el: HTMLInputElement) =>
      el.isContentEditable || (el.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(el.type)) || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
    const onCopy = (e: ClipboardEvent) => {
      if (store.state.mode !== 'daw' || (window as any).__mvModalKeys || e.defaultPrevented || !e.clipboardData) return;
      if (takesText(e.target as HTMLInputElement)) return;
      if (copyFromPanel(e.clipboardData)) { e.preventDefault(); return; }
      const blocks = copySelection();
      if (!blocks) return;
      e.preventDefault();
      writeDawBlocks(e.clipboardData, blocks);
    };
    // copied effects go onto the track the side shows; anything else on the clipboard: the blocks copied last, at the playhead
    const onPaste = (e: ClipboardEvent) => {
      if (store.state.mode !== 'daw' || (window as any).__mvModalKeys || e.defaultPrevented || takesText(e.target as HTMLInputElement)) return;
      e.preventDefault();
      const clip = readPanelClip(e.clipboardData?.getData('text/plain') ?? '');
      const t = session().tracks.find((x) => x.id === dw.get().track);
      if (!clip) paste(snap(engine.position()));
      else if (t) pasteOntoTrack(clip, { scope: 'dfx', id: t.id, name: t.name });
    };
    const onKey = (e: KeyboardEvent) => {
      if (store.state.mode !== 'daw' || (window as any).__mvModalKeys) return;
      const el = e.target as HTMLInputElement;
      // text fields keep their keys; sliders and checkboxes don't (Space still plays after touching a fader)
      if (takesText(el)) return;
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const u = dw.get();
      const t = session().tracks.find((x) => x.id === u.track);
      let used = true;
      if (k === ' ') togglePlay();
      else if (ctrl && k === 'z' && !e.shiftKey) store.doUndo();
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) store.doRedo();
      else if (ctrl && k === 's') void store.save();
      else if (ctrl && k === 'a') selectAll();
      else if (ctrl && k === 'x') copySelection(true);
      else if (ctrl && k === 'd') duplicate();
      else if (ctrl && k === 'e') splitSmart();
      else if (ctrl) used = false;
      else if (k === 'enter' || k === 'home') engine.seek(u.range?.a ?? 0);
      else if (k === 's') splitSmart();
      else if (k === 'delete' || k === 'backspace') { if (!deletePickedEffects()) deleteSelection(); }
      else if (k === 'escape') dw.set({ sel: [], range: null });
      else if (k === 'v') dw.set({ tool: 'select' });
      else if (k === 'c') dw.set({ tool: 'split' });
      else if (k === 'b') dw.set({ tool: 'sweep' });
      else if (k === 'h') toggleHistory(store.state.stems ? 'stems' : 'daw');
      else if (k === 'l') dw.set({ looping: !u.looping, loop: u.loop ?? { a: 0, b: songLength() } });
      else if (k === 'i') setLoopEdge('a');
      else if (k === 'o') setLoopEdge('b');
      else if (k === 'g') dw.set({ snap: !u.snap });
      else if (k === '+' || k === '=') zoomAt(1.5, viewWidth() / 2);
      else if (k === '-' || k === '_') zoomAt(1 / 1.5, viewWidth() / 2);
      else if (k === 'z' && e.shiftKey) zoomFit(viewWidth());
      else if (k === 'm' && t) editTrack(t.id, (d) => { if (e.shiftKey) d.solo = !d.solo; else d.mute = !d.mute; });
      else if (k === 'arrowleft' || k === 'arrowright') {
        const tp = dawTempo().at(engine.position());
        const step = (60 / (tp.bpm || 120)) * (e.shiftKey ? tp.section?.beatsPerBar ?? 4 : 1);
        const tt = engine.position() + (k === 'arrowleft' ? -step : step);
        engine.seek(Math.max(0, e.altKey ? tt : snap(tt)));
      } else used = false;
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey, true); document.removeEventListener('copy', onCopy); document.removeEventListener('paste', onPaste); };
  }, []);
}

// ---- screen ---------------------------------------------------------------------------------------------

/** a screen per session: opening another one starts over (its zoom, its stems, its playhead) */
export const DawScreen: React.FC = () => {
  const id = useStore((s) => s.stems);
  return <Screen key={id ?? ''} stems={id} />;
};

const Screen: React.FC<{ stems: string | null }> = ({ stems }) => {
  useKeys();
  const sideOff = useStore((s) => s.sideOff);
  const daw = useStore(dawOf);
  const [files, setFiles] = useState<DawFiles | null>(null);
  const [sideW, setSideW] = usePersistedSize('daw-side', () => 340);
  useEffect(() => {
    startTick();
    (window as any).__player?.pause?.();
    // the song's session shares the timeline's clock; a stem audio has its own
    const at = takeStart();
    if (stems) { if (at !== null) engine.seek(at); } else if (!engine.playing) engine.seek(store.time);
    void listFiles(true).then((f) => {
      setFiles(f);
      // first visit: every stem in stems/ becomes a track
      if (!stems && !hasSession(null) && f.stems.length) addTracks(f.stems, null);
    });
    if (hasSession()) loadAll();
    return () => {
      // leaving: stop, and the other stages pick up where the DAW's playhead was
      const t = engine.position();
      engine.stop();
      stopTick();
      if (!stems) store.seek(t);
    };
  }, []);
  // the engine loops what the loop strip shows
  const loop = useDw((s) => s.loop);
  const looping = useDw((s) => s.looping);
  useEffect(() => engine.setLoop(looping && loop ? loop : null), [loop, looping]);
  // keep the audio graph in line with the session
  useEffect(() => { if (daw) engine.sync(daw, dawTempo().at(engine.position()).bpm || 120); }, [daw]);
  // the first time the stems are in, fit the song
  const fitted = useRef(false);
  const ev = useEngine();
  useEffect(() => {
    if (fitted.current || !daw?.tracks.length || !daw.tracks.some((t) => t.blocks.length)) return;
    fitted.current = true;
    requestAnimationFrame(() => zoomFit(viewWidth()));
  }, [daw, ev]);
  const empty = !daw?.tracks.length;
  return (
    <div className={`dawscreen ${sideOff ? 'no-side' : ''}`} style={{ '--dw-side': `${sideW}px` } as React.CSSProperties}>
      <Header files={files} />
      {empty ? (
        <div className="dw-empty">
          <L.AudioLines />
          <h3>No tracks yet</h3>
          {files === null ? <p className="dim">looking for stems…</p> : files.stems.length ? null : (
            <>
              <p className="dim">Put the song's stems (one audio file per instrument) in a <span className="mono">stems/</span> folder in the project, then rescan.</p>
              <div className="dw-row">
                <button onClick={() => void listFiles(true).then((f) => { setFiles(f); if (f.stems.length) addTracks(f.stems); })}><L.RefreshCw /> Rescan</button>
                {files.audio.length ? <button onClick={(e) => addTrackMenu(e.clientX, e.clientY, files)}><L.Plus /> Add an audio file as a track</button> : null}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="dw-body">
          <Heads />
          <Arrange />
          {sideOff ? null : <><Splitter dir="x" size={sideW} min={260} max={() => Math.max(300, window.innerWidth - 700)} sign={-1} onSize={setSideW} />
          <Side /></>}
        </div>
      )}
      <MenuHost />
    </div>
  );
};
