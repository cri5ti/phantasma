// The skill entries of a card's right-click menu.
import * as L from 'lucide-react';
import React from 'react';
import { activeSkills, cardSkill, type Skill } from '../../../core/skills';
import type { BoardItem } from '../../../core/types';
import type { MenuItem } from '../Menu';
import { recipeSkill, runAgainFrom, runCard, runOnCards } from './run';
import { openSkills, previewSkill } from './state';

/** `cards`: the selected cards; `selIds`: the selection as it is on the canvas */
export function skillItems(boardId: string, cards: BoardItem[], selIds: string[], skills: Skill[]): MenuItem[] {
  const out: MenuItem[] = [];
  const one = cards.length === 1 ? cards[0] : undefined;
  const recipes = cards.filter((c) => c.kind !== 'ref' && recipeSkill(c));
  const recipe = recipes.length === 1 ? recipes[0] : undefined;
  if (recipe) {
    const inv = recipeSkill(recipe)!;
    const others = selIds.filter((id) => id !== recipe.id);
    out.push({ label: `Run /${inv.name}`, icon: <L.Play />, hint: others.length ? `with ${others.length} as @card` : undefined, title: 'the result appears as a new card beside this one', run: () => void runCard(boardId, recipe.id, others) });
    out.push({ label: 'Preview what is sent…', icon: <L.Eye />, run: () => previewSkill(boardId, recipe.id, others) });
  }
  const was = one && !recipe && one.source?.job ? cardSkill(one) : undefined;
  if (one && was) {
    out.push({ label: `Run /${was.name} again`, icon: <L.RotateCw />, title: 'the same request and answers, as a new card; nothing is asked', run: () => void runAgainFrom(boardId, one.id) });
    out.push({ input: 'refine: what to change…', icon: <L.PencilLine />, onSubmit: (v) => void runAgainFrom(boardId, one.id, v.trim()) });
    out.push({ label: 'Preview what is sent…', icon: <L.Eye />, title: 'what “run again” would send', run: () => previewSkill(boardId, one.id) });
  }
  // `/ai` needs words of its own: it is called from a card, not run on one
  const list = activeSkills(skills).filter((s) => !s.error && s.scope !== 'builtin');
  out.push({ label: 'Run skill', icon: <L.WandSparkles />, title: 'a skill with the selected cards as @card', sub: [
    ...list.map((s): MenuItem => ({ label: `/${s.name}`, title: s.description, run: () => void runOnCards(boardId, s.name, selIds) })),
    { sep: true },
    { label: 'Manage skills…', icon: <L.Settings2 />, run: () => openSkills() },
  ] });
  return out;
}
