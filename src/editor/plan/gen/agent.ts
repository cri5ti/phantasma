// Generation for outside agents (MCP): what the models can do, what was made before, and PROPOSED requests. An agent
// can never start a generation: `prepareGeneration` builds the request the way the Generate bar does and puts it on
// the board as a proposal card (proposal.ts), with its review open; only the person sends it (on the card or in the
// review), or discards it. Closing the review keeps the card, to decide later. Every generation sent is back in
// `plan_list_generations`. The specs are in core/planTools.ts; the tools in plan/tools.ts call these.
import { badRoles, composeRequest, cleanParams, mediaName, voiceCards, voicesIn, costShown, fmtCost, genRow, mediaOf, refName, refNumbersOf, rejectedIn, sizeText, timesCost, type GatewayInfo, type GenRow, type GenSpec, type GenWhat, type ModelInfo, type ParamSpec, type RefRole, ROLE_LABEL } from '../../../core/gen';
import { priceAt, priceWant, withKnownChoices, type PriceInfo } from '../../../core/genPrice';
import { boardCards, withFootage } from '../../../core/plan';
import { str, type AgentResult, type ToolCtx } from '../../agentTools';
import { chimeRequest } from '../../chime';
import { getSetting } from '../../settingsStore';
import { store } from '../../store';
import { pl } from '../state';
import { fetchGateways, fetchHistory, fetchJob, fetchModels, fetchPreview, fetchPrices } from './api';
import { blockLength, blockOf } from './block';
import { batch } from './batch';
import { newTicket, ticketOf } from './outcome';
import { propose } from './proposal';
import { span, waitForOutcome, waitOf } from './wait';
import { gen, pickGateway, withShape } from './state';
import { confirmUnapproved, unapprovedAmong } from './verdict';
import { readWish, wishText } from './wish';
import { cardsOfJob } from './watch';

const WHATS: GenWhat[] = ['image', 'video', 'audio'];
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, ' ').trim();
const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const asWhat = (v: unknown): GenWhat | undefined => { const w = str(v).trim().toLowerCase(); return w === 'text' ? undefined : WHATS.find((x) => x === w); };
const money = (c: Parameters<typeof fmtCost>[0]) => fmtCost(c) || 'unknown';

// ---- what the models can do ------------------------------------------------------------------------------------------

const paramLine = (p: ParamSpec) => {
  const range = p.options?.length ? `one of ${p.options.join(' | ')}${p.custom ? ' (or a typed value)' : ''}` : p.min !== undefined || p.max !== undefined ? `${p.min ?? ''}…${p.max ?? ''}` : '';
  const def = p.def !== undefined ? `default ${JSON.stringify(p.def)}` : p.init !== undefined ? `starts at ${JSON.stringify(p.init)}` : '';
  return `  - ${p.key} (${p.type}${p.required ? ', required' : ''}): ${[p.label !== p.key ? p.label : '', range, def, p.hint ?? ''].filter(Boolean).join(' · ')}`;
};
/** the references a model takes, each use once (a model may list a slot twice, for two request fields) */
const slotsOf = (m: ModelInfo) => {
  const by = new Map<string, { role: string; media: string; max: number }>();
  for (const s of m.slots) { const k = `${s.role}:${s.media}`; const had = by.get(k); by.set(k, { role: s.role, media: s.media, max: Math.max(had?.max ?? 0, s.max) }); }
  return [...by.values()];
};
const slotsText = (m: ModelInfo) => slotsOf(m).map((s) => `${s.role}${s.max > 1 ? `×${s.max}` : ''} (${s.media})`).join(', ') || 'no references';

function priceText(m: ModelInfo, p: PriceInfo | null | undefined): string {
  if (!p) return '';
  const a = priceAt(p, priceWant(m.what, {}));
  return a ? `${a.perM ? `$${a.perM.input}/$${a.perM.output} per 1M tokens` : `$${+a.usd!.toFixed(3)}`}${a.perM ? '' : ` for ${a.spec}`}` : '';
}

export async function modelsTool(x: Record<string, unknown>): Promise<AgentResult> {
  const only = x.what ? asWhat(x.what) : undefined;
  if (x.what && !only) throw new Error('what is "image", "video" or "audio"');
  const gateways = await fetchGateways();
  const wantGw = str(x.gateway).trim();
  const wantModel = str(x.model).trim().toLowerCase();
  const out: string[] = [];
  for (const g of gateways) {
    if (wantGw && g.id !== wantGw) continue;
    for (const what of (only ? [only] : WHATS).filter((w) => g.whats.includes(w))) {
      const head = `## ${g.id} · ${what} — ${g.label}: ${g.available ? (g.paid ? 'PAID: every request costs money' : 'free') : `not set up (${g.why ?? 'unavailable'})`}`;
      if (!g.available) { out.push(head); continue; }
      const [list, prices] = await Promise.all([fetchModels(g.id, what), g.priced ? fetchPrices(g.id, what).catch(() => null) : null]);
      const models = list.models.filter((m) => !wantModel || m.id.toLowerCase() === wantModel);
      if (wantModel && !models.length) continue;
      out.push(head + (list.warning ? `\n(${list.warning})` : '') + (prices?.pending ? '\n(prices are still loading: ask again in a moment)' : ''));
      for (const m of models) {
        const price = priceText(m, prices?.prices[m.id]);
        if (wantModel) {
          out.push(`### ${m.id} — ${m.label}${m.owner ? ` (${m.owner})` : ''}\n${[m.tags?.join(', '), m.note, m.manual, m.docs && `reference: ${m.docs}`, price && `list price ${price}`].filter(Boolean).join(' · ')}\nreferences: ${slotsOf(m).length ? slotsOf(m).map((s) => `${s.role} ${s.media} ×${s.max}`).join('; ') : 'none'}${m.tagStyle === 'angle' ? '\nprompt tags: <<<image_1>>> (not @Image1)' : ''}\nparameters:\n${m.params.map(paramLine).join('\n')}`);
        } else {
          out.push(`- ${m.id} — ${m.label}${m.tags?.length ? ` [${m.tags.join(', ')}]` : ''}${price ? ` · ${price}` : ''} · takes ${slotsText(m)}${m.note ? ` · ${clip(one(m.note), 90)}` : ''}`);
        }
      }
    }
  }
  if (!out.length) throw new Error(wantModel ? `no model "${wantModel}"${wantGw ? ` on ${wantGw}` : ''} (list without model to see them)` : 'no such gateway or kind');
  const tail = wantModel ? '' : '\nAsk with model: "<id>" for one model\'s parameters (names, choices, ranges) and what each reference may be used as. Prices are the gateway\'s list prices at 720p / 5 s (video) or 1K (pictures).';
  return { content: out.join('\n') + tail, summary: 'listed generation models' };
}

// ---- what was made before --------------------------------------------------------------------------------------------

const resultPaths = (r: Pick<GenRow, 'outputs'>) => r.outputs.flatMap((o) => (o.path ? [o.path] : []));

function rowLine(r: GenRow): string {
  const cost = costShown(r);
  const on = cardsOfJob(store.state.project, r.id);
  const size = sizeText(r);
  return `[${r.id}] ${when(r.at)} · ${r.what} · ${r.gateway}/${r.model} · ${r.status}${r.status === 'running' || r.status === 'queued' ? ` (${r.stage})` : ''}${size ? ` · ${size}` : ''}${cost ? ` · ${money(cost)}${cost === r.estimate ? ' est.' : ''}` : ''}\n    "${clip(one(r.title), 160)}"${resultPaths(r).length ? `\n    → ${resultPaths(r).join(', ')}` : ''}${on ? `\n    card [${on.card}] on board ${on.board}` : ''}${r.error ? `\n    error: ${clip(one(r.error), 200)}` : ''}`;
}

export async function historyTool(x: Record<string, unknown>): Promise<AgentResult> {
  const what = x.what ? asWhat(x.what) ?? (str(x.what) === 'text' ? 'text' : undefined) : undefined;
  const status = str(x.status).trim();
  const q = str(x.search).trim().toLowerCase();
  const model = str(x.model).trim().toLowerCase();
  const limit = Math.max(1, Math.min(60, Math.floor(Number(x.limit)) || 15));
  const all = (await fetchHistory()).filter((r) => r.what !== 'text' || what === 'text' || !what);
  const rows = all
    .filter((r) => (!what || r.what === what) && (!status || r.status === status) && (!model || r.model.toLowerCase().includes(model)) && (!q || r.title.toLowerCase().includes(q)))
    .sort((a, b) => b.at - a.at);
  if (!rows.length) return { content: all.length ? 'nothing matches that filter' : 'nothing has been generated in this project yet' };
  const shown = rows.slice(0, limit);
  const spent = rows.reduce((n, r) => n + (r.cost?.usd ?? 0), 0);
  return {
    content: `${rows.length} generation(s), newest first${rows.length > shown.length ? ` (showing ${shown.length}; limit raises it)` : ''}${spent ? ` · $${spent.toFixed(2)} spent on these` : ''}:\n${shown.map(rowLine).join('\n')}\nget_generation shows one in full (its request, parameters and pictures).`,
    summary: `listed ${shown.length} generation(s)`,
  };
}

export async function jobTool(x: Record<string, unknown>): Promise<AgentResult> {
  const id = str(x.id).trim();
  if (!id) throw new Error('no id');
  const j = await fetchJob(id).catch(() => { throw new Error(`no generation [${id}] (plan_list_generations has them)`); });
  const r = genRow(j);
  const s = j.spec;
  const params = Object.entries(s.params ?? {}).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ');
  const paths = resultPaths(r);
  const lines = [
    rowLine(r),
    `prompt as written: ${s.template || '(none)'}`,
    ...(s.prompt && s.prompt !== s.template ? [`prompt as sent: ${s.prompt}`] : []),
    `parameters: ${params || 'none set (the model\'s defaults)'}`,
    ...(s.refs.length ? [`references: ${s.refs.map((q) => `${q.src} (${ROLE_LABEL[q.role]}, from ${q.from})`).join('; ')}`] : []),
    ...(j.endpoint ? [`endpoint: ${j.endpoint}`] : []),
    ...(j.outputs.some((o) => o.info) ? [`measured: ${j.outputs.map((o) => [o.info?.width && `${o.info.width}×${o.info.height}`, o.info?.seconds && `${o.info.seconds.toFixed(1)} s`, o.info?.bytes && `${Math.round(o.info.bytes / 1024)} KB`].filter(Boolean).join(' ')).join(' | ')}`] : []),
  ];
  return { content: lines.join('\n'), images: paths.filter((p) => mediaOf(p) === 'image').slice(0, 4), summary: `read generation ${id}` };
}

// ---- a prepared generation ---------------------------------------------------------------------------------------------

const ROLES = Object.keys(ROLE_LABEL) as RefRole[];

function checkParams(m: ModelInfo, given: Record<string, unknown>) {
  const known = new Map(m.params.map((p) => [p.key, p]));
  for (const [k, v] of Object.entries(given)) {
    const p = known.get(k);
    if (!p) throw new Error(`${m.id} has no parameter "${k}" (it has: ${[...known.keys()].join(', ') || 'none'}; plan_list_generation_models with model: "${m.id}" describes them)`);
    if (p.type === 'enum' && p.options?.length && !p.options.map(String).includes(String(v))) throw new Error(`parameter ${k} of ${m.id} is one of ${p.options.join(' | ')}, not ${JSON.stringify(v)}`);
    if ((p.type === 'int' || p.type === 'number') && v !== null && v !== '') {
      const n = Number(v);
      if (!Number.isFinite(n) || (p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max)) throw new Error(`parameter ${k} of ${m.id} is ${p.min ?? ''}…${p.max ?? ''}, not ${JSON.stringify(v)}`);
    }
  }
}

/** one request, built the way the Generate bar builds it: nothing is changed in the editor, nothing sent */
async function buildRequest(x: Record<string, unknown>, boardId: string, what: GenWhat) {
  const prompt = str(x.prompt).trim();
  if (!prompt) throw new Error('no prompt');
  const s = gen.get().s;

  const gateways = await fetchGateways();
  const offered = gateways.filter((g) => g.whats.includes(what));
  const wantGw = str(x.gateway).trim();
  // nothing named: what the bar would use (Settings → AI → Generation, else the free mock)
  const gw: GatewayInfo | undefined = wantGw ? offered.find((g) => g.id === wantGw) : pickGateway(offered, what);
  if (!gw) throw new Error(`no gateway${wantGw ? ` "${wantGw}"` : ''} makes ${what}s (${offered.map((g) => g.id).join(', ') || 'none'})`);
  if (!gw.available) throw new Error(`${gw.label} is not set up: ${gw.why ?? 'unavailable'}`);

  const listKey = `${gw.id}:${what}`;
  const { models } = await fetchModels(gw.id, what);
  const wantModel = str(x.model).trim().toLowerCase();
  const fav = Array.isArray(s.fav[gw.id]) ? s.fav[gw.id] : [];
  const model = wantModel
    ? models.find((m) => m.id.toLowerCase() === wantModel)
    : models.find((m) => m.id === s.model[listKey]) ?? models.find((m) => fav.includes(m.id)) ?? models[0];
  if (!model) throw new Error(`${wantModel ? `no model "${wantModel}"` : 'no model'} on ${gw.id} for ${what}s${models.length ? ` (${models.slice(0, 30).map((m) => m.id).join(', ')})` : ''}`);

  const given = x.params && typeof x.params === 'object' && !Array.isArray(x.params) ? (x.params as Record<string, unknown>) : {};
  checkParams(model, given);
  const pkey = `${listKey}:${model.id}`;
  // the default shape (Settings → Project → Generation) where neither the agent nor the person chose one
  const values: Record<string, unknown> = withShape(model.params, { ...s.params[pkey], ...given });

  const roles: Record<string, RefRole> = { ...gen.get().d.roles };
  const asked = Object.entries(x.roles && typeof x.roles === 'object' ? (x.roles as Record<string, unknown>) : {}).map(([src, role]) => [src.trim().replace(/^\/+/, ''), role] as const);
  for (const [src, role] of asked) {
    if (!ROLES.includes(role as RefRole)) throw new Error(`role of ${src} is one of ${ROLES.join(' | ')}`);
    roles[src] = role as RefRole;
  }

  const project = withFootage(store.state.project, store.state.media);
  const here = boardCards(project, boardId) ?? [];
  const sel = Array.isArray(x.select) ? (x.select as unknown[]).map(str) : pl.get().sel;
  for (const id of sel) if (!here.some((c) => c.id === id)) throw new Error(`no card [${id}] on this board`);
  const n = Math.max(1, Math.min(getSetting('gen.maxPerClick'), Math.floor(Number(x.count)) || 1)); // Settings → AI → Generation
  const wish = readWish(x, boardId);

  // a video made inside a block is as long as the block, unless the agent names a length (the bar does the same:
  // block.ts), so what is reported is what the bar will show
  const lengthKey = model.params.find((p) => p.key === 'duration' || p.key === 'seconds')?.key;
  const named = lengthKey !== undefined && given[lengthKey] !== undefined;
  let fitted: { key: string; value: unknown; secs: number } | undefined;
  if (what === 'video' && !named) {
    const block = blockOf(project.plan, project.duration, here, sel);
    const prices = gw.priced ? await fetchPrices(gw.id, what).catch(() => null) : null;
    const f = blockLength(withKnownChoices(model, prices?.prices[model.id]).params, block);
    if (f && block) { fitted = { ...f, secs: block.secs }; values[f.key] = f.value; }
  }
  const params = cleanParams(model.params, values);

  const r = composeRequest(prompt, { project: { plan: project.plan }, boardId, selected: sel, reindex: s.reindex, tagStyle: model.tagStyle, spoken: what === 'audio' }, model.slots, roles);
  // a use for a picture that is not in the request, or that the model has no place for, would be dropped without a word
  const wrong = badRoles(asked as (readonly [string, RefRole])[], r.refs, model.slots, model.id);
  if (wrong) throw new Error(wrong);
  const name = mediaName(x.name);
  const spec: GenSpec = { what, gateway: gw.id, model: model.id, prompt: r.text, template: prompt, refs: r.refs, params, from: { board: boardId, cards: sel, named: r.direct, used: r.usedCards }, ...(name ? { name } : {}), invalid: [...new Set(r.invalid.map((i) => i.token))], tagStyle: model.tagStyle, ...(what === 'audio' ? { voices: voicesIn(r.text, voiceCards(project, boardId)) } : {}) };
  const rejected = rejectedIn(project, spec);
  // generated cards the person has not approved (and any they rejected) are only used as references once the person has said so
  if (x.use_unapproved !== true) {
    const bad = unapprovedAmong([...r.usedCards.map((u) => ({ board: u.board, id: u.card })), ...rejected.map((q) => ({ board: q.board, id: q.card }))], r.refs.map((q) => q.src));
    if (bad.length) throw confirmUnapproved(bad);
  }
  const pv = await fetchPreview(spec);
  return { rejected, what, prompt, gw, model, listKey, pkey, values, roles, sel, n, r, spec, pv, named: !!wantGw, lengthNamed: named, fitted, wish };
}
type Built = Awaited<ReturnType<typeof buildRequest>>;

/** what the agent is told about a request */
function describe(b: Built): string[] {
  const { what, gw, model, n, r, pv, prompt } = b;
  const numbers = refNumbersOf(r.refs);
  const sent = pv.params.filter((p) => p.sent);
  const total = timesCost(pv.cost, n);
  return [
    `${gw.id} (${gw.paid ? 'PAID' : 'free'}) · ${model.id} · ${what}${n > 1 ? ` × ${n}` : ''}`,
    b.spec.name ? `file name: ${b.spec.name} (with a few extra characters if that is taken)` : 'file name: none given, so it is called after the prompt. Next time pass name (short and telling, e.g. scene2-shot3-wide): it keeps the media organised',
    `cost: ${total ? `${money(total)}${total.estimated ? ' (estimate)' : ''}` : (pv.cost?.note ?? 'no price known')}`,
    `expected time once sent: ${pv.expect ? `about ${span(pv.expect.ms)}${n > 1 ? ' (the requests run side by side)' : ''}, from ${pv.expect.n} earlier ${what}${pv.expect.n === 1 ? '' : 's'} like it` : 'unknown (none like it was made yet)'}`,
    `prompt as written: ${prompt}`,
    `message the model gets: ${pv.message}`,
    ...(r.refs.length ? [`references:\n${r.refs.map((q) => `  - ${q.src} → ${refName(q, numbers, model.tagStyle)} (${ROLE_LABEL[q.role]}${q.role === 'off' ? '' : `, ${mediaOf(q.src)}`}) from ${q.from}`).join('\n')}`] : []),
    `parameters: ${sent.length ? sent.map((p) => `${p.key}=${p.value}`).join(', ') : 'none (the model\'s defaults)'}`,
    ...(pv.shape.aspect || pv.shape.resolution || pv.shape.duration || pv.shape.width ? [`shape: ${[pv.shape.width && `${pv.shape.width}×${pv.shape.height}`, pv.shape.aspect, pv.shape.resolution, pv.shape.duration && `${pv.shape.duration} s`].filter(Boolean).join(' · ')}`] : []),
    ...pv.errors.map((e) => `ERROR (it cannot be sent as it is): ${e}`),
    ...r.invalid.map((i) => `UNRESOLVED: ${i.why}`),
    ...b.rejected.map((q) => `REJECTED REFERENCE (shown to the person in red): ${q.why}`),
    ...pv.warnings.map((w) => `warning: ${w}`),
  ];
}
const refPictures = (b: Built) => b.r.refs.filter((q) => q.role !== 'off' && mediaOf(q.src) === 'image').map((q) => q.src);

export async function prepareGeneration(x: Record<string, unknown>, boardId: string, ctx?: ToolCtx): Promise<AgentResult> {
  const waitSecs = waitOf(x.wait);
  const what = asWhat(x.what);
  if (!what) throw new Error('what is "image", "video" or "audio"');
  const b = await buildRequest(x, boardId, what);
  const { gw, pv } = b;
  const [{ ticket, card }] = putProposals([b], boardId, `${actorName()} proposed a ${what} generation`);
  const total = timesCost(pv.cost, b.n);
  const request = [
    ...describe(b),
    `card: [${card}] on board "${boardId}"${b.wish ? ` (${wishText(b.wish)})` : ''}`,
    ...(b.fitted ? [`length: no ${b.fitted.key} was given, so the clip is as long as the block it is made in (${+b.fitted.secs.toFixed(1)} s of the song → ${b.fitted.key}=${b.fitted.value}). Pass ${b.fitted.key} to choose another.`] : []),
    ...(!b.named ? [`(gateway not named: ${gw.id} is what the editor was set to${gw.id === 'fake' ? ' — the free mock, which makes placeholder pictures' : ''})`] : []),
  ];
  const images = refPictures(b).slice(0, 4);
  return afterPrepare([ticket], waitSecs, ctx, request, images, `proposed a ${what} generation for you to confirm`,
    `PROPOSED as request ${ticket}, NOT SENT YET${gw.paid ? ` (paid${total ? `: ${money(total)}` : ''})` : ''}. It waits on card [${card}] on board "${boardId}", and its review is open in the editor; the person sends it (on the card or in the review) or discards it — you cannot. Closing the review keeps the card, to decide later.`);
}

/** who is acting (the label on the board's undo history) */
const actorName = () => 'Agent';

/** the built requests as proposal cards (each with its ticket), and the review open on them: added to the one already
 *  open on this board, so proposals made one after the other are reviewed together */
function putProposals(built: Built[], boardId: string, label: string): { ticket: string; card: string }[] {
  const tickets = built.map((b) => newTicket({ via: 'batch', what: b.what, board: boardId, prompt: b.prompt, count: b.n, paid: !!b.gw.paid, expect: b.pv.expect }));
  const cards = propose(boardId, built.map((b, i) => ({ spec: b.spec, preview: b.pv, count: b.n, gateway: b.gw.label, paid: !!b.gw.paid, ticket: tickets[i].id, wish: b.wish })), label);
  if (store.state.mode !== 'plan') store.set({ mode: 'plan' });
  pl.open(boardId);
  const items = built.map((b, i) => ({ card: cards[i], ticket: tickets[i].id, spec: b.spec, preview: b.pv, count: b.n, gateway: b.gw.label, paid: !!b.gw.paid, nowhere: b.r.invalid.map((v) => v.why), status: 'ready' as const }));
  const open = batch.get();
  if (open?.board === boardId) { batch.add(items); } else batch.open({ board: boardId, items });
  chimeRequest();
  return tickets.map((t, i) => ({ ticket: t.id, card: cards[i] }));
}

/** how long a request is expected to take once sent */
const ticketEta = (id: string) => { const k = ticketOf(id)?.expect; return k ? `about ${span(k.ms)} once the person has confirmed (from ${k.n} earlier like it)` : ''; };

/** what a prepare tool answers: at once (wait 0), or when the person has decided and the generations have ended — or when `wait` runs out */
async function afterPrepare(ids: string[], waitSecs: number, ctx: ToolCtx | undefined, request: string[], images: string[], summary: string, intro: string): Promise<AgentResult> {
  const eta = ids.map((id) => ticketEta(id)).find(Boolean);
  const note = `${intro} A person is involved and generation takes a while${eta ? `: ${eta}` : ' (no estimate: none like it was made yet)'}.`;
  if (waitSecs === 0) {
    return { content: [note, `Ids: ${JSON.stringify(ids)}. Call plan_wait_generations with them to wait for the outcome (DONE, FAILED or CANCELLED).`, '', ...request].join('\n'), images, summary };
  }
  ctx?.progress?.(note);
  const r = await waitForOutcome(ids, waitSecs, ctx, request);
  return { ...r, images: [...(r.images ?? []), ...images].slice(0, 4), summary: r.summary === 'generation finished' ? 'generation finished' : summary };
}

/** items in one batch at most (Settings → AI → Agents & MCP) */
const maxBatch = () => getSetting('mcp.batchMax');
/** "PICTURE", "VIDEO" or "PICTURE AND VIDEO": what a batch holds */
const kinds = (bs: Built[]) => [...new Set(bs.map((b) => (b.what === 'video' ? 'VIDEO' : b.what === 'audio' ? 'AUDIO' : 'PICTURE')))].join(' AND ');

/** several requests at once (pictures and / or videos): each is built exactly as plan_prepare_generation builds one (the same parameters, the
 *  same references and roles, the same checks), none is sent; the editor shows them as tabs of one dialog, where each
 *  can be confirmed by itself or all together. Top-level gateway / model / params are what each item starts from. */
export async function prepareBatch(x: Record<string, unknown>, boardId: string, ctx?: ToolCtx): Promise<AgentResult> {
  const waitSecs = waitOf(x.wait);
  const items = Array.isArray(x.items) ? (x.items as unknown[]) : [];
  if (!items.length) throw new Error('items is empty: give at least one { prompt, … }');
  if (items.length > maxBatch()) throw new Error(`at most ${maxBatch()} items at once (${items.length} given)`);
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const base = obj(x.params);
  const built: Built[] = [];
  // all or nothing: one bad item stops the batch before anything is shown
  for (const [i, it] of items.entries()) {
    const item = obj(it);
    const what = asWhat(item.what);
    if (!what) throw new Error(`item ${i + 1}: what is required: "image", "video" or "audio"`);
    const merged = { gateway: x.gateway, model: x.model, use_unapproved: x.use_unapproved, after: x.after ?? x.near, block: x.block, ...item, params: { ...base, ...obj(item.params) } };
    try { built.push(await buildRequest(merged, boardId, what)); } catch (e) { throw new Error(`item ${i + 1}: ${e instanceof Error ? e.message : e}`); }
  }

  const made = putProposals(built, boardId, `${actorName()} proposed ${built.length} generations`);
  const tickets = made.map((m) => ({ id: m.ticket }));

  const paid = built.some((b) => b.gw.paid);
  const usd = built.reduce((t, b) => t + (timesCost(b.pv.cost, b.n)?.usd ?? 0), 0);
  const eleven = built.reduce((t, b) => t + (timesCost(b.pv.cost, b.n)?.elevenCredits ?? 0), 0);
  const all = [usd ? `$${usd.toFixed(2)}` : '', eleven ? `${eleven.toLocaleString('en')} ElevenLabs credits` : ''].filter(Boolean).join(' + ');
  const request = [
    ...(paid ? [`PAID: ${all ? `about ${all} for all of them` : 'no total price known'}`] : []),
    ...built.flatMap((b, i) => [`--- ${i + 1} of ${built.length} (request ${tickets[i].id}, card [${made[i].card}])`, ...describe(b), ...(b.wish ? [`placement: ${wishText(b.wish)}`] : [])]),
  ];
  const images = built.flatMap(refPictures).slice(0, 4);
  return afterPrepare(tickets.map((k) => k.id), waitSecs, ctx, request, images, `prepared ${built.length} ${kinds(built).toLowerCase()} generations for you to confirm`,
    `PROPOSED ${built.length} ${kinds(built)} REQUESTS, NOT SENT YET (ids ${tickets.map((k) => k.id).join(', ')}). Each waits on a proposal card of its own on board "${boardId}" (cards ${made.map((m) => `[${m.card}]`).join(', ')}), and the editor shows them as tabs of one review; the person sends each one, or all at once, or discards them (you cannot). Closing the review keeps the cards, to decide later. Each ends as DONE, FAILED or CANCELLED (discarded).`);
}
