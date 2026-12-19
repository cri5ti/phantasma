// The tiny cue editor: opens on a click on a cue (edit timeline and plan timeline). Label, point or range, start / end,
// colour, and go / play / loop / delete. Edits apply as you make them (each field one undo step).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CUE_COLORS, cueColor, fmtCue, isRange } from '../core/cues';
import { seconds } from './agentTools';
import { editCue, removeCue, toggleCueRange } from './lyricsActions';
import { store, useStore } from './store';

/** one bar at `t` (s), from the tempo map or the analysed tempo; 2 s when unknown */
function barAt(t: number) {
  const p = store.state.project;
  const s = p.tempo.find((x) => t >= x.start && t < x.end) ?? p.tempo[0];
  const bpm = s?.bpm || store.state.audio?.meta.tempo || 0;
  return bpm > 0 ? (60 / bpm) * (s?.beatsPerBar || 4) : 2;
}

const TimeField: React.FC<{ value: number; onCommit: (t: number) => void; title: string }> = ({ value, onCommit, title }) => {
  const [text, setText] = useState(fmtCue(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(fmtCue(value)); setBad(false); }, [value]);
  const commit = () => { try { onCommit(seconds(text)); setBad(false); } catch { setBad(true); } };
  return (
    <input className={`cue-ed-time ${bad ? 'bad' : ''}`} value={text} title={title} spellCheck={false}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setText(fmtCue(value)); (e.target as HTMLInputElement).blur(); } }} />
  );
};

/** the name: wraps, growing up to LABEL_ROWS rows (then scrolls). One line of text — Enter finishes. */
const LABEL_ROWS = 4;
const LabelField: React.FC<{ id: string; value: string; close: () => void }> = ({ id, value, close }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 16;
    const pad = el.offsetHeight - el.clientHeight + parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom);
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, line * LABEL_ROWS + pad)}px`;
    el.style.overflowY = el.scrollHeight > line * LABEL_ROWS + pad ? 'auto' : 'hidden';
  };
  useLayoutEffect(() => { fit(); const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  return (
    <textarea ref={ref} className="cue-ed-label" rows={1} defaultValue={value} placeholder="cue name" spellCheck={false}
      onChange={(e) => { const v = e.target.value.replace(/\s*\n\s*/g, ' '); if (v !== e.target.value) e.target.value = v; fit(); editCue(id, (c) => { c.label = v; }, `cue-label-${id}`); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); close(); } }} />
  );
};

/** a canvas context set to the timelines' cue-label font (600 10px), for measuring labels */
let measureCtx: CanvasRenderingContext2D | null = null;
export function cueMeasure() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!;
  measureCtx.font = '600 10px system-ui, sans-serif';
  return measureCtx;
}
/** a cue label cut to fit max px with an ellipsis ('' when not even a letter fits) */
export function fitCueLabel(label: string, max: number) {
  const m = cueMeasure();
  if (m.measureText(label).width <= max) return label;
  let s = label.slice(0, Math.max(1, Math.ceil(max / 4)));
  while (s.length && m.measureText(`${s.trimEnd()}…`).width > max) s = s.slice(0, -1);
  return s.trim() ? `${s.trimEnd()}…` : '';
}

export const CueEditor: React.FC<{ id: string; x: number; y: number; close: () => void; /** more buttons for the stage it is on */ extra?: React.ReactNode }> = ({ id, x, y, close, extra }) => {
  const cue = useStore((s) => s.project.cues?.find((c) => c.id === id));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.max(6, Math.min(x - 14, window.innerWidth - r.width - 6)), y: y + 6 + r.height > window.innerHeight ? Math.max(6, y - r.height - 18) : y + 6 });
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(() => { if (!cue) close(); }, [!cue]);
  if (!cue) return null;
  const range = isRange(cue);
  const color = cueColor(cue);
  const player = () => (window as unknown as { __player?: { play(): void } }).__player;
  return (
    <div className="cue-ed" ref={ref} style={{ left: pos.x, top: pos.y, '--cc': color } as React.CSSProperties} onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.stopPropagation()}>
      <div className="cue-ed-row cue-ed-top">
        <i className="cue-ed-dia" />
        <LabelField id={id} value={cue.label} close={close} />
      </div>
      <div className="cue-ed-row">
        <span className="cue-ed-seg">
          <button className={range ? '' : 'on'} onClick={() => range && toggleCueRange(id)} title="a single point in the song"><L.Diamond /> Point</button>
          <button className={range ? 'on' : ''} onClick={() => !range && toggleCueRange(id, Math.min(barAt(cue.t) * 2, Math.max(0.5, store.state.project.duration - cue.t)))} title="a span of the song (starts two bars long; drag its end)"><L.RectangleHorizontal /> Range</button>
        </span>
      </div>
      <div className="cue-ed-row cue-ed-times">
        <label>{range ? 'from' : 'at'}</label>
        <TimeField value={cue.t} title="start — m:ss.sss or seconds" onCommit={(t) => editCue(id, (c) => { const len = isRange(c) ? c.end! - c.t : 0; c.t = t; if (len && c.end! <= t) c.end = t + len; })} />
        {range ? (
          <>
            <label>to</label>
            <TimeField value={cue.end!} title="end — m:ss.sss or seconds" onCommit={(t) => editCue(id, (c) => { c.end = t; })} />
            <span className="dim">{(cue.end! - cue.t).toFixed(2)} s</span>
          </>
        ) : null}
      </div>
      <div className="cue-ed-row cue-ed-colors">
        {CUE_COLORS.map((c) => <button key={c} className={c === color ? 'on' : ''} style={{ background: c }} title={c} onClick={() => editCue(id, (q) => { q.color = c === CUE_COLORS[0] ? undefined : c; })} />)}
      </div>
      <div className="cue-ed-row cue-ed-acts">
        <button onClick={() => store.seek(cue.t)} title="move the playhead here"><L.LocateFixed /></button>
        <button onClick={() => { store.seek(cue.t); player()?.play(); }} title="play from here"><L.Play /></button>
        {range ? <button onClick={() => store.loopRange(cue.t, cue.end!, true)} title="loop this range"><L.Repeat /></button> : null}
        {extra}
        <span className="grow" />
        <button className="danger" onClick={() => { removeCue(id); close(); }} title="remove this cue"><L.Trash2 /></button>
      </div>
    </div>
  );
};
