// Prerendered compositions: a composition rendered to a video file in the media folder's precomps/ subfolder (footage
// that stands in for it). One file per composition, named after it and rewritten by every prerender, so its
// modification time says when it was done.
import type { Layer, MediaItem, Project } from './types';

export const PRECOMP_SUBDIR = 'precomps';

const clean = (s: string) => s.replace(/[^\w\- ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'composition';

/** the file name (in precomps/) a composition is prerendered to: its name, plus its id when another composition's name cleans to the same */
export function precompName(p: Project, compId: string): string {
  const comps = p.comps ?? [];
  const c = comps.find((x) => x.id === compId);
  const base = clean(c?.name ?? compId);
  const clash = comps.some((x) => x.id !== compId && clean(x.name) === base);
  return `${base}${clash ? `-${compId}` : ''}.mp4`;
}

/** the footage a composition was prerendered to (found by its file name in precomps/), once the media scan has picked it up */
export const prerenderItem = (p: Project, media: Iterable<MediaItem>, compId: string): MediaItem | undefined => {
  const tail = `/${PRECOMP_SUBDIR}/${precompName(p, compId)}`;
  for (const m of media) if (m.kind === 'video' && m.src.endsWith(tail)) return m;
  return undefined;
};

/** a composition clip with Prerender on and a prerendered file at hand plays that file; else it stays the composition */
const swapped = (p: Project, media: MediaItem[], l: Layer): Layer => {
  if (l.kind !== 'comp' || l.params?.prerender !== true || !l.comp) return l;
  const item = prerenderItem(p, media, l.comp);
  if (!item) return l;
  // the same clock as the composition's (its in point, loop, time remap), as footage played at normal speed
  const { comp: _c, ...rest } = l;
  return { ...rest, kind: 'video', media: item.id, params: { ...l.params, loop: l.params.loop === true, hold: false, speed: 1, flow: false } };
};

/** The project the renderer draws: composition clips set to Prerender play their prerendered video (sound, the editor and the
 *  saved project are untouched: only the picture comes from the file). Returns the project itself when nothing swaps. */
export function withPrerenders(p: Project, media: MediaItem[]): Project {
  const want = (ls: Layer[]) => ls.some((l) => l.kind === 'comp' && l.params?.prerender === true);
  if (!want(p.layers) && !(p.comps ?? []).some((c) => want(c.layers))) return p;
  const map = (ls: Layer[]) => (want(ls) ? ls.map((l) => swapped(p, media, l)) : ls);
  return { ...p, layers: map(p.layers), comps: p.comps?.map((c) => (want(c.layers) ? { ...c, layers: map(c.layers) } : c)) };
}
