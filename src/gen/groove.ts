// Beat bounce shared by character layers (skeleton, mesh deform): the body stretches up along a diagonal and lands
// with a squash on the beat, alternating left / right, anchored at the feet. Pure function of time (scrub-exact).
import type { ParamDef, Values } from '../core/params';
import type { FrameCtx } from './types';

export const GROOVE_PARAMS: ParamDef[] = [
  { key: 'groove', label: 'Groove', type: 'number', default: 0, min: 0, max: 3, step: 0.01, group: 'Groove', hint: 'master amount of the beat bounce (0 = off) — keyframe it to start / stop' },
  { key: 'groovePhase', label: 'Phase (beats)', type: 'number', default: 0, min: -2, max: 2, step: 0.01, group: 'Groove', hint: 'shift the bounce against the beat until it sits on the music (+ = later). 0.5 swaps landing and peak' },
  { key: 'grooveBeats', label: 'Every (beats)', type: 'number', default: 1, min: 0.25, max: 8, step: 0.25, group: 'Groove', hint: 'one bounce per N beats; the direction alternates every bounce' },
  { key: 'grooveAngle', label: 'Angle°', type: 'number', default: 35, min: 0, max: 80, step: 0.5, group: 'Groove', hint: 'tilt of the bounce from vertical: 0 = straight up, higher = more sideways (left on one bounce, right on the next)' },
  { key: 'grooveStretch', label: 'Bounce', type: 'number', default: 0.07, min: 0, max: 0.4, step: 0.001, group: 'Groove', hint: 'how far the top of the body travels along the diagonal, as a fraction of the height' },
  { key: 'grooveSquash', label: 'Land squash', type: 'number', default: 0.04, min: 0, max: 0.3, step: 0.001, group: 'Groove', hint: 'squash as each bounce lands on the beat' },
  { key: 'grooveSnap', label: 'Snap', type: 'number', default: 0.4, min: 0, max: 1, step: 0.01, group: 'Groove', hint: '0 = round, floaty arcs, 1 = quick pops with a longer rest' },
  { key: 'grooveHop', label: 'Hop (px)', type: 'number', default: 0, min: 0, max: 200, step: 0.5, group: 'Groove', hint: 'also lift the whole body along the diagonal (stage px)' },
  { key: 'grooveAudio', label: 'Follow loudness', type: 'number', default: 0, min: 0, max: 1, step: 0.01, group: 'Groove', hint: '0 = constant, 1 = scaled by the music loudness (rms)' },
];

/**
 * The beat bounce, as a matrix around the anchor (local units, anchor = feet at 0,0, y up is negative; k = local unit → stage px): each bounce
 * the body stretches up along a diagonal and comes back down to land (squash) on the beat; the diagonal alternates
 * left / right every bounce. The sideways part is zero on the beat, so the alternation is seamless. Pure function of time.
 */
export function grooveMatrix(p: Values, f: FrameCtx, k: number): DOMMatrix {
  const b = (f.beat.beat - (p.groovePhase ?? 0)) / Math.max(0.05, p.grooveBeats ?? 1);
  const n = Math.floor(b);
  const ph = b - n;
  const side = n % 2 === 0 ? -1 : 1; // first bounce to the left, next to the right
  const arc = Math.pow(Math.sin(Math.PI * ph), 1 + 3 * (p.grooveSnap ?? 0)); // 0 on the beat, 1 mid-beat
  const near = Math.min(ph, 1 - ph); // distance to the landing (beat)
  const land = Math.exp(-((near / 0.1) ** 2));
  let amp = p.groove;
  if (p.grooveAudio > 0 && f.audio) {
    const loud = Math.min(1.5, f.audio.scalar('rms', f.t, 0.25) * 2);
    amp *= 1 - p.grooveAudio + p.grooveAudio * loud;
  }
  const a = ((p.grooveAngle ?? 35) * Math.PI) / 180;
  const up = (p.grooveStretch ?? 0) * amp * arc;
  const shear = side * Math.sin(a) * up; // sideways travel of the top, per unit of height
  const sy = 1 + Math.cos(a) * up - (p.grooveSquash ?? 0) * amp * land;
  const sx = 1 - 0.6 * (sy - 1); // keep the volume
  const hop = ((p.grooveHop ?? 0) * amp * arc) / k;
  return new DOMMatrix()
    .translate(side * Math.sin(a) * hop, -Math.cos(a) * hop)
    .multiply(new DOMMatrix([1, 0, -shear, 1, 0, 0])) // x' = x − shear·y (y < 0 above the feet)
    .scale(sx, sy);
}

