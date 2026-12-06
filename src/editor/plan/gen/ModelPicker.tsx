// The model list of the Generate bar: filterable, each model with its list price at the settings in the form (else a
// 720p 5 s clip / a 1K picture), ordered by name or price, favourites kept on top. A list of our own because a
// <select> can hold neither buttons nor columns.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelInfo } from '../../../core/gen';
import { fmtCredits, priceAt, priceTitle, resLabel, type PriceAt, type PriceInfo, type PriceWant } from '../../../core/genPrice';
import { gen, useSettings } from './state';

interface Props {
  gateway: string;
  models: ModelInfo[];
  model?: ModelInfo;
  /** shown on the button when there is no model */
  empty: string;
  /** the gateway publishes prices */
  priced: boolean;
  prices: Record<string, PriceInfo | null>;
  /** prices still being fetched */
  pending: number;
  want: PriceWant;
  onPick: (id: string) => void;
}

const byName = (a: ModelInfo, b: ModelInfo) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' });

export const ModelPicker: React.FC<Props> = ({ gateway, models, model, empty, priced, prices, pending, want, onPick }) => {
  const s = useSettings();
  const [open, setOpen] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const favs = new Set(Array.isArray(s.fav[gateway]) ? s.fav[gateway] : []);
  const at = (id: string): PriceAt | undefined => { const p = prices[id]; return p ? priceAt(p, want) : undefined; };
  const mine = model ? at(model.id) : undefined;
  useEffect(() => setOpen(null), [gateway, want.what]);
  return (
    <>
      <button ref={btn} className={`gm-btn ${open ? 'on' : ''}`} disabled={!models.length} title={mine ? `${model!.id}\nlist price: ${priceTitle(mine)}` : 'the model'}
        onClick={() => setOpen(open ? null : btn.current!.getBoundingClientRect())} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(btn.current!.getBoundingClientRect()); } }}>
        {model && favs.has(model.id) ? <L.Star className="gm-fav" /> : null}
        <span className="gm-cur">{model?.label ?? empty}</span>
        {mine ? <small className="gm-cost">{fmtCredits(mine)}</small> : null}
        <L.ChevronDown />
      </button>
      {open ? <List at={open} anchor={btn} close={() => { setOpen(null); btn.current?.focus(); }} dismiss={() => setOpen(null)} {...{ gateway, models, model, priced, prices, pending, want, onPick, favs, priceOf: at }} /> : null}
    </>
  );
};

type ListProps = Pick<Props, 'gateway' | 'models' | 'model' | 'priced' | 'prices' | 'pending' | 'want' | 'onPick'> & {
  at: DOMRect;
  anchor: React.RefObject<HTMLButtonElement | null>;
  favs: Set<string>;
  priceOf: (id: string) => PriceAt | undefined;
  close: () => void;
  dismiss: () => void;
};

const List: React.FC<ListProps> = ({ gateway, models, model, priced, prices, pending, want, onPick, at, anchor, favs, priceOf, close, dismiss }) => {
  const s = useSettings();
  const sort = priced ? s.sort : 'name';
  const [filter, setFilter] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);

  const q = filter.trim().toLowerCase();
  const shown = models.filter((m) => !q || `${m.id} ${m.label} ${m.owner ?? ''} ${m.tags?.join(' ') ?? ''}`.toLowerCase().includes(q));
  const value = (m: ModelInfo) => priceOf(m.id)?.value ?? Infinity;
  const ordered = [...shown].sort(sort === 'price' ? (a, b) => value(a) - value(b) || byName(a, b) : byName);
  const top = ordered.filter((m) => favs.has(m.id));
  const list = [...top, ...ordered.filter((m) => !favs.has(m.id))];

  // the row the arrow keys are on, by model: it stays with its model when prices arrive and the order changes
  const [cursor, setCursor] = useState(model?.id ?? '');
  const [moved, setMoved] = useState(0);
  const hi = Math.max(0, list.findIndex((m) => m.id === cursor));
  useLayoutEffect(() => { rows.current?.querySelector('.gm-row.hi')?.scrollIntoView({ block: 'nearest' }); }, [moved]);
  const go = (d: number) => { const m = list[(hi + d + list.length) % list.length]; if (m) { setCursor(m.id); setMoved((n) => n + 1); } };
  const pick = (id: string) => { onPick(id); close(); };

  const out = useRef(dismiss);
  out.current = dismiss;
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) out.current(); };
    const resize = () => out.current();
    window.addEventListener('mousedown', down, true);
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('resize', resize); };
  }, []);

  const width = Math.min(430, window.innerWidth - 16);
  const asked = want.what === 'text' ? 'per 1M tokens, in / out' : want.what === 'image' ? `${resLabel(want.resolution ?? '1K')}${(want.n ?? 1) > 1 ? ` ×${want.n}` : ''}` : `${resLabel(want.resolution ?? '720P')} · ${want.duration ?? 5} s${want.audio ? ' · with sound' : ''}`;
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div ref={box} className="gm-pop" style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - width - 8)), top: at.bottom + 4, width, maxHeight: Math.max(180, window.innerHeight - at.bottom - 12) }}
      onMouseDown={own} onWheel={own} onContextMenu={own} onDoubleClick={own}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(e.key === 'ArrowDown' ? 1 : -1); }
        else if (e.key === 'Enter') { e.preventDefault(); if (list[hi]) pick(list[hi].id); }
        else if (e.key === 'Escape') { e.preventDefault(); close(); }
      }}>
      <div className="gm-h">
        <input autoFocus placeholder={`filter ${models.length} model${models.length === 1 ? '' : 's'}…`} value={filter} onChange={(e) => { setFilter(e.target.value); setCursor(''); setMoved((n) => n + 1); }} />
        {priced ? (
          <button className="gm-sort" title={`sorted by ${sort} — click to sort by ${sort === 'name' ? 'price' : 'name'}`} onClick={() => { gen.set({ sort: sort === 'name' ? 'price' : 'name' }); setMoved((n) => n + 1); }}>
            {sort === 'name' ? <><L.ArrowDownAZ /> name</> : <><L.ArrowDown01 /> price</>}
          </button>
        ) : null}
      </div>
      {priced ? <div className="gm-sub" title="the gateway’s public list prices; the cost under the form is your account’s quote">list price in credits for <b>{asked}</b>{pending ? <span> · fetching {pending}…</span> : null}</div> : null}
      <div className="gm-rows" ref={rows} role="listbox">
        {list.map((m, i) => {
          const p = priceOf(m.id);
          return (
            <React.Fragment key={m.id}>
              {i === top.length && top.length ? <div className="gm-sep" /> : null}
              <div role="option" aria-selected={m.id === model?.id} data-model={m.id} className={`gm-row ${m.id === model?.id ? 'sel' : ''} ${i === hi ? 'hi' : ''}`} onMouseMove={() => setCursor(m.id)} onClick={() => pick(m.id)}>
                <button className={`gm-star ${favs.has(m.id) ? 'on' : ''}`} title={favs.has(m.id) ? 'remove from favourites' : 'favourite: keep at the top'} onClick={(e) => { e.stopPropagation(); gen.toggleFav(gateway, m.id); }}><L.Star /></button>
                <span className="gm-name" title={[m.label, m.tags?.join(', ')].filter(Boolean).join('\n')}>{m.label}</span>
                {priced ? (
                  <span className="gm-price" title={p ? priceTitle(p) : m.id in prices ? 'no list price published' : 'not fetched yet'}>
                    {p ? <>{p.differs ? <small>{p.spec}</small> : null}<b>{fmtCredits(p)}</b></> : <i>{m.id in prices ? '—' : '…'}</i>}
                  </span>
                ) : null}
              </div>
            </React.Fragment>
          );
        })}
        {!list.length ? <div className="gm-none">no model matches “{filter}”</div> : null}
      </div>
    </div>,
    document.body,
  );
};
