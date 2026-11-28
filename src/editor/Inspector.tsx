import * as L from 'lucide-react';
import React, { useMemo, useState, useSyncExternalStore } from 'react';
import type { Draft } from 'immer';
import { CAMERA_PARAMS, COMMON_PARAMS, COMP_PARAMS, GRADE_PARAMS, GRADE_PRESETS, gradeSpec, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS } from '../comp/common';
import { auditionOf, compUses, containerOf, FLOW_HANDLE, flowCovers, flowRange, flowWindow, type Container } from '../core/timeline';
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
import { fmtTime, store, useStore, useTime } from './store';
import { TempoPanel } from './TempoPanel';
import { computeFlow, flowFactor } from './flowActions';
import { editGroup, groupSpan, setMembersEnabled, ungroup } from './groups';
import { MediaPick, footageOpts } from './MediaPick';
import { TransitionPanel, TransSummary } from './TransitionPanel';
import { FacePanel } from './FacePanel';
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

const Section: React.FC<{ title: string; children: React.ReactNode; defaultOpen?: boolean; right?: React.ReactNode }> = ({ title, children, defaultOpen = true, right }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`isec ${open ? 'open' : ''}`}>
      <div className="isec-h" onClick={() => setOpen(!open)}>
        <span>{open ? <L.ChevronDown /> : <L.ChevronRight />} {title}</span>
        <span onClick={(e) => e.stopPropagation()}>{right}</span>
      </div>
      {open ? <div className="isec-b">{children}</div> : null}
    </div>
  );
};

export const Inspector: React.FC = () => {
  const sel = useStore((s) => s.sel);
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.sel.layerId));
  const comp = useStore((s) => s.comp);
  if (sel.section !== undefined && !comp) return <TempoPanel index={sel.section} />;
  if (sel.groupId) return <GroupPanel id={sel.groupId} />;
  if (sel.trans) return <TransitionPanel id={sel.trans} />;
  if (!layer) return comp ? <CompPanel id={comp} /> : <ProjectPanel />;
  return <LayerInspector layer={layer} />;
};

function editLayer(id: string, fn: (l: Draft<Layer>) => void, merge?: string) {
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
  const typeDefs: ParamDef[] = layer.kind === 'gen' ? [...(gen?.params ?? []), ...TRAIL_PARAMS] : layer.kind === 'video' ? VIDEO_PARAMS : layer.kind === 'comp' ? COMP_PARAMS : MEDIA_PARAMS;
  // skeleton bone groups go last (there can be many)
  const groups = useMemo(() => {
    const g = groupBy([...typeDefs, ...COMMON_PARAMS, ...GRADE_PARAMS].filter((d) => !d.hidden));
    return [...g.filter(([k]) => !k.startsWith('Bone')), ...g.filter(([k]) => k.startsWith('Bone'))];
  }, [layer.kind, layer.gen, gen]);
  const sceneErr = isSceneId(layer.gen) ? sceneError(layer.gen) : undefined;
  const rigErr = isRigId(layer.gen) ? rigError(layer.gen) : undefined;
  const rig = isRigId(layer.gen) ? rigInfo(layer.gen) : undefined;
  const setParam = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editLayer(layer.id, (l) => {
      if (v === undefined) delete l.params[key];
      else l.params[key] = v as any;
    }, merge);

  const num = (key: 'start' | 'end' | 'fadeIn' | 'fadeOut', step = 0.01) => (
    <input type="number" step={step} value={+layer[key].toFixed(3)} onChange={(e) => editLayer(layer.id, (l) => { l[key] = Math.max(0, Number(e.target.value)); }, `${layer.id}.${key}`)} />
  );

  return (
    <div className="inspector">
      <div className="ih">
        <input className="name" value={layer.name} onChange={(e) => editLayer(layer.id, (l) => { l.name = e.target.value; }, `${layer.id}.name`)} />
        <span className="tag">{layer.kind === 'gen' ? gen?.name : layer.kind === 'comp' ? 'composition' : layer.kind}</span>
      </div>
      {layer.kind !== 'gen' ? <SourcePanel layer={layer} /> : null}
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
      {layer.gen === 'face' ? <FacePanel layer={layer} key={`face${assetVer}`} onPick={(n) => editLayer(layer.id, (l) => { l.params.face = n; })} /> : null}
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
      <Section title="Timing & blend">
        <div className="grid2">
          <label>Start</label>{num('start')}
          <label>End</label>{num('end')}
          <label>Fade in</label>{num('fadeIn')}
          <label>Fade out</label>{num('fadeOut')}
          <label>Blend</label>
          <select value={layer.blend} onChange={(e) => editLayer(layer.id, (l) => { l.blend = e.target.value as any; })}>
            {BLEND_MODES.map((b) => <option key={b}>{b}</option>)}
          </select>
          <label title="only show where the layer directly below has pixels (Photoshop clipping mask)">Clip to below</label>
          <input type="checkbox" checked={!!layer.clipBelow} onChange={(e) => editLayer(layer.id, (l) => { l.clipBelow = e.target.checked; })} />
          <label title="clip on / off (the track's eye hides the whole track)">Enabled</label>
          <input type="checkbox" checked={layer.enabled} onChange={(e) => editLayer(layer.id, (l) => { l.enabled = e.target.checked; })} />
          <label>Track</label>
          <TrackPick layer={layer} />
        </div>
        <TransSummary layer={layer} />
      </Section>
      {groups.map(([g, defs]) => (
        <Section key={g} title={g} defaultOpen={g !== 'Look' && g !== 'Tint' && g !== '3D' && !g.startsWith('Bone') && !g.startsWith('Color')}
          right={g === 'Color' && layerGraded(layer) ? <span className="tag graded" title="this clip has a colour grade">graded</span> : undefined}>
          {g === 'Color' ? <GradeBox layer={layer} /> : null}
          {defs.map((d) => (
            <React.Fragment key={d.key}>
              <ParamField def={d} raw={layer.params[d.key]} onChange={setParam(d.key)} mergeKey={`${layer.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />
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
  return (
    <Section title="Mesh deform">
      <div className="grid2">
        <label>Source</label>
        <select value={src} onChange={(e) => editLayer(layer.id, (l) => { l.params.src = e.target.value; })}>
          <option value="">choose…</option>
          <optgroup label="Images">
            {media.filter((m) => m.kind === 'image').map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
          </optgroup>
          <optgroup label="Layer (precompose)">
            {layers.filter((l) => l.id !== layer.id && l.kind === 'gen').map((l) => <option key={l.id} value={LAYER_SRC + l.id}>{l.name}</option>)}
          </optgroup>
        </select>
        {ok ? (<><label>Mesh</label><span className="dim">{ctx.mesh.pts.length} points · {ctx.mesh.tris.length} triangles · {keys} deform keys</span></>) : null}
      </div>
      <div className="mesh-modes">
        <button className={mode === 'off' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'off' })}>Off</button>
        <button className={mode === 'mesh' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'mesh' })} title="edit the rest mesh on the player"><L.Pencil /> Mesh</button>
        <button className={mode === 'animate' ? 'on' : ''} onClick={() => store.set({ meshEdit: 'animate' })} title="drag points on the player to key the deform at the playhead"><L.Play /> Animate</button>
      </div>
      {mode === 'mesh' ? <div className="hint">On the player: click to add a point · drag to move · Alt+click / right-click to delete. Put points along what should bend (e.g. a cape) and pin the parts that must stay (a row of points along the body edge). Triangles rebuild automatically; existing deform keys are carried over.</div> : null}
      {mode === 'animate' ? (
        <>
          <div className="grid2">
            <label title="drag falloff: points within this distance (source px) follow, softly">Radius</label>
            <div className="num">
              <input type="range" min={0} max={800} step={5} value={radius} onChange={(e) => store.set({ meshRadius: Number(e.target.value) })} />
              <input type="number" step={5} value={radius} onChange={(e) => store.set({ meshRadius: Math.max(0, Number(e.target.value)) })} />
            </div>
          </div>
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
  const open = useStore((s) => s.sel.maskId === mask.id);
  const em = (fn: (m: Draft<Mask>) => void, merge?: string) =>
    editLayer(layer.id, (l) => { const m = l.masks.find((x) => x.id === mask.id); if (m) fn(m); }, merge);
  return (
    <div className={`mask ${open ? 'open' : ''}`}>
      <div className="mask-h">
        <input type="checkbox" checked={mask.enabled} onChange={(e) => em((m) => { m.enabled = e.target.checked; })} title="enabled" />
        <span className="mname" onClick={() => store.set({ sel: { layerId: layer.id, maskId: open ? undefined : mask.id } })}>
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
          <div className="grid2">
            <label>Mode</label>
            <select value={mask.mode} onChange={(e) => em((m) => { m.mode = e.target.value as any; })}>
              <option value="alpha">alpha</option><option value="luminance">luminance</option>
            </select>
            <label>Invert</label>
            <input type="checkbox" checked={mask.invert} onChange={(e) => em((m) => { m.invert = e.target.checked; })} />
            <label>Feather</label>
            <input type="number" min={0} step={1} value={mask.feather} onChange={(e) => em((m) => { m.feather = Math.max(0, Number(e.target.value)); }, `${mask.id}.feather`)} />
            <label>Source</label>
            <select value={mask.gen} onChange={(e) => em((m) => { m.gen = e.target.value; m.params = defaults(getGen(e.target.value)!.params); })}>
              {MASK_GENS.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          {gen?.params.map((d) => (
            <ParamField
              key={d.key}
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
      <div className="ih"><input className="name" value={p.name} onChange={(e) => ep((d) => { d.name = e.target.value; }, 'name')} /><span className="tag">project</span></div>
      <Section title="Output">
        <div className="grid2">
          <label>Size</label>
          <select value={`${p.width}x${p.height}`} onChange={(e) => { const [w, h] = e.target.value.split('x').map(Number); ep((d) => { d.width = w; d.height = h; }); }}>
            {['1920x1080', '3840x2160', '1080x1920', '1080x1080', '1280x720'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <label>FPS</label>
          <select value={p.fps} onChange={(e) => ep((d) => { d.fps = Number(e.target.value); })}>
            {[24, 25, 30, 50, 60].map((f) => <option key={f}>{f}</option>)}
          </select>
          <label>Duration</label>
          <input type="number" step={0.01} value={p.duration} onChange={(e) => ep((d) => { d.duration = Number(e.target.value); }, 'dur')} />
          <label>Background</label>
          <input type="color" value={p.background.slice(0, 7)} onChange={(e) => ep((d) => { d.background = e.target.value; }, 'bg')} />
          <label>Audio</label>
          <span className="mono">{p.audio}</span>
        </div>
      </Section>
      {groupBy(CAMERA_PARAMS).map(([g, defs]) => (
        <Section key={g} title={g} defaultOpen={g === 'Camera'}>
          {g === 'Camera' ? <div className="hint">Keyframe <i>Pan X</i> to truck around the subject. Each layer's <i>Parallax depth</i> (3D group) sets how it slides: at the <i>Focus depth</i> it stays put, behind it slides with the camera, in front slides against it.</div> : null}
          {defs.map((d) => (
            <ParamField
              key={d.key}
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
      <Section title={`Markers (${p.markers.length})`}>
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
      <div className="ih">
        <input className="name" value={g.name} onChange={(e) => editGroup(id, (x) => { x.name = e.target.value; }, `${id}.name`)} />
        <input type="color" value={g.color ?? '#e0a040'} onChange={(e) => editGroup(id, (x) => { x.color = e.target.value; }, `${id}.color`)} />
        <span className="tag">group</span>
      </div>
      <Section title="Group">
        <div className="grid2">
          <label>Span</label><span>{sp ? `${fmtTime(sp.a)} → ${fmtTime(sp.b)} (${(sp.b - sp.a).toFixed(2)}s)` : '—'}</span>
          <label>Row</label>
          <input type="number" min={1} step={1} value={(g.row ?? 0) + 1} onChange={(e) => editGroup(id, (x) => { x.row = Math.max(0, Math.round(Number(e.target.value)) - 1); })} />
        </div>
        <div className="btns" style={{ marginTop: 8 }}>
          <button className={focused ? 'accent' : ''} onClick={() => store.set({ focusGroup: focused ? null : id })}>{focused ? <><L.ArrowLeft /> Leave focus</> : <><L.Focus /> Focus</>}</button>
          <button onClick={() => editGroup(id, (x) => { x.collapsed = !x.collapsed; })}>{g.collapsed ? <><L.ChevronRight /> Expand</> : <><L.ChevronDown /> Collapse</>}</button>
          {sp ? <button onClick={() => store.loopRange(sp.a, sp.b)}><L.Repeat /> Loop</button> : null}
          <button onClick={() => setMembersEnabled(id, !members.some((l) => l.enabled))}>{members.some((l) => l.enabled) ? 'Hide all' : 'Show all'}</button>
          <button onClick={() => ungroup(id)}>Ungroup</button>
        </div>
        <div className="hint">Focus filters the timeline to these layers; playback, audio, lyrics and the storyboard are unchanged and other groups keep playing. Drag the group bar to move all members; drag it up/down to change row.</div>
      </Section>
      <Section title={`Layers (${members.length})`}>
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
const SourcePanel: React.FC<{ layer: Layer }> = ({ layer }) => {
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
        <div className="src-name">{comp ? comp.name : layer.media ?? '—'}{missing ? <span className="warn"> · missing</span> : null}</div>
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
  return (
    <select value={layer.track ?? ''} onChange={(e) => editLayer(layer.id, (l) => { l.track = e.target.value; })}>
      {[...tracks].reverse().map((t) => <option key={t.id} value={t.id}>{t.name}{t.hidden ? ' (hidden)' : ''}</option>)}
    </select>
  );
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
      <div className="ih">
        <input className="name" value={c.name} onChange={(e) => renameComp(id, e.target.value)} />
        <span className="tag">composition</span>
      </div>
      <Section title="Composition">
        <div className="grid2">
          <label>Duration</label>
          <input type="number" step={0.01} min={0.1} value={c.duration} onChange={(e) => ec((d) => { d.duration = Math.max(0.1, Number(e.target.value)); }, `${id}.dur`)} />
          <label title="fill behind the comp's clips; off = transparent (what's below shows through)">Background</label>
          <span className="btns">
            <input type="checkbox" checked={!!c.background} onChange={(e) => ec((d) => { if (e.target.checked) d.background = '#000000'; else delete d.background; })} />
            {c.background ? <input type="color" value={c.background.slice(0, 7)} onChange={(e) => ec((d) => { d.background = e.target.value; }, `${id}.bg`)} /> : <span className="dim">transparent</span>}
          </span>
          <label title="song time this comp's 0 lines up with while you edit it on its own (audio, beat grid, audio-reactive params). Placed in a timeline, it follows the song wherever it plays.">Audition at</label>
          <span className="btns">
            <input type="number" step={0.01} min={0} value={+aud.toFixed(3)} onChange={(e) => ec((d) => { d.audition = Math.max(0, Number(e.target.value)); }, `${id}.aud`)} />
            {typeof c.audition === 'number' ? <button onClick={() => ec((d) => { delete d.audition; })} title="back to: where it's first used">auto</button> : <span className="dim">auto · first use</span>}
          </span>
          <label>Tracks</label><span>{c.tracks.length} · {c.layers.length} clips</span>
          <label>Used</label><span>{uses.length}× {uses.length ? <span className="dim">({uses.map((u) => fmtTime(u.layer.start)).slice(0, 4).join(', ')}{uses.length > 4 ? '…' : ''})</span> : null}</span>
        </div>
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
const FlowBox: React.FC<{ layer: Layer }> = ({ layer }) => {
  const item = useStore((s) => s.media.find((m) => m.id === layer.media));
  const jobs = useStore((s) => s.flowJobs);
  const project = useStore((s) => s.project);
  const [err, setErr] = useState('');
  if (!item || item.kind !== 'video') return null;
  const on = layer.params.flow === true;
  const speed = typeof layer.params.speed === 'number' ? layer.params.speed : 1;
  const fps = project.fps;
  const need = flowFactor(speed, item.fps, fps);
  // not needed at this speed (still allowed: ×2 smooths small judder)
  const want = Math.max(2, need);
  const have = item.flow?.factor ?? 0;
  const covered = flowCovers(item.flow, layer, item);
  const range = flowRange(project, item, layer);
  const win = flowWindow(layer, item);
  const job = [...jobs].reverse().find((j) => j.media === item.id && (j.state === 'queued' || j.state === 'running' || j.state === 'error'));
  const busy = job && (job.state === 'queued' || job.state === 'running');
  const pct = job?.total ? Math.round((job.done / job.total) * 100) : null;
  const go = (factor: number) => { setErr(''); computeFlow(item.id, factor, range, true).catch((e) => setErr(String(e?.message ?? e))); };
  const ok = !!have && covered && have >= want;
  const fmt = (v: number) => v.toFixed(2);
  return (
    <div className={`flowbox ${on ? 'on' : ''}`}>
      {item.remote ? <div className="hint">Streamed clip — download it first (storyboard) to compute flow.</div> : busy ? (
        <>
          <div className="flow-st">{job!.state === 'queued' ? 'queued…' : `computing ×${job!.factor} · ${fmt(job!.from)}–${job!.to === null ? 'end' : fmt(job!.to)}s · ${job!.done}/${job!.total || '?'} frames`}</div>
          <div className="mp-scan-bar"><span style={{ width: `${pct ?? 0}%` }} /></div>
        </>
      ) : (
        <>
          <div className="flow-st">
            {have ? <>flow ×{have} · source {fmt(item.flow!.from ?? 0)}–{fmt(item.flow!.to ?? item.duration)}s</> : <span className="dim">no flow computed for this clip</span>}
            {have && !covered ? <span className="warn"> · this clip uses {fmt(win.from)}–{fmt(win.to)}s, outside it</span> : null}
            {have && covered && have < want ? <span className="warn"> · speed {speed} wants ×{want}</span> : null}
          </div>
          <div className="hint">
            {need === 1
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
