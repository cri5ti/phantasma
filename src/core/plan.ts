// Plan stage, pure logic (no React / DOM): boards, inline markup (#tags, ![images](ideas/…), [[mentions]]), the
// clipboard format for cards, prompt composition for AI-video shots, and the blocking timeline → boards bridge.
// Spec: design/plan.md
import { codeText, maskCode, PIC_LINK, picLinks, shieldCode, stripBold, stripHeadings } from './cardMarkdown';
import { cardLabel, outgoing } from './lyricBoard';
import { uid } from './project';
import type { MediaItem, BoardItem, BoardKind, BoardLayout, Plan, PlanBoard, Project, ScriptFrom } from './types';

export const MAIN = 'main';
export const CARD_W = 210;
export const GRID = 20;
export const IDEAS_DIR = 'ideas';

// ---- boards ------------------------------------------------------------------------------------------

export interface BoardRef {
  id: string;
  /** a page is named after its card (the card's title, or its words) */
  name: string;
  board: BoardItem[];
  /** 0 for a top-level board; a page sits one deeper than the board it is on */
  depth: number;
  /** the board this page is on */
  parent?: string;
  /** made by the Script stage for one of its items */
  from?: ScriptFrom;
  /** its `@names` can be used from anywhere */
  global: boolean;
  /** its `@names` can be used on it only */
  local: boolean;
}

/** a page's name: its card's title, else the card's words without #tags */
export const pageLabel = (c: BoardItem) => cardLabel({ ...c, text: (c.text ?? '').replace(/(^|\s)#(?=[\p{L}])[\p{L}\p{N}_/-]*/gu, '$1') });

/** nested page id → the card that opens it and the board that card is on (first one wins if several claim it) */
export function pageOwners(p: Pick<Project, 'plan'>): Map<string, { board: string; card: BoardItem }> {
  const m = new Map<string, { board: string; card: BoardItem }>();
  const add = (board: string, cards: BoardItem[]) => { for (const c of cards) if (c.page && !m.has(c.page)) m.set(c.page, { board, card: c }); };
  add(MAIN, p.plan?.main?.board ?? NO_CARDS);
  for (const b of p.plan?.boards ?? []) add(b.id, b.board);
  return m;
}

/** every board in display order, pages right after the card that opens them (indented by depth). Top-level boards: the default one first unless `plan.order` says otherwise */
export function boardsOf(p: Pick<Project, 'plan'>): BoardRef[] {
  const owners = pageOwners(p);
  const main = { id: MAIN, name: p.plan?.mainName?.trim() || 'Ideas', board: p.plan?.main?.board ?? NO_CARDS };
  const all = [main, ...(p.plan?.boards ?? [])];
  const byId = new Map(all.map((b) => [b.id, b]));
  const order = p.plan?.order ?? [];
  const roots = all.filter((b) => !owners.has(b.id)).sort((a, b) => rank(order, a.id, all) - rank(order, b.id, all));
  const out: BoardRef[] = [];
  const seen = new Set<string>();
  const visit = (b: (typeof all)[number], depth: number, parent?: string) => {
    if (seen.has(b.id)) return; // a page that (wrongly) holds its own card: shown once, not forever
    seen.add(b.id);
    const own = owners.get(b.id);
    out.push({ id: b.id, name: own ? pageLabel(own.card) : b.name, board: b.board, depth, parent, from: (b as { from?: ScriptFrom }).from, global: !!(b.id === MAIN ? p.plan?.mainGlobal : (b as { global?: boolean }).global), local: !!(b.id === MAIN ? p.plan?.mainLocal : (b as { local?: boolean }).local) });
    for (const c of b.board) {
      const kid = c.page ? byId.get(c.page) : undefined;
      if (kid && owners.get(kid.id)?.card === c) visit(kid, depth + 1, b.id);
    }
  };
  roots.forEach((b) => visit(b, 0));
  return out;
}
const rank = (order: string[], id: string, all: { id: string }[]) => { const i = order.indexOf(id); return i >= 0 ? i : order.length + all.findIndex((b) => b.id === id); };
const NO_CARDS: BoardItem[] = [];

/** a board's cards (TIMELINE: the sections of the plan timeline, not a board you can open) */
export const boardCards = (p: Pick<Project, 'plan'>, id: string): BoardItem[] =>
  id === MAIN ? p.plan?.main?.board ?? NO_CARDS : id === TIMELINE ? p.plan?.timeline?.board ?? NO_CARDS : p.plan?.boards.find((b) => b.id === id)?.board ?? NO_CARDS;

export const boardExists = (p: Pick<Project, 'plan'>, id: string) => id === MAIN || !!p.plan?.boards.some((b) => b.id === id);

/** the media folder a board's pictures and clips go to when they become footage: its own, else that of the board a page is on (undefined: the usual one) */
export function boardMediaDir(p: Pick<Project, 'plan'>, id: string): string | undefined {
  const own = (b: string) => { const d: unknown = b === MAIN ? p.plan?.mainMediaDir : p.plan?.boards.find((x) => x.id === b)?.mediaDir; return typeof d === 'string' && d.trim() ? d.trim() : undefined; };
  for (const b of [id, ...pageChain(p, id)]) { const d = own(b); if (d) return d; }
  return undefined;
}

/** the boards a page sits in, nearest first (a top-level board has none) */
export function pageChain(p: Pick<Project, 'plan'>, id: string): string[] {
  const owners = pageOwners(p);
  const out: string[] = [];
  let cur = id;
  for (let i = 0; i < 100; i++) {
    const o = owners.get(cur);
    if (!o || out.includes(o.board)) break;
    out.push(o.board);
    cur = o.board;
  }
  return out;
}

// ---- the tree of the side panel: boards, their frames and pages ------------------------------------------------

export interface TreeNode {
  /** unique across the tree */
  key: string;
  type: 'board' | 'page' | 'frame';
  /** the board it opens (a frame: the board it is on) */
  board: string;
  /** frame nodes: the frame */
  frame?: string;
  /** boards and pages: their `@names` can be used from anywhere */
  global?: boolean;
  /** boards and pages: their `@names` can be used on them only */
  local?: boolean;
  /** boards made by the Script stage: what they belong to */
  from?: ScriptFrom;
  name: string;
  /** cards on the board / page, or in the frame */
  count: number;
  /** what places it among its siblings: a card on board `host` (top-level boards have none) */
  host?: string;
  card?: string;
  kids: TreeNode[];
}

export const frameName = (f: Pick<BoardItem, 'title'>) => f.title?.trim() || 'Frame';
/** what a block is called: its section's name */
export const blockName = (p: Pick<Project, 'plan'>, b: Pick<BoardItem, 'ref'>) => {
  const sec = p.plan?.timeline?.board.find((c) => c.id === b.ref?.id);
  return sec ? sec.title?.trim() || plainText(sec.text).slice(0, 40) || 'Section' : 'Section (gone)';
};

/** top-level boards, each with its frames (nested as on the board) and pages (under the frame their card is in), in the
 *  order of the board's card list */
export function planTree(p: Pick<Project, 'plan'>): TreeNode[] {
  const list = boardsOf(p);
  const byId = new Map(list.map((b) => [b.id, b]));
  const owners = pageOwners(p);
  const seen = new Set<string>();
  const kidsOf = (board: string): TreeNode[] => {
    const cards = boardCards(p, board);
    const holders = holderMap(cards);
    const under = new Map<string, TreeNode[]>(); // frame id ('' = the board itself) → its children
    const put = (f: string, n: TreeNode) => under.set(f, [...(under.get(f) ?? []), n]);
    const frames = new Map<string, TreeNode>();
    for (const c of cards) {
      const at = framesAround(c.id, cards, holders)[0] ?? '';
      if (c.kind === 'frame') {
        const inside = new Set(withMembers([c.id], cards));
        const n: TreeNode = { key: `f:${board}:${c.id}`, type: 'frame', board, frame: c.id, name: isBlock(c) ? blockName(p, c) : frameName(c), count: cards.filter((x) => x.id !== c.id && inside.has(x.id) && !isBox(x)).length, host: board, card: c.id, kids: [] };
        frames.set(c.id, n);
        put(at, n);
      }
      const page = c.page ? byId.get(c.page) : undefined;
      if (page && owners.get(page.id)?.card === c && !seen.has(page.id)) {
        seen.add(page.id);
        put(at, { key: page.id, type: 'page', board: page.id, global: page.global, local: page.local, name: page.name, count: page.board.length, host: board, card: c.id, kids: kidsOf(page.id) });
      }
    }
    // in the order the frame lays them out (the board's own: the order of its list)
    const byCard = new Map(cards.map((c) => [c.id, c]));
    for (const [id, n] of frames) { const m = byCard.get(id)?.members ?? []; n.kids = (under.get(id) ?? []).sort((a, b) => m.indexOf(a.card ?? '') - m.indexOf(b.card ?? '')); }
    // a frame has a row only when it asks for one (`outline`); what is in a frame without one goes up to the row above
    const shown = (list: TreeNode[]): TreeNode[] => list.flatMap((n) => (n.type === 'frame' && !byCard.get(n.frame!)?.outline ? shown(n.kids) : [n]));
    for (const n of frames.values()) n.kids = shown(n.kids);
    return shown(under.get('') ?? []);
  };
  return list.filter((b) => b.depth === 0).map((b) => ({ key: b.id, type: 'board', board: b.id, global: b.global, local: b.local, from: b.from, name: b.name, count: b.board.length, kids: kidsOf(b.id) }));
}

/** drop nested pages that nothing opens any more (their card was deleted, with its page inside it), and `page` links to pages that are gone. Works on a draft. */
export function prunePlan(p: { plan?: Plan }) {
  const plan = p.plan;
  if (!plan) return;
  // a nested page is kept only if it can be reached from a top-level board through the cards' page links
  const byId = new Map(plan.boards.map((b) => [b.id, b]));
  const reached = new Set<string>();
  const walk = (cards: BoardItem[] | undefined) => {
    for (const c of cards ?? []) {
      const kid = c.page ? byId.get(c.page) : undefined;
      if (kid && !reached.has(kid.id)) { reached.add(kid.id); walk(kid.board); }
    }
  };
  walk(plan.main?.board);
  for (const b of plan.boards) if (!b.nested) walk(b.board);
  const dead = new Set(plan.boards.filter((b) => b.nested && !reached.has(b.id)).map((b) => b.id));
  if (dead.size) plan.boards = plan.boards.filter((b) => !dead.has(b.id));
  const ids = new Set(plan.boards.map((b) => b.id));
  const clean = (cards: BoardItem[] | undefined) => { for (const c of cards ?? []) if (c.page && !ids.has(c.page)) delete c.page; };
  clean(plan.main?.board);
  for (const b of plan.boards) clean(b.board);
  if (plan.order) plan.order = plan.order.filter((id) => id === MAIN || ids.has(id));
}

/** fresh copies of cards: new ids (links and group members follow them). With `pages`, the nested pages under them are copied as well (into `into`); without, a copy is a plain card. */
export function copyCards(cards: BoardItem[], pages: PlanBoard[] | null, into: PlanBoard[] = [], seen = new Set<string>()): BoardItem[] {
  const ids = new Map(cards.map((c) => [c.id, uid('b')]));
  return cards.map((c) => {
    const n: BoardItem = JSON.parse(JSON.stringify(c));
    n.id = ids.get(c.id)!;
    if (n.links) { n.links = n.links.map((l) => ids.get(l)).filter((l): l is string => !!l); if (!n.links.length) delete n.links; }
    if (n.members) n.members = n.members.map((l) => ids.get(l)).filter((l): l is string => !!l);
    delete n.page;
    const src = pages && c.page ? pages.find((q) => q.id === c.page) : undefined;
    if (src && !seen.has(src.id)) {
      seen.add(src.id);
      const pb: PlanBoard = { ...newPlanBoard(src.name), nested: true };
      into.push(pb);
      pb.board = copyCards(src.board, pages, into, seen);
      n.page = pb.id;
    }
    return n;
  });
}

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

const TOKEN = new RegExp(String.raw`${PIC_LINK}|\[\[([^\]\n]{1,80})\]\]|(^|[\s(\[,;*])#([\p{L}][\p{L}\p{N}_/-]*)`, 'gu');
const HEX = /^[0-9a-f]{3,8}$/i;

/** split text into plain runs, inline images, #tags and [[mentions]]; code is plain text */
export function segments(text: string): Seg[] {
  const out: Seg[] = [];
  let last = 0;
  for (const m of maskCode(text).matchAll(TOKEN)) {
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

/** every attachment on a card: its own, then those written inline */
export const cardFiles = (b: Pick<BoardItem, 'image' | 'text'>): string[] =>
  [...(b.image ? [b.image] : []), ...(b.text ? segments(b.text).flatMap((s) => (s.t === 'img' ? [s.src] : [])) : [])];

/** The project with the file of each footage card (`kind: 'media'`, which only holds the id of a media item) on the card, as its
 *  `image`: for all that takes cards' files as references. The project itself when it has no such card. */
export function withFootage<P extends Pick<Project, 'plan'>>(p: P, media: MediaItem[]): P {
  if (!p.plan) return p;
  const fill = (cards: BoardItem[]): BoardItem[] => {
    if (!cards.some((c) => c.kind === 'media')) return cards;
    return cards.map((c) => { const m = c.kind === 'media' && !c.image ? media.find((x) => x.id === c.media) : undefined; return m ? { ...c, image: m.src } : c; });
  };
  const { main, timeline } = p.plan;
  const boards = p.plan.boards.map((b) => { const board = fill(b.board); return board === b.board ? b : { ...b, board }; });
  const top = main && fill(main.board), line = timeline && fill(timeline.board);
  if (top === main?.board && line === timeline?.board && boards.every((b, i) => b === p.plan!.boards[i])) return p;
  return { ...p, plan: { ...p.plan, boards, ...(main ? { main: { ...main, board: top! } } : {}), ...(timeline ? { timeline: { ...timeline, board: line! } } : {}) } };
}

/** a card's words for a prompt: a footage card without a note of its own carries the id of its media item as text, which says nothing */
export const ownText = (b: Pick<BoardItem, 'kind' | 'text' | 'media'>): string | undefined => (b.kind === 'media' && b.text?.trim() === b.media ? undefined : b.text);

/** the visual attachments shown on a card */
export const cardImages = (b: Pick<BoardItem, 'image' | 'text'>): string[] => cardFiles(b).filter((src) => !isAudioSrc(src));

/** a card's images in a new order (or fewer): they are written back into the text after the words, the card's own `image` folds in */
export function withImages(b: Pick<BoardItem, 'image' | 'text'>, list: string[]): { text: string | undefined; image: undefined } {
  const alt = new Map<string, string>();
  for (const s of b.text ? segments(b.text) : []) if (s.t === 'img') alt.set(s.src, s.alt);
  const words = shieldCode(b.text ?? '', (s) => s.replace(picLinks(), (match, _alt, src: string) => isAudioSrc(src) ? match : '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')).trim();
  const files = b.image && isAudioSrc(b.image) ? [b.image, ...list] : list;
  const text = [words, ...files.map((src) => `![${alt.get(src) ?? ''}](${src})`)].filter(Boolean).join('\n');
  return { text: text || undefined, image: undefined };
}

/** the descriptions (alt text) of a card's pictures, by path */
export function picAlts(b: Pick<BoardItem, 'text'>): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of b.text ? segments(b.text) : []) if (s.t === 'img' && s.alt) m.set(s.src, s.alt);
  return m;
}

/** a card with the description of one of its pictures set (its own `image` folds into the text first); null: not on the card */
export function withAlt(b: Pick<BoardItem, 'image' | 'text'>, src: string, alt: string): { text: string | undefined; image: string | undefined } | null {
  if (!cardImages(b).includes(src)) return null;
  const base = b.image === src ? withImages(b, cardImages(b)) : { text: b.text, image: b.image };
  const clean = alt.replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const esc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { text: (base.text ?? '').replace(new RegExp(`!\\[[^\\]\\n]*\\]\\(${esc}\\)`, 'g'), () => `![${clean}](${src})`), image: base.image };
}

// ---- @names ---------------------------------------------------------------------------------------------------

/** a card titled `@something` is named: other cards refer to it by writing `@something` */
export const handleOf = (title: string | undefined): string | undefined => /^\s*@\s*([^@\n]*[^@\s])\s*$/u.exec(title ?? '')?.[1];

/** a card's first still picture (what a reference to it previews) */
export const stillOf = (b: Pick<BoardItem, 'image' | 'text'>): string | undefined => cardImages(b).find((s) => !isVideoSrc(s));

/** split a run of text at the `@name`s of known names (any case; the longest name wins; a name ends where its word does) */
export function mentionSplit(text: string, names: string[]): { t: 'text' | 'at'; v: string }[] {
  if (!names.length || !text.includes('@')) return [{ t: 'text', v: text }];
  const alts = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}_@])@(${alts})(?![\\p{L}\\p{N}_])`, 'giu');
  const out: { t: 'text' | 'at'; v: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    out.push({ t: 'at', v: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

/** URL the editor can load an `ideas/…` path from (project folder is the static root) */
/** a picture's URL: project paths are relative to the editor page (/p/<name>/) — a leading slash (older data) too */
export const imageUrl = (src: string) => (/^(https?:|data:|blob:|\/\/)/.test(src) ? src : src.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/'));

/** text without markup: images dropped, [[x]] → x, #tag → tag, bold and code marks gone */
export const plainText = (text: string | undefined) =>
  shieldCode(text ?? '', (s) => stripBold(stripHeadings(s).replace(picLinks(), '').replace(/\[\[([^\]\n]+)\]\]/g, '$1').replace(/(^|[\s(\[,;*])#(?=[\p{L}])/gu, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')), codeText).trim();

/** text for a prompt: like plainText, but tags written at the end of a line are metadata, not words */
export const promptText = (text: string | undefined) =>
  plainText(shieldCode(text ?? '', (s) => s.replace(picLinks(), '').split('\n').map((l) => l.replace(/(?:^|[ \t]+)#[\p{L}][\p{L}\p{N}_/-]*(?:[ \t]+#[\p{L}][\p{L}\p{N}_/-]*)*[ \t.,;]*$/u, '')).join('\n')));

export const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;
export const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i;
/** a picture slot on a card can hold a video clip (shown with hover-scrub) */
export const isVideoSrc = (src: string) => VIDEO_EXT.test(src.split(/[?#]/)[0]);
export const isAudioSrc = (src: string) => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(src.split(/[?#]/)[0]);

// ---- geometry -------------------------------------------------------------------------------------------

export const wOf = (b: Pick<BoardItem, 'w'>) => b.w ?? CARD_W;
export const snapTo = (v: number) => Math.round(v / GRID) * GRID;
/** does the card show text (its words, or the "write…" placeholder)? Only such cards have a text size and a height of their own */
export const showsText = (b: Pick<BoardItem, 'kind' | 'text' | 'image'>) =>
  !isBox(b) && b.kind !== 'media' && (!!plainText(b.text) || !!inlineTags(b.text).length || !cardFiles(b).length);

export const TEXT_MIN = 7, TEXT_MAX = 48;
export const baseTextSize = (kind: BoardKind) => (kind === 'section' ? 15 : 11.5);
export const textSizeOf = (b: Pick<BoardItem, 'kind' | 'textSize'>) => b.textSize ?? baseTextSize(b.kind);
/** one notch bigger / smaller, in half px */
export function stepTextSize(size: number, dir: 1 | -1) {
  let next = Math.round(size * 1.15 ** dir * 2) / 2;
  if (next === size) next += dir / 2;
  return Math.max(TEXT_MIN, Math.min(TEXT_MAX, next));
}

/** the card a reference shows: the source's content, in the reference's own place and size */
export const asShown = (ref: BoardItem, card: BoardItem): BoardItem =>
  ({ ...card, id: ref.id, x: ref.x, y: ref.y, w: ref.w ?? card.w, h: ref.h, textSize: ref.textSize ?? card.textSize, slot: undefined, links: undefined, members: undefined, frames: ref.frames });
/** height guess for cards not measured yet */
export function estH(b: Pick<BoardItem, 'kind' | 'text' | 'image' | 'w' | 'h' | 'textSize' | 'title' | 'media'>): number {
  if (b.kind === 'frame') return b.h ?? FRAME_H;
  if (b.h && showsText(b)) return b.h;
  const w = wOf(b), k = textSizeOf(b) / 11.5;
  const imgs = cardImages(b).length + (b.kind === 'media' ? 1 : 0);
  const chars = plainText(b.text).length;
  return 64 + (b.title ? 18 : 0) + Math.ceil(chars / Math.max(12, w / (6.2 * k))) * Math.round(15 * k) + imgs * Math.round(w * 0.62) + cardFiles(b).filter(isAudioSrc).length * 96;
}
export function bbox(items: (BoardItem & { h?: number })[], hs: Map<string, number>, ws: Map<string, number> = new Map()) {
  const x0 = Math.min(...items.map((b) => b.x)), y0 = Math.min(...items.map((b) => b.y));
  const x1 = Math.max(...items.map((b) => b.x + (ws.get(b.id) ?? wOf(b)))), y1 = Math.max(...items.map((b) => b.y + (hs.get(b.id) ?? estH(b))));
  return { x0, y0, x1, y1 };
}

// ---- groups and frames ----------------------------------------------------------------------------------------
// Both hold cards (`members`). A group lays its cards out itself; a frame is only a rectangle: its cards keep their own
// positions (board units), it can hold groups and other frames, and content outside its bounds is reached by scrolling.

export const GROUP_W = 640;
export const GROUP_LAYOUTS: { id: NonNullable<BoardItem['layout']>; label: string }[] = [{ id: 'v', label: 'Vertical' }, { id: 'h', label: 'Horizontal' }, { id: 'wrap', label: 'Mosaic' }];
export const FRAME_W = 480, FRAME_H = 320, FRAME_MIN_W = 80, FRAME_MIN_H = 60;
/** a group or a frame: something that holds cards, not a card itself */
export const isBox = (b: Pick<BoardItem, 'kind'>) => b.kind === 'group' || b.kind === 'frame';

const membersBy = (cards: BoardItem[], kind: 'group' | 'frame') => {
  const m = new Map<string, string>();
  for (const g of cards) if (g.kind === kind) for (const id of g.members ?? []) if (id !== g.id) m.set(id, g.id);
  return m;
};
/** member id → the group holding it */
export const parentMap = (cards: BoardItem[]) => membersBy(cards, 'group');
/** member id → the frame it is directly in (a card in a group is in the group, and the group in the frame) */
export const frameMap = (cards: BoardItem[]) => membersBy(cards, 'frame');
/** member id → the group or frame directly holding it (a group wins, should both claim it) */
export const holderMap = (cards: BoardItem[]) => new Map([...frameMap(cards), ...parentMap(cards)]);

/** the groups and frames around a card, innermost first */
export function holdersOf(id: string, holders: Map<string, string>): string[] {
  const out: string[] = [];
  for (let cur = holders.get(id); cur && cur !== id && !out.includes(cur); cur = holders.get(cur)) out.push(cur);
  return out;
}
/** the frames around a card, innermost first */
export function framesAround(id: string, cards: BoardItem[], holders = holderMap(cards)): string[] {
  const frames = new Set(cards.filter((c) => c.kind === 'frame').map((c) => c.id));
  return holdersOf(id, holders).filter((h) => frames.has(h));
}
/** the innermost frame that all of these are inside, if any */
export function enclosingFrame(ids: string[], cards: BoardItem[]): string | undefined {
  if (!ids.length) return undefined;
  const holders = holderMap(cards);
  const chains = ids.map((id) => framesAround(id, cards, holders));
  return chains[0].find((f) => chains.every((c) => c.includes(f)));
}
/** the frame a selection is working in: a single selected frame itself, else the one around the selection */
export const commonFrame = (ids: string[], cards: BoardItem[]) =>
  (ids.length === 1 && cards.some((c) => c.id === ids[0] && c.kind === 'frame') ? ids[0] : enclosingFrame(ids, cards));
/** those of `ids` that are not inside another of them */
export function outermost(ids: string[], cards: BoardItem[]): string[] {
  const holders = holderMap(cards), set = new Set(ids);
  return ids.filter((id) => !holdersOf(id, holders).some((h) => set.has(h)));
}
/** the selection plus everything inside the groups and frames in it, however deep */
export function withMembers(ids: string[], cards: BoardItem[]): string[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const out = new Set(ids);
  for (const id of out) { const c = byId.get(id); if (c && isBox(c)) for (const m of c.members ?? []) out.add(m); } // (a Set grows while it is walked)
  return [...out];
}
/** move cards, with everything inside those that hold cards. Works on a draft. */
export function shiftCards(cards: BoardItem[], ids: string[], dx: number, dy: number) {
  if (!dx && !dy) return;
  const set = new Set(withMembers(ids, cards));
  for (const c of cards) if (set.has(c.id)) { c.x += dx; c.y += dy; }
}
/** put cards into a frame (none: out of every frame). A frame never goes into itself. Works on a draft. */
export function setFrame(cards: BoardItem[], ids: string[], frame: string | undefined) {
  const f = frame ? cards.find((c) => c.id === frame && c.kind === 'frame') : undefined;
  const around = f ? new Set([f.id, ...holdersOf(f.id, holderMap(cards))]) : new Set<string>();
  const set = new Set(ids.filter((id) => !around.has(id)));
  for (const c of cards) if (c.kind === 'frame' && c !== f && c.members) c.members = c.members.filter((m) => !set.has(m));
  if (f) f.members = [...new Set([...(f.members ?? []), ...set])];
}

// ---- auto layout ------------------------------------------------------------------------------------------
// A board and its frames lay out what is directly in them (CSS flex in the editor): a row, a column, or rows wrapping in
// the frame's width, with a padding round them and a gap between. The board is a row unless set otherwise; a frame with
// no layout of its own goes across the one it sits in (a column on a row, wrapping rows in a column…). What is laid out keeps
// its order — a frame's `members`, the board's own order of the cards on it — and its x / y are not used. A card set
// `abs` is out of the layout: its own x / y place it (in board units, as the frame's own x / y are). A `free` board or
// frame lays out nothing: everything in it is placed by x / y, as before there was auto layout.

export type Flow = 'h' | 'v' | 'wrap';
/** the board itself, as a container */
export const ROOT = '';
/** the space between what a container lays out, and round it */
export const FLOW_GAP = GRID, FLOW_PAD = GRID;
export const BOARD_LAYOUTS: { id: BoardLayout; label: string; hint: string }[] = [
  { id: 'h', label: 'Row', hint: 'side by side, left to right' },
  { id: 'v', label: 'Column', hint: 'one under the other' },
  { id: 'wrap', label: 'Wrap', hint: 'rows that wrap' },
  { id: 'free', label: 'Free', hint: 'no auto layout: everything stays where it is put' },
];
/** a frame with no layout of its own on a board / in a frame laid out as `l`: a column, or in a column rows, which wrap at WRAP_W */
export const across = (l: BoardLayout): Flow => (l === 'v' ? 'wrap' : 'v');
/** the width a board laid out as wrap wraps at, and a frame that has no width of its own */
export const WRAP_W = 2000;

/** how a board lays out what is on it directly */
export function boardLayout(p: Pick<Project, 'plan'>, id: string): BoardLayout {
  const l = id === MAIN ? p.plan?.mainLayout : p.plan?.boards.find((b) => b.id === id)?.layout;
  return l === 'v' || l === 'wrap' || l === 'free' ? l : 'h';
}

export interface Flows {
  /** container (a frame or group id, or ROOT) → how it lays out what is directly in it */
  layout: Map<string, BoardLayout>;
  /** card id → the container it is directly in (ROOT: the board itself) */
  in: Map<string, string>;
  /** cards whose place comes from their container's layout (their x / y are not used) */
  placed: Set<string>;
}

const flowMemo = new WeakMap<BoardItem[], Map<string, Flows>>();
/** the auto layout of a board: `root` is the board's own; `loose`: cards that are out of every layout for now (in hand) */
export function flowsOf(cards: BoardItem[], root: BoardLayout, loose?: ReadonlySet<string>): Flows {
  const key = `${root}|${loose ? [...loose].join(',') : ''}`;
  let memo = flowMemo.get(cards);
  const hit = memo?.get(key);
  if (hit) return hit;
  const holders = holderMap(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const layout = new Map<string, BoardLayout>([[ROOT, root]]);
  const of = (id: string, depth = 0): BoardLayout => {
    const had = layout.get(id);
    if (had) return had;
    const c = byId.get(id);
    const l: BoardLayout = !c ? 'free' : c.kind === 'group' ? (c.layout === 'h' || c.layout === 'wrap' ? c.layout : 'v')
      : c.layout === 'h' || c.layout === 'v' || c.layout === 'wrap' || c.layout === 'free' ? c.layout
      : across(depth > 40 ? 'free' : of(holders.get(id) ?? ROOT, depth + 1));
    layout.set(id, l);
    return l;
  };
  const inn = new Map<string, string>();
  const placed = new Set<string>();
  for (const c of cards) {
    if (isBox(c)) of(c.id);
    const h = holders.get(c.id) ?? ROOT;
    inn.set(c.id, h);
    if (loose?.has(c.id)) continue;
    const box = h === ROOT ? undefined : byId.get(h);
    if (box?.kind === 'group' || (of(h) !== 'free' && !c.abs)) placed.add(c.id);
  }
  const out = { layout, in: inn, placed };
  if (!memo) flowMemo.set(cards, (memo = new Map()));
  memo.set(key, out);
  return out;
}

/** what a container lays out, in order: a frame's / group's members, or the cards on the board itself in board order */
export function flowKids(cards: BoardItem[], flows: Flows, container: string): string[] {
  if (container === ROOT) return cards.filter((c) => flows.in.get(c.id) === ROOT && flows.placed.has(c.id)).map((c) => c.id);
  const box = cards.find((c) => c.id === container);
  return (box?.members ?? []).filter((id) => flows.in.get(id) === container && flows.placed.has(id));
}

/** take cards out of every group and frame (a group left empty goes). Works on a draft. */
export function release(cards: BoardItem[], ids: string[]) {
  const set = new Set(ids);
  for (const c of cards) if (c.members && isBox(c)) c.members = c.members.filter((m) => !set.has(m));
  for (let i = cards.length - 1; i >= 0; i--) { const g = cards[i]; if (g.kind === 'group' && !g.members?.length && !set.has(g.id)) cards.splice(i, 1); }
}

/** Put cards into a container (a frame, a group, or ROOT: the board itself), in its order before `before` (a card in
 *  it; unset or not there: at the end). They leave whatever held them. A container never goes into itself. Works on a
 *  draft: `cards` is changed in place (the board's own order is the order of the array). */
export function insertCards(cards: BoardItem[], ids: string[], container: string, before?: string) {
  const box = container === ROOT ? undefined : cards.find((c) => c.id === container && isBox(c));
  if (container !== ROOT && !box) return;
  const around = box ? new Set([box.id, ...holdersOf(box.id, holderMap(cards))]) : new Set<string>();
  const go = [...new Set(ids)].filter((id) => !around.has(id) && cards.some((c) => c.id === id));
  if (!go.length) return;
  const set = new Set(go);
  release(cards, go);
  if (box) {
    const m = (box.members ?? []).filter((x) => !set.has(x));
    const at = before && !set.has(before) ? m.indexOf(before) : -1;
    m.splice(at < 0 ? m.length : at, 0, ...go);
    box.members = m;
    return;
  }
  // the board itself: its order is that of the array
  const moving = go.map((id) => cards.find((c) => c.id === id)!);
  for (let i = cards.length - 1; i >= 0; i--) if (set.has(cards[i].id)) cards.splice(i, 1);
  const at = before && !set.has(before) ? cards.findIndex((c) => c.id === before) : -1;
  cards.splice(at < 0 ? cards.length : at, 0, ...moving);
}

/** the card after `id` in its container's order (none: it is the last), for putting something right after it */
export function nextInFlow(cards: BoardItem[], flows: Flows, id: string): string | undefined {
  const kids = flowKids(cards, flows, flows.in.get(id) ?? ROOT);
  const i = kids.indexOf(id);
  return i >= 0 ? kids[i + 1] : undefined;
}

/** the width new cards in a container take: the one most of the cards already laid out there have (none: undefined) */
export function siblingW(cards: BoardItem[], flows: Flows, container: string, skip?: ReadonlySet<string>): number | undefined {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const ws = flowKids(cards, flows, container).filter((id) => !skip?.has(id)).map((id) => byId.get(id)).filter((c): c is BoardItem => !!c && !isBox(c) && !(c.kind === 'ref' && (c.refView ?? 'index') === 'index')).map(wOf);
  if (!ws.length) return undefined;
  const n = new Map<number, number>();
  for (const w of ws) n.set(w, (n.get(w) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

/** Boards from before auto layout, once: each frame gets the layout that keeps how its cards were arranged (a column,
 *  a row, or rows wrapping in its width), and what is on a board or in a frame is put in the order it was seen in. */
export function flowBoards<P extends Pick<Project, 'plan'>>(p: P): P {
  if (p.plan?.flow) return p;
  const fix = (board: BoardItem[]): BoardItem[] => {
    const out = board.map((c) => ({ ...c, ...(c.members ? { members: [...c.members] } : {}) }));
    const holders = holderMap(out);
    const box = (c: BoardItem) => ({ x0: c.x, y0: c.y, x1: c.x + (c.kind === 'frame' ? c.w ?? FRAME_W : wOf(c)), y1: c.y + estH(c) });
    const kidsOf = (id: string) => out.filter((c) => (holders.get(c.id) ?? ROOT) === id);
    /** how cards were spread out: side by side, one under another, or both */
    const shape = (kids: BoardItem[]): BoardLayout => {
      let side = false, stack = false;
      const r = kids.map(box);
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
        const a = r[i], b = r[j];
        if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 10) side = true; else stack = true;
      }
      return side && stack ? 'wrap' : side ? 'h' : 'v';
    };
    const order = (kids: BoardItem[], l: BoardLayout) => [...kids].sort(l === 'h' ? (a, b) => a.x - b.x || a.y - b.y
      : l === 'wrap' ? (a, b) => Math.round(a.y / 40) - Math.round(b.y / 40) || a.x - b.x : (a, b) => a.y - b.y || a.x - b.x);
    const walk = (id: string, l: BoardLayout) => {
      for (const k of kidsOf(id)) {
        if (k.kind !== 'frame') continue;
        const mine = kidsOf(k.id);
        const want = mine.length > 1 ? shape(mine) : across(l);
        if (want !== across(l)) k.layout = want; else delete k.layout;
        if (want !== 'wrap') delete k.w; // a row or a column is as big as what is in it
        const now = k.layout ?? across(l);
        const held = new Set(mine.map((c) => c.id));
        k.members = [...order(mine, now).map((c) => c.id), ...(k.members ?? []).filter((m) => !held.has(m))];
        walk(k.id, now);
      }
    };
    walk(ROOT, 'h');
    const top = order(kidsOf(ROOT), 'h');
    const topSet = new Set(top.map((c) => c.id));
    return [...top, ...out.filter((c) => !topSet.has(c.id))];
  };
  const plan: Plan = { ...(p.plan ?? { boards: [] }), flow: 1 };
  plan.boards = (plan.boards ?? []).map((b) => (b?.board?.length ? { ...b, board: fix(b.board) } : b));
  if (plan.main?.board?.length) plan.main = { ...plan.main, board: fix(plan.main.board) };
  return { ...p, plan };
}

// ---- clipboard --------------------------------------------------------------------------------------------

export const CLIP_MIME = 'application/x-phantasma-cards';
export interface CardPack { app: 'phantasma-cards'; v: 1; cards: BoardItem[]; /** the board they were copied from */ board?: string }

/** a pack of cards; a group or frame always brings what is inside it (found in `all`) */
export function packCards(items: BoardItem[], all: BoardItem[] = items, board?: string): CardPack {
  const ids = new Set(withMembers(items.map((c) => c.id), all));
  const given = new Set(items.map((c) => c.id));
  const src = [...items, ...all.filter((c) => ids.has(c.id) && !given.has(c.id))];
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
  const holders = holderMap(pack.cards);
  const free = pack.cards.filter((c) => !holders.has(c.id));
  const { x0, y0 } = bbox(free.length ? free : pack.cards, hs);
  const byId = new Map(pack.cards.map((c) => [c.id, c]));
  return pack.cards.map((c) => {
    // what is in a frame keeps its place in it: only the outermost frame is snapped to the grid, the rest moves with it
    const frame = holdersOf(c.id, holders).reverse().map((h) => byId.get(h)!).find((h) => h.kind === 'frame');
    const a = frame ?? c;
    const n: BoardItem = { ...JSON.parse(JSON.stringify(c)), id: ids.get(c.id)!, x: snapTo(at.x + a.x - x0) + c.x - a.x, y: snapTo(at.y + a.y - y0) + c.y - a.y };
    delete n.slot;
    delete n.versions;
    delete n.pinned;
    delete n.page; // a copy is a plain card: the page stays with the card it was made from
    if (n.links) { n.links = n.links.map((l) => ids.get(l)).filter((l): l is string => !!l); if (!n.links.length) delete n.links; }
    if (n.members) n.members = n.members.map((l) => ids.get(l)).filter((l): l is string => !!l);
    return n;
  });
}

// ---- references -----------------------------------------------------------------------------------------------

/** the card a reference stands for, and the board it is on */
export function refTarget(p: Pick<Project, 'plan'>, ref: BoardItem['ref']): { card: BoardItem; board: string } | undefined {
  if (!ref) return undefined;
  const card = boardCards(p, ref.board).find((c) => c.id === ref.id);
  return card && card.kind !== 'ref' ? { card, board: ref.board } : undefined;
}

/** reference nodes for the packed cards (groups are skipped): numbered dots in a row from `at`. A reference to a reference points at the original. */
export function refCards(pack: CardPack, at: { x: number; y: number }, board: string): BoardItem[] {
  const src = pack.cards.filter((c) => !isBox(c));
  return src.map((c, i) => ({
    id: uid('b'), kind: 'ref', tags: [], x: snapTo(at.x + i * 40), y: snapTo(at.y), w: c.w,
    ref: c.kind === 'ref' && c.ref ? c.ref : { board: pack.board ?? board, id: c.id }, refView: 'index',
    ...(c.h ? { h: c.h } : {}), ...(c.kind === 'ref' && c.textSize ? { textSize: c.textSize } : {}),
    ...(c.frames ? { frames: { ...c.frames } } : {}), // a reference's resting video frames are its own, not shared with the source
  }));
}

/** each reference's number: its place among all references to the same card (boards in order) */
export function refNumbers(p: Pick<Project, 'plan'>): Map<string, number> {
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

/** cards placed by hand in the order they are read: row by row, a row being those that start above the middle of its first */
function inRows(cards: BoardItem[], box: (c: BoardItem) => { x: number; y: number; h: number }): BoardItem[] {
  const left = cards.map((c) => ({ c, r: box(c) })).sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
  const out: BoardItem[] = [];
  while (left.length) {
    const mid = left[0].r.y + left[0].r.h / 2, end = left.findIndex((k, i) => i > 0 && k.r.y >= mid);
    out.push(...left.splice(0, end < 0 ? left.length : end).sort((a, b) => a.r.x - b.r.x).map((k) => k.c));
  }
  return out;
}

/** What the full-screen viewer steps through from a card: the pictures and clips of the cards directly in the same frame
 *  or group (or on the board itself), in the order they are laid out, then those of the cards placed by hand there. One
 *  that several of the cards have is in the list once. `box`: where a card is drawn. */
export function picsBeside(p: Pick<Project, 'plan'>, cards: BoardItem[], flows: Flows, id: string, box: (c: BoardItem) => { x: number; y: number; h: number }): string[] {
  const container = flows.in.get(id);
  if (container === undefined) return [];
  // (a reference shows the pictures of its card, or none while it is a dot)
  const pics = (c: BoardItem) => (isBox(c) ? [] : c.kind !== 'ref' ? cardImages(c) : (c.refView ?? 'index') === 'index' ? [] : cardImages(refTarget(p, c.ref)?.card ?? {}));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const laid = flowKids(cards, flows, container).map((k) => byId.get(k)!), set = new Set(laid);
  const rest = cards.filter((c) => flows.in.get(c.id) === container && !set.has(c) && pics(c).length);
  return [...new Set([...laid, ...inRows(rest, box)].flatMap(pics))];
}

/** a card that is nothing but pictures (#tags aside) */
export const pictureOnly = (b: Pick<BoardItem, 'kind' | 'text' | 'image'>) =>
  !isBox(b) && !['ref', 'media'].includes(b.kind) && cardImages(b).length > 0 && !cardFiles(b).some(isAudioSrc) && segments(b.text ?? '').every((s) => s.t === 'img' || s.t === 'tag' || (s.t === 'text' && !s.v.trim()));

/** a picture card goes to the clipboard as the picture itself; the cards ride along in the HTML flavour, so pasting here still gives cards */
export const pictureHtml = (src: string, pack: CardPack) => `<img src="${src}" alt="" data-phantasma-cards="${encodeURIComponent(JSON.stringify(pack))}">`;
export function packFromHtml(html: string | undefined | null): CardPack | null {
  const raw = /data-phantasma-cards="([^"]*)"/.exec(html ?? '')?.[1];
  if (!raw) return null;
  try { return parsePack(decodeURIComponent(raw)); } catch { return null; }
}

/** the system clipboard's plain-text rendering of cards */
export const cardsAsText = (items: BoardItem[]) =>
  items.map((b) => [b.title, b.text, b.image ? `![](${b.image})` : ''].filter((x) => x && String(x).trim()).join('\n')).join('\n\n');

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
  const linked = outgoing(b, cards).map((id) => cards.find((x) => x.id === id)!).filter((c) => c && !isBox(c));
  const one = (s: string) => s.replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
  const parts: string[] = [];
  const action = one(promptText(ownText(b)));
  if (action) parts.push(action + '.');
  if (b.camera?.trim()) parts.push(`Camera: ${one(b.camera)}.`);
  const used: BoardItem[] = [];
  for (const c of linked) {
    const t = one(promptText(ownText(c)));
    if (!t) continue;
    used.push(c);
    parts.push(`${c.title?.trim() ? `${c.title.trim()}: ` : ''}${t}.`);
  }
  const refs: PromptParts['refs'] = [];
  for (const c of [b, ...linked]) for (const src of cardFiles(c)) if (!refs.some((r) => r.src === src)) refs.push({ src, from: c === b ? 'this card' : cardLabel(c) });
  return { prompt: parts.join(' '), refs, used };
}

export const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

// ---- the plan timeline: the song blocked out into sections ------------------------------------------------------
// Sections are cards (`plan.timeline.board`, opened as the pseudo-board TIMELINE) that tile the whole song: each starts
// where the one before it ends, the first at 0, the last ends with the song. `slot.start` is the truth; `slot.dur` is kept
// in step by `tileSections`. Boards hold references to them (their in / out / length show on the card, read-only).

export const TIMELINE = 'timeline';
/** drag data: sections dragged from the plan timeline onto a board (`{ ids }`) */
export const SECTIONS_MIME = 'application/x-mv-plan-sections';
/** the shortest a section can be (s) */
export const SECTION_MIN = 0.2;
export interface Section { card: BoardItem; start: number; end: number; /** 0-based, in time order */ i: number }

/** where the song ends (an empty project still gets half a minute to block out) */
export const songEnd = (p: Pick<Project, 'duration'>) => (p.duration > 0 ? p.duration : 30);

/** the sections in time order, with their spans (tolerates cards without a slot: they are skipped) */
export function sectionsOf(p: Pick<Project, 'plan' | 'duration'>): Section[] {
  const end = songEnd(p);
  const cards = (p.plan?.timeline?.board ?? NO_CARDS).filter((c) => c && c.slot && Number.isFinite(c.slot.start));
  const sorted = [...cards].sort((a, b) => a.slot!.start - b.slot!.start);
  return sorted.map((card, i) => ({ card, i, start: i === 0 ? 0 : card.slot!.start, end: i < sorted.length - 1 ? sorted[i + 1].slot!.start : Math.max(end, card.slot!.start + SECTION_MIN) }));
}

/** the section a reference card stands for, if it stands for one */
export function sectionOfRef(p: Pick<Project, 'plan' | 'duration'>, ref: BoardItem['ref']): Section | undefined {
  return ref?.board === TIMELINE ? sectionsOf(p).find((s) => s.card.id === ref.id) : undefined;
}

// ---- blocks: a section of the plan timeline as a frame on a board ------------------------------------------------
// A block is a frame (`kind: 'frame'`) with `ref` naming its section. What is put in it is planned for that stretch of
// the song: its pictures and clips are candidates for the editor timeline there (editor/plan/blocks.ts).

/** a block: a frame standing for a section of the plan timeline */
export const isBlock = (c: Pick<BoardItem, 'kind' | 'ref'>) => c.kind === 'frame' && c.ref?.board === TIMELINE;

export type Status = 'todo' | 'done';
export const statusOf = (b: Pick<BoardItem, 'status'>): Status | undefined => (b.status === 'todo' || b.status === 'done' ? b.status : undefined);
/** what one more press makes of them: none → to do → done → none. Several move together: the one least far along moves on, the others join it. */
export const nextStatus = (now: (Status | undefined)[]): Status | undefined => (now.some((s) => !s) ? 'todo' : now.includes('todo') ? 'done' : undefined);
/** a new block's size; one drawn from an older reference card starts as wide as that card was, and short */
export const BLOCK_W = 480, BLOCK_H = 160;

/** A block holds what is put in it: it grows (right and down) to take in the cards directly in it, and one dropped
 *  above or left of it is moved in. Sizes are estimates (`hs`, `ws`: measured ones). Works on a draft. */
export function fitBlock(cards: BoardItem[], id: string, hs: Map<string, number> = new Map(), ws: Map<string, number> = new Map()) {
  const f = cards.find((c) => c.id === id);
  if (!f || !isBlock(f) || f.layout !== 'free') return; // a block with auto layout is as big as what is in it
  const kids = cards.filter((c) => c.id !== id && f.members?.includes(c.id));
  if (!kids.length) return;
  for (const k of kids) {
    const dx = Math.max(0, f.x + GRID / 2 - k.x), dy = Math.max(0, f.y + GRID / 2 - k.y);
    if (dx || dy) shiftCards(cards, [k.id], dx && Math.ceil(dx / GRID) * GRID, dy && Math.ceil(dy / GRID) * GRID);
  }
  const bb = bbox(kids, hs, ws);
  f.w = Math.max(f.w ?? FRAME_W, Math.ceil((bb.x1 - f.x + GRID / 2) / GRID) * GRID);
  f.h = Math.max(f.h ?? FRAME_H, Math.ceil((bb.y1 - f.y + GRID / 2) / GRID) * GRID);
}

/** Section references from before blocks were frames become blocks, in place, as wide as they were and as short as a
 *  frame can be (they grow as cards are put in them). A reference that was grouped with cards takes the group's place
 *  and holds what was in it: the one card directly, several still as their group. Returns the same project when there
 *  is nothing to change. */
export function blocksAsFrames<P extends Pick<Project, 'plan'>>(p: P): P {
  const old = (c: BoardItem | undefined) => !!c && c.kind === 'ref' && c.ref?.board === TIMELINE;
  // a block can't be in a group (groups lay out cards only): one that ended up in one is mended the same way
  const grouped = (board: BoardItem[]) => { const g = new Set(board.flatMap((c) => (c?.kind === 'group' ? c.members ?? [] : []))); return (c: BoardItem | undefined) => !!c && isBlock(c) && g.has(c.id); };
  const needs = (board: BoardItem[]) => { const inGroup = grouped(board); return board.some((c) => old(c) || inGroup(c)); };
  const fix = (board: BoardItem[]): BoardItem[] => {
    const inGroup = grouped(board);
    const out = board.map((c) => ({ ...c, ...(c.members ? { members: [...c.members] } : {}) }));
    const byId = new Map(out.map((c) => [c.id, c]));
    const gone = new Set<string>();
    // a card's height, counting its line breaks (estH does not)
    const tall = (c: BoardItem) => {
      if (c.kind === 'frame') return c.h ?? FRAME_H;
      if (c.h && showsText(c)) return c.h;
      const w = wOf(c), per = Math.max(12, (w - 20) / 6.2);
      const lines = (plainText(c.text) || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0);
      return 40 + (c.title ? 18 : 0) + lines * 15 + cardImages(c).length * Math.round(w * 0.62);
    };
    for (const c of out) {
      const was = old(c);
      if (!was && !inGroup(c)) continue;
      if (was) {
        delete c.refView;
        c.kind = 'frame';
        c.members = [];
        c.w = Math.max(FRAME_MIN_W, snapTo(c.w ?? CARD_W));
        c.h = FRAME_MIN_H;
      }
      const g = out.find((x) => x.kind === 'group' && x.members?.includes(c.id));
      if (!g) { c.y += GRID; continue; }
      g.members = g.members!.filter((m) => m !== c.id && !old(byId.get(m)) && !isBlock(byId.get(m) ?? { kind: 'note' }));
      const kids = g.members.map((m) => byId.get(m)).filter((k): k is BoardItem => !!k);
      c.x = g.x; c.y = g.y + GRID;
      // the group's place in a frame goes to the block
      for (const f of out) if (f.kind === 'frame' && f !== c && f.members?.includes(g.id)) f.members = f.members.map((m) => (m === g.id ? c.id : m));
      if (kids.length === 1) {
        const k = kids[0];
        k.x = c.x + GRID; k.y = c.y + GRID;
        c.members = [...(c.members ?? []), k.id];
        gone.add(g.id);
        c.w = Math.max(c.w ?? FRAME_MIN_W, snapTo(wOf(k) + GRID * 2));
        c.h = Math.max(c.h ?? FRAME_MIN_H, Math.ceil((tall(k) + GRID * 2) / GRID) * GRID);
      } else if (kids.length) {
        g.x = c.x + GRID; g.y = c.y + GRID;
        c.members = [...(c.members ?? []), g.id];
        const v = (g.layout ?? 'v') === 'v';
        const gw = v ? Math.max(...kids.map(wOf)) : g.layout === 'wrap' ? g.w ?? GROUP_W : kids.reduce((n, k) => n + wOf(k) + GRID / 2, 0);
        const gh = v ? kids.reduce((n, k) => n + tall(k) + GRID / 2, 0) : Math.max(...kids.map(tall));
        c.w = Math.max(c.w ?? FRAME_MIN_W, snapTo(gw + GRID * 3));
        c.h = Math.max(c.h ?? FRAME_MIN_H, Math.ceil((gh + GRID * 3) / GRID) * GRID);
      } else gone.add(g.id);
    }
    return gone.size ? out.filter((c) => !gone.has(c.id)) : out;
  };
  let out = p;
  const main = p.plan?.main?.board;
  if (Array.isArray(main) && needs(main)) out = { ...out, plan: { ...out.plan!, main: { ...out.plan!.main!, board: fix(main) } } };
  const boards = out.plan?.boards;
  if (Array.isArray(boards) && boards.some((b) => Array.isArray(b?.board) && needs(b.board))) {
    out = { ...out, plan: { ...out.plan!, boards: boards.map((b) => (Array.isArray(b?.board) && needs(b.board) ? { ...b, board: fix(b.board) } : b)) } };
  }
  return out;
}

/** the colours sections get by themselves: distinct hues that read on the dark UI */
export const SECTION_COLORS = ['#e0625c', '#e8973f', '#d9c543', '#7cc35a', '#3dbf9c', '#46ade0', '#6b83ec', '#9d72e6', '#dc62b0', '#b08968'];
/** a section's colour (one without its own yet: from its place, until the next edit gives it one) */
export const sectionColor = (s: Pick<Section, 'card' | 'i'>) => s.card.color ?? SECTION_COLORS[s.i % SECTION_COLORS.length];

/** a palette colour unlike the neighbours', the least used one first (then in palette order) */
function freshColor(board: BoardItem[], i: number): string {
  const near = new Set([board[i - 1]?.color, board[i + 1]?.color, board[i - 2]?.color, board[i + 2]?.color]);
  const used = new Map<string, number>();
  for (const c of board) if (c.color) used.set(c.color, (used.get(c.color) ?? 0) + 1);
  const pool = SECTION_COLORS.filter((c) => !near.has(c));
  return (pool.length ? pool : SECTION_COLORS).reduce((best, c) => ((used.get(c) ?? 0) < (used.get(best) ?? 0) ? c : best));
}

/** keep the sections tiling [0, end): sorted, first at 0, each running to the next, the last to the song's end; every
 *  section gets a colour of its own (new ones one their neighbours don't have). Works on a draft. */
export function tileSections(board: BoardItem[], end: number) {
  for (let i = board.length - 1; i >= 0; i--) if (!board[i]?.slot || !Number.isFinite(board[i].slot!.start)) board.splice(i, 1);
  board.sort((a, b) => a.slot!.start - b.slot!.start);
  board.forEach((c, i) => {
    const start = i === 0 ? 0 : +c.slot!.start.toFixed(3);
    const next = i < board.length - 1 ? board[i + 1].slot!.start : Math.max(end, start + SECTION_MIN);
    c.slot = { start, dur: +Math.max(SECTION_MIN, next - start).toFixed(3), lane: 0 };
  });
  board.forEach((c, i) => { if (!c.color) c.color = freshColor(board, i); });
}

/** a fresh section card from `start` */
export const sectionCard = (start: number, title?: string): BoardItem => ({ id: uid('b'), kind: 'note', tags: [], x: 0, y: 0, ...(title ? { title } : {}), slot: { start, dur: 0, lane: 0 } });

/** split the section under `t` in two (an unsplit song becomes its first section first). Returns the new right-hand section's id, or null when `t` is too close to an edge. Works on a draft. */
export function splitSections(board: BoardItem[], t: number, end: number): string | null {
  if (!board.length) board.push(sectionCard(0));
  tileSections(board, end);
  const at = +t.toFixed(3);
  const s = board.find((c) => c.slot!.start < at && c.slot!.start + c.slot!.dur > at);
  if (!s || at - s.slot!.start < SECTION_MIN || s.slot!.start + s.slot!.dur - at < SECTION_MIN) return null;
  const n = sectionCard(at);
  board.push(n);
  tileSections(board, end);
  return n.id;
}

/** drop sections: each one's time goes to the section before it (the first one's to the one after). Works on a draft. */
export function mergeSections(board: BoardItem[], ids: string[], end: number) {
  const gone = new Set(ids);
  for (let i = board.length - 1; i >= 0; i--) if (gone.has(board[i].id)) board.splice(i, 1);
  tileSections(board, end);
}

/** the bounds a boundary (the start of section `i`, i ≥ 1) can move within */
export const boundaryRange = (secs: Section[], i: number): [number, number] => [secs[i - 1].start + SECTION_MIN, secs[i].end - SECTION_MIN];

// ---- layout ------------------------------------------------------------------------------------------------

export const KIND_LABEL: Record<BoardKind, string> = {
  idea: 'idea', note: 'note', lyric: 'lyric', media: 'footage', section: 'section', style: 'style', theme: 'theme',
  reference: 'reference', question: 'question', image: 'image', character: 'character', location: 'location', shot: 'shot', group: 'group', ref: 'reference', frame: 'frame',
};
export const KIND_ORDER: BoardKind[] = ['frame', 'group', 'section', 'shot', 'character', 'location', 'style', 'idea', 'theme', 'reference', 'question', 'note', 'lyric', 'image', 'media'];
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
