// The "!" in the timeline toolbar: runs the analyzers (src/core/analyzers) over the project and lists what they found,
// a drop-down section per analyzer. Click an issue to jump to it (opens its composition, selects the clip, moves the
// playhead). Each analyzer can be switched off (remembered on this machine).
// The findings are also marked where they are: a red squiggle over the range on the offending clip (findings about no
// clip in particular: on the ruler), with a hover card that says what is wrong and dismisses it on the spot.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ANALYZERS, runAnalyzers, type Analyzer, type AnalyzerResult, type Issue } from '../core/analyzers';
import { clock, issueKey } from '../core/analyzers/types';
import { Tempo } from '../core/tempo';
import { anchorOf, Popover, type Anchor } from './PickMenu';
import { store, useStore } from './store';
import { useSetting } from './settingsStore';
import { exitComp, openComp } from './tracks';

const OFF_KEY = 'mv.analyzers.off';
const loadOff = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(OFF_KEY) ?? '[]')); } catch { return new Set(); } };
const MARKS_KEY = 'mv.analyzers.marks';
const loadMarks = (): boolean => { try { return localStorage.getItem(MARKS_KEY) !== '0'; } catch { return true; } };
const saveOff = (s: Set<string>) => { try { localStorage.setItem(OFF_KEY, JSON.stringify([...s])); } catch { /* ignore */ } };

/** let the project settle before analysing: an edit (a drag, typing a value) changes it many times a second */
const SETTLE = 350;

// ---- shared state: the menu runs the analysis, everything that marks findings reads it --------------------------

let results: AnalyzerResult[] = [];
let offSet = loadOff();
/** the marks on the timeline are shown (the list and the count work either way) */
let marksOn = loadMarks();
const setMarksOn = (on: boolean) => { marksOn = on; try { localStorage.setItem(MARKS_KEY, on ? '1' : '0'); } catch { /* ignore */ } publish(); };
const subs = new Set<() => void>();
const publish = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const setOffSet = (s: Set<string>) => { offSet = s; saveOff(s); publish(); };

/** runs the analyzers on the project as it is now, and again after every edit (mount once) */
function useAnalysisRunner() {
  const project = useStore((s) => s.project);
  const media = useStore((s) => s.media);
  const audio = useStore((s) => s.audio);
  const off = useSyncExternalStore(subscribe, () => offSet);
  // thresholds: Settings → Stages → Analyzers
  const cps = useSetting('an.cps'), dip = useSetting('an.crossfadeDip'), loopLong = useSetting('an.loopLong'), loopTail = useSetting('an.loopTail');
  useEffect(() => {
    const h = setTimeout(() => {
      const tempo = new Tempo(project.tempo ?? [], audio?.meta.beats ?? [], project.duration);
      results = runAnalyzers({ project, media, audio, tempo, opts: { cps, crossfadeDip: dip / 100, loopLong, loopTail } }, (id) => !off.has(id));
      publish();
    }, SETTLE);
    return () => clearTimeout(h);
  }, [project, media, audio, off, cps, dip, loopLong, loopTail]);
}

interface Shown { analyzer: Analyzer; issues: Issue[]; error?: string }

/** the findings that count: the dismissed ones taken out, and how many of those there were (stale keys don't count) */
function useShown(): { shown: Shown[]; dismissed: number; all: Issue[] } {
  const res = useSyncExternalStore(subscribe, () => results);
  const keys = useStore((s) => s.project.dismissed);
  return useMemo(() => {
    const gone = new Set(keys);
    let dismissed = 0;
    const shown: Shown[] = res.map((r) => ({ ...r, issues: r.issues.filter((x) => { const d = gone.has(issueKey(x)); if (d) dismissed++; return !d; }) }));
    return { shown, dismissed, all: shown.flatMap((r) => r.issues) };
  }, [res, keys]);
}

/** open an issue: its composition, its clip, the moment (scrolled into view) */
export function goTo(i: Issue) {
  const go = () => {
    const s = store.state;
    if (i.layer) store.set({ sel: { layerId: i.layer } });
    store.seek(i.t0);
    const wrap = document.querySelector('.tl-canvas-wrap')?.clientWidth ?? 800;
    if (i.t0 < s.scroll || i.t0 > s.scroll + (wrap - 40) / s.zoom) store.set({ scroll: Math.max(0, i.t0 - 80 / s.zoom) });
  };
  if ((store.state.comp ?? null) !== i.comp) {
    if (store.state.comp) exitComp(0);
    if (i.comp) openComp(i.comp);
    setTimeout(go, 30); // (the player takes the new composition on its next render)
  } else go();
}

export const dismiss = (i: Issue) => store.edit((p) => { const d = (p.dismissed ??= []); const k = issueKey(i); if (!d.includes(k)) d.push(k); }, { label: 'Dismiss warning', scope: 'project' });
const restoreAll = () => store.edit((p) => { delete p.dismissed; }, { label: 'Show dismissed warnings', scope: 'project' });

const IssueRow: React.FC<{ i: Issue }> = ({ i }) => (
  <div className={`an-row ${i.severity}`} role="button" tabIndex={0} onClick={() => goTo(i)} onKeyDown={(e) => { if (e.key === 'Enter') goTo(i); }} title={i.detail}>
    <span className="an-dot" />
    <span className="an-main">{i.name ? <b>{i.name}</b> : null} {i.title}</span>
    <span className="an-t">{clock(i.t0)}</span>
    <button className="an-x" onClick={(e) => { e.stopPropagation(); dismiss(i); }} title="dismiss this warning (it stays hidden until you show dismissed warnings again)" aria-label="dismiss"><L.X /></button>
    {i.detail ? <span className="an-detail">{i.detail}</span> : null}
  </div>
);

const Panel: React.FC<{ shown: Shown[]; off: Set<string>; setOff: (s: Set<string>) => void; dismissed: number }> = ({ shown, off, setOff, dismissed }) => {
  const [shut, setShut] = useState<Set<string>>(new Set());
  const flip = (s: Set<string>, id: string) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; };
  const toggle = (id: string) => { const next = flip(off, id); saveOff(next); setOff(next); };
  // groups with something to say; the empty ones stay out of the way
  const groups = shown.filter((r) => r.issues.length || r.error);
  const switchedOff = ANALYZERS.filter((a) => off.has(a.id));
  return (
    <div className="an-panel">
      <div className="an-head">
        <L.TriangleAlert /> Analyzers
        <span className="dim">{groups.length ? 'things that are probably not what you meant' : dismissed ? 'nothing left to look at' : 'nothing found'}</span>
        {dismissed ? <button className="an-restore" onClick={restoreAll} title={`show the ${dismissed} dismissed warning${dismissed === 1 ? '' : 's'} again`}><L.RotateCcw /> {dismissed}</button> : null}
      </div>
      {groups.map(({ analyzer: a, issues, error }) => {
        const closed = shut.has(a.id);
        return (
          <div key={a.id} className="an-sec">
            <div className="an-sec-head">
              <button className="an-fold" onClick={() => setShut(flip(shut, a.id))} title={a.hint}>
                {closed ? <L.ChevronRight /> : <L.ChevronDown />}
                <span className="an-name">{a.name}</span>
                <span className={`an-n ${issues.some((x) => x.severity === 'warn') || error ? 'warn' : 'info'}`}>{issues.length}</span>
              </button>
              <button className="an-eye" onClick={() => toggle(a.id)} title="turn this check off"><L.Eye /></button>
            </div>
            {closed ? null : (
              <div className="an-body">
                {error ? <div className="an-err">this check failed on something in the project: {error}</div> : null}
                {issues.map((x) => <IssueRow key={issueKey(x)} i={x} />)}
              </div>
            )}
          </div>
        );
      })}
      {switchedOff.length ? (
        <div className="an-offs">
          <span className="dim">off:</span>
          {switchedOff.map((a) => <button key={a.id} onClick={() => toggle(a.id)} title={`turn "${a.name}" back on — ${a.hint}`}><L.EyeOff /> {a.name}</button>)}
        </div>
      ) : null}
    </div>
  );
};

export const AnalyzersMenu: React.FC = () => {
  useAnalysisRunner();
  const off = useSyncExternalStore(subscribe, () => offSet);
  const res = useSyncExternalStore(subscribe, () => results);
  const { shown, dismissed, all } = useShown();
  const [at, setAt] = useState<Anchor | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const warns = all.filter((x) => x.severity === 'warn').length;
  const tone = warns || res.some((r) => r.error) ? 'warn' : all.length ? 'info' : '';
  const tip = all.length ? `analyzers: ${warns ? `${warns} to look at` : ''}${warns && all.length > warns ? ', ' : ''}${all.length > warns ? `${all.length - warns} to know` : ''}` : 'analyzers: nothing found';
  const on = useSyncExternalStore(subscribe, () => marksOn);
  return (
    <>
      <span className={`an-split ${tone} ${on ? '' : 'dim'}`}>
        <button className="an-btn" title={`${tip} — click to ${on ? 'hide' : 'show'} the marks on the timeline`} aria-label="show or hide the analyzer marks" aria-pressed={on} onClick={() => setMarksOn(!on)}>
          {on ? <L.TriangleAlert /> : <L.EyeOff />}{all.length ? <span className="an-count">{all.length}</span> : null}
        </button>
        <button ref={btn} className={`an-caret ${at ? 'on' : ''}`} title="the analyzers list" aria-label="analyzers list" onClick={() => setAt(at ? null : anchorOf(btn.current!))}><L.ChevronDown /></button>
      </span>
      {at ? <Popover anchor={at} opener={btn.current} close={() => setAt(null)}><Panel shown={shown} off={off} setOff={setOffSet} dismissed={dismissed} /></Popover> : null}
      <IssueTipHost />
    </>
  );
};

// ---- marks on the timeline --------------------------------------------------------------------------------------

/** the findings of the open composition: those about a clip (on it, where its span holds the range) by clip, the rest for the ruler */
export function useIssueMarks(comp: string | null, clips: { id: string; start: number; end: number }[]) {
  const { all } = useShown();
  const on = useSyncExternalStore(subscribe, () => marksOn);
  return useMemo(() => {
    const span = new Map(clips.map((l) => [l.id, l]));
    const byClip = new Map<string, Issue[]>();
    const loose: Issue[] = [];
    for (const i of on ? all : []) {
      if (i.comp !== comp) continue;
      const l = i.layer ? span.get(i.layer) : undefined;
      // (a blank stretch that a clip's footage ran out into is after the clip: that one belongs on the ruler)
      if (l && Math.min(i.t1, l.end) - Math.max(i.t0, l.start) > 1e-6) byClip.set(l.id, [...(byClip.get(l.id) ?? []), i]);
      else loose.push(i);
    }
    return { byClip, loose };
  }, [all, comp, clips, on]);
}

/** a red squiggle over the range of a finding on its clip, an icon at its end; hover for the card */
export const ClipMark: React.FC<{ i: Issue; x0: number; x1: number; top: number; height: number; slot: number }> = ({ i, x0, x1, top, height, slot }) => (
  <div className={`an-mark ${i.severity}`} style={{ left: x0, width: Math.max(8, x1 - x0), top, height }}>
    <div className="an-tint" />
    <div className="an-squig" style={{ bottom: slot * 7 }} onMouseEnter={(e) => showTip(i, e.currentTarget)} onMouseLeave={hideTip} onMouseDown={(e) => e.stopPropagation()} onClick={() => goTo(i)} />
    <div className="an-ico" style={{ right: 1 + slot * 13 }} onMouseEnter={(e) => showTip(i, e.currentTarget)} onMouseLeave={hideTip} onMouseDown={(e) => e.stopPropagation()} onClick={() => goTo(i)}><L.TriangleAlert /></div>
  </div>
);

/** the same on the ruler, for findings about no clip in particular (a blank stretch) */
export const RulerMark: React.FC<{ i: Issue; x0: number; x1: number; height: number }> = ({ i, x0, x1, height }) => (
  <div className={`an-mark ruler ${i.severity}`} style={{ left: x0, width: Math.max(8, x1 - x0), top: 0, height }}>
    <div className="an-tint" />
    <div className="an-squig" onMouseEnter={(e) => showTip(i, e.currentTarget)} onMouseLeave={hideTip} onMouseDown={(e) => e.stopPropagation()} onClick={() => goTo(i)} />
    <div className="an-ico" style={{ left: 1 }} onMouseEnter={(e) => showTip(i, e.currentTarget)} onMouseLeave={hideTip} onMouseDown={(e) => e.stopPropagation()} onClick={() => goTo(i)}><L.TriangleAlert /></div>
  </div>
);

// ---- the hover card ---------------------------------------------------------------------------------------------

interface Tip { i: Issue; r: { left: number; right: number; top: number; bottom: number } }
let tip: Tip | null = null;
let tipTimer: ReturnType<typeof setTimeout> | undefined;
const tipSubs = new Set<() => void>();
const setTip = (t: Tip | null) => { tip = t; tipSubs.forEach((f) => f()); };
function showTip(i: Issue, el: Element) {
  clearTimeout(tipTimer);
  const r = el.getBoundingClientRect();
  if (tip && issueKey(tip.i) === issueKey(i)) return;
  setTip({ i, r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } });
}
/** (a moment's grace, so the pointer can cross over to the card) */
function hideTip() { clearTimeout(tipTimer); tipTimer = setTimeout(() => setTip(null), 220); }
const keepTip = () => clearTimeout(tipTimer);

const IssueTipHost: React.FC = () => {
  const t = useSyncExternalStore((f) => { tipSubs.add(f); return () => { tipSubs.delete(f); }; }, () => tip);
  const { all } = useShown();
  const ref = useRef<HTMLDivElement>(null);
  const live = !!t && all.some((x) => issueKey(x) === issueKey(t.i));
  useEffect(() => { if (t && !live) setTip(null); }, [t, live]);
  // placed under the mark (above it near the bottom of the window), kept inside the window
  useEffect(() => {
    const el = ref.current;
    if (!el || !t) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const below = t.r.bottom + 6 + h < vh - 8;
    el.style.top = `${below ? t.r.bottom + 6 : Math.max(8, t.r.top - 6 - h)}px`;
    el.style.left = `${Math.max(8, Math.min(vw - 8 - w, (t.r.left + t.r.right) / 2 - w / 2))}px`;
    el.style.opacity = '1';
  }, [t]);
  if (!t || !live) return null;
  const { i } = t;
  const a = ANALYZERS.find((x) => x.id === i.analyzer);
  return createPortal(
    <div ref={ref} className={`an-tip ${i.severity}`} style={{ opacity: 0 }} onMouseEnter={keepTip} onMouseLeave={hideTip} onMouseDown={(e) => e.stopPropagation()}>
      <div className="an-tip-head"><L.TriangleAlert />{i.name ? <b>{i.name}</b> : null}<span>{i.title}</span></div>
      {i.detail ? <div className="an-tip-detail">{i.detail}</div> : null}
      <div className="an-tip-foot">
        <span className="dim">{a?.name ?? i.analyzer} · {clock(i.t0)}</span>
        <button onClick={() => { dismiss(i); setTip(null); }} title="hide this warning (the ↺ button in the analyzers list brings it back)"><L.X /> Dismiss</button>
      </div>
    </div>,
    document.fullscreenElement ?? document.body,
  );
};
