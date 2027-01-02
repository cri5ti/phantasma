// One registry for everything that runs in the background (flow interpolation, picture analysis, renders, media scans, …):
// state, progress, ETA, log tail, cancel — shown together in the editor's Jobs panel (src/editor/JobsPanel.tsx).
//   GET  /api/jobs                 → { jobs: JobView[] }
//   GET  /api/jobs/history         → { jobs: PastJob[] }  jobs that ended (remembered in a file), newest first
//   POST /api/jobs/cancel {id}     → stop a running job (its whole process tree) or drop a queued one
//   POST /api/jobs/dismiss {id?}   → forget a finished job (all finished ones without id)
// Two ways in:
//   jobs.spawn({...})  the registry runs the commands itself (one after the other), queues by lane (one GPU job at a
//                      time), parses "@progress <what> <done> <total> [detail]" lines, kills the process tree on cancel
//   jobs.track({...})  something that runs elsewhere (the render, the media scan) reports into the registry
// One registry for the whole process, shared by every project (so the GPU lane is shared too): each job remembers the
// project it was started for (server/context.ts) and the endpoints show only the jobs of the project that asks.
// The preview cache is deliberately not here (it restarts on every scrub and has its own bar on the ruler).
// Nor are generations (Plan → Generate): they have their own list and history (generateApi.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PastJob } from '../src/core/jobs';
import { currentProject } from './context';
import { childEnv, setting } from './settings';
import { hourly, trimJobsHistory } from './retention';

export type JobState = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface JobView {
  id: number;
  kind: string;
  title: string;
  state: JobState;
  /** progress of the current step (total 0 = unknown) */
  done: number;
  total: number;
  /** what it is on now: the last progress detail, or the step's label */
  detail: string;
  /** "step 2/3" for a job of several commands */
  step: string;
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** estimated ms left (from the rate since its first progress line); null until there is enough to tell */
  etaMs: number | null;
  error?: string;
  log: string[];
  /** what a caller attached (the clip of a flow job, …) */
  meta: Record<string, unknown>;
  cancellable: boolean;
  lane: string;
  /** the project folder it runs for (absent: started outside any project) */
  project?: string;
}

export interface Step { cmd: string; args: string[]; cwd?: string; label?: string }
export interface SpawnSpec {
  kind: string;
  title: string;
  /** jobs of a lane run at most LANES[lane] at a time (others wait queued); default: no limit */
  lane?: string;
  steps: Step[];
  meta?: Record<string, unknown>;
  /** every output line that is not a progress line (and "$ label" at each step's start) */
  onLine?: (line: string) => void;
  /** after it ended in any way (done / error / cancelled) */
  onDone?: (job: JobView) => void;
}
export interface Tracked {
  id: number;
  update: (p: { done?: number; total?: number; detail?: string; title?: string; step?: string }) => void;
  log: (line: string) => void;
  finish: (error?: string) => void;
}

/** how many jobs of a lane run at once: the models of different jobs would fight for the GPU and its memory
 *  (Settings → Machine → Performance, read each time jobs are started) */
const LANES: Record<string, () => number> = { gpu: () => setting('perf.gpuJobs') };
const KEEP_DONE_MS = 60_000;

interface Job extends JobView {
  spec?: SpawnSpec;
  steps: Step[];
  stepNo: number;
  stepCount: number;
  proc: ChildProcess | null;
  /** the environment its steps run in (childEnv, taken when the job was asked for) */
  env?: NodeJS.ProcessEnv;
  cancelFn?: () => void;
  /** first progress line of the current step: the rate (and so the ETA) is measured from it */
  p0: { t: number; done: number } | null;
  /** written to the history file */
  kept?: boolean;
}

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

/** where a project remembers its ended jobs */
const historyFile = (project: string) => path.join(project, '_phantasma', 'jobs-history.jsonl');

class Jobs {
  private list: Job[] = [];
  private seq = 0;

  private record(j: Job) {
    // a picture made for a generation is in the generations' history
    if (!j.project || j.kept || j.meta.gen) return;
    j.kept = true;
    const past: PastJob = { kind: j.kind, title: j.title, state: j.state, queuedAt: j.queuedAt, startedAt: j.startedAt, finishedAt: j.finishedAt, error: j.error };
    try {
      const file = historyFile(j.project);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify(past)}\n`);
      hourly(j.project, 'jobs-history', trimJobsHistory); // lines older than Settings → Project → Storage → Keep says go
    } catch (e) { console.error('[jobs] history', e); }
  }

  /** the ended jobs of a project, newest first */
  history(project: string, limit = 1000): PastJob[] {
    let lines: string[];
    try { lines = fs.readFileSync(historyFile(project), 'utf8').split('\n').filter(Boolean).slice(-limit); } catch { return []; }
    return lines.reverse().flatMap((l) => { try { return [JSON.parse(l) as PastJob]; } catch { return []; } });
  }

  private mk(kind: string, title: string, lane: string, meta: Record<string, unknown>, cancellable: boolean): Job {
    const j: Job = {
      id: ++this.seq, kind, title, state: 'queued', done: 0, total: 0, detail: '', step: '', queuedAt: Date.now(), startedAt: null, finishedAt: null,
      etaMs: null, log: [], meta, cancellable, lane, steps: [], stepNo: 0, stepCount: 1, proc: null, p0: null, project: currentProject()?.dir,
    };
    this.list.push(j);
    return j;
  }

  private view(j: Job): JobView {
    let eta: number | null = null;
    if (j.state === 'running' && j.total > 0 && j.p0 && j.done > j.p0.done) {
      const rate = (j.done - j.p0.done) / (Date.now() - j.p0.t); // per ms
      if (rate > 0) eta = Math.round((j.total - j.done) / rate);
    }
    const { spec, steps, stepNo, stepCount, proc, cancelFn, p0, kept, ...v } = j;
    return { ...v, etaMs: eta, log: j.log.slice(-60) };
  }

  /** everything the panel shows: unfinished jobs, errors until dismissed, a finished one for a minute — of one
   *  project when given */
  all(project?: string): JobView[] {
    const now = Date.now();
    this.list = this.list.filter((j) => j.state === 'queued' || j.state === 'running' || j.state === 'error' || now - (j.finishedAt ?? now) < KEEP_DONE_MS);
    return this.list.filter((j) => !project || j.project === project).map((j) => this.view(j));
  }

  /** a project has jobs queued or running (it can't be renamed meanwhile) */
  busy(project: string): boolean {
    return this.list.some((j) => j.project === project && (j.state === 'queued' || j.state === 'running'));
  }

  private progress(j: Job, done: number, total: number, detail?: string) {
    if (!j.p0) j.p0 = { t: Date.now(), done };
    j.done = done;
    j.total = total;
    if (detail !== undefined) j.detail = detail;
  }

  private line(j: Job, raw: string) {
    const line = strip(raw).trim();
    if (!line) return;
    const m = line.match(/^@progress (\S+) (\d+) (\d+) ?(.*)$/);
    if (m) { this.progress(j, Number(m[2]), Number(m[3]), m[4] || m[1]); return; }
    j.log.push(line.slice(0, 400));
    if (j.log.length > 300) j.log.splice(0, 100);
    j.spec?.onLine?.(line);
  }

  // ---- jobs the registry runs ----------------------------------------------------------------------------------

  spawn(spec: SpawnSpec): number {
    const j = this.mk(spec.kind, spec.title, spec.lane ?? '', spec.meta ?? {}, true);
    j.spec = spec;
    j.env = childEnv(); // the asking project's .env and settings: the job may start later, from another project's event
    j.steps = [...spec.steps];
    j.stepCount = spec.steps.length;
    this.pump();
    return j.id;
  }

  /** start queued jobs while their lane has room */
  private pump() {
    for (const j of this.list) {
      if (j.state !== 'queued' || !j.spec) continue;
      const limit = LANES[j.lane]?.() ?? Infinity;
      if (this.list.filter((x) => x.state === 'running' && x.lane === j.lane).length >= limit) continue;
      j.state = 'running';
      j.startedAt = Date.now();
      this.next(j);
    }
  }

  private next(j: Job) {
    const s = j.steps.shift();
    if (!s) return this.end(j, 'done');
    j.stepNo++;
    j.done = 0; j.total = 0; j.p0 = null;
    j.step = j.stepCount > 1 ? `step ${j.stepNo}/${j.stepCount}` : '';
    j.detail = s.label ?? '';
    const head = `$ ${s.label ?? s.cmd}`;
    j.log.push(head);
    j.spec?.onLine?.(head);
    let proc: ChildProcess;
    try {
      // its own process group on posix: ffmpeg and friends go down with it on cancel
      proc = spawn(s.cmd, s.args, { cwd: s.cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: j.env });
    } catch (e) { return this.end(j, 'error', String(e)); }
    j.proc = proc;
    let buf = '';
    const onData = (d: Buffer) => {
      buf += d.toString();
      const parts = buf.split(/\r\n|\r|\n/);
      buf = parts.pop() ?? '';
      for (const p of parts) this.line(j, p);
    };
    proc.stdout!.on('data', onData);
    proc.stderr!.on('data', onData);
    let ended = false;
    const finish = (code: number | null, err?: string) => {
      if (ended) return;
      ended = true;
      if (buf) this.line(j, buf);
      j.proc = null;
      if (j.state === 'cancelled') return this.end(j, 'cancelled');
      if (err || code) return this.end(j, 'error', err ?? j.log.filter((l) => !l.startsWith('$ ')).slice(-3).join(' · ') ?? `exit ${code}`);
      this.next(j);
    };
    proc.on('error', (e) => finish(null, String(e)));
    proc.on('exit', (code) => finish(code));
  }

  private end(j: Job, state: JobState, error?: string) {
    if (j.state !== 'cancelled' || state === 'cancelled') j.state = state;
    j.finishedAt = Date.now();
    j.etaMs = null;
    if (error) j.error = error.slice(0, 400);
    if (state === 'done' && j.total) j.done = j.total;
    this.record(j);
    try { j.spec?.onDone?.(this.view(j)); } catch (e) { console.error('[jobs] onDone', e); }
    this.pump();
  }

  // ---- jobs that run elsewhere (the render, the media scan) ------------------------------------------------------

  track(o: { kind: string; title: string; meta?: Record<string, unknown>; cancel?: () => void }): Tracked {
    const j = this.mk(o.kind, o.title, '', o.meta ?? {}, !!o.cancel);
    j.state = 'running';
    j.startedAt = Date.now();
    j.cancelFn = o.cancel;
    return {
      id: j.id,
      update: (p) => {
        if (j.state !== 'running') return;
        if (p.title !== undefined) j.title = p.title;
        if (p.step !== undefined) j.step = p.step;
        if (p.done !== undefined || p.total !== undefined) this.progress(j, p.done ?? j.done, p.total ?? j.total, p.detail);
        else if (p.detail !== undefined) j.detail = p.detail;
      },
      log: (line) => this.line(j, line),
      finish: (error) => {
        if (j.state !== 'running') return;
        j.finishedAt = Date.now();
        j.etaMs = null;
        j.state = j.error || error ? 'error' : 'done';
        if (error) j.error = error.slice(0, 400);
        if (j.state === 'done' && j.total) j.done = j.total;
        this.record(j);
      },
    };
  }

  // ---- control ---------------------------------------------------------------------------------------------------

  cancel(id: number): boolean {
    const j = this.list.find((x) => x.id === id);
    if (!j) return false;
    if (j.state === 'queued') { j.state = 'cancelled'; j.finishedAt = Date.now(); this.end(j, 'cancelled'); return true; }
    if (j.state !== 'running') return false;
    j.state = 'cancelled';
    j.steps = [];
    if (j.cancelFn) {
      // a tracked job: the owner stops it, then reports the end itself
      try { j.cancelFn(); } catch { /* already gone */ }
      j.finishedAt = Date.now();
      this.record(j);
      return true;
    }
    killTree(j.proc);
    return true;
  }

  /** forget a finished job, or (no id) every finished job of the project */
  dismiss(id: number | undefined, project?: string) {
    const ended = (j: Job) => j.state === 'done' || j.state === 'error' || j.state === 'cancelled';
    this.list = this.list.filter((j) => (id === undefined ? !(ended(j) && (!project || j.project === project)) : j.id !== id || !ended(j)));
  }

  /** a job of this kind and meta key already queued / running in this project? (so a repeated click does not queue
   *  it twice) */
  active(kind: string, key: string): boolean {
    const project = currentProject()?.dir;
    return this.list.some((j) => j.kind === kind && j.meta.key === key && j.project === project && (j.state === 'queued' || j.state === 'running'));
  }
}

/** a process and everything it started */
export function killTree(p: ChildProcess | null) {
  if (!p?.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']);
    else process.kill(-p.pid, 'SIGTERM');
  } catch {
    try { p.kill('SIGTERM'); } catch { /* gone */ }
  }
}

// one registry for the whole server process, also when vite re-reads its config (the modules are loaded again)
const G = globalThis as { __mvJobs?: Jobs };
export const jobs: Jobs = (G.__mvJobs ??= new Jobs());
Object.setPrototypeOf(jobs, Jobs.prototype); // one kept from before a reload gets the methods as they are now

type Send = (res: any, code: number, body: unknown) => void;
/** /api/jobs* endpoints of a project (mounted by server/projectApi.ts) */
export async function jobsApi(project: string, req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> {
  const p = url.pathname;
  if (p === '/api/jobs' && req.method === 'GET') { send(res, 200, { jobs: jobs.all(project) }); return true; }
  if (p === '/api/jobs/history' && req.method === 'GET') { send(res, 200, { jobs: jobs.history(project) }); return true; }
  if (p === '/api/jobs/cancel' && req.method === 'POST') { send(res, 200, { ok: jobs.cancel(Number((await body()).id)) }); return true; }
  if (p === '/api/jobs/dismiss' && req.method === 'POST') { const { id } = await body(); jobs.dismiss(id === undefined ? undefined : Number(id), project); send(res, 200, { ok: true }); return true; }
  return false;
}
