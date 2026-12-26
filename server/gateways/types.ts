// What a generation gateway is to server/generateApi.ts: it lists models, turns a spec into a request (without any
// network side effect, so it can be shown before it is sent) and runs it.
import fs from 'node:fs';
import path from 'node:path';
import { mediaOf, ratioOf, ROLE_LABEL, shapeOf, type Cost, type GatewayInfo, type GenRef, type GenSpec, type GenWhat, type JobOutput, type ModelInfo, type PreviewRef, type RefRole, type RefSlot } from '../../src/core/gen';
import type { PriceInfo } from '../../src/core/genPrice';
import { movedPath } from '../boardFiles';

/** the words for a text model, however the gateway wants them */
export interface TextRequest {
  system: string;
  user: string;
  /** ask for JSON of this shape (idea cards) */
  schema?: Record<string, unknown>;
}

export interface Built {
  endpoint: string;
  /** the request body, with placeholders where files and long data go */
  body: Record<string, unknown>;
  system?: string;
  message: string;
  refs: PreviewRef[];
  warnings: string[];
  errors: string[];
}

export interface RunCtx {
  signal: AbortSignal;
  /** progress 0–1 (undefined = unknown) and what it is on */
  progress: (stage: string, progress?: number, detail?: string) => void;
  log: (msg: string) => void;
  /** store a result in <project>/ideas/, returns its project-relative path */
  save: (data: Buffer, ext: string) => string;
  /** tasks now exist at the gateway: remember them, so they can be picked up again */
  remote: (ids: string[]) => void;
}

export interface RunResult {
  outputs: JobOutput[];
  /** the model's words (text): parsed by the caller */
  text?: string;
  cost?: Cost;
  usage?: Record<string, unknown>;
}

export interface ModelList { models: ModelInfo[]; fetchedAt: number; warning?: string }

export interface Gateway {
  info(): GatewayInfo;
  models(what: GenWhat, refresh: boolean): Promise<ModelList>;
  build(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined): Built;
  /** `resume`: tasks already submitted — only wait for them */
  run(spec: GenSpec, model: ModelInfo, text: TextRequest | undefined, ctx: RunCtx, resume?: string[]): Promise<RunResult>;
  /** what this request will cost, if the gateway can say */
  quote?(spec: GenSpec, model: ModelInfo): Promise<Cost | undefined>;
  /** list prices of these models: those known now (null = none published), and how many are still being fetched */
  prices?(ids: string[]): Promise<{ prices: Record<string, PriceInfo | null>; pending: number }>;
  balance?(): Promise<string | undefined>;
}

export const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
};

/** a reference's file: inside the project, and there */
export function refFile(project: string, src: string): string | null {
  const abs = path.resolve(project, movedPath(project, src));
  return abs.startsWith(project + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : null;
}

export const dataUrl = (file: string) => `data:${MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'};base64,${fs.readFileSync(file).toString('base64')}`;

export const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** the references of a spec against a model's slots: which field each goes in, and what is wrong with them */
export function placeRefs(project: string, refs: GenRef[], slots: RefSlot[], how: (r: GenRef, bytes: number) => string) {
  const out: PreviewRef[] = [];
  const warnings: string[] = [], errors: string[] = [];
  const used = new Map<string, number>();
  const seen = new Map<RefRole, Set<string>>();
  for (const r of refs) {
    const media = mediaOf(r.src);
    const name = r.src.split('/').pop()!;
    if (r.role === 'off') { out.push({ ...r, media, how: ROLE_LABEL.off }); continue; }
    const file = refFile(project, r.src);
    const sources = seen.get(r.role) ?? new Set<string>();
    const source = file ?? r.src;
    if (sources.has(source)) continue;
    sources.add(source);
    seen.set(r.role, sources);
    const slot = slots.find((s) => s.role === r.role && s.media === media);
    if (!file) errors.push(`reference not found in the project: ${r.src}`);
    if (!slot) { errors.push(`this model takes no ${media} as ${ROLE_LABEL[r.role]} (${name})`); out.push({ ...r, media, how: 'not accepted' }); continue; }
    const n = (used.get(`${slot.role}/${media}`) ?? 0) + 1;
    used.set(`${slot.role}/${media}`, n);
    if (n > slot.max) errors.push(`too many ${media}s as ${ROLE_LABEL[r.role]}: this model takes ${slot.max}`);
    const bytes = file ? fs.statSync(file).size : 0;
    out.push({ ...r, media, field: slot.field + (slot.as ? ` (role ${slot.as})` : ''), bytes, how: how(r, bytes) });
  }
  const off = refs.filter((r) => r.role === 'off').length;
  if (off) warnings.push(`${off} reference${off === 1 ? ' is' : 's are'} not sent`);
  return { refs: out, warnings, errors };
}

/** check chosen values against the model's parameters */
export function checkParams(model: ModelInfo, params: Record<string, unknown>) {
  const errors: string[] = [];
  for (const p of model.params) {
    const v = params[p.key];
    if (v === undefined || v === '') { if (p.required) errors.push(`${p.label} is required`); continue; }
    if (p.type === 'int' || p.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n) || (p.type === 'int' && !Number.isInteger(n))) errors.push(`${p.label}: a ${p.type === 'int' ? 'whole number' : 'number'} is needed`);
      else if ((p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max)) errors.push(`${p.label}: ${p.min ?? '…'} – ${p.max ?? '…'}`);
      else if (p.options?.length && !p.options.map(Number).includes(n)) errors.push(`${p.label}: one of ${p.options.join(', ')}`);
    } else if (p.type === 'enum' && p.options?.length) {
      if (!p.options.map(String).includes(String(v))) errors.push(`${p.label}: “${v}” is not offered by ${model.id}`);
    } else if (p.type === 'size' && p.options?.length) {
      if (!p.options.map(String).includes(String(v)) && !(p.custom && ratioOf(v))) errors.push(`${p.label}: “${v}” is not a size this model takes`);
    } else if (p.type === 'json' && typeof v === 'string') {
      try { JSON.parse(v); } catch { errors.push(`${p.label}: not valid JSON`); }
    }
  }
  return errors;
}

/** parameters as the request wants them: numbers as numbers, JSON fields parsed */
export function typedParams(model: ModelInfo, params: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const p of model.params) {
    const v = params[p.key];
    if (v === undefined || v === null || v === '') continue;
    if (p.type === 'int' || p.type === 'number') out[p.key] = Number(v);
    else if (p.type === 'bool') out[p.key] = v === true || v === 'true';
    else if (p.type === 'enum') out[p.key] = p.options?.find((o) => String(o) === String(v)) ?? v;
    else if (p.type === 'json' && typeof v === 'string') { try { out[p.key] = JSON.parse(v); } catch { out[p.key] = v; } }
    else out[p.key] = v;
  }
  return out;
}

export const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, fail) => {
  if (signal?.aborted) return fail(new Error('cancelled'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); fail(new Error('cancelled')); };
  signal?.addEventListener('abort', stop, { once: true });
});

export { shapeOf };
