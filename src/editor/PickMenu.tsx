// A dropdown of things to add: columns of titled groups with a search box, floating over the page next to whatever
// opened it (+ effect, + Generator, the transition picker).
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDismiss } from './useDismiss';

export interface Anchor { left: number; right: number; top: number; bottom: number }
export const anchorOf = (el: Element): Anchor => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };

/** a floating panel below (or above) `anchor`, kept inside the window as its content changes */
export const Popover: React.FC<{ anchor: Anchor; opener?: Element | null; close: () => void; children: React.ReactNode }> = ({ anchor, opener, close, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useDismiss(ref, close, opener);
  useLayoutEffect(() => {
    const box = ref.current!, inner = body.current!;
    let above: boolean | null = null; // chosen once, so filtering doesn't make it jump sides
    const place = () => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = box.offsetWidth, h = inner.offsetHeight + 2;
      const under = vh - anchor.bottom - 12, over = anchor.top - 12;
      above ??= h > under && over > under;
      const room = Math.max(160, above ? over : under);
      const tall = Math.min(h, room);
      box.style.maxHeight = `${room}px`;
      box.style.top = `${Math.max(8, Math.min(vh - 8 - tall, above ? anchor.top - 4 - tall : anchor.bottom + 4))}px`;
      box.style.left = `${Math.max(8, Math.min(vw - 8 - w, anchor.left + w > vw - 8 ? anchor.right - w : anchor.left))}px`;
      box.style.opacity = '1';
    };
    const watch = new ResizeObserver(place);
    watch.observe(inner);
    window.addEventListener('resize', place);
    place();
    return () => { watch.disconnect(); window.removeEventListener('resize', place); };
  }, [anchor.left, anchor.top, anchor.right, anchor.bottom]);
  return createPortal(
    // (see-through until placed, not hidden: the search box must be able to take the focus right away)
    <div className="pick-pop" ref={ref} style={{ opacity: 0 }} onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.stopPropagation()}>
      <div ref={body}>{children}</div>
    </div>,
    document.fullscreenElement ?? document.body,
  );
};

export interface PickItem {
  key: string;
  label: string;
  hint?: string;
  /** a variation of the item above (a preset) */
  sub?: boolean;
  on?: boolean;
  disabled?: boolean;
  broken?: boolean;
  run: () => void;
}
export interface PickGroup { title: string; hint?: string; items: PickItem[]; empty?: string; footer?: React.ReactNode }

/** `columns` of groups; typing filters them all, Enter takes the first match */
export const PickMenu: React.FC<{ columns: PickGroup[][]; search?: string }> = ({ columns, search = 'Search…' }) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const match = (i: PickItem, g: PickGroup) => !q || `${i.label} ${g.title}`.toLowerCase().includes(q);
  const shown = columns.map((c) => c.map((g) => ({ ...g, items: g.items.filter((i) => match(i, g)) })).filter((g) => !q || g.items.length)).filter((c) => c.length);
  const first = shown.flat().flatMap((g) => g.items).find((i) => !i.disabled);
  return (
    <div className="pick">
      <input className="pick-search" autoFocus value={query} placeholder={search} spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && q) first?.run(); }} />
      <div className="pick-cols">
        {shown.map((c, n) => (
          <div className="pick-col" key={c[0]?.title ?? n}>
            {c.map((g) => (
              <div className="pick-group" key={g.title}>
                <div className="cat" title={g.hint}>{g.title}</div>
                {g.items.map((i) => (
                  <button key={i.key} disabled={i.disabled} title={i.hint}
                    className={`${i.sub ? 'sub' : ''} ${i.on ? 'on' : ''} ${i.broken ? 'broken' : ''} ${q && i === first ? 'first' : ''}`}
                    onClick={i.run}>{i.label}</button>
                ))}
                {!g.items.length && g.empty ? <div className="hint">{g.empty}</div> : null}
                {q ? null : g.footer}
              </div>
            ))}
          </div>
        ))}
        {!shown.length ? <div className="hint">Nothing matches.</div> : null}
      </div>
    </div>
  );
};
