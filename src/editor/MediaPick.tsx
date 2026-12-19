// A footage dropdown with previews: the list shows a thumbnail per item, the pane beside it a big preview of the
// hovered (or current) item — footage plays its proxy, muted and looping. Type to filter; ↑/↓ + Enter, Esc closes.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Comp, MediaItem } from '../core/types';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

export interface PickOpt {
  value: string;
  label: string;
  media?: MediaItem;
  comp?: Comp;
  disabled?: boolean;
}

const meta = (o: PickOpt) =>
  o.comp ? `composition · ${o.comp.duration.toFixed(1)}s` : o.media ? (o.media.kind === 'video' ? `${o.media.duration.toFixed(1)}s` : 'image') : '';

const Thumb: React.FC<{ o?: PickOpt; cls: string }> = ({ o, cls }) => (
  <span className={cls}>
    {o?.media?.thumb ? <img src={enc(o.media.thumb)} draggable={false} /> : o?.media?.kind === 'image' ? <img src={enc(o.media.src)} draggable={false} /> : o?.comp ? <L.SquareStack /> : <span className="dim">—</span>}
  </span>
);

const Preview: React.FC<{ o?: PickOpt }> = ({ o }) => {
  const m = o?.media;
  if (!o) return <div className="mpick-prev empty dim">nothing selected</div>;
  const ar = m && m.width && m.height ? m.height / m.width : 9 / 16;
  return (
    <div className="mpick-prev">
      <div className="mpick-prev-media" style={{ aspectRatio: `${1 / ar}` }}>
        {m?.thumb ? <img src={enc(m.thumb)} /> : null}
        {m?.kind === 'video' ? <video key={m.id} src={enc(m.proxy ?? m.src)} muted loop autoPlay playsInline preload="auto" />
          : m ? <img src={enc(m.src)} /> : <span className="mpick-comp"><L.SquareStack /></span>}
      </div>
      <b>{o.label}</b>
      {m ? <span className="dim">{m.width}×{m.height}{m.kind === 'video' ? ` · ${m.duration.toFixed(2)}s · ${m.fps}fps` : ' · image'}</span> : <span className="dim">{meta(o)}</span>}
      {m && !m.remote ? <span className="dim path">{m.src}</span> : null}
    </div>
  );
};

export const MediaPick: React.FC<{
  value: string;
  opts: PickOpt[];
  onPick: (v: string) => void;
  /** a "none" entry at the top */
  none?: string;
  title?: string;
}> = ({ value, opts, onPick, none, title }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hov, setHov] = useState<string | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const all = useMemo(() => (none !== undefined ? [{ value: '', label: none } as PickOpt, ...opts] : opts), [opts, none]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? all.filter((o) => o.value === '' || o.label.toLowerCase().includes(s) || o.media?.src.toLowerCase().includes(s)) : all;
  }, [all, q]);
  const cur = all.find((o) => o.value === value);
  const hovered = shown.find((o) => o.value === hov) ?? cur;

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const W = 520, H = 400;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - W - 8)), top: r.bottom + 4 + H < window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - H - 4) });
    setHov(value);
    setQ('');
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  }, [open]);
  // keep the highlighted row in view while stepping with the keys
  useEffect(() => { list.current?.querySelector('.mpick-row.hov')?.scrollIntoView({ block: 'nearest' }); }, [hov, open]);

  const pick = (o: PickOpt) => { if (o.disabled) return; onPick(o.value); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // timeline shortcuts stay quiet while typing here
    if (e.key === 'Escape') { setOpen(false); return; }
    const i = shown.findIndex((o) => o.value === hov);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = shown.length;
      if (!n) return;
      const j = i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      setHov(shown[j].value);
    }
    if (e.key === 'Enter') { const o = shown[i] ?? shown[0]; if (o) pick(o); }
  };

  return (
    <>
      <button ref={btn} className={`mpick-btn ${open ? 'open' : ''}`} onClick={() => setOpen(!open)} title={title}>
        <Thumb o={cur} cls="mpick-mini" />
        <span className="mpick-name">{cur?.label || value || none || 'choose…'}</span>
        <L.ChevronDown />
      </button>
      {open ? (
        <div className="mpick-pop" ref={pop} style={pos} onKeyDown={onKey}>
          <div className="mpick-left">
            <input autoFocus value={q} placeholder={`filter ${opts.length} items…`} onChange={(e) => setQ(e.target.value)} />
            <div className="mpick-list" ref={list}>
              {shown.map((o, i) => {
                const head = i === 0 || !!shown[i - 1].comp !== !!o.comp ? (o.comp ? 'Compositions' : o.media ? 'Footage' : null) : null;
                return (
                  <React.Fragment key={o.value || '∅'}>
                    {head ? <div className="mpick-cat">{head}</div> : null}
                    <div className={`mpick-row ${o.value === value ? 'cur' : ''} ${o.value === hov ? 'hov' : ''} ${o.disabled ? 'dis' : ''}`}
                      onMouseEnter={() => setHov(o.value)} onClick={() => pick(o)} title={o.disabled ? 'would nest the composition inside itself' : o.media?.src}>
                      <Thumb o={o} cls="mpick-mini" />
                      <span className="mpick-name">{o.label}</span>
                      <span className="dim">{meta(o)}</span>
                      {o.value === value ? <L.Check /> : null}
                    </div>
                  </React.Fragment>
                );
              })}
              {!shown.length ? <div className="dim mpick-cat">no match</div> : null}
            </div>
          </div>
          <Preview o={hovered} />
        </div>
      ) : null}
    </>
  );
};

/** the project's footage (+ compositions) as picker options */
export function footageOpts(media: MediaItem[], comps: Comp[] = [], kind: 'image' | 'video' | 'any' = 'any', canComp?: (id: string) => boolean): PickOpt[] {
  return [
    ...comps.map((c) => ({ value: `comp:${c.id}`, label: c.name, comp: c, disabled: canComp ? !canComp(c.id) : false })),
    ...media.filter((m) => kind === 'any' || m.kind === kind).map((m) => ({ value: m.id, label: m.id, media: m })),
  ];
}
