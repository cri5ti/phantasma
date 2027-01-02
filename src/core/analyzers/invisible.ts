// Clips that are on the timeline but never show: faded to nothing (Opacity 0, scale 0) for their whole length, past the
// end of the video, footage that is out before it starts, or — on the main timeline — hidden the whole time behind an
// opaque clip above that fills the frame. They cost render time and clutter the timeline; usually a leftover.
import { COMMON_PARAMS } from '../../comp/common';
import { frameCount } from '../frames';
import { evalParam } from '../params';
import { stackOrder } from '../timeline';
import { transWindows } from '../transitions';
import type { Layer } from '../types';
import { alphaAt } from './alpha';
import { runsOutAt } from './blank';
import { profile, TOL, judged, type Profile } from './coverage';
import { num, places, showing, type Analyzer, type Issue } from './types';
import { outputOf } from '../output';

const SEEN = 0.002;
const SCALE = COMMON_PARAMS.find((d) => d.key === 'scale')!;

export const invisible: Analyzer = {
  id: 'invisible',
  name: 'Invisible clips',
  hint: 'clips that never show: Opacity or scale at 0 the whole time, past the end of the video, footage already out before the clip starts, or covered the whole time by an opaque clip above',
  run(ctx) {
    const { project: p, media, audio, tempo } = ctx;
    const byId = new Map(media.map((m) => [m.id, m]));
    const out: Issue[] = [];
    const push = (comp: string | null, l: Layer, title: string, detail: string) =>
      out.push({ analyzer: 'invisible', severity: 'warn', comp, layer: l.id, name: l.name, title, detail, t0: l.start, t1: l.end, key: `invisible|${comp ?? ''}|${l.id}` });

    // main timeline: the opaque, frame-filling clips (and where), for the "hidden behind" check
    const stack = stackOrder(p).filter((l) => showing(p).includes(l));
    const profs = new Map<Layer, Profile | null>();
    const prof = (l: Layer) => {
      if (!profs.has(l)) profs.set(l, judged(l) ? profile(l, { p, item: l.media ? byId.get(l.media) : undefined, audio, tempo }) : null);
      return profs.get(l)!;
    };
    const wins = transWindows(p.layers);

    for (const { id, c } of places(p)) {
      const fps = outputOf(p, id).fps;
      const n = frameCount(c.duration, fps);
      for (const l of showing(c)) {
        if (!(l.end > l.start)) continue;
        if (l.start >= c.duration - 0.5 / fps) { push(id, l, `Starts after the end of the ${id ? 'composition' : 'video'}`, `the clip begins at ${+l.start.toFixed(2)} s, but it ends at ${+c.duration.toFixed(2)} s: it is never reached`); continue; }
        const f0 = Math.max(0, Math.round(l.start * fps)), f1 = Math.min(n, Math.round(l.end * fps));
        if (f1 <= f0) continue;
        const gone = runsOutAt(l, l.media ? byId.get(l.media) : undefined);
        if (gone !== null && gone <= l.start + 1 / fps) { push(id, l, 'Footage is already out when the clip starts', 'Clip in is past the end of the footage, and Loop and Hold last frame are off: nothing shows'); continue; }
        // judged a frame at a time (mid-frame): seen once is enough
        let seen = false, zeroScale = true, zeroAlpha = true;
        for (let f = f0; f < f1 && !seen; f++) {
          const t = (f + 0.5) / fps;
          const a = alphaAt(ctx, l, t) > SEEN;
          const s = num(evalParam(l.params.scale, SCALE, { t, audio, tempo, layerStart: l.start, layerEnd: l.end }), 1) > 0.001;
          if (a) zeroAlpha = false;
          if (s) zeroScale = false;
          if (a && s) seen = true;
        }
        if (!seen) {
          push(id, l, zeroAlpha ? 'Never shows: opacity is 0' : zeroScale ? 'Never shows: scale is 0' : 'Never shows: opacity or scale is 0',
            zeroAlpha ? 'faded out the whole time (Opacity, fades)' : zeroScale ? 'Scale is 0 the whole time' : 'Opacity and Scale are never both above 0 at the same moment');
          continue;
        }
        if (id !== null || wins.has(l.id)) continue;
        // behind something opaque the whole time? (clips in a transition are left alone: the cross fade shows them)
        const i = stack.indexOf(l);
        const above = stack.slice(i + 1).filter((y) => prof(y));
        if (!above.length || [...wins.values()].some((w) => w.from === l)) continue;
        const by = new Set<Layer>();
        let hidden = true;
        for (let f = f0; f < f1 && hidden; f++) {
          const cover = above.find((y) => {
            const q = prof(y)!;
            const k = f - q.f0;
            if (k < 0 || k >= q.gap.length || q.gap[k] > TOL || !q.solid[k]) return false;
            const w = wins.get(y.id);
            return !(w && f / fps < w.w1 - 1e-6); // (the clip above is still arriving)
          });
          if (cover) by.add(cover); else hidden = false;
        }
        if (hidden) {
          const names = [...by].slice(0, 2).map((y) => `"${y.name}"`).join(' and ');
          push(id, l, `Hidden behind ${names}${by.size > 2 ? '…' : ''}`, `${names}${by.size > 1 ? ' fill' : ' fills'} the frame, fully opaque, for the whole time this clip is on: it is never seen`);
        }
      }
    }
    return out.sort((a, b) => a.t0 - b.t0);
  },
};
