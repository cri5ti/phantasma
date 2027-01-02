// What the AI did that the person has not looked at yet (core/boardNews.ts says what counts). The change log hands over every change to the
// boards as it happens; the server keeps the list (_phantasma/news.json), so that it is still there tomorrow. A card is seen once it was
// selected and left again, judged, or written on. With an older server the list lasts as long as the page.
import { useSyncExternalStore } from 'react';
import { newsAfter, readNews, type CardNews, type News } from '../../core/boardNews';
import type { ChangedBy } from '../../core/cardChanges';
import { boardCards } from '../../core/plan';
import type { BoardItem, Project } from '../../core/types';

const NONE: Record<string, CardNews> = {};
let news: News = {};
const subs = new Set<() => void>();
/** what the server does not know yet: board → card → its news, or null: seen */
let unsent: Record<string, Record<string, CardNews | null>> = {};
let timer: ReturnType<typeof setTimeout> | undefined;

function put(board: string, card: string, n: CardNews | undefined) {
  const list = { ...news[board] };
  if (n) list[card] = n; else delete list[card];
  news = { ...news, [board]: list };
  (unsent[board] ??= {})[card] = n ?? null;
}
function changed() {
  subs.forEach((f) => f());
  clearTimeout(timer);
  timer = setTimeout(send, 600);
}
async function send() {
  const batch = unsent;
  if (!Object.keys(batch).length) return;
  unsent = {};
  const r = await fetch('api/plan/news', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ patch: batch }) }).catch(() => null);
  if (!r?.ok) for (const [b, l] of Object.entries(batch)) unsent[b] = { ...l, ...unsent[b] }; // (sent again with the next)
}

/** why the next change to these cards is made, in a few words (an agent's `why`) */
const reasons = new Map<string, { why: string; at: number }>();
export const sayWhy = (board: string, card: string, why: string) => { if (why.trim()) reasons.set(`${board}/${card}`, { why: why.trim().slice(0, 200), at: Date.now() }); };
export const whyOf = (board: string, card: string): string | undefined => { const r = reasons.get(`${board}/${card}`); return r && Date.now() - r.at < 5000 ? r.why : undefined; };

const sameCard = (a: BoardItem, b: BoardItem) => a.title === b.title && a.text === b.text && a.image === b.image && a.source?.job === b.source?.job;
/** every change to the boards, as it is made (changeLog.ts) */
export function feedNews(list: { board: string; id: string; was?: BoardItem; now?: BoardItem }[], by: ChangedBy, at: number) {
  let any = false;
  const left = list.filter((c) => c.was && !c.now);
  for (const c of list) {
    const had = news[c.board]?.[c.id];
    if (by === 'person' && !had && (c.was || !left.length)) continue;
    let n: CardNews | undefined;
    // moved here from another board: as new as it was there
    const from = !c.was && c.now ? left.find((l) => l.board !== c.board && sameCard(l.was!, c.now!)) : undefined;
    if (from) n = news[from.board]?.[from.id] ?? moved.get(`${from.board}/${from.id}`);
    else n = newsAfter(had, c, by, at, whyOf(c.board, c.id));
    if (had && !c.now) moved.set(`${c.board}/${c.id}`, had); // (the card may turn up on the other board later in the list)
    if (n === had) continue;
    put(c.board, c.id, n);
    any = true;
  }
  moved.clear();
  if (any) changed();
}
const moved = new Map<string, CardNews>();

/** looked at */
export function markSeen(items: { board: string; card: string }[]) {
  const had = items.filter((i) => news[i.board]?.[i.card]);
  for (const i of had) put(i.board, i.card, undefined);
  if (had.length) changed();
}
export const newsOn = (board: string): Record<string, CardNews> => news[board] ?? NONE;
export const allNews = () => news;
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
export const useNewsOn = (board: string) => useSyncExternalStore(subscribe, () => newsOn(board));
export const useNews = () => useSyncExternalStore(subscribe, allNews);

/** the list as it was left, less cards that are gone */
export async function loadNews(project: () => Pick<Project, 'plan'>) {
  const r = await fetch('api/plan/news').catch(() => null);
  const kept = r?.ok ? readNews((await r.json().catch(() => null))?.news) : {};
  const p = project();
  for (const [b, list] of Object.entries(kept)) {
    const ids = new Set((boardCards(p, b) ?? []).map((c) => c.id));
    for (const [id, n] of Object.entries(list)) {
      if (unsent[b] && id in unsent[b]) continue; // (changed since)
      if (ids.has(id)) news = { ...news, [b]: { ...news[b], [id]: n } }; else (unsent[b] ??= {})[id] = null;
    }
  }
  changed();
}
/** the page is closing */
export function sendNewsNow() {
  clearTimeout(timer);
  if (Object.keys(unsent).length && navigator.sendBeacon('api/plan/news', JSON.stringify({ patch: unsent }))) unsent = {};
}
