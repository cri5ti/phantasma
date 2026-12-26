import * as L from 'lucide-react';
import React, { useMemo, useState, useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import { CAMERA_PARAMS, COMMON_PARAMS, COMP_PARAMS, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS } from '../comp/common';
import { auditionOf, compUses, containerOf, FLOW_HANDLE, flowCovers, flowRange, flowWindow, nestRate, trimLimits, type Container } from '../core/timeline';
import { isRemapped, remapSlowest, setRemap, timeDef } from '../core/remap';
import { defaults, type ParamDef } from '../core/params';
import { isPathMask, newMask, newPathMask } from '../core/project';
import { addTag, removeTag, setTag, TAG_MAX, taggable, tagsOf } from '../core/tags';
import { BLEND_MODES, RESAMPLE_HINT, RESAMPLE_MODES, type Comp, type Easing, type Layer, type Mask, type MaskShape, type ParamValue, type Project, type Resample } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { allGenerators, getGen } from '../gen/registry';
import { isShaderId } from '../gen/userShaders';
import { EffectsPanel, ShaderStatus } from './EffectsPanel';
import { isRigId, loadRig, rigError, rigFile, rigInfo } from '../gen/rig';
import { htmlError, htmlFileOf, htmlInfo, HTML_LIB, isHtmlId, loadHtml } from '../gen/htmlGen';
import { isScriptId, loadScript, scriptDataError, scriptError, scriptFile, scriptInfo, SCRIPT_LIB } from '../gen/scriptGen';
import { isLayerSrc, LAYER_SRC } from '../gen/mesh';
import { addRect, addShape, editMask, editShape, removeShape, setMaskEdit, setMaskSpace, setPathEase, togglePathKey } from './maskEdit';
import { autoMesh, clearMesh, keyRest, meshCtx, precompose } from './meshEdit';
import { openRender, usePrerender } from './RenderScreen';
import { isAnimated, keyAt, sortedKeys } from '../core/params';
import { pathKey } from '../core/maskPath';
import { easeLabel, EasePicker } from './Easing';
import { useTempo } from './store';
import { ParamField } from './ParamField';
import { insp, useFiltering, useInsp } from './insp';
import { BoolProp, EditName, InspShell, NumProp, PickScope, PlainProp, Prop, Section, SelectProp, keyBeside, neighbour } from './Props';
import { fmtTime, store, useStore, useTime } from './store';
import { TempoPanel } from './TempoPanel';
import { cancelJob } from './jobs';
import { computeFlow, FLOW_DEFAULTS, flowFactor, type FlowOpts } from './flowActions';
import { editGroup, groupSpan, setMembersEnabled, ungroup } from './groups';
import { MediaPick, footageOpts } from './MediaPick';
import { TransitionPanel, TransSummary } from './TransitionPanel';
import { mergeAudio, setSound, setSoundGain, splitAudio, splitOf } from './clipSoundActions';
import { AudioClipInspector, AudioTrackInspector, LevelAuto } from './AudioInspector';
import { openClip } from './wave/state';
import { canPlace, cur, editComp, exitComp, openComp, renameComp, replaceSource, showComp, srcKey, type Src } from './tracks';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

function groupBy(defs: ParamDef[]) {
  const g = new Map<string, ParamDef[]>();
  for (const d of defs) {
    const k = d.group ?? 'Params';
    if (!g.has(k)) g.set(k, []);
    g.get(k)!.push(d);
  }
  return [...g.entries()];
}

export const Inspector: React.FC = () => {
  const sel = useStore((s) => s.sel);
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId));
  const comp = useStore((s) => s.comp);
  // an audio track targeted on its head (no clip selected): its mixer strip
  const audioTrack = useStore((s) => (s.trackSel && containerOf(s.project, s.comp).tracks.find((t) => t.id === s.trackSel)?.kind === 'audio' ? s.trackSel : null));
  const [kind, id, panel]: [string, string, React.ReactNode] =
    sel.section !== undefined && !comp ? ['tempo', String(sel.section), <TempoPanel index={sel.section} />]
      : sel.groupId ? ['group', sel.groupId, <GroupPanel id={sel.groupId} />]
        : sel.trans ? ['trans', sel.trans, <TransitionPanel id={sel.trans} />]
          : layer?.kind === 'audio' ? ['audio', layer.id, <AudioClipInspector layer={layer} />]
          : layer ? ['layer', layer.id, <PickScope.Provider value={layer.id}><LayerInspector layer={layer} /></PickScope.Provider>]
            : audioTrack ? ['track', audioTrack, <AudioTrackInspector id={audioTrack} />]
            : comp ? ['comp', comp, <CompPanel id={comp} />]
              : ['project', '', <ProjectPanel />];
  return <InspShell kind={kind} sig={`${kind}:${id}`}>{panel}</InspShell>;
};

export function editLayer(id: string, fn: (l: Draft<Layer>) => void, merge?: string) {
  store.edit((p) => {
    const l = (containerOf(p, store.state.comp) as Draft<Container>).layers.find((x) => x.id === id);
    if (l) fn(l);
  }, merge);
}

const LayerInspector: React.FC<{ layer: Layer }> = ({ layer }) => {
  const media = useStore((s) => s.media);
  // shaders load / hot-reload asynchronously and can change their params
  const assetVer = useSyncExternalStore(onAssets, assetsVersion);
  const gen = getGen(layer.gen);
  const ownDefs: ParamDef[] = layer.kind === 'gen' ? [...(gen?.params ?? []), ...TRAIL_PARAMS] : layer.kind === 'video' ? VIDEO_PARAMS : layer.kind === 'comp' ? COMP_PARAMS : MEDIA_PARAMS;
  // length of what the clip plays (footage / composition), for time remap
  const srcLen = useStore((s) => (layer.kind === 'video' ? s.media.find((m) => m.id === layer.media)?.duration : layer.kind === 'comp' ? s.project.comps?.find((c) => c.id === layer.comp)?.duration : 0) || null);
  const remapped = isRemapped(layer);
  // time remap on: the Time curve under its tickbox takes the place of in-point + speed
  // Hold last frame only means something with Loop off (a time remap's keys say what shows)
  const holdable = layer.kind === 'video' && layer.params.loop === false && !remapped;
  const shownDefs = holdable ? ownDefs : ownDefs.filter((d) => !(layer.kind === 'video' && d.key === 'hold'));
  const typeDefs = remapped ? shownDefs.flatMap((d) => (d.key === 'remap' ? [d, timeDef(layer, srcLen)] : d.key === 'offset' || d.key === 'speed' ? [] : [d])) : shownDefs;
  // skeleton bone groups go last (there can be many)
  const groups = useMemo(() => {
    const g = groupBy([...typeDefs, ...COMMON_PARAMS].filter((d) => !d.hidden));
    return [...g.filter(([k]) => !k.startsWith('Bone')), ...g.filter(([k]) => k.startsWith('Bone'))];
  }, [layer.kind, layer.gen, gen, remapped, holdable, srcLen, remapped ? layer.params.time : null]);
  // a generator may name a param like a layer one (both edit the same value): its second row gets its own id
  const rowIds = new Map<ParamDef, string>();
  const used = new Map<string, number>();
  for (const d of groups.flatMap(([, defs]) => defs)) {
    const n = (used.get(d.key) ?? 0) + 1;
    used.set(d.key, n);
    rowIds.set(d, n > 1 ? `p.${d.key}#${n}` : `p.${d.key}`);
  }
  const rigErr = isRigId(layer.gen) ? rigError(layer.gen) : undefined;
  const rig = isRigId(layer.gen) ? rigInfo(layer.gen) : undefined;
  const setParam = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editLayer(layer.id, (l) => {
      if (key === 'remap' && (layer.kind === 'video' || layer.kind === 'comp')) { if ((v === true) !== isRemapped(l)) setRemap(l, v === true, srcLen); }
      else if (v === undefined) delete l.params[key];
      else l.params[key] = v as any;
    }, merge);

  const num = (key: 'start' | 'end' | 'fadeIn' | 'fadeOut', label: string) => {
    // a clip keeps at least a frame; values step (and land) on frames
    const frame = 1 / store.state.project.fps;
    const { minStart, maxEnd } = trimLimits(layer, store.state.project, store.state.media);
    const lo = key === 'end' ? layer.start + frame : key === 'start' ? Math.max(0, minStart) : 0;
    const hi = key === 'start' ? layer.end - frame : key === 'end' && maxEnd < Infinity ? maxEnd : undefined;
    return <NumProp id={`l.${key}`} label={label} value={layer[key]} step={frame} min={lo} max={hi}
      onChange={(v) => editLayer(layer.id, (l) => { l[key] = Math.max(0, key === 'start' || key === 'end' ? Math.min(hi ?? Infinity, Math.max(lo, v)) : v); }, `${layer.id}.${key}`)} />;
  };
  const row = (d: ParamDef) => (
    <React.Fragment key={rowIds.get(d)}>
      <ParamField id={rowIds.get(d)!} def={d} raw={layer.params[d.key]} onChange={setParam(d.key)} mergeKey={`${layer.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />
      {d.key === 'flow' && layer.kind === 'video' && layer.params.flow === true ? <FlowBox layer={layer} /> : null}
      {d.key === 'prerender' && layer.kind === 'comp' && layer.comp ? <PrerenderRow compId={layer.comp} on={layer.params.prerender === true} /> : null}
    </React.Fragment>
  );
  const rename = (v: string) => editLayer(layer.id, (l) => { l.name = v; }, `${layer.id}.name`);

  return (
    <div className="inspector">
      {layer.kind !== 'gen' ? <SourcePanel layer={layer} name={<EditName key={layer.id} value={layer.name} onChange={rename} />} /> : (
        <div className="ititle">
          <EditName key={layer.id} value={layer.name} onChange={rename} />
          <span className="tag">{gen?.name}</span>
        </div>
      )}
      {isShaderId(layer.gen) ? (
        <Section title="Shader" key={assetVer}>
          <ShaderStatus id={layer.gen} />
          <div className="hint">Edit the .frag file, save, and the clip recompiles. Header lines <code>// @param</code> and <code>// @tex</code> define the controls below.</div>
        </Section>
      ) : null}
      {isScriptId(layer.gen) ? (
        <Section title="Script" key={`js${assetVer}`}>
          <div className="shader-row">
            <span className="scene-file" title={`edit ${scriptFile(layer.gen).startsWith(SCRIPT_LIB) ? 'the file in mvgen/generators (every project uses it)' : 'the file in your code editor'} — it reloads on save`}>{scriptFile(layer.gen).replace(SCRIPT_LIB, 'mvgen/generators/')}</span>
            <button onClick={() => void loadScript(scriptFile(layer.gen!), true)} title="read the file again"><L.RefreshCw /></button>
          </div>
          {scriptError(layer.gen) ?? scriptDataError(layer.gen, layer.params) ? <pre className="scene-error">{scriptError(layer.gen) ?? scriptDataError(layer.gen, layer.params)}</pre> : null}
          <div className="hint">Edit the .js file, save, and the clip redraws. Header lines <code>// @param</code>, <code>// @data</code> and <code>// @image</code> define the controls below; the file's <code>draw(g)</code> draws each frame.{scriptInfo(layer.gen)?.desc ? ` ${scriptInfo(layer.gen)!.desc}` : ''}</div>
        </Section>
      ) : null}
      {isHtmlId(layer.gen) ? (
        <Section title="HTML animation" key={`html${assetVer}`}>
          <div className="shader-row">
            <span className="scene-file" title={`edit ${htmlFileOf(layer.gen).startsWith(HTML_LIB) ? 'the file in mvgen/html (every project uses it)' : 'the file in your code editor'} — the clip redraws on save`}>{htmlFileOf(layer.gen).replace(HTML_LIB, 'mvgen/html/')}</span>
            <a className="button" href={`api/html/site/${htmlFileOf(layer.gen).startsWith(HTML_LIB) ? `lib/${htmlFileOf(layer.gen).slice(HTML_LIB.length)}` : `p/${htmlFileOf(layer.gen)}`}`} target="_blank" rel="noreferrer" title="open the animation in its own player: timeline, frame step, and a frame tool that reads the rectangle to crop"><L.ExternalLink /></a>
            <button onClick={() => void loadHtml(htmlFileOf(layer.gen!), true)} title="read the page again"><L.RefreshCw /></button>
          </div>
          {htmlError(layer.gen) ? <pre className="scene-error">{htmlError(layer.gen)}</pre> : htmlInfo(layer.gen)?.errors.length ? <pre className="scene-error">{htmlInfo(layer.gen)!.errors.join('\n')}</pre> : null}
          {htmlInfo(layer.gen) ? <div className="hint">The page is {htmlInfo(layer.gen)!.width}×{htmlInfo(layer.gen)!.height} px, {htmlInfo(layer.gen)!.duration.toFixed(2)} s{htmlInfo(layer.gen)!.inferred ? ' (the longest animation in it)' : ''}. Framing is in its pixels: x y w h pick the rectangle, a smaller one is a close-up drawn at a higher density.</div> : null}
        </Section>
      ) : null}
      {isRigId(layer.gen) ? (
        <Section title="Skeleton" key={`rig${assetVer}`}>
          <div className="grid2">
            <label>File</label>
            <span className="scene-file" title="edit the rig JSON in your editor — it reloads on save">{rigFile(layer.gen)}</span>
            <label />
            <button onClick={() => loadRig(rigFile(layer.gen!), true)}><L.RefreshCw /> Reload</button>
            {rig ? (<><label>Rig</label><span className="dim">{rig.order.length} bones · {rig.data.parts.length} parts</span></>) : null}
          </div>
          {rigErr ? <pre className="scene-error">{rigErr}</pre> : (
            <div className="hint">
              Pose with the <b>Bone</b> groups below (rotation is around the joint; children follow). Turn on <i>Show bones</i> to see the joints.
              Keyframe <i>Assemble</i> 0 → 1 to build the character from its parts. Joints, parts and draw order live in the rig file.
            </div>
          )}
        </Section>
      ) : null}
      {layer.gen === 'mesh' ? <MeshPanel layer={layer} key={`mesh${assetVer}`} /> : null}
      {gen?.presets ? (
        <Section title="Preset">
          <div className="grid2">
            <label>Load preset</label>
            <select value="" onChange={(e) => {
              const pr = gen.presets![e.target.value];
              if (!pr) return;
              // generator params back to defaults + the preset; transform/look params are kept
              editLayer(layer.id, (l) => {
                for (const d of gen.params) delete l.params[d.key];
                Object.assign(l.params, defaults(gen.params), pr);
              });
            }}>
              <option value="">choose…</option>
              {Object.keys(gen.presets).map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
        </Section>
      ) : null}
      <Section title="Timing">
        <BoolProp id="l.enabled" label="Enabled" hint="clip on / off (the track's eye hides the whole track)" value={layer.enabled}
          onChange={(v) => editLayer(layer.id, (l) => { l.enabled = v; })} />
        {num('start', 'Start')}
        {num('end', 'End')}
        {num('fadeIn', 'Fade in')}
        {num('fadeOut', 'Fade out')}
        {groups.filter(([g]) => g === TIME_GROUP).flatMap(([, defs]) => defs).map(row)}
        {groups.flatMap(([, defs]) => defs).filter((d) => d.key === 'flow').map(row)}
        <TransSummary layer={layer} />
      </Section>
      {layer.kind === 'video' ? <SoundPanel layer={layer} /> : null}
      <EffectsPanel layer={layer} />
      {groups.filter(([g]) => g !== TIME_GROUP).map(([g, defs]) => (
        <Section key={g} title={g} defaultOpen={g !== 'Look' && g !== 'Tint' && g !== '3D' && !g.startsWith('Bone')}>
          {defs.filter((d) => d.key !== 'flow').map(row)}
          {g === 'Layer' ? (
            <SelectProp id="l.blend" label="Blend" value={layer.blend} options={BLEND_MODES.map((b) => [b, b])}
              onChange={(v) => editLayer(layer.id, (l) => { l.blend = v as any; })} />
          ) : null}
        </Section>
      ))}
      <MasksPanel layer={layer} />
    </div>
  );
};

/** A video clip's own sound: on / off (extracted from the video the first time), level, the Wave editor. */
const SoundPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const [busy, setBusy] = useState(false);
  const s = layer.sound;
  const on = !!s?.on;
  const remapped = isRemapped(layer);
  const speed = typeof layer.params.speed === 'number' ? layer.params.speed : 1;
  const edited = !!s?.src?.startsWith('wave:');
  const ids = () => { const sel = store.state.sel; return sel.layerIds?.includes(layer.id) ? sel.layerIds : [layer.id]; };
  const split = useStore((st) => splitOf(layer, st.project));
  if (split) {
    // its sound lives on an audio track now: that clip is where it is edited
    return (
      <Section title="Sound">
        <div className="dim">The sound is on its own track, as the audio clip “{split.name}”. This clip stays silent.</div>
        <div className="row">
          <button onClick={() => store.set({ sel: { layerId: split.id } })}><L.Volume2 /> Select its audio clip</button>
          <button onClick={() => mergeAudio(ids())} title="delete the audio clip and let the video play its sound again"><L.Undo2 /> Put it back</button>
        </div>
      </Section>
    );
  }
  return (
    <Section title="Sound" defaultOpen={on}>
      <BoolProp id="l.sound" label="Play its sound" hint="the video's own audio, mixed with the song (the preview and the render); extracted to a WAV the first time"
        value={on} onChange={(v) => { setBusy(true); void setSound(ids(), v).finally(() => setBusy(false)); }} />
      {busy ? <div className="dim">extracting the sound…</div> : null}
      {layer.media ? (
        <div className="row">
          <button disabled={busy || remapped} onClick={() => { setBusy(true); void splitAudio(ids()).finally(() => setBusy(false)); }}
            title="the sound becomes an audio clip on its own track (same place, speed and fades) and this clip goes silent: trim, move, level, pan, effects and the Wave editor, like any audio"><L.Split /> Split audio to its own track</button>
        </div>
      ) : null}
      {s ? (
        <>
          <NumProp id="l.soundGain" label="Level (dB)" hint="on top of the clip's fades" value={s.gain ?? 0} step={0.1} min={-36} max={12} slider
            onChange={(v) => setSoundGain(layer.id, v)} />
          <LevelAuto layer={layer} />
          <div className="row">
            <button onClick={() => void openClip(layer.id)} title="cuts, copy / paste, levels on a curve, down to the sample — the clip plays the edit until you bake it"><L.AudioLines /> Edit in Wave{edited ? ' (edited)' : ''}</button>
          </div>
          {on && remapped ? <div className="dim">Silent while its time is remapped.</div> : on && speed !== 1 ? <div className="dim">Plays at {speed}× (the pitch follows).</div> : null}
          <div className="dim mono">{s.src.startsWith('wave:') ? 'a Wave edit (not baked)' : s.src}</div>
        </>
      ) : null}
    </Section>
  );
};

/** Mesh deform layer: source, overlay modes, mesh tools, precompose. */
const MeshPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const media = useStore((s) => s.media);
  const layers = useStore((s) => containerOf(s.project, s.comp).layers);
  const mode = useStore((s) => s.meshEdit);
  const radius = useStore((s) => s.meshRadius);
  const t = useTime();
  const tempo = useTempo();
  const [cols, setCols] = useState(14);
  const ctx = meshCtx(layer, t, tempo, false);
  const src = String(layer.params.src ?? '');
  const raw = layer.params.deform;
  const keys = isAnimated(raw) ? raw.$k?.length ?? 0 : 0;
  const ok = typeof ctx !== 'string';
  const images = media.filter((m) => m.kind === 'image');
  const feeds = layers.filter((l) => l.id !== layer.id && l.kind === 'gen');
  const setSrc = (v: string) => editLayer(layer.id, (l) => { l.params.src = v; });
  return (
    <Section title="Mesh deform">
      <Prop id="mesh.src" label="Source" wide nudge={(dir) => { const v = neighbour(['', ...images.map((m) => m.id), ...feeds.map((l) => LAYER_SRC + l.id)], src, dir); if (v !== undefined) setSrc(v); }}>
        <select value={src} onChange={(e) => { e.target.blur(); setSrc(e.target.value); }}>
          <option value="">choose…</option>
          <optgroup label="Images">
            {images.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
          </optgroup>
          <optgroup label="Layer (precompose)">
            {feeds.map((l) => <option key={l.id} value={LAYER_SRC + l.id}>{l.name}</option>)}
          </optgroup>
        </select>
      </Prop>
      {ok ? <PlainProp id="mesh.info" label="Mesh"><span className="dim">{ctx.mesh.pts.length} points · {ctx.mesh.tris.length} triangles · {keys} deform keys</span></PlainProp> : null}
      <div className="mesh-modes">
        <button className={mode === 'off' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'off' })}>Off</button>
        <button className={mode === 'mesh' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'mesh' })} title="edit the rest mesh on the player"><L.Pencil /> Mesh</button>
        <button className={mode === 'animate' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'animate' })} title="drag points on the player to key the deform at the playhead"><L.Play /> Animate</button>
      </div>
      {mode === 'mesh' ? <div className="hint">On the player: click to add a point · drag to move · Alt+click / right-click to delete. Put points along what should bend (e.g. a cape) and pin the parts that must stay (a row of points along the body edge). Triangles rebuild automatically; existing deform keys are carried over.</div> : null}
      {mode === 'animate' ? (
        <>
          <NumProp id="mesh.radius" label="Radius" hint="drag falloff: points within this distance (source px) follow, softly" slider min={0} max={800} step={5} value={radius}
            onChange={(v) => store.set({ meshRadius: Math.max(0, v) })} />
          <div className="hint">Drag on the player to key the deform at the playhead (red = moved). Radius 0 moves single points. Keys are in the dopesheet as “Mesh deform” — move them, change easing, delete.</div>
        </>
      ) : null}
      {ok ? (
        <div className="btns" style={{ marginTop: 6 }}>
          <input type="number" min={2} max={60} value={cols} style={{ width: 48 }} title="grid columns" onChange={(e) => setCols(Math.max(2, Math.min(60, Number(e.target.value))))} />
          <button onClick={() => autoMesh(layer, ctx, cols)} title="grid of points over the opaque part of the source (keeps the animation, remapped)"><L.Grid3x3 /> Auto mesh</button>
          <button onClick={() => keyRest(layer, ctx, t)} title="key all points at rest at the playhead"><L.Diamond /> Rest key</button>
          <button onClick={() => clearMesh(layer, ctx)} title="back to a plain rectangle, deform cleared"><L.X /> Clear</button>
        </div>
      ) : <div className="hint">{ctx}</div>}
      <div className="btns" style={{ marginTop: 6 }}>
        <button onClick={() => precompose(layer)} title="new mesh deform layer on top, fed by this one — a second deform over the first. This layer is switched off (it still feeds the precomp) and hands over its opacity / look / 3D / tint / parallax and fades."><L.Layers /> Precompose → deform on top</button>
      </div>
      {isLayerSrc(src) ? <div className="hint">Deforming the output of another layer (stage space). Keep the source layer switched off — it still renders into this one.</div> : null}
    </Section>
  );
};

const maskGens = () => allGenerators().filter((g) => g.id !== 'solid');

const OP_NAMES: [Mask['op'], string][] = [['add', 'include'], ['subtract', 'exclude'], ['intersect', 'intersect']];
const opOptions = () => OP_NAMES.map(([v, t]) => [v, t] as [string, string]);

const MasksPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const [adding, setAdding] = useState(false);
  const pick = (m: Mask) => store.set({ sel: { layerId: layer.id, maskId: m.id } });
  return (
    <Section
      id="Masks"
      title={`Masks (${layer.masks.length})`}
      right={
        <span className="addmask">
          <button onClick={() => { const m = newPathMask(); editLayer(layer.id, (l) => { l.masks.push(m); }); pick(m); setMaskEdit(true); }} title="a mask drawn by hand on the player: shapes of corner and curve points"><L.PenTool /> path</button>
          {adding ? (
            <select autoFocus onBlur={() => setAdding(false)} defaultValue="" onChange={(e) => {
              const m = newMask(e.target.value);
              editLayer(layer.id, (l) => { l.masks.push(m); });
              pick(m);
              setAdding(false);
            }}>
              <option value="" disabled>mask from…</option>
              {maskGens().map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          ) : <button onClick={() => setAdding(true)} title="a mask made by a generator (shape, text, gradient, a visualizer…), as alpha or luminance">+ layer mask</button>}
        </span>
      }
    >
      <BoolProp id="l.clipBelow" label="Clip to below" hint="only show where the layer directly below has pixels (Photoshop clipping mask)" value={!!layer.clipBelow}
        onChange={(v) => editLayer(layer.id, (l) => { l.clipBelow = v; })} />
      {layer.masks.length === 0 ? <div className="hint">A <b>path</b> mask is shapes you draw on the player; a <b>layer</b> mask uses any generator (shape, text, gradient, even a visualizer) as alpha or luminance. Masks combine top to bottom: include / exclude / intersect.</div> : null}
      {layer.masks.map((m, i) => (isPathMask(m) ? <PathMaskEditor key={m.id} layer={layer} mask={m} index={i} /> : <MaskEditor key={m.id} layer={layer} mask={m} index={i} />))}
    </Section>
  );
};

/** the bar of a mask: on / off, name, how it combines with the masks above, move, delete */
const MaskHead: React.FC<{ layer: Layer; mask: Mask; index: number; open: boolean; picked: boolean; name: string; extra?: React.ReactNode }> = ({ layer, mask, index, open, picked, name, extra }) => {
  const em = (fn: (m: Draft<Mask>) => void) => editLayer(layer.id, (l) => { const m = l.masks.find((x) => x.id === mask.id); if (m) fn(m); });
  return (
    <div className="mask-h">
      <input type="checkbox" checked={mask.enabled} onChange={(e) => em((m) => { m.enabled = e.target.checked; })} title="enabled" />
      <span className="mname" onClick={() => store.set({ sel: { layerId: layer.id, maskId: picked ? undefined : mask.id } })}>
        {open ? <L.ChevronDown /> : <L.ChevronRight />} {index + 1}. {name}
      </span>
      {extra}
      <select value={mask.op} onChange={(e) => em((m) => { m.op = e.target.value as Mask['op']; })} title="how this mask combines with the masks above it">
        {OP_NAMES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <button title="move up" disabled={index === 0} onClick={() => editLayer(layer.id, (l) => { const [x] = l.masks.splice(index, 1); l.masks.splice(index - 1, 0, x); })}><L.ArrowUp /></button>
      <button title="delete" onClick={() => { editLayer(layer.id, (l) => { l.masks.splice(index, 1); }); if (picked) store.set({ sel: { layerId: layer.id }, maskDraw: null }); }}><L.X /></button>
    </div>
  );
};

const MaskEditor: React.FC<{ layer: Layer; mask: Mask; index: number }> = ({ layer, mask, index }) => {
  const gen = getGen(mask.gen);
  const picked = useStore((s) => s.sel.maskId === mask.id);
  const filtering = useFiltering();
  const open = picked || filtering;
  const em = (fn: (m: Draft<Mask>) => void, merge?: string) =>
    editLayer(layer.id, (l) => { const m = l.masks.find((x) => x.id === mask.id); if (m) fn(m); }, merge);
  return (
    <div className={`mask ${open ? 'open' : ''}`}>
      <MaskHead layer={layer} mask={mask} index={index} open={open} picked={picked} name={gen?.name ?? mask.gen} />
      {open ? (
        <div className="mask-b">
          <SelectProp id={`m${index}.$mode`} label="Mode" value={mask.mode} options={[['alpha', 'alpha'], ['luminance', 'luminance']]} onChange={(v) => em((m) => { m.mode = v as any; })} />
          <BoolProp id={`m${index}.$invert`} label="Invert" value={mask.invert} onChange={(v) => em((m) => { m.invert = v; })} />
          <NumProp id={`m${index}.$feather`} label="Feather" value={mask.feather} step={1} min={0} max={300} slider onChange={(v) => em((m) => { m.feather = Math.max(0, v); }, `${mask.id}.feather`)} />
          <NumProp id={`m${index}.$opacity`} label="Opacity" value={mask.opacity ?? 1} step={0.05} min={0} max={1} slider onChange={(v) => em((m) => { m.opacity = Math.max(0, Math.min(1, v)); }, `${mask.id}.opacity`)} />
          <SelectProp id={`m${index}.$gen`} label="Source" value={mask.gen} options={maskGens().map((g) => [g.id, g.name])} onChange={(v) => em((m) => { m.gen = v; m.params = defaults(getGen(v)!.params); })} />
          {gen?.params.map((d) => (
            <ParamField
              key={d.key}
              id={`m${index}.${d.key}`}
              def={d}
              raw={mask.params[d.key]}
              mergeKey={`${mask.id}.${d.key}`}
              layerStart={layer.start}
              layerEnd={layer.end}
              onChange={(v, merge) => em((m) => { if (v === undefined) delete m.params[d.key]; else m.params[d.key] = v as any; }, merge)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};

const pathKeyed = (mask: Mask, shapeId: string) => { const raw = mask.params?.[pathKey(shapeId)]; return isAnimated(raw) && !!raw.$k?.length; };

/** the row of a shape's path: keyframes at the playhead (the points edited on the player then set a key there) */
const PathKeys: React.FC<{ id: string; layer: Layer; mask: Mask; shape: MaskShape }> = ({ id, layer, mask, shape }) => {
  const t = useTime();
  const raw = mask.params?.[pathKey(shape.id)];
  const animated = isAnimated(raw) && !!raw.$k?.length;
  const keys = isAnimated(raw) ? sortedKeys(raw).map((x) => x.t) : [];
  const k = keyAt(raw, t);
  const prevKey = keyBeside(keys, t, -1), nextKey = keyBeside(keys, t, 1);
  return (
    <Prop id={id} label="Path" hint="keyframe the shape's points: with keys, moving points on the player sets a key at the playhead, and the shape morphs between keys" keys={keys} className={animated ? 'animated' : ''}
      side={(
        <>
          <button className="nav" disabled={prevKey === undefined} onClick={() => prevKey !== undefined && store.seek(prevKey)} title="previous key (⌘ ←)"><L.ChevronLeft /></button>
          <button className={`diamond ${k ? 'on' : animated ? 'anim' : ''}`} title={k ? 'remove keyframe (the last one leaves the shape as it is)' : 'add a keyframe of the shape at the playhead'}
            onClick={() => togglePathKey(layer.id, mask.id, shape.id)}><L.Diamond /></button>
          <button className="nav" disabled={nextKey === undefined} onClick={() => nextKey !== undefined && store.seek(nextKey)} title="next key (⌘ →)"><L.ChevronRight /></button>
          <span className="mod-spacer" />
          {k ? <EasePicker iconOnly className="ease-btn" value={k.e ?? 'easeInOut'} title={`Ease to next key: ${easeLabel(k.e ?? 'easeInOut')}`} onChange={(v) => setPathEase(layer.id, mask.id, shape.id, v as Easing)} /> : <span className="ease-spacer" />}
        </>
      )}>
      <span className="dim">{animated ? `${keys.length} key${keys.length === 1 ? '' : 's'} · ` : 'still · '}{shape.pts.length} points</span>
    </Prop>
  );
};

/** a hand-drawn mask: its shapes (edited on the player), each included / excluded / intersected, with its own edge */
const PathMaskEditor: React.FC<{ layer: Layer; mask: Mask; index: number }> = ({ layer, mask, index }) => {
  const picked = useStore((s) => s.sel.maskId === mask.id);
  const shapeId = useStore((s) => (s.sel.maskId === mask.id ? s.sel.shapeId : undefined));
  const editing = useStore((s) => s.maskEdit);
  const drawing = useStore((s) => s.maskDraw);
  const filtering = useFiltering();
  const open = picked || filtering;
  const shapes = Array.isArray(mask.shapes) ? mask.shapes : [];
  const em = (fn: (m: Draft<Mask>) => void, merge?: string) => editMask(layer.id, mask.id, fn as (m: Mask) => void, merge);
  const pen = (
    <button className={editing && picked ? 'on' : ''} title="show / hide the mask controls on the player" onClick={(e) => {
      e.stopPropagation();
      if (!picked) store.set({ sel: { layerId: layer.id, maskId: mask.id } });
      setMaskEdit(!(editing && picked));
    }}><L.PenTool /></button>
  );
  return (
    <div className={`mask path ${open ? 'open' : ''}`}>
      <MaskHead layer={layer} mask={mask} index={index} open={open} picked={picked} name={`Path · ${shapes.length} ${shapes.length === 1 ? 'shape' : 'shapes'}`} extra={pen} />
      {open ? (
        <div className="mask-b">
          <SelectProp id={`m${index}.$space`} label="Positioning" hint="Clip: the mask moves, scales and turns with the clip. Canvas: it stays where it is in the frame whatever the clip does. Switching keeps the mask where it is at the playhead."
            value={mask.space ?? 'clip'} options={[['clip', 'Clip'], ['canvas', 'Canvas']]} onChange={(v) => setMaskSpace(layer.id, mask.id, v as 'clip' | 'canvas')} />
          <div className="btns">
            <button onClick={() => addShape(layer.id, mask.id)} title="draw a shape on the player: click for a corner, click and drag for a curve"><L.PenTool /> shape</button>
            <button onClick={() => addRect(layer.id, mask.id)} title="a rectangle over the middle of the frame, to pull into shape"><L.Square /> rectangle</button>
          </div>
          {shapes.map((s, si) => {
            const sel = s.id === shapeId;
            const sp = `m${index}.s${si}`;
            const es = (fn: (x: MaskShape) => void, merge?: string) => editShape(layer.id, mask.id, s.id, fn, merge);
            return (
              <div key={s.id} className={`mshape-row ${sel ? 'sel' : ''} ${s.enabled ? '' : 'off'}`}>
                <div className="mshape-h" onClick={() => { store.set({ sel: { layerId: layer.id, maskId: mask.id, shapeId: sel ? undefined : s.id } }); if (!sel) setMaskEdit(true); }}>
                  <input type="checkbox" checked={s.enabled} onClick={(e) => e.stopPropagation()} onChange={(e) => es((x) => { x.enabled = e.target.checked; })} title="enabled" />
                  <span className={`mdot ${s.op}`} />
                  <span className="mname">Shape {si + 1} <span className="dim">{drawing === s.id ? 'drawing…' : `${s.pts.length} pts`}</span>{pathKeyed(mask, s.id) ? <L.Diamond className="mkeyed" /> : null}</span>
                  <select value={s.op} onClick={(e) => e.stopPropagation()} onChange={(e) => es((x) => { x.op = e.target.value as Mask['op']; })} title="include / exclude / intersect with the shapes above it">
                    {OP_NAMES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </select>
                  <button title="delete the shape" onClick={(e) => { e.stopPropagation(); removeShape(layer.id, mask.id, s.id); }}><L.X /></button>
                </div>
                {sel ? (
                  <div className="mshape-b">
                    <PathKeys id={`${sp}.path`} layer={layer} mask={mask} shape={s} />
                    <NumProp id={`${sp}.feather`} label="Feather" hint="px the edge is softened across" value={s.feather} step={1} min={0} max={300} slider onChange={(v) => es((x) => { x.feather = Math.max(0, v); }, `${s.id}.feather`)} />
                    <NumProp id={`${sp}.expand`} label="Expand" hint="px the edge grows (negative: shrinks)" value={s.expand} step={1} min={-200} max={200} slider onChange={(v) => es((x) => { x.expand = v; }, `${s.id}.expand`)} />
                    <NumProp id={`${sp}.opacity`} label="Opacity" value={s.opacity} step={0.05} min={0} max={1} slider onChange={(v) => es((x) => { x.opacity = Math.max(0, Math.min(1, v)); }, `${s.id}.opacity`)} />
                  </div>
                ) : null}
              </div>
            );
          })}
          {shapes.length === 0 ? <div className="hint">No shapes yet: pick shape or rectangle, or click on the player.</div> : null}
          <BoolProp id={`m${index}.$invert`} label="Invert" hint="keep what is outside the shapes" value={mask.invert} onChange={(v) => em((m) => { m.invert = v; })} />
          <NumProp id={`m${index}.$feather`} label="Feather all" hint="extra softness over the whole mask" value={mask.feather} step={1} min={0} max={300} slider onChange={(v) => em((m) => { m.feather = Math.max(0, v); }, `${mask.id}.feather`)} />
          <NumProp id={`m${index}.$opacity`} label="Opacity" value={mask.opacity ?? 1} step={0.05} min={0} max={1} slider onChange={(v) => em((m) => { m.opacity = Math.max(0, Math.min(1, v)); }, `${mask.id}.opacity`)} />
        </div>
      ) : null}
    </div>
  );
};

const ProjectPanel: React.FC = () => {
  const p = useStore((s) => s.project);
  const t = useTime();
  const ep = (fn: (d: Draft<Project>) => void, merge?: string) => store.edit(fn, merge);
  return (
    <div className="inspector">
      <div className="ititle"><EditName value={p.name} onChange={(v) => ep((d) => { d.name = v; }, 'name')} /><span className="tag">project</span></div>
      <Section title="Output">
        <SelectProp id="out.size" label="Size" value={`${p.width}x${p.height}`} options={['1920x1080', '3840x2160', '1080x1920', '1080x1080', '1280x720'].map((s) => [s, s])}
          onChange={(v) => { const [w, h] = v.split('x').map(Number); ep((d) => { d.width = w; d.height = h; }); }} />
        <SelectProp id="out.fps" label="FPS" value={String(p.fps)} options={[24, 25, 30, 50, 60].map((f) => [String(f), String(f)])} onChange={(v) => ep((d) => { d.fps = Number(v); })} />
        <SelectProp id="out.resample" label="Scaling" hint={RESAMPLE_HINT} value={p.resample ?? 'bicubic'} options={RESAMPLE_MODES}
          onChange={(v) => ep((d) => { d.resample = v as Resample; })} />
        <NumProp id="out.duration" label="Duration" value={p.duration} step={1 / p.fps} min={0.1} onChange={(v) => ep((d) => { d.duration = v; }, 'dur')} />
        <PlainProp id="out.background" label="Background"><input type="color" value={p.background.slice(0, 7)} onChange={(e) => ep((d) => { d.background = e.target.value; }, 'bg')} /></PlainProp>
        <PlainProp id="out.audio" label="Audio"><span className="mono">{p.audio}</span></PlainProp>
      </Section>
      <TagsSection />
      {groupBy(CAMERA_PARAMS).map(([g, defs]) => (
        <Section key={g} title={g} defaultOpen={g === 'Camera'}>
          {g === 'Camera' ? <div className="hint">Keyframe <i>Pan X</i> to truck around the subject. Each layer's <i>Parallax depth</i> (3D group) sets how it slides: at the <i>Focus depth</i> it stays put, behind it slides with the camera, in front slides against it.</div> : null}
          {defs.map((d) => (
            <ParamField
              key={d.key}
              id={`cam.${d.key}`}
              def={d}
              raw={p.camera?.[d.key]}
              mergeKey={`camera.${d.key}`}
              layerStart={0}
              layerEnd={p.duration}
              onChange={(v, merge) => ep((x) => {
                x.camera ??= {};
                if (v === undefined) delete x.camera[d.key];
                else x.camera[d.key] = v as any;
              }, merge)}
            />
          ))}
        </Section>
      ))}
      <Section id="Markers" title={`Markers (${p.markers.length})`}>
        <button onClick={() => ep((d) => { d.markers.push({ t, label: `M${d.markers.length + 1}` }); d.markers.sort((a, b) => a.t - b.t); })}>+ marker at {fmtTime(t)} (M)</button>
        {p.markers.map((m, i) => (
          <div className="marker-row" key={i}>
            <button onClick={() => store.seek(m.t)}>{fmtTime(m.t)}</button>
            <input value={m.label} onChange={(e) => ep((d) => { d.markers[i].label = e.target.value; }, `mk${i}`)} />
            <button onClick={() => ep((d) => { d.markers.splice(i, 1); })}><L.X /></button>
          </div>
        ))}
      </Section>
      <div className="hint pad">
        Select a layer in the timeline to edit it, or click a tempo section (coloured strip) to fix BPM / downbeat.
        <br />
        <b>Keys:</b> Space play · ←/→ frame · Shift+←/→ beat · [ ] section · Ctrl+Z/Y · Del · Ctrl+D duplicate · S split · 1…9 tag clips · N nest into a composition · M marker · I/O range · L loop · T tap tempo · A auto-key · Esc leaves a composition
        <br />
        <b>Media:</b> drag footage / compositions from the Media panel onto a track — onto a track edge (or below the tracks) for a new track; Alt+drop on a clip replaces its source.
      </div>
    </div>
  );
};

/** the clip tags: key number, colour, label */
const TagsSection: React.FC = () => {
  const tags = useStore((s) => tagsOf(s.project));
  const worn = useStore((s) => taggable(s.project).map((l) => l.tag));
  const count = (n: number) => worn.filter((v) => v === n).length;
  return (
    <Section id="Tags" title="Tags">
      {tags.map((t) => {
        const c = count(t.n);
        return (
          <div className="ptag-row" key={t.n}>
            <kbd className="ptag-n" style={{ background: t.color }} title={`press ${t.n} with clips selected`}>{t.n}</kbd>
            <input type="color" value={t.color.slice(0, 7)} title="tag colour" onChange={(e) => store.edit((d) => setTag(d, t.n, { color: e.target.value }), `tagc${t.n}`)} />
            <input type="text" className="ptag-label" value={t.label} placeholder="label" onChange={(e) => store.edit((d) => setTag(d, t.n, { label: e.target.value }), `tagl${t.n}`)} />
            <span className="dim ptag-c" title="clips wearing this tag">{c || ''}</span>
            <button title={`remove tag ${t.n}${c ? ` (and take it off ${c})` : ''}`} onClick={() => store.edit((d) => removeTag(d, t.n), { label: `Remove tag ${t.n}` })}><L.X /></button>
          </div>
        );
      })}
      {tags.length < TAG_MAX ? <button onClick={() => store.edit((d) => addTag(d), { label: 'Add tag' })}>+ tag</button> : null}
      <div className="hint">Select clips in the timeline and press a tag's number: they show in its colour. The same number again takes it off; <b>0</b> clears.</div>
    </Section>
  );
};

const GroupPanel: React.FC<{ id: string }> = ({ id }) => {
  const g = useStore((s) => containerOf(s.project, s.comp).groups?.find((x) => x.id === id));
  const project = useStore((s) => s.project);
  const focused = useStore((s) => s.focusGroup === id);
  if (!g) return <ProjectPanel />;
  const sp = groupSpan(project, g);
  const members = cur(project).layers.filter((l) => g.layerIds.includes(l.id)).reverse();
  return (
    <div className="inspector">
      <div className="ititle">
        <EditName key={id} value={g.name} onChange={(v) => editGroup(id, (x) => { x.name = v; }, `${id}.name`)} />
        <input type="color" value={g.color ?? '#e0a040'} onChange={(e) => editGroup(id, (x) => { x.color = e.target.value; }, `${id}.color`)} />
        <span className="tag">group</span>
      </div>
      <Section title="Group">
        <PlainProp id="g.span" label="Span"><span>{sp ? `${fmtTime(sp.a)} → ${fmtTime(sp.b)} (${(sp.b - sp.a).toFixed(2)}s)` : '—'}</span></PlainProp>
        <NumProp id="g.row" label="Row" value={(g.row ?? 0) + 1} step={1} min={1} perPx={0.1} onChange={(v) => editGroup(id, (x) => { x.row = Math.max(0, Math.round(v) - 1); })} />
        <div className="btns" style={{ marginTop: 8 }}>
          <button className={focused ? 'accent' : ''} onClick={() => store.set({ focusGroup: focused ? null : id })}>{focused ? <><L.ArrowLeft /> Leave focus</> : <><L.Focus /> Focus</>}</button>
          <button onClick={() => editGroup(id, (x) => { x.collapsed = !x.collapsed; })}>{g.collapsed ? <><L.ChevronRight /> Expand</> : <><L.ChevronDown /> Collapse</>}</button>
          {sp ? <button onClick={() => store.loopRange(sp.a, sp.b)}><L.Repeat /> Loop</button> : null}
          <button onClick={() => setMembersEnabled(id, !members.some((l) => l.enabled))}>{members.some((l) => l.enabled) ? 'Hide all' : 'Show all'}</button>
          <button onClick={() => ungroup(id)}>Ungroup</button>
        </div>
        <div className="hint">Focus filters the timeline to these layers; playback, audio and lyrics are unchanged and other groups keep playing. Drag the group bar to move all members; drag it up/down to change row.</div>
      </Section>
      <Section id="Group layers" title={`Layers (${members.length})`}>
        {members.map((l) => (
          <div key={l.id} className="memrow" onClick={() => store.set({ sel: { layerId: l.id } })}>
            <span className={l.enabled ? '' : 'dim'}>{l.enabled ? <L.Eye /> : <L.EyeOff />}</span>
            <span className="grow">{l.name}</span>
            <span className="dim">{fmtTime(l.start)}–{fmtTime(l.end)}</span>
          </div>
        ))}
      </Section>
    </div>
  );
};

/** The clip's linked source (footage or composition): what it shows, relink, jump to it. */
const SourcePanel: React.FC<{ layer: Layer; name: React.ReactNode }> = ({ layer, name }) => {
  const media = useStore((s) => s.media);
  const comps = useStore((s) => s.project.comps) ?? [];
  const item = layer.media ? media.find((m) => m.id === layer.media) : undefined;
  const comp = layer.kind === 'comp' ? comps.find((c) => c.id === layer.comp) : undefined;
  const value = layer.kind === 'comp' ? `comp:${layer.comp}` : layer.media ?? '';
  const relink = (v: string) => {
    const src: Src = v.startsWith('comp:') ? { kind: 'comp', id: v.slice(5) } : { kind: 'media', id: v };
    replaceSource(layer.id, src);
  };
  const missing = layer.kind === 'comp' ? !comp : !item;
  return (
    <div className="srcpanel">
      <div className="src-thumb" onClick={() => store.set({ mediaSel: value })} title="show in the Media panel">
        {item?.thumb ? <img src={enc(item.thumb)} /> : comp ? <span className="src-comp"><L.SquareStack /></span> : <span className="dim">?</span>}
      </div>
      <div className="src-body">
        <div className="src-name">{name}<span className="tag">{layer.kind === 'comp' ? 'composition' : layer.kind}</span></div>
        {missing ? <div className="warn">source missing</div> : null}
        {item ? <div className="src-path" title="path relative to the project folder">{item.src}</div> : null}
        <div className="dim">{comp ? `composition · ${comp.duration.toFixed(2)}s · ${comp.layers.length} clips` : item ? `${item.kind} · ${item.width}×${item.height}${item.kind === 'video' ? ` · ${item.duration.toFixed(2)}s` : ''}${item.outside ? ' · outside the media folders' : ''}` : 'not in the project media'}</div>
        <div className="btns">
          <MediaPick value={value} onPick={relink} title="relink this clip to other media (timing, transform, keys and masks stay)"
            opts={[...(missing && value ? [{ value, label: `${value} (missing)` }] : []), ...footageOpts(media, comps, 'any', (id) => canPlace({ kind: 'comp', id }))]} />
          {comp ? <button onClick={() => openComp(comp.id, layer)} title="edit the composition (dbl-click the clip)"><L.SquareStack /> Open</button> : null}
        </div>
      </div>
    </div>
  );
};

/** Under the Prerender tickbox: the button (opens Render on that composition), and the file it made with when. */
const PrerenderRow: React.FC<{ compId: string; on: boolean }> = ({ compId, on }) => {
  const { file, rendering } = usePrerender(compId);
  return (
    <>
    <div className="prerender">
      <button disabled={!!rendering} onClick={() => openRender({ prerender: compId })} title="render this composition on its own, whole, into footage/precomps/ (the next prerender replaces the file). Tick Prerender to play it in this clip instead of the live composition"><L.Layers /> Prerender</button>
      {rendering ? <span className="dim">rendering {Math.round((rendering.progress ?? 0) * 100)}%</span>
        : file ? <>
          <a href={file.rel.split('/').map(encodeURIComponent).join('/')} target="_blank" rel="noreferrer" title={`${file.rel} · ${(file.size / 1048576).toFixed(1)} MB — open in a new tab`}>{file.name}</a>
          <span className="dim" title={new Date(file.mtime).toLocaleString()}>{new Date(file.mtime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
        </> : <span className="dim">not prerendered yet</span>}
    </div>
    {on && !file && !rendering ? <div className="hint">Prerender is on, but there is no file yet: the clip draws the live composition.</div> : null}
    </>
  );
};

/** settings of the open composition (nothing selected while a comp is open) */
const CompPanel: React.FC<{ id: string }> = ({ id }) => {
  const c = useStore((s) => s.project.comps?.find((x) => x.id === id));
  const project = useStore((s) => s.project);
  const canBack = useStore((s) => s.compTrail.length > 0);
  if (!c) return <ProjectPanel />;
  const uses = compUses(project, id);
  const aud = auditionOf(project, id);
  const ec = (fn: (d: Draft<Comp>) => void, merge?: string) => editComp(id, fn, merge);
  return (
    <div className="inspector">
      <div className="ititle">
        <EditName key={id} value={c.name} onChange={(v) => renameComp(id, v)} />
        <span className="tag">composition</span>
      </div>
      <Section title="Composition">
        <NumProp id="c.duration" label="Duration" value={c.duration} step={1 / store.state.project.fps} min={0.1} onChange={(v) => ec((d) => { d.duration = Math.max(0.1, v); delete d.autoDuration; }, `${id}.dur`)}
          more={<label className="dim" title="the duration follows the end of the last clip in this composition" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={!!c.autoDuration} onChange={(e) => ec((d) => { if (e.target.checked) { d.autoDuration = true; if (d.layers.length) d.duration = Math.max(0.1, d.layers.reduce((m, l) => Math.max(m, l.end), 0)); } else delete d.autoDuration; })} /> auto
          </label>} />
        <Prop id="c.background" label="Background" hint="fill behind the comp's clips; off = transparent (what's below shows through)" wide
          nudge={(dir) => { if (!!c.background !== dir > 0) ec((d) => { if (dir > 0) d.background = '#000000'; else delete d.background; }); }}>
          <span className="btns">
            <input type="checkbox" checked={!!c.background} onChange={(e) => ec((d) => { if (e.target.checked) d.background = '#000000'; else delete d.background; })} />
            {c.background ? <input type="color" value={c.background.slice(0, 7)} onChange={(e) => ec((d) => { d.background = e.target.value; }, `${id}.bg`)} /> : <span className="dim">transparent</span>}
          </span>
        </Prop>
        <SelectProp id="c.resample" label="Scaling" hint={`${RESAMPLE_HINT} Unset: the project's.`} value={c.resample ?? ''} options={[['', `Project's (${RESAMPLE_MODES.find((m) => m[0] === (project.resample ?? 'bicubic'))?.[1] ?? ''})`], ...RESAMPLE_MODES]}
          onChange={(v) => ec((d) => { if (v) d.resample = v as Resample; else delete d.resample; })} />
        <NumProp id="c.audition" label="Audition at" hint="song time this comp's 0 lines up with while you edit it on its own (audio, beat grid, audio-reactive params). Placed in a timeline, it follows the song wherever it plays."
          value={aud} step={0.01} min={0} onChange={(v) => ec((d) => { d.audition = Math.max(0, v); }, `${id}.aud`)}
          more={typeof c.audition === 'number' ? <button onClick={() => ec((d) => { delete d.audition; })} title="back to: where it's first used">auto</button> : <span className="dim">auto · first use</span>} />
        <PlainProp id="c.tracks" label="Tracks"><span>{c.tracks.length} · {c.layers.length} clips</span></PlainProp>
        <PlainProp id="c.used" label="Used"><span>{uses.length}× {uses.length ? <span className="dim">({uses.map((u) => fmtTime(u.layer.start)).slice(0, 4).join(', ')}{uses.length > 4 ? '…' : ''})</span> : null}</span></PlainProp>
        <div className="btns" style={{ marginTop: 8 }}>
          {canBack
            ? <button onClick={() => exitComp()}><L.ArrowLeft /> Back out <i className="dim">Esc</i></button>
            : <button onClick={() => showComp(null)} title="a timeline of its own (placed nowhere): switch to the main one"><L.ArrowLeft /> Main timeline</button>}
          <button onClick={() => store.set({ mediaSel: srcKey({ kind: 'comp', id }) })}>Show in Media</button>
        </div>
        <div className="hint">
          A composition is a timeline you place like footage (drag it from the Media panel). Edits here show everywhere it's used.
          Inside, time is local (0 → duration); audio-reactive params and beats follow the song at the spot where each copy plays.
          The project camera applies to the main timeline only.
        </div>
      </Section>
    </div>
  );
};

/** the param group whose rows (time remap, Time curve, loop, hold) are shown inside the Timing section, with Optical flow */
const TIME_GROUP = 'Time remap';

/** Optical flow for a video clip: status of its interpolated copy, compute / recompute (under the Optical flow tickbox).
 *  Only the source seconds the timeline uses are computed (every flow-enabled clip of this footage, + handles). */
const FLOW_PRESETS: Record<string, Partial<FlowOpts>> = {
  Fast: { flowSide: 480, iters: 6, median: 0, sym: 0, warp: 'bilinear' },
  Balanced: { flowSide: 640, iters: 10, median: 0, sym: 0, warp: 'bilinear' },
  Fine: { flowSide: 960, iters: 20, median: 3, sym: 0.5, warp: 'bicubic' },
  Max: { flowSide: 1280, iters: 32, median: 3, sym: 0.5, warp: 'bicubic' },
};
const loadFlowOpts = (): FlowOpts => { try { return { ...FLOW_DEFAULTS, ...JSON.parse(localStorage.getItem('mv.flow.opts') ?? '{}') }; } catch { return { ...FLOW_DEFAULTS }; } };

/** the interpolation settings (analyze/flow.py), kept between sessions; "test" computes only the first seconds of the range */
const FlowSettings: React.FC<{ opts: FlowOpts; set: (o: FlowOpts) => void; test: number; setTest: (n: number) => void }> = ({ opts, set, test, setTest }) => {
  const open = useInsp((s) => s.open.flowSettings ?? false);
  const filtering = useFiltering();
  const up = <K extends keyof FlowOpts>(k: K, v: FlowOpts[K]) => set({ ...opts, [k]: v });
  const sel = <K extends keyof FlowOpts>(k: K, label: string, hint: string, vals: [FlowOpts[K], string][]) => (
    <SelectProp id={`flow.${k}`} label={label} hint={hint} search="optical flow" value={String(opts[k])} options={vals.map(([v, t]) => [String(v), t])}
      onChange={(v) => up(k, (typeof opts[k] === 'number' ? Number(v) : v) as FlowOpts[K])} />
  );
  const rng = (k: 'sym' | 'occ' | 'beta' | 'iters' | 'crf', label: string, hint: string, min: number, max: number, step: number) => (
    <NumProp id={`flow.${k}`} label={label} hint={hint} search="optical flow" slider value={opts[k]} min={min} max={max} step={step} onChange={(v) => up(k, v)} />
  );
  return (
    <div className="flow-set">
      <div className="flow-sum" data-anchor="s:flowSettings" onClick={() => insp.setOpen('flowSettings', !open)}>
        {open ? <L.ChevronDown /> : <L.ChevronRight />} Settings <span className="dim">{opts.engine === 'apple' ? `Apple · ${opts.appleQuality}` : `${opts.interp} · ${opts.flowSide}px · ${opts.iters} it${opts.model === 'small' ? ' · small' : ''}`}{test ? ` · test ${test}s` : ''}</span>
      </div>
      {open || filtering ? (
        <>
          {sel('engine', 'Engine', 'Apple: macOS\'s own frame-rate conversion (VideoToolbox, GPU / Neural Engine) — about 50× faster than RAFT and as good or better on our footage; its only setting is Mode · RAFT: optical flow + our in-between builder, every setting below', [['apple', 'Apple (fast)'], ['raft', 'RAFT']])}
          {opts.engine === 'apple' ? <>
            {sel('appleQuality', 'Mode', 'normal or quality-first processing in Apple\'s frame-rate conversion (quality is a little slower)', [['normal', 'normal'], ['quality', 'quality']])}
            <SelectProp id="flow.test" label="Test" hint="compute only the first seconds of the range, to try settings quickly (the copy then covers only that part — compute again for the whole range)" search="optical flow"
              value={String(test)} options={[['0', 'whole range'], ['2', 'first 2 s'], ['4', 'first 4 s'], ['8', 'first 8 s']]} onChange={(v) => setTest(Number(v))} />
            {rng('crf', 'Quality', 'x264 CRF of the final copy: lower = bigger file, fewer artefacts (16 default)', 8, 28, 1)}
          </> : <>
          <div className="flow-presets">
            {Object.keys(FLOW_PRESETS).map((k) => <button key={k} onClick={() => set({ ...opts, ...FLOW_PRESETS[k] })} title={JSON.stringify(FLOW_PRESETS[k])}>{k}</button>)}
            <button onClick={() => set({ ...FLOW_DEFAULTS, engine: opts.engine })} title="RAFT's settings back to the defaults">Reset</button>
          </div>
          <SelectProp id="flow.test" label="Test" hint="compute only the first seconds of the range, to try settings quickly (the copy then covers only that part — compute again for the whole range)" search="optical flow"
            value={String(test)} options={[['0', 'whole range'], ['2', 'first 2 s'], ['4', 'first 4 s'], ['8', 'first 8 s']]} onChange={(v) => setTest(Number(v))} />
          {sel('flowSide', 'Flow size', 'the longest side RAFT works at: bigger sees finer motion (hair, fingers) but is slower and needs much more memory', [[384, '384'], [480, '480'], [640, '640'], [800, '800'], [960, '960'], [1280, '1280'], [1600, '1600']])}
          {rng('iters', 'Iterations', 'RAFT refinement steps: more = finer and slower (≈10 default, 20–32 for hard footage)', 2, 48, 1)}
          {sel('model', 'Model', 'large: the full RAFT · small: faster, rougher', [['large', 'large'], ['small', 'small (fast)']])}
          {sel('weights', 'Weights', 'large model\'s training. SKHT_V2: fine-tuned on Sintel / KITTI / HD1K / TartanAir (sharp edges). C_T_V2: Chairs + Things only (more general, softer). Others download on first use', [['SKHT_V2', 'SKHT v2 (default)'], ['C_T_V2', 'Chairs+Things v2'], ['SKHT_V1', 'SKHT v1'], ['C_T_V1', 'Chairs+Things v1']])}
          {sel('median', 'Median', 'median filter over the flow field: removes outlier vectors, keeps edges', [[0, 'off'], [3, '3×3'], [5, '5×5']])}
          {rng('sym', 'Symmetry', 'where forward and backward flow agree, average them (less noise)', 0, 1, 0.05)}
          {sel('interp', 'Build', 'splat: the in-between\'s motion comes from where pixels really land at that time, overlaps decided by brightness match (clean edges) · ss: Super-SloMo linear approximation (smooth, smears edges)', [['splat', 'splat (sharp edges)'], ['ss', 'Super-SloMo (old)']])}
          {opts.interp === 'splat' ? rng('beta', 'Overlap', 'splat: how hard the better brightness match wins where two surfaces overlap', 0, 80, 1) : null}
          {rng('occ', 'Occlusion', 'tolerance of the forward/backward check: below 1 more pixels count as hidden and are taken from the frame that sees them; above 1 fewer', 0.2, 4, 0.1)}
          {sel('warp', 'Resample', 'how frames are sampled when warped: bicubic is a little sharper, slower', [['bilinear', 'bilinear'], ['bicubic', 'bicubic']])}
          {rng('crf', 'Quality', 'x264 CRF of the final copy: lower = bigger file, fewer artefacts (16 default)', 8, 28, 1)}
          </>}
        </>
      ) : null}
    </div>
  );
};

const FlowBox: React.FC<{ layer: Layer }> = ({ layer }) => {
  const [opts, setOptsS] = useState<FlowOpts>(loadFlowOpts);
  const [test, setTest] = useState(0);
  const setOpts = (o: FlowOpts) => { setOptsS(o); try { localStorage.setItem('mv.flow.opts', JSON.stringify(o)); } catch { /* ignore */ } };
  const item = useStore((s) => s.media.find((m) => m.id === layer.media));
  const jobs = useStore((s) => s.jobs);
  const project = useStore((s) => s.project);
  const [err, setErr] = useState('');
  if (!item || item.kind !== 'video') return null;
  const on = layer.params.flow === true;
  const fps = project.fps;
  const remapped = isRemapped(layer);
  const around = nestRate(project, store.state.comp); // remapped comp clips showing this composition slow it further
  const speed = +((remapped ? remapSlowest(layer, fps) : typeof layer.params.speed === 'number' ? layer.params.speed : 1) * around).toFixed(3);
  const slowed = remapped || around !== 1;
  const need = flowFactor(speed, item.fps, fps);
  // not needed at this speed (still allowed: ×2 smooths small judder)
  const want = Math.max(2, need);
  const have = item.flow?.factor ?? 0;
  const covered = flowCovers(item.flow, layer, item);
  const range = flowRange(project, item, layer);
  const win = flowWindow(layer, item);
  const job = [...jobs].reverse().find((j) => j.kind === 'flow' && j.meta.media === item.id && (j.state === 'queued' || j.state === 'running' || j.state === 'error'));
  const busy = job && (job.state === 'queued' || job.state === 'running');
  const pct = job?.total ? Math.round((job.done / job.total) * 100) : null;
  const go = (factor: number) => { setErr(''); computeFlow(item.id, factor, test ? { from: range.from, to: Math.min(range.to, range.from + test) } : range, true, opts).catch((e) => setErr(String(e?.message ?? e))); };
  const ok = !!have && covered && have >= want;
  const fmt = (v: number) => v.toFixed(2);
  return (
    <div className={`flowbox ${on ? 'on' : ''}`}>
      {busy ? (
        <>
          <div className="flow-st">{job!.state === 'queued' ? 'queued…' : `computing ×${job!.meta.factor} · ${fmt(job!.meta.from)}–${job!.meta.to === null ? 'end' : fmt(job!.meta.to)}s · ${job!.done}/${job!.total || '?'} frames${job!.etaMs !== null ? ` · ${Math.ceil(job!.etaMs / 60000)} min left` : ''}`}</div>
          <div className="mp-scan-bar"><span style={{ width: `${pct ?? 0}%` }} /></div>
          <div className="btns"><button onClick={() => void cancelJob(job!.id)} title="stop this job (the half-written video is removed; the clip keeps its previous flow copy)"><L.X /> Cancel</button></div>
        </>
      ) : (
        <>
          <div className="flow-st">
            {have ? <>flow ×{have} · source {fmt(item.flow!.from ?? 0)}–{fmt(item.flow!.to ?? item.duration)}s{item.flow!.params ? <span className="dim" title={JSON.stringify(item.flow!.params)}> · {item.flow!.params.engine === 'apple' ? `Apple ${String(item.flow!.params.quality)}` : `${String(item.flow!.params.interp)} ${String(item.flow!.params.flow_side)}px ${String(item.flow!.params.iters)}it`}</span> : null}</> : <span className="dim">no flow computed for this clip</span>}
            {have && !covered ? <span className="warn"> · this clip uses {fmt(win.from)}–{fmt(win.to)}s, outside it</span> : null}
            {have && covered && have < want ? <span className="warn"> · {slowed ? 'slowest speed' : 'speed'} {speed} wants ×{want}</span> : null}
          </div>
          <div className="hint">
            {slowed ? <>{remapped ? 'Time remapped' : 'Inside a time-remapped composition'}{speed > 0 ? <>, slowest motion {Math.round(speed * 100)}%. </> : <>: it only holds. </>}</> : null}
            {speed <= 0 ? <>Single frames, nothing to interpolate.</> : need === 1
              ? <>Not needed at this speed: the {Math.round(item.fps)} fps source already has a frame for every {fps} fps output frame.</>
              : <>At speed {speed} the clip shows {(speed * item.fps / fps).toFixed(2)} source frames per output frame — ×{need} gives each output frame its own picture.</>}
          </div>
          <div className="btns">
            <button className={ok ? '' : 'accent'} onClick={() => go(Math.max(want, ok ? have : want))}
              title={`${opts.engine === 'apple' ? 'Apple frame-rate conversion' : 'RAFT optical flow'} over source ${fmt(range.from)}–${fmt(range.to)}s only (what the flow-enabled clips of this footage use, ± ${FLOW_HANDLE}s), ${want - 1} in-between frame(s) per frame. Offset / speed / loop stay as they are.`}>
              {ok ? <><L.RefreshCw /> Recompute</> : <><L.Waves /> Compute flow ×{want}</>} <span className="dim">{fmt(range.from)}–{fmt(range.to)}s</span>
            </button>
            {[2, 4, 8].filter((f) => f !== want).map((f) => <button key={f} onClick={() => go(f)} title={`compute ×${f} instead (same range)`}>×{f}</button>)}
          </div>
          <FlowSettings opts={opts} set={setOpts} test={test} setTest={setTest} />
          {on && !covered ? <div className="hint">Plays the original frames until the flow covers what this clip shows.</div> : null}
        </>
      )}
      {job?.state === 'error' && !busy ? <div className="hint err">{job.error}</div> : null}
      {err ? <div className="hint err">{err}</div> : null}
    </div>
  );
};
