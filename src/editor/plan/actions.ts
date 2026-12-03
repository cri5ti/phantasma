// Plan stage actions: editing a board, managing boards, images (upload to ideas/), moving cards between boards,
// and pushing the blocking timeline to the storyboard. Everything goes through store.edit (undoable).
import type { Draft } from 'immer';
import { uid } from '../../core/project';
import { bbox, boardCards, cardImages, withImages, boardsOf, IMAGE_EXT, isVideoSrc, MAIN, VIDEO_EXT, newPlanBoard, packCards, snapTo, unpackCards, withMembers } from '../../core/plan';
import { emptyStoryboard } from '../../core/storyboard';
import type { BoardItem } from '../../core/types';
import { store, type EditOpts } from '../store';
import { pl } from './state';

/** what the canvas edits: a `{ board }` — the storyboard (default board) or a PlanBoard */
export type BoardDraft = { board: BoardItem[] };

export function editBoard(id: string, fn: (d: Draft<BoardDraft>) => void, opts?: string | EditOpts) {
  const o: EditOpts = typeof opts === 'string' ? { merge: opts } : opts ?? {};
  store.edit((p) => {
    if (id === MAIN) { p.storyboard ??= emptyStoryboard(); fn(p.storyboard as Draft<BoardDraft>); }
    else { const b = p.plan?.boards.find((x) => x.id === id); if (b) fn(b as Draft<BoardDraft>); }
  }, { scope: 'plan', ...o });
}

export const cardsNow = (id: string) => boardCards(store.state.project, id);
export const boardName = (id: string) => boardsOf(store.state.project).find((b) => b.id === id)?.name ?? id;

// ---- boards ---------------------------------------------------------------------------------------------------

export function createBoard(name?: string, board: BoardItem[] = []): string {
  const n = boardsOf(store.state.project).length;
  const b = newPlanBoard(name?.trim() || `Board ${n + 1}`, board);
  store.edit((p) => { (p.plan ??= { boards: [] }).boards.push(b); }, { scope: 'plan' });
  return b.id;
}

export function renameBoard(id: string, name: string) {
  const v = name.trim();
  if (!v) return;
  store.edit((p) => {
    if (id === MAIN) (p.plan ??= { boards: [] }).mainName = v;
    else { const b = p.plan?.boards.find((x) => x.id === id); if (b) b.name = v; }
  }, { scope: 'plan' });
}

/** the default board can be cleared but not removed */
export function deleteBoard(id: string) {
  if (id === MAIN) return;
  store.edit((p) => { if (p.plan) { p.plan.boards = p.plan.boards.filter((b) => b.id !== id); if (p.plan.order) p.plan.order = p.plan.order.filter((x) => x !== id); } }, { scope: 'plan' });
  if (pl.get().board === id) pl.open(MAIN);
}

export function duplicateBoard(id: string): string {
  const src = cardsNow(id);
  const ids = new Map(src.map((c) => [c.id, uid('b')]));
  const copy: BoardItem[] = src.map((c) => {
    const n: BoardItem = { ...JSON.parse(JSON.stringify(c)), id: ids.get(c.id)! };
    if (n.links) { n.links = n.links.map((l) => ids.get(l)).filter((l): l is string => !!l); if (!n.links.length) delete n.links; }
    if (n.members) n.members = n.members.map((l) => ids.get(l)).filter((l): l is string => !!l);
    return n;
  });
  return createBoard(`${boardName(id)} copy`, copy);
}

export function moveBoard(id: string, dir: -1 | 1) {
  const ids = boardsOf(store.state.project).map((b) => b.id);
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  store.edit((p) => { (p.plan ??= { boards: [] }).order = ids; }, { scope: 'plan', label: 'Reorder boards' });
}

// ---- cards ------------------------------------------------------------------------------------------------------

/** where new cards land when the caller has no position: below everything, aligned left */
export function nextFree(cards: BoardItem[]): { x: number; y: number } {
  if (!cards.length) return { x: 20, y: 20 };
  const b = bbox(cards, new Map());
  return { x: snapTo(b.x0), y: snapTo(b.y1 + 40) };
}

export function addCards(id: string, items: BoardItem[], label?: string) {
  if (!items.length) return;
  editBoard(id, (d) => { d.board.push(...items); }, label ? { label } : undefined);
}

/** copy or move cards to another board (links to cards that stay behind are dropped from the copies) */
export function sendCards(ids: string[], from: string, to: string, copy: boolean) {
  if (from === to) return 0;
  const all = cardsNow(from);
  const set = new Set(withMembers(ids, all));
  const src = all.filter((c) => set.has(c.id));
  if (!src.length) return 0;
  const target = cardsNow(to);
  const at = nextFree(target);
  const fresh = unpackCards(packCards(src), at);
  fresh.forEach((c, i) => { if (src[i].slot) c.slot = { ...src[i].slot! }; });
  store.edit((p) => {
    const dst = to === MAIN ? (p.storyboard ??= emptyStoryboard()) : p.plan?.boards.find((b) => b.id === to);
    if (!dst) return;
    (dst.board as BoardItem[]).push(...fresh);
    if (!copy) {
      const srcB = from === MAIN ? p.storyboard : p.plan?.boards.find((b) => b.id === from);
      if (srcB) {
        srcB.board = (srcB.board as BoardItem[]).filter((c) => !set.has(c.id));
        for (const g of srcB.board as BoardItem[]) if (g.members) g.members = g.members.filter((m) => !set.has(m));
      }
    }
  }, { scope: 'plan', label: `${copy ? 'Copy' : 'Move'} ${src.length} card${src.length === 1 ? '' : 's'} to ${boardName(to)}` });
  return src.length;
}

// ---- images ----------------------------------------------------------------------------------------------------

/** pictures and video clips both go on cards */
export const isImageFile = (f: File | Blob, name = '') => f.type.startsWith('image/') || f.type.startsWith('video/') || IMAGE_EXT.test(name || (f as File).name || '') || VIDEO_EXT.test(name || (f as File).name || '');

/** store an image in <project>/ideas/ and return its project-relative path */
export async function uploadImage(file: File | Blob, name?: string): Promise<string> {
  const base = (name ?? (file as File).name ?? '').replace(/\.[a-z0-9]+$/i, '') || (file.type.startsWith('video/') ? 'clip' : 'image');
  const r = await fetch(`/api/plan/image?${new URLSearchParams({ name: base, type: file.type || '' })}`, { method: 'PUT', body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.path as string;
}

/** the frame a video is showing right now, saved to ideas/ as a png; returns its path */
export async function grabFrame(v: HTMLVideoElement, clip: string): Promise<string> {
  if (!v.videoWidth) throw new Error('the clip has not loaded yet');
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('could not read the frame');
  const base = (clip.split('/').pop() ?? 'clip').replace(/\.[a-z0-9]+$/i, '').replace(/-[0-9a-f]{8}$/, '');
  return uploadImage(blob, `${base}-${v.currentTime.toFixed(2).replace('.', 's')}`);
}

/** natural size of an image, to give a new image card the right proportions */
export const imageSize = (src: string) => new Promise<{ w: number; h: number }>((res) => {
  const url = '/' + src.split('/').map(encodeURIComponent).join('/');
  if (isVideoSrc(src)) {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => res({ w: v.videoWidth, h: v.videoHeight });
    v.onerror = () => res({ w: 1, h: 1 });
    v.src = url;
    return;
  }
  const i = new Image();
  i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight });
  i.onerror = () => res({ w: 1, h: 1 });
  i.src = url;
});

/** image cards for these files, laid out in a row from `at` */
export async function imageCards(files: (File | Blob)[], at: { x: number; y: number }, tags: string[] = []): Promise<BoardItem[]> {
  const out: BoardItem[] = [];
  let x = at.x;
  for (const f of files) {
    const path = await uploadImage(f);
    const w = 240;
    out.push({ id: uid('b'), kind: 'note', text: `![](${path})`, tags: [...tags], x: snapTo(x), y: snapTo(at.y), w });
    x += w + 20;
  }
  return out;
}

// ---- local image generation (DreamLite Mobile via MFLUX, server/imageApi.ts) ---------------------------------------

export interface GenSize { id: string; w: number; h: number; label: string }
export interface GenInfo { ready: boolean; loaded: boolean; sizes: GenSize[] }
export const genInfo = (): Promise<GenInfo> => fetch('/api/plan/generate/info').then((r) => r.json());

/** make a picture (or, with `ref`, edit that picture by instruction); resolves with its project-relative path.
 *  Same request twice = the same file, at once. */
export interface GenStatus { state: string; stage?: string; done?: number; total?: number; ahead?: number; secs?: number; error?: string }
export async function generateFile(prompt: string, size: { w: number; h: number } | null, o: { seed?: number; steps?: number; ref?: string; onStart?: (out: string) => void; onStatus?: (s: GenStatus) => void; onSecs?: (secs: number) => void } = {}): Promise<string> {
  const r = await fetch('/api/plan/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, width: size?.w, height: size?.h, seed: o.seed, steps: o.steps, ref: o.ref }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  const out = j.out as string;
  o.onStart?.(out);
  for (let i = 0; !j.cached; i++) {
    await new Promise((res) => setTimeout(res, i < 8 ? 250 : 500));
    const s: GenStatus = await fetch(`/api/plan/generate/status?out=${encodeURIComponent(out)}`).then((x) => x.json());
    if (s.state === 'done') { if (s.secs !== undefined) o.onSecs?.(s.secs); break; }
    if (s.state === 'error') throw new Error(s.error ?? 'generation failed');
    o.onStatus?.(s);
  }
  return out;
}

/** stop pictures: queued ones are dropped, the running one stops between two steps */
export const cancelImages = (outs: string[]) => fetch('/api/plan/generate/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outs }) }).catch(() => { /* gone */ });

/** make a picture from `prompt` and put it on the card (appended to its images). Resolves with the stored path. */
export async function generateImage(boardId: string, cardId: string, prompt: string, size: { w: number; h: number }, seed?: number): Promise<string> {
  const out = await generateFile(prompt, size, { seed });
  editBoard(boardId, (d) => {
    const x = d.board.find((y) => y.id === cardId);
    if (!x) return;
    const w = withImages(x, [...cardImages(x), out]);
    x.text = w.text; x.image = w.image;
  }, { label: 'Generate image' });
  return out;
}

/** a picture from the AI panel as a new card on the open board (below the others unless `at`) */
export function pinImageCard(src: string, at?: { x: number; y: number }): string {
  const board = pl.get().board;
  const pos = at ?? nextFree(cardsNow(board));
  const c: BoardItem = { id: uid('b'), kind: 'note', text: `![](${src})`, tags: [], x: snapTo(pos.x), y: snapTo(pos.y), w: 240 };
  addCards(board, [c], 'Image from the AI panel');
  pl.set({ sel: [c.id], focus: { id: c.id, n: Date.now() } });
  return c.id;
}

/** text from the AI panel as new note cards (one per piece), stacked below the others unless `at` */
export function pinTextCards(texts: string[], at?: { x: number; y: number }): string[] {
  const list = texts.map((t) => t.trim()).filter(Boolean);
  if (!list.length) return [];
  const board = pl.get().board;
  const pos = at ?? nextFree(cardsNow(board));
  const cards: BoardItem[] = list.map((t, i) => ({ id: uid('b'), kind: 'note', text: t, tags: [], x: snapTo(pos.x + (i % 3) * 260), y: snapTo(pos.y + Math.floor(i / 3) * 140), w: 240 }));
  addCards(board, cards, list.length === 1 ? 'Card from the AI panel' : `${list.length} cards from the AI panel`);
  pl.set({ sel: cards.map((c) => c.id), focus: { id: cards[0].id, n: Date.now() } });
  return cards.map((c) => c.id);
}
