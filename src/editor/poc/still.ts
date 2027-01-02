// What a camera of the scene sees, as a picture: the blocking, with the open picture thrown onto it when that is on, at the project's
// size. For the clipboard (paste it on a Plan board: the reference for a new angle) or the project's pictures.
import { Blockout } from '../../render/blockout';
import { bulgeOf } from '../../core/resolve/bulge';
import { seenOf } from '../../core/resolve/moved';
import type { Angle, PocScene, Shot } from '../../core/resolve/types';
import { store } from '../store';
import { toast } from '../toast';
import { imageOf, pc } from './state';
import { camVp, itemsOf } from './view';

export async function stillOf(sc: PocScene, shot: Shot | null, a: Angle): Promise<Blob> {
  const { width: w, height: h } = store.state.project;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = new Blockout(cv, true);
  try {
    const image = pc.get().thrown && shot?.cam ? await imageOf(shot.src).catch(() => null) : null;
    g.draw({ items: itemsOf(seenOf(sc), { shapes: true, alpha: 1, bare: !pc.get().thrown }).map((i) => ({ ...i, tint: 0 })), vp: camVp(a.cam, w / h), eye: a.cam.pos, frame: { x: 0, y: 0, w, h }, background: [0.16, 0.17, 0.19], picture: image && shot?.cam ? { key: shot.src, image, vp: camVp(shot.cam, shot.w / shot.h), bulge: bulgeOf(shot) } : null });
    return await new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png'));
  } finally { g.dispose(); }
}
export async function copyStill(sc: PocScene, shot: Shot | null, a: Angle) {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': stillOf(sc, shot, a) })]); toast(`${a.name} copied as a picture: paste it on a Plan board`); } catch (e: any) { toast(`The picture could not be copied: ${e?.message ?? e}`); }
}
export async function saveStill(sc: PocScene, shot: Shot | null, a: Angle) {
  try {
    const r = await fetch(`api/plan/image?${new URLSearchParams({ name: `${sc.name} ${a.name}`, type: 'image/png' })}`, { method: 'PUT', body: await stillOf(sc, shot, a) }).then((x) => x.json());
    toast(r.path ? `Saved as ${r.path}` : r.error ?? 'The picture could not be saved');
  } catch (e: any) { toast(`The picture could not be saved: ${e?.message ?? e}`); }
}
