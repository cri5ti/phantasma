// LLM layer (the Plan's AI on selected cards, the chats): Claude (default) or OpenAI, both returning schema-validated JSON.
//   ANTHROPIC_API_KEY (or an `ant auth login` profile)   MV_CLAUDE_MODEL  (default claude-opus-5-5)
//   OPENAI_API_KEY                                       OPENAI_MODELS  (comma separated, first = default; default gpt-5)
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { AiLog } from './aiLog';
import { env } from './env';
import { setting } from './settings';

export type LLMProvider = 'claude' | 'openai';

/** Settings → AI → Models (else OPENAI_MODELS=a,b,c in .env): the first is the default, all are offered in the model picker */
export const openaiModels = (): string[] => {
  const l = setting('ai.openaiModels').map((m) => m.trim()).filter(Boolean);
  return l.length ? [...new Set(l)] : ['gpt-5'];
};
export const defaultModel = (p: LLMProvider) =>
  p === 'openai' ? openaiModels()[0] : setting('ai.claudeModel').trim() || 'claude-opus-5-5';

export function llmStatus() {
  return {
    claude: { available: !!(env('ANTHROPIC_API_KEY') || env('ANTHROPIC_AUTH_TOKEN')), model: defaultModel('claude'), models: [defaultModel('claude')], why: 'set ANTHROPIC_API_KEY (or run `ant auth login`)' },
    openai: { available: !!env('OPENAI_API_KEY'), model: defaultModel('openai'), models: openaiModels(), why: 'set OPENAI_API_KEY' },
  };
}

// the account's Claude models (ids, newest first), by credentials, cached an hour; kept across vite's re-imports
const G = globalThis as { __mvClaudeModels?: Map<string, { at: number; ids: string[] }> };
const listed = (G.__mvClaudeModels ??= new Map());
async function claudeModelIds(): Promise<string[]> {
  const id = JSON.stringify([env('ANTHROPIC_API_KEY'), env('ANTHROPIC_AUTH_TOKEN'), env('ANTHROPIC_BASE_URL')]);
  const c = listed.get(id);
  if (c && Date.now() - c.at < 3_600_000) return c.ids;
  const ids: string[] = [];
  try {
    for await (const m of getAnthropic().models.list({ limit: 100 })) if ((m as { lifecycle?: string }).lifecycle !== 'retired') ids.push(m.id);
  } catch (e) {
    listed.set(id, { at: Date.now() - 3_300_000, ids: [] }); // not asked again for 5 minutes (every status would wait on it)
    throw e;
  }
  listed.set(id, { at: Date.now(), ids });
  return ids;
}

/** llmStatus() with the account's real Claude models (the model pickers, Settings → AI → Models); the default alone when listing fails */
export async function llmStatusWithModels() {
  const st = llmStatus();
  if (st.claude.available) {
    try {
      const ids = await claudeModelIds();
      const def = st.claude.model;
      if (ids.length) st.claude.models = [def, ...ids.filter((m) => m !== def)];
    } catch { /* the default alone */ }
  }
  return st;
}

// ---- what every call is sent (Settings → AI → Models, and the project's house style) ---------------------------

/** Claude's effort (Settings → AI → Models → Thinking effort) */
export const claudeEffort = (): 'low' | 'medium' | 'high' => setting('ai.effort');
/**
 * OpenAI's reasoning effort for the same setting. Medium = left out (the model's own default, as before). `light`
 * calls (the ideas chat) sit one step lower: low → low, medium → low (as before), high → medium.
 */
export function openaiEffort(light = false): 'low' | 'medium' | 'high' | undefined {
  const e = setting('ai.effort');
  if (light) return e === 'high' ? 'medium' : 'low';
  return e === 'medium' ? undefined : e;
}
/**
 * The longest answer (Settings → AI → Models → Longest answer): calls written for long output (card tools, the lyric
 * chat) take the setting; calls with their own smaller limit (`site`: the agent's 32 000, the ideas chat's) keep it,
 * capped by the setting.
 */
export const maxTokens = (site?: number): number => {
  const m = setting('ai.maxTokens');
  return site === undefined ? m : Math.min(site, m);
};
/** server-side fallback: Anthropic reroutes a classifier decline to another model instead of refusing */
export const claudeFallback = () => ({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const });

const HOUSE = 'Project house style (the person’s standing instructions for everything in this project):';
/** a system prompt with the project's house style (Settings → Project → Generation) after it, when there is one (once) */
export function withHouseStyle(system: string): string {
  const style = String(setting('gen.houseStyle') ?? '').trim();
  return style && !system.includes(HOUSE) ? `${system}\n\n${HOUSE}\n${style}` : system;
}

/** Shared SDK clients — every LLM caller (Plan cards, lyrics chat, analysis, board) goes through these. One per set of
 *  credentials: a project's .env can carry its own keys (server/env.ts), so the client is the current project's. */
const clients = new Map<string, Anthropic | OpenAI>();
const given = (o: Record<string, string | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
export const getAnthropic = (): Anthropic => {
  const o = given({ apiKey: env('ANTHROPIC_API_KEY'), authToken: env('ANTHROPIC_AUTH_TOKEN'), baseURL: env('ANTHROPIC_BASE_URL') });
  const id = `anthropic ${JSON.stringify(o)}`;
  let c = clients.get(id) as Anthropic | undefined;
  if (!c) clients.set(id, (c = new Anthropic(o)));
  return c;
};
export const getOpenAI = (): OpenAI => {
  const o = given({ apiKey: env('OPENAI_API_KEY'), baseURL: env('OPENAI_BASE_URL') });
  const id = `openai ${JSON.stringify(o)}`;
  let c = clients.get(id) as OpenAI | undefined;
  if (!c) clients.set(id, (c = new OpenAI(o)));
  return c;
};

const LABEL: Record<LLMProvider, string> = { claude: 'Claude', openai: 'OpenAI' };

/**
 * One rule for every LLM call: use the requested provider if it has credentials, otherwise fall back to the
 * other one (dropping the model override, which belonged to the requested provider). Throws a single,
 * consistent error when neither is configured.
 */
export function resolveLLM(requested?: string, model?: string): { provider: LLMProvider; model: string; fellBack: boolean } {
  const want: LLMProvider = requested === 'openai' ? 'openai' : 'claude';
  const st = llmStatus();
  if (st[want].available) return { provider: want, model: model || defaultModel(want), fellBack: false };
  const other: LLMProvider = want === 'claude' ? 'openai' : 'claude';
  if (st[other].available) return { provider: other, model: defaultModel(other), fellBack: true };
  throw new Error(`No AI provider is configured — set ${st.claude.why.replace(/^set /, '')} or ${st.openai.why.replace(/^set /, '')} in phantasma/.env or the project’s .env`);
}

interface JsonCall {
  /** preferred provider; falls back to whichever is configured (see resolveLLM) */
  provider?: LLMProvider;
  model?: string;
  system: string;
  user: string;
  name: string;
  schema: Record<string, unknown>;
}

export async function jsonCompletion<T>(c: JsonCall, log: AiLog): Promise<{ data: T; model: string; provider: LLMProvider; runId: string }> {
  const { provider, model } = resolveLLM(c.provider, c.model);
  const system = withHouseStyle(c.system);
  const run = log.start(c.name, provider, model, system, c.user);
  // live progress: throttled "N chars, M items" lines + thinking summary sentences as they complete
  let lastTick = 0, thinkCut = 0;
  const items = (s: string) => (s.match(/"description"\s*:|"text"\s*:/g) ?? []).length;
  const tick = (force = false) => {
    const now = Date.now();
    if (!force && now - lastTick < 1500) return;
    lastTick = now;
    if (run.text) log.event(run, `writing… ${run.text.length} chars, ~${items(run.text)} item(s)`);
  };
  const flushThinking = (force = false) => {
    const rest = run.thinking.slice(thinkCut);
    const end = force ? rest.length : Math.max(rest.lastIndexOf('\n'), rest.lastIndexOf('. ') + 1);
    if (end <= 0) return;
    const chunk = rest.slice(0, end).trim();
    thinkCut += end;
    if (chunk) log.event(run, `thinking: ${chunk.replace(/\s+/g, ' ').slice(0, 400)}`);
  };
  try {
    if (provider === 'openai') {
      const openai = getOpenAI();
      log.event(run, 'request sent (streaming)');
      const stream = await openai.chat.completions.create({
        model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'system', content: system }, { role: 'user', content: c.user }],
        response_format: { type: 'json_schema', json_schema: { name: c.name, schema: c.schema, strict: true } },
        ...(openaiEffort() ? { reasoning_effort: openaiEffort() } : {}),
      });
      let refusal = '', finish = '';
      for await (const ch of stream) {
        if (ch.model) run.servedBy = ch.model;
        if (ch.usage) run.usage = ch.usage as any;
        const d = ch.choices[0]?.delta;
        if (d?.content) { if (!run.text) log.event(run, 'first tokens'); run.text += d.content; tick(); }
        if (d?.refusal) refusal += d.refusal;
        if (ch.choices[0]?.finish_reason) finish = ch.choices[0].finish_reason;
      }
      run.stopReason = finish;
      tick(true);
      if (run.usage) log.event(run, `usage: ${JSON.stringify(run.usage)}`);
      if (refusal) throw new Error(`OpenAI refused: ${refusal}`);
      if (!run.text) throw new Error(`OpenAI returned no content (finish_reason ${finish})`);
    } else {
      const anthropic = getAnthropic();
      const effort = claudeEffort();
      log.event(run, `request sent (streaming, adaptive thinking, effort ${effort})`);
      // Streaming: a full-song shot list is long output. Server-side fallback reroutes a classifier decline.
      const stream = anthropic.beta.messages.stream({
        model,
        max_tokens: maxTokens(),
        ...claudeFallback(),
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort, format: { type: 'json_schema', schema: c.schema } },
        system,
        messages: [{ role: 'user', content: c.user }],
      });
      stream.on('thinking', (d) => { if (!run.thinking) log.event(run, 'thinking…'); run.thinking += d; flushThinking(); });
      stream.on('text', (d) => { if (!run.text) { flushThinking(true); log.event(run, 'writing the answer'); } run.text += d; tick(); });
      const msg = await stream.finalMessage();
      flushThinking(true);
      tick(true);
      run.servedBy = msg.model;
      run.stopReason = msg.stop_reason ?? undefined;
      run.usage = msg.usage as any;
      if (msg.model !== model) log.event(run, `served by fallback model ${msg.model}`);
      log.event(run, `stop: ${msg.stop_reason} · in ${msg.usage.input_tokens} / out ${msg.usage.output_tokens} tokens`);
      if (msg.stop_reason === 'refusal') throw new Error(`Claude declined (${msg.stop_details?.category ?? 'no category'}): ${msg.stop_details?.explanation ?? ''}`);
      if (msg.stop_reason === 'max_tokens') throw new Error('Claude hit max_tokens — try a shorter range');
      run.text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('') || run.text;
    }
    let data: T;
    try { data = JSON.parse(run.text) as T; } catch (e) { throw new Error(`response is not valid JSON: ${(e as Error).message}`); }
    log.event(run, `parsed ${items(run.text)} item(s)`);
    log.finish(run);
    return { data, model: run.servedBy ?? model, provider, runId: run.id };
  } catch (e) {
    log.finish(run, e);
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { runId: run.id });
  }
}

// ---- AI on selected cards -----------------------------------------------------------------

/** What the editor sends with a request: the song, so ideas fit its structure. */
export interface SongContext {
  name: string;
  duration: number;
  sections: { label: string; start: number; end: number; bpm: number; barSec: number; energy: number }[];
  markers: { t: number; label: string }[];
  /** the lyrics, as words (from the lyric sheet) */
  lyrics?: string;
  /** timed lyric lines, when the song has them */
  timedLyrics: { t: number; text: string }[] | null;
}

const IDEA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ideas'],
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'tags'],
        properties: {
          text: { type: 'string', description: 'a concrete visual idea, prompt or motif (one or two sentences)' },
          tags: { type: 'array', items: { type: 'string' }, description: 'section names, moods, motifs, colours' },
        },
      },
    },
  },
} as const;

const DIRECTOR = `You are a music video director and storyboard artist. You work along the song's real structure so the
video breathes with the music, and you keep ideas concrete and filmable: subjects, places, actions, light, never
abstract words alone ("freedom", "nostalgia").`;

function songFacts(c: SongContext) {
  const r = (x: number) => +x.toFixed(2);
  const lines = [
    `Song: "${c.name}", ${r(c.duration)} s.`,
    `Sections (start-end s, bpm, bar length s, energy 0..1):`,
    ...c.sections.map((s) => `- ${s.label}: ${r(s.start)}-${r(s.end)}, ${r(s.bpm)} bpm, bar ${r(s.barSec)} s, energy ${r(s.energy)}`),
  ];
  if (c.markers.length) lines.push(`Markers: ${c.markers.map((m) => `${m.label}@${r(m.t)}`).join(', ')}`);
  if (c.timedLyrics?.length) lines.push('', 'Timed lyrics:', ...c.timedLyrics.map((l) => `[${r(l.t)}] ${l.text}`));
  else if (c.lyrics?.trim()) lines.push('', `Lyrics (untimed — align them to sections by song form):\n${c.lyrics.trim()}`);
  return lines.join('\n');
}

/** A card handed to the model for a group operation on a board. */
export interface CardIn { kind: string; text: string; tags: string[] }

/** Split / merge / free-prompt over a selection of board cards → resulting idea cards. */
export async function transformCards(log: AiLog, provider: LLMProvider, model: string | undefined, c: SongContext, cards: CardIn[], task: string, mode: string) {
  const user = [
    songFacts(c),
    '',
    `Selected cards on the board (${cards.length}):`,
    ...cards.map((k, i) => `${i + 1}. [${k.kind}] ${k.text.replace(/\s+/g, ' ').trim()}${k.tags.length ? `  {tags: ${k.tags.join(', ')}}` : ''}`),
    '',
    `Task: ${task}`,
    '',
    `Return the resulting cards. Each card is one self-contained visual idea or note, concrete and filmable where it
describes footage. Keep useful tags (section names, moods, motifs, colours) and add tags where they help grouping.
Footage cards are context only — they stay on the board as they are, so don't output cards that merely describe or
reference them; use them to inform the ideas. Never invent clip ids.`,
  ].join('\n');
  return jsonCompletion<{ ideas: { text: string; tags: string[] }[] }>({ provider, model, system: DIRECTOR, user, name: `cards-${mode}`, schema: IDEA_SCHEMA as any }, log);
}
