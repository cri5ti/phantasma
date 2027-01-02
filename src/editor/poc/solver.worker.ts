// The scene resolver off the page's thread, so the page can show how far it is and stays alive meanwhile (client: solver.ts).
import { hintSteps } from '../../core/resolve/report';
import { solveScene, type Known, type Still } from '../../core/resolve/solve';
import type { PocScene } from '../../core/resolve/types';

export type Ask = { id: number; kind: 'solve'; sc: PocScene; mode: 'warm' | 'full'; known?: Known; still?: Still } | { id: number; kind: 'hints'; sc: PocScene } | { id: number; kind: 'drop' };
let now = 0;
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = async ({ data: q }: MessageEvent<Ask>) => {
  now = q.id;
  try {
    if (q.kind === 'solve') {
      let last = 0;
      const r = solveScene(q.sc, q.mode, undefined, { known: q.known, still: q.still, tick: (at, what) => { const t = performance.now(); if (t - last > 40) { last = t; post({ id: q.id, at, what }); } } });
      post({ id: q.id, done: r });
    } else if (q.kind === 'hints') {
      const g = hintSteps(q.sc);
      for (;;) {
        const r = g.next();
        if (r.done) { post({ id: q.id, done: r.value }); return; }
        post({ id: q.id, at: r.value });
        await new Promise((ok) => setTimeout(ok)); // (a newer question may be waiting)
        if (now !== q.id) return;
      }
    }
  } catch (e) { post({ id: q.id, error: String((e as Error)?.stack ?? e) }); }
};
