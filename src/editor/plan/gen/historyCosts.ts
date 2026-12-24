import { spentOn, type GenRow } from '../../../core/gen';
import { boardsOf } from '../../../core/plan';
import { renderedClips, type Container } from '../../../core/timeline';
import type { MediaItem, Project } from '../../../core/types';

const pathKey = (src: string) => src.replace(/^\.\//, '');

/** Source files that have an enabled placement in the main timeline or a composition it uses. */
function timelineSources(project: Project, media: MediaItem[]): Set<string> {
  const comps = new Map(project.comps?.map((c) => [c.id, c]));
  const seen = new Set<Container>();
  const ids = new Set<string>();
  const visit = (c: Container) => {
    if (seen.has(c)) return;
    seen.add(c);
    for (const l of renderedClips(c)) {
      if (Math.min(l.end, c.duration) <= Math.max(l.start, 0)) continue;
      if ((l.kind === 'image' || l.kind === 'video') && l.media) ids.add(l.media);
      const sub = l.kind === 'comp' && l.comp ? comps.get(l.comp) : undefined;
      if (sub) visit(sub);
    }
  };
  visit(project);

  const placed = media.filter((m) => ids.has(m.id));
  const placedIds = new Set(placed.map((m) => m.id));
  const sources = new Set(placed.map((m) => pathKey(m.src)));
  for (const { board } of boardsOf(project)) {
    for (const card of board) {
      for (const take of card.takes ?? []) {
        if (placedIds.has(take.media)) sources.add(pathKey(take.src));
      }
    }
  }
  return sources;
}

export function historyCosts(rows: GenRow[], project: Project, media: MediaItem[]) {
  const used = timelineSources(project, media);
  return (['image', 'video'] as const).map((kind) => {
    const jobs = rows.filter((r) => r.what === kind);
    const charged = spentOn(jobs);
    const files = new Set<string>();
    const unusedCost = { credits: 0, usd: 0 };

    for (const job of jobs) {
      const outputs = job.outputs.flatMap((o) => o.kind === kind && o.path ? [pathKey(o.path)] : []);
      let unused = 0;
      for (const path of outputs) {
        files.add(path);
        if (!used.has(path)) unused++;
      }
      if (job.gateway !== 'fake' && unused) {
        const share = unused / outputs.length;
        unusedCost.credits += (job.cost?.credits ?? 0) * share;
        unusedCost.usd += (job.cost?.usd ?? 0) * share;
      }
    }

    const inTimeline = [...files].filter((path) => used.has(path)).length;
    return { kind, count: files.size, inTimeline, unused: files.size - inTimeline, charged, unusedCost };
  });
}
