// DAW arrange view: bar ruler, the track lanes (one canvas: grid, blocks with their waveforms, fades, selection,
// range) and an overview strip of the whole song. All hit-testing is done here against the session.
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { blockEnd, gridLines, MIN_BLOCK } from '../../core/daw';
import type { DawBlock, DawTrack } from '../../core/types';
import { store, useStore } from '../store';
import type { Lyrics } from '../../core/types';
import { engine } from './engine';
import { dawOf, carveUnder, dawTempo, deleteSelection, dw, editDaw, joinPlan, joinSelection, session, snap, songLength, splitAt, sweepFrom, useDw, useEngine } from './state';
import { isWaveSrc, waveIdOf } from '../../core/wave';
import { bake as bakeWave, discard, edits as waveEdits, openBlock } from '../wave/state';

/** does the block play (some of) the lyrics' stem: itself, through a Wave edit, or a file baked from one */
const carries = (b: { src: string; origin?: { src: string }[] }, src: string) => b.src === src || !!b.origin?.some((o) => o.src === src)
  || (isWaveSrc(b.src) && !!waveEdits().find((w) => `wave:${w.id}` === b.src)?.pieces.some((p) => p.src === src));
import { openMenu } from '../lyrics/menus';
import { drawWave, onTick } from './wave';
import { wheelZoom } from '../wheelZoom';

export const RULER_H = 38;
/** the loop strip along the top of the ruler */
const LOOP_H = 13;
const MIN_PPS = 0.5, MAX_PPS = 6000;

type Zone = 'body' | 'left' | 'right' | 'fadeIn' | 'fadeOut';
interface Hit { ti: number; track?: DawTrack; block?: DawBlock; zone?: Zone; t: number }

const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** the visible grid's spacing: the finest step whose lines stay ≥ 12 px apart (and bars thinned to ≥ 40 px) */
function displayGrid(pps: number, at: number): { step: number; bars: number } {
  const info = dawTempo().at(at);
  const spb = 60 / (info.bpm || 120), bpb = info.section?.beatsPerBar ?? 4;
  for (const st of [0.25, 0.5, 1]) if (spb * st * pps >= 12) return { step: st, bars: 1 };
  let bars = 1;
  while (spb * bpb * bars * pps < 40 && bars < 256) bars *= 2;
  return { step: -1, bars };
}

/** zoom around a time that stays under the same x */
export function zoomAt(factor: number, x: number) {
  const u = dw.get();
  const pps = Math.max(MIN_PPS, Math.min(MAX_PPS, u.pps * factor));
  const t = u.scroll + x / u.pps;
  dw.set({ pps, scroll: Math.max(0, t - x / pps) });
}

export function zoomFit(width: number) {
  const len = songLength();
  dw.set({ pps: Math.max(MIN_PPS, (width - 20) / Math.max(1, len)), scroll: 0 });
}

let laneWidth = 1000;
export const viewWidth = () => laneWidth;

export const Arrange: React.FC = () => {
  const daw = useStore(dawOf);
  const tempo = useStore((s) => s.project.tempo);
  const lyrics = useStore((s) => s.project.lyrics);
  const u = useDw((s) => s);
  const ev = useEngine();
  const wrap = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const headR = useRef<HTMLDivElement>(null);
  const hover = useRef<{ t: number; ti: number } | null>(null);
  const size = useRef({ w: 1000, h: 400 });
  const [, force] = React.useState(0);

  // canvas sizes follow the layout
  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      size.current = { w: el.clientWidth, h: el.clientHeight };
      laneWidth = el.clientWidth;
      force((n) => n + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- drawing ------------------------------------------------------------------------------------------
  const draw = () => {
    const s = session();
    const { w, h } = size.current;
    const dpr = window.devicePixelRatio || 1;
    const fit = (c: HTMLCanvasElement | null, cw: number, ch: number) => {
      if (!c) return null;
      if (c.width !== Math.round(cw * dpr) || c.height !== Math.round(ch * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); c.style.width = `${cw}px`; c.style.height = `${ch}px`; }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, cw, ch);
      return g;
    };
    const { pps, scroll, scrollY, trackH, range, track, loop, looping, sweep, waveZoom } = dw.get();
    const sel = new Set(dw.get().sel);
    const t0 = scroll, t1 = scroll + w / pps;
    const X = (t: number) => (t - scroll) * pps;
    const grid = displayGrid(pps, scroll);
    const lines = gridLines(dawTempo(), t0, t1, grid.step, grid.bars);

    // lanes
    const g = fit(lanes.current, w, h);
    if (g) {
      s.tracks.forEach((tr, i) => {
        const y = i * trackH - scrollY;
        if (y > h || y + trackH < 0) return;
        g.fillStyle = tr.id === track ? '#191c26' : i % 2 ? '#121419' : '#14161c';
        g.fillRect(0, y, w, trackH);
        g.fillStyle = '#0b0c10';
        g.fillRect(0, y + trackH - 1, w, 1);
      });
      const bottom = s.tracks.length * trackH - scrollY;
      if (bottom < h) { g.fillStyle = '#0f1014'; g.fillRect(0, Math.max(0, bottom), w, h - bottom); }
      for (const l of lines) {
        g.fillStyle = l.level === 0 ? '#2c3244' : l.level === 1 ? '#1f2330' : '#191c25';
        g.fillRect(Math.round(X(l.t)), 0, 1, Math.min(h, bottom));
      }
      if (range) {
        s.tracks.forEach((tr, i) => {
          if (!range.tracks.includes(tr.id)) return;
          const y = i * trackH - scrollY;
          g.fillStyle = 'rgba(91,140,255,0.16)';
          g.fillRect(X(range.a), y, (range.b - range.a) * pps, trackH - 1);
        });
      }
      if (loop && looping) {
        g.fillStyle = 'rgba(255,181,71,0.05)';
        g.fillRect(X(loop.a), 0, (loop.b - loop.a) * pps, Math.min(h, bottom));
      }
      const ts = dw.get().tool;
      // the lyrics ride on their stem's blocks (the timeline lyrics are their projection)
      const lsrc = s.lyrics?.src;
      const lyr = lsrc ? store.state.project.lyrics : undefined;
      s.tracks.forEach((tr, i) => {
        const y = i * trackH - scrollY;
        if (y > h || y + trackH < 0) return;
        for (const b of tr.blocks) {
          if (blockEnd(b) < t0 || b.start > t1) continue;
          drawBlock(g, tr, b, X(b.start), X(blockEnd(b)), y + 2, trackH - 5, sel.has(b.id), pps, w, waveZoom);
          if (lyr && lsrc && !b.mute && trackH >= 40 && carries(b, lsrc)) drawWords(g, lyr, b.start, blockEnd(b), X, y + trackH - 16, w);
        }
        const hv = hover.current;
        if (ts === 'split' && hv && hv.ti === i) {
          g.fillStyle = '#fff';
          g.fillRect(Math.round(X(hv.t)), y + 2, 1, trackH - 5);
        }
      });
      if (loop && looping) {
        g.fillStyle = 'rgba(255,181,71,0.55)';
        g.fillRect(Math.round(X(loop.a)), 0, 1, Math.min(h, bottom));
        g.fillRect(Math.round(X(loop.b)), 0, 1, Math.min(h, bottom));
      }
      // sweep: the inserted (green) / removed (red) time, the sweep line across every track
      const hv = hover.current;
      const sw = sweep ?? (ts === 'sweep' && hv ? { at: hv.t, dt: 0 } : null);
      if (sw) {
        const lo = Math.min(sw.at, sw.at + sw.dt), hi = Math.max(sw.at, sw.at + sw.dt);
        if (hi - lo > 1e-4) {
          g.fillStyle = sw.dt > 0 ? 'rgba(61,220,151,0.16)' : 'rgba(255,107,107,0.18)';
          g.fillRect(X(lo), 0, (hi - lo) * pps, Math.min(h, bottom));
        }
        g.fillStyle = sw.dt >= 0 ? '#3ddc97' : '#ff6b6b';
        g.fillRect(Math.round(X(sw.dt > 0 ? sw.at + sw.dt : sw.at + Math.min(0, sw.dt))), 0, 2, Math.min(h, bottom));
        if (sweep) {
          g.font = '600 11px system-ui, sans-serif';
          g.textBaseline = 'top';
          g.fillText(`${sw.dt >= 0 ? '+' : '−'}${Math.abs(sw.dt).toFixed(2)} s`, X(hi) + 6, 6);
        }
      }
    }

    // ruler: bar numbers, beat ticks, range, A/B
    const r = fit(ruler.current, w, RULER_H);
    if (r) {
      r.fillStyle = '#14161c';
      r.fillRect(0, 0, w, RULER_H);
      r.fillStyle = '#101217';
      r.fillRect(0, 0, w, LOOP_H);
      if (loop) {
        const xa = X(loop.a), xb = X(loop.b);
        r.fillStyle = looping ? 'rgba(255,181,71,0.85)' : 'rgba(138,144,160,0.45)';
        r.beginPath();
        r.roundRect(xa, 2, Math.max(2, xb - xa), LOOP_H - 4, 3);
        r.fill();
        r.fillStyle = looping ? '#111' : '#d6dae4';
        r.fillRect(xa + 2, 4, 2, LOOP_H - 8);
        r.fillRect(xb - 4, 4, 2, LOOP_H - 8);
      }
      if (range) { r.fillStyle = 'rgba(91,140,255,0.35)'; r.fillRect(X(range.a), RULER_H - 6, (range.b - range.a) * pps, 6); }
      r.font = '10px system-ui, sans-serif';
      r.textBaseline = 'top';
      const top = LOOP_H;
      for (const l of lines) {
        const x = Math.round(X(l.t));
        if (l.level === 0) {
          r.fillStyle = '#5b6378';
          r.fillRect(x, top + 10, 1, RULER_H - top - 10);
          r.fillStyle = '#aab2c5';
          r.fillText(String(l.bar), x + 3, top + 3);
        } else {
          r.fillStyle = l.level === 1 ? '#3a4152' : '#2a2f3c';
          r.fillRect(x, l.level === 1 ? top + 16 : top + 20, 1, RULER_H);
        }
      }
      r.fillStyle = '#0b0c10';
      r.fillRect(0, RULER_H - 1, w, 1);
    }

    // overview: every block, the viewport
    const o = fit(over.current, w, 26);
    if (o) {
      const len = Math.max(1, songLength());
      const k = w / len;
      o.fillStyle = '#0f1014';
      o.fillRect(0, 0, w, 26);
      const n = Math.max(1, s.tracks.length), rh = 22 / n;
      s.tracks.forEach((tr, i) => {
        o.fillStyle = alpha(tr.color, tr.mute ? 0.25 : 0.8);
        for (const b of tr.blocks) o.fillRect(b.start * k, 2 + i * rh, Math.max(1, b.dur * k), Math.max(1, rh - 0.5));
      });
      o.strokeStyle = '#cfd6e6';
      o.lineWidth = 1;
      o.strokeRect(scroll * k + 0.5, 0.5, Math.max(4, (w / pps) * k), 25);
    }
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const raf = useRef(0);
  const redraw = () => { cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(() => drawRef.current()); };
  useEffect(redraw, [daw, tempo, lyrics, u, ev, size.current.w, size.current.h]);

  // playhead + follow while playing
  useEffect(() => onTick((pos) => {
    const { pps, scroll } = dw.get();
    const x = (pos - scroll) * pps;
    const w = size.current.w;
    if (head.current) { head.current.style.transform = `translateX(${x}px)`; head.current.style.display = x < -2 || x > w + 2 ? 'none' : ''; }
    if (headR.current) { headR.current.style.transform = `translateX(${x}px)`; headR.current.style.display = x < -2 || x > w + 2 ? 'none' : ''; }
    if (engine.playing && !dragging) {
      if (x > w * 0.92 || x < 0) dw.set({ scroll: Math.max(0, pos - (w * 0.08) / pps) });
      if (pos > songLength() + 0.25) engine.stop();
    }
  }), []);

  // ---- wheel: ctrl/cmd = zoom at the cursor, alt = track height, shift = horizontal ---------------------
  useEffect(() => {
    const el = wrap.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const u = dw.get();
      if (e.ctrlKey || e.metaKey) return zoomAt(wheelZoom(Math.max(-60, Math.min(60, e.deltaY)), 0.012), e.clientX - rect.left);
      if (e.altKey) return dw.set({ trackH: Math.max(32, Math.min(240, Math.round(u.trackH * Math.exp(-e.deltaY * 0.003)))) });
      const dx = e.shiftKey ? e.deltaY : e.deltaX, dy = e.shiftKey ? 0 : e.deltaY;
      scrollBy(dx / u.pps, dy);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ---- hit testing ----------------------------------------------------------------------------------------
  const hitAt = (x: number, y: number): Hit => {
    const s = session(), { pps, scroll, scrollY, trackH } = dw.get();
    const ti = Math.floor((y + scrollY) / trackH);
    const t = scroll + x / pps;
    const track = s.tracks[ti];
    if (!track) return { ti, t };
    const yIn = y + scrollY - ti * trackH;
    for (let i = track.blocks.length - 1; i >= 0; i--) {
      const b = track.blocks[i];
      const x0 = (b.start - scroll) * pps, x1 = (blockEnd(b) - scroll) * pps;
      if (x < x0 - 1 || x > x1 + 1) continue;
      const bw = x1 - x0;
      if (bw > 28 && yIn < 14) {
        const fi = x0 + (b.fadeIn ?? 0) * pps, fo = x1 - (b.fadeOut ?? 0) * pps;
        if (Math.abs(x - fi) <= 6) return { ti, track, block: b, zone: 'fadeIn', t };
        if (Math.abs(x - fo) <= 6) return { ti, track, block: b, zone: 'fadeOut', t };
      }
      const edge = Math.min(7, bw / 3);
      return { ti, track, block: b, zone: x - x0 < edge ? 'left' : x1 - x < edge ? 'right' : 'body', t };
    }
    // just outside a block, where no other one is: its edge
    for (let i = track.blocks.length - 1; i >= 0; i--) {
      const b = track.blocks[i];
      const before = (b.start - scroll) * pps - x, after = x - (blockEnd(b) - scroll) * pps;
      if (before > 0 && before <= 5) return { ti, track, block: b, zone: 'left', t };
      if (after > 0 && after <= 5) return { ti, track, block: b, zone: 'right', t };
    }
    return { ti, track, t };
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onMove = (e: React.MouseEvent) => {
    if (dragging) return;
    const { x, y } = local(e);
    const h = hitAt(x, y);
    const tool = dw.get().tool;
    const c = lanes.current!;
    if (e.altKey && e.shiftKey) { c.style.cursor = 'ns-resize'; return; }
    if (tool === 'split') {
      c.style.cursor = h.block ? 'crosshair' : 'default';
      hover.current = h.block ? { t: snap(h.t, e.altKey), ti: h.ti } : null;
      redraw();
      return;
    }
    if (tool === 'sweep') {
      c.style.cursor = 'col-resize';
      hover.current = { t: Math.max(0, snap(h.t, e.altKey)), ti: h.ti };
      redraw();
      return;
    }
    c.style.cursor = !h.block ? 'text' : h.zone === 'body' ? 'grab' : h.zone === 'fadeIn' || h.zone === 'fadeOut' ? 'nesw-resize' : 'ew-resize';
  };

  // right-click a block: join the selected blocks of a track back into one (the opposite of a split)
  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const { x, y } = local(e);
    const h = hitAt(x, y);
    if (!h.block) return;
    let sel = dw.get().sel;
    if (!sel.includes(h.block.id)) { sel = [h.block.id]; dw.set({ sel, range: null }); }
    if (h.track) dw.set({ track: h.track.id });
    const plan = joinPlan(sel), n = plan.groups.reduce((k, g) => k + g.blocks.length, 0), bake = plan.groups.some((g) => !g.exact);
    const at = snap(h.t, e.altKey);
    openMenu(e.clientX, e.clientY, [
      { head: sel.length > 1 ? `${sel.length} blocks` : 'Block' },
      { label: plan.groups.length > 1 ? `Join ${n} blocks (per track)` : n ? `Join ${n} blocks into one` : 'Join into one block', hint: n ? (bake ? 'keeps the pauses · bakes a new audio file' : 'keeps the pauses') : plan.error, disabled: !n, on: () => void joinSelection(sel) },
      { label: 'Split here', on: () => splitAt([at], new Set([h.block!.id])) },
      { label: isWaveSrc(h.block.src) ? 'Open its wave edit' : 'Edit in the Wave editor', hint: 'double-click', disabled: !h.block.src, on: () => openBlock(h.block!.id) },
      ...(isWaveSrc(h.block.src) ? [{ label: 'Bake the wave edit', hint: 'into a WAV', on: () => void bakeWave(waveIdOf(h.block!.src)) }, { label: 'Discard the wave edit', hint: 'back to the original audio', on: () => discard(waveIdOf(h.block!.src)) }] : []),
      '-',
      { label: sel.length > 1 ? `Delete ${sel.length} blocks` : 'Delete', hint: 'Del', on: deleteSelection },
    ]);
  };

  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const { x, y } = local(e);
    const h = hitAt(x, y);
    const u = dw.get();
    if (e.altKey && e.shiftKey) return dragWaveZoom(e);
    if (h.track && u.track !== h.track.id) dw.set({ track: h.track.id });
    if (u.tool === 'sweep') return dragSweep(e, h);
    if (u.tool === 'split' && h.block) {
      splitAt([snap(h.t, e.altKey)], new Set([h.block.id]));
      return;
    }
    if (h.block) {
      const id = h.block.id;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        dw.set({ sel: u.sel.includes(id) ? u.sel.filter((x) => x !== id) : [...u.sel, id], range: null });
        return;
      }
      if (!u.sel.includes(id) || h.zone !== 'body') dw.set({ sel: [id], range: null });
      else if (u.range) dw.set({ range: null });
      // double-click: the block in the Wave editor (split: S, the split tool, or right-click)
      if (e.detail === 2 && h.zone === 'body') { openBlock(id); return; }
      if (h.zone === 'body') return dragMove(e, h);
      if (h.zone === 'left' || h.zone === 'right') return dragTrim(e, h);
      return dragFade(e, h);
    }
    return dragRange(e, h);
  };

  // Alt+Shift+drag: waveform height on every track (up = taller)
  const dragWaveZoom = (e0: React.MouseEvent) => {
    const z0 = dw.get().waveZoom;
    lanes.current!.style.cursor = 'ns-resize';
    track(e0, (e) => dw.set({ waveZoom: Math.max(0.25, Math.min(32, +(z0 * Math.exp((e0.clientY - e.clientY) / 80)).toFixed(3))) }), () => {});
  };

  // sweep: drag right from a point = insert time there on every track, left = remove the time before it
  // (Shift: only the grabbed track). Live from the session as it was when the drag began.
  const dragSweep = (e0: React.MouseEvent, h: Hit) => {
    const orig = session();
    const at = Math.max(0, snap(h.t, e0.altKey));
    const only = e0.shiftKey ? h.track?.id : undefined;
    const key = `daw-sweep-${Date.now()}`;
    let moved = false;
    dw.set({ sweep: { at, dt: 0 }, sel: [], range: null });
    track(e0, (e) => {
      const { pps } = dw.get();
      if (!moved && Math.abs(e.clientX - e0.clientX) < 3) return;
      moved = true;
      const dt = Math.max(-at, snap(at + (e.clientX - e0.clientX) / pps, e.altKey) - at);
      dw.set({ sweep: { at, dt } });
      sweepFrom(orig, at, dt, key, only);
    }, () => dw.set({ sweep: null }));
  };

  // move the selection (snaps the grabbed block's start; drag across lanes to change track). Holding Shift while
  // dragging locks the timing: the blocks only change track and keep their exact start.
  const dragMove = (e0: React.MouseEvent, h: Hit) => {
    const s0 = session();
    const ids = new Set(dw.get().sel);
    const orig = s0.tracks.flatMap((t, ti) => t.blocks.filter((b) => ids.has(b.id)).map((b) => ({ b, ti })));
    const grab = h.block!;
    const nT = s0.tracks.length;
    const minTi = Math.min(...orig.map((o) => o.ti)), maxTi = Math.max(...orig.map((o) => o.ti));
    const minStart = Math.min(...orig.map((o) => o.b.start));
    const key = `daw-move-${Date.now()}`;
    let moved = false;
    lanes.current!.style.cursor = 'grabbing';
    track(e0, (e) => {
      const { pps, trackH } = dw.get();
      const dxPx = e.clientX - e0.clientX, dyPx = e.clientY - e0.clientY;
      if (!moved && Math.abs(dxPx) < 3 && Math.abs(dyPx) < 3) return;
      moved = true;
      let dt = e.shiftKey ? 0 : snap(grab.start + dxPx / pps, e.altKey) - grab.start;
      dt = Math.max(dt, -minStart);
      const dTi = Math.max(-minTi, Math.min(nT - 1 - maxTi, Math.round(dyPx / trackH)));
      editDaw((d) => {
        for (const t of d.tracks) t.blocks = t.blocks.filter((b) => !ids.has(b.id));
        for (const o of orig) d.tracks[o.ti + dTi].blocks.push({ ...o.b, start: +(o.b.start + dt).toFixed(6) });
        for (const t of d.tracks) t.blocks.sort((a, b) => a.start - b.start);
      }, key);
    }, () => { if (moved) { carveUnder(ids, key); dw.set({ sel: [...ids] }); } });
  };

  const dragTrim = (e0: React.MouseEvent, h: Hit) => {
    const b0 = h.block!, ti = h.ti;
    const srcDur = engine.duration(b0.src) ?? b0.offset + b0.dur;
    const key = `daw-trim-${Date.now()}`;
    let moved = false;
    track(e0, (e) => {
      const { pps } = dw.get();
      const t = snap(b0.start + (h.zone === 'left' ? 0 : b0.dur) + (e.clientX - e0.clientX) / pps, e.altKey);
      moved = true;
      editDaw((d) => {
        const b = d.tracks[ti]?.blocks.find((x) => x.id === b0.id);
        if (!b) return;
        if (h.zone === 'left') {
          const s = Math.max(0, b0.start - b0.offset, Math.min(blockEnd(b0) - MIN_BLOCK, t));
          b.offset = +(b0.offset + (s - b0.start)).toFixed(6);
          b.start = +s.toFixed(6);
          b.dur = +(blockEnd(b0) - s).toFixed(6);
        } else {
          const end = Math.max(b0.start + MIN_BLOCK, Math.min(b0.start + (srcDur - b0.offset), t));
          b.dur = +(end - b0.start).toFixed(6);
        }
        const fi = Math.min(b.fadeIn ?? 0, b.dur), fo = Math.min(b.fadeOut ?? 0, b.dur - fi);
        b.fadeIn = fi || undefined; b.fadeOut = fo || undefined;
      }, key);
    }, () => { if (moved) { carveUnder(new Set([b0.id]), key); dw.set({ sel: [b0.id] }); } });
  };

  const dragFade = (e0: React.MouseEvent, h: Hit) => {
    const b0 = h.block!, ti = h.ti, inF = h.zone === 'fadeIn';
    const key = `daw-fade-${Date.now()}`;
    track(e0, (e) => {
      const { x } = local(e);
      const { pps, scroll } = dw.get();
      const t = scroll + x / pps;
      editDaw((d) => {
        const b = d.tracks[ti]?.blocks.find((x) => x.id === b0.id);
        if (!b) return;
        if (inF) b.fadeIn = +Math.max(0, Math.min(b.dur - (b.fadeOut ?? 0), t - b.start)).toFixed(4) || undefined;
        else b.fadeOut = +Math.max(0, Math.min(b.dur - (b.fadeIn ?? 0), blockEnd(b) - t)).toFixed(4) || undefined;
      }, key);
    }, () => {});
  };

  // empty lane: click = playhead, drag = range across lanes (snapped), selecting what it touches
  const dragRange = (e0: React.MouseEvent, h: Hit) => {
    const s = session();
    const a = snap(h.t, e0.altKey);
    const ti0 = Math.max(0, Math.min(s.tracks.length - 1, h.ti));
    let moved = false;
    track(e0, (e) => {
      const { x, y } = local(e);
      if (!moved && Math.abs(e.clientX - e0.clientX) < 3 && Math.abs(e.clientY - e0.clientY) < 3) return;
      moved = true;
      const hh = hitAt(x, y);
      const b = snap(Math.max(0, hh.t), e.altKey);
      const ti1 = Math.max(0, Math.min(s.tracks.length - 1, hh.ti));
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const tracks = s.tracks.slice(Math.min(ti0, ti1), Math.max(ti0, ti1) + 1).map((t) => t.id);
      const sel = s.tracks.filter((t) => tracks.includes(t.id)).flatMap((t) => t.blocks.filter((bk) => blockEnd(bk) > lo && bk.start < hi).map((bk) => bk.id));
      dw.set({ range: hi - lo > 1e-4 ? { a: lo, b: hi, tracks } : null, sel });
    }, () => {
      if (moved) return;
      dw.set({ sel: [], range: null });
      engine.seek(Math.max(0, a));
    });
  };

  // ruler: the loop strip on top (draw / move / resize the loop, double-click toggles it), the playhead below
  const onRuler = (e0: React.MouseEvent) => {
    e0.preventDefault();
    const ry = e0.clientY - (e0.currentTarget as HTMLElement).getBoundingClientRect().top;
    if (ry < LOOP_H) return dragLoop(e0);
    const at = (e: { clientX: number; altKey: boolean }) => {
      const { x } = local(e as any);
      const { pps, scroll } = dw.get();
      return Math.max(0, snap(scroll + x / pps, e.altKey));
    };
    const wasPlaying = engine.playing;
    if (wasPlaying) engine.stop();
    engine.seek(at(e0));
    track(e0, (e) => engine.seek(at(e)), () => { if (wasPlaying) engine.play(engine.position()); });
  };

  const dragLoop = (e0: React.MouseEvent) => {
    const { pps, scroll, loop } = dw.get();
    const x0 = local(e0).x;
    const t0 = scroll + x0 / pps;
    if (loop && e0.detail === 2 && t0 >= loop.a && t0 <= loop.b) { dw.set({ looping: !dw.get().looping }); return; }
    const xa = loop ? (loop.a - scroll) * pps : 0, xb = loop ? (loop.b - scroll) * pps : 0;
    const mode = !loop ? 'new' : Math.abs(x0 - xa) <= 6 ? 'a' : Math.abs(x0 - xb) <= 6 ? 'b' : x0 > xa && x0 < xb ? 'move' : 'new';
    const l0 = loop ?? { a: 0, b: 0 };
    const anchor = snap(t0, e0.altKey);
    let moved = false;
    track(e0, (e) => {
      if (!moved && Math.abs(e.clientX - e0.clientX) < 3) return;
      moved = true;
      const t = scroll + local(e).x / dw.get().pps;
      let a = l0.a, b = l0.b;
      if (mode === 'new') { const s = snap(t, e.altKey); a = Math.min(anchor, s); b = Math.max(anchor, s); }
      else if (mode === 'a') a = Math.min(snap(t, e.altKey), l0.b - 0.01);
      else if (mode === 'b') b = Math.max(snap(t, e.altKey), l0.a + 0.01);
      else { const d = snap(l0.a + (t - t0), e.altKey) - l0.a; a = Math.max(0, l0.a + d); b = a + (l0.b - l0.a); }
      a = Math.max(0, a);
      if (b - a > 0.01) dw.set({ loop: { a, b }, looping: mode === 'new' ? true : dw.get().looping });
    }, () => {});
  };

  // overview: drag the viewport / click to jump there
  const onOverview = (e0: React.MouseEvent) => {
    e0.preventDefault();
    const w = size.current.w;
    const len = Math.max(1, songLength());
    const k = w / len;
    const { pps, scroll } = dw.get();
    const view = w / pps;
    const x0 = local(e0).x;
    const inside = x0 >= scroll * k && x0 <= (scroll + view) * k;
    const s0 = inside ? scroll : Math.max(0, x0 / k - view / 2);
    if (!inside) dw.set({ scroll: s0 });
    track(e0, (e) => dw.set({ scroll: Math.max(0, Math.min(len - view * 0.5, s0 + (e.clientX - e0.clientX) / k)) }), () => {});
  };

  return (
    <div className="dw-arr">
      <div className="dw-ruler" onMouseDown={onRuler} onMouseMove={(e) => {
        const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect();
        if (e.clientY - r.top >= LOOP_H) { el.style.cursor = 'text'; return; }
        const { loop, pps, scroll } = dw.get();
        const x = e.clientX - r.left, xa = loop ? (loop.a - scroll) * pps : NaN, xb = loop ? (loop.b - scroll) * pps : NaN;
        el.style.cursor = Math.abs(x - xa) <= 6 || Math.abs(x - xb) <= 6 ? 'ew-resize' : x > xa && x < xb ? 'grab' : 'copy';
      }} title="top strip: drag to set the loop (drag it / its ends to adjust, double-click toggles) · below: click / drag the playhead (Alt: no snap)">
        <canvas ref={ruler} />
        <div ref={headR} className="dw-head-r" />
      </div>
      <div className="dw-lanes" ref={wrap} onMouseLeave={() => { hover.current = null; redraw(); }}>
        <canvas ref={lanes} onMouseDown={onDown} onMouseMove={onMove} onContextMenu={onContext} />
        <div ref={head} className="dw-playhead" />
      </div>
      <div className="dw-over" onMouseDown={onOverview} title="the whole song — drag the box to scroll">
        <canvas ref={over} />
      </div>
    </div>
  );
};

let dragging = false;
/** window-level drag with move / end callbacks */
function track(e0: React.MouseEvent, move: (e: MouseEvent) => void, end: () => void) {
  dragging = true;
  document.body.classList.add('dw-dragging');
  const mv = (e: MouseEvent) => move(e);
  const up = () => {
    dragging = false;
    document.body.classList.remove('dw-dragging');
    window.removeEventListener('mousemove', mv);
    window.removeEventListener('mouseup', up);
    end();
  };
  window.addEventListener('mousemove', mv);
  window.addEventListener('mouseup', up);
}

/** scroll the view (seconds, px), clamped to the song and the track list */
export function scrollBy(dt: number, dy: number) {
  const u = dw.get();
  const len = songLength();
  const maxS = Math.max(0, len - (laneWidth / u.pps) * 0.5);
  const maxY = Math.max(0, session().tracks.length * u.trackH - 120);
  dw.set({ scroll: Math.max(0, Math.min(maxS, u.scroll + dt)), scrollY: Math.max(0, Math.min(maxY, u.scrollY + dy)) });
}

/** the words sung inside [a, b] as a strip along the bottom of a block: text where it fits, ticks elsewhere */
function drawWords(g: CanvasRenderingContext2D, l: Lyrics, a: number, b: number, X: (t: number) => number, y: number, w: number) {
  const xa = Math.max(X(a), 0), xb = Math.min(X(b), w);
  if (xb - xa < 4) return;
  g.save();
  g.beginPath(); g.rect(xa, y, xb - xa, 12); g.clip();
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(xa, y, xb - xa, 12);
  g.font = '600 9px system-ui, sans-serif';
  g.textBaseline = 'middle';
  let free = -Infinity; // x where the last label ended
  for (const line of l.lines) {
    for (let i = 0; i < line.words.length; i++) {
      const wd = line.words[i];
      if (wd.e < a || wd.t > b) continue;
      const x = X(wd.t);
      if (x > xb) break;
      const label = wd.w;
      const tw = g.measureText(label).width;
      if (x >= free + 3) {
        g.fillStyle = wd.src === 'manual' ? '#ffd84d' : wd.src === 'interp' ? '#aab2c5' : '#ffffff';
        g.fillText(label, x + 1, y + 6.5);
        free = x + tw;
      } else {
        g.fillStyle = 'rgba(255,255,255,0.5)';
        g.fillRect(Math.round(x), y + (i === 0 ? 1 : 7), 1, i === 0 ? 10 : 4);
      }
    }
  }
  g.restore();
}

function drawBlock(g: CanvasRenderingContext2D, tr: DawTrack, b: DawBlock, xa: number, xb: number, y: number, h: number, selected: boolean, pps: number, w: number, waveZoom: number) {
  const muted = !!b.mute;
  const col = muted ? '#6b7180' : tr.color;
  const bw = Math.max(1, xb - xa);
  const rad = Math.min(4, bw / 2);
  g.save();
  g.beginPath();
  g.roundRect(xa + 0.5, y + 0.5, bw - 1, h, rad);
  g.fillStyle = alpha(col, selected ? 0.3 : 0.17);
  g.fill();
  g.clip();
  const hdr = h >= 40 && bw > 30 ? 13 : 0;
  if (hdr) {
    g.fillStyle = alpha(col, selected ? 0.55 : 0.38);
    g.fillRect(xa, y, bw, hdr);
    g.fillStyle = selected ? '#fff' : '#e8ebf2';
    g.font = '600 10px system-ui, sans-serif';
    g.textBaseline = 'middle';
    const name = isWaveSrc(b.src) ? `✎ ${tr.name}` : tr.name;
    const label = b.gain ? `${name}  ${b.gain > 0 ? '+' : ''}${b.gain.toFixed(1)} dB` : name;
    g.fillText(label, Math.max(xa, 0) + 5, y + hdr / 2 + 0.5);
  }
  // waveform (only the visible part is computed)
  const va = Math.max(xa, -2), vb = Math.min(xb, w + 2);
  if (vb > va) {
    g.fillStyle = alpha(col, muted ? 0.45 : 0.95);
    const mid = y + hdr + (h - hdr) / 2;
    const ok = drawWave(g, b.src, b.offset + (va - xa) / pps, va, vb, pps, mid, (h - hdr) / 2 - 2, Math.pow(10, (b.gain ?? 0) / 20) * waveZoom);
    if (!ok) { g.fillStyle = alpha(col, 0.3); g.fillRect(va, mid - 0.5, vb - va, 1); }
  }
  // fades: darken outside the ramp, draw the ramp line
  const fi = (b.fadeIn ?? 0) * pps, fo = (b.fadeOut ?? 0) * pps;
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.strokeStyle = alpha('#ffffff', 0.85);
  g.lineWidth = 1;
  if (fi > 1) {
    g.beginPath(); g.moveTo(xa, y); g.lineTo(xa + fi, y); g.lineTo(xa, y + h); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(xa, y + h); g.lineTo(xa + fi, y); g.stroke();
  }
  if (fo > 1) {
    g.beginPath(); g.moveTo(xb, y); g.lineTo(xb - fo, y); g.lineTo(xb, y + h); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(xb - fo, y); g.lineTo(xb, y + h); g.stroke();
  }
  g.restore();
  // border + fade handles
  g.beginPath();
  g.roundRect(xa + 0.5, y + 0.5, bw - 1, h, rad);
  g.strokeStyle = selected ? '#ffffff' : alpha(col, 0.75);
  g.lineWidth = selected ? 1.5 : 1;
  g.stroke();
  if (bw > 28 && h >= 30) {
    g.fillStyle = selected ? '#fff' : alpha('#ffffff', 0.55);
    g.fillRect(xa + fi - 3 + (fi ? 0 : 3), y + 1, 6, 6);
    g.fillRect(xb - fo - 3 - (fo ? 0 : 3), y + 1, 6, 6);
  }
}
