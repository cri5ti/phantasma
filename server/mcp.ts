// The MCP server: outside agents (Claude Code, Codex, Cursor, …) drive the Plan stage through the same tools as the
// editor's own chat. Streamable HTTP transport, stateless: every POST carries JSON-RPC, every answer is plain JSON.
//   POST /mcp                 the project whose editor tab was focused last
//   POST /p/<name>/mcp        that project
//   GET  /api/mcp/status      what is connected (the Settings dialog)
// The tools run IN THE EDITOR TAB (src/editor/mcpBridge.ts), never on the project file: the page owns the project
// (undo, history, autosave), and a write to phantasma.json behind its back would be overwritten by its next save.
// Each open editor keeps an event stream open to the server:
//   GET  /p/<name>/api/mcp/page?id=   (SSE) the page receives {call, name, input}
//   POST /p/<name>/api/mcp/result     {call, content, error?, images?, imageData?}
//   POST /p/<name>/api/mcp/focus      {id, stage?, quiet?}: this tab is the one in use (quiet: only its stage changed)
// Tool definitions come from src/core/planTools.ts, so tools/list works while no editor is open.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TOOL_SPECS } from '../src/core/editTools';
import { WAVE_TOOL_SPECS } from '../src/core/waveTools';
import { PLAN_TOOL_SPECS, type ToolSpec } from '../src/core/planTools';
import { SCRIPT_TOOL_SPECS } from '../src/core/scriptTools';
import { readBody } from './body';
import { send } from './projectApi';
import { setting } from './settings';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
/** tools that wait for the person and for generations: their `wait` (seconds) says how long */
const WAITS = new Set(['plan_prepare_generation', 'plan_prepare_generation_batch', 'plan_wait_generations']);
const MAX_IMG = 4 * 1024 * 1024;
const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

interface Page { id: string; project: string; res: any; opened: number; seen: number; stage?: string }
interface Answer { content: string; error?: boolean; images?: string[]; imageData?: { mime: string; b64: string; src?: string }[] }
interface Activity { at: number; project: string; tool: string; ok: boolean; text: string }
interface Shared { pages: Map<string, Page>; waiting: Map<string, (a: Answer) => void>; log: Activity[]; calls: number; notes?: Map<string, (message: string) => void> }
// one registry for the process, also when vite re-reads its config (the modules are loaded again)
const G = globalThis as { __mvMcp?: Shared };
const S: Shared = (G.__mvMcp ??= { pages: new Map(), waiting: new Map(), log: [], calls: 0 });

const INSTRUCTIONS = `phantasma is a music-video editor running on this computer. These tools drive its Plan stage (names start with plan_), its Edit stage, the video timeline (edit_), its Wave stage, a precise audio editor (wave_), and its Script stage, the screenplay (script_), live, in the editor tab the person has open: every change is an undoable step in their editor ("Agent · …" in its history), so work with them, not around them.

The Plan stage: the song is blocked out on a plan timeline into SECTIONS (Intro, Verse, Chorus…) that tile it; CUES are named sync points; BOARDS are canvases of CARDS (title, markdown text with #tags, pictures, metadata), arranged in frames, groups and pages (boards inside cards). Boards and frames lay out what is in them by themselves (auto layout: a board is a row or a column, a frame goes across what it is in: a column on a row, wrapping rows in a column), and new cards take the size of the cards beside them: say where a card goes (in a frame, after a card, in a block), never positions or sizes — those exist only as rare overrides under "layout". A section put on a board is a BLOCK: a frame for that part of the song, whose cards' pictures and clips are the candidates for the edit there (plan_set_block_main puts one on the Edit timeline).

Start with plan_get_overview. Use plan_get_audio_analysis (tempo, bars, energy, keys per section) and plan_get_lyrics to understand the song before planning; plan_get_outline for what is on a board and how far each shot is (a few lines; read it before plan_get_board, which gives every card in full, and give that a frame); plan_find_cards / plan_get_cards for single cards; plan_arrange to put a board in order in one call, by sending back the outline you want; plan_get_changes for what changed and what the person reviewed since a time (use it when they say they added reviews, instead of reading a whole board); plan_view_images to look at pictures and plan_describe_images to note what is in them. Times are seconds on the song's clock (or "m:ss.s"). Ids are in [brackets]. Don't delete or rewrite the person's cards unless asked. Generated pictures and clips say what the person made of them: APPROVED (they like it), REJECTED (they don't), or not judged yet (plan_find_cards finds them by verdict; it is not a tag). The person can mark any other card the same way: a rejected one is an idea they turned down, don't build on it without asking. Only the person judges; you cannot. Approving does not make anything footage: adding to the footage is its own step (plan_add_to_footage), into the board's own media folder when it has one (plan_set_media_folder: e.g. "scene 2" for the board of scene 2). Before you use a generated card that is not approved as a reference, or add it to the footage, ask the person (the tools refuse until you pass use_unapproved: true after a yes).

Generation: plan_list_generation_models says what each gateway and model can do (and what costs money), plan_list_generations / plan_get_generation show what was made before, and plan_prepare_generation builds a picture or video request and puts it on the board as a PROPOSAL card (right after the cards it is made from), with its review open; plan_prepare_generation_batch does the same for several pictures and / or videos at once, as tabs of one review. You never send them: the person sends each from its card or the review (or all in one go), or discards it; closing the review keeps the cards to decide later, so you can propose several (wait: 0) and the person accepts them one at a time. These calls WAIT for the outcome (the person has to act, and generation takes a while: the answer says how long it should take): they return DONE with the result files, FAILED with the error, or CANCELLED when the person discarded it, and after "wait" seconds STILL IN PROGRESS with ids for plan_wait_generations. Do not prepare the same request again while one is in progress. Give every generation a name (short and telling, e.g. scene2-shot3-wide): it becomes the file's name on the card, in the footage and on the timeline.\n\nThe Edit stage (the video timeline) has its own tools, and they work whichever stage is showing: edit_get_timeline first (tracks top first, every clip with its id), then edit_list_media for the footage, edit_add_clips to place footage / compositions / generators, edit_list_sounds / edit_add_audio / edit_split_audio for sound (audio tracks below the video ones, each with its own level, pan and effects: edit_tracks; a video's own sound can be split onto one), edit_move_clips, edit_trim_clip, edit_split_clip, edit_duplicate_clips, edit_delete_clips, edit_set_clips (properties), edit_set_params (opacity, scale, position, speed, a generator's settings, an effect's settings — with keyframes and audio modulation), edit_add_effect / edit_set_effect, edit_templates (settings that several clips share: change the template and all of them change), edit_set_transition, edit_tracks, composition (open / create / set a nested timeline: the tools act on the one that is open), edit_set_project and edit_go_to (playhead and selection, to show the person). edit_get_clip names every parameter with its range. Times are seconds on the open composition's clock (the song's for the main timeline). Every call is one undo step. plan_generate_image alone runs at once, on the free local picture model.\n\nThe Wave stage edits one piece of audio down to the sample, without touching any file until it is baked: a DAW block, or the song (or a stretch of it). wave_get_edit first (blocks: true lists the DAW blocks), wave_open to pick what to edit, wave_edit for cut / copy / paste / delete / duplicate / silence / crop / reverse / gain / normalize / fades, wave_set_curve for the volume curve, wave_bake to write it to a WAV and use it (or discard it). Times are seconds on the edit's own clock.

The Script stage is the screenplay, in Fountain (plain text): chapters (# …) and scenes (INT. / EXT. headings), each with a stable id, plus a page of markdown per character, location and note. script_get_overview first, then script_read / script_search. Change words with script_edit, add scenes with script_insert, reorder with script_move, rename a character or location everywhere with script_rename; script_write rewrites a whole scene. The script is the person's writing: change only what they asked for. It is kept as a version before your changes (script_versions). The storyboard, when there is one, follows the text.`;

// ---- the pages -------------------------------------------------------------------------------------------------

/** the editor tab a call goes to: the one focused last (of the project, when the endpoint names one) */
function target(project: string | undefined, resolve: (n: string) => string): Page | undefined {
  let best: Page | undefined;
  for (const p of S.pages.values()) {
    if (project && resolve(p.project) !== project) continue;
    if (!best || p.seen > best.seen) best = p;
  }
  return best;
}

function sse(res: any, event: string, data: unknown) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }

/** the editor's side: /p/<name>/api/mcp/… ; true when handled */
export async function mcpPageApi(req: any, res: any, project: string, rest: string, u: URL): Promise<boolean> {
  if (rest === '/api/mcp/page' && req.method === 'GET') {
    const id = String(u.searchParams.get('id') ?? '').slice(0, 64) || crypto.randomUUID();
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(': phantasma mcp\n\n');
    const old = S.pages.get(id);
    if (old && old.res !== res) try { old.res.end(); } catch { /* gone */ }
    const page: Page = { id, project, res, opened: Date.now(), seen: old?.seen ?? Date.now() };
    S.pages.set(id, page);
    const beat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 20_000);
    req.on('close', () => { clearInterval(beat); if (S.pages.get(id)?.res === res) S.pages.delete(id); });
    return true;
  }
  if (rest === '/api/mcp/focus' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req)) || '{}');
    const p = S.pages.get(String(b.id ?? ''));
    if (p) { if (!b.quiet) p.seen = Date.now(); if (typeof b.stage === 'string') p.stage = b.stage.slice(0, 20); }
    send(res, 200, { ok: !!p });
    return true;
  }
  if (rest === '/api/mcp/progress' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req)) || '{}');
    const f = S.notes?.get(String(b.call ?? ''));
    f?.(String(b.message ?? '').slice(0, 2000));
    send(res, 200, { ok: !!f });
    return true;
  }
  if (rest === '/api/mcp/result' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req)) || '{}');
    const f = S.waiting.get(String(b.call ?? ''));
    if (f) f({
      content: String(b.content ?? ''), error: !!b.error,
      images: Array.isArray(b.images) ? b.images.filter((x: unknown) => typeof x === 'string').slice(0, 16) : undefined,
      imageData: Array.isArray(b.imageData) ? b.imageData.filter((x: any) => x && typeof x.b64 === 'string' && /^image\//.test(String(x.mime))).slice(0, 16) : undefined,
    });
    send(res, 200, { ok: !!f });
    return true;
  }
  return false;
}

/** ask the page to run a tool; resolves with its answer (or an error answer) */
function callPage(page: Page, name: string, input: unknown, signal: AbortSignal, note?: (message: string) => void): Promise<Answer> {
  const call = `m${++S.calls}-${crypto.randomBytes(4).toString('hex')}`;
  // a tool that waits (for the person, for a generation) may take as long as it was told to, plus a margin
  // (Settings → AI → Agents & MCP: one tool may take, wait for a generation, wait at most)
  const asked = Number((input as { wait?: unknown } | null)?.wait);
  const toolTimeout = setting('mcp.toolTimeout') * 1000;
  const limit = WAITS.has(name) ? ((Number.isFinite(asked) ? Math.min(Math.max(asked, 0), setting('mcp.waitMax')) : setting('mcp.waitDefault')) + 60) * 1000 : toolTimeout;
  return new Promise((ok) => {
    const done = (a: Answer) => { clearTimeout(t); signal.removeEventListener('abort', stop); S.waiting.delete(call); S.notes?.delete(call); ok(a); };
    const t = setTimeout(() => done({ content: 'the editor did not answer in time (is the tab still open?)', error: true }), Math.max(limit, toolTimeout));
    if (note) (S.notes ??= new Map()).set(call, note);
    const stop = () => done({ content: 'cancelled', error: true });
    signal.addEventListener('abort', stop, { once: true });
    S.waiting.set(call, done);
    try { sse(page.res, 'call', { call, name, input }); }
    catch { done({ content: 'the editor tab went away', error: true }); }
  });
}

// ---- the MCP endpoint ---------------------------------------------------------------------------------------------

interface McpCtx {
  /** the project this endpoint is for; undefined: whichever editor was focused last */
  project?: string;
  dirOf: (name: string) => string;
  resolve: (name: string) => string;
}

const SERVER_TOOLS: ToolSpec[] = [{
  name: 'list_open_projects',
  description: 'The projects open in an editor tab right now, and which one these tools act on (the tab used last, unless this connection names a project). Open another project at http://<this server>/p/<folder>/ to work on it.',
  params: {},
  readOnly: true,
}];

const asMcpTool = (t: ToolSpec) => ({
  name: t.name,
  title: t.name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
  description: t.description,
  inputSchema: { type: 'object', properties: t.params, ...(t.required?.length ? { required: t.required } : {}) },
  annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false },
});
const ALL_TOOLS = () => [...SERVER_TOOLS, ...PLAN_TOOL_SPECS, ...EDIT_TOOL_SPECS, ...WAVE_TOOL_SPECS, ...SCRIPT_TOOL_SPECS].map(asMcpTool);

function openProjects(ctx: McpCtx) {
  const by = new Map<string, Page>();
  for (const p of S.pages.values()) {
    const name = ctx.resolve(p.project);
    const had = by.get(name);
    if (!had || p.seen > had.seen) by.set(name, p);
  }
  return [...by.entries()].sort((a, b) => b[1].seen - a[1].seen);
}

/** a picture to hand back: the page's (already made small) or the file's own */
function imageBlocks(ctx: McpCtx, project: string, a: Answer) {
  if (a.imageData?.length) return a.imageData.map((d) => ({ type: 'image', data: d.b64, mimeType: d.mime }));
  const dir = ctx.dirOf(project);
  return (a.images ?? []).flatMap((rel) => {
    const abs = path.resolve(dir, String(rel).replace(/^\/+/, ''));
    const mime = MIME[path.extname(abs).toLowerCase()];
    if (!mime || !abs.startsWith(dir + path.sep) || !fs.existsSync(abs) || fs.statSync(abs).size > MAX_IMG) return [];
    return [{ type: 'image', data: fs.readFileSync(abs).toString('base64'), mimeType: mime }];
  });
}

async function callTool(ctx: McpCtx, host: string, name: string, args: unknown, signal: AbortSignal, note?: (message: string) => void) {
  const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
  if (name === 'list_open_projects') {
    const open = openProjects(ctx);
    const t = target(ctx.project, ctx.resolve);
    return text(open.length
      ? `Open in an editor (most recently used first):\n${open.map(([n, p]) => `- "${n}" (${p.stage ?? 'editor'} stage, used ${Math.round((Date.now() - p.seen) / 1000)} s ago)${t && ctx.resolve(t.project) === n ? ' ← these tools act on this one' : ''}`).join('\n')}${ctx.project ? `\nThis connection is for "${ctx.project}".` : ''}`
      : `No project is open in an editor. Open one at http://${host}/ (the project manager), or http://${host}/p/<folder>/.`);
  }
  if (![...PLAN_TOOL_SPECS, ...EDIT_TOOL_SPECS, ...WAVE_TOOL_SPECS, ...SCRIPT_TOOL_SPECS].some((t) => t.name === name)) return text(`there is no tool ${name}`, true);
  const page = target(ctx.project, ctx.resolve);
  if (!page) {
    const where = ctx.project ? `http://${host}/p/${encodeURIComponent(ctx.project)}/` : `http://${host}/ (pick a project)`;
    return text(`No editor is open${ctx.project ? ` for "${ctx.project}"` : ''}. The tools run inside the phantasma editor (so every change can be undone there): ask the person to open ${where} in their browser, then try again.`, true);
  }
  const project = ctx.resolve(page.project);
  const a = await callPage(page, name, args && typeof args === 'object' ? args : {}, signal, note);
  S.log.unshift({ at: Date.now(), project, tool: name, ok: !a.error, text: a.content.split('\n')[0].slice(0, 160) });
  S.log.length = Math.min(S.log.length, 40);
  // with several projects open, say which one answered (the focused tab may change between calls)
  const many = !ctx.project && openProjects(ctx).length > 1;
  return { content: [{ type: 'text', text: `${many ? `(project "${project}")\n` : ''}${a.content}` }, ...imageBlocks(ctx, project, a)], ...(a.error ? { isError: true } : {}) };
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
const rpcErr = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handleOne(ctx: McpCtx, host: string, m: Rpc, signal: AbortSignal, notify?: (n: unknown) => void) {
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return m && 'id' in m && !('result' in m || 'error' in m) ? rpcErr(m.id, -32600, 'invalid request') : null;
  const isNote = m.id === undefined || m.id === null;
  const ok = (result: unknown) => (isNote ? null : { jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'phantasma', title: `phantasma${ctx.project ? ` — ${ctx.project}` : ''}`, version: '0.1.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: ALL_TOOLS() });
    case 'tools/call': {
      const name = String(m.params?.name ?? '');
      // a client that sent a progress token gets the tool's notes as progress notifications (and keeps its timeout from running out)
      const token = m.params?._meta?.progressToken;
      let n = 0;
      const note = notify && (typeof token === 'string' || typeof token === 'number') ? (message: string) => notify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n, message } }) : undefined;
      try { return ok(await callTool(ctx, host, name, m.params?.arguments, signal, note)); }
      catch (e: any) { return ok({ content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'resources/templates/list': return ok({ resourceTemplates: [] });
    case 'prompts/list': return ok({ prompts: [] });
    case 'logging/setLevel': return ok({});
    default: return isNote ? null : rpcErr(m.id, -32601, `method not found: ${m.method}`);
  }
}

/** a browser page from another site must not reach this (DNS rebinding): an Origin, when sent, must be this server */
function originOk(req: any): boolean {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

/** POST /mcp, /p/<name>/mcp */
export async function mcpHttp(req: any, res: any, ctx: McpCtx) {
  if (!originOk(req)) return send(res, 403, { error: 'origin not allowed' });
  if (req.method === 'GET') { res.writeHead(405, { allow: 'POST, DELETE' }); return res.end(); }
  if (req.method === 'DELETE') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST, DELETE' }); return res.end(); }
  let body: unknown;
  try { body = JSON.parse(await readBody(req)); }
  catch { return send(res, 400, rpcErr(null, -32700, 'parse error')); }
  const ctl = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
  const host = String(req.headers.host ?? 'localhost');
  const batch = Array.isArray(body);
  // the first progress note turns the answer into an event stream: the notes, then the answer as the last event
  let streaming = false;
  const notify = (n: unknown) => {
    if (res.writableEnded) return;
    if (!streaming) { streaming = true; res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); }
    res.write(`event: message\ndata: ${JSON.stringify(n)}\n\n`);
  };
  const out = (await Promise.all((batch ? body as Rpc[] : [body as Rpc]).map((m) => handleOne(ctx, host, m, ctl.signal, batch ? undefined : notify)))).filter(Boolean);
  if (streaming) { res.write(`event: message\ndata: ${JSON.stringify(out[0])}\n\n`); return res.end(); }
  if (!out.length) { res.statusCode = 202; return res.end(); }
  send(res, 200, batch ? out : out[0]);
}

/** GET /api/mcp/status: for the Settings dialog */
export function mcpStatus(ctx: McpCtx) {
  const t = target(undefined, ctx.resolve);
  return {
    pages: openProjects(ctx).map(([name, p]) => ({ project: name, stage: p.stage, seen: p.seen, opened: p.opened, target: !!t && ctx.resolve(t.project) === name })),
    tools: ALL_TOOLS().map((x) => ({ name: x.name, description: x.description, readOnly: x.annotations.readOnlyHint, destructive: x.annotations.destructiveHint })),
    log: S.log.slice(0, 20),
  };
}
