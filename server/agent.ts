// A chat turn with tools that run in the editor (the page owns the project: its edits go through the store, with undo
// and autosave). Any screen can use it: the page sends its tools' definitions and a snapshot of what it shows; the
// model's tool calls go to the page on the turn's NDJSON stream as {t:'tool_call', id, name, input}, and the page
// answers each with POST …/tool {id, content, error?} → toolResult(). Claude (adaptive thinking) or OpenAI (Responses
// API), both streamed; the loop ends when the model answers without calling a tool.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { claudeEffort, claudeFallback, getAnthropic, getOpenAI, maxTokens, openaiEffort, type LLMProvider } from './ai';
import { setting } from './settings';
import type { AiLog, AiRun } from './aiLog';

export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown> }
/** a tool's answer: words, and (optionally) pictures for the model to look at — project-relative paths */
export interface ToolOut { content: string; error?: boolean; images?: string[] }
export interface AgentImage { mime: string; b64: string }
export interface AgentMsg { role: 'user' | 'assistant'; text: string }

/** tool calls waiting for the page's answer, by call id */
const waiting = new Map<string, (r: ToolOut) => void>();
/** the page's answer to a tool call; false when nothing waits for it (stopped, timed out) */
export function toolResult(id: string, r: ToolOut): boolean {
  const f = waiting.get(id);
  if (!f) return false;
  f({ content: String(r.content ?? ''), error: !!r.error, images: Array.isArray(r.images) ? r.images.filter((x) => typeof x === 'string').slice(0, 16) : undefined });
  return true;
}

// Settings → AI → Agents & MCP: how long the page may take over one tool call, how many tool rounds a turn may have
const toolTimeout = () => setting('agent.toolTimeout') * 1000;
const maxSteps = () => setting('agent.maxSteps');

function callPage(id: string, name: string, input: unknown, emit: (o: unknown) => void, signal: AbortSignal): Promise<ToolOut> {
  return new Promise((ok) => {
    const done = (r: ToolOut) => { clearTimeout(t); signal.removeEventListener('abort', stop); waiting.delete(id); ok(r); };
    const t = setTimeout(() => done({ content: 'the editor did not answer this tool call', error: true }), toolTimeout());
    const stop = () => done({ content: 'stopped by the person', error: true });
    signal.addEventListener('abort', stop, { once: true });
    waiting.set(id, done);
    emit({ t: 'tool_call', id, name, input });
  });
}

/** only well-formed definitions (the page sends them; a bad one should not sink the turn) */
const cleanTools = (tools: unknown): ToolDef[] => (Array.isArray(tools) ? tools : []).filter((t): t is ToolDef =>
  !!t && typeof t.name === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(t.name) && typeof t.description === 'string' && !!t.input_schema && typeof t.input_schema === 'object');

export interface AgentTurn {
  provider: LLMProvider;
  model: string;
  system: string;
  /** the conversation as text, the last one the person's; pictures go with that last message */
  messages: AgentMsg[];
  images?: AgentImage[];
  tools: unknown;
  emit: (o: unknown) => void;
  signal: AbortSignal;
  run: AiRun;
  ai: AiLog;
  /** reads a picture a tool returned (project-relative; undefined when it can't be sent) */
  loadImage?: (rel: string) => AgentImage | undefined;
}

export async function agentTurn(o: AgentTurn) {
  const tools = cleanTools(o.tools);
  let n = 0;
  const exec = async (name: string, input: unknown) => {
    const r = await callPage(`${o.run.id}-${++n}`, name, input, o.emit, o.signal);
    o.ai.event(o.run, `tool ${name}${r.error ? ` ✖ ${r.content.slice(0, 200)}` : ''}${r.images?.length ? ` · ${r.images.length} picture(s)` : ''}`);
    const pics = (r.images ?? []).flatMap((src) => { const im = o.loadImage?.(src); return im ? [{ ...im, src }] : []; });
    return { ...r, pics };
  };
  // text written after some tool calls starts a new paragraph
  let wrote = false, acted = false;
  const text = (d: string) => {
    if (acted && wrote) { o.emit({ t: 'text', d: '\n\n' }); o.run.text += '\n\n'; }
    acted = false;
    wrote = true;
    o.run.text += d;
    o.emit({ t: 'text', d });
  };
  const thinking = (d: string) => { o.run.thinking += d; o.emit({ t: 'thinking', d }); };
  if (o.provider === 'openai') await openaiTurn(o, tools, exec, text, thinking, () => { acted = true; });
  else await claudeTurn(o, tools, exec, text, thinking, () => { acted = true; });
}

type Exec = (name: string, input: unknown) => Promise<ToolOut & { pics: (AgentImage & { src: string })[] }>;

async function claudeTurn(o: AgentTurn, tools: ToolDef[], exec: Exec, text: (d: string) => void, thinking: (d: string) => void, acted: () => void) {
  const last = o.messages.length - 1;
  const api: Anthropic.Beta.BetaMessageParam[] = o.messages.map((m, k) => (m.role === 'user' && k === last && o.images?.length
    ? { role: 'user', content: [...o.images.map((im) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: im.mime as 'image/png', data: im.b64 } })), { type: 'text' as const, text: m.text }] }
    : { role: m.role, content: m.text }));
  const anthropic = getAnthropic();
  const steps = maxSteps();
  for (let step = 0, retries = 0; step < steps; step++) {
    o.signal.throwIfAborted();
    const stream = anthropic.beta.messages.stream({
      model: o.model,
      max_tokens: maxTokens(32000),
      ...claudeFallback(),
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: claudeEffort() },
      system: [{ type: 'text', text: o.system }],
      tools: tools as Anthropic.Beta.BetaTool[],
      messages: api,
    }, { signal: o.signal });
    stream.on('thinking', thinking);
    stream.on('text', text);
    let msg: Anthropic.Beta.BetaMessage;
    try {
      msg = await stream.finalMessage();
    } catch (err) {
      // a tool input that isn't parseable JSON rejects here: ask again
      if (err instanceof Anthropic.APIError || o.signal.aborted || ++retries > 3) throw err;
      o.ai.event(o.run, `tool input was not parseable JSON, re-issuing (${(err as Error).message})`);
      step--;
      continue;
    }
    o.run.servedBy = msg.model;
    o.run.usage = msg.usage as any;
    o.ai.event(o.run, `stop: ${msg.stop_reason} · in ${msg.usage.input_tokens} / out ${msg.usage.output_tokens}`);
    if (msg.stop_reason === 'refusal') throw new Error(`Claude declined (${msg.stop_details?.category ?? 'no category'})`);
    const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (msg.stop_reason === 'max_tokens' && uses.length) throw new Error('the answer hit the length limit in the middle of a tool call — ask for a smaller change');
    api.push({ role: 'assistant', content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
    if (msg.stop_reason === 'pause_turn') continue;
    if (!uses.length) return;
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const u of uses) { // in order: later calls may depend on what earlier ones made
      const r = await exec(u.name, u.input);
      const content: Anthropic.Beta.BetaToolResultBlockParam['content'] = r.pics.length
        ? [{ type: 'text', text: r.content }, ...r.pics.flatMap((p) => [{ type: 'text' as const, text: p.src }, { type: 'image' as const, source: { type: 'base64' as const, media_type: p.mime as 'image/png', data: p.b64 } }])]
        : r.content;
      results.push({ type: 'tool_result', tool_use_id: u.id, content, ...(r.error ? { is_error: true } : {}) });
    }
    acted();
    api.push({ role: 'user', content: results });
  }
  throw new Error(`stopped after ${steps} rounds of tool calls`);
}

async function openaiTurn(o: AgentTurn, tools: ToolDef[], exec: Exec, text: (d: string) => void, thinking: (d: string) => void, acted: () => void) {
  const openai = getOpenAI();
  const fns: OpenAI.Responses.FunctionTool[] = tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false }));
  const last = o.messages.length - 1;
  let input: OpenAI.Responses.ResponseInput = o.messages.map((m, k) => (m.role === 'user' && k === last && o.images?.length
    ? { role: 'user' as const, content: [{ type: 'input_text' as const, text: m.text }, ...o.images.map((im) => ({ type: 'input_image' as const, detail: 'auto' as const, image_url: `data:${im.mime};base64,${im.b64}` }))] }
    : m.role === 'user' ? { role: 'user' as const, content: m.text } : { role: 'assistant' as const, content: m.text }));
  let prev: string | null = null;
  let reasoning = true;
  const steps = maxSteps(), effort = openaiEffort();
  for (let step = 0; step < steps; step++) {
    o.signal.throwIfAborted();
    let resp: OpenAI.Responses.Response;
    try {
      const stream = openai.responses.stream({
        model: o.model, instructions: o.system, input, tools: fns, previous_response_id: prev,
        ...(reasoning ? { reasoning: { summary: 'auto' as const, ...(effort ? { effort } : {}) } } : {}),
      }, { signal: o.signal });
      for await (const ev of stream) {
        if (ev.type === 'response.output_text.delta') text(ev.delta);
        else if (ev.type === 'response.reasoning_summary_text.delta') thinking(ev.delta);
      }
      resp = await stream.finalResponse();
    } catch (err) {
      // not every model takes reasoning summaries
      if (err instanceof OpenAI.BadRequestError && reasoning && /reasoning/i.test(err.message)) { reasoning = false; step--; continue; }
      throw err;
    }
    o.run.servedBy = resp.model;
    o.run.usage = resp.usage as any;
    o.ai.event(o.run, `status: ${resp.status}${resp.usage ? ` · in ${resp.usage.input_tokens} / out ${resp.usage.output_tokens}` : ''}`);
    if (resp.status === 'incomplete') throw new Error(`OpenAI stopped early (${resp.incomplete_details?.reason ?? 'incomplete'}) — ask for a smaller change`);
    prev = resp.id;
    const calls = resp.output.filter((x): x is OpenAI.Responses.ResponseFunctionToolCall => x.type === 'function_call');
    if (!calls.length) return;
    const outs: OpenAI.Responses.ResponseInput = [];
    for (const c of calls) {
      let args: unknown;
      try { args = JSON.parse(c.arguments || '{}'); } catch { outs.push({ type: 'function_call_output', call_id: c.call_id, output: 'ERROR: the arguments were not valid JSON' }); continue; }
      const r = await exec(c.name, args);
      const text = r.error ? `ERROR: ${r.content}` : r.content;
      outs.push({
        type: 'function_call_output', call_id: c.call_id,
        output: r.pics.length ? [{ type: 'input_text', text }, ...r.pics.flatMap((p) => [{ type: 'input_text' as const, text: p.src }, { type: 'input_image' as const, detail: 'auto' as const, image_url: `data:${p.mime};base64,${p.b64}` }])] : text,
      });
    }
    acted();
    input = outs;
  }
  throw new Error(`stopped after ${steps} rounds of tool calls`);
}
