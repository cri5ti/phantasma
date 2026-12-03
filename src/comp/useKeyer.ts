// A clip's keyed picture: a canvas standing in for the <video> / <img>, redrawn when a source frame arrives (video: the
// element's frames; image: loaded here) and when the key settings change.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { cancelRender, continueRender, delayRender, getRemotionEnvironment } from 'remotion';
import { drawKeyed, type KeySpec } from './chromaKey';

/** the raw frame each keyed clip last drew (the editor's colour picker reads it) */
const frames = new Map<string, { source: CanvasImageSource; w: number; h: number }>();
export const sourceFrame = (layerId: string) => frames.get(layerId);

export const isRemote = (src: string) => /^https?:\/\//.test(src);

const sizeOf = (s: CanvasImageSource): [number, number] => {
  if (s instanceof HTMLVideoElement) return s.readyState >= 2 ? [s.videoWidth, s.videoHeight] : [0, 0];
  if (s instanceof HTMLImageElement) return [s.naturalWidth, s.naturalHeight];
  return [(s as HTMLCanvasElement).width, (s as HTMLCanvasElement).height];
};

export function useKeyer(layerId: string, opts: { active: boolean; spec: KeySpec | null; view: 'result' | 'matte' | 'source'; fullW: number; image: string | null }) {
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
    frames.set(layerId, { source, w, h });
    try {
      drawKeyed(cv, source, w, h, o.fullW, o.spec, o.view);
    } catch (e) {
      // a final render must not silently come out unkeyed
      if (getRemotionEnvironment().isRendering) cancelRender(e as Error);
      else console.error('[phantasma] key failed', e);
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

  const key = opts.active ? JSON.stringify([opts.spec, opts.view, opts.fullW]) : '';
  useLayoutEffect(() => { if (key) draw(); }, [key]);
  useEffect(() => () => { frames.delete(layerId); }, [layerId]);

  const image = opts.active ? opts.image : null;
  useLayoutEffect(() => {
    if (!image) return;
    const handle = delayRender(`Loading keyed image ${image}`);
    let on = true;
    const img = new Image();
    if (isRemote(image)) img.crossOrigin = 'anonymous';
    img.src = image;
    img.decode()
      .then(() => { if (on) { last.current = img; draw(); } continueRender(handle); })
      .catch((e) => { if (on && getRemotionEnvironment().isRendering) cancelRender(new Error(`couldn't load ${image}: ${e}`)); else continueRender(handle); });
    return () => { on = false; continueRender(handle); };
  }, [image]);

  return { canvas, onFrame };
}
