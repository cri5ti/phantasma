/// <reference lib="webworker" />
// Frame cache to disk, off the main thread: a rendered frame (ImageBitmap, transferred) is encoded as JPEG and uploaded
// to the project's frame cache (server/frameCacheApi.ts). One at a time, in order.
// (JPEG at 0.95: ~5 ms a half-size frame, 15 ms at 1080p, so it keeps up with playback; WebP took 65 / 190 ms for no
// better picture. Frames are opaque, so nothing is lost.)
let chain: Promise<unknown> = Promise.resolve();
let canvas: OffscreenCanvas | null = null;

self.onmessage = (e: MessageEvent<{ key: string; bmp: ImageBitmap; url: string }>) => {
  const { key, bmp, url } = e.data;
  chain = chain.then(async () => {
    let ok = false;
    try {
      if (!canvas || canvas.width !== bmp.width || canvas.height !== bmp.height) canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const g = canvas.getContext('2d')!;
      g.clearRect(0, 0, bmp.width, bmp.height);
      g.drawImage(bmp, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
      const r = await fetch(url, { method: 'PUT', body: blob });
      ok = r.ok;
    } catch { /* not stored: it stays a memory-only frame */ }
    bmp.close();
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ key, ok });
  });
};
