// Rotary knob: drag up/down (Shift = fine), wheel steps, double-click resets. Log-scaled for frequencies/times.
import React, { useEffect, useRef, type RefObject } from 'react';

/** wheel over this element adjusts it instead of scrolling the panel (React's wheel handlers are passive) */
export function useWheelCapture(ref: RefObject<Element | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const f = (e: Event) => e.preventDefault();
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);
}

export interface KnobProps {
  value: number;
  min: number;
  max: number;
  def: number;
  label?: string;
  unit?: string;
  log?: boolean;
  step?: number;
  size?: number;
  color?: string;
  /** arc grows from the middle (pan, gain) */
  bipolar?: boolean;
  title?: string;
  onChange: (v: number) => void;
}

export function fmtValue(v: number, unit = '') {
  if (unit === '%') return `${Math.round(v * 100)}%`;
  if (unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)}k` : `${Math.round(v)}`;
  if (unit === 's') return v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2)}s`;
  if (unit === 'dB') return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
  if (unit === ':1') return `${v.toFixed(1)}:1`;
  if (unit === 'pan') return Math.abs(v) < 0.005 ? 'C' : `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`;
  return `${+v.toFixed(2)}`;
}

export const Knob: React.FC<KnobProps> = ({ value, min, max, def, label, unit, log, step, size = 34, color = '#5b8cff', bipolar, title, onChange }) => {
  const toN = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromN = (n: number) => {
    n = Math.max(0, Math.min(1, n));
    let v = log ? min * Math.pow(max / min, n) : min + n * (max - min);
    if (step) v = Math.round(v / step) * step;
    return +v.toFixed(6);
  };
  const n = Math.max(0, Math.min(1, toN(value)));
  const drag = useRef<{ y: number; n: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  useWheelCapture(svg);
  const onDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    drag.current = { y: e.clientY, n };
    document.body.classList.add('dw-dragging-v');
    const mv = (ev: MouseEvent) => {
      const d = drag.current!;
      onChange(fromN(d.n + (d.y - ev.clientY) / (ev.shiftKey ? 700 : 160)));
    };
    const up = () => {
      document.body.classList.remove('dw-dragging-v');
      window.removeEventListener('mousemove', mv);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', mv);
    window.addEventListener('mouseup', up);
  };
  const onWheel = (e: React.WheelEvent) => onChange(fromN(n - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.025)));
  const r = size / 2 - 3, c = size / 2;
  const A0 = 0.75 * Math.PI, A1 = 2.25 * Math.PI;
  const ang = (x: number) => A0 + x * (A1 - A0);
  const pt = (a: number, rr = r) => `${c + rr * Math.cos(a)} ${c + rr * Math.sin(a)}`;
  const arc = (a: number, b: number) => `M ${pt(a)} A ${r} ${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${pt(b)}`;
  const from = bipolar ? 0.5 : 0;
  const lo = Math.min(from, n), hi = Math.max(from, n);
  return (
    <div className="dw-knob" title={title ?? `${label ?? ''} — drag · wheel · Shift fine · double-click resets`} onDoubleClick={() => onChange(def)}>
      <svg ref={svg} width={size} height={size} onMouseDown={onDown} onWheel={onWheel}>
        <path d={arc(A0, A1)} stroke="#2e3342" strokeWidth={3} fill="none" strokeLinecap="round" />
        {hi - lo > 0.002 ? <path d={arc(ang(lo), ang(hi))} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" /> : null}
        <circle cx={c} cy={c} r={r - 4} fill="#1d2029" />
        <line x1={c} y1={c} x2={c + (r - 4) * Math.cos(ang(n))} y2={c + (r - 4) * Math.sin(ang(n))} stroke="#e6e8ee" strokeWidth={2} strokeLinecap="round" />
      </svg>
      {label ? <span className="dw-klabel">{label}</span> : null}
      <span className="dw-kval">{fmtValue(value, unit)}</span>
    </div>
  );
};
