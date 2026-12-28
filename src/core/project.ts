// Project factories and helpers shared by the editor and the render scripts.
import { COMMON_PARAMS, COMP_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS } from '../comp/common';
import { getGen } from '../gen/registry';
import type { AnalysisMeta } from './audio';
import { defaults } from './params';
import { PROJECT_VERSION, type Comp, type Layer, type Mask, type MaskPoint, type MaskShape, type MediaItem, type Project, type TempoSection } from './types';

export const uid = (p = 'l') => `${p}${Math.random().toString(36).slice(2, 8)}`;

const SECTION_COLORS = ['#5b8cff', '#ff6b9a', '#ffc14d', '#3ddc97', '#b48cff', '#4dd4ff', '#ff8a4d', '#9be15d'];

/** a project's picture when it is made (the editor passes Settings → General → New projects) */
export interface NewPicture { width: number; height: number; fps: number; background: string }

export function emptyProject(name: string, audio: string, duration: number, pic: NewPicture): Project {
  return {
    version: PROJECT_VERSION,
    name,
    audio,
    width: pic.width,
    height: pic.height,
    fps: pic.fps,
    duration,
    background: pic.background,
    tempo: [],
    markers: [],
    tracks: [{ id: uid('t'), name: 'V1' }],
    layers: [],
  };
}

export function tempoFromAnalysis(a: AnalysisMeta): TempoSection[] {
  return a.sections.map((s, i) => {
    const spb = 60 / s.bpm;
    const bpb = s.beatsPerBar && s.beatsPerBar > 0 ? Math.round(s.beatsPerBar) : 4;
    // anchor the grid on a detected downbeat inside the section when available
    const db = a.downbeats.find((t) => t >= s.start - 0.05 && t < s.end) ?? s.beatOffset;
    const off = db - Math.floor((db - s.start) / (spb * bpb)) * spb * bpb;
    return {
      start: s.start,
      end: s.end,
      bpm: s.bpm,
      beatOffset: +off.toFixed(4),
      beatsPerBar: bpb,
      label: `S${i + 1}`,
      color: SECTION_COLORS[i % SECTION_COLORS.length],
    };
  });
}

export function newGenLayer(gen: string, start: number, end: number, name?: string): Layer {
  const g = getGen(gen)!;
  return {
    id: uid(),
    name: name ?? g.name,
    kind: 'gen',
    gen,
    enabled: true,
    start,
    end,
    fadeIn: 0,
    fadeOut: 0,
    blend: g.blend ?? (g.category === 'visualizer' || g.category === 'shader' ? 'screen' : 'normal'),
    params: { ...defaults(COMMON_PARAMS), ...defaults(g.params) },
    masks: [],
  };
}

export function newMediaLayer(item: MediaItem, start: number, end: number): Layer {
  return {
    id: uid(),
    name: item.id,
    kind: item.kind,
    media: item.id,
    enabled: true,
    start,
    end,
    fadeIn: 0,
    fadeOut: 0,
    blend: 'normal',
    params: { ...defaults(COMMON_PARAMS), ...defaults(item.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS) },
    masks: [],
  };
}

/** a stretch of a sound file placed as an audio clip (`len`: how long the file is; the clip lasts `end - start`) */
export function newAudioLayer(name: string, src: string, len: number, start: number, end: number, gain?: number): Layer {
  return {
    id: uid(),
    name,
    kind: 'audio',
    enabled: true,
    start,
    end,
    fadeIn: 0,
    fadeOut: 0,
    blend: 'normal',
    params: {},
    masks: [],
    sound: { on: true, src, len: +len.toFixed(4), ...(gain ? { gain } : {}) },
  };
}

/** a composition placed as a clip (its length by default) */
export function newCompLayer(comp: Comp, start: number, end = start + comp.duration): Layer {
  return {
    id: uid(),
    name: comp.name,
    kind: 'comp',
    comp: comp.id,
    enabled: true,
    start,
    end,
    fadeIn: 0,
    fadeOut: 0,
    blend: 'normal',
    params: { ...defaults(COMMON_PARAMS), ...defaults(COMP_PARAMS) },
    masks: [],
  };
}

export function newMask(gen = 'shape'): Mask {
  const g = getGen(gen)!;
  return { id: uid('m'), enabled: true, gen, params: defaults(g.params), op: 'add', mode: 'alpha', invert: false, feather: 0 };
}

/** an empty path mask: draw its polygons on the player */
export function newPathMask(): Mask {
  return { id: uid('m'), enabled: true, kind: 'path', gen: '', params: {}, shapes: [], space: 'clip', op: 'add', mode: 'alpha', invert: false, feather: 0, opacity: 1 };
}

export function newMaskShape(pts: MaskPoint[] = []): MaskShape {
  return { id: uid('s'), enabled: true, pts, op: 'add', feather: 0, expand: 0, opacity: 1 };
}

export const isPathMask = (m: Pick<Mask, 'kind'>) => m.kind === 'path';

export function cloneLayer(l: Layer): Layer {
  const c: Layer = JSON.parse(JSON.stringify(l));
  c.id = uid();
  c.name = `${l.name} copy`;
  c.masks.forEach((m) => (m.id = uid('m')));
  return c;
}
