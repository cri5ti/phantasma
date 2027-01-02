// The colour a clip has on a timeline (the Edit timeline's tracks, the storyboard's picture tracks when they are too narrow for a
// picture): its own tint, else its kind's, else its generator's category's.
import { getGen } from '../gen/registry';
import type { Layer } from '../core/types';

export const KIND_COLORS: Record<string, string> = { audio: '#2f7d62', video: '#3b6ea8', image: '#3b8a8a', comp: '#6b5bd6', visualizer: '#8a4fd0', shader: '#c0508a', shape: '#7a7a3a', text: '#b07a2a', fill: '#555', particles: '#2f8a6a', file: '#b0603a', skeleton: '#5a8f3c', deform: '#3c8f7a', script: '#c08a3a' };

export function layerColor(l: Layer): string {
  if (l.color) return l.color;
  if (l.kind !== 'gen') return KIND_COLORS[l.kind] ?? KIND_COLORS.fill;
  return KIND_COLORS[getGen(l.gen)?.category ?? 'fill'] ?? KIND_COLORS.fill;
}
