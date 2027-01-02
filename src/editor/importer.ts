// Everything that comes in from outside, in one queue the Import panel shows (ImportPanel.tsx): files dropped on the
// window (where nothing else takes them), picked with the + button, or handed over by the timeline drop.
// The type is detected from the file; only what is ambiguous asks:
//   pictures, videos   → footage in a media folder (+ scan), no question
//   audio              → "main song?": the song (analysed: loudness, bands, beats, sections; the project takes its
//                        length and tempo from it) or a stem (a track in the DAW)
//                        … or a sound: listed in the Media and nothing else, or also a clip on the timeline (files in the media
//                        folder that was open, else media/audio/)
//                        … or, several at once, ONE audio clip: a stem audio (a folder in the media, its stems edited in the DAW:
//                        core/stems.ts)
//   .zip               → unpacked on the server: audio → stems/ (DAW tracks), pictures / videos → footage;
//                        "main song?" = the mix of those stems is the video's song (the DAW bounces and analyses it)
// Uploads go through XMLHttpRequest for their progress; the song's analysis is a server job followed until it ends.
import { useSyncExternalStore } from 'react';
import { forgetAnalysis, loadAnalysis } from '../core/audio';
import { feedsVideo } from '../core/daw';
import { tempoFromAnalysis } from '../core/project';
import type { MediaItem, StemDoc } from '../core/types';
import { mixOf } from '../core/stems';
import { addTracks, editDaw, hasSession, listFiles, openDoc, session } from './daw/state';
import { ensureStemMix, takeDoc } from './daw/stemMix';
import { engine } from './daw/engine';
import { ensureMix, mixFresh, mixState } from './daw/mixdown';
import { kickJobs } from './jobs';
import { addAudioClips } from './clipSoundActions';
import { asStorable, pasteTarget } from './pasteMedia';
import { store, type Mode } from './store';
import { scanFootage } from './mediaActions';

/** (`folder`: a dropped folder holding several sound files: it becomes a stem audio, one item of the media) */
export type Kind = 'footage' | 'audio' | 'zip' | 'folder' | 'unsupported';
/** what an audio file / a zip becomes */
/** (`sound`: an audio clip on the timeline, its file in the media; `media`: only the file in the media; `one`: stems as one audio clip, a stem audio) */
export type Role = 'song' | 'stem' | 'stems' | 'stems+song' | 'sound' | 'media' | 'one';
export type Phase = 'ask' | 'waiting' | 'uploading' | 'unpacking' | 'analysing' | 'mixing' | 'scanning' | 'done' | 'error';

export interface ImportItem {
  id: number;
  name: string;
  size: number;
  kind: Kind;
  phase: Phase;
  /** 0–100 of the current phase (null: unknown) */
  pct: number | null;
  detail: string;
  /** the question it waits on: what to ask about it */
  role?: Role;
  result?: string;
  error?: string;
  /** dropped on the timeline: a clip goes there */
  placed?: boolean;
  /** a stage that shows the result */
  goto?: Mode;
}

/** what the panel lists as supported (also the file picker's filter) */
export const AUDIO_EXT = ['wav', 'mp3', 'flac', 'm4a', 'aac', 'ogg'];
export const PICTURE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'avif', 'svg'];
export const VIDEO_EXT = ['mp4', 'mov', 'webm', 'mkv', 'm4v'];
export const PICKER_ACCEPT = [...PICTURE_EXT, ...VIDEO_EXT, ...AUDIO_EXT, 'zip'].map((e) => `.${e}`).join(',');

const ext = (n: string) => (n.split('.').pop() ?? '').toLowerCase();

export function classify(f: File): Kind {
  const e = ext(f.name);
  if (f.type.startsWith('image/') || f.type.startsWith('video/') || PICTURE_EXT.includes(e) || VIDEO_EXT.includes(e)) return 'footage';
  if (f.type.startsWith('audio/') || AUDIO_EXT.includes(e)) return 'audio';
  if (e === 'zip' || f.type === 'application/zip' || f.type === 'application/x-zip-compressed') return 'zip';
  return 'unsupported';
}

// ---- state --------------------------------------------------------------------------------------------------------

interface ImportState { items: ImportItem[]; open: boolean; /** a file drag is over the window and nothing else takes it */ over: boolean }
let st: ImportState = { items: [], open: false, over: false };
const subs = new Set<() => void>();
const set = (p: Partial<ImportState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };
const files = new Map<number, File>();
/** a dropped folder's sound files, and the media folder that was open when it arrived */
const folders = new Map<number, { files: File[]; into: string | null }>();
/** the media folder that was open when a sound file arrived (null: the usual one) */
const openDirs = new Map<number, string | null>();
let seq = 0;

export const importState = () => st;
export const useImports = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => st);
export const setImportOpen = (open: boolean) => set({ open });
export const setImportOver = (over: boolean) => { if (st.over !== over) set({ over }); };

const patch = (id: number, p: Partial<ImportItem>) => set({ items: st.items.map((i) => (i.id === id ? { ...i, ...p } : i)) });
export const itemActive = (i: ImportItem) => i.phase !== 'ask' && i.phase !== 'done' && i.phase !== 'error';
export const importsActive = (s: ImportState = st) => s.items.filter(itemActive).length;
export const importsAsking = (s: ImportState = st) => s.items.filter((i) => i.phase === 'ask').length;

// ---- the queue ----------------------------------------------------------------------------------------------------

/** uploads run one after the other (they share the disk and the connection); what follows an upload runs beside them */
let chain: Promise<unknown> = Promise.resolve();
const enqueue = <T,>(fn: () => Promise<T>) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

/** take files in: detect each, start what needs no question, ask about the rest, and show the panel */
export function importFiles(list: File[], o: { sound?: Spot; /** where they were dropped on the timeline: for a zip that becomes one clip */ spot?: Spot } = {}) {
  if (!list.length) return;
  const added: ImportItem[] = list.map((f) => {
    const kind = classify(f);
    const id = ++seq;
    files.set(id, f);
    const base = { id, name: f.name || 'pasted file', size: f.size, kind, pct: null, detail: '' };
    if (kind === 'audio') openDirs.set(id, pasteTarget.dir);
    // dropped on an audio track: a sound for the timeline, no question
    if (kind === 'audio' && o.sound) { spots.set(id, o.sound); return { ...base, phase: 'waiting' as const, role: 'sound' as const, goto: 'edit' as const }; }
    if (kind === 'unsupported') return { ...base, phase: 'error' as const, error: `${ext(f.name) ? `.${ext(f.name)}` : 'this kind of file'} isn't something phantasma can import` };
    if (kind === 'footage') return { ...base, phase: 'waiting' as const, goto: 'media' as const };
    if (o.spot) spots.set(id, o.spot);
    return { ...base, phase: 'ask' as const, placed: !!o.spot };
  });
  set({ items: [...added, ...st.items], open: true });
  const footage = added.filter((i) => i.kind === 'footage');
  if (footage.length) void enqueue(() => runFootage(footage.map((i) => i.id)));
  const sounds = added.filter((i) => i.role === 'sound').map((i) => i.id);
  if (sounds.length) void enqueue(() => runSounds(sounds, true));
}

// ---- dropped folders ------------------------------------------------------------------------------------------------

/** every file under a dropped folder, without hidden ones */
async function filesIn(dir: FileSystemDirectoryEntry): Promise<File[]> {
  const out: File[] = [], reader = dir.createReader();
  for (;;) { // a folder is listed in pages, ending with an empty one
    const page = await new Promise<FileSystemEntry[]>((ok, bad) => reader.readEntries(ok, bad));
    if (!page.length) return out;
    for (const e of page) {
      if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
      if (e.isDirectory) out.push(...await filesIn(e as FileSystemDirectoryEntry));
      else out.push(await new Promise<File>((ok, bad) => (e as FileSystemFileEntry).file(ok, bad)));
    }
  }
}

/** a folder with several sound files is a stem audio; anything else in it is taken like loose files. `into`: the media
 *  folder it goes in (null: the usual one) */
async function takeFolder(dir: FileSystemDirectoryEntry, o: { spot?: Spot }, into: string | null) {
  try {
    const all = (await filesIn(dir)).filter((f) => classify(f) !== 'unsupported').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const audio = all.filter((f) => classify(f) === 'audio');
    if (audio.length < 2) {
      if (all.length) importFiles(all, o);
      else refuse(dir.name, 'nothing in this folder that phantasma can import');
      return;
    }
    const id = ++seq;
    folders.set(id, { files: audio, into });
    if (o.spot) spots.set(id, o.spot);
    set({ items: [{ id, name: dir.name, size: audio.reduce((n, f) => n + f.size, 0), kind: 'folder', pct: null, detail: '', phase: 'waiting', placed: !!o.spot }, ...st.items], open: true });
    void enqueue(() => runFolder(id));
    const rest = all.filter((f) => !audio.includes(f));
    if (rest.length) importFiles(rest);
  } catch (e) { refuse(dir.name, `the folder could not be read: ${String((e as Error)?.message ?? e)}`); }
}

const refuse = (name: string, error: string) => set({ items: [{ id: ++seq, name, size: 0, kind: 'unsupported', phase: 'error', pct: null, detail: '', error }, ...st.items], open: true });

/**
 * Import the folders of a drop and return their names, so that the caller leaves them out of the loose files. To be called
 * in the drop event itself: the entries are gone after it.
 */
export function takeFolders(dt: DataTransfer, o: { spot?: Spot } = {}): Set<string> {
  const dirs = [...dt.items].flatMap((i) => {
    const e = i.kind === 'file' ? i.webkitGetAsEntry?.() : null;
    return e?.isDirectory ? [e as FileSystemDirectoryEntry] : [];
  });
  const into = pasteTarget.dir; // (now: the Media panel may show another folder by the time the files are read)
  for (const d of dirs) void takeFolder(d, o, into);
  return new Set(dirs.map((d) => d.name));
}

/** a drop of files and / or folders */
export function importDrop(dt: DataTransfer) {
  const dirs = takeFolders(dt);
  importFiles([...dt.files].filter((f) => !dirs.has(f.name)));
}

/** where a sound dropped on the timeline goes (clock seconds of the open composition; a track to prefer) */
export interface Spot { at: number; track?: string }
const spots = new Map<number, Spot>();

/** the answer to "main song?" */
export function choose(id: number, role: Role) {
  const it = st.items.find((i) => i.id === id);
  if (!it || it.phase !== 'ask') return;
  patch(id, { phase: 'waiting', role, error: undefined });
  void enqueue(() => (it.kind === 'zip' ? runZip(id, role) : role === 'sound' || role === 'media' ? runSounds([id], role === 'sound') : runAudio(id, role)));
}

/** the same answer for every audio file still waiting for one */
export function chooseAll(role: 'song' | 'stem') {
  for (const i of st.items) if (i.phase === 'ask' && i.kind === 'audio') choose(i.id, role);
}

/** every audio file still waiting for an answer goes in the Media as a sound of its own */
export function chooseSounds() {
  const ids = st.items.filter((i) => i.phase === 'ask' && i.kind === 'audio').map((i) => i.id);
  if (!ids.length) return;
  for (const id of ids) patch(id, { phase: 'waiting', role: 'media', error: undefined });
  void enqueue(() => runSounds(ids, false));
}

/** the audio files still waiting for an answer become one stem audio: a clip on the timeline, a track each in the DAW */
export function chooseOne() {
  const ids = st.items.filter((i) => i.phase === 'ask' && i.kind === 'audio').map((i) => i.id).reverse();
  if (!ids.length) return;
  for (const id of ids) patch(id, { phase: 'waiting', role: 'one', error: undefined });
  void enqueue(() => runOne(ids));
}

/** what stems of these names are the stems of: what the names start with ("Song (Drums).wav", "Song (Bass).wav" → "Song") */
export function commonName(names: string[]): string {
  const bases = names.map((n) => n.replace(/\.[^.]+$/, ''));
  let k = 0;
  while (k < bases[0].length && bases.every((b) => b[k] === bases[0][k])) k++;
  let s = bases[0].slice(0, k);
  if (bases.length > 1 && bases.some((b) => /[\p{L}\p{N}]/u.test(b[k] ?? '')) && /[\p{L}\p{N}]$/u.test(s)) s = s.replace(/[\p{L}\p{N}]+$/u, ''); // (not half a word)
  s = s.replace(/[\s\-_.,([]+$/, '').trim();
  return /\p{L}{2}/u.test(s) ? s : 'Stems';
}

/** audio files into a stem audio's folder; returns their paths */
export async function uploadStems(list: File[], dir: string, progress?: (i: number, pct: number) => void): Promise<string[]> {
  const out: string[] = [];
  for (const [i, f] of list.entries()) out.push((await put(`api/stems/file?${new URLSearchParams({ dir, name: f.name })}`, f, (pct) => progress?.(i, pct))).path);
  return out;
}

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
};

async function runOne(ids: number[]) {
  const got = ids.filter((id) => files.has(id));
  try {
    const { dir } = await post('api/stems/new', { name: commonName(got.map((id) => files.get(id)!.name)) });
    for (const id of got) patch(id, { phase: 'uploading', pct: 0 });
    await uploadStems(got.map((id) => files.get(id)!), dir, (i, pct) => patch(got[i], { pct }));
    const { doc } = await post('api/stems/make', { dir });
    void placeOne(got, doc);
  } catch (e) { for (const id of got) fail(id, e); }
}

/** a stem audio the server made: into the project, mixed, and on the timeline as one clip (where it was dropped, else at the playhead) */
async function placeOne(ids: number[], doc: StemDoc, more = '') {
  const all = (p: Partial<ImportItem>) => { for (const id of ids) patch(id, p); };
  try {
    all({ phase: 'mixing', pct: null, detail: 'cutting the stems into blocks and mixing them…' });
    takeDoc(doc);
    await ensureStemMix(doc.id);
    const spot = spots.get(ids[0]) ?? { at: store.time };
    ids.forEach((id) => spots.delete(id));
    const made = await addAudioClips([mixOf(store.state.project.stems?.[doc.id] ?? doc)], spot);
    if (!made.length) throw new Error(`${doc.dir} was made but its mix could not be read`);
    all({ phase: 'done', pct: null, detail: '', goto: 'edit', result: `${more}${doc.session.tracks.length} stems as one audio clip on the timeline · ${doc.dir}/ (double-click the clip to edit them in the DAW)` });
  } catch (e) { for (const id of ids) fail(id, e); }
}

/** a folder of the media (its own audio files) turned into a stem audio */
export async function folderToStems(dir: string) {
  const { doc } = await post('api/stems/make', { dir });
  takeDoc(doc);
  await scanFootage(); // one item instead of its files
  await ensureStemMix(doc.id);
}

export function retry(id: number) {
  const it = st.items.find((i) => i.id === id);
  if (!it || it.phase !== 'error') return;
  if (it.kind === 'folder' && folders.has(id)) { patch(id, { phase: 'waiting', error: undefined }); void enqueue(() => runFolder(id)); return; }
  if (!files.has(id)) return;
  if (it.kind === 'footage') { patch(id, { phase: 'waiting', error: undefined }); void enqueue(() => runFootage([id])); }
  else if (it.kind === 'audio' || it.kind === 'zip') patch(id, { phase: 'ask', error: undefined });
}

export function removeItem(id: number) {
  const it = st.items.find((i) => i.id === id);
  if (!it || itemActive(it)) return;
  files.delete(id);
  folders.delete(id);
  openDirs.delete(id);
  set({ items: st.items.filter((i) => i.id !== id) });
}

export function clearFinished() {
  const gone = st.items.filter((i) => i.phase === 'done' || (i.phase === 'error' && i.kind === 'unsupported'));
  gone.forEach((i) => { files.delete(i.id); folders.delete(i.id); openDirs.delete(i.id); });
  set({ items: st.items.filter((i) => !gone.includes(i)) });
}

// ---- transport ----------------------------------------------------------------------------------------------------

/** PUT a body with progress; resolves with the JSON answer */
function put(url: string, body: Blob, onProgress: (pct: number) => void): Promise<any> {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100))); };
    x.onerror = () => bad(new Error('the editor server did not answer'));
    x.onload = () => {
      let j: any = {};
      try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) ok(j);
      else bad(new Error(j.error ?? `the server refused it (${x.status})`));
    };
    x.send(body);
  });
}

const fail = (id: number, e: unknown) => { console.error('import', e); patch(id, { phase: 'error', pct: null, error: String((e as Error)?.message ?? e) }); };

// ---- footage ------------------------------------------------------------------------------------------------------

/** these files into a media folder (uploaded one by one), then one scan so every proxy and thumbnail is built */
async function runFootage(ids: number[]) {
  const paths = new Map<number, string>();
  for (const id of ids) {
    const f = files.get(id);
    if (!f) continue;
    try {
      patch(id, { phase: 'uploading', pct: 0, detail: '' });
      const { blob, name } = await asStorable(f, ids.indexOf(id));
      const q = new URLSearchParams({ name });
      if (pasteTarget.dir) q.set('dir', pasteTarget.dir);
      const j = await put(`api/media/file?${q}`, blob, (pct) => patch(id, { pct }));
      paths.set(id, j.path);
    } catch (e) { fail(id, e); }
  }
  if (!paths.size) return;
  for (const id of paths.keys()) patch(id, { phase: 'scanning', pct: null, detail: 'building proxies and thumbnails' });
  await scanFootage();
  // a scan that was already running may have listed the folders before these files landed: once more
  const found = (p: string) => store.state.media.some((m: MediaItem) => m.src === p);
  if ([...paths.values()].some((p) => !found(p))) await scanFootage();
  for (const [id, p] of paths) {
    if (found(p)) patch(id, { phase: 'done', pct: null, detail: '', result: `in the Media · ${p}` });
    else fail(id, new Error(`${p} was written but the media scan didn't pick it up`));
  }
}

// ---- audio --------------------------------------------------------------------------------------------------------

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** sound files into the media, each on its own (and, with `place`, each a clip on the timeline), then one scan that lists them */
async function runSounds(ids: number[], place: boolean) {
  const paths = new Map<number, string>();
  for (const id of ids) {
    const f = files.get(id);
    if (!f) continue;
    try {
      patch(id, { phase: 'uploading', pct: 0, detail: '' });
      const dir = openDirs.get(id);
      const { path } = await put(`api/import/audio?${new URLSearchParams({ name: f.name, as: 'sound', ...(dir ? { dir } : {}) })}`, f, (pct) => patch(id, { pct }));
      paths.set(id, path);
      if (!place) { patch(id, { phase: 'scanning', pct: null, detail: 'waiting for the media scan' }); continue; }
      const spot = spots.get(id) ?? { at: store.time };
      spots.delete(id);
      const made = await addAudioClips([path], { at: spot.at, track: spot.track });
      if (!made.length) throw new Error(`${path} could not be read as sound`);
      patch(id, { phase: 'done', pct: null, result: `an audio clip on the timeline · ${path}`, goto: 'edit' });
    } catch (e) { fail(id, e); }
  }
  if (!paths.size) return;
  const item = (p: string) => store.state.media.find((m: MediaItem) => m.src === p);
  await scanFootage();
  // a scan that was already running may have listed the folders before these files landed: once more
  if ([...paths.values()].some((p) => !item(p))) await scanFootage();
  if (place) return;
  for (const [id, p] of paths) {
    if (item(p)) patch(id, { phase: 'done', pct: null, detail: '', result: `in the Media · ${p}`, goto: 'media' });
    else fail(id, new Error(`${p} was written but the media scan didn't pick it up`));
  }
  const first = [...paths.values()].map(item).find(Boolean);
  if (first) store.set({ mediaSel: first.id });
}

async function runAudio(id: number, role: Role) {
  const f = files.get(id);
  if (!f) return;
  try {
    patch(id, { phase: 'uploading', pct: 0 });
    // a stem while the DAW shows a stem audio: a track there, its file in that folder
    const doc = role === 'stem' && store.state.mode === 'daw' ? openDoc() : undefined;
    if (doc) {
      const paths = await uploadStems([f], doc.dir, (_, pct) => patch(id, { pct }));
      addTracks(paths, doc.id);
      patch(id, { phase: 'done', pct: null, result: `a track of ‘${doc.name}’ · ${paths[0]}` });
      return;
    }
    const q = new URLSearchParams({ name: f.name, as: role === 'song' ? 'song' : 'stem' });
    const { path } = await put(`api/import/audio?${q}`, f, (pct) => patch(id, { pct }));
    if (role === 'stem') {
      await stemsIn([path]);
      patch(id, { phase: 'done', pct: null, result: `a track in the DAW · ${path}`, goto: 'daw' });
      return;
    }
    // the song: analysed in the background (the upload queue moves on), then it becomes the project's
    patch(id, { phase: 'analysing', pct: null, detail: 'starting…' });
    void analyseSong(id, path);
  } catch (e) { fail(id, e); }
}

/** the analysis job of a song, followed until it ends; then the project takes the song */
async function analyseSong(id: number, path: string) {
  try {
    await analyseFile(path, (pct, detail) => patch(id, { pct, detail }));
    const audio = await attachSong(path);
    const bpm = Math.round(audio.meta.tempo);
    patch(id, { phase: 'done', pct: null, detail: '', result: `main song · ${mmss(audio.duration)}${bpm ? ` · ${bpm} bpm` : ''} · ${path}`, goto: 'edit' });
  } catch (e) { fail(id, e); }
}

/** analyse a song file of the project (loudness, bands, beats, sections → _phantasma/) as a server job, followed until it
 *  ends; `progress` gets its percent (null: unknown) and what it is doing */
export async function analyseFile(path: string, progress?: (pct: number | null, detail: string) => void) {
  const r = await fetch('api/import/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'could not start the analysis');
  kickJobs();
  let seen = false;
  for (let miss = 0; ; ) {
    await sleep(800);
    const list: any[] = (await (await fetch('api/jobs')).json().catch(() => ({}))).jobs ?? [];
    const job = list.find((x) => x.id === j.job);
    if (!job) { if (seen || ++miss > 6) throw new Error('the analysis job disappeared before it reported'); continue; }
    seen = true;
    progress?.(job.total ? Math.min(99, Math.round((job.done / job.total) * 100)) : null, job.state === 'queued' ? 'waiting for another job…' : job.detail || 'analysing…');
    if (job.state === 'done') return;
    if (job.state === 'error' || job.state === 'cancelled') throw new Error(job.state === 'cancelled' ? 'the analysis was stopped' : job.error ?? 'the analysis failed');
  }
}

/**
 * The analysed song becomes the project's: its file, length and tempo map; the video plays it (not the DAW mix).
 * `keepTempo`: the tempo map stays (an edited version of the same song, as long as it is); `label` names the undo step.
 */
export async function attachSong(path: string, o: { keepTempo?: boolean; label?: string; also?: (p: import('immer').Draft<import('../core/types').Project>) => void } = {}) {
  forgetAnalysis(); // the previous song's features are cached under the same names
  const audio = await loadAnalysis((f) => enc(`_phantasma/${f}`));
  store.edit((p) => {
    p.audio = path;
    p.duration = Math.floor(audio.duration * 100) / 100;
    if (!o.keepTempo || !p.tempo.length) p.tempo = tempoFromAnalysis(audio.meta);
    if (p.daw) p.daw.toVideo = false;
    o.also?.(p);
  }, { label: o.label ?? 'Import song' });
  store.set({ audio });
  return audio;
}

/** stems that arrived: refresh the DAW's file list; a session that exists gets them as tracks (else its first visit takes
 *  everything in stems/) */
async function stemsIn(paths: string[]) {
  const have = new Set(session(null).tracks.map((t) => t.src));
  await listFiles(true);
  const fresh = paths.filter((p) => !have.has(p));
  if (hasSession(null) && fresh.length) addTracks(fresh, null);
}

// ---- zip ----------------------------------------------------------------------------------------------------------

/** a dropped folder's sounds into a sub-folder of the media: a stem audio. Dropped on the timeline it is placed there too */
async function runFolder(id: number) {
  const got = folders.get(id);
  const it = st.items.find((i) => i.id === id);
  if (!got || !it) return;
  try {
    patch(id, { phase: 'uploading', pct: 0 });
    const { dir } = await post('api/stems/new', { name: it.name, ...(got.into ? { dir: got.into } : {}) });
    await uploadStems(got.files, dir, (i, pct) => patch(id, { pct: Math.round((i * 100 + pct) / got.files.length) }));
    const { doc } = await post('api/stems/make', { dir });
    if (it.placed) { void placeOne([id], doc); return; }
    patch(id, { phase: 'mixing', pct: null, detail: 'cutting the stems into blocks and mixing them…' });
    takeDoc(doc);
    await scanFootage();
    await ensureStemMix(doc.id);
    await scanFootage();
    store.set({ mediaSel: store.state.media.find((m) => m.stems === doc.dir)?.id ?? store.state.mediaSel });
    patch(id, { phase: 'done', pct: null, detail: '', result: `${doc.session.tracks.length} stems as one item in the Media · ${doc.dir}/`, goto: 'media' });
  } catch (e) { fail(id, e); }
}

async function runZip(id: number, role: Role) {
  const f = files.get(id);
  if (!f) return;
  try {
    patch(id, { phase: 'uploading', pct: 0 });
    let unpacking = false;
    const j = await put(`api/import/zip?${new URLSearchParams({ name: f.name, ...(role === 'one' ? { as: 'one' } : {}) })}`, f, (pct) => {
      if (pct >= 100 && !unpacking) { unpacking = true; patch(id, { phase: 'unpacking', pct: null, detail: 'unpacking' }); } else if (!unpacking) patch(id, { pct });
    });
    const stems: string[] = j.stems ?? [], media: string[] = j.media ?? [];
    const parts = [stems.length ? `${stems.length} stem${stems.length === 1 ? '' : 's'}` : '', media.length ? `${media.length} picture${media.length === 1 ? '' : 's'} / video${media.length === 1 ? '' : 's'}` : ''].filter(Boolean);
    if (media.length) { patch(id, { phase: 'scanning', pct: null, detail: 'building proxies and thumbnails' }); await scanFootage(); }
    if (!stems.length) { patch(id, { phase: 'done', pct: null, detail: '', result: `${parts.join(' · ')} → the Media`, goto: 'media' }); return; }
    if (role === 'one') { void placeOne([id], j.doc, media.length ? `${parts[1]} → the Media · ` : ''); return; }
    if (role === 'stems+song') {
      patch(id, { phase: 'mixing', pct: null, detail: 'loading the stems…' });
      void mixAsSong(id, stems, parts.join(' · '));
      return;
    }
    await stemsIn(stems);
    patch(id, { phase: 'done', pct: null, detail: '', result: `${parts.join(' · ')} → the DAW`, goto: 'daw' });
  } catch (e) { fail(id, e); }
}

/** the stems become DAW tracks and their mix the video's song: bounced and analysed now (else about a second after leaving
 *  the DAW stage) */
async function mixAsSong(id: number, stems: string[], what: string) {
  try {
    await listFiles(true);
    const have = new Set(session(null).tracks.map((t) => t.src));
    const fresh = stems.filter((s) => !have.has(s));
    if (fresh.length) addTracks(fresh, null);
    editDaw((d) => { d.toVideo = true; }, { label: 'Mix → video' }, null);
    // every stem decoded and its blocks cut (addTracks does that as each loads) before the bounce reads the session
    await Promise.all(stems.map((s) => engine.load(s)));
    await sleep(50);
    patch(id, { detail: 'mixing and analysing…' });
    await ensureMix(true);
    for (let i = 0; i < 600 && !mixFresh() && mixState().phase !== 'error'; i++) await sleep(300);
    const m = mixState();
    if (m.phase === 'error') throw new Error(m.error ?? 'the mix failed');
    patch(id, { phase: 'done', pct: null, detail: '', result: `${what} → the DAW · their mix is the song`, goto: 'daw' });
  } catch (e) { fail(id, e); }
}
