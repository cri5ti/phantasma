// The script's nodes (chapters and scenes) inside ONE CodeMirror document. On disk each node is its own file (.ideas/scripts2.md
// §3.2); the editor shows them as one text so selection, find, undo and scrolling cross scene boundaries. This state field
// keeps every node's id attached to its text while the person types:
//   · a node starts at its heading line (the first node always starts at 0, heading or not);
//   · typing a new heading splits a node: the earlier part keeps its id, the new part gets a new one;
//   · breaking or deleting a heading merges the node into the one before; its id is remembered (`merged`) so links and
//     Plan references that name it still resolve, and is handed back if a heading is typed again at the same place
//     (`ghosts`) — retyping a heading must not lose the scene's identity;
//   · `moveBlock` moves a run of nodes (the outline's drag) and `moveNode` swaps neighbours; both keep the ids and the links.
// Pure CodeMirror state (no DOM): src/editor/script/test (a script run by node) exercises it.
import { type ChangeDesc, type EditorState, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { classify, startsNode, type Line } from '../../core/fountain';
import { linkField, setPlaced } from './links';

export interface NodeMark { id: string; from: number }
interface Ghost { id: string; pos: number }
export interface NodeState {
  nodes: NodeMark[];
  /** ids that were absorbed by the node before them → the id that holds their text now */
  merged: Record<string, string>;
  /** nodes whose heading vanished a moment ago: a heading typed at the same place takes the id back */
  ghosts: Ghost[];
  /** counter for new ids (ids are `sc_` + base-36 of a random number; the counter only breaks ties in tests) */
  seq: number;
}

export interface NodeSpan { id: string; from: number; to: number; line: Line; first: number }

/** replace the node list by hand (a loaded script; a node moved): positions are in the new document */
export const setNodes = StateEffect.define<{ nodes: NodeMark[]; merged?: Record<string, string> }>();
/** the editor saved: forget ghosts */
export const commitNodes = StateEffect.define<null>();

let idMaker: () => string = () => 'sc_' + Math.random().toString(36).slice(2, 10);
/** tests make ids predictable */
export const useIds = (f: () => string) => { idMaker = f; };

const MAX_GHOSTS = 24;

/** map the old marks through the change, then make them agree with the headings the new text has */
function reconcile(doc: Text, text: string, marks: { id: string; pos: number }[], v: NodeState): NodeState {
  const lines = classify(text);
  const isStart = (i: number) => i === 0 || startsNode(lines[i]);
  const claims = new Map<number, string>(); // line index → id
  const released: string[] = [];
  marks[0] = { ...marks[0], pos: 0 };
  // from the last to the first: when two nodes land on one heading (the first one's heading was deleted), the later one
  // is the one whose heading it is
  for (let k = marks.length - 1; k >= 0; k--) {
    const li = doc.lineAt(Math.min(marks[k].pos, doc.length)).number - 1;
    if (isStart(li) && !claims.has(li)) claims.set(li, marks[k].id); else released.push(marks[k].id);
  }
  // ghosts: ids of nodes released earlier (and now), still waiting at a position
  let ghosts = v.ghosts.map((g) => ({ ...g }));
  const merged = { ...v.merged };
  const order = [...claims.keys()].sort((a, b) => a - b);
  // headings nobody claimed: a ghost sitting on that line takes it back, else a new node
  const claimed = new Set(claims.values());
  for (let i = 1; i < lines.length; i++) {
    if (claims.has(i) || !startsNode(lines[i])) continue;
    const ln = doc.line(i + 1);
    const gi = ghosts.findIndex((g) => !claimed.has(g.id) && g.pos >= ln.from && g.pos <= ln.to + 1);
    let id: string;
    if (gi >= 0) { id = ghosts[gi].id; ghosts.splice(gi, 1); delete merged[id]; } else id = idMaker();
    claims.set(i, id); claimed.add(id); order.push(i);
  }
  order.sort((a, b) => a - b);
  // the ids that lost their heading: they now live in the node before
  const keep = new Set(claims.values());
  const byLine = order.map((li) => ({ id: claims.get(li)!, from: doc.line(li + 1).from }));
  for (const id of released) {
    if (keep.has(id)) continue;
    const at = marks.find((m) => m.id === id)!.pos;
    let into = byLine[0].id;
    for (const n of byLine) if (n.from <= at) into = n.id;
    merged[id] = into;
    ghosts.push({ id, pos: Math.min(at, doc.length) });
  }
  // a merged id that is a node again stops being merged; ids merged into a node that merged too follow it
  for (const id of keep) delete merged[id];
  for (const [id, into] of Object.entries(merged)) { let t = into, n = 0; while (merged[t] && n++ < 20) t = merged[t]; merged[id] = t; }
  ghosts = ghosts.filter((g) => !keep.has(g.id)).slice(-MAX_GHOSTS);
  return { nodes: byLine, merged, ghosts, seq: v.seq };
}

const mapPos = (marks: NodeMark[], ch: ChangeDesc) => marks.map((n) => ({ id: n.id, pos: ch.mapPos(n.from, 1) }));

/** the field: the extension to add to the editor state, and the key to read it with */
export const nodeField = StateField.define<NodeState>({
  create: () => ({ nodes: [{ id: 'sc_start', from: 0 }], merged: {}, ghosts: [], seq: 0 }),
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(setNodes)) return { ...v, nodes: e.value.nodes, merged: { ...v.merged, ...(e.value.merged ?? {}) }, ghosts: [] };
      if (e.is(commitNodes)) v = { ...v, ghosts: [] };
    }
    if (!tr.docChanged) return v;
    const ghosts = v.ghosts.map((g) => ({ ...g, pos: tr.changes.mapPos(g.pos, 1) }));
    return reconcile(tr.newDoc, tr.newDoc.toString(), mapPos(v.nodes, tr.changes), { ...v, ghosts });
  },
});

/** the state with its nodes set from the start (a loaded script) */
export const withNodes = (nodes: NodeMark[], merged: Record<string, string> = {}): Extension => nodeField.init(() => ({ nodes, merged, ghosts: [], seq: 0 }));

/** the nodes as ranges of the document, with the line that starts each */
export function spans(state: EditorState): NodeSpan[] {
  const { nodes } = state.field(nodeField);
  const lines = classify(state.doc.toString());
  return nodes.map((n, i) => {
    const first = state.doc.lineAt(n.from).number - 1;
    return { id: n.id, from: n.from, to: i + 1 < nodes.length ? nodes[i + 1].from : state.doc.length, line: lines[first], first };
  });
}

/** the node holding a position */
export function nodeAt(state: EditorState, pos: number): NodeSpan | undefined {
  const all = spans(state);
  let hit: NodeSpan | undefined;
  for (const s of all) if (s.from <= pos) hit = s;
  return hit;
}

/** move a run of neighbouring nodes (`ids`) so that it stands before the node `before` (null: at the end). The ids travel with their
 *  text, and so do the links' words (`setPlaced`). Returns a transaction spec, or null when nothing would change. */
export function moveBlock(state: EditorState, ids: string[], before: string | null) {
  const all = spans(state);
  const idx = ids.map((id) => all.findIndex((s) => s.id === id));
  if (!idx.length || idx.some((i) => i < 0)) return null;
  const bi = Math.min(...idx), bj = Math.max(...idx);
  if (bj - bi + 1 !== idx.length) return null; // not one run
  const t = before === null ? all.length : all.findIndex((s) => s.id === before);
  if (t < 0 || (t >= bi && t <= bj + 1)) return null;
  const lo = Math.min(bi, t), hi = Math.max(bj, t - 1);
  const block = all.slice(bi, bj + 1);
  const order = t > bj ? [...all.slice(bj + 1, t), ...block] : [...block, ...all.slice(t, bi)];
  let texts = order.map((s) => ({ id: s.id, text: state.sliceDoc(s.from, s.to) }));
  // a node's text ends with its own blank line, except the last of the script, which ends the way the script does: when the
  // last node moves, the text that becomes last takes over that ending and the other gets its blank line
  if (hi === all.length - 1) {
    const oldLast = all[all.length - 1];
    const tail = /\n*$/.exec(state.sliceDoc(oldLast.from, oldLast.to))![0];
    texts = texts.map((x, k) => (k === texts.length - 1 ? { ...x, text: x.text.replace(/\n+$/, '') + tail } : x.id === oldLast.id ? { ...x, text: x.text.replace(/\n+$/, '') + '\n\n' } : x));
  }
  const start = all[lo].from;
  const newFrom = new Map<string, number>();
  let at = start;
  for (const x of texts) { newFrom.set(x.id, at); at += x.text.length; }
  const nodes = all.map((s) => ({ id: s.id, from: newFrom.get(s.id) ?? s.from }));
  nodes.sort((x, y) => x.from - y.from);
  // where an old position is now: inside a moved node it keeps its offset in that node
  const remap = (pos: number, end: boolean) => {
    if (pos < start || pos > all[hi].to) return pos;
    const s = all.slice(lo, hi + 1).find((x) => (end ? pos > x.from && pos <= x.to : pos >= x.from && pos < x.to)) ?? all[hi];
    return Math.min(at, (newFrom.get(s.id) ?? s.from) + (pos - s.from));
  };
  const effects: StateEffect<unknown>[] = [setNodes.of({ nodes })];
  const placed = state.field(linkField, false);
  if (placed) effects.push(setPlaced.of(placed.map((p) => (p.orphan ? p : { ...p, from: remap(p.from, false), to: remap(p.to, true) }))));
  return {
    changes: { from: start, to: all[hi].to, insert: texts.map((x) => x.text).join('') },
    effects,
    selection: { anchor: newFrom.get(block[0].id) ?? start },
    userEvent: 'move.node',
  };
}

/** swap node `id` with its neighbour (dir −1: up, +1: down). Returns a transaction spec; the ids travel with their text */
export function moveNode(state: EditorState, id: string, dir: -1 | 1) {
  const all = spans(state);
  const i = all.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= all.length) return null;
  return moveBlock(state, [id], dir < 0 ? all[j].id : all[j + 1]?.id ?? null);
}
