// 3D stage: a Blender scene (.blend in the project) drawn through one of its cameras, with a timeline to scrub or play through
// its frames. Blender reads the file on the server; the page draws it (src/render/scene3d.ts). Layout: header (file, transport,
// camera) · viewport | side (scene, cameras, shots, lights) · timeline (ruler, shot markers, the looking camera's keys).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  activeCamera, aspectOf, cameraAt, cameraIndexes, frameCount, frameLabel, hasBoundCameras, timeOf, type BlenderScene,
} from '../../core/blenderScene';
import { Scene3D, THICKNESS, type By } from '../../render/scene3d';
import { useClickOutside } from '../AddMenu';
import { Splitter, usePersistedSize } from '../Resizer';
import { FreeOverlay, FreePanel, useFreeInput } from './FreeCam';
import { attachFreeKeys, freeKey, toggleFree } from './free';
import { from3d } from '../script/from3d';
import { store, useStore } from '../store';
import { useSetting } from '../settingsStore';
import { tip } from '../Tooltip';
import { setLook, toggleLook, closeScene, commitRange, copyRange, enter, jumpMarker, lookingCamera, markerFrames, openFile, pickCamera, refreshFiles, s3, setFrame, setRange, shotRange, snapFrames, step, stop, togglePlay, useS3 } from './state';
import './scene3d.css';
import { wheelZoom } from '../wheelZoom';

const cssVar = (n: string, d: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
const fileName = (f: string) => f.split('/').pop() ?? f;
const sizeLabel = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

// ---- viewport ---------------------------------------------------------------------------------------------------------

const Viewport: React.FC<{ scene: BlenderScene }> = ({ scene }) => {
  const base = useS3((s) => s.base);
  const frame = useS3((s) => s.frame);
  const camera = useS3((s) => s.camera);
  const shadows = useS3((s) => s.shadows);
  const look = useS3((s) => s.look);
  const free = useS3((s) => s.free);
  const freeCam = useS3((s) => s.cam);
  const flying = useS3((s) => s.flying);
  const wrap = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const gpu = useRef<Scene3D | null>(null);
  const [ready, setReady] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [fail, setFail] = useState<string | null>(null);
  // the depth maps' quality (Settings → Stages → 3D): a change makes a new renderer, which loads the scene again
  const shadowMap = useSetting('3d.shadowMap'), ao = useSetting('3d.ao');
  const [made, setMade] = useState(0);
  const info = scene.meta.scene;
  const aspect = aspectOf(info);
  useFreeInput(wrap, holder, aspect);

  // the renderer owns its canvas (a lost context cannot be asked for again from the same element)
  useLayoutEffect(() => {
    const cv = document.createElement('canvas');
    cv.className = 's3-canvas';
    holder.current!.appendChild(cv);
    try { gpu.current = new Scene3D(cv, { shadowMap, ao }); setFail(null); } catch (e: any) { setFail(String(e?.message ?? e)); }
    setReady(0);
    setMade((n) => n + 1);
    const lost = (e: Event) => { e.preventDefault(); setFail('The graphics context was lost. Reload the page.'); };
    cv.addEventListener('webglcontextlost', lost);
    return () => { cv.removeEventListener('webglcontextlost', lost); gpu.current?.dispose(); gpu.current = null; cv.remove(); };
  }, [shadowMap, ao]);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const g = gpu.current;
    if (!g) return;
    const ac = new AbortController();
    g.load(scene, base, ac.signal).then(() => { if (!ac.signal.aborted) setReady((n) => n + 1); }, (e) => { if (!ac.signal.aborted) setFail(String(e?.message ?? e)); });
    return () => ac.abort();
  }, [scene, base, made]);

  // the picture fits the camera's frame inside the box
  const fit = (() => {
    const w = Math.max(1, box.w - 24), h = Math.max(1, box.h - 42); // the view's padding
    return w / h > aspect ? { w: Math.floor(h * aspect), h: Math.floor(h) } : { w: Math.floor(w), h: Math.floor(w / aspect) };
  })();

  useLayoutEffect(() => {
    const g = gpu.current;
    if (!g || !ready || fit.w < 8) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = g.canvas;
    const W = Math.round(fit.w * dpr), H = Math.round(fit.h * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    cv.style.width = `${fit.w}px`;
    cv.style.height = `${fit.h}px`;
    try { g.draw({ frame, camera, shadows, look, free: free && freeCam ? freeCam : undefined }); } catch (e: any) { setFail(String(e?.message ?? e)); }
  }, [ready, frame, camera, shadows, look, free, freeCam, fit.w, fit.h]);

  const looking = lookingCamera({ ...s3.get(), frame, camera, scene });
  const cam = looking === null ? null : cameraAt(scene, looking, frame);
  return (
    <div className={`s3-view ${free ? 'free' : ''} ${flying ? 'flying' : ''}`} ref={wrap}>
      <div className="s3-holder" ref={holder} style={{ width: fit.w, height: fit.h }} />
      {free ? <div className="s3-overlay-holder" style={{ width: fit.w, height: fit.h }}><FreeOverlay scene={scene} w={fit.w} h={fit.h} /></div> : null}
      {free ? <FreePanel aspect={aspect} /> : null}
      {fail ? <div className="s3-fail"><L.TriangleAlert /> {fail}</div> : null}
      {looking === null && !free ? <div className="s3-fail"><L.VideoOff /> This scene has no camera. Press V for a free camera.</div> : null}
      <div className="s3-hud" style={{ width: fit.w }}>
        {free ? <span className="freehud"><L.Drone /> Free camera</span> : <span><L.Video /> {looking === null ? '—' : scene.meta.objects[looking].name}</span>}
        {free && freeCam ? <span>{freeCam.lens.toFixed(1)} mm</span> : cam ? <span>{cam.type === 'ORTHO' ? `ortho ${cam.ortho.toFixed(2)}` : `${cam.lens.toFixed(1)} mm`}</span> : null}
        <span className="grow" />
        <span>{info.width}×{info.height}</span>
        <span>frame {frame}</span>
      </div>
    </div>
  );
};

// ---- header -----------------------------------------------------------------------------------------------------------

/** the .blend: an icon (its name is the tooltip) that opens the project's Blender files to switch to another */
const FileMenu: React.FC = () => {
  const files = useS3((s) => s.files);
  const file = useS3((s) => s.file);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const ref = useClickOutside(!!at, () => setAt(null));
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (at) { setAt(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ left: r.left, top: r.bottom + 4 });
    void refreshFiles();
  };
  const pick = (f: string | null) => { setAt(null); if (f === null) closeScene(); else if (f !== file) void openFile(f); };
  return (
    <span className="s3-filemenu" ref={ref}>
      <button className={`dw-tb s3-file ${at ? 'on' : ''}`} onClick={toggle}
        {...tip(file ? fileName(file) : files.length ? 'Pick a Blender file' : 'No .blend files in the project', file ? 'The Blender file shown. Click to switch to another' : undefined)}>
        <L.Box /><L.ChevronDown className="caret" />
      </button>
      {at ? (
        <div className="popover ctxmenu s3-filepop" style={{ left: at.left, top: at.top, maxHeight: window.innerHeight - at.top - 8 }} onContextMenu={(e) => e.preventDefault()}>
          <div className="cat">Blender files</div>
          {files.map((f) => (
            <button key={f.file} className={f.file === file ? 'on' : ''} onClick={() => pick(f.file)} title={f.file}>
              {f.file === file ? <L.Check /> : <L.Box />} <span>{f.file}</span><i>{sizeLabel(f.size)}</i>
            </button>
          ))}
          {!files.length ? <div className="dim s3-nofiles">No .blend files in the project.</div> : null}
          {file ? (<><div className="sep" /><button onClick={() => pick(null)}><L.X /> Close the scene</button></>) : null}
        </div>
      ) : null}
    </span>
  );
};

type LookKey = 'shaded' | 'light' | 'outline' | 'wire' | 'random';
/** the look's switches: key, icon, name, what it does, shortcut */
const LOOKS: [LookKey, React.ReactNode, string, string, string][] = [
  ['shaded', <L.Contrast />, 'Shaded', 'Off: each material’s colour as it is, no shading at all. On: surfaces are shaded (with Light off, by a soft light from the camera)', 'Z'],
  ['light', <L.Lightbulb />, 'Light', 'The scene’s own lights and shadows (turns Shaded on). Off: no scene light', 'X'],
  ['outline', <L.PenLine />, 'Outline', 'An ink line round each object. The parts of one parent (a bookshelf’s boxes) count as one object', 'B'],
  ['wire', <L.Grid3x3 />, 'Wireframe', 'The meshes’ edges over the picture, where the surface is in view (a flat quad’s diagonal is not drawn)', 'W'],
  ['random', <L.Palette />, 'Random colours', 'A colour for each object instead of its materials’, to tell the objects apart', 'R'],
];


/** one of the look's switches; outline and random colours have a menu beside it (what they go by; the outline's thickness) */
const LookSwitch: React.FC<{ item: (typeof LOOKS)[number] }> = ({ item: [k, icon, name, text, key] }) => {
  const look = useS3((s) => s.look);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const ref = useClickOutside(!!at, () => setAt(null));
  const menu = k === 'outline' || k === 'random';
  const by = k === 'outline' ? look.outlineBy : look.randomBy;
  const pickBy = (v: By) => setLook(k === 'outline' ? { outlineBy: v } : { randomBy: v });
  const open = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (at) { setAt(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ left: r.left, top: r.bottom + 4 });
  };
  return (
    <span className={`s3-look ${menu ? 'has-menu' : ''}`} ref={ref}>
      <button className={`dw-tb ${look[k] ? 'on' : ''}`} onClick={() => toggleLook(k)} {...tip(name, text, key)}>{icon}</button>
      {menu ? <button className={`dw-tb s3-caret ${at ? 'on' : ''}`} onClick={open} {...tip(`${name} options`)}><L.ChevronDown className="caret" /></button> : null}
      {at ? (
        <div className="popover ctxmenu s3-lookpop" style={{ left: at.left, top: at.top }} onContextMenu={(e) => e.preventDefault()}>
          <div className="cat">{k === 'outline' ? 'One outline for each' : 'One colour for each'}</div>
          {(['group', 'object'] as const).map((v) => (
            <button key={v} className={by === v ? 'on' : ''} onClick={() => pickBy(v)}
              {...tip(v === 'group' ? 'Group' : 'Object', v === 'group' ? 'All the parts under one parent count as one: a bookshelf’s boxes and books are one' : 'Every mesh on its own')}>
              {by === v ? <L.Check /> : <span className="s3-nocheck" />} <span>{v === 'group' ? 'Group (a parent and its parts)' : 'Object (each mesh)'}</span>
            </button>
          ))}
          {k === 'outline' ? (
            <>
              <div className="sep" />
              <label className="s3-thick" {...tip('Thickness of the line')}>
                <span>Thickness</span>
                <input type="range" min={THICKNESS.min} max={THICKNESS.max} step={0.1} value={look.thickness} onChange={(e) => setLook({ thickness: Number(e.target.value) })} onDoubleClick={() => setLook({ thickness: 1 })} />
                <i>{look.thickness.toFixed(1)}</i>
              </label>
            </>
          ) : null}
        </div>
      ) : null}
    </span>
  );
};

const Header: React.FC = () => {
  const file = useS3((s) => s.file);
  const scene = useS3((s) => s.scene);
  const frame = useS3((s) => s.frame);
  const playing = useS3((s) => s.playing);
  const loop = useS3((s) => s.loop);
  const camera = useS3((s) => s.camera);
  const free = useS3((s) => s.free);
  const shadows = useS3((s) => s.shadows);
  const look = useS3((s) => s.look);
  const busy = useS3((s) => s.busy);
  const range = useS3((s) => s.range);
  const link = useS3((s) => s.link);
  const info = scene?.meta.scene;
  const cams = scene ? cameraIndexes(scene.meta) : [];
  const [edit, setEdit] = useState<string | null>(null);
  const looking = scene ? lookingCamera({ ...s3.get(), frame, camera }) : null;
  const commit = () => { if (edit !== null && edit.trim() !== '' && Number.isFinite(Number(edit))) setFrame(Number(edit)); setEdit(null); };
  return (
    <div className="dw-header s3-header">
      <FileMenu />
      <button className="dw-tb" disabled={!file || !!busy} onClick={() => file && void openFile(file, { frame })} {...tip('Read the file again', 'Blender reads it again when the file was saved since; otherwise the scene is shown as it was read')}><L.RefreshCw /></button>
      <span className="sep" />
      <button className="dw-tb" disabled={!scene} onClick={() => setFrame(info!.frameStart)} {...tip('To the first frame', undefined, 'Home')}><L.SkipBack /></button>
      <button className="dw-tb" disabled={!scene} onClick={() => jumpMarker(-1)} {...tip('Previous shot', 'The marker before the playhead', '↑')}><L.StepBack /></button>
      <button className={`dw-tb play ${playing ? 'on' : ''}`} disabled={!scene} onClick={togglePlay} {...tip('Play / pause', 'At the scene’s frame rate', 'Space')}>{playing ? <L.Pause /> : <L.Play />}</button>
      <button className="dw-tb" disabled={!scene} onClick={() => jumpMarker(1)} {...tip('Next shot', 'The marker after the playhead', '↓')}><L.StepForward /></button>
      <button className="dw-tb" disabled={!scene} onClick={() => setFrame(info!.frameEnd)} {...tip('To the last frame', undefined, 'End')}><L.SkipForward /></button>
      <button className={`dw-tb loop ${loop ? 'on' : ''}`} onClick={() => s3.set({ loop: !loop })} {...tip('Loop', 'Playing starts again from the first frame at the end', 'L')}><L.Repeat /></button>
      <span className="dw-pos">
        <span className="bars">{scene ? frameLabel(info!, frame) : '0:00+00'}</span>
        <span className="clock dim">
          frame{' '}
          {scene ? (
            <input className="s3-frame" value={edit ?? String(frame)} onFocus={(e) => { stop(); setEdit(String(frame)); e.currentTarget.select(); }} onChange={(e) => setEdit(e.target.value)}
              onBlur={commit} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { commit(); e.currentTarget.blur(); } else if (e.key === 'Escape') { setEdit(null); e.currentTarget.blur(); } }} />
          ) : '–'}{scene ? ` / ${info!.frameEnd}` : ''}
        </span>
      </span>
      <span className="sep" />
      <button className={`dw-tb ${free ? 'on' : ''}`} disabled={!scene} onClick={toggleFree} {...tip('Free camera', 'Fly a camera of your own through the scene instead of looking through one of its cameras: dolly, truck, pedestal, pan, tilt, arc and lens, with the numbers to set it exactly. Starts on the camera that is looking', 'V')}><L.Drone /></button>
      <label className="s3-cam" {...tip('The camera the picture is drawn through', scene && hasBoundCameras(scene.meta) ? 'Auto follows the cameras bound to the timeline markers' : 'Auto is the scene’s camera')}>
        <L.Video />
        <select disabled={!scene} value={camera ?? ''} onChange={(e) => pickCamera(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">Scene camera{scene && looking !== null && camera === null ? ` (${scene.meta.objects[looking].name})` : ''}</option>
          {cams.map((i) => <option key={i} value={i}>{scene!.meta.objects[i].name}</option>)}
        </select>
      </label>
      <span className="s3-shading">{LOOKS.map((it) => <LookSwitch key={it[0]} item={it} />)}</span>
      <button className={`dw-tb ${shadows && look.light ? 'on' : ''}`} disabled={!look.light} onClick={() => s3.set({ shadows: !shadows })} {...tip('Shadows and sky light', 'The strongest sun’s shadows, and the world’s light reaching only what can see the sky: a room is lit through its window', 'S')}><L.SunMoon /></button>
      <span className="sep" />
      <button className="dw-tb" disabled={!scene} onClick={() => setRange(shotRange(scene!, s3.get().frame))} {...tip('Range = the shot at the playhead', 'Or click a shot, or double-click the strip under the timeline’s ruler. Drag in the strip to mark any range; its edges stick to the markers (Alt: whole frames)')}><L.BetweenVerticalStart /></button>
      <button className="dw-tb" disabled={!range} onClick={() => setRange(null)} {...tip('Clear the range', undefined, 'Shift + I / O')}><L.X /></button>
      <button className={`dw-tb s3-copy ${range ? 'on' : ''}`} disabled={!range} onClick={() => void copyRange()}
        {...tip('Copy the range for the storyboard', 'Puts the range as JSON on the clipboard (the file, its frames, the camera). Paste it in the Script stage’s storyboard: a picture as long as the range, that can be cropped but not extended', '⌘C')}><L.ClipboardCopy /></button>
      {range && info ? <span className="dim s3-range">{range.a}–{range.b - 1} · {((range.b - range.a) / info.fps).toFixed(1)} s</span> : null}
      {link ? (
        <span className="s3-link" {...tip('Editing a storyboard picture', 'The range and camera you set here go into that picture. Clear the range to let go of it')}>
          <L.Clapperboard /> storyboard picture
          <button onClick={() => store.set({ mode: from3d.mode })}>Back to the storyboard</button>
        </span>
      ) : null}
      <span className="grow" />
      {busy ? <span className="dim s3-busy"><L.LoaderCircle className="s3-spin" /> {busy}</span> : null}
    </div>
  );
};

// ---- side -------------------------------------------------------------------------------------------------------------

const Side: React.FC<{ scene: BlenderScene }> = ({ scene }) => {
  const frame = useS3((s) => s.frame);
  const camera = useS3((s) => s.camera);
  const m = scene.meta, info = m.scene;
  const cams = cameraIndexes(m);
  const lights = m.objects.flatMap((o, i) => (o.kind === 'light' ? [i] : []));
  const looking = activeCamera(m, frame, camera);
  const markers = [...m.markers].sort((a, b) => a.frame - b.frame);
  const cur = [...markers].reverse().find((k) => k.frame <= frame);
  const moving = m.objects.filter((o) => o.frames > 1).length;
  const tris = m.objects.reduce((n, o) => n + (o.kind === 'mesh' && o.mesh !== undefined ? m.meshes[o.mesh].pos[1] / 9 : 0), 0);
  return (
    <div className="dw-side s3-side">
      <section>
        <h4><L.Box /> {fileName(m.source)}</h4>
        <div className="dim">Scene “{info.name}” · Blender {m.blender.replace(/ LTS$/, '')}</div>
        <div className="dim">{frameCount(info)} frames at {+info.fps.toFixed(3)} fps ({timeOf(info, info.frameEnd + 1).toFixed(1)} s) · {info.width}×{info.height}</div>
        <div className="dim">{m.objects.filter((o) => o.kind === 'mesh').length} objects · {Math.round(tris).toLocaleString()} triangles · {m.materials.length} materials · {moving} moving{m.meshes.some((x) => x.anim) ? ` · ${m.meshes.filter((x) => x.anim).length} deforming` : ''}</div>
        <div className="dim">{info.view}{info.exposure ? ` · exposure ${info.exposure > 0 ? '+' : ''}${info.exposure.toFixed(1)}` : ''} · drawn here with a preview shader, not {info.engine === 'CYCLES' ? 'Cycles' : 'Eevee'}</div>
        {m.warnings?.map((w, i) => <div key={i} className="s3-warn"><L.TriangleAlert /> {w}</div>)}
      </section>
      <section>
        <h4><L.Video /> Cameras</h4>
        <div className="s3-list">
          <button className={camera === null ? 'on' : ''} onClick={() => pickCamera(null)} {...tip('Follow the scene’s camera', hasBoundCameras(m) ? 'Cameras bound to markers take over at their markers' : undefined)}>
            <L.Clapperboard /> <span>Scene camera</span><i>{looking !== null && camera === null ? m.objects[looking].name : ''}</i>
          </button>
          {cams.map((i) => {
            const c = cameraAt(scene, i, frame);
            return (
              <button key={i} className={camera === i ? 'on' : looking === i ? 'now' : ''} onClick={() => pickCamera(i)}>
                <L.Video /> <span>{m.objects[i].name}</span><i>{c ? (c.type === 'ORTHO' ? 'ortho' : `${c.lens.toFixed(0)} mm`) : ''}{m.objects[i].keys?.length ? ` · ${m.objects[i].keys!.length} keys` : ''}</i>
              </button>
            );
          })}
          {!cams.length ? <div className="dim">No cameras in this scene.</div> : null}
        </div>
      </section>
      {markers.length ? (
        <section>
          <h4><L.Flag /> Shots <span className="dim">{markers.length}</span></h4>
          <div className="s3-list">
            {markers.map((k, i) => (
              <button key={`${k.frame}-${i}`} className={cur === k ? 'now' : ''} onClick={() => pickShot(scene, k.frame)} {...tip(`Range = ${k.name}`, 'Also puts the playhead at its start')}>
                <b>{k.frame}</b> <span>{k.name}</span><i>{k.camera !== null ? m.objects[k.camera].name : ''}</i>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {lights.length ? (
        <section>
          <h4><L.Lightbulb /> Lights</h4>
          <div className="s3-list ro">
            {lights.map((i) => {
              const l = m.objects[i].light!;
              return <div key={i}><L.Sun /> <span>{m.objects[i].name}</span><i>{l.type.toLowerCase()} · {+l.energy.toFixed(1)} {l.type === 'SUN' ? 'W/m²' : 'W'}</i></div>;
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
};

// ---- timeline ---------------------------------------------------------------------------------------------------------

const RULER = 24, RANGE = 14, MARK = 22, KEYS = 18;
const EDGE = 6, SNAP = 8; // grab width of a range's edge, and how near (px) a marker pulls it

function fitView(scene: BlenderScene, width: number) {
  const info = scene.meta.scene;
  const ppf = Math.max(0.05, (width - 24) / (frameCount(info) + 2));
  s3.set({ ppf, scroll: info.frameStart - 12 / ppf });
}

/** a shot clicked: it is the range, and the playhead goes to its start */
function pickShot(scene: BlenderScene, frame: number) {
  stop();
  const r = shotRange(scene, frame);
  setRange(r);
  setFrame(r.a);
}

const Timeline: React.FC<{ scene: BlenderScene }> = ({ scene }) => {
  const frame = useS3((s) => s.frame);
  const ppf = useS3((s) => s.ppf);
  const scroll = useS3((s) => s.scroll);
  const camera = useS3((s) => s.camera);
  const playing = useS3((s) => s.playing);
  const range = useS3((s) => s.range);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const info = scene.meta.scene;
  const looking = activeCamera(scene.meta, frame, camera);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  // a new scene: fit it
  useEffect(() => { if (box.w > 0) fitView(scene, box.w); }, [scene, box.w > 0]);
  // playing: keep the playhead on screen
  useEffect(() => {
    if (!playing || box.w === 0) return;
    const x = (frame - scroll) * ppf;
    if (x < 0 || x > box.w - 20) s3.set({ scroll: Math.max(info.frameStart - 12 / ppf, frame - 40 / ppf) });
  }, [frame, playing]);

  useLayoutEffect(() => {
    const c = cv.current;
    if (!c || box.w < 10) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(box.w * dpr); c.height = Math.round(box.h * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    const W = box.w, H = box.h;
    const X = (f: number) => (f - scroll) * ppf;
    const fg = cssVar('--fg', '#dfe3ec'), dim = cssVar('--fg-dim', '#8a91a3'), line = cssVar('--line', '#2a2f3a');
    g.fillStyle = cssVar('--bg-0', '#0e1016'); g.fillRect(0, 0, W, H);
    g.fillStyle = cssVar('--bg-1', '#161922'); g.fillRect(0, 0, W, RULER);
    // the scene's frames
    g.fillStyle = 'rgba(77,171,255,0.06)';
    g.fillRect(X(info.frameStart), RULER, Math.max(0, X(info.frameEnd + 1) - X(info.frameStart)), H - RULER);
    g.strokeStyle = line; g.beginPath(); g.moveTo(0, RULER + 0.5); g.lineTo(W, RULER + 0.5); g.stroke();
    // ruler ticks: a label about every 80 px, on a whole number of frames / seconds
    const fps = Math.max(1, Math.round(info.fps));
    const steps = [1, 2, 5, 10, Math.round(fps / 2), fps, 2 * fps, 5 * fps, 10 * fps, 30 * fps, 60 * fps, 120 * fps, 300 * fps, 600 * fps].filter((v, i, a) => v >= 1 && a.indexOf(v) === i).sort((a, b) => a - b);
    const stepF = steps.find((s) => s * ppf >= 80) ?? steps[steps.length - 1];
    const minor = stepF >= 10 ? stepF / (stepF % 5 === 0 ? 5 : stepF % 4 === 0 ? 4 : 2) : 0;
    g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle';
    const f0 = Math.floor((scroll - info.frameStart) / (minor || stepF)) * (minor || stepF) + info.frameStart;
    for (let f = f0; X(f) < W; f += minor || stepF) {
      const x = Math.round(X(f)) + 0.5;
      if (x < -50) continue;
      const major = (f - info.frameStart) % stepF === 0;
      g.strokeStyle = major ? dim : line;
      g.beginPath(); g.moveTo(x, major ? 10 : 17); g.lineTo(x, RULER); g.stroke();
      if (major) { g.fillStyle = dim; g.fillText(stepF >= fps ? frameLabel(info, f) : String(f), x + 3, 9); }
    }
    // the shot markers
    const ms = [...scene.meta.markers].sort((a, b) => a.frame - b.frame);
    ms.forEach((k, i) => {
      const x = X(k.frame), nx = i + 1 < ms.length ? X(ms[i + 1].frame) : W + 400;
      if (x > W || nx < 0) return;
      g.fillStyle = 'rgba(255,181,71,0.16)'; g.fillRect(x, RULER + RANGE + 1, Math.max(2, nx - x - 1), MARK - 2);
      g.fillStyle = '#ffb547'; g.fillRect(x, RULER + RANGE + 1, 2, MARK - 2);
      g.save(); g.beginPath(); g.rect(x + 4, RULER + RANGE, Math.max(0, nx - x - 6), MARK); g.clip();
      g.fillStyle = fg; g.fillText(k.name, x + 5, RULER + RANGE + MARK / 2); g.restore();
    });
    // the looking camera's keys
    const ky = RULER + RANGE + MARK + KEYS / 2 + 2;
    const keyed = looking !== null ? scene.meta.objects[looking].keys ?? [] : [];
    if (looking !== null) { g.fillStyle = dim; g.fillText(scene.meta.objects[looking].name, 6, ky - 11); }
    g.fillStyle = '#4dabff';
    for (const k of keyed) {
      const x = X(k);
      if (x < -6 || x > W + 6) continue;
      g.beginPath(); g.moveTo(x, ky - 5); g.lineTo(x + 5, ky); g.lineTo(x, ky + 5); g.lineTo(x - 5, ky); g.closePath(); g.fill();
    }
    // the range: the strip under the ruler (drag in it to mark one, its edges stick to the shots' markers), what is outside it dimmed
    g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(0, RULER + 1, W, RANGE - 1);
    if (range) {
      const x0 = X(range.a), x1 = X(range.b);
      g.fillStyle = 'rgba(0,0,0,0.32)';
      g.fillRect(0, RULER + RANGE, Math.max(0, Math.min(W, x0)), H - RULER - RANGE);
      g.fillRect(Math.max(0, x1), RULER + RANGE, Math.max(0, W - x1), H - RULER - RANGE);
      g.fillStyle = 'rgba(82,214,138,0.07)'; g.fillRect(x0, RULER + RANGE, x1 - x0, H - RULER - RANGE);
      g.fillStyle = 'rgba(82,214,138,0.55)'; g.fillRect(x0, RULER + 1, Math.max(2, x1 - x0), RANGE - 2);
      g.fillStyle = '#52d68a'; g.fillRect(x0 - 1, RULER + 1, 4, RANGE - 1); g.fillRect(x1 - 3, RULER + 1, 4, RANGE - 1);
      g.strokeStyle = 'rgba(82,214,138,0.7)'; g.beginPath(); g.moveTo(x0 + 0.5, RULER + RANGE); g.lineTo(x0 + 0.5, H); g.moveTo(x1 - 0.5, RULER + RANGE); g.lineTo(x1 - 0.5, H); g.stroke();
      const text = `${range.a}–${range.b - 1} · ${((range.b - range.a) / info.fps).toFixed(1)} s`;
      const tw = g.measureText(text).width, v0 = Math.max(x0, 0) + 8, v1 = Math.min(x1, W) - 8;
      if (v1 - v0 > tw) { g.fillStyle = '#06210f'; g.fillText(text, Math.max(v0, Math.min(v1 - tw, (v0 + v1) / 2 - tw / 2)), RULER + RANGE / 2 + 0.5); }
    }
    // the playhead
    const px = Math.round(X(frame) + ppf / 2) + 0.5;
    g.strokeStyle = '#ff5b5b'; g.lineWidth = 1; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
    g.fillStyle = '#ff5b5b';
    const label = String(frame), lw = g.measureText(label).width + 8;
    g.fillRect(px - lw / 2, 0, lw, 13);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(label, px, 7); g.textAlign = 'left';
  }, [box.w, box.h, ppf, scroll, frame, looking, scene, range]);

  const frameAtX = (x: number) => scroll + x / ppf;
  /** a frame boundary near x: the nearest marker (or the scene's ends) within SNAP px, else the whole frame (Alt: whole frames only) */
  const boundaryAt = (x: number, alt = false) => {
    const f = frameAtX(x);
    if (!alt) {
      let best = Infinity, at = Math.round(f);
      for (const m of snapFrames(scene)) { const d = Math.abs(m - f) * ppf; if (d < SNAP && d < best) { best = d; at = m; } }
      return at;
    }
    return Math.round(f);
  };
  const rangeDown = (e: React.PointerEvent, x0: number) => {
    const cur = s3.get().range;
    const info = scene.meta.scene;
    const lo = info.frameStart, hi = info.frameEnd + 1;
    const mode = cur && Math.abs(X(cur.a) - x0) <= EDGE && Math.abs(X(cur.a) - x0) <= Math.abs(X(cur.b) - x0) ? 'a'
      : cur && Math.abs(X(cur.b) - x0) <= EDGE ? 'b' : cur && x0 > X(cur.a) && x0 < X(cur.b) ? 'move' : 'new';
    const r0 = wrap.current!.getBoundingClientRect();
    const p0 = boundaryAt(x0, e.altKey);
    const grab = frameAtX(x0);
    let moved = false;
    const mv = (ev: PointerEvent) => {
      const x = ev.clientX - r0.left;
      const p = boundaryAt(x, ev.altKey);
      if (mode === 'a' && cur) setRange({ a: Math.max(lo, Math.min(cur.b - 1, p)), b: cur.b }, true);
      else if (mode === 'b' && cur) setRange({ a: cur.a, b: Math.min(hi, Math.max(cur.a + 1, p)) }, true);
      else if (mode === 'move' && cur) {
        // the whole range slides; whichever edge is nearer a marker sticks to it
        const len = cur.b - cur.a;
        let a = Math.round(cur.a + frameAtX(x) - grab);
        if (!ev.altKey) {
          const pts = snapFrames(scene);
          let best = SNAP / ppf + 1e-9;
          for (const m of pts) for (const [edge, off] of [[a, 0], [a + len, len]] as const) if (Math.abs(m - edge) < best) { best = Math.abs(m - edge); a = m - off; }
        }
        a = Math.max(lo, Math.min(hi - len, a));
        setRange({ a, b: a + len }, true);
      } else if (p !== p0) { moved = true; setRange({ a: Math.min(p0, p), b: Math.max(p0, p) }, true); }
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      if (mode === 'new' && !moved) return;
      commitRange();
    };
    document.body.style.cursor = mode === 'move' ? 'grabbing' : 'ew-resize';
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const X = (f: number) => (f - scroll) * ppf;
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const r = wrap.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (y >= RULER && y < RULER + RANGE) { e.preventDefault(); rangeDown(e, x); return; }
    stop();
    // a click (not a drag) on a shot in the markers' band makes it the range; a drag there scrubs like anywhere else
    const onShot = y >= RULER + RANGE && y < RULER + RANGE + MARK && scene.meta.markers.length > 0;
    const x0 = e.clientX, f0 = Math.floor(frameAtX(x));
    let dragged = false;
    const mv = (ev: { clientX: number }) => { if (Math.abs(ev.clientX - x0) > 3) dragged = true; setFrame(Math.floor(frameAtX(ev.clientX - r.left))); };
    mv(e);
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (onShot && !dragged) pickShot(scene, f0);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  /** a double-click in the strip: the shot under the pointer is the range (the whole scene when it has no markers) */
  const dbl = (e: React.MouseEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    const y = e.clientY - r.top;
    if (y < RULER || y >= RULER + RANGE) return;
    setRange(shotRange(scene, Math.floor(frameAtX(e.clientX - r.left))));
  };
  /** the strip's cursor: the edges and the body of the range say what a drag does */
  const hover = (e: React.PointerEvent) => {
    const el = wrap.current!;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const cur = s3.get().range;
    el.style.cursor = y >= RULER && y < RULER + RANGE
      ? cur && (Math.abs(X(cur.a) - x) <= EDGE || Math.abs(X(cur.b) - x) <= EDGE) ? 'ew-resize' : cur && x > X(cur.a) && x < X(cur.b) ? 'grab' : 'crosshair' : '';
  };
  useEffect(() => {
    const el = wrap.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const u = s3.get();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const x = e.clientX - r.left, f = u.scroll + x / u.ppf;
        const ppf = Math.max(0.02, Math.min(80, u.ppf * wheelZoom(e.deltaY, 0.01)));
        s3.set({ ppf, scroll: f - x / ppf });
      } else s3.set({ scroll: u.scroll + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / u.ppf });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <div className="s3-timeline">
      <div className="s3-tl-canvas" ref={wrap} onPointerDown={down} onPointerMove={hover} onDoubleClick={dbl}><canvas ref={cv} style={{ width: box.w, height: box.h }} /></div>
    </div>
  );
};

// ---- keys -------------------------------------------------------------------------------------------------------------

function useKeys() {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.fe-modal, [role="dialog"]')) return;
      const u = s3.get();
      const sc = u.scene;
      const k = ev.key.toLowerCase();
      if (freeKey(ev)) { ev.preventDefault(); ev.stopPropagation(); return; } // (V, and the free camera's keys when it is on)
      // ⌘C / Ctrl+C: the range, unless some text is selected
      if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && k === 'c' && u.range && !String(window.getSelection() ?? '')) { ev.preventDefault(); ev.stopPropagation(); void copyRange(); return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      let used = true;
      if (k === ' ') togglePlay();
      else if (!sc) used = false;
      else if (k === 'arrowleft') step(ev.shiftKey ? -10 : -1);
      else if (k === 'arrowright') step(ev.shiftKey ? 10 : 1);
      else if (k === 'arrowup') jumpMarker(-1);
      else if (k === 'arrowdown') jumpMarker(1);
      else if (k === 'home') { stop(); setFrame(sc.meta.scene.frameStart); }
      else if (k === 'end') { stop(); setFrame(sc.meta.scene.frameEnd); }
      else if (k === 'i' || k === 'o') {
        // like Edit's A / B: the range's start / end at the playhead (Shift clears it)
        const info = sc.meta.scene;
        if (ev.shiftKey) setRange(null);
        else if (k === 'i') setRange({ a: u.frame, b: u.range && u.range.b > u.frame ? u.range.b : info.frameEnd + 1 });
        else setRange({ a: u.range && u.range.a <= u.frame ? u.range.a : info.frameStart, b: u.frame + 1 });
      }
      else if (k === 'l') s3.set({ loop: !u.loop });
      else if (k === 's') s3.set({ shadows: !u.shadows });
      else if (k === 'z') toggleLook('shaded');
      else if (k === 'x') toggleLook('light');
      else if (k === 'b') toggleLook('outline');
      else if (k === 'w') toggleLook('wire');
      else if (k === 'r') toggleLook('random');
      else if (k === 'c') {
        const cams = cameraIndexes(sc.meta);
        const at = u.camera === null ? -1 : cams.indexOf(u.camera);
        const next = at + 1 >= cams.length ? null : cams[at + 1];
        pickCamera(next);
      } else if (k === 'f') { const el = document.querySelector('.s3-tl-canvas'); if (el) fitView(sc, (el as HTMLElement).clientWidth); }
      else if (k === '+' || k === '=') { const p = Math.min(80, u.ppf * 1.6); s3.set({ ppf: p, scroll: u.frame - 300 / p }); }
      else if (k === '-' || k === '_') { const p = Math.max(0.02, u.ppf / 1.6); s3.set({ ppf: p, scroll: u.frame - 300 / p }); }
      else used = false;
      if (used) { ev.preventDefault(); ev.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

// ---- screen -----------------------------------------------------------------------------------------------------------

const Empty: React.FC = () => {
  const files = useS3((s) => s.files);
  const blender = useS3((s) => s.blender);
  const busy = useS3((s) => s.busy);
  const error = useS3((s) => s.error);
  return (
    <div className="dw-empty s3-empty">
      {busy ? <><L.LoaderCircle className="s3-spin" /><h3>{busy}</h3><p className="dim">Blender reads the file once for each time it was saved; after that it opens at once.</p></> : (
        <>
          <L.Box />
          <h3>3D</h3>
          {error ? <p className="s3-error"><L.TriangleAlert /> {error}</p> : null}
          {!blender ? <p className="s3-error"><L.TriangleAlert /> Blender was not found on this computer. Install it, or give the path of its program in Settings → Machine → Tools.</p> : null}
          {files.length ? (
            <>
              <p className="dim">Pick a Blender file to look at through its cameras.</p>
              <div className="s3-files">
                {files.map((f) => <button key={f.file} onClick={() => void openFile(f.file)}><L.Box /> <span>{f.file}</span><i>{sizeLabel(f.size)}</i></button>)}
              </div>
            </>
          ) : <p className="dim">There are no .blend files in this project yet. Save one in the project folder (a place’s model in <code>script/locations/…</code>, say) and it shows here.</p>}
        </>
      )}
    </div>
  );
};

export const Scene3DScreen: React.FC = () => {
  useKeys();
  useEffect(() => attachFreeKeys(), []);
  const scene = useS3((s) => s.scene);
  const sideOff = useStore((s) => s.sideOff);
  const [sideW, setSideW] = usePersistedSize('scene3d-side', () => 300);
  const [tlH, setTlH] = usePersistedSize('scene3d-tl', () => 150);
  useEffect(() => {
    (window as any).__player?.pause?.();
    void enter();
    return () => stop();
  }, []);
  useEffect(() => { const id = setInterval(() => { if (!s3.get().scene) void refreshFiles(); }, 4000); return () => clearInterval(id); }, []);
  return (
    <div className={`s3screen ${sideOff ? 'no-side' : ''}`} style={{ '--s3-side': `${sideW}px`, '--s3-tl': `${tlH}px` } as React.CSSProperties}>
      <Header />
      {scene ? (
        <>
          <div className="s3-body">
            <Viewport scene={scene} />
            {sideOff ? null : <><Splitter dir="x" size={sideW} min={220} max={() => Math.max(260, window.innerWidth - 500)} sign={-1} onSize={setSideW} /><Side scene={scene} /></>}
          </div>
          <Splitter dir="y" size={tlH} min={90} max={() => Math.max(120, window.innerHeight - 300)} sign={-1} onSize={setTlH} />
          <Timeline scene={scene} />
        </>
      ) : <Empty />}
    </div>
  );
};
