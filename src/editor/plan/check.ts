// The boards' bad references (core/boardCheck.ts), worked out once for all that show them, and dismissing their warnings.
import { checkBoards, type CardIssues } from '../../core/boardCheck';
import type { Names } from '../../core/planNames';
import type { FileSkill } from '../../core/skills';
import { useStore, store } from '../store';
import { editBoard } from './actions';
import { namesNow } from './Card';
import { refreshSkills, skillsNow, useSkills } from './skills/state';

type Checked = Map<string, CardIssues[]>;
let last: { names: Names; skills: FileSkill[] | undefined; checked: Checked } | undefined;
/** by board, the cards with bad references. The names are made again whenever a board changes in any way but its layout, so
 *  as long as they are the same, so is this: dragging a card checks nothing. */
export function issuesNow(): Checked {
  const names = namesNow();
  const s = skillsNow();
  const skills = s.loaded ? s.list : undefined;
  if (last?.names !== names || last.skills !== skills) last = { names, skills, checked: checkBoards(store.state.project, names, skills) };
  return last.checked;
}
export function useIssues(): Checked {
  useSkills(); // checked again once the skills have been read
  return useStore(() => issuesNow());
}
/** the same for the agents' tools, with the skills read */
export async function readIssues(): Promise<Checked> {
  if (!skillsNow().loaded) await refreshSkills();
  return issuesNow();
}

/** the cards that warn (what was dismissed does not) */
export const warned = (list: CardIssues[] | undefined) => (list ?? []).filter((i) => i.open.length);

/** the cards with dismissed references (one can still warn about another) */
export const dismissed = (list: CardIssues[] | undefined) => (list ?? []).filter((i) => i.dismissed.length);

/** stop warning about the references that are bad now on these cards; one that goes bad later warns again. One undo step. */
export function dismissIssues(board: string, list: CardIssues[]) {
  const keys = new Map(list.map((i) => [i.card.id, [...i.open, ...i.dismissed].map((b) => b.key)]));
  if (!keys.size) return;
  editBoard(board, (d) => { for (const c of d.board) { const k = keys.get(c.id); if (k) c.refsOk = k; } },
    { label: keys.size === 1 ? 'Dismiss a reference warning' : `Dismiss ${keys.size} reference warnings` });
}
/** warn again about what was dismissed on these cards */
export function restoreIssues(board: string, list: CardIssues[]) {
  const ids = new Set(list.map((i) => i.card.id));
  editBoard(board, (d) => { for (const c of d.board) if (ids.has(c.id)) delete c.refsOk; }, { label: 'Undismiss a reference warning' });
}
