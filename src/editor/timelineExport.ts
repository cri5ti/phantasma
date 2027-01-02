// Exporting a timeline (the main one or a composition) for DaVinci Resolve / Final Cut: FCPXML written to timelines/ in the
// project folder, where the Media panel lists it too (so it can be imported back).
import { exportFcpxml } from '../core/fcpxmlExport';
import { store } from './store';
import { getSetting } from './settingsStore';
import { task } from './mediaActions';

/** the Media panel looks for timeline files again */
export const TIMELINES_CHANGED = 'mv-timelines-changed';

let running = false;
/** compId null = the main timeline */
export async function exportTimeline(compId: string | null) {
  if (running) return;
  running = true;
  try {
    const { project, media } = store.state;
    const label = compId ? project.comps?.find((c) => c.id === compId)?.name ?? 'composition' : project.name;
    const done = await task(`Exporting ${label}`, async () => {
      const listing = await (await fetch('api/timelines')).json();
      if (typeof listing.root !== 'string') throw new Error('the server did not say where the project folder is');
      const out = exportFcpxml(project, compId, media, listing.root, { version: getSetting('render.fcpxmlVersion'), audioRate: getSetting('audio.sampleRate') });
      if (!out.clips) throw new Error(['nothing to export', ...out.notes].join(' · '));
      const r = await fetch('api/timelines/write', { method: 'POST', body: JSON.stringify({ name: out.name, xml: out.xml }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `export failed (${r.status})`);
      return { ...out, path: j.path as string };
    });
    if (!done) return;
    window.dispatchEvent(new Event(TIMELINES_CHANGED));
    const notes = done.notes.length ? ` — not exported: ${done.notes.join(' · ')}` : '';
    console.info(`[phantasma] exported “${done.name}” to ${done.path}${notes}`);
    store.set({ busy: `✓ Exported “${done.name}” (${done.clips} clips) to ${done.path} — in DaVinci Resolve: File ▸ Import ▸ Timeline…${notes}` });
  } finally {
    running = false;
  }
}
