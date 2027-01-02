import type React from 'react';
import { parseColor, type ParamDef, type Values } from '../core/params';
import { pivotOffset } from '../core/xform';
import { tintPush } from '../core/gradeConvert';

/** Params every layer has (transform + look). */
export const COMMON_PARAMS: ParamDef[] = [
  { key: 'opacity', type: 'number', default: 1, min: 0, max: 1, step: 0.005, group: 'Layer' },
  { key: 'x', label: 'Offset X', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Layer' },
  { key: 'y', label: 'Offset Y', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Layer' },
  { key: 'scale', type: 'number', default: 1, min: 0, max: 5, step: 0.001, group: 'Layer' },
  { key: 'rotation', type: 'number', default: 0, min: -360, max: 360, step: 0.1, group: 'Layer' },
  { key: 'pivotX', label: 'Center X', type: 'number', default: 0.5, min: -0.5, max: 1.5, step: 0.005, group: 'Layer', hint: 'transform center: the point Scale, Rotation and the 3D turns hold still. 0 = left edge, 1 = right edge of the stage (follows Offset X/Y)' },
  { key: 'pivotY', label: 'Center Y', type: 'number', default: 0.5, min: -0.5, max: 1.5, step: 0.005, group: 'Layer', hint: 'transform center: 0 = top edge, 1 = bottom edge of the stage' },
  { key: 'blur', type: 'number', default: 0, min: 0, max: 80, step: 0.1, group: 'Look' },
  { key: 'brightness', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'contrast', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'saturate', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'hue', label: 'Hue shift', type: 'number', default: 0, min: -180, max: 180, step: 1, group: 'Look' },
  { key: 'invert', type: 'number', default: 0, min: 0, max: 1, step: 0.01, group: 'Look' },
  // 3D: the layer is a flat card turned in perspective (no bending). Layers never intersect each other in depth —
  // each one is flattened in stack order, like cut-paper layers of a pop-up book.
  { key: 'rotX', label: 'Tilt X°', type: 'number', default: 0, min: -180, max: 180, step: 0.1, group: '3D', hint: 'rotation around the horizontal axis through the transform center (pop-up: hinge at the bottom, Center Y = 1)' },
  { key: 'rotY', label: 'Turn Y°', type: 'number', default: 0, min: -180, max: 180, step: 0.1, group: '3D', hint: 'rotation around the vertical axis through the transform center (book page: Center X = 0 or 1)' },
  { key: 'z', label: 'Depth Z', type: 'number', default: 0, min: -4000, max: 1500, step: 1, group: '3D', hint: 'move toward (+) / away from (−) the camera, px' },
  { key: 'persp', label: 'Perspective', type: 'number', default: 1800, min: 200, max: 12000, step: 10, group: '3D', hint: 'camera distance in px: smaller = stronger perspective' },
  { key: 'depth', label: 'Parallax depth', type: 'number', default: 1, min: 0, max: 3, step: 0.01, group: '3D',
    hint: 'distance for the camera parallax: equal to the camera Focus depth = stays put, smaller = behind (slides with the camera), bigger = in front (slides against it)' },
  // tint: a colour matrix (SVG filter) applied before the CSS look filters
  { key: 'tint', label: 'Tint colour', type: 'color', default: '#20304f', group: 'Tint' },
  { key: 'tintAmt', label: 'Tint amount', type: 'number', default: 0, min: 0, max: 1, step: 0.005, group: 'Tint' },
  { key: 'tintMode', label: 'Tint mode', type: 'select', default: 'multiply', options: ['multiply', 'colorize', 'fill', 'add'], group: 'Tint', static: true,
    hint: 'multiply = coloured light · colorize = luminance × colour · fill = flat colour (depth haze, silhouettes) · add = glow' },
];

/**
 * Project camera (Inspector → project → Camera): keyframe Pan X to truck left ↔ right around the subject.
 * Layers at the Focus depth stay put; farther layers (smaller depth) slide with the camera, nearer ones (bigger depth)
 * slide against it — fake 3D parallax with the subject held in place.
 */
export const CAMERA_PARAMS: ParamDef[] = [
  { key: 'camX', label: 'Pan X', type: 'number', default: 0, min: -1000, max: 1000, step: 0.5, group: 'Camera', hint: 'camera position, px per unit of depth away from the focus — keyframe it for a slow truck' },
  { key: 'camY', label: 'Pan Y', type: 'number', default: 0, min: -1000, max: 1000, step: 0.5, group: 'Camera' },
  { key: 'focus', label: 'Focus depth', type: 'number', default: 1, min: 0, max: 3, step: 0.01, group: 'Camera', hint: 'the depth that stays still (put the character here): layers in front move against the camera, layers behind move with it' },
  { key: 'camZoom', label: 'Zoom', type: 'number', default: 1, min: 0.2, max: 4, step: 0.001, group: 'Camera', hint: 'scaled by each layer\'s depth (far layers zoom less)' },
  { key: 'camRot', label: 'Roll°', type: 'number', default: 0, min: -45, max: 45, step: 0.05, group: 'Camera' },
];

export interface CamState { x: number; y: number; zoom: number; rot: number; focus: number }
export const CAM_IDENTITY: CamState = { x: 0, y: 0, zoom: 1, rot: 0, focus: 1 };

export function cameraState(c: Values): CamState {
  return { x: c.camX, y: c.camY, zoom: c.camZoom, rot: c.camRot, focus: c.focus };
}

/** The camera as a matrix in stage px for a layer at depth d (same as cameraCss with its centre origin). */
export function cameraMatrix(cam: CamState, d: number, W: number, H: number): DOMMatrix {
  const p = d - cam.focus;
  return new DOMMatrix().translate(W / 2 - cam.x * p, H / 2 - cam.y * p).rotate(-cam.rot * d).scale(1 + (cam.zoom - 1) * d).translate(-W / 2, -H / 2);
}

/** The layer's 2D transform (applyTransform) as a matrix in stage px: scale + rotation about the transform center, then the offset. */
export function layerMatrix(c: Values, W: number, H: number): DOMMatrix {
  const [dx, dy] = pivotOffset(c as { pivotX: number; pivotY: number }, W, H);
  const px = W / 2 + dx, py = H / 2 + dy;
  return new DOMMatrix().translate(px + c.x, py + c.y).rotate(c.rotation).scale(c.scale).translate(-px, -py);
}

/** CSS transform of the camera for a layer at parallax depth d (about the stage centre). */
export function cameraCss(cam: CamState, d: number): string | undefined {
  const p = d - cam.focus; // offset from the focus plane: < 0 behind (moves with the camera), > 0 in front (against it)
  const z = 1 + (cam.zoom - 1) * d;
  const tx = -cam.x * p, ty = -cam.y * p, r = -cam.rot * d;
  if (!tx && !ty && z === 1 && !r) return undefined;
  return `translate(${tx}px, ${ty}px) rotate(${r}deg) scale(${z})`;
}

const has3d = (c: Values) => !!(c.rotX || c.rotY || c.z);

/** CSS for the layer's 3D card turn: `perspective` goes on the wrapper, `transform` on the content (stage px). */
export function css3d(c: Values, W: number, H: number, include2d: boolean): { wrap: React.CSSProperties; transform: string } {
  // the origin stays at the stage centre: move to the transform center, turn / scale, move back
  const [dx, dy] = pivotOffset(c as { pivotX: number; pivotY: number }, W, H);
  const t2 = `translate(${dx}px, ${dy}px) rotate(${c.rotation}deg) scale(${c.scale}) translate(${-dx}px, ${-dy}px)`;
  if (!has3d(c)) return { wrap: {}, transform: include2d ? `translate(${c.x}px, ${c.y}px) ${t2}` : 'none' };
  const turn = `translate3d(${dx}px, ${dy}px, ${c.z}px) rotateX(${c.rotX}deg) rotateY(${c.rotY}deg) translate(${-dx}px, ${-dy}px)`;
  const transform = include2d
    ? `translate(${c.x}px, ${c.y}px) ${turn} ${t2}`
    // generator canvases draw x/y/rotate/scale themselves: only the turn, with the center following the offset
    : `translate(${c.x}px, ${c.y}px) ${turn} translate(${-c.x}px, ${-c.y}px)`;
  return { wrap: { perspective: `${Math.max(1, c.persp)}px`, perspectiveOrigin: '50% 50%' }, transform };
}

/** feColorMatrix values for the tint, or null when the tint is off. */
export function tintMatrix(c: Values): string | null {
  const a = Math.max(0, Math.min(1, Number(c.tintAmt) || 0));
  if (a <= 0.0005) return null;
  const [r8, g8, b8] = parseColor(String(c.tint));
  const col = [r8 / 255, g8 / 255, b8 / 255];
  const L = [0.2126, 0.7152, 0.0722];
  const rows = col.map((k, i) => {
    const id = [0, 0, 0].map((_, j) => (i === j ? 1 : 0));
    let m: number[], off = 0;
    switch (c.tintMode) {
      case 'colorize': m = id.map((v, j) => (1 - a) * v + a * k * L[j]); break;
      case 'fill': m = id.map((v) => (1 - a) * v); off = a * k; break;
      case 'add': m = id; off = a * k; break;
      default: m = id.map((v) => v * (1 - a + a * k)); // multiply
    }
    return [...m, 0, off].map((v) => +v.toFixed(4)).join(' ');
  });
  return [...rows, '0 0 0 1 0'].join('  ');
}

/** Generator layers only: echoes of the layer's own recent past, faded + blurred (deterministic, scrub-safe). */
export const TRAIL_PARAMS: ParamDef[] = [
  { key: 'trails', label: 'Echoes', type: 'number', default: 0, min: 0, max: 16, step: 1, group: 'Trails' },
  { key: 'trailStep', label: 'Step (s)', type: 'number', default: 0.04, min: 0.005, max: 0.3, step: 0.005, group: 'Trails', hint: 'time between echoes' },
  { key: 'trailDecay', label: 'Decay', type: 'number', default: 0.72, min: 0.1, max: 0.98, step: 0.01, group: 'Trails', hint: 'opacity multiplier per echo' },
  { key: 'trailBlur', label: 'Blur / echo', type: 'number', default: 4, min: 0, max: 30, step: 0.5, group: 'Trails' },
  { key: 'trailZoom', label: 'Zoom / echo', type: 'number', default: 1, min: 0.85, max: 1.15, step: 0.001, group: 'Trails', hint: '>1 echoes expand outward, <1 collapse inward' },
  { key: 'trailBlend', label: 'Echo blend', type: 'select', default: 'lighter', options: ['source-over', 'lighter', 'screen'], group: 'Trails', static: true },
  // feedback: re-use the previous frame instead of re-drawing N echoes (1 draw per frame)
  { key: 'trailMode', label: 'Trail mode', type: 'select', default: 'echo', options: ['echo', 'feedback'], group: 'Trails', static: true, hint: 'echo = N re-draws per frame · feedback = previous frame transformed + faded (much faster, smoother trails)' },
  { key: 'fbDecay', label: 'FB keep', type: 'number', default: 0.88, min: 0, max: 0.995, step: 0.001, group: 'Trails', hint: 'feedback: how much of the previous frame survives each frame' },
  { key: 'fbZoom', label: 'FB zoom', type: 'number', default: 1.01, min: 0.9, max: 1.1, step: 0.0005, group: 'Trails', hint: '>1 tunnels outward, <1 inward (per frame)' },
  { key: 'fbRotate', label: 'FB rotate°', type: 'number', default: 0, min: -10, max: 10, step: 0.05, group: 'Trails', hint: 'degrees per frame' },
  { key: 'fbDriftX', label: 'FB drift X', type: 'number', default: 0, min: -40, max: 40, step: 0.1, group: 'Trails', hint: 'stage px per frame' },
  { key: 'fbDriftY', label: 'FB drift Y', type: 'number', default: 0, min: -40, max: 40, step: 0.1, group: 'Trails' },
  { key: 'fbBlur', label: 'FB blur', type: 'number', default: 0.6, min: 0, max: 20, step: 0.05, group: 'Trails', hint: 'blur added per frame (stage px)' },
  { key: 'fbHue', label: 'FB hue°', type: 'number', default: 0, min: -30, max: 30, step: 0.1, group: 'Trails', hint: 'hue shift per frame — rainbow trails' },
  { key: 'fbBlend', label: 'FB blend', type: 'select', default: 'screen', options: ['source-over', 'lighter', 'screen'], group: 'Trails', static: true },
  { key: 'fbRes', label: 'FB resolution', type: 'select', default: '0.5', options: ['0.25', '0.5', '1'], group: 'Trails', static: true, hint: 'history buffer size — it is blurred anyway' },
  { key: 'fbWarm', label: 'FB warm-up', type: 'number', default: 45, min: 1, max: 240, step: 1, group: 'Trails', static: true, hint: 'max frames re-simulated after a jump (scrub / parallel render); more = exact long trails, slower seeks' },
];

export const MEDIA_PARAMS: ParamDef[] = [
  { key: 'fit', type: 'select', default: 'cover', options: ['cover', 'contain', 'fill'], group: 'Media', static: true },
  { key: 'focusX', label: 'Focus X', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Media' },
  { key: 'focusY', label: 'Focus Y', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Media' },
  { key: 'flipX', label: 'Flip X', type: 'bool', default: false, group: 'Media', static: true },
  { key: 'stretch', label: 'Width ×', type: 'number', default: 1, min: 0.1, max: 4, step: 0.001, group: 'Media', hint: 'stretches the picture sideways on top of Scale (1 = its own proportions)' },
];

export const VIDEO_PARAMS: ParamDef[] = [
  ...MEDIA_PARAMS,
  // time remap on: the keyframed `time` param (core/remap.ts timeDef) takes the place of in-point + speed
  { key: 'remap', label: 'Time remap', type: 'bool', default: false, group: 'Time remap', static: true, hint: 'keyframe which source second shows when (speed ramps, holds, reverse): adds a Time property keyed to play what the clip plays now' },
  { key: 'offset', label: 'Clip in (s)', type: 'number', default: 0, min: 0, max: 600, step: 0.01, group: 'Media', static: true },
  { key: 'speed', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Media', static: true, hint: '0 = freeze: shows the single frame at Clip in' },
  { key: 'flow', label: 'Optical flow', type: 'bool', default: false, group: 'Media', static: true, hint: 'play an optical-flow interpolated copy of the clip (smooth slow motion) — compute it below; off or not computed = the original frames' },
  { key: 'loop', type: 'bool', default: true, group: 'Time remap', static: true },
  // only with loop off (the inspector hides it otherwise)
  { key: 'hold', label: 'Hold last frame', type: 'bool', default: false, group: 'Time remap', static: true, hint: 'past the end of the footage the last frame stays on screen; off = the clip can\'t be made longer than its footage (from Clip in)' },
];

/** a composition placed as a clip */
export const COMP_PARAMS: ParamDef[] = [
  // (they matter when the composition's frame has another shape than the one it is placed in)
  { key: 'fit', type: 'select', default: 'cover', options: ['cover', 'contain', 'fill'], group: 'Composition', static: true, hint: 'a composition of another shape (16:9 in a vertical frame): cover fills the frame and cuts what sticks out, contain shows all of it' },
  { key: 'focusX', label: 'Focus X', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Composition', hint: 'which part shows when the sides are cut: 0 = left, 1 = right. Keyframe it to follow the subject' },
  { key: 'focusY', label: 'Focus Y', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Composition', hint: 'which part shows when top and bottom are cut: 0 = top, 1 = bottom' },
  { key: 'remap', label: 'Time remap', type: 'bool', default: false, group: 'Time remap', static: true, hint: 'keyframe which second of the composition shows when (speed ramps, holds, reverse): adds a Time property keyed to play what the clip plays now' },
  { key: 'offset', label: 'Comp in (s)', type: 'number', default: 0, min: 0, max: 600, step: 0.01, group: 'Composition', static: true },
  { key: 'loop', type: 'bool', default: false, group: 'Time remap', static: true },
  { key: 'precompose', label: 'Precompose', type: 'bool', default: false, group: 'Composition', static: true, hint: 'draw the composition\'s clips to one picture (at its own size), then run this clip\'s effects on it — green screen, edge blur, shaders, motion blur — as on footage. Slower; 3D turns of the clips inside are drawn flat' },
  { key: 'prerender', label: 'Prerender', type: 'bool', default: false, group: 'Composition', static: true, hint: 'play the composition\'s prerendered video (media/precomps/) instead of drawing its clips: fast. Off, or no prerender yet = the live composition. Sound, in and out points, loop and time remap work as before' },
];

export function cssFilter(c: Values, tintId?: string | null): string {
  const f: string[] = [];
  if (tintId) f.push(`url(#${tintId})`);
  if (c.blur > 0) f.push(`blur(${c.blur}px)`);
  if (c.brightness !== 1) f.push(`brightness(${c.brightness})`);
  if (c.contrast !== 1) f.push(`contrast(${c.contrast})`);
  if (c.saturate !== 1) f.push(`saturate(${c.saturate})`);
  if (c.hue) f.push(`hue-rotate(${c.hue}deg)`);
  if (c.invert > 0) f.push(`invert(${c.invert})`);
  return f.join(' ') || 'none';
}

/** Apply the common transform (layerMatrix) to a 2D context drawing in stage units. */
export function applyTransform(ctx: CanvasRenderingContext2D, c: Values, W: number, H: number) {
  const [dx, dy] = pivotOffset(c as { pivotX: number; pivotY: number }, W, H);
  const px = W / 2 + dx, py = H / 2 + dy;
  ctx.translate(px + c.x, py + c.y);
  if (c.rotation) ctx.rotate((c.rotation * Math.PI) / 180);
  if (c.scale !== 1) ctx.scale(c.scale, c.scale);
  ctx.translate(-px, -py);
}

/**
 * How much of the frame a fitted picture `r` leaves showing around it, per side (stage px, measured on the picture before
 * the clip's transform and the camera): what an edge blur has to grow it by to fill the frame.
 */
export function frameNeed(c: Values, cam: CamState, r: { x: number; y: number; w: number; h: number }, flipX: boolean, W: number, H: number) {
  const limit = 2 * Math.max(W, H);
  // turned in 3D: not worth projecting, a generous margin does it
  if (has3d(c)) return { l: W / 2, t: H / 2, r: W / 2, b: H / 2 };
  let M = cameraMatrix(cam, c.depth, W, H).multiply(layerMatrix(c, W, H));
  if (flipX) M = M.translate(W / 2, 0).scale(-1, 1).translate(-W / 2, 0);
  if (Math.abs(M.a * M.d - M.b * M.c) < 1e-6) return { l: 0, t: 0, r: 0, b: 0 };
  const inv = M.inverse();
  const pts = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => inv.transformPoint({ x, y }));
  const side = (n: number) => (n > 0.5 ? Math.min(limit, n) : 0);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { l: side(r.x - Math.min(...xs)), t: side(r.y - Math.min(...ys)), r: side(Math.max(...xs) - r.x - r.w), b: side(Math.max(...ys) - r.y - r.h) };
}

/** The rect a media clip's picture takes (MEDIA_PARAMS values `m`): fitted, then stretched sideways about the stage centre. */
export function mediaRect(m: Values, mw: number, mh: number, W: number, H: number) {
  const r = fitRect(m.fit, mw, mh, W, H, m.focusX, m.focusY);
  const s = Number.isFinite(m.stretch) && m.stretch > 0 ? m.stretch : 1;
  return s === 1 ? r : { x: W / 2 + (r.x - W / 2) * s, y: r.y, w: r.w * s, h: r.h };
}

/** Fitted media rect in stage units (before the layer transform). */
export function fitRect(fit: string, mw: number, mh: number, W: number, H: number, fx = 0.5, fy = 0.5) {
  if (fit === 'fill' || !mw || !mh) return { x: 0, y: 0, w: W, h: H };
  const s = fit === 'cover' ? Math.max(W / mw, H / mh) : Math.min(W / mw, H / mh);
  const w = mw * s, h = mh * s;
  return { x: (W - w) * fx, y: (H - h) * fy, w, h };
}

// ---- colour grading ---------------------------------------------------------------------------------------------
// Color correction (comp/effects): one primary grade. Its stages, in order, each skipped while it is neutral:
//   1. a transfer curve per channel: exposure + white balance, the primary wheels (gain and offset, lift, gamma), contrast
//   2. hue + saturation (one colour matrix)
//   3. colour boost (vibrance): saturation that leaves already-saturated colours alone (chroma-weighted blend)
//   4. a second curve per channel: the tone sliders and the log wheels, each in its part of the range, then black / white points
// Everything works on the encoded (sRGB) values. A neutral grade does nothing at all.
// Each wheel is three plain numbers (one a channel): its master is what they share, its colour what sets them apart
// (core/wheels.ts), so every wheel can be keyframed, modulated, copied and set by agents like any other setting.

const RGB = [['R', 'Red'], ['G', 'Green'], ['B', 'Blue']] as const;
const wheel = (key: string, label: string, group: string, o: { default: number; min: number; max: number; step: number; hint: string }): ParamDef[] =>
  RGB.map(([c, name]) => ({ key: `g${c}${key}`, label: `${label} ${name.toLowerCase()}`, type: 'number', group, ...o }));

/** the log wheels' ranges: where the shadows end and the highlights begin (each fades over ±RANGE_SOFT) */
export const LOW_RANGE = 0.275, HIGH_RANGE = 0.725, RANGE_SOFT = 0.275;

export const GRADE_PARAMS: ParamDef[] = [
  { key: 'gMix', label: 'Amount', type: 'number', default: 1, min: 0, max: 1, step: 0.005, group: 'Balance', hint: 'how much of this correction: 0 = none of it, 1 = all' },
  { key: 'gExposure', label: 'Exposure', type: 'number', default: 0, min: -4, max: 4, step: 0.01, group: 'Balance', hint: 'stops (+1 = twice as bright)' },
  { key: 'gTemp', label: 'Temperature', type: 'number', default: 0, min: -100, max: 100, step: 0.5, group: 'Balance', hint: 'cool (−) ↔ warm (+)' },
  { key: 'gTintGM', label: 'Tint', type: 'number', default: 0, min: -100, max: 100, step: 0.5, group: 'Balance', hint: 'green (−) ↔ magenta (+)' },
  { key: 'gContrast', label: 'Contrast', type: 'number', default: 0, min: -1, max: 1, step: 0.005, group: 'Balance', hint: 'S-curve around the pivot (black and white points stay put)' },
  { key: 'gPivot', label: 'Contrast pivot', type: 'number', default: 0.45, min: 0.1, max: 0.9, step: 0.005, group: 'Balance', hint: 'the grey level contrast turns around' },
  { key: 'gSat', label: 'Saturation', type: 'number', default: 1, min: 0, max: 3, step: 0.005, group: 'Balance' },
  { key: 'gVibrance', label: 'Color boost', type: 'number', default: 0, min: -1, max: 1, step: 0.005, group: 'Balance', hint: 'vibrance: saturation for the muted colours only (skin and already-vivid colours are spared)' },
  { key: 'gHue', label: 'Hue', type: 'number', default: 0, min: -180, max: 180, step: 0.5, group: 'Balance', hint: 'rotate all hues (degrees)' },

  { key: 'gBlacks', label: 'Blacks', type: 'number', default: 0, min: -0.5, max: 0.5, step: 0.002, group: 'Tones', hint: 'lift (+) or crush (−) the black point' },
  { key: 'gShadows', label: 'Shadows', type: 'number', default: 0, min: -1, max: 1, step: 0.005, group: 'Tones' },
  { key: 'gMids', label: 'Midtones', type: 'number', default: 0, min: -1, max: 1, step: 0.005, group: 'Tones' },
  { key: 'gHighlights', label: 'Highlights', type: 'number', default: 0, min: -1, max: 1, step: 0.005, group: 'Tones' },
  { key: 'gWhites', label: 'Whites', type: 'number', default: 0, min: -0.5, max: 0.5, step: 0.002, group: 'Tones', hint: 'raise (+) or pull down (−) the white point' },

  ...wheel('Lift', 'Lift', 'Primary wheels', { default: 0, min: -0.5, max: 0.5, step: 0.001, hint: 'raises or lowers the dark end; white stays where it is' }),
  ...wheel('Gamma', 'Gamma', 'Primary wheels', { default: 1, min: 0.2, max: 3, step: 0.002, hint: 'above 1 brightens the midtones; black and white stay where they are' }),
  ...wheel('Gain', 'Gain', 'Primary wheels', { default: 1, min: 0, max: 2, step: 0.002, hint: 'multiplies the channel: most at the bright end; black stays where it is' }),
  ...wheel('Off', 'Offset', 'Primary wheels', { default: 0, min: -0.5, max: 0.5, step: 0.001, hint: 'added to the whole channel, dark to bright' }),

  ...wheel('Shad', 'Shadow', 'Log wheels', { default: 0, min: -0.4, max: 0.4, step: 0.001, hint: 'added to the dark tones only (up to Low range)' }),
  ...wheel('Mid', 'Midtone', 'Log wheels', { default: 0, min: -0.4, max: 0.4, step: 0.001, hint: 'added to the tones between Low range and High range' }),
  ...wheel('High', 'Highlight', 'Log wheels', { default: 0, min: -0.4, max: 0.4, step: 0.001, hint: 'added to the bright tones only (from High range)' }),
  { key: 'gLowRange', label: 'Low range', type: 'number', default: LOW_RANGE, min: 0, max: 0.6, step: 0.002, group: 'Log wheels', hint: 'where the shadows end, for the log wheels and the tone sliders' },
  { key: 'gHighRange', label: 'High range', type: 'number', default: HIGH_RANGE, min: 0.4, max: 1, step: 0.002, group: 'Log wheels', hint: 'where the highlights begin, for the log wheels and the tone sliders' },

  // the areas it was matched by (core/areaMatch.ts), as JSON
  { key: 'areas', label: 'Matched areas', type: 'text', default: '', static: true, hidden: true, group: 'Balance' },
];
/** the settings that say where something happens, not how much of it: Amount leaves them alone */
const PLACES = new Set(['gPivot', 'gLowRange', 'gHighRange', 'gMix']);
const GRADED = GRADE_PARAMS.filter((d) => d.type === 'number' && !PLACES.has(d.key));
/** the settings on their way from neutral (0) to what they are (1) */
function partly(g: Values, mix: number): Values {
  const out = { ...g };
  for (const d of GRADED) { const v = g[d.key], n = d.default as number; if (typeof v === 'number' && v !== n) out[d.key] = n + (v - n) * mix; }
  return out;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** a look's colours as log wheels: [colour, amount] for the shadows, midtones and highlights */
const split = (t: { shad?: [string, number]; mid?: [string, number]; high?: [string, number] }): Record<string, number> =>
  Object.fromEntries(([['Shad', t.shad], ['Mid', t.mid], ['High', t.high]] as const).flatMap(([k, v]) => (v ? tintPush(v[0]).map((p, i) => [`g${RGB[i][0]}${k}`, +(v[1] * p).toFixed(4)]) : [])));

/** starting looks; values not listed are neutral */
export const GRADE_PRESETS: Record<string, Record<string, number>> = {
  'Teal & orange': { gContrast: 0.25, gSat: 1.05, gVibrance: 0.2, ...split({ shad: ['#1d6f86', 0.55], high: ['#ff9b45', 0.45], mid: ['#c98a5c', 0.1] }) },
  'Warm film': { gTemp: 22, gContrast: 0.18, gBlacks: 0.04, gSat: 0.9, ...split({ high: ['#ffd59a', 0.3], shad: ['#5b3a2a', 0.25] }) },
  'Cool night': { gTemp: -35, gExposure: -0.4, gContrast: 0.2, gSat: 0.8, ...split({ shad: ['#1b2f6b', 0.6], high: ['#a9d4ff', 0.2] }) },
  'Bleach bypass': { gSat: 0.45, gContrast: 0.45, gBlacks: -0.03, gWhites: 0.05, gMids: -0.05 },
  'Faded matte': { gBlacks: 0.12, gWhites: -0.06, gContrast: -0.15, gSat: 0.85, ...split({ shad: ['#4a5a6a', 0.25] }) },
  'Neon pop': { gVibrance: 0.7, gSat: 1.2, gContrast: 0.3, gExposure: 0.1, ...split({ mid: ['#ff3fbf', 0.12] }) },
  'Mono': { gSat: 0, gContrast: 0.25 },
  'Sepia': { gSat: 0, gContrast: 0.1, ...split({ mid: ['#a8794a', 0.55], high: ['#ffe2b0', 0.3], shad: ['#3a2412', 0.35] }) },
};

type Tables = [string, string, string];
export interface GradeSpec {
  /** feComponentTransfer tableValues per channel (or null: identity) */
  tables: Tables | null;
  /** feColorMatrix values for hue + saturation (or null) */
  matrix: string | null;
  /** vibrance amount (−1..1), 0 = none */
  vibrance: number;
  /** the second curves (tones and log wheels), after the matrix and the vibrance */
  post?: Tables | null;
}

const N_STEPS = 64;
const tablesOf = (curve: (x: number, ch: number) => number): Tables =>
  [0, 1, 2].map((ch) => Array.from({ length: N_STEPS }, (_, i) => clamp01(curve(i / (N_STEPS - 1), ch)).toFixed(4)).join(' ')) as Tables;

/** the grade as filter parts, or null when it is neutral */
export function gradeSpec(g: Values): GradeSpec | null {
  if (typeof g.gMix === 'number' && g.gMix !== 1 && Number.isFinite(g.gMix)) {
    if (g.gMix <= 0) return null;
    g = partly(g, Math.min(1, g.gMix));
  }
  const n = (k: string, d: number) => (typeof g[k] === 'number' && Number.isFinite(g[k]) ? g[k] as number : d);
  const w = (k: string, d: number) => RGB.map(([c]) => n(`g${c}${k}`, d));
  const not = (d: number) => (v: number) => v !== d;
  const exp = Math.pow(2, n('gExposure', 0));
  const temp = n('gTemp', 0) / 100, gm = n('gTintGM', 0) / 100;
  const wb = [1 + 0.22 * temp + 0.06 * gm, 1 + 0.02 * temp - 0.16 * gm, 1 - 0.22 * temp + 0.06 * gm];
  const gain = w('Gain', 1), off = w('Off', 0), lift = w('Lift', 0), gam = w('Gamma', 1);
  const con = n('gContrast', 0), piv = Math.min(0.95, Math.max(0.05, n('gPivot', 0.45)));
  const k = con >= 0 ? 1 + 2 * con : 1 / (1 - 2 * con); // slope at the pivot
  const tables = exp !== 1 || temp || gm || gain.some(not(1)) || off.some(not(0)) || lift.some(not(0)) || gam.some(not(1)) || con
    ? tablesOf((x, ch) => {
      x *= exp * wb[ch];                                     // exposure + white balance
      x = off[ch] + x * gain[ch];                            // gain, offset
      x += lift[ch] * (1 - x);                               // lift: turns about white
      x = Math.pow(clamp01(x), 1 / Math.max(0.05, gam[ch])); // gamma
      if (con) x = x < piv ? piv * Math.pow(x / piv, k) : 1 - (1 - piv) * Math.pow((1 - x) / (1 - piv), k); // S-curve
      return x;
    }) : null;

  const sh = n('gShadows', 0), mid = n('gMids', 0), hi = n('gHighlights', 0);
  const wS = w('Shad', 0), wM = w('Mid', 0), wH = w('High', 0);
  const blacks = n('gBlacks', 0), whites = n('gWhites', 0);
  const lo = n('gLowRange', LOW_RANGE), up = n('gHighRange', HIGH_RANGE);
  const post = sh || mid || hi || blacks || whites || [...wS, ...wM, ...wH].some(not(0))
    ? tablesOf((x, ch) => {
      const ws = 1 - smooth(lo - RANGE_SOFT, lo + RANGE_SOFT, x), wh = smooth(up - RANGE_SOFT, up + RANGE_SOFT, x), wm = Math.max(0, 1 - ws - wh);
      x += 0.35 * (sh * ws + mid * wm + hi * wh);            // the tone sliders
      x += wS[ch] * ws + wM[ch] * wm + wH[ch] * wh;          // the log wheels
      return blacks + clamp01(x) * (1 + whites - blacks);    // black / white points
    }) : null;

  // hue rotation × saturation (luminance-preserving, Rec.709 weights — the SVG definitions)
  const sat = n('gSat', 1), hue = (n('gHue', 0) * Math.PI) / 180;
  let matrix: string | null = null;
  if (sat !== 1 || hue) {
    const L = [0.2126, 0.7152, 0.0722];
    const S = [0, 1, 2].map((r) => [0, 1, 2].map((c) => (r === c ? sat + (1 - sat) * L[c] : (1 - sat) * L[c])));
    const cs = Math.cos(hue), sn = Math.sin(hue);
    const Hm = [
      [0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928],
      [0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.14, 0.072 - cs * 0.072 - sn * 0.283],
      [0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072],
    ];
    const M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => S[r][0] * Hm[0][c] + S[r][1] * Hm[1][c] + S[r][2] * Hm[2][c]));
    matrix = [...M.map((row) => [...row, 0, 0].map((v) => +v.toFixed(5)).join(' ')), '0 0 0 1 0'].join('  ');
  }
  const vibrance = Math.max(-1, Math.min(1, n('gVibrance', 0)));
  if (!tables && !matrix && !vibrance && !post) return null;
  return { tables, matrix, vibrance, post };
}
