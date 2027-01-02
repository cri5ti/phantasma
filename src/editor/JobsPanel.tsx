// The Log panel (jobs, results and — behind a link — the AI log), opened from the topbar button (which counts what runs and what has ended unseen).
// Generations: each stays until dismissed — here, all at once below, or by opening its result; a click goes to its card.
// Proposals (requests an agent prepared, waiting on their cards for the person) are listed first, as "To approve".
// Other jobs (flow interpolation, picture analysis, renders, media scans): progress, ETA, log tail, Cancel.
// "History" lists everything that ever ran (plan/gen/HistoryDialog.tsx).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { clockProgress, costShown, fmtCost, isGenActive, isUnread, type GenRow } from '../core/gen';
import type { BoardItem } from '../core/types';
import { openAiLog } from './AiLog';
import { cancelJob, dismissGen, dismissJob, jobActive, otherJobs, type JobView } from './jobs';
import { showHistory } from './plan/gen/Dialogs';
import { goToCard, goToGen } from './plan/gen/goto';
import { sendFromCard } from './plan/gen/PendingCard';
import { allProposals, discardProposal } from './plan/gen/proposal';
import { Thumb } from './plan/gen/Thumb';
import { stopJob } from './plan/gen/watch';
import { useStore } from './store';
import { useDismiss } from './useDismiss';

export const fmtMs = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

const Gen: React.FC<{ g: GenRow; close: () => void }> = ({ g, close }) => {
  const active = isGenActive(g);
  const unread = isUnread(g);
  const pct = g.progress === undefined ? null : Math.min(100, Math.round(g.progress * 100));
  const [, tick] = useState(0);
  useEffect(() => { if (!active || !g.expect) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [active, g.expect]);
  const took = (g.endedAt ?? Date.now()) - g.at;
  const clock = active && g.expect ? clockProgress(g.expect, took) : null;
  const price = fmtCost(costShown(g));
  const go = () => { close(); goToGen(g.id); };
  return (
    <div className={`job gen ${g.status} ${unread ? 'unread' : ''}`} role="button" tabIndex={0} title="go to its card"
      onClick={go} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); go(); } }}>
      <Thumb g={g} />
      <div className="job-main">
        <div className="job-head">
          {unread ? <i className="job-dot" title="not looked at yet" /> : null}
          <span className="job-title">{g.skill && !g.title.startsWith('/') ? `/${g.skill} · ` : ''}{g.title || '(no prompt)'}</span>
        </div>
        <div className="job-st dim"><span className="job-kind">{g.what}</span> · {g.model}{price ? ` · ${price}` : ''}</div>
        {active ? <div className={`mp-scan-bar ${pct === null ? 'unknown' : ''}`}><span style={{ width: pct === null ? undefined : `${pct}%` }} /></div> : null}
        {clock ? <div className="mp-scan-bar clock" title={`by the clock: ${g.expect!.n} earlier ${g.model} ${g.what}${g.expect!.n === 1 ? '' : 's'} like this took about ${fmtMs(g.expect!.ms)}`}><span style={{ width: `${Math.round(clock.fraction * 100)}%` }} /></div> : null}
        <div className="job-st">
          {active ? <span>{g.stage}{pct === null ? '' : ` · ${pct}%`}{g.progressDetail ? ` · ${g.progressDetail}` : ''} <span className="dim">· {fmtMs(took)}</span>{clock ? <span className="dim"> · {clock.leftMs === null ? 'taking longer than usual' : `~${fmtMs(clock.leftMs)} left`}</span> : null}</span> : null}
          {g.status === 'done' ? <span className="ok">{g.questions ? 'asks a question' : 'ready'} <span className="dim">· {fmtMs(took)}</span></span> : null}
          {g.status === 'cancelled' ? <span className="dim">stopped</span> : null}
          {g.status === 'error' ? <span className="warn job-err" title={g.error}>{g.error ?? 'failed'}</span> : null}
        </div>
      </div>
      <button className="job-x" onClick={(e) => { e.stopPropagation(); if (active) stopJob(g.id); else dismissGen([g.id]); }}
        title={active ? 'stop waiting for it' : 'dismiss (it stays in the history)'} aria-label={active ? 'stop' : 'dismiss'}>
        {active ? <L.Square /> : <L.X />}
      </button>
    </div>
  );
};

const WHAT_ICON = { text: L.Type, image: L.Image, video: L.Film, audio: L.AudioLines };

/** a request an agent prepared: it waits on its card until it is sent or thrown away */
const Proposal: React.FC<{ board: string; card: BoardItem; close: () => void }> = ({ board, card, close }) => {
  const p = card.proposal!;
  const [busy, setBusy] = useState(false);
  const Icon = WHAT_ICON[p.spec.what] ?? L.Sparkles;
  const go = () => { close(); goToCard(board, card.id); };
  const send = async () => { if (busy) return; setBusy(true); await sendFromCard(card.id); setBusy(false); };
  return (
    <div className="job gen proposal" role="button" tabIndex={0} title="go to its card"
      onClick={go} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); go(); } }}>
      <span className="gt proposal"><Icon /></span>
      <div className="job-main">
        <div className="job-head"><span className="job-title">{p.spec.template || '(references only)'}</span></div>
        <div className="job-st dim"><span className="job-kind">{p.spec.what}</span> · {p.gateway} · {p.spec.model}{p.count > 1 ? ` ×${p.count}` : ''}{p.cost ? ` · ${p.cost}` : ''}{p.paid ? '' : ' · free'}</div>
        <div className="job-st"><span className="dim">proposed by an agent · not sent</span></div>
        <div className="job-acts">
          <button className="accent" disabled={busy} onClick={(e) => { e.stopPropagation(); void send(); }} title={p.paid ? `send it: this is paid for${p.cost ? ` (${p.cost})` : ''}` : 'send it'}><L.Sparkles /> {busy ? 'sending…' : 'Generate'}</button>
        </div>
      </div>
      <button className="job-x" onClick={(e) => { e.stopPropagation(); discardProposal(card.id); }} title="discard it: nothing is sent" aria-label="discard"><L.Trash2 /></button>
    </div>
  );
};

/** the proposals in the project, as the cards hold them */
export const useProposals = () => {
  const plan = useStore((s) => s.project.plan);
  return useMemo(() => allProposals({ plan }), [plan]);
};

/** a download's progress is in bytes */
const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`);

const Row: React.FC<{ j: JobView }> = ({ j }) => {
  const [log, setLog] = useState(false);
  const active = jobActive(j);
  const pct = j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : null;
  const elapsed = j.startedAt ? (j.finishedAt ?? Date.now()) - j.startedAt : 0;
  return (
    <div className={`job ${j.state}`}>
      <div className="job-head">
        <span className="job-kind">{j.kind}</span>
        <span className="job-title" title={j.title}>{j.title}</span>
        {active && j.cancellable ? <button onClick={() => void cancelJob(j.id)} title="stop this job (what it half-wrote is removed)"><L.X /> Cancel</button> : null}
        {!active ? <button onClick={() => void dismissJob(j.id)} title="dismiss" aria-label="dismiss"><L.X /></button> : null}
      </div>
      {j.state === 'running' ? (
        <div className={`mp-scan-bar ${j.kind === 'download' ? 'download' : ''} ${j.total ? '' : 'unknown'}`}><span style={{ width: j.total ? `${pct ?? 0}%` : undefined }} /></div>
      ) : null}
      <div className="job-st">
        {j.state === 'queued' ? <span className="dim">waiting for the {j.lane || 'other'} job to finish…</span> : null}
        {j.state === 'running' ? (
          <>
            {j.step ? <span>{j.step} · </span> : null}
            {j.total ? <span>{j.meta?.bytes ? `${bytes(j.done)} / ${bytes(j.total)}` : `${j.done}/${j.total}`}{pct !== null ? ` (${pct}%)` : ''}</span> : <span className="dim">working…</span>}
            {j.etaMs !== null ? <span> · ~{fmtMs(j.etaMs)} left</span> : j.total ? <span className="dim"> · estimating…</span> : null}
            <span className="dim"> · {fmtMs(elapsed)}</span>
            {j.detail ? <span className="dim job-detail" title={j.detail}> · {j.detail}</span> : null}
          </>
        ) : null}
        {j.state === 'done' ? <span className="dim">done in {fmtMs(elapsed)}</span> : null}
        {j.state === 'cancelled' ? <span className="dim">cancelled</span> : null}
        {j.state === 'error' ? <span className="warn">{j.error ?? 'failed'}</span> : null}
        {j.log.length ? <button className="link" onClick={() => setLog(!log)}>{log ? 'hide log' : 'log'}</button> : null}
      </div>
      {log ? <pre className="job-log">{j.log.join('\n')}</pre> : null}
    </div>
  );
};

/** running ones first, then the latest to end */
const order = (a: GenRow, b: GenRow) => Number(isGenActive(b)) - Number(isGenActive(a)) || (b.endedAt ?? b.at) - (a.endedAt ?? a.at);

const JobsPanel: React.FC<{ close: () => void; opener: Element | null }> = ({ close, opener }) => {
  const gens = useStore((s) => s.gens);
  const jobs = useStore((s) => s.jobs);
  const proposals = useProposals();
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close, opener);
  const others = otherJobs(jobs).sort((a, b) => Number(jobActive(b)) - Number(jobActive(a)) || b.id - a.id);
  const ended = gens.some((g) => !isGenActive(g)) || others.some((j) => !jobActive(j));
  return (
    <div className="jobs-panel" ref={ref}>
      <div className="job-list">
        {proposals.length ? (
          <>
            <div className="job-cat" title="requests an agent prepared: nothing is sent until you send it here or on its card">To approve · {proposals.length}</div>
            {proposals.map((x) => <Proposal key={x.card.id} board={x.board} card={x.card} close={close} />)}
          </>
        ) : null}
        <div className="job-cat">Generations</div>
        {gens.length ? [...gens].sort(order).map((g) => <Gen key={g.id} g={g} close={close} />) : <div className="dim job-empty">none to look at</div>}
        <div className="job-cat" title="one GPU job runs at a time (flow, analysis); the others wait here">Other jobs</div>
        {others.length ? others.map((j) => <Row key={j.id} j={j} />) : <div className="dim job-empty">nothing running</div>}
      </div>
      <div className="job-foot">
        <button className="link" onClick={() => { close(); showHistory(); }} title="everything that ran, with what it cost"><L.History /> History</button>
        <button className="link" onClick={() => { close(); openAiLog(); }} title="AI log: every request to a model, with its prompt and response"><L.Bot /> AI log</button>
        <span className="grow" />
        <button disabled={!ended} onClick={() => { dismissGen(); void dismissJob(); }} title="take everything that has ended off this list">Dismiss all</button>
      </div>
    </div>
  );
};

/** topbar: what is running (with a spinner), and how many generations ended without being looked at; opens the panel */
export const JobsButton: React.FC = () => {
  const gens = useStore((s) => s.gens);
  const jobs = useStore((s) => s.jobs);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const others = otherJobs(jobs);
  const running = gens.filter(isGenActive);
  const active = others.filter(jobActive);
  const n = running.length + active.length;
  const unread = gens.filter(isUnread);
  const toApprove = useProposals().length;
  const bad = unread.some((g) => g.status === 'error');
  const failed = bad || others.some((j) => j.state === 'error');
  const lead = active.find((j) => j.state === 'running' && j.total);
  const gen = running.find((g) => g.progress !== undefined);
  const pct = lead ? Math.round((lead.done / lead.total) * 100) : gen ? Math.round(gen.progress! * 100) : null;
  return (
    <span className="jobs-wrap">
      <button ref={btn} className={`jobs-btn ${n ? 'on' : ''} ${failed ? 'err' : ''}`} onClick={() => setOpen(!open)}
        title={`log: jobs, progress, results, history, the AI log${unread.length ? ` — ${unread.length} not looked at` : ''}${toApprove ? ` — ${toApprove} to approve` : ''}`}>
        {n ? <L.Loader2 className="spin" /> : failed ? <L.AlertTriangle /> : <L.ListChecks />}
        <span>Log</span>
        {n ? <> {n}{pct !== null ? ` · ${pct}%` : ''}</> : null}
        {unread.length + toApprove ? <b className={`jobs-badge ${bad ? 'bad' : ''}`}>{unread.length + toApprove}</b> : null}
      </button>
      {open ? <JobsPanel close={() => setOpen(false)} opener={btn.current} /> : null}
    </span>
  );
};
