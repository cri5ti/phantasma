// A dropdown's panel, floating at the element that opened it: under it, or over it when there is little room under it and
// more above; kept inside the window and never taller than the room on its side (what can shrink — a TreePick's list —
// shrinks and scrolls; the rest of the panel stays). In a portal with a fixed position, so no parent's overflow cuts it.
// Closes like the other popovers (useDismiss: Esc, a press or wheel outside it, the window losing focus).
import React, { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDismiss } from './useDismiss';

/** room kept free at the window's edges */
const EDGE = 8;

export const Floating: React.FC<{
  /** the element it hangs from (the dropdown's button) */
  opener: Element | null;
  close: () => void;
  className?: string;
  /** space between the opener and the panel */
  gap?: number;
  /** line its left edge up with the opener's (start), or its right edge (end: a button near the right of the window) */
  align?: 'start' | 'end';
  children: React.ReactNode;
}> = ({ opener, close, className, gap = 4, align = 'start', children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, close, opener);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !opener) return;
    let up: boolean | null = null; // chosen once: a search that shortens the list doesn't make it jump sides
    const place = () => {
      const a = opener.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const below = vh - a.bottom - gap - EDGE, above = a.top - gap - EDGE;
      if (up === null) { box.style.maxHeight = ''; up = box.offsetHeight > below && above > below; }
      box.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
      if (up) {
        box.style.top = 'auto';
        box.style.bottom = `${vh - a.top + gap}px`;
        // over the opener it grows upwards: its height stays as it opened, so filtering doesn't move the search box
        box.style.minHeight = '';
        box.style.minHeight = `${box.offsetHeight}px`;
      } else {
        box.style.bottom = 'auto';
        box.style.top = `${a.bottom + gap}px`;
      }
      const w = box.offsetWidth;
      box.style.left = `${Math.max(EDGE, Math.min(vw - EDGE - w, align === 'end' ? a.right - w : a.left))}px`;
      box.style.opacity = '1';
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [opener]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    // (see-through until placed, not hidden: a search box in it must be able to take the focus right away)
    <div ref={ref} className={`floating ${className ?? ''}`} style={{ position: 'fixed', zIndex: 700, opacity: 0 }}
      onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>,
    document.fullscreenElement ?? document.body,
  );
};
