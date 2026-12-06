// The editor's side of /api/generate/* (server/generateApi.ts).
import type { GatewayInfo, GenJob, GenRow, GenSpec, GenWhat, ModelInfo, Preview } from '../../../core/gen';
import type { PriceInfo } from '../../../core/genPrice';

async function answer<T>(r: Response): Promise<T> {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j as T;
}
const get = <T,>(path: string) => fetch(`/api/generate/${path}`).then((r) => answer<T>(r));
const post = <T,>(path: string, body: unknown, signal?: AbortSignal) => fetch(`/api/generate/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }).then((r) => answer<T>(r));

export interface Models { models: ModelInfo[]; fetchedAt: number; warning?: string }
const modelCache = new Map<string, Promise<Models>>();
export const fetchGateways = () => get<{ gateways: GatewayInfo[] }>('gateways').then((j) => j.gateways);
/** a gateway's models for one kind of result; the server caches them too, `refresh` asks the gateway again */
export function fetchModels(gateway: string, what: GenWhat, refresh = false): Promise<Models> {
  const k = `${gateway}:${what}`;
  let p = refresh ? undefined : modelCache.get(k);
  if (!p) {
    p = get<Models>(`models?${new URLSearchParams({ gateway, what, ...(refresh ? { refresh: '1' } : {}) })}`);
    modelCache.set(k, p);
    p.then((m) => { if (m.warning) modelCache.delete(k); }, () => modelCache.delete(k));
  }
  return p;
}
export const fetchBalance = (gateway: string) => get<{ text?: string }>(`balance?gateway=${gateway}`).then((j) => j.text);
export interface Prices { prices: Record<string, PriceInfo | null>; pending: number }
export const fetchPrices = (gateway: string, what: GenWhat) => get<Prices>(`prices?${new URLSearchParams({ gateway, what })}`);
export const fetchPreview = (spec: GenSpec, signal?: AbortSignal) => post<Preview>('preview', { spec }, signal);
export const submitSpec = (spec: GenSpec, count: number) => post<{ jobs: GenJob[] }>('submit', { spec, count }).then((j) => j.jobs);
export const fetchJobs = (ids: string[]) => post<{ jobs: GenJob[] }>('jobs', { ids }).then((j) => j.jobs);
export const fetchHistory = () => get<{ jobs: GenRow[] }>('history').then((j) => j.jobs);
export const fetchJob = (id: string) => get<GenJob>(`job?id=${encodeURIComponent(id)}`);
export const cancelJob = (id: string) => post<{ ok: boolean }>('cancel', { id });
export const recheckJob = (id: string) => post<{ job: GenJob }>('recheck', { id }).then((j) => j.job);
export const retryJob = (id: string) => post<{ jobs: GenJob[] }>('retry', { id }).then((j) => j.jobs[0]);
