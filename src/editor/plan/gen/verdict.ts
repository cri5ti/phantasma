// Judging generated pictures / clips: approve or reject — a mark on the card (#approved / #rejected) and nothing else —
// and, as its own step, adding them to the footage (the file is copied into the media folder, server/mediaFolders.ts).
// Putting one on the timeline adds it to the footage first, as a clip needs footage.
import { isDraft, original } from 'immer';
import { useSyncExternalStore } from 'react';
import { APPROVED_TAG, generatedFiles, REJECTED_TAG, takeOf, verdictOf, type Verdict } from '../../../core/gen';
import { boardCards, boardsOf } from '../../../core/plan';
import type { BoardItem } from '../../../core/types';
import { scanFootage } from '../../mediaActions';
import { fmtTime, store } from '../../store';
import { clipFromSrc, placeClip, srcSpan, type Src } from '../../tracks';
import { editBoard } from '../actions';
import { pl } from '../state';

export interface CardAt { board: string; id: string }

const cardNow = (at: CardAt) => boardCards(store.state.project, at.board).find((c) => c.id === at.id);

// ---- cards being added to the footage right now (a scan takes a moment) ------------------------------------------------------

let busy: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
const markBusy = (ids: string[], on: boolean) => {
  const next = new Set(busy);
  for (const id of ids) if (on) next.add(id); else next.delete(id);
  busy = next;
  subs.forEach((f) => f());
};
export const useAdding = (id: string) => useSyncExternalStore(subscribe, () => busy.has(id));

// ---- the verdict, and adding to the footage ----------------------------------------------------------------------------------------------

const MARK = { approved: APPROVED_TAG, rejected: REJECTED_TAG } as const;
const markRe = (tag: string) => new RegExp(`(^|[ \\t])#${tag}(?![\\p{L}\\p{N}_/-])`, 'giu');
/** take both verdict marks off a card (in its tags and in the words) */
const unmark = (c: BoardItem) => {
  c.tags = c.tags.filter((t) => t.toLowerCase() !== REJECTED_TAG && t.toLowerCase() !== APPROVED_TAG);
  for (const tag of [REJECTED_TAG, APPROVED_TAG]) {
    if (c.text) c.text = c.text.replace(markRe(tag), '$1').trim();
    if (c.title) c.title = c.title.replace(markRe(tag), '$1').trim() || undefined;
  }
};

/** one at a time: they share the media scan */
let queue: Promise<unknown> = Promise.resolve();

/** make files of a card footage (`only`: just these); resolves with the media id of each file asked for */
export function addToFootage(at: CardAt, only?: string[]): Promise<Map<string, string>> {
  markBusy([at.id], true);
  const run = queue.then(() => doAdd(at, only)).finally(() => markBusy([at.id], false));
  queue = run.catch(() => { /* told to the caller */ });
  return run;
}

async function doAdd(at: CardAt, only?: string[]) {
  const card = cardNow(at);
  const out = new Map<string, string>();
  if (!card) return out;
  const wanted = only ?? generatedFiles(card);
  const fresh = wanted.filter((src) => { const id = takeOf(card, src, store.state.media); if (id) out.set(src, id); return !id; });
  if (fresh.length) {
    const r = await fetch('api/media/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: fresh }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    const files = j.files as { src: string; path: string }[];
    const found = () => files.map((f) => ({ src: f.src, media: store.state.media.find((m) => m.src === f.path)?.id }));
    await scanFootage();
    // a scan already running when the file landed can have missed it
    if (found().some((f) => !f.media)) await scanFootage();
    for (const f of found()) if (f.media) out.set(f.src, f.media);
    if (found().some((f) => !f.media)) throw new Error('the media scan did not pick the file up');
  }
  // the files are footage now, whatever is undone: written into every state of the log, like an arriving result
  store.amend((p) => {
    const list = at.board === 'main' ? p.plan?.main?.board : p.plan?.boards.find((b) => b.id === at.board)?.board;
    const c = list?.find((x) => x.id === at.id) as BoardItem | undefined;
    if (!c) return;
    const takes = (c.takes ?? []).filter((t) => !out.has(t.src));
    c.takes = [...takes, ...[...out].map(([src, media]) => ({ src, media }))];
  });
  return out;
}

/** a picture or clip the person put on a board: a local file that is not footage yet (generated results are added with addToFootage) */
export const isLooseFile = (src: string) => !/^(https?:|data:|blob:)/.test(src) && !store.state.media.some((m) => m.src === src) && /\.(mp4|mov|webm|mkv|m4v|png|jpe?g|webp|gif)$/i.test(src);

const escRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Move these files of the board (ideas/…) into the footage: the file itself goes, so there is no second copy, and every
 * card that showed it points at the new path — in every state of the undo log, as the file is not coming back. Resolves
 * with the media id of each file (by its old path).
 */
export function moveToFootage(srcs: string[]): Promise<Map<string, string>> {
  const run = queue.then(() => doMove([...new Set(srcs)]));
  queue = run.catch(() => { /* told to the caller */ });
  return run;
}

async function doMove(srcs: string[]) {
  const out = new Map<string, string>();
  if (!srcs.length) return out;
  const r = await fetch('api/media/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: srcs, move: true }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  const files = (j.files as { src: string; path: string }[]).filter((f) => f.path !== f.src);
  if (files.length) {
    // a path inside a longer one ("a.png" in "a.png.bak") or a longer name ("a.png" in "ba.png") is not it
    const swaps = files.map((f) => ({ from: f.src, to: f.path, re: new RegExp(`(?<![\\w./-])${escRe(f.src)}(?![\\w/-]|\\.\\w)`, 'g') }));
    const swap = (v: string) => swaps.reduce((t, w) => t.replace(w.re, () => w.to), v);
    const memo = new WeakMap<object, boolean>(); // states of the log share most of the project: look at each part once
    const has = (o: any): boolean => {
      if (typeof o === 'string') return swaps.some((w) => o.includes(w.from));
      if (!o || typeof o !== 'object') return false;
      let r = memo.get(o);
      if (r === undefined) { r = Object.values(o).some(has); memo.set(o, r); }
      return r;
    };
    const walk = (node: any) => {
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === 'string') { const n = swap(v); if (n !== v) node[k] = n; }
        else if (v && typeof v === 'object' && has(isDraft(v) ? original(v) : v)) walk(v);
      }
    };
    store.amend((p) => { if (has(original(p))) walk(p); });
  }
  await scanFootage();
  const found = () => files.map((f) => ({ src: f.src, media: store.state.media.find((m) => m.src === f.path)?.id }));
  if (found().some((f) => !f.media)) await scanFootage();
  for (const f of found()) if (f.media) out.set(f.src, f.media);
  if (found().some((f) => !f.media)) throw new Error('the media scan did not pick the file up');
  return out;
}

/** pictures of the board become footage by moving the files (the board keeps showing them) */
export function movePicturesToFootage(srcs: string[]) {
  void moveToFootage(srcs).then((m) => { if (m.size) pl.toast(m.size === 1 ? `moved to the footage: ${[...m.values()][0]}` : `${m.size} files moved to the footage`); }, failed('not moved to the footage'));
}

const failed = (what: string) => (e: unknown) => pl.toast(`${what}: ${e instanceof Error ? e.message : e}`);

/** the files of these cards become footage (a card's verdict stays as it is) */
export function addCardsToFootage(cards: CardAt[]) {
  for (const at of cards) {
    void addToFootage(at).then((m) => { if (m.size) pl.toast(m.size === 1 ? `in the footage: ${[...m.values()][0]}` : `${m.size} files in the footage`); }, failed('not added to the footage'));
  }
}

/** mark cards approved or rejected (a rejected card fades), or clear the mark (`null`); one undo step per board, however many cards */
export function setVerdict(cards: CardAt[], v: Verdict | null) {
  for (const board of new Set(cards.map((c) => c.board))) {
    const ids = new Set(cards.filter((c) => c.board === board).map((c) => c.id));
    editBoard(board, (d) => {
      for (const c of d.board as BoardItem[]) {
        if (!ids.has(c.id) || verdictOf(c) === (v ?? undefined)) continue;
        unmark(c);
        if (v) c.tags.push(MARK[v]);
      }
    }, { label: v === 'approved' ? 'Approve' : v === 'rejected' ? 'Reject' : 'Clear verdict' });
  }
}

// ---- agents: ask before using what the person has not approved ------------------------------------------------------------

/** generated cards among `used` (and the cards that made the pictures in `srcs`) that are not approved: what an agent must
 *  ask about first. A rejected card is named as such. */
export function unapprovedAmong(used: CardAt[], srcs: string[] = []): string[] {
  const p = store.state.project;
  const seen = new Set<string>();
  const out: string[] = [];
  const check = (board: string, c: BoardItem) => {
    const key = `${board}/${c.id}`;
    if (seen.has(key) || !generatedFiles(c).length || verdictOf(c) === 'approved') return;
    seen.add(key);
    out.push(`[${c.id}]${c.title ? ` "${c.title.slice(0, 40)}"` : ''}${verdictOf(c) === 'rejected' ? ' (REJECTED)' : ''}`);
  };
  for (const u of used) { const c = cardNow(u); if (c) check(u.board, c); }
  const want = new Set(srcs);
  if (want.size) for (const b of boardsOf(p)) for (const c of boardCards(p, b.id)) if (generatedFiles(c).some((f) => want.has(f))) check(b.id, c);
  return out;
}

/** the answer to an agent that wants to use cards the person has not approved: nothing happens until it has asked */
export const confirmUnapproved = (list: string[], flag = 'use_unapproved') =>
  new Error(`these generated cards are not approved: ${list.join(', ')}. The person has not said they like them (a rejected one they said they do not). Tell the person which ones you want to use and why, and ask; only if they say yes, call this again with ${flag}: true. Do not set it without asking.`);

// ---- onto the timeline ----------------------------------------------------------------------------------------------

export interface Pick { at: CardAt; src: string }

const toFootage = async (picks: Pick[]): Promise<Src[]> => {
  const out: Src[] = [];
  for (const p of picks) {
    const id = (await addToFootage(p.at, [p.src])).get(p.src);
    if (id) out.push({ kind: 'media', id });
  }
  return out;
};

/** at the playhead of the open composition, one after the other; the board stays on screen */
export function addToTimeline(picks: Pick[]) {
  const t0 = store.time, comp = store.state.comp;
  void toFootage(picks).then((srcs) => {
    if (store.state.comp !== comp) return pl.toast('added to the footage — not placed: another composition was opened meanwhile');
    let t = t0, n = 0;
    for (const src of srcs) {
      const [a, b] = srcSpan(src, t);
      const l = clipFromSrc(src, a, b);
      if (!l) continue;
      placeClip(l);
      t = b;
      n++;
    }
    if (n) pl.toast(`${n === 1 ? 'added' : `${n} clips added`} to the timeline at ${fmtTime(t0)}`);
  }, failed('not added'));
}

/** go to the timeline editor with the clip following the pointer; a click places it */
export function placeInEditor(pick: Pick) {
  void toFootage([pick]).then(([src]) => {
    if (src?.kind === 'media') store.set({ mediaSel: src.id, placing: src, mode: 'edit' });
  }, failed('not added'));
}
