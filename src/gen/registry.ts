import { SHAPES } from './shapes';
import type { GenDef } from './types';
import { VISUALIZERS } from './visualizers';
import { lyricsGen } from './lyricsText';
import { blockGen, dialogueGen } from './dialogue';
import { particles } from './particles';
import { imageGen } from './image';
import { facesGen } from './faces';
import { meshGen } from './mesh';
import { bgFadeGen } from './bgfade';
import { isShaderId, libraryShaders, shaderGen, shortId } from './userShaders';
import { isRigId, rigGen } from './rig';
import { isScriptId, loadedScripts, scriptGen } from './scriptGen';
import { scene3dGen } from './scene3d';
import { htmlGen, isHtmlId, knownHtmlGens } from './htmlGen';

// To add a visualizer: write a GenDef (params + draw) and append it here. The editor picks it up automatically.
// Shader generators ("shader:<file>") are GLSL files — the library in mvgen/shaders or the project's — see userShaders.ts;
// skeleton layers ("rig:<file>") are rig JSON files, likewise (see rig.ts).
export const GENERATORS: GenDef[] = [...VISUALIZERS, ...SHAPES, imageGen, facesGen, meshGen, bgFadeGen, lyricsGen, dialogueGen, blockGen, scene3dGen, particles];

const byId = new Map(GENERATORS.map((g) => [g.id, g]));

export function getGen(id: string | undefined): GenDef | undefined {
  if (isShaderId(id)) return shaderGen(id);
  if (isRigId(id)) return rigGen(id);
  if (isScriptId(id)) return scriptGen(id);
  if (isHtmlId(id)) return htmlGen(id);
  return id ? byId.get(id) : undefined;
}

/** the built-in generators, the library's shader generators and every script generator (once loaded), the shaders under their short ids where they have one */
export function allGenerators(): GenDef[] {
  return [...GENERATORS, ...libraryShaders().filter((s) => s.generator).map((s) => ({ ...s.def, id: shortId(s.file) ?? s.def.id })), ...loadedScripts().map((s) => s.def), ...knownHtmlGens()];
}
