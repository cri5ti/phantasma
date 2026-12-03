import * as L from 'lucide-react';
import React, { useMemo, useState, useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import { CAMERA_PARAMS, COMMON_PARAMS, COMP_PARAMS, GRADE_PARAMS, GRADE_PRESETS, gradeSpec, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS } from '../comp/common';
import { auditionOf, compUses, containerOf, FLOW_HANDLE, flowCovers, flowRange, flowWindow, nestRate, type Container } from '../core/timeline';
import { isRemapped, remapSlowest, setRemap, timeDef } from '../core/remap';
import { defaults, type ParamDef } from '../core/params';
import { newMask } from '../core/project';
import { BLEND_MODES, type Comp, type Layer, type Mask, type ParamValue, type Project } from '../core/types';
import { assetsVersion, onAssets } from '../gen/assets';
import { getGen, GENERATORS } from '../gen/registry';
import { isSceneId, loadScene, sceneError, sceneFile } from '../gen/scene';
import { isRigId, loadRig, rigError, rigFile, rigInfo } from '../gen/rig';
import { isLayerSrc, LAYER_SRC } from '../gen/mesh';
import { autoMesh, clearMesh, keyRest, meshCtx, precompose } from './meshEdit';
import { isAnimated } from '../core/params';
import { useTempo } from './store';
import { ParamField } from './ParamField';
import { insp, useFiltering, useInsp } from './insp';
import { BoolProp, EditName, InspShell, NumProp, PlainProp, Prop, Section, SelectProp, neighbour } from './Props';
import { fmtTime, store, useStore, useTime } from './store';
import { TempoPanel } from './TempoPanel';
import { cancelJob } from './jobs';
import { computeFlow, FLOW_DEFAULTS, flowFactor, type FlowOpts } from './flowActions';
import { editGroup, groupSpan, setMembersEnabled, ungroup } from './groups';
import { MediaPick, footageOpts } from './MediaPick';
import { KeyPanel } from './KeyPanel';
import { TransitionPanel, TransSummary } from './TransitionPanel';
import { canPlace, cur, editComp, exitComp, openComp, renameComp, replaceSource, srcKey, type Src } from './tracks';

const enc = (p: string) => '/' + p.split('/').map(encodeURIComponent).join('/');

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
  const [kind, id, panel]: [string, string, React.ReactNode] =
    sel.section !== undefined && !comp ? ['tempo', String(sel.section), <TempoPanel index={sel.section} />]
      : sel.groupId ? ['group', sel.groupId, <GroupPanel id={sel.groupId} />]
        : sel.trans ? ['trans', sel.trans, <TransitionPanel id={sel.trans} />]
          : layer ? ['layer', layer.id, <LayerInspector layer={layer} />]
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
  // scenes load / hot-reload asynchronously and can change their params
  const assetVer = useSyncExternalStore(onAssets, assetsVersion);
  const gen = getGen(layer.gen);
  const ownDefs: ParamDef[] = layer.kind === 'gen' ? [...(gen?.params ?? []), ...TRAIL_PARAMS] : layer.kind === 'video' ? VIDEO_PARAMS : layer.kind === 'comp' ? COMP_PARAMS : MEDIA_PARAMS;
  // length of what the clip plays (footage / composition), for time remap
  const srcLen = useStore((s) => (layer.kind === 'video' ? s.media.find((m) => m.id === layer.media)?.duration : layer.kind === 'comp' ? s.project.comps?.find((c) => c.id === layer.comp)?.duration : 0) || null);
  const remapped = isRemapped(layer);
  // time remap on: the Time curve under its tickbox takes the place of in-point + speed
  const typeDefs = remapped ? ownDefs.flatMap((d) => (d.key === 'remap' ? [d, timeDef(layer, srcLen)] : d.key === 'offset' || d.key === 'speed' ? [] : [d])) : ownDefs;
  // skeleton bone groups go last (there can be many)
  const groups = useMemo(() => {
    const g = groupBy([...typeDefs, ...COMMON_PARAMS, ...GRADE_PARAMS].filter((d) => !d.hidden));
    return [...g.filter(([k]) => !k.startsWith('Bone')), ...g.filter(([k]) => k.startsWith('Bone'))];
  }, [layer.kind, layer.gen, gen, remapped, srcLen, remapped ? layer.params.time : null]);
  // a generator may name a param like a layer one (both edit the same value): its second row gets its own id
  const rowIds = new Map<ParamDef, string>();
  const used = new Map<string, number>();
  for (const d of groups.flatMap(([, defs]) => defs)) {
    const n = (used.get(d.key) ?? 0) + 1;
    used.set(d.key, n);
    rowIds.set(d, n > 1 ? `p.${d.key}#${n}` : `p.${d.key}`);
  }
  const sceneErr = isSceneId(layer.gen) ? sceneError(layer.gen) : undefined;
  const rigErr = isRigId(layer.gen) ? rigError(layer.gen) : undefined;
  const rig = isRigId(layer.gen) ? rigInfo(layer.gen) : undefined;
  const setParam = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editLayer(layer.id, (l) => {
      if (key === 'remap' && (layer.kind === 'video' || layer.kind === 'comp')) { if ((v === true) !== isRemapped(l)) setRemap(l, v === true, srcLen); }
      else if (v === undefined) delete l.params[key];
      else l.params[key] = v as any;
    }, merge);

  const num = (key: 'start' | 'end' | 'fadeIn' | 'fadeOut', label: string) => {
    // a clip keeps at least a hundredth of a second
    const lo = key === 'end' ? layer.start + 0.01 : 0, hi = key === 'start' ? layer.end - 0.01 : undefined;
    return <NumProp id={`l.${key}`} label={label} value={layer[key]} step={0.01} min={lo} max={hi}
      onChange={(v) => editLayer(layer.id, (l) => { l[key] = Math.max(0, v); }, `${layer.id}.${key}`)} />;
  };
  const rename = (v: string) => editLayer(layer.id, (l) => { l.name = v; }, `${layer.id}.name`);

  return (
    <div className="inspector">
      {layer.kind !== 'gen' ? <SourcePanel layer={layer} name={<EditName key={layer.id} value={layer.name} onChange={rename} />} /> : (
        <div className="ititle">
          <EditName key={layer.id} value={layer.name} onChange={rename} />
          <span className="tag">{gen?.name}</span>
        </div>
      )}
      {isSceneId(layer.gen) ? (
        <Section title="Scene" key={assetVer}>
          <div className="grid2">
            <label>File</label>
            <span className="scene-file" title="edit the file in your editor — it reloads on save">{sceneFile(layer.gen)}</span>
            <label />
            <button onClick={() => loadScene(sceneFile(layer.gen!), true)}><L.RefreshCw /> Reload</button>
          </div>
          {sceneErr ? <pre className="scene-error">{sceneErr}</pre> : <div className="hint">Edit the .frag file, save, and the layer recompiles. Header lines <code>// @param</code> and <code>// @tex</code> define the controls below.</div>}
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
      {layer.kind === 'video' || layer.kind === 'image' ? <KeyPanel layer={layer} key={`key${layer.id}`} /> : null}
      <Section title="Timing & blend">
        {num('start', 'Start')}
        {num('end', 'End')}
        {num('fadeIn', 'Fade in')}
        {num('fadeOut', 'Fade out')}
        <SelectProp id="l.blend" label="Blend" value={layer.blend} options={BLEND_MODES.map((b) => [b, b])}
          onChange={(v) => editLayer(layer.id, (l) => { l.blend = v as any; })} />
        <BoolProp id="l.clipBelow" label="Clip to below" hint="only show where the layer directly below has pixels (Photoshop clipping mask)" value={!!layer.clipBelow}
          onChange={(v) => editLayer(layer.id, (l) => { l.clipBelow = v; })} />
        <BoolProp id="l.enabled" label="Enabled" hint="clip on / off (the track's eye hides the whole track)" value={layer.enabled}
          onChange={(v) => editLayer(layer.id, (l) => { l.enabled = v; })} />
        <TrackPick layer={layer} />
        <TransSummary layer={layer} />
      </Section>
      {groups.map(([g, defs]) => (
        <Section key={g} title={g} defaultOpen={g !== 'Look' && g !== 'Tint' && g !== '3D' && !g.startsWith('Bone') && !g.startsWith('Color')}
          right={g === 'Color' && layerGraded(layer) ? <span className="tag graded" title="this clip has a colour grade">graded</span> : undefined}>
          {g === 'Color' ? <GradeBox layer={layer} /> : null}
          {defs.map((d) => (
            <React.Fragment key={rowIds.get(d)}>
              <ParamField id={rowIds.get(d)!} def={d} raw={layer.params[d.key]} onChange={setParam(d.key)} mergeKey={`${layer.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />
              {d.key === 'flow' && layer.kind === 'video' ? <FlowBox layer={layer} /> : null}
            </React.Fragment>
          ))}
        </Section>
      ))}
      <MasksPanel layer={layer} />
    </div>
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

const MASK_GENS = GENERATORS.filter((g) => g.id !== 'solid');

const MasksPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const [adding, setAdding] = useState(false);
  return (
    <Section
      id="Masks"
      title={`Masks (${layer.masks.length})`}
      right={
        <span className="addmask">
          {adding ? (
            <select autoFocus onBlur={() => setAdding(false)} defaultValue="" onChange={(e) => {
              const m = newMask(e.target.value);
              editLayer(layer.id, (l) => { l.masks.push(m); });
              store.set({ sel: { layerId: layer.id, maskId: m.id } });
              setAdding(false);
            }}>
              <option value="" disabled>mask from…</option>
              {MASK_GENS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          ) : <button onClick={() => setAdding(true)}>+ mask</button>}
        </span>
      }
    >
      {layer.masks.length === 0 ? <div className="hint">Masks use any generator (shape, text, gradient, even a visualizer) as alpha or luminance. Combine with add / subtract / intersect.</div> : null}
      {layer.masks.map((m, i) => <MaskEditor key={m.id} layer={layer} mask={m} index={i} />)}
    </Section>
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
      <div className="mask-h">
        <input type="checkbox" checked={mask.enabled} onChange={(e) => em((m) => { m.enabled = e.target.checked; })} title="enabled" />
        <span className="mname" onClick={() => store.set({ sel: { layerId: layer.id, maskId: picked ? undefined : mask.id } })}>
          {open ? <L.ChevronDown /> : <L.ChevronRight />} {index + 1}. {gen?.name ?? mask.gen}
        </span>
        <select value={mask.op} onChange={(e) => em((m) => { m.op = e.target.value as any; })} title="combine">
          <option value="add">add</option><option value="subtract">subtract</option><option value="intersect">intersect</option>
        </select>
        <button title="move up" disabled={index === 0} onClick={() => editLayer(layer.id, (l) => { const [x] = l.masks.splice(index, 1); l.masks.splice(index - 1, 0, x); })}><L.ArrowUp /></button>
        <button title="delete" onClick={() => editLayer(layer.id, (l) => { l.masks.splice(index, 1); })}><L.X /></button>
      </div>
      {open ? (
        <div className="mask-b">
          <SelectProp id={`m${index}.$mode`} label="Mode" value={mask.mode} options={[['alpha', 'alpha'], ['luminance', 'luminance']]} onChange={(v) => em((m) => { m.mode = v as any; })} />
          <BoolProp id={`m${index}.$invert`} label="Invert" value={mask.invert} onChange={(v) => em((m) => { m.invert = v; })} />
          <NumProp id={`m${index}.$feather`} label="Feather" value={mask.feather} step={1} min={0} onChange={(v) => em((m) => { m.feather = Math.max(0, v); }, `${mask.id}.feather`)} />
          <SelectProp id={`m${index}.$gen`} label="Source" value={mask.gen} options={MASK_GENS.map((g) => [g.id, g.name])} onChange={(v) => em((m) => { m.gen = v; m.params = defaults(getGen(v)!.params); })} />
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
        <NumProp id="out.duration" label="Duration" value={p.duration} step={0.01} min={0.1} onChange={(v) => ep((d) => { d.duration = v; }, 'dur')} />
        <PlainProp id="out.background" label="Background"><input type="color" value={p.background.slice(0, 7)} onChange={(e) => ep((d) => { d.background = e.target.value; }, 'bg')} /></PlainProp>
        <PlainProp id="out.audio" label="Audio"><span className="mono">{p.audio}</span></PlainProp>
      </Section>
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
        <b>Keys:</b> Space play · ←/→ frame · Shift+←/→ beat · [ ] section · Ctrl+Z/Y · Del · Ctrl+D duplicate · S split · N nest into a composition · M marker · I/O range · L loop · T tap tempo · A auto-key · Esc leaves a composition
        <br />
        <b>Media:</b> drag footage / compositions from the Media panel onto a track — onto a track edge (or below the tracks) for a new track; Alt+drop on a clip replaces its source.
      </div>
    </div>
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
        <div className="hint">Focus filters the timeline to these layers; playback, audio, lyrics and the storyboard are unchanged and other groups keep playing. Drag the group bar to move all members; drag it up/down to change row.</div>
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
        {item && !item.remote ? <div className="src-path" title="path relative to the project folder">{item.src}</div> : null}
        <div className="dim">{comp ? `composition · ${comp.duration.toFixed(2)}s · ${comp.layers.length} clips` : item ? `${item.kind} · ${item.width}×${item.height}${item.kind === 'video' ? ` · ${item.duration.toFixed(2)}s` : ''}${item.remote ? ' · streamed' : ''}${item.outside ? ' · outside the media folders' : ''}` : 'not in the project media'}</div>
        <div className="btns">
          <MediaPick value={value} onPick={relink} title="relink this clip to other media (timing, transform, keys and masks stay)"
            opts={[...(missing && value ? [{ value, label: `${value} (missing)` }] : []), ...footageOpts(media, comps, 'any', (id) => canPlace({ kind: 'comp', id }))]} />
          {comp ? <button onClick={() => openComp(comp.id, layer)} title="edit the composition (dbl-click the clip)"><L.SquareStack /> Open</button> : null}
        </div>
      </div>
    </div>
  );
};

/** move a clip to another track of its composition */
const TrackPick: React.FC<{ layer: Layer }> = ({ layer }) => {
  const tracks = useStore((s) => containerOf(s.project, s.comp).tracks);
  return <SelectProp id="l.track" label="Track" value={layer.track ?? ''} options={[...tracks].reverse().map((t) => [t.id, `${t.name}${t.hidden ? ' (hidden)' : ''}`])}
    onChange={(v) => editLayer(layer.id, (l) => { l.track = v; })} />;
};

/** settings of the open composition (nothing selected while a comp is open) */
const CompPanel: React.FC<{ id: string }> = ({ id }) => {
  const c = useStore((s) => s.project.comps?.find((x) => x.id === id));
  const project = useStore((s) => s.project);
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
        <NumProp id="c.duration" label="Duration" value={c.duration} step={0.01} min={0.1} onChange={(v) => ec((d) => { d.duration = Math.max(0.1, v); }, `${id}.dur`)} />
        <Prop id="c.background" label="Background" hint="fill behind the comp's clips; off = transparent (what's below shows through)" wide
          nudge={(dir) => { if (!!c.background !== dir > 0) ec((d) => { if (dir > 0) d.background = '#000000'; else delete d.background; }); }}>
          <span className="btns">
            <input type="checkbox" checked={!!c.background} onChange={(e) => ec((d) => { if (e.target.checked) d.background = '#000000'; else delete d.background; })} />
            {c.background ? <input type="color" value={c.background.slice(0, 7)} onChange={(e) => ec((d) => { d.background = e.target.value; }, `${id}.bg`)} /> : <span className="dim">transparent</span>}
          </span>
        </Prop>
        <NumProp id="c.audition" label="Audition at" hint="song time this comp's 0 lines up with while you edit it on its own (audio, beat grid, audio-reactive params). Placed in a timeline, it follows the song wherever it plays."
          value={aud} step={0.01} min={0} onChange={(v) => ec((d) => { d.audition = Math.max(0, v); }, `${id}.aud`)}
          more={typeof c.audition === 'number' ? <button onClick={() => ec((d) => { delete d.audition; })} title="back to: where it's first used">auto</button> : <span className="dim">auto · first use</span>} />
        <PlainProp id="c.tracks" label="Tracks"><span>{c.tracks.length} · {c.layers.length} clips</span></PlainProp>
        <PlainProp id="c.used" label="Used"><span>{uses.length}× {uses.length ? <span className="dim">({uses.map((u) => fmtTime(u.layer.start)).slice(0, 4).join(', ')}{uses.length > 4 ? '…' : ''})</span> : null}</span></PlainProp>
        <div className="btns" style={{ marginTop: 8 }}>
          <button onClick={() => exitComp()}><L.ArrowLeft /> Back out <i className="dim">Esc</i></button>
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
        {open ? <L.ChevronDown /> : <L.ChevronRight />} Settings <span className="dim">{opts.interp} · {opts.flowSide}px · {opts.iters} it{opts.model === 'small' ? ' · small' : ''}{test ? ` · test ${test}s` : ''}</span>
      </div>
      {open || filtering ? (
        <>
          <div className="flow-presets">
            {Object.keys(FLOW_PRESETS).map((k) => <button key={k} onClick={() => set({ ...opts, ...FLOW_PRESETS[k] })} title={JSON.stringify(FLOW_PRESETS[k])}>{k}</button>)}
            <button onClick={() => set({ ...FLOW_DEFAULTS })} title="back to the defaults">Reset</button>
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
      {item.remote ? <div className="hint">Streamed clip — download it first (storyboard) to compute flow.</div> : busy ? (
        <>
          <div className="flow-st">{job!.state === 'queued' ? 'queued…' : `computing ×${job!.meta.factor} · ${fmt(job!.meta.from)}–${job!.meta.to === null ? 'end' : fmt(job!.meta.to)}s · ${job!.done}/${job!.total || '?'} frames${job!.etaMs !== null ? ` · ${Math.ceil(job!.etaMs / 60000)} min left` : ''}`}</div>
          <div className="mp-scan-bar"><span style={{ width: `${pct ?? 0}%` }} /></div>
          <div className="btns"><button onClick={() => void cancelJob(job!.id)} title="stop this job (the half-written video is removed; the clip keeps its previous flow copy)"><L.X /> Cancel</button></div>
        </>
      ) : (
        <>
          <div className="flow-st">
            {have ? <>flow ×{have} · source {fmt(item.flow!.from ?? 0)}–{fmt(item.flow!.to ?? item.duration)}s{item.flow!.params ? <span className="dim" title={JSON.stringify(item.flow!.params)}> · {String(item.flow!.params.interp)} {String(item.flow!.params.flow_side)}px {String(item.flow!.params.iters)}it</span> : null}</> : <span className="dim">no flow computed for this clip</span>}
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
              title={`RAFT optical flow over source ${fmt(range.from)}–${fmt(range.to)}s only (what the flow-enabled clips of this footage use, ± ${FLOW_HANDLE}s), ${want - 1} in-between frame(s) per frame. Offset / speed / loop stay as they are.`}>
              {ok ? <><L.RefreshCw /> Recompute</> : <><L.Waves /> Compute flow ×{want}</>} <span className="dim">{fmt(range.from)}–{fmt(range.to)}s</span>
            </button>
            {[2, 4, 8].filter((f) => f !== want).map((f) => <button key={f} onClick={() => go(f)} title={`compute ×${f} instead (same range)`}>×{f}</button>)}
          </div>
          <FlowSettings opts={opts} set={setOpts} test={test} setTest={setTest} />
          {!on && have ? <div className="hint">Tick <b>Optical flow</b> to play the interpolated copy.</div> : null}
          {on && !covered ? <div className="hint">Plays the original frames until the flow covers what this clip shows.</div> : null}
        </>
      )}
      {job?.state === 'error' && !busy ? <div className="hint err">{job.error}</div> : null}
      {err ? <div className="hint err">{err}</div> : null}
    </div>
  );
};

const GRADE_KEYS = GRADE_PARAMS.map((d) => d.key);
/** does the clip carry a (non-neutral) grade? (static values; keyframed ones count as graded) */
const layerGraded = (l: Layer) => GRADE_KEYS.some((k) => l.params[k] !== undefined && k !== 'gBypass')
  && (GRADE_KEYS.some((k) => isAnimated(l.params[k])) || !!gradeSpec(Object.fromEntries(GRADE_PARAMS.map((d) => [d.key, l.params[d.key] ?? d.default]))));

/** Color section header: starting looks, reset, copy the grade to the other selected clips */
const GradeBox: React.FC<{ layer: Layer }> = ({ layer }) => {
  const multi = useStore((s) => s.sel.layerIds?.filter((id) => id !== layer.id) ?? []);
  const apply = (fn: (p: Record<string, any>) => void) => editLayer(layer.id, (l) => fn(l.params as any));
  const clear = (p: Record<string, any>) => { for (const k of GRADE_KEYS) delete p[k]; };
  return (
    <div className="gradebox">
      <select value="" onChange={(e) => { const pr = GRADE_PRESETS[e.target.value]; if (pr) apply((p) => { clear(p); Object.assign(p, pr); }); }} title="start from a look (replaces this clip's grade; tweak from there)">
        <option value="">Look…</option>
        {Object.keys(GRADE_PRESETS).map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
      <button onClick={() => apply(clear)} title="back to neutral (removes the grade)">Reset</button>
      {multi.length ? (
        <button onClick={() => {
          const src = Object.fromEntries(GRADE_KEYS.filter((k) => layer.params[k] !== undefined).map((k) => [k, JSON.parse(JSON.stringify(layer.params[k]))]));
          store.edit((p) => {
            for (const l of (containerOf(p, store.state.comp) as Draft<Container>).layers) {
              if (!multi.includes(l.id)) continue;
              for (const k of GRADE_KEYS) delete (l.params as any)[k];
              Object.assign(l.params, src);
            }
          });
        }} title="copy this grade to the other selected clips">Copy to {multi.length} selected</button>
      ) : null}
    </div>
  );
};
