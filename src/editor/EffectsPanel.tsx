// Inspector → Effects: the clip's effects in the order they apply, each with its settings (keyframeable like any param).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { GRADE_PRESETS } from '../comp/common';
import { KEY_PARAMS, type KeyView } from '../comp/chromaKey';
import { effectDef } from '../comp/effects';
import { RECOLOR_PARAMS } from '../comp/effects/recolor';
import { effectRowIds, effectsOf } from '../core/effects';
import { containerOf } from '../core/timeline';
import type { ParamDef } from '../core/params';
import type { Effect, Layer, ParamValue } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { isLibFile, isShaderId, LIB, loadShader, shaderError, shaderFile } from '../gen/userShaders';
import { applyLook, copyEffects, editEffect, moveEffect, removeEffect, worksOn } from './effectActions';
import { ColorWheels, GradeRows } from './ColorWheels';
import { readAreas } from '../core/areaMatch';
import { openAreas } from './areaMatch';
import { anchorOf } from './PickMenu';
import { EffectShell } from './EffectShell';
import { insp } from './insp';
import { ParamField } from './ParamField';
import { PlainProp, Section, useLocked } from './Props';
import { store, useStore } from './store';
import { toast } from './toast';
import { ScreenControls } from './ScreenControls';
import { TrackControls } from './TrackControls';

export const EffectsPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const multi = useStore((s) => s.sel.layerIds?.filter((id) => id !== layer.id) ?? []);
  const clips = useStore((s) => containerOf(s.project, s.comp).layers.filter((l) => l.id === layer.id || s.sel.layerIds?.includes(l.id)));
  const button = useRef<HTMLButtonElement>(null);
  const adding = useStore((s) => !!s.fxMenu && s.fxMenu.opener === button.current);
  useSyncExternalStore(onAssets, assetsVersion); // shaders load, and reload with new params
  // the dropdown belongs to the clips it was opened for
  useEffect(() => () => { if (store.state.fxMenu?.opener === button.current) store.set({ fxMenu: null }); }, [layer.id]);
  const toggle = () => {
    if (adding) return store.set({ fxMenu: null });
    insp.setOpen('Effects', true);
    store.set({ fxMenu: { anchor: anchorOf(button.current!), opener: button.current!, ids: clips.map((l) => l.id) } });
  };
  const list = effectsOf(layer);
  const rowIds = effectRowIds(list), order = list.map((e) => e.id);
  const locked = useLocked('fx.');
  return (
    <Section id="Effects" title={list.length ? `Effects (${list.length})` : 'Effects'}
      right={<span className="addmask"><button ref={button} disabled={locked} className={adding ? 'on' : ''} onClick={toggle} title="add an effect to the clip">+ effect <L.ChevronDown /></button></span>}>
      {locked ? null : <MatchPick layer={layer} ids={clips.map((l) => l.id)} />}
      {list.length ? null : <div className="hint">Colour, green screen, edge blur and shader effects. They apply to the clip's picture from the top down.</div>}
      {list.map((e, i) => <EffectCard key={e.id} layer={layer} fx={e} rowId={rowIds[i]} order={order} />)}
      {list.length && multi.length ? <div className="btns"><button onClick={() => copyEffects(layer, multi)} title="replace the effects of the other selected clips with these (settings and keyframes)">Copy effects to {multi.length} selected</button></div> : null}
    </Section>
  );
};

const EffectCard: React.FC<{ layer: Layer; fx: Effect; rowId: string; order: string[] }> = ({ layer, fx, rowId, order }) => {
  const def = effectDef(fx.type);
  const set = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editEffect(layer.id, fx.id, (e) => { if (v === undefined) delete e.params[key]; else e.params[key] = v as any; }, merge);
  const defs = def?.params.filter((d) => !d.hidden && !(def.kind === 'key' && d.key === 'kColor') && !(def.kind === 'recolor' && (d.key === 'from' || d.key === 'to' || (d.group === 'Area' && d.key !== 'area' && fx.params.area !== true)))) ?? [];
  const row = (d: ParamDef) => <ParamField key={d.key} id={`${rowId}.${d.key}`} def={d} raw={fx.params[d.key]} onChange={set(d.key)} mergeKey={`${layer.id}.${fx.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />;
  const grouped = new Set(defs.map((d) => d.group)).size > 1;
  return (
    <EffectShell id={fx.id} rowId={rowId} name={def?.name ?? fx.type} on={fx.enabled} owner={layer.id} kind="fx" order={order}
      setOn={(v) => editEffect(layer.id, fx.id, (e) => { e.enabled = v; })} move={(d) => moveEffect(layer.id, fx.id, d)}
      reset={() => editEffect(layer.id, fx.id, (e) => { e.params = {}; })} remove={() => removeEffect(layer.id, fx.id)}>
      {!def ? <div className="hint">Unknown effect “{fx.type}” — it does nothing here.</div> : null}
      {def && !worksOn(layer, def) ? <div className="hint err">{def.kind === 'cadence' ? 'Choose video footage or enable Precompose on a composition clip.' : "Enable Precompose on the composition clip to use its pixels."}</div> : null}
      {isShaderId(fx.type) ? <ShaderStatus id={fx.type} /> : null}
      {def?.kind === 'key' ? <KeyControls layer={layer} fx={fx} rowId={rowId} set={set} /> : null}
      {def?.kind === 'recolor' ? <RecolorControls layer={layer} fx={fx} rowId={rowId} set={set} /> : null}
      {def?.kind === 'track' ? <TrackControls layer={layer} fx={fx} /> : null}
      {def?.kind === 'screen' ? <ScreenControls layer={layer} fx={fx} /> : null}
      {def?.kind === 'motion' && worksOn(layer, def) ? <div className="hint">Blurs the clip's movement — keyframes, its track and the project camera. A clip that holds still shows no blur.</div> : null}
      {def?.kind === 'cadence' && worksOn(layer, def) ? <div className="hint">Samples the source pictures before the other effects. Use a shorter shutter if moving edges show double images.</div> : null}
      {def?.kind === 'sharpen' ? <div className="hint">Enlarges the clip to the size it is shown at and sharpens it there, at its place in the stack: effects above it work on the footage's own pixels, effects below it (film grain, glow) on the sharpened frame-size picture. Raise Radius for footage that is enlarged a lot.</div> : null}
      {fx.type === 'color' ? <AreasLine layer={layer} fx={fx} /> : null}
      {fx.type === 'color' ? <><LookPick layer={layer} fxId={fx.id} /><ColorWheels layer={layer} fx={fx} /></> : null}
      {fx.type === 'color' ? <GradeRows defs={defs} fx={fx} row={row} /> : defs.map((d, i) => (
        <React.Fragment key={d.key}>
          {grouped && d.group !== defs[i - 1]?.group ? <div className="fxgroup">{d.group}</div> : null}
          {row(d)}
        </React.Fragment>
      ))}
    </EffectShell>
  );
};

/** match these clips' colours to another clip: press, then click that clip on the timeline. `At the cut` looks only at the frames where the two meet. */
const MatchPick: React.FC<{ layer: Layer; ids: string[] }> = ({ layer, ids }) => {
  const armed = useStore((s) => (s.matchPick?.ids.includes(layer.id) ? (s.matchPick.cut ? 'cut' : 'shot') : null));
  // leaving the clip, or closing the panel, ends the wait
  useEffect(() => () => { if (store.state.matchPick?.ids.includes(layer.id)) store.set({ matchPick: null }); }, [layer.id]);
  if (layer.kind !== 'video' && layer.kind !== 'image') return null;
  const press = (cut: boolean) => () => {
    if (armed === (cut ? 'cut' : 'shot')) return store.set({ matchPick: null });
    store.set({ matchPick: { ids, cut } });
    toast(`Click the clip on the timeline to match to${cut ? ' (the one it touches)' : ''} · Esc cancels`);
  };
  const n = ids.length > 1 ? ` (${ids.length} clips)` : '';
  return (
    <div className="gradebox">
      <button className={armed === 'shot' ? 'on' : ''} onClick={press(false)} style={{ flex: 1 }}
        title="grade this clip to look like another: press, then click that clip on the timeline. Its Color correction is set from a few frames of each: balance and primary wheels (tones and log wheels stay as they are)">
        <L.Pipette /> {armed === 'shot' ? 'Click the clip…' : `Match shot${n}`}
      </button>
      <button className={armed === 'cut' ? 'on' : ''} onClick={press(true)} style={{ flex: 1 }}
        title="the same, judged only by the frames where this clip meets the one you click (the end of one, the start of the other), so the picture carries on across the cut. The clips must touch">
        <L.Pipette /> {armed === 'cut' ? 'Click the clip…' : `Match at cut${n}`}
      </button>
    </div>
  );
};

/** a correction worked out from areas says so, and goes back to them */
const AreasLine: React.FC<{ layer: Layer; fx: Effect }> = ({ layer, fx }) => {
  const n = readAreas(fx.params.areas)?.pairs.length;
  return n ? <div className="gradebox"><button style={{ flex: 1 }} onClick={() => openAreas(layer)} title="compare the two frames it was matched by, with the areas: move them, add more, or change the amount"><L.CircleDotDashed /> Matched by {n} area{n > 1 ? 's' : ''}</button></div> : null;
};

const LookPick: React.FC<{ layer: Layer; fxId: string }> = ({ layer, fxId }) => (
  <div className="gradebox" inert={useLocked('fx.')}>
    <select value="" onChange={(e) => applyLook([layer.id], e.target.value, fxId)} title="start from a look: sets everything here but the primary wheels">
      <option value="" disabled>Look…</option>
      {Object.keys(GRADE_PRESETS).map((k) => <option key={k} value={k}>{k}</option>)}
    </select>
  </div>
);

/** a shader's file (the library's or the project's), with its errors */
export const ShaderStatus: React.FC<{ id: string }> = ({ id }) => {
  const err = shaderError(id);
  return (
    <>
      <div className="shader-row">
        <span className="scene-file" title={`edit ${isLibFile(shaderFile(id)) ? 'the file in mvgen/shaders (every project uses it)' : 'the file in your code editor'} — it reloads on save`}>{shaderFile(id).replace(LIB, 'mvgen/shaders/')}</span>
        <button onClick={() => void loadShader(shaderFile(id), true)} title="read the file again"><L.RefreshCw /></button>
      </div>
      {err ? <pre className="scene-error">{err}</pre> : null}
    </>
  );
};

/** green screen: the screen colour, picked on the player, and a look at the matte */
const KeyControls: React.FC<{ layer: Layer; fx: Effect; rowId: string; set: (key: string) => (v: ParamValue | undefined, merge?: string) => void }> = ({ layer, fx, rowId, set }) => {
  const view = useStore((s) => (s.keyView?.id === layer.id && s.keyView.fx === fx.id ? s.keyView.view : null));
  const color = typeof fx.params.kColor === 'string' ? fx.params.kColor : String(KEY_PARAMS.find((d) => d.key === 'kColor')!.default);
  const look = (v: KeyView['view']) => store.set({ keyView: view === v ? null : { id: layer.id, fx: fx.id, view: v } });
  // leaving the clip puts the player back to normal
  useEffect(() => () => { if (store.state.keyView?.fx === fx.id) store.set({ keyView: null }); }, [layer.id, fx.id]);
  return (
    <PlainProp id={`${rowId}.kColor`} label="Screen" search="colour color green screen">
      <div className="keybox">
        <input type="color" value={color.slice(0, 7)} title="screen colour" onChange={(e) => set('kColor')(e.target.value, `${layer.id}.${fx.id}.kColor`)} />
        <button className={view === 'pick' ? 'on' : ''} onClick={() => look('pick')} title="click the screen on the player to take its colour (Esc cancels)"><L.Pipette /> Pick</button>
        <button className={view === 'matte' ? 'on' : ''} onClick={() => look('matte')} title="show the matte on the player: white = kept, black = keyed out"><L.Contrast /> Matte</button>
      </div>
    </PlainProp>
  );
};

/** replace colour: both colours, each picked on the player, and a look at what is selected */
const RecolorControls: React.FC<{ layer: Layer; fx: Effect; rowId: string; set: (key: string) => (v: ParamValue | undefined, merge?: string) => void }> = ({ layer, fx, rowId, set }) => {
  const view = useStore((s) => (s.keyView?.id === layer.id && s.keyView.fx === fx.id ? s.keyView : null));
  useEffect(() => () => { if (store.state.keyView?.fx === fx.id) store.set({ keyView: null }); }, [layer.id, fx.id]);
  const look = (v: KeyView['view'], param: string) => store.set({ keyView: view?.view === v && view.param === param ? null : { id: layer.id, fx: fx.id, view: v, param } });
  return (
    <>
      {RECOLOR_PARAMS.filter((d) => d.type === 'color').map((d) => (
        <PlainProp key={d.key} id={`${rowId}.${d.key}`} label={d.label!} search="colour color replace">
          <div className="keybox">
            <input type="color" value={String(fx.params[d.key] ?? d.default).slice(0, 7)} title={d.hint} onChange={(e) => set(d.key)(e.target.value, `${layer.id}.${fx.id}.${d.key}`)} />
            <button className={view?.view === 'pick' && view.param === d.key ? 'on' : ''} onClick={() => look('pick', d.key)} title="click a spot on the player to take its colour (Esc cancels)"><L.Pipette /> Pick</button>
            {d.key === 'from' ? <button className={view?.view === 'matte' ? 'on' : ''} onClick={() => look('matte', 'from')} title="show on the player what is replaced: white = all of it, black = left alone"><L.Contrast /> Selection</button> : null}
          </div>
        </PlainProp>
      ))}
    </>
  );
};
