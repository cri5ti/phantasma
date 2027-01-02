// Effects as project data: reading them safely and walking every keyframeable param map of a clip. What each effect
// does lives in comp/effects.
import { shiftKeys } from './params';
import { shiftSoundFx, soundFxMaps, soundFxOf } from './soundFx';
import type { Effect, Layer, ParamMap } from './types';

const isEffect = (e: unknown): e is Effect => {
  const x = e as Effect | null;
  return !!x && typeof x.id === 'string' && typeof x.type === 'string' && !!x.params && typeof x.params === 'object';
};

/** a composition clip that draws its clips to one picture, which its effects then run on (the Precompose tickbox) */
export const isPrecomposed = (l: Pick<Layer, 'kind' | 'params'>) => l.kind === 'comp' && l.params?.precompose === true;

const NONE: Effect[] = [];
/** the clip's effects; junk in a project file is skipped */
export function effectsOf(l: { effects?: unknown }): Effect[] {
  const list = l.effects;
  if (!Array.isArray(list)) return NONE;
  return list.every(isEffect) ? list : list.filter(isEffect);
}

/** the properties panel's row id prefix of each effect: "fx.<type>", "fx.<type>#2" for a second one of that type */
export function effectRowIds(list: Effect[]): string[] {
  const nth = new Map<string, number>();
  return list.map((e) => {
    const n = (nth.get(e.type) ?? 0) + 1;
    nth.set(e.type, n);
    return `fx.${e.type.replace(/\./g, '_')}${n > 1 ? `#${n}` : ''}`;
  });
}

/** every param map of a clip that can hold keyframes: its own, its masks', its effects', its sound's effects' */
export const paramMaps = (l: Pick<Layer, 'params' | 'masks' | 'effects' | 'sound'>): ParamMap[] =>
  [l.params, ...l.masks.map((m) => m.params), ...effectsOf(l).map((e) => e.params), ...soundFxMaps(soundFxOf(l))];

/** shift a clip's keyframes (and its masks' and effects') by dt, in place on the clip (or a draft of it) */
export function shiftLayerKeys(l: { params: ParamMap; masks: { params: ParamMap }[]; effects?: { params: ParamMap }[]; sound?: Layer['sound']; tpl?: Layer['tpl'] }, dt: number) {
  if (!dt) return;
  if (l.tpl) l.tpl = { ...l.tpl, at: l.tpl.at + dt };
  l.params = shiftKeys(l.params, dt);
  for (const m of l.masks) m.params = shiftKeys(m.params, dt);
  if (Array.isArray(l.effects)) for (const e of l.effects) if (e?.params) e.params = shiftKeys(e.params, dt);
  shiftSoundFx(soundFxOf(l), dt);
}
