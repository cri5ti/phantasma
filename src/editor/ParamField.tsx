import * as L from 'lucide-react';
import React, { createContext, useContext } from 'react';
import {
  baseAt, easeForKey, evalParam, insertKey, isAnimated, keyAt, paramLabel, removeKey, setKey, setMods, setValue, sortedKeys, type ParamDef,
} from '../core/params';
import type { Easing, Modulation, ModSource, ParamValue, Prim } from '../core/types';
import { store, useStore, useTempo, useTime } from './store';
import { footageOpts, MediaPick } from './MediaPick';
import { insp, useInsp } from './insp';
import { keyBeside, neighbour, Prop, stepped, useLocked, useShown } from './Props';
import { NumBox, NumControl, Slider } from './Slider';
import { easeLabel, EasePicker, isEaseName } from './Easing';
import { ParamGraphButton } from './Graph';

export const MOD_SOURCES: ModSource[] = ['bass', 'rms', 'mid', 'high', 'onset', 'centroid', 'beat', 'bar', 'lfo', 'sectionProgress', 'layerProgress'];

const MOD_HINT: Record<string, string> = {
  beat: 'release = pulse decay (s)',
  bar: 'release = pulse decay (s)',
  lfo: 'release = period in beats',
  sectionProgress: '0→1 across the tempo section',
  layerProgress: '0→1 across the layer',
};

function toHex(c: string): string {
  if (c.startsWith('#')) return c.length === 4 ? '#' + [...c.slice(1)].map((x) => x + x).join('') : c.slice(0, 7);
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return '#ffffff';
  const [r, g, b] = m[1].split(',').map((x) => parseInt(x));
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function alphaOf(c: string): number {
  if (c.startsWith('#') && c.length === 9) return parseInt(c.slice(7), 16) / 255;
  const m = c.match(/rgba\(([^)]+)\)/);
  return m ? parseFloat(m[1].split(',')[3]) : 1;
}
function withA(hex: string, a: number) {
  return a >= 0.999 ? hex : hex + Math.round(a * 255).toString(16).padStart(2, '0');
}

export function fmtNum(v: number, step = 0.01) {
  const d = step >= 1 ? 0 : Math.min(4, Math.max(0, Math.ceil(-Math.log10(step))));
  return v.toFixed(d);
}

/** the playhead the rows' keyframes are set and found at: the timeline's, unless a stage with a clock of its own says so */
export interface KeyClock { useTime: () => number; seek: (t: number) => void; useAutoKey: () => boolean }
export const TIMELINE_CLOCK: KeyClock = { useTime, seek: (t) => store.seek(t), useAutoKey: () => useStore((s) => s.autoKey) };
export const KeyClockCtx = createContext<KeyClock>(TIMELINE_CLOCK);

interface Props {
  /** the row's id in the panel (insp.ts): "p.<key>", "m<n>.<key>" … */
  id: string;
  def: ParamDef;
  raw: ParamValue | undefined;
  onChange: (v: ParamValue | undefined, merge?: string) => void;
  mergeKey: string;
  layerStart: number;
  layerEnd: number;
}

/** a parameter's row; the (live, playhead-following) inside only mounts when the panel's filter lets the row through */
export const ParamField: React.FC<Props> = (p) => {
  const keys = isAnimated(p.raw) ? sortedKeys(p.raw).map((k) => k.t) : [];
  return useShown(paramLabel(p.def), keys, p.def.key) ? <ParamRow {...p} /> : null;
};

const ParamRow: React.FC<Props> = ({ id, def, raw, onChange, mergeKey, layerStart, layerEnd }) => {
  const clock = useContext(KeyClockCtx);
  const t = clock.useTime();
  const autoKey = clock.useAutoKey();
  const audio = useStore((s) => s.audio);
  const media = useStore((s) => s.media);
  const tempo = useTempo();
  const modOpen = useInsp((s) => !!s.mods[id]);
  const animated = isAnimated(raw) && !!raw.$k?.length;
  const mods = isAnimated(raw) ? raw.$mod ?? [] : [];
  const k = keyAt(raw, t);
  const base = baseAt(raw, t, def.default);
  const live = mods.length ? evalParam(raw, def, { t, audio, tempo, layerStart, layerEnd }) : null;
  const label = paramLabel(def);
  const locked = useLocked(id);

  const set = (v: Prim, final = false) => onChange(setValue(raw, t, v, autoKey && !def.static, easeForKey(def, raw, t)), final ? undefined : mergeKey);

  let control: React.ReactNode;
  let nudge: ((dir: 1 | -1, mult: number) => void) | undefined;
  switch (def.type) {
    case 'number': {
      const v = Number(base);
      const step = def.step ?? 0.01;
      const box = { value: v, text: fmtNum(v, step), step, onChange: (x: number) => set(x) };
      control = def.min !== undefined && def.max !== undefined
        ? <NumControl {...box} min={def.min} max={def.max} log={def.log} />
        : <div className="ip-numctl bare"><NumBox {...box} /></div>;
      // (on a slider of ratios a step is about 1 %)
      nudge = (dir, mult) => set(stepped(v, dir * mult * (def.log ? Math.max(step, +(v * 0.01).toPrecision(1)) : step), def.min, def.max));
      break;
    }
    case 'color': {
      const c = String(base);
      const a = alphaOf(c);
      control = (
        <div className="color">
          <input type="color" value={toHex(c)} onChange={(e) => set(withA(e.target.value, a))} />
          <Slider value={a} min={0} max={1} step={0.01} title="alpha" onChange={(x) => set(withA(toHex(c), x))} />
        </div>
      );
      nudge = (dir, mult) => set(withA(toHex(c), stepped(a, dir * 0.01 * mult, 0, 1)));
      break;
    }
    case 'bool':
      control = <input type="checkbox" checked={!!base} onChange={(e) => set(e.target.checked, true)} />;
      nudge = (dir) => { if (!!base !== dir > 0) set(dir > 0); };
      break;
    case 'select':
      control = def.options!.every(isEaseName) ? <EasePicker value={String(base)} options={def.options} onChange={(v) => set(v, true)} /> : (
        <select value={String(base)} onChange={(e) => { e.target.blur(); set(e.target.value, true); }}>
          {def.options!.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
      nudge = (dir) => { const x = neighbour(def.options!, String(base), dir); if (x !== undefined) set(x); };
      break;
    case 'text':
      if (def.media) {
        const v = String(base);
        const opts = media.filter((m) => def.media === 'any' || m.kind === def.media).map((m) => m.id);
        if (v && !opts.includes(v)) opts.unshift(v);
        const known = footageOpts(media, [], def.media);
        const all = [...opts.filter((o) => !known.some((k) => k.value === o)).map((o) => ({ value: o, label: o })), ...known];
        control = <MediaPick value={v} none="— none —" onPick={(x) => set(x, true)} opts={all} />;
        nudge = (dir) => { const x = neighbour(['', ...all.map((o) => o.value)], v, dir); if (x !== undefined) set(x); };
        break;
      }
      control = <textarea rows={String(base).length > 30 ? 3 : 1} value={String(base)} onChange={(e) => set(e.target.value)} />;
      break;
  }

  const keys = isAnimated(raw) ? sortedKeys(raw).map((x) => x.t) : [];
  const prevKey = keyBeside(keys, t, -1);
  const nextKey = keyBeside(keys, t, 1);
  // on a bezier stretch a new key goes onto the curve, hand-shaped handles and all
  const onBezier = isAnimated(raw) && sortedKeys(raw).filter((x) => x.t < t).pop()?.e === 'bezier';
  const addKey = () => (onBezier ? insertKey(raw, t, def.default) : setKey(raw, t, base, easeForKey(def, raw, t)));

  return (
    <Prop
      id={id}
      label={label}
      search={def.key}
      hint={def.hint ?? def.key}
      className={animated ? 'animated' : ''}
      tag={animated && !def.static ? <ParamGraphButton id={id} raw={raw} /> : null}
      keys={keys}
      nudge={nudge}
      wide={def.static && def.type !== 'number'}
      side={def.static ? null : (
        <>
          <button className="nav" disabled={prevKey === undefined} onClick={() => prevKey !== undefined && clock.seek(prevKey)} title="previous key (⌘ ←)"><L.ChevronLeft /></button>
          <button
            className={`diamond ${k ? 'on' : animated ? 'anim' : ''}`}
            disabled={locked}
            title={k ? 'remove keyframe' : 'add keyframe at playhead'}
            onClick={() => onChange(k ? removeKey(raw, t) : addKey())}
          >
            <L.Diamond />
          </button>
          <button className="nav" disabled={nextKey === undefined} onClick={() => nextKey !== undefined && clock.seek(nextKey)} title="next key (⌘ →)"><L.ChevronRight /></button>
          {def.type === 'number' && !def.noMod ? (
            <button className={`mod ${mods.length ? 'on' : ''}`} title="audio / beat modulation" disabled={locked} onClick={() => insp.set({ mods: { ...insp.state.mods, [id]: !modOpen } })}><L.AudioWaveform /></button>
          ) : <span className="mod-spacer" />}
          {k && !locked ? (
            <EasePicker iconOnly className="ease-btn" value={k.e ?? 'easeInOut'} title={`Ease to next key: ${easeLabel(k.e ?? 'easeInOut')}`}
              onChange={(v) => onChange(setKey(raw, t, k.v, v as Easing))} />
          ) : <span className="ease-spacer" />}
        </>
      )}
      extra={modOpen && def.type === 'number' ? <ModEditor def={def} mods={mods} onChange={(m) => onChange(setMods(raw, m, base))} /> : null}
    >
      {control}
      {live !== null && typeof live === 'number' && def.min !== undefined && def.max !== undefined ? (
        <div className="live" title={`modulated: ${fmtNum(live, def.step)}`}>
          <div style={{ width: `${Math.max(0, Math.min(1, (live - def.min) / (def.max - def.min))) * 100}%` }} />
        </div>
      ) : null}
    </Prop>
  );
};

const ModEditor: React.FC<{ def: ParamDef; mods: Modulation[]; onChange: (m: Modulation[]) => void }> = ({ def, mods, onChange }) => {
  const span = def.max !== undefined && def.min !== undefined ? def.max - def.min : 1;
  const upd = (i: number, patch: Partial<Modulation>) => onChange(mods.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <div className="mods">
      {mods.map((m, i) => (
        <div className="mod-row" key={i}>
          <select value={m.src} onChange={(e) => upd(i, { src: e.target.value as ModSource })}>
            {MOD_SOURCES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <span title="amount added at full source level">Amt</span>
          <input type="number" step={span / 100} value={+m.amount.toFixed(4)} onChange={(e) => upd(i, { amount: Number(e.target.value) })} />
          <span title={MOD_HINT[m.src] ?? 'peak-hold release (s)'}>Rel</span>
          <input type="number" step={0.01} value={m.release ?? ''} placeholder="auto" onChange={(e) => upd(i, { release: e.target.value === '' ? undefined : Number(e.target.value) })} />
          <span title="exponent: >1 = punchier, <1 = softer">Crv</span>
          <input type="number" step={0.1} value={m.curve ?? 1} onChange={(e) => upd(i, { curve: Number(e.target.value) })} />
          <span title="ignore source below this level">Gate</span>
          <input type="number" step={0.05} min={0} max={0.95} value={m.gate ?? 0} onChange={(e) => upd(i, { gate: Number(e.target.value) })} />
          <button onClick={() => onChange(mods.filter((_, j) => j !== i))}><L.X /></button>
        </div>
      ))}
      <button className="add" onClick={() => onChange([...mods, { src: 'bass', amount: +(span * 0.25).toPrecision(3) }])}>+ modulation</button>
    </div>
  );
};
