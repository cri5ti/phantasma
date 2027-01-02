// Asking the resolver's workers: one solves (stopped by ending it), one looks for hints (it drops a question when the next comes).
import { hints, type Hint } from '../../core/resolve/report';
import { solveScene, type Known, type Solved, type Still } from '../../core/resolve/solve';
import type { PocScene } from '../../core/resolve/types';
import type { Ask } from './solver.worker';

type Without<T> = T extends unknown ? Omit<T, 'id'> : never;
interface Wait { id: number; tick(at: number, what: string): void; ok(v: any): void; no(e: Error): void }
class Line {
  private w: Worker | null = null;
  private wait: Wait | null = null;
  private n = 0;
  constructor(private name: string) {}
  ready() {
    if (this.w) return this.w;
    const w = (this.w = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module', name: this.name }));
    w.onmessage = ({ data: m }) => {
      const q = this.wait;
      if (!q || q.id !== m.id) return;
      if ('done' in m) { this.wait = null; q.ok(m.done); } else if (m.error) { this.wait = null; q.no(new Error(m.error)); } else q.tick(m.at, m.what ?? '');
    };
    w.onerror = (e) => { const q = this.wait; this.end(); q?.no(new Error(e.message || 'the solver could not start')); };
    return w;
  }
  ask<T>(q: Without<Ask>, tick: (at: number, what: string) => void): Promise<T> {
    const id = ++this.n;
    return new Promise<T>((ok, no) => { this.wait = { id, tick, ok, no }; this.ready().postMessage({ ...q, id }); });
  }
  /** the answer is not wanted any more */
  drop() { if (this.wait) { this.wait = null; this.w?.postMessage({ id: ++this.n, kind: 'drop' }); } }
  end() { this.wait = null; this.w?.terminate(); this.w = null; }
}
const solving = new Line('poc-solve'), hinting = new Line('poc-hints');

export const warmUp = () => { solving.ready(); hinting.ready(); };
export const coolDown = () => { solving.end(); hinting.end(); };

export function solveAway(sc: PocScene, mode: 'warm' | 'full', known: Known | undefined, tick: (at: number, what: string) => void, still?: Still): { done: Promise<Solved | null>; stop(): void } {
  // a worker that cannot run is no reason not to solve
  return { done: solving.ask<Solved | null>({ kind: 'solve', sc, mode, known, still }, tick).catch((e) => { console.warn('[phantasma] poc solver', e); return solveScene(sc, mode, undefined, { known, still }); }), stop() { solving.end(); solving.ready(); } };
}
export function hintsAway(sc: PocScene, tick: (at: number) => void): { done: Promise<Hint[]>; stop(): void } {
  return { done: hinting.ask<Hint[]>({ kind: 'hints', sc }, tick).catch((e) => { console.warn('[phantasma] poc hints', e); return hints(sc); }), stop() { hinting.drop(); } };
}
