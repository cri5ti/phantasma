// The transport's master volume: a speaker (click mutes), a slider (double-click: back to full) and a level meter
// (peak, left over right, with a hold tick; a right-click on the speaker or the meter button hides it).
import * as L from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import type { Player } from '../render/player';
import { dbText, heardVolume, setMaster, useMaster } from './master';
import { useStore } from './store';

const FLOOR = -60; // dB at the empty end of the meter
const toPos = (peak: number) => (peak <= 0 ? 0 : Math.min(1, Math.max(0, (20 * Math.log10(peak) - FLOOR) / -FLOOR)));

/** two thin bars, drawn only while something moves */
const Meter: React.FC = () => {
  const cv = useRef<HTMLCanvasElement>(null);
  const playing = useStore((s) => s.playing);
  useEffect(() => {
    const c = cv.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const W = c.width, H = c.height, bar = Math.floor(H / 2) - 1;
    const shown = [0, 0], hold = [0, 0], held = [0, 0];
    let raf = 0;
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#2fbf71'); grad.addColorStop(0.7, '#2fbf71'); grad.addColorStop(0.86, '#e8c23a'); grad.addColorStop(1, '#ff4d4d');
    const tick = () => {
      const p = (window as unknown as { __player?: Player }).__player;
      const lv = playing && p ? p.song.levels() : [0, 0];
      const now = performance.now();
      let live = playing;
      g.clearRect(0, 0, W, H);
      for (let ch = 0; ch < 2; ch++) {
        const v = toPos(lv[ch]);
        shown[ch] = v > shown[ch] ? v : Math.max(v, shown[ch] - 0.02); // quick attack, slow fall
        if (v >= hold[ch]) { hold[ch] = v; held[ch] = now; } else if (now - held[ch] > 900) hold[ch] = Math.max(v, hold[ch] - 0.015);
        if (shown[ch] > 0.002 || hold[ch] > 0.002) live = true;
        const y = ch * (bar + 2);
        g.fillStyle = '#ffffff12'; g.fillRect(0, y, W, bar);
        g.fillStyle = grad; g.fillRect(0, y, W * shown[ch], bar);
        if (hold[ch] > 0.01) { g.fillStyle = hold[ch] > 0.97 ? '#ff4d4d' : '#ffffffcc'; g.fillRect(Math.min(W - 1, W * hold[ch]), y, 1, bar); }
      }
      raf = live ? requestAnimationFrame(tick) : 0;
    };
    raf = requestAnimationFrame(tick);
    return () => { if (raf) cancelAnimationFrame(raf); };
  }, [playing]);
  return <canvas ref={cv} className="mv-meter" width={96} height={13} title={`output level, peak: left over right (−60 … 0 dB; red = clipping)`} />;
};

export const MasterVolume: React.FC = () => {
  const m = useMaster();
  const gain = heardVolume(m);
  const Icon = m.muted || m.vol === 0 ? L.VolumeX : m.vol < 0.5 ? L.Volume1 : L.Volume2;
  return (
    <div className={`mastervol ${m.muted ? 'muted' : ''}`}>
      <button className="ico" onClick={() => setMaster({ muted: !m.muted })}
        title={`${m.muted ? 'muted — click to hear it again' : 'click to mute'} · the preview's master volume, ${dbText(gain)} (not in the render)`}><Icon /></button>
      <input type="range" min={0} max={1} step={0.01} value={m.vol} onChange={(e) => setMaster({ vol: +e.target.value, muted: false })}
        onDoubleClick={() => setMaster({ vol: 1, muted: false })} title={`master volume ${dbText(gain)} · double-click: full`} />
      {m.meter ? <Meter /> : null}
      <button className={`ico ${m.meter ? 'on' : ''}`} onClick={() => setMaster({ meter: !m.meter })} title={m.meter ? 'hide the level meter' : 'show the level meter'}><L.Activity /></button>
    </div>
  );
};
