// The Plan's boards as folders: <project>/boards/<name>/board.json, with the board's pictures, clips and sounds beside it, and a page (a
// board a card opens) in a folder inside the board that holds it — boards/ideas/board.json, boards/ideas/shot-list/board.json — so the
// folders are the Plan's tree. A board file is { id, name, board: cards, nested?, global?, local?, layout?, mediaDir? }: the board as it is in the Project,
// its id inside, so a rename or a move of its folder never loses whose it is.
// The Project in the editor is unchanged: this module cuts the boards out of phantasma.json when it is written (`save`) and puts them
// back when it is read (`join`). phantasma.json keeps `plan.boards: [{id}]` (the order), `plan.main: {}` and the rest of the plan
// (order, flow, the timeline's sections). A board file it does not list is a board all the same (added by hand, restored from _backup/boards/deleted/);
// a project that still holds its boards inline is read as it is and cut into folders by the next write.
//
// Pictures: an upload or a result lands in ideas/ (the inbox: the editor puts its path on a card). The next write FILES every picture a
// board shows: into that board's folder when one board shows it; into boards/_shared/ when cards on several boards show it (a copy).
// A picture that something outside the boards names (a clip, the lyrics…) stays where it is. A renamed board (or a page whose card was
// renamed or moved) has its folder renamed, pictures with it. Every path that moved is rewritten in the cards, and remembered
// (_phantasma/board-moves.json) so an old path still finds its file (`moved`): an editor page that has not heard yet, a saved plan
// version, the AI chat. Nothing is deleted for good: a board that is gone moves to _backup/boards/deleted/ (its pictures stay in its folder), a
// file about to be overwritten is copied to _backup/boards/ first (at most one per file per minute, 300 kept). How many backups, and how
// long deleted boards are kept: Settings → Project → Storage → Keep (server/retention.ts).
// Layout of what a board is: design/plan.md
import fs from 'node:fs';
import path from 'node:path';
import { assetPathsIn, rewriteAssetsIn } from '../src/core/assets';
import { boardsOf, MAIN } from '../src/core/plan';
import { slugOf } from '../src/core/script';
import { BACKUP_DIR, WORK_DIR } from './layout';
import { always, dropDeleted, keepBoardBackups } from './retention';

export const BOARDS_DIR = 'boards';
export const SHARED = `${BOARDS_DIR}/_shared`;
const FILE = 'board.json';
const SEG = /^[^./\\][^/\\]{0,120}$/;

type Json = Record<string, any>;
interface OnDisk { id: string; rel: string; text: string }

/** is a plan board something that can be a file: an object with an id and its cards */
const isBoard = (b: any): boolean => !!b && typeof b === 'object' && typeof b.id === 'string' && b.id !== '' && Array.isArray(b.board);

/** has the project's plan any board inline (a project from before the boards were files) */
export function inline(project: Json): boolean {
  const pl = project?.plan;
  return !!pl && (Array.isArray(pl.main?.board) || (Array.isArray(pl.boards) && pl.boards.some((b: any) => Array.isArray(b?.board))));
}

/** the folder (from the project folder) of every board: top level `boards/<name>`, a page inside the folder of the board that holds it */
export function boardDirs(project: Json): Map<string, string> {
  const refs = boardsOf(project as any); // display order: a page after the card that opens it, so its parent has its folder already
  const out = new Map<string, string>();
  const used = new Map<string, Set<string>>();
  const put = (id: string, name: string, dir: string) => {
    const u = used.get(dir) ?? used.set(dir, new Set()).get(dir)!;
    const base = slugOf(name) || slugOf(id) || 'board';
    let stem = base;
    for (let n = 2; u.has(stem.toLowerCase()); n++) stem = `${base}-${n}`;
    u.add(stem.toLowerCase());
    out.set(id, `${dir}/${stem}`);
  };
  for (const r of refs) put(r.id, r.name, r.parent && out.has(r.parent) ? out.get(r.parent)! : BOARDS_DIR);
  // boards no root reaches (pages that hold each other's cards): at the top, so none is left without a folder
  for (const b of [{ id: MAIN, name: 'Ideas' }, ...(project.plan?.boards ?? [])]) if (b && typeof b.id === 'string' && !out.has(b.id)) put(b.id, b.name ?? b.id, BOARDS_DIR);
  return out;
}

/** the project without its boards' cards, and the boards as the files they become (by id) */
export function split(project: Json): { rest: Json; boards: Map<string, Json> } {
  const boards = new Map<string, Json>();
  const pl = project?.plan;
  if (!pl || typeof pl !== 'object') return { rest: project, boards };
  const plan: Json = { ...pl };
  if (isBoard({ id: MAIN, board: pl.main?.board })) {
    const { mainName, mainGlobal, mainLocal, mainLayout, mainMediaDir, ...keep } = plan;
    boards.set(MAIN, { id: MAIN, name: typeof mainName === 'string' && mainName ? mainName : 'Ideas', ...(mainGlobal ? { global: true } : {}), ...(mainLocal ? { local: true } : {}), ...(mainLayout ? { layout: mainLayout } : {}), ...(mainMediaDir ? { mediaDir: mainMediaDir } : {}), board: pl.main.board });
    Object.keys(plan).forEach((k) => delete plan[k]);
    Object.assign(plan, keep, { main: {} });
  }
  if (Array.isArray(pl.boards)) plan.boards = pl.boards.map((b: any) => (isBoard(b) && !boards.has(b.id) ? (boards.set(b.id, b), { id: b.id }) : b)); // a board that cannot be a file stays where it is
  return { rest: { ...project, plan }, boards };
}

/** the project with the boards put back in; `files`: board files by id */
export function join(rest: Json, files: Map<string, Json>): Json {
  const pl = rest?.plan;
  if (!pl || typeof pl !== 'object') return rest;
  const plan: Json = { ...pl };
  const used = new Set<string>();
  const main = files.get(MAIN);
  if (main && (pl.main === undefined || (pl.main && !Array.isArray(pl.main.board)))) {
    used.add(MAIN);
    plan.main = { board: main.board };
    if (main.name && main.name !== 'Ideas') plan.mainName = main.name;
    if (main.global) plan.mainGlobal = true;
    if (main.local) plan.mainLocal = true;
    if (main.layout) plan.mainLayout = main.layout;
    if (main.mediaDir) plan.mainMediaDir = main.mediaDir;
  } else if (pl.main && !Array.isArray(pl.main.board)) plan.main = { board: [] }; // listed, but its file is gone
  const listed: Json[] = Array.isArray(pl.boards) ? pl.boards : [];
  const boards: Json[] = [];
  for (const b of listed) {
    if (isBoard(b)) { boards.push(b); continue; } // inline: not cut out yet
    const f = b && typeof b.id === 'string' ? files.get(b.id) : undefined;
    if (f) { used.add(b.id); boards.push(f); } // else: the file is gone, and so is the board (it is in _backup/boards/deleted/ if the app moved it)
  }
  for (const [id, f] of files) if (!used.has(id) && id !== MAIN && !listed.some((b) => b?.id === id)) boards.push(f); // a file nobody lists
  plan.boards = boards;
  return { ...rest, plan };
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const tidy = (rel: string) => rel.slice(BOARDS_DIR.length + 1).replace(/\//g, '-').replace(/\.json$/, '');
const dirOfFile = (rel: string) => rel.slice(0, rel.lastIndexOf('/'));
const baseOf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);

export function boardFiles(project: string) {
  const dir = path.join(project, BOARDS_DIR);
  const backups = path.join(project, BACKUP_DIR, 'boards');
  const trash = path.join(backups, 'deleted');
  const movesFile = path.join(project, WORK_DIR, 'board-moves.json');
  const abs = (rel: string) => path.join(project, rel);

  // ---- where things went -------------------------------------------------------------------------------------------
  /** [from, to]: a file (`ideas/x.png`) or a folder (`boards/old/`), newest last */
  let moves: [string, string][] | null = null;
  const loadMoves = (): [string, string][] => (moves ??= (() => { try { const j = JSON.parse(fs.readFileSync(movesFile, 'utf8')); return Array.isArray(j?.moves) ? j.moves.filter((m: any) => Array.isArray(m) && typeof m[0] === 'string' && typeof m[1] === 'string') : []; } catch { return []; } })());
  function remember(list: [string, string][]) {
    if (!list.length) return;
    const all = [...loadMoves(), ...list].slice(-5000);
    moves = all;
    fs.mkdirSync(path.dirname(movesFile), { recursive: true });
    fs.writeFileSync(movesFile + '.tmp', JSON.stringify({ v: 1, moves: all }));
    fs.renameSync(movesFile + '.tmp', movesFile);
  }
  const isFile = (rel: string) => { try { return fs.statSync(abs(rel)).isFile(); } catch { return false; } };
  /** the file a project path names now: itself, or where it was moved to (the last answer of a chain of moves); null when nothing is there */
  function moved(rel: string): string | null {
    for (let i = 0; i < 12; i++) {
      if (isFile(rel)) return rel;
      let best: [string, string] | undefined;
      for (const m of loadMoves()) if ((m[0] === rel || (m[0].endsWith('/') && rel.startsWith(m[0]))) && (!best || m[0].length >= best[0].length)) best = m;
      if (!best || best[0] === best[1]) return null;
      rel = best[1] + (best[0].endsWith('/') ? rel.slice(best[0].length) : '');
    }
    return null;
  }

  // ---- what is on disk -----------------------------------------------------------------------------------------------
  /** every board file: a `.json` under boards/ with an id and cards (dot folders are not looked in; the first of two files with one id is the board) */
  function scan(): { files: Map<string, OnDisk>; extra: OnDisk[] } {
    const files = new Map<string, OnDisk>();
    const extra: OnDisk[] = [];
    const walk = (rel: string, depth: number) => {
      const d = abs(rel);
      if (!fs.existsSync(d) || depth > 12) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (e.name.startsWith('.') || !SEG.test(e.name)) continue;
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) { walk(r, depth + 1); continue; }
        if (!e.name.endsWith('.json')) continue;
        let text = '', j: any;
        try { text = fs.readFileSync(abs(r), 'utf8'); j = JSON.parse(text); } catch { continue; }
        if (!isBoard(j)) continue;
        const f = { id: j.id as string, rel: r, text };
        if (files.has(f.id)) extra.push(f); else files.set(f.id, f);
      }
    };
    walk(BOARDS_DIR, 0);
    return { files, extra };
  }

  function backup(rel: string, old: string) {
    fs.mkdirSync(backups, { recursive: true });
    const b = path.join(backups, `${tidy(rel)}-${stamp()}.json`);
    if (!fs.existsSync(b)) fs.writeFileSync(b, old);
    keepBoardBackups(project); // the newest kept (files only: deleted/ is a folder in there)
  }
  function toTrash(rel: string) {
    if (!fs.existsSync(abs(rel))) return;
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(abs(rel), path.join(trash, `${tidy(rel)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`));
    always(project, 'deleted', dropDeleted);
  }
  /** folders with nothing left in them go (a .DS_Store does not count) */
  function prune(rel = BOARDS_DIR) {
    if (!fs.existsSync(abs(rel))) return;
    for (const e of fs.readdirSync(abs(rel), { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      prune(`${rel}/${e.name}`);
      if (!fs.readdirSync(abs(`${rel}/${e.name}`)).filter((f) => f !== '.DS_Store').length) fs.rmSync(abs(`${rel}/${e.name}`), { recursive: true, force: true });
    }
  }
  /** move files all at once (a swap works): out of the way first, then to their places. Returns the ones that moved */
  function relocate(list: { from: string; to: string }[]): { from: string; to: string }[] {
    const froms = new Set(list.map((m) => m.from));
    const ok = list.filter((m) => m.from !== m.to && fs.existsSync(abs(m.from)) && (!fs.existsSync(abs(m.to)) || froms.has(m.to)));
    const tmp = (i: number) => path.join(dir, `.moving-${i}.tmp`);
    if (ok.length) fs.mkdirSync(dir, { recursive: true });
    ok.forEach((m, i) => fs.renameSync(abs(m.from), tmp(i)));
    ok.forEach((m, i) => { fs.mkdirSync(path.dirname(abs(m.to)), { recursive: true }); fs.renameSync(tmp(i), abs(m.to)); });
    return ok;
  }

  return {
    moved,

    /** the project as the editor holds it: boards back in */
    join(rest: Json): Json {
      const { files } = scan();
      return join(rest, new Map([...files].map(([id, f]) => [id, JSON.parse(f.text) as Json])));
    },

    /** write the project's boards to their folders: boards that were renamed or moved take their folder (and pictures) along, the pictures
     *  the boards show are filed. Returns the project without its boards (the caller writes it), the whole project as it must now be held
     *  (paths rewritten), and the paths that changed (the editor follows them). */
    save(project: Json): { rest: Json; whole: Json; remap: [string, string][] } {
      const { rest: rest0, boards } = split(project);
      if (!boards.size) return { rest: rest0, whole: project, remap: [] };
      const dirs = boardDirs(project);
      const { files, extra } = scan();
      const log: [string, string][] = [];

      // boards that are gone, copies of a board's file
      const want = new Map([...boards.keys()].map((id) => [id, `${dirs.get(id)}/${FILE}`]));
      for (const [id, f] of files) if (!want.has(id)) toTrash(f.rel);
      for (const f of extra) toTrash(f.rel);

      // renamed or moved boards: the file, and the files beside it (its pictures)
      const mv: { from: string; to: string }[] = [];
      const dirMoves: [string, string][] = [];
      for (const [id, to] of want) {
        const f = files.get(id);
        if (!f || f.rel === to) continue;
        mv.push({ from: f.rel, to });
        if (baseOf(f.rel) === FILE) { // a folder of its own: what is beside it goes along (its page folders are other boards: their own moves)
          const from = dirOfFile(f.rel), into = dirOfFile(to);
          for (const e of fs.readdirSync(abs(from), { withFileTypes: true })) if (e.isFile() && e.name !== FILE && !e.name.startsWith('.')) mv.push({ from: `${from}/${e.name}`, to: `${into}/${e.name}` });
          if (from !== into) dirMoves.push([`${from}/`, `${into}/`]);
        }
      }
      for (const m of mv) if (baseOf(m.to) === FILE && fs.existsSync(abs(m.to)) && !mv.some((x) => x.from === m.to)) toTrash(m.to); // a board file nobody listed is in the way: kept in _backup/boards/deleted/
      relocate(mv);

      // the paths the boards (and the rest of the project) name: the ones that moved are followed
      remember(dirMoves);
      const follow = new Map<string, string>();
      const resolve = (p: string) => { if (!follow.has(p)) follow.set(p, moved(p) ?? p); return follow.get(p)!; };
      const same = (p: string) => { const q = resolve(p); return q === p ? undefined : q; };
      let objs = new Map([...boards].map(([id, b]) => [id, rewriteAssetsIn(b, same)]));
      const rest = rewriteAssetsIn(rest0, same);
      for (const [p, q] of follow) if (p !== q) log.push([p, q]);

      // filing: a picture a board shows goes to that board's folder; shown by cards on several boards, to boards/_shared/
      const outside = assetPathsIn(rest);
      const shown = new Map<string, Set<string>>();
      // (naming the picture it was cut from is not showing it)
      const shows = (b: Json) => ({ ...b, board: b.board.map((c: any) => (c?.derived ? { ...c, derived: undefined } : c)) });
      for (const [id, b] of objs) for (const p of assetPathsIn(shows(b))) (shown.get(p) ?? shown.set(p, new Set()).get(p)!).add(id);
      const ownerOf = new Map([...dirs].map(([id, d]) => [d, id]));
      const file: { from: string; to: string }[] = [];
      for (const [p, ids] of shown) {
        if (outside.has(p) || p.startsWith(`${SHARED}/`) || !isFile(p)) continue;
        const home = ownerOf.get(dirOfFile(p)); // the board whose folder it is in (none: it is in the inbox)
        let to: string | null = null;
        if (ids.size > 1) to = `${SHARED}/${baseOf(p)}`;
        else { const only = [...ids][0]; if (home !== only) to = `${dirs.get(only)}/${baseOf(p)}`; }
        if (to && to !== p && !fs.existsSync(abs(to))) file.push({ from: p, to });
      }
      const filed = relocate(file);
      if (filed.length) {
        const to = new Map(filed.map((m) => [m.from, m.to]));
        objs = new Map([...objs].map(([id, b]) => [id, rewriteAssetsIn(b, (p) => to.get(p))]));
        for (const m of filed) log.push([m.from, m.to]);
        remember(filed.map((m) => [m.from, m.to]));
      }

      // the boards' files
      for (const [id, rel] of want) {
        const text = JSON.stringify(objs.get(id), null, 1);
        const old = files.get(id)?.text;
        if (old === text) continue;
        if (old !== undefined) backup(rel, old);
        fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
        fs.writeFileSync(abs(rel) + '.tmp', text);
        fs.renameSync(abs(rel) + '.tmp', abs(rel));
      }
      prune();
      return { rest, whole: join(rest, objs), remap: log };
    },
  };
}

/** where a project path is now when it moved (a picture filed in its board's folder…); the path itself when nothing says so */
export const movedPath = (project: string, rel: string) => boardFiles(project).moved(rel.replace(/^\/+/, '')) ?? rel;

/** the project file as the editor will see it: boards joined (for what reads phantasma.json outside the editor's own load) */
export function readProjectFile(project: string, file: string): Json | null {
  let raw: Json;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  return raw?.plan ? boardFiles(project).join(raw) : raw;
}
