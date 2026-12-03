// The AI log drawer (top bar button) and the strip that reports the running long action / its error, on every stage.
import * as L from 'lucide-react';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AiLogTab, fetchRuns } from './AiLogTab';
import { closeHistory } from './history/HistoryPanel';
import { store, useStore } from './store';

let isOpen = false;
const subs = new Set<() => void>();
const setOpen = (v: boolean) => { isOpen = v; subs.forEach((f) => f()); };
export const openAiLog = () => { closeHistory(); setOpen(true); };
export const closeAiLog = () => setOpen(false);
export const toggleAiLog = () => (isOpen ? closeAiLog() : openAiLog());
export const useAiLogOpen = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => isOpen);

export const AiLogHost: React.FC = () => {
  const open = useAiLogOpen();
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('input, textarea')) closeAiLog(); };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open]);
  if (!open) return null;
  return (
    <div className="hist-drawer ailog-drawer">
      <div className="ailog-h"><b>AI log</b><span className="grow" /><button onClick={closeAiLog} title="close (Esc)"><L.X /></button></div>
      <AiLogTab />
    </div>
  );
};

/** while an AI run is in flight the strip shows the run's latest event live; errors stay until clicked */
export const BusyToast: React.FC = () => {
  const busy = useStore((s) => s.busy);
  const err = !!busy?.startsWith('⚠');
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    setLast(null);
    if (!busy || err) return;
    let alive = true;
    const poll = () => fetchRuns().then((rs) => { const r = rs.find((x) => x.status === 'running'); if (alive) setLast(r?.lastEvent ?? null); }).catch(() => {});
    poll();
    const id = setInterval(poll, 1000);
    return () => { alive = false; clearInterval(id); };
  }, [err, busy]);
  if (!busy) return null;
  return (
    <div className={`busybar toast ${err ? 'err' : ''}`}>
      <span className="busytext" onClick={() => err && store.set({ busy: null })} title={err ? 'click to dismiss' : undefined}>
        {err ? busy : <><span className="spin" /> {busy}…{last ? <span className="dim"> {last}</span> : null}</>}
      </span>
      <button onClick={openAiLog} title="open the AI log">log <L.ChevronRight /></button>
      {err ? <button onClick={() => store.set({ busy: null })} title="dismiss"><L.X /></button> : null}
    </div>
  );
};
