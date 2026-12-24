// The waveform inside an audio clip on the timeline: the DAW's peak mipmaps (daw/engine, daw/wave) drawn for the stretch
// of the sound the clip plays (in-point, speed, looping), at the level the clip sets. Only the part in view is drawn.
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { soundLen } from '../core/wave';
import type { Layer, Project } from '../core/types';
import { engine } from './daw/engine';
import { drawWave } from './daw/wave';

export const ClipWave: React.FC<{ l: Layer; project: Project; zoom: number; scroll: number; viewW: number; height: number; color: string }> = ({ l, project, zoom, scroll, viewW, height, color }) => {
  const cv = useRef<HTMLCanvasElement>(null);
  const src = l.sound?.src ?? '';
  // redraw when a sound has been decoded
  const ver = useSyncExternalStore(engine.subscribe, () => engine.version);
  const [, again] = useState(0);
  useEffect(() => { if (src) void engine.load(src).then(() => again((n) => n + 1)); }, [src, project.waves]);
  const a = (l.start - scroll) * zoom, w = (l.end - l.start) * zoom;
  const x0 = Math.max(0, -a), x1 = Math.min(w, viewW - a);
  const cw = Math.max(0, Math.ceil(x1 - x0));
  const rate = typeof l.params.speed === 'number' && l.params.speed > 0 ? l.params.speed : 1;
  const off = typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0;
  const gain = l.sound?.gain ?? 0;
  const len = soundLen(project, l);
  const loops = l.params.loop === true;
  const waveVer = src.startsWith('wave:') ? project.waves?.find((x) => `wave:${x.id}` === src) : null;

  useLayoutEffect(() => {
    const c = cv.current;
    if (!c || cw < 2) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(cw * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cw, height);
    g.fillStyle = color;
    const pps = zoom / rate; // canvas px per second of the sound
    const lin = Math.pow(10, gain / 20);
    // the clip's stretches of the sound: from the in-point to its end, then (looping) again from the in-point
    let base = 0; // clip px where the pass starts
    for (let k = 0; k < 400; k++) {
      const first = k === 0;
      const from = first ? off : 0;
      const span = len > 0 ? Math.max(0, (len - from) / rate) : Infinity;
      if (!(span > 1e-3)) break;
      const xa = base - x0, xb = Math.min(w, base + span * zoom) - x0;
      const lo = Math.max(0, xa), hi = Math.min(cw, xb);
      if (hi > lo) drawWave(g, src, from + (lo - xa) / pps, lo, hi, pps, height / 2, height / 2 - 1, lin);
      base += span * zoom;
      if (!loops || base >= x1) break;
    }
  }, [ver, cw, x0, zoom, rate, off, gain, len, loops, height, color, src, waveVer]);

  if (cw < 2) return null;
  return <canvas ref={cv} className="clipwave" style={{ left: x0, width: cw, height }} />;
};
