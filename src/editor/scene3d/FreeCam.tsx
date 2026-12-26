// The free camera's face: the pointer's moves (a dolly, a head, a crane, an arc), the numbers of where it stands, and an overlay
// with the scene's cameras drawn as frames, the guides and the pivot. State and keys: free.ts, maths: src/core/freeCam.ts.
//
//   drag            look: pan and tilt, the picture follows the pointer (as in a street view)
//   Shift + drag    slide: the camera moves sideways and up / down so the picture follows the pointer exactly where it is in the
//   (or middle)     middle (the distance is that of what is there)
//   ⌘ / Ctrl + drag arc: circle the pivot (double-click sets it; else what is in the middle of the picture)
//   wheel           dolly toward what is under the pointer; a sideways scroll trucks
//   ⌘ + wheel       the lens (a pinch on a trackpad is the same)
//   right button    the head looks as the pointer moves, and W A S D Q E fly (the wheel sets the speed)
//   Alt             fine: a tenth, on all of it
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { activeCamera, aspectOf, type BlenderScene } from '../../core/blenderScene';
import { arc, frameCorners, look, rayThrough, sceneCameras, shift, slide, toScreen, viewProj, withLens, DEG, type V3 } from '../../core/freeCam';
import { tip } from '../Tooltip';
import { copyBlender, depthAt, edit, farDepth, flySpeed, flyWheel, fly, fovNow, leaveFree, level, lookAtPivot, seat, setField, setPivot } from './free';
import { s3, useS3 } from './state';

// ---- the pointer ------------------------------------------------------------------------------------------------------------

const ARC = 0.3 * DEG; // an arc shot: radians of the circle for a pixel of drag
const clampNum = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** `wrap` is everything the pointer works on, `holder` the picture inside it (its place gives where in the frame the pointer is) */
export function useFreeInput(wrap: React.RefObject<HTMLElement | null>, holder: React.RefObject<HTMLElement | null>, aspect: number) {
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    type Drag = { mode: 'look' | 'fps' | 'slide' | 'arc'; id: number; x: number; y: number; depth: number; pivot: V3 };
    let drag: Drag | null = null;
    const rect = () => holder.current!.getBoundingClientRect();
    const norm = (e: { clientX: number; clientY: number }): [number, number] => { const r = rect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    const skip = (e: Event) => !s3.get().free || !!(e.target as Element | null)?.closest?.('[data-nodrag]');
    /** a point under a place of the picture (null: nothing there) */
    const pointAt = (nx: number, ny: number): { p: V3; t: number } | null => {
      const u = s3.get();
      const t = depthAt(nx, ny);
      if (t === null || !u.cam) return null;
      const r = rayThrough(u.cam, aspect, nx, ny);
      return { p: [r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t, r.o[2] + r.d[2] * t], t };
    };

    const down = (e: PointerEvent) => {
      if (skip(e) || e.button > 2) return;
      const mode: Drag['mode'] = e.button === 2 ? 'fps' : e.button === 1 ? 'slide' : e.metaKey || e.ctrlKey ? 'arc' : e.shiftKey ? 'slide' : 'look';
      const mid = pointAt(0.5, 0.5);
      const u = s3.get();
      const depth = mid?.t ?? farDepth();
      const pivot: V3 = u.pivot ?? mid?.p ?? (u.cam ? [u.cam.pos[0], u.cam.pos[1], u.cam.pos[2]] : [0, 0, 0]);
      drag = { mode, id: e.pointerId, x: e.clientX, y: e.clientY, depth, pivot };
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
      if (mode === 'fps') fly(true);
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (!dx && !dy) return;
      const fine = e.altKey ? 0.1 : 1;
      const h = Math.max(1, rect().height);
      const k = (fovNow() / h) * fine; // radians a pixel covers
      const d = drag;
      if (d.mode === 'look') edit((c) => look(c, dx * k, dy * k));
      else if (d.mode === 'fps') edit((c) => look(c, -dx * k, -dy * k));
      else if (d.mode === 'slide') { const wp = ((2 * d.depth * Math.tan(fovNow() / 2)) / h) * fine; edit((c) => slide(c, -dx * wp, dy * wp)); }
      else edit((c) => arc(c, d.pivot, -dx * ARC * fine, dy * ARC * fine));
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.mode === 'fps') fly(false);
      drag = null;
      try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    const wheel = (e: WheelEvent) => {
      if (skip(e)) return;
      e.preventDefault();
      const u = s3.get();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
      const dy = e.deltaY * unit, dx = e.deltaX * unit;
      const fine = e.altKey ? 0.1 : 1;
      if (u.flying) { flyWheel(dy); return; }
      if (e.ctrlKey || e.metaKey) { edit((c) => withLens(c, c.lens * Math.exp(-clampNum(dy, -40, 40) * 0.004 * fine))); return; }
      const cam = u.cam;
      if (!cam) return;
      const [nx, ny] = norm(e);
      const t = Math.max(0.3, depthAt(nx, ny) ?? farDepth());
      if (Math.abs(dy) >= Math.abs(dx)) {
        // a dolly toward what is under the pointer: the distance to it shrinks by a share a notch, and grows when scrolling the other way
        const s = -clampNum(dy, -60, 60) * 0.0022 * fine;
        const r = rayThrough(cam, aspect, nx, ny), m = t * (1 - Math.exp(-s));
        edit((c) => shift(c, [r.d[0] * m, r.d[1] * m, r.d[2] * m]));
      } else {
        const wp = (2 * t * Math.tan(fovNow() / 2)) / Math.max(1, rect().height);
        edit((c) => slide(c, clampNum(dx, -60, 60) * wp * 0.6 * fine, 0));
      }
    };
    const dbl = (e: MouseEvent) => {
      if (skip(e)) return;
      const [nx, ny] = norm(e);
      const hit = pointAt(nx, ny);
      setPivot(hit ? hit.p : null);
    };
    const menu = (e: Event) => { if (s3.get().free) e.preventDefault(); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('dblclick', dbl);
    el.addEventListener('contextmenu', menu);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('dblclick', dbl);
      el.removeEventListener('contextmenu', menu);
    };
  }, [wrap, holder, aspect]);
}

// ---- the overlay -------------------------------------------------------------------------------------------------------------

const NEAR_W = 0.05;

/** the segment between two world points as screen points, cut where it goes behind the camera (null: all of it is behind) */
function segment(vp: ArrayLike<number>, a: V3, b: V3): [number, number, number, number] | null {
  let pa = toScreen(vp, a), pb = toScreen(vp, b);
  if (pa.w < NEAR_W && pb.w < NEAR_W) return null;
  if (pa.w < NEAR_W || pb.w < NEAR_W) {
    const [bad, good] = pa.w < NEAR_W ? [a, b] : [b, a];
    const wb = toScreen(vp, bad).w, wg = toScreen(vp, good).w;
    const t = (NEAR_W - wb) / (wg - wb);
    const cut: V3 = [bad[0] + (good[0] - bad[0]) * t, bad[1] + (good[1] - bad[1]) * t, bad[2] + (good[2] - bad[2]) * t];
    if (pa.w < NEAR_W) pa = toScreen(vp, cut); else pb = toScreen(vp, cut);
  }
  return [pa.x, pa.y, pb.x, pb.y];
}

/** the scene's cameras as frames in the picture (the one the scene looks through brighter; click a name to fly there), the guides, the pivot */
export const FreeOverlay: React.FC<{ scene: BlenderScene; w: number; h: number }> = ({ scene, w, h }) => {
  const cam = useS3((s) => s.cam);
  const frame = useS3((s) => s.frame);
  const camera = useS3((s) => s.camera);
  const pivot = useS3((s) => s.pivot);
  const rigs = useS3((s) => s.rigs);
  const guides = useS3((s) => s.guides);
  if (!cam) return null;
  const aspect = aspectOf(scene.meta.scene);
  const vp = viewProj(cam, aspect);
  const px = (x: number) => x * w, py = (y: number) => y * h;
  const on = activeCamera(scene.meta, frame, camera);
  const cams = rigs ? sceneCameras(scene, frame) : [];
  const piv = pivot ? toScreen(vp, pivot) : null;
  return (
    <svg className="s3-overlay" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {guides ? (
        <g className="guides">
          {[1 / 3, 2 / 3].map((t) => <React.Fragment key={t}><line x1={px(t)} y1={0} x2={px(t)} y2={h} /><line x1={0} y1={py(t)} x2={w} y2={py(t)} /></React.Fragment>)}
          <line x1={px(0.5) - 8} y1={py(0.5)} x2={px(0.5) + 8} y2={py(0.5)} /><line x1={px(0.5)} y1={py(0.5) - 8} x2={px(0.5)} y2={py(0.5) + 8} />
        </g>
      ) : null}
      {cams.map(({ index, cam: c }) => {
        const mine = index === on;
        const o: V3 = [c.world[12], c.world[13], c.world[14]];
        const k = frameCorners(c, aspect, 0.5);
        const up: V3[] = [k[0], k[1], [(k[0][0] + k[1][0]) / 2 + (k[0][0] - k[3][0]) * 0.35, (k[0][1] + k[1][1]) / 2 + (k[0][1] - k[3][1]) * 0.35, (k[0][2] + k[1][2]) / 2 + (k[0][2] - k[3][2]) * 0.35]];
        const lines: ([number, number, number, number] | null)[] = [
          ...k.map((p) => segment(vp, o, p)), ...k.map((p, i) => segment(vp, p, k[(i + 1) % 4])), segment(vp, up[0], up[2]), segment(vp, up[2], up[1]),
        ];
        const at = toScreen(vp, o);
        return (
          <g key={index} className={`rig ${mine ? 'on' : ''}`}>
            {lines.map((l, i) => (l ? <line key={i} x1={px(l[0])} y1={py(l[1])} x2={px(l[2])} y2={py(l[3])} /> : null))}
            {at.w > NEAR_W && at.x > -0.1 && at.x < 1.1 && at.y > -0.1 && at.y < 1.1 ? (
              <text x={px(at.x) + 6} y={py(at.y) - 6} data-nodrag onClick={() => seat(index)}><title>Fly the free camera to {scene.meta.objects[index].name}</title>{scene.meta.objects[index].name}</text>
            ) : null}
          </g>
        );
      })}
      {piv && piv.w > NEAR_W ? (
        <g className="pivot"><circle cx={px(piv.x)} cy={py(piv.y)} r={7} /><line x1={px(piv.x) - 12} y1={py(piv.y)} x2={px(piv.x) + 12} y2={py(piv.y)} /><line x1={px(piv.x)} y1={py(piv.y) - 12} x2={px(piv.x)} y2={py(piv.y) + 12} /></g>
      ) : null}
    </svg>
  );
};

// ---- the numbers ---------------------------------------------------------------------------------------------------------------

const wrapDeg = (r: number) => { const d = r / DEG; return ((((d + 180) % 360) + 360) % 360) - 180; };

/** a number with a label that scrubs it (drag the label; Shift: ten times, Alt: a tenth) and a box to type in (↑ / ↓ step it) */
const Num: React.FC<{ label: string; value: number; step: number; digits: number; unit?: string; help: string; onSet: (v: number) => void }> = ({ label, value, step, digits, unit, help, onSet }) => {
  const [text, setText] = useState<string | null>(null);
  const scrub = useRef<{ x: number; v: number; id: number } | null>(null);
  const commit = () => { if (text !== null && text.trim() !== '' && Number.isFinite(Number(text))) onSet(Number(text)); setText(null); };
  const mod = (e: { shiftKey: boolean; altKey: boolean }) => (e.altKey ? 0.1 : e.shiftKey ? 10 : 1);
  return (
    <label className="s3-num" {...tip(help, 'Drag the name to change it (Shift: ten times, Alt: a tenth), or type a value')}>
      <span className="name" onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); scrub.current = { x: e.clientX, v: value, id: e.pointerId }; }}
        onPointerMove={(e) => { const s = scrub.current; if (s && s.id === e.pointerId) onSet(+(s.v + ((e.clientX - s.x) / 4) * step * mod(e)).toFixed(4)); }}
        onPointerUp={() => { scrub.current = null; }}>{label}</span>
      <input value={text ?? value.toFixed(digits)} onFocus={(e) => { setText(value.toFixed(digits)); e.currentTarget.select(); }} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { commit(); e.currentTarget.blur(); } else if (e.key === 'Escape') { setText(null); e.currentTarget.blur(); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = (Number(text ?? value) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * mod(e); setText(n.toFixed(digits)); onSet(n); }
        }} />
      {unit ? <i>{unit}</i> : null}
    </label>
  );
};

/** the free camera's bar over the picture: where it stands as numbers, and its few buttons */
export const FreePanel: React.FC<{ aspect: number }> = ({ aspect }) => {
  const cam = useS3((s) => s.cam);
  const pivot = useS3((s) => s.pivot);
  const glide = useS3((s) => s.glide);
  const guides = useS3((s) => s.guides);
  const rigs = useS3((s) => s.rigs);
  const flying = useS3((s) => s.flying);
  useS3((s) => s.speed); // (the flying line shows it)
  if (!cam) return null;
  const fov = 2 * Math.atan(Math.tan(fovNow() / 2) * aspect) / DEG;
  return (
    <>
      <div className="s3-free" data-nodrag>
        <div className="s3-row">
        <span className="title"><L.Drone /> Free camera</span>
        <Num label="X" value={cam.pos[0]} step={0.05} digits={3} unit="m" help="Position, east–west (Blender’s X)" onSet={(v) => setField('x', v)} />
        <Num label="Y" value={cam.pos[1]} step={0.05} digits={3} unit="m" help="Position, north–south (Blender’s Y)" onSet={(v) => setField('y', v)} />
        <Num label="Z" value={cam.pos[2]} step={0.05} digits={3} unit="m" help="Height (Blender’s Z)" onSet={(v) => setField('z', v)} />
        <span className="sep" />
        <Num label="Pan" value={wrapDeg(cam.pan)} step={0.5} digits={2} unit="°" help="Pan: the turn about the vertical (0 looks along +Y, positive turns left)" onSet={(v) => setField('pan', v)} />
        <Num label="Tilt" value={cam.tilt / DEG} step={0.5} digits={2} unit="°" help="Tilt: up is positive" onSet={(v) => setField('tilt', v)} />
        <Num label="Roll" value={wrapDeg(cam.roll)} step={0.25} digits={2} unit="°" help="Roll: the lean of the horizon (H sets it level)" onSet={(v) => setField('roll', v)} />
        <span className="sep" />
        <Num label="Lens" value={cam.lens} step={1} digits={1} unit="mm" help="Focal length on the camera’s sensor ([ and ] step through stock lenses)" onSet={(v) => setField('lens', v)} />
        <span className="dim fov">{fov.toFixed(0)}° wide</span>
        <span className="grow" />
        <button className="dw-tb" onClick={() => seat()} {...tip('Fly to the camera', 'Put the free camera where the picture’s camera is, lens and all', 'Shift+V')}><L.Video /></button>
        <button className="dw-tb" onClick={level} {...tip('Level the horizon', 'Roll back to 0°', 'H')}><L.MoveHorizontal /></button>
        <button className="dw-tb" disabled={!pivot} onClick={lookAtPivot} {...tip('Look at the pivot', 'Turn toward the point set with a double-click (the camera stays where it is)')}><L.Crosshair /></button>
        <button className={`dw-tb ${glide ? 'on' : ''}`} onClick={() => s3.set({ glide: !glide })} {...tip('Glide', 'On: the camera eases to where a move sends it, as a head on a fluid base does. Off: it is there at once')}><L.Waves /></button>
        <button className={`dw-tb ${guides ? 'on' : ''}`} onClick={() => s3.set({ guides: !guides })} {...tip('Guides', 'Thirds and the middle over the picture')}><L.Grid3x3 /></button>
        <button className={`dw-tb ${rigs ? 'on' : ''}`} onClick={() => s3.set({ rigs: !rigs })} {...tip('The scene’s cameras', 'Every camera of the scene drawn as a frame; click one’s name to fly there')}><L.Cctv /></button>
        <button className="dw-tb" onClick={() => void copyBlender()} {...tip('Copy for Blender', 'Puts Python on the clipboard: paste it in Blender’s Text editor and run it to put the camera you flew from (the scene’s, if none) exactly here, with this lens', '⌘⇧C')}><L.Copy /></button>
        <button className="dw-tb" onClick={leaveFree} {...tip('Back to the scene’s camera', undefined, 'V')}><L.X /></button>
      </div>
      </div>
      <div className="s3-freehelp">
        {flying ? <span className="fly">flying · {flySpeed().toFixed(2)} m/s (wheel: speed · Shift: faster · Alt: slower)</span> : (
          <>
            <span><b>drag</b> look</span><span><b>⇧ drag</b> slide</span><span><b>⌘ drag</b> arc</span><span><b>wheel</b> dolly</span><span><b>⌘ wheel</b> lens</span>
            <span><b>right button + W A S D Q E</b> fly</span><span><b>double-click</b> pivot</span><span><b>⌥</b> fine</span><span><b>⌥ arrows</b> nudge 1 cm</span>
          </>
        )}
      </div>
    </>
  );
};

