// The main lyric sheet ↔ the timed lyrics (captions). The sheet is where the words and line breaks are written; the
// timed lyrics carry when each word is sung. One version of the sheet is the main one: its edits re-flow the timed
// words (typos, new line breaks) without losing their timing, and words retyped on the timeline come back to it.
// Drafts (any other version) leave the timed lyrics alone. Pure.
import { produce } from 'immer';
import { lineTimes, lyricWords, normalize, SheetClock, singText, sorted, syncLinks } from './sheet';
import type { LineStamp, Span } from './sheet';
import { projectLyrics, toStem } from './dawLyrics';
import { alignTokens, norm } from './lyrics';
import { uid } from './project';
import type { DawLyrics, LyricLine, LyricSheet, LyricWord, Lyrics, Project, SheetBlock } from './types';

type P = Pick<Project, 'sheet' | 'lyrics' | 'daw' | 'duration' | 'mainSheet' | 'waves'>;
type Ref = { block: string; line: string };

/** is the working sheet the main lyrics? (until a version is tagged, it is) */
export const isMainSheet = (p: Pick<Project, 'sheet' | 'mainSheet'>) => !p.mainSheet?.id || p.sheet?.version?.id === p.mainSheet.id;

const sungLines = (s: LyricSheet) => sorted(s).flatMap((b) => b.lines.map((l) => ({ ref: { block: b.id, line: l.id }, section: b.name, words: lyricWords(l.text) })).filter((l) => l.words.length));
const signature = (s: LyricSheet) => sungLines(s).map((l) => `${l.ref.block}/${l.ref.line}:${l.words.join(' ')}`).join('\n');
const timedSource = (p: Pick<Project, 'lyrics' | 'daw'>): LyricLine[] => (p.daw?.lyrics ?? p.lyrics)?.lines ?? [];
/** do the timed lyrics point back at lines of this sheet? */
const linkedTo = (lines: LyricLine[], s: LyricSheet) => {
  const ids = new Set(s.blocks.flatMap((b) => b.lines.map((l) => l.id)));
  return lines.some((l) => l.sheet && ids.has(l.sheet.line));
};

// ---- re-flow: new words and line breaks onto old timing -------------------------------------------------

interface NewWord extends LyricWord { /** the old word it came from (-1: nothing to go by) */ from: number; retimed: boolean }

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Timing for the words of `next`, taken from `old`: matches keep theirs, rewrites share the time of what they replace. */
export function retimeWords(old: LyricWord[], next: string[], duration: number, starts: boolean[] = []): NewWord[] {
  const match = alignTokens(next.map(norm), old.map((w) => norm(w.w)));
  // identical spellings the comparison form drops (non-latin scripts) still pair positionally below
  const out: NewWord[] = new Array(next.length);
  const keep = (i: number, j: number) => { const o = old[j]; out[i] = { ...o, w: next[i], from: j, retimed: false }; };
  const share = (idx: number[], a: number, b: number, from: (k: number) => number) => {
    const weights = idx.map((i) => norm(next[i]).length + 2);
    const total = weights.reduce((x, y) => x + y, 0);
    let t = a;
    idx.forEach((i, k) => {
      const d = ((b - a) * weights[k]) / total;
      out[i] = { w: next[i], t: r3(t), e: r3(t + d), src: 'interp', p: 0, from: from(k), retimed: true };
      t += d;
    });
  };
  let pi = -1, pj = -1;
  const anchors = [...match.flatMap((m, i) => (m.j >= 0 ? [[i, m.j]] : [])), [next.length, old.length]];
  for (const [i, j] of anchors) {
    const ni = Array.from({ length: i - pi - 1 }, (_, k) => pi + 1 + k);
    const oj = Array.from({ length: j - pj - 1 }, (_, k) => pj + 1 + k);
    if (ni.length && ni.length === oj.length) ni.forEach((n, k) => keep(n, oj[k]));
    else if (ni.length && oj.length) share(ni, old[oj[0]].t, old[oj[oj.length - 1]].e, (k) => oj[Math.floor((k * oj.length) / ni.length)]);
    else if (ni.length) {
      // words added: into the pause after the previous word, else they split a neighbour's time with it
      const prev = pj >= 0 ? old[pj] : undefined, after = j < old.length ? old[j] : undefined;
      const a = prev?.e ?? 0, b = after?.t ?? duration;
      if (b - a >= ni.length * 0.12) {
        const len = Math.min(b - a, ni.length * 0.35);
        // words opening a line lead into the word that follows; otherwise they trail the one before
        if (prev && !(after && starts[ni[0]] && !starts[i])) share(ni, a, a + len, () => pj); else share(ni, b - len, b, () => (after ? j : -1));
      } else if (prev && out[pi]) {
        share([pi, ...ni], out[pi].t, Math.max(out[pi].e, a), () => pj);
      } else if (after) {
        share(ni, after.t, (after.t + after.e) / 2, () => j);
        if (i < next.length) { keep(i, j); out[i] = { ...out[i], t: r3((after.t + after.e) / 2), retimed: true }; pi = i; pj = j; continue; }
      } else share(ni, a, a + ni.length * 0.3, () => pj);
    }
    if (i < next.length) keep(i, j);
    pi = i; pj = j;
  }
  return out;
}

const plain = ({ from: _f, retimed: _r, ...w }: NewWord): LyricWord => w;

type Sung = ReturnType<typeof sungLines>;

/** sheet lines in song order: each where the timed lyrics have it; new lines stay by their neighbours */
function inSongOrder(lines: Sung, timed: LyricLine[]): Sung {
  const at = new Map<string, number>();
  for (const l of timed) if (l.sheet) for (const k of [`${l.sheet.block}/${l.sheet.line}`, l.sheet.line]) if (!at.has(k)) at.set(k, l.words[0].t);
  if (!at.size) return lines;
  const known = lines.map((l) => at.get(`${l.ref.block}/${l.ref.line}`) ?? at.get(l.ref.line));
  let last = known.find((k) => k !== undefined) ?? 0;
  const keys = known.map((k) => (last = k ?? last));
  return lines.map((l, i) => ({ l, k: keys[i], i })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.l);
}

/** which timed words the sheet had a word for (matched, or standing where one of its words stood) */
function covered(old: LyricWord[], had: string[]): boolean[] {
  const match = alignTokens(old.map((w) => norm(w.w)), had.map(norm));
  const out = match.map((m) => m.j >= 0);
  let pi = -1, pj = -1;
  for (const [i, j] of [...match.flatMap((m, i) => (m.j >= 0 ? [[i, m.j]] : [])), [old.length, had.length]]) {
    for (let k = 1; k <= Math.min(i - pi - 1, j - pj - 1); k++) out[pi + k] = true;
    pi = i; pj = j;
  }
  return out;
}

/**
 * The timed lyrics rewritten to the sheet's sung lines. Lyrics on a DAW stem are rewritten there (words the
 * arrangement doesn't play stay as they are). `before` is the sheet as it was: timed words it never had (a vocal block
 * extended to reveal more of the take, say) are not the edit's to remove, so they stay. Without it the sheet is the
 * whole truth. Returns the changed project keys, or null when there's nothing to do.
 */
export function relyric(p: P, before?: LyricSheet): { lyrics?: Lyrics; daw?: P['daw'] } | null {
  if (!p.sheet) return null;
  const stem = p.daw?.lyrics;
  const proj = stem ? projectLyrics(p.daw!, p.waves) : null;
  const source = stem?.lines ?? p.lyrics?.lines ?? [];
  const timed = (proj?.lyrics.lines ?? source).filter((l) => l.words.length);
  const all = timed.flatMap((l) => l.words);
  const lines = inSongOrder(sungLines(p.sheet), timed);
  if (!all.length || !lines.length) return null;

  // timeline word → the source word it plays (without a stem they are the same words)
  const offs: number[] = [];
  let acc = 0;
  for (const l of source) { offs.push(acc); acc += l.words.length; }
  const refs = proj ? timed.flatMap((l) => proj.refs.get(l.id)!) : [];
  const idx = proj ? refs.map((r) => offs[r.li] + r.k) : source.flatMap((l, li) => l.words.map((_, k) => offs[li] + k));
  const toSource = (j: number, t: number) => (proj ? toStem(refs[j].block, t, all[j].src === 'manual') : t); // hand-set words go unclamped, as in the projection

  const has = before ? covered(all, inSongOrder(sungLines(before), timed).flatMap((l) => l.words)) : all.map(() => true);
  const mine = all.flatMap((_, j) => (has[j] ? [j] : []));
  const old = mine.map((j) => all[j]);
  const words = retimeWords(old, lines.flatMap((l) => l.words), p.duration, lines.flatMap((l) => l.words.map((_, k) => !k)));
  const grouped: { ref: Ref; section: string; words: NewWord[] }[] = [];
  let n = 0;
  for (const l of lines) { grouped.push({ ref: l.ref, section: l.section, words: words.slice(n, n + l.words.length) }); n += l.words.length; }

  // what each rewritten word turned into, and in which new line
  const became = new Map<number, { word: NewWord; g: number }[]>(mine.map((j) => [j, []]));
  grouped.forEach((g, gi) => g.words.forEach((word) => became.get(mine[Math.max(0, word.from)])?.push({ word, g: gi })));
  const plays = new Map<number, number[]>();
  idx.forEach((f, j) => { if (has[j]) plays.set(f, [...(plays.get(f) ?? []), j]); });

  const flat = source.flatMap((l, li) => l.words.map((w) => ({ w, li })));
  const slots = flat.map(({ w, li }, f) => {
    const js = plays.get(f);
    if (!js) return { li, words: [{ g: -1, w }] }; // not the sheet's: stays
    // a word played twice: take the occurrence that was edited
    const edited = (j: number) => became.get(j)!.length !== 1 || became.get(j)![0].word.w !== all[j].w;
    const j = js.find((x) => became.get(x)!.length && edited(x)) ?? js.find((x) => became.get(x)!.length) ?? js[0];
    return { li, words: became.get(j)!.map(({ word, g }) => ({ g, w: word.retimed ? { ...plain(word), t: toSource(j, word.t), e: toSource(j, word.e) } : { ...w, w: word.w } })) };
  });
  // a word that stays goes along with the rest of its line
  slots.forEach((s, f) => {
    if (s.words[0]?.g !== -1) return;
    for (const dir of [-1, 1]) {
      for (let i = f + dir; slots[i]?.li === s.li; i += dir) {
        const near = slots[i].words[dir < 0 ? slots[i].words.length - 1 : 0];
        if (near && near.g >= 0) { s.words = [{ g: near.g, w: s.words[0].w }]; return; }
      }
    }
  });

  const used = new Set<string>();
  const claim = (id: string) => { const r = used.has(id) ? uid('ly') : id; used.add(r); return r; };
  const out: LyricLine[] = [];
  let key = '';
  for (const s of slots) for (const { g, w } of s.words) {
    const k = g < 0 ? `o${s.li}` : `g${g}`;
    if (k !== key) {
      out.push(g < 0 ? { ...source[s.li], id: claim(source[s.li].id), words: [] } : { id: claim(source[s.li].id), section: grouped[g].section, sheet: grouped[g].ref, words: [] });
      key = k;
    }
    out[out.length - 1].words.push(w);
  }
  if (JSON.stringify(out) === JSON.stringify(source)) return null;
  if (!stem) return { lyrics: { ...p.lyrics!, lines: out } };
  const lyr: DawLyrics = { ...stem, lines: out };
  return { daw: { ...p.daw!, lyrics: lyr } };
}

// ---- line times typed as text (the Raw view's "start --> end" stamps) -------------------------------------

const refKey = (r: Ref) => `${r.block}/${r.line}`;

/** when each sheet line is sung (`block/line` → first word's start, last word's end); the earliest if sung twice */
export function sungTimes(timed: LyricLine[]): Map<string, Span> {
  const m = new Map<string, Span>();
  for (const l of timed) {
    if (!l.sheet || !l.words.length) continue;
    const k = refKey(l.sheet), t = l.words[0].t, e = l.words[l.words.length - 1].e;
    const p = m.get(k);
    if (!p || t < p.t) m.set(k, { t, e });
  }
  return m;
}

export interface TypedTime extends LineStamp { section?: string; words: string[] }

/**
 * The timed lyrics with sheet lines put at typed start / end times: a line's words keep their places inside it,
 * stretched to the new span (an end before the start just moves the line) and marked hand-set. A stamped line the
 * timed lyrics don't have yet gets one, its words spread by length. Null when nothing changes.
 */
export function retimeLines(lyrics: Lyrics | undefined, stamps: TypedTime[], duration: number): Lyrics | null {
  if (!stamps.length) return null;
  const lines = [...(lyrics?.lines ?? [])];
  const clamp = (x: number) => r3(Math.max(0, Math.min(duration || Infinity, x)));
  let changed = false;
  for (const st of stamps) {
    // the occurrence sungTimes shows: the earliest line with this ref
    let i = -1;
    lines.forEach((l, k) => { if (l.sheet && refKey(l.sheet) === refKey(st) && l.words.length && (i < 0 || l.words[0].t < lines[i].words[0].t)) i = k; });
    if (i >= 0) {
      const ws = lines[i].words;
      const a = ws[0].t, b = ws[ws.length - 1].e;
      const t0 = st.t, t1 = st.e > st.t ? st.e : st.t + (b - a);
      const k = b - a > 1e-3 ? (t1 - t0) / (b - a) : 0;
      const words = ws.map((w, j) => (k
        ? { ...w, t: clamp(t0 + (w.t - a) * k), e: clamp(t0 + (w.e - a) * k), src: 'manual' as const }
        : { ...w, t: clamp(t0 + ((t1 - t0) * j) / ws.length), e: clamp(t0 + ((t1 - t0) * (j + 0.92)) / ws.length), src: 'manual' as const }));
      lines[i] = { ...lines[i], words };
      changed = true;
      continue;
    }
    if (!st.words.length) continue;
    const t1 = st.e > st.t ? st.e : st.t + st.words.length * 0.35;
    const weights = st.words.map((w) => norm(w).length + 2);
    const total = weights.reduce((x, y) => x + y, 0);
    let t = st.t;
    const words: LyricWord[] = st.words.map((w, j) => {
      const d = ((t1 - st.t) * weights[j]) / total;
      const out = { w, t: clamp(t), e: clamp(t + d * 0.92), src: 'manual' as const, p: 1 };
      t += d;
      return out;
    });
    const at = lines.findIndex((l) => l.words.length && l.words[0].t > st.t);
    lines.splice(at < 0 ? lines.length : at, 0, { id: uid('ly'), section: st.section, sheet: { block: st.block, line: st.line }, words });
    changed = true;
  }
  return changed ? { ...(lyrics ?? {}), lines } : null;
}

// ---- where the song sings it ----------------------------------------------------------------------------

/** move blocks / line lengths to where the song actually sings them (`only`: just these blocks) */
export function adoptTiming(d: LyricSheet, lyrics: Lyrics | undefined, only?: Set<string>) {
  if (!lyrics) return;
  const c = new SheetClock(d);
  const bpb = d.beatsPerBar;
  const byBlock = new Map<string, LyricLine[]>();
  for (const l of lyrics.lines) if (l.sheet && l.words.length) { const a = byBlock.get(l.sheet.block) ?? []; a.push(l); byBlock.set(l.sheet.block, a); }
  const doneLinks = new Set<string>();
  const order = sorted(d).map((b) => b.id); // the layout's song order, before blocks move
  const startOf = (ls: LyricLine[]) => { const a = c.beat(ls[0].words[0].t), bar = Math.floor(a / bpb) * bpb; return Math.max(0, a - bar < 1.01 ? bar : Math.floor(a)); };
  // where each sung block will start, so one can't run (rounded up to whole bars) into the next and push it later
  const nextStart = new Map<string, number>();
  if (!only) {
    let next: number | undefined;
    for (const id of [...order].reverse()) {
      const ls = byBlock.get(id);
      if (next !== undefined) nextStart.set(id, next);
      if (ls?.length) next = startOf(ls);
    }
  }
  for (const b of sorted(d)) {
    const ls = byBlock.get(b.id);
    if (!ls?.length || (only && !only.has(b.id))) continue;
    const e = c.beat(ls[ls.length - 1].words[ls[ls.length - 1].words.length - 1].e);
    b.at = startOf(ls);
    b.len = Math.max(bpb, Math.ceil((e - b.at) / bpb) * bpb);
    const nx = nextStart.get(b.id);
    if (nx !== undefined && b.at + b.len > nx) b.len = Math.max(1, nx - b.at);
    if (b.link && doneLinks.has(b.link)) continue;
    if (b.link) doneLinks.add(b.link);
    // sung lines get their real lengths (up to the next sung line)
    const starts = new Map(ls.map((l) => [l.sheet!.line, c.beat(l.words[0].t)]));
    const sungIdx = b.lines.map((l, i) => (starts.has(l.id) ? i : -1)).filter((i) => i >= 0);
    const times = lineTimes(b);
    sungIdx.forEach((i, k) => {
      const t0 = k === 0 ? b.at : starts.get(b.lines[i].id) ?? times[i].at;
      const t1 = k < sungIdx.length - 1 ? starts.get(b.lines[sungIdx[k + 1]].id)! : b.at + b.len;
      b.lines[i].beats = +Math.max(0.5, t1 - t0).toFixed(2);
    });
    if (b.link) syncLinks(d, b.id);
  }
  if (!only) fitUnsung(d, order, byBlock);
  normalize(d);
}

/**
 * Blocks the song never sings (stage directions like "[Hard stop]" from a pasted prompt) keep the placeholder length they
 * were pasted with. Left alone, normalize() ripples every sung block after them later by that much, so the sheet drifts
 * further from the song with each one. They go where they stand in the song order, shrunk to the gap before the next
 * sung block (at least a beat; past the last sung block, a beat each).
 */
function fitUnsung(d: LyricSheet, order: string[], sung: Map<string, LyricLine[]>) {
  const byId = new Map(d.blocks.map((b) => [b.id, b]));
  const seq = order.map((id) => byId.get(id)).filter((b): b is SheetBlock => !!b);
  let cursor = 0;
  seq.forEach((b, i) => {
    if (sung.get(b.id)?.length) { cursor = Math.max(cursor, b.at + b.len); return; }
    if (b.lines.some((l) => lyricWords(l.text).length)) return; // has words the song didn't match: not ours to squeeze
    const next = seq.slice(i + 1).find((x) => sung.get(x.id)?.length);
    const room = next ? next.at - cursor : 0;
    b.at = cursor;
    b.len = Math.max(1, next ? Math.min(b.len, room) : 1);
    cursor = b.at + b.len;
  });
}

// ---- the store rules ------------------------------------------------------------------------------------

const quietly = <T extends P>(after: T, f: () => T): T => {
  // odd project data must never take the editor down: the edit goes through, the sync is skipped
  try { return f(); } catch (e) { console.warn('lyric sync skipped', e); return after; }
};

/** Store rule (before syncDawLyrics): the main sheet's words or line breaks changed → the timed lyrics follow. */
export function syncMainSheet<T extends P>(before: T, after: T): T {
  if (!after.sheet || !before.sheet || after.sheet === before.sheet) return after;
  if (after.lyrics !== before.lyrics || after.daw?.lyrics !== before.daw?.lyrics) return after; // both written: an aligner
  if (!isMainSheet(after)) return after;
  return quietly(after, () => {
    const src = timedSource(after);
    if (!linkedTo(src, before.sheet!) && !linkedTo(src, after.sheet!)) return after;
    if (signature(before.sheet!) === signature(after.sheet!)) return after;
    const r = relyric(after, before.sheet);
    if (!r) return after;
    const next: T = { ...after, ...r };
    const timeline = next.daw?.lyrics ? projectLyrics(next.daw, next.waves).lyrics : next.lyrics;
    const text = (s: LyricSheet, id: string) => JSON.stringify(s.blocks.find((b) => b.id === id)?.lines.map((l) => [l.id, l.text]));
    const changed = new Set(after.sheet!.blocks.filter((b) => text(before.sheet!, b.id) !== text(after.sheet!, b.id)).map((b) => b.id));
    return { ...next, sheet: produce(next.sheet!, (d) => adoptTiming(d as LyricSheet, timeline, changed)) };
  });
}

/** Store rule (after syncDawLyrics): words retyped in the timed lyrics (the timeline's lyrics lane) → the main sheet. */
export function syncSheetFromTimed<T extends P>(before: T, after: T): T {
  if (!after.sheet || after.sheet !== before.sheet || !isMainSheet(after)) return after;
  const a = timedSource(before), b = timedSource(after);
  if (a === b || !a.length) return after;
  return quietly(after, () => {
    const text = (l: LyricLine) => l.words.map((w) => w.w).join(' ');
    const prev = new Map(a.map((l) => [l.id, text(l)]));
    const edits = new Map<string, { was: string; now: string }>();
    for (const l of b) {
      const was = prev.get(l.id);
      if (l.sheet && was !== undefined && was !== text(l)) edits.set(l.sheet.line, { was, now: text(l) });
    }
    if (!edits.size) return after;
    const sheet = produce(after.sheet!, (d) => {
      for (const blk of d.blocks) for (const l of blk.lines) { const e = edits.get(l.id); if (e && singText(l.text) === singText(e.was)) l.text = e.now; }
    });
    return sheet === after.sheet ? after : { ...after, sheet };
  });
}
