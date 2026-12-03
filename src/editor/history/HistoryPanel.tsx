// The history panel, for any scope (lyrics, timeline, DAW …):
//   Snapshots — saved states as a git-like graph: save, load, fork, star, note, rename, delete, compare, autosaves
//   Actions   — this session's edits (the undo log) folded into time blocks; click one to go back (or forward) to it
// Scopes add their own touches through registerScopeUi (the lyrics show their song profile and board notes).
// <HistoryHost /> (App) shows it as a drawer: openHistory('daw').
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { groupActions, groupTitle, layoutGraph, type ActionGroup, type DiffLine, type SnapshotMeta } from '../../core/history';
import { openMenu, askText } from '../lyrics/menus';
import { store, useStore } from '../store';
import { SCOPES, scopeById } from './scopes';
import {
  baseOf, deleteSnapshot, ensureBaseFp, forkSnapshot, getSnapshot, isDirty, isOnMain, listSnapshots, loadSnapshot, mainOf, makeMain, nextSnapshotName, onSnapshotsChanged,
  patchSnapshot, saveSnapshot, startFresh,
} from './snapshots';
import './history.css';

// ---- per-scope extras -------------------------------------------------------------------------------------

export interface ScopeUi {
  /** extra line(s) under a snapshot */
  row?(m: SnapshotMeta): React.ReactNode;
  /** after the name */
  badge?(m: SnapshotMeta): React.ReactNode;
  /** compare two states (default: the scope's diff); 'wc' = the working state */
  compare?(a: string, b: string): Promise<{ lines: DiffLine[]; notes?: string[] }>;
}
const UIS = new Map<string, ScopeUi>();
export const registerScopeUi = (scope: string, ui: ScopeUi) => void UIS.set(scope, ui);

export const SCOPE_COLORS: Record<string, string> = { sheet: '#ff6b9a', daw: '#ffb547', timeline: '#5b8cff', story: '#3ddc97', plan: '#c9a3ff', project: '#8a90a0' };
const LANE_COLORS = ['#5b8cff', '#ff6b9a', '#3ddc97', '#ffc14d', '#b48cff', '#4dd4ff', '#ff8a4d', '#9be15d'];
const WC = 'wc';
const ROW = 54, LW = 16, PAD = 12, R = 5;
const ago = (t: number | string) => {
  const m = (Date.now() - (typeof t === 'number' ? t : new Date(t).getTime())) / 60000;
  return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// ---- drawer host ------------------------------------------------------------------------------------------

let open: { scope: string; tab: Tab } | null = null;
const subs = new Set<() => void>();
export function openHistory(scope: string, tab?: Tab) {
  const sc = scopeById(scope);
  open = { scope, tab: tab ?? (sc?.snapshots ? 'snapshots' : 'actions') };
  subs.forEach((f) => f());
}
export const closeHistory = () => { open = null; subs.forEach((f) => f()); };
export const toggleHistory = (scope: string, tab?: Tab) => (open?.scope === scope ? closeHistory() : openHistory(scope, tab));

export const HistoryHost: React.FC = () => {
  const o = useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => open);
  // stays open while you work (the log fills in as you edit): ✕, H or Esc close it
  useEffect(() => {
    if (!o) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('input, textarea, .lx-menu')) closeHistory(); };
    // capture: the stages handle Esc themselves (and stop it), this one closes the panel as well
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [o]);
  if (!o) return null;
  return <div className="hist-drawer"><HistoryPanel key={o.scope} scope={o.scope} tab={o.tab} onClose={closeHistory} /></div>;
};

// ---- panel ------------------------------------------------------------------------------------------------

type Tab = 'snapshots' | 'actions';

export const HistoryPanel: React.FC<{ scope: string; tab?: Tab; onClose?: () => void }> = ({ scope, tab: tab0, onClose }) => {
  const sc = scopeById(scope);
  const [tab, setTab] = useState<Tab>(tab0 ?? (sc?.snapshots ? 'snapshots' : 'actions'));
  return (
    <div className="hist">
      <div className="hist-h">
        <b>History</b><span className="hist-scope" style={{ '--sc': SCOPE_COLORS[scope] } as React.CSSProperties}>{sc?.label ?? scope}</span>
        <span className="hist-tabs">
          {sc?.snapshots ? <button className={tab === 'snapshots' ? 'on' : ''} onClick={() => setTab('snapshots')} title="saved states of this part of the project — a graph of versions and forks">Snapshots</button> : null}
          <button className={tab === 'actions' ? 'on' : ''} onClick={() => setTab('actions')} title="every edit of this session — click one to go back (or forward) to it">Actions</button>
        </span>
        <span className="grow" />
        {onClose ? <button onClick={onClose} title="close (Esc)"><L.X /></button> : null}
      </div>
      {tab === 'snapshots' && sc?.snapshots ? <Snapshots scope={scope} /> : <Actions scope={scope} />}
    </div>
  );
};

// ---- snapshots --------------------------------------------------------------------------------------------

const Snapshots: React.FC<{ scope: string }> = ({ scope }) => {
  const ui = UIS.get(scope);
  const sc = scopeById(scope)!.snapshots!;
  const project = useStore((s) => s.project);
  const [vs, setVs] = useState<SnapshotMeta[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [cmp, setCmp] = useState<string[]>([]);
  const [showAuto, setShowAuto] = useState(false);
  const [diff, setDiff] = useState<{ a: string; b: string; lines: DiffLine[]; notes?: string[] } | null>(null);
  const [, bump] = useState(0);
  const refresh = () => listSnapshots(scope).then((v) => { setVs(v); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => {
    void refresh();
    void nextSnapshotName(scope).then(setName);
    void ensureBaseFp(scope);
    return onSnapshotsChanged((s) => { if (s === scope) { void refresh(); bump((n) => n + 1); } });
  }, [scope]);
  const base = baseOf(scope);
  const cur = base?.id ?? null;
  const dirty = isDirty(scope);
  const main = mainOf(scope);
  const onMain = isOnMain(scope);
  const empty = sc.empty(sc.get(project));
  const act = (p: Promise<unknown>) => p.catch((e) => setErr(e.message));

  const save = () => act(saveSnapshot(scope, name.trim() || 'untitled').then(() => nextSnapshotName(scope).then(setName)));
  const fork = (v: SnapshotMeta, e: React.MouseEvent) => askText(e.clientX, e.clientY, `Fork from “${v.name}”`, `${v.name} alt`, (n) => { if (n.trim()) void act(forkSnapshot(scope, v.id, n.trim())); });
  const compare = async (ids: string[]) => {
    const nm = (id: string) => (id === WC ? 'working state' : vs?.find((v) => v.id === id)?.name ?? id);
    let r: { lines: DiffLine[]; notes?: string[] };
    if (ui?.compare) r = await ui.compare(ids[0], ids[1]);
    else {
      const load = async (id: string) => (id === WC ? sc.get(store.state.project) : (await getSnapshot(scope, id)).data);
      const [a, b] = await Promise.all(ids.map(load));
      r = { lines: sc.diff(a, b) };
    }
    setDiff({ a: nm(ids[0]), b: nm(ids[1]), ...r });
  };
  const toggle = (id: string) => setCmp((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c.slice(-1), id]));

  const g = useMemo(() => {
    if (!vs) return null;
    const nodes = [...vs.map((v) => ({ id: v.id, parent: v.parent, at: v.at, source: v.source })), { id: WC, parent: cur, at: '9999', source: 'wc' }];
    const lay = layoutGraph(nodes, (v) => v.source === 'auto' && !showAuto && v.id !== cur);
    return { ...lay, byId: new Map(lay.nodes.map((n) => [n.id, n])) };
  }, [vs, cur, showAuto]);
  const info = new Map((vs ?? []).map((v) => [v.id, v]));
  const x = (lane: number) => PAD + lane * LW;
  const y = (row: number) => row * ROW + ROW / 2;
  const gw = g ? PAD * 2 + Math.max(0, g.lanes - 1) * LW : 0;
  const col = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length];
  const autos = (vs ?? []).filter((v) => v.source === 'auto').length;

  return (
    <>
      <div className="hist-cur">
        {sc.main && main ? <div className="dim">{onMain ? <><span className="main-tag">main</span> you are editing the main version</> : <>draft — the main version stays <b>{vs?.find((v) => v.id === main.id)?.name ?? main.name}</b></>}</div> : null}
        <div>working state{base ? <> of <b>{base.name}</b></> : <span className="dim"> · not saved yet (starts a new line)</span>}{dirty ? <span className="mod"> · modified</span> : null}</div>
        <div className="hist-row">
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void save(); }} placeholder="snapshot name" />
          <button className="accent" disabled={empty} onClick={() => void save()} title={cur ? 'saved as the next step after the snapshot you started from — if that one already has a successor, this starts a fork' : 'save the current state'}>Save snapshot</button>
          {sc.main && !onMain ? <button disabled={empty} onClick={() => void act(makeMain(scope))} title="save this draft and make it the main version">Make main</button> : null}
          {cur ? <button onClick={() => void act(startFresh(scope))} title="forget which snapshot this came from: the next save starts a separate line — for a full rewrite">Start fresh</button> : null}
        </div>
        {autos ? <label className="chk dim" title="automatic snapshots kept before something replaced the working state (loading another, AI rewrites…)"><input type="checkbox" checked={showAuto} onChange={(e) => setShowAuto(e.target.checked)} /> show {autos} autosave{autos > 1 ? 's' : ''}</label> : null}
        {err ? <div className="err">{err}</div> : null}
      </div>
      <div className="hist-list">
        {!g ? <div className="hint pad">loading…</div> : !vs!.length ? <div className="hint pad">No snapshots yet. Save one when this is in a good state, then keep going: saving after loading an older one forks a branch you can see here. Loading keeps an automatic snapshot of unsaved work.</div> : (
          <div className="hist-graph" style={{ height: g.nodes.length * ROW }}>
            <svg width={gw} height={g.nodes.length * ROW} className="hist-gsvg">
              {g.nodes.map((n) => {
                const p = n.parent ? g.byId.get(n.parent) : null;
                if (!p) return null;
                const d = p.lane === n.lane ? `M${x(n.lane)},${y(n.row)} V${y(p.row)}` : `M${x(n.lane)},${y(n.row)} V${y(p.row) - 22} Q${x(n.lane)},${y(p.row)} ${x(p.lane)},${y(p.row)}`;
                return <path key={`e${n.id}`} d={d} stroke={col(n.lane)} strokeWidth={2} fill="none" strokeDasharray={n.id === WC ? '3 3' : undefined} opacity={0.85} />;
              })}
              {g.nodes.map((n) => {
                const v = info.get(n.id);
                const isCur = n.id === cur || (n.id === WC && !cur);
                return (
                  <circle key={n.id} cx={x(n.lane)} cy={y(n.row)} r={n.id === WC ? R - 1 : R} fill={n.id === WC || v?.source === 'auto' ? 'var(--bg-1)' : col(n.lane)} stroke={col(n.lane)} strokeWidth={2} strokeDasharray={n.id === WC ? '2 2' : undefined}>
                    {isCur ? <animate attributeName="r" values={`${R};${R + 1.5};${R}`} dur="2s" repeatCount="indefinite" /> : null}
                  </circle>
                );
              })}
            </svg>
            {g.nodes.map((n) => {
              const top = n.row * ROW;
              if (n.id === WC) {
                return (
                  <div key={n.id} className="hist-gr wc" style={{ top, height: ROW, paddingLeft: gw }}>
                    <div className="info"><div className="nm">working state{dirty ? <span className="mod"> · modified</span> : ''}</div>
                      <div className="dim">{cur ? `next save follows “${base!.name}”${vs!.some((v) => v.parent === cur) ? ' — as a fork' : ''}` : 'next save starts a new line'}</div></div>
                    {cur ? <button onClick={() => void compare([cur, WC])} title="what changed since the snapshot it came from">Diff</button> : null}
                  </div>
                );
              }
              const v = info.get(n.id)!;
              const pv = v.parent ? info.get(v.parent) : null;
              const rename = (e: React.MouseEvent) => askText(e.clientX, e.clientY, 'Rename snapshot', v.name, (t) => { if (t.trim()) void act(patchSnapshot(scope, v.id, { name: t.trim() })); });
              return (
                <div key={n.id} className={`hist-gr ${cur === v.id ? 'cur' : ''} ${v.source}`} style={{ top, height: ROW, paddingLeft: gw }}>
                  <input type="checkbox" checked={cmp.includes(v.id)} onChange={() => toggle(v.id)} title="pick two to compare" />
                  <div className="info">
                    <div className="nm" onDoubleClick={rename}>
                      {v.starred ? <span className="star">★ </span> : null}{v.name}{main?.id === v.id ? <span className="main-tag" title="the main version">main</span> : null}{n.kids > 1 ? <span className="fk" title={`${n.kids} snapshots continue from here`}> ⑂{n.kids}</span> : null}{ui?.badge?.(v)}
                    </div>
                    {ui?.row ? ui.row(v) : <div className="dim">{ago(v.at)} · {v.source}{v.summary ? ` · ${v.summary}` : ''}{v.note ? ` · ${v.note}` : ''}</div>}
                  </div>
                  <button onClick={() => void act(loadSnapshot(scope, v.id))} title="load it as the working state — unsaved changes are kept as an autosave first; the load itself can be undone">Load</button>
                  <button onClick={(e) => fork(v, e)} title="start a branch here: loads this snapshot and saves a new one under another name">Fork</button>
                  <button onClick={(e) => openMenu(e.clientX, e.clientY, [
                    ...(sc.main ? [{ label: main?.id === v.id ? 'This is the main version' : 'Make this the main version', disabled: main?.id === v.id, on: () => void act(makeMain(scope, v.id)) }] : []),
                    { label: 'Rename…', on: () => rename(e) },
                    { label: 'Add a note…', on: () => askText(e.clientX, e.clientY, 'Note on this snapshot', v.note ?? '', (t) => void act(patchSnapshot(scope, v.id, { note: t.trim() }))) },
                    { label: v.starred ? 'Unstar' : 'Star (a stable one)', on: () => void act(patchSnapshot(scope, v.id, { starred: !v.starred })) },
                    '-',
                    ...(pv ? [{ label: `Diff against “${pv.name}” (its parent)`, on: () => void compare([pv.id, v.id]) }] : []),
                    { label: 'Diff against the working state', on: () => void compare([v.id, WC]) },
                    '-',
                    { label: 'Delete (children move up)', disabled: main?.id === v.id, on: () => void act(deleteSnapshot(scope, v.id)) },
                  ])}>⋯</button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {cmp.length === 2 ? <div className="hist-row pad"><button className="accent" onClick={() => void compare(cmp)}>Compare the two selected</button></div> : null}
      {diff ? (
        <div className="hist-diff">
          <div className="hist-h"><span><span className="del">− {diff.a}</span>  <span className="ins">+ {diff.b}</span></span><span className="grow" /><button onClick={() => setDiff(null)}><L.X /></button></div>
          {diff.notes?.length ? <ul className="hist-notes">{diff.notes.map((d) => <li key={d}>{d}</li>)}</ul> : null}
          <pre>{diff.lines.length ? diff.lines.map((o, i) => <div key={i} className={o.op === '-' ? 'del' : o.op === '+' ? 'ins' : o.op === '~' ? 'chg' : ''}>{o.op === '=' ? '  ' : o.op + ' '}{o.text}</div>) : <span className="dim">no differences</span>}</pre>
        </div>
      ) : null}
    </>
  );
};

// ---- actions ----------------------------------------------------------------------------------------------

const Actions: React.FC<{ scope: string }> = ({ scope }) => {
  useStore((s) => s.histVer);
  const [only, setOnly] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const { entries, ptr } = store.actions;
  const groups = useMemo(() => groupActions(entries), [entries.length, entries[entries.length - 1]?.at, entries[entries.length - 1]?.count]);
  const shown = groups.filter((g) => !only || g.scope === scope || g.first === 0).reverse();
  const sc = scopeById(scope);
  const isOpen = (g: ActionGroup) => open.has(g.first) || (ptr >= g.first && ptr <= g.last && g.runs.length > 1);
  const flip = (g: ActionGroup) => setOpen((s) => { const n = new Set(s); if (n.has(g.first)) n.delete(g.first); else n.add(g.first); return n; });
  const jumpTip = 'go back (or forward) to right after this — the whole project, every stage. Later actions stay here to redo until you make a new edit';
  const snaps = (from: number, to: number) => entries.slice(from, to + 1).flatMap((e) => e.snaps ?? []);
  return (
    <>
      <div className="hist-cur">
        <div className="hist-row">
          <button disabled={ptr === 0} onClick={() => store.doUndo()} title="undo (⌘Z)"><L.Undo2 /> Undo</button>
          <button disabled={ptr === entries.length - 1} onClick={() => store.doRedo()} title="redo (⇧⌘Z)"><L.Redo2 /> Redo</button>
          <span className="grow" />
          {sc ? <label className="chk dim" title={`hide actions on other parts of the project (going back still moves the whole project)`}><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> only {sc.label}</label> : null}
        </div>
        <div className="dim">{entries.length - 1} action{entries.length === 2 ? '' : 's'} this session{ptr < entries.length - 1 ? ` · ${entries.length - 1 - ptr} undone (redo-able)` : ''}</div>
      </div>
      <div className="hist-list">
        {shown.map((g) => {
          const future = g.first > ptr;
          const here = ptr >= g.first && ptr <= g.last;
          const sn = snaps(g.first, g.last);
          const single = g.runs.length === 1;
          return (
            <div key={g.first} className={`hist-grp ${future ? 'future' : ''} ${here ? 'here' : ''}`} style={{ '--sc': SCOPE_COLORS[g.scope] ?? '#8a90a0' } as React.CSSProperties}>
              <div className="hist-gh" onClick={() => (single ? store.jump(g.last) : flip(g))} title={single ? jumpTip : 'click to expand'}>
                <span className="hist-chip">{scopeById(g.scope)?.label ?? (g.first === 0 ? 'Start' : g.scope)}</span>
                <span className="t">{g.first === 0 ? entries[0].label : groupTitle(g)}</span>
                {sn.map((s, i) => <span key={i} className="hist-snap" title={`snapshot saved here (${scopeById(s.scope)?.label})`}>◆ {s.name}</span>)}
                <span className="grow" />
                <span className="dim when" title={new Date(g.at0).toLocaleString()}>{g.at1 - g.at0 > 60000 ? `${clock(g.at0)}–${clock(g.at1)}` : clock(g.at1)}</span>
                {!single ? <span className="dim">{isOpen(g) ? <L.ChevronDown /> : <L.ChevronRight />}</span> : here && ptr === g.last ? <L.CornerDownLeft className="cur" /> : null}
              </div>
              {!single && isOpen(g) ? [...g.runs].reverse().map((r) => (
                <div key={r.first} className={`hist-run ${r.first > ptr ? 'future' : ''} ${ptr >= r.first && ptr <= r.last ? 'here' : ''}`} onClick={() => store.jump(r.last)} title={jumpTip}>
                  <span>{r.label}{r.count > 1 ? <span className="dim"> ×{r.count}</span> : null}</span>
                  {snaps(r.first, r.last).map((s, i) => <span key={i} className="hist-snap">◆ {s.name}</span>)}
                  <span className="grow" />
                  <span className="dim when">{ago(entries[r.last].at)}</span>
                  {ptr >= r.first && ptr <= r.last ? <L.CornerDownLeft className="cur" /> : null}
                </div>
              )) : null}
            </div>
          );
        })}
      </div>
    </>
  );
};

export { SCOPES };
