// Inspector → Effects: the clip's effects in the order they apply, each with its settings (keyframeable like any param).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { GRADE_PRESETS } from '../comp/common';
import { KEY_PARAMS, type KeyView } from '../comp/chromaKey';
import { effectDef } from '../comp/effects';
import { effectRowIds, effectsOf } from '../core/effects';
import { containerOf } from '../core/timeline';
import type { Effect, Layer, ParamValue } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { isLibFile, isShaderId, LIB, loadShader, shaderError, shaderFile } from '../gen/userShaders';
import { applyLook, copyEffects, editEffect, moveEffect, removeEffect, worksOn } from './effectActions';
import { anchorOf } from './PickMenu';
import { insp, pickNext, useFiltering, useInsp } from './insp';
import { ParamField } from './ParamField';
import { PlainProp, Section } from './Props';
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
  const rowIds = effectRowIds(list);
  return (
    <Section id="Effects" title={list.length ? `Effects (${list.length})` : 'Effects'}
      right={<span className="addmask"><button ref={button} className={adding ? 'on' : ''} onClick={toggle} title="add an effect to the clip">+ effect <L.ChevronDown /></button></span>}>
      <MatchPick layer={layer} ids={clips.map((l) => l.id)} />
      {list.length ? null : <div className="hint">Colour, green screen, edge blur and shader effects. They apply to the clip's picture from the top down.</div>}
      {list.map((e, i) => <EffectCard key={e.id} layer={layer} fx={e} rowId={rowIds[i]} first={i === 0} last={i === list.length - 1} />)}
      {list.length && multi.length ? <div className="btns"><button onClick={() => copyEffects(layer, multi)} title="replace the effects of the other selected clips with these (settings and keyframes)">Copy effects to {multi.length} selected</button></div> : null}
    </Section>
  );
};

const EffectCard: React.FC<{ layer: Layer; fx: Effect; rowId: string; first: boolean; last: boolean }> = ({ layer, fx, rowId, first, last }) => {
  const def = effectDef(fx.type);
  const stored = useInsp((s) => s.open[`fx:${fx.id}`] ?? true);
  const open = useFiltering() || stored;
  const set = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editEffect(layer.id, fx.id, (e) => { if (v === undefined) delete e.params[key]; else e.params[key] = v as any; }, merge);
  const defs = def?.params.filter((d) => !d.hidden && !(def.kind === 'key' && d.key === 'kColor')) ?? [];
  const grouped = new Set(defs.map((d) => d.group)).size > 1;
  const picked = useInsp((s) => s.pick?.kind === 'fx' && s.pick.layer === layer.id && s.pick.ids.includes(fx.id));
  const press = (ev: React.MouseEvent<HTMLElement>) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, input, .mtwist')) return;
    ev.preventDefault(); // no text selection
    window.getSelection()?.removeAllRanges();
    (document.activeElement as HTMLElement | null)?.blur();
    const list = effectsOf(layer).map((e) => e.id);
    insp.set({ armed: true, current: null, pick: pickNext(insp.state.pick, layer.id, 'fx', fx.id, list, { toggle: ev.metaKey || ev.ctrlKey, range: ev.shiftKey }) });
  };
  return (
    <div className={`mask fx ${open ? 'open' : ''} ${fx.enabled ? '' : 'off'} ${picked ? 'sel' : ''}`}>
      <div className="mask-h" onMouseDown={press} onContextMenu={(ev) => { if (ev.ctrlKey) ev.preventDefault(); }}
        title="click: select (⌘ / Ctrl: more, Shift: a range) · ⌘C copies, ⌘V pastes onto the selected clips">
        <input type="checkbox" checked={fx.enabled} onChange={(ev) => editEffect(layer.id, fx.id, (e) => { e.enabled = ev.target.checked; })} title="on / off" />
        <span className="mname" onDoubleClick={() => insp.setOpen(`fx:${fx.id}`, !stored)}>
          <span className="mtwist" onClick={() => insp.setOpen(`fx:${fx.id}`, !stored)} onDoubleClick={(ev) => ev.stopPropagation()} title={open ? 'fold' : 'unfold'}>{open ? <L.ChevronDown /> : <L.ChevronRight />}</span> {def?.name ?? fx.type}
        </span>
        <button title="apply earlier (move up)" disabled={first} onClick={() => moveEffect(layer.id, fx.id, -1)}><L.ArrowUp /></button>
        <button title="apply later (move down)" disabled={last} onClick={() => moveEffect(layer.id, fx.id, 1)}><L.ArrowDown /></button>
        <button title="reset to the defaults (removes its keyframes)" onClick={() => editEffect(layer.id, fx.id, (e) => { e.params = {}; })}><L.RotateCcw /></button>
        <button title="remove" onClick={() => removeEffect(layer.id, fx.id)}><L.X /></button>
      </div>
      {open ? (
        <div className="mask-b">
          {!def ? <div className="hint">Unknown effect “{fx.type}” — it does nothing here.</div> : null}
          {def && !worksOn(layer, def) ? <div className="hint err">{def.kind === 'cadence' ? 'Choose video footage or enable Precompose on a composition clip.' : "Enable Precompose on the composition clip to use its pixels."}</div> : null}
          {isShaderId(fx.type) ? <ShaderStatus id={fx.type} /> : null}
          {def?.kind === 'key' ? <KeyControls layer={layer} fx={fx} rowId={rowId} set={set} /> : null}
          {def?.kind === 'track' ? <TrackControls layer={layer} fx={fx} /> : null}
          {def?.kind === 'screen' ? <ScreenControls layer={layer} fx={fx} /> : null}
          {def?.kind === 'motion' && worksOn(layer, def) ? <div className="hint">Blurs the clip's movement — keyframes, its track and the project camera. A clip that holds still shows no blur.</div> : null}
          {def?.kind === 'cadence' && worksOn(layer, def) ? <div className="hint">Samples the source pictures before the other effects. Use a shorter shutter if moving edges show double images.</div> : null}
          {def?.kind === 'sharpen' ? <div className="hint">Enlarges the clip to the size it is shown at and sharpens it there, at its place in the stack: effects above it work on the footage's own pixels, effects below it (film grain, glow) on the sharpened frame-size picture. Raise Radius for footage that is enlarged a lot.</div> : null}
          {fx.type === 'color' || fx.type === 'tones' ? <LookPick layer={layer} /> : null}
          {defs.map((d, i) => (
            <React.Fragment key={d.key}>
              {grouped && d.group !== defs[i - 1]?.group ? <div className="fxgroup">{d.group}</div> : null}
              <ParamField id={`${rowId}.${d.key}`} def={d} raw={fx.params[d.key]} onChange={set(d.key)} mergeKey={`${layer.id}.${fx.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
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
        title="grade this clip to look like another: press, then click that clip on the timeline. Its Channels and Color effects are set from a few frames of each (a Tones effect stays as it is)">
        <L.Pipette /> {armed === 'shot' ? 'Click the clip…' : `Match shot${n}`}
      </button>
      <button className={armed === 'cut' ? 'on' : ''} onClick={press(true)} style={{ flex: 1 }}
        title="the same, judged only by the frames where this clip meets the one you click (the end of one, the start of the other), so the picture carries on across the cut. The clips must touch">
        <L.Pipette /> {armed === 'cut' ? 'Click the clip…' : `Match at cut${n}`}
      </button>
    </div>
  );
};

const LookPick: React.FC<{ layer: Layer }> = ({ layer }) => (
  <div className="gradebox">
    <select value="" onChange={(e) => applyLook([layer.id], e.target.value)} title="start from a look: sets this clip's Color and Tones effects">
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

