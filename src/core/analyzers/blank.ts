// Stretches of the main timeline where nothing is on screen: no clip, or only clips that are faded right out, or
// footage that has run out (Loop and Hold last frame both off). The project background is all that shows.
import { clipSpan } from '../transitions';
import { frameCount } from '../frames';
import { isRemapped } from '../remap';
import type { Layer, MediaItem } from '../types';
import { alphaAt } from './alpha';
import { clock, frames, num, showing, type Analyzer, type Issue } from './types';

/** less than this much of a clip showing counts as nothing */
const SEEN = 0.002;
const EPS = 1e-6;

/** when footage with Loop and Hold last frame both off stops showing (s on the timeline); null = it never does */
export function runsOutAt(l: Layer, item: MediaItem | undefined): number | null {
  if (l.kind !== 'video' || !item || !(item.duration > 0) || isRemapped(l) || l.params.loop !== false || l.params.hold === true) return null;
  const speed = Math.max(0, num(l.params.speed, 1));
  if (!(speed > 0)) return null;
  const at = l.start + Math.max(0, (item.duration - Math.max(0, num(l.params.offset, 0))) / speed);
  return at < l.end - EPS ? at : null;
}

export const blank: Analyzer = {
  id: 'blank',
  name: 'Blank screen',
  hint: 'stretches of the timeline with nothing on screen: gaps between clips, clips faded out, footage that has run out',
  run(ctx) {
    const { project: p, media } = ctx;
    const fps = p.fps, n = frameCount(p.duration, fps);
    if (!(fps > 0) || !(n > 0)) return [];
    const byId = new Map(media.map((m) => [m.id, m]));
    const clips = showing(p);
    const lit = new Uint8Array(n);
    const ran: { l: Layer; at: number }[] = [];
    for (const l of clips) {
      const span = clipSpan(p.layers, l);
      const out = runsOutAt(l, l.media ? byId.get(l.media) : undefined);
      if (out !== null) ran.push({ l, at: out });
      const f0 = Math.max(0, Math.ceil((span.start - EPS) * fps - 1e-6)), f1 = Math.min(n, Math.ceil((span.end - EPS) * fps - 1e-6));
      for (let f = f0; f < f1; f++) {
        if (lit[f]) continue;
        if (out !== null && f / fps >= out - EPS) continue;
        // how much of it shows during the frame (judged mid-frame: a fade's first frame isn't black)
        const t = (f + 0.5) / fps;
        if (alphaAt(ctx, l, t) > SEEN) lit[f] = 1;
      }
    }
    const out: Issue[] = [];
    for (let f = 0; f < n; f++) {
      if (lit[f]) continue;
      let g = f;
      while (g < n && !lit[g]) g++;
      const t0 = f / fps, t1 = g / fps;
      const where = f === 0 && g === n ? 'the whole video' : f === 0 ? 'at the start' : g === n ? 'at the end' : '';
      // footage that ran out right where it went blank is most likely the cause
      const cause = ran.filter((x) => x.at > t0 - 1.5 / fps && x.at < t1);
      out.push({
        analyzer: 'blank', severity: 'warn', comp: null, t0, t1,
        ...(cause.length === 1 ? { layer: cause[0].l.id, name: cause[0].l.name } : {}),
        title: `Nothing on screen for ${g - f > 1 ? `${(t1 - t0).toFixed(2)} s` : frames(1)}${where ? ` · ${where}` : ''}`,
        detail: `${clock(t0)} – ${clock(t1)}: only the project background shows`
          + (cause.length ? `. ${cause.map((x) => `"${x.l.name}" runs out of footage at ${clock(x.at)}`).join(', ')} — turn Loop or Hold last frame on, or add a clip` : ''),
      });
      f = g;
    }
    return out;
  },
};
