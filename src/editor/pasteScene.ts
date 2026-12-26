// A 3D range pasted on the Edit timeline (what the 3D stage's Copy button put on the clipboard, see core/scene3dPic.ts): a clip of
// the `scene3d` generator at the playhead, as long as the range. The same clip the storyboard makes, so preview and render share
// the engine that draws it.
import { newSceneLayer } from '../core/storyboardPics';
import { parseClip, type Scene3DClip } from '../core/scene3dPic';
import { store } from './store';
import { placeClips } from './tracks';

/** the 3D range in some pasted text, or null when it is anything else */
export const clipboardScene = (text: string): Scene3DClip | null => parseClip(text);

/** put the range on the timeline at `t` (a new track when the selected one is not free there); says so in the status bar */
export async function pasteSceneToTimeline(clip: Scene3DClip, t: number) {
  const comp = store.state.comp;
  const known = await fetch('api/blender/files').then((r) => r.json()).then((j) => (j.files as { file: string }[] ?? []).some((f) => f.file === clip.file)).catch(() => true);
  if (!known) { store.set({ busy: `⚠ ${clip.file} is not in this project` }); return; }
  placeClips([newSceneLayer(clip, +Math.max(0, t).toFixed(3))], {}, comp);
  store.set({ busy: `3D scene added at the playhead, ${((clip.out - clip.in) / clip.fps).toFixed(1)} s (its frames play at the scene's rate)` });
}
