// What of a board is folded away, so that it shows where things stand instead of everything that was ever made: a finished shot as
// its approved clip, a rejected take behind the one that replaced it, a long prompt as its first lines. Nothing is changed or moved:
// this only says what to draw (the editor keeps which are open: editor/plan/folds.ts) and what to say in an outline. Pure.
import { awaitsVerdict, isApproved, isRejected } from './gen';
import { cardFiles, handleOf, holderMap, isAudioSrc, isBox, isVideoSrc, plainText, ROOT, statusOf, withMembers } from './plan';
import type { BoardItem } from './types';

export type Medium = 'clip' | 'still' | 'sound' | 'text';
export function mediumOf(c: BoardItem): Medium {
  const files = cardFiles(c);
  if (c.kind === 'media' || files.some(isVideoSrc)) return 'clip';
  if (files.some((f) => !isAudioSrc(f))) return 'still';
  return files.length ? 'sound' : 'text';
}
export const wordsIn = (c: Pick<BoardItem, 'text'>) => plainText(c.text).split(/\s+/).filter(Boolean).length;
/** something is still to come of it, or it asks the person something */
export const isWaiting = (c: BoardItem) => !!(c.gen || c.proposal || c.ask);
/** generated, and there */
const isResult = (c: BoardItem) => !!c.source?.job && !c.gen && cardFiles(c).length > 0;

/** words from which a prompt that was used is shown in short, and any other text */
export const PROMPT_WORDS = 40, LONG_WORDS = 180;

/** what a name is a take of: "@clip-pocket-2" → "clip-pocket", "@board-02-fix" → "board-02" */
function takeKey(title: string | undefined): string | undefined {
  const h = (handleOf(title) ?? title ?? '').toLowerCase().trim();
  const numbered = /^\p{L}+[-_ ]?\d+\p{L}?(?=$|[-_ ])/u.exec(h)?.[0];
  return numbered ?? (h.replace(/[-_ ](?:v?\d+|fix|retry|again|new|final)$/u, '') || undefined);
}
/** the same, or one the other with a number put after it ("moves-a", "moves-a2"; not "shot-1", "shot-12") */
const sameKey = (a: string, b: string) => a === b || [[a, b], [b, a]].some(([x, y]) => /\p{L}$/u.test(x) && y.startsWith(x) && /^\d+$/.test(y.slice(x.length)));

export interface Made {
  byId: Map<string, BoardItem>;
  /** card → the frame or group it is directly in (ROOT: the board) */
  in: Map<string, string>;
  /** result → the cards of this board its prompt is on */
  from: Map<string, string[]>;
  /** prompt card → what was made from it */
  results: Map<string, string[]>;
}
const madeMemo = new WeakMap<BoardItem[], Made>();
/** which card was made from which. A result whose prompt card is not known here belongs to the text right before it */
export function madeOn(cards: BoardItem[]): Made {
  const had = madeMemo.get(cards);
  if (had) return had;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const held = holderMap(cards), inn = new Map(cards.map((c) => [c.id, held.get(c.id) ?? ROOT]));
  const from = new Map<string, string[]>(), results = new Map<string, string[]>();
  const before = new Map<string, string>();
  for (const list of [cards.filter((c) => inn.get(c.id) === ROOT).map((c) => c.id), ...cards.map((c) => c.members ?? [])]) for (let i = 1; i < list.length; i++) before.set(list[i], list[i - 1]);
  for (const c of cards) {
    if (!isResult(c)) continue;
    let of = (c.source!.from?.cards ?? []).filter((id) => byId.has(id) && id !== c.id);
    if (!of.length) {
      const p = byId.get(before.get(c.id) ?? '');
      if (p && p.kind !== 'ref' && !isBox(p) && !isWaiting(p) && mediumOf(p) === 'text' && wordsIn(p) > PROMPT_WORDS) of = [p.id];
    }
    from.set(c.id, of);
    for (const id of of) results.get(id)?.push(c.id) ?? results.set(id, [c.id]);
  }
  const out = { byId, in: inn, from, results };
  madeMemo.set(cards, out);
  return out;
}
/** two results are takes of one thing: made from the same card, or from cards named as takes of one another */
function takesOfOne(a: string, b: string, m: Made): boolean {
  const x = m.from.get(a) ?? [], y = m.from.get(b) ?? [];
  if (x.some((id) => y.includes(id))) return true;
  const key = (ids: string[]) => ids.flatMap((id) => takeKey(m.byId.get(id)?.title) ?? []);
  const kx = key(x), ky = key(y);
  return kx.some((p) => ky.some((q) => sameKey(p, q)));
}
/** a rejected result that another take has replaced: a newer one, or one that was approved */
export function replaced(c: BoardItem, m: Made): boolean {
  if (!isRejected(c) || !isResult(c)) return false;
  const at = c.source!.at ?? '', kind = mediumOf(c), home = m.in.get(c.id);
  for (const d of m.byId.values()) {
    if (d === c || m.in.get(d.id) !== home || !isResult(d) || mediumOf(d) !== kind) continue;
    if ((isApproved(d) || (d.source!.at ?? '') > at) && takesOfOne(c.id, d.id, m)) return true;
  }
  return false;
}

/** a frame nothing is left to do in: marked done, or a shot whose clip is approved, with nothing waiting, unjudged or to be made again in it */
export function isFinished(f: BoardItem, cards: BoardItem[], media: { id: string }[] = []): boolean {
  if (f.kind !== 'frame' || !f.members?.length || statusOf(f) === 'todo' || isRejected(f)) return false;
  const m = madeOn(cards);
  const all = withMembers([f.id], cards).flatMap((id) => (id === f.id ? [] : m.byId.get(id) ?? []));
  if (!all.length || all.some(isWaiting)) return false;
  if (statusOf(f) === 'done') return true;
  const clip = (c: BoardItem) => !isBox(c) && c.kind !== 'ref' && mediumOf(c) === 'clip';
  if (!all.some((c) => m.in.get(c.id) === f.id && clip(c) && isApproved(c))) return false;
  if (all.some((c) => clip(c) && m.in.get(c.id) !== f.id)) return false; // (shots in frames of their own: those fold)
  return !all.some((c) => statusOf(c) === 'todo' || awaitsVerdict(c, media) || (clip(c) && isRejected(c) && !replaced(c, m)));
}
export const finishedOn = (cards: BoardItem[], media?: { id: string }[]): Set<string> => new Set(cards.filter((c) => isFinished(c, cards, media)).map((c) => c.id));

/** how many cards of each sort */
export interface Tally { clips: number; stills: number; sounds: number; prompts: number; texts: number; refs: number; approved: number; rejected: number }
export function tally(cards: BoardItem[], m: Made): Tally {
  const t: Tally = { clips: 0, stills: 0, sounds: 0, prompts: 0, texts: 0, refs: 0, approved: 0, rejected: 0 };
  for (const c of cards) {
    if (isBox(c)) continue;
    if (c.kind === 'ref') { t.refs++; continue; }
    if (isApproved(c)) t.approved++; else if (isRejected(c)) t.rejected++;
    const k = mediumOf(c);
    if (k === 'clip') t.clips++; else if (k === 'still') t.stills++; else if (k === 'sound') t.sounds++; else if (m.results.has(c.id)) t.prompts++; else t.texts++;
  }
  return t;
}
const some = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
export const tallyText = (t: Tally) => [...some(t.clips, 'clip'), ...some(t.stills, 'still'), ...some(t.sounds, 'sound'), ...some(t.prompts, 'prompt'), ...some(t.texts, 'text'), ...some(t.refs, 'reference')].join(', ');
export const tallyCount = (t: Tally) => t.clips + t.stills + t.sounds + t.prompts + t.texts + t.refs;

/** the most cards a folded frame shows */
const FACE_CLIPS = 8, FACE_STILLS = 4;
/** what a folded frame shows of what is in it: its approved clips, else approved pictures, else the newest result, else its first picture */
export function faceOf(ids: string[], m: Made): string[] {
  const cards = ids.flatMap((id) => { const c = m.byId.get(id); return c && !isBox(c) && c.kind !== 'ref' && !isWaiting(c) ? [c] : []; });
  const of = (k: Medium, pick: (c: BoardItem) => boolean) => cards.filter((c) => mediumOf(c) === k && pick(c));
  const clips = of('clip', isApproved);
  if (clips.length) return clips.slice(0, FACE_CLIPS).map((c) => c.id);
  const newest = (list: BoardItem[]) => [...list].sort((a, b) => (b.source?.at ?? '').localeCompare(a.source?.at ?? ''))[0];
  const clip = newest(of('clip', (c) => !isRejected(c)));
  if (clip) return [clip.id];
  const stills = of('still', isApproved), whole = stills.filter((c) => !c.derived); // (the pictures, before what was cut out of them)
  if (stills.length) return (whole.length ? whole : stills).slice(0, FACE_STILLS).map((c) => c.id);
  const still = newest(of('still', (c) => !isRejected(c)));
  return still ? [still.id] : [];
}

export interface Folding {
  /** folded frame → the cards it still shows, and how many of each sort it does not */
  shut: Map<string, { face: string[]; rest: Tally }>;
  /** frame or board (ROOT) → its pile of earlier takes, put away unless the person opened it */
  tucked: Map<string, string[]>;
  /** card that is not drawn → what it is put away in: a folded frame, or what holds its pile of earlier takes */
  hidden: Map<string, string>;
  /** text card → what it is shown in short as, unless the person opened it */
  short: Map<string, 'prompt' | 'long'>;
}
export const NO_FOLDING: Folding = { shut: new Map(), tucked: new Map(), hidden: new Map(), short: new Map() };
/** what is put away on a board: `shut`: the folded frames; `tuck` / `short`: whether earlier takes and long texts are; `open`: the piles the
 *  person opened (`pile(container)`) */
export function foldBoard(cards: BoardItem[], o: { shut: ReadonlySet<string>; open: ReadonlySet<string>; tuck: boolean; short: boolean }): Folding {
  const m = madeOn(cards);
  const out: Folding = { shut: new Map(), tucked: new Map(), hidden: new Map(), short: new Map() };
  const around = (id: string) => { for (let k = m.in.get(id), n = 0; k && n < 50; k = m.in.get(k), n++) if (o.shut.has(k)) return true; return false; };
  for (const f of cards) {
    if (f.kind !== 'frame' || !o.shut.has(f.id) || around(f.id)) continue; // (in a folded one: that one counts)
    const ids = withMembers([f.id], cards).filter((id) => id !== f.id);
    const face = faceOf(ids, m), seen = new Set(face);
    const rest = ids.filter((id) => !seen.has(id));
    for (const id of rest) out.hidden.set(id, f.id);
    out.shut.set(f.id, { face, rest: tally(rest.flatMap((id) => m.byId.get(id) ?? []), m) });
  }
  if (o.tuck) for (const c of cards) {
    if (out.hidden.has(c.id) || isBox(c) || !isRejected(c) || !replaced(c, m)) continue;
    const k = m.in.get(c.id) ?? ROOT, box = m.byId.get(k);
    if (box?.kind === 'group' || (box && (box.layout === 'free' || isRejected(box)))) continue;
    out.tucked.get(k)?.push(c.id) ?? out.tucked.set(k, [c.id]);
  }
  for (const [k, list] of out.tucked) {
    const gone = new Set(list);
    // the prompts nothing else came of go with them
    for (const id of new Set(list.flatMap((r) => m.from.get(r) ?? []))) if (m.in.get(id) === k && !isApproved(m.byId.get(id)!) && (m.results.get(id) ?? []).every((r) => gone.has(r))) gone.add(id);
    const order = k === ROOT ? cards.map((c) => c.id) : m.byId.get(k)?.members ?? [];
    const ids = order.filter((id) => gone.has(id));
    out.tucked.set(k, ids);
    if (!o.open.has(pile(k))) for (const id of ids) out.hidden.set(id, k);
  }
  if (o.short) for (const c of cards) {
    if (out.hidden.has(c.id) || isBox(c) || c.kind === 'ref' || c.h || isWaiting(c) || mediumOf(c) !== 'text') continue;
    const n = wordsIn(c);
    if (n > PROMPT_WORDS && m.results.has(c.id)) out.short.set(c.id, 'prompt'); else if (n > LONG_WORDS) out.short.set(c.id, 'long');
  }
  return out;
}
/** the name an open pile of earlier takes goes by */
export const pile = (container: string) => `pile:${container}`;
