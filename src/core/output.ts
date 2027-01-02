// The picture size and frame rate of a timeline: the project's, unless a composition sets its own (a vertical short cut
// from a 16:9 film…). A composition placed as a clip is drawn at its own size, then fitted into the frame it is placed in
// (the clip's Fit and Focus), and is sampled at the frame rate of the timeline that is playing.
import type { Comp, Project } from './types';

export interface Output { width: number; height: number; fps: number }

const set = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : or);

/** the output of a composition (none = the main timeline) */
export const compOutput = (p: Project, c: Comp | null | undefined): Output =>
  (c ? { width: set(c.width, p.width), height: set(c.height, p.height), fps: set(c.fps, p.fps) } : { width: p.width, height: p.height, fps: p.fps });

/** the output of the timeline with this id (null = the main one) */
export const outputOf = (p: Project, comp: string | null | undefined): Output =>
  compOutput(p, comp ? p.comps?.find((c) => c.id === comp) : null);

const views = new WeakMap<Project, Map<string, Project>>();
/** the project with a timeline's output in place of its own, for code that reads size and rate off the project */
export function outputView(p: Project, comp: string | null | undefined): Project {
  const o = outputOf(p, comp);
  if (o.width === p.width && o.height === p.height && o.fps === p.fps) return p;
  let m = views.get(p);
  if (!m) views.set(p, (m = new Map()));
  let v = m.get(comp!);
  if (!v) m.set(comp!, (v = { ...p, ...o }));
  return v;
}
