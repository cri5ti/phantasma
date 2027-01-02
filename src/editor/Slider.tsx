// The panel's number controls. Both the slider and the number box are changed by dragging, always relative to the value
// at the press (a press alone never moves it): left / right at full speed, up / down 5× finer. Held keys change the
// speed while dragging: Shift 10× slower, Alt+Shift 100× slower, Cmd 10× faster. A click on the box without a drag edits
// it as usual.
import React, { useRef } from 'react';

const FINE = 1 / 5;
/** px of movement before a press counts as a drag */
const SLOP = 3;

/** drag speed from the held keys: Shift 10× slower, Alt+Shift 100× slower, Cmd 10× faster */
export const speed = (e: { shiftKey: boolean; altKey: boolean; metaKey: boolean }) =>
  (e.shiftKey ? (e.altKey ? 0.01 : 0.1) : 1) * (e.metaKey ? 10 : 1);

const decimals = (step: number) => Math.min(8, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)) + 1);
export const quantize = (v: number, step: number) => (step > 0 ? +(Math.round(v / step) * step).toFixed(decimals(step)) : v);

/** clamp to the range, which stretches to take in a value that was already outside it (typed in) */
export function clampFrom(v: number, from: number, min?: number, max?: number) {
  if (min !== undefined) v = Math.max(Math.min(min, from), v);
  if (max !== undefined) v = Math.min(Math.max(max, from), v);
  return v;
}

interface Scrub {
  value: number;
  min?: number;
  max?: number;
  step: number;
  /** value change per px of horizontal drag (`log`: of the value's logarithm) */
  perPx: number;
  /** a drag changes the value by ratios */
  log?: boolean;
  set: (v: number) => void;
  /** the press was released without a drag */
  click?: (e: MouseEvent) => void;
}

function scrub(e: React.MouseEvent, s: Scrub) {
  e.preventDefault(); // no text selection, no native caret / focus
  const el = e.currentTarget as HTMLElement;
  const focused = document.activeElement as HTMLElement | null;
  if (focused && focused !== el) focused.blur();
  let x = e.clientX, y = e.clientY, ax = 0, ay = 0;
  let dragging = false, vertical = false;
  // the drag adds up on the slider's own scale
  const log = !!s.log && s.value > 0;
  const on = (v: number) => (log ? Math.log(v) : v), off = (x: number) => (log ? Math.exp(x) : x);
  let raw = s.value, last = s.value;
  const move = (ev: MouseEvent) => {
    if (!(ev.buttons & 1)) return end(); // released outside the window
    if (!dragging) {
      const dx = Math.abs(ev.clientX - x), dy = Math.abs(ev.clientY - y);
      if (Math.max(dx, dy) < SLOP) return;
      dragging = true;
      vertical = dy > dx;
      x = ev.clientX; y = ev.clientY;
      el.blur();
      document.body.classList.add('ip-scrubbing');
      return;
    }
    const dx = ev.clientX - x, dy = ev.clientY - y;
    x = ev.clientX; y = ev.clientY;
    // the axis of the recent movement: hand jitter on the other one doesn't count
    ax = ax * 0.7 + Math.abs(dx); ay = ay * 0.7 + Math.abs(dy);
    if (ay > ax * 1.5) vertical = true;
    else if (ax > ay * 1.5) vertical = false;
    const k = speed(ev);
    raw = clampFrom(off(on(raw) + (vertical ? -dy * FINE : dx) * s.perPx * k), s.value, s.min, s.max);
    // slowed down, the value may land between steps (that is the point of going slower)
    const v = clampFrom(quantize(raw, k < 1 ? s.step * k : s.step), s.value, s.min, s.max);
    if (v !== last) { last = v; s.set(v); }
  };
  const end = (ev?: Event) => {
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('mouseup', end, true);
    window.removeEventListener('blur', end);
    document.body.classList.remove('ip-scrubbing');
    if (!dragging && ev?.type === 'mouseup') s.click?.(ev as MouseEvent);
  };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', end, true);
  window.addEventListener('blur', end);
}

export const DRAG_HINT = 'drag: ←→ change · ↑↓ 5× finer · Shift 10× slower · Alt+Shift 100× slower · Cmd 10× faster';

/** the length of a range on the slider's scale */
const reach = (min: number, max: number, log?: boolean) => (log ? Math.log(max / min) : max - min);

export const Slider: React.FC<{ value: number; min: number; max: number; step: number; onChange: (v: number) => void; title?: string; /** by ratios (min > 0) */ log?: boolean }> = ({ value, min, max, step, onChange, title, log }) => {
  const set = useRef(onChange);
  set.current = onChange; // a drag outlives renders (the playhead may move under it)
  const at = (v: number) => (max > min ? Math.max(0, Math.min(1, log ? Math.log(Math.max(v, min) / min) / Math.log(max / min) : (v - min) / (max - min))) * 100 : 0);
  const zero = at(min < 0 && max > 0 ? 0 : min), here = at(value);
  return (
    <div className="ip-slider" title={title ? `${title} — ${DRAG_HINT}` : DRAG_HINT}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        const w = (e.currentTarget as HTMLElement).clientWidth || 100;
        scrub(e, { value, min, max, step, log, perPx: reach(min, max, log) / w, set: (v) => set.current(v) });
      }}>
      <div className="ip-track">
        <i style={{ left: `${Math.min(zero, here)}%`, width: `${Math.abs(here - zero)}%` }} />
      </div>
      <b style={{ left: `${here}%` }} />
    </div>
  );
};

let measure: CanvasRenderingContext2D | null = null;
/** the caret position under the pointer in a right-aligned input */
function caretAt(el: HTMLInputElement, clientX: number) {
  measure ??= document.createElement('canvas').getContext('2d');
  if (!measure) return el.value.length;
  const cs = getComputedStyle(el);
  measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const right = el.getBoundingClientRect().right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
  let best = el.value.length, dist = Infinity;
  for (let i = el.value.length; i >= 0; i--) {
    const d = Math.abs(right - measure.measureText(el.value.slice(i)).width - clientX);
    if (d < dist) { dist = d; best = i; }
  }
  return best;
}

export interface NumBoxProps {
  value: number;
  /** the shown text (default: up to 3 decimals) */
  text?: string;
  step: number;
  min?: number;
  max?: number;
  /** value change per px dragged sideways: default one step; a slider's range / width */
  perPx?: number | (() => number);
  /** a drag changes it by ratios (perPx then is of its logarithm) */
  log?: boolean;
  onChange: (v: number) => void;
  disabled?: boolean;
  title?: string;
}

export const NumBox: React.FC<NumBoxProps> = ({ value, text, step, min, max, perPx, log, onChange, disabled, title }) => {
  const set = useRef(onChange);
  set.current = onChange;
  return (
    <input
      className="ip-num"
      type="number"
      step={step}
      disabled={disabled}
      title={title}
      value={text ?? String(+value.toFixed(3))}
      onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) set.current(v); }}
      onWheel={(e) => (e.target as HTMLInputElement).blur()}
      onMouseDown={(e) => {
        const el = e.currentTarget;
        // a draft being typed keeps the native mouse (placing the caret, selecting)
        if (e.button !== 0 || disabled || el.hasAttribute('data-num-edit')) return;
        if (e.detail > 1) { e.preventDefault(); el.select(); return; }
        const k = typeof perPx === 'function' ? perPx() : perPx ?? step;
        scrub(e, {
          value, min, max, step, log, perPx: k, set: (v) => set.current(v),
          click: (ev) => { el.focus(); const i = caretAt(el, ev.clientX); el.setSelectionRange(i, i); },
        });
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
};

/** a number with a range: slider + box (both drag over the same distance) */
export const NumControl: React.FC<NumBoxProps & { min: number; max: number }> = (p) => {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="ip-numctl" ref={ref}>
      <Slider value={p.value} min={p.min} max={p.max} step={p.step} log={p.log} onChange={p.onChange} />
      {/* the box has no range of its own: typing past the slider is allowed */}
      <NumBox value={p.value} text={p.text} step={p.step} onChange={p.onChange} disabled={p.disabled} title={p.title} log={p.log}
        perPx={() => reach(p.min, p.max, p.log) / (ref.current?.querySelector<HTMLElement>('.ip-slider')?.clientWidth || 100)} />
    </div>
  );
};
