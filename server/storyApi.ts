// /api/story/* and /api/stock/* — storyboard stage endpoints, mounted by vite.config.ts.
import { flowApi } from './flowApi';
import { trackApi } from './trackApi';
import { jobs } from './jobs';
import { previewCacheApi } from './previewCache';
import { acceptIntoFootage, DEFAULT_MEDIA_FOLDERS, mediaFolders, mediaOnDisk, projectFolders, stockDir } from './mediaFolders';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { generateShots, llmStatus, suggestIdeas, transformCards, type LLMProvider } from './ai';
import { AiLog } from './aiLog';
import { loadEnv } from './env';
import { lyricsApi } from './lyrics';
import { sheetApi } from './sheetApi';
import { historyApi } from './historyApi';
import { ideasChatApi } from './ideasChat';
import { imageApi } from './imageApi';
import { generateApi } from './generateApi';
import { planApi } from './planApi';
import { skillsApi } from './skillsApi';
import { timelineApi } from './timelineApi';
import { Downloader, initSearchCache, providerStatus, RateLimitError, search } from './stock';
import type { StockProvider } from '../src/core/types';

type Send = (res: any, code: number, body: unknown) => void;

export function storyApi(root: string, project: string) {
  loadEnv(root, project);
  // media scan progress (parsed from the scanner's "@progress phase done total file" lines) for the Media panel
  let scanState: { running: boolean; phase: string; done: number; total: number; file: string; at: number } = { running: false, phase: '', done: 0, total: 0, file: '', at: 0 };
  const scan = () =>
    new Promise<void>((resolve, reject) => {
      scanState = { running: true, phase: 'start', done: 0, total: 0, file: '', at: Date.now() };
      const p = spawn(process.execPath, [path.join(root, 'scripts', 'media.mjs'), project], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
      const tr = jobs.track({ kind: 'scan', title: 'Media scan', cancel: () => p.kill() });
      let buf = '';
      p.stdout.on('data', (d: Buffer) => {
        buf += d.toString();
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const m = line.match(/^@progress (\S+) (\d+) (\d+) ?(.*)$/);
          if (m) { scanState = { running: true, phase: m[1], done: Number(m[2]), total: Number(m[3]), file: m[4], at: Date.now() }; tr.update({ done: scanState.done, total: scanState.total, detail: `${m[1]} ${path.basename(m[4])}` }); }
          else process.stdout.write(line + '\n');
        }
      });
      p.on('exit', (code) => {
        scanState = { ...scanState, running: false, at: Date.now() };
        tr.finish(code === 0 || code === null ? undefined : `media scan exited ${code}`);
        code === 0 ? resolve() : reject(new Error(`media scan exited ${code}`));
      });
    });
  const dl = new Downloader(project, scan);

  // footage dropped into a media folder by hand: media files on disk vs. what media.json knows about
  const onDisk = () => mediaOnDisk(project);
  const known = (): Set<string> => {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(project, '_phantasma', 'media.json'), 'utf8')).media.map((m: any) => m.src)); } catch { return new Set(); }
  };
  let scanning: Promise<void> | null = null;
  const ai = new AiLog(project);
  initSearchCache(path.join(project, '_phantasma', 'stock-cache.json'));
  const lyrics = lyricsApi(root, project, ai);
  const hist = historyApi(project);
  const plan = planApi(project);
  const skills = skillsApi(root, project);
  const timelines = timelineApi(project);
  const image = imageApi(root, project);
  const generate = generateApi(project, ai, image);
  const ideasChat = ideasChatApi(project, ai);
  const sheet = sheetApi(root, project, ai, hist);
  const flow = flowApi(root, project);
  const track = trackApi(root, project);
  const pcache = previewCacheApi(root, project);

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p.startsWith('/api/lyrics/')) return lyrics(req, res, url, body, send);
    if (p === '/api/timelines' || p.startsWith('/api/timelines/')) return timelines(req, res, url, body, send);
    if (p === '/api/flow' || p.startsWith('/api/flow/')) return flow(req, res, url, body, send);
    if (p === '/api/track') return track(req, res, url, body, send);
    if (p.startsWith('/api/pcache/')) return pcache(req, res, url, body, send);
    if (p.startsWith('/api/generate/')) return generate(req, res, url, body, send);
    if (p === '/api/skills' || p.startsWith('/api/skills/')) return skills(req, res, url, body, send);
    if (p.startsWith('/api/plan/ai/')) return ideasChat(req, res, url, body, send);
    if (p === '/api/plan/generate' || p.startsWith('/api/plan/generate/')) return image(req, res, url, body, send);
    if (p.startsWith('/api/plan/')) return plan(req, res, url, body, send);
    if (p.startsWith('/api/sheet/')) return sheet(req, res, url, body, send);
    if (p.startsWith('/api/history/')) return hist.handler(req, res, url, body, send);
    if (p === '/api/media/stale') {
      const have = known();
      const files = onDisk();
      send(res, 200, { fresh: files.filter((f) => !have.has(f)).length, total: files.length });
      return true;
    }
    if (p === '/api/media/scan/status') {
      send(res, 200, scanState);
      return true;
    }
    if (p === '/api/media/folders') {
      // the media folders (configured in the project, or the legacy / default ones) + suggestions
      const { folders, configured } = mediaFolders(project);
      send(res, 200, {
        folders, configured, stock: stockDir(project), defaults: DEFAULT_MEDIA_FOLDERS,
        exists: Object.fromEntries(folders.map((f) => [f, fs.existsSync(path.join(project, f))])),
        dirs: projectFolders(project),
      });
      return true;
    }
    if (p === '/api/media/accept' && req.method === 'POST') {
      // generated pictures / clips the person accepted become footage; the client scans afterwards
      const { paths } = await body();
      try {
        send(res, 200, { files: (Array.isArray(paths) ? paths : []).map((src: unknown) => ({ src: String(src), path: acceptIntoFootage(project, String(src)) })) });
      } catch (e: any) { send(res, 400, { error: e?.message ?? String(e) }); }
      return true;
    }
    if (p === '/api/media/scan' && req.method === 'POST') {
      // one scan at a time (a stock download may be scanning too); concurrent callers share it
      scanning ??= scan().finally(() => { scanning = null; });
      await scanning;
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/story/status') {
      send(res, 200, { llm: llmStatus(), stock: providerStatus() });
      return true;
    }
    if (p === '/api/story/shots' && req.method === 'POST') {
      const { provider = 'claude', model, context } = await body();
      const r = await generateShots(ai, provider as LLMProvider, model, context);
      send(res, 200, r);
      return true;
    }
    if (p === '/api/story/ideas' && req.method === 'POST') {
      const { provider = 'claude', model, context, count } = await body();
      const r = await suggestIdeas(ai, provider as LLMProvider, model, context, count);
      send(res, 200, r);
      return true;
    }
    if (p === '/api/story/cards' && req.method === 'POST') {
      const { provider = 'claude', model, context, cards, task, mode = 'custom' } = await body();
      const r = await transformCards(ai, provider as LLMProvider, model, context, cards ?? [], String(task ?? ''), String(mode));
      send(res, 200, r);
      return true;
    }
    // AI run log: list, one run, client-side notes
    if (p === '/api/ai/runs') {
      send(res, 200, { runs: ai.list() });
      return true;
    }
    const m = p.match(/^\/api\/ai\/runs\/([\w-]+)(\/note)?$/);
    if (m && m[2] && req.method === 'POST') {
      const { msg } = await body();
      send(res, ai.note(m[1], String(msg ?? '')) ? 200 : 404, { ok: true });
      return true;
    }
    if (m) {
      const r = ai.get(m[1]);
      send(res, r ? 200 : 404, r ?? { error: 'no such run' });
      return true;
    }
    if (p === '/api/stock/usage') {
      send(res, 200, providerStatus());
      return true;
    }
    if (p === '/api/stock/search') {
      const q = url.searchParams;
      const r = await search((q.get('provider') ?? 'pexels') as StockProvider, {
        q: q.get('q') ?? '',
        kind: (q.get('kind') as any) ?? 'video',
        page: Number(q.get('page') ?? 1),
        perPage: Number(q.get('perPage') ?? 15),
        orientation: (q.get('orientation') as any) || undefined,
      }).catch((e) => { if (e instanceof RateLimitError) { send(res, 429, { error: e.message, rateLimited: true }); return null; } throw e; });
      if (r) send(res, 200, r);
      return true;
    }
    if (p === '/api/stock/download' && req.method === 'POST') {
      const { refs } = await body();
      dl.enqueue(refs ?? []);
      send(res, 200, dl.status());
      return true;
    }
    if (p === '/api/stock/jobs') {
      send(res, 200, dl.status());
      return true;
    }
    return false;
  };
}
