// OpenAI: text (Chat Completions) and images (Images API: generations, and edits when references go along).
// No video: OpenAI shut its video API down on 2026-09-24. Models are the account's own list (cached an hour);
// prices are token based, so the cost is worked out from the usage the answer reports.
import fs from 'node:fs';
import path from 'node:path';
import OpenAI, { toFile } from 'openai';
import { ratioOf, type Cost, type GenSpec, type GenWhat, type ModelInfo, type ParamSpec } from '../../src/core/gen';
import { getOpenAI, openaiModels } from '../ai';
import { checkParams, dataUrl, kb, MIME, placeRefs, refFile, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult, type TextRequest } from './types';
import { env } from '../env';
import { setting } from '../settings';

/** the models billed at the picture prices (USD per million tokens: Settings → AI → Generation → OpenAI picture prices); others show usage only */
const IMAGE_MODELS = /^gpt-image-2(\.[56])?(-|$)/;
const imageRates = () => ({ text: setting('gen.price.text'), image: setting('gen.price.image'), out: setting('gen.price.out') });

const NOT_TEXT = /(image|audio|realtime|tts|transcribe|whisper|search|instruct|embedding|moderation|dall|sora|computer-use|translate|voice)/i;
const EXTRA: ParamSpec = { key: '_extra', label: 'extra fields', type: 'json', hint: 'a JSON object merged into the request body' };
const FALLBACK_IMAGE = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'];

export function imageModel(id: string): ModelInfo {
  const modern = /gpt-image-2\.[56]/.test(id), v26 = /gpt-image-2\.6/.test(id);
  const params: ParamSpec[] = [
    { key: 'size', label: 'size', type: 'size', options: modern ? ['auto', '1536x864', '864x1536', '1024x1024', '1536x1024', '1024x1536', '2048x1152', '2048x2048', '3840x2160', '2160x3840'] : ['auto', '1536x1024', '1024x1024', '1024x1536'], custom: modern, init: modern ? '1536x864' : '1536x1024', main: true, hint: modern ? 'or type WIDTHxHEIGHT: multiples of 16, up to 3840, 1:3 to 3:1' : undefined },
    { key: 'quality', label: 'quality', type: 'enum', options: modern ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] : ['auto', 'low', 'medium', 'high'], init: 'medium', main: true, hint: 'higher costs more and takes longer' },
    { key: 'n', label: 'pictures per card', type: 'int', min: 1, max: 10, def: 1, main: true },
    ...(v26 ? [{ key: 'complexity', label: 'complexity', type: 'enum', options: ['low', 'medium', 'high'], def: 'high', hint: 'how much the model plans before it draws' } as ParamSpec] : []),
    { key: 'background', label: 'background', type: 'enum', options: ['auto', 'opaque', 'transparent'], def: 'auto', hint: 'transparent needs png or webp' },
    { key: 'output_format', label: 'file format', type: 'enum', options: v26 ? ['png', 'jpeg', 'webp', 'gif'] : ['png', 'jpeg', 'webp'], def: 'png' },
    { key: 'output_compression', label: 'compression %', type: 'int', min: 0, max: 100, def: 100, hint: 'jpeg and webp only' },
    { key: 'moderation', label: 'moderation', type: 'enum', options: ['auto', 'low'], def: 'auto' },
    ...(v26 ? [
      { key: 'frame_count', label: 'GIF frames', type: 'int', min: 2, max: 16, def: 9, hint: 'file format gif only' } as ParamSpec,
      { key: 'frame_duration_ms', label: 'GIF frame ms', type: 'int', min: 20, max: 2000, def: 200, hint: 'file format gif only' } as ParamSpec,
    ] : []),
    EXTRA,
  ];
  return { id, label: id, what: 'image', params, slots: [{ role: 'reference', media: 'image', field: 'image', list: true, max: 16 }, { role: 'mask', media: 'image', field: 'mask', max: 1 }] };
}

export function textModel(id: string): ModelInfo {
  return {
    id, label: id, what: 'text',
    params: [
      { key: 'reasoning_effort', label: 'reasoning effort', type: 'enum', options: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], main: true, hint: 'left out = the model’s default; not every model takes every level' },
      { key: 'verbosity', label: 'verbosity', type: 'enum', options: ['low', 'medium', 'high'], main: true },
      { key: 'max_completion_tokens', label: 'max tokens', type: 'int', min: 16, hint: 'includes reasoning tokens' },
      EXTRA,
    ],
    slots: [{ role: 'reference', media: 'image', field: 'messages', list: true, max: 8 }],
  };
}

const imageOrder = (a: string, b: string) => {
  const v = (id: string) => Number(/gpt-image-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);
  return v(b) - v(a) || Number(/\d{4}-\d\d/.test(a)) - Number(/\d{4}-\d\d/.test(b)) || a.localeCompare(b);
};

export function openaiGateway(project: string): Gateway {
  let ids: { at: number; list: string[] } | null = null;

  async function models(what: GenWhat, refresh: boolean): Promise<ModelList> {
    if (what === 'video') return { models: [], fetchedAt: Date.now(), warning: 'OpenAI shut down its video API (Sora) on 24 September 2026' };
    let warning: string | undefined;
    if (!ids || refresh || Date.now() - ids.at > 3_600_000) {
      try {
        const list: string[] = [];
        for await (const m of getOpenAI().models.list()) list.push(m.id);
        ids = { at: Date.now(), list };
      } catch (e: any) { warning = `couldn't list the models (${e.message})`; }
    }
    const all = ids?.list ?? [];
    if (what === 'image') {
      const found = all.filter((m) => /^gpt-image/.test(m)).sort(imageOrder);
      return { models: (found.length ? found : FALLBACK_IMAGE).map(imageModel), fetchedAt: ids?.at ?? Date.now(), warning };
    }
    const mine = openaiModels();
    const rest = all.filter((m) => /^(gpt-|o\d)/.test(m) && !NOT_TEXT.test(m) && !mine.includes(m)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return { models: [...mine, ...rest].map(textModel), fetchedAt: ids?.at ?? Date.now(), warning };
  }

  function build(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined): Built {
    const params = typedParams(model, spec.params);
    const extra = (params._extra ?? {}) as Record<string, unknown>;
    delete params._extra;
    const errors = checkParams(model, spec.params);
    if (text) {
      const placed = placeRefs(project, spec.refs, model.slots, () => 'inline in the message (data URL)');
      const sent = placed.refs.filter((r) => r.field);
      const body = {
        model: spec.model,
        messages: [{ role: 'system', content: text.system }, { role: 'user', content: sent.length ? [{ type: 'text', text: text.user }, ...sent.map((r) => ({ type: 'image_url', image_url: { url: `‹data:${r.src}›` } }))] : text.user }],
        ...(text.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'cards', schema: text.schema, strict: true } } } : {}),
        ...params, ...extra,
      };
      return { endpoint: '/v1/chat/completions', body, system: text.system, message: text.user, refs: placed.refs, warnings: placed.warnings, errors: [...errors, ...placed.errors] };
    }
    const placed = placeRefs(project, spec.refs, model.slots, (_, bytes) => `attached to the request, ${kb(bytes)}`);
    const images = placed.refs.filter((r) => r.field === 'image').map((r) => `‹file:${r.src}›`);
    const mask = placed.refs.find((r) => r.field === 'mask');
    const body: Record<string, unknown> = { model: spec.model, prompt: spec.prompt, ...params, ...extra, ...(images.length ? { image: images } : {}), ...(mask ? { mask: `‹file:${mask.src}›` } : {}) };
    const warnings = [...placed.warnings];
    if (!spec.prompt) errors.push('nothing to generate: the prompt is empty');
    if (mask && !images.length) errors.push('a mask needs a reference picture to apply to');
    const size = String(body.size ?? 'auto');
    const d = /^(\d+)x(\d+)$/.exec(size);
    if (d && /gpt-image-2\.[56]/.test(spec.model)) {
      const w = Number(d[1]), h = Number(d[2]), r = ratioOf(size)!;
      if (w % 16 || h % 16) errors.push('size: width and height must be multiples of 16');
      if (r < 1 / 3 || r > 3) errors.push('size: the shape must be between 1:3 and 3:1');
      if (Math.max(w, h) > 3840 || w * h < 655_360 || w * h > 8_294_400) errors.push('size: up to 3840 on a side, between 655,360 and 8,294,400 pixels');
    }
    if (body.background === 'transparent' && body.output_format === 'jpeg') errors.push('a transparent background needs png or webp');
    if (body.output_compression !== undefined && !['jpeg', 'webp'].includes(String(body.output_format))) warnings.push('compression only applies to jpeg and webp');
    if (body.output_format !== 'gif' && (body.frame_count !== undefined || body.frame_duration_ms !== undefined)) errors.push('GIF frame settings need the gif file format');
    return { endpoint: images.length ? '/v1/images/edits' : '/v1/images/generations', body, message: spec.prompt, refs: placed.refs, warnings, errors: [...errors, ...placed.errors] };
  }

  const upload = async (placeholder: string) => {
    const src = /^‹file:(.+)›$/.exec(placeholder)![1];
    const file = refFile(project, src)!;
    return toFile(fs.createReadStream(file), path.basename(file), { type: MIME[path.extname(file).toLowerCase()] });
  };

  async function run(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, model, text);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const openai = getOpenAI();
    // never retried by the SDK: a request that timed out may already be paid for
    const opts = { signal: ctx.signal, maxRetries: 0 };
    if (text) {
      const body: any = JSON.parse(JSON.stringify(built.body), (_, v) => { const m = typeof v === 'string' && /^‹data:(.+)›$/.exec(v); return m ? dataUrl(refFile(project, m[1])!) : v; });
      ctx.progress('waiting for the model');
      const stream = await openai.chat.completions.create({ ...body, stream: true, stream_options: { include_usage: true } }, opts) as unknown as AsyncIterable<OpenAI.Chat.ChatCompletionChunk>;
      let out = '', refusal = '', finish = '', usage: any;
      for await (const ch of stream) {
        if (ch.usage) usage = ch.usage;
        const d = ch.choices[0]?.delta;
        if (d?.content) { out += d.content; ctx.progress(`writing… ${out.length} characters`); }
        if (d?.refusal) refusal += d.refusal;
        if (ch.choices[0]?.finish_reason) finish = ch.choices[0].finish_reason;
      }
      if (refusal) throw new Error(`OpenAI refused: ${refusal}`);
      if (!out) throw new Error(`OpenAI returned no text (${finish || 'no reason given'})`);
      return { outputs: [], text: out, usage };
    }
    ctx.progress('generating');
    const body: any = { ...built.body };
    let res: any;
    if (body.image) {
      body.image = await Promise.all((body.image as string[]).map(upload));
      if (body.mask) body.mask = await upload(body.mask);
      res = await openai.images.edit(body, opts);
    } else res = await openai.images.generate(body, opts);
    const format = String(body.output_format ?? 'png').replace('jpeg', 'jpg');
    const outputs = (res.data ?? []).flatMap((d: any) => (d.b64_json ? [{ kind: 'image' as const, path: ctx.save(Buffer.from(d.b64_json, 'base64'), format) }] : []));
    if (!outputs.length) throw new Error('OpenAI returned no picture');
    return { outputs, usage: res.usage, cost: costOf(spec.model, res.usage) };
  }

  return {
    info: () => ({ id: 'openai', label: 'OpenAI', available: !!env('OPENAI_API_KEY'), why: env('OPENAI_API_KEY') ? undefined : 'set OPENAI_API_KEY in phantasma/.env or the project’s .env', whats: ['text', 'image'], paid: true }),
    models, build, run,
    quote: async (spec) => ({ estimated: true, note: spec.what === 'image' && IMAGE_MODELS.test(spec.model) ? `billed by tokens ($${imageRates().out} per 1M image output)` : 'billed by tokens' }),
  };
}

function costOf(model: string, u: any): Cost | undefined {
  const rate = IMAGE_MODELS.test(model) ? imageRates() : undefined;
  if (!rate || !u) return undefined;
  const text = u.input_tokens_details?.text_tokens ?? u.input_tokens ?? 0, image = u.input_tokens_details?.image_tokens ?? 0;
  return { usd: (text * rate.text + image * rate.image + (u.output_tokens ?? 0) * rate.out) / 1e6, estimated: true };
}
