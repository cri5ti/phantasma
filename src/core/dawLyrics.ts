// Lyrics that follow a DAW vocal stem. The words are kept on the stem, in the stem's own time (`daw.lyrics`); the
// timeline lyrics (`project.lyrics` — the Edit lane, the lyric generators, the Lyrics stage's "where it's sung") are
// their projection through the stem's blocks: move / split / sweep / duplicate a vocal block and its words come along,
// delete it and they go. Edits made on the projection are written back to the stem through the block each word sits
// in. The store keeps the two in step (editor/daw/lyricsSync.ts). Pure.
import type { DawBlock, DawLyrics, DawSession, LyricLine, LyricWord, Lyrics, WaveEdit } from './types';

/** where a projected word came from: its block, source line and word index */
export interface WordRef { block: DawBlock; li: number; k: number }

/** the least of a word a block must play for it to count as sung there, when it doesn't hold the word's middle (s) */
const EDGE = 0.12;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/**
 * The blocks that play the lyrics' stem, in timeline order. A block that plays a Wave edit (src `wave:<id>`, `waves`
 * the project's edits) counts through the pieces of the stem it still plays: one block per such piece (id
 * `<block>~<piece>`), so words follow cuts and pastes made there (reversed pieces carry none).
 */
export function lyricBlocks(s: DawSession, src = s.lyrics?.src, waves?: WaveEdit[]): DawBlock[] {
  const out: DawBlock[] = [];
  for (const t of s.tracks) for (const b of t.blocks) {
    if (b.mute || !src) continue;
    if (b.src === src) { out.push(b); continue; }
    if (b.src.startsWith('wave:')) {
      const w = waves?.find((x) => x && `wave:${x.id}` === b.src);
      if (!w || !Array.isArray(w.pieces)) continue;
      let at = 0;
      out.push(...through(b, src, w.pieces.map((p) => { const r = { ...p, at }; at += p.dur; return r; })));
    } else if (Array.isArray(b.origin)) out.push(...through(b, src, b.origin));
  }
  return out.sort((a, b) => a.start - b.start);
}

/** a block's stretches of `src`, from the map of where its audio came from (`at`: time in what the block plays) */
function through(b: DawBlock, src: string, map: { src: string; at: number; offset: number; dur: number; reverse?: boolean }[]): DawBlock[] {
  const out: DawBlock[] = [];
  map.forEach((p, i) => {
    if (!p || p.src !== src || p.reverse) return;
    const lo = Math.max(p.at, b.offset), hi = Math.min(p.at + p.dur, b.offset + b.dur);
    if (hi - lo < 1e-3) return;
    out.push({ id: `${b.id}~${i}`, src, start: r3(b.start + (lo - b.offset)), offset: r3(p.offset + (lo - p.at)), dur: r3(hi - lo) });
  });
  return out;
}

/** stem time → timeline time through a block (clamped to the block, unless `free`) */
export const toTimeline = (b: DawBlock, t: number, free = false) => r3(free ? b.start + (t - b.offset) : Math.max(b.start, Math.min(b.start + b.dur, b.start + (t - b.offset))));
/** timeline time → stem time through a block (clamped to its window, unless `free`) */
export const toStem = (b: DawBlock, t: number, free = false) => r3(free ? b.offset + (t - b.start) : Math.max(b.offset, Math.min(b.offset + b.dur, b.offset + (t - b.start))));
/** hand-set words keep the times the person gave them, even past their block's edge or over a gap between blocks
 * (the words may be sung on another track than the lyrics' stem); machine timings stay on the audio that plays */
const isFree = (w: LyricWord) => w.src === 'manual';

/**
 * The timeline lyrics: every source line through every block whose window holds its words (a word belongs to the
 * block holding its middle; a word no block holds that way — transcripts stretch phrase edges over the silence the
 * blocks leave out — goes to the block it overlaps most; a hand-set word no block plays at all rides with the
 * nearest word of its line that one does, unclamped). A line cut by a plain split continues seamlessly and stays one line; a line played by
 * two separate blocks (a duplicated chorus) appears twice. Line ids are `<line>@<block>`.
 */
export function projectLyrics(s: DawSession, waves?: WaveEdit[]): { lyrics: Lyrics; refs: Map<string, WordRef[]> } {
  const L = s.lyrics;
  const refs = new Map<string, WordRef[]>();
  if (!L) return { lyrics: { lines: [] }, refs };
  const blocks = lyricBlocks(s, L.src, waves);
  const pieces: { line: LyricLine; refs: WordRef[]; li: number }[] = [];
  const holds = (b: DawBlock, w: LyricWord) => { const m = (w.t + w.e) / 2; return m >= b.offset && m < b.offset + b.dur; };
  const overlap = (b: DawBlock, w: LyricWord) => Math.min(w.e, b.offset + b.dur) - Math.max(w.t, b.offset);
  /** the block an edge word spills out of */
  const edge = (w: LyricWord) => (blocks.some((b) => holds(b, w)) ? undefined
    : blocks.reduce<DawBlock | undefined>((best, b) => (overlap(b, w) >= Math.max(EDGE, best ? overlap(best, w) : 0) ? b : best), undefined));
  L.lines.forEach((l, li) => {
    const spill = l.words.map(edge);
    const owners = l.words.map((w, k) => blocks.filter((b) => holds(b, w) || spill[k] === b));
    const own = owners.map((o) => o.length > 0);
    l.words.forEach((w, k) => {
      if (own[k] || !isFree(w)) return;
      for (let d = 1; d < l.words.length; d++) {
        const j = own[k - d] ? k - d : own[k + d] ? k + d : -1;
        if (j >= 0) { owners[k] = owners[j]; break; }
      }
    });
    for (const b of blocks) {
      const ks: number[] = [];
      l.words.forEach((_, k) => { if (owners[k].includes(b)) ks.push(k); });
      if (!ks.length) continue;
      const words: LyricWord[] = ks.map((k) => { const w = l.words[k], f = isFree(w); return { ...w, t: toTimeline(b, w.t, f), e: toTimeline(b, w.e, f) }; });
      pieces.push({ li, refs: ks.map((k) => ({ block: b, li, k })), line: { ...l, id: `${l.id}@${b.id}`, words } });
    }
  });
  pieces.sort((a, b) => a.line.words[0].t - b.line.words[0].t || a.li - b.li);
  // re-join a line cut by a split: same source line, next words, playing on without a jump
  const out: typeof pieces = [];
  for (const p of pieces) {
    const q = out[out.length - 1];
    const qr = q?.refs[q.refs.length - 1], pr = p.refs[0];
    if (q && q.li === p.li && qr && pr.k === qr.k + 1
      && Math.abs((pr.block.start - pr.block.offset) - (qr.block.start - qr.block.offset)) < 0.002) {
      q.line = { ...q.line, words: [...q.line.words, ...p.line.words] };
      q.refs = [...q.refs, ...p.refs];
    } else out.push({ ...p });
  }
  for (const p of out) refs.set(p.line.id, p.refs);
  return { lyrics: { lines: out.map((p) => p.line), source: L.source }, refs };
}

const same = (a: LyricLine, b: LyricLine) => a === b || JSON.stringify(a.words) === JSON.stringify(b.words);
let seq = 0;
const newId = () => `ly${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * Edits made on the timeline lyrics (`after`, vs the projection `before` of `s`) → the stem's lines. Changed words
 * map back through their own block; a line whose word count changed (retyped, split, removed words) is replaced
 * within its blocks' range; a deleted line takes its words with it; a new line (no `@` id) is placed through the
 * block under its first word. Machine-timed words stay inside the block windows; hand-set ones (an edit makes a
 * word hand-set) map through their block unclamped, keeping exactly where the person put them.
 */
export function writeBack(s: DawSession, before: Lyrics | undefined, after: Lyrics | undefined, waves?: WaveEdit[]): LyricLine[] {
  const L = s.lyrics!;
  const { refs } = projectLyrics(s, waves);
  const lines = L.lines.map((l) => ({ ...l, words: [...l.words] }));
  const prev = new Map((before?.lines ?? []).map((l) => [l.id, l]));
  const now = new Map((after?.lines ?? []).map((l) => [l.id, l]));
  // per source line: word replacements, applied from the end so indices hold
  const edits: { li: number; k0: number; k1: number; words: LyricWord[] }[] = [];
  for (const [id, p] of prev) {
    const r = refs.get(id);
    if (!r?.length) continue;
    const a = now.get(id);
    if (a && same(a, p)) continue;
    const li = r[0].li, k0 = r[0].k, k1 = r[r.length - 1].k;
    if (!a) { edits.push({ li, k0, k1, words: [] }); continue; }
    if (a.words.length === r.length) {
      a.words.forEach((w, i) => { const f = isFree(w); lines[li].words[r[i].k] = { ...w, t: toStem(r[i].block, w.t, f), e: toStem(r[i].block, w.e, f) }; });
      continue;
    }
    // re-typed: map each new word through the block under it (the line's blocks, by time)
    const blk = (t: number) => r.find((x) => t >= x.block.start - 1e-6 && t <= x.block.start + x.block.dur + 1e-6)?.block ?? r[0].block;
    edits.push({ li, k0, k1, words: a.words.map((w) => { const b = blk(w.t), f = isFree(w); return { ...w, t: toStem(b, w.t, f), e: toStem(b, w.e, f) }; }) });
  }
  edits.sort((x, y) => x.li - y.li || y.k0 - x.k0);
  for (const e of edits) lines[e.li].words.splice(e.k0, e.k1 - e.k0 + 1, ...e.words);
  // new lines
  const blocks = lyricBlocks(s, L.src, waves);
  for (const a of after?.lines ?? []) {
    if (prev.has(a.id) || !a.words.length) continue;
    const b = blocks.find((x) => a.words[0].t >= x.start - 1e-6 && a.words[0].t < x.start + x.dur);
    if (!b) continue;
    lines.push({ ...a, id: a.id.includes('@') ? newId() : a.id, words: a.words.map((w) => { const f = isFree(w); return { ...w, t: toStem(b, w.t, f), e: toStem(b, w.e, f) }; }) });
  }
  return lines.filter((l) => l.words.length).sort((x, y) => x.words[0].t - y.words[0].t);
}

/**
 * Timeline lyrics (e.g. aligned on the full song, before the DAW) → the stem's lines, through the blocks under
 * each word (stems line up with the song, so an untouched arrangement maps 1:1). Words over no block are dropped.
 */
export function adoptLyrics(s: DawSession, src: string, l: Lyrics, waves?: WaveEdit[]): DawLyrics {
  const blocks = lyricBlocks(s, src, waves);
  const at = (t: number) => blocks.find((b) => t >= b.start - 1e-6 && t < b.start + b.dur) ?? null;
  const lines = l.lines.map((line) => ({
    ...line,
    id: line.id.includes('@') ? line.id.split('@')[0] : line.id,
    words: line.words.flatMap((w) => { const b = at((w.t + w.e) / 2); return b ? [{ ...w, t: toStem(b, w.t), e: toStem(b, w.e) }] : []; }),
  })).filter((x) => x.words.length);
  return { src, lines, source: l.source };
}

/** words per projected line → which block plays it (for drawing lyrics on the DAW lanes) */
export const projectedWords = (s: DawSession, waves?: WaveEdit[]) => projectLyrics(s, waves).lyrics.lines.flatMap((l) => l.words.map((w) => ({ ...w, line: l.id })));

/**
 * Store rule (runs after every edit, inside the same undo step): keep project.lyrics = the projection of the stem's
 * words. A DAW edit (blocks moved, words re-timed) re-projects; an edit of project.lyrics itself (the Edit lane, an
 * aligner) is written back to the stem first. Projects without DAW lyrics are left alone.
 */
export function syncDawLyrics<P extends { daw?: DawSession; lyrics?: Lyrics; waves?: WaveEdit[] }>(before: P, after: P): P {
  const L = after.daw?.lyrics;
  // a Wave edit of a vocal block moves its words too
  if (!L || (after.daw === before.daw && after.lyrics === before.lyrics && after.waves === before.waves)) return after;
  let daw = after.daw!;
  const lyricsEdited = after.lyrics !== before.lyrics && after.daw?.lyrics === before.daw?.lyrics && !!before.daw?.lyrics;
  if (lyricsEdited) daw = { ...daw, lyrics: { ...L, lines: writeBack(before.daw!, before.lyrics, after.lyrics, before.waves) } };
  const proj = projectLyrics(daw, after.waves).lyrics;
  const unchanged = after.lyrics && JSON.stringify(after.lyrics.lines) === JSON.stringify(proj.lines);
  if (unchanged && daw === after.daw) return after;
  return { ...after, daw, lyrics: unchanged ? after.lyrics : { ...proj, source: daw.lyrics!.source } };
}
