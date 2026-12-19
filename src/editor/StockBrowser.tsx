// Media ▸ Stock: search the stock providers (big tiles, up to 200 results at a time), preview, download into the
// project's stock/ folder (they become footage), place on the timeline, or send to the Plan board (right-click).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { refKey, refMediaId } from '../core/storyboard';
import type { StockRef } from '../core/types';
import { PeekOverlay } from './Peek';
import { RefThumb, StockSelect, StockUsage, hoverOff, useServices, useStockProvider } from './stock';
import { downloadPicks, searchAny, STOCK_ORDER, task } from './storyActions';
import { store, useStore } from './store';
import { usePersist } from './usePersist';

const PER_PAGE = [30, 60, 100, 200];

/** the last search and the selection, kept when leaving and re-entering the tab */
let memo = { q: '', results: [] as StockRef[], page: 1, total: 0, picked: [] as string[] };

export const placeOnTimeline = (r: StockRef) => {
  const id = r.media ?? refMediaId(r);
  store.set({ mediaSel: id, placing: { kind: 'media', id }, mode: 'edit', peek: null });
};

export const StockBrowser: React.FC = () => {
  const peek = useStore((s) => s.peek);
  const busy = useStore((s) => s.busy);
  const media = useStore((s) => s.media);
  const svc = useServices();
  const [provider, setProvider] = useStockProvider();
  const [kind, setKind] = usePersist<'video' | 'image'>('mv.find.kind', 'video');
  const [perPage, setPerPage] = usePersist<number>('mv.find.per', 60);
  const [tile, setTile] = usePersist<number>('mv.find.tile', 260);
  const [q, setQ] = useState(memo.q);
  const [results, setResults] = useState<StockRef[]>(memo.results);
  const [page, setPage] = useState(memo.page);
  const [total, setTotal] = useState(memo.total);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(memo.picked));
  const [hideLocal, setHideLocal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { memo = { q, results, page, total, picked: [...picked] }; }, [q, results, page, total, picked]);
  useEffect(() => () => { hoverOff(); store.set({ peek: null }); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (store.state.peek) store.set({ peek: null }); else setPicked(new Set());
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const running = !!busy && !busy.startsWith('⚠');
  const have = new Set(media.map((m) => m.id));
  const isLocal = (r: StockRef) => have.has(r.media ?? refMediaId(r));

  const doSearch = (pg = 1) => {
    const query = q.trim();
    if (!query) return inputRef.current?.focus();
    void task('Searching stock', async () => {
      const r = await searchAny(provider, query, kind, pg, perPage);
      const prev = pg === 1 ? [] : results;
      const seen = new Set(prev.map(refKey));
      setResults([...prev, ...r.items.filter((x) => !seen.has(refKey(x)))]);
      setPage(pg); setTotal(r.total);
      if (pg === 1) setPicked(new Set());
    });
  };
  const toggle = (r: StockRef) => setPicked((s) => { const n = new Set(s), k = refKey(r); if (!n.delete(k)) n.add(k); return n; });

  const shown = hideLocal ? results.filter((r) => !isLocal(r)) : results;
  const wanted = results.filter((r) => picked.has(refKey(r)) && !isLocal(r));
  const noKey = !!svc && !STOCK_ORDER.some((p) => svc.stock[p].available);

  return (
    <div className="stockscreen" style={{ '--tile': `${tile}px` } as React.CSSProperties}>
      <div className="find-bar">
        <StockSelect value={provider} onChange={setProvider} />
        {noKey ? <span className="warn" title="add a key to phantasma/.env or the song folder's .env and restart phantasma (npm start)">no stock API key set (PIXABAY_API_KEY / PEXELS_API_KEY)</span> : <StockUsage provider={provider} />}
        <select value={kind} onChange={(e) => setKind(e.target.value as any)}>
          <option value="video">video</option>
          <option value="image">photo</option>
        </select>
        <input ref={inputRef} className="grow" autoFocus value={q} placeholder="search stock footage…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && doSearch(1)} />
        <button className="accent" onClick={() => doSearch(1)} disabled={running}><L.Search /> Search</button>
        <label className="chk" title="results requested per search (Pixabay allows 200, Pexels 80)">per page
          <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}>{PER_PAGE.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <label className="chk" title="tile size">size
          <input type="range" min={140} max={520} step={10} value={tile} onChange={(e) => setTile(Number(e.target.value))} />
        </label>
        <label className="chk" title="hide clips already downloaded into the project"><input type="checkbox" checked={hideLocal} onChange={(e) => setHideLocal(e.target.checked)} /> hide local</label>
      </div>
      {picked.size ? (
        <div className="find-bar">
          <b>{picked.size} selected</b>
          <button className="accent" disabled={running || !wanted.length} onClick={() => void downloadPicks(wanted)} title="download into the project's stock/ folder, then build thumbnails and proxies"><L.Download /> Download{wanted.length ? ` (${wanted.length})` : ''}</button>
          <button onClick={() => setPicked(new Set())} title="Esc"><L.X /> Clear</button>
        </div>
      ) : null}

      <div className="find-body">
        <div className="find-grid" onScroll={hoverOff}>
          {shown.map((r) => (
            <RefThumb key={refKey(r)} r={r} on={picked.has(refKey(r))} onClick={() => toggle(r)}>
              <div className="ref-acts" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
                {isLocal(r)
                  ? <button title="place on the timeline" onClick={() => { hoverOff(); placeOnTimeline(r); }}><L.ArrowDownToLine /></button>
                  : <button title="download into the project" disabled={running} onClick={() => { hoverOff(); void downloadPicks([r]); }}><L.Download /></button>}
              </div>
              {r.tags?.length ? <em className="find-tags">{r.tags.slice(0, 4).join(' · ')}</em> : null}
            </RefThumb>
          ))}
          {!results.length ? <div className="hint pad">{running ? 'Searching…' : 'Search results appear here. Click tiles to select them for download; hover to play; right-click to send a clip to the Plan board.'}</div> : null}
          {results.length ? (
            <div className="find-more">
              <span className="dim">{results.length} loaded{total ? ` of ${total}` : ''}</span>
              <button disabled={running || (total > 0 && results.length >= total)} onClick={() => doSearch(page + 1)}>more…</button>
            </div>
          ) : null}
        </div>
        {peek ? <PeekOverlay r={peek} /> : null}
      </div>
    </div>
  );
};
