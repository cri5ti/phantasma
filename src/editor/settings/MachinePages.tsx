// Settings → Machine: Tools, Python & models, Performance (this computer).
// Tools and Python & models ask the server what this machine has (server/toolsApi.ts): the programs phantasma would run
// and their versions, the Python environments and the models. Their paths are the hidden tool.* / venv.* settings.
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import type { StatusState } from '../../core/editorStatus';
import type { SettingKey } from '../../core/settings';
import { bytesLabel } from '../../core/storage';
import { openSettings } from '../Settings';
import { resetSetting, setSetting, settingSource, useSetting } from '../settingsStore';
import { Fields } from './Fields';
import { Code } from './parts';

interface ToolRow { id: string; label: string; use: string; set: string; exe: string | null; version: string | null; state: StatusState; note?: string; fix?: string }
interface VenvRow { key: string; name: string; use: string; dir: string; python: boolean; present: boolean; broken: boolean; version: string | null; fix: string }
interface ModelRow { id: string; label: string; use: string; licence: string | null; approx: string; venv: string | null; present: boolean; incomplete: boolean; bytes: number | null; where: string | null; fix: string }
interface PyReport { venvs: VenvRow[]; models: ModelRow[]; measuring: boolean; cache: string; hf: string; torch: string }

const getJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error ?? `${r.status}`);
  return j as T;
};
/** a changed app setting reaches the server after its batch (settingsStore: 300 ms): ask again after that */
const AFTER_SAVE = 800;

/** a path setting typed in a box (committed on Enter / leaving), with a placeholder that says what is used without it */
const PathBox: React.FC<{ k: SettingKey; placeholder: string; onCommit?: () => void }> = ({ k, placeholder, onCommit }) => {
  const v = String(useSetting(k) ?? '');
  const [t, setT] = useState(v);
  useEffect(() => setT(v), [v]);
  const commit = () => { if (t.trim() !== v) { setSetting(k, t.trim() as never); onCommit?.(); } };
  return (
    <>
      <input type="text" className="mono" value={t} placeholder={placeholder} spellCheck={false} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      {settingSource(k) === 'set' ? <button className="sf-reset" title="back to the default: found by itself" onClick={() => { resetSetting(k); onCommit?.(); }}><L.RotateCcw /></button> : null}
    </>
  );
};

const Dot: React.FC<{ ok: boolean }> = ({ ok }) => <span className={`set-dot ${ok ? 'ok' : 'off'}`} />;

// ---- Tools -------------------------------------------------------------------------------------------------------

export const ToolsPage: React.FC = () => {
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  const [err, setErr] = useState('');
  const [testing, setTesting] = useState<string | null>(null);
  const load = useCallback(() => getJson<{ tools: ToolRow[] }>('api/settings/tools').then((j) => { setTools(j.tools); setErr(''); }, (e) => setErr(String(e?.message ?? e))), []);
  useEffect(() => { void load(); }, [load]);
  /** ask one program again (its version is not the one kept) */
  const test = (id: string) => {
    setTesting(id);
    void getJson<{ tools: ToolRow[] }>(`api/settings/tools?tool=${encodeURIComponent(id)}`)
      .then((j) => { setTools((all) => (all ?? []).map((t) => j.tools.find((x) => x.id === t.id) ?? t)); setErr(''); }, (e) => setErr(String(e?.message ?? e)))
      .finally(() => setTesting(null));
  };
  return (
    <div className="sf">
      <p className="dim">The programs phantasma runs. Each is found by itself: where it is usually installed, then on the PATH phantasma was started with. Type a path to use another one (a bare name is looked up on the PATH).</p>
      {err ? <div className="set-row warn"><L.TriangleAlert /> {err}</div> : null}
      {!tools && !err ? <div className="set-row dim">Looking for the programs…</div> : null}
      {tools?.map((t) => (
        <div key={t.id} className="sf-row" data-key={`tool.${t.id}`}>
          <label className="sf-label">
            {t.label}
            {t.version ? <span className="set-tag">{t.version}</span> : t.exe ? null : <span className="set-tag warn">not found</span>}
          </label>
          <div className="sf-ctl">
            <PathBox k={`tool.${t.id}` as SettingKey} placeholder={!t.set && t.exe ? t.exe : t.id} onCommit={() => setTimeout(() => test(t.id), AFTER_SAVE)} />
            <button onClick={() => test(t.id)} disabled={testing === t.id} title="find it and ask its version again">{testing === t.id ? 'Testing…' : 'Test'}</button>
          </div>
          <div className="sf-help dim">
            <div className="set-row"><Dot ok={t.state === 'ok'} />{t.exe ? <>Runs <code>{t.exe}</code>{t.set ? ' (set here)' : ''}{t.note ? ` · ${t.note}` : ''}</> : t.set ? <>Set to <code>{t.set}</code>, which is not there.</> : 'Not found.'}</div>
            {t.use}{t.id === 'python' ? '. This is the python of song analysis, chroma (keys) and lyrics alignment; the AI features run in environments of their own (Python & models).' : '.'}
            {t.fix ? <Code text={t.fix} /> : null}
          </div>
        </div>
      ))}
    </div>
  );
};

// ---- Python & models -----------------------------------------------------------------------------------------------

/** models fetched by hand (the others are downloaded the first time they are used) */
const BY_HAND = ['face-landmarker', 'lama', 'ufm'];

export const PythonPage: React.FC = () => {
  const [rep, setRep] = useState<PyReport | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => getJson<PyReport>('api/settings/python').then((j) => { setRep(j); setErr(''); return j; }, (e) => { setErr(String(e?.message ?? e)); return null; }), []);
  // what the paths and sizes are follows these settings: asked again when they change
  const deps = [useSetting('models.dir'), useSetting('models.sam'), useSetting('models.matte'), useSetting('models.depth'),
    useSetting('venv.flow'), useSetting('venv.track'), useSetting('venv.seg'), useSetting('venv.face'), useSetting('venv.ufm'), useSetting('venv.mflux'), useSetting('venv.sdxl'), useSetting('venv.kandinsky')].join('\0');
  useEffect(() => {
    let live = true, t: ReturnType<typeof setTimeout> | undefined;
    // sizes are measured in the background: ask again while they are
    const go = () => void load().then((j) => { if (live && j?.measuring) t = setTimeout(go, 1500); });
    t = setTimeout(go, rep ? AFTER_SAVE : 0);
    return () => { live = false; clearTimeout(t); };
  }, [deps, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = rep ? rep.models.reduce((n, m) => n + (m.bytes ?? 0), 0) : 0;
  return (
    <div className="sf">
      <h4>Python environments</h4>
      <p className="dim">Each local AI feature runs in a Python environment of its own: a .venv-&lt;name&gt; folder in the phantasma folder, unless you point it elsewhere. The setup commands run in the phantasma folder.</p>
      {err ? <div className="set-row warn"><L.TriangleAlert /> {err}</div> : null}
      {rep?.venvs.map((v) => (
        <div key={v.key} className="sf-row" data-key={`venv.${v.key}`}>
          <label className="sf-label">
            {v.name}
            <span className={`set-tag ${v.python ? 'on' : v.present ? 'warn' : ''}`}>{v.python ? `set up${v.version ? ` · Python ${v.version}` : ''}` : v.broken ? 'its Python is gone' : v.present ? 'no python in it' : 'not set up'}</span>
          </label>
          <div className="sf-ctl"><PathBox k={`venv.${v.key}` as SettingKey} placeholder={v.dir} /></div>
          <div className="sf-help dim">
            {v.use}. Uses <code>{v.dir}</code>.
            {v.python ? <details><summary>Setup command</summary><Code text={v.fix} /></details> : <Code text={v.fix} />}
          </div>
        </div>
      ))}

      <Fields page="machine-python" />

      <h4>Models on this computer</h4>
      <p className="dim small">
        {rep ? <>Downloaded models take {bytesLabel(total)}{rep.measuring ? ' (still measuring)' : ''}. Hugging Face: <code>{rep.hf}</code> · Torch hub: <code>{rep.torch}</code> · phantasma’s own: <code>{rep.cache}</code>. </> : null}
        <button className="linkish" onClick={() => openSettings('status')}><L.Activity className="inl" /> Status</button> lists them in full, with the models nothing uses.
      </p>
      <div className="set-rows">
        {rep?.models.map((m) => (
          <div key={m.id} className={`set-row ${m.incomplete ? 'warn' : ''}`} title={`${m.use}${m.where ? `\n${m.where}` : ''}`}>
            <Dot ok={m.present && !m.incomplete} />
            <span>{m.label}</span>
            <span className="dim grow ell">{m.present ? `${m.bytes === null ? 'measuring…' : bytesLabel(m.bytes)}${m.incomplete ? ' · download not finished' : ''}` : `not downloaded · ≈ ${m.approx}`}</span>
            {m.licence ? <span className="set-tag">{m.licence}</span> : null}
          </div>
        ))}
      </div>

      <h4>Downloaded by hand</h4>
      <p className="dim small">The other models are downloaded the first time they are used. These go into phantasma’s model folder{rep ? <> (<code>{rep.cache}</code>)</> : null}.</p>
      {rep?.models.filter((m) => BY_HAND.includes(m.id)).map((m) => (
        <div key={m.id}>
          <div className="set-row"><Dot ok={m.present} />{m.label}<span className="dim">· {m.use}</span></div>
          <Code text={m.fix.replace(/ && /g, ' &&\n')} />
        </div>
      ))}
    </div>
  );
};

// ---- Performance ---------------------------------------------------------------------------------------------------

export const PerformancePage: React.FC = () => (<Fields page="machine-performance" />);
