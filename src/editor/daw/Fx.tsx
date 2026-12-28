// Track effects rack: one card per effect (bypass, reorder, remove, knobs) and the EQ's graph — response curve
// from the real biquads, the track's live spectrum behind it, draggable band points (wheel = Q).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FX_DEFS, presetParams } from '../../core/daw';
import type { DawEffect, DawFxType, DawTrack, EqBand, EqBandType } from '../../core/types';
import { openMenu } from '../lyrics/menus';
import { engine } from './engine';
import { eqResponse } from './effects';
import { Knob, useWheelCapture } from './Knob';
import { addFx, dw, editTrack, useDw } from './state';
import { onTick } from './wave';

/**
 * Where a rack's effect list lives: the DAW session's track by default; the timeline's audio tracks pass their own
 * (the rack and the EQ graph are the same). `t` only needs an id, a colour and its effects.
 */
export type FxEdit = (fn: (d: { fx: DawEffect[] }) => void, merge?: string) => void;
type FxHost = Pick<DawTrack, 'id' | 'color' | 'fx'>;
const dawEdit = (t: FxHost): FxEdit => (fn, merge) => editTrack(t.id, (d) => fn(d as { fx: DawEffect[] }), merge);

const editFx = (edit: FxEdit, id: string, fn: (f: DawEffect) => void, merge?: string) =>
  edit((d) => { const f = d.fx.find((x) => x.id === id); if (f) fn(f); }, merge);

export function addFxMenu(t: FxHost, x: number, y: number, add: (type: DawFxType) => void = (k) => addFx(t.id, k)) {
  openMenu(x, y, [
    { head: 'Add effect' },
    ...(Object.keys(FX_DEFS) as DawFxType[]).map((k) => ({ label: FX_DEFS[k].name, hint: FX_DEFS[k].hint, on: () => add(k) })),
  ]);
}

export const FxRack: React.FC<{ t: FxHost; /** a rack that isn't the DAW's: how it edits its list, and what its add button does */ host?: { edit: FxEdit; add: (type: DawFxType) => void } }> = ({ t, host }) => {
  const open = useDw((s) => s.fxOpen);
  const edit = host?.edit ?? dawEdit(t);
  return (
    <div className="dw-fx">
      {t.fx.map((f, i) => {
        const def = FX_DEFS[f.type];
        // an effect this version doesn't know: nothing to edit, only to remove
        if (!def) return (
          <div key={f.id} className="dw-fxcard off">
            <div className="dw-fxhead">
              <span className="dw-fxname">Unknown effect “{String(f.type)}”</span><span className="grow" />
              <button className="dw-ib" title="remove" onClick={() => edit((d) => { d.fx = d.fx.filter((x) => x.id !== f.id); })}><L.X /></button>
            </div>
          </div>
        );
        const preset = def.presets?.findIndex((pr) => { const want = presetParams(f.type, pr.params); return def.params.every((p) => (f.params[p.key] ?? p.def) === want[p.key]); }) ?? -1;
        const isOpen = open === f.id;
        return (
          <div key={f.id} className={`dw-fxcard ${f.on ? '' : 'off'}`}>
            <div className="dw-fxhead" onClick={() => dw.set({ fxOpen: isOpen ? null : f.id })}>
              <button className={`dw-pow ${f.on ? 'on' : ''}`} title={f.on ? 'bypass' : 'enable'} onClick={(e) => { e.stopPropagation(); editFx(edit, f.id, (x) => { x.on = !x.on; }); }}><L.Power /></button>
              <span className="dw-fxname" title={def.hint}>{def.name}</span>
              {f.type === 'comp' && f.on ? <GrMeter t={t} f={f} /> : null}
              <span className="grow" />
              <button className="dw-ib" disabled={i === 0} title="move up" onClick={(e) => { e.stopPropagation(); edit((d) => { [d.fx[i - 1], d.fx[i]] = [d.fx[i], d.fx[i - 1]]; }); }}><L.ChevronUp /></button>
              <button className="dw-ib" disabled={i === t.fx.length - 1} title="move down" onClick={(e) => { e.stopPropagation(); edit((d) => { [d.fx[i + 1], d.fx[i]] = [d.fx[i], d.fx[i + 1]]; }); }}><L.ChevronDown /></button>
              <button className="dw-ib" title="remove" onClick={(e) => { e.stopPropagation(); edit((d) => { d.fx = d.fx.filter((x) => x.id !== f.id); }); }}><L.X /></button>
              {isOpen ? <L.ChevronDown className="dw-chev" /> : <L.ChevronRight className="dw-chev" />}
            </div>
            {isOpen ? (
              <div className="dw-fxbody">
                {f.type === 'eq' ? <EqEditor t={t} f={f} edit={edit} /> : null}
                {def.presets ? (
                  <label className="dw-choice">
                    <span>Preset</span>
                    <select value={preset} onChange={(e) => { const pr = def.presets?.[Number(e.target.value)]; if (pr) editFx(edit, f.id, (x) => { x.params = presetParams(x.type, pr.params); }); }}>
                      {preset < 0 ? <option value={-1}>custom</option> : null}
                      {def.presets.map((pr, k) => <option key={pr.name} value={k}>{pr.name}</option>)}
                    </select>
                  </label>
                ) : null}
                <div className="dw-knobs">
                  {def.params.map((p) => {
                    if (f.type === 'delay' && p.key === 'time' && f.params.sync) return null;
                    if (p.choices) {
                      return (
                        <label key={p.key} className="dw-choice">
                          <span>{p.label}</span>
                          <select value={f.params[p.key]} onChange={(e) => editFx(edit, f.id, (x) => { x.params[p.key] = Number(e.target.value); })}>
                            {p.choices.map((c) => <option key={c.v} value={c.v}>{c.label}</option>)}
                          </select>
                        </label>
                      );
                    }
                    return (
                      <Knob key={p.key} label={p.label} value={f.params[p.key] ?? p.def} min={p.min} max={p.max} def={p.def} log={p.log} step={p.step} unit={p.unit} color={t.color}
                        bipolar={p.unit === 'dB' && p.min < 0 && p.max > 0}
                        onChange={(v) => editFx(edit, f.id, (x) => { x.params[p.key] = v; }, `fx-${f.id}-${p.key}`)} />
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <button className="dw-addfx" onClick={(e) => addFxMenu(t, e.clientX, e.clientY, host?.add)}><L.Plus /> Add effect</button>
    </div>
  );
};

/** compressor gain reduction, live */
const GrMeter: React.FC<{ t: FxHost; f: DawEffect }> = ({ t, f }) => {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => onTick(() => {
    const r = engine.playing ? engine.fxInst(t.id, f.id)?.reduction?.() ?? 0 : 0;
    if (ref.current) { ref.current.style.width = `${Math.min(100, (-r / 24) * 100)}%`; ref.current.parentElement!.title = `gain reduction ${r.toFixed(1)} dB`; }
  }), [t.id, f.id]);
  return <span className="dw-gr"><span ref={ref} /></span>;
};

// ---- EQ -------------------------------------------------------------------------------------------------

const BAND_COLORS = ['#ff6b6b', '#ffb547', '#ffd84d', '#3ddc97', '#4dabff', '#a974ff'];
const BAND_LABEL: Record<EqBandType, string> = { highpass: 'HP', lowshelf: 'Low', peaking: 'Bell', highshelf: 'High', lowpass: 'LP' };
const F0 = 20, F1 = 20000, GMAX = 18;
const hasGain = (b: EqBand) => b.type === 'lowshelf' || b.type === 'highshelf' || b.type === 'peaking';

const EqEditor: React.FC<{ t: FxHost; f: DawEffect; edit: FxEdit }> = ({ t, f, edit }) => {
  const sel = useDw((s) => s.band);
  const bands = f.bands ?? [];
  const b = bands[sel] ?? bands[0];
  const setBand = (i: number, fn: (b: EqBand) => void, merge?: string) => editFx(edit, f.id, (x) => { if (x.bands?.[i]) fn(x.bands[i]); }, merge);
  return (
    <div className="dw-eq">
      <EqGraph t={t} f={f} setBand={setBand} />
      <div className="dw-bands">
        {bands.map((x, i) => (
          <button key={i} className={`${i === sel ? 'sel' : ''} ${x.on ? 'on' : ''}`} style={{ '--bc': BAND_COLORS[i % 6] } as React.CSSProperties}
            onClick={() => dw.set({ band: i })} onDoubleClick={() => setBand(i, (y) => { y.on = !y.on; })} title="click: edit · double-click: on/off">
            {BAND_LABEL[x.type]}
          </button>
        ))}
      </div>
      {b ? (
        <div className="dw-knobs">
          <label className="dw-choice">
            <span>Band {sel + 1}</span>
            <select value={b.type} onChange={(e) => setBand(sel, (y) => { y.type = e.target.value as EqBandType; })}>
              {(Object.keys(BAND_LABEL) as EqBandType[]).map((k) => <option key={k} value={k}>{k === 'peaking' ? 'bell' : k.replace('pass', '-pass').replace('shelf', ' shelf')}</option>)}
            </select>
            <span className="chk"><input type="checkbox" checked={b.on} onChange={(e) => setBand(sel, (y) => { y.on = e.target.checked; })} /> on</span>
          </label>
          <Knob label="Freq" value={b.freq} min={F0} max={F1} def={b.freq} log unit="Hz" color={BAND_COLORS[sel % 6]} onChange={(v) => setBand(sel, (y) => { y.freq = v; }, `eq-${f.id}-${sel}-f`)} />
          {hasGain(b) ? <Knob label="Gain" value={b.gain} min={-GMAX} max={GMAX} def={0} step={0.1} unit="dB" bipolar color={BAND_COLORS[sel % 6]} onChange={(v) => setBand(sel, (y) => { y.gain = v; }, `eq-${f.id}-${sel}-g`)} /> : null}
          {b.type !== 'lowshelf' && b.type !== 'highshelf' ? <Knob label="Q" value={b.q} min={0.1} max={18} def={b.type === 'peaking' ? 1 : 0.71} log step={0.01} color={BAND_COLORS[sel % 6]} onChange={(v) => setBand(sel, (y) => { y.q = v; }, `eq-${f.id}-${sel}-q`)} /> : null}
        </div>
      ) : null}
    </div>
  );
};

const EqGraph: React.FC<{ t: FxHost; f: DawEffect; setBand: (i: number, fn: (b: EqBand) => void, merge?: string) => void }> = ({ t, f, setBand }) => {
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
  const bands = f.bands ?? [];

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
    if (engine.spectrum(t.id, spec.current)) {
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
    const out = f.params.out ?? 0;
    g.beginPath();
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = gy(Math.max(-GMAX - 6, resp[i] + out)); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.strokeStyle = f.on ? t.color : '#6b7180';
    g.lineWidth = 2;
    g.stroke();
    g.lineTo(w, gy(0)); g.lineTo(0, gy(0)); g.closePath();
    g.fillStyle = f.on ? `${t.color}22` : '#6b718022';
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
    const key = `eq-${f.id}-${i}-drag-${Date.now()}`;
    const mv = (ev: MouseEvent) => {
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      setBand(i, (b) => {
        b.freq = Math.round(xf(x) * 10) / 10;
        if (hasGain(b)) b.gain = Math.round(Math.max(-GMAX, Math.min(GMAX, yg(y))) * 10) / 10;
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
    if (!b || b.type === 'lowshelf' || b.type === 'highshelf') return;
    dw.set({ band: k });
    setBand(k, (x) => { x.q = Math.round(Math.max(0.1, Math.min(18, x.q * Math.exp(-e.deltaY * 0.002))) * 100) / 100; }, `eq-${f.id}-${k}-q`);
  };
  return (
    <div ref={wrap} className="dw-eqgraph" title="drag a point: frequency / gain · wheel: Q (width) · double-click: band on/off">
      <canvas ref={cv} onMouseDown={onDown} onWheel={onWheel} />
    </div>
  );
};
