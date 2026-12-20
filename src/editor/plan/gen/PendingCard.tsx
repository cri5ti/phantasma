// The inside of a card that is waiting for a generation: its shape to be, where the job stands, a way to stop it —
// and, if it ended badly, why, with what can be done about it.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { clockProgress, fmtCost } from '../../../core/gen';
import type { BoardItem } from '../../../core/types';
import { editBoard } from '../actions';
import { showJob } from './Dialogs';
import { boardOfCard, checkAgain, runAgain, stopJob, useJob } from './watch';

const ICON = { text: L.Type, image: L.Image, video: L.Film };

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
  const price = job?.estimate && (job.estimate.usd !== undefined || job.estimate.credits !== undefined) ? fmtCost(job.estimate) : '';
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
      <div className="gc-box" style={g.what === 'text' ? undefined : { aspectRatio: g.aspect ?? 16 / 9 }}>
        <Icon className="gc-icon" />
        <L.Loader className="spin" />
        <span className="gc-stage">{job?.stage ?? 'waiting'}{job?.progressDetail && <><br />{job.progressDetail}</>}</span>
        <i className={`gc-bar ${job?.progress === undefined ? 'unknown' : ''}`}><b style={{ width: job?.progress === undefined ? undefined : `${Math.round(job.progress * 100)}%` }} /></i>
        {clock ? <i className="gc-bar clock" title={`by the clock: ${job!.expect!.n} earlier video${job!.expect!.n === 1 ? '' : 's'} like this took about ${Math.round(job!.expect!.ms / 1000)} s`}><b style={{ width: `${Math.round(clock.fraction * 100)}%` }} /></i> : null}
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
