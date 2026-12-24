import type { AudioData } from '../core/audio';
import type { ParamDef, Values } from '../core/params';
import type { BeatInfo, Tempo } from '../core/tempo';
import type { BlendMode, Lyrics } from '../core/types';

export interface FrameCtx {
  /** song time (s) */
  t: number;
  /** time since the layer started (s) */
  layerT: number;
  fps: number;
  /** logical stage size — draw in these units, the context is pre-scaled */
  W: number;
  H: number;
  audio: AudioData | null;
  tempo: Tempo;
  beat: BeatInfo;
  /** stable per-layer seed */
  seed: number;
  /** word-timed lyrics of the project (lyrics generator) */
  lyrics?: Lyrics;
  /**
   * Draw another (generator) layer of the project — its content and its own 2D transform, in stage units — into ctx.
   * Used by precomposed sources (mesh deform of a layer). Returns false when it can't (missing, media layer, cycle).
   */
  drawLayer?: (id: string, ctx: CanvasRenderingContext2D) => boolean;
}

export type GenCategory = 'visualizer' | 'shader' | 'shape' | 'text' | 'fill' | 'particles' | 'file' | 'skeleton' | 'deform' | 'script';

export interface GenDef {
  id: string;
  name: string;
  category: GenCategory;
  /** managed by a stage (the script's storyboard): left out of the Add menus */
  hidden?: boolean;
  /** the blend mode of a new clip (else the category's usual one) */
  blend?: BlendMode;
  params: ParamDef[];
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx): void;
  /** named parameter sets (Inspector preset menu, Add menu entries) */
  presets?: Record<string, Partial<Values>>;
  /** a picture for the timeline clip (project path or media id), from the clip's raw params; undefined = none (yet) */
  thumb?(p: Record<string, unknown>): string | undefined;
}

export function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
