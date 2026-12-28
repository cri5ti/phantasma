// Script time, pure (no React, DOM or CodeMirror): what a script is worth in seconds before anything is shot. The text
// is cut into scenes of dialogue lines and action paragraphs (`extract`), each gets an estimated duration (`speechSeconds`,
// `readingSeconds`), the scenes are laid out one after another (`seed`), and the three operations the storyboard timeline
// needs are here too: the word delta (`wordDelta`, `retime`: what a text edit does to a line's duration) and the ripple
// (`resizeItem`, `removeItem`, `insertItem`: what a duration change does to what follows it in the scene and to the scenes
// after it). The script only ever *seeds* time; after that the durations belong to the person (Spec: .ideas/storyboards1-spec.md §3.4, §4).
import { classify, NOTE_RE, startsNode, type Line } from './fountain';
import { alignTokens } from './lyrics';
import { splitNodes, type ScriptNode } from './script';
import { projectLyrics as S } from './settings/project';

// ---- pace ----------------------------------------------------------------------------------------------------------

export interface Pace {
  /** spoken words per second (an average word) */
  speech: number;
  /** words per second a reader takes in an action paragraph */
  reading: number;
  /** the pauses and least lengths (default: DEFAULT_TIMING). Not stored with a storyboard: the editor passes the project's */
  timing?: Timing;
}
/** the project's pace (Settings → Project → Lyrics → Script pace); its defaults, ≈ 155 words a minute spoken, about 240 read */
export const DEFAULT_PACE: Pace = { speech: S['script.paceSpeech'].def, reading: S['script.paceReading'].def };
export const PACE_LIMITS = {
  speech: [S['script.paceSpeech'].min!, S['script.paceSpeech'].max!] as const,
  reading: [S['script.paceReading'].min!, S['script.paceReading'].max!] as const,
};
/** speech and reading kept in their limits (the timing is left out: it is the project's, never stored) */
export const cleanPace = (p: Partial<Pace> | null | undefined): Pace => {
  const n = (v: unknown, d: number, [lo, hi]: readonly [number, number]) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return { speech: n(p?.speech, DEFAULT_PACE.speech, PACE_LIMITS.speech), reading: n(p?.reading, DEFAULT_PACE.reading, PACE_LIMITS.reading) };
};

/** time units an average word is worth (`letters + 2` for 4.5 letters): the pace is stated for that word */
const AVG_WEIGHT = 6.5;
const PAUSE = { comma: 0.25, stop: 0.4, long: 0.5, paren: 0.4 };
/** the pauses and least lengths of the estimate (Settings → Project → Lyrics → Script timing) */
export interface Timing {
  /** the quiet between two lines of dialogue by the same voice / by another */
  gapSame: number;
  gapOther: number;
  /** between two lines of one speech */
  gapLine: number;
  minLine: number;
  minAction: number;
  /** a scene with nothing in it yet */
  emptyScene: number;
}
export const DEFAULT_TIMING: Timing = {
  gapSame: S['script.gapSame'].def, gapOther: S['script.gapOther'].def, gapLine: S['script.gapLine'].def,
  minLine: S['script.minLine'].def, minAction: S['script.minAction'].def, emptyScene: S['script.emptyScene'].def,
};
const timingOf = (pace: Pace | undefined): Timing => pace?.timing ?? DEFAULT_TIMING;
/** the least an action block gives up when dialogue eats into it */
export const MIN_BLOCK = 0.5;

// ---- words ---------------------------------------------------------------------------------------------------------

const ALNUM = /[\p{L}\p{N}]/u;
const ALNUM_G = /[\p{L}\p{N}]/gu;
/** the words of a text: notes ([[…]]) are not spoken; a token with no letter or digit (a dash) is not a word */
export const wordsOf = (text: string): string[] => text.replace(NOTE_RE, ' ').split(/\s+/).filter((w) => ALNUM.test(w));
/** how much time a word takes, in units: its letters (any script) + 2, so it works in any language */
export const weightOf = (w: string) => (w.match(ALNUM_G)?.length ?? 0) + 2;
export const weightOfText = (text: string) => wordsOf(text).reduce((a, w) => a + weightOf(w), 0);
/** the comparison form of a word: lower case, no accents or punctuation (any script) */
const norm = (w: string) => w.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');

/** the pauses the punctuation of a text asks for. The mark that ends the text is not counted: the line ends there. */
function pausesOf(text: string): number {
  const t = text.replace(NOTE_RE, ' ').trim();
  let s = 0;
  const re = /\.\.\.|…|—|--|[,;:]|[.?!]+/g;
  for (const m of t.matchAll(re)) {
    if (m.index! + m[0].length >= t.length) continue;
    const next = t[m.index! + m[0].length];
    if (m[0] === '.' && /\d/.test(next) && /\d/.test(t[m.index! - 1] ?? '')) continue; // 3.5
    s += /^(\.\.\.|…|—|--)$/.test(m[0]) ? PAUSE.long : /^[.?!]+$/.test(m[0]) ? PAUSE.stop : PAUSE.comma;
  }
  return s;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** how long a line of dialogue takes to say: its words at the pace, the pauses its punctuation asks for, 0.4 s for each
 *  parenthetical (a beat), and never under a second */
export function speechSeconds(text: string, pace: Pace = DEFAULT_PACE, parens = 0): number {
  const w = weightOfText(text);
  const min = timingOf(pace).minLine;
  if (!w && !parens) return min;
  return r3(Math.max(min, w / (AVG_WEIGHT * pace.speech) + pausesOf(text) + parens * PAUSE.paren));
}
/** how long an action paragraph takes to read: at least two seconds */
export const readingSeconds = (text: string, pace: Pace = DEFAULT_PACE): number => r3(Math.max(timingOf(pace).minAction, weightOfText(text) / (AVG_WEIGHT * pace.reading)));

// ---- the script as scenes, dialogue and action ---------------------------------------------------------------------

/** dialogue / lyric: spoken or sung, one after another. action: a descriptive paragraph, with no time of its own until
 *  one is given. label: a centered line (`> he stands up <`), drawn in the middle of the picture while it lasts */
export type ItemKind = 'dialogue' | 'action' | 'lyric' | 'label';
/** an overlay is laid over the dialogue instead of between its lines: it never pushes or closes up what is around it */
export const isOverlay = (k: ItemKind) => k === 'action' || k === 'label';
export interface Item {
  kind: ItemKind;
  /** the script node it is in */
  node: string;
  /** its place among the node's dialogue lines and action paragraphs (0, 1, 2 …): what the layer that follows it remembers */
  index: number;
  /** the first and last line of it in the whole text (0-based) */
  line: number;
  endLine: number;
  /** dialogue: who speaks (upper case) and the cue's extension ("V.O.") */
  speaker?: string;
  ext?: string;
  /** what is said or read: notes and parentheticals out, lines joined by a space */
  text: string;
  /** dialogue: how many parentheticals it has (each is a beat) */
  parens: number;
  /** dialogue: the line of the character's cue this line is under (a speech of several lines is several items under one cue) */
  cue?: number;
  /** dialogue: not the first line of its speech (no name over it, a shorter pause before it) */
  cont?: boolean;
}
export interface Scene {
  node: string;
  kind: 'scene' | 'chapter';
  /** the heading as written (a scene), or the chapter's title */
  title: string;
  /** chapter: 1…6 */
  level?: number;
  place?: string;
  tod?: string;
  /** the line of the heading (a node that starts with other text: the node's first line) */
  line: number;
  items: Item[];
}

/** a node of the script, or a text cut into nodes at its chapter and scene headings */
export function extract(nodes: ScriptNode[] | string): Scene[] {
  const list: ScriptNode[] = typeof nodes === 'string' ? splitNodes(nodes).map((text, i) => ({ id: `n${i}`, text })) : nodes;
  const out: Scene[] = [];
  let at = 0;
  for (const n of list) {
    out.push(sceneOf(n, at));
    at += n.text.split('\n').length - 1; // a node keeps its own line break: the next one starts on the line after its last
  }
  return out;
}

function sceneOf(n: ScriptNode, line0: number): Scene {
  const lines = classify(n.text);
  const head: Line | undefined = lines[0] && startsNode(lines[0]) ? lines[0] : undefined;
  const scene: Scene = {
    node: n.id, kind: head?.kind === 'chapter' ? 'chapter' : 'scene',
    title: head ? (head.title ?? head.text).trim() : '', level: head?.level, place: head?.place, tod: head?.tod,
    line: line0, items: [],
  };
  const clean = (t: string) => t.replace(NOTE_RE, ' ').replace(/\s+/g, ' ').trim();
  let index = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind === 'character') {
      // a speech: every line of what is said is an item of its own (a parenthetical is a beat on the line after it)
      let j = i + 1, parens = 0, first = true;
      for (; j < lines.length && (lines[j].kind === 'dialogue' || lines[j].kind === 'paren'); j++) {
        if (lines[j].kind === 'paren') { parens++; continue; }
        const text = clean(lines[j].text);
        if (!text) continue;
        scene.items.push({ kind: 'dialogue', node: n.id, index: index++, line: line0 + j, endLine: line0 + j, speaker: l.speaker, ext: l.ext, text, parens, cue: line0 + i, cont: !first });
        first = false; parens = 0;
      }
      if (first && parens) scene.items.push({ kind: 'dialogue', node: n.id, index: index++, line: line0 + i, endLine: j - 1 + line0, speaker: l.speaker, ext: l.ext, text: '', parens, cue: line0 + i, cont: false });
      else if (parens && scene.items.length) scene.items[scene.items.length - 1].parens += parens;
      i = j - 1;
    } else if (l.kind === 'lyric') {
      // a sung line each
      const text = clean(l.text.replace(/^~\s*/, ''));
      if (text) scene.items.push({ kind: 'lyric', node: n.id, index: index++, line: line0 + i, endLine: line0 + i, text, parens: 0 });
    } else if (l.kind === 'centered') {
      const text = clean(l.text.trim().replace(/^>\s*/, '').replace(/\s*<$/, ''));
      if (text) scene.items.push({ kind: 'label', node: n.id, index: index++, line: line0 + i, endLine: line0 + i, text, parens: 0 });
    } else if (l.kind === 'action') {
      let j = i;
      const parts: string[] = [];
      for (; j < lines.length && lines[j].kind === 'action'; j++) parts.push(lines[j].text.replace(/^!/, ''));
      const text = clean(parts.join(' '));
      if (text) scene.items.push({ kind: 'action', node: n.id, index: index++, line: line0 + i, endLine: line0 + j - 1, text, parens: 0 });
      i = j - 1;
    }
  }
  return scene;
}

// ---- seeding: the first timing -------------------------------------------------------------------------------------

export interface Placed {
  item: Item;
  start: number;
  dur: number;
  /** the storyboard clip that holds it (core/storyboardComp.ts) */
  layer?: string;
  /** its time is the script's estimate, not the person's */
  estimated?: boolean;
  /** dialogue: the words' times to write (core/storyboardWords.ts format) instead of deriving them from the clip's old ones */
  words?: string;
}
export interface SceneLayout {
  scene: Scene;
  start: number;
  /** what the person set; at least as long as what is inside once the layout is made */
  dur: number;
  /** the storyboard clip of the scene */
  layer?: string;
  estimated?: boolean;
  items: Placed[];
}
export interface Layout { scenes: SceneLayout[]; total: number }

/** how long an item takes by the estimate */
export const estimateItem = (it: Item, pace: Pace = DEFAULT_PACE): number => (isOverlay(it.kind) ? readingSeconds(it.text, pace) : speechSeconds(it.text, pace, it.parens));
/** the quiet that goes between two lines of dialogue: longer when the voice changes */
export const gapBetween = (a: Item | undefined, b: Item, tm: Timing = DEFAULT_TIMING): number => (a && !isOverlay(a.kind) && !isOverlay(b.kind) ? (b.cont ? tm.gapLine : a.speaker === b.speaker ? tm.gapSame : tm.gapOther) : 0);

/** every scene laid out one after another: dialogue by the estimate with a pause between lines; a label is laid over the
 *  line it follows (it takes no time of its own); an action paragraph has no time until one is given (it is left out);
 *  a scene is as long as what is in it. Only used when a storyboard starts. */
export function seed(scenes: Scene[], pace: Pace = DEFAULT_PACE): Layout {
  let t = 0;
  const out: SceneLayout[] = scenes.map((scene) => {
    let c = 0;
    let prev: Item | undefined;
    let over = 0; // how far a label sticks out past the spoken lines
    const items: Placed[] = [];
    for (const item of scene.items) {
      if (item.kind === 'action') continue;
      if (item.kind === 'label') {
        const p: Placed = { item, start: r3(t + c), dur: estimateItem(item, pace), estimated: true };
        over = Math.max(over, c + p.dur);
        items.push(p);
        continue;
      }
      c += gapBetween(prev, item, timingOf(pace));
      const p: Placed = { item, start: r3(t + c), dur: estimateItem(item, pace), estimated: true };
      c += p.dur;
      prev = item;
      items.push(p);
    }
    c = Math.max(c, over);
    // a scene with nothing in it yet gets a few seconds; a chapter heading alone carries no time
    const dur = items.length ? r3(c) : scene.kind === 'chapter' ? 0 : timingOf(pace).emptyScene;
    const s: SceneLayout = { scene, start: r3(t), dur, items, estimated: true };
    t += dur;
    return s;
  });
  return { scenes: out, total: r3(t) };
}

/** a text straight to its layout (what the read-only time column shows) */
export const estimate = (text: string, pace: Pace = DEFAULT_PACE): Layout => seed(extract(text), pace);

export interface Span { node: string; title: string; level: number; start: number; end: number }
/** the chapters as ranges over the scenes: a chapter lasts until the next one of its level or above (they carry no time of their own) */
export function chapterSpans(l: Layout): Span[] {
  const out: Span[] = [];
  l.scenes.forEach((s, i) => {
    if (s.scene.kind !== 'chapter') return;
    const level = s.scene.level ?? 1;
    const next = l.scenes.slice(i + 1).find((x) => x.scene.kind === 'chapter' && (x.scene.level ?? 1) <= level);
    out.push({ node: s.scene.node, title: s.scene.title, level, start: s.start, end: next ? next.start : l.total });
  });
  return out;
}

/** what the margin shows beside the text: at the first line of a scene, a chapter or an item */
export interface Mark {
  line: number; kind: 'chapter' | 'scene' | ItemKind; t: number; dur: number;
  /** the speaker, a scene's place */ label?: string;
  /** what it is: the script node and the item's index in it (−1: the scene or chapter itself) */
  node: string; index: number;
  /** false: an action paragraph nobody gave a time yet (t is 0) */
  set: boolean;
}
export function marks(l: Layout): Mark[] {
  const out: Mark[] = [];
  const chapters = new Map(chapterSpans(l).map((c) => [c.node, c]));
  for (const s of l.scenes) {
    const ch = chapters.get(s.scene.node);
    const node = s.scene.node;
    out.push(ch ? { line: s.scene.line, kind: 'chapter', t: ch.start, dur: ch.end - ch.start, label: ch.title, node, index: -1, set: true }
      : { line: s.scene.line, kind: 'scene', t: s.start, dur: s.dur, label: s.scene.place, node, index: -1, set: true });
    const placed = new Map(s.items.map((p) => [p.item.index, p]));
    for (const it of s.scene.items.length ? s.scene.items : s.items.map((p) => p.item)) {
      const p = placed.get(it.index);
      if (p) out.push({ line: it.line, kind: it.kind, t: p.start, dur: p.dur, label: it.speaker, node, index: it.index, set: true });
      else if (it.kind === 'action') out.push({ line: it.line, kind: 'action', t: 0, dur: 0, node, index: it.index, set: false });
    }
  }
  return out;
}

// ---- the word delta: what a text edit does to a line's time --------------------------------------------------------

export interface Delta {
  /** words the new text has that the old one had, as written or nearly (a typo mended) */
  kept: number;
  removed: number;
  inserted: number;
  /** the weight (letters + 2) of every word, before and after */
  oldWeight: number;
  newWeight: number;
  /** nothing of the old words is left but there are new ones */
  rewritten: boolean;
}

/** compare two texts word by word: which words stay, go and come */
export function wordDelta(before: string, after: string): Delta {
  const a = wordsOf(before), b = wordsOf(after);
  const m = alignTokens(b.map(norm), a.map(norm));
  const kept = m.filter((x) => x.j >= 0 && x.s >= 0.8).length;
  return {
    kept, removed: a.length - kept, inserted: b.length - kept,
    oldWeight: a.reduce((x, w) => x + weightOf(w), 0), newWeight: b.reduce((x, w) => x + weightOf(w), 0),
    rewritten: a.length > 0 && b.length > 0 && kept === 0,
  };
}

/** for every word of `after`, the index of the word of `before` it is (or nearly is), else −1 */
export function alignWords(before: string, after: string): number[] {
  const a = wordsOf(before), b = wordsOf(after);
  return alignTokens(b.map(norm), a.map(norm)).map((x) => (x.j >= 0 && x.s >= 0.8 ? x.j : -1));
}

export interface Timed { text: string; dur: number; trimIn?: number; trimOut?: number }
export interface Retimed { dur: number; trimIn: number; trimOut: number; /** a rewrite: the duration is a fresh estimate, not a ratio */ rewritten: boolean; /** no words are left: the line is gone */ gone: boolean }

/** the duration (and trims) of a line after its words changed: `D × new weight / old weight`, so the speaking pace of the
 *  line stays; a rewrite with no word in common is estimated again. A pure ratio, so running it backwards restores the
 *  duration (a rewrite is not invertible: the caller keeps the old values). */
export function retime(old: Timed, after: string, pace: Pace = DEFAULT_PACE, parens = 0): Retimed {
  const trimIn = old.trimIn ?? 0, trimOut = old.trimOut ?? 0;
  const d = wordDelta(old.text, after);
  if (!d.newWeight) return { dur: 0, trimIn, trimOut, rewritten: false, gone: true };
  if (!d.oldWeight || d.rewritten) return { dur: speechSeconds(after, pace, parens), trimIn: 0, trimOut: 0, rewritten: d.rewritten, gone: false };
  const f = d.newWeight / d.oldWeight;
  return { dur: old.dur * f, trimIn: trimIn * f, trimOut: trimOut * f, rewritten: false, gone: false };
}

// ---- ripple: what a change of duration does to what follows ------------------------------------------------------

export interface Ripple { /** the ripple edit mode: on by default */ on: boolean; /** the least an action block keeps when dialogue eats into it */ minBlock?: number }
export const RIPPLE_ON: Ripple = { on: true };

const copy = (l: Layout): Layout => ({ total: l.total, scenes: l.scenes.map((s) => ({ ...s, items: s.items.map((p) => ({ ...p })) })) });
const endOf = (s: SceneLayout) => s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start);

/** shift items `from…` of a scene by `d`; what then sticks out past the scene's end first takes the dead space after the
 *  edited item (action blocks shrink, down to a minimum), and only then makes the scene longer (the scenes after it move) */
export function push(l: Layout, si: number, from: number, d: number, min: number, eatFrom = from) {
  const s = l.scenes[si];
  for (let k = from; k < s.items.length; k++) s.items[k].start = r3(s.items[k].start + d);
  let over = r3(endOf(s) - (s.start + s.dur));
  for (let k = eatFrom; k < s.items.length && over > 0; k++) {
    const b = s.items[k];
    if (b.item.kind !== 'action') continue;
    const give = Math.min(over, Math.max(0, b.dur - min));
    if (give <= 0) continue;
    b.dur = r3(b.dur - give);
    for (let j = k + 1; j < s.items.length; j++) s.items[j].start = r3(s.items[j].start - give);
    over = r3(over - give);
  }
  if (over > 0) grow(l, si, over);
}
function grow(l: Layout, si: number, by: number) {
  l.scenes[si].dur = r3(l.scenes[si].dur + by);
  for (let k = si + 1; k < l.scenes.length; k++) {
    l.scenes[k].start = r3(l.scenes[k].start + by);
    for (const p of l.scenes[k].items) p.start = r3(p.start + by);
  }
  l.total = r3(l.total + by);
}

/** action paragraphs are a sequence of their own in a scene, and so are labels: one after another, never overlapping their own kind.
 *  A label may lie over a paragraph (it is an annotation inside it). Whatever starts first stays; one that starts before the one
 *  ahead of it ends is pushed to its end (durations are kept). The scene grows when the last one sticks out. Dialogue is not touched. */
export function settleActions(layout: Layout): Layout {
  const l = copy(layout);
  l.scenes.forEach((s, si) => {
    for (const kind of ['action', 'label'] as const) {
      const acts = s.items.filter((p) => p.item.kind === kind).sort((a, b) => a.start - b.start || a.item.index - b.item.index);
      let at = -Infinity;
      for (const p of acts) {
        if (p.start < at - 1e-6) p.start = r3(at);
        at = p.start + p.dur;
      }
    }
    const over = r3(endOf(s) - (s.start + s.dur));
    if (over > 0) grow(l, si, over);
  });
  return l;
}

/** give an item another duration. With the ripple on, later items of the scene move by the difference. */
export function resizeItem(layout: Layout, si: number, ii: number, dur: number, r: Ripple = RIPPLE_ON): Layout {
  const l = copy(layout);
  const p = l.scenes[si]?.items[ii];
  if (!p) return layout;
  const d = r3(Math.max(0, dur) - p.dur);
  p.dur = r3(Math.max(0, dur));
  if (r.on && d !== 0 && !isOverlay(p.item.kind)) push(l, si, ii + 1, d, r.minBlock ?? MIN_BLOCK);
  return l;
}

/** take an item out. With the ripple on the gap it leaves closes (the items after it come up to where it began). */
export function removeItem(layout: Layout, si: number, ii: number, r: Ripple = RIPPLE_ON): Layout {
  const l = copy(layout);
  const s = l.scenes[si];
  const p = s?.items[ii];
  if (!p) return layout;
  const next = s.items[ii + 1];
  const gap = next ? r3(next.start - p.start) : 0;
  s.items.splice(ii, 1);
  if (r.on && gap > 0 && !isOverlay(p.item.kind)) for (let k = ii; k < s.items.length; k++) s.items[k].start = r3(s.items[k].start - gap);
  return l;
}

/** put a new item after item `after` of a scene (−1: at its start), at the end of the one before it plus the usual pause,
 *  by the estimate unless a duration is given. With the ripple on, later items are pushed (see `push`); off, they stay
 *  and the new one may overlap them. */
export function insertItem(layout: Layout, si: number, after: number, item: Item, pace: Pace = DEFAULT_PACE, r: Ripple = RIPPLE_ON, dur?: number): Layout {
  const l = copy(layout);
  const s = l.scenes[si];
  if (!s) return layout;
  const prev = s.items[after];
  const start = prev ? r3(prev.start + prev.dur + gapBetween(prev.item, item, timingOf(pace))) : s.start;
  const d = dur ?? estimateItem(item, pace);
  const next = s.items[after + 1];
  // the later items move only as far as the new one needs: dead space after the one before it takes it in first
  const need = next && !isOverlay(item.kind) ? Math.max(0, r3(start + d + gapBetween(item, next.item, timingOf(pace)) - next.start)) : 0;
  s.items.splice(after + 1, 0, { item, start, dur: d, estimated: dur === undefined });
  if (r.on && !isOverlay(item.kind)) push(l, si, after + 2, need, r.minBlock ?? MIN_BLOCK);
  if (endOf(s) > s.start + s.dur) grow(l, si, r3(endOf(s) - (s.start + s.dur)));
  return l;
}

/** move or resize items without ripple: set what the layout holds for one item (the caller says what it wants) */
export function setItem(layout: Layout, si: number, ii: number, start: number, dur: number): Layout {
  const l = copy(layout);
  const p = l.scenes[si]?.items[ii];
  if (!p) return layout;
  p.start = r3(Math.max(l.scenes[si].start, start));
  p.dur = r3(Math.max(0, dur));
  p.estimated = false;
  if (endOf(l.scenes[si]) > l.scenes[si].start + l.scenes[si].dur) grow(l, si, r3(endOf(l.scenes[si]) - (l.scenes[si].start + l.scenes[si].dur)));
  return l;
}

/** the end of what is in a scene: the least it can be cut to */
export const contentEnd = (s: SceneLayout) => endOf(s);

/** give a scene another length: what follows moves with its end (scenes are one after another). `scale`:
 *  - false: what is in it stays; the scene cannot get shorter than that;
 *  - 'overlays': its action paragraphs and labels are scaled with it (start and duration, from the scene's start), its spoken lines
 *    stay; it cannot get shorter than they reach;
 *  - true: every item is scaled with it. */
export function resizeScene(layout: Layout, si: number, dur: number, scale: boolean | 'overlays' = false): Layout {
  const l = copy(layout);
  const s = l.scenes[si];
  if (!s) return layout;
  const fixed = scale === true ? [] : scale === 'overlays' ? s.items.filter((p) => !isOverlay(p.item.kind)) : s.items;
  const least = fixed.length ? r3(fixed.reduce((m, p) => Math.max(m, p.start + p.dur), s.start) - s.start) : 0;
  const to = r3(Math.max(least, MIN_BLOCK, dur));
  const by = r3(to - s.dur);
  if (!by) return layout;
  if (scale && s.dur > 0) {
    const f = to / s.dur;
    for (const p of s.items) {
      if (scale === 'overlays' && !isOverlay(p.item.kind)) continue;
      p.start = r3(s.start + (p.start - s.start) * f); p.dur = r3(p.dur * f); p.estimated = false;
    }
  }
  s.dur = to;
  s.estimated = false;
  for (let k = si + 1; k < l.scenes.length; k++) {
    l.scenes[k].start = r3(l.scenes[k].start + by);
    for (const p of l.scenes[k].items) p.start = r3(p.start + by);
  }
  l.total = r3(l.total + by);
  return l;
}

// ---- clocks --------------------------------------------------------------------------------------------------------

/** the short form of a time: "6 s", "6.5 s" under a minute, "1:23" from a minute on */
export function shortClock(t: number): string {
  const x = Math.max(0, t);
  if (x >= 59.95) return clock(Math.round(x));
  const r = Math.round(x * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)} s`;
}

/** 83.4 → "1:23", 3723 → "1:02:03" (tenths are for the narrow places that ask for them) */
export function clock(t: number, tenths = false): string {
  const x = Math.max(0, t);
  const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60);
  const sec = x % 60;
  const s = tenths ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
