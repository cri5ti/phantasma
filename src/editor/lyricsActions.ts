// Lyrics timing actions: transcribe → align to the user's lyrics → (optional) isolate vocals + refine word timing.
import { alignLyrics, applyRefined, fromTranscript, lineEnd, lineStart, toLRC, toSRT, type AsrSegment, type AsrWord } from '../core/lyrics';
import { uid } from '../core/project';
import type { Draft } from 'immer';
import type { Cue, Lyrics, Project } from '../core/types';
import { feedsVideo } from '../core/daw';
import { sb, task } from './storyActions';
import { store } from './store';

export interface LyricsTools {
  openai: boolean; transcribeModel: string; python: boolean; demucs: boolean; torchaudio: boolean;
  install: string; vocals: boolean; transcript: boolean; busy: string | null;
}
export interface Transcript { model: string; at: string; source: string; /** the DAW stem it was made from (stem time) */ stem?: string; duration?: number; language?: string; text: string; words: AsrWord[]; segments: AsrSegment[] }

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

export const lyricsTools = async (): Promise<LyricsTools> => (await fetch('/api/lyrics/tools')).json();

async function post(url: string, body: unknown): Promise<{ runId: string }> {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}

/** wait for a background job (an AI-log run) to finish */
async function waitRun(id: string) {
  store.set({ aiRun: id });
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const r = await (await fetch(`/api/ai/runs/${id}`)).json();
    if (r.status === 'done') return r;
    if (r.status === 'error') throw new Error(r.error ?? 'job failed');
  }
}

const userLyrics = () => sb().brief.lyrics;

function setLyrics(l: Lyrics, tr?: { stem?: string; model?: string }, label = 'Align the lyrics') {
  store.edit((p) => placeTimed(p, l, tr), { label });
}

/** Align the stored transcript to the lyrics text (no API call) — rerun after fixing the lyrics. */
export async function alignStored() {
  return task('Aligning lyrics', async () => {
    const r = await fetch('/api/lyrics/transcript');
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
  return task('Transcribing vocals', async () => {
    // lyrics following a DAW stem: transcribe that stem (cleaner than the mix, and in its own time)
    const src = lyricsStem() ?? undefined;
    const { runId } = await post('/api/lyrics/transcribe', { ...opts, src, prompt: userLyrics().replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim() });
    await waitRun(runId);
  }).then(() => alignBest());
}

/** align the stored transcript: to the lyric sheet when there is one (keeps its line links), else to the brief text */
export async function alignBest() {
  const s = store.state.project.sheet;
  if (s?.blocks.some((b) => b.lines.some((l) => l.text.trim()))) {
    const { alignSheet } = await import('./lyrics/actions');
    return task('Aligning lyrics', () => alignSheet({ adopt: false }));
  }
  return alignStored();
}

export async function separateVocals() {
  return task('Isolating vocals', async () => {
    const { runId } = await post('/api/lyrics/separate', {});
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
    const { runId } = await post('/api/lyrics/refine', { lines, src: stem ?? undefined });
    await waitRun(runId);
    const out = await (await fetch('/api/lyrics/refined')).json();
    const cur = stem ? store.state.project.daw?.lyrics : store.state.project.lyrics;
    if (!cur) return;
    setLyrics(applyRefined({ lines: cur.lines, source: cur.source }, out.words), { stem: stem ?? undefined, model: 'torchaudio MMS_FA' }, 'Refine word timing');
  });
}

/** Timed lines → the storyboard brief (LRC), so the AI plans against real timings. */
export function lyricsToBrief() {
  const l = store.state.project.lyrics;
  if (!l?.lines.length) return;
  store.editSB((d) => { d.brief.lyrics = toLRC(l); });
}

// ---- cues -------------------------------------------------------------------------------------------

export function addCue(t: number, label?: string) {
  const p = store.state.project;
  const n = (p.cues?.length ?? 0) + 1;
  const cue: Cue = { id: uid('c'), t: +Math.max(0, Math.min(p.duration, t)).toFixed(3), label: label ?? `C${n}` };
  store.edit((d) => { d.cues = [...(d.cues ?? []), cue].sort((a, b) => a.t - b.t); });
  return cue;
}
export const removeCue = (id: string) => store.edit((d) => { d.cues = (d.cues ?? []).filter((c) => c.id !== id); });
export const renameCue = (id: string, label: string) => store.edit((d) => { const c = d.cues?.find((x) => x.id === id); if (c) c.label = label; }, `cue-label-${id}`);
export const moveCue = (id: string, t: number) =>
  store.edit((d) => { const c = d.cues?.find((x) => x.id === id); if (c) c.t = +Math.max(0, Math.min(d.duration, t)).toFixed(3); d.cues?.sort((a, b) => a.t - b.t); }, `cue-move-${id}`);

/** Download the timed lyrics as an .srt subtitle file (one cue per line). */
export function downloadSRT() {
  const l = store.state.project.lyrics;
  if (!l?.lines.length) return;
  const url = URL.createObjectURL(new Blob([toSRT(l)], { type: 'application/x-subrip;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'lyrics.srt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
