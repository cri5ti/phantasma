// Easings in the UI: their names, an icon of each drawn from the curve itself, and the dropdown that lists both.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ease, EASINGS } from '../core/params';
import { shape } from '../core/transitions';
import type { Easing } from '../core/types';
import { useDismiss } from './useDismiss';

/** an easing of the keyframes, or 'smooth' (quintic: the transitions and the background fade) */
export type EaseName = Easing | 'smooth';

export const EASE_LABELS: Record<EaseName, string> = {
  linear: 'Linear', bezier: 'Bezier (smooth)', easeInOut: 'Ease in-out', easeIn: 'Ease in', easeOut: 'Ease out', smooth: 'Smooth',
  expoIn: 'Expo in', expoOut: 'Expo out', backIn: 'Back in', backOut: 'Back out', hold: 'Hold', holdNext: 'Hold next',
};
export const isEaseName = (v: string): v is EaseName => Object.prototype.hasOwnProperty.call(EASE_LABELS, v);
export const easeLabel = (v: string) => (isEaseName(v) ? EASE_LABELS[v] : v);

// a 24 × 24 box: time runs left → right, from this key's value (bottom) to the next one's (top); "back" passes both
const X0 = 3, X1 = 21, Y0 = 18.5, Y1 = 5.5;
function curvePath(e: EaseName): string {
  // the holds jump: a corner, not a sampled curve
  if (e === 'hold') return `M${X0} ${Y0}H${X1}V${Y1}`;
  if (e === 'holdNext') return `M${X0} ${Y0}V${Y1}H${X1}`;
  // runs through its neighbours: the curve doesn't come to rest at the keys
  if (e === 'bezier') return `M${X0} ${Y0}C8 12 8 8 12 8S17 11 ${X1} ${Y1}`;
  const N = 32;
  const pts = Array.from({ length: N + 1 }, (_, i) => {
    const x = i / N;
    const v = e === 'smooth' ? shape(e, x) : ease(e, x);
    return `${+(X0 + x * (X1 - X0)).toFixed(2)} ${+(Y0 + v * (Y1 - Y0)).toFixed(2)}`;
  });
  return `M${pts.join('L')}`;
}
const paths = new Map<EaseName, string>();

export const EaseIcon: React.FC<{ e: string }> = ({ e }) => {
  if (!isEaseName(e)) return null;
  let d = paths.get(e);
  if (!d) paths.set(e, (d = curvePath(e)));
  return (
    <svg className="ease-ico" viewBox="0 0 24 24" aria-hidden>
      <path d={d} />
      <circle cx={X0} cy={Y0} r={2} />
      <circle cx={X1} cy={Y1} r={2} />
    </svg>
  );
};

interface MenuProps {
  /** holds the button and the list: a press outside it closes */
  wrap: React.RefObject<HTMLSpanElement | null>;
  value: string;
  options: readonly string[];
  pick: (v: string) => void;
  close: () => void;
}

const Menu: React.FC<MenuProps> = ({ wrap, value, options, pick, close }) => {
  useDismiss(wrap, close);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const a = wrap.current!.querySelector('button')!.getBoundingClientRect(), m = menu.current!;
    setPos({
      left: Math.max(8, Math.min(a.left, window.innerWidth - m.offsetWidth - 8)),
      top: a.bottom + 4 + m.offsetHeight <= window.innerHeight - 8 ? a.bottom + 4 : Math.max(8, a.top - 4 - m.offsetHeight),
    });
  }, []);
  const placed = !!pos;
  useEffect(() => {
    if (placed) (menu.current!.querySelector<HTMLElement>('[aria-selected="true"]') ?? menu.current!.querySelector('button'))?.focus();
  }, [placed]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.metaKey || e.ctrlKey) return; // Esc: useDismiss
      e.stopPropagation(); // the editor's keys wait while the list is open
      e.preventDefault();
      const items = [...menu.current!.querySelectorAll('button')], i = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) items[(Math.max(0, i) + step + items.length) % items.length].focus();
      else if (e.key === 'Enter' || e.key === ' ') items[i]?.click();
      else if (e.key === 'Tab') close();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return (
    <div className="ease-menu" ref={menu} role="listbox" style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      {options.map((o) => (
        <button key={o} type="button" role="option" aria-selected={o === value} onMouseEnter={(e) => e.currentTarget.focus()} onClick={() => pick(o)}>
          <EaseIcon e={o} />
          <span>{easeLabel(o)}</span>
          {o === value ? <L.Check /> : null}
        </button>
      ))}
    </div>
  );
};

/** choose an easing: the button shows the current one (icon, or icon and name), the list shows both for each */
export const EasePicker: React.FC<{
  value: string;
  onChange: (v: string) => void;
  options?: readonly string[];
  iconOnly?: boolean;
  className?: string;
  title?: string;
  disabled?: boolean;
}> = ({ value, onChange, options = EASINGS, iconOnly, className = 'ease-field', title, disabled }) => {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  return (
    <span className="ease-pick" ref={wrap}>
      <button type="button" className={`${className} ${open ? 'open' : ''}`} title={title} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <EaseIcon e={value} />
        {iconOnly ? null : <><span>{easeLabel(value)}</span><L.ChevronDown /></>}
      </button>
      {open && !disabled ? <Menu wrap={wrap} value={value} options={options} close={() => setOpen(false)} pick={(v) => { setOpen(false); if (v !== value) onChange(v); }} /> : null}
    </span>
  );
};
