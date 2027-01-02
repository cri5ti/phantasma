// /api/generate/* — Plan → Generate: text, pictures and video through a gateway (server/gateways/). Jobs run here, not
// in the browser, and are written to <project>/_phantasma/gen-jobs.json as they go: closing the tab loses nothing, and
// after a restart the tasks already accepted by a gateway are picked up again (they may be paid for).
// Results are files in <project>/ideas/; the editor puts them on the waiting cards. Spec: design/generate.md
//   GET  gateways                              → { gateways }
//   GET  models?gateway=&what=&refresh=1       → { models, fetchedAt, warning? }      GET balance?gateway= → { text }
//   GET  prices?gateway=&what=                 → { prices (by model), pending }       list prices; ask until pending is 0
//   POST preview {spec}                        → what would be sent, what it costs, what is wrong (nothing is sent)
//   POST submit {spec, count}                  → { jobs }
//   POST jobs {ids}                            → { jobs }   (those asked for)                   GET job?id= → in full
//   GET  inbox                                 → { jobs: GenRow[] }  the Jobs panel's: running, and ended but not dismissed
//   GET  history                               → { jobs: GenRow[] }  every generation of the project, newest first
//   POST cancel | recheck | retry {id}
//   POST seen {ids} · dismiss {ids?} (without: every ended one) · viewed {path} (that result was opened: dismissed)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanParams, mediaName, durationWarnings, expectedTime, fmtCost, genRow, isGenActive, isUnread as isUnreadJob, shapeOf, type Cost, type GatewayId, type GenCardOut, type GenJob, type GenSpec, type GenWhat, type JobOutput, type ModelInfo, type Preview } from '../src/core/gen';
import { parseSkillReply, skillRequest } from '../src/core/skills';
import type { AiLog } from './aiLog';
import { anthropicGateway } from './gateways/anthropic';
import { createApimart } from './gateways/apimart';
import { chatgptGateway } from './gateways/chatgpt';
import { elevenlabsGateway } from './gateways/elevenlabs';
import { fakeGateway } from './gateways/fake';
import { localGateway } from './gateways/local';
import { sdxlGateway } from './gateways/sdxl';
import { kandinskyGateway } from './gateways/kandinsky';
import { openaiGateway } from './gateways/openai';
import type { Gateway, RunCtx, TextRequest } from './gateways/types';
import type { ImageApi } from './imageApi';
import type { SdxlApi } from './sdxlApi';
import type { KandinskyApi } from './kandinskyApi';
import { namedFile } from './genFiles';
import { measure } from './mediaInfo';
import { asBoardCards, boardCardsRequest } from './sheetApi';
import { env } from './env';
import { withHouseStyle } from './ai';
import { setting } from './settings';
import { hourly, trimGenHistory } from './retention';

type Send = (res: any, code: number, body: unknown) => void;

const KEEP = 200;
const REPLY_SYSTEM = `You write one card for a music-video planning board. Reply with the content of the card only: no preamble, no headings, no commentary about the task. Be concrete and visual.`;

/** shared by every instance of this module in the process (vite loads it again when the config restarts) */
interface Shared { jobs: GenJob[]; active: Map<string, AbortController>; loaded: boolean; timer?: NodeJS.Timeout; lanes?: Map<string, Lane> }
/** a gateway's requests: those sent and running, those waiting their turn (Settings → AI → Generation → Requests running at once) */
interface Lane { running: Set<string>; waiting: string[] }
const G = globalThis as { __mvGen?: Map<string, Shared> };

/** a project has generations in flight (it can't be renamed meanwhile) */
export const generating = (project: string) => (G.__mvGen?.get(project)?.active.size ?? 0) > 0;

export function textRequest(spec: GenSpec): TextRequest | undefined {
  if (spec.what !== 'text') return undefined;
  if (spec.skill) return skillRequest(spec.skill, spec.prompt);
  const t = spec.task;
  if (t?.mode === 'cards') {
    const r = boardCardsRequest({ types: t.types, instruction: spec.prompt, count: t.perType, cards: t.cards as any, focus: t.focus, sheet: t.sheet as any });
    return r;
  }
  if (!spec.prompt.trim()) throw new Error('nothing to ask: the prompt is empty');
  return { system: withHouseStyle(REPLY_SYSTEM), user: spec.prompt };
}

/** the JSON a model was asked for, also when it wraps it in words or a code fence */
export function parseCards(text: string) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  let j: any;
  try { j = JSON.parse(text.slice(a, b + 1)); } catch { throw new Error(`the model did not answer with cards: ${text.slice(0, 200)}`); }
  const cards = asBoardCards(Array.isArray(j) ? j : j.cards);
  if (!cards.length) throw new Error('the model answered with no cards');
  return cards as GenCardOut[];
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'out';

export function generateApi(project: string, ai: AiLog, image: ImageApi, opts: { gateways?: Gateway[]; fakeSpeed?: number; sdxl?: SdxlApi; kandinsky?: KandinskyApi } = {}) {
  const file = path.join(project, '_phantasma', 'gen-jobs.json');
  /** generations that fell off the end of that file, one per line */
  const archiveFile = path.join(project, '_phantasma', 'gen-history.jsonl');
  const list: Gateway[] = opts.gateways ?? [
    openaiGateway(project),
    anthropicGateway(project),
    createApimart({
      id: 'apimart', label: 'APIMart', project, base: env('APIMART_BASE_URL', project) || 'https://api.apimart.ai', key: () => env('APIMART_API_KEY', project), fetch: (...a) => fetch(...a), paid: true,
      why: 'set APIMART_API_KEY in phantasma/.env or the project’s .env (apimart.ai/keys)',
      // Settings → AI → Generation → Waiting
      pollMs: (what) => 1000 * (what === 'video' ? setting('gen.pollVideoSecs') : setting('gen.pollSecs')),
    }),
    elevenlabsGateway(project),
    chatgptGateway(project),
    localGateway(project, image),
    ...(opts.sdxl ? [sdxlGateway(opts.sdxl)] : []),
    ...(opts.kandinsky ? [kandinskyGateway(project, opts.kandinsky)] : []),
    fakeGateway(project, opts.fakeSpeed),
  ];
  const gateway = (id: string) => {
    const g = list.find((x) => x.info().id === id);
    if (!g) throw new Error(`no gateway “${id}”`);
    if (!g.info().available) throw new Error(g.info().why ?? `${g.info().label} is not set up`);
    return g;
  };

  const all = (G.__mvGen ??= new Map<string, Shared>());
  let st = all.get(project)!;
  if (!st) all.set(project, (st = { jobs: [], active: new Map(), loaded: false }));
  if (!st.loaded) {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(j)) st.jobs = j.filter((x) => x?.id && x.spec); } catch { /* none yet */ }
    st.loaded = true;
  }

  const write = () => {
    clearTimeout(st.timer);
    st.timer = undefined;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // old finished jobs move to the history file; running ones and those still in the Jobs panel stay
    let over = st.jobs.length - KEEP;
    if (over > 0) {
      const old = new Set(st.jobs.filter((j) => !isGenActive(j) && !j.notice && over-- > 0));
      if (old.size) {
        fs.appendFileSync(archiveFile, [...old].map((j) => `${JSON.stringify(j)}\n`).join(''));
        st.jobs = st.jobs.filter((j) => !old.has(j));
        hourly(project, 'gen-history', trimGenHistory); // lines older than Settings → Project → Storage → Keep says go
      }
    }
    fs.writeFileSync(file + '.tmp', JSON.stringify(st.jobs));
    fs.renameSync(file + '.tmp', file);
  };
  const writeSoon = () => { st.timer ??= setTimeout(write, 1500); };

  /** the history file's jobs, without any that are in the current list again */
  const archived = (): GenJob[] => {
    let lines: string[];
    try { lines = fs.readFileSync(archiveFile, 'utf8').split('\n'); } catch { return []; }
    const out = new Map<string, GenJob>();
    for (const l of lines) try { const j = JSON.parse(l); if (j?.id && j.spec) out.set(j.id, j); } catch { /* an empty or half-written line */ }
    for (const j of st.jobs) out.delete(j.id);
    return [...out.values()];
  };
  const find = (id: string) => st.jobs.find((j) => j.id === id) ?? archived().find((j) => j.id === id);

  /** take ended jobs out of the Jobs panel (the history keeps them); returns which */
  function dismiss(match: (j: GenJob) => boolean = () => true): string[] {
    const gone = st.jobs.filter((j) => j.notice && !isGenActive(j) && match(j));
    for (const j of gone) delete j.notice;
    if (gone.length) write();
    return gone.map((j) => j.id);
  }
  function seen(ids: string[]) {
    let changed = false;
    for (const j of st.jobs) if (isUnreadJob(j) && ids.includes(j.id)) { j.notice = 'seen'; changed = true; }
    if (changed) write();
  }

  const measureAll = async (outputs: JobOutput[]) => {
    for (const o of outputs) if (o.path && !o.info) o.info = await measure(path.join(project, o.path));
  };

  async function history() {
    const list = [...archived(), ...st.jobs];
    // results from before they were measured; a few at a time
    const todo = list.filter((j) => j.status === 'done' && j.outputs?.some((o) => o.path && !o.info));
    let next = 0, found = false;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < todo.length) { const j = todo[next++]; await measureAll(j.outputs); if (st.jobs.includes(j) && j.outputs.some((o) => o.info)) found = true; }
    }));
    if (found) writeSoon();
    return list.sort((a, b) => b.at - a.at).map(genRow);
  }
  /** a job as the editor polls it: without the long parts of its request */
  const view = (j: GenJob): GenJob => ({ ...j, request: undefined, spec: { ...j.spec, task: j.spec.task ? { ...j.spec.task, cards: [], sheet: undefined } : undefined, skill: j.spec.skill ? { ...j.spec.skill, instructions: '' } : undefined } });

  async function modelOf(g: Gateway, what: GenWhat, id: string): Promise<ModelInfo> {
    const m = (await g.models(what, false)).models.find((x) => x.id === id);
    if (!m) throw new Error(`${g.info().label} has no ${what} model “${id}”`);
    return m;
  }

  /** the last time this kind of request had a known price */
  const lastCost = (s: GenSpec) => [...st.jobs].reverse().find((j) => j.status === 'done' && j.cost?.usd !== undefined && j.spec.gateway === s.gateway && j.spec.model === s.model && ['size', 'resolution', 'quality', 'duration', 'n'].every((k) => String(j.spec.params[k] ?? '') === String(s.params[k] ?? '')))?.cost;

  async function quote(g: Gateway, s: GenSpec, m: ModelInfo): Promise<Cost | undefined> {
    const c = await g.quote?.(s, m).catch((e) => ({ note: `no price: ${e.message}` }) as Cost);
    if (c?.usd !== undefined) return c;
    const last = lastCost(s);
    return last ? { ...c, note: `${c?.note ? `${c.note} · ` : ''}last one like this: ${fmtCost({ usd: last.usd })}` } : c;
  }

  async function preview(spec: GenSpec): Promise<Preview> {
    const g = gateway(spec.gateway);
    const m = await modelOf(g, spec.what, spec.model);
    const s = { ...spec, params: cleanParams(m.params, spec.params) };
    let text: TextRequest | undefined, bad: string | undefined;
    try { text = textRequest(s); } catch (e: any) { bad = e.message; text = { system: '', user: s.prompt }; }
    const b = g.build(s, m, text);
    const effective = { ...Object.fromEntries(m.params.filter((p) => p.def !== undefined).map((p) => [p.key, p.def])), ...s.params };
    const shape = s.what === 'text' ? {} : shapeOf(effective);
    return {
      endpoint: b.endpoint, body: b.body, system: b.system, message: b.message, refs: b.refs,
      params: m.params.filter((p) => s.params[p.key] !== undefined || p.def !== undefined).map((p) => ({ key: p.key, label: p.label, sent: s.params[p.key] !== undefined, value: typeof effective[p.key] === 'object' ? JSON.stringify(effective[p.key]) : String(effective[p.key]) })),
      shape,
      cost: await quote(g, s, m),
      expect: s.what === 'video' || s.what === 'image' ? expectedTime([...archived(), ...st.jobs], s, effective) : undefined,
      warnings: [...b.warnings, ...(s.what === 'video' ? durationWarnings(s.prompt, shape.duration) : [])], errors: [...(bad ? [bad] : []), ...b.errors],
    };
  }

  const lane = (gw: string): Lane => {
    const lanes = (st.lanes ??= new Map());
    let l = lanes.get(gw);
    if (!l) lanes.set(gw, (l = { running: new Set(), waiting: [] }));
    return l;
  };
  /** wait until the gateway has a free place (in the order asked); false when the job was stopped meanwhile */
  async function waitTurn(job: GenJob, mine: () => boolean): Promise<boolean> {
    const l = lane(job.spec.gateway);
    l.waiting.push(job.id);
    try {
      for (;;) {
        if (!mine()) return false;
        const max = setting('gen.concurrency'); // 0: no limit (every request starts at once)
        if (!max || (l.running.size < max && l.waiting[0] === job.id)) { l.running.add(job.id); return true; }
        if (job.stage !== 'queued') { job.stage = 'queued'; job.progressDetail = `waiting: ${max} at once at this gateway`; writeSoon(); }
        await new Promise((r) => setTimeout(r, 500));
      }
    } finally {
      const i = l.waiting.indexOf(job.id);
      if (i >= 0) l.waiting.splice(i, 1);
    }
  }

  function start(job: GenJob, g: Gateway, m: ModelInfo, resume?: string[]) {
    const ac = new AbortController();
    st.active.set(job.id, ac);
    const s = job.spec;
    const run = ai.start(s.skill ? `skill-${s.skill.name}` : `gen-${s.what}`, s.gateway, s.model, JSON.stringify(job.request ?? s.params, null, 1), s.prompt);
    /** is this run still the job's: a cancelled one may finish in the background */
    const mine = () => st.active.get(job.id) === ac;
    const ctx: RunCtx = {
      signal: ac.signal,
      progress: (stage, progress, detail) => {
        if (!mine() || job.status !== 'running') return;
        if (stage !== job.stage && !/^writing/.test(stage)) ai.event(run, stage);
        job.stage = stage; job.progress = progress; job.progressDetail = detail;
      },
      log: (msg) => ai.event(run, msg),
      save: (data, ext) => {
        const dir = path.join(project, 'ideas');
        fs.mkdirSync(dir, { recursive: true });
        const e = ext.replace(/[^a-z0-9]/gi, ''), wanted = mediaName(s.name);
        const name = wanted ? namedFile(project, wanted, e, data) : `gen-${slug(s.prompt)}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 8)}.${e}`;
        fs.writeFileSync(path.join(dir, name), data);
        return `ideas/${name}`;
      },
      // even for a cancelled job: the task exists now, and must stay findable
      remote: (ids) => { job.remote = ids; write(); },
    };
    if ((s.what === 'video' || s.what === 'image') && !job.expect) {
      const defs = Object.fromEntries(m.params.filter((p) => p.def !== undefined).map((p) => [p.key, p.def]));
      job.expect = expectedTime([...archived(), ...st.jobs].filter((x) => x !== job), s, defs);
    }
    if (!resume && g.quote) void quote(g, s, m).then((c) => { job.estimate = c; writeSoon(); });
    void (async () => {
      try {
        // a task the gateway already has is only waited on: it takes a place, but never waits for one
        if (resume) lane(s.gateway).running.add(job.id);
        else if (!(await waitTurn(job, mine))) return;
        const text = textRequest(s);
        const r = await g.run(s, m, text, ctx, resume);
        await measureAll(r.outputs);
        if (!mine()) return;
        if (s.what === 'text') {
          run.text = r.text ?? '';
          if (s.skill) {
            const answer = parseSkillReply(r.text ?? '', s.skill);
            if ('questions' in answer) job.questions = answer.questions; else job.cards = answer.cards;
          } else if (s.task?.mode === 'cards') job.cards = parseCards(r.text ?? '');
          else job.outputs = [{ kind: 'text', text: (r.text ?? '').trim() }];
        } else job.outputs = r.outputs;
        job.cost = r.cost; job.usage = r.usage; run.usage = r.usage;
        job.status = 'done'; job.stage = 'done'; job.progress = 1; job.progressDetail = undefined; job.error = undefined;
        // the board it was told about is only needed to send it again, and it did arrive
        if (s.task) job.spec = { ...s, task: { ...s.task, cards: [], sheet: undefined } };
        ai.finish(run);
      } catch (e: any) {
        if (!mine()) return;
        job.status = 'error'; job.stage = 'failed'; job.error = String(e?.message ?? e).slice(0, 800);
        ai.finish(run, e);
      } finally {
        lane(s.gateway).running.delete(job.id);
        if (mine()) { job.endedAt = Date.now(); st.active.delete(job.id); }
        write();
      }
    })();
  }

  async function submit(spec: GenSpec, count: number): Promise<GenJob[]> {
    const g = gateway(spec.gateway);
    const m = await modelOf(g, spec.what, spec.model);
    const clean = { ...spec, params: cleanParams(m.params, spec.params) };
    const built = g.build(clean, m, textRequest(clean));
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const out: GenJob[] = [];
    // Settings → AI → Generation → Requests at most per click
    for (let k = 0; k < Math.max(1, Math.min(setting('gen.maxPerClick'), Math.floor(count) || 1)); k++) {
      // variations of a fixed seed count up from it
      const params = k && clean.params.seed !== undefined ? { ...clean.params, seed: Number(clean.params.seed) + k } : clean.params;
      const job: GenJob = { id: `g${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at: Date.now(), spec: { ...clean, params }, status: 'running', stage: 'starting', notice: 'new', outputs: [], endpoint: built.endpoint, request: { ...built.body, ...(params.seed !== clean.params.seed ? { seed: Number(params.seed) } : {}) } };
      st.jobs.push(job);
      out.push(job);
      start(job, g, m);
    }
    write();
    return out;
  }

  function cancel(id: string) {
    const job = find(id);
    if (!job || job.status !== 'running') return false;
    const ac = st.active.get(id);
    st.active.delete(id);
    ac?.abort();
    lane(job.spec.gateway).running.delete(id); // its place is free at once
    const paid = list.find((x) => x.info().id === job.spec.gateway)?.info().paid;
    job.error = job.spec.gateway === 'chatgpt' ? 'stopped — “check again” puts it back in the queue for ChatGPT' : job.remote ? 'stopped here — the gateway may still finish the task and charge it; “check again” fetches the result' : paid ? 'stopped — a request already sent may still be charged' : 'stopped';
    job.status = 'cancelled'; job.stage = 'cancelled'; job.endedAt = Date.now();
    if (job.notice) job.notice = 'seen'; // stopped by hand: nothing to be told about
    write();
    return true;
  }

  /** wait again for tasks the gateway already has (nothing new is submitted) */
  async function recheck(id: string) {
    const job = find(id);
    if (!job?.remote?.length) throw new Error('there is no task at the gateway to check on');
    if (job.status === 'running') return job;
    const g = gateway(job.spec.gateway);
    const m = await modelOf(g, job.spec.what, job.spec.model);
    if (!st.jobs.includes(job)) st.jobs.push(job); // back from the history file
    job.status = 'running'; job.stage = 'checking'; job.progressDetail = undefined; job.error = undefined; job.endedAt = undefined; job.notice = 'new';
    start(job, g, m, job.remote);
    write();
    return job;
  }

  // a job started before the panel listed generations: it shows there too
  for (const job of st.jobs) if (isGenActive(job)) job.notice ??= 'new';

  // pick up what was running when the editor stopped
  for (const job of st.jobs.filter((j) => j.status === 'running' && !st.active.has(j.id))) {
    const lost = (why: string) => { job.status = 'error'; job.stage = 'failed'; job.error = why; job.endedAt = Date.now(); writeSoon(); };
    if (!job.remote?.length) { lost('the editor restarted before an answer came back — if the gateway got the request it may have been charged'); continue; }
    st.active.set(job.id, new AbortController()); // claimed while the model list loads
    void (async () => {
      try { const g = gateway(job.spec.gateway); start(job, g, await modelOf(g, job.spec.what, job.spec.model), job.remote); }
      catch (e: any) { st.active.delete(job.id); lost(`couldn’t pick the task up again: ${e.message} — “check again” retries`); }
    })();
  }

  const handler = async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const p = url.pathname.replace('/api/generate/', '');
    const q = (k: string) => url.searchParams.get(k) ?? '';
    try {
      if (req.method === 'GET') {
        if (p === 'gateways') send(res, 200, { gateways: list.map((g) => g.info()) });
        else if (p === 'models') send(res, 200, await gateway(q('gateway')).models(q('what') as GenWhat, q('refresh') === '1'));
        else if (p === 'balance') send(res, 200, { text: await gateway(q('gateway') as GatewayId).balance?.() });
        else if (p === 'prices') {
          const g = gateway(q('gateway'));
          send(res, 200, g.prices ? await g.prices((await g.models(q('what') as GenWhat, false)).models.map((m) => m.id)) : { prices: {}, pending: 0 });
        }
        else if (p === 'inbox') send(res, 200, { jobs: st.jobs.filter((j) => j.notice).map(genRow) });
        else if (p === 'history') send(res, 200, { jobs: await history() });
        else if (p === 'job') { const j = find(q('id')); send(res, j ? 200 : 404, j ?? { error: 'no such generation' }); }
        else send(res, 404, { error: 'unknown endpoint' });
        return true;
      }
      const b = await body();
      if (p === 'preview') send(res, 200, await preview(b.spec));
      else if (p === 'submit') send(res, 200, { jobs: (await submit(b.spec, b.count)).map(view) });
      else if (p === 'jobs') send(res, 200, { jobs: (Array.isArray(b.ids) ? b.ids : []).map((id: string) => find(id)).filter(Boolean).map((j: GenJob) => view(j)) });
      else if (p === 'cancel') send(res, 200, { ok: cancel(String(b.id)) });
      else if (p === 'recheck') send(res, 200, { job: view(await recheck(String(b.id))) });
      else if (p === 'retry') {
        const j = find(String(b.id));
        if (!j) throw new Error('that generation is no longer in the list');
        const sent = await submit(j.spec, 1);
        dismiss((x) => x.id === j.id); // the new one takes its place
        send(res, 200, { jobs: sent.map(view) });
      } else if (p === 'seen') { seen(Array.isArray(b.ids) ? b.ids : []); send(res, 200, { ok: true }); }
      else if (p === 'dismiss') send(res, 200, { ids: dismiss(Array.isArray(b.ids) ? (j) => b.ids.includes(j.id) : undefined) });
      else if (p === 'viewed') send(res, 200, { ids: dismiss((j) => !!j.outputs?.some((o) => !!o.path && o.path === b.path)) });
      else send(res, 404, { error: 'unknown endpoint' });
    } catch (e: any) { send(res, 400, { error: String(e?.message ?? e) }); }
    return true;
  };
  return Object.assign(handler, { preview, submit, cancel, recheck, dismiss, seen, history, job: find });
}
