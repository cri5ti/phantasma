// How much of a clip shows at a moment, from its fades and its Opacity (what the clip itself decides — not what is
// over or under it). Shared by the analyzers that ask whether something is on screen.
import { COMMON_PARAMS } from '../../comp/common';
import { evalParam } from '../params';
import type { Layer } from '../types';
import { num, type AnalyzerCtx } from './types';

const OPACITY = COMMON_PARAMS.find((d) => d.key === 'opacity')!;

/** the clip's fade-in / fade-out at t (0..1) */
export function fadeOf(l: Layer, t: number): number {
  let a = 1;
  if (l.fadeIn > 0) a *= Math.min(1, Math.max(0, (t - l.start) / l.fadeIn));
  if (l.fadeOut > 0) a *= Math.min(1, Math.max(0, (l.end - t) / l.fadeOut));
  return a;
}

/** fades × Opacity (keys and modulation included) at t */
export function alphaAt({ audio, tempo }: Pick<AnalyzerCtx, 'audio' | 'tempo'>, l: Layer, t: number): number {
  const f = fadeOf(l, t);
  if (f <= 0) return 0;
  return f * num(evalParam(l.params.opacity, OPACITY, { t, audio, tempo, layerStart: l.start, layerEnd: l.end }), 1);
}
