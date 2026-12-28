// APIMart (https://apimart.ai, docs.apimart.ai): one key for text, image and video models.
//   GET  /v1/models?expand=parameters&category=image|video   the models with a JSON Schema of what each takes (cached a day)
//   POST /v1/uploads/{images|videos|audios}                   reference files → URLs (3 days, cached by content)
//   POST /v1/images/generations | /v1/videos/generations      → task ids;  GET /v1/tasks/{id} until completed
//   POST /v1/chat/completions                                 text (OpenAI shape)
//   GET  /v1/pricing/model (a quote for the parameters), /v1/balance
//   GET  /api/pricing/model?model=  (public, no key)          list prices, for comparing models (cached a day)
// The fake gateway (fake.ts) is this same adapter on a mock of those endpoints, so the whole pipeline runs without a key.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Cost, GatewayId, GenSpec, GenWhat, JobOutput, ModelInfo, ParamSpec, RefSlot } from '../../src/core/gen';
import type { PriceInfo } from '../../src/core/genPrice';
import { checkParams, dataUrl, kb, MIME, placeRefs, refFile, sleep, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult, type TextRequest } from './types';
import { setting, tool } from '../settings';
import { manualErrors, withManual } from './apimartManual';

export interface ApimartOpts {
  id: GatewayId;
  label: string;
  project: string;
  base: string;
  key: () => string | undefined;
  fetch: typeof fetch;
  paid: boolean;
  why: string;
  /** between status polls (ms) */
  pollMs: (what: GenWhat) => number;
  modelTtlMs?: number;
}

const DAY = 86_400_000;

/** Run ffmpeg / ffprobe, collecting what it prints. */
function run(cmd: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => reject(new Error(`${cmd} is needed to convert a reference picture (${e.message})`)));
    p.on('exit', (code) => (code ? reject(new Error(`${cmd} failed: ${err.trim().split('\n').pop()}`)) : resolve(out)));
  });
}

/** The pictures the gateway's upload takes as they are. APIMart answers "400 invalid image content" to the rest
 *  (WebP, which the picture models themselves return, for one). */
const UPLOAD_OK = new Set(['.png', '.jpg', '.jpeg']);

/** A picture the upload does not take, as JPEG (PNG if it has transparency): decoded and written again by ffmpeg.
 *  JPEG at high quality keeps a 2560×1440 picture near 1 MB, well inside the models' total size limits. */
async function convertedPicture(file: string, signal?: AbortSignal): Promise<{ bytes: Buffer; mime: string; ext: string }> {
  const fmt = (await run(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', file], signal)).trim();
  // pixel formats with an alpha channel (a palette may have one too)
  const alpha = /yuva|rgba|bgra|argb|abgr|gbrap|^ya\d|^pal8/.test(fmt);
  const ext = alpha ? 'png' : 'jpg';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ref-'));
  const out = path.join(dir, `ref.${ext}`);
  try {
    await run(tool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-frames:v', '1', ...(alpha ? [] : ['-q:v', '2', '-pix_fmt', 'yuvj420p']), out], signal);
    return { bytes: fs.readFileSync(out), mime: alpha ? 'image/png' : 'image/jpeg', ext };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** models APIMart takes (its playground sends them) but leaves out of /v1/models: id → the listed model whose schema
 *  it shares. Requests go out under the unlisted id itself. */
const UNLISTED: Record<string, string> = { 'muse-video-2-ext': 'muse-video-ext' };
const withUnlisted = (data: any[]): any[] => [
  ...data,
  ...Object.entries(UNLISTED).flatMap(([id, like]) => {
    const twin = !data.some((m) => m.id === id) && data.find((m) => m.id === like);
    return twin ? [{ ...twin, id }] : [];
  }),
];

function transferSize(sent: number, total: number): string {
  const [unit, scale] = total >= 1024 ** 2 ? ['MB', 1024 ** 2] as const
    : total >= 1024 ? ['KB', 1024] as const : ['B', 1] as const;
  const format = (bytes: number) => (bytes / scale).toLocaleString(undefined, { maximumFractionDigits: scale === 1 ? 0 : 1 });
  return `${format(sent)} / ${format(total)} ${unit}`;
}
const EXTRA: ParamSpec = { key: '_extra', label: 'extra fields', type: 'json', hint: 'a JSON object merged into the request body, for anything not listed here' };

class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

// ---- the model catalogue ---------------------------------------------------------------------------------------

const MAIN_PARAMS = ['size', 'aspect_ratio', 'resolution', 'duration', 'seconds', 'quality', 'mode', 'n', 'generate_audio', 'audio'];
const SKIP = new Set(['model', 'prompt', 'messages', 'webhook', 'webhook_url', 'webhook_secret', 'metadata', 'stream']);
const humanize = (k: string) => k.replace(/_/g, ' ').replace(/\burls?\b/i, '').trim();

type Prop = Record<string, any>;
const flatten = (p: Prop): Prop => {
  const alts: Prop[] = p.anyOf ?? p.oneOf ?? [];
  if (!alts.length) return p;
  const real = alts.filter((a) => a.type !== 'null');
  const en = real.flatMap((a) => a.enum ?? []);
  return { ...(real[0] ?? {}), ...p, ...(en.length ? { enum: en } : {}), type: p.type ?? real[0]?.type };
};

/** reference fields of a request → the places a model takes files */
function slotsOf(key: string, p: Prop): RefSlot[] | null {
  const list = p.type === 'array';
  const max = list ? p.maxItems ?? 16 : 1;
  if (key === 'image_with_roles') {
    const roles: string[] = p.items?.properties?.role?.enum ?? ['first_frame', 'last_frame'];
    return roles.flatMap((r): RefSlot[] => {
      const role = /first/i.test(r) ? 'first_frame' : /last|end|tail/i.test(r) ? 'last_frame' : /ref/i.test(r) ? 'reference' : null;
      return role ? [{ role, media: 'image', field: key, as: r, list: true, max: role === 'reference' ? max : 1 }] : [];
    });
  }
  if (!/(_urls?$)|(_image$)|(^mask$)/.test(key) || !(p.type === 'string' || (list && (p.items?.type ?? 'string') === 'string'))) return null;
  if (!/(image|video|audio|frame|mask)/.test(key)) return null;
  const media = /video/.test(key) ? 'video' : /audio/.test(key) ? 'audio' : 'image';
  const role: RefSlot['role'] = /mask/.test(key) ? 'mask' : /(first|start)_/.test(key) ? 'first_frame' : /(last|end|tail)_/.test(key) ? 'last_frame' : media === 'image' ? 'reference' : media;
  return [{ role, media: role === 'mask' ? 'image' : media, field: key, list, max }];
}

function paramOf(key: string, raw: Prop, required: boolean): ParamSpec | null {
  const p = flatten(raw);
  if (p.const !== undefined) return null;
  const en: (string | number)[] | undefined = Array.isArray(p.enum) ? (p.enum as unknown[]).filter((x): x is string | number => typeof x === 'string' || typeof x === 'number') : undefined;
  const type: ParamSpec['type'] = p.type === 'boolean' ? 'bool'
    : en?.length ? (key === 'size' ? 'size' : 'enum')
      : p.type === 'integer' ? 'int' : p.type === 'number' ? 'number'
        : p.type === 'array' || p.type === 'object' ? 'json' : 'string';
  return {
    key, label: key === 'n' ? 'per request' : humanize(key), type, options: en, min: p.minimum, max: p.maximum, def: p.default,
    hint: typeof p.description === 'string' ? p.description.slice(0, 400) : undefined,
    required: required || undefined, init: required ? p.default ?? en?.[0] : undefined,
    main: MAIN_PARAMS.includes(key) || required || undefined,
  };
}

export function modelFrom(item: any, what: GenWhat): ModelInfo {
  const id = String(item.id);
  const tags: string[] = Array.isArray(item.capability_tags) ? item.capability_tags : [];
  // prompts name references `@Image1` (Kling V4's own syntax, and the common one); these two want `<<<image_1>>>`
  const tagStyle = /^kling-(v3-omni|video-o1)/i.test(id) ? ('angle' as const) : undefined;
  const base = { id, label: id, what, owner: item.owned_by || undefined, tags, tagStyle };
  if (what === 'text') {
    const vision = tags.some((t) => /vision|omni/i.test(t));
    return {
      ...base,
      endpoint: '/v1/chat/completions',
      params: [
        { key: 'temperature', label: 'temperature', type: 'number', min: 0, max: 2, step: 0.1, main: true, hint: 'left out = the model’s default' },
        { key: 'max_tokens', label: 'max tokens', type: 'int', min: 1, main: true },
        EXTRA,
      ],
      slots: vision ? [{ role: 'reference', media: 'image', field: 'messages', list: true, max: 8 }] : [],
    };
  }
  const schema = item.parameters?.input_schema;
  const props: Record<string, Prop> = schema?.properties ?? {};
  const required: string[] = schema?.required ?? [];
  const params: ParamSpec[] = [];
  const slots: RefSlot[] = [];
  for (const [key, raw] of Object.entries(props)) {
    if (SKIP.has(key)) continue;
    const p = flatten(raw);
    const s = slotsOf(key, p);
    if (s) { slots.push(...s); continue; }
    const spec = paramOf(key, p, required.includes(key));
    if (spec) params.push(spec);
  }
  // a field of its own for a role comes before the list with roles
  slots.sort((a, b) => Number(!!a.as) - Number(!!b.as));
  const rank = (k: string) => { const i = MAIN_PARAMS.indexOf(k); return i < 0 ? MAIN_PARAMS.length : i; };
  params.sort((a, b) => rank(a.key) - rank(b.key));
  const bare = !schema;
  return withManual({
    ...base,
    endpoint: item.parameters?.endpoint,
    params: [...params, EXTRA],
    slots: bare ? [{ role: 'reference', media: 'image', field: 'image_urls', list: true, max: 8 }] : slots,
    note: bare ? 'the gateway publishes no parameter list for this model: set what it needs under “extra fields”' : undefined,
  }, params);
}

// ---- list prices ------------------------------------------------------------------------------------------------

const keyed = <T,>(r: Record<string, T> | undefined, key: (k: string) => string): Record<string, T> | undefined => (r && Object.keys(r).length ? Object.fromEntries(Object.entries(r).map(([k, v]) => [key(k), v])) : undefined);
const upper = (k: string) => k.toUpperCase();

/** a record of /api/pricing/model (what is payable: the `paid` figures) as a PriceInfo */
export function priceFromApimart(d: any): PriceInfo | null {
  if (!d) return null;
  const type = String(d.billing_type ?? '');
  if (/token/.test(type)) {
    const r = d.pricing?.effective_rates ?? d.token_price;
    return r ? { unit: 'tokens', rates: { input: r.input, output: r.output } } : null;
  }
  const p: PriceInfo = {
    unit: type === 'per_second' ? 'second' : 'item',
    base: d.paid_price ?? d.model_price ?? d.action_paid_prices?.imagine?.default,
    byRes: keyed<number>(d.resolution_paid_prices, upper),
    byTier: keyed<number>(d.billing_tier_paid_prices, (k) => (/^\d+[pk]-audio$/i.test(k) ? k.toUpperCase() : k.toLowerCase())),
    matrix: keyed(d.billing_matrix_paid_prices, upper),
    byResDur: keyed<number>(d.resolution_duration_paid_prices, upper),
    durations: Array.isArray(d.duration_options) && d.duration_options.length ? d.duration_options.map(Number) : undefined,
  };
  return p.base !== undefined || p.byRes || p.byTier || p.matrix || p.byResDur ? p : null;
}

// ---- the adapter ------------------------------------------------------------------------------------------------

export function createApimart(o: ApimartOpts): Gateway {
  const cacheDir = path.join(o.project, '_phantasma', 'gen-cache');
  const readJson = <T,>(f: string, d: T): T => { try { return JSON.parse(fs.readFileSync(path.join(cacheDir, f), 'utf8')) as T; } catch { return d; } };
  const writeJson = (f: string, v: unknown) => {
    fs.mkdirSync(cacheDir, { recursive: true });
    const p = path.join(cacheDir, f);
    fs.writeFileSync(p + '.tmp', JSON.stringify(v));
    fs.renameSync(p + '.tmp', p);
  };
  const quotes = new Map<string, { at: number; cost: Cost }>();

  async function api(method: 'GET' | 'POST', url: string, opt: { body?: unknown; upload?: { stream: ReadableStream<Uint8Array>; boundary: string; length: number }; signal?: AbortSignal; timeoutMs?: number } = {}) {
    const key = o.key();
    if (!key) throw new Error(o.why);
    const headers: Record<string, string> = { authorization: `Bearer ${key}` };
    if (opt.body !== undefined) headers['content-type'] = 'application/json';
    if (opt.upload) {
      headers['content-type'] = `multipart/form-data; boundary=${opt.upload.boundary}`;
      headers['content-length'] = String(opt.upload.length);
    }
    const signals = [opt.signal, opt.timeoutMs ? AbortSignal.timeout(opt.timeoutMs) : undefined].filter((s): s is AbortSignal => !!s);
    const request: RequestInit & { duplex?: 'half' } = { method, headers, signal: signals.length ? AbortSignal.any(signals) : undefined };
    if (opt.upload) {
      request.body = opt.upload.stream;
      request.duplex = 'half';
    } else if (opt.body !== undefined) request.body = JSON.stringify(opt.body);
    const r = await o.fetch(o.base + url, request);
    const text = await r.text();
    let j: any;
    try { j = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok || j?.error || j?.success === false) throw new ApiError(r.status, `${o.label} ${r.status}: ${j?.error?.message ?? j?.message ?? (text.slice(0, 200) || r.statusText)}`);
    if (!j) throw new ApiError(r.status, `${o.label}: the answer is not JSON`);
    return { j, headers: r.headers };
  }

  async function models(what: GenWhat, refresh: boolean): Promise<ModelList> {
    const category = what === 'text' ? 'chat' : what;
    const file = `${o.id}-models-${category}.json`;
    const cached = readJson<{ fetchedAt: number; data: any[] } | null>(file, null);
    const as = (c: { fetchedAt: number; data: any[] }, warning?: string): ModelList => ({
      models: withUnlisted(c.data).map((m) => modelFrom(m, what)).sort((a, b) => (a.owner ?? '').localeCompare(b.owner ?? '') || a.id.localeCompare(b.id, undefined, { numeric: true })),
      fetchedAt: c.fetchedAt, warning,
    });
    if (cached && !refresh && Date.now() - cached.fetchedAt < (o.modelTtlMs ?? DAY)) return as(cached);
    try {
      const { j } = await api('GET', `/v1/models?expand=${what === 'text' ? 'category' : 'parameters'}&category=${category}`, { timeoutMs: 60_000 });
      const data = (Array.isArray(j.data) ? j.data : []).filter((m: any) => m?.id && (!m.category || m.category === category) && !(what === 'text' && m.capability_tags?.every((t: string) => /embed|audio/i.test(t)) && m.capability_tags.length));
      const fresh = { fetchedAt: Date.now(), data };
      writeJson(file, fresh);
      return as(fresh);
    } catch (e: any) {
      if (cached) return as(cached, `couldn't refresh the models (${e.message}) — showing the list from ${new Date(cached.fetchedAt).toLocaleString()}`);
      throw e;
    }
  }

  function build(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined): Built {
    const params = typedParams(model, spec.params);
    const extra = params._extra;
    delete params._extra;
    const errors = [...checkParams(model, spec.params), ...manualErrors(model.id, params)];
    if (extra !== undefined && (typeof extra !== 'object' || extra === null || Array.isArray(extra))) errors.push('extra fields: a JSON object, like {"watermark": false}');
    const more = (typeof extra === 'object' && extra && !Array.isArray(extra) ? extra : {}) as Record<string, unknown>;
    if (text) {
      const placed = placeRefs(o.project, spec.refs, model.slots, () => 'inline in the message (data URL)');
      const sent = placed.refs.filter((r) => r.field);
      const user = sent.length ? [{ type: 'text', text: text.user }, ...sent.map((r) => ({ type: 'image_url', image_url: { url: `‹data:${r.src}›` } }))] : text.user;
      const body = {
        model: spec.model, stream: false,
        messages: [{ role: 'system', content: text.system }, { role: 'user', content: user }],
        ...(text.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'cards', schema: text.schema, strict: true } } } : {}),
        ...params, ...more,
      };
      return { endpoint: '/v1/chat/completions', body, system: text.system, message: text.user, refs: placed.refs, warnings: placed.warnings, errors: [...errors, ...placed.errors] };
    }
    const placed = placeRefs(o.project, spec.refs, model.slots, (r, bytes) => `uploaded to ${o.label}, ${kb(bytes)}`);
    const body: Record<string, unknown> = { model: spec.model, ...(spec.prompt ? { prompt: spec.prompt } : {}), ...params, ...more };
    for (const r of placed.refs) {
      if (!r.field) continue;
      const slot = model.slots.find((s) => s.role === r.role && s.media === r.media)!;
      const value = `‹upload:${r.src}›`;
      if (slot.as) ((body[slot.field] ??= []) as unknown[]).push({ url: value, role: slot.as });
      else if (slot.list) ((body[slot.field] ??= []) as unknown[]).push(value);
      else body[slot.field] = value;
    }
    const warnings = [...placed.warnings];
    if (!spec.prompt && !placed.refs.some((r) => r.field)) errors.push('nothing to generate: the prompt is empty');
    else if (!spec.prompt) warnings.push('the prompt is empty: only the references are sent');
    if (body.image_urls && body.image_with_roles) warnings.push('reference images and role-tagged frames together: several models refuse this — use one kind');
    return { endpoint: model.endpoint ?? (spec.what === 'image' ? '/v1/images/generations' : '/v1/videos/generations'), body, message: spec.prompt, refs: placed.refs, warnings, errors: [...errors, ...placed.errors] };
  }

  /** a reference file → its URL at the gateway (uploaded once while it lasts) */
  async function upload(src: string, file: string, ctx: RunCtx, progress: (sent: number, total: number) => void): Promise<{ url: string; size: number }> {
    let bytes: Buffer = fs.readFileSync(file);
    let mime = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    let name = path.basename(file);
    const kind = mime.startsWith('video/') ? 'videos' : mime.startsWith('audio/') ? 'audios' : 'images';
    // (cached by what the file holds, converted or not)
    const sha = crypto.createHash('sha1').update(bytes).digest('hex');
    const cache = readJson<Record<string, { url: string; until: number }>>(`${o.id}-uploads.json`, {});
    if (cache[sha] && cache[sha].until > Date.now() + 3_600_000) {
      ctx.log(`reference ${src}: already uploaded`);
      return { url: cache[sha].url, size: bytes.length };
    }
    if (kind === 'images' && !UPLOAD_OK.has(path.extname(file).toLowerCase())) {
      const was = bytes.length;
      const c = await convertedPicture(file, ctx.signal);
      bytes = c.bytes; mime = c.mime; name = `${path.basename(file, path.extname(file))}.${c.ext}`;
      ctx.log(`reference ${src}: ${mime === 'image/png' ? 'PNG' : 'JPEG'} instead of ${path.extname(file).slice(1).toUpperCase()} (${kb(was)} → ${kb(bytes.length)}): the gateway takes only PNG and JPEG`);
    }
    const boundary = `mvgen-${crypto.randomUUID()}`;
    const filename = name.replace(/["\r\n]/g, (c) => encodeURIComponent(c));
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    let sent = 0;
    let lastReport = 0;
    const report = () => {
      lastReport = Date.now();
      progress(sent, bytes.length);
    };
    report();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(head); },
      pull(controller) {
        if (sent === bytes.length) {
          controller.enqueue(tail);
          controller.close();
          return;
        }
        const end = Math.min(bytes.length, sent + 64 * 1024);
        controller.enqueue(bytes.subarray(sent, end));
        sent = end;
        if (sent === bytes.length || Date.now() - lastReport >= 200) report();
      },
    });
    const { j } = await api('POST', `/v1/uploads/${kind}?retention_days=3`, {
      upload: { stream, boundary, length: head.length + bytes.length + tail.length },
      signal: ctx.signal,
      timeoutMs: 10 * 60_000,
    });
    if (!j.url) throw new Error(`${o.label}: the upload of ${src} returned no URL`);
    const fresh = readJson<typeof cache>(`${o.id}-uploads.json`, {});
    fresh[sha] = { url: j.url, until: j.expires_at ? j.expires_at * 1000 : Date.now() + 3 * DAY };
    writeJson(`${o.id}-uploads.json`, fresh);
    ctx.log(`uploaded ${src} (${kb(bytes.length)})`);
    return { url: j.url, size: bytes.length };
  }

  const swap = (v: unknown, fn: (placeholder: string) => string | undefined): unknown => {
    if (typeof v === 'string') return fn(v) ?? v;
    if (Array.isArray(v)) return v.map((x) => swap(x, fn));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x, fn)]));
    return v;
  };

  async function runText(spec: GenSpec, model: ModelInfo, text: TextRequest, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, model, text);
    const body = swap(built.body, (s) => { const m = /^‹data:(.+)›$/.exec(s); const f = m && refFile(o.project, m[1]); return f ? dataUrl(f) : undefined; }) as Record<string, unknown>;
    ctx.progress('waiting for the model');
    const send = () => api('POST', built.endpoint, { body, signal: ctx.signal, timeoutMs: 10 * 60_000 });
    let res;
    try { res = await send(); } catch (e: any) {
      // not every model takes a response format; a refused request costs nothing, so ask again without it
      if (!(e instanceof ApiError && e.status === 400 && body.response_format && /response_format|json_schema/i.test(e.message))) throw e;
      ctx.log('the model takes no response format: asking for JSON in words only');
      delete body.response_format;
      res = await send();
    }
    const j = res.j.choices ? res.j : res.j.data;
    const out = j?.choices?.[0]?.message?.content;
    const words = Array.isArray(out) ? out.map((c: any) => c.text ?? '').join('') : out;
    if (!words) throw new Error(`${o.label} returned no text (${j?.choices?.[0]?.finish_reason ?? 'no choices'})`);
    return { outputs: [], text: words, usage: j.usage, cost: await charged(res.headers.get('x-oneapi-request-id'), ctx) };
  }

  /** what a synchronous call was charged (the log appears a moment after it) */
  async function charged(id: string | null, ctx: RunCtx): Promise<Cost | undefined> {
    if (!id) return undefined;
    for (let i = 0; i < 2; i++) {
      try {
        await sleep(o.pollMs('text'), ctx.signal);
        const { j } = await api('GET', `/v1/logs/requests/${encodeURIComponent(id)}`, { timeoutMs: 10_000 });
        const row = j.data?.find((r: any) => r.type === 'consume');
        if (row) return { usd: row.cost_usd, credits: row.cost_credits };
      } catch { /* not there yet */ }
    }
    return undefined;
  }

  async function submit(spec: GenSpec, model: ModelInfo, ctx: RunCtx): Promise<string[]> {
    const built = build(spec, model, undefined);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const sources = new Map<string, string>();
    swap(built.body, (placeholder) => {
      const match = /^‹upload:(.+)›$/.exec(placeholder);
      if (match) sources.set(placeholder, match[1]);
      return undefined;
    });
    const references = [...sources].map(([placeholder, src]) => {
      const file = refFile(o.project, src);
      if (!file) throw new Error(`reference not found in the project: ${src}`);
      return { placeholder, src, file, size: fs.statSync(file).size };
    });
    const urls = new Map<string, string>();
    const count = references.length;
    let totalBytes = references.reduce((sum, r) => sum + r.size, 0);
    let completedBytes = 0;
    for (const ref of references) {
      ctx.signal.throwIfAborted();
      const stage = `uploading references ${urls.size}/${count} · ${path.basename(ref.src)}`;
      const uploaded = await upload(ref.src, ref.file, ctx, (sent, size) => {
        const total = totalBytes - ref.size + size;
        const completed = completedBytes + sent;
        const fraction = total ? completed / total : urls.size / count;
        ctx.progress(stage, fraction, `File ${transferSize(sent, size)} · Total ${transferSize(completed, total)}`);
      });
      totalBytes += uploaded.size - ref.size;
      completedBytes += uploaded.size;
      urls.set(ref.placeholder, uploaded.url);
    }
    if (count) ctx.progress(`uploaded references ${count}/${count}`, 1, `Total ${transferSize(completedBytes, totalBytes)}`);
    const body = swap(built.body, (placeholder) => urls.get(placeholder));
    if (ctx.signal.aborted) throw new Error('cancelled');
    ctx.progress('submitting');
    // never retried, and not aborted half way: once it is sent it may be charged, and its task id must not get lost
    let j;
    try { ({ j } = await api('POST', built.endpoint, { body, timeoutMs: 120_000 })); }
    catch (e: any) { throw e instanceof ApiError ? e : new Error(`${o.label}: no answer to the request (${e.message}). It may still have been accepted — check the gateway’s logs before sending it again.`); }
    const data = Array.isArray(j.data) ? j.data : [j.data ?? j];
    const ids = data.map((d: any) => d?.task_id ?? d?.id).filter(Boolean);
    if (!ids.length) throw new Error(`${o.label} accepted the request but returned no task id: ${JSON.stringify(j).slice(0, 300)}`);
    ctx.remote(ids);
    ctx.log(`task ${ids.join(', ')}`);
    return ids;
  }

  async function wait(id: string, what: GenWhat, ctx: RunCtx, report: (stage: string, p: number) => void): Promise<any> {
    const giveUp = setting('gen.giveUpMin'); // Settings → AI → Generation → Waiting
    const until = Date.now() + giveUp * 60_000;
    let fails = 0;
    for (;;) {
      let d: any;
      try {
        const { j } = await api('GET', `/v1/tasks/${encodeURIComponent(id)}?language=en`, { signal: ctx.signal, timeoutMs: 30_000 });
        d = j.data ?? j;
        fails = 0;
      } catch (e: any) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        if (++fails > (e instanceof ApiError && [400, 401, 403, 404].includes(e.status) ? 4 : 60)) throw new Error(`lost contact with task ${id}: ${e.message}`);
        ctx.progress('can’t reach the gateway, trying again');
        await sleep(o.pollMs(what), ctx.signal);
        continue;
      }
      if (d.status === 'completed') return d;
      if (d.status === 'failed' || d.status === 'cancelled') throw new Error(d.error?.message ?? `the task ${d.status}`);
      report(d.status === 'pending' || d.status === 'submitted' ? 'queued at the gateway' : 'generating', Math.max(0, Math.min(1, (d.progress ?? 0) / 100)));
      if (Date.now() > until) throw new Error(`task ${id} is still not done after ${giveUp === 60 ? 'an hour' : `${giveUp} min`}`);
      await sleep(o.pollMs(what), ctx.signal);
    }
  }

  async function download(url: string, what: GenWhat, ctx: RunCtx): Promise<string> {
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        const r = await o.fetch(url, { signal: ctx.signal });
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
        const type = (r.headers.get('content-type') ?? '').split(';')[0];
        const fromUrl = /\.([a-z0-9]{2,5})(?:\?|#|$)/i.exec(url)?.[1]?.toLowerCase();
        const fromType = Object.entries(MIME).find(([, m]) => m === type)?.[0].slice(1);
        return ctx.save(Buffer.from(await r.arrayBuffer()), (fromType ?? fromUrl ?? (what === 'video' ? 'mp4' : 'png')).replace('jpeg', 'jpg'));
      } catch (e) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        last = e;
        await sleep(1000 * (i + 1), ctx.signal);
      }
    }
    throw new Error(`the result is ready but could not be downloaded (${(last as Error)?.message}): ${url}`);
  }

  async function run(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined, ctx: RunCtx, resume?: string[]): Promise<RunResult> {
    if (text) return runText(spec, model, text, ctx);
    const ids = resume?.length ? resume : await submit(spec, model, ctx);
    const progress = ids.map(() => 0);
    const done = await Promise.all(ids.map((id, i) => wait(id, spec.what, ctx, (stage, p) => { progress[i] = p; ctx.progress(stage, progress.reduce((a, b) => a + b, 0) / ids.length); }).then((d) => { progress[i] = 1; return d; })));
    const urls: { url: string; what: GenWhat }[] = [];
    for (const d of done) {
      const take = (list: any, what: GenWhat) => { for (const item of Array.isArray(list) ? list : []) for (const u of [item?.url ?? item].flat()) if (typeof u === 'string') urls.push({ url: u, what }); };
      take(d.result?.videos, 'video');
      take(d.result?.images, 'image');
      if (typeof d.result?.last_frame_url === 'string') urls.push({ url: d.result.last_frame_url, what: 'image' });
    }
    if (!urls.length) throw new Error(`the task finished with no files: ${JSON.stringify(done[0]?.result ?? done[0]).slice(0, 300)}`);
    ctx.progress('downloading', 1);
    const outputs: JobOutput[] = [];
    for (const u of urls) outputs.push({ kind: u.what, path: await download(u.url, u.what, ctx) });
    const sum = (k: string) => (done.some((d) => typeof d[k] === 'number') ? done.reduce((n, d) => n + (d[k] ?? 0), 0) : undefined);
    return { outputs, cost: { usd: sum('cost'), credits: sum('credits_cost') }, usage: { seconds: sum('actual_time') } };
  }

  async function quote(spec: GenSpec, model: ModelInfo): Promise<Cost | undefined> {
    const q = new URLSearchParams({ model: spec.model });
    // what is left to the API's default is priced as that default
    const p = { ...Object.fromEntries(model.params.filter((x) => x.def !== undefined).map((x) => [x.key, x.def])), ...typedParams(model, spec.params) };
    if (spec.what !== 'text') for (const k of ['resolution', 'size', 'quality', 'duration', 'n']) if (p[k] !== undefined) q.set(k, String(p[k]));
    const url = `/v1/pricing/model?${q}`;
    const hit = quotes.get(url);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.cost;
    let cost: Cost;
    try {
      // `size` is an aspect ratio for many models, which the price list may not take: ask again without it
      const { j } = await api('GET', url, { timeoutMs: 15_000 }).catch((e) => {
        if (!(e instanceof ApiError && e.status === 400 && q.has('size'))) throw e;
        q.delete('size');
        return api('GET', `/v1/pricing/model?${q}`, { timeoutMs: 15_000 });
      });
      const d = j.data ?? j;
      if (d.unit_prices) cost = { estimated: true, note: `$${d.unit_prices.input ?? '?'} in · $${d.unit_prices.output ?? '?'} out per 1M tokens` };
      else if (d.total_usd !== undefined && !(d.unit === 'per_second' && p.duration === undefined)) cost = { usd: d.total_usd, credits: d.credits?.total, estimated: !!d.estimated };
      else cost = { estimated: true, note: `$${d.unit_price_usd} ${String(d.unit ?? '').replace('per_', 'per ')} — set the ${d.unit === 'per_second' ? 'duration' : 'size'} for a total` };
    } catch (e: any) { cost = { note: `no price: ${e.message}` }; }
    quotes.set(url, { at: Date.now(), cost });
    return cost;
  }

  // list prices: one public request a model, a few at a time, kept a day. Asked for by the editor until none is pending.
  type Priced = Record<string, { at: number; price: PriceInfo | null }>;
  const priceFile = `${o.id}-prices.json`;
  let priced: Priced | undefined;
  const queue: string[] = [];
  const fetching = new Set<string>();
  const missed = new Map<string, number>();
  let workers = 0;

  async function fetchPrice(id: string) {
    try {
      // this endpoint takes no key
      const r = await o.fetch(`${o.base}/api/pricing/model?model=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) });
      const j: any = await r.json();
      if (j?.success && j.data) priced![id] = { at: Date.now(), price: priceFromApimart(j.data) };
      else if (r.status < 500 && r.status !== 429) priced![id] = { at: Date.now(), price: null }; // it has no price list
      else missed.set(id, Date.now());
    } catch { missed.set(id, Date.now()); }
  }

  function pump() {
    while (workers < 4 && queue.length) {
      const id = queue.shift()!;
      workers++;
      void fetchPrice(id).finally(() => {
        workers--;
        fetching.delete(id);
        if (!queue.length && !workers) writeJson(priceFile, priced);
        pump();
      });
    }
  }

  async function prices(ids: string[]) {
    priced ??= readJson<Priced>(priceFile, {});
    const out: Record<string, PriceInfo | null> = {};
    const now = Date.now();
    for (const id of ids) {
      const c = priced[id];
      if (c) out[id] = c.price;
      if ((!c || now - c.at > DAY) && !fetching.has(id) && now - (missed.get(id) ?? 0) > 60_000) { fetching.add(id); queue.push(id); }
    }
    pump();
    return { prices: out, pending: ids.filter((id) => fetching.has(id) && !(id in out)).length };
  }

  async function balance(): Promise<string | undefined> {
    const show = (j: any) => `$${Number(j.remain_balance).toFixed(2)}${j.remain_credits !== undefined ? ` · ${+Number(j.remain_credits).toFixed(1)} credits` : ''}`;
    const { j } = await api('GET', '/v1/balance', { timeoutMs: 15_000 });
    if (!j.unlimited_quota) return `key: ${show(j)}`;
    const u = (await api('GET', '/v1/user/balance', { timeoutMs: 15_000 })).j;
    return `account: ${show(u)}`;
  }

  return {
    info: () => ({ id: o.id, label: o.label, available: !!o.key(), why: o.key() ? undefined : o.why, whats: ['text', 'image', 'video'], paid: o.paid, priced: true }),
    models, build, run, quote, balance, prices,
  };
}
