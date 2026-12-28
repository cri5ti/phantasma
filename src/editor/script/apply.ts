// Changing the script's text from a tool, pure CodeMirror state (no DOM): the same node and link fields as the editor's,
// so scene ids and the words tied to cards follow a change whether the Script stage is open or not.
import { type ChangeSpec, EditorState } from '@codemirror/state';
import type { Placed } from '../../core/script';
import { linkField, setPlaced } from './links';
import { type NodeMark, withNodes } from './nodes';

/** an editor state without an editor */
export function headless(text: string, marks: NodeMark[], placed: Placed[], merged: Record<string, string>): EditorState {
  const st = EditorState.create({ doc: text, extensions: [withNodes(marks.length ? marks : [{ id: 'sc_start', from: 0 }], merged), linkField] });
  return st.update({ effects: setPlaced.of(placed) }).state;
}

/** the change that turns [from, to) into `next`, touching only what differs (what stays keeps its links) */
export function narrow(old: string, next: string, from: number): ChangeSpec {
  const max = Math.min(old.length, next.length);
  let a = 0, z = 0;
  while (a < max && old[a] === next[a]) a++;
  while (z < max - a && old[old.length - 1 - z] === next[next.length - 1 - z]) z++;
  return { from: from + a, to: from + old.length - z, insert: next.slice(a, next.length - z) };
}
