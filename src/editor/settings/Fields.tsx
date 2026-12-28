// The fields of a Settings page, drawn from the definitions (src/core/settings): one row a setting, by group. A page
// with nothing of its own is just <Fields page="…" />; a page with more (buttons, status) puts <Fields> where it wants.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { defOf, settingsOf, type PageId, type SettingDef, type SettingKey } from '../../core/settings';
import { resetSetting, setSetting, settingSource, useSetting } from '../settingsStore';

/** one setting's control (without its row): for pages that lay a setting out their own way */
export const Control: React.FC<{ k: SettingKey }> = ({ k }) => {
  const d = defOf(k);
  const v = useSetting(k) as unknown;
  const set = (x: unknown) => setSetting(k, x as never);
  switch (d.kind) {
    case 'bool':
      return <input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />;
    case 'number':
      return <NumberBox d={d} v={Number(v)} onChange={set} />;
    case 'select':
      return (
        <select value={String(v)} onChange={(e) => { const o = d.options!.find((x) => String(x.value) === e.target.value); if (o) set(o.value); }}>
          {d.options!.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
      );
    case 'color':
      return <span className="sf-color"><input type="color" value={String(v)} onChange={(e) => set(e.target.value)} /><code>{String(v)}</code></span>;
    case 'list':
      return <TextBox multi value={(v as string[]).join('\n')} placeholder={d.placeholder} onCommit={(t) => set(t.split('\n').map((x) => x.trim()).filter(Boolean))} />;
    case 'longtext':
      return <TextBox multi value={String(v)} placeholder={d.placeholder} onCommit={set} />;
    case 'json':
      return <TextBox multi mono value={JSON.stringify(v, null, 1)} onCommit={(t) => { try { set(JSON.parse(t)); } catch { /* not JSON: kept as it was */ } }} />;
    default:
      return <TextBox mono={d.kind === 'path'} value={String(v)} placeholder={d.placeholder} onCommit={set} />;
  }
};

/** a number: typed (committed on Enter / leaving) — with its unit */
const NumberBox: React.FC<{ d: SettingDef; v: number; onChange: (n: number) => void }> = ({ d, v, onChange }) => {
  const [t, setT] = useState(String(v));
  useEffect(() => setT(String(v)), [v]);
  const commit = () => { const n = Number(t); if (t.trim() !== '' && Number.isFinite(n)) onChange(Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, n))); else setT(String(v)); };
  return (
    <span className="sf-num">
      <input type="number" value={t} min={d.min} max={d.max} step={d.step ?? 'any'} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {d.unit ? <span className="dim">{d.unit}</span> : null}
    </span>
  );
};

/** text: committed on Enter (one line) / leaving the field */
const TextBox: React.FC<{ value: string; placeholder?: string; multi?: boolean; mono?: boolean; onCommit: (t: string) => void }> = ({ value, placeholder, multi, mono, onCommit }) => {
  const [t, setT] = useState(value);
  useEffect(() => setT(value), [value]);
  const commit = () => { if (t !== value) onCommit(t); };
  return multi
    ? <textarea className={mono ? 'mono' : ''} rows={Math.min(8, Math.max(2, t.split('\n').length))} value={t} placeholder={placeholder} onChange={(e) => setT(e.target.value)} onBlur={commit} />
    : <input type="text" className={mono ? 'mono' : ''} value={t} placeholder={placeholder} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
};

/** one setting as a row: label, control, reset, help */
export const Field: React.FC<{ k: SettingKey }> = ({ k }) => {
  const d = defOf(k);
  useSetting(k); // re-render on change (for the "changed" mark)
  const src = settingSource(k);
  const wide = d.kind === 'list' || d.kind === 'longtext' || d.kind === 'json';
  return (
    <div className={`sf-row ${wide ? 'wide' : ''}`} data-key={k}>
      <label className="sf-label">{d.label}{d.restart ? <span className="set-tag" title="read when phantasma starts">restart</span> : null}</label>
      <div className="sf-ctl">
        <Control k={k} />
        {src === 'set'
          ? <button className="sf-reset" title={`back to the default${d.kind === 'bool' ? '' : `: ${fmt(d)}`}`} onClick={() => resetSetting(k)}><L.RotateCcw /></button>
          : src === 'env' && d.env ? <span className="set-tag" title={`from ${d.env} in a .env file (set it here to replace it)`}>.env</span> : null}
      </div>
      {d.help ? <div className="sf-help dim">{d.help}</div> : null}
    </div>
  );
};

const fmt = (d: SettingDef) => {
  if (d.kind === 'list') return (d.def as string[]).join(', ') || 'none';
  if (d.kind === 'select') return d.options?.find((o) => o.value === d.def)?.label ?? String(d.def);
  return d.def === '' ? 'empty' : `${String(d.def)}${d.unit ? ` ${d.unit}` : ''}`;
};

/** a page's settings by group (`only`: just these groups; `skip`: all but these) */
export const Fields: React.FC<{ page: PageId; only?: string[]; skip?: string[] }> = ({ page, only, skip }) => {
  const all = settingsOf(page).filter((s) => !s.def.hidden && (!only || only.includes(s.def.group ?? '')) && !skip?.includes(s.def.group ?? ''));
  const groups: { name: string; keys: SettingKey[] }[] = [];
  for (const s of all) {
    const g = s.def.group ?? '';
    let grp = groups.find((x) => x.name === g);
    if (!grp) groups.push((grp = { name: g, keys: [] }));
    grp.keys.push(s.key);
  }
  return (
    <div className="sf">
      {groups.map((g) => (
        <section key={g.name}>
          {g.name ? <h4>{g.name}</h4> : null}
          {g.keys.map((k) => <Field key={k} k={k} />)}
        </section>
      ))}
    </div>
  );
};

/** a page that is planned, not made yet */
export const Stub: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="sf-stub"><L.Construction /><div><b>Not implemented yet.</b><div className="dim">{children}</div></div></div>
);
