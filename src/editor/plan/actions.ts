// Plan stage actions: editing a board, managing boards, images (upload to ideas/), moving cards between boards,
// and the plan timeline's sections. Everything goes through store.edit (undoable).
import type { Draft } from 'immer';
import { uid } from '../../core/project';
import { asShown, bbox, estH, boardCards, cardImages, cardsAsText, withImages, boardsOf, enclosingFrame, holderMap, IMAGE_EXT, imageUrl, isBox, isVideoSrc, MAIN, VIDEO_EXT, newPlanBoard, CLIP_MIME, copyCards, GRID, packCards, pageChain, pageLabel, pageOwners, parentMap, pictureHtml, pictureOnly, prunePlan, refTarget, setFrame, shiftCards, snapTo, unpackCards, withMembers, wOf, type CardPack, type TreeNode, TIMELINE, songEnd, sectionsOf, splitSections, mergeSections, tileSections, boundaryRange, BLOCK_W, BLOCK_H, isBlock } from '../../core/plan';
import type { BoardItem, BoardLayout, PlanBoard, Project } from '../../core/types';
import { boardLayout, boardMediaDir, CARD_W, flowsOf, FRAME_W, insertCards, release, ROOT, nextInFlow, siblingW } from '../../core/plan';
import { store, type EditOpts } from '../store';
import { intoFrame, spotIn, takeOff } from './frames';
import { pl } from './state';

/** what the canvas edits: a `{ board }` — the default board (`plan.main`) or a PlanBoard */
export type BoardDraft = { board: BoardItem[] };

/** the card list of a board, for editing (the default board is created if the project has none yet) */
export function cardsDraft(p: Draft<Project>, id: string): BoardDraft | undefined {
  if (id === MAIN) { p.plan ??= { boards: [] }; return (p.plan.main ??= { board: [] }) as Draft<BoardDraft>; }
  if (id === TIMELINE) { p.plan ??= { boards: [] }; return (p.plan.timeline ??= { board: [] }) as Draft<BoardDraft>; }
  return p.plan?.boards.find((x) => x.id === id) as Draft<BoardDraft> | undefined;
}

export function editBoard(id: string, fn: (d: Draft<BoardDraft>) => void, opts?: string | EditOpts) {
  const o: EditOpts = typeof opts === 'string' ? { merge: opts } : opts ?? {};
  store.edit((p) => {
    const b = cardsDraft(p, id);
    if (b) fn(b);
    prunePlan(p); // a page whose card was just deleted goes with it
  }, { scope: 'plan', ...o });
}

export const cardsNow = (id: string) => boardCards(store.state.project, id);

// ---- the plan timeline's sections -------------------------------------------------------------------------------

/** edit the sections; they are tiled over the whole song again afterwards */
export function editSections(fn: (board: BoardItem[]) => void, merge?: string) {
  store.edit((p) => {
    p.plan ??= { boards: [] };
    const tl = (p.plan.timeline ??= { board: [] });
    fn(tl.board as BoardItem[]);
    tileSections(tl.board as BoardItem[], songEnd(p));
  }, { scope: 'plan', merge });
}

/** split the section under `t`; returns the new section's id (null: too close to an edge) */
export function splitSection(t: number): string | null {
  let id: string | null = null;
  editSections((b) => { id = splitSections(b, t, songEnd(store.state.project)); });
  return id;
}

/** remove sections: their time goes to the section before (the first one's to the next) */
export function mergeSection(ids: string[]) {
  const refs = refsTo(ids);
  editSections((b) => mergeSections(b, ids, songEnd(store.state.project)));
  if (refs) pl.toast(`${refs} block${refs === 1 ? '' : 's'} on the boards now stand${refs === 1 ? 's' : ''} for nothing — Ctrl+Z to undo`);
}

export const labelSection = (id: string, title: string) =>
  editSections((b) => { const c = b.find((x) => x.id === id); if (c) c.title = title.trim() || undefined; });

/** move the boundary at the start of section `i` (i ≥ 1) to `t`, kept between its neighbours */
export function moveBoundary(i: number, t: number, merge: string) {
  const secs = sectionsOf(store.state.project);
  if (i < 1 || i >= secs.length) return;
  const [lo, hi] = boundaryRange(secs, i);
  const id = secs[i].card.id;
  editSections((b) => { const c = b.find((x) => x.id === id); if (c?.slot) c.slot.start = +Math.max(lo, Math.min(hi, t)).toFixed(3); }, merge);
}

/** how many blocks on all boards stand for these sections of the timeline */
export function refsTo(ids: string[]): number {
  const set = new Set(ids);
  return boardsOf(store.state.project).reduce((n, b) => n + b.board.filter((c) => isBlock(c) && set.has(c.ref!.id)).length, 0);
}
export const boardName = (id: string) => boardsOf(store.state.project).find((b) => b.id === id)?.name ?? id;

// ---- boards ---------------------------------------------------------------------------------------------------

export function createBoard(name?: string, board: BoardItem[] = [], layout?: BoardLayout): string {
  const n = boardsOf(store.state.project).length;
  const b = newPlanBoard(name?.trim() || `Board ${n + 1}`, board);
  if (layout && layout !== 'h') b.layout = layout; // (a row is the default)
  store.edit((p) => { (p.plan ??= { boards: [] }).boards.push(b); }, { scope: 'plan' });
  return b.id;
}

/** a page is named after its card: renaming it sets the card's title */
export function renameBoard(id: string, name: string) {
  const v = name.trim();
  if (!v) return;
  store.edit((p) => {
    if (id === MAIN) { (p.plan ??= { boards: [] }).mainName = v; return; }
    const b = p.plan?.boards.find((x) => x.id === id);
    if (b) b.name = v;
    const owner = pageOwners(p).get(id);
    if (owner) (owner.card as BoardItem).title = v;
  }, { scope: 'plan' });
}

/** where the `@names` on a board or page can be used: anywhere in the project (`global`), on it only (`local`), or on it
 *  and the pages under it (neither) */
export function setReach(id: string, reach: 'global' | 'local' | undefined) {
  store.edit((p) => {
    if (id === MAIN) { 
      const plan = (p.plan ??= { boards: [] });
      delete plan.mainGlobal; delete plan.mainLocal;
      if (reach === 'global') plan.mainGlobal = true; else if (reach === 'local') plan.mainLocal = true;
      return;
    }
    const b = p.plan?.boards.find((x) => x.id === id);
    if (!b) return;
    delete b.global; delete b.local;
    if (reach) b[reach] = true;
  }, { scope: 'plan', label: reach === 'global' ? `Share the references of ${boardName(id)}` : reach === 'local' ? `Keep the references of ${boardName(id)} to itself` : `Usual references for ${boardName(id)}` });
}
/** the media folder what goes to the footage from a board (and its pages) starts at; '' = the usual one again */
export function setMediaDir(id: string, dir: string) {
  const v = dir.trim().replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');
  if (v.split('/').some((x) => x.startsWith('.') || /[:*?"<>|]/.test(x)) || (v && v.split('/').some((x) => !x.trim()))) return pl.toast(`not a folder name: ${dir}`);
  store.edit((p) => {
    if (id === MAIN) { const plan = (p.plan ??= { boards: [] }); if (v) plan.mainMediaDir = v; else delete plan.mainMediaDir; return; }
    const b = p.plan?.boards.find((x) => x.id === id);
    if (!b) return;
    if (v) b.mediaDir = v; else delete b.mediaDir;
  }, { scope: 'plan', label: v ? `Media folder of ${boardName(id)}: ${v}` : `No media folder for ${boardName(id)}` });
}
/** the menu entry that sets it (a board's row, the board's background) */
export function mediaDirItem(id: string): { label: string; hint?: string; title: string; sub: ({ sep: true } | { input: string; value?: string; onSubmit: (v: string) => void } | { label: string; on?: boolean; run: () => void })[] } {
  const p = store.state.project;
  const own = id === MAIN ? p.plan?.mainMediaDir : p.plan?.boards.find((b) => b.id === id)?.mediaDir;
  const eff = boardMediaDir(p, id);
  const name = boardName(id).replace(/[\\/:*?"<>|]+/g, ' ').trim();
  const short = (v: string) => v.split('/').pop()!;
  return {
    label: 'Media folder', hint: eff ? short(eff) : undefined,
    title: `where its pictures and clips go when they are added to the footage${eff ? `: ${eff}${own ? '' : ' (from the board it is on)'}` : ''}`,
    sub: [
      { input: 'a folder, e.g. scene 2', value: own, onSubmit: (v) => setMediaDir(id, v) },
      ...(name && short(own ?? '') !== name ? [{ label: `“${name}”, like the board`, run: () => setMediaDir(id, name) }] : []),
      { label: own || !eff ? 'The usual one' : `From its board: ${short(eff)}`, on: !own, run: () => setMediaDir(id, '') },
    ],
  };
}
/** lay what is on a board out again: as a row, a column, wrapping rows, or not at all (`free`). Going free, each card
 *  stays where it is seen (`seen`: drawn top-left by id); coming from free, the layout takes the cards in the order
 *  they were seen in. One undo step. */
export function setBoardLayout(id: string, layout: BoardLayout, seen?: Map<string, { x: number; y: number }>) {
  const was = boardLayout(store.state.project, id);
  if (was === layout) return;
  store.edit((p) => {
    const plan = (p.plan ??= { boards: [] });
    const b = id === MAIN ? undefined : plan.boards.find((x) => x.id === id);
    if (id !== MAIN && !b) return;
    if (id === MAIN) { if (layout === 'h') delete plan.mainLayout; else plan.mainLayout = layout; } else if (layout === 'h') delete b!.layout; else b!.layout = layout;
    const d = cardsDraft(p, id);
    if (!d) return;
    const held = holderMap(d.board as BoardItem[]);
    const top = (d.board as BoardItem[]).filter((c) => !held.has(c.id));
    if (layout === 'free') {
      // where each is seen; not on screen (an agent): side by side, in their order
      let x = GRID;
      for (const c of top) {
        const q = seen?.get(c.id) ?? { x, y: GRID };
        shiftCards(d.board as BoardItem[], [c.id], Math.round(q.x - c.x), Math.round(q.y - c.y));
        x = snapTo(x + (c.kind === 'frame' ? c.w ?? FRAME_W : wOf(c)) + GRID * 2);
      }
      return;
    }
    const at = (c: BoardItem) => (was === 'free' ? c : seen?.get(c.id) ?? c);
    const order = [...top].sort(layout === 'v' ? (a, b) => at(a).y - at(b).y || at(a).x - at(b).x : layout === 'wrap' ? (a, b) => Math.round(at(a).y / 40) - Math.round(at(b).y / 40) || at(a).x - at(b).x : (a, b) => at(a).x - at(b).x || at(a).y - at(b).y);
    const topSet = new Set(top.map((c) => c.id));
    d.board = [...order, ...(d.board as BoardItem[]).filter((c) => !topSet.has(c.id))] as never;
  }, { scope: 'plan', label: `Lay out ${boardName(id)}: ${layout === 'free' ? 'free' : layout === 'v' ? 'column' : layout === 'wrap' ? 'wrap' : 'row'}` });
}

/** Put new (or moved) cards into a container of a board laid out automatically: ROOT or a frame, right before `before`
 *  or right after `after` (neither: at the end). New cards with no width of their own take the one their neighbours
 *  have. Returns false, changing nothing, when that container lays nothing out (free: place them by x / y). Works on a
 *  draft of the board's cards. */
export function flowPlace(boardId: string, cards: BoardItem[], ids: string[], container: string, o: { before?: string; after?: string; fresh?: boolean } = {}): boolean {
  const flows = flowsOf([...cards], boardLayout(store.state.project, boardId));
  if ((flows.layout.get(container) ?? 'free') === 'free') return false;
  const before = o.before ?? (o.after && (flows.in.get(o.after) ?? '') === container ? nextInFlow(cards, flows, o.after) : undefined);
  if (o.fresh) {
    const w = siblingW(cards, flows, container, new Set(ids));
    if (w && w !== CARD_W) for (const c of cards) if (ids.includes(c.id) && c.w === undefined && !isBox(c) && c.kind !== 'ref' && !c.gen) c.w = w;
  }
  insertCards(cards, ids, container, before);
  return true;
}

export const GLOBAL_HINT = 'cards on any board or page can use the @names on this one (off: only this page and the pages under it)';
export const LOCAL_HINT = 'the @names on this one can be used only on it: not on the pages under it, nor on any other board (for a board of rejects, say)';

/** the default board can be cleared but not removed. Its nested pages go with it; Ctrl+Z brings them all back. */
export function deleteBoard(id: string) {
  if (id === MAIN) return;
  const up = pageChain(store.state.project, id)[0] ?? MAIN; // where to go if this is the board open now
  store.edit((p) => {
    if (p.plan) { p.plan.boards = p.plan.boards.filter((b) => b.id !== id); if (p.plan.order) p.plan.order = p.plan.order.filter((x) => x !== id); }
    prunePlan(p);
  }, { scope: 'plan', label: 'Delete board' });
  if (pl.get().board === id) pl.open(up);
}

/** delete every board and page with no cards on it (the default board stays); returns how many went. Ctrl+Z brings them back. */
export function deleteEmptyBoards(): number {
  const empty = (store.state.project.plan?.boards ?? []).filter((b) => b.id !== MAIN && !b.board.length).map((b) => b.id);
  if (!empty.length) return 0;
  const gone = new Set(empty);
  const up = pl.get().board;
  store.edit((p) => {
    if (p.plan) { p.plan.boards = p.plan.boards.filter((b) => !gone.has(b.id)); if (p.plan.order) p.plan.order = p.plan.order.filter((x) => !gone.has(x)); }
    prunePlan(p);
  }, { scope: 'plan', label: 'Delete empty boards' });
  if (gone.has(up)) pl.open(MAIN);
  return empty.length;
}

export function duplicateBoard(id: string): string {
  const pages = store.state.project.plan?.boards ?? [];
  const into: PlanBoard[] = [];
  const copy = copyCards(cardsNow(id), pages, into); // nested pages are copied too
  const b = newPlanBoard(`${boardName(id)} copy`, copy);
  store.edit((p) => { (p.plan ??= { boards: [] }).boards.push(b, ...into); }, { scope: 'plan', label: 'Duplicate board' });
  return b.id;
}

/** move a row of the side panel's tree before or after another with the same parent: top-level boards by the list's
 *  order; frames and pages by the order of the cards that place them on their board */
export function placeNode(node: TreeNode, to: TreeNode, after: boolean) {
  if (node.key === to.key) return;
  if (!node.card || !to.card) {
    if (node.card || to.card) return;
    const ids = boardsOf(store.state.project).filter((b) => b.depth === 0).map((b) => b.id).filter((id) => id !== node.board);
    const i = ids.indexOf(to.board);
    if (i < 0) return;
    ids.splice(i + (after ? 1 : 0), 0, node.board);
    store.edit((p) => { (p.plan ??= { boards: [] }).order = ids; }, { scope: 'plan', label: 'Reorder boards' });
    return;
  }
  if (node.host !== to.host) return;
  store.edit((p) => {
    const list = cardsDraft(p, node.host!)?.board as BoardItem[] | undefined;
    if (!list) return;
    // the order of what holds them: a frame's members, or the board's own (that of its list)
    const held = holderMap(list);
    const home = held.get(to.card!) ?? '';
    if ((held.get(node.card!) ?? '') !== home) return;
    const order = home ? list.find((c) => c.id === home)?.members ?? [] : list.filter((c) => !held.has(c.id)).map((c) => c.id);
    const rest = order.filter((id) => id !== node.card);
    const j = rest.indexOf(to.card!);
    if (j < 0) return;
    insertCards(list, [node.card!], home, after ? rest[j + 1] : to.card);
  }, { scope: 'plan', label: node.type === 'frame' ? 'Reorder frames' : 'Reorder pages' });
}

/** drag a board or page row of the side panel onto another row: `into` nests it in that board (a page: a card there that
 *  opens it) or frame; `before` / `after` put it next to the row, at the row's level: top level (a board row: out of its
 *  page card, which goes) or among a host's cards (a page row or frame row). Returns false when it can't go there. */
export function moveBoard(node: TreeNode, to: TreeNode, where: 'before' | 'after' | 'into'): boolean {
  if (node.type === 'frame' || node.key === to.key) return false;
  const proj = store.state.project;
  const id = node.board;
  const owner = pageOwners(proj).get(id);
  // the destination: top level, or a board's card list (in a frame, before a card)
  const top = where !== 'into' && to.type === 'board';
  const host = top ? undefined : where === 'into' ? to.board : to.host!;
  if (id === MAIN && !top) return false;
  if (host && (host === id || pageChain(proj, host).includes(id))) { pl.toast(`A board can't go inside itself`); return false; }
  if (top) {
    if (!owner) { placeNode(node, to, where === 'after'); return true; }
    // out of its page card: a board of its own, where the row was dropped
    const ids = boardsOf(proj).filter((b) => b.depth === 0).map((b) => b.id);
    const i = ids.indexOf(to.board);
    if (i < 0) return false;
    ids.splice(i + (where === 'after' ? 1 : 0), 0, id);
    store.edit((p) => {
      const b = p.plan?.boards.find((x) => x.id === id);
      const src = cardsDraft(p, owner.board);
      if (!b || !src) return;
      b.name = pageLabel(owner.card);
      delete (b as { nested?: boolean }).nested;
      release(src.board, [owner.card.id]);
      src.board = src.board.filter((c) => c.id !== owner.card.id);
      (p.plan ??= { boards: [] }).order = ids;
      prunePlan(p);
    }, { scope: 'plan', label: 'Move board to the top level' });
    return true;
  }
  const home = host!;
  // inside the host: the container (a frame, or the board itself) and the card to go before
  const list0 = cardsNow(home);
  const anchor = where === 'into' ? undefined : to.card!;
  const holders = holderMap(list0);
  const container = where === 'into' ? to.frame ?? ROOT : holders.get(anchor!) ?? ROOT;
  store.edit((p) => {
    const dst = cardsDraft(p, home);
    if (!dst) return;
    let cardId: string;
    if (owner) {
      cardId = owner.card.id;
      if (owner.board !== home) {
        const src = cardsDraft(p, owner.board);
        const card = src?.board.find((c) => c.id === cardId);
        if (!src || !card) return;
        const copy: BoardItem = JSON.parse(JSON.stringify(card));
        release(src.board, [cardId]);
        src.board = src.board.filter((c) => c.id !== cardId);
        const at = nextFree(dst.board);
        copy.x = at.x; copy.y = at.y;
        dst.board.push(copy);
      }
    } else {
      const b = p.plan?.boards.find((x) => x.id === id);
      if (!b) return;
      cardId = uid('b');
      const at = nextFree(dst.board);
      dst.board.push({ id: cardId, kind: 'note', title: b.name, text: '', tags: [], x: at.x, y: at.y, page: id });
      b.nested = true;
      if (p.plan?.order) p.plan.order = p.plan.order.filter((x) => x !== id);
    }
    let before = anchor;
    if (where === 'after') {
      const order = container === ROOT ? dst.board.filter((c) => !holderMap(dst.board).has(c.id)).map((c) => c.id) : dst.board.find((c) => c.id === container)?.members ?? [];
      const rest = order.filter((x) => x !== cardId);
      before = rest[rest.indexOf(anchor!) + 1];
    }
    insertCards(dst.board, [cardId], container, before);
  }, { scope: 'plan', label: owner ? 'Move page' : 'Nest board' });
  return true;
}

export function renameFrame(boardId: string, id: string, name: string) {
  editBoard(boardId, (d) => { const f = d.board.find((c) => c.id === id); if (f) f.title = name.trim() || undefined; }, { label: 'Label frame' });
}
/** the frame goes, what is in it stays */
export function removeFrame(boardId: string, id: string) {
  const before = cardsNow(boardId);
  editBoard(boardId, (d) => takeOff(d, new Set([id]), before, new Map(), flowsOf(before, boardLayout(store.state.project, boardId))), { label: 'Delete frame' });
}

// ---- nested pages ----------------------------------------------------------------------------------------------

/** make a page of each of these cards: a card with its own board inside it. The card stays where it is, as the page's header. */
export function makePages(boardId: string, ids: string[]): string[] {
  const made: string[] = [];
  store.edit((p) => {
    const host = cardsDraft(p, boardId);
    if (!host) return;
    for (const c of host.board) {
      if (!ids.includes(c.id) || c.page || isBox(c) || c.kind === 'ref') continue;
      const pb = { ...newPlanBoard(pageLabel(c)), nested: true };
      (p.plan ??= { boards: [] }).boards.push(pb);
      c.page = pb.id;
      made.push(pb.id);
    }
  }, { scope: 'plan', label: ids.length > 1 ? 'Make pages' : 'Make page' });
  return made;
}

/** a page from several cards: they move onto a new page, and a card titled `title` takes their place (at the top-left of the selection) */
export function pageFromSelection(boardId: string, ids: string[], title: string): string | undefined {
  const v = title.trim();
  const host0 = cardsNow(boardId);
  const set = new Set(withMembers(ids, host0));
  const picked = host0.filter((c) => set.has(c.id));
  if (picked.length < 2 || !v) return undefined;
  // what is in a group or frame moves with it: only the outer cards are placed
  const held = holderMap(picked);
  const outer = picked.filter((c) => !held.has(c.id));
  const around = enclosingFrame(outer.map((c) => c.id), host0);
  const x0 = Math.min(...outer.map((c) => c.x)), y0 = Math.min(...outer.map((c) => c.y));
  const head: BoardItem = { id: uid('b'), kind: 'note', title: v, text: '', tags: [], x: snapTo(x0), y: snapTo(y0) };
  const pb = { ...newPlanBoard(v), nested: true };
  store.edit((p) => {
    const host = cardsDraft(p, boardId);
    if (!host) return;
    const moved: BoardItem[] = JSON.parse(JSON.stringify(host.board.filter((c) => set.has(c.id))));
    const dx = GRID * 1 - x0, dy = GRID + estH(head) + GRID * 2 - y0; // the page's heading sits at the top; the cards go below it
    for (const c of moved) { c.x += dx; c.y += dy; }
    pb.board = moved;
    head.page = pb.id;
    host.board = host.board.filter((c) => !set.has(c.id));
    for (const g of host.board) if (g.members) g.members = g.members.filter((m) => !set.has(m));
    host.board.push(head);
    setFrame(host.board, [head.id], around); // the card takes the cards' place, in their frame too
    (p.plan ??= { boards: [] }).boards.push(pb);
    prunePlan(p);
  }, { scope: 'plan', label: 'Make page from selection' });
  pl.select([head.id]);
  return pb.id;
}

/** take a page away from its card: the cards on it go onto the card's board, to the right of it, and the page is gone */
export function unmakePage(boardId: string, cardId: string) {
  store.edit((p) => {
    const host = cardsDraft(p, boardId);
    const card = host?.board.find((c) => c.id === cardId);
    if (!host || !card?.page || !p.plan) return;
    const pid = card.page;
    const kids = p.plan.boards.find((b) => b.id === pid)?.board ?? [];
    if (kids.length) {
      const held = holderMap(kids);
      const outer = kids.filter((c) => !held.has(c.id));
      const bb = bbox(outer.length ? outer : kids, new Map());
      const dx = snapTo(card.x + wOf(card) + GRID * 2 - bb.x0), dy = snapTo(card.y - bb.y0);
      const moved: BoardItem[] = JSON.parse(JSON.stringify(kids));
      for (const k of moved) { k.x += dx; k.y += dy; }
      host.board.push(...moved);
      const around = enclosingFrame([card.id], host.board);
      if (around) setFrame(host.board, outer.map((c) => c.id), around);
    }
    delete card.page;
    p.plan.boards = p.plan.boards.filter((b) => b.id !== pid);
  }, { scope: 'plan', label: 'Remove page' });
}

// ---- cards ------------------------------------------------------------------------------------------------------

/** where new cards land when the caller has no position: below everything, aligned left */
export function nextFree(cards: BoardItem[]): { x: number; y: number } {
  if (!cards.length) return { x: 20, y: 20 };
  const b = bbox(cards, new Map());
  return { x: snapTo(b.x0), y: snapTo(b.y1 + 40) };
}

/** blocks for these sections, one under the other from `at` (in song order, whatever order the ids are in) */
export function sectionBlocks(ids: string[], at: { x: number; y: number }): BoardItem[] {
  let y = at.y + GRID; // a block's label stands above it
  return sectionsOf(store.state.project).filter((x) => ids.includes(x.card.id)).map((x) => {
    const r: BoardItem = { id: uid('f'), kind: 'frame', tags: [], x: at.x, y, w: BLOCK_W, h: BLOCK_H, members: [], ref: { board: TIMELINE, id: x.card.id } };
    y += BLOCK_H + GRID * 2;
    return r;
  });
}

/** put sections on a board as blocks, below what is there; returns their ids */
export function sectionsToBoard(board: string, ids: string[]): string[] {
  const blocks = sectionBlocks(ids, nextFree(cardsNow(board)));
  addCards(board, blocks, `Add ${blocks.length} block${blocks.length === 1 ? '' : 's'}`);
  return blocks.map((r) => r.id);
}

export function addCards(id: string, items: BoardItem[], label?: string) {
  if (!items.length) return;
  editBoard(id, (d) => { d.board.push(...items); }, label ? { label } : undefined);
}

/** would moving these cards to board `to` put a page inside itself (or inside a page nested in it)? */
export function intoItself(to: string, cards: BoardItem[]): boolean {
  const within = new Set([to, ...pageChain(store.state.project, to)]);
  return cards.some((c) => c.page && within.has(c.page));
}

/** move cards as they are (same ids, timeline slots and pages) to a board, or about their own; `at` places the outer
 *  ones, as drawn; `into`: a frame there that takes them. References to them follow. Returns how many moved. */
export function moveCards(ids: string[], from: string, to: string, at: (c: BoardItem) => { x: number; y: number }, into?: string): number {
  const all = cardsNow(from);
  const set = new Set(withMembers(ids, all));
  const src = all.filter((c) => set.has(c.id));
  if (!src.length || (into && set.has(into))) return 0;
  if (from !== to && intoItself(to, src)) { pl.toast(`A page can't go inside itself`); return 0; }
  const held = holderMap(src); // placed by the group or frame they are in
  const outer = src.filter((c) => !held.has(c.id));
  const places = new Map(outer.map((c) => [c.id, at(c)]));
  store.edit((p) => {
    const a = cardsDraft(p, from), b = cardsDraft(p, to);
    if (!a || !b) return;
    for (const g of a.board) if (g.members && !set.has(g.id)) g.members = g.members.filter((m) => !set.has(m));
    for (const [id, q] of places) { const c = a.board.find((x) => x.id === id); if (c) shiftCards(a.board, [id], q.x - c.x, q.y - c.y); }
    if (from !== to) {
      const moved: BoardItem[] = JSON.parse(JSON.stringify(a.board.filter((c) => set.has(c.id))));
      a.board = a.board.filter((c) => !set.has(c.id));
      b.board.push(...moved);
      for (const list of [p.plan?.main?.board ?? [], ...(p.plan?.boards ?? []).map((x) => x.board)]) {
        for (const c of list) if (c.ref && c.ref.board === from && set.has(c.ref.id)) c.ref.board = to;
      }
    }
    intoFrame((to === from ? a : b).board, outer.map((c) => c.id), into);
    prunePlan(p);
  }, { scope: 'plan', label: from === to ? 'Move cards' : `Move ${src.length} card${src.length === 1 ? '' : 's'} to ${boardName(to)}` });
  return src.length;
}

/** copy or move cards to another board, or into frame `into` there (links to cards that stay behind are dropped from the copies) */
export function sendCards(ids: string[], from: string, to: string, copy: boolean, into?: string) {
  if (from === to && !into) return 0;
  const all = cardsNow(from);
  const set = new Set(withMembers(ids, all));
  const src = all.filter((c) => set.has(c.id));
  if (!src.length || (into && from === to && set.has(into))) return 0;
  if (!copy && from !== to && intoItself(to, src)) { pl.toast(`A page can't go inside itself`); return 0; }
  const held = holderMap(src), grouped = parentMap(src);
  const outer = src.filter((c) => !held.has(c.id));
  if (from === to && !copy) { // into a frame of the same board: the cards keep their ids
    const at = spotIn(to, into!);
    const bb = bbox(outer.filter((c) => !grouped.has(c.id)), new Map());
    return moveCards(ids, from, to, (c) => ({ x: at.x + c.x - bb.x0, y: at.y + c.y - bb.y0 }), into);
  }
  const target = cardsNow(to);
  const at = into ? spotIn(to, into) : nextFree(target);
  const fresh = unpackCards(packCards(src), at); // a copy: no page of its own
  fresh.forEach((c, i) => {
    if (src[i].slot) c.slot = { ...src[i].slot! };
    if (!copy && src[i].page) c.page = src[i].page; // a move keeps the page with its card
  });
  const top = fresh.filter((_, i) => !held.has(src[i].id)).map((c) => c.id);
  store.edit((p) => {
    const dst = to === MAIN ? ((p.plan ??= { boards: [] }).main ??= { board: [] }) : p.plan?.boards.find((b) => b.id === to);
    if (!dst) return;
    (dst.board as BoardItem[]).push(...fresh);
    intoFrame(dst.board as BoardItem[], top, into);
    if (!copy) {
      const srcB = from === MAIN ? p.plan?.main : p.plan?.boards.find((b) => b.id === from);
      if (srcB) {
        srcB.board = (srcB.board as BoardItem[]).filter((c) => !set.has(c.id));
        for (const g of srcB.board as BoardItem[]) if (g.members) g.members = g.members.filter((m) => !set.has(m));
      }
    }
    prunePlan(p);
  }, { scope: 'plan', label: `${copy ? 'Copy' : 'Move'} ${src.length} card${src.length === 1 ? '' : 's'} to ${boardName(to)}` });
  return src.length;
}

// ---- images ----------------------------------------------------------------------------------------------------

/** pictures and video clips both go on cards */
export const isImageFile = (f: File | Blob, name = '') => f.type.startsWith('image/') || f.type.startsWith('video/') || IMAGE_EXT.test(name || (f as File).name || '') || VIDEO_EXT.test(name || (f as File).name || '');

/** store a card attachment in <project>/ideas/ and return its project-relative path */
export async function uploadCardFile(file: File | Blob, name?: string): Promise<string> {
  const base = (name ?? (file as File).name ?? '').replace(/\.[a-z0-9]+$/i, '') || (file.type.startsWith('audio/') ? 'audio' : file.type.startsWith('video/') ? 'clip' : 'image');
  const r = await fetch(`api/plan/image?${new URLSearchParams({ name: base, type: file.type || '' })}`, { method: 'PUT', body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.path as string;
}
export const uploadImage = uploadCardFile;

/** the picture a card amounts to, if it is nothing but one: a picture card (`current`: the picture it is showing) or image footage */
export function cardPicture(card: BoardItem, current?: string): string | undefined {
  let b = card;
  if (b.kind === 'ref') {
    const t = b.refView === 'card' ? refTarget(store.state.project, b.ref) : undefined;
    if (!t) return undefined;
    b = asShown(b, t.card);
  }
  if (b.kind === 'media') { const m = store.state.media.find((x) => x.id === b.media); return m?.kind === 'image' ? m.src : undefined; }
  if (!pictureOnly(b)) return undefined;
  const src = current ?? cardImages(b)[0];
  return isVideoSrc(src) ? undefined : src;
}

/** an image file as a PNG (the one picture format the clipboard takes) at its full size; a PNG goes as it is */
async function asPng(src: string): Promise<Blob> {
  const r = await fetch(imageUrl(src));
  if (!r.ok) throw new Error(`${src}: ${r.statusText}`);
  const blob = await r.blob();
  if (blob.type === 'image/png') return blob;
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c.convertToBlob({ type: 'image/png' });
}

const dataUrl = (b: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => bad(r.error); r.readAsDataURL(b); });

/** put the image itself on the system clipboard; with `pack`, pasting on a board gives those cards back. Call from a user gesture. */
export async function copyImage(src: string, pack?: CardPack): Promise<void> {
  const png = asPng(src);
  const flavours: Record<string, Promise<Blob>> = { 'image/png': png };
  if (pack) flavours['text/html'] = png.then(async (b) => new Blob([pictureHtml(await dataUrl(b), pack)], { type: 'text/html' }));
  await navigator.clipboard.write([new ClipboardItem(flavours)]);
}

/** cards onto the clipboard from a copy / cut event. A lone picture card goes as its image, which any app can paste;
 *  until that is ready (or if it can't be read) the clipboard holds the card alone. Resolves true when the image went. */
export function writeCards(e: ClipboardEvent, items: BoardItem[], pack: CardPack, text: string, current?: string): Promise<boolean> {
  e.preventDefault();
  e.clipboardData?.setData(CLIP_MIME, JSON.stringify(pack));
  e.clipboardData?.setData('text/plain', text);
  const src = items.length === 1 ? cardPicture(items[0], current) : undefined;
  return src ? copyImage(src, pack).then(() => true) : Promise.resolve(false);
}

/** one card onto the clipboard from a button: a copy event of our own, so it lands exactly as Ctrl+C would leave it */
export function copyCard(item: BoardItem, board?: string, current?: string): Promise<boolean> {
  let done: Promise<boolean> | undefined;
  const take = (e: ClipboardEvent) => { e.stopImmediatePropagation(); done = writeCards(e, [item], packCards([item], [item], board), cardsAsText([item]), current); };
  window.addEventListener('copy', take, true);
  document.execCommand('copy');
  window.removeEventListener('copy', take, true);
  return done ?? Promise.reject(new Error('the clipboard is not available'));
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
  const url = src.split('/').map(encodeURIComponent).join('/');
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
export const genInfo = (): Promise<GenInfo> => fetch('api/plan/generate/info').then((r) => r.json());

/** make a picture (or, with `ref`, edit that picture by instruction); resolves with its project-relative path.
 *  Same request twice = the same file, at once. */
export interface GenStatus { state: string; stage?: string; done?: number; total?: number; ahead?: number; secs?: number; error?: string }
export async function generateFile(prompt: string, size: { w: number; h: number } | null, o: { seed?: number; steps?: number; ref?: string; /** what to call the file */ name?: string; onStart?: (out: string) => void; onStatus?: (s: GenStatus) => void; onSecs?: (secs: number) => void } = {}): Promise<string> {
  const r = await fetch('api/plan/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, width: size?.w, height: size?.h, seed: o.seed, steps: o.steps, ref: o.ref }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  const out = j.out as string;
  o.onStart?.(out);
  for (let i = 0; !j.cached; i++) {
    await new Promise((res) => setTimeout(res, i < 8 ? 250 : 500));
    const s: GenStatus = await fetch(`api/plan/generate/status?out=${encodeURIComponent(out)}`).then((x) => x.json());
    if (s.state === 'done') { if (s.secs !== undefined) o.onSecs?.(s.secs); break; }
    if (s.state === 'error') throw new Error(s.error ?? 'generation failed');
    o.onStatus?.(s);
  }
  if (!o.name) return out;
  const n = await fetch('api/plan/generate/name', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ out, name: o.name, keep: !!j.cached }) });
  return n.ok ? (await n.json()).path : out; // (it has the name it was made under)
}

/** stop pictures: queued ones are dropped, the running one stops between two steps */
export const cancelImages = (outs: string[]) => fetch('api/plan/generate/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outs }) }).catch(() => { /* gone */ });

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
