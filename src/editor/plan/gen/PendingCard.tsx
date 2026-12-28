// The inside of a card that is waiting for a generation: its shape to be, where the job stands, a way to stop it —
// and, if it ended badly, why, with what can be done about it.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { clockProgress, fmtCost, hasPrice, mediaName, mediaOf } from '../../../core/gen';
import { imageUrl } from '../../../core/plan';
import type { BoardItem } from '../../../core/types';
import { editBoard } from '../actions';
import { pl } from '../state';
import { showJob } from './Dialogs';
import { discardProposal, reviewProposals } from './proposal';
import { isRejectedRef, RejectedLines, useRejected } from './Rejected';
import { boardOfCard, checkAgain, runAgain, sendProposal, stopJob, useJob } from './watch';

const ICON = { text: L.Type, image: L.Image, video: L.Film, audio: L.AudioLines };

function remove(id: string) {
  const board = boardOfCard(id);
  if (board) editBoard(board, (d) => { d.board = d.board.filter((x) => x.id !== id); for (const g of d.board) if (g.members) g.members = g.members.filter((m) => m !== id); }, { label: 'Delete card' });
}

export const PendingBody: React.FC<{ b: BoardItem }> = ({ b }) => {
  const g = b.gen!;
  const job = useJob(g.job);
  const [, tick] = useState(0);
  useEffect(() => { if (g.error) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [g.error]);
  const Icon = ICON[g.what] ?? L.Sparkles;
  const act = (e: React.SyntheticEvent) => e.stopPropagation();
  const secs = Math.max(0, Math.round((Date.now() - Date.parse(g.at)) / 1000));
  const clock = job?.expect ? clockProgress(job.expect, Date.now() - (job.at ?? Date.parse(g.at))) : null;
  const price = hasPrice(job?.estimate) ? fmtCost(job!.estimate) : '';
  if (g.error) {
    return (
      <div className="gc gc-failed">
        <div className="gc-label"><L.TriangleAlert /> {g.label}</div>
        <div className="gc-error" title={g.error}>{g.error}</div>
        <div className="gc-acts" onMouseDown={act} onDoubleClick={act}>
          {job?.remote?.length ? <button onClick={() => checkAgain(g.job)} title="ask the gateway about the task it already has — nothing new is sent"><L.RefreshCw /> check again</button> : null}
          <button onClick={() => runAgain(g.job)} title="send the same request again (it is paid for again)"><L.RotateCw /> retry</button>
          <button onClick={() => showJob(g.job)} title="what was sent"><L.FileText /></button>
          <button onClick={() => remove(b.id)} title="delete this card"><L.Trash2 /></button>
        </div>
      </div>
    );
  }
  return (
    <div className="gc">
      <div className="gc-box" style={g.what === 'text' ? undefined : { aspectRatio: g.aspect ?? (g.what === 'audio' ? 4 : 16 / 9) }}>
        <Icon className="gc-icon" />
        <L.Loader className="spin" />
        <span className="gc-stage">{job?.stage ?? 'waiting'}{job?.progressDetail && <><br />{job.progressDetail}</>}</span>
        <i className={`gc-bar ${job?.progress === undefined ? 'unknown' : ''}`}><b style={{ width: job?.progress === undefined ? undefined : `${Math.round(job.progress * 100)}%` }} /></i>
        {clock ? <i className="gc-bar clock" title={`by the clock: ${job!.expect!.n} earlier ${g.what}${job!.expect!.n === 1 ? '' : 's'} like this took about ${Math.round(job!.expect!.ms / 1000)} s`}><b style={{ width: `${Math.round(clock.fraction * 100)}%` }} /></i> : null}
      </div>
      <div className="gc-label">{g.label}</div>
      <div className="gc-acts" onMouseDown={act} onDoubleClick={act}>
        <span className="dim">{secs} s{clock ? (clock.leftMs === null ? ' · longer than usual' : ` · ~${Math.max(1, Math.round(clock.leftMs / 1000))} s left`) : ''}{price ? ` · ${price}` : ''}</span>
        <span className="grow" />
        <button onClick={() => showJob(g.job)} title="what was sent"><L.FileText /></button>
        <button onClick={() => stopJob(g.job)} title="stop waiting for it"><L.Square /></button>
      </div>
    </div>
  );
};

/** send a proposal from its card (one at a time: a run of proposals can be stopped at any point) */
export async function sendFromCard(id: string) {
  try { await sendProposal(id); } catch (e) { pl.toast(`not sent: ${e instanceof Error ? e.message : e}`); }
}

/** a request an agent proposed, waiting on its card: what it would make, from what, for how much — sent or discarded here */
export const ProposalBody: React.FC<{ b: BoardItem }> = ({ b }) => {
  const p = b.proposal!;
  const [busy, setBusy] = useState(false);
  const rejected = useRejected(p.spec);
  const Icon = ICON[p.spec.what] ?? L.Sparkles;
  const act = (e: React.SyntheticEvent) => e.stopPropagation();
  const refs = p.spec.refs.filter((r) => r.role !== 'off' && mediaOf(r.src) === 'image').slice(0, 6);
  const send = async () => { if (busy) return; setBusy(true); await sendFromCard(b.id); setBusy(false); };
  const review = () => { const board = boardOfCard(b.id); if (board) void reviewProposals(board, [b.id]); };
  return (
    <div className="gc gc-proposal">
      <div className="gc-box" style={p.spec.what === 'text' ? undefined : { aspectRatio: p.aspect ?? (p.spec.what === 'audio' ? 4 : 16 / 9) }}>
        <Icon className="gc-icon" />
        <L.Bot />
        <span className="gc-stage">proposed by an agent · not sent</span>
      </div>
      <div className="gc-label" title={`${p.gateway} · ${p.spec.model}`}>{p.gateway} · {p.spec.model}{p.count > 1 ? ` ×${p.count}` : ''}{p.cost ? ` · ${p.cost}` : ''}{p.paid ? '' : ' · free'}</div>
      {mediaName(p.spec.name) ? <div className="gb-note" title="what the result's file will be called"><L.FileImage /> <b>{mediaName(p.spec.name)}</b></div> : null}
      <div className="gc-prompt" title={p.spec.template}>{p.spec.template || '(references only)'}</div>
      {refs.length ? <div className="gc-refs">{refs.map((r) => <img key={r.src} className={isRejectedRef(rejected, r.src) ? 'rejected' : undefined} src={imageUrl(r.src)} alt="" loading="lazy" draggable={false} title={`${r.src} (${r.role.replace('_', ' ')})`} />)}</div> : null}
      <RejectedLines list={rejected} />
      <div className="gc-acts" onMouseDown={act} onDoubleClick={act}>
        <button className="accent" disabled={busy} onClick={() => void send()} title={p.paid ? `send it: this is paid for${p.cost ? ` (${p.cost})` : ''}` : 'send it'}><L.Sparkles /> {busy ? 'sending…' : 'Generate'}</button>
        <button onClick={review} title="the whole request: the prompt as sent, references, parameters, size, price"><L.Eye /> Review</button>
        <span className="grow" />
        <button onClick={() => discardProposal(b.id)} title="discard it: nothing is sent"><L.Trash2 /></button>
      </div>
    </div>
  );
};
