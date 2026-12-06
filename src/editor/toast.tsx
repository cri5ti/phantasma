// A short note at the bottom of the window ("Pasted 3 properties") that goes by itself; "⚠ …" in the error colour.
import React, { useSyncExternalStore } from 'react';

let msg: string | null = null;
let timer = 0;
const subs = new Set<() => void>();
const show = (v: string | null) => { msg = v; subs.forEach((f) => f()); };

export function toast(text: string) {
  clearTimeout(timer);
  show(text);
  timer = window.setTimeout(() => show(null), text.startsWith('⚠') ? 6000 : 3500);
}

export const Toast: React.FC = () => {
  const text = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => msg);
  return text ? <div className={`note-toast ${text.startsWith('⚠') ? 'err' : ''}`} role="status" onClick={() => show(null)}>{text}</div> : null;
};
