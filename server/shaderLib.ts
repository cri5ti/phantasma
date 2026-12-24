// Shader and script-generator files on disk: the project's shaders/ and generators/ and the library's in mvgen/ (see src/gen/userShaders.ts, scriptGen.ts).
import fs from 'node:fs';
import path from 'node:path';

/** the GLSL files under `dir`, any depth, relative to it */
export function listShaders(dir: string, rel = ''): string[] {
  const at = path.join(dir, rel);
  if (!fs.existsSync(at)) return [];
  return fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name.startsWith('.')) return [];
    return e.isDirectory() ? listShaders(dir, r) : /\.(frag|glsl)$/i.test(e.name) ? [r] : [];
  }).sort();
}

/** the script generators (.js) under `dir`, any depth, relative to it */
export function listGenerators(dir: string, rel = ''): string[] {
  const at = path.join(dir, rel);
  if (!fs.existsSync(at)) return [];
  return fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name.startsWith('.')) return [];
    return e.isDirectory() ? listGenerators(dir, r) : /\.m?js$/i.test(e.name) ? [r] : [];
  }).sort();
}
