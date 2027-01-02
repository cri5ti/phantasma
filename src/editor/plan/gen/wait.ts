// Waiting for what became of the requests an agent prepared (MCP): the call stays open while the person confirms them in
// the editor and while the jobs run, and answers with the outcome of each — DONE, FAILED or CANCELLED — or, when its time
// is up, with where things stand and how long they are expected to take, so the agent can wait again (plan_wait_generations).
import { clockProgress, costShown, fmtCost, genRow, sizeText, type GenJob } from '../../../core/gen';
import { str, type AgentResult, type ToolCtx } from '../../agentTools';
import { getSetting } from '../../settingsStore';
import { fetchJobs } from './api';
import { allTickets, subscribeTickets, ticketCancel, ticketOf, type Ticket } from './outcome';
import { cardById } from './watch';

// Settings → AI → Agents & MCP: how long a call waits when not told, and at most
const maxWait = () => getSetting('mcp.waitMax');

/** seconds the call may wait: `wait` as given (0 = do not wait), clamped */
export function waitOf(v: unknown): number {
  if (v === undefined || v === null || v === '') return Math.min(getSetting('mcp.waitDefault'), maxWait());
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('wait is a number of seconds (0 = answer at once)');
  return Math.max(0, Math.min(maxWait(), Math.round(n)));
}

export const span = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 6000) / 10} min`);
const money = (c: Parameters<typeof fmtCost>[0]) => fmtCost(c) || 'unknown';

interface Target { id: string; ticket?: Ticket; jobs: string[] }

/** a request id (from a prepare answer) or a generation id */
function targetOf(id: string): Target {
  const t = ticketOf(id);
  return t ? { id, ticket: t, jobs: t.jobs } : { id, jobs: [id] };
}

function jobLine(j: GenJob, card?: string): { line: string; active: boolean } {
  const r = genRow(j);
  const what = `${j.spec.what} · ${j.spec.gateway}/${j.spec.model}`;
  const on = card ? ` · card [${card}] on the board` : '';
  if (j.status === 'done') {
    const files = r.outputs.filter((o) => o.path).map((o) => `${o.path}${o.info ? ` (${[o.info.width && `${o.info.width}×${o.info.height}`, o.info.seconds && `${o.info.seconds.toFixed(1)} s`].filter(Boolean).join(', ')})` : ''}`);
    const cost = costShown(r);
    return { active: false, line: `[${j.id}] DONE · ${what} · took ${span((j.endedAt ?? Date.now()) - j.at)}${cost ? ` · ${money(cost)}` : ''}${sizeText(r) ? ` · ${sizeText(r)}` : ''}\n    result: ${files.join(', ') || '(no file)'}${on}` };
  }
  if (j.status === 'error') return { active: false, line: `[${j.id}] FAILED · ${what}\n    error: ${j.error ?? 'unknown'}${on}` };
  if (j.status === 'cancelled') return { active: false, line: `[${j.id}] CANCELLED · ${what} · stopped before it finished${on}` };
  const elapsed = Date.now() - j.at;
  const clock = j.expect ? clockProgress(j.expect, elapsed) : null;
  const left = clock ? (clock.leftMs !== null ? `about ${span(clock.leftMs)} left (${j.expect!.n} earlier like it took ~${span(j.expect!.ms)})` : `taking longer than the usual ~${span(j.expect!.ms)}`) : 'no estimate';
  const pct = j.progress !== undefined ? ` ${Math.round(j.progress * 100)}%` : '';
  return { active: true, line: `[${j.id}] ${j.status === 'queued' ? 'QUEUED' : 'GENERATING'} · ${what} · ${j.stage || 'working'}${pct} · running for ${span(elapsed)} · ${left}${on}` };
}

interface Look {
  /** nothing left to wait for */
  done: boolean;
  lines: string[];
  /** one line of where things stand, for a progress note */
  status: string;
  images: string[];
  /** the request ids / generation ids still open (what to pass to plan_wait_generations) */
  open: string[];
}

async function look(targets: Target[]): Promise<Look> {
  // a proposal card taken off the board by any means (deleted, undone) will not be sent
  for (const t of targets) { const k = ticketOf(t.id); if (k?.state === 'awaiting' && k.card && !cardById(k.card)?.proposal) ticketCancel(k.id, 'the person took the proposed card off the board'); }
  const live = targets.map((t) => (t.ticket ? targetOf(t.id) : t));
  const ids = [...new Set(live.flatMap((t) => t.jobs))];
  const jobs = new Map<string, GenJob>();
  if (ids.length) for (const j of await fetchJobs(ids).catch(() => [] as GenJob[])) jobs.set(j.id, j);
  const lines: string[] = [];
  const images: string[] = [];
  const open: string[] = [];
  const bits: string[] = [];
  for (const t of live) {
    const k = t.ticket;
    const head = k ? `request ${t.id} (${k.what}${k.count > 1 ? ` × ${k.count}` : ''}, "${k.prompt.replace(/\s+/g, ' ').slice(0, 50)}")` : `generation ${t.id}`;
    if (k?.state === 'awaiting') {
      lines.push(`${head}: WAITING for the person to send it${k.card ? ` (proposal card [${k.card}] on board ${k.board})` : ''}${k.error ? ` (the last try to send it failed: ${k.error})` : ''}${k.expect ? ` · once sent, expected ~${span(k.expect.ms)}` : ''}`);
      bits.push(`waiting for the person to confirm ${t.id}${k.expect ? ` (then ~${span(k.expect.ms)} to generate)` : ''}`);
      open.push(t.id);
      continue;
    }
    if (k?.state === 'cancelled') { lines.push(`${head}: CANCELLED · ${k.why ?? 'the person did not send it'}${k.error ? ` (last error: ${k.error})` : ''}. Nothing was made or paid for; do not send it again unless asked.`); continue; }
    const mine = t.jobs.map((id, i) => ({ j: jobs.get(id), card: k?.cards[i], id }));
    lines.push(`${head}:`);
    let active = false;
    for (const { j, card, id } of mine) {
      if (!j) { lines.push(`  [${id}] not found (it may have been dismissed from the Jobs panel)`); continue; }
      const r = jobLine(j, card);
      lines.push(`  ${r.line.replace(/\n/g, '\n  ')}`);
      if (r.active) { active = true; bits.push(r.line.split('\n')[0].replace(/^\[(\w+)\] /, '$1 ')); }
      if (j.status === 'done') for (const o of j.outputs) if (o.path && o.kind === 'image') images.push(o.path);
    }
    if (active) open.push(t.id);
  }
  return { done: !open.length, lines, status: bits.join(' | ') || 'finished', images: images.slice(0, 4), open };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Wait for the outcome of `ids` (request ids from a prepare answer, or generation ids) for up to `waitSecs`.
 * `before` are lines that go first and last in the answer (the request itself).
 */
export async function waitForOutcome(ids: string[], waitSecs: number, ctx?: ToolCtx, request: string[] = []): Promise<AgentResult> {
  const targets = ids.map(targetOf);
  if (!targets.length) throw new Error('nothing to wait for: no request is open (ids are the request ids of a prepare answer, or generation ids)');
  ctx?.idle?.();
  const end = Date.now() + waitSecs * 1000;
  let said = '';
  let saidAt = 0;
  let L = await look(targets);
  for (;;) {
    if (L.done) break;
    // a note for the agent now and then (clients that show progress keep the call alive on it)
    if (ctx?.progress && (L.status !== said || Date.now() - saidAt > 25_000) && Date.now() - saidAt > 6_000) { ctx.progress(L.status); said = L.status; saidAt = Date.now(); }
    if (Date.now() >= end) break;
    // wake early when the person decides something; else look again every couple of seconds
    await new Promise<void>((ok) => { const off = subscribeTickets(() => { off(); ok(); }); void sleep(Math.min(2000, Math.max(100, end - Date.now()))).then(() => { off(); ok(); }); });
    L = await look(targets);
  }
  const head = L.done
    ? 'FINISHED. Everything you were waiting for has ended (see DONE / FAILED / CANCELLED below).'
    : `STILL IN PROGRESS after ${waitSecs} s: ${L.status}. Call plan_wait_generations with ids ${JSON.stringify(L.open)} to keep waiting (wait up to ${maxWait()} s per call).`;
  return {
    content: [head, ...L.lines, ...(request.length ? ['', 'THE REQUEST', ...request] : [])].join('\n'),
    images: L.images,
    summary: L.done ? 'generation finished' : 'generation still in progress',
  };
}

/** plan_wait_generations: keep waiting for what an earlier call left open */
export async function waitTool(x: Record<string, unknown>, ctx?: ToolCtx): Promise<AgentResult> {
  const given = (Array.isArray(x.ids) ? x.ids : x.ids ? [x.ids] : []).map((v) => str(v).trim()).filter(Boolean);
  // none named: every request still waiting or running
  const ids = given.length ? given : allTickets().filter((t) => t.state === 'awaiting' || (t.state === 'sent' && t.jobs.length)).slice(-10).map((t) => t.id);
  if (!ids.length) return { content: 'Nothing is open: no request of this session is waiting for the person or running. plan_list_generations shows what was made.', summary: 'nothing to wait for' };
  return waitForOutcome(ids, waitOf(x.wait), ctx);
}
