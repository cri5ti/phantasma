// What a transition type is called and which settings it has: the built-ins, or a shader file's.
import { isShaderTrans, SHADER_EASING, TRANSITIONS, type TransDef } from '../core/transitions';
import type { TransitionType } from '../core/types';
import { shaderFile, shaderInfo, shaderLast } from '../gen/userShaders';

/** undefined = unknown here */
export function transDef(type: string): TransDef | undefined {
  if (!isShaderTrans(type)) return Object.prototype.hasOwnProperty.call(TRANSITIONS, type) ? TRANSITIONS[type as keyof typeof TRANSITIONS] : undefined;
  const s = shaderInfo(type) ?? shaderLast(type);
  return {
    type: type as TransitionType,
    name: s?.name ?? shaderFile(type).split('/').pop()!,
    hint: s?.desc ?? 'a shader transition',
    // a cut's settings are fixed for its length: the progress is what moves
    params: [SHADER_EASING, ...(s?.params ?? []).filter((d) => d.key !== SHADER_EASING.key).map((d) => ({ ...d, static: true }))],
  };
}

export const transName = (type: string) => transDef(type)?.name ?? type;
