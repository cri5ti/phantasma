// The tag keys: 1…9 put that tag on the selected clips (again: take it off), 0 clears.
import { assignTag, tagsOf } from '../core/tags';
import { selectedLayerIds } from './groups';
import { store } from './store';
import { cur } from './tracks';

/** the digit of a plain number key press, else null */
export const tagDigit = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }) =>
  (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && /^[0-9]$/.test(e.key) ? Number(e.key) : null);

/** tag the clips selected in the timeline; false when no clip is selected */
export function tagSelectedClips(digit: number): boolean {
  const ids = new Set(selectedLayerIds());
  const p = store.state.project;
  const clips = cur(p).layers.filter((l) => ids.has(l.id));
  if (!clips.length) return false;
  const n = digit === 0 || clips.every((l) => l.tag === digit) ? null : digit;
  if (clips.every((l) => (l.tag ?? null) === n)) return true;
  const label = n === null ? '' : tagsOf(p).find((t) => t.n === n)?.label;
  const what = clips.length === 1 ? `‘${clips[0].name}’` : `${clips.length} clips`;
  store.edit((d) => assignTag(d, clips.map((l) => l.id), n), { label: n === null ? `Untag ${what}` : `Tag ${n}${label ? ` “${label}”` : ''} · ${what}` });
  return true;
}
