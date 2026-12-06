// Judging generated pictures / clips: accept (the file becomes footage, server/mediaFolders.ts) or reject (the card is
// tagged and fades), and putting them on the timeline — which accepts them first, as a clip needs footage.
import { useSyncExternalStore } from 'react';
import { generatedFiles, isRejected, REJECTED_TAG, takeOf } from '../../../core/gen';
import { boardCards } from '../../../core/plan';
import type { BoardItem } from '../../../core/types';
import { scanFootage } from '../../storyActions';
import { fmtTime, store } from '../../store';
import { clipFromSrc, placeClip, srcSpan, type Src } from '../../tracks';
import { editBoard } from '../actions';
import { pl } from '../state';

export interface CardAt { board: string; id: string }

const cardNow = (at: CardAt) => boardCards(store.state.project, at.board).find((c) => c.id === at.id);

// ---- cards being accepted right now (a scan takes a moment) ------------------------------------------------------

let busy: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
const mark = (ids: string[], on: boolean) => {
  const next = new Set(busy);
  for (const id of ids) if (on) next.add(id); else next.delete(id);
  busy = next;
  subs.forEach((f) => f());
};
export const useAccepting = (id: string) => useSyncExternalStore(subscribe, () => busy.has(id));

// ---- accept / reject ----------------------------------------------------------------------------------------------

const untag = (c: BoardItem) => {
  c.tags = c.tags.filter((t) => t.toLowerCase() !== REJECTED_TAG);
  if (c.text) c.text = c.text.replace(/(^|[ \t])#rejected(?![\p{L}\p{N}_/-])/giu, '$1').trim();
  if (c.title) c.title = c.title.replace(/(^|[ \t])#rejected(?![\p{L}\p{N}_/-])/giu, '$1').trim() || undefined;
};

/** one at a time: they share the media scan */
let queue: Promise<unknown> = Promise.resolve();

/** make files of a card footage (`only`: just these); resolves with the media id of each file asked for */
export function accept(at: CardAt, only?: string[]): Promise<Map<string, string>> {
  mark([at.id], true);
  const run = queue.then(() => doAccept(at, only)).finally(() => mark([at.id], false));
  queue = run.catch(() => { /* told to the caller */ });
  return run;
}

async function doAccept(at: CardAt, only?: string[]) {
  const card = cardNow(at);
  const out = new Map<string, string>();
  if (!card) return out;
  const wanted = only ?? generatedFiles(card);
  const fresh = wanted.filter((src) => { const id = takeOf(card, src, store.state.media); if (id) out.set(src, id); return !id; });
  if (fresh.length) {
    const r = await fetch('/api/media/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: fresh }) });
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
    const list = at.board === 'main' ? p.storyboard?.board : p.plan?.boards.find((b) => b.id === at.board)?.board;
    const c = list?.find((x) => x.id === at.id) as BoardItem | undefined;
    if (!c) return;
    const takes = (c.takes ?? []).filter((t) => !out.has(t.src));
    c.takes = [...takes, ...[...out].map(([src, media]) => ({ src, media }))];
    if (isRejected(c)) untag(c);
  });
  return out;
}

const failed = (what: string) => (e: unknown) => pl.toast(`${what}: ${e instanceof Error ? e.message : e}`);

export function acceptCards(cards: CardAt[]) {
  for (const at of cards) {
    void accept(at).then((m) => { if (m.size) pl.toast(m.size === 1 ? `in the footage: ${[...m.values()][0]}` : `${m.size} files in the footage`); }, failed('not accepted'));
  }
}

/** tag cards as rejected (they fade), or take the tag away again */
export function setRejected(cards: CardAt[], on: boolean) {
  for (const board of new Set(cards.map((c) => c.board))) {
    const ids = new Set(cards.filter((c) => c.board === board).map((c) => c.id));
    editBoard(board, (d) => {
      for (const c of d.board as BoardItem[]) {
        if (!ids.has(c.id) || isRejected(c) === on) continue;
        if (on) c.tags.push(REJECTED_TAG); else untag(c);
      }
    }, { label: on ? 'Reject' : 'Un-reject' });
  }
}

// ---- onto the timeline ----------------------------------------------------------------------------------------------

export interface Pick { at: CardAt; src: string }

const toFootage = async (picks: Pick[]): Promise<Src[]> => {
  const out: Src[] = [];
  for (const p of picks) {
    const id = (await accept(p.at, [p.src])).get(p.src);
    if (id) out.push({ kind: 'media', id });
  }
  return out;
};

/** at the playhead of the open composition, one after the other; the board stays on screen */
export function addToTimeline(picks: Pick[]) {
  const t0 = store.time, comp = store.state.comp;
  void toFootage(picks).then((srcs) => {
    if (store.state.comp !== comp) return pl.toast('accepted — not placed: another composition was opened meanwhile');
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
    if (src?.kind === 'media') store.set({ mediaSel: src.id, placing: src, mode: 'edit', peek: null });
  }, failed('not added'));
}
