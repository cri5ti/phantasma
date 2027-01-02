/// <reference lib="webworker" />
// Encoding and muxing an export off the main thread: frames arrive as VideoFrames (transferred), are encoded by
// WebCodecs (the GPU's encoder where there is one) and muxed into an MP4 with the song (AAC) by mediabunny; the file
// streams to the server in chunks as it grows (StreamTarget → PUT /api/export/write), so nothing big sits in memory.
import { AudioSample, AudioSampleSource, Mp4OutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource, type StreamTargetChunk } from 'mediabunny';

export type EncodeReq =
  | { type: 'start'; width: number; height: number; fps: number; codec: 'avc' | 'hevc'; bitrate: number; audio: { sampleRate: number; channels: number; bitrate: number } | null; write: string; enc: EncodeOpts }
  | { type: 'frame'; frame: VideoFrame; i: number; key?: boolean }
  | { type: 'audio'; planes: Float32Array[]; sampleRate: number; timestamp: number }
  | { type: 'finish' }
  | { type: 'abort' };

/** the encoder's settings (Settings → Playback & render → Render: the main thread reads them, a worker can't) */
export interface EncodeOpts {
  /** seconds between keyframes */
  keyframeSecs: number;
  bitrateMode: 'variable' | 'constant';
  hardware: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  /** the index at the front (the whole file is kept in memory until it is finished) */
  fastStart: boolean;
}

export type EncodeRes =
  | { type: 'ack'; i: number }
  | { type: 'started' }
  | { type: 'done'; bytes: number }
  | { type: 'error'; error: string };

const post = (m: EncodeRes) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let output: Output | null = null;
let video: VideoSampleSource | null = null;
let audio: AudioSampleSource | null = null;
let fps = 30;
let bytes = 0;
let failed = false;
/** work in order: each message waits for the one before (encoder backpressure included) */
let chain: Promise<unknown> = Promise.resolve();

function fail(e: unknown) {
  if (failed) return;
  failed = true;
  post({ type: 'error', error: String((e as Error)?.message ?? e) });
  output?.cancel().catch(() => undefined);
}

async function start(m: Extract<EncodeReq, { type: 'start' }>) {
  fps = m.fps;
  const writable = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      const r = await fetch(`${m.write}&pos=${chunk.position}`, { method: 'PUT', body: chunk.data });
      if (!r.ok) throw new Error(`writing the file failed: HTTP ${r.status} ${await r.text().catch(() => '')}`);
      bytes = Math.max(bytes, chunk.position + chunk.data.byteLength);
    },
  });
  output = new Output({ format: new Mp4OutputFormat({ fastStart: m.enc.fastStart ? 'in-memory' : false }), target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 1024 * 1024 }) });
  video = new VideoSampleSource({
    codec: m.codec, bitrate: m.bitrate, keyFrameInterval: m.enc.keyframeSecs, latencyMode: 'quality', bitrateMode: m.enc.bitrateMode,
    hardwareAcceleration: m.enc.hardware, sizeChangeBehavior: 'deny',
  });
  output.addVideoTrack(video, { frameRate: m.fps });
  if (m.audio) {
    audio = new AudioSampleSource({ codec: 'aac', bitrate: m.audio.bitrate });
    output.addAudioTrack(audio);
  }
  await output.start();
  post({ type: 'started' });
}

self.onmessage = (e: MessageEvent<EncodeReq>) => {
  const m = e.data;
  if (m.type === 'abort') {
    failed = true;
    output?.cancel().catch(() => undefined);
    return;
  }
  if (m.type === 'frame' && failed) { m.frame.close(); return; }
  chain = chain.then(async () => {
    if (failed) { if (m.type === 'frame') m.frame.close(); return; }
    try {
      if (m.type === 'start') await start(m);
      else if (m.type === 'frame') {
        const s = new VideoSample(m.frame, { timestamp: m.i / fps, duration: 1 / fps });
        await video!.add(s, m.key ? { keyFrame: true } : undefined);
        s.close();
        m.frame.close();
        post({ type: 'ack', i: m.i });
      } else if (m.type === 'audio') {
        if (!audio) return;
        const n = m.planes[0]?.length ?? 0;
        const data = new Float32Array(n * m.planes.length);
        m.planes.forEach((p, c) => data.set(p, c * n));
        const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: m.planes.length, sampleRate: m.sampleRate, timestamp: m.timestamp });
        await audio.add(s);
        s.close();
      } else if (m.type === 'finish') {
        await output!.finalize();
        post({ type: 'done', bytes });
      }
    } catch (err) {
      if (m.type === 'frame') { try { m.frame.close(); } catch { /* closed */ } }
      fail(err);
    }
  });
};
