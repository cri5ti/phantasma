// The block a request is made in: when the cards it builds on stand in a block (a frame for a stretch of the song),
// a video is as long as that stretch. The Generate bar sets the model's length control to it (rounded up to the
// second), and so does plan_prepare_generation when an agent names no length — one rule, so what the agent is told is what
// the bar shows.
import type { ParamSpec } from '../../../core/gen';
import { fitDuration } from '../../../core/gen';
import { commonFrame, holderMap, holdersOf, isBlock, sectionOfRef } from '../../../core/plan';
import type { BoardItem, Project } from '../../../core/types';

export function blockOf(plan: Project['plan'], duration: number, cards: BoardItem[], sel: string[]): { id: string; secs: number } | undefined {
  const f = commonFrame(sel, cards);
  if (!f) return undefined;
  const id = [f, ...holdersOf(f, holderMap(cards))].find((h) => { const c = cards.find((x) => x.id === h); return c && isBlock(c); });
  const sec = id ? sectionOfRef({ plan, duration }, cards.find((x) => x.id === id)!.ref) : undefined;
  return id && sec ? { id, secs: sec.end - sec.start } : undefined;
}

/** the length control and value a video in this block gets (none: no block, or the model has no length control) */
export const blockLength = (controls: ParamSpec[], block: { secs: number } | undefined) => (block ? fitDuration(controls, block.secs) : undefined);
