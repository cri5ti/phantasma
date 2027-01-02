// A tiny icon button that opens a small panel under it, or over it when there is more room there (the Script and Storyboard stages' bars).
import * as L from 'lucide-react';
import React, { useRef, useState } from 'react';
import { Floating } from '../Floating';

export const DropPanel: React.FC<{ close: () => void; opener: Element | null; className?: string; children: React.ReactNode }> = ({ close, opener, className, children }) => (
  <Floating opener={opener} close={close} className={`sc-drop ${className ?? ''}`} gap={5}>{children}</Floating>
);
/** a tiny icon button that opens a small panel under it (or over it) */
export const Drop: React.FC<{ icon: React.ReactNode; title: string; className?: string; label?: string; children: (close: () => void) => React.ReactNode }> = ({ icon, title, className, label, children }) => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="sc-drop-wrap">
      <button ref={btn} className={`sc-tiny ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} title={title} aria-label={title}>{icon}{label ? <span>{label}</span> : null}<L.ChevronDown className="sc-caret" /></button>
      {open ? <DropPanel close={() => setOpen(false)} opener={btn.current} className={className}>{children(() => setOpen(false))}</DropPanel> : null}
    </span>
  );
};
