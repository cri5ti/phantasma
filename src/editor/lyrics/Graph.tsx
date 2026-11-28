// The lyrics library is the generic history panel (history/HistoryPanel.tsx) on the 'sheet' scope, with the lyrics'
// own touches: each version's song profile, idea-board notes about it, and a text diff with the profile change.
import React, { useRef } from 'react';
import { analyzeSheet, profileDelta, profileSummary, type ProfileSummary } from '../../core/lyricMetrics';
import { diffLines, sheetToText, structureText } from '../../core/sheet';
import type { LyricSheet } from '../../core/types';
import { HistoryPanel, registerScopeUi } from '../history/HistoryPanel';
import { store } from '../store';
import { useDismiss } from '../useDismiss';
import { getVersion } from './actions';
import { currentAnalysis } from './analysis';
import { lx, sheet } from './state';

export const LANE_COLORS = ['#5b8cff', '#ff6b9a', '#3ddc97', '#ffc14d', '#b48cff', '#4dd4ff', '#ff8a4d', '#9be15d'];
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
const ago = (iso: string) => {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

registerScopeUi('sheet', {
  row: (v) => {
    const x = v.extra ?? {};
    const p = x.profile as ProfileSummary | undefined;
    return (
      <>
        <div className="dim">{ago(v.at)} · {v.source} · {x.lines ?? 0} lines · {fmt(x.duration ?? 0)}{v.note ? ` · ${v.note}` : ''}</div>
        {p ? <div className="dim prof" title="section sequence, syllables per beat, repeated lines, hook">{p.sections} · {p.density} syl/beat · {Math.round(p.repetition * 100)}% rep{p.hook ? ` · “${p.hook.text}”` : ''}</div> : null}
      </>
    );
  },
  badge: (v) => {
    const n = (store.state.project.storyboard?.board ?? []).filter((m) => m.versions?.includes(v.id)).length;
    return n ? <span className="nb" title="idea-board cards about this version" onClick={() => lx.set({ panel: 'board' })}> ✎{n}</span> : null;
  },
  compare: async (ia, ib) => {
    const load = async (id: string): Promise<{ sheet: LyricSheet; profile: ProfileSummary }> => {
      if (id === 'wc') return { sheet: sheet(), profile: profileSummary(currentAnalysis()) };
      const v = await getVersion(id);
      return { sheet: v.sheet, profile: v.profile ?? profileSummary(analyzeSheet(v.sheet)) };
    };
    const [a, b] = await Promise.all([load(ia), load(ib)]);
    const lines = (x: LyricSheet) => [`style: ${x.style}`, ...structureText(x).split('\n'), '', ...sheetToText(x).split('\n')];
    return { lines: diffLines(lines(a.sheet), lines(b.sheet)).map((o) => ({ op: o.op as '+' | '-' | '=', text: o.text })), notes: profileDelta(a.profile, b.profile) };
  },
});

export const Library: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => lx.set({ panel: null }));
  return (
    <div className="lx-drawer wide hist-in-lx" ref={ref}>
      <HistoryPanel scope="sheet" tab="snapshots" onClose={() => lx.set({ panel: null })} />
    </div>
  );
};
