import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Player as PlayerRef } from '../render/player';
import { lockedBy } from './templateActions';
import { CAMERA_PARAMS, cameraMatrix, cameraState } from '../comp/common';
import { pictureToStage, sourceView, stageToPicture } from '../comp/effects/track';
import { evalParams } from '../core/params';
import { sourceTime } from '../core/remap';
import { outlineKeys, outlineAt } from '../core/pointContour';
import { containerOf } from '../core/timeline';
import { assetsVersion, onAssets } from '../gen/assets';
import { trackFile } from '../gen/trackData';
import type { XY } from '../core/xform';
import { compShift, store, useStore, useTempo, useTime, outOf } from './store';
import { sourceOf, writeOutline } from './trackActions';

export const TrackOverlay: React.FC = () => {
  const edit = useStore((s) => (s.mode === 'edit' ? s.trackEdit : null));
  // nothing open: the selected clip's track is still shown, for watching it play (and while it is being analysed)
  const auto = useStore((s) => {
    if (s.mode !== 'edit' || s.trackEdit || !s.trackShow) return '';
    const l = containerOf(s.project, s.comp).layers.find((x) => x.id === s.sel.layerId);
    const fx = l?.effects?.find((e) => e.type === 'track' && e.enabled);
    return l && fx ? `${l.id}|${fx.id}` : '';
  });
  const open = edit && !lockedBy(containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === edit.layer));
  if (edit && open) return <Hud layerId={edit.layer} fxId={edit.fx} mode={edit.mode} />;
  const [l, f] = auto.split('|');
  return auto ? <Hud layerId={l} fxId={f} mode="view" /> : null;
};

/** show or hide the outline the player draws for the selected clip's track */
export function setTrackShow(on: boolean) {
  store.set({ trackShow: on });
  try { localStorage.setItem('mv.track.show', on ? '1' : '0'); } catch { /* ignore */ }
}

/** open (or close) the overlay for an effect */
export function setTrackEdit(layer: string, fx: string, mode: 'draw' | 'fix' | null) {
  store.set(mode ? { trackEdit: { layer, fx, mode }, screenEdit: null, xform: false, meshEdit: 'off', keyView: null, maskEdit: false, maskDraw: null } : { trackEdit: null });
}

const through = (m: DOMMatrix, [x, y]: XY): XY => { const p = m.transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };

const Hud: React.FC<{ layerId: string; fxId: string; mode: 'draw' | 'fix' | 'view' }> = ({ layerId, fxId, mode }) => {
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === layerId));
  const fx = layer?.effects?.find((e) => e.id === fxId);
  const W = useStore((s) => outOf(s).width), H = useStore((s) => outOf(s).height);
  const fps = useStore((s) => outOf(s).fps);
  const duration = useStore((s) => s.project.duration);
  const camera = useStore((s) => (s.comp ? undefined : s.project.camera));
  const audio = useStore((s) => s.audio);
  useStore((s) => s.media); // (sources come from it)
  const t = useTime();
  const tempo = useTempo();
  useSyncExternalStore(onAssets, assetsVersion); // the analysis loads
  const svg = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(1);
  const [draft, setDraft] = useState<XY[]>([]);
  useEffect(() => setDraft([]), [layerId, fxId, fx?.params.source, t, mode]);
  const stop = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const m = svg.current?.getScreenCTM();
    const v = m ? 1 / Math.max(1e-6, Math.hypot(m.a, m.b)) : 1;
    setK((prev) => (Math.abs(prev - v) > prev * 0.002 ? v : prev));
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest('input, textarea, select')) setTrackEdit('', '', null); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); stop.current?.(); };
  }, []);

  if (!layer || !fx) return null;
  const src = sourceOf(layer, fx);
  const say = (m: string) => <div className="mesh-msg xf-msg">{m}</div>;
  if (mode === 'view' && !outlineKeys(fx.params).length) return null;
  if (!src) return mode === 'view' ? null : say('choose the clip to track in the Motion track settings');
  if (t < src.layer.start || t >= src.layer.end) return mode === 'view' ? null : say('move the playhead onto the source clip');

  const { layer: S, item } = src;
  const ec = { t, audio: audio?.shifted(compShift()) ?? null, tempo, layerStart: S.start, layerEnd: S.end };
  const view = sourceView(S, item, ec, W, H);
  if (!view) return mode === 'view' ? null : say('the source has no picture size yet');
  const cam = camera
    ? cameraMatrix(cameraState(evalParams(camera, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: duration })), view.c.depth, W, H)
    : new DOMMatrix();
  const camInv = cam.inverse();
  const show = (p: XY) => through(cam, p);
  const toStage = (e: { clientX: number; clientY: number }): XY => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return through(camInv, [p.x, p.y]);
  };
  const keys = outlineKeys(fx.params);
  const points = keys.length ? outlineAt(keys, t, at => sourceTime(S, at, item.duration), trackFile(String(fx.params.data ?? '')), Number(fx.params.smooth) || 0) : draft;
  const pixel = (e: {clientX: number; clientY: number}) => stageToPicture(view, toStage(e));
  const screen = points.map(p => show(pictureToStage(view, ...p)));
  const editing = mode !== 'view';
  const pause = () => ((window as any).__player as PlayerRef | undefined)?.pause();
  const close = () => {
    if (draft.length < 3) return;
    writeOutline(layer.id, fx.id, t, draft);
    setDraft([]);
  };
  const drag = (index: number, e: React.PointerEvent) => {
    if (!editing || !keys.length || e.button !== 0) return;
    e.stopPropagation();
    pause();
    const start = pixel(e);
    if (!start) return;
    const merge = fx.id + '.outline.' + Date.now();
    const move = (ev: PointerEvent) => {
      const q = pixel(ev);
      if (!q) return;
      const next = points.map(([x,y],i): XY => index < 0 || index === i ? [x+q[0]-start[0], y+q[1]-start[1]] : [x,y]);
      writeOutline(layer.id,fx.id,t,next,merge);
    };
    const end = () => {
      window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',end);
      window.removeEventListener('pointercancel',end);
      stop.current = null;
    };
    stop.current = end;
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',end);
    window.addEventListener('pointercancel',end);
  };
  const keyed = keys.some(key => Math.abs(key.t-t)<0.0001);
  return <>
    <svg ref={svg} className="xf-overlay" style={{'--px':k} as React.CSSProperties} viewBox={`0 0 ${W} ${H}`}>
      {editing && !keys.length && <rect x={-W} y={-H} width={3*W} height={3*H} className="xf-box xf-hit tr-draw" onPointerDown={e => {
        if (e.button !== 0) return;
        e.stopPropagation(); pause();
        const q = pixel(e);
        if (q && draft.length < 256) setDraft([...draft,q]);
      }}/>}
      {screen.length > 0 && <path d={screen.map(([x,y],i) => (i ? 'L':'M')+x+','+y).join(' ') + (keys.length ? ' Z' : '')}
        className={editing && keys.length ? 'xf-box xf-hit' : 'xf-line'} fill="none" stroke={keyed ? '#ffcf52' : '#4eead3'}
        style={{stroke:keyed ? '#ffcf52' : '#4eead3',strokeWidth:2*k, fill:keys.length ? 'rgba(30,180,170,0.07)' : 'none'}} onPointerDown={e => drag(-1,e)} />}
      {editing && screen.map(([x,y],i) => <circle key={i} cx={x} cy={y} r={(i===0 ? 5.5 : 4.5)*k}
        className="xf-handle xf-hit" style={{cursor:'grab',fill:keyed || (!keys.length && !i) ? '#ffcf52' : '#4eead3'}}
        onPointerDown={e => { e.stopPropagation(); if (keys.length) drag(i,e); else if (i===0) close(); }}/>)}
    </svg>
    {editing && say(keys.length ? 'Drag a point to reshape. Drag inside to move the outline. Esc closes.'
      : 'Click points around the edge, then click the first point to close. Esc cancels.')}
  </>;
};
