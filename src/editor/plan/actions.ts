// Plan stage actions: editing a board, managing boards, images (upload to ideas/), moving cards between boards,
// and pushing the blocking timeline to the storyboard. Everything goes through store.edit (undoable).
import type { Draft } from 'immer';
import { uid } from '../../core/project';
import { bbox, boardCards, plainText, boardsOf, IMAGE_EXT, MAIN, newPlanBoard, packCards, slotsToShots, snapTo, unpackCards, withMembers } from '../../core/plan';
import { emptyStoryboard, refKey, spliceShots } from '../../core/storyboard';
import type { BoardItem, Shot } from '../../core/types';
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

export const isImageFile = (f: File | Blob, name = '') => f.type.startsWith('image/') || IMAGE_EXT.test(name || (f as File).name || '');

/** store an image in <project>/ideas/ and return its project-relative path */
export async function uploadImage(file: File | Blob, name?: string): Promise<string> {
  const base = (name ?? (file as File).name ?? '').replace(/\.[a-z0-9]+$/i, '') || 'image';
  const r = await fetch(`/api/plan/image?${new URLSearchParams({ name: base, type: file.type || '' })}`, { method: 'PUT', body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.path as string;
}

/** natural size of an image, to give a new image card the right proportions */
export const imageSize = (src: string) => new Promise<{ w: number; h: number }>((res) => {
  const i = new Image();
  i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight });
  i.onerror = () => res({ w: 1, h: 1 });
  i.src = '/' + src.split('/').map(encodeURIComponent).join('/');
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

// ---- blocking timeline → storyboard ------------------------------------------------------------------------------------

/** replace the storyboard's shots in the blocked range with the cards blocked on the timeline (empty shots: pick footage in the Storyboard) */
export function sendToStoryboard(boardId: string): Shot[] {
  const fresh = slotsToShots(cardsNow(boardId));
  if (!fresh.length) return [];
  const a = fresh[0].start, b = fresh[fresh.length - 1].end;
  store.edit((p) => { p.storyboard ??= emptyStoryboard(); p.storyboard.shots = spliceShots(p.storyboard.shots as Shot[], fresh, a, b); }, { scope: 'story', label: `Plan → storyboard: ${fresh.length} shot${fresh.length === 1 ? '' : 's'}` });
  return fresh;
}

/** Apply a board card to a shot: ideas/notes rewrite the shot, stock becomes its pick. */
export function applyToShot(shotId: string, b: Pick<BoardItem, 'kind' | 'text' | 'tags' | 'stock'>) {
  store.editSB((d) => {
    const s = d.shots.find((x) => x.id === shotId) as Shot | undefined;
    if (!s) return;
    if (b.stock) {
      let k = s.candidates.findIndex((c) => refKey(c) === refKey(b.stock!));
      if (k < 0) { s.candidates.push(b.stock); k = s.candidates.length - 1; }
      s.pick = k;
      s.source = 'footage';
    } else if (b.kind === 'lyric') s.lyric = b.text;
    else if (b.text) s.description = plainText(b.text);
    s.tags = [...new Set([...s.tags, ...b.tags])];
  });
}
