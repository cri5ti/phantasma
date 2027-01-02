import type { Effect } from '../core/types';
import type { JobView } from './jobs';
import { store } from './store';
import { throughTemplate } from './templateActions';

/** Only the fit pointer belongs to the job. All authored keys belong to the effect. */
export function adoptRefit(key: string) {
  const matches = (e: Effect) => e.type === 'track' && e.params.dataNext === key;
  const { project } = store.state;
  const containers = [project, ...(project.comps ?? [])];
  if (!containers.some(c => c.layers.some(l => l.effects?.some(matches)))) return;
  throughTemplate(() => store.edit(p => {
    for (const c of [p, ...(p.comps ?? [])]) for (const l of c.layers) {
      for (const e of l.effects ?? []) if (matches(e)) {
        e.params.data = key;
        delete e.params.dataNext;
      }
    }
  }));
}

export function trackProgress(j: JobView) {
  if (j.state === 'done' && typeof j.meta.key === 'string') adoptRefit(j.meta.key);
}
