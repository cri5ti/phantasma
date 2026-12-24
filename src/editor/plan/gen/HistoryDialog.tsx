// History (the Jobs panel's link, the clock in the Generate bar): every generation of the project in a table — what it
// made, type, model, size, what it cost — filtered by type, model and outcome; and, apart, the other background jobs.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { costShown, fmtCost, GEN_WHATS, isGenActive, sizeText, spentOn, type Cost, type GenRow, type GenWhat } from '../../../core/gen';
import type { PastJob } from '../../../core/jobs';
import type { Project } from '../../../core/types';
import { fmtMs } from '../../JobsPanel';
import { useStore } from '../../store';
import { fetchHistory } from './api';
import { Modal, showJob } from './Dialogs';
import { goToGen } from './goto';
import { historyCosts } from './historyCosts';
import { Thumb } from './Thumb';
import { cardsOfJob } from './watch';
import { Zoom } from './Zoom';

const PAGE = 100;
/** the filters, kept while the editor is open (a look at one job's details comes back to them) */
let kept = { tab: 'gen' as 'gen' | 'other', what: '' as GenWhat | '', model: '', status: '', kind: '', shown: PAGE };

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const credits = (c: Cost | undefined) => (c?.credits === undefined ? '—' : fmtCost({ credits: c.credits, estimated: c.estimated }).replace(/ credits$/, ''));
const dollars = (c: Cost | undefined) => (c?.usd === undefined ? (c?.note === 'free' ? 'free' : '—') : fmtCost({ usd: c.usd, estimated: c.estimated }));

const Pick: React.FC<{ value: string; all: string; options: string[]; onChange: (v: string) => void }> = ({ value, all, options, onChange }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">{all}</option>
    {options.map((o) => <option key={o} value={o}>{o}</option>)}
  </select>
);

const Costs: React.FC<{ gens: GenRow[]; project: Project }> = ({ gens, project }) => {
  const media = useStore((s) => s.media);
  const costs = useMemo(() => historyCosts(gens, project, media), [gens, project, media]);
  return (
    <section className="gh-costs" aria-label="Project generation costs">
      <div className="gh-costs-scroll">
        <table>
          <caption>Project generation costs</caption>
          <thead>
            <tr>
              <th scope="col">Asset type</th>
              <th scope="col">Generated</th>
              <th scope="col" title="Known charges, including charged runs with no output">Charged</th>
              <th scope="col" title="Unique assets in enabled clips on the main timeline or in compositions it uses">In timeline</th>
              <th scope="col">Unused</th>
              <th scope="col">Unused cost</th>
            </tr>
          </thead>
          <tbody>
            {costs.map((c) => (
              <tr key={c.kind}>
                <th scope="row">{c.kind === 'image' ? 'Images' : 'Videos'}</th>
                <td>{c.count}</td>
                <td>{fmtCost(c.charged)}</td>
                <td>{c.inTimeline}</td>
                <td>{c.unused}</td>
                <td>{fmtCost(c.unusedCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small className="dim">Known charges only. Batch charges are split evenly across returned files.</small>
    </section>
  );
};

export const JobsHistory: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [f, setF] = useState(kept);
  const set = (p: Partial<typeof kept>) => { kept = { ...f, shown: PAGE, ...p }; setF(kept); };
  const [gens, setGens] = useState<GenRow[] | null>(null);
  const [others, setOthers] = useState<PastJob[] | null>(null);
  const [err, setErr] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);
  const project = useStore((s) => s.project);
  // read again when a job starts or ends
  const changed = useStore((s) => `${s.gens.map((g) => `${g.id}${g.status}`).join()}|${s.jobs.map((j) => `${j.id}${j.state}`).join()}`);
  useEffect(() => {
    let alive = true;
    const failed = (e: Error) => { if (alive) setErr(e.message); };
    fetchHistory().then((l) => { if (alive) { setGens(l); setErr(''); } }, failed);
    fetch('api/jobs/history').then((r) => r.json()).then((j) => { if (alive) setOthers(j.jobs ?? []); }, failed);
    return () => { alive = false; };
  }, [changed]);

  const rows = (gens ?? []).filter((g) => (!f.what || g.what === f.what) && (!f.model || g.model === f.model) && (!f.status || g.status === f.status));
  const jobs = (others ?? []).filter((j) => !f.kind || j.kind === f.kind);
  const spent = spentOn(rows);
  const uniq = (l: string[]) => [...new Set(l)].sort();
  const list = f.tab === 'gen' ? rows : jobs;
  const foot = f.tab === 'gen' ? (
    <>
      <span className="gh-total">{rows.length} generation{rows.length === 1 ? '' : 's'} · charged <b>{+spent.credits.toFixed(2)} credits</b> · <b>${spent.usd.toFixed(spent.usd < 1 ? 3 : 2)}</b></span>
      <span className="dim">{[spent.unknown ? `${spent.unknown} without a known price` : '', spent.fake ? `${spent.fake} from the fake gateway not counted` : ''].filter(Boolean).join(' · ')}</span>
      {gens ? <Costs gens={gens} project={project} /> : null}
    </>
  ) : <span className="dim">{jobs.length} job{jobs.length === 1 ? '' : 's'}</span>;

  return (
    <>
      {zoom ? <Zoom src={zoom} onClose={() => setZoom(null)} /> : null}
      <Modal wide title="History" onClose={() => (zoom ? setZoom(null) : onClose())} foot={foot}>
        <div className="gh-bar">
          <span className="gh-seg">
            <button className={f.tab === 'gen' ? 'on' : ''} onClick={() => set({ tab: 'gen' })}>Generations</button>
            <button className={f.tab === 'other' ? 'on' : ''} onClick={() => set({ tab: 'other' })}>Other jobs</button>
          </span>
          <span className="grow" />
          {f.tab === 'gen' ? (
            <>
              <span className="gh-seg">
                <button className={!f.what ? 'on' : ''} onClick={() => set({ what: '' })}>All</button>
                {GEN_WHATS.map((w) => <button key={w} className={f.what === w ? 'on' : ''} onClick={() => set({ what: w })}>{w} <i>{(gens ?? []).filter((g) => g.what === w).length}</i></button>)}
              </span>
              <Pick value={f.model} all="any model" options={uniq((gens ?? []).map((g) => g.model))} onChange={(model) => set({ model })} />
              <Pick value={f.status} all="any outcome" options={uniq((gens ?? []).map((g) => g.status))} onChange={(status) => set({ status })} />
            </>
          ) : <Pick value={f.kind} all="any kind" options={uniq((others ?? []).map((j) => j.kind))} onChange={(kind) => set({ kind })} />}
        </div>
        {err ? <div className="gb-err">{err}</div> : null}
        {(f.tab === 'gen' ? !gens : !others) ? (err ? null : <div className="dim">loading…</div>) : !list.length ? <div className="dim">nothing here</div> : f.tab === 'gen' ? (
          <table className="gh">
            <thead><tr><th>Item</th><th>Type</th><th>Model</th><th>Size</th><th className="num">Credits</th><th className="num">Cost</th><th>When</th><th /></tr></thead>
            <tbody>
              {rows.slice(0, f.shown).map((g) => {
                const cost = costShown(g);
                return (
                  <tr key={g.id} className={g.status} onClick={() => showJob(g.id, true)} title="what was sent and what came back">
                    <td className="item"><div><Thumb g={g} onOpen={setZoom} /><span><span>{g.title || '(no prompt)'}</span>{g.status === 'done' ? null : <small className={g.status} title={g.error}>{isGenActive(g) ? g.stage : g.status === 'error' ? g.error ?? 'failed' : 'stopped'}</small>}</span></div></td>
                    <td>{g.what}{g.skill ? <small>/{g.skill}</small> : null}</td>
                    <td>{g.model}<small>{g.gateway}</small></td>
                    <td className="size">{sizeText(g) || '—'}</td>
                    <td className="num">{credits(cost)}</td>
                    <td className="num">{dollars(cost)}</td>
                    <td>{when(g.at)}{g.endedAt ? <small>{fmtMs(g.endedAt - g.at)}</small> : null}</td>
                    <td>{cardsOfJob(project, g.id) ? <button onClick={(e) => { e.stopPropagation(); onClose(); goToGen(g.id); }} title="go to its card" aria-label="go to its card"><L.CornerUpRight /></button> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="gh">
            <thead><tr><th>Job</th><th>Kind</th><th>Outcome</th><th>When</th><th>Took</th></tr></thead>
            <tbody>
              {jobs.slice(0, f.shown).map((j, i) => (
                <tr key={`${j.queuedAt}-${i}`} className={`plain ${j.state}`}>
                  <td className="job">{j.title}{j.error ? <small className="error" title={j.error}>{j.error}</small> : null}</td>
                  <td>{j.kind}</td>
                  <td>{j.state}</td>
                  <td>{when(j.queuedAt)}</td>
                  <td>{j.startedAt && j.finishedAt ? fmtMs(j.finishedAt - j.startedAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.length > f.shown ? <button onClick={() => set({ shown: f.shown + PAGE })}>show more ({list.length - f.shown})</button> : null}
      </Modal>
    </>
  );
};
