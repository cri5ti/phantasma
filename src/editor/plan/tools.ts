// The Plan stage for the AI chat: a snapshot of the screen (the song's grid, analysis, lyrics, the timeline's sections
// and cues, the boards) and tools to block the song out, keep cues, and manage boards and cards. They run here, in the
// page: every change is a store edit of its own ("AI · …" in the history), so Ctrl+Z takes back one action at a time.
// Times are seconds on the song's clock. See server/agent.ts for the loop.
import { cardLabel } from '../../core/lyricBoard';
import { uid } from '../../core/project';
import {
  asShown, boardCards, boardsOf, boundaryRange, cardTags, FRAME_H, FRAME_W, fmt, frameMap, GRID, holderMap, isBox, MAIN, parentMap,
  cardImages, isVideoSrc, plainText, refTarget, SECTION_MIN, sectionCard, sectionsOf, snapTo, songEnd, splitSections, tileSections, TIMELINE, wOf,
  BLOCK_H, BLOCK_W, fitBlock, isBlock, setFrame,
} from '../../core/plan';
import { barLines } from '../../core/storyboard';
import { CUE_COLORS, CUE_MIN, isRange } from '../../core/cues';
import { Tempo } from '../../core/tempo';
import type { BoardItem, Cue, Project } from '../../core/types';
import { list, seconds, str, type AgentTool } from '../agentTools';
import { store } from '../store';
import { createBoard, deleteBoard, editBoard, nextFree, renameBoard, sendCards } from './actions';
import { cropName, findGrid, fromFractions, loadImage, saveCrop, type Box } from './imageOps';
import { pl } from './state';

const P = () => store.state.project;
const s2 = (t: number) => (Math.round(t * 100) / 100).toFixed(2);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---- the song's grid ---------------------------------------------------------------------------------------------

function grid() {
  const p = P();
  const end = songEnd(p);
  const tempo = new Tempo(p.tempo, store.state.audio?.meta.beats ?? [], p.duration);
  return { end, bars: barLines(tempo, end), beats: tempo.beatsBetween(0, end).map((b) => b.t) };
}
type Snap = 'bar' | 'beat' | 'none';
const SNAP = { type: 'string', enum: ['bar', 'beat', 'none'], description: 'pull each time to the nearest bar start or beat; "none" keeps it exact (default)' };
function snapper(mode: unknown) {
  const m = (['bar', 'beat'].includes(str(mode)) ? str(mode) : 'none') as Snap;
  if (m === 'none') return (t: number) => +t.toFixed(3);
  const g = grid();
  const arr = m === 'bar' ? g.bars : g.beats;
  return (t: number) => {
    if (!arr.length) return +t.toFixed(3);
    let best = arr[0];
    for (const x of arr) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
    return best;
  };
}

const cueText = (c: Cue) => `[${c.id}] ${s2(c.t)}${isRange(c) ? `–${s2(c.end!)} (range)` : ''} "${c.label}"${c.color ? ` ${c.color}` : ''}`;

// ---- the screen, as text -----------------------------------------------------------------------------------------

const refCounts = (p: Project) => {
  const m = new Map<string, number>();
  for (const b of boardsOf(p)) for (const c of b.board) if (isBlock(c)) m.set(c.ref!.id, (m.get(c.ref!.id) ?? 0) + 1);
  return m;
};

/** what the Plan stage shows, for the model (sent with every message while tools are on) */
/** the pictures on the selected cards, to show the model with the message ("split this", "describe these") */
export function selectedPictures(max = 4): { src: string; from: string }[] {
  const ui = pl.get();
  return boardCards(P(), ui.board).filter((c) => ui.sel.includes(c.id))
    // a reference shows what it points at
    .flatMap((c) => (c.kind === 'ref' ? [refTarget(P(), c.ref)?.card].filter((x): x is BoardItem => !!x) : [c]))
    .flatMap((c) => cardImages(c).filter((x) => !isVideoSrc(x)).map((src) => ({ src, from: `${src}, a picture on the selected card [${c.id}]` })))
    .slice(0, max);
}

export function planContext(): string {
  const p = P();
  const ui = pl.get();
  const out: string[] = [];
  const open = boardsOf(p).find((b) => b.id === ui.board);
  const cards = boardCards(p, ui.board);
  const sel = cards.filter((c) => ui.sel.includes(c.id));
  out.push(`Screen: the Plan stage. Open board: ${open ? `"${open.name}" [${open.id}]` : ui.board}${sel.length ? `. Selected cards: ${sel.slice(0, 20).map((c) => { if (c.kind === 'ref') return cardLine(c, new Map()); const pics = cardImages(c).filter((x) => !isVideoSrc(x)); return `[${c.id}] ${clip(one(cardLabel(c)), 40)}${pics.length ? ` (${pics.length} picture${pics.length === 1 ? '' : 's'}: ${pics.slice(0, 4).join(', ')})` : ''}`; }).join('; ')}` : ''}.`);
  const picked = sectionsOf(p).filter((x) => ui.secSel.includes(x.card.id));
  if (picked.length) out.push(`Selected sections on the timeline: ${picked.map((x) => `[${x.card.id}] ${s2(x.start)}–${s2(x.end)} "${x.card.title?.trim() || `Section ${x.i + 1}`}"`).join('; ')}`);

  const g = grid();
  const meta = store.state.audio?.meta;
  const tm = p.tempo.length ? p.tempo.map((s) => `${s2(s.start)}–${s2(s.end)} ${Math.round(s.bpm)} bpm ${s.beatsPerBar}/4${s.label ? ` "${s.label}"` : ''}`).join('; ') : meta ? `${Math.round(meta.tempo)} bpm (detected)` : 'unknown';
  out.push(`Song: ${fmt(g.end)} long (${s2(g.end)} s)${p.audio ? '' : ' (no song loaded yet)'}. Tempo: ${tm}.`);
  if (g.bars.length) out.push(`Bar starts (bar number: seconds): ${g.bars.slice(0, 400).map((t, i) => `${i + 1}:${s2(t)}`).join(' ')}${g.bars.length > 400 ? ' …' : ''}`);
  if (meta?.sections?.length) out.push(`Audio analysis — sections where the music changes (energy 0–1): ${meta.sections.map((s) => `${s2(s.start)}–${s2(s.end)} e${s.energy.toFixed(2)}`).join('; ')}`);
  const lines = (p.lyrics?.lines ?? []).filter((l) => l.words.length);
  if (lines.length) {
    out.push(`Timed lyrics (${lines.length} lines, [start–end] (section) text):`);
    out.push(lines.slice(0, 160).map((l) => `[${s2(l.words[0].t)}–${s2(l.words[l.words.length - 1].e)}]${l.section ? ` (${l.section})` : ''} ${clip(l.words.map((w) => w.w).join(' '), 90)}`).join('\n') + (lines.length > 160 ? '\n…' : ''));
  }
  const secs = sectionsOf(p);
  const refs = refCounts(p);
  out.push(secs.length
    ? `Plan timeline sections (${secs.length}):\n${secs.map((s) => `[${s.card.id}] ${s2(s.start)}–${s2(s.end)} "${s.card.title?.trim() || `Section ${s.i + 1}`}"${refs.get(s.card.id) ? ` · ${refs.get(s.card.id)} block(s) on boards` : ''}${plainText(s.card.text).trim() ? ` · notes: ${clip(one(plainText(s.card.text)), 120)}` : ''}`).join('\n')}`
    : 'Plan timeline: not blocked out yet (the whole song is one unsplit block).');
  out.push((p.cues ?? []).length ? `Cues: ${(p.cues ?? []).map(cueText).join('; ')}` : 'Cues: none.');
  out.push(`Boards (pages are indented under the board they are on):\n${boardsOf(p).map((b) => `${'  '.repeat(b.depth)}[${b.id}] "${b.name}" · ${b.board.filter((c) => !isBox(c)).length} cards${b.id === ui.board ? ' (open)' : ''}`).join('\n')}`);
  return out.join('\n');
}

// ---- boards and cards ------------------------------------------------------------------------------------------

/** a board by id or name (none: the open one) */
function boardOf(v: unknown): string {
  const want = str(v).trim();
  if (!want) return pl.get().board;
  const all = boardsOf(P());
  const hit = all.find((b) => b.id === want) ?? all.find((b) => b.name.toLowerCase() === want.toLowerCase());
  if (!hit) throw new Error(`no board “${want}” — boards: ${all.map((b) => `[${b.id}] ${b.name}`).join(', ')}`);
  return hit.id;
}
const boardLabel = (id: string) => boardsOf(P()).find((b) => b.id === id)?.name ?? id;
const label = (s: string) => `AI · ${s}`;

/** a card as the model reads it */
function cardLine(c: BoardItem, frames: Map<string, string>): string {
  const bits = [`[${c.id}]`];
  const blk = isBlock(c) ? sectionsOf(P()).find((x) => x.card.id === c.ref!.id) : undefined;
  if (isBlock(c)) bits.push(blk ? `BLOCK for section [${blk.card.id}] "${blk.card.title?.trim() || `Section ${blk.i + 1}`}" ${s2(blk.start)}–${s2(blk.end)} holding ${c.members?.length ?? 0}` : `BLOCK (its section is gone) holding ${c.members?.length ?? 0}`);
  else if (c.kind === 'frame') bits.push(`FRAME "${c.title ?? 'Frame'}" holding ${c.members?.length ?? 0}`);
  else if (c.kind === 'group') bits.push(`GROUP of ${c.members?.length ?? 0}`);
  else if (c.kind === 'ref') {
    const t = refTarget(P(), c.ref);
    const s = c.ref?.board === TIMELINE ? sectionsOf(P()).find((x) => x.card.id === c.ref!.id) : undefined;
    bits.push(s ? `REFERENCE to section [${s.card.id}] "${s.card.title?.trim() || `Section ${s.i + 1}`}" ${s2(s.start)}–${s2(s.end)}` : t ? `REFERENCE to card [${t.card.id}] on [${t.board}] "${clip(one(cardLabel(t.card)), 50)}"` : 'REFERENCE (its card is gone)');
  } else {
    if (c.title) bits.push(`title "${c.title}"`);
    const t = one(plainText(c.text));
    if (t) bits.push(`text "${clip(t, 400)}"`);
    if (c.kind === 'stock' || c.kind === 'media') bits.push(c.kind === 'media' ? `footage ${c.media}` : 'stock clip');
    const pics = (c.text ?? '').match(/!\[[^\]]*\]\([^)]+\)/g)?.length ?? 0;
    if (pics || c.image) bits.push(`${pics + (c.image ? 1 : 0)} picture(s)`);
  }
  const tags = cardTags(c);
  if (tags.length && !isBox(c)) bits.push(`#${tags.join(' #')}`);
  if (c.links?.length) bits.push(`links → ${c.links.join(', ')}`);
  const f = frames.get(c.id);
  if (f) bits.push(`in frame [${f}]`);
  bits.push(`at ${Math.round(c.x)},${Math.round(c.y)} w${wOf(c)}`);
  return bits.join(' · ');
}

/** how tall a card will be drawn, for laying out what the AI adds (estH is generous; this keeps cards close without overlapping) */
function cardH(c: BoardItem): number {
  const ref = c.kind === 'ref' ? refTarget(P(), c.ref) : undefined;
  const b = ref ? asShown(c, ref.card) : c;
  if (b.kind === 'frame') return b.h ?? FRAME_H;
  const w = wOf(b);
  const chars = plainText(b.text).length;
  const pics = (b.text ?? '').match(/!\[[^\]]*\]\([^)]+\)/g)?.length ?? 0;
  const lines = chars ? Math.ceil(chars / Math.max(12, (w - 20) / 6.4)) : b.title ? 0 : 1;
  const a = picAspect.get(c.id);
  const words = plainText(b.text).trim().length;
  if (a !== undefined) return (b.title ? 20 : 0) + (words ? 26 + lines * 16 : 0) + Math.round(w * a) + 4;
  return 26 + (b.title ? 20 : 0) + lines * 16 + pics * Math.round(w * 0.62);
}

interface NewCard { title?: string; text?: string; tags?: string[]; section?: string; w?: number; /** a picture (project path) shown on the card, above its text */ image?: string; /** its height / width, when known (for the layout) */ aspect?: number }
/** the picture aspect of cards being laid out (known for crops) */
const picAspect = new Map<string, number>();

/** where new things go: below what is on the board, right of a card, or at a point */
function origin(board: string, input: { at?: { x?: number; y?: number }; near?: string }) {
  const cards = boardCards(P(), board);
  if (input.at && Number.isFinite(input.at.x) && Number.isFinite(input.at.y)) return { x: snapTo(input.at.x!), y: snapTo(input.at.y!) };
  if (input.near) {
    const c = cards.find((x) => x.id === input.near);
    if (!c) throw new Error(`no card [${input.near}] on this board`);
    return { x: snapTo(c.x + wOf(c) + GRID * 2), y: snapTo(c.y) };
  }
  return nextFree(cards.filter((c) => !frameMap(cards).has(c.id) && !parentMap(cards).has(c.id)));
}

/** move freshly laid-out cards (and the frame they may get, `pad` round them) down until they cover nothing on the board */
function clearSpot(board: string, items: BoardItem[], pad: number) {
  if (!items.length) return;
  const cards = boardCards(P(), board);
  const held = holderMap(cards);
  const rect = (c: BoardItem) => ({ x0: c.x, y0: c.y, x1: c.x + wOf(c), y1: c.y + (c.kind === 'frame' ? c.h ?? FRAME_H : cardH(c)) });
  // what is drawn on the board itself: top-level cards and frames (what a frame holds is inside its rectangle)
  const there = cards.filter((c) => !held.has(c.id)).map(rect);
  for (let i = 0; i < 200; i++) {
    const r = items.map(rect);
    const box = { x0: Math.min(...r.map((q) => q.x0)) - pad, y0: Math.min(...r.map((q) => q.y0)) - pad * 2, x1: Math.max(...r.map((q) => q.x1)) + pad, y1: Math.max(...r.map((q) => q.y1)) + pad };
    const hits = there.filter((q) => q.x0 < box.x1 + GRID && q.x1 > box.x0 - GRID && q.y0 < box.y1 + GRID && q.y1 > box.y0 - GRID);
    if (!hits.length) return;
    const dy = snapTo(Math.max(...hits.map((q) => q.y1)) + GRID * 2 + pad * 2 - box.y0 + GRID);
    for (const c of items) c.y += Math.max(GRID, dy);
  }
}

/** the cards to put on a board, laid out from `at` */
function makeCards(specs: NewCard[], at: { x: number; y: number }, layout: string): BoardItem[] {
  const secs = sectionsOf(P());
  const items = specs.map((s): BoardItem => {
    if (s.section) {
      const sec = secs.find((x) => x.card.id === s.section || (x.card.title ?? '').toLowerCase() === str(s.section).toLowerCase());
      if (!sec) throw new Error(`no section “${s.section}” on the timeline`);
      return { id: uid('f'), kind: 'frame', tags: [], x: 0, y: 0, w: BLOCK_W, h: BLOCK_H, members: [], ref: { board: TIMELINE, id: sec.card.id } };
    }
    const text = [s.image ? `![](${s.image})` : '', str(s.text)].filter(Boolean).join('\n');
    if (!text.trim() && !str(s.title).trim()) throw new Error('a card needs a title or text');
    const nid = uid('b');
    if (s.image && s.aspect) picAspect.set(nid, s.aspect);
    return { id: nid, kind: 'note', tags: list<string>(s.tags).map((t) => str(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean), x: 0, y: 0, ...(s.title ? { title: str(s.title) } : {}), text, ...(Number(s.w) >= 120 ? { w: snapTo(Number(s.w)) } : {}) };
  });
  const h = cardH;
  const cols = layout === 'row' ? items.length : layout === 'grid' ? Math.ceil(Math.sqrt(items.length)) : layout.startsWith('grid-') ? Math.max(1, Number(layout.slice(5)) || 1) : 1;
  let x = at.x, y = at.y, rowH = 0;
  items.forEach((c, i) => {
    if (i && i % cols === 0) { x = at.x; y = snapTo(y + rowH + GRID); rowH = 0; }
    c.x = x; c.y = y;
    rowH = Math.max(rowH, h(c));
    x = snapTo(x + wOf(c) + GRID);
  });
  return items;
}

/** cards put in a section's block on a board (made at `at` when the board has none), below what is in it already */
function addToBlock(board: string, want: string, specs: NewCard[], layout: string, at: { x: number; y: number }) {
  const sec = sectionsOf(P()).find((x) => x.card.id === want || (x.card.title ?? '').toLowerCase() === want.toLowerCase());
  if (!sec) throw new Error(`no section “${want}” on the timeline`);
  const cards = boardCards(P(), board);
  const had = cards.find((c) => isBlock(c) && c.ref!.id === sec.card.id);
  const blk: BoardItem = had ?? { id: uid('f'), kind: 'frame', tags: [], x: at.x, y: at.y + GRID, w: BLOCK_W, h: BLOCK_H, members: [], ref: { board: TIMELINE, id: sec.card.id } };
  const kids = cards.filter((c) => blk.members?.includes(c.id));
  const y = kids.length ? Math.max(...kids.map((c) => c.y + cardH(c))) + GRID : blk.y + GRID;
  const items = makeCards(specs.filter((x) => !x.section), { x: blk.x + GRID, y: snapTo(y) }, layout);
  if (!items.length) throw new Error('no cards given (a section can\'t go in a block)');
  editBoard(board, (d) => {
    if (!had) d.board.push(blk);
    d.board.push(...items);
    setFrame(d.board as BoardItem[], items.map((c) => c.id), blk.id);
    fitBlock(d.board as BoardItem[], blk.id, new Map(items.map((c) => [c.id, cardH(c)])));
  }, { label: label(`Add ${items.length} card(s) to a block`) });
  const name = sec.card.title?.trim() || `Section ${sec.i + 1}`;
  return {
    content: `Added to the block [${blk.id}] of "${name}"${had ? '' : ' (new)'} on "${boardLabel(board)}": ${items.map((c) => `[${c.id}] ${clip(one(cardLabel(c)), 40)}`).join('; ')}.`,
    summary: `added ${items.length} card(s) to the “${name}” block`,
  };
}

/** a frame about these cards (they are top-level cards drawn where their x / y say) */
function frameAround(cards: BoardItem[], title: string): BoardItem {
  const x0 = Math.min(...cards.map((c) => c.x)), y0 = Math.min(...cards.map((c) => c.y));
  const x1 = Math.max(...cards.map((c) => c.x + wOf(c))), y1 = Math.max(...cards.map((c) => c.y + cardH(c)));
  const x = snapTo(x0 - GRID), y = snapTo(y0 - GRID * 2);
  return { id: uid('f'), kind: 'frame', tags: [], x, y, w: Math.max(FRAME_W / 2, snapTo(x1 + GRID - x)), h: Math.max(FRAME_H / 2, snapTo(y1 + GRID - y)), title, members: cards.map((c) => c.id) };
}

// ---- pictures ----------------------------------------------------------------------------------------------------

/** a card's pictures (not its clips); a reference: its source card's */
function picsOf(c: BoardItem): string[] {
  const t = c.kind === 'ref' ? refTarget(P(), c.ref)?.card : c;
  return t ? cardImages(t).filter((x) => !isVideoSrc(x)) : [];
}
async function pictureOf(x: { board?: unknown; card?: unknown; image?: unknown }) {
  const id = boardOf(x.board);
  const c = boardCards(P(), id).find((q) => q.id === str(x.card));
  if (!c) throw new Error(`no card [${str(x.card)}] on "${boardLabel(id)}"`);
  const pics = picsOf(c);
  if (!pics.length) throw new Error(`card [${c.id}] has no picture`);
  const src = x.image ? pics.find((p) => p === str(x.image)) : pics[0];
  if (!src) throw new Error(`card [${c.id}] has no picture ${str(x.image)} — it has: ${pics.join(', ')}`);
  return { id, c, src, img: await loadImage(src) };
}
/** new picture cards right of `src` (or in a frame), `cols` to a row; one undo step. Returns their ids in order. */
export function putPictures(board: string, src: BoardItem, paths: string[], boxes: Box[], cols: number, titles: string[], texts: string[], frame: string, what: string): string[] {
  const w = paths.length > 6 ? 160 : 210;
  const at = { x: snapTo(src.x + wOf(src) + GRID * 2), y: snapTo(src.y) };
  const items = makeCards(paths.map((p, i) => ({ image: p, title: titles[i] || undefined, text: texts[i] || undefined, w, aspect: boxes[i] ? boxes[i].h / Math.max(1, boxes[i].w) : undefined })), frame ? { x: at.x + GRID, y: at.y + GRID * 2 } : at, 'grid-' + cols);
  clearSpot(board, items, frame ? GRID : 0);
  const f = frame ? frameAround(items, frame) : undefined;
  editBoard(board, (d) => { d.board.push(...items, ...(f ? [f] : [])); }, { label: label(what) });
  return items.map((c) => c.id);
}

// ---- sections ----------------------------------------------------------------------------------------------------

function editSecs(fn: (b: BoardItem[]) => void, what: string) {
  store.edit((p) => {
    p.plan ??= { boards: [] };
    const tl = (p.plan.timeline ??= { board: [] });
    fn(tl.board as BoardItem[]);
    tileSections(tl.board as BoardItem[], songEnd(p));
  }, { scope: 'plan', label: label(what) });
}
const secList = () => sectionsOf(P()).map((s) => `[${s.card.id}] ${s2(s.start)}–${s2(s.end)} "${s.card.title?.trim() || `Section ${s.i + 1}`}"`).join('\n');
function secByRef(v: unknown) {
  const want = str(v).trim();
  const secs = sectionsOf(P());
  const hit = secs.find((s) => s.card.id === want) ?? secs.find((s) => (s.card.title ?? '').trim().toLowerCase() === want.toLowerCase());
  if (!hit) throw new Error(`no section “${want}” — sections:\n${secList() || '(none yet)'}`);
  return hit;
}

// ---- the tools ---------------------------------------------------------------------------------------------------

const BOARD = { type: 'string', description: 'board id or name; omit for the open board' };
const IDS = { type: 'array', items: { type: 'string' } };
const TIME = { type: ['number', 'string'], description: 'seconds, or "m:ss.s"' };
const CARD_SPEC = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'short name; "@name" makes it referable as @name from other cards' },
    text: { type: 'string', description: 'the card text (markdown; #tags inline)' },
    tags: IDS,
    section: { type: 'string', description: 'instead of text: put this timeline section here as a block (id or title): a frame standing for that part of the song' },
    w: { type: 'number', description: 'width in px (default 210)' },
  },
};
const PLACE = {
  layout: { type: 'string', enum: ['column', 'row', 'grid'], description: 'how the cards are laid out (default column)' },
  at: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, description: 'top-left on the board; default: below everything there' },
  near: { type: 'string', description: 'or: start right of this card (id)' },
  frame: { type: 'string', description: 'put them in a new frame with this label' },
  block: { type: 'string', description: 'or: put them inside the block of this timeline section (id or title) on the board, below what is in it; the block is made if the board has none' },
};

export const PLAN_TOOLS: AgentTool[] = [
  {
    name: 'get_board',
    description: 'The cards on a board: ids, titles, text, tags, links, frames, references (with the section or card they stand for) and positions.',
    params: { board: BOARD },
    run: (x) => {
      const id = boardOf(x.board);
      const cards = boardCards(P(), id);
      const frames = holderMap(cards);
      return { content: cards.length ? `Board "${boardLabel(id)}" [${id}], ${cards.length} item(s):\n${cards.map((c) => cardLine(c, frames)).join('\n')}` : `Board "${boardLabel(id)}" [${id}] is empty.`, summary: `read ${boardLabel(id)}` };
    },
  },
  {
    name: 'set_sections',
    description: 'Block out the whole song: replace the timeline\'s sections with these (in time order; the first starts at 0 whatever you give; each runs to the next). Existing sections whose start stays close (or that keep their title) are kept, with their references and notes. Use for a full block-out or a re-cut.',
    params: { sections: { type: 'array', items: { type: 'object', properties: { start: TIME, title: { type: 'string' } }, required: ['start', 'title'] } }, snap: SNAP },
    required: ['sections'],
    run: (x) => {
      const snap = snapper(x.snap);
      const end = songEnd(P());
      const want = list<{ start: unknown; title?: string }>(x.sections).map((s, i) => ({ start: i === 0 ? 0 : Math.max(0, Math.min(end - SECTION_MIN, snap(seconds(s.start, `section ${i + 1} start`)))), title: str(s.title).trim() })).sort((a, b) => a.start - b.start);
      const clean = want.filter((s, i) => i === 0 || s.start - want[i - 1].start >= SECTION_MIN);
      if (!clean.length) throw new Error('no sections given');
      clean[0].start = 0;
      const old = sectionsOf(P());
      const used = new Set<string>();
      const plan = clean.map((s) => {
        const byTitle = old.find((o) => !used.has(o.card.id) && s.title && (o.card.title ?? '').trim().toLowerCase() === s.title.toLowerCase() && Math.abs(o.start - s.start) < 8);
        const byTime = old.filter((o) => !used.has(o.card.id) && Math.abs(o.start - s.start) <= 1.5).sort((a, b) => Math.abs(a.start - s.start) - Math.abs(b.start - s.start))[0];
        const keep = byTitle ?? byTime;
        if (keep) used.add(keep.card.id);
        return { ...s, keep: keep?.card.id };
      });
      const gone = old.filter((o) => !used.has(o.card.id));
      const counts = refCounts(P());
      const orphaned = gone.reduce((n, o) => n + (counts.get(o.card.id) ?? 0), 0);
      editSecs((b) => {
        const keepIds = new Set(plan.flatMap((s) => (s.keep ? [s.keep] : [])));
        for (let i = b.length - 1; i >= 0; i--) if (!keepIds.has(b[i].id)) b.splice(i, 1);
        for (const s of plan) {
          const c = s.keep ? b.find((q) => q.id === s.keep) : undefined;
          if (c) { c.slot = { start: s.start, dur: 0, lane: 0 }; c.title = s.title || c.title; }
          else b.push(sectionCard(s.start, s.title || undefined));
        }
      }, `Block out ${plan.length} sections`);
      return {
        content: `The timeline now has ${sectionsOf(P()).length} sections:\n${secList()}${gone.length ? `\nRemoved ${gone.length} old section(s)${orphaned ? `; ${orphaned} reference(s) on boards now point at nothing` : ''}.` : ''}`,
        summary: `blocked out ${plan.length} sections${orphaned ? ` (${orphaned} reference(s) lost)` : ''}`,
      };
    },
  },
  {
    name: 'split_sections',
    description: 'Split the timeline at these times (each cut splits the section under it; an unsplit song becomes its first section). Optional titles name the new sections that start at each cut.',
    params: { times: { type: 'array', items: TIME }, titles: { type: 'array', items: { type: 'string' }, description: 'same order as times' }, snap: SNAP },
    required: ['times'],
    run: (x) => {
      const snap = snapper(x.snap);
      const ts = list<unknown>(x.times).map((t, i) => ({ t: snap(seconds(t)), title: str(list<string>(x.titles)[i]).trim() }));
      const made: string[] = [], skipped: string[] = [];
      editSecs((b) => {
        for (const c of ts) {
          const id = splitSections(b, c.t, songEnd(P()));
          if (!id) { skipped.push(s2(c.t)); continue; }
          if (c.title) b.find((q) => q.id === id)!.title = c.title;
          made.push(id);
        }
      }, `Split at ${ts.map((c) => fmt(c.t)).join(', ')}`);
      return { content: `${made.length} cut(s) made${skipped.length ? `; skipped (on or too close to a boundary): ${skipped.join(', ')}` : ''}.\n${secList()}`, summary: `split at ${made.length} point(s)` };
    },
  },
  {
    name: 'update_sections',
    description: 'Rename sections, write notes on them, and/or move where they start (the boundary with the section before; the first section always starts at 0). A start is kept between its neighbours.',
    params: { items: { type: 'array', items: { type: 'object', properties: { section: { type: 'string', description: 'id or title' }, title: { type: 'string' }, notes: { type: 'string', description: 'replaces the section card\'s text' }, start: TIME }, required: ['section'] } }, snap: SNAP },
    required: ['items'],
    run: (x) => {
      const snap = snapper(x.snap);
      const notes: string[] = [];
      const items = list<{ section: string; title?: string; notes?: string; start?: unknown }>(x.items).map((it) => ({ it, s: secByRef(it.section) }));
      editSecs((b) => {
        for (const { it, s } of items) {
          const c = b.find((q) => q.id === s.card.id);
          if (!c) continue;
          if (it.title !== undefined) c.title = str(it.title).trim() || undefined;
          if (it.notes !== undefined) c.text = str(it.notes);
          if (it.start !== undefined) {
            const secs = sectionsOf(P());
            const i = secs.findIndex((q) => q.card.id === s.card.id);
            if (i === 0) { notes.push(`${c.title ?? c.id}: the first section always starts at 0`); continue; }
            const [lo, hi] = boundaryRange(secs, i);
            const t = snap(seconds(it.start));
            const v = Math.max(lo, Math.min(hi, t));
            if (v !== t) notes.push(`${c.title ?? c.id}: start kept between its neighbours (${s2(v)} instead of ${s2(t)})`);
            c.slot = { ...c.slot!, start: +v.toFixed(3) };
          }
        }
      }, `Edit ${items.length} section(s)`);
      return { content: `${notes.length ? `${notes.join('\n')}\n` : ''}${secList()}`, summary: `edited ${items.length} section(s)` };
    },
  },
  {
    name: 'merge_sections',
    description: 'Remove sections: each one\'s time goes to the section before it (the first one\'s to the next). References to removed sections on boards then point at nothing.',
    params: { sections: { type: 'array', items: { type: 'string' }, description: 'ids or titles' } },
    required: ['sections'],
    run: (x) => {
      const ids = list<string>(x.sections).map((v) => secByRef(v).card.id);
      editSecs((b) => { for (let i = b.length - 1; i >= 0; i--) if (ids.includes(b[i].id)) b.splice(i, 1); }, `Merge ${ids.length} section(s)`);
      return { content: secList() || 'No sections left: the song is one unsplit block again.', summary: `merged ${ids.length} section(s)` };
    },
  },
  {
    name: 'edit_cues',
    description: `Add, change or remove cues (named marks on the song, shared with the edit timeline). A cue is a point, or a range when it has an end. Colours: ${CUE_COLORS.join(', ')} (the first is the default).`,
    params: {
      add: { type: 'array', items: { type: 'object', properties: { t: TIME, label: { type: 'string' }, end: { ...TIME, description: 'makes it a range ending here' }, color: { type: 'string' } }, required: ['t'] } },
      update: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, t: TIME, label: { type: 'string' }, end: { type: ['number', 'string', 'null'], description: 'a range\'s end; null makes it a point' }, color: { type: 'string' } }, required: ['id'] } },
      remove: IDS,
      snap: SNAP,
    },
    run: (x) => {
      const snap = snapper(x.snap);
      const end = songEnd(P());
      const add = list<{ t: unknown; label?: string; end?: unknown; color?: string }>(x.add), upd = list<{ id: string; t?: unknown; label?: string; end?: unknown; color?: string }>(x.update), rm = new Set(list<string>(x.remove));
      const n0 = (P().cues ?? []).length;
      const colour = (v: unknown) => { const c = str(v).trim(); return /^#[0-9a-f]{3,8}$/i.test(c) ? c : undefined; };
      const fresh: Cue[] = add.map((c, i) => {
        const t = +Math.max(0, Math.min(end, snap(seconds(c.t)))).toFixed(3);
        const e = c.end !== undefined && c.end !== null ? +Math.max(0, Math.min(end, snap(seconds(c.end, 'end')))).toFixed(3) : undefined;
        return { id: uid('c'), t, label: str(c.label).trim() || `C${n0 + i + 1}`, ...(e !== undefined && e > t + CUE_MIN ? { end: e } : {}), ...(colour(c.color) ? { color: colour(c.color) } : {}) };
      });
      for (const u of upd) if (!(P().cues ?? []).some((c) => c.id === u.id)) throw new Error(`no cue [${u.id}]`);
      store.edit((p) => {
        p.cues = [...(p.cues ?? []).filter((c) => !rm.has(c.id)), ...fresh];
        for (const u of upd) {
          const c = p.cues.find((q) => q.id === u.id);
          if (!c) continue;
          if (u.t !== undefined) c.t = +Math.max(0, Math.min(end, snap(seconds(u.t)))).toFixed(3);
          if (u.label !== undefined) c.label = str(u.label).trim() || c.label;
          if (u.end === null) delete c.end;
          else if (u.end !== undefined) { const e = +Math.max(0, Math.min(end, snap(seconds(u.end, 'end')))).toFixed(3); if (e > c.t + CUE_MIN) c.end = e; else delete c.end; }
          if (u.color !== undefined) { const k = colour(u.color); if (k && k !== CUE_COLORS[0]) c.color = k; else delete c.color; }
        }
        p.cues.sort((a, b) => a.t - b.t);
      }, { label: label('Cues') });
      return { content: `Cues: ${(P().cues ?? []).map(cueText).join('; ') || 'none'}`, summary: [fresh.length ? `added ${fresh.length} cue(s)` : '', upd.length ? `changed ${upd.length}` : '', rm.size ? `removed ${rm.size}` : ''].filter(Boolean).join(', ') || 'cues' };
    },
  },
  {
    name: 'create_board',
    description: 'Make a new board (optionally open it). Returns its id.',
    params: { name: { type: 'string' }, open: { type: 'boolean', description: 'open it on screen (default false)' } },
    required: ['name'],
    run: (x) => {
      const id = createBoard(str(x.name));
      if (x.open) pl.open(id);
      return { content: `Board [${id}] "${boardLabel(id)}" created${x.open ? ' and opened' : ''}.`, summary: `new board ${boardLabel(id)}` };
    },
  },
  {
    name: 'rename_board',
    description: 'Rename a board (a page: its card\'s title).',
    params: { board: BOARD, name: { type: 'string' } },
    required: ['name'],
    run: (x) => { const id = boardOf(x.board); const was = boardLabel(id); renameBoard(id, str(x.name)); return { content: `Renamed [${id}] to "${boardLabel(id)}".`, summary: `renamed ${was} → ${boardLabel(id)}` }; },
  },
  {
    name: 'delete_board',
    description: 'Delete a board and everything on it (the main "Ideas" board cannot be deleted). Only when the person asks for it.',
    params: { board: { type: 'string', description: 'board id or name' } },
    required: ['board'],
    run: (x) => {
      const id = boardOf(x.board);
      if (id === MAIN) throw new Error('the main board cannot be deleted');
      const name = boardLabel(id);
      deleteBoard(id);
      return { content: `Deleted board "${name}".`, summary: `deleted board ${name}` };
    },
  },
  {
    name: 'open_board',
    description: 'Show a board on screen, optionally selecting and scrolling to some of its cards.',
    params: { board: BOARD, cards: IDS },
    run: (x) => {
      const id = boardOf(x.board);
      pl.open(id);
      const ids = list<string>(x.cards).filter((c) => boardCards(P(), id).some((q) => q.id === c));
      if (ids.length) pl.set({ sel: ids, focus: { id: ids[0], n: Date.now() } });
      return { content: `Opened "${boardLabel(id)}".`, summary: `opened ${boardLabel(id)}` };
    },
  },
  {
    name: 'add_cards',
    description: 'Put cards on a board: text cards (title / text / #tags) and/or timeline sections as blocks ({section}). They are laid out together (column by default), optionally inside a new frame. Returns their ids. To plan around a section, put the cards about it in its block ({block}): a block is a frame for that part of the song, and the pictures / clips of the cards in it are the candidates for the editor timeline there (one generated in it goes there by itself while nothing else is).',
    params: { board: BOARD, cards: { type: 'array', items: CARD_SPEC }, ...PLACE },
    required: ['cards'],
    run: (x) => {
      const id = boardOf(x.board);
      const specs = list<NewCard>(x.cards);
      if (!specs.length) throw new Error('no cards given');
      const at = origin(id, x);
      const into = str(x.block).trim();
      if (into) return addToBlock(id, into, specs, str(x.layout) || 'column', at);
      const framed = str(x.frame).trim();
      const items = makeCards(specs, framed ? { x: at.x + GRID, y: at.y + GRID * 2 } : at, str(x.layout) || 'column');
      if (x.near || !x.at) clearSpot(id, items, framed ? GRID : 0);
      const frame = framed ? frameAround(items, framed) : undefined;
      editBoard(id, (d) => { d.board.push(...items, ...(frame ? [frame] : [])); }, { label: label(`Add ${items.length} card(s)`) });
      return {
        content: `Added to "${boardLabel(id)}": ${items.map((c) => `[${c.id}] ${isBlock(c) ? 'block' : clip(one(cardLabel(c)), 40)}`).join('; ')}${frame ? `; in frame [${frame.id}] "${framed}"` : ''}.`,
        summary: `added ${items.length} card(s) to ${boardLabel(id)}${frame ? ` in “${framed}”` : ''}`,
      };
    },
  },
  {
    name: 'update_cards',
    description: 'Change cards on a board: title, text (replace or append; replacing keeps the pictures on the card), tags, width, position. On a reference card or a block, title and text go to the card or section it stands for.',
    params: {
      board: BOARD,
      items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, text: { type: 'string', description: 'new words; the card\'s pictures stay' }, append_text: { type: 'string' }, drop_pictures: { type: 'boolean', description: 'with text: remove the card\'s pictures too' }, tags: IDS, w: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['id'] } },
    },
    required: ['items'],
    run: (x) => {
      const id = boardOf(x.board);
      const items = list<{ id: string; title?: string; text?: string; append_text?: string; drop_pictures?: boolean; tags?: string[]; w?: number; x?: number; y?: number }>(x.items);
      const cards = boardCards(P(), id);
      for (const it of items) if (!cards.some((c) => c.id === it.id)) throw new Error(`no card [${it.id}] on "${boardLabel(id)}"`);
      const words = (c: BoardItem, it: (typeof items)[number]) => {
        if (it.title !== undefined) c.title = str(it.title).trim() || undefined;
        if (it.text !== undefined) {
          // new words keep the card's pictures (unless asked to drop them, or the new text has them already)
          const next = str(it.text);
          const kept = it.drop_pictures ? [] : (c.text?.match(/!\[[^\]\n]*\]\([^)\s]+\)/g) ?? []).filter((tok) => !next.includes(tok.slice(tok.indexOf('](') + 2, -1)));
          c.text = [...kept, next].filter((t) => t.trim()).join('\n');
        }
        if (it.append_text) c.text = [c.text?.trimEnd(), str(it.append_text)].filter(Boolean).join('\n');
      };
      store.edit((p) => {
        const own = id === MAIN ? p.storyboard?.board : p.plan?.boards.find((b) => b.id === id)?.board;
        for (const it of items) {
          const c = own?.find((q) => q.id === it.id) as BoardItem | undefined;
          if (!c) continue;
          if ((c.kind === 'ref' || isBlock(c)) && c.ref) {
            const src = c.ref.board === TIMELINE ? p.plan?.timeline?.board : c.ref.board === MAIN ? p.storyboard?.board : p.plan?.boards.find((b) => b.id === c.ref!.board)?.board;
            const t = src?.find((q) => q.id === c.ref!.id) as BoardItem | undefined;
            if (t) words(t, it);
          } else words(c, it);
          if (it.tags) c.tags = list<string>(it.tags).map((t) => str(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean);
          if (Number(it.w) >= 120) c.w = snapTo(Number(it.w));
          if (Number.isFinite(it.x)) c.x = snapTo(Number(it.x));
          if (Number.isFinite(it.y)) c.y = snapTo(Number(it.y));
        }
      }, { scope: 'plan', label: label(`Edit ${items.length} card(s)`) });
      return { content: `Updated ${items.length} card(s) on "${boardLabel(id)}".`, summary: `edited ${items.length} card(s)` };
    },
  },
  {
    name: 'delete_cards',
    description: 'Remove cards from a board (a frame or group removed keeps what it held). Only when the person asks for it.',
    params: { board: BOARD, ids: IDS },
    required: ['ids'],
    run: (x) => {
      const id = boardOf(x.board);
      const ids = new Set(list<string>(x.ids));
      const n = boardCards(P(), id).filter((c) => ids.has(c.id)).length;
      if (!n) throw new Error(`none of those cards are on "${boardLabel(id)}"`);
      editBoard(id, (d) => {
        d.board = d.board.filter((c) => !ids.has(c.id));
        for (const c of d.board) if (c.members) c.members = c.members.filter((m) => !ids.has(m));
        for (const c of d.board) if (c.links) { c.links = c.links.filter((l) => !ids.has(l)); if (!c.links.length) delete c.links; }
      }, { label: label(`Delete ${n} card(s)`) });
      return { content: `Removed ${n} card(s) from "${boardLabel(id)}".`, summary: `removed ${n} card(s)` };
    },
  },
  {
    name: 'frame_cards',
    description: 'Put a labelled frame around cards that are on the board itself (not already in a frame or group).',
    params: { board: BOARD, ids: IDS, title: { type: 'string' } },
    required: ['ids', 'title'],
    run: (x) => {
      const id = boardOf(x.board);
      const cards = boardCards(P(), id);
      const held = holderMap(cards);
      const pick = cards.filter((c) => list<string>(x.ids).includes(c.id));
      if (!pick.length) throw new Error('none of those cards are on this board');
      const inside = pick.filter((c) => held.has(c.id));
      if (inside.length) throw new Error(`already in a frame or group: ${inside.map((c) => c.id).join(', ')}`);
      const f = frameAround(pick, str(x.title).trim() || 'Frame');
      editBoard(id, (d) => { d.board.push(f); }, { label: label(`Frame ${pick.length} card(s)`) });
      return { content: `Frame [${f.id}] "${f.title}" around ${pick.length} card(s).`, summary: `framed ${pick.length} card(s) as “${f.title}”` };
    },
  },
  {
    name: 'link_cards',
    description: 'Link a card to the cards it builds on (their text and pictures are folded into its prompt), or unlink.',
    params: { board: BOARD, from: { type: 'string' }, to: IDS, unlink: { type: 'boolean' } },
    required: ['from', 'to'],
    run: (x) => {
      const id = boardOf(x.board);
      const cards = boardCards(P(), id);
      const to = list<string>(x.to).filter((t) => cards.some((c) => c.id === t) && t !== x.from);
      if (!cards.some((c) => c.id === x.from)) throw new Error(`no card [${x.from}] on "${boardLabel(id)}"`);
      editBoard(id, (d) => {
        const c = d.board.find((q) => q.id === x.from);
        if (!c) return;
        const l = new Set(c.links ?? []);
        to.forEach((t) => (x.unlink ? l.delete(t) : l.add(t)));
        c.links = [...l];
        if (!c.links.length) delete c.links;
      }, { label: label(x.unlink ? 'Unlink cards' : 'Link cards') });
      return { content: `${x.unlink ? 'Unlinked' : 'Linked'} [${x.from}] ${x.unlink ? 'from' : 'to'} ${to.join(', ') || 'nothing'}.`, summary: `${x.unlink ? 'unlinked' : 'linked'} ${to.length} card(s)` };
    },
  },
  {
    name: 'move_cards',
    description: 'Move (or copy) cards to another board; what a frame or group holds goes with it.',
    params: { from: BOARD, to: { type: 'string', description: 'board id or name' }, ids: IDS, copy: { type: 'boolean' } },
    required: ['to', 'ids'],
    run: (x) => {
      const from = boardOf(x.from), to = boardOf(x.to);
      const n = sendCards(list<string>(x.ids), from, to, !!x.copy);
      if (!n) throw new Error('nothing was moved (same board, unknown ids, or a page into itself)');
      return { content: `${x.copy ? 'Copied' : 'Moved'} ${n} card(s) from "${boardLabel(from)}" to "${boardLabel(to)}".`, summary: `${x.copy ? 'copied' : 'moved'} ${n} card(s) to ${boardLabel(to)}` };
    },
  },
  {
    name: 'view_images',
    description: 'Look at the pictures on cards (you get the images, with their paths and pixel sizes). Use it before describing, splitting or cropping a picture.',
    params: { board: BOARD, cards: IDS, all: { type: 'boolean', description: 'every picture on each card (default: only the first)' } },
    required: ['cards'],
    run: async (x) => {
      const id = boardOf(x.board);
      const cards = boardCards(P(), id);
      const lines: string[] = [], pics: string[] = [];
      for (const cid of list<string>(x.cards)) {
        const c = cards.find((q) => q.id === cid);
        if (!c) { lines.push(`[${cid}]: not on "${boardLabel(id)}"`); continue; }
        const src = picsOf(c);
        if (!src.length) { lines.push(`[${cid}]: no pictures`); continue; }
        for (const p of x.all ? src : src.slice(0, 1)) {
          if (pics.length >= 12) break;
          const img = await loadImage(p).catch(() => null);
          lines.push(`[${cid}] ${p}${img ? ` · ${img.naturalWidth}×${img.naturalHeight}px` : ' (could not load)'}`);
          if (img) pics.push(p);
        }
      }
      return { content: lines.join('\n'), images: pics, summary: `looked at ${pics.length} picture(s)` };
    },
  },
  {
    name: 'split_image',
    description: 'Cut a picture made of several (a reference grid, contact sheet, storyboard page) into one new card per cell, row by row, laid out like the grid next to the source card (or in a new frame). Without rows/cols the grid is found from the gutters between the pictures; with them (count them on the picture: best), each cut goes to the gutter nearest an even cut, so rows / columns of different sizes still split right. A title or caption band around the grid is left out. Each cell\'s plain border is trimmed (trim: false keeps it). Optional titles / texts per cell, row by row. The source card is not changed. You get the new cards\' ids and their pictures, so you can describe each one with update_cards.',
    params: {
      board: BOARD, card: { type: 'string', description: 'the card with the picture' }, image: { type: 'string', description: 'which of its pictures (path); default the first' },
      rows: { type: 'integer' }, cols: { type: 'integer' }, trim: { type: 'boolean' },
      titles: { type: 'array', items: { type: 'string' } }, texts: { type: 'array', items: { type: 'string' } }, frame: { type: 'string', description: 'put the new cards in a new frame with this label' },
    },
    required: ['card'],
    run: async (x) => {
      const { id, c, src, img } = await pictureOf(x);
      const g = findGrid(img, { rows: Number(x.rows) || undefined, cols: Number(x.cols) || undefined, trim: x.trim !== false });
      if (g.boxes.length < 2) throw new Error('only one cell found — give rows and cols');
      if (g.boxes.length > 64) throw new Error(`${g.boxes.length} cells is too many — give rows and cols`);
      const paths = await Promise.all(g.boxes.map((b, i) => saveCrop(img, src, b, cropName(src, `r${Math.floor(i / g.cols) + 1}c${(i % g.cols) + 1}`))));
      const made = putPictures(id, c, paths, g.boxes, g.cols, list<string>(x.titles), list<string>(x.texts), str(x.frame).trim(), `Split a picture into ${paths.length} cards`);
      return {
        content: `Cut ${src} (${img.naturalWidth}×${img.naturalHeight}) into a ${g.rows}×${g.cols} grid (${g.how === 'gutters' ? 'found from its gutters' : 'cut evenly'}). New cards, row by row:\n${made.map((m, i) => `[${m}] ${paths[i]} (${g.boxes[i].w}×${g.boxes[i].h})`).join('\n')}`,
        images: paths.slice(0, 16),
        summary: `split a picture into ${g.rows}×${g.cols} cards`,
      };
    },
  },
  {
    name: 'crop_image',
    description: 'Cut regions out of a card\'s picture into new cards (one per region), next to the source card or in a new frame. Regions are fractions of the picture (0–1: x, y from the top-left, w, h) unless units is "px". The source is not changed; you get the new pictures back.',
    params: {
      board: BOARD, card: { type: 'string' }, image: { type: 'string', description: 'which of its pictures (path); default the first' },
      regions: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, title: { type: 'string' }, text: { type: 'string' } }, required: ['x', 'y', 'w', 'h'] } },
      units: { type: 'string', enum: ['fraction', 'px'] }, frame: { type: 'string' },
    },
    required: ['card', 'regions'],
    run: async (x) => {
      const { id, c, src, img } = await pictureOf(x);
      const regs = list<Box & { title?: string; text?: string }>(x.regions);
      if (!regs.length) throw new Error('no regions given');
      const boxes = x.units === 'px'
        ? regs.map((r) => ({ x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), w: Math.max(1, Math.min(img.naturalWidth - r.x, Math.round(r.w))), h: Math.max(1, Math.min(img.naturalHeight - r.y, Math.round(r.h))) }))
        : fromFractions(img, regs);
      const paths = await Promise.all(boxes.map((b, i) => saveCrop(img, src, b, cropName(src, `crop${i + 1}`))));
      const made = putPictures(id, c, paths, boxes, Math.min(4, paths.length), regs.map((r) => str(r.title)), regs.map((r) => str(r.text)), str(x.frame).trim(), `Crop ${paths.length} picture(s)`);
      return { content: `New cards: ${made.map((m, i) => `[${m}] ${paths[i]} (${boxes[i].w}×${boxes[i].h})`).join('; ')}`, images: paths.slice(0, 16), summary: `cut ${paths.length} region(s) into cards` };
    },
  },
  {
    name: 'select_sections',
    description: 'Select sections on the plan timeline so the person sees them (and can drag them onto a board).',
    params: { sections: { type: 'array', items: { type: 'string' }, description: 'ids or titles' } },
    required: ['sections'],
    run: (x) => {
      const ids = list<string>(x.sections).map((v) => secByRef(v).card.id);
      pl.set({ timeline: true, secSel: ids });
      return { content: `Selected ${ids.length} section(s).`, summary: `selected ${ids.length} section(s)` };
    },
  },
];
