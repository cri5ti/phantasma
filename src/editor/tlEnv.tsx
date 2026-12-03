// Timeline "overview" strips shared by the editor timeline and the Plan timeline: the song's waveform (rms + bass) and the
// DAW overview (a thin line per track, a mark wherever a block of that instrument plays). The drawing functions take the
// time↔x mapping, so any timeline can use them; <EnvStrips> is a ready canvas for DOM-based timelines.
import React, { useEffect, useRef } from 'react';
import type { AudioData } from '../core/audio';
import type { DawTrack } from '../core/types';

export const WAVE_H = 36;
/** height of the DAW overview for n tracks */
export const stemsHeight = (n: number) => (n > 0 ? Math.min(60, 6 + n * 4) : 0);

const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';

export interface WaveOpts {
  y: number; h: number; width: number;
  /** x (px) → seconds */ T: (x: number) => number;
  audio: AudioData | null | undefined;
  /** seconds covered by the audio / mix */ duration: number;
  /** shown when there is no audio but one is coming (the DAW mix not bounced yet) */ pendingMsg?: string;
}
export function drawWave(ctx: CanvasRenderingContext2D, o: WaveOpts) {
  const { y, h, width, T, audio } = o;
  if (!h) return;
  ctx.fillStyle = cssVar('--bg-1');
  ctx.fillRect(0, y, width, h);
  if (audio) {
    const mid = y + h / 2;
    for (const [name, color, scale] of [['rms', cssVar('--wave'), 1], ['bass', cssVar('--wave-bass'), 0.6]] as const) {
      ctx.fillStyle = color;
      for (let x = 0; x < width; x++) {
        const ta = T(x), tb = T(x + 1);
        if (ta < 0 || ta > o.duration) continue;
        let v = 0;
        for (let f = Math.floor(ta * audio.rate); f <= Math.ceil(tb * audio.rate); f++) v = Math.max(v, audio.scalarAtFrame(name, f));
        const hh = v * (h / 2 - 2) * scale;
        ctx.fillRect(x, mid - hh, 1, hh * 2);
      }
    }
  } else if (o.pendingMsg) {
    ctx.fillStyle = cssVar('--fg-dim');
    ctx.font = '11px system-ui';
    ctx.fillText(o.pendingMsg, 6, y + h / 2 + 4);
  }
}

export interface StemsOpts { y: number; h: number; width: number; /** seconds → x (px) */ X: (t: number) => number; tracks: DawTrack[] }
export function drawStems(ctx: CanvasRenderingContext2D, o: StemsOpts) {
  const { y, h, width, X, tracks } = o;
  if (!h) return;
  ctx.fillStyle = cssVar('--bg-0');
  ctx.fillRect(0, y, width, h);
  const rh = (h - 4) / Math.max(1, tracks.length);
  tracks.forEach((tr, i) => {
    ctx.globalAlpha = tr.mute ? 0.25 : 0.85;
    ctx.fillStyle = tr.color;
    for (const b of tr.blocks) {
      const xa = X(b.start), xb = X(b.start + b.dur);
      if (xb < 0 || xa > width || b.mute) continue;
      ctx.fillRect(xa, y + 2 + i * rh, Math.max(1, xb - xa), Math.max(1, rh - 1));
    }
  });
  ctx.globalAlpha = 1;
}

/** the strips as a canvas of the visible width: `scroll` = seconds-independent pixel offset, `pxs` = pixels per second */
export const EnvStrips: React.FC<{
  width: number; scroll: number; pxs: number; audio: AudioData | null | undefined; audioDuration: number;
  tracks: DawTrack[]; wave: boolean; stems: boolean; style?: React.CSSProperties; className?: string;
}> = ({ width, scroll, pxs, audio, audioDuration, tracks, wave, stems, style, className }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const waveH = wave ? WAVE_H : 0, stemsH = stems ? stemsHeight(tracks.length) : 0;
  const H = waveH + stemsH;
  useEffect(() => {
    const c = ref.current;
    if (!c || !width || !H) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr); c.height = Math.round(H * dpr);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (waveH) drawWave(ctx, { y: 0, h: waveH, width, T: (x) => (x + scroll) / pxs, audio, duration: audioDuration });
    if (stemsH) drawStems(ctx, { y: waveH, h: stemsH, width, X: (t) => t * pxs - scroll, tracks });
  }, [width, scroll, pxs, audio, audioDuration, tracks, waveH, stemsH, H]);
  if (!H) return null;
  return <canvas ref={ref} className={className} style={{ width, height: H, display: 'block', ...style }} />;
};
