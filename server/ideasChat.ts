// /api/plan/ai/* — the Plan stage's AI side panel, "ideas" tab: a plain streaming chat on the LLM the editor is set to
// (Claude or OpenAI, resolveLLM falls back to whichever has a key). It brainstorms; with `tools` (the Plan's, sent by the
// page with a snapshot of the screen as `context`) it can also act — block out the song, manage boards and cards — the
// tools run in the page (server/agent.ts). The client sends the whole thread each turn (so switching provider
// mid-conversation just works), plus what is pinned (cards as text, pictures as vision input) and optionally a digest of
// the board.
//   POST /api/plan/ai/chat   {messages:[{role,text}], pinned:{cards:[{title?,text}], images:[path]}, board?:[…], provider?, model?,
//                             attach?:[{src,from}] (files the words refer to), skill?:{name,output,instructions,mayAsk}}
//                            → NDJSON {t:'text'|'thinking',d} … {t:'done'} | {t:'error',msg} | {t:'stopped'}
//                             tools?:[{name,description,input_schema}], context?: string (the screen, as text)
//                            → also {t:'tool_call',id,name,input}: the page runs it and answers with
//   POST /api/plan/ai/tool   {id, content, error?}
//   POST /api/plan/ai/stop
//   GET|PUT /api/plan/ai/thread   the panel's two conversations (ideas / images) + pins, in <project>/_phantasma/plan-ai.json
import fs from 'node:fs';
import path from 'node:path';
import type OpenAI from 'openai';
import { chatSkillSystem, withManifest, type SkillSpec } from '../src/core/skills';
import { claudeEffort, getAnthropic, getOpenAI, maxTokens, openaiEffort, resolveLLM, withHouseStyle } from './ai';
import { setting } from './settings';
import { agentTurn, toolResult } from './agent';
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
  /** the page's tools: the model may act on the screen */
  tools?: unknown[];
  /** what the screen shows, as text (with tools) */
  context?: string;
}

const SYSTEM = `You are a creative partner inside a music-video planning board. The person is developing ideas for a music video: characters, places, looks, shots, themes, lyrics imagery.
Be concrete and visual. Prefer short, specific options over long essays: when you offer several ideas, give them as a short bulleted list, one idea per bullet, each self-contained so it can be dropped on the board as a card by itself.
Cards the person pinned for this conversation are given as context; build on them and stay consistent with them. Pictures they pinned are attached: look at them and use what you see.
Do not use headings or preamble. Do not repeat the question.`;

/** with tools: a planning assistant that can also act on the Plan stage */
const ACT_SYSTEM = `You are the planning assistant inside a music-video editor, on its Plan stage. You brainstorm with the person AND you can change their plan directly with tools.

What is on the Plan stage:
- The plan timeline: the whole song blocked out into SECTIONS that tile it with no gaps (the first starts at 0, each runs to the next one's start, the last to the song's end). Each section is a card with a title (Intro, Verse 1, Chorus, Bridge, Drop…). Before any blocking there are none: the song is one unsplit block.
- CUES: precise named sync points on the song's clock, shared with the edit timeline.
- BOARDS: free canvases of cards (title, text with #tags, pictures). Frames are labelled rectangles holding cards. A section can be put on a board as a REFERENCE card: it shows the section's time in / out / length, and text typed into it goes to the section.

How to work:
- Act when asked to change something ("block it out", "split at 0:32", "make a board for the chorus", "add three shot ideas per section"); when the person is only exploring, answer in words and offer to apply it.
- Blocking out: use the song data in the screen snapshot — bar times, the analysis' sections and energy, the lyric lines with their times and section names, cues. Put boundaries on bar starts (snap: "bar") unless the person gave exact times, which you keep (snap: "none"). Prefer plan_set_sections for a full block-out (it keeps existing sections and their references where boundaries stay close). Name every section.
- Times are seconds on the song's clock (a "m:ss.s" string works too).
- Read before you change what you can't see: plan_get_board shows a board's cards with their ids, plan_find_cards searches every board, plan_get_cards gives cards in full. plan_get_audio_analysis tells what each section does (loudness, bass, brightness) and its musical key; plan_get_lyrics gives the lyric sheet. Cards can carry metadata (plan_update_cards meta: mood, shot, lens…).
- "This", "it", "these" mean the SELECTED cards (listed in the screen snapshot); their pictures come attached to the person's message. With nothing selected, it is what you were just talking about.
- Pictures: you can look at them (attached ones, or plan_view_images for any card) and cut them, but not make new ones. A picture made of several (a reference grid, contact sheet, storyboard page, sheet of variations) is split with plan_split_image into one card per picture: count its rows and columns and pass them. Then title the new cards with plan_update_cards and write what each picture shows with plan_describe_images (you get the crops back to look at). plan_crop_image cuts out single regions. plan_add_images puts pictures on the board from a URL or the project's files (plan_list_images). When the person wants pictures on cards, never stand in text-only cards for them.
- Keep the person's work: don't delete or rewrite their cards unless asked. Everything you do can be undone (Ctrl+Z, one step per action).
- After acting, say briefly what you did (one or two short lines, or a short list). Don't repeat the full content of what you created.
- When brainstorming without acting, be concrete and visual; give options as a short bulleted list, one self-contained idea per bullet (each can become a card). No headings or preamble.`;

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

  // how much of the cards is sent (Settings → AI → Agents & MCP → What the chats are sent)
  const context = (i: ChatIn) => {
    const chars = setting('ctx.cardChars'), nPinned = setting('ctx.pinnedCards'), nBoard = setting('ctx.boardCards');
    const one = (c: { title?: string; text: string }) => `- ${c.title ? `${c.title}: ` : ''}${c.text.replace(/\s+/g, ' ').trim().slice(0, chars)}`;
    const parts: string[] = [];
    const pins = (i.pinned?.cards ?? []).filter((c) => c.text?.trim()).slice(0, nPinned);
    if (pins.length) parts.push(`Pinned cards (context for this conversation):\n${pins.map(one).join('\n')}`);
    const board = (i.board ?? []).filter((c) => c.text?.trim());
    if (board.length && nBoard > 0) parts.push(`The board so far (${board.length} cards, for reference):\n${board.slice(0, nBoard).map(one).join('\n')}`);
    return parts.join('\n\n');
  };

  async function turn(input: ChatIn, emit: (o: unknown) => void, signal: AbortSignal) {
    const msgs = (input.messages ?? []).filter((m) => m && typeof m.text === 'string' && m.text.trim() && (m.role === 'user' || m.role === 'assistant'));
    if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new Error('nothing to answer');
    const { provider, model } = resolveLLM(input.provider, input.model);
    const ctx = context(input);
    const acting = !input.skill && Array.isArray(input.tools) && input.tools.length > 0;
    // skills keep their own instructions; the chats get the project's house style
    const base = input.skill?.instructions ? chatSkillSystem(input.skill) : withHouseStyle(acting ? ACT_SYSTEM : SYSTEM);
    const screen = acting && typeof input.context === 'string' && input.context.trim() ? `<screen>\n${input.context.trim()}\n</screen>` : '';
    const system = [base, ctx, screen].filter(Boolean).join('\n\n');
    const { all: imgs, named } = loadImages(input.attach, input.pinned?.images);
    const lastOne = msgs[msgs.length - 1];
    msgs[msgs.length - 1] = { ...lastOne, text: withManifest(lastOne.text, named) };
    const run = ai.start(input.skill ? `skill-${input.skill.name}` : acting ? 'plan-assistant' : 'plan-ideas', provider, model, system, msgs[msgs.length - 1].text);
    try {
      if (acting) {
        await agentTurn({ provider, model, system, messages: msgs, images: imgs, tools: input.tools, emit, signal, run, ai, loadImage });
      } else if (provider === 'openai') {
        const openai = getOpenAI();
        const last = msgs.length - 1;
        const items: OpenAI.Responses.ResponseInput = msgs.map((m, k) => (m.role === 'user' && k === last && imgs.length
          ? { role: 'user' as const, content: [{ type: 'input_text' as const, text: m.text }, ...imgs.map((im) => ({ type: 'input_image' as const, detail: 'auto' as const, image_url: `data:${im.mime};base64,${im.b64}` }))] }
          : m.role === 'user' ? { role: 'user' as const, content: m.text } : { role: 'assistant' as const, content: m.text }));
        let reasoning = true;
        const effort = openaiEffort(true); // a light call: one step below the setting (low at medium, as before)
        for (;;) {
          try {
            const stream = openai.responses.stream({ model, instructions: system, input: items, ...(reasoning ? { reasoning: { summary: 'auto' as const, effort } } : {}) }, { signal });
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
        // effort: medium leaves it out (the model's default, as before); the answer's length: its own, capped by the setting
        const effort = claudeEffort();
        const stream = getAnthropic().messages.stream({
          model, max_tokens: maxTokens(input.skill ? 12000 : 4096), system,
          ...(effort !== 'medium' ? { output_config: { effort } } : {}),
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
    if (p === '/api/plan/ai/tool' && req.method === 'POST') {
      const b = await body();
      send(res, toolResult(String(b?.id ?? ''), { content: String(b?.content ?? ''), error: !!b?.error, images: b?.images }) ? 200 : 410, { ok: true });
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
