// A board as an outline: its frames in order, what is in each and how far it is, in a line each. The same one for the person (the Outline
// view: editor/plan/Outline.tsx) and for agents (plan_get_outline), who send one back to put the board in order (arrangeBoard: plan_arrange). Pure.
import { isApproved, isRejected, verdictState } from './gen';
import { isFinished, isWaiting, madeOn, mediumOf, tally, tallyText, wordsIn, type Made, type Medium, type Tally } from './boardFold';
import { flowKids, flowsOf, FRAME_W, holderMap, holdersOf, insertCards, isBlock, isBox, plainText, ROOT, statusOf, type Status } from './plan';
import { uid } from './project';
import type { BoardItem, BoardLayout } from './types';

export interface OutlineNode {
  card: BoardItem;
  /** what it is called, in one line */
  name: string;
  kind: 'frame' | 'block' | 'group' | 'card';
  kids: OutlineNode[];
  /** a card's own sort; a frame has none */
  medium?: Medium;
  prompt?: boolean;
  /** of everything in it, at any depth */
  tally?: Tally;
  finished?: boolean;
  /** in it (or itself): waiting for a generation or an answer, and generated but not judged */
  waiting: number;
  unjudged: number;
  /** in it (or itself): new since the person looked */
  fresh: number;
  status?: Status;
}

const line = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export function outlineOf(cards: BoardItem[], root: BoardLayout, o: { media?: { id: string }[]; fresh?: (id: string) => boolean; nameOf?: (c: BoardItem) => string | undefined } = {}): OutlineNode[] {
  const flows = flowsOf(cards, root), m = madeOn(cards);
  const done = new Set<string>();
  const nameOf = (c: BoardItem, medium?: Medium) => {
    const own = o.nameOf?.(c) ?? c.title?.trim();
    if (own) return line(own, 90);
    if (isBox(c)) return '';
    const words = plainText(c.text).trim();
    if (words) return line(words, 60);
    const of = (m.from.get(c.id) ?? []).map((id) => m.byId.get(id)?.title?.trim()).find(Boolean);
    return of ? `${medium ?? 'card'} from ${of}` : medium ?? 'card';
  };
  const node = (c: BoardItem, depth: number): OutlineNode => {
    done.add(c.id);
    const box = isBox(c);
    const kids = box && depth < 40 ? inside(c.id, depth + 1) : [];
    const all = (list: OutlineNode[]): BoardItem[] => list.flatMap((k) => [k.card, ...all(k.kids)]);
    const medium = box || c.kind === 'ref' ? undefined : mediumOf(c);
    const sum = (k: 'waiting' | 'unjudged' | 'fresh') => kids.reduce((n, x) => n + x[k], 0);
    return {
      card: c, kids, name: nameOf(c, medium), kind: isBlock(c) ? 'block' : c.kind === 'frame' ? 'frame' : c.kind === 'group' ? 'group' : 'card',
      ...(medium ? { medium } : {}), ...(medium === 'text' && m.results.has(c.id) ? { prompt: true } : {}),
      ...(box ? { tally: tally(all(kids), m), finished: isFinished(c, cards, o.media) } : {}),
      waiting: sum('waiting') + (isWaiting(c) ? 1 : 0),
      unjudged: sum('unjudged') + (!box && c.kind !== 'ref' && !c.derived && verdictState(c) === 'open' ? 1 : 0),
      fresh: sum('fresh') + (o.fresh?.(c.id) ? 1 : 0),
      ...(statusOf(c) ? { status: statusOf(c) } : {}),
    };
  };
  const inside = (k: string, depth: number): OutlineNode[] => {
    const order = flowKids(cards, flows, k).flatMap((id) => m.byId.get(id) ?? []), set = new Set(order);
    const loose = (k === ROOT ? cards : (m.byId.get(k)?.members ?? []).flatMap((id) => m.byId.get(id) ?? [])).filter((c) => (flows.in.get(c.id) ?? ROOT) === k && !set.has(c));
    return [...order, ...loose].filter((c) => !done.has(c.id)).map((c) => node(c, depth));
  };
  const out = inside(ROOT, 0);
  return [...out, ...cards.filter((c) => !done.has(c.id)).map((c) => node(c, 1))]; // (in a loop of frames: still there)
}

/** the outline as an agent reads it: a line for each frame, and for each card when `each` */
export function outlineText(nodes: OutlineNode[], each: boolean, depth = 0): string[] {
  const pad = '  '.repeat(depth);
  return nodes.flatMap((n) => {
    if (n.kind === 'card') return each || n.waiting || n.unjudged || n.fresh || depth === 0 ? [pad + cardText(n)] : [];
    const t = n.tally!;
    const bits = [
      n.status ? n.status.toUpperCase() : n.finished ? 'finished' : '',
      isApproved(n.card) ? 'APPROVED' : isRejected(n.card) ? 'REJECTED' : '',
      tallyText(t) || 'empty',
      [t.approved ? `${t.approved} approved` : '', t.rejected ? `${t.rejected} rejected` : '', n.unjudged ? `${n.unjudged} NOT JUDGED` : '', n.waiting ? `${n.waiting} WAITING` : '', n.fresh ? `${n.fresh} not seen yet` : ''].filter(Boolean).join(', '),
    ].filter(Boolean);
    return [`${pad}[${n.card.id}] ${n.kind === 'group' ? 'group' : n.kind === 'block' ? 'section' : ''}${n.kind === 'frame' ? '' : ' '}"${n.name}"${n.card.layout ? ` (${n.card.layout})` : ''}: ${bits.join('; ')}`, ...outlineText(n.kids, each, depth + 1)];
  });
}
function cardText(n: OutlineNode): string {
  const c = n.card;
  const what = c.kind === 'ref' ? 'reference' : n.medium === 'text' ? `${n.prompt ? 'prompt' : 'text'}, ${wordsIn(c)} words` : `${n.medium}`;
  const marks = [c.proposal ? 'PROPOSED' : c.gen ? (c.gen.error ? 'FAILED' : 'GENERATING') : c.ask ? 'ASKS' : '', isApproved(c) ? 'approved' : isRejected(c) ? 'rejected' : n.unjudged ? 'NOT JUDGED' : '', c.derived ? 'a crop' : '', n.status ?? '', c.page ? `page [${c.page}]` : '', n.fresh ? 'not seen yet' : ''].filter(Boolean);
  return `- [${c.id}] ${n.name === n.medium ? '' : `"${n.name}" `}(${what})${marks.length ? ` ${marks.join(', ')}` : ''}`;
}
/** what there is to look at first: how many shots are finished, and what is open */
export function outlineHead(nodes: OutlineNode[]): string {
  const frames: OutlineNode[] = [];
  const walk = (l: OutlineNode[]) => l.forEach((n) => { if (n.kind === 'frame' || n.kind === 'block') frames.push(n); walk(n.kids); });
  walk(nodes);
  const sum = (k: 'waiting' | 'unjudged' | 'fresh') => nodes.reduce((a, n) => a + n[k], 0);
  const leaf = frames.filter((f) => !f.kids.some((k) => k.kind === 'frame'));
  return [`${frames.length} frame${frames.length === 1 ? '' : 's'}`, leaf.length ? `${leaf.filter((f) => f.finished).length} of ${leaf.length} finished` : '', sum('unjudged') ? `${sum('unjudged')} not judged` : '', sum('waiting') ? `${sum('waiting')} waiting` : '', sum('fresh') ? `${sum('fresh')} not seen by the person yet` : ''].filter(Boolean).join(', ');
}

// ---- sending one back --------------------------------------------------------------------------------------------

/** a card or frame by its id, or a frame with what goes in it: `frame` is its id, or a label (the one that has it, else a new one) */
export type ArrangeItem = string | { frame: string; title?: string; layout?: string; items?: ArrangeItem[] };
export interface Arranged { /** new frames */ made: string[]; /** frames left empty by it, gone */ gone: string[]; /** cards and frames put in place */ placed: number }
const LAYOUTS = ['h', 'v', 'wrap', 'free'];

/** Put a board (or what is in frame `into`) in the order of an outline: each list is laid out in its order, in the frame it is under. What is
 *  not named stays where it is, after what is named there. Frames this leaves with nothing in them go. Works on a draft; throws before it
 *  changes anything when the outline can't be followed. */
export function arrangeBoard(cards: BoardItem[], items: ArrangeItem[], into?: string): Arranged {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const frames = cards.filter((c) => c.kind === 'frame');
  interface Step { id: string; fresh?: BoardItem; title?: string; layout?: string; kids?: Step[] }
  const read = (x: ArrangeItem, path: string[]): Step => {
    const ref = (typeof x === 'string' ? x : x && typeof x === 'object' ? x.frame : '') as unknown;
    const want = typeof ref === 'string' ? ref.trim().replace(/^\[(.*)\]$/, '$1') : '';
    if (!want) throw new Error('each item is the id of a card or frame, or { frame: "id or label", items: [...] }');
    let c = byId.get(want);
    if (typeof x === 'string') {
      const named = c ? [] : frames.filter((f) => f.title?.trim().toLowerCase() === want.toLowerCase());
      if (!c && named.length === 1) c = named[0];
      if (!c) throw new Error(`no card or frame "${want}" on this board${named.length > 1 ? ' (several frames have that label: use the id)' : ''}`);
      if (seen.has(c.id)) throw new Error(`[${c.id}] is in the outline twice`);
      seen.add(c.id);
      return { id: c.id };
    }
    if (c && !isBox(c)) throw new Error(`[${c.id}] is a card, not a frame: give its id alone`);
    if (!c) {
      const named = frames.filter((f) => f.title?.trim().toLowerCase() === want.toLowerCase() && !seen.has(f.id));
      if (named.length > 1) throw new Error(`several frames are called "${want}" (${named.map((f) => `[${f.id}]`).join(', ')}): use the id`);
      c = named[0];
    }
    if (c && seen.has(c.id)) throw new Error(`[${c.id}] is in the outline twice`);
    if (c && path.includes(c.id)) throw new Error(`[${c.id}] can't go into itself`);
    const layout = typeof x.layout === 'string' && x.layout ? x.layout : undefined;
    if (layout && layout !== 'auto' && !LAYOUTS.includes(layout)) throw new Error(`layout is h, v, wrap, free or auto, not "${layout}"`);
    if (c?.kind === 'group' && layout === 'free') throw new Error(`[${c.id}] is a group: h, v or wrap`);
    const fresh: BoardItem | undefined = c ? undefined : { id: uid('f'), kind: 'frame', tags: [], x: 0, y: 0, title: x.title?.trim() || want, members: [] };
    const id = (c ?? fresh)!.id;
    seen.add(id);
    const list = x.items === undefined ? undefined : Array.isArray(x.items) ? x.items : (() => { throw new Error(`items of "${want}" is a list`); })();
    const kids = list?.map((k) => read(k, [...path, id]));
    if (c?.kind === 'group' && kids?.some((k) => isBox(byId.get(k.id) ?? { kind: 'frame' }))) throw new Error(`[${c.id}] is a group: it holds cards only`);
    return { id, fresh, ...(c && x.title?.trim() ? { title: x.title.trim() } : {}), layout, kids };
  };
  if (!Array.isArray(items) || !items.length) throw new Error('items is the outline: a list of ids and frames');
  const steps = items.map((x) => read(x, into ? [into] : []));
  const held = holderMap(cards);
  if (into) for (const id of [into, ...holdersOf(into, held)]) if (seen.has(id)) throw new Error(`[${id}] holds the frame this goes into: leave it out`);

  const had = new Set(cards.filter((c) => isBox(c) && c.members?.length).map((c) => c.id));
  const made: string[] = [];
  let placed = 0;
  const put = (list: Step[], container: string) => {
    for (const s of list) if (s.fresh) { cards.push(s.fresh); made.push(s.id); }
    const ids = list.map((s) => s.id);
    for (const c of cards) if (seen.has(c.id) && ids.includes(c.id)) delete c.abs;
    // what was there and is not named stays, after what is
    const free = container === ROOT ? cards.filter((c) => !holderMap(cards).has(c.id)).map((c) => c.id) : cards.find((c) => c.id === container)?.members ?? [];
    insertCards(cards, ids, container, free.find((id) => !ids.includes(id)));
    placed += ids.length;
    for (const s of list) {
      const c = cards.find((q) => q.id === s.id);
      if (!c) continue;
      if (s.title && !isBlock(c)) c.title = s.title;
      if (s.layout === 'auto') delete c.layout; else if (s.layout) c.layout = s.layout as BoardItem['layout'];
      if (s.layout && s.layout !== 'free' && c.kind === 'frame') delete c.w; // (as wide as what is in it)
      if (s.layout === 'free') { c.w ??= FRAME_W; }
      if (s.kids) put(s.kids, s.id);
    }
  };
  put(steps, into ?? ROOT);
  const gone: string[] = [];
  for (let again = true; again;) { // (a frame that held only such frames goes too)
    again = false;
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i];
      if (c.kind !== 'frame' || isBlock(c) || c.id === into || seen.has(c.id) || !had.has(c.id) || c.members?.some((id) => cards.some((q) => q.id === id))) continue;
      cards.splice(i, 1);
      for (const q of cards) if (q.members?.includes(c.id)) q.members = q.members.filter((id) => id !== c.id);
      gone.push(c.id);
      again = true;
    }
  }
  return { made, gone, placed };
}
