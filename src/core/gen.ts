// Generation (Plan → Generate), pure logic shared by the editor and the server: what a gateway / model offers, the
// request ("spec") the editor builds, jobs, and the prompt expansion — `@card` (the selected cards), `@name` (cards
// titled @name) and [[Title]] are replaced by the cards' words, and their pictures become the request's references.
// Spec: design/generate.md
import { maskCode, PIC_LINK, picLinks } from './cardMarkdown';
import { cardLabel, outgoing } from './lyricBoard';
import { boardCards, boardsOf, cardFiles, cardTags, commonFrame, handleOf, isAudioSrc, isBox, isVideoSrc, mentionSplit, ownText, promptText, refTarget, withMembers } from './plan';
import { namesOf, type Names, type Place } from './planNames';
import { shotsOn } from './shots';
import type { SkillSpec } from './skills';
import type { BoardItem, Project, SkillQuestion } from './types';

export type GenWhat = 'text' | 'image' | 'video' | 'audio';
export const GEN_WHATS: GenWhat[] = ['text', 'image', 'video', 'audio'];
export type GatewayId = 'openai' | 'anthropic' | 'apimart' | 'local' | 'sdxl' | 'kandinsky' | 'elevenlabs' | 'chatgpt' | 'fake';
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
  /** the page that documents it */
  docs?: string;
  /** its parameters were entered by hand, not read from the API: the warning to show with them */
  manual?: string;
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
  /** ElevenLabs credits: its own unit, never added to `credits` */
  elevenCredits?: number;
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
  from?: { board: string; cards: string[]; /** the cards its words name (Expansion.direct) */ named?: { board: string; card: string }[]; /** every card that fed it (Expansion.usedCards) */ used?: { board: string; card: string }[] };
  /** what to call the result's file (mediaName; taken: a few random characters are added) */
  name?: string;
  /** references in the words that point nowhere, as written (shown in red) */
  invalid?: string[];
  tagStyle?: TagStyle;
  /** audio: the voice id of each speaker named in the prompt, by name in capitals (`voiceCards`) */
  voices?: Record<string, string>;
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
  /** how long it is expected to take (undefined: nothing like it was made yet) */
  expect?: Expect;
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
  /** how long a video or picture like this took before (see expectedTime) */
  expect?: Expect;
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
  expect?: Expect;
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
    cost: j.cost, estimate: j.estimate, expect: j.expect, error: j.error, notice: j.notice,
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
  if ((r.what === 'video' || r.what === 'audio') && secs) parts.push(`${+secs.toFixed(1)} s`);
  const bytes = files.reduce((n, o) => n + (o.info?.bytes ?? 0), 0);
  if (bytes) parts.push(bytesText(bytes));
  if (files.length > 1) parts.push(`${files.length} files`);
  return parts.join(' · ');
}

export const hasPrice = (c: Cost | undefined) => c?.usd !== undefined || c?.credits !== undefined || c?.elevenCredits !== undefined;

/** the price to show for a generation: what was charged, else — unless it failed — what was quoted, marked estimated */
export function costShown(r: Pick<GenRow, 'cost' | 'estimate' | 'status'>): Cost | undefined {
  const priced = (c: Cost | undefined) => hasPrice(c);
  if (priced(r.cost)) return r.cost;
  if ((r.status === 'done' || isGenActive(r)) && priced(r.estimate)) return { ...r.estimate, estimated: true };
  return r.cost;
}

/** no price to miss: made on this machine, or in the person's own ChatGPT plan */
const UNPRICED = new Set<GatewayId>(['local', 'sdxl', 'kandinsky', 'chatgpt']);

/** what the listed generations are known to have been charged; the fake gateway's money is not counted */
export function spentOn(rows: GenRow[]) {
  let usd = 0, credits = 0, unknown = 0, fake = 0;
  for (const r of rows) {
    if (r.gateway === 'fake') { fake++; continue; }
    usd += r.cost?.usd ?? 0;
    credits += r.cost?.credits ?? 0;
    if (r.status === 'done' && !UNPRICED.has(r.gateway) && !hasPrice(r.cost)) unknown++;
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

/** the length control of a model and the value of it nearest `secs` rounded up to the second: the shortest offered
 *  choice that is long enough (else the longest), or within its bounds. None when the model has no length control. */
export function fitDuration(params: ParamSpec[], secs: number): { key: string; value: unknown } | undefined {
  const p = params.find((x) => x.key === 'duration' || x.key === 'seconds');
  if (!p || !Number.isFinite(secs) || secs <= 0) return undefined;
  const want = Math.ceil(secs - 1e-6);
  if (p.options?.length) {
    const opts = p.options.filter((o) => Number.isFinite(Number(o))).sort((a, b) => Number(a) - Number(b));
    if (!opts.length) return undefined;
    return { key: p.key, value: opts.find((o) => Number(o) >= want) ?? opts[opts.length - 1] };
  }
  if (p.type !== 'int' && p.type !== 'number' && p.type !== 'string') return undefined;
  let v = want;
  if (p.min !== undefined) v = Math.max(v, p.min);
  if (p.max !== undefined) v = Math.min(v, p.max);
  return { key: p.key, value: p.type === 'string' ? String(v) : v };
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
const LONG_EDGE: Record<string, number> = { '480p': 854, '540p': 960, '720p': 1280, '768p': 1366, '1080p': 1920, '2k': 2048, '4k': 3840, '8k': 7680, '1k': 1024, '0.5k': 512 };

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
// ---- times a prompt mentions ----------------------------------------------------------------------------------

/** a length of time written in a prompt */
export interface TimeMention {
  /** as written */
  text: string;
  /** seconds (a range gives both ends) */
  lo: number; hi: number;
  /** says how long the whole clip is ("a 5-second clip", "8 seconds long", "duration: 6s"), not when something happens */
  length: boolean;
}

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };
const NUM = `(\\d+(?:[.,]\\d+)?|${Object.keys(WORD_NUM).join('|')})`;
const UNIT = '(minutes?|mins?|seconds?|secs?|s)(?![\\p{L}\\d])';
/** "5 seconds", "2.5s", "5-second", "three seconds", "3 to 5 s", "0-3s" */
const SPAN = new RegExp(`(?<![\\p{L}\\d.:,#@/$-])${NUM}(?:\\s*(?:-|–|—|to)\\s*${NUM})?\\s*-?\\s*${UNIT}`, 'giu');
/** "0:05", "1:30", "0:02.5" — minutes and seconds (not an aspect ratio like 9:16, which is far past any clip) */
const CLOCK = /(?<![\p{L}\d.:])(\d{1,2}):([0-5]\d)(?:[.,](\d{1,3}))?(?![\p{L}\d:])/gu;
const LENGTH_BEFORE = /(?:duration|length|runtime|run time|lasting|lasts?|total|clip of|video of|up to)\W{0,4}(?:of|is|are|=|about|around|roughly|approximately|exactly)?\W{0,3}$/i;
const LENGTH_AFTER = /^\s*(?:long\b|in length|clip|video|shot|take|loop|animation|sequence|footage|scene|movie|film|render|duration)/i;

/** past this a number is not a clip length ("the 2010s", "1990s") */
const MAX_SECS = 100;
/** words that put a time inside the clip, not on the length of it */
const MOMENT_BEFORE = /\b(?:at|after|from|in|within|until|till|by|every|before|than|past|since|into|first|last|next|each)\s+$/i;

const numberOf = (s: string) => WORD_NUM[s.toLowerCase()] ?? Number(s.replace(',', '.'));

/** the lengths of time a prompt names, in the order written. A guess from patterns, so only what is plainly a time. */
export function timesIn(prompt: string): TimeMention[] {
  const out: (TimeMention & { at: number })[] = [];
  for (const m of prompt.matchAll(SPAN)) {
    const unit = m[3].toLowerCase();
    const k = unit.startsWith('m') ? 60 : 1;
    const a = numberOf(m[1]), b = m[2] !== undefined ? numberOf(m[2]) : a;
    if (![a, b].every((n) => Number.isFinite(n) && n >= 0 && n * k <= MAX_SECS)) continue;
    const at = m.index ?? 0, end = at + m[0].length;
    const length = LENGTH_BEFORE.test(prompt.slice(Math.max(0, at - 24), at)) || LENGTH_AFTER.test(prompt.slice(end, end + 24));
    out.push({ at, text: m[0].trim(), lo: Math.min(a, b) * k, hi: Math.max(a, b) * k, length });
  }
  for (const m of prompt.matchAll(CLOCK)) {
    const min = Number(m[1]);
    if (min >= 3) continue;
    const s = min * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3]}`) : 0);
    if (s > MAX_SECS) continue;
    const at = m.index ?? 0;
    out.push({ at, text: m[0], lo: s, hi: s, length: LENGTH_BEFORE.test(prompt.slice(Math.max(0, at - 24), at)) });
  }
  out.sort((x, y) => x.at - y.at);
  // the only time in the prompt, not tied to a moment ("at", "after" …): it is how long the clip should be ("extend it for 3 seconds")
  const one = out.length === 1 ? out[0] : undefined;
  if (one && !one.length && !one.text.includes(':') && !MOMENT_BEFORE.test(prompt.slice(Math.max(0, one.at - 12), one.at))) one.length = true;
  return out.map(({ at: _at, ...t }) => t);
}

const secText = (n: number) => `${+n.toFixed(2)} s`;

/** short notes where the prompt and the clip's length part: it says the clip is N seconds, or something happens after
 *  the clip has ended. Nothing when the prompt names no time or the length is not known. */
export function durationWarnings(prompt: string, clip: number | undefined): string[] {
  if (!clip || !Number.isFinite(clip) || clip <= 0) return [];
  const slack = 0.5;
  const times = timesIn(prompt);
  const out: string[] = [];
  const off = times.find((t) => t.length && (clip < t.lo - slack || clip > t.hi + slack));
  if (off) out.push(`the prompt says “${off.text}” but the clip is set to ${secText(clip)}`);
  const late = times.filter((t) => !t.length && t.hi > clip + slack).sort((x, y) => y.hi - x.hi)[0];
  if (late) out.push(`the prompt mentions “${late.text}” but the clip ends at ${secText(clip)}: what comes later is cut off`);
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
  if (c.elevenCredits !== undefined) parts.push(`${c.elevenCredits.toLocaleString('en')} ElevenLabs credits`);
  return parts.length ? `${c.estimated ? '≈ ' : ''}${parts.join(' · ')}` : c.note ?? '';
};
export const timesCost = (c: Cost | undefined, n: number): Cost | undefined =>
  c && n > 1 ? { ...c, elevenCredits: c.elevenCredits === undefined ? undefined : c.elevenCredits * n, usd: c.usd === undefined ? undefined : c.usd * n, credits: c.credits === undefined ? undefined : c.credits * n } : c;

// ---- spoken lines (audio) -------------------------------------------------------------------------------------------
// A dialogue is written one turn a line, `NAME: [tag] words`. A speaker's voice is the `voice_id` in the metadata of
// the card titled with that name (`@Daniel`): a `voice_id: …` line in its words, or in its metadata. A take names it
// `@Daniel:` (or plainly `DANIEL:`); in an audio prompt a voice card only gives its name and voice, never its words.

/** one person's turn: what is said, by whom, in which voice */
export interface Turn { speaker?: string; text: string; voice?: string }

const speakerKey = (s: string) => s.replace(/^@/, '').trim().toUpperCase();

export const voiceIdOf = (c: Pick<BoardItem, 'meta' | 'text'>): string | undefined =>
  /^[ \t]*voice_?id[ \t]*[:=][ \t]*([A-Za-z0-9_-]{2,})[ \t]*$/im.exec(c.text ?? '')?.[1] ?? (c.meta?.voice_id?.trim() || undefined);

/** the card that gives each speaker their voice; a card on `boardId` wins over one elsewhere, and those of
 *  other boards that are local only are left out */
function speakerCards(project: Pick<Project, 'plan'>, boardId: string): Record<string, { id: string; board: string; card: BoardItem }> {
  const out: Record<string, { id: string; board: string; card: BoardItem }> = {};
  const boards = boardsOf(project).filter((b) => !b.local || b.id === boardId).map((b) => b.id).sort((a, b) => Number(b === boardId) - Number(a === boardId));
  for (const b of boards) for (const c of boardCards(project, b) ?? []) {
    const id = voiceIdOf(c);
    const name = speakerKey(handleOf(c.title) ?? c.title ?? '');
    if (id && name && !out[name]) out[name] = { id, board: b, card: c };
  }
  return out;
}
/** every voice the project's cards name, by speaker */
export const voiceCards = (project: Pick<Project, 'plan'>, boardId: string): Record<string, string> =>
  Object.fromEntries(Object.entries(speakerCards(project, boardId)).map(([name, v]) => [name, v.id]));

/** `DANIEL:`, `**DANIEL:**`, `MARCUS (ON CALL):` */
const SPEAKER = /^\s*(?:\*\*)?\s*@?([\p{L}][\p{L}\p{N} .'_-]{0,30}?)(?:\s*\([^)]*\))?\s*(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/u;

/** a prompt as turns. A name counts as a speaker when a voice card has it, or it is written with @ or in capitals;
 *  other lines go on with the turn before them. Headings and lines of #tags are not spoken. */
export function dialogueTurns(prompt: string, voices: Record<string, string>): Turn[] {
  const out: Turn[] = [];
  for (const raw of prompt.split('\n')) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^(#[\p{L}\p{N}_/-]+\s*)+$/u.test(line)) continue;
    const m = SPEAKER.exec(line);
    const speaker = m && (voices[speakerKey(m[1])] || /^\s*(?:\*\*)?\s*@/.test(line) || m[1] === m[1].toUpperCase()) ? speakerKey(m[1]) : undefined;
    if (speaker) out.push({ speaker, text: m![2].trim(), voice: voices[speaker] });
    else if (out.length) out[out.length - 1].text = `${out[out.length - 1].text} ${line}`.trim();
    else out.push({ text: line });
  }
  return out.filter((t) => t.text);
}

/** the voices of the speakers a prompt names: what travels with the request */
export function voicesIn(prompt: string, all: Record<string, string>): Record<string, string> {
  return Object.fromEntries(dialogueTurns(prompt, all).flatMap((t) => (t.speaker && t.voice ? [[t.speaker, t.voice]] : [])));
}

// ---- references -------------------------------------------------------------------------------------------------

export const mediaOf = (src: string): Media => (isVideoSrc(src) ? 'video' : isAudioSrc(src) ? 'audio' : 'image');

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

/** what is wrong with the uses an agent asked for, by path: a path the request does not have (a picture's path changes when it is filed in
 *  another folder), or a use the model has no place for. Undefined: nothing */
export function badRoles(asked: (readonly [src: string, role: RefRole])[], refs: GenRef[], slots: RefSlot[], model: string): string | undefined {
  const lost = asked.filter(([src]) => !refs.some((r) => r.src === src));
  if (lost.length) return `roles: ${lost.map(([src, role]) => `"${src}" (${role})`).join(', ')} is not a picture or clip of this request, so it would not be used. The request has: ${refs.map((r) => `${r.src} (from ${r.from})`).join(', ') || 'no references'}. A path changes when the file is moved to another folder: use the ones listed here.`;
  const odd = asked.filter(([src, role]) => refs.find((r) => r.src === src)!.role !== role);
  if (!odd.length) return undefined;
  return `roles: ${odd.map(([src, role]) => `${model} does not take ${src} as ${role} (for ${mediaOf(src)}s it takes: ${rolesFor(slots, mediaOf(src)).join(', ') || 'nothing'})`).join('; ')}`;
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
export function unresolvedRefs(text: string, own: string[], names: Names, place: Place): { at: number; name: string; why: string }[] {
  if (!text.includes('@')) return [];
  const masked = maskCode(text).replace(new RegExp(`${PIC_LINK}|\\[\\[[^\\]\\n]{1,80}\\]\\]`, 'g'), (m) => '\uE000'.repeat(m.length));
  const out: { at: number; name: string; why: string }[] = [];
  let at = 0;
  for (const p of mentionSplit(masked, names.visible(place))) {
    if (p.t === 'at') { at += p.v.length + 1; continue; }
    let inner = 0;
    for (const m of noteMarks(p.v, own, names.missing)) {
      if (m.t === 'bad') out.push({ at: at + inner, name: m.v.slice(1), why: m.why ?? names.missing(m.v.slice(1)) });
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
  /** those cards, where they are */
  usedCards: { board: string; card: string }[];
  /** the ones the words themselves name (`@card` too), not what those bring in */
  direct: { board: string; card: string }[];
  invalid: Invalid[];
}

export interface ExpandOpts {
  project: Pick<Project, 'plan'>;
  boardId: string;
  /** ids of the selected cards: what `@card` stands for */
  selected: string[];
  /** what each reference is used as (by path; unset = reference): references are numbered, frames are called what they are */
  roles?: Map<string, RefRole>;
  /** name cards and their pictures by the number each file has in this request (`@char1` → `@Image3`). Default on */
  reindex?: boolean;
  tagStyle?: TagStyle;
  /** an audio request: a named voice card stands for its speaker only (its words are not sent) */
  spoken?: boolean;
}

interface Used {
  board: string;
  card: BoardItem;
  place: Place;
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
  const body = promptText(ownText(c)).trim();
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
  const speaker = (c: BoardItem) => !!o.spoken && !!voiceIdOf(c);
  const scopedKey = (board: string, card: BoardItem, at: Place) => JSON.stringify([board, card.id, at.board, at.frame]);
  const seen = new Map<string, Used>();
  const use = (board: string, card: BoardItem, byName = false, whole = true, caller?: Place): Used => {
    const at = named.context({ board, card: card.id }, caller);
    const k = scopedKey(board, card, at);
    let u = seen.get(k);
    if (!u) { u = { board, card, place: at, label: nameOf(card), named: byName, whole }; seen.set(k, u); used.push(u); }
    if (byName) u.named = true;
    if (whole) u.whole = true;
    return u;
  };
  const linkTarget = (board: string, title: string) => {
    const c = boardCards(project, board).find((x) => cardLabel(x).trim().toLowerCase() === title.trim().toLowerCase());
    return c ? { board, card: c } : undefined;
  };

  // images pasted into the prompt itself are references too
  const pasted: string[] = [];
  const body = template.replace(picLinks(), (_, _alt, src) => { pasted.push(src); return ''; });

  // [[Title]] written in the prompt is the same as naming the card
  const hits: { board: string; card: BoardItem }[] = [];
  const linked: Used[] = [];
  const prepared = body.replace(/\[\[([^\]\n]{1,80})\]\]/g, (m, t) => {
    const hit = linkTarget(boardId, t);
    if (!hit) { nowhere(m, `no card here is called “${t}”`); return m; }
    return `\uE030${hits.push(hit) - 1}\uE031`;
  });

  // first pass: which cards are named, in order
  type Part = { t: 'text'; v: string } | { t: 'card'; cards: Used[] } | { t: 'name'; u: Used; written: string; alone: boolean };
  const lines: Part[][] = prepared.split('\n').map((line) => mentionSplit(line, names).map((m): Part => {
    if (m.t === 'text') {
      for (const l of m.v.matchAll(/\uE030(\d+)\uE031/g)) { const i = Number(l[1]); linked[i] = use(hits[i].board, hits[i].card, true, true, place); }
      return { t: 'text', v: m.v };
    }
    if (m.v.toLowerCase() === CARD_TOKEN) {
      if (!focus.length) { nowhere(`@${m.v}`, '@card: no card is selected'); return { t: 'text', v: `@${m.v}` }; }
      return { t: 'card', cards: focus.map((f) => use(f.board, f.card)) };
    }
    const f = named.find(m.v, place);
    if (!f?.hit) {
      if (f) nowhere(`@${m.v}`, named.why(f));
      return { t: 'text', v: `\uE040${unsure.push(`@${m.v}`) - 1}\uE041` };
    }
    const h = f.hit;
    if (speaker(h.card)) return { t: 'text', v: m.v };
    const alone = MENTION_LINE(line, `@${m.v}`);
    return { t: 'name', u: use(h.board, h.card, true, false, place), written: m.v, alone };
  }));

  const direct = used.map((u) => ({ board: u.board, card: u.card.id }));
  // the cards those point at, through their links and the @names in their own words
  for (let i = 0; i < used.length && i < 60; i++) {
    const { board, card, place: atPlace } = used[i];
    const cards = boardCards(project, board);
    // in the order the card's words come to them, so numbers follow the reading; then the links drawn on the board
    const text = maskCode(card.text ?? '');
    const found: { at: number; board: string; card: BoardItem; named: boolean }[] = [];
    let at = 0;
    for (const m of mentionSplit(text, named.visible(atPlace))) {
      const h = m.t === 'at' ? named.find(m.v, atPlace)?.hit : undefined;
      if (h) found.push({ at, board: h.board, card: h.card, named: true });
      at += m.v.length + (m.t === 'at' ? 1 : 0);
    }
    for (const m of text.matchAll(/\[\[([^\]\n]{1,80})\]\]/g)) {
      const hit = linkTarget(board, m[1]);
      if (hit) found.push({ at: m.index, ...hit, named: false });
    }
    for (const f of found.sort((a, b) => a.at - b.at)) if (f.card !== card && !speaker(f.card) && !isBox(f.card) && f.card.kind !== 'ref' && !f.card.gen) use(f.board, f.card, f.named, !f.named, atPlace);
    for (const id of outgoing(card, cards)) {
      const c = cards.find((x) => x.id === id);
      if (c && !speaker(c) && !isBox(c) && c.kind !== 'ref' && !c.gen) use(board, c, false, true, atPlace);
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
    const files = cardFiles(u.card);
    const handle = handleOf(u.card.title);
    const tag = handle && TAG_WORD.exec(handle);
    if (u.whole || !tag || wordsOf(u.card)) return files;
    const primary = files.find((src) => mediaOf(src) === tag[1].toLowerCase());
    return primary === undefined ? files : [primary];
  };

  // footage that is no longer in the media: said, or the request would go without it unnoticed
  for (const u of used) if (u.card.kind === 'media' && !cardFiles(u.card).length) nowhere(handleOf(u.card.title) ? `@${nameOf(u.card)}` : `[[${nameOf(u.card)}]]`, `“${u.label}”: its footage “${u.card.media}” is not in the media`);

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
    const list = cardFiles(u.card).filter((s) => mediaOf(s) === media);
    const src = list[Number(tag[2]) - 1];
    if (!src) { nowhere(written, `${written} ${on}: it has ${list.length ? `only ${list.length}` : 'no'} ${media}${list.length === 1 ? '' : 's'}`); return written; }
    const source = sourceOf(src);
    const role = roleOf(source);
    if (role === 'off') { nowhere(written, `${written} ${on} is a ${media} that is not sent`); return written; }
    if (!reindex) return written;
    return numbers.has(source) ? tagOf(source) : `the ${ROLE_LABEL[role]}`;
  });
  /** cards whose words are already set down in the prompt, so they are not defined again at the end */
  const defined = new Set<Used>();
  /** cards whose words are being written out: a card naming itself (or a loop of them) stops there */
  const writing = new Set<Used>();
  /** a card's words: other cards it names become their files' numbers (or their names), its own `@ImageN` are renumbered;
   *  a card with no files named on a line of its own is written out right there, as the prompt does */
  const wordsFor = (u: Used): string => {
    if (writing.has(u)) return calledBy(u, u.label);
    writing.add(u);
    try { return wordsOfCard(u); } finally { writing.delete(u); }
  };
  const wordsOfCard = (u: Used) => {
    // a [[link]] that points nowhere stays as written, so it shows
    const text = u.card.text?.replace(/\[\[([^\]\n]{1,80})\]\]/g, (m, t) => {
      if (linkTarget(u.board, t)) return m;
      nowhere(m, `no card is called “${t}” (on “${u.label}”)`);
      return `\uE020${t}\uE021`;
    });
    const words = wordsOf({ ...u.card, text }).replace(/\uE020/g, '[[').replace(/\uE021/g, ']]');
    const visible = named.visible(u.place);
    return words.split('\n').map((line) => mentionSplit(line, visible).map((m) => {
      if (m.t === 'text') return ownTags(u, m.v);
      const f = named.find(m.v, u.place);
      if (!f?.hit) { if (f) nowhere(`@${m.v}`, `${named.why(f)} (on “${u.label}”)`); return `@${m.v}`; }
      const { board, card } = f.hit;
      const other = seen.get(scopedKey(board, card, named.context({ board, card: card.id }, u.place)));
      if (!other) return m.v;
      const tags = tagsOf(other);
      if (tags.length) return tags[0];
      if (MENTION_LINE(line, `@${m.v}`) && !writing.has(other)) {
        const full = fullOf(other);
        if (full) { defined.add(other); return full; }
      }
      return calledBy(other, m.v);
    }).join('')).join('\n');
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

  const out = lines.map((line) => line.map((p) => {
    if (p.t === 'text') return sentTags(p.v);
    if (p.t === 'card') return p.cards.map((u) => { defined.add(u); return fullOf(u); }).filter(Boolean).join('\n\n');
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
  const usedCards = new Map(used.map((u) => [key(u.board, u.card), { board: u.board, card: u.card.id }]));
  return { text, refs, used: used.map((u) => u.label), usedCards: [...usedCards.values()], direct, invalid: [...invalid.values()] };
}

/** a spec's prompt, references and what points nowhere, for a model: expand, give the references their uses, number what is sent */
export function composeRequest(template: string, o: Omit<ExpandOpts, 'roles'>, slots: RefSlot[], chosen: Record<string, RefRole>) {
  const first = expandPrompt(template, o);
  const refs = assignRoles(first.refs, slots, chosen);
  const x = refs.some((r) => r.role !== 'reference') ? expandPrompt(template, { ...o, roles: new Map(refs.map((r) => [r.src, r.role])) }) : first;
  return { ...x, refs };
}

// ---- judging results: approve / reject (a verdict only), and — separately — adding them to the footage -------------
// A verdict is a mark on the card (`verdict`, not a tag): "I like this" / "I don't". It changes nothing else. Making a
// picture or clip footage (so it can be on the timeline) is its own step: `takes` below, server/mediaFolders.ts.

export type Verdict = 'approved' | 'rejected';
export const verdictOf = (b: Pick<BoardItem, 'verdict'>): Verdict | undefined => (b.verdict === 'approved' || b.verdict === 'rejected' ? b.verdict : undefined);
export const isRejected = (b: Pick<BoardItem, 'verdict'>) => verdictOf(b) === 'rejected';
export const isApproved = (b: Pick<BoardItem, 'verdict'>) => verdictOf(b) === 'approved';
/** what the side panel filters cards by: their verdict; `open` = generated and not judged yet */
export type VerdictFilter = Verdict | 'open';
/** undefined: no verdict, and not a generated card, which waits for one */
export const verdictState = (b: BoardItem): VerdictFilter | undefined => verdictOf(b) ?? (generatedFiles(b).length ? 'open' : undefined);
/** what a verdict can go on: any card, frame or group but the ones still to become something (a request, a generation on its way) */
export const canJudge = (b: BoardItem): boolean => b.kind !== 'ref' && !b.gen && !b.proposal;
/** what is inside the frames and groups of a board that were rejected as a whole */
export const inRejected = (cards: BoardItem[]): Set<string> => {
  const boxes = cards.filter((c) => isBox(c) && isRejected(c));
  return new Set(boxes.flatMap((c) => withMembers(c.members ?? [], cards)));
};

/** a card the person rejected that a request uses */
export interface RejectedRef { board: string; card: string; /** `@name`, or its label in quotes */ label: string; why: string; /** the files of it that are sent */ srcs: string[] }
/** the rejected cards a request uses, as the boards are now: cards its words bring in, cards that made a file it sends,
 *  and voices. A card whose files are all "not sent" and that has no words is not used. */
export function rejectedIn(project: Pick<Project, 'plan'>, spec: Pick<GenSpec, 'refs' | 'from' | 'voices'>): RejectedRef[] {
  const sent = new Map(spec.refs.filter((r) => r.role !== 'off').map((r) => [refKey(r.src), r.src]));
  const from = spec.from?.used ?? spec.from?.named;
  const used = new Set((Array.isArray(from) ? from : []).map((u) => `${u.board}/${u.card}`));
  const speakers = Object.keys(spec.voices ?? {});
  const voices = speakers.length ? speakerCards(project, spec.from?.board ?? '') : {};
  const out: RejectedRef[] = [];
  for (const { id: board } of boardsOf(project)) for (const c of boardCards(project, board)) {
    if (!isRejected(c)) continue;
    const named = used.has(`${board}/${c.id}`);
    const files = named ? cardFiles(c) : generatedFiles(c);
    const srcs = [...new Set(files.flatMap((f) => sent.get(refKey(f)) ?? []))];
    const handle = handleOf(c.title);
    const label = handle ? `@${handle}` : `“${cardLabel(c).slice(0, 40)}”`;
    if (srcs.length || (named && (!files.length || wordsOf(c)))) out.push({ board, card: c.id, label, srcs, why: named ? `${label} was rejected` : `${label} was rejected, and a file it made is sent` });
    else if (speakers.some((s) => voices[s]?.card === c)) out.push({ board, card: c.id, label, srcs, why: `the voice ${label} was rejected` });
  }
  return out;
}

/** Once per project: verdicts used to be the tags #approved / #rejected on the card; they become its `verdict`. */
export function verdictsFromTags<P extends Pick<Project, 'plan'>>(p: P): P {
  if (p.plan?.verdicts) return p;
  const drop = (text: string | undefined) => text?.replace(/(^|[ \t])#(?:approved|rejected)(?![\p{L}\p{N}_/-])/giu, '$1').trim() || undefined;
  const fix = (c: BoardItem): BoardItem => {
    if (!c || !Array.isArray(c.tags) || !generatedFiles(c).length) return c;
    const t = cardTags(c);
    const verdict = t.includes('rejected') ? 'rejected' : t.includes('approved') ? 'approved' : undefined;
    if (!verdict) return c;
    return { ...c, verdict, tags: c.tags.filter((x) => !/^(approved|rejected)$/i.test(x)), text: drop(c.text), title: drop(c.title) };
  };
  const plan = { ...(p.plan ?? { boards: [] }), verdicts: 1 };
  plan.boards = (plan.boards ?? []).map((b) => (Array.isArray(b?.board) ? { ...b, board: b.board.map(fix) } : b));
  if (Array.isArray(plan.main?.board)) plan.main = { ...plan.main, board: plan.main.board.map(fix) };
  return { ...p, plan };
}

/** a name given to a result, as a file name without its extension: no spaces or marks (it is written in markdown); '' = none */
export const mediaName = (v: unknown): string =>
  (typeof v === 'string' ? v : '').normalize('NFC').trim().replace(/\.(png|jpe?g|webp|gif|avif|mp4|m4v|mov|webm|mkv|wav|mp3|m4a|flac|ogg)$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');

/** the cards a request was made from (its prompt is on them): the ones its words name, else those that were selected for it */
export function madeFrom(spec: Pick<GenSpec, 'from'>): { board: string; cards: string[] } | undefined {
  const { from } = spec;
  const named = Array.isArray(from?.named) ? from.named : [];
  if (named.length) return { board: named[0].board, cards: [...new Set(named.filter((u) => u.board === named[0].board).map((u) => u.card))] };
  return from?.cards?.length ? { board: from.board, cards: from.cards } : undefined;
}

/** the pictures / clips / recordings of a generated card, or of one cut out of a generated picture: the ones that can be judged and added to the footage (none: not generated) */
export const generatedFiles = (b: BoardItem): string[] =>
  ((b.source?.job || b.derived?.job) && !b.gen ? cardFiles(b).filter((s) => !/^(https?:|data:|blob:)/.test(s)) : []);

/** the footage a card's file became, if it was added and that footage is still there */
export const takeOf = (b: Pick<BoardItem, 'takes'>, src: string, media: { id: string }[]): string | undefined =>
  (Array.isArray(b.takes) ? b.takes.find((t) => t?.src === src && media.some((m) => m.id === t.media))?.media : undefined);

/** a generated card nobody has judged yet: it has files, is neither approved nor rejected, and is not (all) footage yet. A grid whose shots
 *  were judged does not wait, nor does a card cut from a picture: that picture does */
export const awaitsVerdict = (b: BoardItem, media: { id: string }[]): boolean =>
  !verdictOf(b) && !b.derived && !shotsOn(b).some((s) => s.verdict) && generatedFiles(b).some((src) => !takeOf(b, src, media));

/** generated cards the person has not approved: what an agent must ask before it uses them as references */
export const unapproved = (b: BoardItem): boolean => generatedFiles(b).length > 0 && !isApproved(b);

// ---- how long a video or picture should take, from the ones made before -------------------------------------------
// A gateway's own progress is often useless (APIMart: 10 % for a minute or two, then 100 %), so the editor also keeps
// its own clock: what the same model took before, scaled by the work — picture size × length (× pictures per card).

export interface Expect {
  /** typical time from submit to result */
  ms: number;
  /** how many earlier videos / pictures it is based on */
  n: number;
}

/** what a video costs in time, in comparable units: pixels of a frame × seconds (what the model's defaults say when the request leaves it out) */
export function videoWork(params: Record<string, unknown>, defs: Record<string, unknown> = {}): number {
  const sh = shapeOf({ ...defs, ...params });
  const short = parseInt(String(params.resolution ?? defs.resolution ?? ''), 10);
  const px = sh.width && sh.height ? sh.width * sh.height : short > 0 ? short * short * (16 / 9) : 1280 * 720;
  return px * (sh.duration ?? 5);
}

/** the same for a picture request: pixels × pictures per card (a model that does not say its size: 1024²) */
export function imageWork(params: Record<string, unknown>, defs: Record<string, unknown> = {}): number {
  const all = { ...defs, ...params };
  const sh = shapeOf(all);
  const px = sh.width && sh.height ? sh.width * sh.height : 1024 * 1024;
  const n = Number(all.n);
  return px * (Number.isFinite(n) && n >= 1 ? n : 1);
}

const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

/** The time a video or picture request is expected to take: the earlier ones of the same gateway and model (done, with a known
 *  end), weighted by work. Same work (±2 %) → their median; otherwise the nearest ones, scaled by the ratio of the work
 *  to the power 0.8 (a part of the time — queue, upload, download — doesn't grow with the size). Undefined: none yet. */
export function expectedTime(past: { spec: GenSpec; at: number; endedAt?: number; status: JobStatus }[], spec: GenSpec, defs: Record<string, unknown> = {}): Expect | undefined {
  if (spec.what !== 'video' && spec.what !== 'image') return undefined;
  // an upscale's work is the size of its picture, which the request doesn't say; it reports real progress, tile by tile
  if (spec.gateway === 'kandinsky') return undefined;
  // mostly the time until the person pressed Paste and Send
  if (spec.gateway === 'chatgpt') return undefined;
  const work = spec.what === 'video' ? videoWork : imageWork;
  const w = work(spec.params ?? {}, defs);
  const same = past
    .filter((j) => j.status === 'done' && j.endedAt && j.endedAt > j.at && j.spec.what === spec.what && j.spec.gateway === spec.gateway && j.spec.model === spec.model)
    .slice(-40)
    .map((j) => ({ ms: j.endedAt! - j.at, w: work(j.spec.params ?? {}, defs) }));
  if (!same.length) return undefined;
  const exact = same.filter((x) => Math.abs(x.w / w - 1) < 0.02);
  if (exact.length) return { ms: Math.round(median(exact.map((x) => x.ms))), n: exact.length };
  const near = [...same].sort((a, b) => Math.abs(Math.log(a.w / w)) - Math.abs(Math.log(b.w / w))).slice(0, 5);
  return { ms: Math.round(median(near.map((x) => x.ms * (w / x.w) ** 0.8))), n: near.length };
}

/** how far along a video or picture is by the clock (0–0.95; it never says "done" before the gateway does) and how long is left (null: it is taking longer than usual) */
export function clockProgress(e: Expect, elapsedMs: number): { fraction: number; leftMs: number | null } {
  return { fraction: Math.min(0.95, Math.max(0, elapsedMs / e.ms)), leftMs: elapsedMs < e.ms ? e.ms - elapsedMs : null };
}
