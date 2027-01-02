// What the files of generated results are called when the request names them (GenSpec.name): that name, in ideas/, unless a
// picture or clip of the project has it already — then with a few random characters.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mediaOnDisk } from './mediaFolders';

/** the file name (in ideas/) for `data` under `name` (already cleaned: core/gen.ts mediaName) */
export function namedFile(project: string, name: string, ext: string, data: Buffer): string {
  const same = path.join(project, 'ideas', `${name}.${ext}`);
  if (fs.existsSync(same) && fs.readFileSync(same).equals(data)) return `${name}.${ext}`; // the same result, fetched again
  const taken = new Set(mediaOnDisk(project).map((f) => path.parse(f).name.toLowerCase()));
  const walk = (dir: string) => {
    let list: fs.Dirent[];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) if (e.isDirectory()) walk(path.join(dir, e.name)); else taken.add(path.parse(e.name).name.toLowerCase());
  };
  walk(path.join(project, 'ideas'));
  walk(path.join(project, 'boards'));
  let stem = name;
  while (taken.has(stem.toLowerCase())) stem = `${name}-${crypto.randomBytes(2).toString('hex')}`;
  return `${stem}.${ext}`;
}
