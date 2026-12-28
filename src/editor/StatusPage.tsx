// The status page: which version of phantasma this is, and what it can use on this machine — AI services and their keys,
// local AI models, Python environments, programs, packages, settings, caches — each with its state, size, date and how
// to set it up. Shown in Settings → Status (api="api/status": the project's, its .env counts) and in the project
// manager's Status tab (api="/api/status", mounted by statusEntry.tsx). The server looks (server/statusApi.ts); the
// browser adds what only it can tell (GPU, WebCodecs). "Check online" is the only thing here that asks a service.
// Styles: status.css (own file: the manager page has none of the editor's styles).
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STATE_LABEL, type EditorStatus, type StatusItem, type StatusOnline, type StatusRow, type StatusState } from '../core/editorStatus';
import { bytesLabel } from '../core/storage';
import './status.css';

const get = <T,>(u: string): Promise<T> => fetch(u).then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error ?? r.statusText)))));
const dateLabel = (t: number) => {
  const d = new Date(t);
  return d.toLocaleDateString([], d.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
};
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : dateLabel(t);
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** the order of the filter chips, and the states that need someone to act */
const STATES: StatusState[] = ['missing', 'warn', 'ok', 'optional', 'unused', 'info'];
const ATTENTION = new Set<StatusState>(['missing', 'warn']);
/** sections whose sizes add up to a total worth showing (the disk section's overlap: the caches hold the models) */
const TOTALS = new Set(['models', 'python', 'other-models']);

const Copy: React.FC<{ text: string }> = ({ text }) => {
  const [done, setDone] = useState(false);
  return (
    <button className="es-copy" title="copy" onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}>
      {done ? <L.Check /> : <L.Copy />}
    </button>
  );
};

/** what the browser can tell about itself and the computer it runs on (which may not be the server's) */
function useBrowserRows(): StatusRow[] {
  const [rows, setRows] = useState<StatusRow[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: StatusRow[] = [];
      const uad = (navigator as any).userAgentData;
      let brands: { brand: string; version: string }[] = uad?.brands ?? [];
      try { if (uad?.getHighEntropyValues) brands = (await uad.getHighEntropyValues(['fullVersionList'])).fullVersionList ?? brands; } catch { /* not given */ }
      const brand = brands.find((b) => !/not.?a.?brand|chromium/i.test(b.brand)) ?? brands.find((b) => /chromium/i.test(b.brand));
      out.push({ k: 'Browser', v: brand ? `${brand.brand} ${brand.version}` : navigator.userAgent });
      let gpu = '—', webgl2 = false;
      try {
        const c = document.createElement('canvas');
        const gl2 = c.getContext('webgl2');
        webgl2 = !!gl2;
        const gl = (gl2 ?? c.getContext('webgl')) as WebGLRenderingContext | null;
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        if (gl) gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch { /* no WebGL */ }
      out.push({ k: 'GPU', v: gpu }, { k: 'WebGL 2', v: webgl2 ? 'yes' : 'no: the renderer needs it' });
      const VE = (window as any).VideoEncoder, VD = (window as any).VideoDecoder;
      let codecs = `no: preview and export need it${window.isSecureContext ? '' : ' (this page is not a secure context: open it over https, or on localhost)'}`;
      if (VE && VD) {
        const can = async (codec: string) => { try { return !!(await VE.isConfigSupported({ codec, width: 1920, height: 1080, bitrate: 8e6, framerate: 30 })).supported; } catch { return false; } };
        const names = ['H.264', 'HEVC', 'VP9', 'AV1'];
        const ok = await Promise.all(['avc1.640028', 'hvc1.1.6.L123.B0', 'vp09.00.40.08', 'av01.0.08M.08'].map(can));
        codecs = `encodes 1080p as ${names.filter((_, i) => ok[i]).join(', ') || 'nothing'}`;
      }
      out.push({ k: 'WebCodecs', v: codecs });
      out.push({ k: 'Screen', v: `${screen.width} × ${screen.height} · ${window.devicePixelRatio}× pixels` });
      const mem = (navigator as any).deviceMemory;
      out.push({ k: 'Its computer', v: `${plural(navigator.hardwareConcurrency || 0, 'thread')}${mem ? ` · ${mem} GB memory or more` : ''}` });
      if (live) setRows(out);
    })();
    return () => { live = false; };
  }, []);
  return rows;
}

const Kv: React.FC<{ rows: StatusRow[] }> = ({ rows }) => (
  <div className="es-kv">
    {rows.map((r, i) => (
      <React.Fragment key={i}>
        <span className="dim">{r.k}</span>
        <span className={r.mono ? 'mono' : ''}>{r.v}</span>
      </React.Fragment>
    ))}
  </div>
);

const Item: React.FC<{ it: StatusItem; open: boolean; toggle: () => void; measuring: boolean; check?: { ok: boolean; text: string }; checkedAt?: number }> = ({ it, open, toggle, measuring, check, checkedAt }) => (
  <div id={`es-${it.id}`} className={`es-item ${open ? 'on' : ''}`}>
    <button className="es-row" onClick={toggle} aria-expanded={open}>
      <L.ChevronRight className="es-chev" />
      <i className={`es-dot ${it.state}`} title={STATE_LABEL[it.state]} />
      <span className="es-name">
        <b>{it.label}</b>
        {it.detail ? <span className="es-detail" title={it.detail}>{it.detail}</span> : null}
      </span>
      {check ? <span className={`es-check ${check.ok ? 'ok' : 'bad'}`} title={check.text}>{check.ok ? <L.Check /> : <L.X />}<span>{check.text}</span></span> : null}
      {(it.tags ?? []).map((t) => <span key={t} className={`es-tag ${t === 'paid' ? 'paid' : t === 'free' ? 'free' : ''}`}>{t}</span>)}
      <span className="es-num" title="space on disk">{it.bytes != null ? bytesLabel(it.bytes) : it.bytes === null ? (measuring ? '…' : '') : ''}</span>
      <span className="es-num dim" title={it.at ? `last changed ${new Date(it.at).toLocaleString()}` : undefined}>{it.at ? dateLabel(it.at) : ''}</span>
    </button>
    {open ? (
      <div className="es-more">
        {it.use ? <p><span className="dim">Used for </span>{it.use}</p> : null}
        {it.note ? <p className={ATTENTION.has(it.state) ? 'es-warn' : ''}>{it.note}</p> : null}
        {check ? <p className={check.ok ? 'es-good' : 'es-warn'}>{check.ok ? <L.Check className="inl" /> : <L.X className="inl" />} {check.text}{checkedAt ? <span className="dim"> · checked {ago(checkedAt)}</span> : null}</p> : null}
        {it.fix ? <div className="es-code"><pre>{it.fix}</pre><Copy text={it.fix} /></div> : null}
        {it.rows?.length ? <Kv rows={it.rows} /> : null}
        {it.path ? <div className="es-path"><code>{it.path}</code><Copy text={it.path} /></div> : null}
        {it.at ? <p className="dim small">Last changed {new Date(it.at).toLocaleString()}</p> : null}
      </div>
    ) : null}
  </div>
);

export const StatusPage: React.FC<{ api: string }> = ({ api }) => {
  const [data, setData] = useState<EditorStatus | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<StatusOnline | null>(null);
  const [checking, setChecking] = useState(false);
  const [onlineErr, setOnlineErr] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<StatusState | 'all'>('all');
  const [q, setQ] = useState('');
  /** sections showing their quiet rows too */
  const [more, setMore] = useState<Set<string>>(() => new Set());
  const [, tick] = useState(0);
  const live = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const browser = useBrowserRows();

  const load = useCallback((refresh = false) => {
    clearTimeout(timer.current);
    setBusy(true);
    get<EditorStatus>(`${api}${refresh ? '?refresh=1' : ''}`)
      .then((j) => {
        if (!live.current) return;
        setData(j); setErr('');
        // sizes still being measured: look again shortly
        if (j.measuring) timer.current = setTimeout(() => load(), 1500);
      })
      .catch((e) => live.current && setErr(String(e?.message ?? e)))
      .finally(() => live.current && setBusy(false));
  }, [api]);
  useEffect(() => {
    live.current = true;
    load();
    void get<StatusOnline>(`${api}/online?cached=1`).then((j) => live.current && j.at && setOnline(j)).catch(() => undefined);
    const t = setInterval(() => tick((n) => n + 1), 15000);
    return () => { live.current = false; clearTimeout(timer.current); clearInterval(t); };
  }, [api, load]);

  const checkOnline = () => {
    setChecking(true); setOnlineErr('');
    get<StatusOnline>(`${api}/online`).then((j) => live.current && setOnline(j)).catch((e) => live.current && setOnlineErr(String(e?.message ?? e))).finally(() => live.current && setChecking(false));
  };
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const show = (id: string) => {
    setFilter('all'); setQ('');
    setOpen((s) => new Set(s).add(id));
    setTimeout(() => document.getElementById(`es-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const all = useMemo(() => data?.sections.flatMap((s) => s.items.map((it) => ({ it, sec: s }))) ?? [], [data]);
  const counts = useMemo(() => { const c: Partial<Record<StatusState, number>> = {}; for (const { it } of all) c[it.state] = (c[it.state] ?? 0) + 1; return c; }, [all]);
  const attention = all.filter(({ it }) => ATTENTION.has(it.state));
  const needle = q.trim().toLowerCase();
  const match = (it: StatusItem) => (filter === 'all' || it.state === filter) && (!needle || [it.label, it.detail, it.use, it.path, it.note, ...(it.tags ?? [])].some((s) => s?.toLowerCase().includes(needle)));

  if (!data) return <div className="es">{err ? <p className="es-warn"><L.TriangleAlert className="inl" /> {err}</p> : <p className="dim">Looking at what phantasma can use…</p>}</div>;
  const e = data.editor;
  const c = e.commit;
  const checkable = all.some(({ it }) => it.online);
  return (
    <div className="es">
      <div className="es-head">
        <div className="es-id">
          <div className="es-title">{e.name} <b>{e.version}</b></div>
          <div className="dim">
            {e.released ? <>released {dateLabel(new Date(`${e.released}T12:00:00`).getTime())}{e.title ? <> · {e.title}</> : null}</> : 'version without a changelog entry'}
          </div>
          {c ? (
            <div className="dim small" title={c.subject}>
              <L.GitCommitHorizontal className="inl" /> <code>{c.hash}</code> · {new Date(c.date).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {c.branch && c.branch !== 'HEAD' ? <> · {c.branch}</> : null}
              {c.since ? <> · {plural(c.since, 'commit')} after {e.version}</> : null}
              {c.changed ? <> · <span className="es-amber">{plural(c.changed, 'file')} changed, not committed</span></> : null}
            </div>
          ) : <div className="dim small">not a git checkout</div>}
        </div>
        <span className="grow" />
        <div className="es-actions">
          {checkable ? (
            <button onClick={checkOnline} disabled={checking} title="Check online — asks each AI service whether its key is accepted and its model is there, and APIMart for the balance (free requests)">
              {checking ? <L.LoaderCircle className="es-spin" /> : <L.Globe />} Check online
            </button>
          ) : null}
          <button onClick={() => load(true)} disabled={busy && !data.measuring} title="Refresh — look again: sizes are measured again and programs asked for their versions"><L.RefreshCw className={busy || data.measuring ? 'es-spin' : ''} /> Refresh</button>
          <span className="dim small">{data.measuring ? 'measuring sizes…' : `looked ${ago(data.at)}`}{online?.at ? ` · checked online ${ago(online.at)}` : ''}</span>
        </div>
      </div>
      {err ? <p className="es-warn"><L.TriangleAlert className="inl" /> {err}</p> : null}
      {onlineErr ? <p className="es-warn"><L.TriangleAlert className="inl" /> {onlineErr}</p> : null}

      <div className="es-bar">
        <button className={`es-chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All <span className="dim">{all.length}</span></button>
        {STATES.filter((s) => counts[s]).map((s) => (
          <button key={s} className={`es-chip ${filter === s ? 'on' : ''}`} onClick={() => setFilter(filter === s ? 'all' : s)}>
            <i className={`es-dot ${s}`} />{s === 'info' ? 'settings' : STATE_LABEL[s]} <span className="dim">{counts[s]}</span>
          </button>
        ))}
        <span className="grow" />
        <label className="es-search"><L.Search /><input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Find…" spellCheck={false} /></label>
      </div>

      {attention.length && filter === 'all' && !needle ? (
        <div className="es-attn">
          <div className="es-attn-h"><L.TriangleAlert /> {plural(attention.length, 'thing')} to look at</div>
          {attention.map(({ it, sec }) => (
            <button key={it.id} className="es-attn-row" onClick={() => show(it.id)} title="show it">
              <i className={`es-dot ${it.state}`} />
              <b>{it.label}</b>
              <span className="dim">{sec.label}</span>
              <span className="es-detail">{it.note ?? it.detail}</span>
            </button>
          ))}
        </div>
      ) : null}

      {data.sections.map((sec) => {
        const items = sec.items.filter(match);
        if (!items.length) return null;
        // quiet rows fold away unless the section is opened up, or a filter or search is on
        const folding = filter === 'all' && !needle && !more.has(sec.id);
        const shown = folding ? items.filter((it) => !it.quiet || open.has(it.id)) : items;
        const folded = items.length - shown.length;
        const sizes = sec.items.map((i) => i.bytes).filter((b) => b !== undefined);
        const total = TOTALS.has(sec.id) && sizes.length ? (sizes.some((b) => b === null) ? null : sizes.reduce<number>((a, b) => a + (b ?? 0), 0)) : undefined;
        return (
          <section key={sec.id} className="es-sec">
            <h4>
              <span>{sec.label}</span>
              <span className="dim">{items.length === sec.items.length ? sec.items.length : `${items.length} of ${sec.items.length}`}</span>
              <span className="grow" />
              {total !== undefined ? <span className="es-total" title="space on disk, all of them">{total === null ? '…' : bytesLabel(total)}</span> : null}
            </h4>
            {sec.hint ? <p className="dim small es-hint">{sec.hint}</p> : null}
            <div className="es-list">
              {shown.map((it) => (
                <Item key={it.id} it={it} open={open.has(it.id)} toggle={() => toggle(it.id)} measuring={data.measuring}
                  check={online?.checks[it.id]} checkedAt={online?.at} />
              ))}
              {folded ? (
                <button className="es-more-btn" onClick={() => setMore((s) => new Set(s).add(sec.id))}>
                  <L.ChevronDown /> Show {plural(folded, 'more')} <span className="dim">({sec.id === 'keys' ? 'at their default' : sec.id === 'packages' ? 'installed as asked' : 'nothing to see'})</span>
                </button>
              ) : filter === 'all' && !needle && more.has(sec.id) && items.some((it) => it.quiet) ? (
                <button className="es-more-btn" onClick={() => setMore((s) => { const n = new Set(s); n.delete(sec.id); return n; })}><L.ChevronUp /> Show less</button>
              ) : null}
            </div>
          </section>
        );
      })}
      {!all.some(({ it }) => match(it)) ? <p className="dim">Nothing matches.</p> : null}

      {filter === 'all' && !needle ? (
        <section className="es-sec">
          <h4><span>System</span></h4>
          <div className="es-sys">
            <div><div className="es-sys-h">Server computer</div><Kv rows={data.system} /></div>
            <div><div className="es-sys-h">This browser</div>{browser.length ? <Kv rows={browser} /> : <p className="dim">…</p>}</div>
          </div>
        </section>
      ) : null}
    </div>
  );
};
