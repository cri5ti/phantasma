// What an AI did to the boards that the person has not looked at yet, card by card: a card it added, one it changed (with the words as they
// were), a result that arrived. Fed by the change log's reading of the store (editor/plan/news.ts). Pure.
import { cardFiles, isBox, plainText } from './plan';
import type { ChangedBy } from './cardChanges';
import type { BoardItem } from './types';

export interface CardNews {
  /** ms since 1970: the last of it */
  at: number;
  what: 'added' | 'changed' | 'result';
  /** a changed card: what it said when the person last saw it, of what has changed since (`''`: nothing) */
  was?: { title?: string; text?: string; meta?: string };
  /** its pictures are others */
  pics?: boolean;
  /** the reason given for the change, in a few words */
  why?: string;
}
/** board → card → what is new on it */
export type News = Record<string, Record<string, CardNews>>;

export const metaText = (c: Pick<BoardItem, 'meta'>) => Object.entries(c.meta ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');
const said = (c: BoardItem) => ({ title: c.title?.trim() ?? '', text: plainText(c.text).trim(), meta: metaText(c), pics: cardFiles(c).map((f) => f.split('/').pop()).join('|') });
const marks = (c: BoardItem) => JSON.stringify([c.verdict, c.verdictFrom, c.shots, c.status]);

/** what is new on a card after one more change to it: `undefined` nothing is (any more) */
export function newsAfter(had: CardNews | undefined, c: { was?: BoardItem; now?: BoardItem }, by: ChangedBy, at: number, why?: string): CardNews | undefined {
  const { was, now } = c;
  if (!now) return undefined;
  if (isBox(now) || now.kind === 'ref') return undefined;
  const b = said(now), a = was ? said(was) : undefined;
  const words = !a || a.title !== b.title || a.text !== b.text || a.meta !== b.meta || a.pics !== b.pics;
  // what the person wrote, judged or marked they have seen
  if (by === 'person') return words || (was && marks(was) !== marks(now)) ? undefined : had;
  if (was && marks(was) !== marks(now) && !now.verdictFrom) return undefined;
  if (now.proposal || now.gen) return had?.what === 'result' ? undefined : had; // (that it waits is said on the card, and counted on its own)
  if (was?.gen || was?.proposal) return b.pics || b.text ? { at, what: 'result' } : had;
  if (by === 'app') return had; // the editor's own upkeep
  if (!a) return { at, what: 'added', ...(why ? { why } : {}) };
  if (!words) return had;
  if (had && had.what !== 'changed') return { ...had, at, ...(why ? { why } : {}) };
  const old = { ...had?.was };
  for (const k of ['title', 'text', 'meta'] as const) { if (a[k] !== b[k]) old[k] ??= a[k]; if (old[k] === b[k]) delete old[k]; }
  const pics = had?.pics || a.pics !== b.pics;
  if (!Object.keys(old).length && !pics) return undefined; // back to what it was
  const reason = why ?? had?.why;
  return { at, what: 'changed', was: old, ...(pics ? { pics: true } : {}), ...(reason ? { why: reason } : {}) };
}

/** news as it was stored, less what can't be read */
export function readNews(v: unknown): News {
  const out: News = {};
  if (!v || typeof v !== 'object') return out;
  for (const [board, list] of Object.entries(v)) {
    if (!list || typeof list !== 'object') continue;
    for (const [id, n] of Object.entries(list as Record<string, CardNews>)) {
      if (!n || typeof n !== 'object' || !Number.isFinite(n.at) || !['added', 'changed', 'result'].includes(n.what)) continue;
      const was = n.was && typeof n.was === 'object' ? Object.fromEntries(Object.entries(n.was).filter(([, s]) => typeof s === 'string')) : undefined;
      (out[board] ??= {})[id] = { at: n.at, what: n.what, ...(was ? { was } : {}), ...(n.pics ? { pics: true } : {}), ...(typeof n.why === 'string' ? { why: n.why } : {}) };
    }
  }
  return out;
}
