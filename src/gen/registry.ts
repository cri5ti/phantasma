import { SHAPES } from './shapes';
import type { GenDef } from './types';
import { VISUALIZERS } from './visualizers';
import { lyricsGen } from './lyricsText';
import { particles } from './particles';
import { imageGen } from './image';
import { facesGen } from './faces';
import { meshGen } from './mesh';
import { bgFadeGen } from './bgfade';
import { isShaderId, libraryShaders, shaderGen, shortId } from './userShaders';
import { isRigId, rigGen } from './rig';

// To add a visualizer: write a GenDef (params + draw) and append it here. The editor picks it up automatically.
// Shader generators ("shader:<file>") are GLSL files — the library in mvgen/shaders or the project's — see userShaders.ts;
// skeleton layers ("rig:<file>") are rig JSON files, likewise (see rig.ts).
export const GENERATORS: GenDef[] = [...VISUALIZERS, ...SHAPES, imageGen, facesGen, meshGen, bgFadeGen, lyricsGen, particles];

const byId = new Map(GENERATORS.map((g) => [g.id, g]));

export function getGen(id: string | undefined): GenDef | undefined {
  if (isShaderId(id)) return shaderGen(id);
  if (isRigId(id)) return rigGen(id);
  return id ? byId.get(id) : undefined;
}

/** the built-in generators and the library's shader generators (once loaded), these under their short ids where they have one */
export function allGenerators(): GenDef[] {
  return [...GENERATORS, ...libraryShaders().filter((s) => s.generator).map((s) => ({ ...s.def, id: shortId(s.file) ?? s.def.id }))];
}
