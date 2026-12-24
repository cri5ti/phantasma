// Blocks and the editor timeline. A block is a frame standing for a section of the plan timeline (core/plan.ts). The
// pictures and clips of the cards in it are its candidates for that stretch of the song. Making one the main asset
// adds it to the footage and puts it on the main composition for the section's span (or, when the block's own
// clip is already there, gives that clip the new source). After that the timeline is the truth: an asset is marked
// for as long as some clip of it overlaps the section, however the clip has been edited, and every one that does is
// marked. A generated clip that lands in a block with nothing marked yet goes on the timeline by itself; pictures only
// ever by hand.
import { takeOf } from '../../core/gen';
import { onFrame } from '../../core/frames';
import { boardCards, cardImages, framesAround, holderMap, isBlock, isVideoSrc, refTarget, sectionOfRef, TIMELINE, withMembers, type Section } from '../../core/plan';
import { newMediaLayer } from '../../core/project';
import { newTrack } from '../../core/timeline';
import type { BoardItem, Layer, MediaItem, Project } from '../../core/types';
import { store } from '../store';
import { addToFootage, type CardAt } from './gen/verdict';
import { pl } from './state';

/** a picture or clip of a card in a block; `media`: the footage it is (unset: not footage yet) */
export interface Asset { at: CardAt; src: string; video: boolean; media?: string }

/** the tracks block assets are put on */
const TRACK = 'Plan';

/** the innermost block around a card */
export function blockAround(cards: BoardItem[], id: string, holders = holderMap(cards)): BoardItem | undefined {
  const byId = new Map(cards.map((c) => [c.id, c]));
  return framesAround(id, cards, holders).map((f) => byId.get(f)).find((f): f is BoardItem => !!f && isBlock(f));
}

/** the pictures and clips a card offers a block (a reference: those of the card it shows) */
export function assetsOf(p: Project, board: string, c: BoardItem, media: MediaItem[]): Asset[] {
  const t = c.kind === 'ref' ? refTarget(p, c.ref) : { board, card: c };
  if (!t || t.board === TIMELINE) return [];
  const card = t.card, at = { board: t.board, id: card.id };
  if (card.kind === 'media' && card.media) {
    const m = media.find((x) => x.id === card.media);
    return m ? [{ at, src: m.id, video: m.kind === 'video', media: m.id }] : [];
  }
  return cardImages(card).filter((s) => !/^(https?:|data:|blob:)/.test(s)).map((src) => ({
    at, src, video: isVideoSrc(src), media: takeOf(card, src, media) ?? media.find((m) => m.src === src)?.id,
  }));
}

/** the cards a block holds (any depth, but not what is in a block inside it) */
export function blockCards(cards: BoardItem[], block: string, holders = holderMap(cards)): BoardItem[] {
  const inside = new Set(withMembers([block], cards));
  return cards.filter((c) => c.id !== block && inside.has(c.id) && !isBlock(c) && c.kind !== 'frame' && c.kind !== 'group' && blockAround(cards, c.id, holders)?.id === block);
}

/** the clips of the main composition showing this footage somewhere in the section (by more than a frame: clips sit on
 *  whole frames, sections need not) */
export const clipsIn = (p: Project, sec: Pick<Section, 'start' | 'end'>, media: string): Layer[] =>
  p.layers.filter((l) => l.media === media && l.start < sec.end - 1 / p.fps && l.end > sec.start + 1 / p.fps);

export interface BlockState {
  block: BoardItem;
  sec?: Section;
  /** per card in it: its assets, and which of them (src) are on the timeline in the section */
  cards: Map<string, { assets: Asset[]; on: Set<string> }>;
  /** how many of its assets are on the timeline there, and how many it has */
  marked: number;
  total: number;
}

/** what every block on a board holds, and what of it is on the timeline */
export function blockStates(p: Project, board: string, media: MediaItem[]): Map<string, BlockState> {
  const cards = boardCards(p, board);
  const out = new Map<string, BlockState>();
  if (!cards.some(isBlock)) return out;
  const holders = holderMap(cards);
  for (const block of cards.filter(isBlock)) {
    const sec = sectionOfRef(p, block.ref);
    const st: BlockState = { block, sec, cards: new Map(), marked: 0, total: 0 };
    for (const c of blockCards(cards, block.id, holders)) {
      const assets = assetsOf(p, board, c, media);
      if (!assets.length) continue;
      const on = new Set(sec ? assets.filter((a) => a.media && clipsIn(p, sec, a.media).length).map((a) => a.src) : []);
      st.cards.set(c.id, { assets, on });
      st.total += assets.length;
      st.marked += on.size;
    }
    out.set(block.id, st);
  }
  return out;
}

const sectionNow = (board: string, block: string) => {
  const p = store.state.project;
  const b = boardCards(p, board).find((c) => c.id === block);
  return b && isBlock(b) ? sectionOfRef(p, b.ref) : undefined;
};

/** a track for [a, b): a free Plan track, else a new one on top */
function trackFor(p: Project, a: number, b: number): string {
  const free = (id: string) => !p.layers.some((l) => l.track === id && l.start < b - 0.5 / p.fps && l.end > a + 0.5 / p.fps);
  const own = [...p.tracks].reverse().find((t) => t.name.startsWith(TRACK) && free(t.id));
  if (own) return own.id;
  const n = p.tracks.filter((t) => t.name.startsWith(TRACK)).length;
  const t = newTrack(p, n ? `${TRACK} ${n + 1}` : TRACK);
  p.tracks.push(t);
  return t.id;
}

/**
 * Make an asset the block's main one: on the main timeline over the section. The clip the block put there for another
 * of its assets (still spanning just the section) takes the new source; otherwise a clip of its own is added.
 */
export async function makeMain(board: string, block: string, a: Asset, quiet = false): Promise<boolean> {
  const id = a.media ?? (await addToFootage(a.at, [a.src])).get(a.src);
  const m = id ? store.state.media.find((x) => x.id === id) : undefined;
  const sec = sectionNow(board, block);
  if (!m || !sec) return false;
  const p0 = store.state.project, fps = p0.fps;
  const s = onFrame(sec.start, fps), e = Math.max(s + 1 / fps, onFrame(sec.end, fps));
  const st = blockStates(p0, board, store.state.media).get(block);
  const others = new Set([...(st?.cards.values() ?? [])].flatMap((c) => c.assets).map((x) => x.media).filter((x): x is string => !!x && x !== m.id));
  store.edit((p) => {
    const near = (x: number, y: number) => Math.abs(x - y) < 0.5 / fps;
    const slot = p.layers.find((l) => l.media && others.has(l.media) && near(l.start, s) && near(l.end, e));
    if (slot) {
      if (slot.name === slot.media) slot.name = m.id;
      slot.kind = m.kind;
      slot.media = m.id;
      return;
    }
    const l = newMediaLayer(m, s, e);
    l.track = trackFor(p as Project, s, e);
    p.layers.push(l);
  }, { label: 'Main asset of a block' });
  if (!quiet) pl.toast(`on the timeline: ${m.id} over ${sec.card.title?.trim() || 'the section'}`);
  return true;
}

/** take an asset off the timeline in the section (its clips there go) */
export function unmark(board: string, block: string, a: Asset) {
  const sec = sectionNow(board, block);
  if (!sec || !a.media) return;
  const ids = new Set(clipsIn(store.state.project, sec, a.media).map((l) => l.id));
  if (!ids.size) return;
  store.edit((p) => { p.layers = p.layers.filter((l) => !ids.has(l.id)); }, { label: 'Off the timeline' });
  pl.toast(`${ids.size === 1 ? 'its clip is' : `${ids.size} clips are`} off the timeline - Ctrl+Z to undo`);
}

/** blocks a generated clip is being put on the timeline for (several can arrive at once: the first one goes) */
const autoBusy = new Set<string>();

/** a generated clip arrived on a card: in a block with nothing on the timeline yet, it becomes the main asset */
export function autoMain(board: string, card: string) {
  const p = store.state.project;
  const cards = boardCards(p, board);
  const block = blockAround(cards, card);
  if (!block || autoBusy.has(block.id)) return;
  const st = blockStates(p, board, store.state.media).get(block.id);
  if (!st?.sec || st.marked) return;
  const c = cards.find((x) => x.id === card);
  const a = c && assetsOf(p, board, c, store.state.media).find((x) => x.video);
  if (!a) return;
  autoBusy.add(block.id);
  void makeMain(board, block.id, a, true).then((ok) => {
    if (ok) pl.toast(`the new clip is on the timeline over ${st.sec!.card.title?.trim() || 'its section'}`);
  }, (e) => pl.toast(`not put on the timeline: ${e instanceof Error ? e.message : e}`)).finally(() => autoBusy.delete(block.id));
}
