// Settings → AI: Accounts & keys (planned), Models, Generation, Agents & MCP (McpPage.tsx).
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { GatewayInfo, GenWhat } from '../../core/gen';
import { defOf, LLM_SCREENS, type SettingKey } from '../../core/settings';
import { fetchGateways } from '../plan/gen/api';
import { resetSetting, setSetting, settingSource, useSetting } from '../settingsStore';
import { Fields, Stub } from './Fields';
import { openSettings } from '../Settings';

export const AiKeysPage: React.FC = () => (
  <Stub>
    Your Anthropic, OpenAI and APIMart keys and addresses, entered here, tested and used at once. Until then they are
    read from phantasma/.env (every project) or the project’s own .env (that project only), as before; changes to
    those files are used without a restart. <button className="linkish" onClick={() => openSettings('status')}><L.Activity className="inl" /> Status</button> shows
    which keys are set and where each comes from.
  </Stub>
);

// ---- Models -------------------------------------------------------------------------------------------------------

type Provider = 'claude' | 'openai';
interface Svc { available: boolean; model: string; models?: string[]; why?: string }
const NAMES: Record<Provider, string> = { claude: 'Claude', openai: 'OpenAI' };

/** what the server says about the providers: keys, default models, and the account's Claude models (api/llm/status) */
function useLlmStatus() {
  const [svc, setSvc] = useState<Record<Provider, Svc> | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    fetch('api/llm/status').then((r) => r.json()).then((j) => live && setSvc(j.llm), (e) => live && setErr(String(e?.message ?? e)));
    return () => { live = false; };
  }, []);
  return { svc, err };
}

/** the choices of an LLM picker: each provider's default model, then its models ('claude' / 'claude:<model>') */
const LlmOptions: React.FC<{ svc: Record<Provider, Svc> | null }> = ({ svc }) => (
  <>
    {(['claude', 'openai'] as Provider[]).map((p) => (
      <optgroup key={p} label={`${NAMES[p]}${svc && !svc[p].available ? ' (no key)' : ''}`}>
        <option value={p}>{NAMES[p]} · its default{svc ? ` (${svc[p].model})` : ''}</option>
        {(svc?.[p].models ?? []).map((m) => <option key={m} value={`${p}:${m}`}>{NAMES[p]} · {m}</option>)}
      </optgroup>
    ))}
  </>
);

/** an LLM setting's picker; a value not offered (a model gone from the list) stays shown */
const LlmPick: React.FC<{ k: SettingKey; svc: Record<Provider, Svc> | null; none?: string }> = ({ k, svc, none }) => {
  const v = String(useSetting(k));
  const offered = (['claude', 'openai'] as Provider[]).flatMap((p) => [p, ...(svc?.[p].models ?? []).map((m) => `${p}:${m}`)]);
  return (
    <select value={v} onChange={(e) => setSetting(k, e.target.value as never)}>
      {none !== undefined ? <option value="">{none}</option> : null}
      {v && !offered.includes(v) ? <option value={v}>{v}</option> : null}
      <LlmOptions svc={svc} />
    </select>
  );
};

const Row: React.FC<{ k: SettingKey; label?: string; children: React.ReactNode }> = ({ k, label, children }) => {
  const d = defOf(k);
  useSetting(k);
  const src = settingSource(k);
  return (
    <div className="sf-row">
      <label className="sf-label">{label ?? d.label}</label>
      <div className="sf-ctl">
        {children}
        {src === 'set' ? <button className="sf-reset" title="back to the default" onClick={() => resetSetting(k)}><L.RotateCcw /></button>
          : src === 'env' && d.env ? <span className="set-tag" title={`from ${d.env} in a .env file (set it here to replace it)`}>.env</span> : null}
      </div>
      {d.help ? <div className="sf-help dim">{d.help}</div> : null}
    </div>
  );
};

export const AiModelsPage: React.FC = () => {
  const { svc, err } = useLlmStatus();
  const claudeModel = useSetting('ai.claudeModel');
  const claudeList = svc?.claude.models ?? [];
  return (
    <>
      <div className="sf">
        <section>
          <h4>Default model</h4>
          {err ? <div className="set-row warn"><L.TriangleAlert /> server status: {err}</div> : null}
          {svc && !svc.claude.available && !svc.openai.available ? <div className="set-row warn"><L.TriangleAlert /> No AI provider has a key yet: {svc.claude.why}, or {svc.openai.why}.</div> : null}
          <Row k="ai.llm" label="Chats and agents use">
            <LlmPick k="ai.llm" svc={svc} />
          </Row>
          <Row k="ai.claudeModel" label="Claude’s default model">
            <select value={claudeModel} onChange={(e) => setSetting('ai.claudeModel', e.target.value)} disabled={!svc}>
              {!claudeList.includes(claudeModel) ? <option value={claudeModel}>{claudeModel}</option> : null}
              {claudeList.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Row>
          <div className="sf-help dim">{svc?.claude.available ? (claudeList.length > 1 ? 'The models of your Anthropic account.' : 'Your account’s models could not be listed: only the default is offered.') : 'Claude has no key: its models are listed once it has one.'} OpenAI’s are the list below; its first is OpenAI’s default.</div>
        </section>
        <section>
          <h4>Per screen</h4>
          {LLM_SCREENS.map((sc) => (
            <Row key={sc} k={`ai.llm.${sc}`}>
              <LlmPick k={`ai.llm.${sc}`} svc={svc} none="Same as the default" />
            </Row>
          ))}
          <div className="sf-help dim">The model pickers in those panels change these too.</div>
        </section>
      </div>
      <Fields page="ai-models" />
    </>
  );
};

// ---- Generation ---------------------------------------------------------------------------------------------------

const KINDS: { what: GenWhat; k: SettingKey; label: string }[] = [
  { what: 'text', k: 'gen.gateway.text', label: 'Text' },
  { what: 'image', k: 'gen.gateway.image', label: 'Pictures' },
  { what: 'video', k: 'gen.gateway.video', label: 'Videos' },
  { what: 'audio', k: 'gen.gateway.audio', label: 'Audio' },
];

export const AiGenerationPage: React.FC = () => {
  const [gateways, setGateways] = useState<GatewayInfo[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { let live = true; fetchGateways().then((g) => live && setGateways(g), (e) => live && setErr(String(e?.message ?? e))); return () => { live = false; }; }, []);
  return (
    <>
      <div className="sf">
        <section>
          <h4>Gateways</h4>
          {err ? <div className="set-row warn"><L.TriangleAlert /> {err}</div> : null}
          {KINDS.map((k) => <GatewayRow key={k.what} {...k} gateways={gateways} />)}
          <div className="sf-help dim">Automatic: the first gateway that is set up, the free mock (“fake”) only when no other is. The Generate bar’s picker changes these too.</div>
        </section>
        <section>
          <h4>Generate bar</h4>
          <BarRow />
        </section>
      </div>
      <Fields page="ai-generation" />
    </>
  );
};

/** a kind's gateway: automatic, or one that makes it (those not set up can be chosen, and are skipped until they are) */
const GatewayRow: React.FC<{ what: GenWhat; k: SettingKey; label: string; gateways: GatewayInfo[] | null }> = ({ what, k, label, gateways }) => {
  const v = String(useSetting(k));
  const offered = (gateways ?? []).filter((g) => g.whats.includes(what));
  const auto = offered.filter((g) => g.available).find((g) => g.id !== 'fake') ?? offered.find((g) => g.available);
  const chosen = offered.find((g) => g.id === v);
  return (
    <Row k={k} label={label}>
      <select value={v} onChange={(e) => setSetting(k, e.target.value as never)}>
        <option value="">Automatic{auto ? ` (now: ${auto.label})` : ''}</option>
        {v && !chosen ? <option value={v}>{v}</option> : null}
        {offered.map((g) => <option key={g.id} value={g.id}>{g.label}{g.available ? (g.paid ? '' : ' — free') : ' — not set up'}</option>)}
      </select>
      {chosen && !chosen.available ? <span className="dim" title={chosen.why}>not set up: {auto ? `${auto.label} is used` : 'none is'}</span> : null}
    </Row>
  );
};

/** forget the bar's remembered tab, models, parameters and favourites */
const BarRow: React.FC = () => {
  useSetting('gen.bar');
  const set = settingSource('gen.bar') === 'set';
  return (
    <div className="sf-row">
      <label className="sf-label">Remembered choices</label>
      <div className="sf-ctl">
        <button disabled={!set} onClick={() => resetSetting('gen.bar')}><L.RotateCcw /> Reset the Generate bar</button>
        {!set ? <span className="dim">nothing remembered</span> : null}
      </div>
      <div className="sf-help dim">The tab, the model picked for each gateway, their parameters, favourites and sorting. The gateways above stay.</div>
    </div>
  );
};
