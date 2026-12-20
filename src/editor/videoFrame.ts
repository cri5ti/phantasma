// A single frame of a video, at the file's own resolution (not the proxy or the size it is shown at), as a png — for the
// clipboard. A video element of its own loads the file, so what the card or the player is showing doesn't matter.

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
/** a media / card path as a url (the page is the project's, so relative); a full url stays as it is */
export const fileUrl = (src: string) => (/^(https?:|blob:|data:)/.test(src) ? src : enc(src.replace(/^\/+/, '')));

/** a video element with the file loaded (metadata only); free it with `closeVideo` */
async function openVideo(src: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  try {
    await new Promise<void>((ok, fail) => { v.onloadedmetadata = () => ok(); v.onerror = () => fail(new Error('the video could not be loaded')); v.src = fileUrl(src); });
    if (!v.videoWidth) throw new Error('the video has no picture');
    return v;
  } catch (e) { closeVideo(v); throw e; }
}

function closeVideo(v: HTMLVideoElement) {
  v.removeAttribute('src');
  v.load();
}

/** show the frame at `time` seconds (`'first'` / `'last'`: the first / the last frame of the file) and wait until it is presented */
async function seekFrame(v: HTMLVideoElement, time: number | 'first' | 'last', fps: number) {
  const half = 0.5 / Math.max(1, fps); // the middle of a frame, so the seek lands on that frame and not its neighbour
  const last = Number.isFinite(v.duration) ? Math.max(0, v.duration - half) : 0;
  const t = time === 'first' ? 0 : time === 'last' ? last : Math.max(0, Math.min(last, time + half));
  await new Promise<void>((ok, fail) => { v.onseeked = () => ok(); v.onerror = () => fail(new Error('the frame could not be read')); if (Math.abs(v.currentTime - t) < 1e-6) ok(); else v.currentTime = t; });
  // the picture of that moment is ready once a frame has been presented
  await new Promise<void>((ok) => { const f = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => void }).requestVideoFrameCallback; if (f) { f.call(v, () => ok()); setTimeout(ok, 300); } else ok(); });
}

/** the frame shown at `time` seconds (`'first'` / `'last'`: the first / the last frame of the file) */
export async function videoFrame(src: string, time: number | 'first' | 'last', fps = 30): Promise<Blob> {
  const v = await openVideo(src);
  try {
    await seekFrame(v, time, fps);
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('could not read the frame');
    return blob;
  } finally {
    closeVideo(v);
  }
}

/** small pictures (at most `side` px on the long side) of a video at these times (s), for looking at the colours */
export async function videoPictures(src: string, times: number[], fps = 30, side = 160): Promise<ImageData[]> {
  const v = await openVideo(src);
  try {
    const k = Math.min(1, side / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(v.videoWidth * k)); c.height = Math.max(1, Math.round(v.videoHeight * k));
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const out: ImageData[] = [];
    for (const t of times) {
      await seekFrame(v, t, fps);
      g.drawImage(v, 0, 0, c.width, c.height);
      out.push(g.getImageData(0, 0, c.width, c.height));
    }
    return out;
  } finally {
    closeVideo(v);
  }
}

/** a small picture of an image file, the same way */
export async function imagePicture(src: string, side = 160): Promise<ImageData> {
  const img = new Image();
  await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error('the image could not be loaded')); img.src = fileUrl(src); });
  const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}

/** put a frame of a video on the system clipboard as an image. Call it straight from a click (the clipboard wants a user gesture; the frame is read while it is written). */
export function copyVideoFrame(src: string, time: number | 'first' | 'last', fps?: number): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': videoFrame(src, time, fps) })]);
}
