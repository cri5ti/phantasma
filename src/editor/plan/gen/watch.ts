// Waiting cards. A generation puts a card with `gen: {job}` on the board at once; this watches the jobs of every
// waiting card in the project and writes the result onto it when it arrives. The jobs themselves live in the server,
// so a reload of the editor simply finds them again. Results are `store.amend`ed: they are not actions to undo.
import { useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import { cardLabel } from '../../../core/lyricBoard';
import { cardFiles, estH, fitBlock, GRID, ROOT, setFrame, snapTo } from '../../../core/plan';
import { cardSkill } from '../../../core/skills';
import type { GenJob, GenSpec } from '../../../core/gen';
import { madeFrom, ratioOf, shapeOf } from '../../../core/gen';
import { uid } from '../../../core/project';
import type { BoardItem, CardGen, CardSkill, Project } from '../../../core/types';
import { kickJobs } from '../../jobs';
import { store } from '../../store';
import { editBoard, flowPlace } from '../actions';
import type { Placer } from './GenerateBar';
import { pl } from '../state';
import { autoMain } from '../blocks';
import { cancelJob, fetchJobs, recheckJob, retryJob, submitSpec } from './api';
import { restoreTickets, ticketError, ticketSent, type Ticket } from './outcome';
import { GEN_W, wishPlacer, type PlaceWish } from './wish';

// ---- the jobs as last seen --------------------------------------------------------------------------------------

let live = new Map<string, GenJob>();
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
const remember = (list: GenJob[]) => { live = new Map(live); for (const j of list) live.set(j.id, j); subs.forEach((f) => f()); };
/** jobs sent from elsewhere (skills): their waiting cards can show them at once */
export const noteJobs = remember;
export const useJob = (id: string) => useSyncExternalStore(subscribe, () => live.get(id));
/** bumps when any job changes (spending: a balance may have moved) */
export const useFinished = () => useSyncExternalStore(subscribe, () => [...live.values()].filter((j) => j.status !== 'running').length);

// ---- cards in the project ----------------------------------------------------------------------------------------

type Boards = { id: string; board: BoardItem[] }[];
export const boardsIn = (p: Pick<Project, 'plan'> | Pick<Draft<Project>, 'plan'>): Boards => [...(p.plan?.main ? [{ id: 'main', board: p.plan.main.board as BoardItem[] }] : []), ...((p.plan?.boards ?? []) as Boards)];

export function pendingCards(p: Project) {
  return boardsIn(p).flatMap((b) => b.board.filter((c) => c.gen).map((card) => ({ board: b.id, card })));
}
export const boardOfCard = (id: string) => boardsIn(store.state.project).find((b) => b.board.some((c) => c.id === id))?.id;
/** a card a generation was made for: waiting for it, filled by it, or asking its questions; `prefer`: look there first */
export function cardsOfJob(p: Project, job: string, prefer?: string): { board: string; card: string } | undefined {
  for (const b of boardsIn(p).sort((a, b) => Number(b.id === prefer) - Number(a.id === prefer))) {
    const card = b.board.find((c) => c.gen?.job === job || c.source?.job === job || c.ask?.job === job);
    if (card) return { board: b.id, card: card.id };
  }
}
/** the card with this id, on whichever board */
export const cardById = (id: string) => boardsIn(store.state.project).flatMap((b) => b.board).find((c) => c.id === id) as BoardItem | undefined;

/** run `fn` on every card waiting for this job, in every state of the log */
function onWaiting(jobId: string, fn: (card: BoardItem, board: BoardItem[]) => void) {
  store.amend((p) => {
    for (const b of boardsIn(p)) for (const card of b.board.filter((c) => c.gen?.job === jobId)) fn(card, b.board);
  });
}

const sourceOf = (job: GenJob): NonNullable<BoardItem['source']> => ({ model: `${job.spec.gateway} · ${job.spec.model}`, at: new Date(job.endedAt ?? job.at).toISOString(), prompt: job.spec.prompt.slice(0, 300), job: job.id, ...(madeFrom(job.spec) ? { from: madeFrom(job.spec) } : {}) });

function apply(job: GenJob) {
  if (job.status === 'running' || job.status === 'queued') return;
  if (job.status !== 'done') { onWaiting(job.id, (c) => { if (c.gen!.error === undefined) c.gen!.error = job.error ?? job.status; }); return; }
  const source = sourceOf(job);
  const skill = job.spec.skill;
  // a skill that needs to know something first: the waiting card asks it (skills/CardParts.tsx)
  if (skill && job.questions?.length) {
    const questions = job.questions;
    onWaiting(job.id, (card) => {
      delete card.gen;
      card.ask = { questions, job: job.id };
      if (card.skill) card.skill.round = skill.round + 1; // from the job: the same in every state of the log
    });
    pl.toast(`/${skill.name} asks ${questions.length === 1 ? 'a question' : `${questions.length} questions`}`);
    return;
  }
  onWaiting(job.id, (card, board) => {
    const ticket = card.gen?.ticket;
    delete card.gen;
    card.source = ticket ? { ...source, ticket } : source;
    // whatever was typed on the waiting card stays, above the result
    const result = (text: string) => [card.text?.trim(), text].filter(Boolean).join('\n');
    if (job.spec.what !== 'text') {
      card.text = result(job.outputs.filter((o) => o.path).map((o) => `![](${o.path})`).join('\n'));
      return;
    }
    const cards = job.cards;
    // what a skill's run was, kept on everything it made so it can be run again
    const was = skill ? cardSkill(card) : undefined;
    const run: CardSkill | undefined = was && JSON.parse(JSON.stringify({ ...was, refine: undefined }));
    if (!cards?.length) { card.text = result(job.outputs[0]?.text ?? ''); return; }
    // several cards: the waiting one becomes the first, the rest go below it, in columns of six. Ids follow from the
    // waiting card's, so every state of the log gets the same ones.
    const made: BoardItem[] = cards.map((c, i) => ({ id: i ? `${card.id}-${i}` : card.id, kind: 'note', title: c.title || undefined, text: c.text, tags: [...c.tags], x: card.x, y: card.y, w: card.w, source }));
    let y = card.y, x = card.x;
    made.forEach((m, i) => {
      if (i && i % 6 === 0) { x += (card.w ?? 240) + GRID; y = card.y; }
      m.x = snapTo(x); m.y = snapTo(y);
      y += estH(m) + GRID;
    });
    if (run) {
      made.forEach((m, i) => {
        m.skill = { ...run };
        // files the words can only call by number (`@Image1`) have to be on the card that says so
        const carry = (run.carry ?? []).filter((src) => !cardFiles(m).includes(src));
        if (carry.length && (!i || /@(image|video|audio)_?[1-9]/i.test(m.text ?? ''))) m.text = [m.text, ...carry.map((src) => `![](${src})`)].join('\n');
      });
      const recipe = board.find((b) => b.id === run.recipe);
      if (recipe?.links?.includes(card.id)) recipe.links = [...new Set([...recipe.links, ...made.map((m) => m.id)])];
    }
    const all = [...board.filter((b) => b.id !== card.id), ...made];
    made.forEach((m, i) => {
      const links = cards[i].links.map((t) => all.find((b) => b.id !== m.id && cardLabel(b).toLowerCase() === t.trim().toLowerCase())?.id).filter((l): l is string => !!l);
      if (links.length) m.links = links;
    });
    Object.assign(card, made[0]);
    board.push(...made.slice(1));
    for (const g of board) {
      const at = g.members?.indexOf(card.id) ?? -1;
      if (at >= 0) g.members!.splice(at + 1, 0, ...made.slice(1).map((m) => m.id));
    }
  });
  pl.toast(job.spec.what === 'text' ? `${skill ? `/${skill.name} · ` : ''}written · ${job.cards?.length ?? 1} card(s)` : `${job.spec.what} ready`);
  // a clip made in a block with nothing on the timeline yet goes there (blocks.ts)
  if (job.spec.what === 'video') { const at = cardsOfJob(store.state.project, job.id); if (at) autoMain(at.board, at.card); }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  clearTimeout(timer);
  let wait = 1500;
  try {
    // a card with an error waits for the person; its job is still looked up once, for the details on the card
    const ids = [...new Set(pendingCards(store.state.project).filter((x) => !x.card.gen!.error || !live.has(x.card.gen!.job)).map((x) => x.card.gen!.job))];
    if (ids.length) {
      wait = 900;
      const found = await fetchJobs(ids);
      remember(found);
      for (const id of ids) {
        const j = found.find((x) => x.id === id);
        if (j) apply(j);
        else onWaiting(id, (c) => { c.gen!.error ??= 'this generation is not in the project’s list any more'; });
      }
    }
  } catch { wait = 4000; /* the server is away (restarting): ask again */ }
  ticking = false;
  timer = setTimeout(() => void tick(), wait);
}

/** the requests agents prepared, as the cards say: waiting on a proposal, sent (waiting cards), or made (results) */
function ticketsOnCards(p: Project): Ticket[] {
  const by = new Map<string, Ticket>();
  for (const b of boardsIn(p)) for (const c of b.board) {
    const pr = c.proposal, id = pr?.ticket ?? c.gen?.ticket ?? c.source?.ticket;
    if (!id) continue;
    const job = c.gen?.job ?? c.source?.job;
    const t = by.get(id) ?? { id, via: 'batch' as const, what: pr?.spec.what ?? c.gen?.what ?? 'image', board: b.id, prompt: pr?.spec.template ?? c.source?.prompt ?? '', count: pr?.count ?? 1, paid: !!pr?.paid, state: pr ? 'awaiting' as const : 'sent' as const, jobs: [], cards: [] };
    if (pr) t.card = c.id;
    else if (job) { t.jobs.push(job); t.cards.push(c.id); }
    by.set(id, t);
  }
  return [...by.values()];
}

/** start watching; once per editor */
export function startGenWatch() {
  if (timer || ticking) return;
  restoreTickets(ticketsOnCards(store.state.project)); // an agent can still wait for what it proposed before a reload
  void tick();
}
/** something was sent / stopped: look at the cards' jobs and the Jobs panel now */
export const pokeGenWatch = () => { kickJobs(); void tick(); };

// ---- actions ------------------------------------------------------------------------------------------------------

/** how wide a card waiting for a generation is */
export { GEN_W };

export const aspectOf = (spec: GenSpec) => {
  if (spec.what === 'text') return undefined;
  const s = shapeOf(spec.params);
  return s.width && s.height ? s.width / s.height : ratioOf(s.aspect);
};

/** a frame drawn round cards, with a label (the cards are top-level ones, where their x / y say) */
function frameRound(cards: BoardItem[], title: string): BoardItem {
  const x0 = Math.min(...cards.map((c) => c.x)), y0 = Math.min(...cards.map((c) => c.y));
  const x1 = Math.max(...cards.map((c) => c.x + (c.w ?? GEN_W))), y1 = Math.max(...cards.map((c) => c.y + estH(c)));
  const x = snapTo(x0 - GRID), y = snapTo(y0 - GRID * 2);
  return { id: uid('f'), kind: 'frame', tags: [], x, y, w: snapTo(x1 + GRID - x), h: snapTo(y1 + GRID - y), title, members: cards.map((c) => c.id) };
}

/** put new cards (each at its spot from `at`) on a board, where `at` says: in a frame or block, in a new frame of their
 *  own, and in an auto layout right after the cards they are made from. Works on a draft of the board. */
export function putCards(boardId: string, d: { board: BoardItem[] }, cards: BoardItem[], at: Pick<Placer, 'frame' | 'newBlock' | 'wrap' | 'wrapIn' | 'wrapLayout' | 'after' | 'abs'>) {
  const ids = cards.map((c) => c.id);
  if (at.abs) for (const c of cards) c.abs = true;
  d.board.push(...cards);
  if (at.newBlock) { d.board.push(at.newBlock); flowPlace(boardId, d.board, [at.newBlock.id], ROOT, { after: at.after }); }
  if (at.frame) {
    setFrame(d.board, ids, at.frame);
    fitBlock(d.board, at.frame);
    if (!at.abs) flowPlace(boardId, d.board, ids, at.frame, { after: at.after });
  } else if (at.wrap) {
    const f = frameRound(cards, at.wrap);
    if (at.wrapLayout) f.layout = at.wrapLayout;
    d.board.push(f);
    if (at.wrapIn) setFrame(d.board, [f.id], at.wrapIn);
    flowPlace(boardId, d.board, [f.id], at.wrapIn ?? ROOT, { after: at.after });
  } else if (!at.abs) flowPlace(boardId, d.board, ids, ROOT, { after: at.after });
}

/** the waiting card of a job */
const waitingCard = (j: GenJob, spec: GenSpec, label: string, ticket?: string): CardGen => {
  const aspect = aspectOf(spec);
  return { job: j.id, what: spec.what, label: `${label} · ${spec.model}`, at: new Date(j.at).toISOString(), ...(aspect ? { aspect: +aspect.toFixed(4) } : {}), ...(ticket ? { ticket } : {}) };
};

/** submit, and put a waiting card on the board for each job; `at` places them (`wish`: where an agent asked for them) */
export async function generate(spec: GenSpec, count: number, label: string, boardId: string, base: Placer, wish?: PlaceWish, ticket?: string): Promise<string[]> {
  const at = wish ? wishPlacer(boardId, wish, base) : base;
  const jobs = await submitSpec(spec, count).catch((e) => { ticketError(ticket, e instanceof Error ? e.message : String(e)); throw e; });
  remember(jobs);
  const spots = at.spots(jobs.length, aspectOf(spec));
  const cards: BoardItem[] = jobs.map((j, i) => ({ id: uid('b'), kind: 'note', tags: [], ...spots[i], w: GEN_W, gen: waitingCard(j, spec, label, ticket) }));
  editBoard(boardId, (d) => putCards(boardId, d as { board: BoardItem[] }, cards, at), { label: `Generate ${spec.what}` });
  at.shown(cards.map((c) => c.id));
  ticketSent(ticket, jobs.map((j) => j.id), cards.map((c) => c.id));
  pokeGenWatch();
  return cards.map((c) => c.id);
}

/** Send what a proposal card holds (an agent's prepared request, gen/proposal.ts): the card becomes the waiting card of
 *  the first job, and the other jobs' cards go right after it. Returns the waiting cards. */
export async function sendProposal(cardId: string): Promise<string[]> {
  const boardId = boardOfCard(cardId);
  const card = cardById(cardId);
  const p = card?.proposal;
  if (!boardId || !card || !p) throw new Error('that proposal is no longer on a board');
  const jobs = await submitSpec(p.spec, p.count).catch((e) => { ticketError(p.ticket, e instanceof Error ? e.message : String(e)); throw e; });
  remember(jobs);
  const more: BoardItem[] = jobs.slice(1).map((j, i) => ({ id: uid('b'), kind: 'note', tags: [], x: card.x + (i + 1) * (GEN_W + GRID), y: card.y, w: GEN_W, gen: waitingCard(j, p.spec, p.gateway, p.ticket) }));
  editBoard(boardId, (d) => {
    const c = d.board.find((x) => x.id === cardId);
    if (!c) return;
    delete c.proposal;
    c.gen = waitingCard(jobs[0], p.spec, p.gateway, p.ticket);
    if (!more.length) return;
    d.board.push(...more);
    const holder = d.board.find((g) => g.members?.includes(cardId));
    if (holder) { const at = holder.members!.indexOf(cardId); holder.members!.splice(at + 1, 0, ...more.map((m) => m.id)); }
    else if (!c.abs) flowPlace(boardId, d.board as BoardItem[], more.map((m) => m.id), ROOT, { after: cardId });
  }, { label: `Generate ${p.spec.what}` });
  const ids = [cardId, ...more.map((m) => m.id)];
  ticketSent(p.ticket, jobs.map((j) => j.id), ids);
  pokeGenWatch();
  return ids;
}

const failed = (what: string) => (e: unknown) => pl.toast(`${what}: ${e instanceof Error ? e.message : e}`);

export const stopJob = (id: string) => void cancelJob(id).then(pokeGenWatch, failed('not stopped'));

/** wait again for a task the gateway already has */
export function checkAgain(id: string) {
  void recheckJob(id).then((j) => { remember([j]); onWaiting(id, (c) => { delete c.gen!.error; }); pokeGenWatch(); }, failed('can’t check'));
}

/** the same request as a new job (it is paid for again) */
export function runAgain(id: string) {
  void retryJob(id).then((j) => {
    remember([j]);
    onWaiting(id, (c) => { c.gen!.job = j.id; c.gen!.at = new Date(j.at).toISOString(); delete c.gen!.error; }); // (the elapsed timer starts over)
    pokeGenWatch();
  }, failed('not sent'));
}
