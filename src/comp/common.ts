import type React from 'react';
import { parseColor, type ParamDef, type Values } from '../core/params';

/** Params every layer has (transform + look). */
export const COMMON_PARAMS: ParamDef[] = [
  { key: 'opacity', type: 'number', default: 1, min: 0, max: 1, step: 0.005, group: 'Layer' },
  { key: 'x', label: 'Offset X', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Layer' },
  { key: 'y', label: 'Offset Y', type: 'number', default: 0, min: -2000, max: 2000, step: 1, group: 'Layer' },
  { key: 'scale', type: 'number', default: 1, min: 0, max: 5, step: 0.001, group: 'Layer' },
  { key: 'rotation', type: 'number', default: 0, min: -360, max: 360, step: 0.1, group: 'Layer' },
  { key: 'blur', type: 'number', default: 0, min: 0, max: 80, step: 0.1, group: 'Look' },
  { key: 'brightness', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'contrast', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'saturate', type: 'number', default: 1, min: 0, max: 4, step: 0.01, group: 'Look' },
  { key: 'hue', label: 'Hue shift', type: 'number', default: 0, min: -180, max: 180, step: 1, group: 'Look' },
  { key: 'invert', type: 'number', default: 0, min: 0, max: 1, step: 0.01, group: 'Look' },
  // 3D: the layer is a flat card turned in perspective (no bending). Layers never intersect each other in depth —
  // each one is flattened in stack order, like cut-paper layers of a pop-up book.
  { key: 'rotX', label: 'Tilt X°', type: 'number', default: 0, min: -180, max: 180, step: 0.1, group: '3D', hint: 'rotation around the horizontal axis through the pivot (pop-up: hinge at the bottom, pivot Y = 1)' },
  { key: 'rotY', label: 'Turn Y°', type: 'number', default: 0, min: -180, max: 180, step: 0.1, group: '3D', hint: 'rotation around the vertical axis through the pivot (book page: pivot X = 0 or 1)' },
  { key: 'z', label: 'Depth Z', type: 'number', default: 0, min: -4000, max: 1500, step: 1, group: '3D', hint: 'move toward (+) / away from (−) the camera, px' },
  { key: 'pivotX', label: 'Pivot X', type: 'number', default: 0.5, min: -0.5, max: 1.5, step: 0.005, group: '3D', hint: '0 = left edge, 1 = right edge (follows Offset X/Y)' },
  { key: 'pivotY', label: 'Pivot Y', type: 'number', default: 0.5, min: -0.5, max: 1.5, step: 0.005, group: '3D', hint: '0 = top edge, 1 = bottom edge' },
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

/** The layer's 2D transform (applyTransform) as a matrix in stage px. */
export function layerMatrix(c: Values, W: number, H: number): DOMMatrix {
  return new DOMMatrix().translate(W / 2 + c.x, H / 2 + c.y).rotate(c.rotation).scale(c.scale).translate(-W / 2, -H / 2);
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
  const t2 = `rotate(${c.rotation}deg) scale(${c.scale})`;
  if (!has3d(c)) return { wrap: {}, transform: include2d ? `translate(${c.x}px, ${c.y}px) ${t2}` : 'none' };
  const dx = (c.pivotX - 0.5) * W, dy = (c.pivotY - 0.5) * H;
  // origin stays at the centre; move to the pivot, turn, move back (so 2D rotate/scale keep their centre pivot)
  const turn = `translate3d(${dx}px, ${dy}px, ${c.z}px) rotateX(${c.rotX}deg) rotateY(${c.rotY}deg) translate(${-dx}px, ${-dy}px)`;
  const transform = include2d
    ? `translate(${c.x}px, ${c.y}px) ${turn} ${t2}`
    // generator canvases draw x/y/rotate/scale themselves: only the turn, with the pivot following the offset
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
];

export const VIDEO_PARAMS: ParamDef[] = [
  ...MEDIA_PARAMS,
  { key: 'offset', label: 'Clip in (s)', type: 'number', default: 0, min: 0, max: 600, step: 0.01, group: 'Media', static: true },
  { key: 'speed', type: 'number', default: 1, min: 0.1, max: 4, step: 0.01, group: 'Media', static: true },
  { key: 'loop', type: 'bool', default: true, group: 'Media', static: true },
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

/** Apply the common transform (around stage centre) to a 2D context drawing in stage units. */
export function applyTransform(ctx: CanvasRenderingContext2D, c: Values, W: number, H: number) {
  ctx.translate(W / 2 + c.x, H / 2 + c.y);
  if (c.rotation) ctx.rotate((c.rotation * Math.PI) / 180);
  if (c.scale !== 1) ctx.scale(c.scale, c.scale);
  ctx.translate(-W / 2, -H / 2);
}

export function cssTransform(c: Values): string {
  return `translate(${c.x}px, ${c.y}px) rotate(${c.rotation}deg) scale(${c.scale})`;
}

/** Fitted media rect in stage units (before the layer transform). */
export function fitRect(fit: string, mw: number, mh: number, W: number, H: number, fx = 0.5, fy = 0.5) {
  if (fit === 'fill' || !mw || !mh) return { x: 0, y: 0, w: W, h: H };
  const s = fit === 'cover' ? Math.max(W / mw, H / mh) : Math.min(W / mw, H / mh);
  const w = mw * s, h = mh * s;
  return { x: (W - w) * fx, y: (H - h) * fy, w, h };
}
