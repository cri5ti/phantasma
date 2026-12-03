// Background fade layer: a list of images that cross-fade into each other on their own clock (independent of the face morph,
// so the backdrop can breathe slower or faster than the faces). Each image drifts (slow zoom) while it is on screen.
// Deterministic in layer time; `pos` can drive it by keyframes with auto off, like the face morph.
import type { ParamDef, Values } from '../core/params';
import { imageFor } from './assets';
import type { FrameCtx, GenDef } from './types';

export const bgRefs = (p: Record<string, unknown>): string[] => String(p.images ?? '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);

const smooth5 = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);

const PARAMS: ParamDef[] = [
  { key: 'images', label: 'Images', type: 'text', default: '', static: true, group: 'Backgrounds', hint: 'project paths or media ids, comma separated, in play order (loops)' },
  { key: 'auto', label: 'Auto sequence', type: 'bool', default: true, static: true, group: 'Timing' },
  { key: 'hold', label: 'Hold (s)', type: 'number', default: 6, min: 0, max: 120, step: 0.1, static: true, group: 'Timing' },
  { key: 'fade', label: 'Fade (s)', type: 'number', default: 8, min: 0.1, max: 120, step: 0.1, static: true, group: 'Timing' },
  { key: 'pos', label: 'Position', type: 'number', default: 0, min: 0, max: 99, step: 0.01, group: 'Timing', hint: 'manual mode: 0 = first image, 0.5 = halfway to the second …' },
  { key: 'easing', type: 'select', default: 'smooth', options: ['linear', 'smooth'], static: true, group: 'Timing' },
  { key: 'zoom', label: 'Drift zoom', type: 'number', default: 0.08, min: 0, max: 1, step: 0.005, group: 'Motion', hint: 'extra scale gained over one hold + fade cycle' },
  { key: 'driftX', label: 'Drift X (px/s)', type: 'number', default: 0, min: -200, max: 200, step: 0.5, group: 'Motion' },
  { key: 'dim', label: 'Brightness', type: 'number', default: 1, min: 0, max: 2, step: 0.01, group: 'Look' },
];

export const bgFadeGen: GenDef = {
  id: 'bgfade',
  name: 'Background fade',
  category: 'fill',
  params: PARAMS,
  thumb: (p) => bgRefs(p)[0],
  draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
    const refs = bgRefs(p);
    const N = refs.length;
    if (!N) return;
    let pos: number;
    if (p.auto) {
      const cyc = Math.max(0.01, p.hold + p.fade);
      const t = Math.max(0, f.layerT);
      const k = Math.floor(t / cyc);
      const x = Math.min(1, Math.max(0, (t - k * cyc - p.hold) / p.fade));
      pos = k + (p.easing === 'linear' ? x : smooth5(x));
    } else pos = Math.max(0, p.pos);
    const k0 = Math.floor(pos);
    const e = pos - k0;
    const draw = (i: number, alpha: number, age: number) => {
      const img = imageFor(refs[i % N]);
      if (!img || alpha <= 0) return;
      const iw = img.naturalWidth, ih = img.naturalHeight;
      const s = Math.max(f.W / iw, f.H / ih) * (1 + (p.zoom * age) / 2);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.filter = p.dim === 1 ? 'none' : `brightness(${p.dim})`;
      ctx.drawImage(img, (f.W - iw * s) / 2 + p.driftX * f.layerT, (f.H - ih * s) / 2, iw * s, ih * s);
      ctx.restore();
    };
    // image i fades in over pos (i-1 → i), is full at i, fades out over (i → i+1): its age 0…2 drives the zoom continuously
    draw(k0, 1, pos - (k0 - 1));
    if (e > 0) draw(k0 + 1, e, pos - k0);
  },
};
