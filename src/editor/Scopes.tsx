// The waveform monitor under the player: how bright red, green and blue are, over the picture or over time.
//   overlay   each column of the picture, the three channels over each other (white where they agree)
//   parade    the same, one channel beside the other
//   time      each frame of a stretch is a column: a cut that jumps, a light that drifts, a grade that comes in
// Overlay and parade read the frame on screen, playing or paused; while two frames are compared, both stand side by side.
// Over time covers what the timeline shows. While that is zoomed or scrolled, the columns there are move along; once it has
// been still for a moment the missing ones are filled in (and from whatever plays by), coarse first.
import * as L from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import { frameAt } from '../core/frames';
import { coarseFirst, gridColumn, LEVELS, paintWave, scopeWidth, timeColumn, timeGrid, waveCounts, type TimeGrid } from '../core/scope';
import { containerOf } from '../core/timeline';
import { colorOf, goToColor } from './effectActions';
import { lockedBy } from './templateActions';
import { setSideOff } from './TopBar';
import { compareAt, setScopes, shot, type ScopeMode } from './compare';
import { frameKey, getPlayer, sceneProject } from './previewCache';
import { Splitter, usePersistedSize } from './Resizer';
import { outNow, outOf, store, useStore, useTime, type UIState } from './store';

/** pixels looked at in a frame */
const SAMPLE = 130_000;
/** the most columns of the scope over time (never fewer than half of it, unless every frame has one) */
const COLUMNS = 200;
/** how long nothing may have changed (ms) before it is filled in again: the timeline's view, or the project */
const VIEW_QUIET = 250, EDIT_QUIET = 400;

let small: CanvasRenderingContext2D | null = null;
/** a picture made small enough to count, each pixel one of its own (no blending: blends would invent levels) */
function sample(src: HTMLCanvasElement | ImageBitmap): { px: Uint8ClampedArray; w: number; h: number } | null {
  if (!src.width || !src.height) return null;
  const k = Math.min(1, Math.sqrt(SAMPLE / (src.width * src.height))), w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
  small ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!small) return null;
  if (small.canvas.width !== w || small.canvas.height !== h) { small.canvas.width = w; small.canvas.height = h; }
  small.imageSmoothingEnabled = false;
  small.drawImage(src, 0, 0, w, h);
  return { px: small.getImageData(0, 0, w, h).data, w, h };
}

let wave: ImageData | null = null;
function drawWaveform(to: HTMLCanvasElement, src: HTMLCanvasElement | null, parade: boolean) {
  const s = src && sample(src);
  if (!s) return;
  const W = scopeWidth(s.w, parade);
  if (wave?.width !== W) wave = new ImageData(W, LEVELS);
  paintWave(waveCounts(s.px, s.w, s.h), s.w, s.h, parade, wave.data);
  if (to.width !== W || to.height !== LEVELS) { to.width = W; to.height = LEVELS; }
  to.getContext('2d')!.putImageData(wave, 0, 0);
}

/** do `fn` once before the next display refresh, however often it is asked */
function once(fn: () => void) {
  let id = 0;
  const ask = () => { id ||= requestAnimationFrame(() => { id = 0; fn(); }); };
  return Object.assign(ask, { stop: () => { cancelAnimationFrame(id); id = 0; } });
}

const Waveforms: React.FC<{ parade: boolean }> = ({ parade }) => {
  const two = useStore((s) => compareAt(s) !== null);
  const now = useRef<HTMLCanvasElement>(null), ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const p = getPlayer();
    const cur = once(() => { if (now.current && store.state.mode === 'edit') drawWaveform(now.current, p.canvas, parade); });
    const mark = once(() => { if (ref.current) drawWaveform(ref.current, shot.canvas, parade); });
    cur(); mark();
    p.addEventListener('shown', cur);
    shot.subs.add(mark);
    return () => { p.removeEventListener('shown', cur); shot.subs.delete(mark); cur.stop(); mark.stop(); };
  }, [parade, two]);
  return (
    <>
      {two ? <div className="scope-plot ref" title="the frame at the blue marker"><canvas ref={ref} /></div> : null}
      <div className="scope-plot"><canvas ref={now} /></div>
    </>
  );
};

/** the stretch the timeline shows, in seconds: the scope over time shows the same one */
function stretch(s: UIState): { a: number; b: number } {
  return s.viewW ? { a: s.scroll, b: s.scroll + s.viewW / s.zoom } : { a: 0, b: Math.max(1e-3, containerOf(s.project, s.comp).duration) };
}

interface Cell { f: number; key: string; rgb: Uint8ClampedArray }
/** columns made before, by their frame's content: coming back to a stretch shows it at once */
const known = new Map<string, Uint8ClampedArray>();
const KNOWN_MAX = 6000;

const OverTime: React.FC = () => {
  const [a, b] = useStore((s) => { const r = stretch(s); return `${r.a} ${r.b}`; }).split(' ').map(Number);
  const mark = useStore(compareAt);
  const t = useTime();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [left, setLeft] = React.useState(0);
  useEffect(() => {
    const p = getPlayer(), fps = outNow().fps;
    let grid: TimeGrid = { step: 1, frames: [], from: 0, to: 0 };
    /** what each column shows: its own frame, or until that is made the one that stood there before */
    let cells: (Cell | undefined)[] = [];
    const keyOf = (f: number) => frameKey(store.state, f)?.key;
    const ready = (i: number) => { const c = cells[i]; return !!c && gridColumn(grid, c.f) === i && c.key === keyOf(c.f); };
    const draw = () => {
      const cv = canvas.current, N = grid.frames.length;
      if (!cv || !N) return;
      if (cv.width !== N || cv.height !== LEVELS) { cv.width = N; cv.height = LEVELS; }
      const img = new ImageData(N, LEVELS);
      for (let i = 0; i < N; i++) {
        const c = cells[i], dim = c && c.key !== keyOf(c.f) ? 0.35 : 1; // not made again yet since an edit
        for (let y = 0; y < LEVELS; y++) {
          const to = (y * N + i) * 4;
          img.data[to + 3] = 255;
          if (c) for (let j = 0; j < 3; j++) img.data[to + j] = c.rgb[y * 3 + j] * dim;
        }
      }
      cv.getContext('2d')!.putImageData(img, 0, 0);
    };
    const paint = once(draw);
    /** the columns as they are, moved and stretched to where they belong in the timeline's view */
    const place = () => {
      const cv = canvas.current, r = stretch(store.state), pc = (sec: number) => `${(sec / (r.b - r.a)) * 100}%`;
      if (!cv) return;
      cv.style.display = grid.frames.length ? '' : 'none';
      cv.style.left = pc(grid.from / fps - r.a);
      cv.style.width = pc((grid.to - grid.from) / fps);
    };
    const keep = (i: number, f: number, key: string | undefined, src: HTMLCanvasElement | ImageBitmap) => {
      const s = key && sample(src);
      if (!s) return;
      const rgb = timeColumn(s.px);
      cells[i] = { f, key, rgb };
      if (known.size >= KNOWN_MAX) known.delete(known.keys().next().value!);
      known.set(key, rgb);
      paint();
    };
    /** the columns for the view as it is now, with everything that is known already */
    const settle = () => {
      const r = stretch(store.state), total = Math.max(1, Math.ceil(containerOf(store.state.project, store.state.comp).duration * fps - 1e-6));
      const was = grid, had = cells;
      grid = timeGrid(r.a * fps, r.b * fps, total, COLUMNS);
      cells = grid.frames.map((f) => had[gridColumn(was, f)]);
      grid.frames.forEach((own, i) => {
        if (ready(i)) return;
        const f = cells[i] && gridColumn(grid, cells[i]!.f) === i ? cells[i]!.f : own, key = keyOf(f), rgb = key && known.get(key);
        if (rgb) cells[i] = { f, key, rgb };
      });
      draw(); place();
    };
    let job = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const fill = async () => {
      const me = ++job;
      settle();
      const list = coarseFirst(grid.frames.length).filter((i) => !ready(i) && keyOf(grid.frames[i]));
      let n = list.length;
      setLeft(n);
      for (const i of list) {
        // the frame asked for on the player goes first
        while (me === job && p.busy) await new Promise((r) => setTimeout(r, 30));
        if (me !== job || store.state.playing || store.state.mode !== 'edit') return;
        const f = grid.frames[i], key = keyOf(f);
        const m = await p.picture(f, false);
        if (me !== job) { m?.done(); return; }
        try { if (m?.complete) keep(i, f, key, m.bmp); } catch { /* let go of by the cache meanwhile */ }
        m?.done();
        setLeft(--n);
        await new Promise((r) => setTimeout(r, 0));
      }
    };
    /** stop, and fill in once things have been quiet for a while */
    const later = (ms: number) => { job++; clearTimeout(timer); timer = setTimeout(() => void fill(), ms); };
    const shown = () => {
      const f = p.shownFrame, i = gridColumn(grid, f);
      if (i < 0 || i >= cells.length || !p.canvas || store.state.mode !== 'edit') return;
      if (!ready(i)) keep(i, f, keyOf(f), p.canvas);
    };
    const look = () => { const s = store.state; return { scene: sceneProject(s.project), playing: s.playing, media: s.media, scale: s.previewScale, mode: s.mode, iso: s.isolate, kv: s.keyView, zoom: s.zoom, scroll: s.scroll, w: s.viewW }; };
    let was = look();
    const off = store.subscribe(() => {
      const is = look(), changed = (Object.keys(is) as (keyof typeof is)[]).filter((k) => is[k] !== was[k]);
      if (!changed.length) return;
      if (is.scene !== was.scene) paint();
      was = is;
      const moved = changed.every((k) => k === 'zoom' || k === 'scroll' || k === 'w');
      if (changed.some((k) => k === 'zoom' || k === 'scroll' || k === 'w')) place();
      later(moved ? VIEW_QUIET : EDIT_QUIET);
    });
    p.addEventListener('shown', shown);
    settle(); later(VIEW_QUIET);
    return () => { job++; clearTimeout(timer); paint.stop(); off(); p.removeEventListener('shown', shown); };
  }, []);
  const at = (v: number) => `${((v - a) / (b - a)) * 100}%`, inside = (v: number) => v >= a && v <= b;
  const seek = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect(), end = Math.min(b, containerOf(store.state.project, store.state.comp).duration);
    const go = (x: number) => store.seek(frameAt(Math.max(a, Math.min(end - 1e-4, a + ((x - r.left) / r.width) * (b - a))), outNow().fps) / outNow().fps);
    const move = (ev: MouseEvent) => go(ev.clientX), up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    go(e.clientX);
  };
  return (
    <div className="scope-plot time" onMouseDown={seek} title="what the timeline shows, from left to right · click or drag: go there">
      <canvas ref={canvas} />
      {mark !== null && inside(mark) ? <i className="mark" style={{ left: at(mark) }} /> : null}
      {inside(t) ? <i className="now" style={{ left: at(t) }} /> : null}
      {left ? <span className="scope-what">{left} to go</span> : null}
    </div>
  );
};

const MODES: [ScopeMode, string, string][] = [
  ['overlay', 'Overlay', 'the RGB waveform of the frame on screen: left to right as in the picture, dark at the bottom; white where the channels agree'],
  ['parade', 'Parade', 'the same, with red, green and blue beside each other'],
  ['time', 'Over time', 'how the levels change along the part of the timeline in view: zoom or scroll the timeline to look closer'],
];

/** the selected clip's Color correction: added when it has none, and shown in the Properties panel */
const ColorButton: React.FC = () => {
  const l = useStore((s) => (s.sel.layerId ? containerOf(s.project, s.comp).layers.find((x) => x.id === s.sel.layerId) : undefined));
  const locked = useStore(() => lockedBy(l)?.name);
  if (!l || l.kind === 'audio') return null;
  const has = !!colorOf(l), no = !has && locked !== undefined;
  return (
    <button className="scope-color" disabled={no} aria-label="color correction" onClick={() => { setSideOff(false); goToColor(l.id); }}
      title={no ? `“${l.name}” takes its settings from the template “${locked}”: add the effect there` : has ? `go to the Color correction of “${l.name}”` : `add a Color correction to “${l.name}”`}>
      <i className={has ? 'has' : ''} />
    </button>
  );
};

export const Scopes: React.FC = () => {
  const mode = useStore((s) => (s.mode === 'edit' ? s.scopes : null));
  const comp = useStore((s) => `${s.comp} ${outOf(s).fps}`);
  const [h, setH] = usePersistedSize('scopes', () => 170);
  if (!mode) return <div className="scopes-off" />;
  return (
    <div className="scopes" style={{ height: h }}>
      <Splitter dir="y" size={h} min={90} max={() => Math.max(120, window.innerHeight * 0.45)} sign={-1} onSize={setH} />
      <div className="scope-h" role="tablist">
        {MODES.map(([m, name, hint]) => <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} title={hint} onClick={() => setScopes(m)}>{name}</button>)}
        <span className="grow" />
        <ColorButton />
        <button onClick={() => setScopes(null)} title="close the scopes (W)"><L.X /></button>
      </div>
      <div className="scope-b">
        <div className="scope-axis">{[1023, 768, 512, 256, 0].map((v) => <span key={v}>{v}</span>)}</div>
        {mode === 'time' ? <OverTime key={comp} /> : <Waveforms parade={mode === 'parade'} />}
      </div>
    </div>
  );
};
