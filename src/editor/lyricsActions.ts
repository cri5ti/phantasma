// Lyrics timing actions: transcribe → align to the user's lyrics → (optional) isolate vocals + refine word timing.
import { alignLyrics, applyRefined, fromTranscript, lineEnd, lineStart, toLRC, toSRT, type AsrSegment, type AsrWord } from '../core/lyrics';
import { uid } from '../core/project';
import { CUE_MIN, isRange } from '../core/cues';
import type { Draft } from 'immer';
import type { Cue, Lyrics, Project } from '../core/types';
import { feedsVideo } from '../core/daw';
import { kickJobs } from './jobs';
import { sheetToText } from '../core/sheet';
import { task } from './mediaActions';
import { store } from './store';
import { toast } from './toast';

export interface LyricsTools {
  openai: boolean; transcribeModel: string; python: boolean; demucs: boolean; torchaudio: boolean;
  install: string; vocals: boolean; transcript: boolean; busy: string | null;
}
export interface Transcript { model: string; at: string; source: string; /** the DAW stem it was made from (stem time) */ stem?: string; duration?: number; language?: string; text: string; words: AsrWord[]; segments: AsrSegment[] }

/** The text of the given lyric lines (song order, a line of text each); `word` picks a single word of the first line. */
export function lyricsText(ids: string[], word?: number, p = store.state.project): string {
  const set = new Set(ids);
  return (p.lyrics?.lines ?? []).filter((l) => set.has(l.id)).map((l) => (word !== undefined && ids.length === 1 ? l.words.slice(word, word + 1) : l.words).map((w) => w.w).join(' ').trim()).filter(Boolean).join('\n');
}
/** Copy the given lyric lines to the OS clipboard as plain text, with a toast. Returns how many lines went. */
export function copyLyricLines(ids: string[], word?: number): number {
  const text = lyricsText(ids, word);
  if (!text) { toast('no lyrics to copy'); return 0; }
  const n = text.split('\n').length;
  const what = word !== undefined && ids.length === 1 ? 'a word' : `${n} lyric line${n === 1 ? '' : 's'}`;
  navigator.clipboard.writeText(text).then(() => toast(`Copied ${what}`), (e) => toast(`⚠ not copied: ${e?.message ?? e}`));
  return n;
}

/** the DAW stem the lyrics follow (their words live on it, in stem time), if any */
export const lyricsStem = (p = store.state.project) => p.daw?.lyrics?.src ?? null;
/** there's a song to time lyrics against: the song file, or the DAW mix */
export const hasSongAudio = (p = store.state.project) => !!p.audio || feedsVideo(p);

/**
 * Put timed lyrics in place. Transcribed from the stem the lyrics follow → they're in stem time and go on the stem
 * (the store projects them onto the timeline); otherwise they're timeline lyrics (with DAW lyrics on, the store
 * writes them back to the stem through the blocks under them).
 */
export function placeTimed(d: Draft<Project>, l: Lyrics, tr?: { stem?: string; model?: string }) {
  const lyr = { ...l, source: { ...(l.source ?? { kind: '', at: '' }), model: tr?.model ?? l.source?.model } };
  const stem = d.daw?.lyrics?.src;
  if (stem && tr?.stem === stem) d.daw!.lyrics = { src: stem, lines: lyr.lines, source: lyr.source };
  else d.lyrics = lyr;
}

export const lyricsTools = async (): Promise<LyricsTools> => (await fetch('api/lyrics/tools')).json();

async function post(url: string, body: unknown): Promise<{ runId: string }> {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  kickJobs(); // show it in the Jobs panel right away
  return j;
}

/** wait for a background job (an AI-log run) to finish */
async function waitRun(id: string) {
  store.set({ aiRun: id });
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const r = await (await fetch(`api/ai/runs/${id}`)).json();
    if (r.status === 'done') return r;
    if (r.status === 'error') throw new Error(r.error ?? 'job failed');
  }
}

/** the lyrics as words: the lyric sheet's text */
const userLyrics = () => { const s = store.state.project.sheet; return s?.blocks.length ? sheetToText(s) : ''; };

function setLyrics(l: Lyrics, tr?: { stem?: string; model?: string }, label = 'Align the lyrics') {
  store.edit((p) => placeTimed(p, l, tr), { label });
}

/** Align the stored transcript to the lyrics text (no API call) — rerun after fixing the lyrics. */
export async function alignStored() {
  return task('Aligning lyrics', async () => {
    const r = await fetch('api/lyrics/transcript');
    if (!r.ok) throw new Error('no transcript yet — run “Transcribe” first');
    const tr: Transcript = await r.json();
    const text = userLyrics();
    // a stem transcript is in stem time (the stem's length); a song transcript in timeline time
    const dur = tr.stem ? tr.duration ?? store.state.project.duration : store.state.project.duration;
    const l = text.trim() ? alignLyrics(text, tr.words, dur) : fromTranscript(tr.words, tr.segments);
    setLyrics(l, tr);
    return l;
  });
}

export async function transcribe(opts: { useVocals: boolean; language?: string }) {
  let error: unknown;
  const ok = await task('Transcribing vocals', async () => {
    try {
      // lyrics following a DAW stem: transcribe that stem (cleaner than the mix, and in its own time).
      // DAW song with no stem followed yet: only its lead vocal
      const daw = await import('./daw/lyrics');
      const lead = daw.autoLead();
      const src = lyricsStem() ?? lead?.src;
      const { runId } = await post('api/lyrics/transcribe', { ...opts, language: opts.language ?? (lyricsLang() || undefined), src, prompt: userLyrics().replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim() });
      await waitRun(runId);
      // the words go on that stem from here (only once there's a transcript: a failed run leaves the project alone)
      if (lead) daw.followLyrics(lead);
      return true;
    } catch (e) { error = e; throw e; }
  });
  // stop here: aligning anyway would bury the real error under “transcribe first” (or silently use an old transcript)
  if (!ok) throw error;
  return alignBest();
}

/** align the stored transcript: to the lyric sheet when there is one (keeps its line links), else to the plain transcript */
export async function alignBest() {
  const s = store.state.project.sheet;
  if (s?.blocks.some((b) => b.lines.some((l) => l.text.trim()))) {
    const { alignSheet } = await import('./lyrics/actions');
    return task('Aligning lyrics', () => alignSheet({ adopt: false }));
  }
  const l = await alignStored();
  // nothing written yet: the words become the lyric sheet (the Lyrics tab), as its main version
  if (!store.state.project.sheet?.blocks.length && !store.state.project.mainSheet) await task('Writing the lyric sheet', async () => (await import('./lyrics/actions')).seedFromTimed());
  return l;
}

export async function separateVocals() {
  return task('Isolating vocals', async () => {
    const { runId } = await post('api/lyrics/separate', {});
    await waitRun(runId);
  });
}

/** Local forced alignment of every line (inside its current window) → precise word boundaries. */
export async function refineTiming() {
  // on a DAW stem: refine the stem's own words against the stem
  const stem = lyricsStem();
  const l = stem ? store.state.project.daw!.lyrics! : store.state.project.lyrics;
  if (!l?.lines.length) return;
  return task('Refining word timing', async () => {
    const lines = l.lines.map((line) => ({ words: line.words.map((w) => w.w), t0: lineStart(line), t1: lineEnd(line) }));
    const { runId } = await post('api/lyrics/refine', { lines, src: stem ?? undefined });
    await waitRun(runId);
    const out = await (await fetch('api/lyrics/refined')).json();
    const cur = stem ? store.state.project.daw?.lyrics : store.state.project.lyrics;
    if (!cur) return;
    setLyrics(applyRefined({ lines: cur.lines, source: cur.source }, out.words), { stem: stem ?? undefined, model: 'torchaudio MMS_FA' }, 'Refine word timing');
  });
}

// ---- cues -------------------------------------------------------------------------------------------

export function addCue(t: number, label?: string, end?: number) {
  const p = store.state.project;
  const n = (p.cues?.length ?? 0) + 1;
  const cue: Cue = { id: uid('c'), t: +Math.max(0, Math.min(p.duration, t)).toFixed(3), label: label ?? `C${n}` };
  if (end !== undefined && end > cue.t + CUE_MIN) cue.end = +Math.min(p.duration, end).toFixed(3);
  store.edit((d) => { d.cues = [...(d.cues ?? []), cue].sort((a, b) => a.t - b.t); });
  return cue;
}
/** change a cue (label, colour, type, times): kept inside the song, a range at least CUE_MIN long */
export function editCue(id: string, fn: (c: Cue) => void, merge?: string) {
  store.edit((d) => {
    const c = d.cues?.find((x) => x.id === id);
    if (!c) return;
    fn(c as Cue);
    c.t = +Math.max(0, Math.min(d.duration, c.t)).toFixed(3);
    if (c.end !== undefined) {
      if (!Number.isFinite(c.end)) c.end = undefined;
      else c.end = +Math.max(c.t + CUE_MIN, Math.min(d.duration, c.end)).toFixed(3);
      if (c.end !== undefined && c.end <= c.t) c.end = undefined;
    }
    if (c.end === undefined) delete c.end;
    d.cues!.sort((a, b) => a.t - b.t);
  }, merge);
}
/** a point becomes a range of `len` seconds (or the rest of the song); a range becomes a point at its start */
export const toggleCueRange = (id: string, len = 4) => editCue(id, (c) => { if (isRange(c)) (c as Cue).end = undefined; else c.end = c.t + len; });
export const removeCue = (id: string) => store.edit((d) => { d.cues = (d.cues ?? []).filter((c) => c.id !== id); });
export const renameCue = (id: string, label: string) => store.edit((d) => { const c = d.cues?.find((x) => x.id === id); if (c) c.label = label; }, `cue-label-${id}`);
/** move a cue to `t`; a range keeps its length */
export const moveCue = (id: string, t: number) =>
  store.edit((d) => {
    const c = d.cues?.find((x) => x.id === id);
    if (!c) return;
    const len = isRange(c) ? c.end! - c.t : 0;
    c.t = +Math.max(0, Math.min(d.duration - len, t)).toFixed(3);
    if (len) c.end = +(c.t + len).toFixed(3);
    d.cues?.sort((a, b) => a.t - b.t);
  }, `cue-move-${id}`);
/** drag one edge of a range cue (the other stays) */
export const moveCueEdge = (id: string, edge: 'start' | 'end', t: number) =>
  editCue(id, (c) => { if (!isRange(c)) { c.t = t; return; } if (edge === 'start') c.t = Math.min(t, c.end! - CUE_MIN); else c.end = Math.max(t, c.t + CUE_MIN); }, `cue-${edge}-${id}`);

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download the timed lyrics as subtitles: .srt (one cue per line) or .lrc. */
export function downloadTimed(format: 'srt' | 'lrc') {
  const l = store.state.project.lyrics;
  if (l?.lines.length) download(format === 'srt' ? toSRT(l) : toLRC(l), `lyrics.${format}`);
}

// ---- transcription language ----------------------------------------------------------------------

/** ISO code that helps Whisper ('' = let it detect); a per-browser choice */
export const lyricsLang = () => { try { return localStorage.getItem('mv.lyrics.lang') ?? ''; } catch { return ''; } };
export const setLyricsLang = (v: string) => { try { localStorage.setItem('mv.lyrics.lang', v.trim()); } catch { /* ignore */ } };

