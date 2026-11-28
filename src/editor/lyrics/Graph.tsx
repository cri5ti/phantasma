// Library as a version graph: every saved version is a node, saving after loading an older one forks a branch.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeSheet, profileDelta, profileSummary, type ProfileSummary } from '../../core/lyricMetrics';
import { layoutVersions } from '../../core/lyricBoard';
import { diffLines, sheetToText, structureText } from '../../core/sheet';
import type { LyricSheet } from '../../core/types';
import { useDismiss } from '../useDismiss';
import {
  deleteVersion, forkVersion, getVersion, isDirtySinceVersion, listVersions, loadVersion, nextVersionName, patchVersion, renameVersion,
  saveVersion, startFresh, type VersionInfo,
} from './actions';
import { useStore } from '../store';
import { currentAnalysis } from './analysis';
import { askText, openMenu } from './menus';
import { lx, sheet, toast, useSheet } from './state';

const ROW = 58, LW = 16, PAD = 12, R = 5;
export const LANE_COLORS = ['#5b8cff', '#ff6b9a', '#3ddc97', '#ffc14d', '#b48cff', '#4dd4ff', '#ff8a4d', '#9be15d'];
const WC = 'working-copy';
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
const ago = (iso: string) => {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

export const Library: React.FC = () => {
  const s = useSheet();
  const cards = useStore((x) => x.project.storyboard?.board);
  const [vs, setVs] = useState<VersionInfo[] | null>(null);
  const [name, setName] = useState('');
  const [cmp, setCmp] = useState<string[]>([]);
  const [showAuto, setShowAuto] = useState(false);
  const [diff, setDiff] = useState<{ a: string; b: string; ops: ReturnType<typeof diffLines>; delta: string[] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => lx.set({ panel: null }));
  const refresh = () => listVersions().then(setVs).catch((e) => toast(e.message));
  useEffect(() => { refresh(); nextVersionName().then(setName); const f = () => refresh(); window.addEventListener('mv-versions', f); return () => window.removeEventListener('mv-versions', f); }, []);
  const dirty = isDirtySinceVersion();
  const cur = s.version?.id ?? null;

  const save = async () => { const n = name.trim() || 'untitled'; await saveVersion(n); toast(`saved “${n}”`); setName(await nextVersionName()); };
  const fork = (v: VersionInfo, e: React.MouseEvent) => askText(e.clientX, e.clientY, `Fork from “${v.name}”`, `${v.name} alt`, (n) => n.trim() && forkVersion(v.id, n.trim()).then(() => toast(`forked “${n.trim()}”`)).catch((er) => toast(er.message)));
  const compare = async (ids: string[]) => {
    const load = async (id: string): Promise<{ sheet: LyricSheet; profile: ProfileSummary }> => {
      if (id === WC) return { sheet: sheet(), profile: profileSummary(currentAnalysis()) };
      const v = await getVersion(id);
      return { sheet: v.sheet, profile: v.profile ?? profileSummary(analyzeSheet(v.sheet)) };
    };
    const [a, b] = await Promise.all(ids.map(load));
    const lines = (x: LyricSheet) => [`style: ${x.style}`, ...structureText(x).split('\n'), '', ...sheetToText(x).split('\n')];
    const nm = (id: string) => (id === WC ? 'working copy' : vs?.find((v) => v.id === id)?.name ?? id);
    setDiff({ a: nm(ids[0]), b: nm(ids[1]), ops: diffLines(lines(a.sheet), lines(b.sheet)), delta: profileDelta(a.profile, b.profile) });
  };
  const toggle = (id: string) => setCmp((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c.slice(-1), id]));

  const g = useMemo(() => {
    if (!vs) return null;
    const nodes = [...vs.map((v) => ({ id: v.id, parent: v.parent, at: v.at, source: v.source })), { id: WC, parent: cur, at: '9999', source: 'wc' }];
    // the working copy hangs off the version it was loaded from (and shows where the next save would go)
    const lay = layoutVersions(nodes, (v) => v.source === 'auto' && !showAuto && v.id !== cur);
    return { ...lay, byId: new Map(lay.nodes.map((n) => [n.id, n])) };
  }, [vs, cur, showAuto]);
  const info = new Map((vs ?? []).map((v) => [v.id, v]));
  const x = (lane: number) => PAD + lane * LW;
  const y = (row: number) => row * ROW + ROW / 2;
  const gw = g ? PAD * 2 + Math.max(0, g.lanes - 1) * LW : 0;
  const col = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length];

  return (
    <div className="lx-drawer wide" ref={ref}>
      <div className="lx-drawer-h">
        <b>History</b>
        <label className="chk dim" title="show the automatic snapshots taken before something replaced the working copy"><input type="checkbox" checked={showAuto} onChange={(e) => setShowAuto(e.target.checked)} /> autosaves</label>
        <span className="grow" /><button onClick={() => lx.set({ panel: null })}><L.X /></button>
      </div>
      <div className="lx-cur">
        working copy{s.version ? <> of <b>{s.version.name}</b></> : <span className="dim"> · not saved yet (starts a new line)</span>}{dirty ? <span className="mod"> · modified</span> : null}
        <div className="row">
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void save(); }} placeholder="version name" />
          <button className="accent" onClick={() => void save()} title={cur ? 'Ctrl+S — saved as the next step after the version you started from; if that already has a successor, this starts a fork' : 'Ctrl+S'}>Save</button>
          {cur ? <button onClick={() => startFresh()} title="forget which version this came from: the next save starts a separate line (for a full rewrite or regeneration)">Start fresh</button> : null}
        </div>
      </div>
      <div className="lx-vlist">
        {!g ? <div className="hint pad">loading…</div> : !vs!.length ? <div className="hint pad">No versions yet. Save one, then keep going: saving after loading an older version forks a branch you can see here. AI edits, alignment and switching keep automatic snapshots.</div> : (
          <div className="lx-graph" style={{ height: g.nodes.length * ROW }}>
            <svg width={gw} height={g.nodes.length * ROW} className="lx-gsvg">
              {g.nodes.map((n) => {
                const p = n.parent ? g.byId.get(n.parent) : null;
                if (!p) return null;
                const c = col(n.lane);
                const d = p.lane === n.lane
                  ? `M${x(n.lane)},${y(n.row)} V${y(p.row)}`
                  : `M${x(n.lane)},${y(n.row)} V${y(p.row) - 22} Q${x(n.lane)},${y(p.row)} ${x(p.lane)},${y(p.row)}`;
                return <path key={`e${n.id}`} d={d} stroke={c} strokeWidth={2} fill="none" strokeDasharray={n.id === WC ? '3 3' : undefined} opacity={0.85} />;
              })}
              {g.nodes.map((n) => {
                const v = info.get(n.id);
                const isCur = n.id === cur || (n.id === WC && !cur);
                return <circle key={n.id} cx={x(n.lane)} cy={y(n.row)} r={n.id === WC ? R - 1 : R} fill={n.id === WC ? 'var(--bg-1)' : v?.source === 'auto' ? 'var(--bg-1)' : col(n.lane)} stroke={col(n.lane)} strokeWidth={2} strokeDasharray={n.id === WC ? '2 2' : undefined}>
                  {isCur ? <animate attributeName="r" values={`${R};${R + 1.5};${R}`} dur="2s" repeatCount="indefinite" /> : null}
                </circle>;
              })}
            </svg>
            {g.nodes.map((n) => {
              const top = n.row * ROW;
              if (n.id === WC) {
                return (
                  <div key={n.id} className="lx-gr wc" style={{ top, height: ROW, paddingLeft: gw }}>
                    <div className="info"><div className="nm">working copy{dirty ? <span className="mod"> · modified</span> : ''}</div>
                      <div className="dim">{cur ? `next save follows “${s.version!.name}”${vs!.some((v) => v.parent === cur) ? ' — as a fork' : ''}` : 'next save starts a new line'}</div></div>
                    {cur ? <button onClick={() => compare([cur, WC])} title="what changed since the version it came from">Diff</button> : null}
                  </div>
                );
              }
              const v = info.get(n.id)!;
              const pv = v.parent ? info.get(v.parent) : null;
              const noteCount = (cards ?? []).filter((m) => m.versions?.includes(v.id)).length;
              return (
                <div key={n.id} className={`lx-gr ${cur === v.id ? 'cur' : ''} ${v.source}`} style={{ top, height: ROW, paddingLeft: gw }}>
                  <input type="checkbox" checked={cmp.includes(v.id)} onChange={() => toggle(v.id)} title="pick two to compare" />
                  <div className="info">
                    <div className="nm" onDoubleClick={(e) => askText(e.clientX, e.clientY, 'Rename version', v.name, (t) => t.trim() && renameVersion(v.id, t.trim()).then(refresh))}>
                      {v.starred ? <span className="star">★ </span> : null}{v.name}{n.kids > 1 ? <span className="fk" title={`${n.kids} versions continue from here`}> ⑂{n.kids}</span> : null}
                      {noteCount ? <span className="nb" title="idea-board cards about this version" onClick={() => lx.set({ panel: 'board' })}> ✎{noteCount}</span> : null}
                    </div>
                    <div className="dim">{ago(v.at)} · {v.source} · {v.lines} lines · {fmt(v.duration)}{v.note ? ` · ${v.note}` : ''}</div>
                    {v.profile ? <div className="dim prof" title="section sequence, syllables per beat, repeated lines, hook">{v.profile.sections} · {v.profile.density} syl/beat · {Math.round(v.profile.repetition * 100)}% rep{v.profile.hook ? ` · “${v.profile.hook.text}”` : ''}</div> : null}
                  </div>
                  <button onClick={() => loadVersion(v.id).then(refresh).catch((e) => toast(e.message))} title="load into the working copy (the current one is auto-saved if modified)">Load</button>
                  <button onClick={(e) => fork(v, e)} title="start a branch here: loads this version and saves a new one under another name">Fork</button>
                  <button onClick={(e) => openMenu(e.clientX, e.clientY, [
                    { label: 'Rename…', on: () => askText(e.clientX, e.clientY, 'Rename version', v.name, (t) => t.trim() && renameVersion(v.id, t.trim()).then(refresh)) },
                    { label: 'Add a note…', on: () => askText(e.clientX, e.clientY, 'Note on this version', v.note ?? '', (t) => patchVersion(v.id, { note: t.trim() }).then(refresh)) },
                    { label: v.starred ? 'Unstar' : 'Star', on: () => patchVersion(v.id, { starred: !v.starred }).then(refresh) },
                    '-',
                    ...(pv ? [{ label: `Diff against “${pv.name}” (its parent)`, on: () => void compare([pv.id, v.id]) }] : []),
                    { label: 'Diff against the working copy', on: () => void compare([v.id, WC]) },
                    '-',
                    { label: 'Delete (children move up)', on: () => deleteVersion(v.id).then(refresh) },
                  ])}>⋯</button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {cmp.length === 2 ? <div className="row pad"><button className="accent" onClick={() => compare(cmp)}>Compare the two selected</button></div> : null}
      {diff ? (
        <div className="lx-diff">
          <div className="lx-drawer-h"><span><span className="del">− {diff.a}</span>  <span className="ins">+ {diff.b}</span></span><span className="grow" /><button onClick={() => setDiff(null)}><L.X /></button></div>
          {diff.delta.length ? <ul className="lx-delta">{diff.delta.map((d) => <li key={d}>{d}</li>)}</ul> : <div className="dim pad">same profile</div>}
          <pre>{diff.ops.map((o, i) => <div key={i} className={o.op === '-' ? 'del' : o.op === '+' ? 'ins' : ''}>{o.op === '=' ? '  ' : o.op + ' '}{o.text}</div>)}</pre>
        </div>
      ) : null}
    </div>
  );
};
