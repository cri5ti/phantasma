// The POC stage: a 3D scene worked out from reference pictures. Layout: header (scene, tools, view, solve) · pictures and cameras |
// the open picture | the 3D view, over a view from one side | side (what is selected, what does not fit, everything in the scene).
// Model and solver: src/core/resolve/; state and edits: state.ts; the panes: PicturePane.tsx, ScenePane.tsx, OrthoPane.tsx.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fitOf } from '../../core/resolve/report';
import { Floating } from '../Floating';
import { Splitter, usePersistedSize } from '../Resizer';
import { store, useStore } from '../store';
import { openStageHistory } from '../TopBar';
import { tip } from '../Tooltip';
import { PicturePane, finishMarks } from './PicturePane';
import { ScenePane } from './ScenePane';
import { OrthoPane } from './OrthoPane';
import { AddPictures } from './AddPictures';
import { closePoly, finishDraw } from './tools';
import { Side } from './Side';
import { PocMenu } from './Menu';
import { coolDown, warmUp } from './solver';
import { seenOf } from '../../core/resolve/moved';
import { act, cornerBack, deleteScene, deleteSel, duplicate, lookThrough, markNext, nameOfShot, newAngle, newScene, openMenu, openScene, pc, redo, removeShot, reportOf, resolveNow, sceneNow, shotNow, shotOf, stopWork, undo, uploadPictures, urlOf, usePc, useScene, useScenes, type Take, type Tool } from './state';
import { SIDES } from './view';
import './poc.css';

const TOOLS: { id: Tool; icon: React.ReactNode; name: string; key: string; help: string }[] = [
  { id: 'select', icon: <L.MousePointer2 />, name: 'Select', key: 'V', help: 'Click corners, shapes and objects, drag them to move them, or drag a rectangle around corners. Hold ⌘ / Ctrl to move the view' },
  { id: 'plane', icon: <L.Square />, name: 'Plane', key: 'P', help: 'Click the four corners of something flat and right-angled: a wall, a window, a table top. One of them, seen in perspective, is enough for the camera' },
  { id: 'cube', icon: <L.Box />, name: 'Cuboid', key: 'B', help: 'Click the four corners of any face you see, then pull a corner or an edge of it out: the other faces follow. Then put right any corner that is off' },
  { id: 'measure', icon: <L.Ruler />, name: 'Measure', key: 'M', help: 'From corner to corner, or between places on a solved surface. Then type its real length: that gives the scene its scale' },
  { id: 'camera', icon: <L.Video />, name: 'Camera', key: 'C', help: 'Move the picture’s camera by hand until the scene lies on the picture. It is then held there' },
];
const BLOCK: typeof TOOLS = [
  { id: 'box', icon: <L.PackagePlus />, name: 'Box', key: 'O', help: 'Drag a footprint on the surface under the pointer, move, click for the height' },
  { id: 'poly', icon: <L.Pentagon />, name: 'Polygon', key: 'L', help: 'Click an outline on the surface under the pointer, close it, move, click for the height' },
];
/** a small cube with the part of it that is meant */
const Cube: React.FC<{ d?: string; dot?: boolean; full?: boolean }> = ({ d, dot, full }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5l8-4.5M12 12v9" opacity={full ? 1 : 0.5} fill={full ? 'currentColor' : 'none'} fillOpacity={0.35} />
    {d ? <path d={d} fill={d.endsWith('z') ? 'currentColor' : 'none'} strokeWidth={d.endsWith('z') ? 1.2 : 4} /> : null}{dot ? <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" /> : null}
  </svg>
);
const TAKES: { id: Take; icon: React.ReactNode; name: string; help: string }[] = [
  { id: 'all', icon: <L.SquareDashedMousePointer />, name: 'Select anything', help: 'A corner first, then a side, then the face or object under the pointer' },
  { id: 'object', icon: <Cube full />, name: 'Select objects', help: 'Marked shapes and objects as a whole, wherever they are clicked' },
  { id: 'face', icon: <Cube d="M4 7.5l8 4.5v9l-8-4.5z" />, name: 'Select faces', help: 'Only faces of marked shapes, also under an object' },
  { id: 'edge', icon: <Cube d="M12 12v9" />, name: 'Select sides', help: 'Only the edges of marked shapes, from a little farther off' },
  { id: 'point', icon: <Cube dot />, name: 'Select points', help: 'Only corners and points, from a little farther off' },
];
/** (what is selected stays: a side can be picked as sides, and then a corner to go with it as points) */
const setTake = (take: Take) => { pc.set({ take, hot: null, hotIn: null }); if (pc.get().tool !== 'select') setTool('select'); };
const setTool = (tool: Tool) => {
  const u = pc.get();
  // over the 3D view there is nothing to mark on
  pc.set({ tool, draft: null, marking: null, panes: u.panes === 'scene' && (tool === 'plane' || tool === 'cube' || tool === 'camera') ? 'both' : u.panes });
};

const SceneMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useScenes(), sc = useScene();
  if (!sc) return null;
  return (
    <>
      <button ref={btn} className={`dw-tb ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} {...tip('Scenes', 'A scene is one place: its pictures, what is marked on them and what is built in it')}><L.Rotate3d /> {sc.name} <L.ChevronDown /></button>
      {open ? (
        <Floating opener={btn.current} close={() => setOpen(false)} className="view-panel pc-menu">
          <label className="pc-rename">Name <input value={sc.name} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') setOpen(false); }} onChange={(e) => { const v = e.target.value; act('Rename the scene', (d) => { d.name = v; }, { merge: 'poc-name' }); }} /></label>
          {list.map((s) => <button key={s.id} className={s.id === sc.id ? 'on' : ''} onClick={() => { openScene(s.id); setOpen(false); }}><L.Rotate3d /> {s.name}<i>{s.shots.length} picture{s.shots.length === 1 ? '' : 's'}</i></button>)}
          <button onClick={() => { newScene(); setOpen(false); }}><L.Plus /> New scene</button>
          <button onClick={() => { deleteScene(); setOpen(false); }}><L.Trash2 /> Delete “{sc.name}”</button>
        </Floating>
      ) : null}
    </>
  );
};

const Header: React.FC = () => {
  const sc = useScene();
  const tool = usePc((s) => s.tool), panes = usePc((s) => s.panes), thrown = usePc((s) => s.thrown), auto = usePc((s) => s.auto), solid = usePc((s) => s.solid);
  const out = usePc((s) => s.draft?.kind === 'edge' || (s.draft?.kind === 'poly' && !!s.draft.out)); // (a face or side being pulled out is no tool of its own)
  const take = usePc((s) => s.take);
  if (!sc) return <div className="dw-header pc-header"><b>POC</b><span className="dim">3D scenes from reference pictures</span></div>;
  const b = (t: (typeof TOOLS)[number]) => <button key={t.id} className={`dw-tb ${(out ? 'select' : tool) === t.id ? 'on' : ''}`} onClick={() => setTool(t.id)} {...tip(t.name, t.help, t.key)}>{t.icon} {t.name}</button>;
  return (
    <div className="dw-header pc-header">
      <SceneMenu />
      <span className="sep" />
      {b(TOOLS[0])}
      <span className="pc-seg pc-take" role="group" aria-label="What can be selected">{TAKES.map((t, i) => <button key={t.id} className={`dw-tb ${take === t.id ? 'on' : ''}`} aria-label={t.name} aria-pressed={take === t.id} onClick={() => setTake(t.id)} {...tip(t.name, t.help, `⇧${i + 1}`)}>{t.icon}</button>)}</span>
      {TOOLS.slice(1).map(b)}
      <span className="sep" />
      {BLOCK.map(b)}
      <span className="grow" />
      {sc.objects.length ? <label className="pc-solid" {...tip('Blocking over the picture', 'How solid the objects are drawn on the picture')}><L.Blend /><input type="range" min={0.05} max={1} step={0.05} value={solid} onChange={(e) => pc.set({ solid: Number(e.target.value) })} /></label> : null}
      <button className={`dw-tb ${thrown ? 'on' : ''}`} onClick={() => pc.set({ thrown: !thrown })} {...tip('Picture on the surfaces', 'Throws the open picture onto the scene from its camera: straight lines and square tiles mean the camera is right. What it did not see stays plain. Off: everything in a colour of its own', 'T')}><L.Projector /></button>
      <span className="pc-seg">
        {([['picture', <L.Image />, 'Picture', '1'], ['both', <L.Columns2 />, 'Both', '2'], ['scene', <L.Rotate3d />, '3D', '3'], ['three', <L.LayoutPanelLeft />, 'Three views', '4']] as const).map(([id, icon, name, key]) => <button key={id} className={`dw-tb ${panes === id ? 'on' : ''}`} onClick={() => pc.set({ panes: id })} {...tip(name, id === 'three' ? 'The picture, the 3D view, and the scene from one of its sides: drag things there to put right how far away they are. Again: the next side' : undefined, key)}>{icon}</button>)}
      </span>
      <span className="sep" />
      <button className={`dw-tb ${auto ? 'on' : ''}`} onClick={() => pc.set({ auto: !auto })} {...tip('Solve as you mark', 'Off: the scene stays as it is until you press Solve')}><L.Zap /></button>
      <button className="dw-tb" onClick={resolveNow} {...tip('Solve again', 'From nothing but the marks and lengths (a camera that is held stays)', '⇧Enter')}><L.RefreshCw /> Solve</button>
    </div>
  );
};

const Strip: React.FC = () => {
  const sc = useScene()!, shotId = usePc((s) => s.shot), through = usePc((s) => s.through), sel = usePc((s) => s.sel);
  const rep = reportOf(sc), cur = shotOf(sc, shotId);
  return (
    <div className="pc-strip">
      <h5>Pictures</h5>
      {sc.shots.map((s, i) => {
        const r = rep.shots.get(s.id)!;
        return (
          <div key={s.id} className={`pc-thumb ${cur?.id === s.id ? 'on' : ''} ${s.off ? 'off' : ''}`} onContextMenu={(e) => { e.preventDefault(); openMenu({ kind: 'shot', id: s.id }, e.clientX, e.clientY); }} onClick={() => pc.set({ shot: s.id, draft: null, marking: null, panes: pc.get().panes === 'scene' ? 'both' : pc.get().panes })} title={s.src}>
            <img src={urlOf(s.src)} alt="" loading="lazy" draggable={false} />
            <span className="n">{s.name || i + 1}</span>
            {s.cam ? <span className={`g ${fitOf(r.gap)}`} title="how far its marks are from where the scene puts them, in % of its width">{r.gap.toFixed(1)}%</span> : r.marks ? <span className="g none" title={r.missing ?? ''}><L.CircleHelp /></span> : null}
            <span className="acts" onClick={(e) => e.stopPropagation()}>
              {s.cam ? <button title="look through its camera in the 3D view" className={through === `shot:${s.id}` ? 'on' : ''} onClick={() => pc.set({ through: through === `shot:${s.id}` ? null : `shot:${s.id}`, panes: pc.get().panes === 'picture' ? 'both' : pc.get().panes })}><L.Video /></button> : null}
              <button title="remove from the scene (the file stays)" onClick={() => removeShot(s.id)}><L.X /></button>
            </span>
          </div>
        );
      })}
      <button className="pc-add" onClick={() => pc.set({ adding: true })}><L.ImagePlus /> Add pictures</button>
      <h5>Cameras</h5>
      {sc.shots.filter((s) => s.cam).map((s) => { const key = `shot:${s.id}`; return <button key={key} className={`pc-cam auto ${through === key ? 'on' : ''}`} title={`worked out from ${nameOfShot(sc, s)}: ${s.cam!.lens.toFixed(1)} mm. Click: look through it · right-click: more`} onContextMenu={(e) => { e.preventDefault(); openMenu({ kind: 'shot', id: s.id }, e.clientX, e.clientY); }} onClick={() => { lookThrough(through === key ? null : key); pc.set({ shot: s.id }); }}><L.Video /> <span>{nameOfShot(sc, s)}</span><i>{s.cam!.lens.toFixed(0)}</i></button>; })}
      {sc.angles.map((a) => <button key={a.id} title="a camera of your own. Click: look through it · right-click: more" onContextMenu={(e) => { e.preventDefault(); openMenu({ kind: 'angle', id: a.id }, e.clientX, e.clientY); }} className={`pc-cam ${through === a.id ? 'on' : ''} ${sel?.id === a.id ? 'sel' : ''}`} onClick={() => pc.set({ through: through === a.id && sel?.id === a.id ? null : a.id, sel: { kind: 'angle', id: a.id }, panes: pc.get().panes === 'picture' ? 'both' : pc.get().panes })}><L.Video /> <span>{a.name}</span></button>)}
      <button className="pc-add" onClick={() => newAngle()} {...tip('New camera', 'Where the 3D view is now; look through it and move about to frame it', 'N')}><L.Plus /> New camera</button>
    </div>
  );
};

function useKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.fe-modal, [role="dialog"], .pc-dialog')) return;
      const u = pc.get(), k = e.key.toLowerCase(), cmd = e.metaKey || e.ctrlKey, sc = sceneNow();
      const used = (() => {
        const again = () => redo((pts) => { if (pts.length === 4) finishMarks(pts); });
        if (cmd && k === 'z') { if (e.shiftKey) again(); else undo(); return true; }
        if (cmd && k === 'y') { again(); return true; }
        // an open menu: Esc closes it, any other key too, and does what it does
        if (u.menu && !['shift', 'control', 'meta', 'alt'].includes(k)) { pc.set({ menu: null }); if (k === 'escape') return true; }
        // while it solves: Esc stops it, the rest waits
        if (u.work) { if (k === 'escape') stopWork(); return !cmd; }
        if (cmd && k === 's') { store.save(); return true; }
        if (cmd && k === 'd') { duplicate(e.shiftKey); return true; }
        if (cmd || e.altKey || !sc) return false;
        const d = u.draft;
        if (k === 'escape') {
          if (d?.kind === 'edge' || (d?.kind === 'poly' && d.out)) pc.set({ draft: null, tool: 'select' }); else if (d) pc.set({ draft: null, busy: false }); else if (u.marking) pc.set({ marking: null }); else if (u.tool !== 'select') setTool('select'); else if (u.sel) pc.set({ sel: null }); else if (u.through) pc.set({ through: null }); else return false;
          return true;
        }
        if (k === 'enter' && e.shiftKey) { resolveNow(); return true; }
        if (u.marking && k === 'x') { markNext(null); return true; }
        if (u.marking && k === 'enter') { pc.set({ marking: null }); return true; }
        if (d && (d.kind === 'plane' || d.kind === 'cube')) {
          if (k === 'enter') { finishMarks(); return true; }
          if (k === 'backspace' || k === 'delete') { cornerBack(); return true; }
          if (k === 'x' && d.pts.length < 4) { const pts = [...d.pts, null]; pc.set({ draft: { ...d, pts, gone: undefined } }); if (pts.length === 4) finishMarks(pts); return true; }
        } else if (k === 'x' && (u.tool === 'plane' || u.tool === 'cube')) { const s = shotNow(); if (s) pc.set({ draft: { kind: u.tool, shot: s.id, pts: [null] } }); return true; }
        if (d && (d.kind === 'poly' || d.kind === 'box' || d.kind === 'edge')) {
          if (k === 'enter') { if (d.stage === 'height') finishDraw(); else closePoly(); return true; }
          if (k === 'backspace') { cornerBack(); return true; }
        }
        if (k === 'delete' || k === 'backspace') { deleteSel(); return true; }
        if (k === 'g' || k === 'r' || k === 's') { pc.set({ gizmo: k === 'g' ? 'move' : k === 'r' ? 'turn' : 'size', tool: 'select' }); return true; }
        if (e.shiftKey && /^Digit[1-5]$/.test(e.code)) { setTake(TAKES[Number(e.code[5]) - 1].id); return true; }
        const tool = [...TOOLS, ...BLOCK].find((x) => x.key.toLowerCase() === k);
        if (tool) { setTool(tool.id); return true; }
        if (k === '4') { pc.set(u.panes === 'three' ? { side: SIDES[(SIDES.findIndex((s) => s.id === u.side) + 1) % SIDES.length].id } : { panes: 'three' }); return true; }
        if (k === '1' || k === '2' || k === '3') { pc.set({ panes: k === '1' ? 'picture' : k === '2' ? 'both' : 'scene' }); return true; }
        if (k === 'f') { window.dispatchEvent(new Event('poc-fit')); return true; }
        if (k === 't') { pc.set({ thrown: !u.thrown }); return true; }
        if (k === 'n') { newAngle(); return true; }
        if (k === 'h') { openStageHistory(); return true; }
        if (k === '[' || k === ']') { const i = sc.shots.findIndex((s) => s.id === shotNow()?.id), n = sc.shots[i + (k === ']' ? 1 : -1)]; if (n) pc.set({ shot: n.id, draft: null, marking: null }); return true; }
        return false;
      })();
      if (used) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null, files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length || t?.closest?.('input, textarea')) return;
      e.preventDefault(); void uploadPictures(files);
    };
    document.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', onKey, true); document.removeEventListener('paste', paste); };
  }, []);
}

/** over the stage while it solves (seen only when that takes a moment): how far it is, and a way to stop */
const Working: React.FC = () => {
  const work = usePc((s) => s.work);
  if (!work) return null;
  return (
    <div className="pc-work" role="status" aria-live="polite">
      <div>
        <b>Solving the scene…</b>
        <progress max={1} value={work.at} />
        <span className="dim">{work.what || 'Starting'}<i>{Math.round(work.at * 100)} %</i></span>
        <button onClick={stopWork} title="keep the change, not solved (Esc)">Stop</button>
      </div>
    </div>
  );
};

export const PocScreen: React.FC = () => {
  useKeys();
  const sc = useScene(), view = sc && seenOf(sc), panes = usePc((s) => s.panes), shotId = usePc((s) => s.shot), adding = usePc((s) => s.adding), tool = usePc((s) => s.tool);
  const sideOff = useStore((s) => s.sideOff);
  const [sideW, setSideW] = usePersistedSize('poc-side', () => 320);
  const [split, setSplit] = usePersistedSize('poc-split', () => Math.round((window.innerWidth - 480) * 0.56));
  const [low, setLow] = usePersistedSize('poc-side-view', () => Math.round((window.innerHeight - 120) * 0.5));
  useEffect(() => { (window as any).__player?.pause?.(); warmUp(); return () => { pc.set({ draft: null, marking: null, menu: null, busy: false }); if (!pc.get().work) coolDown(); }; }, []);
  const shot = shotOf(sc, shotId);
  // a shape picked while its corners are missing on the open picture: marking goes on from the side panel
  const marking = usePc((s) => s.marking);
  useEffect(() => { if (marking && sc && !sc.shapes.some((s) => s.id === marking.shape)) pc.set({ marking: null }); }, [marking, sc]);
  const drop = (e: React.DragEvent) => { const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); void uploadPictures(files); } };
  const middle = useMemo(() => {
    if (!sc) return null;
    if (!sc.shots.length && panes !== 'scene' && tool !== 'box' && tool !== 'poly') return (
      <div className="dw-empty"><L.ImagePlus /><h3>Add reference pictures of this place</h3><p className="dim">One is enough to start. More angles of the same place pin the scene down, and show where they do not agree.</p><button className="accent" onClick={() => pc.set({ adding: true })}>Add pictures</button><p className="dim">or drop or paste them here</p></div>
    );
    return (
      <div className="pc-panes" style={{ gridTemplateColumns: shot && (panes === 'both' || panes === 'three') ? `minmax(200px, ${split}px) 5px minmax(200px, 1fr)` : '1fr' }}>
        {panes !== 'scene' && shot ? <PicturePane key="p" sc={view!} shot={shot} /> : null}
        {(panes === 'both' || panes === 'three') && shot ? <Splitter dir="x" size={split} min={200} max={() => window.innerWidth - 700} sign={1} onSize={setSplit} /> : null}
        {panes !== 'picture' || !shot ? (
          <div key="s" className="pc-right" style={{ gridTemplateRows: panes === 'three' ? `minmax(120px, 1fr) 5px minmax(120px, ${low}px)` : '1fr' }}>
            <ScenePane sc={view!} shot={shot} />
            {panes === 'three' ? <><Splitter dir="y" size={low} min={120} max={() => window.innerHeight - 260} sign={-1} onSize={setLow} /><OrthoPane sc={view!} shot={shot} /></> : null}
          </div>
        ) : null}
      </div>
    );
  }, [sc, shot, panes, split, setSplit, low, setLow, tool]);
  return (
    <div className="pocscreen" onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }} onDrop={drop}>
      <Header />
      {sc ? (
        <div className="pc-body" style={{ gridTemplateColumns: sideOff ? '128px 1fr' : `128px minmax(300px, 1fr) 5px ${sideW}px` }}>
          <Strip />
          {middle}
          {sideOff ? null : <><Splitter dir="x" size={sideW} min={240} max={() => Math.max(260, window.innerWidth - 620)} sign={-1} onSize={setSideW} /><Side /></>}
        </div>
      ) : (
        <div className="dw-empty"><L.Ruler /><h3>A 3D scene from reference pictures</h3><p className="dim">Mark planes, cuboids and lengths on pictures of a place; the cameras that took them and the size of everything are worked out. Then block with shapes and set new angles.</p><button className="accent" onClick={() => { newScene(); pc.set({ adding: true }); }}>New scene</button></div>
      )}
      {adding ? <AddPictures /> : null}
      {sc ? <PocMenu sc={sc} shot={shot} /> : null}
      <Working />
    </div>
  );
};
