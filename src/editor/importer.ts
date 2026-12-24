// Everything that comes in from outside, in one queue the Import panel shows (ImportPanel.tsx): files dropped on the
// window (where nothing else takes them), picked with the + button, or handed over by the timeline drop.
// The type is detected from the file; only what is ambiguous asks:
//   pictures, videos   → footage in a media folder (+ scan), no question
//   audio              → "main song?": the song (analysed: loudness, bands, beats, sections; the project takes its
//                        length and tempo from it) or a stem (a track in the DAW)
//   .zip               → unpacked on the server: audio → stems/ (DAW tracks), pictures / videos → footage;
//                        "main song?" = the mix of those stems is the video's song (the DAW bounces and analyses it)
// Uploads go through XMLHttpRequest for their progress; the song's analysis is a server job followed until it ends.
import { useSyncExternalStore } from 'react';
import { forgetAnalysis, loadAnalysis } from '../core/audio';
import { feedsVideo } from '../core/daw';
import { tempoFromAnalysis } from '../core/project';
import type { MediaItem } from '../core/types';
import { addTracks, editDaw, hasSession, listFiles, session } from './daw/state';
import { engine } from './daw/engine';
import { ensureMix, mixFresh, mixState } from './daw/mixdown';
import { kickJobs } from './jobs';
import { addAudioClips } from './clipSoundActions';
import { asStorable, pasteTarget } from './pasteMedia';
import { store, type Mode } from './store';
import { scanFootage } from './mediaActions';

export type Kind = 'footage' | 'audio' | 'zip' | 'unsupported';
/** what an audio file / a zip becomes */
/** (`sound`: an audio clip on the timeline, saved in audio/) */
export type Role = 'song' | 'stem' | 'stems' | 'stems+song' | 'sound';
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
export function importFiles(list: File[], o: { sound?: Spot } = {}) {
  if (!list.length) return;
  const added: ImportItem[] = list.map((f) => {
    const kind = classify(f);
    const id = ++seq;
    files.set(id, f);
    const base = { id, name: f.name || 'pasted file', size: f.size, kind, pct: null, detail: '' };
    // dropped on an audio track: a sound for the timeline, no question
    if (kind === 'audio' && o.sound) { spots.set(id, o.sound); return { ...base, phase: 'waiting' as const, role: 'sound' as const, goto: 'edit' as const }; }
    if (kind === 'unsupported') return { ...base, phase: 'error' as const, error: `${ext(f.name) ? `.${ext(f.name)}` : 'this kind of file'} isn't something phantasma can import` };
    if (kind === 'footage') return { ...base, phase: 'waiting' as const, goto: 'media' as const };
    return { ...base, phase: 'ask' as const };
  });
  set({ items: [...added, ...st.items], open: true });
  const footage = added.filter((i) => i.kind === 'footage');
  if (footage.length) void enqueue(() => runFootage(footage.map((i) => i.id)));
  for (const i of added) if (i.role === 'sound') void enqueue(() => runAudio(i.id, 'sound'));
}

/** where a sound dropped on the timeline goes (clock seconds of the open composition; a track to prefer) */
export interface Spot { at: number; track?: string }
const spots = new Map<number, Spot>();

/** the answer to "main song?" */
export function choose(id: number, role: Role) {
  const it = st.items.find((i) => i.id === id);
  if (!it || it.phase !== 'ask') return;
  patch(id, { phase: 'waiting', role, error: undefined });
  void enqueue(() => (it.kind === 'zip' ? runZip(id, role) : runAudio(id, role)));
}

/** the same answer for every audio file still waiting for one */
export function chooseAll(role: 'song' | 'stem') {
  for (const i of st.items) if (i.phase === 'ask' && i.kind === 'audio') choose(i.id, role);
}

export function retry(id: number) {
  const it = st.items.find((i) => i.id === id);
  if (!it || it.phase !== 'error' || !files.has(id)) return;
  if (it.kind === 'footage') { patch(id, { phase: 'waiting', error: undefined }); void enqueue(() => runFootage([id])); }
  else if (it.kind === 'audio' || it.kind === 'zip') patch(id, { phase: 'ask', error: undefined });
}

export function removeItem(id: number) {
  const it = st.items.find((i) => i.id === id);
  if (!it || itemActive(it)) return;
  files.delete(id);
  set({ items: st.items.filter((i) => i.id !== id) });
}

export function clearFinished() {
  const gone = st.items.filter((i) => i.phase === 'done' || (i.phase === 'error' && i.kind === 'unsupported'));
  gone.forEach((i) => files.delete(i.id));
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

async function runAudio(id: number, role: Role) {
  const f = files.get(id);
  if (!f) return;
  try {
    patch(id, { phase: 'uploading', pct: 0 });
    const q = new URLSearchParams({ name: f.name, as: role === 'song' ? 'song' : role === 'sound' ? 'sound' : 'stem' });
    const { path } = await put(`api/import/audio?${q}`, f, (pct) => patch(id, { pct }));
    if (role === 'sound') {
      const spot = spots.get(id) ?? { at: store.time };
      spots.delete(id);
      const made = await addAudioClips([path], { at: spot.at, track: spot.track });
      patch(id, { phase: made.length ? 'done' : 'error', pct: null, result: `an audio clip on the timeline · ${path}`, error: made.length ? undefined : `${path} could not be read as sound`, goto: 'edit' });
      return;
    }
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
  const have = new Set(session().tracks.map((t) => t.src));
  await listFiles(true);
  const fresh = paths.filter((p) => !have.has(p));
  if (hasSession() && fresh.length) addTracks(fresh);
}

// ---- zip ----------------------------------------------------------------------------------------------------------

async function runZip(id: number, role: Role) {
  const f = files.get(id);
  if (!f) return;
  try {
    patch(id, { phase: 'uploading', pct: 0 });
    let unpacking = false;
    const j = await put(`api/import/zip?${new URLSearchParams({ name: f.name })}`, f, (pct) => {
      if (pct >= 100 && !unpacking) { unpacking = true; patch(id, { phase: 'unpacking', pct: null, detail: 'unpacking' }); } else if (!unpacking) patch(id, { pct });
    });
    const stems: string[] = j.stems ?? [], media: string[] = j.media ?? [];
    const parts = [stems.length ? `${stems.length} stem${stems.length === 1 ? '' : 's'}` : '', media.length ? `${media.length} picture${media.length === 1 ? '' : 's'} / video${media.length === 1 ? '' : 's'}` : ''].filter(Boolean);
    if (media.length) { patch(id, { phase: 'scanning', pct: null, detail: 'building proxies and thumbnails' }); await scanFootage(); }
    if (!stems.length) { patch(id, { phase: 'done', pct: null, detail: '', result: `${parts.join(' · ')} → the Media`, goto: 'media' }); return; }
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
    const have = new Set(session().tracks.map((t) => t.src));
    const fresh = stems.filter((s) => !have.has(s));
    if (fresh.length) addTracks(fresh);
    editDaw((d) => { d.toVideo = true; }, { label: 'Mix → video' });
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
