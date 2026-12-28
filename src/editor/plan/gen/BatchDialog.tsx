// The review of an agent's proposed picture / video requests (proposal.ts): one tab for each, each showing the whole
// request as the single preview does. Each tab has its own Generate; the footer has Generate all. The requests wait on
// their proposal cards: closing the dialog keeps them there; "Discard" takes the unsent ones off the board.
// Mounted by the board, so it appears over the board the proposals are on.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { fmtCost, hasPrice, timesCost, type Cost } from '../../../core/gen';
import { fetchBalance } from './api';
import { useStore } from '../../store';
import { pl } from '../state';
import { batch, sendable, useBatch, type BatchItem } from './batch';
import { Modal, PreviewBody } from './Dialogs';
import { RejectedMark } from './Rejected';
import { discardProposal } from './proposal';
import { cardById, sendProposal } from './watch';

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** "picture", "video" or "picture and video" */
const kindsOf = (items: BatchItem[]) => [...new Set(items.map((it) => (it.spec.what === 'video' ? 'video' : it.spec.what === 'audio' ? 'recording' : 'picture')))].join(' and ');
const costOf = (it: BatchItem) => timesCost(it.preview.cost, it.count);

/** what several requests cost together: the sum of the prices that are known (and whether some are not) */
function total(items: BatchItem[]): { text: string; partial: boolean } {
  const sum: Cost = {};
  let partial = false;
  for (const it of items) {
    const c = costOf(it);
    if (!c || !hasPrice(c)) { partial = true; continue; }
    if (c.elevenCredits !== undefined) sum.elevenCredits = (sum.elevenCredits ?? 0) + c.elevenCredits;
    if (c.usd !== undefined) sum.usd = (sum.usd ?? 0) + c.usd;
    if (c.credits !== undefined) sum.credits = (sum.credits ?? 0) + c.credits;
    if (c.estimated) sum.estimated = true;
  }
  return { text: fmtCost(sum), partial };
}

const Mark: React.FC<{ it: BatchItem }> = ({ it }) =>
  it.status === 'sent' ? <L.Check className="ok" /> : it.status === 'discarded' ? <L.X className="dim" /> : it.status === 'sending' ? <L.Loader className="spin" /> : it.status === 'error' || it.preview.errors.length ? <L.TriangleAlert className="warn" /> : null;

/** a proposal sent or thrown away elsewhere (on its card, by undo…) is no longer one to send here */
const settled = (it: BatchItem): BatchItem => {
  if (it.status === 'sent' || it.status === 'discarded' || it.status === 'sending') return it;
  const c = cardById(it.card);
  return c?.proposal ? it : { ...it, status: c?.gen || c?.source ? 'sent' : 'discarded' };
};

export const BatchDialog: React.FC = () => {
  const b0 = useBatch();
  useStore((s) => s.project.plan); // the cards change: look again at what is still proposed
  const [all, setAll] = useState(false);
  // what is left at the gateway of the tab in front, asked again as requests are sent
  const gw = b0?.items[Math.min(b0.tab, b0.items.length - 1)]?.spec.gateway;
  const sent = b0?.items.filter((it) => it.status === 'sent').length;
  const [balance, setBalance] = useState('');
  useEffect(() => { setBalance(''); if (!gw) return; let alive = true; fetchBalance(gw).then((t) => alive && setBalance(t ?? ''), () => { /* the bar says why */ }); return () => { alive = false; }; }, [gw, sent]);
  if (!b0) return null;
  const b = { ...b0, items: b0.items.map(settled) };
  const { items } = b;
  const cur = items[Math.min(b.tab, items.length - 1)];
  const left = items.filter((it) => it.status !== 'sent' && it.status !== 'discarded');
  const todo = items.filter(sendable);

  /** one request: its proposal card becomes its waiting card */
  const send = async (i: number) => {
    const cur = batch.get();
    const it = cur ? settled(cur.items[i]) : undefined;
    if (!cur || !it || !sendable(it)) return;
    batch.patch(i, { status: 'sending', error: undefined });
    try {
      await sendProposal(it.card);
      batch.patch(i, { status: 'sent' });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      batch.patch(i, { status: 'error', error });
      pl.toast(`not sent: ${error}`);
    }
  };
  /** the dialog has done its work when nothing is left to send */
  const finish = () => { const now = batch.get(); if (now && now.items.map(settled).every((it) => it.status === 'sent' || it.status === 'discarded')) batch.close(); };
  /** the unsent ones off the board (the agent is told) */
  const discard = (only?: number) => {
    const now = batch.get();
    now?.items.forEach((it, i) => { if ((only === undefined || only === i) && settled(it).status !== 'sent') { discardProposal(it.card); batch.patch(i, { status: 'discarded' }); } });
    if (only === undefined) batch.close(); else finish();
  };
  const one = async (i: number) => { await send(i); finish(); };
  const everything = async () => {
    if (all) return;
    setAll(true);
    try {
      for (let i = 0; i < (batch.get()?.items.length ?? 0); i++) await send(i);
    } finally { setAll(false); }
    finish();
  };

  const t = total(todo);
  const busy = all || items.some((it) => it.status === 'sending');
  const paid = todo.some((it) => it.paid);
  const board = pl.get().board === b.board ? '' : ` · board ${b.board}`;

  return (
    <Modal wide sticky onClose={() => batch.close()}
      title={<>{items.length === 1 ? `A ${kindsOf(items)} request` : `${items.length} ${kindsOf(items)} requests`} <span className="dim">proposed by an agent{board} · closing keeps {items.length === 1 ? 'it' : 'them'} on the board</span></>}
      foot={<>
        <span className="gp-cost">
          {todo.length ? <>{todo.length} to send · cost: <b>{t.text || 'unknown'}</b>{t.text && t.partial ? <span className="dim"> + some without a price</span> : null}{paid ? '' : <span className="gb-free">free</span>}</> : <span className="dim">{left.length ? 'nothing here can be sent as it is' : 'all sent'}</span>}
        </span>
        {balance ? <small className="gb-balance dim" title="what is left at the gateway">{balance}</small> : null}
        <span className="grow" />
        {left.length ? <button className="danger" onClick={() => discard()} disabled={busy} title="take what is not sent off the board: nothing is sent">{left.length === items.length ? 'Discard' : 'Discard the rest'}</button> : null}
        <button onClick={() => batch.close()} disabled={busy} title={left.length ? 'close: what is not sent stays on its card on the board, to send or discard later' : 'close'}>{left.length ? 'Later' : 'Close'}</button>
        <button className="accent" disabled={busy || !todo.length} onClick={() => void everything()} title="send every request here that can be sent, one after the other">
          <L.Sparkles /> {all ? 'sending…' : `Generate all (${todo.length})`}{t.text && paid ? ` · ${t.text}` : ''}
        </button>
      </>}>
      <div className="gp-tabs" role="tablist">
        {items.map((it, i) => (
          <button key={i} role="tab" aria-selected={i === b.tab} className={`${i === b.tab ? 'on' : ''} ${it.status}`} onClick={() => batch.tab(i)} title={it.spec.template}>
            <b>{i + 1}</b> {it.spec.what === 'video' ? <L.Film /> : it.spec.what === 'audio' ? <L.AudioLines /> : null}<span>{clip(it.spec.template || '(references only)', 26)}</span> <RejectedMark spec={it.spec} /> <Mark it={it} />
          </button>
        ))}
      </div>
      <div className="gp-batch-head">
        <span className="gp-cost">{cur.gateway} · {cur.spec.model}{cur.count > 1 ? ` × ${cur.count}` : ''} · {costOf(cur) ? <>cost: <b>{fmtCost(costOf(cur)) || 'unknown'}</b></> : <span className="dim">{cur.preview.cost?.note ?? 'no price known'}</span>}</span>
        <span className="grow" />
        {cur.status === 'sent' ? <span className="ok"><L.Check /> sent — its cards are on the board</span> : null}
        {cur.status === 'discarded' ? <span className="dim"><L.X /> discarded</span> : null}
        {cur.status === 'ready' || cur.status === 'error' ? <button onClick={() => discard(b.tab)} disabled={busy} title="take this one off the board: nothing is sent"><L.Trash2 /></button> : null}
        {cur.status === 'error' ? <span className="warn" title={cur.error}><L.TriangleAlert /> {clip(cur.error ?? 'not sent', 80)}</span> : null}
        <button className="accent" disabled={busy || !sendable(cur)} onClick={() => void one(b.tab)} title="send only this one">
          <L.Sparkles /> {cur.status === 'sending' ? 'sending…' : cur.status === 'sent' ? 'Sent' : cur.status === 'error' ? 'Try again' : `Generate this${cur.count > 1 ? ` ×${cur.count}` : ''}`}
        </button>
      </div>
      <PreviewBody key={b.tab} spec={cur.spec} preview={cur.preview} nowhere={cur.nowhere} />
    </Modal>
  );
};
