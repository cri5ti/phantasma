// Picking a colour on the player (Inspector → Effects → Green screen or Replace colour → Pick): meanwhile the player shows
// only that clip, as it goes into the effect; a click maps back through camera / layer transform / flip / fit to that
// picture and takes the median colour around the spot.
import React, { useEffect, useRef, useState } from 'react';
import { trackedCommon } from '../comp/effects/track';
import { CAMERA_PARAMS, cameraMatrix, cameraState, COMMON_PARAMS, layerMatrix, mediaRect, MEDIA_PARAMS } from '../comp/common';
import { sourceFrame } from '../render/sourceFrames';
import { evalParams } from '../core/params';
import { editEffect } from './effectActions';
import { containerOf } from '../core/timeline';
import { store, useStore, useTempo, useTime, outOf } from './store';

const R = 3; // sample (2R+1)² source pixels

export const KeyOverlay: React.FC = () => {
  const view = useStore((s) => s.keyView);
  const layer = useStore((s) => containerOf(s.project, s.comp).layers.find((l) => l.id === s.keyView?.id));
  const project = useStore((s) => s.project);
  const comp = useStore((s) => s.comp);
  const media = useStore((s) => s.media);
  const audio = useStore((s) => s.audio);
  const t = useTime();
  const tempo = useTempo();
  const svg = useRef<SVGSVGElement>(null);
  const [miss, setMiss] = useState('');
  const picking = view?.view === 'pick', param = view?.param ?? 'kColor';
  useEffect(() => {
    setMiss('');
    if (!view) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      store.set({ keyView: null });
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [view]);

  if (!view || !layer) return null;
  const { width: W, height: H } = outOf({ project, comp });
  const here = t >= layer.start && t < layer.end;
  const msg = !here ? 'move the playhead onto the clip' : miss || (picking ? `click ${param === 'kColor' ? 'the screen' : 'a spot'} to take its colour · Esc cancels` : param === 'kColor' ? 'matte: white = kept · Esc closes' : 'white = replaced · Esc closes');

  const pick = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const frame = sourceFrame(layer.id);
    if (!frame || !here) return setMiss('no frame of this clip on screen yet');
    const ec = { t, audio, tempo, layerStart: layer.start, layerEnd: layer.end };
    const layers = store.state.comp ? containerOf(store.state.project, store.state.comp).layers : project.layers;
    const c = trackedCommon(layer, evalParams(layer.params, COMMON_PARAMS, ec), ec, { layers, media: new Map(media.map((x) => [x.id, x])), W, H });
    const m = evalParams(layer.params, MEDIA_PARAMS, ec);
    const item = media.find((x) => x.id === layer.media);
    // a generated picture is the whole stage, its transform already drawn into it
    const made = layer.kind === 'gen';
    const r = made ? { x: 0, y: 0, w: W, h: H } : mediaRect(m, item?.width || frame.w, item?.height || frame.h, W, H);
    let M = made ? new DOMMatrix() : layerMatrix(c, W, H);
    if (project.camera && !comp) {
      const cv = evalParams(project.camera, CAMERA_PARAMS, { t, audio, tempo, layerStart: 0, layerEnd: project.duration });
      M = cameraMatrix(cameraState(cv), c.depth, W, H).multiply(M);
    }
    if (!made && m.flipX) M = M.translate(W / 2, 0).scale(-1, 1).translate(-W / 2, 0);
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    const q = at.matrixTransform(M.inverse());
    const u = (q.x - r.x) / r.w, v = (q.y - r.y) / r.h;
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return setMiss('that spot is outside the footage');
    const size = 2 * R + 1;
    const cvs = document.createElement('canvas');
    cvs.width = cvs.height = size;
    const g = cvs.getContext('2d', { willReadFrequently: true })!;
    let d: Uint8ClampedArray;
    try {
      g.drawImage(frame.source, Math.floor(u * frame.w) - R, Math.floor(v * frame.h) - R, size, size, 0, 0, size, size);
      d = g.getImageData(0, 0, size, size).data;
    } catch {
      return setMiss("can't read this footage's pixels (streamed clip? download it first)");
    }
    const ch = [0, 1, 2].map((k) => {
      const a: number[] = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) a.push(d[i + k]);
      return a.sort((x, y) => x - y)[a.length >> 1];
    });
    if (ch[0] === undefined) return setMiss('that spot is transparent');
    const hex = '#' + ch.map((x) => x!.toString(16).padStart(2, '0')).join('');
    editEffect(layer.id, view.fx, (fx) => { fx.params[param] = hex; fx.enabled = true; });
    store.set({ keyView: null });
  };

  return (
    <>
      {picking ? <svg ref={svg} className="key-overlay" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" onPointerDown={pick} /> : null}
      <div className="mesh-msg">{msg}</div>
    </>
  );
};
