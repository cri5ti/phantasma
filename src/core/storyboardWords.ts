// The words of a storyboard dialogue clip, timed (spec: design/script.md "Storyboard"). A clip keeps one `[start, end]` per
// word, in seconds from the clip's start, written as "0.000-0.320 0.400-0.700 …" in `params.words` (the words themselves are
// `params.text`, counted the way `wordsOf` counts). They are seeded from the estimate (a word's share is its weight, a comma
// or a full stop leaves a pause after it), and from then on they follow the clip:
//   - the clip made longer or shorter scales them (`scaleWords`),
//   - the text edited keeps the words that stay with their own length and pauses, gives new words the average pace, drops
//     the removed ones, and fits the result to the clip's new length (`adaptWords`): "the words just follow",
//   - micro editing (`moveWord`, `trimWord`) moves or trims one word, leaving a pause, optionally pushing the words after it.
import { alignWords, weightOf, wordsOf } from './storyboard';

export type WordTimes = [number, number][];
export const MIN_WORD = 0.04;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export const formatWords = (ts: WordTimes): string => ts.map(([t, e]) => `${t.toFixed(3)}-${e.toFixed(3)}`).join(' ');

/** "0.000-0.320 0.400-0.700" → times, or null when it is not that */
export function parseWords(s: unknown): WordTimes | null {
  if (typeof s !== 'string' || !s.trim()) return null;
  const out: WordTimes = [];
  for (const p of s.trim().split(/\s+/)) {
    const m = /^(-?\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(p);
    if (!m) return null;
    const t = Number(m[1]), e = Number(m[2]);
    if (!Number.isFinite(t) || !Number.isFinite(e) || e < t) return null;
    out.push([t, e]);
  }
  return out;
}

/** the pause (in weight units) a word is followed by, by its punctuation */
function pauseAfter(token: string): number {
  if (/(\.\.\.|…)["')\]]*$/.test(token)) return 6;
  if (/[.!?]["')\]]*$/.test(token)) return 5;
  if (/[;:—–-]["')\]]*$/.test(token)) return 3;
  if (/,["')\]]*$/.test(token)) return 3;
  return 0;
}

/** the words of a text as the tokens the clip's timing counts (whitespace-separated, with a letter or digit) */
export const tokensOf = (text: string): string[] => text.split(/\s+/).filter((t) => wordsOf(t).length);

/** first timing of a line: a word's share of `dur` is its weight, a pause follows commas and full stops (not the last word) */
export function seedWords(text: string, dur: number): WordTimes {
  const toks = tokensOf(text);
  if (!toks.length || dur <= 0) return [];
  const w = toks.map((t) => weightOf(t));
  const p = toks.map((t, i) => (i < toks.length - 1 ? pauseAfter(t) : 0));
  const total = w.reduce((a, b) => a + b, 0) + p.reduce((a, b) => a + b, 0);
  const s = dur / total;
  let at = 0;
  return toks.map((_, i) => { const t = at * s; at += w[i]; const e = at * s; at += p[i]; return [r3(t), r3(Math.max(t, e))] as [number, number]; });
}

/** the clip got a different length: every word scales with it */
export const scaleWords = (ts: WordTimes, f: number): WordTimes => ts.map(([t, e]) => [r3(t * f), r3(e * f)]);

/** the text changed: kept words keep their length and the pause before them (when their neighbour was kept too), new words
 *  take the line's average pace, removed words and their pauses go; the whole is then fitted to the clip's new length */
export function adaptWords(oldText: string, old: WordTimes, newText: string, dur: number): WordTimes {
  const toks = tokensOf(newText);
  if (!toks.length || dur <= 0) return [];
  const before = wordsOf(oldText);
  if (old.length !== before.length) return seedWords(newText, dur);
  const map = alignWords(oldText, newText);
  if (map.length !== toks.length) return seedWords(newText, dur);
  const oldW = before.reduce((a, w) => a + weightOf(w), 0);
  const spoken = old.reduce((a, [t, e]) => a + (e - t), 0);
  const pace = oldW > 0 && spoken > 0 ? spoken / oldW : 0.07;
  const words = wordsOf(newText);
  const parts: { gap: number; len: number }[] = toks.map((_, k) => {
    const j = map[k];
    const len = j >= 0 ? old[j][1] - old[j][0] : weightOf(words[k]) * pace;
    let gap = 0;
    if (j >= 0 && k === 0) gap = old[j][0];
    else if (j >= 0 && map[k - 1] >= 0 && j === map[k - 1] + 1) gap = Math.max(0, old[j][0] - old[j - 1][1]);
    else if (k > 0) gap = pauseAfter(toks[k - 1]) * pace;
    return { gap, len };
  });
  let at = 0;
  const raw = parts.map((p) => { at += p.gap; const t = at; at += p.len; return [t, at] as [number, number]; });
  return scaleWords(raw, dur / Math.max(at, 1e-6));
}

// ---- micro editing ------------------------------------------------------------------------------------------------------

/** move word `i` by `dt`: it stays between its neighbours (a pause opens or closes beside it); with `ripple` the words after
 *  it move too, and the clip grows if they no longer fit (the caller does that). Returns the same array when nothing moves. */
export function moveWord(ts: WordTimes, i: number, dt: number, dur: number, ripple: boolean): WordTimes {
  const n = ts.length;
  if (i < 0 || i >= n) return ts;
  const lo = (i > 0 ? ts[i - 1][1] : 0) - ts[i][0];
  // ripple: the words after it go along, and the clip grows to hold them; else it stays between its neighbours
  const hi = ripple ? Infinity : (i < n - 1 ? ts[i + 1][0] : dur) - ts[i][1];
  const d = r3(Math.min(Math.max(dt, lo), Math.max(lo, hi)));
  if (!d) return ts;
  return ts.map(([t, e], k) => (k === i || (ripple && k > i) ? [r3(t + d), r3(e + d)] : [t, e]) as [number, number]);
}

/** trim a word's start or end to time `v`; the end with `ripple` carries the words after it */
export function trimWord(ts: WordTimes, i: number, edge: 'start' | 'end', v: number, dur: number, ripple: boolean): WordTimes {
  const n = ts.length;
  if (i < 0 || i >= n) return ts;
  const [t, e] = ts[i];
  if (edge === 'start') {
    const nt = r3(Math.min(e - MIN_WORD, Math.max(i > 0 ? ts[i - 1][1] : 0, v)));
    return nt === t ? ts : ts.map((x, k) => (k === i ? [nt, e] : x) as [number, number]);
  }
  const hi = ripple ? Infinity : i < n - 1 ? ts[i + 1][0] : dur;
  const ne = r3(Math.min(Math.max(t + MIN_WORD, v), Math.max(t + MIN_WORD, hi)));
  const d = ne - e;
  if (!d) return ts;
  return ts.map((x, k) => (k === i ? [t, ne] : ripple && k > i ? [r3(x[0] + d), r3(x[1] + d)] : x) as [number, number]);
}

/** open (or close) a pause before word `i`: it and the words after it move by `by` (the clip grows to hold them); the first word can start later */
export function pauseBefore(ts: WordTimes, i: number, by: number): WordTimes {
  const n = ts.length;
  if (i < 0 || i >= n) return ts;
  const lo = (i > 0 ? ts[i - 1][1] : 0) - ts[i][0];
  const d = r3(Math.max(by, lo));
  if (!d) return ts;
  return ts.map(([t, e], k) => (k >= i ? [r3(t + d), r3(e + d)] : [t, e]) as [number, number]);
}

/** a clip cut at `at` seconds: the words before it, and the words after it from the new clip's own start */
export function splitWords(ts: WordTimes, n: number, at: number, dur: number): [WordTimes, WordTimes] {
  const left = ts.slice(0, n).map(([t, e]) => [t, Math.min(e, at)] as [number, number]);
  const right = ts.slice(n).map(([t, e]) => [r3(Math.max(0, t - at)), r3(Math.min(dur - at, e - at))] as [number, number]);
  return [left, right];
}
