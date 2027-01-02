// Cross fades and transitions that don't do what they were set up to.
//  · a transition that is cut short: its clips are too short for the time it asks (clips share their length with the
//    transitions at both ends), or it names a type this version doesn't know (it plays as a cut), or there is no clip
//    before it to go from
//  · two clips of a track that overlap with a fade-in (or fade-out) shorter than the overlap's other half: at some
//    moment both are part transparent and the background shows through — a dip, not a cross fade
//  · an overlap with no fade and no transition: the later clip simply covers the end of the earlier one
import { knownTrans, prevClip, transWindows } from '../transitions';
import type { Layer } from '../types';
import { alphaAt } from './alpha';
import { clock, places, showing, type Analyzer, type Issue } from './types';
import { outputOf } from '../output';

const EPS = 1e-6;
const secs = (x: number) => `${+x.toFixed(2)} s`;
const footage = (l: Layer) => l.kind === 'video' || l.kind === 'image' || l.kind === 'comp';

export const crossfade: Analyzer = {
  id: 'crossfade',
  name: 'Cross fade problems',
  hint: 'transitions cut short by clips that are too short, unknown or orphaned transitions, overlaps whose fades leave a dip to the background, overlaps that do nothing',
  run(ctx) {
    const p = ctx.project;
    const out: Issue[] = [];
    for (const { id, c } of places(p)) {
      const fps = outputOf(p, id).fps;
      const wins = transWindows(c.layers);
      const on = showing(c);
      for (const to of on) {
        const tr = to.trans;
        if (!tr) continue;
        const prev = prevClip(c.layers, to);
        const base = { analyzer: 'crossfade', severity: 'warn' as const, comp: id, layer: to.id, name: to.name, t0: to.start, t1: to.start + Math.max(0, tr.b) };
        if (!knownTrans(tr.type)) {
          out.push({ ...base, key: `crossfade|type|${to.id}`, title: `Unknown transition "${String(tr.type)}" plays as a cut`, detail: 'the transition type is not one this version knows (a shader that is gone?): pick another in the Inspector' });
        } else if (!prev) {
          out.push({ ...base, key: `crossfade|orphan|${to.id}`, title: 'Transition has no clip before it', detail: 'a transition goes from the clip before it on the same track, which has to touch or overlap this one: there is none, so it does nothing' });
        } else {
          const w = wins.get(to.id);
          const a = Math.max(0, tr.a), b = Math.max(0, tr.b);
          if (w && (w.a < a - 0.02 || w.b < b - 0.02)) {
            out.push({
              ...base, t0: w.w0, t1: w.w1, key: `crossfade|short|${to.id}`,
              title: `Transition is shorter than set: ${secs(w.a + w.b)} of ${secs(a + b)}`,
              detail: `"${prev.name}" → "${to.name}" asks for ${secs(a)} before the cut and ${secs(b)} after, but the clips are too short to give that (each clip shares its length between the transitions at its two ends). Shorten the transition or lengthen the clips`,
            });
          }
        }
      }
      // overlapping clips on a track, without a working transition between them
      const byTrack = new Map<string, Layer[]>();
      for (const l of on) { const k = l.track ?? ''; byTrack.set(k, [...(byTrack.get(k) ?? []), l]); }
      for (const list of byTrack.values()) {
        list.sort((x, y) => x.start - y.start);
        list.forEach((b, i) => {
          if (wins.has(b.id)) return;
          let a: Layer | undefined;
          for (let j = i - 1; j >= 0; j--) if (list[j].start < b.start - EPS) { a = list[j]; break; }
          // a hands over to b: it runs into b and ends before b does
          if (!a || a.end <= b.start + 0.5 / fps || a.end >= b.end - EPS) return;
          // from the cut until the incoming clip is fully in (a fade-in longer than the overlap carries on after a ends)
          const f0 = Math.round(b.start * fps), f1 = Math.max(f0 + 1, Math.round(Math.min(b.end, Math.max(a.end, b.start + b.fadeIn)) * fps));
          let low = 1;
          for (let f = f0; f < f1; f++) {
            const t = (f + 0.5) / fps;
            const top = alphaAt(ctx, b, t), under = t < a.end ? alphaAt(ctx, a, t) : 0;
            low = Math.min(low, top + under * (1 - top));
          }
          const base = { analyzer: 'crossfade', comp: id, layer: b.id, name: `${a.name} → ${b.name}`, t0: b.start, t1: a.end, key: `crossfade|overlap|${a.id}|${b.id}` };
          const lap = a.end - b.start;
          if (low < ctx.opts.crossfadeDip) {
            out.push({
              ...base, severity: 'warn', title: `Cross fade dips to ${Math.round(low * 100)}%`,
              detail: `${clock(b.start)}: the clips overlap for ${secs(lap)} but the fades (in ${secs(b.fadeIn)}, out ${secs(a.fadeOut)}) leave neither fully there for a moment, so the background shows through. Make the fade-in no longer than the overlap, or use a transition`,
            });
          } else if (footage(a) && footage(b) && b.fadeIn < 0.5 / fps && a.fadeOut < 0.5 / fps && alphaAt(ctx, b, b.start + 0.5 / fps) >= 0.999) {
            out.push({
              ...base, severity: 'info', title: `Overlap of ${secs(lap)} does nothing`,
              detail: `"${b.name}" covers "${a.name}" from its first frame (no fade-in, no transition), so the last ${secs(lap)} of "${a.name}" is never seen. Add a fade-in or a transition, or trim the overlap`,
            });
          }
        });
      }
    }
    return out.sort((x, y) => x.t0 - y.t0);
  },
};
