// Importing a DaVinci Resolve / Final Cut timeline (FCPXML in the project folder) as a new composition. Its footage joins
// the media library first: files outside the media folders are added to them one by one, then scanned.
import type { Draft } from 'immer';
import type { FcpDoc } from '../core/fcpxml';
import { fcpToComps } from '../core/fcpxmlComp';
import type { Comp, MediaItem } from '../core/types';
import { store } from './store';
import { reloadMedia, scanFootage, task } from './storyActions';
import { openComp } from './tracks';

export interface TimelineFile { path: string; name: string }

export async function listTimelines(): Promise<TimelineFile[]> {
  try { return (await (await fetch('/api/timelines')).json()).timelines ?? []; } catch { return []; }
}

async function json<T>(r: Response): Promise<T> {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.url}: ${r.status}`);
  return j as T;
}

/** the media items of these project files, adding them to the media folders and scanning as needed */
async function ensureMedia(files: string[]): Promise<Map<string, MediaItem>> {
  const index = () => new Map(store.state.media.filter((m) => !m.remote).map((m) => [m.src, m]));
  await reloadMedia();
  let have = index();
  const missing = files.filter((f) => !have.has(f));
  if (!missing.length) return have;
  const info = await json<{ folders: string[]; stock: string }>(await fetch('/api/media/folders'));
  const covered = (f: string) => [...info.folders, info.stock].some((d) => f === d || f.startsWith(`${d}/`));
  const add = missing.filter((f) => !covered(f));
  if (add.length) {
    store.edit((p) => { p.mediaFolders = [...new Set([...info.folders, ...add])]; }, { label: 'Add timeline footage' });
    await store.save(); // the scan reads the folders from the project file
  }
  // (twice: a scan that was already running may have started before the folders changed)
  for (let i = 0; i < 2 && missing.some((f) => !have.has(f)); i++) {
    await scanFootage();
    have = index();
  }
  const lost = missing.filter((f) => !have.has(f));
  if (lost.length) throw new Error(`the media scan didn't pick up ${lost.join(', ')}`);
  return have;
}

let running = false;
/** a new composition from the timeline file, opened in the editor */
export async function importTimeline(path: string) {
  if (running) return;
  running = true;
  try {
    const done = await task(`Importing ${path.split('/').pop()}`, async () => {
      const r = await json<{ doc: FcpDoc; files: Record<string, string>; copied: string[] }>(await fetch('/api/timelines/read', { method: 'POST', body: JSON.stringify({ path }) }));
      const bySrc = await ensureMedia([...new Set(Object.values(r.files))]);
      const media = new Map(Object.entries(r.files).flatMap(([id, f]) => (bySrc.has(f) ? [[id, bySrc.get(f)!] as const] : [])));
      const out = fcpToComps(r.doc, media, store.state.project);
      if (!out.clips) throw new Error(['nothing to import', ...out.notes].join(' · '));
      store.edit((p) => { (p.comps ??= []).push(...(out.comps as Draft<Comp>[])); }, { label: `Import timeline “${out.main.name}”` });
      if (r.copied.length) out.notes.push(`copied into the project: ${r.copied.join(', ')}`);
      return out;
    });
    if (!done) return;
    openComp(done.main.id);
    store.set({ mode: 'edit' });
    if (done.notes.length) {
      console.info(`[phantasma] imported “${done.main.name}”:\n${done.notes.join('\n')}`);
      store.set({ busy: `⚠ Imported “${done.main.name}” (${done.clips} clips) — ${done.notes.join(' · ')}` });
    }
  } finally {
    running = false;
  }
}
