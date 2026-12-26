import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CAMERA_PARAMS, cameraMatrix, cameraState } from '../comp/common';
import { pictureToStage, sourceView, stageToPicture } from '../comp/effects/track';
import { SCREEN_PARAMS } from '../comp/effects/screen';
import { evalParams } from '../core/params';
import { sourceTime } from '../core/remap';
import { parseCorners, planePointAt, screenQuadAt } from '../core/screenTrack';
import { containerOf } from '../core/timeline';
import type { XY } from '../core/xform';
import { assetsVersion, onAssets } from '../gen/assets';
import { screenFile } from '../gen/screenData';
import type { Player as PlayerRef } from '../render/player';
import { defaultCorners, screenSource, writeCorners } from './screenActions';
import { compShift, store, useStore, useTempo, useTime } from './store';

/** the screen's four corners on the player, to drag onto the real ones (Screen pin effect) */
export const ScreenOverlay: React.FC = () => {
  const edit = useStore((s) => (s.mode === 'edit' ? s.screenEdit : null));
  return edit ? <Hud layerId={edit.layer} fxId={edit.fx} /> : null;
};

/** open (or close) the corner handles for an effect */
export function setScreenEdit(edit: { layer: string; fx: string } | null) {
  store.set(edit ? { screenEdit: edit, xform: false, meshEdit: 'off', keyView: null, maskEdit: false, maskDraw: null, trackEdit: null } : { screenEdit: null });
}

const through = (m: DOMMatrix, [x, y]: XY): XY => { const p = m.transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };
const NAMES = ['top left', 'top right', 'bottom right', 'bottom left'];

const Hud: React.FC<{ layerId: string; fxId: string }> = ({ layerId, fxId }) => {
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === layerId));
  const fx = layer?.effects?.find((e) => e.id === fxId);
  const W = useStore((s) => s.project.width), H = useStore((s) => s.project.height);
  const duration = useStore((s) => s.project.duration);
  const camera = useStore((s) => (s.comp ? undefined : s.project.camera));
  const audio = useStore((s) => s.audio);
  useStore((s) => s.media);
  const t = useTime();
  const tempo = useTempo();
  useSyncExternalStore(onAssets, assetsVersion);
  const svg = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(1);
  const stop = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const m = svg.current?.getScreenCTM();
    const v = m ? 1 / Math.max(1e-6, Math.hypot(m.a, m.b)) : 1;
    setK((prev) => (Math.abs(prev - v) > prev * 0.002 ? v : prev));
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest('input, textarea, select')) setScreenEdit(null); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); stop.current?.(); };
  }, []);

  const src = layer && fx ? screenSource(layer, fx) : undefined;
  const inClip = !!src && t >= src.layer.start && t < src.layer.end;
  const placed = fx ? parseCorners(fx.params.corners) : null;
  const tracked = !!screenFile(String(fx?.params.data ?? ''));
  // a first quad to drag, once the source shows (a track that is there has its own)
  useEffect(() => {
    if (layer && fx && src && inClip && !placed && !tracked) {
      const ts = sourceTime(src.layer, t, src.item.duration);
      writeCorners(layer.id, fx.id, defaultCorners(src.item.width, src.item.height), ts);
    }
  }, [layer?.id, fx?.id, src?.layer.id, inClip, !!placed, tracked]);

  if (!layer || !fx) return null;
  const say = (m: string) => <div className="mesh-msg xf-msg">{m}</div>;
  if (!src) return say('choose the footage the screen is in, in the Screen pin settings');
  if (!inClip) return say('move the playhead onto the footage clip');
  const { layer: S, item } = src;
  const ec = { t, audio: audio?.shifted(compShift()) ?? null, tempo, layerStart: S.start, layerEnd: S.end };
  const view = sourceView(S, item, ec, W, H);
  if (!view) return say('the footage has no picture size yet');
  const cam = camera
    ? cameraMatrix(cameraState(evalParams(camera, CAMERA_PARAMS, { ...ec, layerStart: 0, layerEnd: duration })), view.c.depth, W, H)
    : new DOMMatrix();
  const camInv = cam.inverse();
  const toStage = (e: { clientX: number; clientY: number }): XY => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return through(camInv, [p.x, p.y]);
  };
  const ts = sourceTime(S, t, item.duration);
  const file = screenFile(String(fx.params.data ?? ''));
  const smooth = Number(evalParams(fx.params, SCREEN_PARAMS, ec).smooth) || 0;
  // before a track the corners are picture px on the frame being shown; after it, where the screen is at this moment
  const quad: XY[] | null = file ? screenQuadAt(file, placed, ts, smooth) : placed;
  if (!quad) return null;
  const shown = quad.map((p) => through(cam, pictureToStage(view, p[0], p[1])));
  const pause = () => ((window as any).__player as PlayerRef | undefined)?.pause();

  const drag = (index: number, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    pause();
    const merge = `${fx.id}.corners.${Date.now()}`;
    const base = quad;
    const start = stageToPicture(view, toStage(e));
    if (!start) return;
    const move = (ev: PointerEvent) => {
      const q = stageToPicture(view, toStage(ev));
      if (!q) return;
      const d: XY = [q[0] - start[0], q[1] - start[1]];
      const moved = base.map((p, i): XY => (index < 0 || index === i ? [p[0] + d[0], p[1] + d[1]] : p));
      if (file) {
        // the corners are held in the screen's own plane: the picture points go back to the reference frame
        const ref = moved.map((p, i) => (index < 0 || index === i ? planePointAt(file, ts, smooth, p, placed) : null));
        const prev = placed ?? [0, 1, 2, 3].map((i): XY => [file.quad[i * 2], file.quad[i * 2 + 1]]);
        writeCorners(layer.id, fx.id, prev.map((p, i) => ref[i] ?? p), file.ref, merge);
      } else writeCorners(layer.id, fx.id, moved, ts, merge);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stop.current = null;
    };
    stop.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  return <>
    <svg ref={svg} className="xf-overlay" style={{ '--px': k } as React.CSSProperties} viewBox={`0 0 ${W} ${H}`}>
      <path d={shown.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + ' Z'} className="xf-box xf-hit" onPointerDown={(e) => drag(-1, e)}
        style={{ stroke: '#ffcf52', strokeWidth: 2 * k, fill: 'rgba(255,207,82,0.06)' }} />
      {shown.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={6 * k} className="xf-handle xf-hit" style={{ cursor: 'grab', fill: '#ffcf52' }}
        onPointerDown={(e) => drag(i, e)}><title>{NAMES[i]}</title></circle>)}
    </svg>
    {say(file ? 'Drag a corner onto the screen\'s real corner: it stays there on every frame. Esc closes.'
      : 'Drag the corners onto the screen\'s four corners (on a frame where all of it shows), then Track screen. Esc closes.')}
  </>;
};
