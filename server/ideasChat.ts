// /api/plan/ai/* — the Plan stage's AI side panel, "ideas" tab: a plain streaming chat on the LLM the editor is set to
// (Claude or OpenAI, resolveLLM falls back to whichever has a key). No tools: it brainstorms, the person decides what
// becomes a card. The client sends the whole thread each turn (so switching provider mid-conversation just works),
// plus what is pinned (cards as text, pictures as vision input) and optionally a digest of the board.
//   POST /api/plan/ai/chat   {messages:[{role,text}], pinned:{cards:[{title?,text}], images:[path]}, board?:[…], provider?, model?,
//                             attach?:[{src,from}] (files the words refer to), skill?:{name,output,instructions,mayAsk}}
//                            → NDJSON {t:'text'|'thinking',d} … {t:'done'} | {t:'error',msg} | {t:'stopped'}
//   POST /api/plan/ai/stop
//   GET|PUT /api/plan/ai/thread   the panel's two conversations (ideas / images) + pins, in <project>/_phantasma/plan-ai.json
import fs from 'node:fs';
import path from 'node:path';
import type OpenAI from 'openai';
import { chatSkillSystem, withManifest, type SkillSpec } from '../src/core/skills';
import { getAnthropic, getOpenAI, resolveLLM } from './ai';
import type { AiLog } from './aiLog';

type Send = (res: any, code: number, body: unknown) => void;

interface ChatIn {
  messages: { role: 'user' | 'assistant'; text: string }[];
  pinned?: { cards?: { title?: string; text: string }[]; images?: string[] };
  board?: { title?: string; text: string }[];
  /** pictures the words refer to, by the token they go by */
  attach?: { src: string; from: string }[];
  /** a skill is active: its instructions replace the brainstorming ones */
  skill?: Pick<SkillSpec, 'name' | 'output' | 'instructions' | 'mayAsk'>;
  provider?: string;
  model?: string;
}

const SYSTEM = `You are a creative partner inside a music-video planning board. The person is developing ideas for a music video: characters, places, looks, shots, themes, lyrics imagery.
Be concrete and visual. Prefer short, specific options over long essays: when you offer several ideas, give them as a short bulleted list, one idea per bullet, each self-contained so it can be dropped on the board as a card by itself.
Cards the person pinned for this conversation are given as context; build on them and stay consistent with them. Pictures they pinned are attached: look at them and use what you see.
Do not use headings or preamble. Do not repeat the question.`;

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const MAX_IMG = 5 * 1024 * 1024;

export function ideasChatApi(project: string, ai: AiLog) {
  const file = path.join(project, '_phantasma', 'plan-ai.json');
  let turnAbort: AbortController | null = null;

  /** a picture to show the model: project-relative paths only, read from disk */
  const loadImage = (rel: string) => {
    const abs = path.resolve(project, String(rel).replace(/^\/+/, ''));
    const mime = MIME[path.extname(abs).toLowerCase()];
    if (!mime || !abs.startsWith(project + path.sep) || !fs.existsSync(abs) || fs.statSync(abs).size > MAX_IMG) return undefined;
    return { mime, b64: fs.readFileSync(abs).toString('base64') };
  };
  /** the files the words refer to (named, so the model knows which is which), then pinned pictures: a few at most */
  const loadImages = (attach: ChatIn['attach'], pinned: string[] | undefined) => {
    const named = (Array.isArray(attach) ? attach : []).slice(0, 8).flatMap((a) => { const i = loadImage(a?.src); return i ? [{ ...i, from: String(a.from), src: a.src }] : []; });
    const loose = (pinned ?? []).filter((p) => !named.some((n) => n.src === p)).slice(0, 4).flatMap((p) => { const i = loadImage(p); return i ? [{ ...i, from: 'a pinned picture', src: p }] : []; });
    return { all: [...named, ...loose], named: named.length ? [...named, ...loose] : [] };
  };

  const context = (i: ChatIn) => {
    const one = (c: { title?: string; text: string }) => `- ${c.title ? `${c.title}: ` : ''}${c.text.replace(/\s+/g, ' ').trim().slice(0, 600)}`;
    const parts: string[] = [];
    const pins = (i.pinned?.cards ?? []).filter((c) => c.text?.trim());
    if (pins.length) parts.push(`Pinned cards (context for this conversation):\n${pins.slice(0, 20).map(one).join('\n')}`);
    const board = (i.board ?? []).filter((c) => c.text?.trim());
    if (board.length) parts.push(`The board so far (${board.length} cards, for reference):\n${board.slice(0, 60).map(one).join('\n')}`);
    return parts.join('\n\n');
  };

  async function turn(input: ChatIn, emit: (o: unknown) => void, signal: AbortSignal) {
    const msgs = (input.messages ?? []).filter((m) => m && typeof m.text === 'string' && m.text.trim() && (m.role === 'user' || m.role === 'assistant'));
    if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new Error('nothing to answer');
    const { provider, model } = resolveLLM(input.provider, input.model);
    const ctx = context(input);
    const base = input.skill?.instructions ? chatSkillSystem(input.skill) : SYSTEM;
    const system = ctx ? `${base}\n\n${ctx}` : base;
    const { all: imgs, named } = loadImages(input.attach, input.pinned?.images);
    const lastOne = msgs[msgs.length - 1];
    msgs[msgs.length - 1] = { ...lastOne, text: withManifest(lastOne.text, named) };
    const run = ai.start(input.skill ? `skill-${input.skill.name}` : 'plan-ideas', provider, model, system, msgs[msgs.length - 1].text);
    try {
      if (provider === 'openai') {
        const openai = getOpenAI();
        const last = msgs.length - 1;
        const items: OpenAI.Responses.ResponseInput = msgs.map((m, k) => (m.role === 'user' && k === last && imgs.length
          ? { role: 'user' as const, content: [{ type: 'input_text' as const, text: m.text }, ...imgs.map((im) => ({ type: 'input_image' as const, detail: 'auto' as const, image_url: `data:${im.mime};base64,${im.b64}` }))] }
          : m.role === 'user' ? { role: 'user' as const, content: m.text } : { role: 'assistant' as const, content: m.text }));
        let reasoning = true;
        for (;;) {
          try {
            const stream = openai.responses.stream({ model, instructions: system, input: items, ...(reasoning ? { reasoning: { summary: 'auto' as const, effort: 'low' as const } } : {}) }, { signal });
            for await (const ev of stream) {
              if (ev.type === 'response.output_text.delta') { run.text += ev.delta; emit({ t: 'text', d: ev.delta }); }
              else if (ev.type === 'response.reasoning_summary_text.delta') { run.thinking += ev.delta; emit({ t: 'thinking', d: ev.delta }); }
            }
            const resp = await stream.finalResponse();
            run.servedBy = resp.model; run.usage = resp.usage as any;
            break;
          } catch (err: any) {
            // not every model takes reasoning summaries
            if (reasoning && err?.status === 400 && /reasoning/i.test(String(err.message))) { reasoning = false; run.text = ''; continue; }
            throw err;
          }
        }
      } else {
        const last = msgs.length - 1;
        const stream = getAnthropic().messages.stream({
          model, max_tokens: input.skill ? 12000 : 4096, system,
          messages: msgs.map((m, k) => (m.role === 'user' && k === last && imgs.length
            ? { role: 'user' as const, content: [...imgs.map((im) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: im.mime as 'image/png', data: im.b64 } })), { type: 'text' as const, text: m.text }] }
            : { role: m.role, content: m.text })),
        }, { signal });
        stream.on('text', (d) => { run.text += d; emit({ t: 'text', d }); });
        const msg = await stream.finalMessage();
        run.servedBy = msg.model; run.usage = msg.usage as any;
        if (msg.stop_reason === 'refusal') throw new Error('Claude declined that request');
      }
      ai.finish(run);
    } catch (e) {
      ai.finish(run, e);
      throw e;
    }
  }

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/plan/ai/thread' && req.method === 'GET') {
      try { send(res, 200, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { send(res, 200, {}); }
      return true;
    }
    if (p === '/api/plan/ai/thread' && req.method === 'PUT') {
      const b = await body();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(b));
      fs.renameSync(file + '.tmp', file);
      send(res, 200, { ok: true });
      return true;
    }
    if (p === '/api/plan/ai/stop' && req.method === 'POST') { turnAbort?.abort(); send(res, 200, { ok: true }); return true; }
    if (p === '/api/plan/ai/chat' && req.method === 'POST') {
      if (turnAbort) { send(res, 409, { error: 'a reply is already being written' }); return true; }
      const input: ChatIn = await body();
      const ac = (turnAbort = new AbortController());
      res.on('close', () => { if (!res.writableEnded) ac.abort(); });
      res.statusCode = 200;
      res.setHeader('content-type', 'application/x-ndjson');
      res.setHeader('cache-control', 'no-cache');
      const emit = (o: unknown) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
      try {
        await turn(input, emit, ac.signal);
        emit({ t: 'done' });
      } catch (e: any) {
        if (ac.signal.aborted) emit({ t: 'stopped' });
        else emit({ t: 'error', msg: String(e?.message ?? e) });
      } finally {
        turnAbort = null;
        res.end();
      }
      return true;
    }
    return false;
  };
}
