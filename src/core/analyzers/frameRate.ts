// Footage whose frame rate doesn't divide evenly into the project's: some of its frames are shown twice (or skipped)
// and others once, so steady motion — a pan, a walk — stutters. 24 fps on a 30 fps timeline repeats every fourth frame.
// Whole ratios (25 → 50, 60 → 30) and near-identical rates (29.97 → 30) are fine. Clips are listed by footage and speed,
// not one by one.
import { flowCovers } from '../timeline';
import { isRemapped } from '../remap';
import type { Layer, MediaItem } from '../types';
import { num, places, showing, type Analyzer, type Issue } from './types';
import { outputOf } from '../output';

/** is x within 1.5% of a whole number (≥ 1)? */
const whole = (x: number) => Math.round(x) >= 1 && Math.abs(x - Math.round(x)) <= 0.015 * x;
const fmt = (x: number) => `${+x.toFixed(3)}`;

export const frameRate: Analyzer = {
  id: 'frame-rate',
  name: 'Frame rate mismatch',
  hint: 'footage whose frame rate does not divide evenly into the project\'s (24 fps on a 30 fps timeline): frames repeat unevenly and motion stutters. Optical flow, a speed that makes it divide, or converting the footage fixes it',
  run({ project: p, media }) {
    const byId = new Map(media.map((m) => [m.id, m]));
    const groups = new Map<string, { id: string | null; item: MediaItem; speed: number; rate: number; flow: boolean; clips: Layer[] }>();
    for (const { id, c } of places(p)) {
      const { fps } = outputOf(p, id);
      for (const l of showing(c)) {
        if (l.kind !== 'video' || !l.media || isRemapped(l) || !(l.end > l.start)) continue;
        const item = byId.get(l.media);
        const speed = Math.max(0, num(l.params.speed, 1));
        if (!item || !(item.fps > 0) || !(speed > 0)) continue;
        const flow = l.params.flow === true && !!item.flow && flowCovers(item.flow, l, item);
        // source frames available per timeline second
        const rate = item.fps * (flow ? item.flow!.factor : 1) * speed;
        const r = fps / rate;
        if (whole(r) || whole(1 / r)) continue;
        const key = `${id}|${item.id}|${speed}|${flow}`;
        const g = groups.get(key) ?? { id, item, speed, rate, flow, clips: [] };
        g.clips.push(l);
        groups.set(key, g);
      }
    }
    const out: Issue[] = [];
    for (const [key, g] of groups) {
      const { fps } = outputOf(p, g.id);
      const first = g.clips.slice().sort((a, b) => a.start - b.start)[0];
      const off = Math.abs(fps - g.rate);
      const n = g.clips.length;
      out.push({
        analyzer: 'frame-rate', severity: 'warn', comp: g.id, layer: first.id, name: n === 1 ? first.name : g.item.id, key: `frame-rate|${key}`,
        t0: first.start, t1: first.end,
        title: `${fmt(g.rate)} fps${g.flow ? ' (with optical flow)' : ''} footage on a ${fmt(fps)} fps timeline${n > 1 ? ` · ${n} clips` : ''}`,
        detail: `about ${+off.toFixed(1)} frame${off === 1 ? '' : 's'} a second ${g.rate < fps ? 'show twice' : 'are skipped'}, unevenly: pans and walks stutter`
          + (g.speed !== 1 ? ` (footage ${fmt(g.item.fps)} fps at speed ${fmt(g.speed)})` : '')
          + (g.flow ? '' : '. Turn on Optical flow, or convert the footage to the project frame rate'),
      });
    }
    return out.sort((a, b) => a.t0 - b.t0);
  },
};
