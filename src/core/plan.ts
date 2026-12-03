// Plan stage, pure logic (no React / DOM): boards, inline markup (#tags, ![images](ideas/…), [[mentions]]), the
// clipboard format for cards, prompt composition for AI-video shots, and the blocking timeline → storyboard bridge.
// Spec: design/plan.md
import { cardLabel, outgoing } from './lyricBoard';
import { uid } from './project';
import type { BoardItem, BoardKind, Plan, PlanBoard, Project, Shot } from './types';

export const MAIN = 'main';
export const CARD_W = 210;
export const GRID = 20;
export const IDEAS_DIR = 'ideas';

// ---- boards ------------------------------------------------------------------------------------------

export interface BoardRef { id: string; name: string; board: BoardItem[] }

/** every board in display order: the default one (the storyboard's) first unless `plan.order` says otherwise */
export function boardsOf(p: Pick<Project, 'storyboard' | 'plan'>): BoardRef[] {
  const main: BoardRef = { id: MAIN, name: p.plan?.mainName?.trim() || 'Ideas', board: p.storyboard?.board ?? NO_CARDS };
  const all: BoardRef[] = [main, ...(p.plan?.boards ?? [])];
  const order = p.plan?.order ?? [];
  return [...all].sort((a, b) => rank(order, a.id, all) - rank(order, b.id, all));
}
const rank = (order: string[], id: string, all: BoardRef[]) => { const i = order.indexOf(id); return i >= 0 ? i : order.length + all.findIndex((b) => b.id === id); };
const NO_CARDS: BoardItem[] = [];

export const boardCards = (p: Pick<Project, 'storyboard' | 'plan'>, id: string): BoardItem[] =>
  id === MAIN ? p.storyboard?.board ?? NO_CARDS : p.plan?.boards.find((b) => b.id === id)?.board ?? NO_CARDS;

export const boardExists = (p: Pick<Project, 'storyboard' | 'plan'>, id: string) => id === MAIN || !!p.plan?.boards.some((b) => b.id === id);

export const newPlanBoard = (name: string, board: BoardItem[] = []): PlanBoard => ({ id: uid('pb'), name, board });
export const emptyPlan = (): Plan => ({ boards: [] });

// ---- kinds -----------------------------------------------------------------------------------------------

/** kinds that hold text the user writes or the AI can write */
export const PLAN_TEXT_KINDS: BoardKind[] = ['idea', 'note', 'lyric', 'style', 'theme', 'reference', 'question', 'character', 'location', 'shot'];

// ---- inline markup ---------------------------------------------------------------------------------------

export type Seg =
  | { t: 'text'; v: string }
  | { t: 'img'; src: string; alt: string }
  | { t: 'tag'; v: string }
  | { t: 'ref'; v: string };

const TOKEN = /!\[([^\]\n]*)\]\(([^)\s]+)\)|\[\[([^\]\n]{1,80})\]\]|(^|[\s(\[,;])#([\p{L}][\p{L}\p{N}_/-]*)/gu;
const HEX = /^[0-9a-f]{3,8}$/i;

/** split text into plain runs, inline images, #tags and [[mentions]] */
export function segments(text: string): Seg[] {
  const out: Seg[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (m[5] !== undefined && HEX.test(m[5]) && [3, 6, 8].includes(m[5].length)) continue; // a colour like #ff8a4d, not a tag
    const lead = m[4] ?? '';
    if (at + lead.length > last) out.push({ t: 'text', v: text.slice(last, at + lead.length) });
    if (m[2] !== undefined) out.push({ t: 'img', alt: m[1], src: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'ref', v: m[3] });
    else out.push({ t: 'tag', v: m[5] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

/** #tags written in the text (lowercase, no #) */
export const inlineTags = (text: string | undefined): string[] => (text ? [...new Set(segments(text).flatMap((s) => (s.t === 'tag' ? [s.v.toLowerCase()] : [])))] : []);

/** the tags of a card: the explicit list plus #tags in its title and text */
export const cardTags = (b: Pick<BoardItem, 'tags' | 'text' | 'title'>): string[] => [...new Set([...b.tags.map((t) => t.toLowerCase()), ...inlineTags(b.text), ...inlineTags(b.title)])];

/** every image shown on a card: its own, then those written inline */
export const cardImages = (b: Pick<BoardItem, 'image' | 'text'>): string[] =>
  [...(b.image ? [b.image] : []), ...(b.text ? segments(b.text).flatMap((s) => (s.t === 'img' ? [s.src] : [])) : [])];

/** a card's images in a new order (or fewer): they are written back into the text after the words, the card's own `image` folds in */
export function withImages(b: Pick<BoardItem, 'image' | 'text'>, list: string[]): { text: string | undefined; image: undefined } {
  const alt = new Map<string, string>();
  for (const s of b.text ? segments(b.text) : []) if (s.t === 'img') alt.set(s.src, s.alt);
  const words = (b.text ?? '').replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const text = [words, ...list.map((src) => `![${alt.get(src) ?? ''}](${src})`)].filter(Boolean).join('\n');
  return { text: text || undefined, image: undefined };
}

/** URL the editor can load an `ideas/…` path from (project folder is the static root) */
export const imageUrl = (src: string) => (/^(https?:|data:|blob:|\/)/.test(src) ? src : '/' + src.split('/').map(encodeURIComponent).join('/'));

/** text without markup: images dropped, [[x]] → x, #tag → tag */
export const plainText = (text: string | undefined) =>
  (text ?? '').replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '').replace(/\[\[([^\]\n]+)\]\]/g, '$1').replace(/(^|[\s(\[,;])#(?=[\p{L}])/gu, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** text for a prompt: like plainText, but tags written at the end of a line are metadata, not words */
export const promptText = (text: string | undefined) =>
  plainText((text ?? '').replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '').split('\n').map((l) => l.replace(/(?:^|[ \t]+)#[\p{L}][\p{L}\p{N}_/-]*(?:[ \t]+#[\p{L}][\p{L}\p{N}_/-]*)*[ \t.,;]*$/u, '')).join('\n'));

export const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;
export const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i;
/** a picture slot on a card can hold a video clip (shown with hover-scrub) */
export const isVideoSrc = (src: string) => VIDEO_EXT.test(src.split(/[?#]/)[0]);

// ---- geometry -------------------------------------------------------------------------------------------

export const wOf = (b: Pick<BoardItem, 'w'>) => b.w ?? CARD_W;
export const snapTo = (v: number) => Math.round(v / GRID) * GRID;
/** height guess for cards not measured yet */
export function estH(b: Pick<BoardItem, 'kind' | 'text' | 'image' | 'w' | 'title' | 'stock' | 'media'>): number {
  const w = wOf(b);
  const imgs = cardImages(b).length + (b.stock || b.kind === 'media' ? 1 : 0);
  const chars = plainText(b.text).length;
  return 64 + (b.title ? 18 : 0) + Math.ceil(chars / Math.max(12, w / 6.2)) * 15 + imgs * Math.round(w * 0.62);
}
export function bbox(items: (BoardItem & { h?: number })[], hs: Map<string, number>, ws: Map<string, number> = new Map()) {
  const x0 = Math.min(...items.map((b) => b.x)), y0 = Math.min(...items.map((b) => b.y));
  const x1 = Math.max(...items.map((b) => b.x + (ws.get(b.id) ?? wOf(b)))), y1 = Math.max(...items.map((b) => b.y + (hs.get(b.id) ?? estH(b))));
  return { x0, y0, x1, y1 };
}

// ---- groups ---------------------------------------------------------------------------------------------------

export const GROUP_W = 640;
export const GROUP_LAYOUTS: { id: NonNullable<BoardItem['layout']>; label: string }[] = [{ id: 'v', label: 'Vertical' }, { id: 'h', label: 'Horizontal' }, { id: 'wrap', label: 'Mosaic' }];
/** member id → the group holding it */
export function parentMap(cards: BoardItem[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const g of cards) if (g.kind === 'group') for (const id of g.members ?? []) m.set(id, g.id);
  return m;
}
/** the selection plus, for every group in it, the cards inside */
export function withMembers(ids: string[], cards: BoardItem[]): string[] {
  const out = new Set(ids);
  for (const g of cards) if (g.kind === 'group' && out.has(g.id)) (g.members ?? []).forEach((m) => out.add(m));
  return [...out];
}

// ---- clipboard --------------------------------------------------------------------------------------------

export const CLIP_MIME = 'application/x-phantasma-cards';
export interface CardPack { app: 'phantasma-cards'; v: 1; cards: BoardItem[]; /** the board they were copied from */ board?: string }

/** a pack of cards; a group always brings the cards inside it (found in `all`) */
export function packCards(items: BoardItem[], all: BoardItem[] = items, board?: string): CardPack {
  const ids = new Set(withMembers(items.map((c) => c.id), all));
  const src = [...items, ...all.filter((c) => ids.has(c.id) && !items.includes(c))];
  return { app: 'phantasma-cards', v: 1, cards: JSON.parse(JSON.stringify(src)), board };
}
export function parsePack(raw: string | undefined | null): CardPack | null {
  if (!raw) return null;
  try { const j = JSON.parse(raw); return j?.app === 'phantasma-cards' && Array.isArray(j.cards) ? (j as CardPack) : null; } catch { return null; }
}

/** fresh copies of packed cards: new ids, links among them kept, top-left at `at` (grid-snapped), no timeline slot */
export function unpackCards(pack: CardPack, at: { x: number; y: number }, hs: Map<string, number> = new Map()): BoardItem[] {
  if (!pack.cards.length) return [];
  const ids = new Map(pack.cards.map((c) => [c.id, uid('b')]));
  const inner = new Set(pack.cards.flatMap((c) => (c.kind === 'group' ? c.members ?? [] : [])));
  const free = pack.cards.filter((c) => !inner.has(c.id));
  const { x0, y0 } = bbox(free.length ? free : pack.cards, hs);
  return pack.cards.map((c) => {
    const n: BoardItem = { ...JSON.parse(JSON.stringify(c)), id: ids.get(c.id)!, x: snapTo(at.x + c.x - x0), y: snapTo(at.y + c.y - y0) };
    delete n.slot;
    delete n.versions;
    delete n.pinned;
    if (n.links) { n.links = n.links.map((l) => ids.get(l)).filter((l): l is string => !!l); if (!n.links.length) delete n.links; }
    if (n.members) n.members = n.members.map((l) => ids.get(l)).filter((l): l is string => !!l);
    return n;
  });
}

// ---- references -----------------------------------------------------------------------------------------------

/** the card a reference stands for, and the board it is on */
export function refTarget(p: Pick<Project, 'storyboard' | 'plan'>, ref: BoardItem['ref']): { card: BoardItem; board: string } | undefined {
  if (!ref) return undefined;
  const card = boardCards(p, ref.board).find((c) => c.id === ref.id);
  return card && card.kind !== 'ref' ? { card, board: ref.board } : undefined;
}

/** reference nodes for the packed cards (groups are skipped): numbered dots in a row from `at`. A reference to a reference points at the original. */
export function refCards(pack: CardPack, at: { x: number; y: number }, board: string): BoardItem[] {
  const src = pack.cards.filter((c) => c.kind !== 'group');
  return src.map((c, i) => ({
    id: uid('b'), kind: 'ref', tags: [], x: snapTo(at.x + i * 40), y: snapTo(at.y), w: c.w,
    ref: c.kind === 'ref' && c.ref ? c.ref : { board: pack.board ?? board, id: c.id }, refView: 'index',
    ...(c.frames ? { frames: { ...c.frames } } : {}), // a reference's resting video frames are its own, not shared with the source
  }));
}

/** each reference's number: its place among all references to the same card (boards in order) */
export function refNumbers(p: Pick<Project, 'storyboard' | 'plan'>): Map<string, number> {
  const count = new Map<string, number>();
  const out = new Map<string, number>();
  for (const b of boardsOf(p)) for (const c of b.board) {
    if (c.kind !== 'ref' || !c.ref) continue;
    const k = `${c.ref.board}:${c.ref.id}`;
    const n = (count.get(k) ?? 0) + 1;
    count.set(k, n);
    out.set(c.id, n);
  }
  return out;
}

/** the system clipboard's plain-text rendering of cards */
export const cardsAsText = (items: BoardItem[]) =>
  items.map((b) => [b.title, b.text, b.image ? `![](${b.image})` : '', b.stock ? `${b.stock.provider} ${b.stock.id}` : ''].filter((x) => x && String(x).trim()).join('\n')).join('\n\n');

// ---- AI-video prompts -------------------------------------------------------------------------------------

export interface PromptParts {
  /** the composed prompt, ready to paste into a video model */
  prompt: string;
  /** reference images in order: the card's own, then those of the cards it links to (path, where from) */
  refs: { src: string; from: string }[];
  /** the cards that fed the prompt */
  used: BoardItem[];
}

/** the card's text + camera + the cards it links to (a character, a place, a look … — whatever you linked), as one paragraph, plus the reference images */
export function composePrompt(b: BoardItem, cards: BoardItem[]): PromptParts {
  const linked = outgoing(b, cards).map((id) => cards.find((x) => x.id === id)!).filter((c) => c && c.kind !== 'group');
  const one = (s: string) => s.replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
  const parts: string[] = [];
  const action = one(promptText(b.text));
  if (action) parts.push(action + '.');
  if (b.camera?.trim()) parts.push(`Camera: ${one(b.camera)}.`);
  const used: BoardItem[] = [];
  for (const c of linked) {
    const t = one(promptText(c.text));
    if (!t) continue;
    used.push(c);
    parts.push(`${c.title?.trim() ? `${c.title.trim()}: ` : ''}${t}.`);
  }
  const refs: PromptParts['refs'] = [];
  for (const c of [b, ...linked]) for (const src of cardImages(c)) if (!refs.some((r) => r.src === src)) refs.push({ src, from: c === b ? 'this card' : cardLabel(c) });
  return { prompt: parts.join(' '), refs, used };
}

/** a markdown "prompt pack" for the given shots: one section each, with the prompt, timing and reference images */
export function promptPack(shots: BoardItem[], cards: BoardItem[]): string {
  const sorted = [...shots].sort((a, b) => (a.slot?.start ?? Infinity) - (b.slot?.start ?? Infinity) || a.y - b.y || a.x - b.x);
  return sorted.map((s, i) => {
    const c = composePrompt(s, cards);
    const when = s.slot ? ` — ${fmt(s.slot.start)}–${fmt(s.slot.start + s.slot.dur)} (${s.slot.dur.toFixed(1)}s)` : '';
    return [
      `## ${i + 1}. ${cardLabel(s)}${when}`,
      (s.prompt?.trim() || c.prompt) || '(no prompt yet)',
      c.refs.length ? `Reference images: ${c.refs.map((r) => `${r.src} (${r.from})`).join(', ')}` : '',
    ].filter(Boolean).join('\n\n');
  }).join('\n\n');
}

export const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

// ---- blocking timeline ----------------------------------------------------------------------------------------

/** a card the timeline can take: any card (a group is only a border) */
export const slottable = (c: BoardItem) => c.kind !== 'group' && c.kind !== 'ref';
export const slotted = (cards: BoardItem[]) => cards.filter((c) => c.slot);

/** a sensible length for a card dropped on the timeline */
export const defaultDur = (_b: BoardItem) => 4;

/** lowest lane where [start, start+dur) is free (or `prefer` if it is) */
export function freeLane(cards: BoardItem[], start: number, dur: number, prefer = 0, ignore?: Set<string>): number {
  const busy = (lane: number) => cards.some((c) => c.slot && !ignore?.has(c.id) && c.slot.lane === lane && c.slot.start < start + dur - 1e-6 && c.slot.start + c.slot.dur > start + 1e-6);
  let l = Math.max(0, prefer);
  while (busy(l)) l++;
  return l;
}

/** the slotted cards as storyboard shots: ordered by start, ends clamped so shots never overlap */
export function slotsToShots(cards: BoardItem[]): Shot[] {
  const src = slotted(cards).filter(slottable).sort((a, b) => a.slot!.start - b.slot!.start || a.slot!.lane - b.slot!.lane);
  const out: Shot[] = [];
  src.forEach((c, i) => {
    const start = c.slot!.start;
    let end = start + c.slot!.dur;
    const next = src[i + 1];
    if (next && next.slot!.start < end) end = next.slot!.start;
    if (end - start < 0.2) return;
    const comp = composePrompt(c, cards);
    const desc = (c.prompt?.trim() || comp.prompt || promptText(c.text) || cardLabel(c)).slice(0, 600);
    out.push({
      id: uid('sh'), start: +start.toFixed(3), end: +end.toFixed(3), description: desc,
      query: plainText(c.text).split(/[.\n]/)[0].slice(0, 80) || cardLabel(c),
      tags: cardTags(c), source: 'footage', candidates: [], transition: 'cut', fade: 0,
      notes: `from plan card “${cardLabel(c)}”`,
    });
  });
  return out;
}

// ---- layout ------------------------------------------------------------------------------------------------

export const KIND_LABEL: Record<BoardKind, string> = {
  idea: 'idea', note: 'note', lyric: 'lyric', stock: 'stock', media: 'footage', section: 'section', style: 'style', theme: 'theme',
  reference: 'reference', question: 'question', image: 'image', character: 'character', location: 'location', shot: 'shot', group: 'group', ref: 'reference',
};
export const KIND_ORDER: BoardKind[] = ['group', 'section', 'shot', 'character', 'location', 'style', 'idea', 'theme', 'reference', 'question', 'note', 'lyric', 'image', 'stock', 'media'];
export const reading = (a: BoardItem, b: BoardItem) => a.y - b.y || a.x - b.x;
const COL_MAX_H = 1100;

/** Lay groups out as masonry columns from `origin` (a group wraps to more columns past COL_MAX_H). Grid-aligned. */
export function layoutGroups(groups: BoardItem[][], heights: Map<string, number>, origin = { x: GRID, y: GRID }, widths: Map<string, number> = new Map()): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const ox = snapTo(origin.x), oy = snapTo(origin.y);
  let x = ox;
  for (const g of groups) {
    if (!g.length) continue;
    let y = oy, colW = 0;
    for (const b of g) {
      const h = heights.get(b.id) ?? estH(b);
      if (y > oy && y - oy + h > COL_MAX_H) { x += colW + GRID * 2; colW = 0; y = oy; }
      pos.set(b.id, { x, y });
      colW = Math.max(colW, widths.get(b.id) ?? wOf(b));
      y = snapTo(y + h + GRID);
    }
    x += colW + GRID * 2;
  }
  return pos;
}
