// Lyrics: the version graph (git-like history of the sheet) and the AI board (notes about ideas, styles, themes).
// Pure functions, shared by the editor and the server.
import type { BoardItem, BoardKind } from './types';

// ---- version graph ----------------------------------------------------------------------------------

export interface VNode { id: string; parent?: string | null; at: string; source?: string }
export interface VLaid { id: string; row: number; lane: number; parent: string | null; /** how many children, branch points have > 1 */ kids: number }

/**
 * Lay versions out like a git graph: newest on top (row 0), one lane per branch. A version continues its parent's
 * lane when it is the parent's first child; later children start a new lane (a fork). Roots start their own lane.
 * `hide` drops nodes (e.g. autosaves) — their children attach to the nearest shown ancestor.
 */
export function layoutVersions(all: VNode[], hide: (v: VNode) => boolean = () => false): { nodes: VLaid[]; lanes: number } {
  const byId = new Map(all.map((v) => [v.id, v]));
  const shown = all.filter((v) => !hide(v));
  const ok = new Set(shown.map((v) => v.id));
  const effParent = (v: VNode): string | null => {
    let p = v.parent ?? null;
    for (let guard = 0; p && !ok.has(p) && guard < 1000; guard++) p = byId.get(p)?.parent ?? null;
    return p && ok.has(p) ? p : null;
  };
  const asc = [...shown].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const lane = new Map<string, number>();
  const kids = new Map<string, number>();
  let lanes = 0;
  for (const v of asc) {
    const p = effParent(v);
    const n = p ? kids.get(p) ?? 0 : 0;
    if (p && n === 0 && lane.has(p)) lane.set(v.id, lane.get(p)!);
    else lane.set(v.id, lanes++);
    if (p) kids.set(p, n + 1);
  }
  const nodes = asc.map((v, i) => ({ id: v.id, row: asc.length - 1 - i, lane: lane.get(v.id)!, parent: effParent(v), kids: kids.get(v.id) ?? 0 }));
  return { nodes: nodes.reverse(), lanes: Math.max(1, lanes) };
}

/** versions saved before the graph existed have no parent field: chain them by time so old history reads as a line */
export function chainLegacy<T extends { id: string; at: string; parent?: string | null }>(vs: T[]): T[] {
  const asc = [...vs].sort((a, b) => a.at.localeCompare(b.at));
  let prev: string | null = null;
  const fixed = new Map<string, string | null>();
  for (const v of asc) { fixed.set(v.id, v.parent === undefined ? prev : v.parent); prev = v.id; }
  return vs.map((v) => (v.parent === undefined ? { ...v, parent: fixed.get(v.id) ?? null } : v));
}

// ---- idea board cards (shared by the storyboard and the lyrics stage) -------------------------------

/** the card kinds that hold text the AI can write */
export const TEXT_KINDS: BoardKind[] = ['idea', 'note', 'lyric', 'style', 'theme', 'reference', 'question'];
export const KIND_COLORS: Record<BoardKind, string> = {
  idea: '#5b8cff', note: '#ffc14d', lyric: '#ff6b9a', style: '#b48cff', theme: '#3ddc97', reference: '#4dd4ff', question: '#ff8a4d',
  stock: '#8d96ad', media: '#8d96ad', section: '#e0a040',
};

/** what the AI can be asked to produce: each has its own angle so results differ in kind, not just wording */
export interface GenType { kind: BoardKind; id: string; label: string; hint: string; ask: string }
export const GEN_TYPES: GenType[] = [
  { id: 'visual', kind: 'idea', label: 'Visual ideas', hint: 'motifs, shots, lighting, transitions', ask: 'concrete, filmable visual ideas for the music video: motifs, signature shots, colour and lighting treatments, transitions' },
  { id: 'lyric-idea', kind: 'idea', label: 'Lyric directions', hint: 'hooks, images, twists, structure', ask: 'songwriting directions: a hook, an image, a narrative twist, a structural move, a point of view — not finished lyrics' },
  { id: 'theme', kind: 'theme', label: 'Themes & meaning', hint: 'what it is about, arc, motifs', ask: 'themes and meanings the song could carry: the emotional arc, a central metaphor, recurring motifs, what is left unsaid' },
  { id: 'style', kind: 'style', label: 'Styles', hint: 'genre, voice, production', ask: 'music style prompts for an AI music generator: genre, vocal character, instruments, tempo feel, production — each written so it can be pasted as the style prompt as is' },
  { id: 'reference', kind: 'reference', label: 'References', hint: 'songs, films, books to borrow from', ask: 'references (songs, artists, films, books, paintings) with what exactly to borrow from each: a feeling, a structure, a sound, a shot' },
  { id: 'lines', kind: 'lyric', label: 'Lyric lines', hint: 'candidate lines or couplets', ask: 'candidate lyric lines or couplets that fit the song (singable, with the existing meter in mind); one card per candidate' },
  { id: 'question', kind: 'question', label: 'Open questions', hint: 'decisions worth making', ask: 'open creative questions the author should decide, each with the tradeoff in one line' },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** the name a card is referred to by: its title, else the start of its text */
export function cardLabel(b: Pick<BoardItem, 'title' | 'text' | 'kind' | 'media' | 'stock'>): string {
  if (b.title?.trim()) return b.title.trim();
  const t = (b.text ?? '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 40 ? t.slice(0, 38).replace(/\s\S*$/, '') + '…' : t;
  return b.kind === 'media' ? `footage ${b.media}` : b.stock ? `${b.stock.provider} ${b.stock.id}` : b.kind;
}

/** `[[label]]` mentions in the text of a card, resolved to card ids */
export function mentions(b: Pick<BoardItem, 'text'>, cards: BoardItem[]): string[] {
  const out: string[] = [];
  for (const m of (b.text ?? '').matchAll(/\[\[([^\]\n]{1,80})\]\]/g)) {
    const t = cards.find((x) => norm(cardLabel(x)) === norm(m[1]));
    if (t && !out.includes(t.id)) out.push(t.id);
  }
  return out;
}

/** every card this one points at: explicit links and [[mentions]] */
export function outgoing(b: BoardItem, cards: BoardItem[]): string[] {
  const ids = new Set(cards.map((x) => x.id));
  return [...new Set([...(b.links ?? []), ...mentions(b, cards)])].filter((id) => id !== b.id && ids.has(id));
}

/** undirected link pairs (for drawing) */
export function edges(cards: BoardItem[]): [string, string][] {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const b of cards) for (const t of outgoing(b, cards)) { const k = [b.id, t].sort().join('|'); if (!seen.has(k)) { seen.add(k); out.push([b.id, t]); } }
  return out;
}

/** `@[label]` mentions in a chat message, resolved to cards */
export function atMentions(text: string, cards: BoardItem[]): BoardItem[] {
  const out: BoardItem[] = [];
  for (const m of text.matchAll(/@\[([^\]\n]{1,80})\]/g)) {
    const c = cards.find((x) => norm(cardLabel(x)) === norm(m[1]));
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/** a card as text for the model */
export function cardText(b: BoardItem, cards: BoardItem[] = [], full = true): string {
  const links = outgoing(b, cards).map((id) => cardLabel(cards.find((x) => x.id === id)!));
  const head = `[${b.id}] ${b.kind}: ${cardLabel(b)}${b.tags.length ? ` {${b.tags.join(', ')}}` : ''}${b.pinned ? ' ★' : ''}${links.length ? ` → ${links.join('; ')}` : ''}`;
  const body = (b.text ?? '').trim();
  if (!body || body === cardLabel(b)) return head;
  return full ? `${head}\n${body.split('\n').map((l) => `    ${l}`).join('\n')}` : `${head} — ${body.replace(/\s+/g, ' ').slice(0, 120)}`;
}

/** the board as a digest for the model (text cards only), newest-pinned first */
export function boardText(cards: BoardItem[], full: string[] = [], max = 80): string {
  const t = cards.filter((b) => TEXT_KINDS.includes(b.kind) && (b.text ?? b.title ?? '').trim());
  if (!t.length) return '(the board is empty)';
  return [...t].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).slice(0, max).map((b) => `- ${cardText(b, cards, full.includes(b.id) || !!b.pinned)}`).join('\n');
}
