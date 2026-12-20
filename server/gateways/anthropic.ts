// Anthropic: text only (Messages API, streamed). Models and what each takes (effort, thinking, pictures, JSON output)
// come from the account's own model list (cached an hour).
import Anthropic from '@anthropic-ai/sdk';
import type { GenSpec, GenWhat, ModelInfo, ParamSpec } from '../../src/core/gen';
import { defaultModel, getAnthropic, llmStatus } from '../ai';
import { checkParams, kb, MIME, placeRefs, refFile, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult, type TextRequest } from './types';
import fs from 'node:fs';
import path from 'node:path';

const EXTRA: ParamSpec = { key: '_extra', label: 'extra fields', type: 'json', hint: 'a JSON object merged into the request body' };

export function claudeModel(id: string, info?: Anthropic.ModelInfo): ModelInfo {
  const c = info?.capabilities;
  const efforts = (['low', 'medium', 'high', 'xhigh', 'max'] as const).filter((e) => !c || (c.effort[e] as { supported?: boolean } | null)?.supported);
  const max = info?.max_tokens ?? undefined;
  return {
    id, label: info?.display_name ? `${info.display_name} (${id})` : id, what: 'text',
    params: [
      ...(efforts.length && (!c || c.effort.supported) ? [{ key: 'effort', label: 'effort', type: 'enum', options: efforts, main: true, hint: 'left out = the model’s default' } as ParamSpec] : []),
      ...(!c || c.thinking.types.adaptive?.supported ? [{ key: 'thinking', label: 'adaptive thinking', type: 'bool', main: true } as ParamSpec] : []),
      { key: 'max_tokens', label: 'max tokens', type: 'int', min: 256, max, init: Math.min(16000, max ?? 16000), required: true, main: true },
      EXTRA,
    ],
    slots: !c || c.image_input.supported ? [{ role: 'reference', media: 'image', field: 'messages', list: true, max: 20 }] : [],
    note: c && !c.structured_outputs.supported ? 'this model has no structured output: idea cards are asked for in words' : undefined,
    tags: c && !c.structured_outputs.supported ? ['no-structured'] : [],
  };
}

export function anthropicGateway(project: string): Gateway {
  let cache: { at: number; list: ModelInfo[] } | null = null;

  async function models(what: GenWhat, refresh: boolean): Promise<ModelList> {
    if (what !== 'text') return { models: [], fetchedAt: Date.now(), warning: 'Anthropic’s models write text' };
    if (cache && !refresh && Date.now() - cache.at < 3_600_000) return { models: cache.list, fetchedAt: cache.at };
    try {
      const list: ModelInfo[] = [];
      for await (const m of getAnthropic().models.list({ limit: 100 })) if (m.lifecycle !== 'retired') list.push(claudeModel(m.id, m));
      // the configured one first
      const first = defaultModel('claude');
      list.sort((a, b) => Number(b.id === first) - Number(a.id === first));
      cache = { at: Date.now(), list };
      return { models: list, fetchedAt: cache.at };
    } catch (e: any) {
      return { models: cache?.list ?? [claudeModel(defaultModel('claude'))], fetchedAt: cache?.at ?? Date.now(), warning: `couldn't list the models (${e.message})` };
    }
  }

  function build(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined): Built {
    if (!text) return { endpoint: '/v1/messages', body: {}, message: spec.prompt, refs: [], warnings: [], errors: ['Anthropic only writes text'] };
    const params = typedParams(model, spec.params);
    const { _extra, effort, thinking, max_tokens, ...rest } = params as Record<string, any>;
    const errors = checkParams(model, spec.params);
    const placed = placeRefs(project, spec.refs, model.slots, (_, bytes) => `inline in the message (base64), ${kb(bytes)}`);
    for (const r of placed.refs) if (r.field && (r.bytes ?? 0) > 5 * 1024 * 1024) errors.push(`${r.src.split('/').pop()}: Anthropic takes pictures up to 5 MB`);
    const sent = placed.refs.filter((r) => r.field);
    const structured = !!text.schema && !model.tags?.includes('no-structured');
    const system = text.schema && !structured ? `${text.system}\nReply with JSON only, matching this schema: ${JSON.stringify(text.schema)}` : text.system;
    const output = { ...(effort ? { effort } : {}), ...(structured ? { format: { type: 'json_schema', schema: text.schema } } : {}) };
    const body = {
      model: spec.model, max_tokens: max_tokens ?? 16000, system,
      messages: [{ role: 'user', content: sent.length ? [...sent.map((r) => ({ type: 'image', source: { type: 'base64', media_type: MIME[path.extname(r.src).toLowerCase()], data: `‹base64:${r.src}›` } })), { type: 'text', text: text.user }] : text.user }],
      ...(Object.keys(output).length ? { output_config: output } : {}),
      ...(thinking ? { thinking: { type: 'adaptive' } } : {}),
      ...rest, ...(_extra ?? {}),
    };
    return { endpoint: '/v1/messages', body, system, message: text.user, refs: placed.refs, warnings: placed.warnings, errors: [...errors, ...placed.errors] };
  }

  async function run(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, model, text);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const body: any = JSON.parse(JSON.stringify(built.body), (_, v) => { const m = typeof v === 'string' && /^‹base64:(.+)›$/.exec(v); return m ? fs.readFileSync(refFile(project, m[1])!).toString('base64') : v; });
    ctx.progress('waiting for the model');
    const stream = getAnthropic().messages.stream(body, { signal: ctx.signal, maxRetries: 0 });
    let n = 0;
    stream.on('text', (d) => { n += d.length; ctx.progress(`writing… ${n} characters`); });
    stream.on('thinking', () => ctx.progress('thinking'));
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('Claude declined that request');
    if (msg.stop_reason === 'max_tokens') throw new Error('Claude hit max tokens — raise it, or ask for less');
    const out = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return { outputs: [], text: out, usage: msg.usage as any };
  }

  const on = () => llmStatus().claude;
  return {
    info: () => ({ id: 'anthropic', label: 'Anthropic', available: on().available, why: on().available ? undefined : `${on().why} in .env, then restart phantasma (npm start)`, whats: ['text'], paid: true }),
    models, build, run,
    quote: async () => ({ estimated: true, note: 'billed by tokens' }),
  };
}
