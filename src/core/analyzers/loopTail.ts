// Footage (or a composition) that loops and ends just after a repeat has started: a few frames of the start of the
// clip stuck on the end. Loop is on by default and snapping makes it easy to land a few frames past a whole number of
// plays — the picture jumps back to the first frame for an instant and the cut looks like a glitch.
import { clipLoops, sourceLen } from '../timeline';
import { clock, frames, places, showing, type Analyzer, type Issue } from './types';
import { outputOf } from '../output';

/** a repeat of a loop `opts.loopLong` s or longer is "a few extra frames" while it is under `opts.loopTail` s, and a
 *  shorter loop's tail while it is under this share of the loop */
const SHORT_SHARE = 0.05;

export const loopTail: Analyzer = {
  id: 'loop-tail',
  name: 'Loop restarts at the end',
  hint: 'looping clips that end a few frames into a repeat: a little past a whole number of plays (for long loops, how little is set in Settings → Stages → Analyzers), or under 5% of a short loop',
  run({ project: p, media, opts }) {
    const LONG_LOOP = opts.loopLong, MAX_TAIL = opts.loopTail;
    const out: Issue[] = [];
    for (const { id, c } of places(p)) {
      const { fps } = outputOf(p, id), half = 0.5 / fps;
      for (const l of showing(c)) {
        if ((l.kind !== 'video' && l.kind !== 'comp') || !clipLoops(l)) continue;
        // one play of the source, on the timeline (null: stills, generators, frozen or time-remapped clips…)
        const one = sourceLen(l, p, media);
        if (!one || !(l.end > l.start)) continue;
        const total = l.end - l.start;
        const plays = Math.floor(total / one + 1e-6);
        if (plays < 1) continue;
        const tail = total - plays * one;
        if (tail < half || tail > one - half) continue; // a whole number of plays (or a hair short of one): nothing stuck on
        if (!(one >= LONG_LOOP ? tail < MAX_TAIL : tail < one * SHORT_SHARE)) continue;
        const n = Math.max(1, Math.round(tail * fps));
        const clean = l.end - tail;
        out.push({
          analyzer: 'loop-tail', severity: 'warn', comp: id, layer: l.id, name: l.name,
          title: `${frames(n)} (${tail.toFixed(2)} s) of a repeat at the end`,
          detail: `plays ${plays}× (${one.toFixed(2)} s each), then starts over for ${frames(n)}. Trim the end back to ${clock(clean)} to finish on the loop`
            + (plays === 1 ? '' : `, or stretch it to ${clock(l.start + (plays + 1) * one)} to play another round`),
          t0: l.end - tail, t1: l.end,
        });
      }
    }
    return out.sort((a, b) => a.t0 - b.t0);
  },
};
