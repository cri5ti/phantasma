// A short note at the bottom of the window ("Pasted 3 properties") that goes by itself; "⚠ …" in the error colour.
// And tips: a how-to that shows the first time a tool is used, stays until closed, and is remembered (localStorage).
import React, { useSyncExternalStore } from 'react';
import { getSetting } from './settingsStore';

let msg: string | null = null;
let help: string[] | null = null;
let timer = 0;
const subs = new Set<() => void>();
const show = (v: string | null) => { msg = v; subs.forEach((f) => f()); };
const showTip = (v: string[] | null) => { help = v; subs.forEach((f) => f()); };

export function toast(text: string) {
  clearTimeout(timer);
  show(text);
  // how long: Settings → General → Interface
  const secs = text.startsWith('⚠') ? getSetting('ui.toastErrorSecs') : getSetting('ui.toastSecs');
  timer = window.setTimeout(() => show(null), secs * 1000);
}

/** a how-to, once ever per `key` (a tip that was shown before, or can't be remembered, doesn't show) */
export function tip(key: string, lines: string[]) {
  try {
    const k = `mv.tip.${key}`;
    if (localStorage.getItem(k)) return;
    localStorage.setItem(k, '1');
  } catch { return; }
  showTip(lines);
}

/** take the tip down (the tool it explains was closed) */
export const hideTip = () => { if (help) showTip(null); };

export const Toast: React.FC = () => {
  const text = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => msg);
  const lines = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => help);
  return (
    <>
      {lines ? (
        <div className="note-toast tip" role="status">
          <button className="tip-x" onClick={() => showTip(null)} title="got it — this won't show again" aria-label="close">×</button>
          {lines.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      ) : null}
      {text ? <div className={`note-toast ${text.startsWith('⚠') ? 'err' : ''}`} role="status" onClick={() => show(null)}>{text}</div> : null}
    </>
  );
};
