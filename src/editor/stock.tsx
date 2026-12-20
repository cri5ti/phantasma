// Stock footage pieces shared by the stock browser (Media ▸ Stock) and the Plan board: provider choice + API budget,
// and the thumbnail of a stock clip (hover = enlarged preview, right-click = FootageMenu).
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { refMediaId } from '../core/storyboard';
import type { StockProvider, StockRef } from '../core/types';
import { status, STOCK_ORDER, type ServiceStatus } from './storyActions';
import { store, useStore } from './store';
import { usePersist } from './usePersist';

export function useServices() {
  const [st, setSt] = useState<ServiceStatus | null>(null);
  useEffect(() => { status().then(setSt).catch(() => {}); }, []);
  return st;
}

/** Chosen stock provider, coerced to one that has a key once the server status is known. */
export function useStockProvider(): [StockProvider, (v: StockProvider) => void] {
  const [v, set] = usePersist<StockProvider>('mv.stock', 'pixabay');
  const svc = useServices();
  const ok = svc ? STOCK_ORDER.filter((p) => svc.stock[p]?.available) : null;
  return [ok && ok.length && !ok.includes(v) ? ok[0] : v, set];
}

/** API budget of a provider, polled while visible: "pixabay 12/85 per 60s". */
export const StockUsage: React.FC<{ provider: StockProvider }> = ({ provider }) => {
  const [u, setU] = useState<any>(null);
  useEffect(() => {
    let alive = true;
    const poll = () => fetch('api/stock/usage').then((r) => r.json()).then((j) => alive && setU(j[provider]?.usage ?? null)).catch(() => {});
    poll();
    const id = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [provider]);
  if (!u) return null;
  const w = u.windows[0];
  const low = w.used >= w.budget * 0.8 || u.blockedFor || (u.providerRemaining !== undefined && u.providerRemaining < 50);
  const mins = (ms?: number) => (ms ? (ms < 90_000 ? `${Math.ceil(ms / 1000)}s` : `${Math.ceil(ms / 60_000)}min`) : '');
  return (
    <span className={low ? 'warn' : 'dim'} title={`API calls this ${w.per}: ${w.used} of our ${w.budget} budget (provider limit ${w.limit}).${u.providerRemaining !== undefined ? ` Provider counter: ${u.providerRemaining}${u.providerLimit ? `/${u.providerLimit}` : ''} left${u.resetsIn ? `, resets in ${mins(u.resetsIn)}` : ''}.` : ''} Searches are cached 24 h; thumbnails/previews don't count.`}>
      {u.blockedFor ? `paused ${mins(u.blockedFor)}` : `${w.used}/${w.budget} per ${w.per}`}{u.providerRemaining !== undefined && provider === 'pexels' ? ` · ${u.providerRemaining} left this month` : ''}
    </span>
  );
};

/** Provider dropdown: providers without a key are listed but disabled, with the reason as tooltip. */
export const StockSelect: React.FC<{ value: StockProvider; onChange: (p: StockProvider) => void }> = ({ value, onChange }) => {
  const svc = useServices();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as StockProvider)}>
      {STOCK_ORDER.map((p) => {
        const a = svc?.stock[p];
        return <option key={p} value={p} disabled={!!a && !a.available} title={a?.why}>{p}{a && !a.available ? ' (no key)' : ''}</option>;
      })}
    </select>
  );
};

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

/** Thumbnail to show for a ref: the local one once downloaded, else the provider CDN. */
export function refThumb(r: StockRef | undefined): string | undefined {
  if (!r) return undefined;
  const m = store.state.media.find((x) => x.id === (r.media ?? refMediaId(r)));
  return m?.thumb ? enc(m.thumb) : r.thumb;
}

// enlarged hover preview: appears after a short dwell so sweeping across the grid doesn't load every clip
let hoverTimer: ReturnType<typeof setTimeout> | null = null;
function hoverOn(ref: StockRef, el: HTMLElement) {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    const b = el.getBoundingClientRect();
    store.set({ hoverRef: { ref, x: b.left, y: b.top, w: b.width, h: b.height } });
  }, 350);
}
export function hoverOff() {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = null;
  if (store.state.hoverRef) store.set({ hoverRef: null });
}

export const RefThumb: React.FC<{ r: StockRef; on?: boolean; onClick?: (e: React.MouseEvent) => void; children?: React.ReactNode; draggable?: boolean }> = ({ r, on, onClick, children, draggable = true }) => {
  const local = useStore((s) => s.media.some((m) => m.id === (r.media ?? refMediaId(r))));
  return (
    <div
      className={`thumb ref ${on ? 'on' : ''}`}
      onClick={onClick}
      onMouseEnter={(e) => hoverOn(r, e.currentTarget)}
      onMouseLeave={hoverOff}
      onMouseDown={hoverOff}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); hoverOff(); store.set({ footMenu: { x: e.clientX, y: e.clientY, ref: r } }); }}
      title={`${r.provider} ${r.id}${r.author ? ` · ${r.author}` : ''} · ${r.width}×${r.height}${r.duration ? ` · ${r.duration}s` : ''}`}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('application/x-mv-ref', JSON.stringify(r))}
    >
      <img src={refThumb(r)} loading="lazy" />
      <span>{r.kind === 'video' ? `${r.duration ?? '?'}s` : 'img'}{local ? <> · <L.Check /> local</> : null}</span>
      <button className="peek-btn" title="preview big (Esc closes)" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); hoverOff(); store.set({ peek: r }); }}><L.Maximize2 /></button>
      {children}
    </div>
  );
};
