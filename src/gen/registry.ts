import { SHADERS } from './shaders';
import { SHAPES } from './shapes';
import type { GenDef } from './types';
import { VISUALIZERS } from './visualizers';
import { lyricsGen } from './lyricsText';
import { particles } from './particles';
import { imageGen } from './image';
import { facesGen } from './faces';
import { meshGen } from './mesh';
import { faceMorphGen } from './facemorph';
import { bgFadeGen } from './bgfade';
import { isSceneId, sceneGen } from './scene';
import { isRigId, rigGen } from './rig';

// To add a visualizer: write a GenDef (params + draw) and append it here. The editor picks it up automatically.
// Scene layers ("scene:<file>") are GLSL files in the project folder, resolved on demand (see scene.ts);
// skeleton layers ("rig:<file>") are rig JSON files, likewise (see rig.ts).
export const GENERATORS: GenDef[] = [...VISUALIZERS, ...SHADERS, ...SHAPES, imageGen, facesGen, meshGen, faceMorphGen, bgFadeGen, lyricsGen, particles];

const byId = new Map(GENERATORS.map((g) => [g.id, g]));

export function getGen(id: string | undefined): GenDef | undefined {
  if (isSceneId(id)) return sceneGen(id);
  if (isRigId(id)) return rigGen(id);
  return id ? byId.get(id) : undefined;
}
