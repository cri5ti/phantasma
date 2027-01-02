// The panel of Color correction, above its properties: the wheels (primary: lift, gamma, gain, offset · log: shadow, midtone,
// highlight, offset) and a strip of the numbers used most. Everything here writes the same properties as the rows below it,
// at the playhead: keyframes, auto-key, templates and undo work as on a row. A wheel is three properties at once (core/wheels.ts).
import * as L from 'lucide-react';
import React, { useContext, useRef } from 'react';
import { GRADE_PARAMS } from '../comp/common';
import { baseAt, easeForKey, isAnimated, keyAt, removeKey, setKey, setValue, type ParamDef } from '../core/params';
import type { Effect, Layer, ParamValue } from '../core/types';
import { colourOf, fromDisc, masterOf, onDisc, valuesOf, type Point, type Rgb3 } from '../core/wheels';
import { editEffect } from './effectActions';
import { insp, useFiltering, useInsp } from './insp';
import { KeyClockCtx } from './ParamField';
import { clampFrom, DRAG_HINT, NumBox, quantize, speed } from './Slider';

const DEFS = new Map(GRADE_PARAMS.map((d) => [d.key, d]));
const CH = ['R', 'G', 'B'] as const;

/** three decimals, and no "-0.000" */
const three = (v: number) => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);

interface WheelDef { key: string; name: string; /** what the rim stands for */ full: number; /** the whole arc of the master */ span: number; hint: string }
const OFFSET: WheelDef = { key: 'Off', name: 'Offset', full: 0.25, span: 0.5, hint: 'the whole picture, dark to bright' };
const PRIMARY: WheelDef[] = [
  { key: 'Lift', name: 'Lift', full: 0.25, span: 0.5, hint: 'the dark end; white stays where it is' },
  { key: 'Gamma', name: 'Gamma', full: 0.6, span: 1, hint: 'the midtones; black and white stay where they are' },
  { key: 'Gain', name: 'Gain', full: 0.6, span: 1, hint: 'the bright end; black stays where it is' },
  OFFSET,
];
const LOG: WheelDef[] = [
  { key: 'Shad', name: 'Shadow', full: 0.25, span: 0.4, hint: 'the dark tones only, up to Low range' },
  { key: 'Mid', name: 'Midtone', full: 0.25, span: 0.4, hint: 'the tones between Low range and High range' },
  { key: 'High', name: 'Highlight', full: 0.25, span: 0.4, hint: 'the bright tones only, from High range' },
  OFFSET,
];

/** the settings at the playhead, and setting several of them in one step */
function useGrade(layer: Layer, fx: Effect) {
  const clock = useContext(KeyClockCtx);
  const t = clock.useTime(), autoKey = clock.useAutoKey();
  const now = { layer, fx, t, autoKey };
  const ref = useRef(now);
  ref.current = now; // a drag outlives renders
  return useRef({
    get t() { return ref.current.t; },
    raw: (key: string) => ref.current.fx.params[key] as ParamValue | undefined,
    at: (key: string) => Number(baseAt(ref.current.fx.params[key], ref.current.t, DEFS.get(key)!.default)) || 0,
    /** new values at the playhead; `merge`: the drag they belong to */
    set(values: Record<string, number>, merge?: string) {
      const { layer: l, fx: f, t: at, autoKey: auto } = ref.current;
      editEffect(l.id, f.id, (e) => {
        for (const [k, v] of Object.entries(values)) e.params[k] = setValue(f.params[k], at, v, auto, easeForKey(DEFS.get(k)!, f.params[k], at)) as never;
      }, merge && `${l.id}.${f.id}.${merge}`);
    },
    /** back to neutral: at the playhead when keyed, else the setting goes */
    reset(keys: string[]) {
      const { layer: l, fx: f, t: at } = ref.current;
      editEffect(l.id, f.id, (e) => {
        for (const k of keys) { if (isAnimated(f.params[k])) e.params[k] = setValue(f.params[k], at, DEFS.get(k)!.default, false) as never; else delete e.params[k]; }
      });
    },
    /** a keyframe on all of them, or off when all have one */
    key(keys: string[]) {
      const { layer: l, fx: f, t: at } = ref.current, all = keys.every((k) => keyAt(f.params[k], at));
      editEffect(l.id, f.id, (e) => {
        for (const k of keys) e.params[k] = (all ? removeKey(f.params[k], at) : setKey(f.params[k], at, baseAt(f.params[k], at, DEFS.get(k)!.default))) as never;
      });
    },
  }).current;
}
type Grade = ReturnType<typeof useGrade>;

/** follow the mouse from a press to its release: each move in px, with the speed of the held keys */
function follow(e: React.MouseEvent, move: (dx: number, dy: number, k: number) => void) {
  e.preventDefault();
  let x = e.clientX, y = e.clientY;
  const go = (ev: MouseEvent) => {
    if (!(ev.buttons & 1)) return end(); // released outside the window
    const dx = ev.clientX - x, dy = ev.clientY - y;
    x = ev.clientX; y = ev.clientY;
    if (dx || dy) move(dx, dy, speed(ev));
  };
  const end = () => {
    window.removeEventListener('mousemove', go, true);
    window.removeEventListener('mouseup', end, true);
    window.removeEventListener('blur', end);
    document.body.classList.remove('ip-scrubbing');
  };
  document.body.classList.add('ip-scrubbing');
  window.addEventListener('mousemove', go, true);
  window.addEventListener('mouseup', end, true);
  window.addEventListener('blur', end);
}

const Wheel: React.FC<{ w: WheelDef; g: Grade }> = ({ w, g }) => {
  const disc = useRef<HTMLDivElement>(null);
  const keys = CH.map((c) => `g${c}${w.key}`);
  const def = DEFS.get(keys[0])!, neutral = Number(def.default), step = def.step ?? 0.001;
  const read = () => keys.map(g.at) as Rgb3;
  const v = read(), master = masterOf(v, neutral), colour = colourOf(v), puck = onDisc(colour, w.full);
  const keyed = keys.filter((k) => keyAt(g.raw(k), g.t)).length, anim = keys.some((k) => { const r = g.raw(k); return isAnimated(r) && !!r.$k?.length; });
  const changed = anim || v.some((x) => Math.abs(x - neutral) > 1e-6);

  /** three new values, in the properties' limits; slowed down they may land between steps */
  const write = (to: Rgb3, k: number, from = v) =>
    g.set(Object.fromEntries(keys.map((key, i) => [key, clampFrom(quantize(to[i], k < 1 ? step * k : step), from[i], def.min, def.max)])), `wheel.${w.key}`);

  const dragPuck = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    disc.current!.focus({ preventScroll: true });
    if (e.detail > 1) { e.preventDefault(); return write(valuesOf(neutral, master, { x: 0, y: 0 }), 1); } // double-click: no colour
    const R = disc.current!.clientWidth / 2, from = read(), m = masterOf(from, neutral);
    let p = onDisc(colourOf(from), w.full);
    follow(e, (dx, dy, k) => {
      p = { x: p.x + (dx / R) * k, y: p.y - (dy / R) * k };
      const r = Math.hypot(p.x, p.y);
      if (r > 1) p = { x: p.x / r, y: p.y / r };
      write(valuesOf(neutral, m, fromDisc(p, w.full)), k, from);
    });
  };
  const dragMaster = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (e.detail > 1) { e.preventDefault(); return write(valuesOf(neutral, 0, colour), 1); }
    const from = read(), c = colourOf(from);
    let m = masterOf(from, neutral);
    follow(e, (dx, _dy, k) => {
      m = Math.max(-w.span, Math.min(w.span, m + (dx / 500) * w.span * k));
      write(valuesOf(neutral, m, c), k, from);
    });
  };
  const nudge = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); return disc.current!.blur(); }
    const d: Point | undefined = ({ ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: 1 }, ArrowDown: { x: 0, y: -1 } } as Record<string, Point>)[e.key];
    if (!d || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    const by = step * (e.shiftKey ? 10 : 1);
    write(valuesOf(neutral, master, { x: colour.x + d.x * by, y: colour.y + d.y * by }), 0.1);
  };

  // the master as an arc of the rim, from the top: right = up, left = down
  const turn = Math.max(-1, Math.min(1, master / w.span)) * 150, a = ((turn - 90) * Math.PI) / 180;
  return (
    <div className="cw">
      <div className="cw-h">
        <button className={`diamond ${keyed === 3 ? 'on' : anim ? 'anim' : ''}`} title={keyed === 3 ? `remove the keyframes of ${w.name}` : `add a keyframe for ${w.name} (red, green, blue)`} onClick={() => g.key(keys)}><L.Diamond /></button>
        <span title={w.hint}>{w.name}</span>
        <button disabled={!changed} title={`reset ${w.name}`} onClick={() => g.reset(keys)}><L.RotateCcw /></button>
      </div>
      <div className="cw-disc" ref={disc} tabIndex={0} role="group" aria-label={`${w.name} colour`} onMouseDown={dragPuck} onKeyDown={nudge}
        title={`${w.hint}\ndrag anywhere: push the colour (finer near the centre) · Shift 10× slower · Alt+Shift 100× slower · double-click: no colour · arrows: small steps (Shift ×10)`}>
        <svg viewBox="-50 -50 100 100">
          <line x1="-41" x2="41" y1="0" y2="0" /><line y1="-41" y2="41" x1="0" x2="0" />
          {Math.abs(turn) > 0.2 ? <path className="cw-arc" d={`M 0 -44 A 44 44 0 0 ${turn > 0 ? 1 : 0} ${(44 * Math.cos(a)).toFixed(2)} ${(44 * Math.sin(a)).toFixed(2)}`} /> : null}
          <line className="cw-ray" x1="0" y1="0" x2={puck.x * 40} y2={-puck.y * 40} />
          <circle className="cw-puck" cx={puck.x * 40} cy={-puck.y * 40} r="4" />
        </svg>
      </div>
      <div className="cw-jog" onMouseDown={dragMaster} style={{ backgroundPositionX: `calc(50% + ${((master / w.span) * 500).toFixed(1)}px)` }}
        title={`master: red, green and blue together\n${DRAG_HINT.replace(' · ↑↓ 5× finer', '')} · double-click: back to 0`} />
      <div className="cw-nums">
        <label className="m" title="master"><NumBox value={+(master + neutral).toFixed(4)} text={three(master + neutral)} step={step} title="master: the three together" onChange={(x) => write(valuesOf(neutral, x - neutral, colour), 0.1)} /></label>
        {keys.map((k, i) => (
          <label key={k} className={CH[i].toLowerCase()}>
            <NumBox value={v[i]} text={three(v[i])} step={step} min={def.min} max={def.max} title={`${DEFS.get(k)!.label} — ${DRAG_HINT}`} onChange={(x) => g.set({ [k]: x }, k)} />
          </label>
        ))}
      </div>
    </div>
  );
};

const Dial: React.FC<{ k: string; label: string; g: Grade }> = ({ k, label, g }) => {
  const d = DEFS.get(k)!, v = g.at(k), step = d.step ?? 0.01, r = g.raw(k), anim = isAnimated(r) && !!r.$k?.length;
  return (
    <label className={`cw-dial ${anim ? 'anim' : v !== d.default ? 'on' : ''}`} title={`${d.label}${d.hint ? `: ${d.hint}` : ''}\n${DRAG_HINT} · double-click its name: reset`}>
      <span onDoubleClick={(e) => { e.preventDefault(); g.reset([k]); }}>{label}</span>
      <NumBox value={v} text={step >= 0.5 ? (v || 0).toFixed(1) : three(v)} step={step} min={d.min} max={d.max} perPx={(d.max! - d.min!) / 500} onChange={(x) => g.set({ [k]: x }, k)} />
    </label>
  );
};

export const ColorWheels: React.FC<{ layer: Layer; fx: Effect }> = ({ layer, fx }) => {
  const g = useGrade(layer, fx);
  const log = useInsp((s) => !!s.open['cc:log']);
  const tab = (to: boolean) => () => insp.setOpen('cc:log', to);
  const used = (list: WheelDef[]) => list.some((w) => w !== OFFSET && CH.some((c) => { const k = `g${c}${w.key}`, r = g.raw(k); return r !== undefined && (isAnimated(r) || r !== DEFS.get(k)!.default); }));
  return (
    <div className="cwheels">
      <div className="cw-tabs" role="tablist">
        <button role="tab" aria-selected={!log} className={log ? '' : 'on'} onClick={tab(false)} title="lift, gamma, gain: each wheel reaches over most of the picture's tones">Primary{used(PRIMARY) ? <i /> : null}</button>
        <button role="tab" aria-selected={log} className={log ? 'on' : ''} onClick={tab(true)} title="shadow, midtone, highlight: each wheel stays in its own part of the tones">Log{used(LOG) ? <i /> : null}</button>
      </div>
      <div className="cw-dials">
        <Dial k="gExposure" label="Exp" g={g} /><Dial k="gTemp" label="Temp" g={g} /><Dial k="gTintGM" label="Tint" g={g} />
        <Dial k="gContrast" label="Contrast" g={g} /><Dial k="gPivot" label="Pivot" g={g} />
        {log ? <><Dial k="gLowRange" label="Low range" g={g} /><Dial k="gHighRange" label="High range" g={g} /></> : null}
      </div>
      <div className="cw-row">{(log ? LOG : PRIMARY).map((w) => <Wheel key={w.key} w={w} g={g} />)}</div>
      <div className="cw-dials">
        <Dial k="gVibrance" label="Boost" g={g} /><Dial k="gShadows" label="Shadows" g={g} /><Dial k="gHighlights" label="Highlights" g={g} />
        <Dial k="gSat" label="Sat" g={g} /><Dial k="gHue" label="Hue" g={g} /><Dial k="gMix" label="Amount" g={g} />
      </div>
    </div>
  );
};

/** the properties below the wheels, in groups that fold; those the wheels show start folded */
export const GradeRows: React.FC<{ defs: ParamDef[]; fx: Effect; row: (d: ParamDef) => React.ReactNode }> = ({ defs, fx, row }) => {
  const filtering = useFiltering();
  const open = useInsp((s) => s.open);
  const groups = [...new Set(defs.map((d) => d.group!))];
  return (
    <>
      {groups.map((name) => {
        const list = defs.filter((d) => d.group === name), id = `cc:${name}`, shown = open[id] ?? !name.endsWith('wheels');
        const raws = list.map((d) => [d, fx.params[d.key]] as const), keyed = raws.some(([, r]) => isAnimated(r)), set = raws.some(([d, r]) => r !== undefined && !isAnimated(r) && r !== d.default);
        return (
          <React.Fragment key={name}>
            <button className={`fxgroup fold ${keyed ? 'keyed' : set ? 'set' : ''}`} aria-expanded={shown} onClick={() => insp.setOpen(id, !shown)} title={keyed ? 'some of these have keyframes or modulation' : set ? 'some of these are set' : undefined}>
              {shown ? <L.ChevronDown /> : <L.ChevronRight />}{name}
            </button>
            {shown || filtering ? list.map(row) : null}
          </React.Fragment>
        );
      })}
    </>
  );
};
