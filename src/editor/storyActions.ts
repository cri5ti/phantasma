// Plan-board AI and footage actions: talk to /api/story, /api/stock and /api/media and fold results into the project.
import { uid } from '../core/project';
import { emptyStoryboard, parseLRC, pickOf, refKey, refMediaId } from '../core/storyboard';
import { allLayers } from '../core/timeline';
import type { BoardItem, MediaItem, StockProvider, StockRef, Storyboard } from '../core/types';
import { allGenerators } from '../gen/registry';
import { store } from './store';

export interface ServiceStatus {
  llm: Record<'claude' | 'openai', { available: boolean; model: string; models?: string[]; why?: string }>;
  stock: Record<StockProvider, { available: boolean; why?: string }>;
}

export const sb = (): Storyboard => store.state.project.storyboard ?? emptyStoryboard();

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) {
    if (j.runId) store.set({ aiRun: j.runId });
    throw Object.assign(new Error(j.error ?? r.statusText), { runId: j.runId });
  }
  return j;
}

/** append a client-side step to an AI run's event log */
const note = (runId: string | undefined, msg: string) =>
  runId ? fetch(`api/ai/runs/${runId}/note`, { method: 'POST', body: JSON.stringify({ msg }) }).catch(() => {}) : undefined;

/** Run a labelled long action; surfaces errors in the busy bar instead of throwing. */
export async function task<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  store.set({ busy: label });
  try {
    const r = await fn();
    store.set({ busy: null });
    return r;
  } catch (e: any) {
    console.error(e);
    store.set({ busy: `⚠ ${label}: ${e?.message ?? e}` });
    return undefined;
  }
}

let statusP: Promise<ServiceStatus> | null = null;
/** cached; pass refresh to re-read keys after editing .env (server restart) */
export const status = (refresh = false): Promise<ServiceStatus> => {
  if (!statusP || refresh) statusP = fetch('api/story/status').then((r) => r.json()).catch((e) => { statusP = null; throw e; });
  return statusP;
};

export const STOCK_ORDER: StockProvider[] = ['pexels', 'pixabay', 'mixkit'];

/** Providers that have a key, preferred one first. */
export async function stockProviders(preferred?: StockProvider): Promise<StockProvider[]> {
  const st = await status();
  const ok = STOCK_ORDER.filter((p) => st.stock[p]?.available);
  if (!ok.length) throw new Error('no stock provider configured - set PIXABAY_API_KEY (or PEXELS_API_KEY) in phantasma/.env and restart phantasma (npm start)');
  return preferred && ok.includes(preferred) ? [preferred, ...ok.filter((p) => p !== preferred)] : ok;
}

/** Search the preferred provider (if it has a key), falling through to the others until something comes back. */
export async function searchAny(preferred: StockProvider | undefined, q: string, kind: 'video' | 'image' = 'video', page = 1, perPage = 15) {
  let lastErr: unknown = null;
  for (const p of await stockProviders(preferred)) {
    try {
      const r = await searchStock(p, q, kind, page, perPage);
      if (r.items.length) return { ...r, provider: p };
    } catch (e) {
      lastErr = e;
      console.warn(`[stock] ${p}:`, e);
      // a rate-limited provider is skipped for the rest of this search; other keyed providers still get a go
    }
  }
  if (lastErr) throw lastErr;
  return { items: [] as StockRef[], total: 0, provider: preferred };
}

/** Song + brief + board → the context object the director prompt is built from. */
function context() {
  const s = store.state;
  const p = s.project;
  const b = sb();
  const audio = s.audio;
  const energy = (a: number, z: number) => {
    if (!audio) return 0.5;
    let sum = 0, n = 0;
    for (let f = Math.floor(a * audio.rate); f < z * audio.rate; f += 4) { sum += audio.scalarAtFrame('rms', f); n++; }
    return n ? sum / n : 0;
  };
  const raw = p.tempo.map((x) => ({ label: x.label, start: x.start, end: x.end, bpm: x.bpm, barSec: (60 / x.bpm) * (x.beatsPerBar || 4), energy: energy(x.start, x.end) }));
  const maxE = Math.max(1e-6, ...raw.map((x) => x.energy));
  return {
    name: p.name,
    duration: p.duration,
    sections: raw.map((x) => ({ ...x, energy: x.energy / maxE })),
    markers: p.markers,
    brief: b.brief,
    timedLyrics: p.lyrics?.lines.some((l) => l.words.length) ? p.lyrics.lines.filter((l) => l.words.length).map((l) => ({ t: l.words[0].t, text: l.words.map((w) => w.w).join(' ') })) : parseLRC(b.brief.lyrics),
    ideas: b.board.filter((i) => (i.kind === 'idea' || i.kind === 'note') && i.text?.trim()).map((i) => ({ text: i.text!, tags: i.tags })),
    generators: allGenerators().map((g) => ({ id: g.id, name: g.name, category: g.category })),
    localMedia: s.media.filter((m) => !/^(pexels|pixabay|mixkit)-/.test(m.id)).map((m) => ({ id: m.id, kind: m.kind, duration: m.duration })),
    range: null,
    keep: [],
    instruction: '',
  };
}

export interface LLMChoice { provider: 'claude' | 'openai'; model?: string }

/** place new cards in a column to the right of what's on the board */
function slot(board: { x: number; y: number }[], i = 0) {
  const x0 = board.length ? Math.max(...board.map((c) => c.x)) + 240 : 20;
  return { x: x0 + Math.floor(i / 8) * 240, y: 20 + (i % 8) * 130 };
}

export function card(kind: BoardItem['kind'], text: string, tags: string[], source?: BoardItem['source'], board = sb().board, i = 0, extra: Partial<BoardItem> = {}): BoardItem {
  return { id: uid('b'), kind, text, tags, source, ...slot(board, i), ...extra };
}

/** Run an AI operation over selected board cards; returns the new cards' text + tags (placement is the board's job). */
export async function aiCards(llm: LLMChoice, cards: BoardItem[], prompt: string, mode: string) {
  const label = mode === 'split' ? 'AI: splitting cards' : mode === 'merge' ? 'AI: merging cards' : 'AI: working on the selection';
  return task(label, async () => {
    const ctx = { ...context(), ideas: [] }; // the selection is the subject; don't repeat the whole board
    const payload = cards.map((b) => ({
      kind: b.kind,
      text: b.kind === 'stock' && b.stock ? `stock clip ${b.stock.provider} ${b.stock.id} (${b.stock.kind}${b.stock.duration ? `, ${b.stock.duration}s` : ''})${b.text ? `: ${b.text}` : ''}${b.stock.tags?.length ? ` — ${b.stock.tags.join(', ')}` : ''}`
        : b.kind === 'media' ? `project footage ${b.media}` : b.text ?? '',
      tags: b.tags,
    }));
    const r = await post<{ data: { ideas: { text: string; tags: string[] }[] }; model: string; runId: string }>('api/story/cards', { ...llm, context: ctx, cards: payload, task: prompt, mode });
    store.set({ aiRun: r.runId });
    note(r.runId, `editor: ${cards.length} card(s) in → ${r.data.ideas.length} card(s) out`);
    return { ...r.data, model: r.model, at: new Date().toISOString() };
  });
}

export async function searchStock(provider: StockProvider, q: string, kind: 'video' | 'image' = 'video', page = 1, perPage = 15) {
  const qs = new URLSearchParams({ provider, q, kind, page: String(page), perPage: String(perPage), orientation: store.state.project.width >= store.state.project.height ? 'landscape' : 'portrait' });
  const r = await fetch(`api/stock/search?${qs}`);
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { rateLimited: !!j.rateLimited });
  return j as { items: StockRef[]; total: number; cached?: boolean };
}

/** Mark candidates whose files are now in the project folder. */
export function linkDownloaded(media: MediaItem[]) {
  const ids = new Set(media.map((m) => m.id));
  const sbNow = store.state.project.storyboard;
  if (!sbNow) return;
  const needs = sbNow.shots.some((s) => s.candidates.some((c) => !c.media && ids.has(refMediaId(c)))) || sbNow.board.some((b) => b.stock && !b.stock.media && ids.has(refMediaId(b.stock)));
  if (!needs) return;
  store.editSB((d) => {
    d.shots.forEach((s) => s.candidates.forEach((c) => { if (!c.media && ids.has(refMediaId(c))) c.media = refMediaId(c); }));
    d.board.forEach((b) => { if (b.stock && !b.stock.media && ids.has(refMediaId(b.stock))) b.stock.media = refMediaId(b.stock); });
  }, 'link-media');
}

export async function reloadMedia() {
  const media: MediaItem[] = (await (await fetch('api/media')).json()).media;
  store.set({ media });
  linkDownloaded(media);
  return media;
}

/** Follow a running media scan (server side) into store.scan until it ends. Safe to call more than once. */
let watching = false;
export async function watchScan() {
  if (watching) return;
  watching = true;
  try {
    let seen = false;
    for (let misses = 0; misses < 6;) {
      let st: any = null;
      try { st = await (await fetch('api/media/scan/status')).json(); } catch { /* server restarting */ }
      if (st?.running) {
        seen = true;
        store.set({ scan: { phase: st.phase, done: st.done, total: st.total, file: st.file } });
      } else if (seen) break; // finished
      else misses++; // not started yet (or already over): give it ~2 s
      await new Promise((r) => setTimeout(r, 350));
    }
  } finally {
    watching = false;
    store.set({ scan: null });
  }
}

/** Pick up footage dropped into a media folder: scan, probe, thumbnails + proxies (progress in store.scan). */
export async function scanFootage() {
  const before = store.state.media.length;
  await task('Scanning media folders (new clips get proxies)…', async () => {
    const req = post('api/media/scan', {});
    watchScan();
    await req;
    await reloadMedia();
  });
  store.set({ scan: null });
  return store.state.media.length - before;
}

/** On returning to the editor: scan only when files appeared that media.json doesn't know. */
let checking = false;
export async function checkNewFootage() {
  if (checking || store.state.busy) return;
  checking = true;
  try {
    const j = await (await fetch('api/media/stale')).json();
    if (j.fresh > 0) await scanFootage();
  } catch { /* server restarting */ } finally { checking = false; }
}

/** stock picks used by enabled timeline layers that still stream from a CDN (projects built from a storyboard) */
export function streamedInTimeline(): StockRef[] {
  const p = store.state.project;
  const local = new Set(store.state.media.map((m) => m.id));
  const used = new Set(allLayers(p).filter((l) => l.enabled && l.media && !local.has(l.media)).map((l) => l.media!));
  return (p.storyboard?.shots ?? []).flatMap((s) => {
    const r = pickOf(s);
    return r && r.provider !== 'local' && used.has(r.media ?? refMediaId(r)) ? [r] : [];
  });
}

/** Download stock clips into stock/ and wait for the media scan. */
export async function downloadPicks(refs: StockRef[]) {
  const have = new Set(store.state.media.map((m) => m.id));
  const list = refs.filter((r) => r.provider !== 'local' && !have.has(r.media ?? refMediaId(r)));
  const uniq = [...new Map(list.map((r) => [refKey(r), r])).values()];
  if (!uniq.length) { await reloadMedia(); return; }
  return task(`Downloading ${uniq.length} clip(s)`, async () => {
    await post('api/stock/download', { refs: uniq });
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = await (await fetch('api/stock/jobs')).json();
      const mine = st.jobs.filter((j: any) => uniq.some((u) => refKey(u) === j.key));
      const done = mine.filter((j: any) => j.state === 'done').length;
      const err = mine.filter((j: any) => j.state === 'error');
      if (st.scanning) watchScan();
      store.set({ busy: st.scanning ? 'Scanning media + building proxies…' : `Downloading ${done}/${uniq.length}${err.length ? ` (${err.length} failed)` : ''}` });
      if (!st.busy) {
        await reloadMedia();
        if (err.length) throw new Error(`${err.length} download(s) failed: ${err[0].error}`);
        return;
      }
    }
  });
}
