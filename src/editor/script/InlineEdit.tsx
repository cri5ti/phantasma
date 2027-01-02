// A label that turns into a text field where it stands: Enter (or leaving it) applies, Esc keeps the old text.
import React, { useEffect, useRef } from 'react';

export const InlineEdit: React.FC<{ value: string; onCommit: (v: string) => void; onCancel: () => void; className?: string; width?: number }> = ({ value, onCommit, onCancel, className, width }) => {
  const el = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; if (v === null || v.trim() === '' || v.trim() === value) onCancel(); else onCommit(v.trim()); };
  return (
    <input
      ref={el} className={`sc-inline ${className ?? ''}`} defaultValue={value} style={width ? { width } : undefined} spellCheck={false}
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
};

/** a small menu of choices at a point of the screen (the INT / EXT and time-of-day chips) */
export const ChipMenu: React.FC<{ x: number; y: number; title: string; options: string[]; current?: string; onPick: (o: string) => void; onClose: () => void }> = ({ x, y, title, options, current, onPick, onClose }) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, [onClose]);
  return (
    <div ref={box} className="sc-chipmenu" style={{ left: x, top: y }}>
      <div className="sc-chipmenu-h">{title}</div>
      {options.map((o) => <button key={o} className={o === current ? 'on' : ''} onClick={() => onPick(o)}>{o}</button>)}
    </div>
  );
};

/** a time typed where the clock is (the Time column): "12", "1:05.5", "+3", "-2". Enter applies, and so does leaving the box with something typed (clicking elsewhere); Esc cancels. `onCommit` gets the text. */
export const TimeInput: React.FC<{ value: string; box: DOMRect; onCommit: (v: string) => void; onCancel: () => void; hint?: string }> = ({ value, box, onCommit, onCancel, hint }) => {
  const el = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  // Enter on an empty box commits '' (it clears a paragraph's time); Esc cancels; leaving the box commits what was typed (nothing typed, or nothing changed: it is left as it was)
  const finish = (v: string | null) => { if (done.current) return; done.current = true; if (v === null) onCancel(); else onCommit(v.trim()); };
  return (
    <div className="sc-timein" style={{ left: Math.max(4, box.right - 92), top: box.top - 3 }}>
      <input ref={el} defaultValue={value} spellCheck={false} size={9}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
        }}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); finish(v && v !== value.trim() ? v : null); }} />
      {hint ? <small>{hint}</small> : null}
    </div>
  );
};
