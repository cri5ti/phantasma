// The script's storyboard as files: the clips of the storyboard's comps (the times of every line, action block, label and picture) live
// beside the text they follow, one file per chapter: <project>/script/fountain/<chapter folder>/storyboard.json
//   { v: 2, comps: [ { comp: "<a comp's id>", layers: [ …its layers… ] }, … ] }
// The storyboard is a comp per scene (`storyboard.scene` = the scene's node: core/storyboardScenes.ts) and a master that plays them one
// after another. A scene's comp has all its clips in the file of the chapter its scene is in; phantasma.json keeps every comp itself
// (id, name, tracks, duration, settings) without those clips, and the master whole (its clips are just the scenes in a row). Like the
// boards (boardFiles.ts) the editor does not know: `cut` takes the layers out when the project is written, `join` puts them back when it
// is read. A scene whose node is not in a chapter folder yet stays inline. A chapter with no clips has no file; when a chapter folder is
// renamed its file is found where it is (every folder is read) and put in the new folder by the next write.
// Before scenes had comps of their own the storyboard was one comp, its file `{ comp, layers }`: still read (the editor cuts that comp into
// scenes on its first change) and, while it is that one comp, still cut the old way: a clip of the script by its node, a picture by the
// clip it followed, else by its time.
import fs from 'node:fs';
import path from 'node:path';
import { isPicture } from '../src/core/storyboardPics';

export const STORYBOARD_FILE = 'storyboard.json';
const SEG = /^[^./\\][^/\\]{0,120}$/;

type Json = Record<string, any>;
interface Part { comp: string; layers: Json[] }
interface OnDisk { rel: string; parts: Part[] }

const isSb = (c: any) => !!c && c.kind === 'storyboard' && Array.isArray(c.layers) && typeof c.id === 'string';

export function storyboardFiles(project: string) {
  const fountain = path.join(project, 'script', 'fountain');
  const indexFile = path.join(project, 'script', 'script.json');

  /** the chapter folder of every node, from the index (null: no index, or no node is in a folder) */
  function folders(): Map<string, string> | null {
    let idx: any;
    try { idx = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { return null; }
    const out = new Map<string, string>();
    for (const [id, stem] of Object.entries(idx?.files ?? {})) {
      if (typeof stem !== 'string' || !stem.includes('/')) continue;
      const dir = stem.split('/')[0];
      if (SEG.test(dir) && fs.existsSync(path.join(fountain, dir))) out.set(id, dir);
    }
    return out.size ? out : null;
  }

  /** the storyboard files on disk, by folder name order */
  function onDisk(): OnDisk[] {
    if (!fs.existsSync(fountain)) return [];
    const out: OnDisk[] = [];
    for (const e of fs.readdirSync(fountain, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || !SEG.test(e.name)) continue;
      const f = path.join(fountain, e.name, STORYBOARD_FILE);
      if (!fs.existsSync(f)) continue;
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        const parts: Part[] = Array.isArray(j?.comps)
          ? j.comps.filter((x: any) => x && typeof x.comp === 'string' && Array.isArray(x.layers))
          : j && typeof j.comp === 'string' && Array.isArray(j.layers) ? [{ comp: j.comp, layers: j.layers }] : [];
        out.push({ rel: `${e.name}/${STORYBOARD_FILE}`, parts });
      } catch { /* unreadable: left alone, not joined */ }
    }
    return out;
  }

  /** the project as the editor has it: the chapters' clips back in the storyboard comp (a clip also kept inline: the inline one, it is the newer) */
  function join(p: Json): Json {
    const files = onDisk();
    if (!files.length || !Array.isArray(p?.comps)) return p;
    return {
      ...p,
      comps: p.comps.map((c: Json) => {
        const mine = files.flatMap((f) => f.parts).filter((x) => x.comp === c.id);
        if (!mine.length || !isSb(c)) return c;
        const have = new Set(c.layers.map((l: Json) => l?.id));
        const more = mine.flatMap((x) => x.layers).filter((l) => l && typeof l.id === 'string' && !have.has(l.id));
        return { ...c, layers: [...more, ...c.layers] };
      }),
    };
  }

  /** the project without the chapters' clips, and the files those become (folder/storyboard.json → text; null: the file goes) */
  function cut(p: Json): { rest: Json; files: Map<string, string | null> } {
    const files = new Map<string, string | null>();
    const stale = () => { for (const f of onDisk()) files.set(f.rel, null); };
    const sbs: Json[] = Array.isArray(p?.comps) ? p.comps.filter(isSb) : [];
    const dirs = folders();
    if (!sbs.length || !dirs) { if (sbs.length) stale(); return { rest: p, files }; } // nothing to cut by: all inline, no file left to disagree
    const by = new Map<string, Map<string, Json[]>>(); // folder → comp id → layers
    const cutIds = new Map<string, Set<string>>(); // comp id → its layers that went to a file
    const put = (dir: string, comp: string, l: Json) => {
      const m = by.get(dir) ?? by.set(dir, new Map()).get(dir)!;
      (m.get(comp) ?? m.set(comp, []).get(comp)!).push(l);
      (cutIds.get(comp) ?? cutIds.set(comp, new Set()).get(comp)!).add(l.id);
    };
    for (const comp of sbs) {
      const node = comp.storyboard?.scene;
      if (typeof node === 'string') {
        // a scene's comp: all of it, in its chapter's file
        const dir = dirs.get(node);
        if (dir) for (const l of comp.layers) if (l && typeof l.id === 'string') put(dir, comp.id, l);
        continue;
      }
      if (!comp.layers.some((l: Json) => l?.script) || comp.layers.some((l: Json) => l?.track === 'sb_seq')) continue; // the master: the scenes in a row (and the person's own clips), inline
      // the storyboard of one comp (before scenes had their own)
      const where = new Map<string, string>(); // layer id → folder
      const span = new Map<string, [number, number]>();
      for (const l of comp.layers) {
        const dir = l?.script?.node ? dirs.get(l.script.node) : undefined;
        if (!dir || typeof l.id !== 'string') continue;
        where.set(l.id, dir);
        const sp = span.get(dir);
        span.set(dir, sp ? [Math.min(sp[0], l.start), Math.max(sp[1], l.end)] : [l.start, l.end]);
      }
      const order = [...span.entries()].sort((a, b) => a[1][0] - b[1][0]);
      for (const l of comp.layers) {
        if (!l || typeof l.id !== 'string' || where.has(l.id) || l.script || !isPicture(l) || !order.length) continue;
        let dir = typeof l.anchor === 'string' ? where.get(l.anchor) : undefined;
        if (!dir) { dir = order[0][0]; for (const [d, [a]] of order) if (a <= l.start + 1e-6) dir = d; }
        where.set(l.id, dir);
      }
      for (const l of comp.layers) { const d = where.get(l?.id); if (d) put(d, comp.id, l); }
    }
    for (const f of onDisk()) files.set(f.rel, null);
    for (const [d, m] of by) files.set(`${d}/${STORYBOARD_FILE}`, JSON.stringify({ v: 2, comps: [...m].map(([comp, layers]) => ({ comp, layers })) }, null, 1));
    const rest = { ...p, comps: p.comps.map((c: Json) => { const gone = isSb(c) ? cutIds.get(c.id) : undefined; return gone ? { ...c, layers: c.layers.filter((l: Json) => !gone.has(l?.id)) } : c; }) };
    return { rest, files };
  }

  /** write what `cut` made: changed files are replaced, the others stay; a file that is not wanted any more goes */
  function flush(files: Map<string, string | null>) {
    for (const [rel, text] of files) {
      const f = path.join(fountain, rel);
      if (text === null) { if (fs.existsSync(f)) fs.unlinkSync(f); continue; }
      if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text) continue;
      fs.writeFileSync(f + '.tmp', text);
      fs.renameSync(f + '.tmp', f);
    }
  }

  return {
    join,
    cut,
    /** cut and write: the project to put in phantasma.json */
    save(p: Json): Json {
      const { rest, files } = cut(p);
      // a file that is wanted again is not a deletion: `cut` marks every existing file for deletion first, then the wanted ones replace the mark
      flush(files);
      return rest;
    },
  };
}
