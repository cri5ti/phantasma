// The Jobs panel: every background job (flow interpolation, picture analysis, renders, media scans) in one list —
// progress, ETA, what it is on, a log tail, Cancel. Topbar button with the running count opens it.
import * as L from 'lucide-react';
import React, { useRef, useState } from 'react';
import { cancelJob, dismissJob, jobActive, type JobView } from './jobs';
import { useStore } from './store';
import { useDismiss } from './useDismiss';

const fmtMs = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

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
        {!active ? <button onClick={() => void dismissJob(j.id)} title="remove from the list"><L.X /></button> : null}
      </div>
      {j.state === 'running' ? (
        <div className="mp-scan-bar"><span style={{ width: `${pct ?? 0}%` }} /></div>
      ) : null}
      <div className="job-st">
        {j.state === 'queued' ? <span className="dim">waiting for the {j.lane || 'other'} job to finish…</span> : null}
        {j.state === 'running' ? (
          <>
            {j.step ? <span>{j.step} · </span> : null}
            {j.total ? <span>{j.done}/{j.total}{pct !== null ? ` (${pct}%)` : ''}</span> : <span className="dim">working…</span>}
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

export const JobsPanel: React.FC<{ close: () => void }> = ({ close }) => {
  const jobs = useStore((s) => s.jobs);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close);
  const sorted = [...jobs].sort((a, b) => Number(jobActive(b)) - Number(jobActive(a)) || b.id - a.id);
  const finished = jobs.some((j) => !jobActive(j));
  return (
    <div className="jobs-panel" ref={ref}>
      <div className="job-top">
        <b>Jobs</b>
        <span className="grow" />
        {finished ? <button onClick={() => void dismissJob()}>Clear finished</button> : null}
      </div>
      {sorted.length ? sorted.map((j) => <Row key={j.id} j={j} />) : <div className="dim job-empty">nothing running</div>}
      <div className="hint">One GPU job runs at a time (flow, analysis); the others wait here. The preview cache has its own green bar.</div>
    </div>
  );
};

/** topbar: a button with the number of running jobs (a spinner while there are some), opening the panel */
export const JobsButton: React.FC = () => {
  const jobs = useStore((s) => s.jobs);
  const [open, setOpen] = useState(false);
  const active = jobs.filter(jobActive);
  const failed = jobs.some((j) => j.state === 'error');
  const lead = active.find((j) => j.state === 'running' && j.total) ?? active[0];
  return (
    <span className="jobs-wrap">
      <button className={`jobs-btn ${active.length ? 'on' : ''} ${failed ? 'err' : ''}`} onClick={() => setOpen(!open)} title="background jobs: progress, ETA, cancel">
        {active.length ? <L.Loader2 className="spin" /> : failed ? <L.AlertTriangle /> : <L.ListChecks />}
        {active.length ? <> {active.length}{lead?.total ? ` · ${Math.round((lead.done / lead.total) * 100)}%` : ''}</> : null}
      </button>
      {open ? <JobsPanel close={() => setOpen(false)} /> : null}
    </span>
  );
};
