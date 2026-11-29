// Paste a picture / video from the OS clipboard as new footage: written into a media folder (the folder the full
// Media view is showing, else the first media folder), scanned, selected, and put in "place footage" mode — the same
// as double-clicking it in the Media panel (click on a track to place it, Esc cancels).
import { store } from './store';
import { scanFootage, task } from './storyActions';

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
async function asStorable(f: File, i: number): Promise<{ blob: Blob; name: string }> {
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

/** Write the files into a media folder, rescan, select the first and start placing it on the timeline. */
export async function pasteMediaFiles(files: File[]) {
  if (!files.length) return;
  const paths: string[] = [];
  const ok = await task(`Adding ${files.length} pasted file(s) to the media…`, async () => {
    for (const [i, f] of files.entries()) {
      const { blob, name } = await asStorable(f, i);
      const q = new URLSearchParams({ name });
      if (pasteTarget.dir) q.set('dir', pasteTarget.dir);
      const r = await fetch(`/api/media/file?${q}`, { method: 'PUT', body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `writing ${name} failed`);
      paths.push(j.path);
    }
    return true;
  });
  if (!ok) return;
  await scanFootage();
  const first = store.state.media.find((m) => m.src === paths[0]);
  if (!first) { store.set({ busy: `⚠ ${paths[0]} was written but the media scan didn't pick it up` }); return; }
  const mode = store.state.mode;
  store.set({ mediaSel: first.id, placing: { kind: 'media', id: first.id }, mode: mode === 'story' ? 'story' : 'edit' });
}
