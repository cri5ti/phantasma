// Shader files on disk: the project's shaders/ and the library in mvgen/shaders (see src/gen/userShaders.ts).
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

/** the library's sources by path, as a render takes them (MVProps.shaderLib) */
export const readLibrary = (root: string): Record<string, string> => {
  const dir = path.join(root, 'shaders');
  return Object.fromEntries(listShaders(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
};
