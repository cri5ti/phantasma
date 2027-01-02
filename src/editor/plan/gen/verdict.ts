// Judging cards, generated pictures / clips above all: approve or reject — a mark on the card (`verdict`) and nothing else —
// and, as its own step, adding generated ones to the footage (the file is linked into a media folder, server/mediaFolders.ts): the board's own
// folder (Plan: `mediaDir`) under the name it has, unless the person or an agent says otherwise (FootagePop.tsx).
// Putting one on the timeline adds it to the footage first, as a clip needs footage.
import { isDraft, original } from 'immer';
import { useSyncExternalStore } from 'react';
import { generatedFiles, takeOf, verdictOf, verdictState, type Verdict } from '../../../core/gen';
import { boardCards, boardMediaDir, boardsOf } from '../../../core/plan';
import { passOn, shotsText, withShot, type ShotAt } from '../../../core/shots';
import type { BoardItem, MadeBy, MediaItem, Plan } from '../../../core/types';
import { reloadMedia, scanFootage } from '../../mediaActions';
import { fmtTime, store } from '../../store';
import { clipFromSrc, placeClip, srcSpan, type Src } from '../../tracks';
import { cardsDraft } from '../actions';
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

/** where files go in the footage: a folder in the media folders (none: the board's own, else the usual one), under a name
 *  (none: the file's; several files are numbered). A taken name gets a few random characters. */
export interface FootagePlace { dir?: string; name?: string }
const acceptBody = (paths: string[], board: string, to: FootagePlace = {}) => ({
  paths, dir: to.dir ?? boardMediaDir(store.state.project, board),
  ...(to.name ? { names: paths.map((_, i) => (paths.length > 1 ? `${to.name}-${i + 1}` : to.name)) } : {}),
});
const accept = async (body: unknown): Promise<{ src: string; from?: string; path: string }[]> => {
  const r = await fetch('api/media/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.files;
};

/** what footage made on a card is told about where it came from (media.json: `made`) */
export function madeOf(at: CardAt, card: BoardItem): MadeBy | undefined {
  const s = card.source;
  if (!s?.job) return undefined;
  return { job: s.job, model: s.model, at: s.at, ...(s.prompt ? { prompt: s.prompt } : {}), board: at.board, card: at.id, ...(s.from ? { from: s.from } : {}) };
}
async function noteMade(files: string[], made: MadeBy | undefined) {
  if (!made || !files.length) return;
  const r = await fetch('api/media/made', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: files.map((src) => ({ src, made })) }) });
  if (r.ok) store.set({ media: store.state.media.map((m) => (files.includes(m.src) ? { ...m, made } : m)) });
}

/** one at a time: they share the media scan */
let queue: Promise<unknown> = Promise.resolve();

/** make files of a card footage (`only`: just these); resolves with the media id of each file asked for */
export function addToFootage(at: CardAt, only?: string[], to?: FootagePlace): Promise<Map<string, string>> {
  markBusy([at.id], true);
  const run = queue.then(() => doAdd(at, only, to)).finally(() => markBusy([at.id], false));
  queue = run.catch(() => { /* told to the caller */ });
  return run;
}

async function doAdd(at: CardAt, only?: string[], to?: FootagePlace) {
  const card = cardNow(at);
  const out = new Map<string, string>();
  if (!card) return out;
  const wanted = only ?? generatedFiles(card);
  const fresh = wanted.filter((src) => { const id = takeOf(card, src, store.state.media); if (id) out.set(src, id); return !id; });
  if (fresh.length) {
    const files = await accept(acceptBody(fresh, at.board, to));
    const found = () => files.map((f) => ({ src: f.src, media: store.state.media.find((m) => m.src === f.path)?.id }));
    await scanFootage();
    // a scan already running when the file landed can have missed it
    if (found().some((f) => !f.media)) await scanFootage();
    for (const f of found()) if (f.media) out.set(f.src, f.media);
    if (found().some((f) => !f.media)) throw new Error('the media scan did not pick the file up');
    // where it came from is a note: the footage is good without it
    await noteMade(files.map((f) => f.path), madeOf(at, card)).catch((e) => console.error('footage origin', e));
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

/** files that went elsewhere: everything in the project that names them follows, in every state of the undo log, as they are not
 *  coming back. `ids`: footage ids that changed with them (clips and cards name footage by its id) */
function repoint(moved: { from: string; to: string }[], ids = new Map<string, string>()) {
  // a path inside a longer one ("a.png" in "a.png.bak") or a longer name ("a.png" in "ba.png") is not it
  const swaps = moved.map((m) => ({ ...m, re: new RegExp(`(?<![\\w./-])${escRe(m.from)}(?![\\w/-]|\\.\\w)`, 'g') }));
  const swap = (k: string, v: string) => (k === 'media' ? ids.get(v) : undefined) ?? swaps.reduce((t, w) => t.replace(w.re, () => w.to), v);
  const memo = new WeakMap<object, boolean>(); // states of the log share most of the project: look at each part once
  const has = (o: any, key = ''): boolean => {
    if (typeof o === 'string') return (key === 'media' && ids.has(o)) || swaps.some((w) => o.includes(w.from));
    if (!o || typeof o !== 'object') return false;
    let r = memo.get(o);
    if (r === undefined) { r = Object.entries(o).some(([k, v]) => has(v, k)); memo.set(o, r); }
    return r;
  };
  const walk = (node: any) => {
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (typeof v === 'string') { const n = swap(k, v); if (n !== v) node[k] = n; }
      else if (v && typeof v === 'object' && has(isDraft(v) ? original(v) : v)) walk(v);
    }
  };
  store.amend((p) => { if (has(original(p))) walk(p); });
}

/**
 * Move these files of the board (ideas/…) into the footage: the file itself goes, so there is no second copy, and every
 * card that showed it points at the new path — in every state of the undo log, as the file is not coming back. Resolves
 * with the media id of each file (by its old path).
 */
export function moveToFootage(srcs: string[], board: string, to?: FootagePlace): Promise<Map<string, string>> {
  const run = queue.then(() => doMove([...new Set(srcs)], board, to));
  queue = run.catch(() => { /* told to the caller */ });
  return run;
}

async function doMove(srcs: string[], board: string, to?: FootagePlace) {
  const out = new Map<string, string>();
  if (!srcs.length) return out;
  const files = (await accept({ ...acceptBody(srcs, board, to), move: true })).filter((f) => f.path !== f.src);
  if (files.length) {
    // (a save may have filed the picture into its board's folder while the person was picking: its cards say that path by now)
    repoint(files.flatMap((f) => [...new Set([f.src, f.from ?? f.src])].map((from) => ({ from, to: f.path }))));
  }
  await scanFootage();
  const found = () => files.map((f) => ({ src: f.src, media: store.state.media.find((m) => m.src === f.path)?.id }));
  if (found().some((f) => !f.media)) await scanFootage();
  for (const f of found()) if (f.media) out.set(f.src, f.media);
  if (found().some((f) => !f.media)) throw new Error('the media scan did not pick the file up');
  return out;
}

const failed = (what: string) => (e: unknown) => pl.toast(`${what}: ${e instanceof Error ? e.message : e}`);
/** the media paths, as the toast names them */
const landed = (m: Map<string, string>) => (m.size === 1 ? store.state.media.find((x) => x.id === [...m.values()][0])?.src ?? [...m.values()][0] : `${m.size} files`);

/** pictures of the board become footage by moving the files (the board keeps showing them) */
export function movePicturesToFootage(srcs: string[], board: string, to?: FootagePlace) {
  void moveToFootage(srcs, board, to).then((m) => { if (m.size) pl.toast(`moved to the footage: ${landed(m)}`); }, failed('not moved to the footage'));
}

/** the files of these cards become footage (a card's verdict stays as it is) */
export function addCardsToFootage(cards: CardAt[], to?: FootagePlace) {
  for (const at of cards) void addToFootage(at, undefined, to).then((m) => { if (m.size) pl.toast(`in the footage: ${landed(m)}`); }, failed('not added to the footage'));
}

/** footage goes to another folder of the media folders, and gets another name when one is given (several are numbered) */
export function moveFootage(ids: string[], to: FootagePlace) {
  const run = queue.then(async () => {
    let last = '';
    for (const [i, id] of ids.entries()) {
      const m = store.state.media.find((x) => x.id === id);
      if (!m) continue;
      const name = to.name ? (ids.length > 1 ? `${to.name}-${i + 1}` : to.name) : m.src.split('/').pop()!;
      const r = await fetch('api/media/rename', { method: 'POST', body: JSON.stringify({ id, name, dir: to.dir, free: true }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      const item = j.item as MediaItem;
      last = item.src;
      if (item.src === m.src) continue;
      repoint([{ from: m.src, to: item.src }], item.id === id ? undefined : new Map([[id, item.id]]));
      store.set({ media: store.state.media.map((x) => (x.id === id ? item : x)), ...(store.state.mediaSel === id ? { mediaSel: item.id } : {}) });
      await store.save(); // the files have moved: the project on disk must not name the old ones
    }
    await reloadMedia();
    return last;
  });
  queue = run.catch(() => { /* told below */ });
  void run.then((last) => { if (last) pl.toast(`moved to ${ids.length > 1 ? `${last.slice(0, last.lastIndexOf('/'))}/: ${ids.length} files` : last}`); }, failed('not moved'));
}

/** mark cards approved or rejected (a rejected card fades), or clear the mark (`null`); one undo step per board, however many cards. Cards cut
 *  from their pictures follow, unless they were judged themselves (core/shots.ts) */
export function setVerdict(cards: CardAt[], v: Verdict | null) {
  for (const board of new Set(cards.map((c) => c.board))) {
    const ids = new Set(cards.filter((c) => c.board === board).map((c) => c.id));
    store.edit((p) => {
      for (const c of (cardsDraft(p, board)?.board ?? []) as BoardItem[]) {
        if (!ids.has(c.id) || (verdictOf(c) === (v ?? undefined) && !c.verdictFrom)) continue;
        if (v) c.verdict = v; else delete c.verdict;
        delete c.verdictFrom;
      }
      passOn(p.plan as Plan | undefined, ids);
    }, { scope: 'plan', label: v === 'approved' ? 'Approve' : v === 'rejected' ? 'Reject' : 'Clear verdict' });
  }
}

/** judge one shot of a picture made of several, or write a note on it; cards cut from that shot follow. Typing a note is one undo step */
export function setShot(at: CardAt, shot: ShotAt, patch: { verdict?: Verdict | null; note?: string }) {
  store.edit((p) => {
    const c = (cardsDraft(p, at.board)?.board as BoardItem[] | undefined)?.find((x) => x.id === at.id);
    if (!c) return;
    const shots = withShot(c, shot, patch);
    if (shots) c.shots = shots; else delete c.shots;
    passOn(p.plan as Plan | undefined, [at.id]);
  }, { scope: 'plan', label: `${patch.verdict === 'approved' ? 'Approve' : patch.verdict === 'rejected' ? 'Reject' : patch.verdict === null ? 'Clear verdict of' : 'Note on'} shot ${shot.n}` });
}

/** Ctrl+A and Ctrl+J, and the menu: mark them all, or — when every one has that mark already — take it off them all */
export function toggleVerdict(cards: { at: CardAt; card: BoardItem }[], v: Verdict) {
  if (cards.length) setVerdict(cards.map((c) => c.at), cards.every((c) => verdictOf(c.card) === v) ? null : v);
}

// ---- agents: ask before using what the person has not approved ------------------------------------------------------------

/** generated cards among `used` (and the cards that made the pictures in `srcs`) that are not approved, and any card that
 *  was rejected: what an agent must ask about first. A rejected card is named as such. */
export function unapprovedAmong(used: CardAt[], srcs: string[] = []): string[] {
  const p = store.state.project;
  const seen = new Set<string>();
  const out: string[] = [];
  const check = (board: string, c: BoardItem) => {
    const key = `${board}/${c.id}`;
    const v = verdictState(c);
    if (seen.has(key) || !v || v === 'approved') return;
    seen.add(key);
    out.push(`[${c.id}]${c.title ? ` "${c.title.slice(0, 40)}"` : ''}${v === 'rejected' ? ' (REJECTED)' : ''}${c.shots ? ` (${shotsText(c)})` : ''}`);
  };
  for (const u of used) { const c = cardNow(u); if (c) check(u.board, c); }
  const want = new Set(srcs);
  if (want.size) for (const b of boardsOf(p)) for (const c of boardCards(p, b.id)) if (generatedFiles(c).some((f) => want.has(f))) check(b.id, c);
  return out;
}

/** the answer to an agent that wants to use cards the person has not approved: nothing happens until it has asked */
export const confirmUnapproved = (list: string[], flag = 'use_unapproved') =>
  new Error(`these cards are not approved: ${list.join(', ')}. The person has not said they like them (a rejected one they said they do not). Tell the person which ones you want to use and why, and ask; only if they say yes, call this again with ${flag}: true. Do not set it without asking.`);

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
