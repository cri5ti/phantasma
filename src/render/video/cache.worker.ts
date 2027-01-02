/// <reference lib="webworker" />
// Frame cache to disk, off the main thread: a rendered frame (ImageBitmap, transferred) is encoded as JPEG and uploaded
// to the project's frame cache (server/frameCacheApi.ts). One at a time, in order.
// (JPEG at 0.95, the default of Settings → Playback & render → Preview & cache → Disk frame quality: ~5 ms a half-size frame, 15 ms at 1080p, so it keeps up with playback; WebP took 65 / 190 ms for no
// better picture. Frames are opaque, so nothing is lost.)
let chain: Promise<unknown> = Promise.resolve();
let canvas: OffscreenCanvas | null = null;

self.onmessage = (e: MessageEvent<{ key: string; bmp: ImageBitmap; url: string; quality: number }>) => {
  const { key, bmp, url, quality } = e.data;
  chain = chain.then(async () => {
    let ok = false;
    let bytes: number | undefined;
    try {
      if (!canvas || canvas.width !== bmp.width || canvas.height !== bmp.height) canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const g = canvas.getContext('2d')!;
      g.clearRect(0, 0, bmp.width, bmp.height);
      g.drawImage(bmp, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      const r = await fetch(url, { method: 'PUT', body: blob });
      ok = r.ok;
      // (the folder's size after this write: the server's count)
      if (ok) bytes = ((await r.json().catch(() => null)) as { bytes?: number } | null)?.bytes;
    } catch { /* not stored: it stays a memory-only frame */ }
    bmp.close();
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ key, ok, bytes });
  });
};
