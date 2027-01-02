// Plan AI on cards and media-folder actions: talk to /api/llm and /api/media and fold the results into the project.
import { uid } from '../core/project';
import { sheetToText } from '../core/sheet';
import type { BoardItem, MediaItem, StemDoc } from '../core/types';
import { store } from './store';

export interface ServiceStatus {
  llm: Record<'claude' | 'openai', { available: boolean; model: string; models?: string[]; why?: string }>;
}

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
  if (!statusP || refresh) statusP = fetch('api/llm/status').then((r) => r.json()).catch((e) => { statusP = null; throw e; });
  return statusP;
};

/** The song, as the model is told about it: sections with their energy, markers, the lyrics. */
function context() {
  const s = store.state;
  const p = s.project;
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
    lyrics: p.sheet?.blocks.some((b) => b.lines.length) ? sheetToText(p.sheet) : '',
    timedLyrics: p.lyrics?.lines.some((l) => l.words.length) ? p.lyrics.lines.filter((l) => l.words.length).map((l) => ({ t: l.words[0].t, text: l.words.map((w) => w.w).join(' ') })) : null,
  };
}

export interface LLMChoice { provider: 'claude' | 'openai'; model?: string }

/** place new cards in a column to the right of what's on the board */
function slot(board: { x: number; y: number }[], i = 0) {
  const x0 = board.length ? Math.max(...board.map((c) => c.x)) + 240 : 20;
  return { x: x0 + Math.floor(i / 8) * 240, y: 20 + (i % 8) * 130 };
}

export function card(kind: BoardItem['kind'], text: string, tags: string[], source?: BoardItem['source'], board: { x: number; y: number }[] = store.state.project.plan?.main?.board ?? [], i = 0, extra: Partial<BoardItem> = {}): BoardItem {
  return { id: uid('b'), kind, text, tags, source, ...slot(board, i), ...extra };
}

/** Run an AI operation over selected board cards; returns the new cards' text + tags (placement is the board's job). */
export async function aiCards(llm: LLMChoice, cards: BoardItem[], prompt: string, mode: string) {
  const label = mode === 'split' ? 'AI: splitting cards' : mode === 'merge' ? 'AI: merging cards' : 'AI: working on the selection';
  return task(label, async () => {
    const payload = cards.map((b) => ({ kind: b.kind, text: b.kind === 'media' ? `project footage ${b.media}` : b.text ?? '', tags: b.tags }));
    const r = await post<{ data: { ideas: { text: string; tags: string[] }[] }; model: string; runId: string }>('api/llm/cards', { ...llm, context: context(), cards: payload, task: prompt, mode });
    store.set({ aiRun: r.runId });
    note(r.runId, `editor: ${cards.length} card(s) in → ${r.data.ideas.length} card(s) out`);
    return { ...r.data, model: r.model, at: new Date().toISOString() };
  });
}

/** footage the Media stage was opened to show: its filters let it through, whatever they were (MediaPanel.tsx) */
export const mediaReveal = { id: null as string | null };
export function showInMedia(id: string) {
  mediaReveal.id = id;
  store.set({ mediaSel: id, mode: 'media' });
}

export async function reloadMedia() {
  const media: MediaItem[] = (await (await fetch('api/media')).json()).media;
  store.set({ media });
  await syncStems(media).catch((e) => console.error('stem audios', e));
  return media;
}

/** the stem audios as the media list has them: folders added, moved, renamed or deleted (here or in the Finder) since the project was read */
async function syncStems(media: MediaItem[]) {
  const docs = store.state.project.stems ?? {};
  const dirs = new Set(media.flatMap((m) => (m.stems ? [m.stems] : [])));
  const have = Object.values(docs);
  const known = new Set(have.map((d) => d.dir));
  if ([...dirs].every((d) => known.has(d)) && have.every((d) => dirs.has(d.dir) && d.dir.endsWith(`/${d.name}`))) return;
  const r = await fetch('api/stems');
  if (!r.ok) return;
  const now: Record<string, StemDoc> = (await r.json()).stems;
  store.followSounds(have.flatMap((d) => { const n = now[d.id]; return n && n.dir !== d.dir ? [[d.dir, n.dir] as [string, string]] : []; }));
  store.amend((p) => {
    for (const d of Object.values(now)) {
      const x = (p.stems ??= {})[d.id];
      if (!x) p.stems[d.id] = d; else if (x.name !== d.name) x.name = d.name;
    }
    for (const id of Object.keys(p.stems ?? {})) if (!now[id]) delete p.stems![id];
  });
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
