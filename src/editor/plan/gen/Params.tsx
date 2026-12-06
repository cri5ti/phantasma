// A model's parameters as controls, built from what the gateway says it takes: sizes and aspects drawn as their
// shapes, short lists as buttons, numbers as sliders; whatever is left alone is not sent (the API's default applies).
import * as L from 'lucide-react';
import React from 'react';
import { ratioOf, type ParamSpec, type Shape } from '../../../core/gen';

type Set = (name: string, value: unknown) => void;

/** a little rectangle of a proportion */
export const Ratio: React.FC<{ r: number; box?: number }> = ({ r, box = 18 }) => (
  <i className="gb-ratio" style={{ width: r >= 1 ? box : Math.max(4, box * r), height: r >= 1 ? Math.max(4, box / r) : box }} />
);

const shapes = (p: ParamSpec) => {
  const o = p.options ?? [];
  const known = o.filter((x) => ratioOf(x)).length;
  return (p.type === 'size' || /aspect|^size$/.test(p.key)) && known >= 2 && known >= o.length - 2 && o.length <= 16;
};

const Control: React.FC<{ p: ParamSpec; value: unknown; set: Set }> = ({ p, value, set }) => {
  const shown = value ?? p.def;
  const key = (e: React.KeyboardEvent) => e.stopPropagation();
  // a click on the chosen value gives it back to the API's default
  const pick = (o: string | number) => set(p.key, value !== undefined && String(value) === String(o) && !p.required ? undefined : o);
  const state = (o: unknown) => (value !== undefined && String(value) === String(o) ? 'on' : value === undefined && p.def !== undefined && String(p.def) === String(o) ? 'def' : '');
  const custom = p.custom && value !== undefined && !p.options?.map(String).includes(String(value));
  const typed = (placeholder: string) => (
    <input className="gb-custom" key={String(custom ? value : '')} defaultValue={custom ? String(value) : ''} placeholder={placeholder} onKeyDown={(e) => { key(e); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }}
      onBlur={(e) => { const v = e.target.value.trim(); if (v) set(p.key, v); else if (custom) set(p.key, undefined); }} />
  );
  if (p.type === 'bool') {
    return <span className="gb-seg">{[true, false].map((o) => <button key={String(o)} className={state(o)} onClick={() => set(p.key, value === o ? undefined : o)}>{o ? 'on' : 'off'}</button>)}</span>;
  }
  if ((p.type === 'enum' || p.type === 'size') && p.options?.length) {
    if (shapes(p)) {
      return (
        <span className="gb-seg shapes">
          {p.options.map((o) => { const r = ratioOf(o); return <button key={String(o)} className={state(o)} onClick={() => pick(o)} title={String(o)}><span className="box">{r ? <Ratio r={r} /> : <L.Wand />}</span><small>{String(o)}</small></button>; })}
          {p.custom ? typed(/aspect/.test(p.key) ? 'W:H' : 'W×H') : null}
        </span>
      );
    }
    if (p.options.length <= 6 && p.options.every((o) => String(o).length <= 14)) {
      return <span className="gb-seg">{p.options.map((o) => <button key={String(o)} className={state(o)} onClick={() => pick(o)}>{String(o)}</button>)}{p.custom ? typed('other') : null}</span>;
    }
    return (
      <span className="gb-seg">
        <select value={custom ? '' : value === undefined ? '' : String(value)} onChange={(e) => set(p.key, e.target.value === '' ? undefined : p.options!.find((o) => String(o) === e.target.value))}>
          <option value="">{custom ? 'custom' : `default${p.def !== undefined ? ` (${p.def})` : ''}`}</option>
          {p.options.map((o) => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
        </select>
        {p.custom ? typed('W×H') : null}
      </span>
    );
  }
  if (p.type === 'int' || p.type === 'number') {
    const slider = p.min !== undefined && p.max !== undefined && p.max - p.min <= 100;
    return (
      <span className="gb-num">
        {slider ? <input type="range" min={p.min} max={p.max} step={p.step ?? (p.type === 'int' ? 1 : (p.max! - p.min!) / 100)} value={Number(shown ?? p.min)} className={value === undefined ? 'def' : ''} onChange={(e) => set(p.key, Number(e.target.value))} onKeyDown={key} /> : null}
        <input type="number" min={p.min} max={p.max} step={p.step ?? (p.type === 'int' ? 1 : 'any')} value={value === undefined ? '' : String(value)} placeholder={p.def !== undefined ? String(p.def) : 'default'} onChange={(e) => set(p.key, e.target.value === '' ? undefined : Number(e.target.value))} onKeyDown={key} />
        {p.key === 'seed' ? <button onClick={() => set(p.key, Math.floor(Math.random() * 2 ** 31))} title="a random seed to keep"><L.Dices /></button> : null}
      </span>
    );
  }
  if (p.type === 'json') {
    return <textarea className="gb-json" rows={2} value={value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value)} placeholder='{ "name": value }' spellCheck={false} onChange={(e) => set(p.key, e.target.value || undefined)} onKeyDown={key} />;
  }
  return <input className="gb-str" value={value === undefined ? '' : String(value)} placeholder={p.def !== undefined ? String(p.def) : 'default'} onChange={(e) => set(p.key, e.target.value || undefined)} onKeyDown={key} />;
};

const Field: React.FC<{ p: ParamSpec; value: unknown; set: Set }> = ({ p, value, set }) => (
  <div className={`gb-field ${p.type === 'json' || p.key === 'negative_prompt' ? 'wide' : ''}`} data-param={p.key}>
    <label title={`${p.key}${p.hint ? ` — ${p.hint}` : ''}`}>{p.label}{p.required ? ' *' : ''}{value !== undefined && !p.required ? <button className="gb-unset" onClick={() => set(p.key, undefined)} title="leave it to the API’s default (not sent)"><L.X /></button> : null}</label>
    <Control p={p} value={value} set={set} />
  </div>
);

export const Params: React.FC<{ params: ParamSpec[]; values: Record<string, unknown>; set: Set; open: boolean; onOpen: (v: boolean) => void }> = ({ params, values, set, open, onOpen }) => {
  const main = params.filter((p) => p.main), more = params.filter((p) => !p.main);
  const changed = more.filter((p) => values[p.key] !== undefined).length;
  return (
    <>
      <div className="gb-params">
        {main.map((p) => <Field key={p.key} p={p} value={values[p.key]} set={set} />)}
        {more.length ? <button className="gb-more" onClick={() => onOpen(!open)}>{open ? <L.ChevronDown /> : <L.ChevronRight />} more options ({more.length}){changed ? <b> · {changed} set</b> : null}</button> : null}
      </div>
      {open && more.length ? <div className="gb-params more">{more.map((p) => <Field key={p.key} p={p} value={values[p.key]} set={set} />)}</div> : null}
    </>
  );
};

/** the shape of what is coming: a box of its proportions, its pixels and length */
export const ShapeBox: React.FC<{ shape: Shape }> = ({ shape }) => {
  const r = shape.width && shape.height ? shape.width / shape.height : ratioOf(shape.aspect);
  if (!r && !shape.duration && !shape.resolution) return null;
  return (
    <div className="gb-shape" title="what is being asked for">
      {r ? <Ratio r={r} box={42} /> : null}
      <small>
        {shape.width && shape.height ? <span>{shape.width}×{shape.height}</span> : shape.resolution ? <span>{shape.resolution}</span> : null}
        {shape.aspect ? <span>{shape.aspect}</span> : null}
        {shape.duration ? <span>{shape.duration} s</span> : null}
      </small>
    </div>
  );
};
