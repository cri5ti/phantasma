// Still pictures (image clips) for the renderer, decoded once into ImageBitmaps (decoding happens off the main thread),
// kept while they're in use.
const cache = new Map<string, { p: Promise<ImageBitmap | null>; bmp: ImageBitmap | null; used: number; error?: string }>();
let tick = 0;
/** pictures kept around (the most recently used) */
const KEEP = 64;

/** the decoded picture at an absolute url (null when it can't be loaded: `imageError` says why) */
export function image(url: string): Promise<ImageBitmap | null> {
  let e = cache.get(url);
  if (e) { e.used = ++tick; return e.p; }
  const entry: { p: Promise<ImageBitmap | null>; bmp: ImageBitmap | null; used: number; error?: string } = { p: null as any, bmp: null, used: ++tick };
  entry.p = fetch(url, { mode: 'cors' })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((b) => createImageBitmap(b, { imageOrientation: 'from-image', premultiplyAlpha: 'premultiply', colorSpaceConversion: 'default' }))
    .then((bmp) => { entry.bmp = bmp; return bmp; })
    .catch((err) => { entry.error = `couldn't load ${url.split('/').pop()}: ${err?.message ?? err}`; return null; });
  cache.set(url, entry);
  if (cache.size > KEEP) {
    const old = [...cache.entries()].filter(([, v]) => v.bmp).sort((a, b) => a[1].used - b[1].used).slice(0, cache.size - KEEP);
    for (const [k, v] of old) { v.bmp?.close(); cache.delete(k); }
  }
  return entry.p;
}

/** the picture if it is decoded already */
export const imageNow = (url: string): ImageBitmap | null => cache.get(url)?.bmp ?? null;
export const imageError = (url: string) => cache.get(url)?.error;

/** forget a picture (changed on disk) */
export function forgetImage(url: string) {
  const e = cache.get(url);
  e?.bmp?.close();
  cache.delete(url);
}
