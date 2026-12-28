// Skills: markdown instructions invoked as `/name @refs words` on a card or in the AI chat. A text model follows them and
// writes a prompt (or cards, or a reply). Pure, shared by the editor and the server: what a skill is, how it is invoked,
// what the model is told about the references, and how its answer is read. Spec: design/skills.md
import { maskCode } from './cardMarkdown';
import { focusCards, mediaOf, noteMarks, promptPlace, refTag, type GenCardOut, type GenWhat, type Invalid, type Media } from './gen';
import { namesOf, type Place } from './planNames';
import { cardLabel, outgoing } from './lyricBoard';
import { boardCards, cardFiles, handleOf, isBox, mentionSplit, promptText } from './plan';
import { sheetToText } from './sheet';
import type { BoardItem, CardAsk, CardSkill, Project, SkillAnswer, SkillQuestion } from './types';

/** where skill folders are */
export type FileScope = 'project' | 'global' | 'starter';
export type SkillScope = FileScope | 'builtin';
export const SCOPE_LABEL: Record<SkillScope, string> = { project: 'project', global: 'global', starter: 'starter', builtin: 'built in' };
/** `prompt`: one card holding a prompt · `cards`: several cards · `reply`: an answer in words · `direct`: whatever the
 *  request asks for (`/ai` only: a skill folder can't ask for it) */
export type SkillOutput = 'prompt' | 'cards' | 'reply' | 'direct';
export const SKILL_OUTPUTS: SkillOutput[] = ['prompt', 'cards', 'reply'];
/** things of the song a skill can ask for, and `@name`d in a request */
export const BUILTINS = ['lyrics', 'sections'] as const;
export type Builtin = (typeof BUILTINS)[number];
export const BUILTIN_HINT: Record<Builtin, string> = { lyrics: 'the lyrics', sections: 'the song’s sections' };
export const isBuiltin = (s: string): s is Builtin => (BUILTINS as readonly string[]).includes(s.toLowerCase());
/** built-ins that no longer exist: a skill folder that still names one keeps loading (it is ignored) */
export const RETIRED_BUILTINS = ['brief'] as const;
export const isRetiredBuiltin = (s: string) => (RETIRED_BUILTINS as readonly string[]).includes(s.toLowerCase());

export interface Skill {
  name: string;
  scope: SkillScope;
  description: string;
  output: SkillOutput;
  /** may the model ask questions of its own */
  questions: boolean;
  /** always sent along */
  context: Builtin[];
  /** asked before anything is sent */
  inputs: SkillQuestion[];
  /** the kind of generation its prompts are for */
  for?: GenWhat;
  /** the body of SKILL.md with the files it includes */
  instructions: string;
  /** the .md files in its folder, SKILL.md first */
  files: string[];
  /** its folder on disk */
  path: string;
  /** why it can't run */
  error?: string;
  /** another skill of this name is used instead */
  hidden?: boolean;
}

/** a skill that is a folder (all but the built-in one) */
export type FileSkill = Skill & { scope: FileScope };

export const SKILL_NAME = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,47}$/u;

/** `/ai`: no instructions of its own, the words are the instruction. A skill folder called `ai` takes its place */
export const AI_SKILL: Skill = {
  name: 'ai', scope: 'builtin', description: 'ask the AI directly: your words are the instruction', output: 'direct',
  questions: false, context: [], inputs: [], files: [], path: '',
  instructions: 'The request is an instruction from the person using the board. Carry it out as written, working from the references and background that come with it. Add nothing that was not asked for.',
};
/** a request with no words (pictures alone don't say what to do) */
export const noWords = (args: string) => !args.replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '').trim();

/** the skills that can be called by name: one per name (project over global over starter over built in) */
export const activeSkills = (list: Skill[]) => {
  const on = list.filter((s) => !s.hidden);
  return on.some((s) => s.name.toLowerCase() === AI_SKILL.name) ? on : [AI_SKILL, ...on];
};
export const findSkill = (list: Skill[], name: string) => activeSkills(list).find((s) => s.name.toLowerCase() === name.toLowerCase());

// ---- invocation ---------------------------------------------------------------------------------------------------

export interface Invocation {
  name: string;
  /** where its `/` is in the text */
  at: number;
  /** `/name` as written */
  token: string;
  /** everything but `/name` */
  args: string;
}

const INVOKE = /^[ \t]*\/([\p{L}\p{N}][\p{L}\p{N}_-]{0,47})(?=\s|$)/gmu;

/**
 * The skill a text calls: the first line that starts with `/name` of a known skill. Failing that, a text that *begins*
 * with a `/word` (so a misspelt name can be pointed out). Code is literal.
 */
export function invocationOf(text: string | undefined, known?: (name: string) => boolean): Invocation | undefined {
  if (!text || !text.includes('/')) return undefined;
  const masked = maskCode(text);
  const all = [...masked.matchAll(INVOKE)];
  const hit = all.find((m) => !known || known(m[1])) ?? all.find((m) => !masked.slice(0, m.index).trim());
  if (!hit) return undefined;
  const at = hit.index + hit[0].indexOf('/');
  const token = `/${hit[1]}`;
  const args = `${text.slice(0, at)}${text.slice(at + token.length)}`.split('\n').map((l) => l.trim()).join('\n').trim();
  return { name: hit[1], at, token, args };
}

/** in a request to a skill (`calls`), `@card` and the song's built-ins stand for something */
export const skillWord = (name: string, calls: boolean) => calls && (isBuiltin(name) || name.toLowerCase() === 'card');

/** what has been typed of a skill's name, with the caret after it (null: not typing one) */
export const slashAt = (before: string): string | null => /(?:^|\n)[ \t]*\/([\p{L}\p{N}_-]*)$/u.exec(before)?.[1] ?? null;

// ---- cards ----------------------------------------------------------------------------------------------------------

const questionsOf = (v: unknown): SkillQuestion[] => (Array.isArray(v) ? v : []).flatMap((q: any, i) => (q && typeof q.question === 'string' && q.question.trim()
  ? [{ id: String(q.id || `q${i + 1}`), question: q.question.trim(), options: Array.isArray(q.options) ? q.options.map(String).filter(Boolean) : [], ...(q.multi ? { multi: true } : {}) }]
  : []));

/** a card's skill record, if it has a sound one (project files are not trusted to be well formed) */
export function cardSkill(b: Pick<BoardItem, 'skill'>): CardSkill | undefined {
  const s = b.skill as Partial<CardSkill> | undefined;
  if (!s || typeof s.name !== 'string' || !s.name) return undefined;
  return {
    ...s, name: s.name, args: typeof s.args === 'string' ? s.args : '', round: Number(s.round) || 0,
    sel: Array.isArray(s.sel) ? s.sel.filter((x) => typeof x === 'string') : [],
    answers: (Array.isArray(s.answers) ? s.answers : []).filter((a): a is SkillAnswer => !!a && typeof a.q === 'string' && typeof a.a === 'string'),
    carry: Array.isArray(s.carry) ? s.carry.filter((x) => typeof x === 'string') : undefined,
  };
}
/** the questions a card is waiting on */
export function cardAsk(b: Pick<BoardItem, 'ask' | 'skill'>): CardAsk | undefined {
  const q = questionsOf((b.ask as CardAsk | undefined)?.questions);
  return q.length && cardSkill(b) ? { questions: q } : undefined;
}

/** a skill's own questions that have not been answered yet */
export const openInputs = (s: Pick<Skill, 'inputs'>, answers: SkillAnswer[]) => s.inputs.filter((i) => !answers.some((a) => a.id === i.id));
/** rounds of questions a model gets */
export const MAX_ROUNDS = 2;
export const mayAsk = (s: Pick<Skill, 'questions'>, run: Pick<CardSkill, 'round' | 'decided'>) => s.questions && !run.decided && run.round < MAX_ROUNDS;

// ---- what the model is told about the references ---------------------------------------------------------------------

type ContextProject = Pick<Project, 'plan'> & Partial<Pick<Project, 'sheet' | 'tempo'>>;

export interface ContextOpts {
  project: ContextProject;
  boardId: string;
  /** the words after `/name` */
  args: string;
  /** the card the skill is invoked on: its links come along like selected cards, its pictures belong to the request */
  recipe?: BoardItem;
  /** selected cards: with the recipe's links, what `@card` stands for */
  sel: string[];
  /** built-ins the skill always wants */
  context?: Builtin[];
  /** loose pictures that belong to the request (pinned in the chat) */
  own?: string[];
  /** files already carried (earlier turns of a chat): numbering goes on from them */
  carried?: string[];
}

export interface SkillContext {
  /** the request and its references, in words */
  text: string;
  /** every picture / clip, with the token its words go by */
  refs: { src: string; from: string }[];
  /** files that go on the result card, because the words can only name them by number */
  carry: string[];
  /** the cards that fed it */
  used: { board: string; card: string }[];
  invalid: Invalid[];
  /** the words bring nothing with them: no references, no background, no built-ins */
  bare: boolean;
}

interface Used { board: string; card: BoardItem; place: Place; /** how the answer writes it */ token?: string; focus: boolean }

const songSections = (p: ContextProject) => (p.tempo ?? []).map((t) => `- ${t.label || 'section'}: ${t.start.toFixed(1)}–${t.end.toFixed(1)} s, ${Math.round(t.bpm)} bpm`).join('\n');
export function builtinText(p: ContextProject, what: Builtin): string {
  if (what === 'lyrics') {
    const words = (p.sheet?.blocks.some((b) => b.lines.length) ? sheetToText(p.sheet) : '').trim();
    return words ? `Lyrics:\n${words.slice(0, 6000)}` : '';
  }
  const s = songSections(p);
  return s ? `Sections of the song:\n${s}` : '';
}

const wordsOf = (c: BoardItem) => [promptText(c.text).trim(), c.camera?.trim() ? `Camera: ${c.camera.trim()}` : ''].filter(Boolean).join('\n');
const AT_TAG = /(?<![\p{L}\p{N}_@])@(image|video|audio)_?([1-9]\d*)(?![\p{L}\p{N}_-])/giu;
const LINKED = /\[\[([^\]\n]{1,80})\]\]/g;
const usable = (c: BoardItem | undefined): c is BoardItem => !!c && !isBox(c) && c.kind !== 'ref' && !c.gen && !c.ask;

export function skillContext(o: ContextOpts): SkillContext {
  const { project, boardId, recipe } = o;
  const named = namesOf(project);
  // the request's `@names` are read from the card that makes it, else from the open board (the frame of the selection)
  const place = recipe ? { board: boardId, card: recipe.id } : promptPlace(project, boardId, o.sel);
  const visible = named.visible(place);
  const names = ['card', ...BUILTINS.filter((b) => !named.find(b, place)), ...visible];
  const invalid = new Map<string, Invalid>();
  const nowhere = (token: string, why: string) => invalid.set(`${token}\n${why}`, { token, why });
  const here = boardCards(project, boardId);
  const linkTarget = (board: string, title: string) => boardCards(project, board).find((x) => cardLabel(x).trim().toLowerCase() === title.trim().toLowerCase());
  /** results of this recipe are linked to it: they are not its material */
  const isResult = (c: BoardItem) => !!recipe && c.skill?.recipe === recipe.id;

  const used: Used[] = [];
  const key = (board: string, card: BoardItem, at: Place) => JSON.stringify([board, card.id, at.board, at.frame]);
  const seen = new Map<string, Used>();
  const use = (board: string, card: BoardItem, focus = false, caller?: Place): Used | undefined => {
    if (!usable(card) || (board === boardId && card.id === recipe?.id)) return undefined;
    const at = named.context({ board, card: card.id }, caller);
    const k = key(board, card, at);
    let u = seen.get(k);
    if (!u) { u = { board, card, place: at, focus }; seen.set(k, u); used.push(u); }
    if (focus) u.focus = true;
    return u;
  };

  // the request's own pictures come first: `@Image1` in it is the first of them
  const own = [...new Set([...(recipe ? cardFiles(recipe) : []), ...(o.own ?? [])])];

  // what `@card` stands for: the selected cards and those the recipe links to (a `[[title]]` in its words is named there)
  const links = (recipe?.links ?? []).map((id) => here.find((c) => c.id === id)!).filter((c) => usable(c) && !isResult(c));
  const focus = focusCards(project, boardId, [...o.sel.filter((id) => id !== recipe?.id), ...links.map((c) => c.id)]).filter((f) => usable(f.card) && !(f.board === boardId && f.card.id === recipe?.id));
  const selected = focus.flatMap((f) => use(f.board, f.card, true) ?? []);

  // what the request names
  const builtins = new Set<Builtin>(o.context ?? []);
  const asked = new Set<Builtin>();
  const args = o.args.replace(/!\[[^\]\n]*\]\([^)\s]+\)/g, '');
  const masked = maskCode(args);
  let at = 0;
  let wantsCard = false;
  for (const m of mentionSplit(masked, names)) {
    const raw = args.slice(at, at + m.v.length + (m.t === 'at' ? 1 : 0));
    at += raw.length;
    if (m.t === 'text') {
      for (const w of noteMarks(raw.replace(LINKED, ''), own)) if (w.t === 'bad') nowhere(w.v, /^@(image|video|audio)/i.test(w.v) ? `${w.v}: the request has no such file` : named.missing(w.v.slice(1)));
      continue;
    }
    const name = m.v.toLowerCase();
    if (name === 'card') { wantsCard = true; if (!focus.length) nowhere(raw, '@card: no card is selected or linked'); continue; }
    const f = named.find(name, place);
    if (f?.hit) use(f.hit.board, f.hit.card, false, place);
    else if (f) nowhere(raw, named.why(f));
    else if (isBuiltin(name)) { builtins.add(name); asked.add(name); }
  }
  for (const m of masked.matchAll(LINKED)) {
    const title = args.slice(m.index + 2, m.index + m[0].length - 2);
    const c = linkTarget(boardId, title);
    if (c) use(boardId, c, false, place); else nowhere(`[[${title}]]`, `no card here is called “${title}”`);
  }

  // …and what those cards name and link to
  for (let i = 0; i < used.length && i < 40; i++) {
    const { board, card, place: atPlace } = used[i];
    const cards = boardCards(project, board);
    const text = maskCode(card.text ?? '');
    for (const m of mentionSplit(text, named.visible(atPlace))) {
      const f = m.t === 'at' ? named.find(m.v, atPlace) : undefined;
      if (f?.clash) nowhere(`@${m.v}`, `${named.why(f)} (on “${cardLabel(card)}”)`);
      if (f?.hit && !(recipe && isResult(f.hit.card))) use(f.hit.board, f.hit.card, false, atPlace);
    }
    for (const id of outgoing(card, cards)) { const c = cards.find((x) => x.id === id); if (c && !isResult(c)) use(board, c, false, atPlace); }
  }

  // how each is written by the model, and which files have to travel with the result
  const carry = [...new Set(o.carried ?? [])];
  const carryTag = (src: string) => {
    if (!carry.includes(src)) carry.push(src);
    const media: Media = mediaOf(src);
    return refTag(media, carry.filter((s) => mediaOf(s) === media).indexOf(src) + 1);
  };
  const refs: SkillContext['refs'] = [];
  const addRef = (src: string, from: string) => { if (!refs.some((r) => r.src === src)) refs.push({ src, from }); };

  // `@Image1` in the request means its own first file: it takes the number it will have on the result
  const ownTags = new Map<string, string>();
  const count: Record<Media, number> = { image: 0, video: 0, audio: 0 };
  const lines: string[] = [];
  for (const src of own) {
    const media = mediaOf(src);
    const tag = carryTag(src);
    ownTags.set(`${media}${++count[media]}`, tag);
    addRef(src, tag);
    lines.push(`- ${tag}: ${media === 'video' ? 'a video clip' : media === 'audio' ? 'an audio file' : 'a picture'} that comes with the request`);
  }

  const background: string[] = [];
  for (const u of used) {
    const handle = handleOf(u.card.title);
    const title = u.card.title?.trim();
    const meant = handle ? named.find(handle, place)?.hit : undefined;
    const at = named.context({ board: u.board, card: u.card.id }, place);
    if (at.board !== u.place.board || at.frame !== u.place.frame) continue;
    if (handle && meant?.board === u.board && meant.card.id === u.card.id) u.token = `@${handle}`;
    else if (title && u.board === boardId && linkTarget(boardId, title)?.id === u.card.id) u.token = `[[${title}]]`;
  }
  /** a used card's words, with each `@name` that means another card in the request put as that card's token (or label) */
  const asRead = (u: Used, words: string) => mentionSplit(words, named.visible(u.place)).map((m) => {
    if (m.t === 'text') return m.v;
    const h = named.find(m.v, u.place)?.hit;
    const there = named.find(m.v, place)?.hit;
    if (!h || (there && there.board === h.board && there.card.id === h.card.id)) return `@${m.v}`;
    const at = named.context({ board: h.board, card: h.card.id }, u.place);
    const other = seen.get(key(h.board, h.card, at));
    const files = other && cardFiles(other.card);
    return other?.token ?? (files?.length ? files.map(carryTag).join(', ') : `“${cardLabel(h.card)}”`);
  }).join('');
  for (const u of used) {
    const files = cardFiles(u.card);
    let words = asRead(u, wordsOf(u.card));
    const mark = u.focus ? ' (selected)' : '';
    if (u.token) {
      // its own `@ImageN` would read as the request's: said in words
      words = words.replace(AT_TAG, (_, kind: string, n: string) => `its ${kind.toLowerCase()} ${n}`);
      for (const src of files) addRef(src, u.token);
      lines.push(`- ${u.token}${mark}: ${words.replace(/\n+/g, ' ') || (files.length ? `(${files.length} file${files.length === 1 ? '' : 's'}, no description)` : '(empty)')}`);
    } else if (files.length) {
      const tags = files.map(carryTag);
      files.forEach((src, i) => addRef(src, tags[i]));
      words = words.replace(AT_TAG, (w, kind: string, n: string) => { const list = files.filter((s) => mediaOf(s) === kind.toLowerCase()); return list[Number(n) - 1] ? carryTag(list[Number(n) - 1]) : w; });
      lines.push(`- ${tags.join(', ')}${mark}: ${words.replace(/\n+/g, ' ') || '(no description)'}`);
    } else if (words) background.push(`- ${cardLabel(u.card)}${mark}: ${words.replace(/\n+/g, ' ')}`);
  }

  const cardWords = selected.map((u) => u.token ?? (cardFiles(u.card).length ? cardFiles(u.card).map(carryTag).join(', ') : `“${cardLabel(u.card)}”`)).join(', ');
  const request = mentionSplit(args, names).map((m) => (m.t === 'text' ? m.v.replace(AT_TAG, (w, kind: string, n: string) => ownTags.get(`${kind.toLowerCase()}${n}`) ?? w)
    : m.v.toLowerCase() === 'card' ? cardWords || '@card' : `@${m.v}`)).join('').replace(/[ \t]+\n/g, '\n').trim();

  const song: string[] = [];
  for (const b of BUILTINS) {
    if (!builtins.has(b)) continue;
    const t = builtinText(project, b);
    if (t) song.push(t); else if (asked.has(b)) nowhere(`@${b}`, `@${b}: the project has none yet`);
  }

  const text = [
    `Request:\n${request || (cardWords ? cardWords : '(nothing more than the references below)')}`,
    wantsCard || !focus.length ? '' : `Selected: ${cardWords}`,
    lines.length ? `References. To refer to one, write its token exactly as shown:\n${lines.join('\n')}` : '',
    background.length ? `Background (no token: use what it says):\n${background.join('\n')}` : '',
    ...song,
  ].filter(Boolean).join('\n\n');
  return { text, refs, carry, used: used.map((u) => ({ board: u.board, card: u.card.id })), invalid: [...invalid.values()], bare: !lines.length && !background.length && !song.length };
}

/** the message with the list of the files that go along, in the order they are attached */
export const withManifest = (text: string, attached: { from: string }[]) =>
  (attached.length ? `${text}\n\nFiles attached, in order: ${attached.map((r, i) => `${i + 1} = ${r.from}`).join('; ')}` : text);

// ---- the request to the model ------------------------------------------------------------------------------------------

/** a skill as one run of it needs it (the instructions as they were when it ran) */
export interface SkillSpec {
  name: string;
  scope: SkillScope;
  output: SkillOutput;
  instructions: string;
  mayAsk: boolean;
  answers: SkillAnswer[];
  /** rounds of questions the model has had */
  round: number;
  refine?: { previous: string; note: string };
}

const RULES = `References are written as tokens: @name, [[Title]] or @Image1 / @Video1. In what you write, refer to them with exactly these tokens — the app later attaches their pictures and descriptions wherever a token appears. Do not paste a reference's description in place of its token, and never invent a token that was not listed.`;
/** `/ai` may be asked to work on a reference's words, not only to point at it */
const DIRECT_RULES = `References are listed with tokens: @name, [[Title]] or @Image1 / @Video1. Where what you write refers to one of those people, places or files, use its token exactly, so the app can attach its pictures; where the request is to work on a reference's words (rewrite, translate, summarise them), write out the result. Never invent a token that was not listed.`;
const OUTPUT_RULES: Record<SkillOutput, string> = {
  direct: 'Deliver one card holding the result, or several (each self-contained) only when the request asks for several things. A card holds just the result: no preamble, no commentary about the task.',
  prompt: 'Deliver one card whose text is the finished prompt, ready to be sent to a generation model: no preamble, no commentary, no headings about the task.',
  cards: 'Deliver as many cards as the instructions call for, each self-contained.',
  reply: 'Deliver one card whose text is your answer.',
};

const answered = (list: SkillAnswer[]) => (list.length ? `Answers already given (do not ask these again):\n${list.map((a) => `- ${a.q} → ${a.a.trim() || '(you decide)'}`).join('\n')}` : '');

export function skillRequest(s: SkillSpec, message: string): { system: string; user: string; schema: Record<string, unknown> } {
  const system = [
    `You are running the skill “/${s.name}” inside a music-video planning board. Follow the skill's instructions.`,
    s.output === 'direct' ? DIRECT_RULES : RULES,
    OUTPUT_RULES[s.output] ?? OUTPUT_RULES.prompt,
    s.mayAsk
      ? 'If something you really need is missing or unclear, set status to "questions" and ask at most 4 short questions (with 2-5 suggested options where that helps), and no cards. Otherwise set status to "done".'
      : 'Do not ask anything: where something is open, decide yourself. Set status to "done".',
    'Card titles are short and do not start with @. Reply with JSON only: {"status": "done" | "questions", "questions": [{"id", "question", "options": [], "multi": false}], "cards": [{"title", "text", "tags": []}]}',
    `--- instructions of /${s.name} ---\n${s.instructions}`,
  ].join('\n\n');
  const user = [
    message,
    answered(s.answers),
    s.refine ? `You wrote this before:\n"""\n${s.refine.previous}\n"""\nRevise it: ${s.refine.note}` : '',
  ].filter(Boolean).join('\n\n');
  const str = { type: 'string' };
  const list = (items: unknown) => ({ type: 'array', items });
  const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
  const schema = obj({
    status: { type: 'string', enum: s.mayAsk ? ['done', 'questions'] : ['done'] },
    questions: list(obj({ id: str, question: str, options: list(str), multi: { type: 'boolean' } })),
    cards: list(obj({ title: str, text: str, tags: list(str) })),
  });
  return { system, user, schema };
}

/** the model's answer: its questions, or its cards. A model that ignored the format and just wrote is taken at its word */
export function parseSkillReply(text: string, s: Pick<SkillSpec, 'output' | 'mayAsk'>): { questions: SkillQuestion[] } | { cards: GenCardOut[] } {
  const raw = text.trim();
  const unfenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw)?.[1] ?? raw;
  let j: any;
  const a = unfenced.indexOf('{'), b = unfenced.lastIndexOf('}');
  try { j = JSON.parse(unfenced.slice(a, b + 1)); } catch { j = undefined; }
  if (!j || typeof j !== 'object' || !('cards' in j || 'questions' in j || 'status' in j)) {
    if (!raw || s.output === 'cards') throw new Error(`the model did not answer in the skill's format: ${raw.slice(0, 200) || '(nothing)'}`);
    return { cards: [{ kind: 'note', title: '', text: raw, tags: [], links: [] }] };
  }
  const cards: GenCardOut[] = (Array.isArray(j.cards) ? j.cards : []).flatMap((c: any): GenCardOut[] => (c && typeof c.text === 'string' && c.text.trim()
    ? [{ kind: 'note', title: String(c.title ?? '').replace(/^\s*@+/, '').trim(), text: c.text.trim(), tags: Array.isArray(c.tags) ? c.tags.map((t: unknown) => String(t).replace(/^#/, '').toLowerCase()).filter(Boolean) : [], links: [] }]
    : []));
  const questions = questionsOf(j.questions).slice(0, 5);
  if (questions.length && (j.status === 'questions' || !cards.length)) {
    if (s.mayAsk) return { questions };
    if (!cards.length) throw new Error('the model asked questions although it was told to decide itself');
  }
  if (!cards.length) throw new Error('the model answered with nothing');
  return { cards };
}

/** the system message of a chat in which a skill is active */
export function chatSkillSystem(s: Pick<SkillSpec, 'name' | 'output' | 'instructions' | 'mayAsk'>): string {
  return [
    `You are running the skill “/${s.name}” in the chat of a music-video planning board. Follow the skill's instructions, and keep following them in later messages.`,
    s.output === 'direct' ? DIRECT_RULES : RULES,
    s.output === 'reply' ? 'Answer in plain words.'
      : s.output === 'direct' ? 'Reply with the result itself, without preamble. Put a finished prompt for a generation model in its own fenced code block (```), with nothing but the prompt inside.'
        : 'Put each finished prompt in its own fenced code block (```), with nothing but the prompt inside, so it can be taken as a card. Keep the words around the blocks very short.',
    s.mayAsk ? 'If something you really need is missing or unclear, ask a few short numbered questions and wait for the answer.' : 'Do not ask anything: where something is open, decide yourself.',
    `--- instructions of /${s.name} ---\n${s.instructions}`,
  ].join('\n\n');
}

/** answers given in a form, as words to put in a chat message */
export const answersText = (list: SkillAnswer[]) => answered(list);
