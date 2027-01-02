// The Plan stage for an AI: a snapshot of the screen (the song's grid, analysis, lyrics, the timeline's sections and
// cues, the boards) and the tools that read and change the plan. Their names, descriptions and schemas are in
// core/planTools.ts (the MCP endpoint lists them too: server/mcp.ts); what they do is here, in the page: every change is
// a store edit of its own ("AI · …" / "Agent · …" in the history), so Ctrl+Z takes back one action at a time.
// Used by the Plan's chat (server/agent.ts runs the model) and by outside agents over MCP (editor/mcpBridge.ts).
// Times are seconds on the song's clock.
import type { Draft } from 'immer';
import { picLinks } from '../../core/cardMarkdown';
import { cardLabel } from '../../core/lyricBoard';
import { uid } from '../../core/project';
import {
  asShown, boardCards, boardMediaDir, boardsOf, boundaryRange, cardTags, FRAME_H, FRAME_W, fmt, frameMap, GRID, holderMap, isBox, MAIN, parentMap,
  cardFiles, cardImages, isVideoSrc, isAudioSrc, plainText, refTarget, SECTION_MIN, sectionCard, sectionsOf, snapTo, songEnd, splitSections, tileSections, TIMELINE, wOf,
  BLOCK_H, BLOCK_W, fitBlock, isBlock, setFrame, withAlt, withImages, enclosingFrame, picAlts, type Section,
  blockName, boardLayout, flowKids, flowsOf, insertCards, ROOT, statusOf, withMembers, type Flows, type Status,
} from '../../core/plan';
import { PLAN_TOOL_SPECS, type ToolSpec } from '../../core/planTools';
import { SheetClock, sorted as sheetBlocks } from '../../core/sheet';
import { CUE_COLORS, CUE_MIN, isRange } from '../../core/cues';
import { fracBox, handedDown, shotsText } from '../../core/shots';
import { arrangeBoard, outlineHead, outlineOf, outlineText, type Arranged, type ArrangeItem } from '../../core/boardOutline';
import { sinceOf, summarise, type CardSummary } from '../../core/cardChanges';
import { barLines, Tempo } from '../../core/tempo';
import { chromaFrom, keyOf, type Chroma } from '../../core/tonality';
import { SCALARS } from '../../core/audio';
import { DAW_DIR, feedsVideo } from '../../core/daw';
import { mixState } from '../daw/mixdown';
import { generatedFiles, mediaName, verdictState } from '../../core/gen';
import type { BoardItem, BoardLayout, Cue, Project } from '../../core/types';
import { list, seconds, str, type AgentResult, type AgentTool, type ToolCtx } from '../agentTools';
import { store } from '../store';
import { createBoard, deleteBoard, editBoard, flowPlace, generateFile, genInfo, makePages, nextFree, pageFromSelection, renameBoard, sendCards, setBoardLayout, setMediaDir, unmakePage, uploadCardFile } from './actions';
import { assetsOf, blockCards, makeMain, unmark } from './blocks';
import { takeOff, intoFrame, scrollIn } from './frames';
import { cropName, findGrid, fromFractions, loadImage, saveCrop, type Box } from './imageOps';
import { historyTool, jobTool, modelsTool, prepareBatch, prepareGeneration } from './gen/agent';
import { waitTool } from './gen/wait';
import { addToFootage, confirmUnapproved, isLooseFile, moveToFootage, unapprovedAmong } from './gen/verdict';
import { readChanges } from './changeLog';
import { dismissed, readIssues, warned } from './check';
import { newsOn, sayWhy } from './news';
import { pl } from './state';

const P = () => store.state.project;
const s2 = (t: number) => (Math.round(t * 100) / 100).toFixed(2);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** m:ss.s, also before the song starts (a sheet's pickup) */
const fmtT = (t: number) => (t < 0 ? `-${fmt(-t)}` : fmt(t));
const secName = (s: Pick<Section, 'card' | 'i'>) => s.card.title?.trim() || `Section ${s.i + 1}`;

/** who is acting: the editor's chat ("AI") or an outside agent over MCP ("Agent"); it names the undo steps */
let actor = 'AI';
export const setActor = (a: string) => { actor = a; };
const label = (s: string) => `${actor} · ${s}`;

// ---- the song's grid ---------------------------------------------------------------------------------------------

function grid() {
  const p = P();
  const end = songEnd(p);
  const tempo = new Tempo(p.tempo, store.state.audio?.meta.beats ?? [], p.duration);
  return { end, bars: barLines(tempo, end), beats: tempo.beatsBetween(0, end).map((b) => b.t) };
}
type Snap = 'bar' | 'beat' | 'none';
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

/** the pictures on the selected cards, to show the model with the message ("split this", "describe these") */
export function selectedPictures(max = 4): { src: string; from: string }[] {
  const ui = pl.get();
  return boardCards(P(), ui.board).filter((c) => ui.sel.includes(c.id))
    // a reference shows what it points at
    .flatMap((c) => (c.kind === 'ref' ? [refTarget(P(), c.ref)?.card].filter((x): x is BoardItem => !!x) : [c]))
    .flatMap((c) => cardImages(c).filter((x) => !isVideoSrc(x)).map((src) => ({ src, from: `${src}, a picture on the selected card [${c.id}]` })))
    .slice(0, max);
}

/** what the Plan stage shows, for the model (the chat sends it with every message while tools are on; an outside agent
 *  reads it with plan_get_overview, without the bar list and the lyrics, which have tools of their own) */
export function planContext(o: { bars?: boolean; lyrics?: boolean } = {}): string {
  const p = P();
  const ui = pl.get();
  const out: string[] = [];
  const open = boardsOf(p).find((b) => b.id === ui.board);
  const cards = boardCards(p, ui.board);
  const sel = cards.filter((c) => ui.sel.includes(c.id));
  const stage = store.state.mode;
  out.push(`Screen: ${stage === 'plan' ? 'the Plan stage' : `the ${stage} stage (the Plan stage is not on screen)`}. Open board: ${open ? `"${open.name}" [${open.id}]` : ui.board}${sel.length ? `. Selected cards: ${sel.slice(0, 20).map((c) => { if (c.kind === 'ref') return cardLine(c, new Map()); const pics = cardImages(c).filter((x) => !isVideoSrc(x)); return `[${c.id}] ${clip(one(cardLabel(c)), 40)}${pics.length ? ` (${pics.length} picture${pics.length === 1 ? '' : 's'}: ${pics.slice(0, 4).join(', ')})` : ''}`; }).join('; ')}` : ''}.`);
  const picked = sectionsOf(p).filter((x) => ui.secSel.includes(x.card.id));
  if (picked.length) out.push(`Selected sections on the timeline: ${picked.map((x) => `[${x.card.id}] ${s2(x.start)}–${s2(x.end)} "${secName(x)}"`).join('; ')}`);

  const g = grid();
  const meta = store.state.audio?.meta;
  const tm = p.tempo.length ? p.tempo.map((s) => `${s2(s.start)}–${s2(s.end)} ${Math.round(s.bpm)} bpm ${s.beatsPerBar}/4${s.label ? ` "${s.label}"` : ''}`).join('; ') : meta ? `${Math.round(meta.tempo)} bpm (detected)` : 'unknown';
  out.push(`Song: ${fmt(g.end)} long (${s2(g.end)} s)${p.audio ? '' : ' (no song loaded yet)'}. Tempo: ${tm}. ${g.bars.length} bars.`);
  if (o.bars !== false && g.bars.length) out.push(`Bar starts (bar number: seconds): ${g.bars.slice(0, 400).map((t, i) => `${i + 1}:${s2(t)}`).join(' ')}${g.bars.length > 400 ? ' …' : ''}`);
  if (meta?.sections?.length) out.push(`Audio analysis — sections where the music changes (energy 0–1): ${meta.sections.map((s) => `${s2(s.start)}–${s2(s.end)} e${s.energy.toFixed(2)}`).join('; ')}`);
  const lines = (p.lyrics?.lines ?? []).filter((l) => l.words.length);
  if (o.lyrics !== false && lines.length) {
    out.push(`Timed lyrics (${lines.length} lines, [start–end] (section) text):`);
    out.push(lines.slice(0, 160).map((l) => `[${s2(l.words[0].t)}–${s2(l.words[l.words.length - 1].e)}]${l.section ? ` (${l.section})` : ''} ${clip(l.words.map((w) => w.w).join(' '), 90)}`).join('\n') + (lines.length > 160 ? '\n…' : ''));
  } else if (lines.length || p.sheet?.blocks.length) out.push(`Lyrics: ${lines.length} timed line(s)${p.sheet?.blocks.length ? `, a lyric sheet of ${p.sheet.blocks.length} block(s)` : ''} (plan_get_lyrics).`);
  const secs = sectionsOf(p);
  const refs = refCounts(p);
  out.push(secs.length
    ? `Plan timeline sections (${secs.length}):\n${secs.map((s) => `[${s.card.id}] ${s2(s.start)}–${s2(s.end)} "${secName(s)}"${refs.get(s.card.id) ? ` · ${refs.get(s.card.id)} block(s) on boards` : ''}${plainText(s.card.text).trim() ? ` · notes: ${clip(one(plainText(s.card.text)), 120)}` : ''}`).join('\n')}`
    : 'Plan timeline: not blocked out yet (the whole song is one unsplit block).');
  out.push((p.cues ?? []).length ? `Cues: ${(p.cues ?? []).map(cueText).join('; ')}` : 'Cues: none.');
  out.push(`Boards (pages are indented under the board they are on):\n${boardsOf(p).map((b) => `${'  '.repeat(b.depth)}[${b.id}] "${b.name}" · ${b.board.filter((c) => !isBox(c)).length} cards${b.id === ui.board ? ' (open)' : ''}${b.global ? ' · global: its @names can be used on every board' : b.local ? ' · local only: its @names can be used on it alone' : ''}${mediaDirText(b.id)}`).join('\n')}`);
  return out.join('\n');
}

// ---- boards and cards ------------------------------------------------------------------------------------------

/** the file footage is, for the tools' answers */
const fileOf = (media: string) => { const m = store.state.media.find((x) => x.id === media); return m ? ` (${m.src})` : ''; };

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

/** every card of every board, with its board */
const everyCard = () => boardsOf(P()).flatMap((b) => b.board.map((c) => ({ board: b.id, c })));
/** a card by id: on that board, or on any */
function locate(id: string, board?: unknown): { board: string; c: BoardItem } {
  if (str(board).trim()) {
    const b = boardOf(board);
    const c = boardCards(P(), b).find((q) => q.id === id);
    if (!c) throw new Error(`no card [${id}] on "${boardLabel(b)}"`);
    return { board: b, c };
  }
  const hit = everyCard().find((x) => x.c.id === id);
  if (!hit) throw new Error(`no card [${id}] on any board`);
  return hit;
}

/** a card's pictures and clips with their descriptions (the alt text of `![…](src)`) */
function picsWithAlt(c: BoardItem): { src: string; alt: string }[] {
  const alt = picAlts(c);
  return cardImages(c).map((src) => ({ src, alt: alt.get(src) ?? '' }));
}
const metaText = (m: BoardItem['meta']) => (m && Object.keys(m).length ? Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('; ') : '');

const LAYOUT_NAME: Record<string, string> = { h: 'a row', v: 'a column', wrap: 'wrapping rows', free: 'free (placed by hand)' };
/** a card as the model reads it; `flows`: its board's auto layout (where it is drawn, when that is up to the card) */
function cardLine(c: BoardItem, frames: Map<string, string>, full = false, flows?: Flows): string {
  const bits = [`[${c.id}]`];
  const blk = isBlock(c) ? sectionsOf(P()).find((x) => x.card.id === c.ref!.id) : undefined;
  const lays = c.kind === 'frame' ? ` laid out as ${LAYOUT_NAME[flows?.layout.get(c.id) ?? c.layout ?? ''] ?? 'auto'}` : '';
  if (isBlock(c)) bits.push(blk ? `BLOCK for section [${blk.card.id}] "${secName(blk)}" ${s2(blk.start)}–${s2(blk.end)} holding ${c.members?.length ?? 0}${lays}` : `BLOCK (its section is gone) holding ${c.members?.length ?? 0}${lays}`);
  else if (c.kind === 'frame') bits.push(`FRAME "${c.title ?? 'Frame'}" holding ${c.members?.length ?? 0}${lays}`);
  else if (c.kind === 'group') bits.push(`GROUP (${c.layout ?? 'v'}) of ${c.members?.length ?? 0}`);
  else if (c.kind === 'ref') {
    const t = refTarget(P(), c.ref);
    const s = c.ref?.board === TIMELINE ? sectionsOf(P()).find((x) => x.card.id === c.ref!.id) : undefined;
    bits.push(s ? `REFERENCE to section [${s.card.id}] "${secName(s)}" ${s2(s.start)}–${s2(s.end)}` : t ? `REFERENCE to card [${t.card.id}] on [${t.board}] "${clip(one(cardLabel(t.card)), 50)}"` : 'REFERENCE (its card is gone)');
  } else if (!full) {
    if (c.title) bits.push(`title "${c.title}"`);
    const t = one(plainText(c.text));
    if (t) bits.push(`text "${clip(t, 400)}"`);
    if (c.kind === 'media') bits.push(`footage ${c.media}`);
    const pics = picsWithAlt(c);
    if (pics.length) bits.push(`pictures: ${pics.slice(0, 8).map((x) => `${x.src}${x.alt ? ` "${clip(one(x.alt), 80)}"` : ''}`).join(', ')}${pics.length > 8 ? ` (+${pics.length - 8})` : ''}`);
  }
  if (c.page) bits.push(`PAGE [${c.page}] (${boardCards(P(), c.page).length} cards inside)`);
  const tags = cardTags(c);
  if (tags.length && !isBox(c)) bits.push(`#${tags.join(' #')}`);
  const v = verdictState(c);
  if (v) bits.push(`${generatedFiles(c).length ? 'GENERATED, ' : ''}${v === 'open' && c.shots?.some((s) => s.verdict) ? 'judged shot by shot, not as a whole' : VERDICT_TEXT[v]}${c.verdictFrom ? ' (through the picture it was cut from)' : ''}${isBox(c) && v === 'rejected' ? ', with everything in it' : ''}`);
  const shots = shotsText(c);
  if (shots) bits.push(shots);
  if (c.derived) bits.push(`cut from ${c.derived.src} of [${c.derived.card}]`);
  const st = statusOf(c);
  if (st) bits.push(st === 'todo' ? 'status TO DO' : 'status DONE');
  const m = metaText(c.meta);
  if (m) bits.push(`meta {${m}}`);
  if (c.links?.length) bits.push(`links → ${c.links.join(', ')}`);
  const f = frames.get(c.id);
  if (f) bits.push(`in [${f}]`);
  // where it is drawn is the layout's business; only what is placed by hand has a place of its own
  if (c.abs || (flows && !flows.placed.has(c.id))) bits.push(`${c.abs ? 'ABSOLUTE ' : ''}at ${Math.round(c.x)},${Math.round(c.y)}`);
  if (c.w !== undefined && !isBox(c)) bits.push(`w${c.w}`);
  return bits.join(' · ');
}

const VERDICT_TEXT = { approved: 'APPROVED by the person', rejected: 'REJECTED by the person', open: 'not judged yet' } as const;
/** where a board's pictures and clips go in the footage, for the tools' answers */
const mediaDirText = (id: string) => { const d = boardMediaDir(P(), id); return d ? ` · its footage goes to "${d}"` : ''; };

/** a card's changes for plan_get_changes: who and when, each field before and after, and the card as it is now */
function changeText(s: CardSummary, c: BoardItem | undefined): string {
  const who = s.by.map((b) => ({ person: 'the person', agent: 'an AI', app: 'a result' })[b]).join(' and ');
  const q = (v: string | undefined) => (v === undefined ? 'nothing' : `"${clip(one(v), 300)}"`);
  const out = [`- on "${boardLabel(s.board)}" [${s.board}] [${s.card}] "${s.name}": ${s.what} by ${who}, ${new Date(s.at).toISOString()}`];
  if (s.why) out.push(`    why: ${s.why}`);
  if (s.what === 'changed') for (const k of new Set([...Object.keys(s.was), ...Object.keys(s.now)])) out.push(`    ${k}: ${q(s.was[k])} → ${q(s.now[k])}`);
  if (!c) return [...out, ...(s.what === 'removed' ? [] : ['    (the card is gone, or moved to another board under a new id)'])].join('\n');
  out.push(`    now: ${cardLine(c, new Map())}`);
  const from = c.source?.from;
  if (from?.cards?.length) out.push(`    made from: ${from.cards.map((id) => { const p = boardCards(P(), from.board)?.find((k) => k.id === id); return `[${id}]${p ? ` "${clip(one(cardLabel(p)), 60)}"` : ' (gone)'}`; }).join(', ')} on "${boardLabel(from.board)}"`);
  return out.join('\n');
}

/** a card in full, for plan_get_cards */
function cardFull(board: string, c: BoardItem): string {
  const cards = boardCards(P(), board);
  const held = holderMap(cards);
  const out = [`on "${boardLabel(board)}" [${board}]: ${cardLine(c, held, true)}`];
  if (!isBox(c) && c.kind !== 'ref') {
    if (c.title) out.push(`  title: ${c.title}`);
    const words = plainText(c.text).trim();
    if (words) out.push(`  text:\n${words.split('\n').map((l) => `    ${l}`).join('\n')}`);
    for (const x of picsWithAlt(c)) out.push(`  ${isVideoSrc(x.src) ? 'clip' : isAudioSrc(x.src) ? 'audio' : 'picture'} ${x.src}${x.alt ? ` — ${x.alt}` : ' (no description)'}`);
    for (const a of cardFiles(c).filter(isAudioSrc)) out.push(`  audio ${a}`);
    if (c.kind === 'media') out.push(`  footage ${c.media}`);
    if (c.prompt) out.push(`  prompt: ${c.prompt}`);
    if (c.camera) out.push(`  camera: ${c.camera}`);
    if (c.source) out.push(`  made by ${c.source.model} at ${c.source.at}${c.source.prompt ? ` from "${clip(one(c.source.prompt), 300)}"` : ''}`);
    if (c.takes?.length) out.push(`  in the footage: ${c.takes.map((t) => `${t.src} → ${t.media}`).join(', ')}`);
  }
  if (c.members?.length) out.push(`  holds: ${c.members.map((m) => { const k = cards.find((q) => q.id === m); return k ? `[${m}] ${clip(one(cardLabel(k)), 40)}` : `[${m}]`; }).join('; ')}`);
  const into = cards.filter((q) => q.links?.includes(c.id));
  if (into.length) out.push(`  linked from: ${into.map((q) => `[${q.id}] ${clip(one(cardLabel(q)), 40)}`).join('; ')}`);
  const refs = everyCard().filter((x) => x.c.kind === 'ref' && x.c.ref?.id === c.id && x.c.ref.board === board);
  if (refs.length) out.push(`  referenced by: ${refs.map((x) => `[${x.c.id}] on "${boardLabel(x.board)}"`).join('; ')}`);
  return out.join('\n');
}

/** how tall a card will be drawn, for laying out what the AI adds (estH is generous; this keeps cards close without overlapping) */
function cardH(c: BoardItem): number {
  const ref = c.kind === 'ref' ? refTarget(P(), c.ref) : undefined;
  const b = ref ? asShown(c, ref.card) : c;
  if (b.kind === 'frame') return b.h ?? FRAME_H;
  const w = wOf(b);
  const chars = plainText(b.text).length;
  const pics = (b.text ?? '').match(picLinks())?.length ?? 0;
  const lines = chars ? Math.ceil(chars / Math.max(12, (w - 20) / 6.4)) : b.title ? 0 : 1;
  const a = picAspect.get(c.id);
  const words = plainText(b.text).trim().length;
  if (a !== undefined) return (b.title ? 20 : 0) + (words ? 26 + lines * 16 : 0) + Math.round(w * a) + 4;
  return 26 + (b.title ? 20 : 0) + lines * 16 + pics * Math.round(w * 0.62);
}

interface NewCard {
  title?: string; text?: string; tags?: string[]; meta?: Record<string, unknown>; section?: string; w?: number;
  /** rarely: its width, or a place of its own (absolute, out of the auto layout) */ layout?: { w?: unknown; x?: unknown; y?: unknown };
  /** a picture (project path) shown on the card, above its text, with its description */ image?: string; alt?: string;
  /** its height / width, when known (for the layout) */ aspect?: number;
  /** a reference to this card or section instead */ ref?: { board: string; id: string }; refView?: 'card' | 'index';
}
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

const cleanTags = (v: unknown) => list<string>(v).map((t) => str(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean);
/** metadata merged into what a card has: null / "" removes a key */
function mergeMeta(had: BoardItem['meta'], patch: unknown): BoardItem['meta'] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return had;
  const m: Record<string, string> = { ...(had ?? {}) };
  for (const [k0, v] of Object.entries(patch as Record<string, unknown>)) {
    const k = k0.trim().slice(0, 40);
    if (!k) continue;
    if (v === null || v === undefined || str(v).trim() === '') delete m[k];
    else m[k] = str(v).trim().slice(0, 2000);
  }
  return Object.keys(m).length ? m : undefined;
}
/** a description fit for the alt text of `![…](src)` */
const altText = (s: unknown) => str(s).replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);

/** the cards to put on a board, laid out from `at` */
function makeCards(specs: NewCard[], at: { x: number; y: number }, layout: string): BoardItem[] {
  const secs = sectionsOf(P());
  const items = specs.map((s): BoardItem => {
    if (s.section) {
      const sec = secs.find((x) => x.card.id === s.section || (x.card.title ?? '').toLowerCase() === str(s.section).toLowerCase());
      if (!sec) throw new Error(`no section “${s.section}” on the timeline`);
      return { id: uid('f'), kind: 'frame', tags: [], x: 0, y: 0, w: BLOCK_W, h: BLOCK_H, members: [], ref: { board: TIMELINE, id: sec.card.id } };
    }
    if (s.ref) return { id: uid('b'), kind: 'ref', tags: [], x: 0, y: 0, ref: s.ref, refView: s.refView ?? 'card', ...(s.w ? { w: s.w } : {}) };
    const text = [s.image ? `![${altText(s.alt)}](${s.image})` : '', str(s.text)].filter(Boolean).join('\n');
    if (!text.trim() && !str(s.title).trim()) throw new Error('a card needs a title or text');
    const nid = uid('b');
    if (s.image && s.aspect) picAspect.set(nid, s.aspect);
    const meta = mergeMeta(undefined, s.meta);
    const w = Number(s.layout?.w ?? s.w);
    return { id: nid, kind: 'note', tags: cleanTags(s.tags), x: 0, y: 0, ...(s.title ? { title: str(s.title) } : {}), text, ...(meta ? { meta } : {}), ...(w >= 120 ? { w: snapTo(w) } : {}) };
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
  // a card given a point of its own is placed there, out of the auto layout
  items.forEach((c, i) => { const l = specs[i].layout; if (l && Number.isFinite(Number(l.x)) && Number.isFinite(Number(l.y)) && l.x !== undefined && l.y !== undefined) { c.x = snapTo(Number(l.x)); c.y = snapTo(Number(l.y)); c.abs = true; } });
  return items;
}

/** a section on the timeline by id or title */
function secByRef(v: unknown) {
  const want = str(v).trim();
  const secs = sectionsOf(P());
  const hit = secs.find((s) => s.card.id === want) ?? secs.find((s) => (s.card.title ?? '').trim().toLowerCase() === want.toLowerCase());
  if (!hit) throw new Error(`no section “${want}” — sections:\n${secList() || '(none yet)'}`);
  return hit;
}

/** cards put in a section's block on a board (made at `at` when the board has none), below what is in it already */
function addToBlock(board: string, want: string, specs: NewCard[], layout: string, at: { x: number; y: number }) {
  const sec = secByRef(want);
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
    flowPlace(board, d.board as BoardItem[], items.filter((c) => !c.abs).map((c) => c.id), blk.id, { fresh: true });
  }, { label: label(`Add ${items.length} card(s) to a block`) });
  const name = secName(sec);
  return {
    items,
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

const objOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** a point { x, y } given to a tool, if one was */
function pointOf(v: unknown): { x: number; y: number } | undefined {
  const a = objOf(v);
  return Number.isFinite(Number(a.x)) && Number.isFinite(Number(a.y)) && a.x !== undefined && a.y !== undefined ? { x: snapTo(Number(a.x)), y: snapTo(Number(a.y)) } : undefined;
}
/** a frame on a board, by id or label */
function frameByRef(board: string, v: unknown): BoardItem {
  const want = str(v).trim();
  const cards = boardCards(P(), board);
  const f = cards.find((c) => c.kind === 'frame' && c.id === want) ?? cards.find((c) => c.kind === 'frame' && (c.title ?? '').trim().toLowerCase() === want.toLowerCase());
  if (!f) throw new Error(`no frame "${want}" on "${boardLabel(board)}" (frames: ${cards.filter((c) => c.kind === 'frame').map((c) => `[${c.id}] "${c.title ?? ''}"`).join(', ') || 'none'})`);
  return f;
}
const DIRS: Record<string, BoardItem['layout']> = { v: 'v', h: 'h', wrap: 'wrap', column: 'v', row: 'h', grid: 'wrap' };

/** New cards on a board, placed as PLACE says: into a block, into a frame (in), right after a card (after), at the end
 *  of the board — the auto layout does the rest — optionally in a new frame of their own; or, rarely, absolutely at a
 *  point (layout.at). On a free board / in a free frame they get spots of their own. One undo step. */
function place(board: string, specs: NewCard[], x: Record<string, unknown>, what: string, layout0 = 'column') {
  const lay = objOf(x.layout);
  const at = pointOf(lay.at ?? x.at);
  const cards = boardCards(P(), board);
  const after = str(x.after ?? x.near).trim();
  if (after && !cards.some((c) => c.id === after)) throw new Error(`after: no card [${after}] on "${boardLabel(board)}"`);
  const inF = str(x.in).trim() ? frameByRef(board, x.in) : undefined;
  const flows = flowsOf(cards, boardLayout(P(), board));
  const container = inF?.id ?? (after ? flows.in.get(after) ?? ROOT : ROOT);
  const into = str(x.block).trim();
  const o = at ?? (inF && flows.layout.get(inF.id) === 'free' ? { x: inF.x + GRID, y: inF.y + GRID * 2 } : origin(board, { near: after || undefined }));
  if (into) return addToBlock(board, into, specs, typeof x.layout === 'string' ? x.layout : layout0, o);
  const framed = str(x.frame).trim();
  const items = makeCards(specs, framed ? { x: o.x + GRID, y: o.y + GRID * 2 } : o, typeof x.layout === 'string' ? x.layout : layout0);
  if (!at && !inF) clearSpot(board, items, framed ? GRID : 0);
  const frame = framed ? frameAround(items, framed) : undefined;
  if (frame) {
    const dir = DIRS[str(lay.direction ?? (typeof x.layout === 'string' ? x.layout : ''))];
    if (dir) frame.layout = dir;
    if (Number(lay.w) >= 80) frame.w = snapTo(Number(lay.w)); else delete frame.w; // (as wide as what is in it)
  }
  editBoard(board, (d) => {
    const b = d.board as BoardItem[];
    b.push(...items, ...(frame ? [frame] : []));
    const top = frame ? [frame.id] : items.filter((c) => !c.abs).map((c) => c.id);
    if (at) { for (const c of b) if (top.includes(c.id)) c.abs = true; return; }
    if (container !== ROOT) setFrame(b, top, container);
    flowPlace(board, b, top, container, { after: after || undefined, fresh: !frame });
  }, { label: label(what) });
  const where = frame ? `; in frame [${frame.id}] "${framed}"` : inF ? ` (in frame [${inF.id}])` : after ? ` (after [${after}])` : '';
  return {
    items,
    content: `Added to "${boardLabel(board)}": ${items.map((c) => `[${c.id}] ${isBlock(c) ? 'block' : c.kind === 'ref' ? 'reference' : clip(one(cardLabel(c)), 40)}`).join('; ')}${where}.`,
    summary: `added ${items.length} card(s) to ${boardLabel(board)}${frame ? ` in “${framed}”` : ''}`,
  };
}

/** edit a card where it lives (a board's own list), as one undo step */
function editOwn(board: string, fn: (own: Draft<BoardItem>[], p: Draft<Project>) => void, what: string) {
  store.edit((p) => {
    const own = board === MAIN ? p.plan?.main?.board : p.plan?.boards.find((b) => b.id === board)?.board;
    if (own) fn(own as Draft<BoardItem>[], p);
  }, { scope: 'plan', label: label(what) });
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
/** new picture cards cut out of the picture `cut` of `src`, right of it (or in a frame), `cols` to a row; one undo step. They say what they were
 *  cut from, and start with the verdict of that (core/shots.ts). Returns their ids in order. */
export function putPictures(board: string, src: BoardItem, paths: string[], boxes: Box[], cols: number, titles: string[], texts: string[], frame: string, what: string, cut: { src: string; w: number; h: number }): string[] {
  const w = paths.length > 6 ? 160 : 210;
  const at = { x: snapTo(src.x + wOf(src) + GRID * 2), y: snapTo(src.y) };
  const items = makeCards(paths.map((p, i) => ({ image: p, title: titles[i] || undefined, text: texts[i] || undefined, w, aspect: boxes[i] ? boxes[i].h / Math.max(1, boxes[i].w) : undefined })), frame ? { x: at.x + GRID, y: at.y + GRID * 2 } : at, 'grid-' + cols);
  const from = src.kind === 'ref' ? refTarget(P(), src.ref) : { board, card: src };
  if (from) items.forEach((c, i) => {
    const job = from.card.source?.job ?? from.card.derived?.job;
    c.derived = { src: cut.src, board: from.board, card: from.card.id, box: fracBox(boxes[i], cut.w, cut.h), ...(job ? { job } : {}) };
    const v = handedDown(from.card, c.derived);
    if (v) { c.verdict = v; c.verdictFrom = 'source'; }
  });
  clearSpot(board, items, frame ? GRID : 0);
  const f = frame ? frameAround(items, frame) : undefined;
  // a grid of cells: a frame of wrapping rows, as wide as the grid
  if (f) { if (cols > 1) { f.layout = 'wrap'; f.w = cols * w + (cols - 1) * GRID + GRID * 2; } else delete f.w; }
  const cards = boardCards(P(), board);
  const home = flowsOf(cards, boardLayout(P(), board)).in.get(src.id) ?? ROOT;
  editBoard(board, (d) => {
    const b = d.board as BoardItem[];
    b.push(...items, ...(f ? [f] : []));
    const top = f ? [f.id] : items.map((c) => c.id);
    if (home !== ROOT) setFrame(b, top, home);
    flowPlace(board, b, top, home, { after: src.id }); // right after the card they come from
  }, { label: label(what) });
  return items.map((c) => c.id);
}

/** a new crop's verdict, taken over from its picture, for the answer */
const judgedAs = (board: string, id: string) => { const v = boardCards(P(), board).find((c) => c.id === id)?.verdict; return v ? ` ${v.toUpperCase()}, as its picture` : ''; };

/** set the description of one of a card's pictures; false: not on the card */
function setAlt(c: Draft<BoardItem>, src: string, alt: string): boolean {
  const w = withAlt(c as BoardItem, src, alt);
  if (!w) return false;
  c.text = w.text; c.image = w.image;
  return true;
}
/** append pictures (with descriptions) to a card */
function addPics(c: Draft<BoardItem>, pics: { src: string; alt: string }[]) {
  const had = picsWithAlt(c as BoardItem);
  const w = withImages(c as BoardItem, [...cardImages(c as BoardItem), ...pics.map((x) => x.src).filter((s) => !had.some((h) => h.src === s))]);
  c.text = w.text; c.image = w.image;
  for (const x of pics) if (x.alt) setAlt(c, x.src, x.alt);
}

const PIC_EXT = /\.(png|jpe?g|webp|gif|avif|mp4|m4v|mov|webm|mkv)$/i;
/** a picture given to plan_add_images, stored with the project: its project path */
async function importPicture(x: { src?: unknown; url?: unknown; file?: unknown; data?: unknown; name?: unknown }): Promise<string> {
  const name = str(x.name).trim() || undefined;
  if (str(x.src).trim()) {
    const src = str(x.src).trim().replace(/^\/+/, '');
    if (/(^|\/)\.\.(\/|$)/.test(src) || !PIC_EXT.test(src)) throw new Error(`${src}: not a picture or clip path of the project`);
    const r = await fetch(src.split('/').map(encodeURIComponent).join('/'), { method: 'HEAD' });
    if (!r.ok) throw new Error(`${src}: no such file in the project`);
    return src;
  }
  if (str(x.data).trim()) {
    const raw = str(x.data).trim();
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(raw);
    const b64 = (m ? m[3] : raw).replace(/\s+/g, '');
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return uploadCardFile(new Blob([bytes], { type: m?.[1] ?? '' }), name ?? 'image');
  }
  if (str(x.url).trim() || str(x.file).trim()) {
    const r = await fetch('api/plan/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: str(x.url).trim() || undefined, file: str(x.file).trim() || undefined, name }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    return j.path as string;
  }
  throw new Error('a picture needs src, url, file or data');
}
const aspectOf = async (src: string) => (isVideoSrc(src) ? 9 / 16 : await loadImage(src).then((i) => i.naturalHeight / Math.max(1, i.naturalWidth)).catch(() => undefined));

// ---- sections ----------------------------------------------------------------------------------------------------

function editSecs(fn: (b: BoardItem[]) => void, what: string) {
  store.edit((p) => {
    p.plan ??= { boards: [] };
    const tl = (p.plan.timeline ??= { board: [] });
    fn(tl.board as BoardItem[]);
    tileSections(tl.board as BoardItem[], songEnd(p));
  }, { scope: 'plan', label: label(what) });
}
const secList = () => sectionsOf(P()).map((s) => `[${s.card.id}] ${s2(s.start)}–${s2(s.end)} "${secName(s)}"`).join('\n');

// ---- the song: lyrics, analysis, keys ---------------------------------------------------------------------------

/** the plan section at a time */
const secAt = (t: number) => sectionsOf(P()).find((s) => t >= s.start - 0.01 && t < s.end);

function lyricsText(o: { sheet?: unknown; timed?: unknown }): string {
  const p = P();
  const out: string[] = [];
  const s = p.sheet;
  if (o.sheet !== false) {
    if (!s?.blocks.length) out.push('Lyric sheet: empty.');
    else {
      const c = new SheetClock(s);
      const bars = (b: number) => Math.floor(b / s.beatsPerBar) + 1;
      out.push(`Lyric sheet${p.mainSheet ? ` (main version "${p.mainSheet.name}")` : s.version ? ` ("${s.version.name}")` : ''}: ${s.bpm} bpm ${s.beatsPerBar}/4${s.tempo.length ? ` with ${s.tempo.length} tempo change(s)` : ''}; times ${s.songTempo ? 'follow the song\'s tempo' : 'are planned from the sheet\'s tempo (they may not match the recording)'}.`);
      if (s.style.trim()) out.push(`Style: ${s.style.trim()}`);
      for (const b of sheetBlocks(s)) {
        out.push(`\n[${b.kind}] ${b.name} · ${fmtT(c.sec(b.at))}–${fmtT(c.sec(b.at + b.len))} (bars ${bars(b.at)}–${bars(b.at + b.len - 1)})${b.link ? ' · repeats a linked block' : ''}`);
        for (const l of b.lines) if (l.text.trim()) out.push(`  ${l.text}`);
      }
    }
  }
  if (o.timed !== false) {
    const lines = (p.lyrics?.lines ?? []).filter((l) => l.words.length);
    if (!lines.length) out.push('\nTimed lyrics: none yet (the words are not synced to the song).');
    else {
      out.push(`\nTimed lyrics (${lines.length} lines; [start–end] {plan section} (sheet section) text):`);
      for (const l of lines) {
        const a = l.words[0].t, e = l.words[l.words.length - 1].e;
        const sec = secAt(a);
        out.push(`[${s2(a)}–${s2(e)}]${sec ? ` {${secName(sec)}}` : ''}${l.section ? ` (${l.section})` : ''} ${l.words.map((w) => w.w).join(' ')}`);
      }
    }
  }
  return out.join('\n');
}

let chroma: Promise<Chroma | null> | null = null;
let chromaFor = '';
/** the audio the editor plays as the song: the DAW mix when it feeds the video, else the song file */
const songFile = () => (feedsVideo(P()) && mixState().hash ? `${DAW_DIR}/mix.wav` : P().audio || store.state.audio?.meta.audio || '');
/** the song's chroma (made by the server the first time: analyze/chroma.py), kept while the song stays the same */
function songChroma(): Promise<Chroma | null> {
  const src = songFile();
  if (!src) return Promise.reject(new Error('no song'));
  const key = `${src}|${mixState().hash ?? ''}|${store.state.audio?.meta.duration ?? 0}`;
  if (!chroma || chromaFor !== key) {
    chromaFor = key;
    chroma = fetch(`api/analysis/chroma?${new URLSearchParams({ src })}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      return chromaFrom(j);
    }).catch((e) => { chroma = null; throw e; });
  }
  return chroma;
}

async function analysisText(o: { bars?: unknown; beats?: unknown; key?: unknown }): Promise<string> {
  const p = P();
  const a = store.state.audio;
  const g = grid();
  const out: string[] = [];
  out.push(`Song: ${songFile() || '(none)'} · ${fmt(g.end)} (${s2(g.end)} s) · ${g.bars.length} bars · ${g.beats.length} beats.`);
  out.push(`Tempo map: ${p.tempo.length ? p.tempo.map((s) => `${s2(s.start)}–${s2(s.end)} ${Math.round(s.bpm * 10) / 10} bpm ${s.beatsPerBar}/4${s.label ? ` "${s.label}"` : ''}`).join('; ') : 'none'}${a ? ` · detected ${Math.round(a.meta.tempo * 10) / 10} bpm` : ''}.`);
  if (!a) out.push('No audio analysis yet (no song, or it is still being analysed).');
  let ch: Chroma | null = null, keyErr = '';
  if (o.key !== false && a) ch = await songChroma().catch((e) => { keyErr = String(e?.message ?? e); return null; });
  const keyText = (t0: number, t1: number) => {
    if (!ch) return '';
    const k = keyOf(ch, t0, t1);
    return k ? ` · key ${k.name} (${k.confidence < 0.55 ? 'a guess' : k.confidence < 0.75 ? 'likely' : 'clear'}, ${k.confidence.toFixed(2)}${k.alt ? `; or ${k.alt}` : ''})` : '';
  };
  const feats = (t0: number, t1: number) => {
    if (!a || t1 <= t0) return '';
    const m = (n: (typeof SCALARS)[number]) => (a.integral(n, t1) - a.integral(n, t0)) / (t1 - t0);
    return ` · loud ${m('rms').toFixed(2)} bass ${m('bass').toFixed(2)} mid ${m('mid').toFixed(2)} high ${m('high').toFixed(2)} onsets ${m('onset').toFixed(2)} bright ${m('centroid').toFixed(2)}`;
  };
  if (a) {
    out.push(`Whole song${feats(0, g.end)}${keyText(0, g.end)}.`);
    if (keyErr) out.push(`(keys unavailable: ${keyErr})`);
    out.push('Levels are 0–1 averages over the span: loud = RMS, bass / mid / high = band energy, onsets = attack density, bright = spectral centroid.');
    if (a.meta.sections.length) {
      out.push(`\nAnalysis sections (where the music changes; energy 0–1):`);
      for (const s of a.meta.sections) out.push(`${s2(s.start)}–${s2(s.end)} · energy ${s.energy.toFixed(2)} · ${Math.round(s.bpm)} bpm${feats(s.start, s.end)}${keyText(s.start, s.end)}`);
    }
  }
  const secs = sectionsOf(p);
  const lines = (p.lyrics?.lines ?? []).filter((l) => l.words.length);
  if (secs.length) {
    out.push(`\nPlan timeline sections:`);
    for (const s of secs) {
      const sung = lines.filter((l) => l.words[0].t >= s.start - 0.01 && l.words[0].t < s.end);
      out.push(`[${s.card.id}] "${secName(s)}" ${s2(s.start)}–${s2(s.end)}${feats(s.start, s.end)}${keyText(s.start, s.end)}${sung.length ? ` · ${sung.length} lyric line(s), from "${clip(sung[0].words.map((w) => w.w).join(' '), 60)}"` : ' · no lyrics'}`);
    }
  }
  if (o.bars !== false && g.bars.length) out.push(`\nBar starts (bar: seconds): ${g.bars.map((t, i) => `${i + 1}:${s2(t)}`).join(' ')}`);
  if (o.beats === true && g.beats.length) out.push(`\nBeats (seconds): ${g.beats.map(s2).join(' ')}`);
  return out.join('\n');
}

// ---- the tools ---------------------------------------------------------------------------------------------------

const RUN: Record<string, (x: any, ctx?: ToolCtx) => AgentResult | Promise<AgentResult>> = {
  plan_get_overview: () => ({ content: planContext({ bars: false, lyrics: false }), summary: 'read the plan' }),

  plan_get_outline: (x) => {
    const id = boardOf(x.board), cards = boardCards(P(), id), root = boardLayout(P(), id);
    const news = newsOn(id);
    const tree = outlineOf(cards, root, { media: store.state.media, fresh: (c) => !!news[c], nameOf: (c) => (isBlock(c) ? blockName(P(), c) : undefined) });
    const f = str(x.frame).trim() ? frameByRef(id, x.frame) : undefined;
    const find = (l: typeof tree): typeof tree => l.flatMap((n) => (n.card.id === f!.id ? [n] : find(n.kids)));
    const shown = f ? find(tree) : tree;
    return {
      content: cards.length ? `${f ? `Frame [${f.id}] of board` : 'Board'} "${boardLabel(id)}" [${id}] (${LAYOUT_NAME[root]}): ${outlineHead(shown)}.
${outlineText(shown, !!x.cards).join('\n')}${x.cards ? '' : '\n(cards are listed only where something is open; cards: true lists all)'}` : `Board "${boardLabel(id)}" [${id}] is empty.`,
      summary: `read the outline of ${boardLabel(id)}`,
    };
  },

  plan_arrange: (x) => {
    const id = boardOf(x.board);
    const into = str(x.into).trim() ? frameByRef(id, x.into).id : undefined;
    const items = list<ArrangeItem>(x.items);
    arrangeBoard(JSON.parse(JSON.stringify(boardCards(P(), id))), items, into); // (says what is wrong with it before anything is touched)
    let out: Arranged | undefined;
    editBoard(id, (d) => { out = arrangeBoard(d.board as BoardItem[], items, into); }, { label: label(into ? 'Arrange a frame' : 'Arrange the board') });
    const cards = boardCards(P(), id), tree = outlineOf(cards, boardLayout(P(), id), { media: store.state.media, nameOf: (c) => (isBlock(c) ? blockName(P(), c) : undefined) });
    const find = (l: typeof tree): typeof tree => l.flatMap((n) => (n.card.id === into ? [n] : find(n.kids)));
    return {
      content: `Arranged: ${out!.placed} in place${out!.made.length ? `, new frames ${out!.made.map((f) => `[${f}] "${cards.find((c) => c.id === f)?.title ?? ''}"`).join(', ')}` : ''}${out!.gone.length ? `, ${out!.gone.length} frame(s) left empty by it are gone` : ''}.\n${outlineText(into ? find(tree) : tree, false).join('\n')}`,
      summary: `arranged ${boardLabel(id)}`,
    };
  },

  plan_get_board: async (x) => {
    const id = boardOf(x.board);
    const whole = boardCards(P(), id);
    const only = str(x.frame).trim() ? frameByRef(id, x.frame) : undefined;
    const cards = only ? whole.filter((c) => new Set(withMembers([only.id], whole)).has(c.id)) : whole;
    if (!cards.length) return { content: `Board "${boardLabel(id)}" [${id}] is empty. It lays out what is put on it as ${LAYOUT_NAME[boardLayout(P(), id)]}.`, summary: `read ${boardLabel(id)}` };
    const root = boardLayout(P(), id);
    const flows = flowsOf(whole, root);
    const byId = new Map(cards.map((c) => [c.id, c]));
    const done = new Set<string>();
    const lines: string[] = [];
    // what each container holds: what its layout places, in order, then what is placed by hand
    const walk = (k: string, depth: number) => {
      const order = flowKids(whole, flows, k);
      const mine = k === ROOT ? cards.filter((c) => (flows.in.get(c.id) ?? ROOT) === ROOT) : (byId.get(k)?.members ?? []).map((m) => byId.get(m)).filter((c): c is BoardItem => !!c && flows.in.get(c.id) === k);
      for (const c of [...order.map((m) => byId.get(m)!), ...mine.filter((c) => !order.includes(c.id))]) {
        if (done.has(c.id)) continue;
        done.add(c.id);
        lines.push(`${'  '.repeat(depth)}${cardLine(c, new Map(), false, flows)}`);
        if (isBox(c)) walk(c.id, depth + 1);
      }
    };
    if (only) { done.add(only.id); lines.push(cardLine(only, new Map(), false, flows)); walk(only.id, 1); } else walk(ROOT, 0);
    const ids = new Set(cards.map((c) => c.id)), bad = warned((await readIssues()).get(id)).filter((i) => ids.has(i.card.id));
    const held = holderMap(cards);
    for (const c of cards) if (!done.has(c.id)) lines.push(cardLine(c, held, false, flows));
    return {
      content: `${only ? `Frame [${only.id}] of board` : 'Board'} "${boardLabel(id)}" [${id}], ${cards.length} item(s)${mediaDirText(id)}. It lays out what is on it as ${LAYOUT_NAME[root]}; each frame lays out what it holds (shown indented under it). Positions and sizes are automatic: the order is what counts (plan_put_in_frame changes it).\nValidation: ${bad.length ? `${bad.length} card(s) with bad references: ${bad.slice(0, 20).map((i) => `[${i.card.id}]`).join(', ')}${bad.length > 20 ? ` (+${bad.length - 20})` : ''} — plan_validate_board says what is wrong` : 'no issues'}.\n${lines.join('\n')}`,
      summary: `read ${boardLabel(id)}`,
    };
  },

  plan_validate_board: async (x) => {
    const id = boardOf(x.board);
    const all = (await readIssues()).get(id) ?? [];
    const open = warned(all), gone = dismissed(all);
    const text = (list: typeof all, of: 'open' | 'dismissed') => list.map((i) => `[${i.card.id}] "${clip(one(i.name), 50)}"\n${i[of].map((r) => `  ${r.ref}: ${r.why}`).join('\n')}`).join('\n');
    return {
      content: [
        `Board "${boardLabel(id)}" [${id}]: ${open.length ? `${open.length} card(s) with bad references.\n${text(open, 'open')}` : 'no issues.'}`,
        gone.length ? `Dismissed by the person (${gone.length} card(s)):\n${text(gone, 'dismissed')}` : '',
      ].filter(Boolean).join('\n'),
      summary: open.length ? `checked ${boardLabel(id)}: ${open.length} card(s) with bad references` : `checked ${boardLabel(id)}: no issues`,
    };
  },

  plan_find_cards: (x) => {
    const words = one(str(x.query)).toLowerCase().split(' ').filter(Boolean);
    // a verdict asked for as the tag it once was still means the verdict
    const asked = str(x.verdict).trim().toLowerCase();
    if (asked && !['approved', 'rejected', 'open'].includes(asked)) throw new Error('verdict is "approved", "rejected" or "open" (not judged yet)');
    const all = cleanTags(x.tags);
    const verdict = asked || all.find((t) => t === 'approved' || t === 'rejected');
    const tags = asked ? all : all.filter((t) => t !== verdict);
    const only = str(x.board).trim() ? boardOf(x.board) : '';
    const max = Math.max(1, Math.min(300, Number(x.limit) || 60));
    const hay = (c: BoardItem) => [c.title, plainText(c.text), ...picsWithAlt(c).map((q) => q.alt), ...Object.entries(c.meta ?? {}).flat(), ...cardTags(c).map((t) => `#${t}`)].join(' ').toLowerCase();
    const hits = everyCard().filter(({ board, c }) => (!only || board === only) && !isBox(c) && c.kind !== 'ref'
      && words.every((w) => hay(c).includes(w)) && tags.every((t) => cardTags(c).includes(t)) && (!verdict || verdictState(c) === verdict) && (!x.pictures || cardImages(c).length > 0));
    const frames = new Map<string, Map<string, string>>();
    const fr = (b: string) => frames.get(b) ?? frames.set(b, holderMap(boardCards(P(), b))).get(b)!;
    return {
      content: hits.length ? `${hits.length} card(s)${hits.length > max ? `, the first ${max}` : ''}:\n${hits.slice(0, max).map(({ board, c }) => `on "${boardLabel(board)}" [${board}] ${cardLine(c, fr(board))}`).join('\n')}` : 'No cards match.',
      summary: `found ${hits.length} card(s)`,
    };
  },

  plan_get_changes: async (x) => {
    const asked = Date.now();
    const since = sinceOf(x.since, asked);
    const by = str(x.by).trim();
    if (by && !['person', 'agent', 'app'].includes(by)) throw new Error('by is "person", "agent" (any AI) or "app" (results that arrived)');
    const only = str(x.board).trim() ? boardOf(x.board) : '';
    const max = Math.max(1, Math.min(200, Number(x.limit) || 40));
    const { changes, start, saved } = await readChanges(since);
    const list = summarise(changes.filter((e) => (!only || e.board === only) && (!by || e.by === by)))
      .filter((s) => !x.reviews || ['verdict', 'shots', 'status'].some((k) => k in s.was || k in s.now));
    const shown = list.slice(0, max);
    const pics: string[] = [];
    const lines = shown.map((s) => {
      const c = boardCards(P(), s.board)?.find((q) => q.id === s.card);
      if (c && x.pictures) pics.push(...picsOf(c).slice(0, 1));
      return changeText(s, c);
    });
    const when = since === undefined ? 'the newest changes in the log' : `since ${new Date(since).toISOString()}`;
    const notes = [
      !saved ? 'NOTE: the server runs an older version without the change log, so only what changed since the editor page was loaded is known. Ask the person to restart phantasma.' : '',
      since !== undefined && (start === undefined || start > since) ? `NOTE: ${start === undefined ? 'nothing was logged yet' : `the log begins at ${new Date(start).toISOString()}`}: what changed before that is not known.` : '',
    ].filter(Boolean);
    return {
      content: [`${list.length} card(s) changed (${when}${only ? `, on "${boardLabel(only)}"` : ''}${by ? `, by: ${by}` : ''}${x.reviews ? ', judged or marked' : ''})${list.length > max ? `, the last ${max}` : ''}. To get what changes after this, pass since: "${new Date(asked).toISOString()}".`, ...notes, ...lines].join('\n'),
      images: pics.slice(0, 12),
      summary: `read ${list.length} changed card(s)`,
    };
  },

  plan_get_cards: (x) => {
    const ids = list<string>(x.ids).map(str);
    if (!ids.length) throw new Error('no ids given');
    const out = ids.map((id) => { try { const { board, c } = locate(id, x.board); return cardFull(board, c); } catch (e: any) { return `[${id}]: ${e.message}`; } });
    return { content: out.join('\n\n'), summary: `read ${ids.length} card(s)` };
  },

  plan_get_lyrics: (x) => ({ content: lyricsText(x), summary: 'read the lyrics' }),

  plan_get_audio_analysis: async (x) => ({ content: await analysisText(x), summary: 'read the song analysis' }),

  plan_list_images: async (x) => {
    const j = await (await fetch('api/plan/images')).json();
    const files: { path: string; size: number; mtime: number }[] = j.files ?? [];
    const use = new Map<string, string[]>();
    for (const { board, c } of everyCard()) for (const f of cardFiles(c)) use.set(f, [...(use.get(f) ?? []), `[${c.id}] on "${boardLabel(board)}"`]);
    const rows = files.filter((f) => !x.unused || !use.has(f.path));
    const max = Math.max(1, Math.min(500, Number(x.limit) || 100));
    const mb = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`);
    return {
      content: rows.length ? `${rows.length} file(s) in ideas/${rows.length > max ? `, the newest ${max}` : ''} (newest first):\n${rows.slice(0, max).map((f) => `${f.path} · ${mb(f.size)} · ${use.get(f.path)?.slice(0, 4).join(', ') ?? 'on no card'}`).join('\n')}` : 'No pictures stored with the project yet.',
      summary: `listed ${rows.length} file(s)`,
    };
  },

  plan_set_sections: (x) => {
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

  plan_split_sections: (x) => {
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

  plan_update_sections: (x) => {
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

  plan_merge_sections: (x) => {
    const ids = list<string>(x.sections).map((v) => secByRef(v).card.id);
    editSecs((b) => { for (let i = b.length - 1; i >= 0; i--) if (ids.includes(b[i].id)) b.splice(i, 1); }, `Merge ${ids.length} section(s)`);
    return { content: secList() || 'No sections left: the song is one unsplit block again.', summary: `merged ${ids.length} section(s)` };
  },

  plan_edit_cues: (x) => {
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

  plan_select_sections: (x) => {
    const ids = list<string>(x.sections).map((v) => secByRef(v).card.id);
    pl.set({ timeline: true, secSel: ids });
    return { content: `Selected ${ids.length} section(s).`, summary: `selected ${ids.length} section(s)` };
  },

  plan_set_block_main: async (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const want = str(x.block).trim();
    const blk = cards.find((c) => c.id === want && isBlock(c)) ?? (() => { const s = secByRef(want); return cards.find((c) => isBlock(c) && c.ref!.id === s.card.id); })();
    if (!blk) throw new Error(`"${boardLabel(id)}" has no block for “${want}” — put the section on the board first (plan_add_cards with {section})`);
    const c = blockCards(cards, blk.id).find((q) => q.id === str(x.card));
    if (!c) throw new Error(`card [${str(x.card)}] is not in the block [${blk.id}]`);
    const assets = assetsOf(P(), id, c, store.state.media);
    if (!assets.length) throw new Error(`card [${c.id}] has no picture or clip`);
    const a = x.image ? assets.find((q) => q.src === str(x.image)) : assets[0];
    if (!a) throw new Error(`card [${c.id}] has no ${str(x.image)} — it has: ${assets.map((q) => q.src).join(', ')}`);
    if (x.off) { unmark(id, blk.id, a); return { content: `Took ${a.src} off the timeline.`, summary: 'took a block\'s main off the timeline' }; }
    if (!(await makeMain(id, blk.id, a, true))) throw new Error(`could not put ${a.src} on the timeline`);
    return { content: `${a.src} is now the main ${a.video ? 'clip' : 'picture'} of the block [${blk.id}]: it is on the Edit timeline over its section.`, summary: 'set a block\'s main' };
  },

  plan_add_to_footage: async (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const want = list<string>(x.ids);
    const picked = want.map((w) => { const c = cards.find((q) => q.id === w); if (!c) throw new Error(`no card [${w}] on "${boardLabel(id)}"`); return c; });
    const made = picked.filter((c) => generatedFiles(c).length);
    // pictures the person put on the board (not generated): the file itself moves into the footage
    const loose = picked.filter((c) => !generatedFiles(c).length).flatMap((c) => cardImages(c).filter(isLooseFile).filter((f) => !x.image || f === str(x.image)));
    if (!made.length && !loose.length) throw new Error('none of those cards has a picture or clip to add (footage the person put in the media folders is footage already)');
    if (x.use_unapproved !== true) { const bad = unapprovedAmong(picked.map((c) => ({ board: id, id: c.id }))); if (bad.length) throw confirmUnapproved(bad); }
    const only = x.image ? [str(x.image)] : undefined;
    if (only && picked.length !== 1) throw new Error('image names one picture: give one card with it');
    if (only && made.length && !generatedFiles(made[0]).includes(only[0])) throw new Error(`card [${made[0].id}] has no ${only[0]} — it has: ${generatedFiles(made[0]).join(', ')}`);
    if (only && !made.length && !loose.length) throw new Error(`card [${picked[0].id}] has no picture ${only[0]} that is not footage already`);
    const lines: string[] = [];
    const nm = mediaName(x.name);
    const files = made.reduce((n, c) => n + (only ? 1 : generatedFiles(c).length), 0) + loose.length;
    let k = 0;
    /** the folder and name asked for; several cards share the name, numbered */
    const to = (n: number) => { const i = (k += n); return { dir: str(x.folder).trim() || undefined, name: nm ? (files > n ? `${nm}-${i - n + 1}` : nm) : undefined }; };
    for (const c of made) for (const [src, media] of await addToFootage({ board: id, id: c.id }, only, to(only ? 1 : generatedFiles(c).length))) lines.push(`[${c.id}] ${src} → footage ${media}${fileOf(media)}`);
    if (loose.length) for (const [src, media] of await moveToFootage(loose, id, to(loose.length))) lines.push(`${src} moved → footage ${media}${fileOf(media)}`);
    return { content: `In the footage now:\n${lines.join('\n')}`, summary: `added ${lines.length} file(s) to the footage` };
  },

  plan_create_board: (x) => {
    const id = createBoard(str(x.name), [], (['h', 'v', 'wrap', 'free'].includes(str(x.layout)) ? str(x.layout) : 'v') as BoardLayout);
    if (str(x.media_folder).trim()) setMediaDir(id, str(x.media_folder));
    if (x.open) pl.open(id);
    return { content: `Board [${id}] "${boardLabel(id)}" created${x.open ? ' and opened' : ''}${mediaDirText(id)}.`, summary: `new board ${boardLabel(id)}` };
  },

  plan_set_media_folder: (x) => {
    const id = boardOf(x.board);
    const was = boardMediaDir(P(), id);
    setMediaDir(id, str(x.folder));
    const now = boardMediaDir(P(), id);
    if (str(x.folder).trim() && now === was && !now?.endsWith(str(x.folder).trim().replace(/\/+$/, ''))) throw new Error(`not a folder name: ${str(x.folder)}`);
    return { content: now ? `What goes to the footage from "${boardLabel(id)}" and its pages goes to "${now}" from now on (footage already there stays where it is).` : `"${boardLabel(id)}" has no media folder of its own: its footage goes to the usual one.`, summary: now ? `media folder of ${boardLabel(id)}: ${now}` : `no media folder for ${boardLabel(id)}` };
  },

  plan_rename_board: (x) => { const id = boardOf(x.board); const was = boardLabel(id); renameBoard(id, str(x.name)); return { content: `Renamed [${id}] to "${boardLabel(id)}".`, summary: `renamed ${was} → ${boardLabel(id)}` }; },

  plan_delete_board: (x) => {
    const id = boardOf(x.board);
    if (id === MAIN) throw new Error('the main board cannot be deleted');
    const name = boardLabel(id);
    deleteBoard(id);
    return { content: `Deleted board "${name}".`, summary: `deleted board ${name}` };
  },

  plan_open_board: (x) => {
    const id = boardOf(x.board);
    pl.open(id);
    const ids = list<string>(x.cards).filter((c) => boardCards(P(), id).some((q) => q.id === c));
    if (ids.length) pl.set({ sel: ids, focus: { id: ids[0], n: Date.now() } });
    return { content: `Opened "${boardLabel(id)}".`, summary: `opened ${boardLabel(id)}` };
  },

  plan_make_pages: (x) => {
    const id = boardOf(x.board);
    const ids = list<string>(x.ids).map(str);
    const cards = boardCards(P(), id);
    for (const c of ids) if (!cards.some((q) => q.id === c)) throw new Error(`no card [${c}] on "${boardLabel(id)}"`);
    if (x.remove) {
      const had = ids.filter((c) => cards.find((q) => q.id === c)?.page);
      for (const c of had) unmakePage(id, c);
      return { content: `Removed ${had.length} page(s); their cards are on "${boardLabel(id)}" now.`, summary: `removed ${had.length} page(s)` };
    }
    const title = str(x.title).trim();
    if (title && ids.length > 1) {
      const pg = pageFromSelection(id, ids, title);
      if (!pg) throw new Error('could not make the page');
      return { content: `Page [${pg}] "${title}" made from ${ids.length} card(s); its heading card took their place on "${boardLabel(id)}".`, summary: `made a page of ${ids.length} card(s)` };
    }
    const made = makePages(id, ids);
    return { content: made.length ? `New page(s): ${made.map((m) => `[${m}] "${boardLabel(m)}"`).join(', ')}.` : 'No pages made (frames, groups, references and cards that are pages already can\'t be).', summary: `made ${made.length} page(s)` };
  },

  plan_add_cards: (x) => {
    const id = boardOf(x.board);
    const specs = list<NewCard>(x.cards);
    if (!specs.length) throw new Error('no cards given');
    const r = place(id, specs, x, `Add ${specs.length} card(s)`);
    return { content: r.content, summary: r.summary };
  },

  plan_update_cards: (x) => {
    const id = boardOf(x.board);
    const items = list<{ id: string; title?: string; text?: string; append_text?: string; why?: string; drop_pictures?: boolean; pictures?: string[]; tags?: string[]; meta?: Record<string, unknown>; status?: string; w?: number; x?: number; y?: number; layout?: { w?: unknown; x?: unknown; y?: unknown; absolute?: unknown } }>(x.items);
    const cards = boardCards(P(), id);
    for (const it of items) {
      const c = cards.find((q) => q.id === it.id);
      if (!c) throw new Error(`no card [${it.id}] on "${boardLabel(id)}"`);
      if (it.status !== undefined && !['todo', 'done', 'none'].includes(it.status)) throw new Error('status is "todo", "done" or "none"');
      if (it.status !== undefined && c.kind === 'ref') throw new Error(`[${c.id}] is a reference: set the status on the card it stands for (${c.ref ? `[${c.ref.id}] on [${c.ref.board}]` : 'which is gone'})`);
      if (it.pictures) { const has = cardImages(c); const bad = list<string>(it.pictures).filter((s) => !has.includes(s)); if (bad.length) throw new Error(`card [${c.id}] has no ${bad.join(', ')} — it has: ${has.join(', ') || 'no pictures'} (plan_add_images puts new ones on)`); }
    }
    const words = (c: Draft<BoardItem>, it: (typeof items)[number]) => {
      if (it.title !== undefined) c.title = str(it.title).trim() || undefined;
      if (it.text !== undefined) {
        // new words keep the card's pictures (unless asked to drop them, or the new text has them already)
        const next = str(it.text);
        const kept = it.drop_pictures ? [] : (c.text?.match(picLinks()) ?? []).filter((tok) => !next.includes(tok.slice(tok.indexOf('](') + 2, -1)));
        c.text = [...kept, next].filter((t) => t.trim()).join('\n');
      }
      if (it.append_text) c.text = [c.text?.trimEnd(), str(it.append_text)].filter(Boolean).join('\n');
    };
    for (const it of items) {
      const c = cards.find((q) => q.id === it.id), why = str(it.why ?? x.why);
      if (why) sayWhy(c?.ref?.board ?? id, c?.ref?.id ?? it.id, why);
    }
    editOwn(id, (own, p) => {
      for (const it of items) {
        const c = own.find((q) => q.id === it.id);
        if (!c) continue;
        if ((c.kind === 'ref' || isBlock(c as BoardItem)) && c.ref) {
          const src = c.ref.board === TIMELINE ? p.plan?.timeline?.board : c.ref.board === MAIN ? p.plan?.main?.board : p.plan?.boards.find((b) => b.id === c.ref!.board)?.board;
          const t = src?.find((q) => q.id === c.ref!.id);
          if (t) words(t, it);
        } else words(c, it);
        if (it.pictures) { const w = withImages(c as BoardItem, list<string>(it.pictures)); c.text = w.text; c.image = w.image; }
        if (it.tags) c.tags = cleanTags(it.tags);
        if (it.meta) { const m = mergeMeta(c.meta, it.meta); if (m) c.meta = m; else delete c.meta; }
        if (it.status === 'none') delete c.status; else if (it.status) c.status = it.status as Status;
        const lay = objOf(it.layout);
        const w = Number(lay.w ?? it.w);
        if (w >= 120) c.w = snapTo(w);
        // a point of its own: placed absolutely there (board units; in a frame, as drawn), out of the auto layout
        const pt = pointOf({ x: lay.x ?? it.x, y: lay.y ?? it.y });
        if (pt) { const s0 = scrollIn(cards, frameMap(cards).get(c.id)); c.x = pt.x + Math.round(s0.x); c.y = pt.y + Math.round(s0.y); c.abs = true; }
        if (lay.absolute === false) delete c.abs;
      }
    }, `Edit ${items.length} card(s)`);
    return { content: `Updated ${items.length} card(s) on "${boardLabel(id)}".`, summary: `edited ${items.length} card(s)` };
  },

  plan_delete_cards: (x) => {
    const id = boardOf(x.board);
    const ids = new Set(list<string>(x.ids));
    const before = boardCards(P(), id);
    const n = before.filter((c) => ids.has(c.id)).length;
    if (!n) throw new Error(`none of those cards are on "${boardLabel(id)}"`);
    editBoard(id, (d) => {
      takeOff(d as { board: BoardItem[] }, ids, before, new Map());
      for (const c of d.board) if (c.links) { c.links = c.links.filter((l) => !ids.has(l)); if (!c.links.length) delete c.links; }
    }, { label: label(`Delete ${n} card(s)`) });
    return { content: `Removed ${n} card(s) from "${boardLabel(id)}".`, summary: `removed ${n} card(s)` };
  },

  plan_frame_cards: (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const flows = flowsOf(cards, boardLayout(P(), id));
    const pick = cards.filter((c) => list<string>(x.ids).includes(c.id));
    if (!pick.length) throw new Error('none of those cards are on this board');
    const homes = [...new Set(pick.map((c) => flows.in.get(c.id) ?? ROOT))];
    if (homes.length > 1) throw new Error(`they are in different places (${homes.map((h) => (h === ROOT ? 'the board itself' : `[${h}]`)).join(', ')}): frame the ones in one place, or move them together first (plan_put_in_frame)`);
    const home = homes[0];
    if (cards.find((c) => c.id === home)?.kind === 'group') throw new Error(`they are in group [${home}]: frame the group instead`);
    const order = flowKids(cards, flows, home);
    const sorted = [...pick].sort((a, b) => (order.indexOf(a.id) - order.indexOf(b.id)) || a.y - b.y || a.x - b.x);
    const f = frameAround(sorted, str(x.title).trim() || 'Frame');
    const lay = str(x.layout);
    if (['v', 'h', 'wrap', 'free'].includes(lay)) f.layout = lay as BoardItem['layout'];
    if (f.layout !== 'free') delete f.w;
    const first = sorted.find((c) => order.includes(c.id));
    editBoard(id, (d) => {
      const b = d.board as BoardItem[];
      b.push({ ...f, members: [] });
      if (home !== ROOT) setFrame(b, [f.id], home);
      if (first) insertCards(b, [f.id], home, first.id); // where the first of them was
      const ids = sorted.map((c) => c.id);
      setFrame(b, ids, f.id);
      const m = b.find((c) => c.id === f.id);
      if (m) m.members = ids;
    }, { label: label(`Frame ${pick.length} card(s)`) });
    return { content: `Frame [${f.id}] "${f.title}" around ${pick.length} card(s), laid out as ${LAYOUT_NAME[f.layout ?? ''] ?? 'auto (across what it sits in)'}.`, summary: `framed ${pick.length} card(s) as “${f.title}”` };
  },

  plan_put_in_frame: (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const ids = list<string>(x.ids).map(str);
    const pick = cards.filter((c) => ids.includes(c.id));
    if (!pick.length) throw new Error(`none of those cards are on "${boardLabel(id)}"`);
    const want = str(x.frame).trim();
    const flows = flowsOf(cards, boardLayout(P(), id));
    const target = !want ? ROOT : (cards.find((c) => c.kind === 'frame' && c.id === want) ?? cards.find((c) => c.kind === 'frame' && (c.title ?? '').trim().toLowerCase() === want.toLowerCase()) ?? (() => { const s0 = secByRef(want); return cards.find((c) => isBlock(c) && c.ref!.id === s0.card.id); })())?.id;
    if (!target && target !== ROOT) throw new Error(`no frame or block “${want}” on "${boardLabel(id)}"`);
    if (flows.layout.get(target) !== 'free') {
      // the auto layout: in order, before / after a card there, else at the end
      if (pick.some((c) => c.id === target)) throw new Error('a frame can\'t go into itself');
      const kids = flowKids(cards, flows, target).filter((k) => !ids.includes(k));
      const before = str(x.before).trim(), after = str(x.after).trim();
      if (before && !kids.includes(before)) throw new Error(`before: [${before}] is not laid out ${target === ROOT ? 'on the board itself' : `in [${target}]`}`);
      if (after && !kids.includes(after)) throw new Error(`after: [${after}] is not laid out ${target === ROOT ? 'on the board itself' : `in [${target}]`}`);
      const at = before || (after ? kids[kids.indexOf(after) + 1] : undefined);
      const order = ids.filter((i) => pick.some((c) => c.id === i));
      editBoard(id, (d) => {
        const b = d.board as BoardItem[];
        for (const c of b) if (order.includes(c.id)) delete c.abs;
        insertCards(b, order, target, at);
      }, { label: label(`Move ${order.length} card(s)`) });
      const where = target === ROOT ? 'on the board itself' : `in [${target}]`;
      return { content: `Moved ${order.length} card(s) ${where}${before ? `, before [${before}]` : after ? `, after [${after}]` : ', at the end'}.`, summary: `moved ${order.length} card(s)` };
    }
    if (!want) {
      const fm = frameMap(cards);
      const out = pick.filter((c) => fm.has(c.id));
      if (!out.length) return { content: 'None of them is in a frame.', summary: 'nothing to take out' };
      // out of the frame, beside it
      const f = cards.find((q) => q.id === fm.get(out[0].id));
      const x0 = f ? snapTo(f.x + wOf(f) + GRID * 2) : out[0].x;
      let y = f ? f.y : out[0].y;
      editBoard(id, (d) => {
        setFrame(d.board as BoardItem[], out.map((c) => c.id), undefined);
        for (const c of out) { const q = d.board.find((k) => k.id === c.id); if (q) { q.x = x0; q.y = snapTo(y); y += cardH(c) + GRID; } }
      }, { label: label(`Take ${out.length} card(s) out of a frame`) });
      return { content: `Took ${out.length} card(s) out of their frame.`, summary: `took ${out.length} card(s) out of a frame` };
    }
    const f = cards.find((c) => c.id === want && c.kind === 'frame') ?? (() => { const s = secByRef(want); return cards.find((c) => isBlock(c) && c.ref!.id === s.card.id); })();
    if (!f) throw new Error(`no frame or block “${want}” on "${boardLabel(id)}"`);
    if (pick.some((c) => c.id === f.id)) throw new Error('a frame can\'t go into itself');
    const kids = cards.filter((c) => f.members?.includes(c.id) && !ids.includes(c.id));
    let y = snapTo(kids.length ? Math.max(...kids.map((c) => c.y + cardH(c))) + GRID : f.y + GRID * 2);
    editBoard(id, (d) => {
      const b = d.board as BoardItem[];
      // out of a group first: a grouped card's x / y mean nothing
      for (const g of b) if (g.kind === 'group' && g.members) g.members = g.members.filter((m) => !ids.includes(m));
      for (const c of pick) { const q = b.find((k) => k.id === c.id); if (q) { q.x = snapTo(f.x + GRID); q.y = y; y = snapTo(y + cardH(c) + GRID); } }
      setFrame(b, pick.map((c) => c.id), f.id);
      fitBlock(b, f.id, new Map(pick.map((c) => [c.id, cardH(c)])));
      if (!isBlock(f)) { const q = b.find((k) => k.id === f.id); if (q) q.h = Math.max(q.h ?? FRAME_H, snapTo(y - q.y + GRID)); }
      d.board = b.filter((g) => !(g.kind === 'group' && g.members && !g.members.length));
    }, { label: label(`Put ${pick.length} card(s) in a frame`) });
    return { content: `Put ${pick.length} card(s) in [${f.id}] ${isBlock(f) ? 'block' : `"${f.title ?? 'Frame'}"`}.`, summary: `put ${pick.length} card(s) in a frame` };
  },

  plan_group_cards: (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const pick = cards.filter((c) => list<string>(x.ids).includes(c.id) && !isBox(c));
    if (!pick.length) throw new Error(`none of those cards are on "${boardLabel(id)}" (frames and groups can't be grouped)`);
    const layout = (['v', 'h', 'wrap'].includes(str(x.layout)) ? str(x.layout) : 'v') as NonNullable<BoardItem['layout']>;
    const order = [...pick].sort((a, b) => (layout === 'h' ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x)).map((c) => c.id);
    const x0 = Math.min(...pick.map((c) => c.x)), y0 = Math.min(...pick.map((c) => c.y));
    const bw = Math.max(...pick.map((c) => c.x + wOf(c))) - x0;
    const around = enclosingFrame(order, cards);
    const g: BoardItem = { id: uid('g'), kind: 'group', tags: [], x: snapTo(x0 - GRID), y: snapTo(y0 - GRID), layout, members: order, ...(layout === 'wrap' ? { w: Math.max(420, snapTo(bw + GRID * 2)) } : {}) };
    const flows = flowsOf(cards, boardLayout(P(), id));
    const home = flows.in.get(order[0]) ?? ROOT;
    const first = flowKids(cards, flows, home).find((k) => order.includes(k));
    editBoard(id, (d) => {
      const set = new Set(order);
      d.board.push(g);
      if (first) insertCards(d.board as BoardItem[], [g.id], home, first); // where its first card was
      setFrame(d.board as BoardItem[], order, undefined);
      for (const o of d.board) if (o.kind === 'group' && o.members && o.id !== g.id) o.members = o.members.filter((m) => !set.has(m));
      d.board = d.board.filter((o) => !(o.kind === 'group' && o.members && !o.members.length));
      intoFrame(d.board as BoardItem[], [g.id], around);
    }, { label: label(`Group ${order.length} card(s)`) });
    return { content: `Group [${g.id}] (${layout}) of ${order.length} card(s).`, summary: `grouped ${order.length} card(s)` };
  },

  plan_set_layout: (x) => {
    const id = boardOf(x.board);
    const l = str(x.layout).trim();
    if (!['h', 'v', 'wrap', 'free', 'auto'].includes(l)) throw new Error('layout is one of h | v | wrap | free | auto');
    if (!str(x.frame).trim()) {
      if (l === 'auto') throw new Error('auto is for frames; a board is h (a row, the default), v, wrap or free');
      setBoardLayout(id, l as BoardItem['layout'] & string);
      return { content: `Board "${boardLabel(id)}" now lays out what is on it as ${LAYOUT_NAME[l]}.`, summary: `laid out ${boardLabel(id)} as ${LAYOUT_NAME[l]}` };
    }
    const f = frameByRef(id, x.frame);
    const w = Number(x.w);
    editBoard(id, (d) => {
      const c = d.board.find((q) => q.id === f.id);
      if (!c) return;
      if (l === 'auto') delete c.layout; else c.layout = l as BoardItem['layout'];
      if (w >= 80) c.w = snapTo(w); else if (l !== 'free') delete c.w; else c.w ??= FRAME_W;
      if (l === 'free') { // what it held gets places of its own, in a column inside it
        let y = c.y + GRID * 2;
        for (const m of c.members ?? []) { const k = d.board.find((q) => q.id === m); if (k && !k.abs) { k.x = c.x + GRID; k.y = snapTo(y); y += cardH(k as BoardItem) + GRID; } }
        c.h = Math.max(c.h ?? FRAME_H, snapTo(y - c.y + GRID));
      }
    }, { label: label(`Lay out a frame as ${LAYOUT_NAME[l] ?? 'auto'}`) });
    return { content: `Frame [${f.id}] now lays out what it holds as ${LAYOUT_NAME[l] ?? 'auto (across what it sits in)'}${w >= 80 ? `, ${snapTo(w)} wide` : ''}.`, summary: 'changed a frame\'s layout' };
  },

  plan_link_cards: (x) => {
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

  plan_add_references: (x) => {
    const id = boardOf(x.board);
    const view = str(x.view) === 'index' ? 'index' : 'card';
    const specs = list<{ card?: string; board?: string; section?: string }>(x.targets).map((t): NewCard => {
      if (str(t.section).trim()) return { ref: { board: TIMELINE, id: secByRef(t.section).card.id }, refView: view };
      const hit = locate(str(t.card), t.board);
      // a reference to a reference points at the original
      const ref = hit.c.kind === 'ref' && hit.c.ref ? hit.c.ref : { board: hit.board, id: hit.c.id };
      if (isBox(hit.c)) throw new Error(`[${hit.c.id}] is a frame or group: only cards can be referenced`);
      return { ref, refView: view, w: wOf(hit.c) };
    });
    if (!specs.length) throw new Error('no targets given');
    const r = place(id, specs, x, `Add ${specs.length} reference(s)`, view === 'index' ? 'row' : 'column');
    return { content: r.content, summary: `added ${specs.length} reference(s)` };
  },

  plan_move_cards: (x) => {
    const from = boardOf(x.from), to = boardOf(x.to);
    const n = sendCards(list<string>(x.ids), from, to, !!x.copy);
    if (!n) throw new Error('nothing was moved (same board, unknown ids, or a page into itself)');
    return { content: `${x.copy ? 'Copied' : 'Moved'} ${n} card(s) from "${boardLabel(from)}" to "${boardLabel(to)}".`, summary: `${x.copy ? 'copied' : 'moved'} ${n} card(s) to ${boardLabel(to)}` };
  },

  plan_view_images: async (x) => {
    const id = boardOf(x.board);
    const cards = boardCards(P(), id);
    const lines: string[] = [], pics: string[] = [];
    for (const cid of list<string>(x.cards)) {
      const c = cards.find((q) => q.id === cid);
      if (!c) { lines.push(`[${cid}]: not on "${boardLabel(id)}"`); continue; }
      const src = picsOf(c);
      if (!src.length) { lines.push(`[${cid}]: no pictures`); continue; }
      const shown = c.kind === 'ref' ? refTarget(P(), c.ref)?.card ?? c : c;
      const alts = new Map(picsWithAlt(shown).map((q) => [q.src, q.alt]));
      for (const p of x.all ? src : src.slice(0, 1)) {
        if (pics.length >= 12) break;
        const img = await loadImage(p).catch(() => null);
        lines.push(`[${cid}] ${p}${img ? ` · ${img.naturalWidth}×${img.naturalHeight}px` : ' (could not load)'}${alts.get(p) ? ` · described as "${alts.get(p)}"` : ' · no description'}${p === src[0] && shotsText(shown) ? ` · ${shotsText(shown)}` : ''}`);
        if (img) pics.push(p);
      }
    }
    return { content: lines.join('\n'), images: pics, summary: `looked at ${pics.length} picture(s)` };
  },

  plan_add_images: async (x) => {
    const id = boardOf(x.board);
    const specs = list<{ src?: string; url?: string; file?: string; data?: string; name?: string; description?: string; title?: string; text?: string; tags?: string[]; meta?: Record<string, unknown> }>(x.images);
    if (!specs.length) throw new Error('no images given');
    if (specs.length > 64) throw new Error('at most 64 pictures at a time');
    const got: { spec: (typeof specs)[number]; src: string }[] = [];
    const failed: string[] = [];
    for (const s of specs) {
      try { got.push({ spec: s, src: await importPicture(s) }); }
      catch (e: any) { failed.push(`${str(s.src || s.url || s.file || s.name || 'data')}: ${e?.message ?? e}`); }
    }
    if (!got.length) throw new Error(`no picture could be added:\n${failed.join('\n')}`);
    const fail = failed.length ? `\nNot added:\n${failed.join('\n')}` : '';
    const target = str(x.card).trim();
    if (target) {
      const c = boardCards(P(), id).find((q) => q.id === target);
      if (!c || isBox(c) || c.kind === 'ref') throw new Error(`no card [${target}] on "${boardLabel(id)}" to put pictures on`);
      editBoard(id, (d) => { const q = d.board.find((k) => k.id === target); if (q) addPics(q, got.map((g) => ({ src: g.src, alt: altText(g.spec.description) }))); }, { label: label(`Add ${got.length} picture(s) to a card`) });
      return { content: `Put on [${target}]: ${got.map((g) => g.src).join(', ')}.${fail}`, images: got.map((g) => g.src).filter((s) => !isVideoSrc(s)).slice(0, 4), summary: `added ${got.length} picture(s) to a card` };
    }
    const cards: NewCard[] = [];
    for (const g of got) cards.push({ image: g.src, alt: g.spec.description, title: g.spec.title, text: g.spec.text, tags: g.spec.tags, meta: g.spec.meta, w: got.length > 6 ? 160 : 240, aspect: await aspectOf(g.src) });
    const r = place(id, cards, x, `Add ${got.length} picture(s)`, 'grid');
    return { content: `${r.content}\n${r.items.map((c, i) => `[${c.id}] ${got[i]?.src ?? ''}`).join('\n')}${fail}`, summary: `added ${got.length} picture card(s)` };
  },

  plan_describe_images: (x) => {
    const id = boardOf(x.board);
    const items = list<{ card: string; image?: string; description: string }>(x.items);
    const cards = boardCards(P(), id);
    const plan = items.map((it) => {
      const c0 = cards.find((q) => q.id === str(it.card));
      if (!c0) throw new Error(`no card [${str(it.card)}] on "${boardLabel(id)}"`);
      // a reference: the description goes to its source card's picture
      const t = c0.kind === 'ref' ? refTarget(P(), c0.ref) : { board: id, card: c0 };
      if (!t || t.board === TIMELINE) throw new Error(`[${c0.id}] has no pictures`);
      const pics = cardImages(t.card);
      const src = it.image ? str(it.image) : pics[0];
      if (!src || !pics.includes(src)) throw new Error(`card [${t.card.id}] has ${src ? `no picture ${src}` : 'no pictures'}${pics.length ? ` — it has: ${pics.join(', ')}` : ''}`);
      return { board: t.board, card: t.card.id, src, alt: altText(it.description) };
    });
    store.edit((p) => {
      for (const it of plan) {
        const own = it.board === MAIN ? p.plan?.main?.board : p.plan?.boards.find((b) => b.id === it.board)?.board;
        const c = own?.find((q) => q.id === it.card);
        if (c) setAlt(c, it.src, it.alt);
      }
    }, { scope: 'plan', label: label(`Describe ${plan.length} picture(s)`) });
    return { content: `Described ${plan.length} picture(s).`, summary: `described ${plan.length} picture(s)` };
  },

  plan_split_image: async (x) => {
    const { id, c, src, img } = await pictureOf(x);
    const g = findGrid(img, { rows: Number(x.rows) || undefined, cols: Number(x.cols) || undefined, trim: x.trim !== false });
    if (g.boxes.length < 2) throw new Error('only one cell found — give rows and cols');
    if (g.boxes.length > 64) throw new Error(`${g.boxes.length} cells is too many — give rows and cols`);
    const paths = await Promise.all(g.boxes.map((b, i) => saveCrop(img, src, b, cropName(src, `r${Math.floor(i / g.cols) + 1}c${(i % g.cols) + 1}`))));
    const made = putPictures(id, c, paths, g.boxes, g.cols, list<string>(x.titles), list<string>(x.texts), str(x.frame).trim(), `Split a picture into ${paths.length} cards`, { src, w: img.naturalWidth, h: img.naturalHeight });
    return {
      content: `Cut ${src} (${img.naturalWidth}×${img.naturalHeight}) into a ${g.rows}×${g.cols} grid (${g.how === 'gutters' ? 'found from its gutters' : 'cut evenly'}). New cards, row by row:\n${made.map((m, i) => `[${m}] ${paths[i]} (${g.boxes[i].w}×${g.boxes[i].h})${judgedAs(id, m)}`).join('\n')}`,
      images: paths.slice(0, 16),
      summary: `split a picture into ${g.rows}×${g.cols} cards`,
    };
  },

  plan_crop_image: async (x) => {
    const { id, c, src, img } = await pictureOf(x);
    const regs = list<Box & { title?: string; text?: string }>(x.regions);
    if (!regs.length) throw new Error('no regions given');
    const boxes = x.units === 'px'
      ? regs.map((r) => ({ x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), w: Math.max(1, Math.min(img.naturalWidth - r.x, Math.round(r.w))), h: Math.max(1, Math.min(img.naturalHeight - r.y, Math.round(r.h))) }))
      : fromFractions(img, regs);
    const paths = await Promise.all(boxes.map((b, i) => saveCrop(img, src, b, cropName(src, `crop${i + 1}`))));
    const made = putPictures(id, c, paths, boxes, Math.min(4, paths.length), regs.map((r) => str(r.title)), regs.map((r) => str(r.text)), str(x.frame).trim(), `Crop ${paths.length} picture(s)`, { src, w: img.naturalWidth, h: img.naturalHeight });
    return { content: `New cards: ${made.map((m, i) => `[${m}] ${paths[i]} (${boxes[i].w}×${boxes[i].h})${judgedAs(id, m)}`).join('; ')}`, images: paths.slice(0, 16), summary: `cut ${paths.length} region(s) into cards` };
  },

  plan_generate_image: async (x) => {
    const id = boardOf(x.board);
    const prompt = str(x.prompt).trim();
    if (!prompt) throw new Error('no prompt');
    const info = await genInfo().catch(() => null);
    if (!info?.ready) throw new Error('the local picture model is not available on this computer (Plan → AI panel → Images shows its state)');
    const n = Math.max(1, Math.min(4, Number(x.count) || 1));
    const edit = str(x.edit).trim() || undefined;
    const size = edit ? null : { w: Math.max(256, Math.min(2048, Number(x.width) || 1024)), h: Math.max(256, Math.min(2048, Number(x.height) || 1024)) };
    const seed0 = Math.floor(Math.random() * (2 ** 31 - 64));
    const outs = await Promise.all(Array.from({ length: n }, (_, i) => generateFile(prompt, size, { seed: seed0 + i, ref: edit, name: mediaName(x.name) || undefined })));
    const alt = altText(prompt);
    const target = str(x.card).trim();
    if (target) {
      if (!boardCards(P(), id).some((q) => q.id === target)) throw new Error(`no card [${target}] on "${boardLabel(id)}" (the picture(s) are in ${outs.join(', ')})`);
      editBoard(id, (d) => { const q = d.board.find((k) => k.id === target); if (q) addPics(q, outs.map((src) => ({ src, alt }))); }, { label: label('Generate a picture') });
      return { content: `Made ${outs.join(', ')} and put it on [${target}].`, images: outs, summary: `made ${n} picture(s)` };
    }
    const aspect = size ? size.h / size.w : await aspectOf(outs[0]);
    const r = place(id, outs.map((src) => ({ image: src, alt, w: 240, aspect })), x, `Generate ${n} picture(s)`, 'row');
    return { content: `Made ${outs.join(', ')}. ${r.content}`, images: outs, summary: `made ${n} picture(s)` };
  },

  plan_list_generation_models: (x) => modelsTool(x),
  plan_list_generations: (x) => historyTool(x),
  plan_get_generation: (x) => jobTool(x),
  plan_prepare_generation: (x, ctx) => prepareGeneration(x, boardOf(x.board), ctx),
  plan_prepare_generation_batch: (x, ctx) => prepareBatch(x, boardOf(x.board), ctx),
  plan_wait_generations: (x, ctx) => waitTool(x, ctx),
};

const withRun = (s: ToolSpec): AgentTool & ToolSpec => {
  const run = RUN[s.name];
  if (!run) throw new Error(`plan tool ${s.name} has no implementation`);
  return { ...s, run };
};
/** every Plan tool: what outside agents get (over MCP) */
export const PLAN_TOOLS_ALL: (AgentTool & ToolSpec)[] = PLAN_TOOL_SPECS.map(withRun);
/** the Plan chat's (it sees the screen already) */
export const PLAN_TOOLS: (AgentTool & ToolSpec)[] = PLAN_TOOLS_ALL.filter((t) => !t.mcpOnly);
