// Pictures / videos from outside (OS clipboard, files dragged into the window) become new footage: written into a media
// folder (the folder the full Media view is showing, else the first media folder) and scanned. Dropped on the timeline
// or pasted while it shows, they also become clips right there; pasted elsewhere, the first one is put in "place
// footage" mode — the same as double-clicking it in the Media panel (click on a track to place it, Esc cancels).
import { newMediaLayer } from '../core/project';
import type { Layer, MediaItem } from '../core/types';
import { store } from './store';
import { scanFootage, task } from './mediaActions';
import { placeClips, replaceSource, srcSpan } from './tracks';

/** the folder the full Media view is filtered to (set by MediaPanel) — pasted files land there */
export const pasteTarget = { dir: null as string | null };

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v',
};
const OK_NAME = /\.(png|jpe?g|webp|gif|mp4|mov|webm|mkv|m4v)$/i;

/** the pictures / videos on a clipboard (or a drop) */
export const clipboardMedia = (dt: DataTransfer | null): File[] =>
  [...(dt?.files ?? [])].filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/') || OK_NAME.test(f.name));

const stamp = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

/** a file the media scan reads: known types as they are, other pictures (bmp, tiff, avif, svg…) re-encoded as PNG */
export async function asStorable(f: File, i: number): Promise<{ blob: Blob; name: string }> {
  // screenshots come as "image.png" — name those by the time instead
  const generic = !f.name || /^image\.\w+$/i.test(f.name);
  const stem = generic ? `pasted-${stamp()}${i ? `-${i + 1}` : ''}` : f.name.replace(/\.[^.]+$/, '');
  const ext = EXT[f.type] ?? (OK_NAME.test(f.name) ? f.name.split('.').pop()!.toLowerCase() : null);
  if (ext) return { blob: f, name: `${stem}.${ext}` };
  if (!f.type.startsWith('image/')) throw new Error(`can't use ${f.name || f.type} as footage`);
  const bmp = await createImageBitmap(f);
  const cv = document.createElement('canvas');
  cv.width = bmp.width; cv.height = bmp.height;
  cv.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob>((ok, bad) => cv.toBlob((b) => (b ? ok(b) : bad(new Error('png encode failed'))), 'image/png'));
  return { blob, name: `${stem}.png` };
}

/** Write the files into a media folder and rescan; their media items, or null when it failed (shown in the status bar). */
export async function importMediaFiles(files: File[]): Promise<MediaItem[] | null> {
  const paths: string[] = [];
  const ok = await task(`Adding ${files.length} file(s) to the media…`, async () => {
    for (const [i, f] of files.entries()) {
      const { blob, name } = await asStorable(f, i);
      const q = new URLSearchParams({ name });
      if (pasteTarget.dir) q.set('dir', pasteTarget.dir);
      const r = await fetch(`api/media/file?${q}`, { method: 'PUT', body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `writing ${name} failed`);
      paths.push(j.path);
    }
    return true;
  });
  if (!ok) return null;
  const found = () => paths.map((p) => store.state.media.find((m) => m.src === p));
  await scanFootage();
  // a scan that was already running may have listed the folders before these files landed: once more
  if (found().some((m) => !m)) await scanFootage();
  const items = found();
  const lost = paths.filter((_, i) => !items[i]);
  if (lost.length) store.set({ busy: `⚠ ${lost.join(', ')} written but the media scan didn't pick it up` });
  const got = items.filter((m): m is MediaItem => !!m);
  return got.length ? got : null;
}

/** Add the files to the media, select the first and start placing it on the timeline. */
export async function pasteMediaFiles(files: File[]) {
  if (!files.length) return;
  const first = (await importMediaFiles(files))?.[0];
  if (!first) return;
  store.set({ mediaSel: first.id, placing: { kind: 'media', id: first.id }, mode: 'edit' });
}

/** where on the timeline: time, optionally a track / a new track (else as placeClips picks), or a clip to re-source */
export interface DropSpot { t: number; track?: string; newTrackAt?: number; replace?: string }

/**
 * Add the files to the media and put them on the timeline in one go: end to end from `at.t` on one track, in the
 * composition that was open when they arrived. With `at.replace`, the first one becomes that clip's source instead.
 */
export async function addFilesToTimeline(files: File[], at: DropSpot) {
  if (!files.length) return;
  const comp = store.state.comp;
  const items = await importMediaFiles(files);
  if (!items) return;
  store.set({ mediaSel: items[0].id });
  if (at.replace && store.state.comp === comp && replaceSource(at.replace, { kind: 'media', id: items[0].id })) {
    store.set({ sel: { layerId: at.replace } });
    return;
  }
  // videos run their own length; pictures added together share the time one alone would fill (at least 1 s each)
  const pictures = items.filter((m) => m.kind === 'image');
  const [p0, p1] = pictures.length ? srcSpan({ kind: 'media', id: pictures[0].id }, at.t, comp) : [0, 0];
  const share = pictures.length > 1 ? Math.max(1, (p1 - p0) / pictures.length) : p1 - p0;
  let t = at.t;
  const clips: Layer[] = items.map((m) => {
    const a = t;
    t = +(m.kind === 'image' ? a + share : srcSpan({ kind: 'media', id: m.id }, a, comp)[1]).toFixed(4);
    return newMediaLayer(m, a, t);
  });
  placeClips(clips, at, comp);
}

// ---- files dragged in from outside --------------------------------------------------------------------------------

// dragging a picture shown by the editor itself also offers "Files": only drags that began elsewhere count
let ownDrag = false;
window.addEventListener('dragstart', () => { ownDrag = true; }, true);
const outside = () => { ownDrag = false; };
window.addEventListener('dragend', outside, true);
window.addEventListener('mousedown', outside, true); // in case a dragend got lost
window.addEventListener('drop', outside); // bubbling: after the drop handlers have looked

export const isFileDrag = (dt: DataTransfer) => !ownDrag && dt.types.includes('Files');

/**
 * A file dropped where nothing takes it must not make the browser leave the editor to show it: it goes to the Import
 * panel instead (`onDrop`), which detects what it is. `onOver` tells whether such a drag is over the window (the
 * "drop to import" hint).
 */
export function guardFileDrops(onDrop: (files: File[]) => void, onOver: (over: boolean) => void) {
  let hide: ReturnType<typeof setTimeout> | undefined;
  const stray = (e: DragEvent) => !(e.defaultPrevented || !e.dataTransfer?.types.includes('Files') || (e.target as HTMLElement | null)?.closest?.('textarea, input, [contenteditable="true"]'));
  window.addEventListener('dragover', (e) => {
    if (!stray(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    onOver(true);
    clearTimeout(hide); // dragover repeats while the pointer is over the window: it stops when the drag leaves
    hide = setTimeout(() => onOver(false), 200);
  });
  window.addEventListener('drop', (e) => {
    clearTimeout(hide);
    onOver(false);
    if (!stray(e)) return;
    e.preventDefault();
    const files = [...e.dataTransfer!.files];
    if (files.length) onDrop(files);
  });
}
