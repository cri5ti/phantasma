// The dialogs of Generate: the full request as it will be (or was) sent — the expanded words, every reference and what
// it is used as, the parameters, the exact request body, the price — and the history of jobs (HistoryDialog.tsx).
// Mounted once for the whole editor (App.tsx): the Jobs panel opens them from any stage.
import * as L from 'lucide-react';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CARD_TOKEN, fmtCost, madeFrom, mediaName, mediaOf, promptMarks, refName, refNumbersOf, shapeOf, timesCost, type Cost, type GenJob, type GenRef, type GenSpec, type Preview, type PreviewRef, type RejectedRef, type Shape, type TagStyle } from '../../../core/gen';
import { imageUrl, isVideoSrc } from '../../../core/plan';
import { addCards, nextFree, cardsNow } from '../actions';
import { Img, useNames } from '../Card';
import { pl } from '../state';
import { uid } from '../../../core/project';
import { store } from '../../store';
import './gen.css';
import { fetchJob } from './api';
import { FootagePop } from './FootagePop';
import { JobsHistory } from './HistoryDialog';
import { Zoom } from './Zoom';
import { ShapeBox } from './Params';
import { isRejectedRef, RejectedLines, useRejected } from './Rejected';
import { gen, openBar } from './state';
import { checkAgain, runAgain, stopJob } from './watch';

type Open = null | { k: 'job'; id: string; back?: boolean } | { k: 'history' };
let open: Open = null;
const subs = new Set<() => void>();
const show = (v: Open) => { open = v; subs.forEach((f) => f()); };
/** `back`: closing it returns to the history */
export const showJob = (id: string, back?: boolean) => show({ k: 'job', id, back });
export const showHistory = () => show({ k: 'history' });

/** `sticky`: a click beside it does not close it (Esc and the X do): what is in it cannot be got back */
export const Modal: React.FC<{ title: React.ReactNode; onClose: () => void; foot?: React.ReactNode; wide?: boolean; sticky?: boolean; children: React.ReactNode }> = ({ title, onClose, foot, wide, sticky, children }) => {
  useEffect(() => { // the editor's shortcuts rest while it is up
    const w = window as { __mvModalKeys?: boolean };
    const was = w.__mvModalKeys;
    w.__mvModalKeys = true;
    return () => { w.__mvModalKeys = was; };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div className="gp-back" onMouseDown={(e) => { e.stopPropagation(); if (!sticky && e.target === e.currentTarget) onClose(); }} onKeyDown={own} onPaste={own} onWheel={own} onContextMenu={own} onDoubleClick={own}>
      <div className={`gp ${wide ? 'wide' : ''}`}>
        <div className="gp-h"><b>{title}</b><span className="grow" /><button onClick={onClose} title="close (Esc)"><L.X /></button></div>
        <div className="gp-body">{children}</div>
        {foot ? <div className="gp-foot">{foot}</div> : null}
      </div>
    </div>,
    document.body,
  );
};

const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => pl.toast(`${what} copied`), (e) => pl.toast(`not copied: ${e?.message ?? e}`));

const Block: React.FC<{ title: string; text: string; note?: string; /** show references: those in this list point nowhere (or were rejected) */ invalid?: string[] }> = ({ title, text, note, invalid }) => {
  const names = useNames();
  return (
    <div className="gp-sec">
      <div className="gp-sec-h"><b>{title}</b>{note ? <span className="dim">{note}</span> : null}<span className="grow" /><button onClick={() => copy(text, title)} title="copy"><L.Copy /></button></div>
      <pre>{!text ? '(empty)' : !invalid ? text : promptMarks(text, [CARD_TOKEN, ...names.names], invalid).map((m, i) => (m.t === 'text' ? m.v : <span key={i} className={m.t === 'bad' ? 'gp-bad' : 'gp-ok'}>{m.v}</span>))}</pre>
    </div>
  );
};

const Refs: React.FC<{ refs: (GenRef & Partial<PreviewRef>)[]; style?: TagStyle; rejected?: RejectedRef[] }> = ({ refs, style, rejected = [] }) => {
  const numbers = refNumbersOf(refs);
  return (
    <div className="gp-sec">
      <div className="gp-sec-h"><b>References</b><span className="dim">{refs.filter((r) => r.role !== 'off').length} sent{refs.some((r) => r.role === 'off') ? ` · ${refs.filter((r) => r.role === 'off').length} not` : ''}</span></div>
      {refs.length ? (
        <div className="gp-refs">
          {refs.map((r) => {
            const m = r.media ?? mediaOf(r.src);
            return (
              <div key={r.src} className={r.role === 'off' ? 'off' : isRejectedRef(rejected, r.src) ? 'rejected' : ''}>
                {m === 'audio' ? <L.AudioLines /> : <Img src={imageUrl(r.src)} />}
                <span><b>{refName(r, numbers, style)}{r.role === 'reference' ? ' · reference' : ''}</b><small>from {r.from}</small><small title={r.src}>{r.src}</small>{r.field ? <small>→ <code>{r.field}</code></small> : null}{r.how && r.role !== 'off' ? <small>{r.how}</small> : null}</span>
              </div>
            );
          })}
        </div>
      ) : <div className="dim">none</div>}
    </div>
  );
};

const ParamTable: React.FC<{ rows: { key: string; label: string; value: string; sent: boolean }[]; shape: Shape }> = ({ rows, shape }) => (
  <div className="gp-sec">
    <div className="gp-sec-h"><b>Parameters</b></div>
    <div className="gp-params">
      <ShapeBox shape={shape} />
      {rows.length ? <table><tbody>{rows.map((p) => <tr key={p.key} className={p.sent ? '' : 'dim'}><td title={p.key}>{p.label}</td><td>{p.value}</td><td>{p.sent ? 'sent' : 'API default'}</td></tr>)}</tbody></table> : <span className="dim">none set</span>}
    </div>
  </div>
);

/** what a request is, in full: problems, the expanded words, references, parameters, the request body */
export const PreviewBody: React.FC<{ spec: GenSpec; preview: Preview; nowhere: string[] }> = ({ spec, preview: p, nowhere }) => {
  const rejected = useRejected(spec);
  return (
  <>
    {p.errors.map((e) => <div key={e} className="gb-err"><L.TriangleAlert /> {e}</div>)}
    {nowhere.map((e) => <div key={e} className="gb-err gb-invalid"><L.Unlink /> {e}</div>)}
    <RejectedLines list={rejected} />
    {p.warnings.map((e) => <div key={e} className="gb-warn"><L.Info /> {e}</div>)}
    {mediaName(spec.name) ? <div className="gb-note"><L.FileImage /> saved as <b>{mediaName(spec.name)}</b></div> : null}
    {p.system ? <details className="gp-sys"><summary>system message ({p.system.length} characters)</summary><pre>{p.system}</pre></details> : null}
    <Block title="Message" text={p.message} note={spec.what === 'text' ? 'what the model is asked' : 'the prompt, expanded'} invalid={spec.invalid ?? []} />
    {spec.template.trim() !== spec.prompt.trim() ? <Block title="As written" text={spec.template} invalid={[...(spec.invalid ?? []), ...rejected.map((r) => r.label)]} /> : null}
    <Refs refs={p.refs} style={spec.tagStyle} rejected={rejected} />
    <ParamTable rows={p.params} shape={p.shape} />
    <Block title="Request" text={JSON.stringify(p.body, null, 2)} note={`POST ${p.endpoint}`} />
  </>
  );
};

/** the request before it goes */
export const PreviewDialog: React.FC<{ spec: GenSpec; preview: Preview; /** why the references shown in red point nowhere */ nowhere: string[]; count: number; gateway: string; busy: boolean; onGo: () => void; onClose: () => void }> = ({ spec, preview: p, nowhere, count, gateway, busy, onGo, onClose }) => (
  <Modal title={<>{gateway} · {spec.model} <span className="dim">{spec.what}{count > 1 ? ` ×${count}` : ''}</span></>} onClose={onClose}
    foot={<>
      <span className="gp-cost">{p.cost ? <>cost{count > 1 ? ` (×${count})` : ''}: <b>{fmtCost(timesCost(p.cost, count)) || 'unknown'}</b></> : <span className="dim">no price from this gateway</span>}</span>
      <span className="grow" />
      <button onClick={onClose}>Back</button>
      <button className="accent" disabled={busy || !!p.errors.length} onClick={onGo}><L.Sparkles /> Generate</button>
    </>}>
    <PreviewBody spec={spec} preview={p} nowhere={nowhere} />
  </Modal>
);

const secs = (j: GenJob) => `${(((j.endedAt ?? Date.now()) - j.at) / 1000).toFixed(0)} s`;
const costLine = (cost?: Cost, estimate?: Cost) => (cost ? fmtCost(cost) : estimate ? `${fmtCost({ ...estimate, estimated: true })} (estimate)` : '—');

/** a generation that was sent: what went, what came, what it cost */
const JobDialog: React.FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const [job, setJob] = useState<GenJob | null>(null);
  const [err, setErr] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, t: ReturnType<typeof setTimeout>;
    const load = () => fetchJob(id).then((j) => { if (!alive) return; setJob(j); if (j.status === 'running') t = setTimeout(load, 1500); }, (e) => alive && setErr(e.message));
    load();
    return () => { alive = false; clearTimeout(t); };
  }, [id]);
  if (!job) return <Modal title="Generation" onClose={onClose}>{err ? <div className="gb-err">{err}</div> : <div className="dim">loading…</div>}</Modal>;
  const s = job.spec;
  const files = job.outputs.filter((o) => o.path);
  return (
    <>
    {zoom ? <Zoom src={zoom} onClose={() => setZoom(null)} /> : null}
    <Modal title={<>{s.gateway} · {s.model} <span className="dim">{s.what} · {new Date(job.at).toLocaleString()}</span></>} onClose={() => (zoom ? setZoom(null) : onClose())}
      foot={<>
        <span className="gp-cost">cost: <b>{costLine(job.cost, job.estimate)}</b></span>
        <span className="grow" />
        {job.status === 'running' ? <button onClick={() => { stopJob(job.id); onClose(); }}><L.Square /> stop</button> : null}
        {job.remote?.length && (job.status === 'error' || job.status === 'cancelled') ? <button onClick={() => { checkAgain(job.id); onClose(); }} title="ask the gateway about the task it already has — nothing new is sent"><L.RefreshCw /> check again</button> : null}
        {files.length ? <button onClick={() => { toBoard(job); show(null); }}><L.ImagePlus /> add to the board</button> : null}
        {s.skill ? null : <button className="accent" onClick={() => { gen.load(job); openBar(); show(null); }} title="put its prompt, model and parameters back in the Generate bar"><L.CornerUpLeft /> use these settings</button>}
      </>}>
      <div className="gp-status"><b className={job.status}>{job.status}</b>{job.status === 'running' ? <span>{job.stage}</span> : null}<span className="dim">{secs(job)}{job.remote?.length ? ` · task ${job.remote.join(', ')}` : ''}</span></div>
      {job.error ? <div className="gb-err"><L.TriangleAlert /> {job.error}</div> : null}
      {files.length ? <div className="gp-out">{files.map((o) => <button key={o.path} onClick={() => setZoom(o.path!)} title={isVideoSrc(o.path!) ? 'play it' : 'look at it'}><Img src={imageUrl(o.path!)} /></button>)}</div> : null}
      {job.outputs.filter((o) => o.text).map((o, i) => <Block key={i} title="Reply" text={o.text!} />)}
      {job.cards?.length ? <Block title={`Cards (${job.cards.length})`} text={job.cards.map((c) => `${c.title}\n${c.text}`).join('\n\n')} /> : null}
      <Block title="Message" text={s.prompt} invalid={s.invalid ?? []} />
      {s.template.trim() !== s.prompt.trim() ? <Block title="As written" text={s.template} invalid={s.invalid ?? []} /> : null}
      <Refs refs={s.refs} style={s.tagStyle} />
      <ParamTable rows={Object.entries(s.params).map(([k, v]) => ({ key: k, label: k, value: typeof v === 'object' ? JSON.stringify(v) : String(v), sent: true }))} shape={s.what === 'text' ? {} : shapeOf(s.params)} />
      {job.usage ? <Block title="Usage" text={JSON.stringify(job.usage)} /> : null}
      <Block title="Request" text={JSON.stringify(job.request, null, 2)} note={`POST ${job.endpoint ?? ''}`} />
    </Modal>
    </>
  );
};

/** a finished generation's files as a new card on the open board */
function toBoard(job: GenJob) {
  store.set({ mode: 'plan' });
  const board = pl.get().board;
  const at = nextFree(cardsNow(board));
  const id = uid('b');
  addCards(board, [{ id, kind: 'note', tags: [], x: at.x, y: at.y, w: 260, text: job.outputs.filter((o) => o.path).map((o) => `![](${o.path})`).join('\n'), source: { model: `${job.spec.gateway} · ${job.spec.model}`, at: new Date(job.at).toISOString(), prompt: job.spec.prompt.slice(0, 300), job: job.id, ...(madeFrom(job.spec) ? { from: madeFrom(job.spec) } : {}) } }], 'Card from a generation');
  pl.set({ sel: [id], focus: { id, n: Date.now() } });
}

export const GenDialogs: React.FC = () => {
  const v = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => open);
  useEffect(() => () => { open = null; }, []);
  if (!v) return <FootagePop />;
  return v.k === 'job' ? <JobDialog key={v.id} id={v.id} onClose={() => show(v.back ? { k: 'history' } : null)} /> : <JobsHistory onClose={() => show(null)} />;
};
