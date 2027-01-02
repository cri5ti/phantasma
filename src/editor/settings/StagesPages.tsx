// Settings → Stages: the defaults each stage starts from; Server.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import { resetDetect } from '../daw/state';
import { FLOW_APPLE, FLOW_FIELDS, FLOW_PRESETS, FLOW_RAFT, flowFieldShown, flowOptsOf, setFlowOpts, type FlowOpts } from '../flowActions';
import { resetSetting, settingSource, useSetting } from '../settingsStore';
import { resetToolValues } from '../wave/state';
import { Fields } from './Fields';

export const EditStagePage: React.FC = () => (<Fields page="stages-edit" />);
export const PlanStagePage: React.FC = () => (<Fields page="stages-plan" />);

/** a button that resets something the stage keeps by itself, and says so once done */
const ResetRow: React.FC<{ label: string; help: string; run: () => void }> = ({ label, help, run }) => {
  const [done, setDone] = useState(false);
  return (
    <div className="sf-row">
      <label className="sf-label">{label}</label>
      <div className="sf-ctl">
        <button onClick={() => { run(); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? <><L.Check /> Reset</> : 'Reset'}</button>
      </div>
      <div className="sf-help dim">{help}</div>
    </div>
  );
};

export const DawStagePage: React.FC = () => (
  <>
    <Fields page="stages-daw" />
    <div className="sf">
      <section>
        <h4>What the stages remember</h4>
        <ResetRow label="Silence detection" run={resetDetect}
          help="The threshold, gaps and padding the DAW cuts stems into blocks with, back to their defaults. Blocks cut before stay as they are." />
        <ResetRow label="Wave tool settings" run={resetToolValues}
          help="The Wave stage's fade shape, Gain step and Normalize target, back to their defaults." />
      </section>
    </div>
  </>
);
export const Stage3dPage: React.FC = () => (<Fields page="stages-3d" />);

/** the optical-flow defaults: the same options (and lists) as the clip inspector's Optical flow settings */
const FlowDefaults: React.FC = () => {
  const o = flowOptsOf(useSetting('flow.defaults'));
  const changed = settingSource('flow.defaults') === 'set';
  const up = <K extends keyof FlowOpts>(k: K, v: FlowOpts[K]) => setFlowOpts({ ...o, [k]: v });
  const keys = (['engine', ...(o.engine === 'apple' ? FLOW_APPLE : FLOW_RAFT)] as (keyof FlowOpts)[]).filter((k) => flowFieldShown(k, o));
  return (
    <div className="sf">
      <section>
        <h4>Optical flow (slow motion)</h4>
        <p className="dim">What a clip's Compute flow uses. The clip inspector's Optical flow settings are these same values.</p>
        {keys.map((k) => {
          const f = FLOW_FIELDS[k];
          return (
            <div key={k} className="sf-row" data-key={`flow.defaults.${k}`}>
              <label className="sf-label">{f.label}</label>
              <div className="sf-ctl">
                {f.kind === 'select' ? (
                  <select value={String(o[k])} onChange={(e) => { const x = f.options.find(([v]) => String(v) === e.target.value); if (x) up(k, x[0] as FlowOpts[typeof k]); }}>
                    {f.options.map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}
                  </select>
                ) : (
                  <span className="sf-num">
                    <input type="range" min={f.min} max={f.max} step={f.step} value={Number(o[k])} onChange={(e) => up(k, Number(e.target.value) as FlowOpts[typeof k])} />
                    <code>{String(o[k])}</code>
                  </span>
                )}
              </div>
              <div className="sf-help dim">{f.hint}</div>
            </div>
          );
        })}
        <div className="sf-row">
          <label className="sf-label">{o.engine === 'raft' ? 'Presets' : ''}</label>
          <div className="sf-ctl btns">
            {o.engine === 'raft' ? Object.keys(FLOW_PRESETS).map((k) => <button key={k} onClick={() => setFlowOpts({ ...o, ...FLOW_PRESETS[k] })} title={JSON.stringify(FLOW_PRESETS[k])}>{k}</button>) : null}
            <button disabled={!changed} onClick={() => resetSetting('flow.defaults')} title="every optical-flow option back to its default"><L.RotateCcw /> Reset all</button>
          </div>
        </div>
      </section>
    </div>
  );
};

export const TrackingPage: React.FC = () => (
  <>
    <FlowDefaults />
    <Fields page="stages-tracking" />
  </>
);
export const AnalyzersPage: React.FC = () => (<Fields page="stages-analyzers" />);
export const ServerPage: React.FC = () => (
  <>
    <p className="dim">Read when phantasma starts: restart it (npm start) after a change.</p>
    <Fields page="server" />
  </>
);
