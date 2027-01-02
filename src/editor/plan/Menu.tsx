// A small context menu (right-click on cards / the canvas): items with icons, separators, flyout submenus, an input row
// and a slider row.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Slider } from '../Slider';

export type MenuItem =
  | { sep: true }
  | { label: string; icon?: React.ReactNode; hint?: string; title?: string; disabled?: boolean; danger?: boolean; on?: boolean; run?: () => void; sub?: MenuItem[] }
  | { input: string; value?: string; icon?: React.ReactNode; onSubmit: (v: string) => void }
  | { slider: string; icon?: React.ReactNode; value: number; min: number; max: number; step: number; onChange: (v: number) => void; onReset?: () => void };

export const ContextMenu: React.FC<{ x: number; y: number; items: MenuItem[]; close: () => void }> = ({ x, y, items, close }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', close, { passive: true });
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('wheel', close); };
  }, []);
  return (
    <div className="pctx" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      <Items items={items} close={close} />
    </div>
  );
};

const Items: React.FC<{ items: MenuItem[]; close: () => void }> = ({ items, close }) => (
  <>
    {items.map((it, i) => {
      if ('sep' in it) return <div key={i} className="sep" />;
      if ('input' in it) {
        return (
          <div key={i} className="inp">
            {it.icon}
            <input placeholder={it.input} defaultValue={it.value} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && e.currentTarget.value.trim()) { it.onSubmit(e.currentTarget.value); close(); } }} />
          </div>
        );
      }
      if ('slider' in it) {
        return (
          <div key={i} className="sld">
            <span className="ic">{it.icon}</span><span>{it.slider}</span>
            <Slider value={it.value} min={it.min} max={it.max} step={it.step} onChange={it.onChange} />
            <i>{it.value}</i>
            <button className="rst" disabled={!it.onReset} onClick={() => it.onReset?.()} title="back to the default"><L.RotateCcw /></button>
          </div>
        );
      }
      return (
        <div key={i} className={`it ${it.sub ? 'has-sub' : ''}`}>
          <button className={`${it.danger ? 'danger' : ''} ${it.on ? 'on' : ''}`} disabled={it.disabled} title={it.title}
            onClick={() => { if (it.sub || !it.run) return; it.run(); close(); }}>
            <span className="ic">{it.icon}</span><span className="lb">{it.label}</span>{it.hint ? <i>{it.hint}</i> : null}{it.sub ? <i>▸</i> : null}
          </button>
          {it.sub ? <div className="pctx sub"><Items items={it.sub} close={close} /></div> : null}
        </div>
      );
    })}
  </>
);
