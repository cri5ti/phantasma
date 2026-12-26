// Exporting a video: every frame drawn by the same engine the editor previews with (engine.ts, its own instance, at the
// export's quality), handed to the encode worker (video/encode.worker.ts: WebCodecs + MP4 with the song as AAC), the
// file streamed into the project's out/ folder as it grows. A still is one frame as a PNG.
import { feedsVideo, songFile } from '../core/daw';
import { auditionOf, containerOf } from '../core/timeline';
import type { MediaItem, Project } from '../core/types';
import { Engine, RenderError } from './engine';
import { soundSegs, type SoundSeg } from '../core/clipSound';
import { loadSound, scheduleSegs } from './clipSound';
import type { EncodeReq, EncodeRes } from './video/encode.worker';
import { peakOf, wavPieces, type WavBits } from './wav';

export type ExportPreset = 'preview' | 'draft' | 'final';

export interface ExportOpts {
  project: Project;
  media: MediaItem[];
  /** a composition on its own instead of the main one */
  comp?: string | null;
  preset?: ExportPreset;
  /** range, seconds (default: all of it) */
  from?: number;
  to?: number;
  /** video bitrate, Mbit/s (default: by preset and size) */
  mbps?: number;
  codec?: 'avc' | 'hevc';
  /** the DAW mix's version when it is the song */
  mixVersion?: string | null;
  /** file name in out/ (default: <project>[-preset]-<date>.mp4) */
  name?: string;
  /** where the file goes: out/ (default), or the media folder's precomps/ (a prerendered composition: footage) */
  dest?: 'out' | 'precomps';
  /** a still: this second as a PNG instead of a video */
  still?: number;
  signal?: AbortSignal;
}

export interface ExportProgress {
  phase: 'loading' | 'rendering' | 'finishing' | 'done' | 'failed' | 'cancelled';
  done: number;
  total: number;
  /** frames per second so far */
  fps: number;
  /** seconds left (estimated) */
  eta: number | null;
  startedAt: number;
  finishedAt?: number;
  /** the written file (project-relative) */
  out?: string;
  error?: string;
  /** what the export does: size, preset… */
  summary?: string;
}

/** what each preset draws: output scale, generator / mask canvases, footage */
export const PRESETS: Record<ExportPreset, { scale: number; genScale: number; maskScale: number; proxies: boolean; bpp: number; name: string; desc: string }> = {
  preview: { scale: 0.5, genScale: 0.25, maskScale: 0.25, proxies: true, bpp: 0.12, name: 'Preview', desc: 'half-size output, quarter-res generators, proxies — to check timing and look fast' },
  draft: { scale: 1, genScale: 0.5, maskScale: 0.35, proxies: true, bpp: 0.2, name: 'Draft', desc: 'full-size output, half-res generators, proxies' },
  final: { scale: 1, genScale: 1, maskScale: 0.5, proxies: false, bpp: 0.35, name: 'Final', desc: 'full quality: original footage, full-res generators and masks' },
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

async function openFile(name: string, dest: 'out' | 'precomps' = 'out'): Promise<{ id: string; path: string }> {
  const r = await fetch('api/export/open', { method: 'POST', body: JSON.stringify({ name, dest }) });
  if (!r.ok) throw new Error(`can't create ${dest === 'precomps' ? 'the prerender' : `out/${name}`}: ${await r.text()}`);
  return r.json();
}
const closeFile = (id: string) => fetch('api/export/close', { method: 'POST', body: JSON.stringify({ id }) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`finishing the file failed: HTTP ${r.status}`))));
const abortFile = (id: string) => fetch('api/export/abort', { method: 'POST', body: JSON.stringify({ id }) }).catch(() => undefined);

/** the song (or the DAW mix) decoded, for the range being exported */
async function songAudio(p: Project, mixVersion: string | null | undefined, rate = 48000): Promise<AudioBuffer | null> {
  const dawMix = feedsVideo(p);
  if (dawMix && mixVersion === null) return null;
  const file = songFile(p);
  if (!file) return null;
  const url = file.split('/').map(encodeURIComponent).join('/') + (dawMix && mixVersion ? `?v=${mixVersion}` : '');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`can't read the song ${file}: HTTP ${r.status}`);
  const ctx = new OfflineAudioContext(2, 1, rate);
  return ctx.decodeAudioData(await r.arrayBuffer());
}

/**
 * The song (from `songOff` + t) and the clips' sound for [t0, t1) of the composition, mixed offline at 48 kHz: what the
 * preview plays, as one buffer starting at t0.
 */
async function mixRange(p: Project, song: AudioBuffer | null, songOff: number, segs: SoundSeg[], t0: number, t1: number, SR = 48000): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((t1 - t0) * SR)), SR);
  if (song) {
    const n = ctx.createBufferSource();
    n.buffer = song;
    n.connect(ctx.destination);
    n.start(0, Math.max(0, t0 + songOff));
  }
  const bufs = new Map<string, AudioBuffer | null>();
  await Promise.all([...new Map(segs.map((g) => [g.key, g])).values()].map(async (g) => bufs.set(g.key, await loadSound(p, g.src, g.key))));
  const missing = segs.filter((g) => !bufs.get(g.key)).map((g) => g.src);
  if (missing.length) throw new RenderError(`clip sound missing: ${[...new Set(missing)].join(', ')}`);
  scheduleSegs(ctx, ctx.destination, segs, bufs, t0, (t) => t - t0, p.tempo[0]?.bpm || 120);
  return ctx.startRendering();
}

/** The audio-only render: what the video would carry as sound, as a WAV for a music service (see exportAudio). */
export interface AudioExportOpts {
  project: Project;
  media: MediaItem[];
  comp?: string | null;
  /** range, seconds (default: all of it) */
  from?: number;
  to?: number;
  mixVersion?: string | null;
  bits?: WavBits;
  /** sample rate, Hz */
  rate?: 44100 | 48000;
  /** lower the whole mix so its peaks stay under -1 dBFS (never raises it) */
  limit?: boolean;
  name?: string;
  signal?: AbortSignal;
}

/** the audio formats the Render stage offers */
export const AUDIO_FORMATS: { id: string; bits: WavBits; rate: 44100 | 48000; name: string; desc: string }[] = [
  { id: 'streaming', bits: 16, rate: 44100, name: '16-bit · 44.1 kHz', desc: 'what Spotify and the other services ask for (CD quality)' },
  { id: 'hires', bits: 24, rate: 44100, name: '24-bit · 44.1 kHz', desc: 'more headroom for the service to convert from' },
  { id: 'master', bits: 24, rate: 48000, name: '24-bit · 48 kHz', desc: 'the video\'s own rate, as a master' },
];

/**
 * The sound of the timeline (the song or DAW mix, the clips' own sound, audio tracks — exactly what the video export muxes
 * in) rendered offline at the target rate and written as an uncompressed WAV into out/.
 */
export async function exportAudio(o: AudioExportOpts, onProgress: (p: ExportProgress) => void = () => {}): Promise<ExportProgress> {
  const p = o.project;
  const bits = o.bits ?? 16, rate = o.rate ?? 44100;
  const c = containerOf(p, o.comp ?? null);
  const prog: ExportProgress = { phase: 'loading', done: 0, total: 0, fps: 0, eta: null, startedAt: Date.now() };
  const tell = () => onProgress({ ...prog });
  let fileId: string | null = null;
  try {
    tell();
    const t0 = Math.max(0, o.from ?? 0), t1 = Math.min(c.duration, o.to ?? c.duration);
    if (!(t1 > t0)) throw new Error(`nothing to render: ${t0.toFixed(2)}–${t1.toFixed(2)} s`);
    const quiet = !!o.comp && p.comps?.find((x) => x.id === o.comp)?.kind === 'storyboard';
    const song = quiet ? null : await songAudio(p, o.mixVersion, rate).catch((e) => { throw new RenderError(String(e?.message ?? e)); });
    const songOff = o.comp ? auditionOf(p, o.comp) : 0;
    const segs = soundSegs(p, o.media, o.comp ?? null, t0, t1);
    if (!song && !segs.length) throw new RenderError('there is no sound on this timeline: no song, and no clip with sound');
    prog.phase = 'rendering';
    tell();
    const mix = await mixRange(p, song, songOff, segs, t0, t1, rate);
    if (o.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    const ch = [0, 1].map((k) => mix.getChannelData(Math.min(k, mix.numberOfChannels - 1)));
    const peak = peakOf(ch);
    const gain = o.limit && peak > 0.8913 ? 0.8913 / peak : 1;
    const out = peak * gain;
    const db = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dBFS` : 'silence');
    const file = await openFile(o.name ?? `${baseName(p, o.comp)}-audio-${bits}bit-${rate / 1000}k-${stamp()}.wav`);
    fileId = file.id;
    const size = 44 + mix.length * 2 * (bits / 8);
    prog.total = size;
    prog.phase = 'finishing';
    tell();
    let pos = 0;
    // pieces are small; batch them into ~8 MB requests
    let pend: Uint8Array[] = [], pendBytes = 0;
    const flush = async () => {
      if (!pendBytes) return;
      const body = new Uint8Array(pendBytes);
      let at = 0;
      for (const b of pend) { body.set(b, at); at += b.length; }
      const w = await fetch(`api/export/write?id=${encodeURIComponent(file.id)}&pos=${pos}`, { method: 'PUT', body });
      if (!w.ok) throw new Error(`writing the audio failed: HTTP ${w.status}`);
      pos += pendBytes; pend = []; pendBytes = 0;
      prog.done = pos;
      tell();
    };
    for (const piece of wavPieces(ch, rate, bits, gain)) {
      if (o.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
      pend.push(piece); pendBytes += piece.length;
      if (pendBytes >= 8 << 20) await flush();
    }
    await flush();
    await closeFile(file.id);
    fileId = null;
    const clipped = peak > 1 && gain === 1;
    prog.summary = `WAV ${bits}-bit · ${rate / 1000} kHz · stereo · ${(t1 - t0).toFixed(1)} s · peak ${db(out)}${gain < 1 ? ` (lowered ${(-20 * Math.log10(gain)).toFixed(1)} dB from ${db(peak)})` : ''}${clipped ? ' · CLIPPED: the mix goes over 0 dBFS, tick "Keep peaks under -1 dBFS" or lower the levels' : ''}${!song ? ' · no song, clip sound only' : ''}`;
    Object.assign(prog, { phase: 'done', done: size, out: file.path, finishedAt: Date.now() });
    tell();
    return prog;
  } catch (e) {
    const cancelled = (e as Error)?.name === 'AbortError' || o.signal?.aborted;
    if (fileId) await abortFile(fileId);
    Object.assign(prog, { phase: cancelled ? 'cancelled' : 'failed', error: cancelled ? undefined : String((e as Error)?.message ?? e), finishedAt: Date.now() });
    tell();
    return prog;
  }
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
/** <project> for the main timeline, <project>-<comp> for a composition on its own */
const baseName = (p: Project, comp?: string | null) => {
  const c = comp ? p.comps?.find((x) => x.id === comp)?.name : '';
  return [p.name || 'mv', c].filter(Boolean).join('-').replace(/[^\w-]+/g, '_');
};

export async function exportVideo(o: ExportOpts, onProgress: (p: ExportProgress) => void = () => {}): Promise<ExportProgress> {
  const preset = PRESETS[o.preset ?? 'final'];
  const p = o.project;
  const fps = p.fps;
  const c = containerOf(p, o.comp ?? null);
  const total = Math.max(1, Math.ceil(c.duration * fps));
  const prog: ExportProgress = { phase: 'loading', done: 0, total: 0, fps: 0, eta: null, startedAt: Date.now() };
  const tell = () => onProgress({ ...prog });
  const engine = new Engine();
  let fileId: string | null = null;
  let worker: Worker | null = null;
  try {
    engine.setScene({
      project: p, media: o.media, comp: o.comp, strict: true, scale: preset.scale, genScale: preset.genScale, maskScale: preset.maskScale,
      useProxies: preset.proxies, mixVersion: o.mixVersion,
    });
    tell();
    // ---- a still ----
    if (o.still !== undefined) {
      const f = Math.max(0, Math.min(total - 1, Math.round(o.still * fps)));
      prog.total = 1;
      prog.phase = 'rendering';
      tell();
      await engine.render(f);
      const blob = await (engine.canvas as OffscreenCanvas).convertToBlob({ type: 'image/png' });
      const file = await openFile(o.name ?? `${baseName(p, o.comp)}-still-${f}.png`);
      fileId = file.id;
      const w = await fetch(`api/export/write?id=${encodeURIComponent(file.id)}&pos=0`, { method: 'PUT', body: blob });
      if (!w.ok) throw new Error(`writing the still failed: HTTP ${w.status}`);
      await closeFile(file.id);
      fileId = null;
      Object.assign(prog, { phase: 'done', done: 1, out: file.path, finishedAt: Date.now() });
      tell();
      return prog;
    }
    // ---- a video ----
    const a = o.from !== undefined ? Math.max(0, Math.round(o.from * fps)) : 0;
    const b = o.to !== undefined ? Math.min(total - 1, Math.round(o.to * fps) - 1) : total - 1;
    if (!(b >= a)) throw new Error(`nothing to render: frames ${a}–${b}`);
    const n = b - a + 1;
    prog.total = n;
    const width = even(p.width * preset.scale), height = even(p.height * preset.scale);
    const bitrate = Math.round((o.mbps && o.mbps > 0 ? o.mbps * 1e6 : width * height * fps * preset.bpp));
    const codec = o.codec ?? 'avc';
    // a storyboard is script time: it has no song
    const quiet = !!o.comp && p.comps?.find((c) => c.id === o.comp)?.kind === 'storyboard';
    const songOnly = quiet ? null : await songAudio(p, o.mixVersion).catch((e) => { throw new RenderError(String(e?.message ?? e)); });
    // video clips' own sound, mixed with the song over the range (the mix then starts at the range's start)
    const songOff = o.comp ? auditionOf(p, o.comp) : 0;
    const segs = soundSegs(p, o.media, o.comp ?? null, a / fps, (b + 1) / fps);
    const mixed = segs.length ? await mixRange(p, songOnly, songOff, segs, a / fps, (b + 1) / fps) : null;
    const song = mixed ?? songOnly;
    const suffix = o.preset && o.preset !== 'final' ? `-${o.preset}` : '';
    const file = await openFile(o.name ?? `${baseName(p, o.comp)}${suffix}-${stamp()}.mp4`, o.dest);
    fileId = file.id;
    prog.summary = `${width}×${height} @ ${fps} · ${preset.name.toLowerCase()} · ${codec === 'hevc' ? 'HEVC' : 'H.264'} ${(bitrate / 1e6).toFixed(1)} Mbit/s${song ? ' · AAC' : ' · no audio'}`;

    worker = new Worker(new URL('./video/encode.worker.ts', import.meta.url), { type: 'module', name: 'encode' });
    const w = worker;
    let acked = -1;
    let wake: (() => void) | null = null;
    let failure: string | null = null;
    let finished: ((bytes: number) => void) | null = null;
    let started: (() => void) | null = null;
    w.onmessage = (e: MessageEvent<EncodeRes>) => {
      const m = e.data;
      if (m.type === 'ack') acked = m.i;
      else if (m.type === 'started') started?.();
      else if (m.type === 'done') finished?.(m.bytes);
      else if (m.type === 'error') failure = m.error;
      wake?.();
    };
    const send = (m: EncodeReq, tr: Transferable[] = []) => w.postMessage(m, tr);
    const writeUrl = new URL(`api/export/write?id=${encodeURIComponent(file.id)}`, location.href).href;
    await new Promise<void>((res, rej) => {
      started = res;
      const t = setInterval(() => { if (failure) { clearInterval(t); rej(new Error(failure)); } }, 100);
      send({ type: 'start', width, height, fps, codec, bitrate, audio: song ? { sampleRate: song.sampleRate, channels: Math.min(2, song.numberOfChannels), bitrate: 320_000 } : null, write: writeUrl });
    });
    // the song for the range (a composition on its own plays it from its audition point)
    if (song) {
      const sr = song.sampleRate, ch = Math.min(2, song.numberOfChannels);
      const s0 = mixed ? 0 : Math.round((a / fps + songOff) * sr), s1 = mixed ? song.length : Math.round(((b + 1) / fps + songOff) * sr);
      for (let s = s0; s < s1; s += sr) {
        const len = Math.min(sr, s1 - s);
        const planes = Array.from({ length: ch }, (_, k) => {
          const out = new Float32Array(len);
          const src = song.getChannelData(k);
          const from = Math.max(0, s), to = Math.min(src.length, s + len);
          if (to > from) out.set(src.subarray(from, to), from - s);
          return out;
        });
        send({ type: 'audio', planes, sampleRate: sr, timestamp: (s - s0) / sr }, planes.map((x) => x.buffer));
      }
    }
    prog.phase = 'rendering';
    tell();
    const t0 = performance.now();
    let lastTell = 0;
    for (let f = a; f <= b; f++) {
      if (o.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
      if (failure) throw new Error(failure);
      // decoding runs ahead of drawing
      for (let k = 1; k <= 3 && f + k <= b; k++) engine.prefetch(f + k);
      const i = f - a;
      const frame = await engine.render(f, (c) => new VideoFrame(c as OffscreenCanvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps) }));
      send({ type: 'frame', frame, i }, [frame]);
      // no more than a few frames waiting on the encoder
      while (i - acked > 6 && !failure) await new Promise<void>((r) => { wake = r; setTimeout(r, 200); });
      prog.done = i + 1;
      const now = performance.now();
      if (now - lastTell > 250 || f === b) {
        lastTell = now;
        prog.fps = prog.done / ((now - t0) / 1000);
        prog.eta = prog.fps > 0 ? (n - prog.done) / prog.fps : null;
        tell();
      }
    }
    prog.phase = 'finishing';
    tell();
    await new Promise<void>((res, rej) => {
      finished = () => res();
      const t = setInterval(() => { if (failure) { clearInterval(t); rej(new Error(failure)); } }, 100);
      send({ type: 'finish' });
    });
    await closeFile(file.id);
    fileId = null;
    Object.assign(prog, { phase: 'done', out: file.path, finishedAt: Date.now(), eta: 0 });
    tell();
    return prog;
  } catch (e) {
    const cancelled = (e as Error)?.name === 'AbortError' || o.signal?.aborted;
    worker?.postMessage({ type: 'abort' } satisfies EncodeReq);
    if (fileId) await abortFile(fileId);
    Object.assign(prog, { phase: cancelled ? 'cancelled' : 'failed', error: cancelled ? undefined : String((e as Error)?.message ?? e), finishedAt: Date.now() });
    tell();
    return prog;
  } finally {
    setTimeout(() => worker?.terminate(), 1000);
    engine.dispose();
  }
}
