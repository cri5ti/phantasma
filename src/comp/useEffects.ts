// A footage clip's processed picture: a canvas standing in for the <video> / <img>, redrawn when a source frame arrives
// (video: the element's frames; image: loaded here) and when what the effects draw from changes.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { cancelRender, continueRender, delayRender, getRemotionEnvironment } from 'remotion';
import type { FrameCtx } from '../gen/types';
import { NO_SIDES, runEffects, type Sides, type Step } from './effects';
import { applyMotionBlur, type BlurPlan } from './effects/motion';

/** the picture each processed clip last drew (the editor's colour picker reads it: in pick view, the key's input) */
const frames = new Map<string, { source: CanvasImageSource; w: number; h: number }>();
export const sourceFrame = (layerId: string) => frames.get(layerId);
export const setSourceFrame = (layerId: string, source: CanvasImageSource, w: number, h: number) => frames.set(layerId, { source, w, h });

export const isRemote = (src: string) => /^https?:\/\//.test(src);

const sizeOf = (s: CanvasImageSource): [number, number] => {
  if (s instanceof HTMLVideoElement) return s.readyState >= 2 ? [s.videoWidth, s.videoHeight] : [0, 0];
  if (s instanceof HTMLImageElement) return [s.naturalWidth, s.naturalHeight];
  return [(s as HTMLCanvasElement).width, (s as HTMLCanvasElement).height];
};

// A still goes to the GPU every time its effects redraw. Straight from an <img> the browser decodes the file again for
// each upload (~90 ms at 3.5k wide); from a canvas it takes under a millisecond. So it is drawn into one, once.
function asCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return c;
}

export interface FxOpts {
  active: boolean;
  steps: Step[];
  matte: boolean;
  f: FrameCtx;
  /** the fitted picture's size on the stage (px), the footage's own width (0 = unknown), see Picture */
  rw: number;
  rh: number;
  itemW: number;
  need: Sides;
  res: number;
  /** image clips: the file to load */
  image: string | null;
  /** motion blur: the picture goes on from here onto a stage-sized canvas, placed and averaged over the shutter */
  blur?: BlurPlan | null;
  /** changes when the result would */
  sig: string;
  /** the canvas has a new picture */
  drawn?: () => void;
}

export function useEffectsCanvas(layerId: string, opts: FxOpts) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<CanvasImageSource | null>(null);
  const live = useRef(opts);
  live.current = opts;
  const listening = useRef(new WeakSet<HTMLVideoElement>());

  const draw = useCallback(() => {
    const cv = canvas.current, source = last.current;
    if (!cv || !source) return;
    const [w, h] = sizeOf(source);
    if (!w || !h) return;
    const o = live.current;
    try {
      const out = runEffects(layerId, { img: source, w, h, sx: w / o.rw, sy: h / o.rh, unit: w / (o.itemW || w), pad: NO_SIDES, need: o.need, res: o.res }, o.steps, o.f, o.matte);
      setSourceFrame(layerId, out.img, out.w, out.h);
      const b = o.blur;
      const shown = b ? { img: applyMotionBlur(out.img as TexImageSource, out.w, out.h, b), w: b.outW, h: b.outH } : out;
      if (cv.width !== shown.w || cv.height !== shown.h) { cv.width = shown.w; cv.height = shown.h; }
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, shown.w, shown.h);
      g.drawImage(shown.img, 0, 0, shown.w, shown.h);
      cv.dataset.drawn = '1';
      o.drawn?.();
    } catch (e) {
      // a final render must not silently come out without its effects
      if (getRemotionEnvironment().isRendering) cancelRender(e as Error);
      else console.error('[phantasma] effects failed', e);
    }
  }, [layerId]);

  /** <OffthreadVideo onVideoFrame> — must keep its identity, or Remotion reloads / resubscribes */
  const onFrame = useCallback((source: CanvasImageSource) => {
    last.current = source;
    // preview: also catch frames that land without a new "video frame" callback (first load, paused seeks)
    if (source instanceof HTMLVideoElement && !listening.current.has(source)) {
      listening.current.add(source);
      for (const ev of ['loadeddata', 'seeked']) source.addEventListener(ev, () => { if (last.current === source) draw(); });
    }
    draw();
  }, [draw]);

  const sig = opts.active ? opts.sig : '';
  useLayoutEffect(() => { if (sig) draw(); }, [sig]);
  useEffect(() => () => { frames.delete(layerId); }, [layerId]);

  const image = opts.active ? opts.image : null;
  useLayoutEffect(() => {
    if (!image) return;
    const handle = delayRender(`Loading image ${image}`);
    let on = true;
    const img = new Image();
    if (isRemote(image)) img.crossOrigin = 'anonymous';
    img.src = image;
    img.decode()
      .then(() => { if (on) { last.current = asCanvas(img); draw(); } continueRender(handle); })
      .catch((e) => { if (on && getRemotionEnvironment().isRendering) cancelRender(new Error(`couldn't load ${image}: ${e}`)); else continueRender(handle); });
    return () => { on = false; continueRender(handle); };
  }, [image]);

  return { canvas, onFrame };
}
