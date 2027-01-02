// Brings project folders to the current format, version PROJECT_VERSION (server/layout.ts, design/architecture.md §3).
// The server runs it when a project of an older version is opened (server/projectApi.ts prepare); it can be run by hand too.
//   mv.project.json                  → phantasma.json        (stamped with the version; when both exist, mv.project.json goes to _backup/project/)
//   footage/                         → media/                (the default media folder; every path naming it is rewritten)
//   _phantasma/media.json            → media.json            (the media list: the ids the clips use)
//   _phantasma/flow/                 → derived/optical-flow/
//   _phantasma/daw/baked/            → <first media folder>/audio/baked/
//   _phantasma/clipaudio/            → <first media folder>/clips/
//   _phantasma/backups/              → _backup/project/, _backup/boards/, _backup/scripts/ (+ mv.project.before-*.json → _backup/project/)
//   audio/                           → <first media folder>/audio/   (version 3: sounds are media like the rest, in any sub-folder)
//   boards/.trash/, script/.trash/   → _backup/boards/deleted/, _backup/scripts/deleted/
//   _phantasma/analysis/ files keyed by a footage/ path are renamed to their media/ key
// Safe to run again: what has moved already is left alone, and paths an old editor tab saved back are fixed again.
// Stop phantasma first (an open editor tab would save its old paths over the project).
// usage: node scripts/migrate-layout.mjs <project folder | folder of projects> [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AUDIO_EXT, BACKUP_DIR, FLOW_DIR, LEGACY_PROJECT_FILE, MEDIA_FILE, PROJECT_FILE, PROJECT_VERSION, WORK, projectFileIn } from './lib.mjs';

const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run');
const target = path.resolve(argv.find((a) => !a.startsWith('--')) ?? '.');
const isProject = (d) => fs.existsSync(projectFileIn(d));
const projects = isProject(target)
  ? [target]
  : fs.readdirSync(target, { withFileTypes: true }).filter((e) => e.isDirectory() && isProject(path.join(target, e.name))).map((e) => path.join(target, e.name)).sort();
if (!projects.length) throw new Error(`no project folder (with ${PROJECT_FILE} or ${LEGACY_PROJECT_FILE}) at ${target}`);

const OLD_MEDIA = 'footage', NEW_MEDIA = 'media';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const OLD_AUDIO = 'audio', STEMS_FILE = 'stems.json';
const SOUND = AUDIO_EXT.map((e) => e.slice(1)).join('|');
const isDir = (a) => { try { return fs.statSync(a).isDirectory(); } catch { return false; } };

for (const dir of projects) {
  const notes = [];
  const say = (s) => notes.push(s);
  const abs = (r) => path.join(dir, r);
  const has = (r) => fs.existsSync(abs(r));
  /** [from, to] prefixes of project paths; exact files first (a name that was taken), then folders */
  const exact = new Map();
  const prefixes = [];

  const move = (from, to) => {
    say(`move ${from} → ${to}`);
    if (dry) return;
    fs.mkdirSync(path.dirname(abs(to)), { recursive: true });
    fs.renameSync(abs(from), abs(to));
  };
  /** every entry of folder `from` into folder `to` (made when needed); a name taken there gets a free one; `from` goes when empty */
  const moveAll = (from, to, onRename) => {
    if (!from || !to) throw new Error('moveAll: a folder inside the project, please');
    if (!isDir(abs(from))) return;
    for (const e of fs.readdirSync(abs(from), { withFileTypes: true })) {
      if (e.name === '.DS_Store') { if (!dry) fs.rmSync(abs(`${from}/${e.name}`), { force: true }); continue; }
      let name = e.name;
      if (has(`${to}/${name}`)) {
        if (e.isDirectory() && isDir(abs(`${to}/${name}`))) { moveAll(`${from}/${name}`, `${to}/${name}`, onRename); continue; }
        const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
        for (let i = 2; has(`${to}/${name}`); i++) name = `${stem}-${i}${ext}`;
        onRename?.(`${from}/${e.name}`, `${to}/${name}`);
      }
      move(`${from}/${e.name}`, `${to}/${name}`);
    }
    if (!dry && isDir(abs(from)) && !fs.readdirSync(abs(from)).length) fs.rmdirSync(abs(from));
  };

  // ---- the project file: read before anything moves, then mv.project.json → phantasma.json ----
  const projFrom = path.basename(projectFileIn(dir));
  const project = readJson(abs(projFrom));
  if (!project) { console.log(`\n${path.basename(dir)}: ⚠ ${projFrom} does not parse — skipped`); continue; }
  const version = Number(project.version) || 1;
  if (version > PROJECT_VERSION) { console.log(`\n${path.basename(dir)}: ⚠ version ${version} is newer than this phantasma's (${PROJECT_VERSION}) — skipped`); continue; }
  if (projFrom === LEGACY_PROJECT_FILE) move(LEGACY_PROJECT_FILE, PROJECT_FILE);
  else if (has(LEGACY_PROJECT_FILE)) {
    // both: phantasma.json is the one the editor reads and saves; the other is kept aside (an older phantasma may have saved it since)
    const newer = fs.statSync(abs(LEGACY_PROJECT_FILE)).mtimeMs > fs.statSync(abs(PROJECT_FILE)).mtimeMs;
    say(`both ${PROJECT_FILE} and ${LEGACY_PROJECT_FILE}${newer ? ` (⚠ ${LEGACY_PROJECT_FILE} is the newer)` : ''}: ${PROJECT_FILE} is kept`);
    move(LEGACY_PROJECT_FILE, `${BACKUP_DIR}/project/mv.project.before-rename-${Date.now()}.json`);
  }
  /** where the project file is now (a dry run moves nothing) */
  const projRel = dry ? projFrom : PROJECT_FILE;
  if (version < PROJECT_VERSION) say(`version ${version} → ${PROJECT_VERSION}`);

  // ---- footage/ → media/ ----
  let renamed = false;
  if (has(OLD_MEDIA) && has(NEW_MEDIA)) say(`⚠ ${OLD_MEDIA}/ and ${NEW_MEDIA}/ both exist: ${OLD_MEDIA}/ is left as it is`);
  else if (has(OLD_MEDIA)) { move(OLD_MEDIA, NEW_MEDIA); renamed = true; }
  const media = renamed || (has(NEW_MEDIA) && !has(OLD_MEDIA));
  if (media) prefixes.push([`${OLD_MEDIA}/`, `${NEW_MEDIA}/`]);
  const fixFolders = (list) => list.map((f) => (media && (f === OLD_MEDIA || f.startsWith(`${OLD_MEDIA}/`)) ? NEW_MEDIA + f.slice(OLD_MEDIA.length) : f));

  // ---- the media folders the project file names ----
  let folders = Array.isArray(project.mediaFolders) ? fixFolders(project.mediaFolders.map(String)) : null;

  // ---- the media list ----
  const oldList = `${WORK}/media.json`;
  let listFrom = MEDIA_FILE;
  if (has(oldList)) {
    // both: a scan by the new code while the old server still ran writes a list from the new default folder (often empty).
    // The longer list is the project's; the other is kept in _backup/
    const count = (r) => (readJson(abs(r))?.media ?? []).length;
    if (!has(MEDIA_FILE)) move(oldList, MEDIA_FILE);
    else {
      const old = count(oldList) > count(MEDIA_FILE);
      const [keep, spare] = old ? [oldList, MEDIA_FILE] : [MEDIA_FILE, oldList];
      say(`both ${oldList} (${count(oldList)} items) and ${MEDIA_FILE} (${count(MEDIA_FILE)}): ${keep} is kept, ${spare} goes to ${BACKUP_DIR}/project/`);
      if (dry) listFrom = keep;
      else {
        fs.mkdirSync(abs(`${BACKUP_DIR}/project`), { recursive: true });
        fs.renameSync(abs(spare), abs(`${BACKUP_DIR}/project/media.before-migration-${Date.now()}.json`));
        if (old) fs.renameSync(abs(oldList), abs(MEDIA_FILE));
      }
    }
    if (dry && !has(MEDIA_FILE)) listFrom = oldList;
  }
  const list = readJson(abs(listFrom))?.media ?? [];

  // the first media folder that is a folder (server/mediaFolders.ts firstMediaDir), after the rename
  const known = folders ?? [...new Set(list.filter((m) => !m.remote && m.src && !/^https?:/.test(m.src)).map((m) => (m.src.includes('/') ? m.src.split('/')[0] : m.src)))].map((f) => (media && f === OLD_MEDIA ? NEW_MEDIA : f));
  const candidates = known.length ? known : [NEW_MEDIA];
  const asNow = (f) => (dry && renamed && (f === NEW_MEDIA || f.startsWith(`${NEW_MEDIA}/`)) ? OLD_MEDIA + f.slice(NEW_MEDIA.length) : f);
  const inOldAudio = (f) => f === OLD_AUDIO || f.startsWith(`${OLD_AUDIO}/`);
  const mediaDir = candidates.find((f) => !inOldAudio(f) && (!has(asNow(f)) || isDir(abs(asNow(f))))) ?? NEW_MEDIA;

  // ---- optical flow ----
  if (isDir(abs(`${WORK}/flow`))) { moveAll(`${WORK}/flow`, FLOW_DIR); }
  prefixes.push([`${WORK}/flow/`, `${FLOW_DIR}/`]);

  // ---- audio the project plays: baked blocks / edits, a clip's own sound ----
  const audioMoves = [[`${WORK}/daw/baked`, `${mediaDir}/audio/baked`], [`${WORK}/clipaudio`, `${mediaDir}/clips`]];
  for (const [from, to] of audioMoves) {
    moveAll(from, to, (a, b) => exact.set(a, b));
    prefixes.push([`${from}/`, `${to}/`]);
  }

  // ---- audio/ → <first media folder>/audio/ ----
  const audioTo = path.posix.basename(mediaDir) === OLD_AUDIO ? mediaDir : `${mediaDir}/${OLD_AUDIO}`;
  /** [from, to] of what got another name, then of the folders in it; the rest is matched by its extension ("audio/mpeg" is no path) */
  const audioRenamed = [], audioDirs = [], moved = [];
  /** a relative link (a locked git-annex file) points from its new place to what it pointed to; one that moved together with its target is left */
  const relink = (from, to) => {
    const st = fs.lstatSync(abs(to));
    if (st.isDirectory()) { for (const n of fs.readdirSync(abs(to))) relink(`${from}/${n}`, `${to}/${n}`); return; }
    if (!st.isSymbolicLink()) return;
    const target = fs.readlinkSync(abs(to));
    if (path.isAbsolute(target) || fs.existsSync(abs(to))) return;
    fs.unlinkSync(abs(to));
    fs.symlinkSync(path.relative(path.dirname(abs(to)), path.resolve(path.dirname(abs(from)), target)), abs(to));
  };
  const there = (r) => { try { fs.lstatSync(abs(r)); return true; } catch { return false; } }; // (also a link to nothing)
  const isStems = (r) => has(`${r}/${STEMS_FILE}`);
  const noteDirs = (from, to) => { audioDirs.push([from, to]); for (const e of fs.readdirSync(abs(from), { withFileTypes: true })) if (e.isDirectory()) noteDirs(`${from}/${e.name}`, `${to}/${e.name}`); };
  const moveAudio = (from, to) => {
    for (const e of fs.readdirSync(abs(from), { withFileTypes: true })) {
      const a = `${from}/${e.name}`;
      if (e.name === '.DS_Store') { if (!dry) fs.rmSync(abs(a), { force: true }); continue; }
      let b = `${to}/${e.name}`;
      if (there(b)) {
        // two folders of one name become one, but a stem audio is one thing: it gets a name of its own, like a file
        if (e.isDirectory() && isDir(abs(b)) && !isStems(a) && !isStems(b)) { audioDirs.push([a, b]); moveAudio(a, b); continue; }
        const ext = e.isDirectory() ? '' : path.extname(e.name), stem = e.name.slice(0, e.name.length - ext.length);
        for (let i = 2; there(b); i++) b = `${to}/${stem}-${i}${ext}`;
        if (!e.isDirectory()) audioRenamed.push([a, b]);
      }
      if (e.isDirectory()) noteDirs(a, b);
      move(a, b);
      moved.push([a, b]);
    }
    if (!dry && !fs.readdirSync(abs(from)).length) fs.rmdirSync(abs(from));
  };
  if (mediaDir !== OLD_AUDIO && isDir(abs(OLD_AUDIO))) {
    moveAudio(OLD_AUDIO, audioTo);
    if (!dry) for (const [a, b] of moved) relink(a, b); // (once all are in place: a link may point to another of them)
    // it was one of the media folders itself, or the project's have no folder that holds it: the media folder it is in now is one
    if (folders) folders = [...new Set([...folders.filter((f) => !inOldAudio(f)), ...(folders.some((f) => audioTo === f || audioTo.startsWith(`${f}/`)) ? [] : [mediaDir])])];
  }

  // ---- backups and deleted files ----
  const B = BACKUP_DIR;
  if (isDir(abs(`${WORK}/backups`))) {
    for (const e of fs.readdirSync(abs(`${WORK}/backups`), { withFileTypes: true })) {
      const from = `${WORK}/backups/${e.name}`;
      if (e.name === '.DS_Store') { if (!dry) fs.rmSync(abs(from), { force: true }); continue; }
      if (e.isDirectory() && e.name === 'boards') moveAll(from, `${B}/boards`);
      else if (e.isDirectory() && e.name === 'script') moveAll(from, `${B}/scripts`);
      else if (e.isFile() && /^(project-.*|mv\.project\..*)\.json$/.test(e.name)) {
        if (has(`${B}/project/${e.name}`)) say(`keep ${from} (${B}/project/${e.name} is there)`);
        else move(from, `${B}/project/${e.name}`);
      } else if (has(`${B}/${e.name}`)) say(`keep ${from} (${B}/${e.name} is there)`);
      else move(from, `${B}/${e.name}`);
    }
    if (!dry && !fs.readdirSync(abs(`${WORK}/backups`)).length) fs.rmdirSync(abs(`${WORK}/backups`));
  }
  if (has(WORK)) {
    for (const n of fs.readdirSync(abs(WORK))) {
      if (/^mv\.project\.before-.*\.json$/.test(n)) {
        if (has(`${B}/project/${n}`)) say(`keep ${WORK}/${n} (${B}/project/${n} is there)`);
        else move(`${WORK}/${n}`, `${B}/project/${n}`);
      }
    }
  }
  moveAll('boards/.trash', `${B}/boards/deleted`);
  moveAll('script/.trash', `${B}/scripts/deleted`);

  // ---- analysis caches keyed by a project path (src/gen/analysis.ts assetKey: '/' → '__') ----
  if (media) {
    let n = 0;
    const walkA = (rel) => {
      if (!isDir(abs(rel))) return;
      for (const e of fs.readdirSync(abs(rel), { withFileTypes: true })) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) { walkA(r); continue; }
        const name = e.name.replace(new RegExp(`(^|--|\\.)${OLD_MEDIA}__`, 'g'), `$1${NEW_MEDIA}__`);
        if (name === e.name) continue;
        if (has(`${rel}/${name}`)) { if (!dry) fs.rmSync(abs(r)); continue; }
        if (!dry) fs.renameSync(abs(r), abs(`${rel}/${name}`));
        n++;
      }
    };
    walkA(`${WORK}/analysis`);
    if (n) say(`rename ${n} analysis cache file(s) to their ${NEW_MEDIA}/ keys`);
  }

  // ---- paths inside the project's files ----
  const rules = [
    ...[...exact].map(([a, b]) => [new RegExp(`(^|["(|])${esc(a)}(?=["'),|]|$)`, 'g'), `$1${b}`]),
    ...prefixes.map(([a, b]) => [new RegExp(`(^|["(|])${esc(a)}`, 'g'), `$1${b}`]),
  ];
  const fileUrl = pathToFileURL(dir).href;
  if (media) rules.push([new RegExp(esc(`${fileUrl}/${OLD_MEDIA}/`), 'g'), `${fileUrl}/${NEW_MEDIA}/`]);
  const q = '(^|["(|])';
  rules.push(
    ...audioRenamed.map(([a, b]) => [new RegExp(`${q}${esc(a)}(?=["'),|]|$)`, 'g'), (_, p) => p + b]),
    ...audioDirs.sort((a, b) => b[0].length - a[0].length).map(([a, b]) => [new RegExp(`${q}${esc(a)}(?=["'),|/]|$)`, 'g'), (_, p) => p + b]),
    [new RegExp(`${q}${OLD_AUDIO}/(?=[^"\\n]*\\.(?:${SOUND})(?:["'),|]|$))`, 'gi'), (_, p) => `${p}${audioTo}/`],
    [new RegExp(esc(`${fileUrl}/${OLD_AUDIO}/`), 'g'), () => `${fileUrl}/${audioTo}/`],
  );
  const fix = (text) => rules.reduce((s, [re, to]) => s.replace(re, to), text);
  let files = 0;
  const rewrite = (rel) => {
    const was = fs.readFileSync(abs(rel), 'utf8');
    let next = fix(was);
    if (rel === projRel) {
      // the version leads, as in a new project (src/core/project.ts emptyProject)
      const { version: _, ...j } = JSON.parse(next);
      if (folders) j.mediaFolders = folders;
      next = JSON.stringify({ version: PROJECT_VERSION, ...j }, null, 1);
    }
    if (next === was) return;
    files++;
    if (!dry) { fs.writeFileSync(abs(rel) + '.tmp', next); fs.renameSync(abs(rel) + '.tmp', abs(rel)); }
  };
  const TEXT = /\.(json|jsonl|md|fountain|fcpxml)$/i;
  const walkT = (rel) => {
    if (!has(rel)) return;
    if (!isDir(abs(rel))) { if (TEXT.test(rel)) rewrite(rel); return; }
    for (const e of fs.readdirSync(abs(rel), { withFileTypes: true })) if (e.name !== '.git') walkT(`${rel}/${e.name}`);
  };
  rewrite(projRel);
  // (a dry run reads the files where they are now)
  for (const r of [MEDIA_FILE, 'boards', 'script', 'morph', 'history', 'lyrics', 'timelines', B, FLOW_DIR, `${WORK}/board-moves.json`, `${WORK}/analysis`,
    ...(dry ? [oldList, `${WORK}/flow`, `${WORK}/backups`] : [])]) walkT(r);
  // a stem audio names the files outside its folder by their project path
  const walkS = (rel) => {
    if (!isDir(abs(rel))) return;
    if (has(`${rel}/${STEMS_FILE}`)) { rewrite(`${rel}/${STEMS_FILE}`); return; }
    for (const e of fs.readdirSync(abs(rel), { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.')) walkS(`${rel}/${e.name}`);
  };
  for (const f of new Set([mediaDir, ...(folders ?? candidates)])) walkS(asNow(f));
  if (files) say(`rewrite paths in ${files} file(s)`);

  console.log(`\n${path.basename(dir)}${dry ? ' (dry run)' : ''}: ${notes.length ? '' : 'nothing to do'}`);
  for (const n of notes) console.log(`  ${n}`);
}
