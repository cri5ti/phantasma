// An audio file on a card, drawn like a block of the DAW: a tinted body with a header strip (name, length) and the
// waveform as a filled min/max outline. It works like a video card's preview: moving across it puts a line (and the time
// under it) where the pointer is, a click plays from there (click the header's button to pause / resume).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { imageUrl } from '../../core/plan';
import { peaksOf } from '../daw/background';
import { fmtSecs } from '../store'; // the card's own sound: seconds, whatever the time format

/** the outline of a file: per column the highest and lowest sample (−1…1) */
interface Waveform { duration: number; hi: number[]; lo: number[] }
const waveforms = new Map<string, Promise<Waveform>>();
let decoder: OfflineAudioContext | undefined;
const COLS = 480;

function waveform(url: string): Promise<Waveform> {
  const cached = waveforms.get(url);
  if (cached) return cached;
  const load = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(response.statusText);
    const bytes = await response.arrayBuffer();
    const buffer = await (decoder ??= new OfflineAudioContext(1, 1, 44100)).decodeAudioData(bytes);
    const { levels, duration } = await peaksOf(buffer);
    // Keep only the compact outline. Playback uses the file, and cards don't retain decoded samples.
    const { data } = levels[levels.length - 1];
    const n = data.length / 2;
    const cols = Math.max(1, Math.min(COLS, n));
    const hi = new Array<number>(cols).fill(-1), lo = new Array<number>(cols).fill(1);
    for (let i = 0; i < n; i++) {
      const c = Math.min(cols - 1, Math.floor((i * cols) / n));
      if (data[2 * i] < lo[c]) lo[c] = data[2 * i];
      if (data[2 * i + 1] > hi[c]) hi[c] = data[2 * i + 1];
    }
    for (let c = 0; c < cols; c++) if (lo[c] > hi[c]) lo[c] = hi[c] = 0;
    return { duration, hi, lo };
  })().catch((error) => { waveforms.delete(url); throw error; });
  waveforms.set(url, load);
  return load;
}

/** the closed outline: along the tops, back along the bottoms (a viewBox of `cols` × 100, the centre line at 50) */
function outline({ hi, lo }: Waveform): string {
  const y = (v: number) => (50 - 48 * Math.max(-1, Math.min(1, v))).toFixed(1);
  const top = hi.map((v, i) => `${i ? 'L' : 'M'}${i} ${y(v)}`).join('');
  let bottom = '';
  for (let i = lo.length - 1; i >= 0; i--) bottom += `L${i + 1} ${Math.max(+y(lo[i]), 50.5).toFixed(1)}`;
  return `${top}${bottom}Z`;
}

/** only one plays at a time */
let playing: HTMLAudioElement | undefined;

export const CardAudio: React.FC<{ src: string; label?: string }> = ({ src, label }) => {
  const url = imageUrl(src);
  const ref = useRef<HTMLSpanElement>(null);
  const el = useRef<HTMLAudioElement>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const [wave, setWave] = useState<{ url: string; value: Waveform; path: string }>();
  const [metadata, setMetadata] = useState<{ url: string; seconds: number }>();
  const [frac, setFrac] = useState<number | null>(null);
  const [pos, setPos] = useState(0);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void waveform(url).then((value) => { if (active) setWave({ url, value, path: outline(value) }); }, () => {});
    });
    if (ref.current) observer.observe(ref.current);
    return () => { active = false; observer.disconnect(); };
  }, [url]);
  useEffect(() => () => { if (playing === el.current) playing = undefined; }, []);
  const shape = wave?.url === url ? wave : undefined;
  const seconds = metadata?.url === url ? metadata.seconds : shape?.value.duration;
  const name = label || src.split('/').pop() || 'Card audio';
  const fracOf = (e: { clientX: number }, box: HTMLElement) => { const r = box.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))); };
  const play = (from?: number) => {
    const a = el.current;
    if (!a) return;
    if (playing && playing !== a) playing.pause();
    playing = a;
    if (from !== undefined && Number.isFinite(a.duration)) a.currentTime = from * a.duration;
    void a.play().catch(() => {});
  };
  const toggle = () => { const a = el.current; if (!a) return; if (a.paused) play(); else a.pause(); };
  const dur = seconds ?? 0;
  return (
    <span className="bc-audio" ref={ref}>
      <span className="bc-audio-info">
        <button className="bc-audio-play" title={on ? 'pause' : 'play'} aria-label={on ? `Pause ${name}` : `Play ${name}`}
          onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); toggle(); }}>{on ? <L.Pause /> : <L.Play />}</button>
        <span className="bc-audio-name" title={name}>{name}</span>
        {seconds !== undefined ? <time dateTime={`PT${seconds}S`} title="Audio duration">{fmtSecs(seconds)}</time> : null}
      </span>
      <span className="bc-audio-wave" title="move across to see the time · click to play from there"
        onMouseMove={(e) => setFrac(fracOf(e, e.currentTarget))} onMouseLeave={() => setFrac(null)}
        onMouseDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; }}
        onClick={(e) => {
          const d = down.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) return; // the end of a card drag
          e.stopPropagation();
          play(fracOf(e, e.currentTarget));
        }}
        onDoubleClick={(e) => e.stopPropagation()}>
        <svg viewBox={`0 0 ${shape?.value.hi.length ?? 100} 100`} preserveAspectRatio="none" aria-hidden="true">
          {shape ? <path d={shape.path} /> : <path className="flat" d="M0 50h100" />}
        </svg>
        {on || pos > 0 ? <i className="bc-audio-pos" style={{ left: `${pos * 100}%` }} /> : null}
        <i className="bc-audio-line" style={{ left: `${(frac ?? 0) * 100}%`, opacity: frac == null ? 0 : 1 }} />
        {frac != null && dur ? <b className="bc-audio-at" style={{ left: `${frac * 100}%` }}>{fmtSecs(frac * dur)}</b> : null}
      </span>
      <audio key={url} ref={el} preload="metadata" src={url} aria-label={name}
        onLoadedMetadata={(e) => { const s = e.currentTarget.duration; if (Number.isFinite(s)) setMetadata({ url, seconds: s }); }}
        onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => { setOn(false); setPos(0); }}
        onTimeUpdate={(e) => { const a = e.currentTarget; setPos(a.duration ? a.currentTime / a.duration : 0); }} />
    </span>
  );
};
