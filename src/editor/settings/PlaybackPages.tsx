// Settings → Playback & render: Preview & cache, Render (with the quality presets' table), Audio (with the output device).
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { cleanPreset, PRESET_RANGE, PRESETS, type ExportPreset, type PresetValues } from '../../render/export';
import { resetSetting, setSetting, settingSource, useSetting } from '../settingsStore';
import { Fields } from './Fields';

export const PreviewPage: React.FC = () => (<Fields page="playback-preview" />);

export const RenderPage: React.FC = () => (
  <>
    <Fields page="playback-render" skip={['Files']} />
    <PresetTable />
    <Fields page="playback-render" only={['Files']} />
  </>
);

const IDS: ExportPreset[] = ['preview', 'draft', 'final'];
const COLS: { k: keyof typeof PRESET_RANGE; label: string; title: string; step: number }[] = [
  { k: 'scale', label: 'Size', title: 'output size, a fraction of the project’s', step: 0.05 },
  { k: 'gen', label: 'Generators', title: 'resolution of generated pictures (shaders, text, shapes), a fraction of the output', step: 0.05 },
  { k: 'mask', label: 'Masks', title: 'resolution of mask canvases, a fraction of the output', step: 0.05 },
  { k: 'bpp', label: 'Bits / pixel', title: 'bitrate when it is automatic: bits per pixel per frame', step: 0.01 },
];

/** the render presets' values (render.presetTable): a small grid, each cell checked against its range */
const PresetTable: React.FC = () => {
  const table = useSetting('render.presetTable');
  const set = settingSource('render.presetTable') === 'set';
  const rows = Object.fromEntries(IDS.map((id) => [id, cleanPreset(id, table)])) as Record<ExportPreset, PresetValues>;
  const change = (id: ExportPreset, v: Partial<PresetValues>) => setSetting('render.presetTable', { ...rows, [id]: { ...rows[id], ...v } });
  return (
    <div className="sf">
      <section>
        <h4>Quality presets</h4>
        <table style={{ borderCollapse: 'collapse', margin: '4px 0' }}>
          <thead>
            <tr>
              <th />
              {COLS.map((c) => <th key={c.k} className="dim" style={{ fontWeight: 400, textAlign: 'left', padding: '2px 8px 2px 0' }} title={c.title}>{c.label}</th>)}
              <th className="dim" style={{ fontWeight: 400, textAlign: 'left', padding: '2px 8px 2px 0' }} title="use the proxy copies of the footage (faster, softer)">Proxies</th>
            </tr>
          </thead>
          <tbody>
            {IDS.map((id) => (
              <tr key={id}>
                <td style={{ padding: '2px 12px 2px 0' }} title={PRESETS[id].desc}>{PRESETS[id].name}</td>
                {COLS.map((c) => (
                  <td key={c.k} style={{ padding: '2px 8px 2px 0' }}>
                    <Cell v={rows[id][c.k]} min={PRESET_RANGE[c.k][0]} max={PRESET_RANGE[c.k][1]} step={c.step} onChange={(n) => change(id, { [c.k]: n })} />
                  </td>
                ))}
                <td><input type="checkbox" checked={rows[id].proxies} onChange={(e) => change(id, { proxies: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sf-help dim" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          What each preset draws. Size, generators and masks are fractions (1 = full); a value out of range keeps the built-in one.
          {set ? <button className="sf-reset" title="back to the built-in presets" onClick={() => resetSetting('render.presetTable')}><L.RotateCcw /></button> : null}
        </div>
      </section>
    </div>
  );
};

/** a number cell: committed on Enter / leaving, kept inside its range */
const Cell: React.FC<{ v: number; min: number; max: number; step: number; onChange: (n: number) => void }> = ({ v, min, max, step, onChange }) => {
  const [t, setT] = useState(String(v));
  useEffect(() => setT(String(v)), [v]);
  const commit = () => { const n = Number(t); if (t.trim() !== '' && Number.isFinite(n) && n >= min && n <= max) { if (n !== v) onChange(n); } else setT(String(v)); };
  return <input type="number" style={{ width: 64 }} value={t} min={min} max={max} step={step} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
};

export const AudioPage: React.FC = () => (
  <>
    <Fields page="playback-audio" only={['Output']} />
    <DevicePicker />
    <Fields page="playback-audio" skip={['Output']} />
  </>
);

/** can this browser send Web Audio to a chosen device? */
const canSink = () => typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

/** the output device (audio.device, '' = the system's): the preview's sound and the DAW's */
const DevicePicker: React.FC = () => {
  const id = useSetting('audio.device');
  const [devs, setDevs] = useState<MediaDeviceInfo[]>([]);
  const [err, setErr] = useState('');
  const list = () => {
    if (!navigator.mediaDevices?.enumerateDevices) { setErr('this browser does not list devices'); return; }
    navigator.mediaDevices.enumerateDevices()
      .then((d) => setDevs(d.filter((x) => x.kind === 'audiooutput' && x.deviceId !== 'default' && x.deviceId !== '')))
      .catch((e) => setErr(String(e?.message ?? e)));
  };
  useEffect(() => {
    list();
    navigator.mediaDevices?.addEventListener?.('devicechange', list);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', list);
  }, []);
  // the browser names devices only once the page may use a microphone: asked for here, and let go at once
  const unnamed = devs.some((d) => !d.label);
  const askNames = () => {
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then((s) => { s.getTracks().forEach((t) => t.stop()); list(); })
      .catch(() => setErr('no permission: the devices stay unnamed'));
  };
  const ok = canSink();
  const known = !id || devs.some((d) => d.deviceId === id);
  return (
    <div className="sf">
      <section>
        <div className="sf-row" data-key="audio.device">
          <label className="sf-label">Output device</label>
          <div className="sf-ctl">
            <select value={id} disabled={!ok} onChange={(e) => setSetting('audio.device', e.target.value)}>
              <option value="">The system’s</option>
              {devs.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${i + 1}`}</option>)}
              {known ? null : <option value={id}>Not connected ({id.slice(0, 8)}…)</option>}
            </select>
            {ok && unnamed ? <button onClick={askNames} title="the browser names the devices once the page may use a microphone (nothing is recorded)">Show names</button> : null}
            {id ? <button className="sf-reset" title="back to the system’s output" onClick={() => resetSetting('audio.device')}><L.RotateCcw /></button> : null}
          </div>
          <div className="sf-help dim">
            {ok
              ? 'Where the preview and the DAW play. Renders are not affected.'
              : 'This browser can’t send Web Audio to a chosen device (no AudioContext.setSinkId): the sound goes to the system’s output.'}
            {err ? ` (${err})` : ''}
          </div>
        </div>
      </section>
    </div>
  );
};
