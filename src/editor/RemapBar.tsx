// The speed bar along the bottom of a time-remapped clip: one stretch per pair of Time keys, labelled with its average
// speed (100% · 25% · hold · (75%) = backwards), its colour following the speed moment by moment, so the easings show.
// Rows too low for it keep a thin strip of the colours.
import React from 'react';
import { remapAt, remapSegments, segSpeed, type RemapSeg } from '../core/remap';
import type { Layer } from '../core/types';

/** clip height (px) from which the bar has room for its labels under the clip's name */
export const REMAP_BAR_ROOM = 34;

/** speed → colour: backwards pink ← violet · hold slate · slow blue → normal green → fast red */
const RAMP: [number, [number, number, number]][] = [
  [-4, [217, 70, 122]], [-1, [160, 72, 196]], [-0.25, [102, 82, 190]], [0, [74, 79, 94]],
  [0.25, [45, 98, 200]], [0.5, [30, 136, 172]], [1, [44, 142, 94]], [2, [190, 128, 28]], [4, [208, 66, 46]],
];
export function speedColor(s: number): string {
  let i = 1;
  while (i < RAMP.length - 1 && RAMP[i][0] < s) i++;
  const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i];
  const x = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * x)).join(',')})`;
}

export function speedLabel(s: number): string {
  const p = Math.abs(s) * 100;
  if (p < 0.5) return 'hold';
  const t = `${p < 10 ? +p.toFixed(1) : Math.round(p)}%`;
  return s < 0 ? `(${t})` : t;
}

const sec = (v: unknown) => `${(Number(v) || 0).toFixed(2)}s`;
function describe(s: RemapSeg, label: string): string {
  if (!s.k0 || !s.k1) return `${label} — before the first / after the last Time key`;
  const e = s.k0.e ?? 'linear';
  return `${label}${s.speed < -0.005 ? ' backwards' : ''}${label === 'hold' ? '' : ' on average'} · source ${sec(s.k0.v)} → ${sec(s.k1.v)} in ${(s.k1.t - s.k0.t).toFixed(2)}s · ease ${e}`;
}

export const RemapBar: React.FC<{
  l: Layer;
  zoom: number;
  /** the clip's left edge and the lanes' width (px): only what's in view is drawn */
  x: number;
  view: number;
  /** clip height (px) */
  room: number;
  /** length of the footage / composition, and whether the clip loops it */
  len: number | null;
  loops: boolean;
}> = ({ l, zoom, x, view, room, len, loops }) => {
  const full = room >= REMAP_BAR_ROOM;
  const lo = Math.max(0, -x), hi = Math.min((l.end - l.start) * zoom, view - x);
  /** what the picture does: standing still once the curve has run off an end of the source */
  const moving = (s: RemapSeg, t: number) => {
    const v = segSpeed(s, t), at = remapAt(l, t);
    return (v < 0 && at < -1e-3) || (v > 0 && !loops && !!len && at > len + 1e-3) ? 0 : v;
  };
  return (
    <div className={`remapbar ${full ? '' : 'thin'}`}>
      {remapSegments(l).map((s) => {
        const s0 = (s.from - l.start) * zoom, a = Math.max(s0, lo), b = Math.min((s.to - l.start) * zoom, hi);
        if (b - a <= 0.25) return null;
        const at = (px: number) => l.start + px / zoom;
        const eased = !!s.k0 && !!s.k1 && (s.k0.e ?? 'linear') !== 'linear';
        const n = eased ? Math.max(2, Math.min(48, Math.ceil((b - a) / 5))) : 4;
        const stops = Array.from({ length: n }, (_, i) => `${speedColor(moving(s, at(a + ((b - a) * (i + 0.5)) / n)))} ${(((i + 0.5) / n) * 100).toFixed(1)}%`);
        const label = speedLabel(s.speed);
        return (
          <span key={`${s.k0?.t ?? 'in'}:${s.k1?.t ?? 'out'}`} className={`remap-seg ${a === s0 && s0 > 0.5 ? 'cut' : ''}`}
            style={{ left: a, width: b - a, background: `linear-gradient(to right, ${stops.join(', ')})` }} title={describe(s, label)}>
            {full && b - a >= label.length * 6 + 4 ? label : null}
          </span>
        );
      })}
    </div>
  );
};
