import { effectsOf, isPrecomposed } from '../../core/effects';
import { evalParams, type EvalCtx, type ParamDef } from '../../core/params';
import type { Layer } from '../../core/types';

export const CADENCE_PARAMS: ParamDef[] = [
  { key: 'fps', label: 'Target FPS', type: 'number', default: 24, min: 1, max: 120, step: 0.01, group: 'Effect', static: true, hint: 'new pictures per second; the project still renders at its normal frame rate' },
  { key: 'shutter', label: 'Shutter angle', type: 'number', default: 180, min: 0, max: 360, step: 1, group: 'Effect', hint: 'how much of each held frame is exposed: 0 = sharp, 180 = half the interval, 360 = the whole interval' },
  { key: 'shift', label: 'Shutter shift', type: 'number', default: 0, min: -180, max: 180, step: 1, group: 'Effect', hint: 'negative samples more of the motion leading up to the held frame; positive samples more of what follows' },
  { key: 'curve', label: 'Shutter curve', type: 'select', default: 'cosine', options: ['uniform', 'triangle', 'cosine'], group: 'Effect', static: true, hint: 'uniform keeps the whole exposure equally bright; triangle and cosine favour the middle to soften the trails' },
  { key: 'samples', label: 'Shutter samples', type: 'number', default: 5, min: 1, max: 8, step: 1, group: 'Effect', static: true, hint: 'pictures averaged across the shutter. More samples smooth fast motion at the cost of render time' },
  { key: 'blend', label: 'Frame blend (%)', type: 'number', default: 0, min: 0, max: 100, step: 1, group: 'Effect', hint: 'part of the hold spent easing into the next frame; 0 keeps hard cuts between held frames' },
];

export const acceptsCadence = (layer: Pick<Layer, 'kind' | 'params'>) => layer.kind === 'video' || isPrecomposed(layer);
export const cadenceEffect = (layer: Layer) => acceptsCadence(layer)
  ? effectsOf(layer).find((e) => e.enabled && e.type === 'cadence') : undefined;
export const CADENCE_BUDGET = 24;

export interface Exposure { t: number; weight: number }

/** Sample times in the parent's clock. Footage and precomps map each time through their usual source clock. */
export function cadenceSamples(layer: Layer, ec: EvalCtx, fps: number, budget = CADENCE_BUDGET): Exposure[] {
  const fx = cadenceEffect(layer);
  const { t } = ec;
  if (!fx || t < layer.start || t >= layer.end) return [{ t, weight: 1 }];
  const v = evalParams(fx.params, CADENCE_PARAMS, ec);
  const rate = Math.min(fps, 120, Math.max(1, v.fps || 24));
  const shutter = Math.max(0, Math.min(360, v.shutter || 0)) / 360;
  const shift = Math.max(-180, Math.min(180, v.shift || 0)) / 360;
  if (rate === fps && !shutter && !shift) return [{ t, weight: 1 }];
  const phase = (t - layer.start) * rate;
  const i = Math.floor(phase + 1e-7);
  const feather = Math.max(0, Math.min(100, v.blend || 0)) / 100;
  const cross = feather > 0 && rate < fps && budget >= 2 ? Math.min(1, Math.max(0, (phase - i - 1 + feather) / feather)) : 0;
  const blend = cross * cross * (3 - 2 * cross);
  const lobes = blend > 1e-7 ? [1 - blend, blend] : [1];
  const count = shutter > 0 ? Math.max(1, Math.min(8, Math.round(v.samples || 1), Math.floor(budget / lobes.length))) : 1;
  const times = new Map<number, number>();
  let total = 0;
  for (const [j, fraction] of lobes.entries()) {
    if (fraction <= 1e-7) continue;
    for (let k = 0; k < count; k++) {
      const x = (k + 0.5) / count - 0.5;
      const curve = v.curve === 'triangle' ? 1 - 2 * Math.abs(x) : v.curve === 'cosine' ? Math.cos(x * Math.PI) ** 2 : 1;
      const sample = layer.start + (i + j + shift + x * shutter) / rate;
      const time = Math.max(layer.start, Math.min(layer.end - 1e-5, sample));
      const weight = fraction * curve;
      times.set(time, (times.get(time) ?? 0) + weight);
      total += weight;
    }
  }
  return [...times].map(([time, weight]) => ({ t: time, weight: weight / total }));
}
