// App-wide tooltips: a quick line, an optional fainter explanation and keyboard shortcuts as key caps.
//
// Every element with a `title` gets one (the native tooltip is suppressed: the title moves to data-title on hover).
// The title's own conventions are read: "short text (Key) — longer explanation" → text, detail, keys. New code
// can be explicit with tip(): <button {...tip('Sweep tool', 'Drag right to insert time…', 'B')}>.
//
// Timing: a tooltip shows after a short rest (DELAY). Once one has shown, the tips are "warm": any other element's
// tooltip shows at once, until WARM ms after the last one was hidden — then the normal delay again.
import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const DELAY = 350;
const WARM = 5000;

export interface TipContent { text: string; detail?: string; keys?: string[][] }

/** explicit rich tooltip: spread onto any element. keys: 'B', '⌘D', 'Shift+Z', or several ['I', 'O'] */
export function tip(text: string, detail?: string, keys?: string | string[]): Record<string, string> {
  const k = keys === undefined ? [] : Array.isArray(keys) ? keys : [keys];
  return { 'data-tip': text, ...(detail ? { 'data-tip-detail': detail } : {}), ...(k.length ? { 'data-tip-keys': k.join('\u0001') } : {}), 'aria-label': text };
}

// ---- reading a title ------------------------------------------------------------------------------------

const MODS = /^(shift|alt|option|ctrl|cmd|meta|⌘|⇧|⌥|⌃|ctrl\/⌘|cmd\/ctrl)$/i;
const KEYS = /^([a-z]|[+\-−=[\]\/?.,;'`<>]|space|enter|return|esc|escape|tab|delete|del|backspace|home|end|pgup|pgdn|[←→↑↓]|f\d{1,2}|wheel|drag|click)$/i;

/** "Shift+Z" → ['Shift', 'Z'], "⌘D" → ['⌘', 'D']; null when it isn't a key combo */
function combo(s: string): string[] | null {
  s = s.trim();
  const parts: string[] = [];
  for (let p of s.split(/\s*\+\s*(?=.)/)) {
    // ⌘D / ⇧⌘Z written without '+'
    const m = p.match(/^([⌘⇧⌥⌃]+)(.+)$/);
    if (m) { parts.push(...m[1].split('')); p = m[2]; }
    parts.push(p);
  }
  if (!parts.length || !parts.every((x, i) => (i < parts.length - 1 ? MODS.test(x) || /^[⌘⇧⌥⌃]$/.test(x) : KEYS.test(x) || MODS.test(x)))) return null;
  return parts;
}

/** "(Shift+I, Shift+O)", "(I / O keys)", "(− / +)" → combos; null if the parenthesis is prose */
function keysOf(inner: string): string[][] | null {
  const alts = inner.replace(/\s+keys?$/i, '').split(/\s*(?:,|\s\/\s|\sor\s)\s*/);
  const out = alts.map(combo);
  return out.every(Boolean) ? (out as string[][]) : null;
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function parseTitle(title: string): TipContent {
  let text = title.trim(), detail = '';
  const nl = text.indexOf('\n');
  if (nl > 0) { detail = text.slice(nl + 1).trim(); text = text.slice(0, nl).trim(); }
  const dash = text.indexOf(' — ');
  if (dash > 0) { detail = [text.slice(dash + 3).trim(), detail].filter(Boolean).join('\n'); text = text.slice(0, dash).trim(); }
  let keys: string[][] | undefined;
  const m = text.match(/\s+\(([^()]{1,28})\)\s*$/);
  if (m) {
    const k = keysOf(m[1]);
    if (k) { keys = k; text = text.slice(0, m.index).trim(); }
  }
  return { text: cap(text), detail: detail ? cap(detail) : undefined, keys };
}

function contentOf(el: HTMLElement): TipContent | null {
  const d = el.dataset;
  if (d.tip) return { text: d.tip, detail: d.tipDetail, keys: d.tipKeys ? d.tipKeys.split('\u0001').map((k) => combo(k) ?? [k]) : undefined };
  const t = el.getAttribute('title');
  if (t !== null) {
    // take over from the native tooltip
    el.removeAttribute('title');
    el.dataset.title = t;
  }
  const s = t ?? d.title;
  return s && s.trim() ? parseTitle(s) : null;
}

// ---- state ----------------------------------------------------------------------------------------------

interface Shown { el: HTMLElement; c: TipContent; x: number; y: number }
let shown: Shown | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;
let warmUntil = 0;
let suppressed: HTMLElement | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function hide() {
  if (pending) { clearTimeout(pending); pending = null; }
  if (!shown) return;
  shown = null;
  warmUntil = Date.now() + WARM; // the cool-down clock starts when the last tooltip goes away
  emit();
}

function show(el: HTMLElement, x: number, y: number) {
  const c = contentOf(el);
  if (!c) return hide();
  shown = { el, c, x, y };
  emit();
}

const tipTarget = (t: EventTarget | null) => (t instanceof Element ? (t.closest('[data-tip],[title],[data-title]') as HTMLElement | null) : null);

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  let cur: HTMLElement | null = null;
  document.addEventListener('pointerover', (e) => {
    const el = tipTarget(e.target);
    if (el === cur) return;
    cur = el;
    if (pending) { clearTimeout(pending); pending = null; }
    if (!el || el === suppressed) { if (shown) hide(); return; }
    suppressed = null;
    // pull the title off right away so the browser's own tooltip never starts its timer
    if (el.hasAttribute('title')) { el.dataset.title = el.getAttribute('title')!; el.removeAttribute('title'); }
    const warm = !!shown || Date.now() < warmUntil;
    if (warm) show(el, e.clientX, e.clientY);
    else {
      if (shown) hide();
      const { clientX, clientY } = e;
      pending = setTimeout(() => { pending = null; if (cur === el && el.isConnected) show(el, clientX, clientY); }, DELAY);
    }
  }, true);
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget && cur) { cur = null; hide(); } // left the window
  }, true);
  // pressing / typing / scrolling dismisses; a pressed element stays quiet until the pointer leaves it
  const dismiss = () => { if (cur) suppressed = cur; hide(); };
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('keydown', dismiss, true);
  document.addEventListener('wheel', () => hide(), { capture: true, passive: true });
  window.addEventListener('blur', () => { cur = null; hide(); });
  // an element re-rendered away (or a title set again while hovered)
  setInterval(() => {
    if (!shown) return;
    if (!shown.el.isConnected) return hide();
    if (shown.el.hasAttribute('title')) show(shown.el, shown.x, shown.y);
  }, 300);
}

// ---- view -----------------------------------------------------------------------------------------------

const useShown = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => shown);

export const Keys: React.FC<{ keys: string[][] }> = ({ keys }) => (
  <span className="tt-keys">
    {keys.map((k, i) => (
      <React.Fragment key={i}>
        {i ? <span className="tt-or">/</span> : null}
        {k.map((x, j) => <kbd key={j}>{x}</kbd>)}
      </React.Fragment>
    ))}
  </span>
);

/** mount once (App) */
export const TooltipHost: React.FC = () => {
  install();
  const s = useShown();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!s || !ref.current) return setPos(null);
    const r = s.el.getBoundingClientRect(), t = ref.current.getBoundingClientRect();
    const W = window.innerWidth, H = window.innerHeight, gap = 7;
    // in a vertical tool rail (data-tips="right"): beside the element
    if (s.el.closest('[data-tips="right"]')) return setPos({ left: Math.min(W - t.width - 4, r.right + gap), top: Math.max(4, Math.min(H - t.height - 4, r.top + r.height / 2 - t.height / 2)) });
    // big areas (lanes, rulers, canvases): next to the pointer; controls: centred under (or over) the element
    const big = r.width > 280 || r.height > 120;
    const ax = big ? s.x : r.left + r.width / 2;
    const below = big ? s.y + 18 : r.bottom + gap, above = big ? s.y - 12 - t.height : r.top - gap - t.height;
    const top = below + t.height <= H - 4 || above < 4 ? below : above;
    setPos({ left: Math.max(4, Math.min(W - t.width - 4, ax - t.width / 2)), top: Math.max(4, Math.min(H - t.height - 4, top)) });
  }, [s]);
  if (!s) return null;
  const { c } = s;
  return createPortal(
    <div ref={ref} className="tt" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}>
      <div className="tt-main"><span className="tt-text">{c.text}</span>{c.keys?.length ? <Keys keys={c.keys} /> : null}</div>
      {c.detail ? <div className="tt-detail">{c.detail}</div> : null}
    </div>,
    document.body,
  );
};
