// The effects rack of a sound: a timeline clip's own effects, an audio track's strip, a DAW track's. The cards and rows are
// the ones a clip's picture effects have (EffectShell, ParamField): sliders, keyframes, select / copy / paste. An EQ adds
// its graph — response curve from the real biquads at the playhead, the DAW track's live spectrum behind it, draggable
// band points (wheel = Q).
import * as L from 'lucide-react';
import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Draft } from 'immer';
import { FX_DEFS, presetParams } from '../../core/daw';
import { setValue, type ParamDef } from '../../core/params';
import { BAND_DEFS, bandsOf, fxAt, inRange, soundFxDefs, soundRowIds, type FxNow } from '../../core/soundFx';
import type { DawEffect, DawFxType, EqBand, EqBandType, ParamMap, ParamValue } from '../../core/types';
import { EffectShell } from '../EffectShell';
import { openMenu } from '../lyrics/menus';
import { KeyClockCtx, ParamField } from '../ParamField';
import { BoolProp, PickScope, SelectProp } from '../Props';
import { addSoundFx, editOne, moveSoundFx, removeSoundFx, resetSoundFx, type SoundOwner } from '../soundFxActions';
import { engine } from './engine';
import { eqResponse } from './effects';
import { useWheelCapture } from './Knob';
import { dw, useDw } from './state';
import { onTick } from './wave';

/** a sound's effects, and whose they are */
export interface FxHost extends SoundOwner { color: string; fx: DawEffect[] }

/** the "+ effect" button; `to`: everything it adds the effect to (the selected clips) */
export const AddFx: React.FC<{ to: SoundOwner[]; onAdd?: () => void; disabled?: boolean }> = ({ to, onAdd, disabled }) => (
  <span className="addmask">
    <button title="add an effect to the sound" disabled={disabled} onClick={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      openMenu(r.left, r.bottom + 2, [
        { head: 'Add effect' },
        ...(Object.keys(FX_DEFS) as DawFxType[]).map((k) => ({ label: FX_DEFS[k].name, hint: FX_DEFS[k].hint, on: () => { addSoundFx(to, k); onAdd?.(); } })),
      ]);
    }}>+ effect <L.ChevronDown /></button>
  </span>
);

export const FxRack: React.FC<{ host: FxHost }> = ({ host }) => {
  const order = host.fx.map((f) => f.id), rowIds = soundRowIds(host.fx, host.scope);
  return (
    <PickScope.Provider value={host.id}>
      {host.fx.map((f, i) => <FxCard key={f.id} host={host} f={f} order={order} rowId={rowIds[i]} />)}
    </PickScope.Provider>
  );
};

const FxCard: React.FC<{ host: FxHost; f: DawEffect; order: string[]; rowId: string }> = ({ host, f, order, rowId }) => {
  const def = Object.hasOwn(FX_DEFS, f.type) && f.params ? FX_DEFS[f.type] : null;
  const edit = (fn: (x: Draft<DawEffect>) => void, merge?: string) => editOne(host, f.id, fn, merge);
  const preset = def?.presets?.findIndex((pr) => { const want = presetParams(f.type, pr.params); return def.params.every((p) => (f.params[p.key] ?? p.def) === want[p.key]); }) ?? -1;
  return (
    <EffectShell id={f.id} rowId={rowId} name={def?.name ?? String(f.type)} hint={def?.hint} on={!!f.on} owner={host.id} kind="sfx" order={order}
      setOn={(v) => edit((x) => { x.on = v; })} move={(d) => moveSoundFx(host, f.id, d)} reset={def ? () => resetSoundFx(host, f.id) : undefined} remove={() => removeSoundFx(host, [f.id])}
      extra={f.type === 'comp' && f.on && host.scope === 'dfx' ? <GrMeter track={host.id} fx={f.id} /> : null}>
      {!def ? <div className="hint">Unknown effect “{String(f.type)}” — it does nothing here.</div> : (
        <>
          {f.type === 'eq' ? <EqEditor host={host} f={f} rowId={rowId} edit={edit} /> : null}
          {def.presets ? (
            <div className="gradebox">
              <select value={preset} title="start from a preset: sets every parameter (keyframes go)" onChange={(e) => { const pr = def.presets?.[Number(e.target.value)]; e.target.blur(); if (pr) edit((x) => { x.params = presetParams(x.type, pr.params); }); }}>
                {preset < 0 ? <option value={-1}>Preset…</option> : null}
                {def.presets.map((pr, k) => <option key={pr.name} value={k}>{pr.name}</option>)}
              </select>
            </div>
          ) : null}
          {def.params.map((p, i) => {
            // a delay in step with the tempo has no time of its own
            if (f.type === 'delay' && p.key === 'time' && f.params.sync) return null;
            const id = `${rowId}.${p.key}`;
            if (p.choices) {
              return <SelectProp key={p.key} id={id} label={p.label} value={String(f.params[p.key] ?? p.def)} options={p.choices.map((c) => [String(c.v), c.label])}
                onChange={(v) => edit((x) => { x.params[p.key] = Number(v); })} />;
            }
            return <Num key={p.key} id={id} def={soundFxDefs(f.type)[i]} map={f.params} merge={`fx-${host.id}.${f.id}.${p.key}`} edit={(fn, m) => edit((x) => fn(x.params), m)} />;
          })}
        </>
      )}
    </EffectShell>
  );
};

/** a number of an effect (or of an EQ band): the usual row, its value kept in range */
const Num: React.FC<{ id: string; def: ParamDef; map: ParamMap; merge: string; edit: (fn: (m: Draft<ParamMap>) => void, merge?: string) => void }> = ({ id, def, map, merge, edit }) => (
  <ParamField id={id} def={def} raw={map[def.key]} mergeKey={merge} layerStart={0} layerEnd={0}
    onChange={(v: ParamValue | undefined, m?: string) => edit((x) => { x[def.key] = inRange(v ?? def.default, def) as Draft<ParamValue>; }, m)} />
);

/** compressor gain reduction, live (the DAW plays its tracks' effects; the timeline's are made anew at each play) */
const GrMeter: React.FC<{ track: string; fx: string }> = ({ track, fx }) => {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => onTick(() => {
    const r = engine.playing ? engine.fxInst(track, fx)?.reduction?.() ?? 0 : 0;
    if (ref.current) { ref.current.style.width = `${Math.min(100, (-r / 24) * 100)}%`; ref.current.parentElement!.title = `gain reduction ${r.toFixed(1)} dB`; }
  }), [track, fx]);
  return <span className="dw-gr"><span ref={ref} /></span>;
};

// ---- EQ -------------------------------------------------------------------------------------------------

const BAND_COLORS = ['#ff6b6b', '#ffb547', '#ffd84d', '#3ddc97', '#4dabff', '#a974ff'];
const BAND_LABEL: Record<EqBandType, string> = { highpass: 'HP', lowshelf: 'Low', peaking: 'Bell', highshelf: 'High', lowpass: 'LP' };
const BAND_KIND: [EqBandType, string][] = [['highpass', 'high-pass'], ['lowshelf', 'low shelf'], ['peaking', 'bell'], ['highshelf', 'high shelf'], ['lowpass', 'low-pass']];
const F0 = 20, F1 = 20000, GMAX = 18;
type Band = FxNow['bands'][number];
const hasGain = (b: { type: EqBandType }) => b.type === 'lowshelf' || b.type === 'highshelf' || b.type === 'peaking';
const hasQ = (b: { type: EqBandType }) => b.type !== 'lowshelf' && b.type !== 'highshelf';

/** change a band; numbers go in at the playhead (`put`): on a keyframed one, that sets a key */
type SetBand = (i: number, fn: (b: Draft<EqBand>, put: (key: 'freq' | 'gain' | 'q', v: number) => void) => void, merge?: string) => void;

const EqEditor: React.FC<{ host: FxHost; f: DawEffect; rowId: string; edit: (fn: (x: Draft<DawEffect>) => void, merge?: string) => void }> = ({ host, f, rowId, edit }) => {
  const clock = useContext(KeyClockCtx);
  const t = clock.useTime(), autoKey = clock.useAutoKey();
  const sel = useDw((s) => s.band);
  const bands = bandsOf(f), i = bands[sel] ? sel : 0, b = bands[i];
  const now = fxAt(f, t);
  const setBand: SetBand = (k, fn, merge) => edit((x) => {
    const y = x.bands?.[k];
    if (y) fn(y, (key, v) => { y[key] = inRange(setValue(y[key] as ParamValue, t, v, autoKey), BAND_DEFS.find((d) => d.key === key)!) as Draft<ParamValue>; });
  }, merge);
  const row = `${rowId}.${i}`;
  return (
    <>
      <div className="dw-eq">
        <EqGraph host={host} id={f.id} on={!!f.on} bands={now.bands} out={now.params.out} setBand={setBand} />
        <div className="dw-bands">
          {bands.map((x, k) => (
            <button key={k} className={`${k === i ? 'sel' : ''} ${x.on ? 'on' : ''}`} style={{ '--bc': BAND_COLORS[k % 6] } as React.CSSProperties}
              onClick={() => dw.set({ band: k })} onDoubleClick={() => setBand(k, (y) => { y.on = !y.on; })} title="click: edit · double-click: on/off">
              {BAND_LABEL[x.type]}
            </button>
          ))}
        </div>
      </div>
      {b ? (
        <>
          <BoolProp id={`${row}.on`} label={`Band ${i + 1}`} hint="the band on / off" value={!!b.on} onChange={(v) => setBand(i, (y) => { y.on = v; })} />
          <SelectProp id={`${row}.type`} label="Shape" value={b.type} options={BAND_KIND} onChange={(v) => setBand(i, (y) => { y.type = v as EqBandType; })} />
          {BAND_DEFS.map((d) => ((d.key === 'gain' && !hasGain(b)) || (d.key === 'q' && !hasQ(b)) ? null : (
            <Num key={`${i}.${d.key}`} id={`${row}.${d.key}`} def={d} map={b as unknown as ParamMap} merge={`eq-${host.id}.${f.id}.${i}.${d.key}`}
              edit={(fn, m) => edit((x) => { const y = x.bands?.[i]; if (y) fn(y as unknown as Draft<ParamMap>); }, m)} />
          )))}
        </>
      ) : null}
    </>
  );
};

const EqGraph: React.FC<{ host: FxHost; id: string; on: boolean; bands: Band[]; out: number; setBand: SetBand }> = ({ host, id, on, bands, out, setBand }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(300);
  const H = 150;
  const sel = useDw((s) => s.band);
  useWheelCapture(cv);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => setW(wrap.current!.clientWidth));
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);
  const fx = (fr: number) => (Math.log(fr / F0) / Math.log(F1 / F0)) * w;
  const xf = (x: number) => F0 * Math.pow(F1 / F0, Math.max(0, Math.min(1, x / w)));
  const gy = (g: number) => H / 2 - (g / GMAX) * (H / 2 - 10);
  const yg = (y: number) => ((H / 2 - y) / (H / 2 - 10)) * GMAX;

  const spec = useRef<Float32Array>(new Float32Array(1024));
  const draw = () => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(H * dpr); c.style.width = `${w}px`; c.style.height = `${H}px`; }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0e1015';
    g.fillRect(0, 0, w, H);
    g.font = '9px system-ui, sans-serif';
    for (const fr of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      g.fillStyle = '#1e222d';
      g.fillRect(Math.round(fx(fr)), 0, 1, H);
      g.fillStyle = '#545b6e';
      g.fillText(fr >= 1000 ? `${fr / 1000}k` : String(fr), fx(fr) + 2, H - 3);
    }
    for (const db of [-12, -6, 0, 6, 12]) {
      g.fillStyle = db ? '#1a1d27' : '#2a2f3d';
      g.fillRect(0, Math.round(gy(db)), w, 1);
    }
    // live spectrum (post-fader) behind the curve
    if (host.scope === 'dfx' && engine.spectrum(host.id, spec.current)) {
      const sr = engine.ctx.sampleRate, bins = spec.current.length;
      g.beginPath();
      g.moveTo(0, H);
      for (let x = 0; x <= w; x += 2) {
        const i = Math.min(bins - 1, Math.round((xf(x) / (sr / 2)) * bins));
        const v = Math.max(0, Math.min(1, (spec.current[i] + 100) / 80));
        g.lineTo(x, H - v * (H - 6));
      }
      g.lineTo(w, H);
      g.fillStyle = 'rgba(160,175,210,0.13)';
      g.fill();
    }
    // response
    const n = Math.max(2, Math.round(w / 2));
    const freqs = new Float32Array(n);
    for (let i = 0; i < n; i++) freqs[i] = xf((i / (n - 1)) * w);
    const resp = eqResponse(engine.ctx, bands, freqs);
    g.beginPath();
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = gy(Math.max(-GMAX - 6, resp[i] + out)); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.strokeStyle = on ? host.color : '#6b7180';
    g.lineWidth = 2;
    g.stroke();
    g.lineTo(w, gy(0)); g.lineTo(0, gy(0)); g.closePath();
    g.fillStyle = on ? `${host.color}22` : '#6b718022';
    g.fill();
    // band points
    bands.forEach((b, i) => {
      const x = fx(b.freq), y = hasGain(b) ? gy(b.gain) : gy(0);
      g.beginPath();
      g.arc(x, y, i === sel ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = b.on ? BAND_COLORS[i % 6] : '#0e1015';
      g.fill();
      g.strokeStyle = i === sel ? '#fff' : BAND_COLORS[i % 6];
      g.lineWidth = i === sel ? 2 : 1.5;
      g.stroke();
      g.fillStyle = b.on ? '#111' : BAND_COLORS[i % 6];
      g.font = '700 8px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(i + 1), x, y + 0.5);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
    });
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => { draw(); });
  useEffect(() => onTick(() => { if (engine.playing) drawRef.current(); }), []);

  const pick = (x: number, y: number) => {
    let best = -1, d = 14;
    bands.forEach((b, i) => {
      const dd = Math.hypot(fx(b.freq) - x, (hasGain(b) ? gy(b.gain) : gy(0)) - y);
      if (dd < d) { d = dd; best = i; }
    });
    return best;
  };
  const onDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const r = cv.current!.getBoundingClientRect();
    const i = pick(e.clientX - r.left, e.clientY - r.top);
    if (i < 0) return;
    dw.set({ band: i });
    if (e.detail === 2) { setBand(i, (b) => { b.on = !b.on; }); return; }
    const key = `eq-${id}-${i}-drag-${Date.now()}`;
    const mv = (ev: MouseEvent) => {
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      setBand(i, (b, put) => {
        put('freq', Math.round(xf(x) * 10) / 10);
        if (hasGain(b)) put('gain', Math.round(Math.max(-GMAX, Math.min(GMAX, yg(y))) * 10) / 10);
        b.on = true;
      }, key);
    };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv);
    window.addEventListener('mouseup', up);
  };
  const onWheel = (e: React.WheelEvent) => {
    const r = cv.current!.getBoundingClientRect();
    const i = pick(e.clientX - r.left, e.clientY - r.top);
    const k = i >= 0 ? i : sel;
    const b = bands[k];
    if (!b || !hasQ(b)) return;
    dw.set({ band: k });
    setBand(k, (_, put) => put('q', Math.round(Math.max(0.1, Math.min(18, b.q * Math.exp(-e.deltaY * 0.002))) * 100) / 100), `eq-${id}-${k}-q`);
  };
  return (
    <div ref={wrap} className="dw-eqgraph" title="drag a point: frequency / gain · wheel: Q (width) · double-click: band on/off">
      <canvas ref={cv} onMouseDown={onDown} onWheel={onWheel} />
    </div>
  );
};
