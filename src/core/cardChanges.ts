// What changed on the Plan's cards, for the change log (editor/plan/changeLog.ts keeps it, server/planApi.ts stores it, agents read it
// with plan_get_changes): the difference between two states of the boards, card by card, in what a card says, shows and was marked.
// Where cards are and how big they are drawn is not in it. Pure (no React / DOM).
import { shotsText } from './shots';
import { cardLabel } from './lyricBoard';
import { boardsOf, cardFiles, plainText } from './plan';
import type { BoardItem, Project } from './types';

export type ChangedBy = 'person' | 'agent' | 'app';
export interface CardChange {
  /** ms since 1970 */
  at: number;
  /** the person, an AI (the Plan chat or an outside agent), or the editor itself (a result arriving) */
  by: ChangedBy;
  board: string;
  card: string;
  /** what to call the card (it may be gone by the time this is read) */
  name: string;
  what: 'added' | 'removed' | 'changed';
  /** the fields that changed: what each was, and what it is (absent: nothing) */
  was: Record<string, string>;
  now: Record<string, string>;
  /** the reason an agent gave */
  why?: string;
}

/** the log keeps what was said in full: this only stops a runaway text */
const clip = (s: string, n = 20_000) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const base = (src: string) => src.split('/').pop() ?? src;
/** the fields the log follows, as words. Pictures go by file name: filing one in another folder is not a change */
function fields(c: BoardItem): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: string | undefined) => { if (v?.trim()) out[k] = clip(v.trim()); };
  put('title', c.title);
  put('text', plainText(c.text));
  put('pictures', cardFiles(c).map(base).join(', '));
  put('verdict', c.verdict && `${c.verdict}${c.verdictFrom ? ' (taken over from the picture it was cut from)' : ''}`);
  put('shots', shotsText(c));
  put('status', c.status);
  put('tags', Array.isArray(c.tags) ? c.tags.join(', ') : '');
  put('meta', c.meta && Object.entries(c.meta).map(([k, v]) => `${k}: ${v}`).join('; '));
  put('links', c.links?.join(', '));
  put('waiting', c.proposal ? 'a proposed generation' : c.gen ? (c.gen.error ? `a generation that failed: ${c.gen.error}` : 'a generation') : undefined);
  return out;
}
/** the fields only the person changes: whoever's edit they came in */
const PERSONS = ['verdict', 'shots'];

const cardsIn = (p: Pick<Project, 'plan'>) => new Map(boardsOf(p).map((b) => [b.id, b.board]));

/** the cards that differ between two states of the project: as they were and as they are. What has not changed is the same object in both, so this is quick */
export function changedCards(a: Pick<Project, 'plan'>, b: Pick<Project, 'plan'>): { board: string; id: string; was?: BoardItem; now?: BoardItem }[] {
  if (a.plan === b.plan) return [];
  const A = cardsIn(a), B = cardsIn(b);
  const out: { board: string; id: string; was?: BoardItem; now?: BoardItem }[] = [];
  for (const board of new Set([...A.keys(), ...B.keys()])) {
    const x = A.get(board), y = B.get(board);
    if (x === y) continue;
    const was = new Map((x ?? []).map((c) => [c.id, c])), now = new Map((y ?? []).map((c) => [c.id, c]));
    for (const id of new Set([...was.keys(), ...now.keys()])) if (was.get(id) !== now.get(id)) out.push({ board, id, was: was.get(id), now: now.get(id) });
  }
  return out;
}

/** one card's change, in words; null: nothing the log follows */
export function changeOf(c: { board: string; id: string; was?: BoardItem; now?: BoardItem }, by: ChangedBy, at: number): CardChange | null {
  if (!c.was && !c.now) return null;
  const a = c.was ? fields(c.was) : {}, b = c.now ? fields(c.now) : {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
  const what = !c.was ? 'added' : !c.now ? 'removed' : 'changed';
  if (what === 'changed' && !keys.length) return null;
  const pick = (o: Record<string, string>) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  const mine = what === 'changed' && keys.some((k) => PERSONS.includes(k)) && !(c.now?.verdictFrom && !keys.includes('shots'));
  return { at, by: mine ? 'person' : by, board: c.board, card: c.id, name: clip(cardLabel(c.now ?? c.was!), 60), what, was: pick(a), now: pick(b) };
}

/** `since` as an agent gives it: a time (ISO, or ms since 1970) or how long ago ("45m", "2h", "3d"); undefined: not given */
export function sinceOf(v: unknown, now: number): number | undefined {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!s) return undefined;
  const ago = /^(\d+(?:\.\d+)?)\s*(m|min|h|d)$/i.exec(s);
  if (ago) return now - Number(ago[1]) * { m: 60e3, min: 60e3, h: 3600e3, d: 86400e3 }[ago[2].toLowerCase() as 'm']!;
  const t = /^\d{12,}$/.test(s) ? Number(s) : Date.parse(s);
  if (!Number.isFinite(t)) throw new Error(`since is a time ("2026-01-31T14:00:00Z") or how long ago ("45m", "2h", "3d"), not "${s}"`);
  return t;
}

export interface CardSummary { board: string; card: string; name: string; what: CardChange['what']; by: ChangedBy[]; at: number; was: Record<string, string>; now: Record<string, string>; why?: string }
/** the log card by card, the last changed first: from how each card was before the first of these changes to how it was after the last. What
 *  came and went again in between is not in it */
export function summarise(log: CardChange[]): CardSummary[] {
  const by = new Map<string, CardChange[]>();
  for (const e of [...log].sort((a, b) => a.at - b.at)) { const k = `${e.board}/${e.card}`; by.get(k)?.push(e) ?? by.set(k, [e]); }
  const out: CardSummary[] = [];
  for (const list of by.values()) {
    const first = list[0], last = list[list.length - 1];
    const born = first.what === 'added', gone = last.what === 'removed';
    if (born && gone) continue;
    const was: Record<string, string> = {}, now: Record<string, string> = {};
    for (const k of new Set(list.flatMap((e) => [...Object.keys(e.was), ...Object.keys(e.now)]))) {
      const touched = list.filter((e) => k in e.was || k in e.now);
      const a = touched[0].was[k], b = touched[touched.length - 1].now[k];
      if (a === b) continue;
      if (a !== undefined) was[k] = a;
      if (b !== undefined) now[k] = b;
    }
    const what = born ? 'added' : gone ? 'removed' : 'changed';
    if (what === 'changed' && !Object.keys(was).length && !Object.keys(now).length) continue;
    const why = [...new Set(list.flatMap((e) => e.why ?? []))].join('; ');
    out.push({ board: first.board, card: first.card, name: last.name, what, by: [...new Set(list.map((e) => e.by))], at: last.at, was, now, ...(why ? { why } : {}) });
  }
  return out.sort((a, b) => b.at - a.at);
}
