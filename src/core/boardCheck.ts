// What is wrong on the Plan's boards, for a person (the warning on a board's row and toolbar) and for agents
// (plan_validate_board). So far: references that stand for nothing, or for a card the person rejected. They are the ones
// the cards themselves show in red.
// Pure (no React / DOM). Spec: design/plan.md
import { maskCode } from './cardMarkdown';
import { generatedFiles, isRejected, unresolvedRefs } from './gen';
import { cardLabel } from './lyricBoard';
import { boardsOf, cardFiles, framesAround, holderMap, isBlock, isBox, mentionSplit, refTarget, segments } from './plan';
import type { Names, Place } from './planNames';
import { findSkill, invocationOf, skillWord, type Skill } from './skills';
import type { BoardItem, Project } from './types';

export interface BadRef {
  /** what a dismissal remembers (BoardItem.refsOk) */
  key: string;
  /** as the card writes it: `@maya`, `[[The barn]]`; a reference card or a block: what it is */
  ref: string;
  why: string;
}
/** a card with bad references: those that warn, and those the person dismissed */
export interface CardIssues { card: BoardItem; /** what to call the card in a list */ name: string; open: BadRef[]; dismissed: BadRef[] }

const labelKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** what a `[[mention]]` can point at among these cards, and whether that card was rejected */
export type Labels = Map<string, boolean>;
export function labelsOf(cards: BoardItem[]): Labels {
  const out: Labels = new Map();
  for (const c of cards) { const k = labelKey(cardLabel(c)); if (!out.has(k)) out.set(k, isRejected(c)); } // the first of a title is the one meant
  return out;
}
export const hasLabel = (labels: Labels, title: string) => labels.has(labelKey(title));
export const labelRejected = (labels: Labels, title: string) => labels.get(labelKey(title)) === true;

/** the references on a card that stand for nothing or for a rejected card, each once. A card that was rejected itself, or
 *  that is a result, is not going to be generated from: what it names may be rejected. `skills` unset: not read yet, so any `/word` may be one */
function badRefs(p: Pick<Project, 'plan'>, c: BoardItem, at: () => Place, names: Names, labels: () => Labels, skills?: Skill[]): BadRef[] {
  if ((c.kind === 'ref' || isBlock(c)) && !refTarget(p, c.ref)) {
    return [isBlock(c) ? { key: 'target', ref: 'block', why: 'the section this block stood for is gone' } : { key: 'target', ref: 'reference', why: 'the card this pointed to is gone' }];
  }
  if (isBox(c) || c.kind === 'ref' || c.kind === 'media' || !c.text) return [];
  const { text } = c;
  const out = new Map<string, BadRef>();
  const add = (ref: string, why: string, kind = '') => { const key = kind + labelKey(ref); if (!out.has(key)) out.set(key, { key, ref, why }); };
  const reject = (ref: string) => add(ref, 'the card it stands for was rejected', 'rejected:');
  const prompts = !isRejected(c) && !(c.source?.job && generatedFiles(c).length);
  if (text.includes('@')) {
    const place = at();
    for (const m of mentionSplit(maskCode(text), names.visible(place))) {
      const f = m.t === 'at' ? names.find(m.v, place) : undefined;
      if (f?.clash) add(`@${f.name}`, names.why(f));
      else if (prompts && f?.hit && f.hit.card.id !== c.id && isRejected(f.hit.card)) reject(`@${f.name}`);
    }
    const calls = !!invocationOf(text, skills && ((n) => !!findSkill(skills, n)));
    for (const r of unresolvedRefs(text, cardFiles(c), names, place)) if (!skillWord(r.name, calls)) add(`@${r.name}`, r.why);
  }
  if (text.includes('[[')) for (const s of segments(text)) {
    if (s.t !== 'ref') continue;
    if (!hasLabel(labels(), s.v)) add(`[[${s.v}]]`, `no card on this board is called “${s.v}”`);
    else if (prompts && labelRejected(labels(), s.v)) reject(`[[${s.v}]]`);
  }
  return [...out.values()];
}

/** the cards with bad references, by board (a board without any is not in it), in the order of the boards' cards */
export function checkBoards(p: Pick<Project, 'plan'>, names: Names, skills?: Skill[]): Map<string, CardIssues[]> {
  const out = new Map<string, CardIssues[]>();
  for (const { id, board } of boardsOf(p)) {
    const holders = holderMap(board);
    let labels: Labels | undefined;
    const list: CardIssues[] = [];
    for (const card of board) {
      // read from the card's frame, not the card: the same names are seen, and cards of a frame share the lookup
      const bad = badRefs(p, card, () => ({ board: id, frame: framesAround(card.id, board, holders)[0] }), names, () => (labels ??= labelsOf(board)), skills);
      if (!bad.length) continue;
      const ok = new Set(Array.isArray(card.refsOk) ? card.refsOk : []);
      list.push({ card, name: card.kind === 'ref' ? 'Reference card' : isBlock(card) ? 'Block' : cardLabel(card), open: bad.filter((b) => !ok.has(b.key)), dismissed: bad.filter((b) => ok.has(b.key)) });
    }
    if (list.length) out.set(id, list);
  }
  return out;
}
