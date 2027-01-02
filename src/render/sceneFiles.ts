// Reading a .blend for the page: Blender reads it on the server (server/blenderApi.ts, once per saved version of the file), the
// page fetches and parses what it wrote (src/core/blenderScene.ts). Shared by the 3D stage and the `scene3d` generator.
import { parseScene, type BlenderScene } from '../core/blenderScene';

/** `base` is the URL of the scene's folder (its pictures are beside scene.json); `step` hears what is going on */
export async function readBlend(file: string, step?: (what: string) => void): Promise<{ scene: BlenderScene; base: string }> {
  step?.(`Reading ${file.split('/').pop()} with Blender…`);
  const r = await fetch('api/blender/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `reading failed (${r.status})`);
  step?.('Loading the scene…');
  const base = `${j.dir}/`;
  const [meta, bin] = await Promise.all([
    fetch(`${base}scene.json`).then((x) => { if (!x.ok) throw new Error(`scene.json ${x.status}`); return x.json(); }),
    fetch(`${base}scene.bin`).then((x) => { if (!x.ok) throw new Error(`scene.bin ${x.status}`); return x.arrayBuffer(); }),
  ]);
  return { scene: parseScene(meta, bin), base };
}
