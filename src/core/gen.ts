// Generation (Plan → Generate), pure logic shared by the editor and the server: what a gateway / model offers, the
// request ("spec") the editor builds, jobs, and the prompt expansion — `@card` (the selected cards), `@name` (cards
// titled @name) and [[Title]] are replaced by the cards' words, and their pictures become the request's references.
// Spec: design/generate.md
import { maskCode } from './cardMarkdown';
import { cardLabel, outgoing } from './lyricBoard';
import { boardCards, cardImages, cardTags, commonFrame, handleOf, isBox, isVideoSrc, mentionSplit, promptText, refTarget, withMembers } from './plan';
import { namesOf, type Names, type Place } from './planNames';
import type { SkillSpec } from './skills';
import type { BoardItem, Project, SkillQuestion } from './types';

export type GenWhat = 'text' | 'image' | 'video';
export const GEN_WHATS: GenWhat[] = ['text', 'image', 'video'];
export type GatewayId = 'openai' | 'anthropic' | 'apimart' | 'local' | 'fake';
export type Media = 'image' | 'video' | 'audio';
/** what a reference picture / clip is used as */
export type RefRole = 'reference' | 'first_frame' | 'last_frame' | 'mask' | 'video' | 'audio' | 'off';
export const ROLE_LABEL: Record<RefRole, string> = { reference: 'reference', first_frame: 'first frame', last_frame: 'last frame', mask: 'mask', video: 'video input', audio: 'audio input', off: 'not sent' };

export interface ParamSpec {
  /** the name in the API request */
  key: string;
  label: string;
  type: 'enum' | 'size' | 'int' | 'number' | 'bool' | 'string' | 'json';
  /** enum / size: the offered values (size also takes a typed WIDTHxHEIGHT when `custom`) */
  options?: (string | number)[];
  custom?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /** what the API does when it is left out (shown, not sent) */
  def?: unknown;
  /** what the editor starts with (sent) */
  init?: unknown;
  required?: boolean;
  hint?: string;
  /** shown without opening "more options" */
  main?: boolean;
}

/** a place in a model's request that takes references */
export interface RefSlot {
  role: Exclude<RefRole, 'off'>;
  media: Media;
  max: number;
  /** the request field */
  field: string;
  /** the field is a list of {url, role}: the role written there */
  as?: string;
  /** the field takes a list */
  list?: boolean;
}

export interface ModelInfo {
  id: string;
  label: string;
  what: GenWhat;
  owner?: string;
  tags?: string[];
  params: ParamSpec[];
  slots: RefSlot[];
  /** the endpoint the model is called on */
  endpoint?: string;
  note?: string;
  /** how its prompts name a reference (`@Image1` unless it says otherwise) */
  tagStyle?: TagStyle;
}

export type TagStyle = 'at' | 'angle';

export interface GatewayInfo {
  id: GatewayId;
  label: string;
  available: boolean;
  /** why not, or what it is */
  why?: string;
  whats: GenWhat[];
  /** calls cost money */
  paid: boolean;
  /** it publishes list prices: the model picker compares them */
  priced?: boolean;
}

export interface GenRef {
  /** project-relative path */
  src: string;
  role: RefRole;
  /** which card it comes from */
  from: string;
}

export interface Cost {
  usd?: number;
  credits?: number;
  /** the final charge may differ */
  estimated?: boolean;
  note?: string;
}

/** a card the text models are told about */
export interface TaskCard { id: string; kind: BoardItem['kind']; title?: string; text?: string; tags: string[]; links?: string[]; pinned?: boolean }

export interface TextTask {
  /** several idea cards (structured), or the model's reply as one card */
  mode: 'cards' | 'reply';
  /** GEN_TYPES ids (cards mode) */
  types: string[];
  perType: number;
  cards: TaskCard[];
  focus: string[];
  sheet?: unknown;
  brief?: { prompt: string; style: string };
}

/** one generation request, as the editor sends it */
export interface GenSpec {
  what: GenWhat;
  gateway: GatewayId;
  model: string;
  /** the prompt as sent: expanded */
  prompt: string;
  /** the prompt as written, with its @mentions */
  template: string;
  refs: GenRef[];
  params: Record<string, unknown>;
  task?: TextTask;
  /** a skill run (design/skills.md): `prompt` is the request and its references; the answer is cards, or questions */
  skill?: SkillSpec;
  /** the board and the cards `@card` stood for, to set them up again */
  from?: { board: string; cards: string[] };
  /** references in the words that point nowhere, as written (shown in red) */
  invalid?: string[];
  tagStyle?: TagStyle;
}

export interface PreviewRef extends GenRef {
  media: Media;
  /** the request field it goes in */
  field?: string;
  /** how it travels: uploaded, attached, inline … */
  how: string;
  bytes?: number;
}

export interface Shape { width?: number; height?: number; aspect?: string; resolution?: string; duration?: number }

export interface Preview {
  endpoint: string;
  /** the request body; references and long data shown as placeholders */
  body: unknown;
  system?: string;
  /** the words the model gets */
  message: string;
  refs: PreviewRef[];
  params: { key: string; label: string; value: string; sent: boolean }[];
  shape: Shape;
  cost?: Cost;
  warnings: string[];
  errors: string[];
}

/** what a result file turned out to be (measured by the server) */
export interface OutputInfo { bytes?: number; width?: number; height?: number; seconds?: number }
export interface JobOutput { kind: GenWhat; path?: string; text?: string; info?: OutputInfo }
export interface GenCardOut { kind: BoardItem['kind']; title: string; text: string; tags: string[]; links: string[] }
export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface GenJob {
  id: string;
  at: number;
  endedAt?: number;
  spec: GenSpec;
  status: JobStatus;
  /** what it is on now */
  stage: string;
  /** 0–1; undefined = unknown */
  progress?: number;
  progressDetail?: string;
  outputs: JobOutput[];
  cards?: GenCardOut[];
  /** a skill that asked instead of answering */
  questions?: SkillQuestion[];
  error?: string;
  estimate?: Cost;
  cost?: Cost;
  usage?: Record<string, unknown>;
  /** ids of the tasks at the gateway (asynchronous gateways): what lets a job be picked up again */
  remote?: string[];
  /** the request body as sent (references as placeholders) */
  request?: unknown;
  endpoint?: string;
  /** listed in the Jobs panel: `new` until looked at; unset = dismissed from it */
  notice?: 'new' | 'seen';
}

// ---- generations as lists show them (the Jobs panel, the history) -------------------------------------------------

export interface GenRow {
  id: string;
  at: number;
  endedAt?: number;
  status: JobStatus;
  what: GenWhat;
  gateway: GatewayId;
  model: string;
  /** the prompt as written */
  title: string;
  skill?: string;
  stage: string;
  progress?: number;
  progressDetail?: string;
  /** results (text cut short) */
  outputs: JobOutput[];
  /** idea cards / questions a text model answered with, and the characters of a plain reply */
  cards: number;
  questions: number;
  chars: number;
  /** size, aspect, resolution and length as asked for */
  shape: Shape;
  tokens?: { in?: number; out?: number };
  cost?: Cost;
  estimate?: Cost;
  error?: string;
  notice?: 'new' | 'seen';
}

export const isGenActive = (j: { status: JobStatus }) => j.status === 'running' || j.status === 'queued';
/** ended, in the Jobs panel, and not looked at yet */
export const isUnread = (j: { status: JobStatus; notice?: string }) => j.notice === 'new' && !isGenActive(j);

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function genRow(j: GenJob): GenRow {
  const s = j.spec;
  const u = j.usage ?? {};
  const tin = count(u.input_tokens ?? u.prompt_tokens), tout = count(u.output_tokens ?? u.completion_tokens);
  const outputs = Array.isArray(j.outputs) ? j.outputs : [];
  return {
    id: j.id, at: j.at, endedAt: j.endedAt, status: j.status, what: s.what, gateway: s.gateway, model: s.model,
    title: String(s.template || s.prompt || '').slice(0, 300), skill: s.skill?.name,
    stage: j.stage, progress: j.progress, progressDetail: j.progressDetail,
    outputs: outputs.map((o) => (o.text === undefined ? o : { ...o, text: o.text.slice(0, 200) })),
    cards: j.cards?.length ?? 0, questions: j.questions?.length ?? 0, chars: outputs.reduce((n, o) => n + (o.text?.length ?? 0), 0),
    shape: s.what === 'text' ? {} : shapeOf(s.params ?? {}),
    ...(tin !== undefined || tout !== undefined ? { tokens: { in: tin, out: tout } } : {}),
    cost: j.cost, estimate: j.estimate, error: j.error, notice: j.notice,
  };
}

const bytesText = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const kilo = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);

/** how big a generation's result is: what was measured, else (marked ≈) what was asked for */
export function sizeText(r: GenRow): string {
  if (r.what === 'text') {
    const made = r.cards ? `${r.cards} card${r.cards === 1 ? '' : 's'}` : r.questions ? `${r.questions} question${r.questions === 1 ? '' : 's'}` : r.chars ? `${kilo(r.chars)} chars` : '';
    const tokens = r.tokens ? `${kilo(r.tokens.in ?? 0)} → ${kilo(r.tokens.out ?? 0)} tokens` : '';
    return [made, tokens].filter(Boolean).join(' · ');
  }
  const files = r.outputs.filter((o) => o.path);
  const m = files.find((o) => o.info)?.info;
  const parts: string[] = [];
  if (m?.width && m.height) parts.push(`${m.width}×${m.height}`);
  else if (r.shape.width && r.shape.height) parts.push(`≈ ${r.shape.width}×${r.shape.height}`);
  else parts.push(...[r.shape.resolution, r.shape.aspect].filter((x): x is string => !!x));
  const secs = m?.seconds ?? (r.what === 'video' ? r.shape.duration : undefined);
  if (r.what === 'video' && secs) parts.push(`${+secs.toFixed(1)} s`);
  const bytes = files.reduce((n, o) => n + (o.info?.bytes ?? 0), 0);
  if (bytes) parts.push(bytesText(bytes));
  if (files.length > 1) parts.push(`${files.length} files`);
  return parts.join(' · ');
}

/** the price to show for a generation: what was charged, else — unless it failed — what was quoted, marked estimated */
export function costShown(r: Pick<GenRow, 'cost' | 'estimate' | 'status'>): Cost | undefined {
  const priced = (c: Cost | undefined) => c?.usd !== undefined || c?.credits !== undefined;
  if (priced(r.cost)) return r.cost;
  if ((r.status === 'done' || isGenActive(r)) && priced(r.estimate)) return { ...r.estimate, estimated: true };
  return r.cost;
}

/** what the listed generations are known to have been charged; the fake gateway's money is not counted */
export function spentOn(rows: GenRow[]) {
  let usd = 0, credits = 0, unknown = 0, fake = 0;
  for (const r of rows) {
    if (r.gateway === 'fake') { fake++; continue; }
    usd += r.cost?.usd ?? 0;
    credits += r.cost?.credits ?? 0;
    if (r.status === 'done' && r.gateway !== 'local' && r.cost?.usd === undefined && r.cost?.credits === undefined) unknown++;
  }
  return { usd, credits, unknown, fake };
}

// ---- parameters -----------------------------------------------------------------------------------------------

/** the values a model starts with, over which the person's own choices go */
export function paramDefaults(params: ParamSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of params) if (p.init !== undefined) out[p.key] = p.init;
  return out;
}

/** only what the model knows and has a value: stale choices of another model never travel */
export function cleanParams(params: ParamSpec[], chosen: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const all = { ...paramDefaults(params), ...chosen };
  for (const p of params) {
    const v = all[p.key];
    if (v === undefined || v === null || v === '') continue;
    out[p.key] = v;
  }
  return out;
}

const RATIO = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/;
const DIMS = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i;
/** the proportions a size / aspect value asks for */
export function ratioOf(v: unknown): number | undefined {
  const s = String(v ?? '').trim();
  const m = RATIO.exec(s) ?? DIMS.exec(s);
  if (!m) return undefined;
  const r = Number(m[1]) / Number(m[2]);
  return Number.isFinite(r) && r > 0 ? r : undefined;
}

/** the long edge a resolution name stands for, roughly */
const LONG_EDGE: Record<string, number> = { '480p': 854, '540p': 960, '720p': 1280, '768p': 1366, '1080p': 1920, '2k': 2048, '4k': 3840, '1k': 1024, '0.5k': 512 };

/** size, aspect, resolution and length as the parameters say them (pixels are approximate for resolution names) */
export function shapeOf(params: Record<string, unknown>): Shape {
  const out: Shape = {};
  const size = String(params.size ?? '').trim();
  const aspect = String(params.aspect_ratio ?? params.aspect ?? (RATIO.test(size) ? size : '')).trim();
  const res = String(params.resolution ?? '').trim();
  if (aspect) out.aspect = aspect;
  if (res) out.resolution = res;
  const d = DIMS.exec(size) ?? DIMS.exec(res);
  if (d) { out.width = Number(d[1]); out.height = Number(d[2]); out.aspect ??= simplify(out.width, out.height); }
  else {
    const edge = LONG_EDGE[res.toLowerCase()];
    const r = ratioOf(aspect);
    if (edge && r) {
      // "720p" names the short side of a video; "1K" / "2K" the long side of a picture
      const even = (n: number) => Math.round(n / 2) * 2;
      const p = /p$/i.test(res);
      const short = p ? parseInt(res, 10) : 0;
      out.width = even(p ? (r >= 1 ? short * r : short) : r >= 1 ? edge : edge * r);
      out.height = even(p ? (r >= 1 ? short : short / r) : r >= 1 ? edge / r : edge);
    }
  }
  const dur = Number(params.duration ?? params.seconds);
  if (Number.isFinite(dur) && dur > 0) out.duration = dur;
  return out;
}
function simplify(w: number, h: number) {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const k = g(w, h) || 1;
  return w / k <= 32 && h / k <= 32 ? `${w / k}:${h / k}` : `${(w / h).toFixed(2)}:1`;
}

export const fmtCost = (c: Cost | undefined): string => {
  if (!c) return '';
  const parts: string[] = [];
  if (c.usd !== undefined) parts.push(`$${c.usd < 0.01 && c.usd > 0 ? c.usd.toFixed(4) : c.usd.toFixed(c.usd < 1 ? 3 : 2)}`);
  if (c.credits !== undefined) parts.push(`${+c.credits.toFixed(c.credits < 0.1 ? 4 : 2)} credits`);
  return parts.length ? `${c.estimated ? '≈ ' : ''}${parts.join(' · ')}` : c.note ?? '';
};
export const timesCost = (c: Cost | undefined, n: number): Cost | undefined =>
  c && n > 1 ? { ...c, usd: c.usd === undefined ? undefined : c.usd * n, credits: c.credits === undefined ? undefined : c.credits * n } : c;

// ---- references -------------------------------------------------------------------------------------------------

export const mediaOf = (src: string): Media => (isVideoSrc(src) ? 'video' : /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(src) ? 'audio' : 'image');

/** Treat equivalent spellings of a project path as the same reference. */
function refKey(src: string): string {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return src;
  const parts: string[] = [];
  for (const part of src.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** the roles a model offers for a kind of file */
export const rolesFor = (slots: RefSlot[], media: Media): RefRole[] => [...new Set(slots.filter((s) => s.media === media).map((s) => s.role))];

/** give every reference a use: what the person chose, else the first free place the model has for it */
export function assignRoles(refs: { src: string; from: string }[], slots: RefSlot[], chosen: Record<string, RefRole> = {}): GenRef[] {
  const used = new Map<RefRole, number>();
  const room = (role: RefRole, media: Media) => {
    const max = slots.filter((s) => s.role === role && s.media === media).reduce((n, s) => Math.max(n, s.max), 0);
    return (used.get(role) ?? 0) < max;
  };
  const take = (role: RefRole) => used.set(role, (used.get(role) ?? 0) + 1);
  // what the person chose is placed first, so automatic ones fill around it
  const roles = refs.map((r) => {
    const c = chosen[r.src];
    if (c === undefined) return undefined;
    if (c !== 'off' && !rolesFor(slots, mediaOf(r.src)).includes(c)) return undefined;
    take(c);
    return c;
  });
  return refs.map((r, i) => {
    let role = roles[i];
    if (role === undefined) {
      const media = mediaOf(r.src);
      const order: RefRole[] = media === 'image' ? ['reference', 'first_frame', 'last_frame'] : media === 'video' ? ['video'] : ['audio'];
      role = order.find((o) => room(o, media)) ?? 'off';
      take(role);
    }
    return { src: r.src, from: r.from, role };
  });
}

/** the roles whose files the prompt can point at by number (a frame is just “the first frame”) */
const NUMBERED: RefRole[] = ['reference', 'video', 'audio'];
/** the number each of those has among the files of its kind, in the order sent */
export function refNumbersOf(refs: { src: string; role: RefRole }[]): Map<string, number> {
  const count: Record<Media, number> = { image: 0, video: 0, audio: 0 };
  const numbers = new Map<string, number>();
  for (const r of refs) {
    if (NUMBERED.includes(r.role) && !numbers.has(r.src)) numbers.set(r.src, ++count[mediaOf(r.src)]);
  }
  return numbers;
}
/** how a prompt names the Nth file of its kind: `@Image3`, or `<<<image_3>>>` where a model wants that */
export const refTag = (media: Media, n: number, style: TagStyle = 'at') => (style === 'angle' && media === 'image' ? `<<<image_${n}>>>` : `@${media[0].toUpperCase()}${media.slice(1)}${n}`);
/** what a reference is called next to its thumbnail */
export const refName = (r: { src: string; role: RefRole }, numbers: Map<string, number>, style?: TagStyle) => (numbers.has(r.src) ? refTag(mediaOf(r.src), numbers.get(r.src)!, style) : ROLE_LABEL[r.role]);

/** `Image1`, `video_2`: a file by its number, written by hand after an @ */
const TAG_WORD = /^(image|video|audio)_?([1-9]\d*)$/i;
const AT_WORD = /(?<![\p{L}\p{N}_@])@([\p{L}][\p{L}\p{N}_-]*)/gu;

/** a run of text with its references told apart: `ok` points somewhere, `bad` nowhere */
export interface Mark { t: 'text' | 'ok' | 'bad'; v: string; why?: string; /** the file an `@ImageN` points at */ src?: string }

const marked = (text: string, re: RegExp, as: (m: RegExpMatchArray) => Omit<Mark, 'v'>): Mark[] => {
  const out: Mark[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    out.push({ ...as(m), v: m[0] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
};

/** the @words in a card's own text that are not a card's name: `@ImageN` is that card's Nth picture, anything else points nowhere */
export function noteMarks(text: string, own: string[], missing = (name: string) => `no card is named @${name}`): Mark[] {
  return marked(text, AT_WORD, (m) => {
    const tag = TAG_WORD.exec(m[1]);
    if (!tag) return { t: 'bad', why: m[1].toLowerCase() === CARD_TOKEN ? '@card only means something in the Generate prompt' : missing(m[1]) };
    const media = tag[1].toLowerCase() as Media;
    const list = own.filter((s) => mediaOf(s) === media);
    const src = list[Number(tag[2]) - 1];
    return src ? { t: 'ok', src, why: `this card’s ${media} ${tag[2]}` } : { t: 'bad', why: `this card has ${list.length ? `only ${list.length}` : 'no'} ${media}${list.length === 1 ? '' : 's'}` };
  });
}

/** where in a card's words the @words that stand for nothing are (those `noteMarks` shows as bad): no card of the name is
 *  seen from `place`, and it is not one of the card's own `own` files by number. Code, pictures and [[links]] are left be. */
export function unresolvedRefs(text: string, own: string[], names: Names, place: Place): { at: number; name: string }[] {
  if (!text.includes('@')) return [];
  const masked = maskCode(text).replace(/!\[[^\]\n]*\]\([^)\s]+\)|\[\[[^\]\n]{1,80}\]\]/g, (m) => '\uE000'.repeat(m.length));
  const out: { at: number; name: string }[] = [];
  let at = 0;
  for (const p of mentionSplit(masked, names.visible(place))) {
    if (p.t === 'at') { at += p.v.length + 1; continue; }
    let inner = 0;
    for (const m of noteMarks(p.v, own)) {
      if (m.t === 'bad') out.push({ at: at + inner, name: m.v.slice(1) });
      inner += m.v.length;
    }
    at += p.v.length;
  }
  return out;
}

/** a card's words with every unresolved `@from` (any case) written as `@to` */
export function renameRef(text: string, own: string[], names: Names, place: Place, from: string, to: string): string {
  let out = text;
  for (const r of unresolvedRefs(text, own, names, place).reverse()) {
    if (r.name.toLowerCase() === from.toLowerCase()) out = `${out.slice(0, r.at)}@${to}${out.slice(r.at + r.name.length + 1)}`;
  }
  return out;
}

/** a composed or written prompt for display: known names and tags, and the references found to point nowhere */
export function promptMarks(text: string, names: string[], invalid: string[]): Mark[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bad = [...invalid].sort((a, b) => b.length - a.length).map((s) => `${esc(s)}(?![\\p{L}\\p{N}_-])`);
  const re = new RegExp([...bad, '<<<[a-z]+_\\d+>>>', AT_WORD.source].join('|'), 'gu');
  return mentionSplit(text, names).flatMap((p): Mark[] => (p.t === 'at' ? [{ t: invalid.includes(`@${p.v}`) ? 'bad' : 'ok', v: `@${p.v}` }]
    : marked(p.v, re, (m) => (invalid.includes(m[0]) ? { t: 'bad' } : m[0].startsWith('<') || TAG_WORD.test(m[0].slice(1)) ? { t: 'ok' } : { t: 'text' }))));
}

// ---- prompt expansion --------------------------------------------------------------------------------------------

export const CARD_TOKEN = 'card';

/** a reference that points nowhere: the words as written, and why */
export interface Invalid { token: string; why: string }

export interface Expansion {
  text: string;
  /** every picture / clip of the cards used, in the order their cards come up, then those pasted into the prompt */
  refs: { src: string; from: string }[];
  /** labels of the cards that fed the prompt */
  used: string[];
  invalid: Invalid[];
}

export interface ExpandOpts {
  project: Pick<Project, 'storyboard' | 'plan'>;
  boardId: string;
  /** ids of the selected cards: what `@card` stands for */
  selected: string[];
  /** what each reference is used as (by path; unset = reference): references are numbered, frames are called what they are */
  roles?: Map<string, RefRole>;
  /** name cards and their pictures by the number each file has in this request (`@char1` → `@Image3`). Default on */
  reindex?: boolean;
  tagStyle?: TagStyle;
}

interface Used {
  board: string;
  card: BoardItem;
  label: string;
  /** named in the prompt or in a card's words */
  named: boolean;
  /** included as a whole card, even if an inline mention also points at its primary file */
  whole: boolean;
}

const MENTION_LINE = (line: string, token: string) => line.replace(/[\s.,;:]+/g, '') === token.replace(/[\s.,;:]+/g, '');

/** the cards `@card` stands for: the selection (a group brings its cards, a reference its source), in reading order */
export function focusCards(project: ExpandOpts['project'], boardId: string, selected: string[]): { board: string; card: BoardItem }[] {
  const cards = boardCards(project, boardId);
  const ids = new Set(withMembers(selected, cards));
  const out: { board: string; card: BoardItem }[] = [];
  for (const c of cards.filter((x) => ids.has(x.id)).sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (isBox(c) || c.gen) continue;
    const t = c.kind === 'ref' ? refTarget(project, c.ref) : { board: boardId, card: c };
    if (t && !out.some((o) => o.card.id === t.card.id && o.board === t.board)) out.push(t);
  }
  return out;
}

/** the words of a card, as a model should get them */
const wordsOf = (c: BoardItem) => {
  const body = promptText(c.text).trim();
  const cam = c.camera?.trim().replace(/[.\s]+$/, '');
  if (!cam) return body;
  if (!body) return `Camera: ${cam}.`;
  return `${body}${/[.!?:…]$/.test(body) ? '' : '.'}${body.includes('\n') ? '\n' : ' '}Camera: ${cam}.`;
};

const nameOf = (c: BoardItem) => handleOf(c.title) ?? cardLabel(c);

/** where the words of a prompt box are read from: the open board, inside the frame the selection is in */
export const promptPlace = (project: ExpandOpts['project'], boardId: string, selected: string[]): Place =>
  ({ board: boardId, frame: commonFrame(selected, boardCards(project, boardId)) });

export function expandPrompt(template: string, o: ExpandOpts): Expansion {
  const { project, boardId } = o;
  const named = namesOf(project);
  const place = promptPlace(project, boardId, o.selected);
  const names = [CARD_TOKEN, ...named.visible(place)];
  /** names in the prompt that two cards answer to: left as written */
  const unsure: string[] = [];
  const focus = focusCards(project, boardId, o.selected);
  const reindex = o.reindex !== false;
  const invalid = new Map<string, Invalid>();
  const nowhere = (token: string, why: string) => invalid.set(`${token}\n${why}`, { token, why });
  const used: Used[] = [];
  const key = (b: string, c: BoardItem) => `${b}/${c.id}`;
  const seen = new Map<string, Used>();
  const use = (board: string, card: BoardItem, named = false, whole = true): Used => {
    let u = seen.get(key(board, card));
    if (!u) { u = { board, card, label: nameOf(card), named, whole }; seen.set(key(board, card), u); used.push(u); }
    if (named) u.named = true;
    if (whole) u.whole = true;
    return u;
  };
  const linkTarget = (board: string, title: string) => {
    const c = boardCards(project, board).find((x) => cardLabel(x).trim().toLowerCase() === title.trim().toLowerCase());
    return c ? { board, card: c } : undefined;
  };

  // images pasted into the prompt itself are references too
  const pasted: string[] = [];
  const body = template.replace(/!\[[^\]\n]*\]\(([^)\s]+)\)/g, (_, src) => { pasted.push(src); return ''; });

  // [[Title]] written in the prompt is the same as naming the card
  const hits: { board: string; card: BoardItem }[] = [];
  const linked: Used[] = [];
  const prepared = body.replace(/\[\[([^\]\n]{1,80})\]\]/g, (m, t) => {
    const hit = linkTarget(boardId, t);
    if (!hit) { nowhere(m, `no card here is called “${t}”`); return m; }
    return `\uE030${hits.push(hit) - 1}\uE031`;
  });

  // first pass: which cards are named, in order
  type Part = { t: 'text'; v: string } | { t: 'card' } | { t: 'name'; u: Used; written: string; alone: boolean };
  const lines: Part[][] = prepared.split('\n').map((line) => mentionSplit(line, names).map((m): Part => {
    if (m.t === 'text') {
      for (const l of m.v.matchAll(/\uE030(\d+)\uE031/g)) { const i = Number(l[1]); linked[i] = use(hits[i].board, hits[i].card, true); }
      return { t: 'text', v: m.v };
    }
    if (m.v.toLowerCase() === CARD_TOKEN) {
      if (!focus.length) { nowhere(`@${m.v}`, '@card: no card is selected'); return { t: 'text', v: `@${m.v}` }; }
      for (const f of focus) use(f.board, f.card);
      return { t: 'card' };
    }
    const f = named.find(m.v, place);
    if (!f?.hit) {
      if (f) nowhere(`@${m.v}`, named.why(f));
      return { t: 'text', v: `\uE040${unsure.push(`@${m.v}`) - 1}\uE041` };
    }
    const h = f.hit;
    const alone = MENTION_LINE(line, `@${m.v}`);
    return { t: 'name', u: use(h.board, h.card, true, false), written: m.v, alone };
  }));

  // the cards those point at, through their links and the @names in their own words
  for (let i = 0; i < used.length && i < 60; i++) {
    const { board, card } = used[i];
    const cards = boardCards(project, board);
    // in the order the card's words come to them, so numbers follow the reading; then the links drawn on the board
    const text = maskCode(card.text ?? '');
    const found: { at: number; board: string; card: BoardItem; named: boolean }[] = [];
    let at = 0;
    for (const m of mentionSplit(text, named.visible({ board, card: card.id }))) {
      const h = m.t === 'at' ? named.find(m.v, { board, card: card.id })?.hit : undefined;
      if (h) found.push({ at, board: h.board, card: h.card, named: true });
      at += m.v.length + (m.t === 'at' ? 1 : 0);
    }
    for (const m of text.matchAll(/\[\[([^\]\n]{1,80})\]\]/g)) {
      const hit = linkTarget(board, m[1]);
      if (hit) found.push({ at: m.index, ...hit, named: false });
    }
    for (const f of found.sort((a, b) => a.at - b.at)) if (f.card !== card && !isBox(f.card) && f.card.kind !== 'ref' && !f.card.gen) use(f.board, f.card, f.named, !f.named);
    for (const id of outgoing(card, cards)) {
      const c = cards.find((x) => x.id === id);
      if (c && !isBox(c) && c.kind !== 'ref' && !c.gen) use(board, c);
    }
  }
  // cards of the same name, from different places, are told apart by number
  const labels = new Map<string, number>();
  for (const u of used) {
    const k = u.label.toLowerCase();
    const n = (labels.get(k) ?? 0) + 1;
    labels.set(k, n);
    if (n > 1 && handleOf(u.card.title)) u.label = `${u.label} ${n}`;
  }
  /** a name as the words wrote it, unless its card had to be numbered */
  const calledBy = (u: Used, written: string) => (u.label === nameOf(u.card) ? written : u.label);

  const filesOf = (u: Used) => {
    const files = cardImages(u.card);
    const handle = handleOf(u.card.title);
    const tag = handle && TAG_WORD.exec(handle);
    if (u.whole || !tag || wordsOf(u.card)) return files;
    const primary = files.find((src) => mediaOf(src) === tag[1].toLowerCase());
    return primary === undefined ? files : [primary];
  };

  const refs: Expansion['refs'] = [];
  const sources = new Map<string, string>();
  const addRef = (src: string, from: string) => {
    const key = refKey(src);
    if (sources.has(key)) return;
    sources.set(key, src);
    refs.push({ src, from });
  };
  for (const u of used) for (const src of filesOf(u)) addRef(src, u.label);
  for (const src of pasted) addRef(src, 'the prompt');

  const sourceOf = (src: string) => sources.get(refKey(src)) ?? src;
  const uniqueFiles = (u: Used) => [...new Set(filesOf(u).map(sourceOf))];
  const roleOf = (src: string): RefRole => o.roles?.get(src) ?? 'reference';
  const numbers = refNumbersOf(refs.map((r) => ({ src: r.src, role: roleOf(r.src) })));
  const tagOf = (src: string) => refTag(mediaOf(src), numbers.get(src)!, o.tagStyle);
  /** a card's files as the request numbers them */
  const tagsOf = (u: Used) => (reindex ? uniqueFiles(u).filter((s) => numbers.has(s)).map(tagOf) : []);
  /** the card's pictures that are frames: they have no number, only a name */
  const framesOf = (u: Used) => (reindex ? uniqueFiles(u).map(roleOf).filter((r) => r === 'first_frame' || r === 'last_frame').map((r) => `the ${ROLE_LABEL[r]}`) : []);

  /** `@ImageN` in a card's words is that card's Nth picture: here it takes the picture's number in this request */
  const ownTags = (u: Used, text: string) => text.replace(AT_WORD, (written: string, word: string) => {
    const tag = TAG_WORD.exec(word);
    const on = `on “${u.label}”`;
    if (!tag) { nowhere(written, word.toLowerCase() === CARD_TOKEN ? `@card ${on} means nothing: it is for the prompt` : `${named.missing(word)} (${on})`); return written; }
    const media = tag[1].toLowerCase() as Media;
    const list = cardImages(u.card).filter((s) => mediaOf(s) === media);
    const src = list[Number(tag[2]) - 1];
    if (!src) { nowhere(written, `${written} ${on}: it has ${list.length ? `only ${list.length}` : 'no'} ${media}${list.length === 1 ? '' : 's'}`); return written; }
    const source = sourceOf(src);
    const role = roleOf(source);
    if (role === 'off') { nowhere(written, `${written} ${on} is a ${media} that is not sent`); return written; }
    if (!reindex) return written;
    return numbers.has(source) ? tagOf(source) : `the ${ROLE_LABEL[role]}`;
  });
  /** a card's words: other cards it names become their files' numbers (or their names), its own `@ImageN` are renumbered */
  const wordsFor = (u: Used) => {
    // a [[link]] that points nowhere stays as written, so it shows
    const text = u.card.text?.replace(/\[\[([^\]\n]{1,80})\]\]/g, (m, t) => {
      if (linkTarget(u.board, t)) return m;
      nowhere(m, `no card is called “${t}” (on “${u.label}”)`);
      return `\uE020${t}\uE021`;
    });
    const words = wordsOf({ ...u.card, text }).replace(/\uE020/g, '[[').replace(/\uE021/g, ']]');
    return mentionSplit(words, named.visible({ board: u.board, card: u.card.id })).map((m) => {
      if (m.t === 'text') return ownTags(u, m.v);
      const f = named.find(m.v, { board: u.board, card: u.card.id });
      if (!f?.hit) { if (f) nowhere(`@${m.v}`, `${named.why(f)} (on “${u.label}”)`); return `@${m.v}`; }
      const other = seen.get(key(f.hit.board, f.hit.card));
      return other ? tagsOf(other)[0] || calledBy(other, m.v) : m.v;
    }).join('');
  };
  /** the card in full: its words, with the numbers of its files that they do not already say */
  const fullOf = (u: Used) => {
    const words = wordsFor(u);
    const notes = [...tagsOf(u).filter((t) => !words.includes(t)), ...framesOf(u)].join(', ');
    return !words ? notes : notes ? `${words} (${notes})` : words;
  };
  /** the card set apart, under what the prompt calls it: its files' numbers, else its name */
  const headed = (u: Used): { head: string; rest: string } | null => {
    const tags = tagsOf(u);
    if (!tags.length) { const rest = fullOf(u); return rest ? { head: u.label, rest } : null; }
    const words = wordsFor(u), frames = framesOf(u).join(', ');
    return { head: tags.join(', '), rest: words && frames ? `${words} (${frames})` : words || frames };
  };

  /** the prompt's own words: `[[Title]]` is that card; `@ImageN` is the Nth file of the request */
  const sentTags = (text: string) => text.replace(/\uE030(\d+)\uE031/g, (_, i) => tagsOf(linked[Number(i)])[0] ?? linked[Number(i)].label).replace(AT_WORD, (written: string, word: string) => {
    const tag = TAG_WORD.exec(word);
    if (!tag) { if (word.toLowerCase() !== CARD_TOKEN) nowhere(written, named.missing(word)); return written; }
    const media = tag[1].toLowerCase() as Media, n = Number(tag[2]);
    const count = [...numbers.keys()].filter((s) => mediaOf(s) === media).length;
    if (n > count) { nowhere(written, `there is no ${written}: ${count ? `${count} ${media}${count === 1 ? ' is' : 's are'} sent` : `no ${media} is sent`}`); return written; }
    return reindex ? refTag(media, n, o.tagStyle) : written;
  });

  const defined = new Set<Used>();
  const out = lines.map((line) => line.map((p) => {
    if (p.t === 'text') return sentTags(p.v);
    if (p.t === 'card') return focus.map((f) => { const u = seen.get(key(f.board, f.card))!; defined.add(u); return fullOf(u); }).filter(Boolean).join('\n\n');
    const tags = tagsOf(p.u);
    if (p.alone) {
      // a name on a line of its own stands for the whole card
      defined.add(p.u);
      if (!tags.length) return fullOf(p.u) || calledBy(p.u, p.written);
      const h = headed(p.u)!;
      return h.rest ? `${h.head}: ${h.rest}` : h.head;
    }
    if (!tags.length) return calledBy(p.u, p.written);
    // inside a sentence: the number of its file; a card with only pictures is all of them, right here
    if (wordsFor(p.u)) return tags[0];
    defined.add(p.u);
    return tags.join(', ');
  }).join('')).join('\n');

  // everything else that was pulled in is defined once
  const defs: string[] = [];
  for (const u of used) {
    if (defined.has(u)) continue;
    const h = headed(u);
    if (!h) continue;
    // pictures only: where the prompt names the card their numbers are already there
    if (h.rest) defs.push(`${h.head}: ${h.rest}`);
    else if (!u.named) defs.push(`${u.label}: ${h.head}`);
  }
  const body2 = out.replace(/\uE040(\d+)\uE041/g, (_, i) => unsure[Number(i)]);
  const text = [body2.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), defs.join('\n').replace(/\uE040(\d+)\uE041/g, (_, i) => unsure[Number(i)])].filter(Boolean).join('\n\n');
  return { text, refs, used: used.map((u) => u.label), invalid: [...invalid.values()] };
}

/** a spec's prompt, references and what points nowhere, for a model: expand, give the references their uses, number what is sent */
export function composeRequest(template: string, o: Omit<ExpandOpts, 'roles'>, slots: RefSlot[], chosen: Record<string, RefRole>) {
  const first = expandPrompt(template, o);
  const refs = assignRoles(first.refs, slots, chosen);
  const x = refs.some((r) => r.role !== 'reference') ? expandPrompt(template, { ...o, roles: new Map(refs.map((r) => [r.src, r.role])) }) : first;
  return { ...x, refs };
}

// ---- judging results: accept (into the footage) / reject -----------------------------------------------------------

export const REJECTED_TAG = 'rejected';
export const isRejected = (b: Pick<BoardItem, 'tags' | 'text' | 'title'>) => cardTags(b).includes(REJECTED_TAG);

/** the pictures / clips of a generated card: the ones that can be accepted (none: not generated footage) */
export const generatedFiles = (b: BoardItem): string[] =>
  (b.source?.job && !b.gen ? cardImages(b).filter((s) => !/^(https?:|data:|blob:)/.test(s)) : []);

/** the footage a card's file became, if it was accepted and that footage is still there */
export const takeOf = (b: Pick<BoardItem, 'takes'>, src: string, media: { id: string }[]): string | undefined =>
  (Array.isArray(b.takes) ? b.takes.find((t) => t?.src === src && media.some((m) => m.id === t.media))?.media : undefined);

