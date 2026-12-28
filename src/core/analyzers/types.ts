// Analyzers: checks that read a project and report things worth a second look (the "!" in the timeline toolbar).
// Pure functions of the project — no UI, no side effects — so the editor, scripts and tests can all run them.
// To add one: write an Analyzer (id, name, hint, run) in its own file here and append it to ANALYZERS in index.ts.
import type { AudioData } from '../audio';
import type { Tempo } from '../tempo';
import type { Comp, Layer, MediaItem, Project, Track } from '../types';

export interface Issue {
  analyzer: string;
  /** warn = probably a mistake; info = worth knowing, may be on purpose */
  severity: 'warn' | 'info';
  /** one line: what is wrong */
  title: string;
  /** the clip it is about (shown in front of the title) */
  name?: string;
  /** more: why, and what to do */
  detail?: string;
  /** the composition it is in (null = the main one) */
  comp: string | null;
  /** the clip to select when the issue is opened */
  layer?: string;
  /** the span, on that composition's clock (s) */
  t0: number;
  t1: number;
  /** what identifies the finding when dismissed (default: analyzer, composition, clip and span) */
  key?: string;
}

/** the id a dismissal is stored under: the same finding gets the same key until it changes (another span, another clip) */
export const issueKey = (i: Issue) => i.key ?? `${i.analyzer}|${i.comp ?? ''}|${i.layer ?? ''}|${i.t0.toFixed(2)}|${i.t1.toFixed(2)}`;

export interface AnalyzerCtx {
  project: Project;
  media: MediaItem[];
  /** for params modulated by the song */
  audio: AudioData | null;
  tempo: Tempo;
  opts: AnalyzerOpts;
}

/** the thresholds a person can change (the editor passes Settings → Stages → Analyzers) */
export interface AnalyzerOpts {
  /** reading speed, characters a second (lyrics on screen) */
  cps: number;
  /** a cross fade is flagged when the picture dips below this share (0..1) */
  crossfadeDip: number;
  /** a loop this long (s) or longer counts as restarting at the end while the repeat is under `loopTail` s */
  loopLong: number;
  loopTail: number;
}

export interface Analyzer {
  id: string;
  name: string;
  /** what it looks for (shown under its name) */
  hint: string;
  run(ctx: AnalyzerCtx): Issue[];
}

export interface AnalyzerResult {
  analyzer: Analyzer;
  issues: Issue[];
  /** it crashed on something in the project: the message (the other analyzers still ran) */
  error?: string;
}

// ---- helpers shared by the analyzers ----------------------------------------------------------------------------

export interface Place {
  /** the composition's id (null = the main one) */
  id: string | null;
  c: Project | Comp;
}

/** the main composition and every comp, in that order */
export const places = (p: Project): Place[] => [{ id: null, c: p }, ...(p.comps ?? []).map((c) => ({ id: c.id, c }))];

/**
 * clips that are part of the picture: switched on, on a track that isn't hidden. (Solo is left out on purpose: it is
 * a way of listening in, not what the video is, so it must not make every other clip look missing.)
 */
export function showing(c: { tracks: Track[]; layers: Layer[] }): Layer[] {
  const hidden = new Set(c.tracks.filter((t) => t.hidden).map((t) => t.id));
  return c.layers.filter((l) => l.kind !== 'audio' && l.enabled && !hidden.has(l.track ?? ''));
}

/** m:ss.ss, like the timeline's clock */
export function clock(t: number): string {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
}

/** "3 frames" / "1 frame" */
export const frames = (n: number) => `${n} frame${n === 1 ? '' : 's'}`;

export const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
