// Running a skill from a board: build the request from the cards (core/skills.ts), send it as a text generation job
// (the model is the one chosen under Generate → Text), and put a waiting card beside what it was run from. Questions,
// the skill's own or the model's, are asked on that card.
import { useEffect, useState } from 'react';
import { assignRoles, cleanParams, type GatewayInfo, type GenSpec, type Invalid, type ModelInfo } from '../../../core/gen';
import { bbox, boardCards, enclosingFrame, estH, GRID, parentMap, plainText, setFrame, snapTo, wOf } from '../../../core/plan';
import { uid } from '../../../core/project';
import { cardAsk, cardSkill, findSkill, invocationOf, mayAsk, noWords, openInputs, skillContext, withManifest, type Skill } from '../../../core/skills';
import type { BoardItem, CardGen, CardSkill, SkillAnswer } from '../../../core/types';
import { dismissGen } from '../../jobs';
import { store } from '../../store';
import { editBoard, nextFree } from '../actions';
import { fetchGateways, fetchModels, submitSpec } from '../gen/api';
import { gen, useSettings } from '../gen/state';
import { noteJobs, pokeGenWatch } from '../gen/watch';
import { pl } from '../state';
import { refreshSkills, skillsNow } from './state';

const CARD_W = 280;

// ---- the model ----------------------------------------------------------------------------------------------------

export interface TextChoice { gateway: GatewayInfo; model: ModelInfo; params: Record<string, unknown> }

const llmChoice = (): { provider?: string; model?: string } => { try { return JSON.parse(localStorage.getItem('mv.llm') ?? '{}') ?? {}; } catch { return {}; } };

/** the gateway and model of Generate → Text, picked the way that bar picks them */
export async function chosenText(): Promise<TextChoice> {
  const offered = (await fetchGateways()).filter((g) => g.whats.includes('text'));
  const s = gen.get().s;
  // nothing chosen yet: the fake one, so that nothing is spent by accident
  const gateway = offered.find((g) => g.id === s.gateway.text && g.available) ?? offered.find((g) => g.id === 'fake') ?? offered.find((g) => g.available);
  if (!gateway) throw new Error('no gateway that writes text is set up');
  const { models } = await fetchModels(gateway.id, 'text');
  const llm = llmChoice();
  const preferred = gateway.id === (llm.provider === 'openai' ? 'openai' : 'anthropic') ? llm.model : undefined;
  const fav = Array.isArray(s.fav[gateway.id]) ? s.fav[gateway.id] : [];
  const model = models.find((m) => m.id === s.model[`${gateway.id}:text`]) ?? models.find((m) => m.id === preferred) ?? models.find((m) => fav.includes(m.id)) ?? models[0];
  if (!model) throw new Error(`${gateway.label} lists no text model`);
  return { gateway, model, params: cleanParams(model.params, s.params[`${gateway.id}:text:${model.id}`] ?? {}) };
}

const asked = new Map<string, Promise<TextChoice>>();
/** one lookup for all the cards that ask at once */
function choiceFor(key: string): Promise<TextChoice> {
  let p = asked.get(key);
  if (!p) { p = chosenText(); asked.set(key, p); setTimeout(() => asked.delete(key), 3000); }
  return p;
}

/** the model a run would use, for the cards to say */
export function useTextChoice(): TextChoice | undefined {
  const s = useSettings();
  const key = `${s.gateway.text}|${s.model[`${s.gateway.text ?? 'fake'}:text`]}`;
  const [c, setC] = useState<TextChoice>();
  useEffect(() => { let alive = true; choiceFor(key).then((x) => alive && setC(x), () => alive && setC(undefined)); return () => { alive = false; }; }, [key]);
  return c;
}

/** open the Generate bar on its text tab: where the model skills use is chosen */
export function chooseModel() {
  gen.set({ what: 'text' });
  window.dispatchEvent(new CustomEvent('mv-gen-open'));
}

// ---- the request ------------------------------------------------------------------------------------------------

async function loadSkill(name: string): Promise<Skill> {
  const skill = findSkill(await refreshSkills(), name);
  if (!skill) throw new Error(`there is no skill /${name}`);
  if (skill.error) throw new Error(`/${skill.name} can’t run: ${skill.error}`);
  return skill;
}

export interface Built { spec: GenSpec; carry: string[]; invalid: Invalid[] }

export function buildRun(skill: Skill, run: CardSkill, boardId: string, choice: TextChoice): Built {
  const project = store.state.project;
  const card = run.recipe ? boardCards(project, boardId).find((c) => c.id === run.recipe) : undefined;
  const inv = card ? invocationOf(card.text, (n) => n.toLowerCase() === run.name.toLowerCase()) : undefined;
  // the recipe's words as they are now; without it (or if it calls something else now), the request as it was
  const recipe = inv && inv.name.toLowerCase() === run.name.toLowerCase() ? card : undefined;
  const args = recipe ? inv!.args : run.args;
  if (skill.scope === 'builtin' && noWords(args)) throw new Error(`write what to do after /${skill.name}`);
  const x = skillContext({ project, boardId, args, recipe, sel: run.sel, context: skill.context });
  const refs = assignRoles(x.refs, choice.model.slots);
  const spec: GenSpec = {
    what: 'text', gateway: choice.gateway.id, model: choice.model.id, params: choice.params, refs,
    prompt: withManifest(x.text, refs.filter((r) => r.role !== 'off')),
    template: `/${skill.name} ${args}`.trim(),
    from: { board: boardId, cards: run.sel }, invalid: [...new Set(x.invalid.map((i) => i.token))],
    skill: { name: skill.name, scope: skill.scope, output: skill.output, instructions: skill.instructions, mayAsk: mayAsk(skill, run), answers: run.answers, round: run.round, refine: run.refine },
  };
  return { spec, carry: x.carry, invalid: x.invalid };
}

// ---- where the new card goes ------------------------------------------------------------------------------------

const elOf = (id: string) => document.querySelector<HTMLElement>(`.board-world [data-id="${id}"]`);

/** right of the cards a run starts from, below whatever is already there */
function beside(boardId: string, ids: string[]): { x: number; y: number } {
  const cards = boardCards(store.state.project, boardId);
  const parent = parentMap(cards);
  const inner = new Set(parent.keys());
  const size = (b: BoardItem) => { const el = elOf(b.id); return { w: el?.offsetWidth || wOf(b), h: el?.offsetHeight || estH(b) }; };
  const anchors = [...new Set(ids.map((id) => parent.get(id) ?? id))].map((id) => cards.find((c) => c.id === id)).filter((c): c is BoardItem => !!c);
  if (!anchors.length) return nextFree(cards);
  const bb = bbox(anchors, new Map(anchors.map((a) => [a.id, size(a).h])), new Map(anchors.map((a) => [a.id, size(a).w])));
  const at = { x: snapTo(bb.x1 + GRID * 2), y: snapTo(bb.y0) };
  const taken = cards.filter((c) => !inner.has(c.id) && c.kind !== 'frame').map((c) => ({ x: c.x, y: c.y, ...size(c) }));
  for (let i = 0; i < 200; i++) {
    const hit = taken.find((q) => q.x < at.x + CARD_W && q.x + q.w > at.x && q.y < at.y + 160 && q.y + q.h > at.y);
    if (!hit) break;
    at.y = snapTo(hit.y + hit.h + GRID * 2);
  }
  return at;
}

/** select a new card, and bring it into view unless all of its top is already there */
function show(boardId: string, id: string) {
  if (pl.get().board !== boardId) return;
  pl.set({ sel: [id] });
  requestAnimationFrame(() => {
    const el = elOf(id), view = el?.closest('.board-canvas')?.getBoundingClientRect(), r = el?.getBoundingClientRect();
    if (r && view && (r.left < view.left || r.right > view.right || r.top < view.top || r.top > view.bottom - 160)) pl.set({ focus: { id, n: Date.now() } });
  });
}

/** a card for a run, linked from the recipe (not to it: the recipe's words must not follow the result into a prompt) */
function addRunCard(boardId: string, run: CardSkill, extra: Partial<BoardItem>, label: string): string {
  const id = uid('b');
  const from = run.recipe ? [run.recipe] : run.sel;
  const at = beside(boardId, from);
  editBoard(boardId, (d) => {
    d.board.push({ id, kind: 'note', tags: [], x: at.x, y: at.y, w: CARD_W, skill: run, ...extra });
    setFrame(d.board, [id], enclosingFrame(from, d.board)); // in the same frame, so its @names read the same
    const r = d.board.find((c) => c.id === run.recipe);
    if (r) r.links = [...new Set([...(r.links ?? []), id])];
  }, { label });
  show(boardId, id);
  return id;
}

// ---- running ----------------------------------------------------------------------------------------------------

/** what is on its way out, by card: one click, one request */
const sending = new Set<string>();
const once = async (key: string, fn: () => Promise<void>) => {
  if (sending.has(key)) return;
  sending.add(key);
  try { await fn(); }
  catch (e) { pl.toast(`not run: ${e instanceof Error ? e.message : e}`); }
  // a moment, so a double click does not buy it twice
  finally { setTimeout(() => sending.delete(key), 600); }
};

/** send a run; its waiting card is `onto`, or a new one */
async function send(skill: Skill, run: CardSkill, boardId: string, onto?: string) {
  const choice = await chosenText();
  const { spec, carry, invalid } = buildRun(skill, run, boardId, choice);
  const [job] = await submitSpec(spec, 1);
  noteJobs([job]);
  const waiting: CardGen = { job: job.id, what: 'text', label: `/${skill.name} · ${choice.gateway.label} · ${choice.model.id}`, at: new Date(job.at).toISOString() };
  const kept: CardSkill = { ...run, carry, for: skill.for };
  const target = onto ? boardCards(store.state.project, boardId).find((c) => c.id === onto) : undefined;
  // the questions were answered: the generation that asked them has nothing left to tell
  if (target?.ask?.job) dismissGen([target.ask.job]);
  if (onto && target) {
    editBoard(boardId, (d) => { const c = d.board.find((q) => q.id === onto); if (c) { c.gen = waiting; c.skill = kept; delete c.ask; } }, { label: `Answer /${skill.name}` });
  } else addRunCard(boardId, kept, { gen: waiting }, `Run /${skill.name}`);
  pokeGenWatch();
  if (invalid.length) pl.toast(`/${skill.name}: ${invalid[0].why}${invalid.length > 1 ? ` (+${invalid.length - 1} more)` : ''}`);
}

/** the skill's own questions first (nothing is sent for them), else the request */
async function begin(skill: Skill, run: CardSkill, boardId: string) {
  const fixed = run.decided ? [] : openInputs(skill, run.answers);
  if (fixed.length) addRunCard(boardId, { ...run, for: skill.for }, { ask: { questions: fixed } }, `Run /${skill.name}`);
  else await send(skill, run, boardId);
}

const known = (n: string) => !!findSkill(skillsNow().list, n);
export const recipeSkill = (b: Pick<BoardItem, 'text' | 'gen' | 'ask'>) => (b.gen || b.ask ? undefined : invocationOf(b.text, known));

/** run the skill a card calls; `others` are cards selected along with it (what `@card` stands for, with its links) */
export const runCard = (boardId: string, cardId: string, others: string[] = []) => once(cardId, async () => {
  await refreshSkills();
  const card = boardCards(store.state.project, boardId).find((c) => c.id === cardId);
  const inv = card ? recipeSkill(card) : undefined;
  if (!inv) throw new Error('this card calls no skill');
  const skill = await loadSkill(inv.name);
  await begin(skill, { name: skill.name, recipe: cardId, args: inv.args, sel: others.filter((id) => id !== cardId), answers: [], round: 0 }, boardId);
});

/** a skill on the selected cards, without a card that calls it */
export const runOnCards = (boardId: string, name: string, ids: string[]) => once(`sel:${name}`, async () => {
  const skill = await loadSkill(name);
  await begin(skill, { name: skill.name, args: '@card', sel: ids, answers: [], round: 0 }, boardId);
});

/** a skill typed into the Generate bar: it becomes a card that calls it, and that card is run */
export const runFromBar = (boardId: string, words: string, sel: string[]) => once('bar', async () => {
  const id = uid('b');
  const at = beside(boardId, sel);
  editBoard(boardId, (d) => { d.board.push({ id, kind: 'note', tags: [], x: at.x, y: at.y, w: CARD_W, text: words.trim() }); setFrame(d.board, [id], enclosingFrame(sel, d.board)); }, { label: 'Card that calls a skill' });
  gen.write('', true);
  await runCard(boardId, id, sel);
});

const resultText = (b: BoardItem) => (b.text ?? '').replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '').trim();

/** what a result card would be run again with: nothing asked, the answers kept — or, with a note, as a revision of it */
function againOf(card: BoardItem, was: CardSkill, skill: Skill, note?: string): CardSkill {
  return {
    name: skill.name, recipe: was.recipe, args: was.args, sel: was.sel, answers: was.answers, round: 0,
    ...(note ? { refine: { previous: [card.title, plainText(resultText(card)) ? resultText(card) : ''].filter(Boolean).join('\n'), note } } : { decided: true }),
  };
}

/** the card, as a result of a skill or as a card that calls one */
function runOf(boardId: string, cardId: string) {
  const card = boardCards(store.state.project, boardId).find((c) => c.id === cardId);
  if (!card) throw new Error('that card is gone');
  const inv = recipeSkill(card);
  return { card, inv, was: inv ? undefined : cardSkill(card) };
}

/** the request a card's run would send, and the way to send it */
export async function previewRun(boardId: string, cardId: string, sel: string[]): Promise<Built & { gateway: string; go: () => void }> {
  await refreshSkills();
  const { card, inv, was } = runOf(boardId, cardId);
  if (!inv && !was) throw new Error('this card calls no skill');
  const skill = await loadSkill((inv ?? was!).name);
  const others = sel.filter((id) => id !== cardId);
  const run: CardSkill = inv ? { name: skill.name, recipe: cardId, args: inv.args, sel: others, answers: [], round: 0 } : againOf(card, was!, skill);
  const choice = await chosenText();
  return { ...buildRun(skill, run, boardId, choice), gateway: choice.gateway.label, go: () => void (inv ? runCard(boardId, cardId, others) : runAgainFrom(boardId, cardId)) };
}

/** the same run once more (answers kept, nothing asked), or — with a note — a revision of the result */
export const runAgainFrom = (boardId: string, cardId: string, note?: string) => once(cardId, async () => {
  const card = boardCards(store.state.project, boardId).find((c) => c.id === cardId);
  const was = card ? cardSkill(card) : undefined;
  if (!card || !was) throw new Error('this card was not made by a skill');
  const skill = await loadSkill(was.name);
  await send(skill, againOf(card, was, skill, note), boardId);
});

/** the answers to a waiting card's questions; `skip`: whatever is left open the model decides */
export const answerCard = (boardId: string, cardId: string, answers: SkillAnswer[], skip: boolean) => once(cardId, async () => {
  const card = boardCards(store.state.project, boardId).find((c) => c.id === cardId);
  const run = card ? cardSkill(card) : undefined;
  const ask = card ? cardAsk(card) : undefined;
  if (!run || !ask) throw new Error('there is nothing to answer any more');
  const skill = await loadSkill(run.name);
  const all = ask.questions.map((q) => answers.find((a) => a.id === q.id) ?? { id: q.id, q: q.question, a: '' });
  // a later round may use the same ids for new questions: only the same question is replaced
  const kept = run.answers.filter((a) => !all.some((b) => b.id === a.id && b.q === a.q));
  await send(skill, { ...run, answers: [...kept, ...all], decided: skip || run.decided }, boardId, cardId);
});
