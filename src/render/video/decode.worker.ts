/// <reference lib="webworker" />
// Video decoding off the main thread: each footage file is demuxed here (mediabunny) and decoded by WebCodecs; the
// frames go back as VideoFrames (transferred, no copy). A file keeps one decoding cursor that reads forward in
// presentation order: requests that move forward (playback, export, a slow scrub) continue it, so every packet is
// decoded once; a jump back, a long jump forward or a cancel starts a new one at the keyframe before the moment asked.
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink, type VideoSample } from 'mediabunny';

export type DecodeReq =
  | { type: 'frame'; id: number; src: string; t: number }
  | { type: 'cancel'; src?: string }
  | { type: 'close'; src: string };

export type DecodeRes =
  | { type: 'frame'; id: number; frame: VideoFrame | null; ts: number; dur: number; error?: string };

/** a forward jump past this (s) starts a new cursor instead of decoding the way there */
const JUMP = 3;
const EPS = 1e-6;

interface Cursor {
  it: AsyncGenerator<VideoSample, void, unknown>;
  /** the sample read last (the one showing at the moments up to the next) */
  cur: VideoSample | null;
  /** the one after it, read to know where `cur` ends */
  next: VideoSample | null;
  done: boolean;
}

/** why this browser can't decode a file: no WebCodecs at all (an insecure page, e.g. http://<lan-ip>) vs. a codec it lacks */
function why(codec: string | null, src: string): string {
  const name = src.split('/').pop();
  if (typeof VideoDecoder === 'undefined')
    return `this page has no WebCodecs${self.isSecureContext ? '' : ` (not a secure context: open it as http://localhost or over https, not http://${self.location.hostname})`} — can't decode ${codec ?? 'the video'} (${name})`;
  return `this browser can't decode ${codec ?? 'the video'} (${name}); use Chrome or Edge, which include H.264`;
}

class Source {
  private ready: Promise<{ sink: VideoSampleSink; first: number; frameLen: number } | null>;
  private cursor: Cursor | null = null;
  /** requests run one after another */
  private chain: Promise<unknown> = Promise.resolve();
  private gen = 0;
  error = '';

  constructor(readonly src: string) {
    this.ready = (async () => {
      try {
        const input = new Input({ source: new UrlSource(src), formats: ALL_FORMATS });
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error('no video track');
        if (!(await track.canDecode())) throw new Error(why(track.codec, src));
        const first = await track.getFirstTimestamp();
        const stats = await track.computePacketStats(60).catch(() => null);
        const frameLen = stats?.averagePacketRate ? 1 / stats.averagePacketRate : 1 / 30;
        return { sink: new VideoSampleSink(track), first, frameLen };
      } catch (e: any) {
        this.error = String(e?.message ?? e);
        return null;
      }
    })();
  }

  request(id: number, t: number) {
    const gen = this.gen;
    this.chain = this.chain.then(() => this.serve(id, t, gen)).catch((e) => {
      this.error = String(e?.message ?? e);
      this.drop();
      reply({ type: 'frame', id, frame: null, ts: 0, dur: 0, error: this.error });
    });
  }

  private async serve(id: number, t: number, gen: number) {
    // cancelled while it waited its turn
    if (gen !== this.gen) return reply({ type: 'frame', id, frame: null, ts: 0, dur: 0, error: 'cancelled' });
    const r = await this.ready;
    if (!r) return reply({ type: 'frame', id, frame: null, ts: 0, dur: 0, error: this.error });
    t = Math.max(r.first, t);
    let c = this.cursor;
    const at = c?.cur?.timestamp ?? Infinity;
    if (!c || t < at - EPS || t > at + JUMP) {
      this.drop();
      c = this.cursor = { it: r.sink.samples(t), cur: null, next: null, done: false };
    }
    // read forward until the sample after the current one starts later than t
    for (;;) {
      if (!c.next && !c.done) {
        const x = await c.it.next();
        if (x.done) c.done = true;
        else c.next = x.value;
      }
      if (c.next && c.next.timestamp <= t + EPS) {
        c.cur?.close();
        c.cur = c.next;
        c.next = null;
        continue;
      }
      if (!c.cur && c.next) { c.cur = c.next; c.next = null; continue; }
      break;
    }
    const s = c.cur;
    if (!s) return reply({ type: 'frame', id, frame: null, ts: 0, dur: 0, error: 'no frame' });
    const frame = s.toVideoFrame();
    const end = c.next ? c.next.timestamp : s.timestamp + (s.duration || r.frameLen);
    reply({ type: 'frame', id, frame, ts: s.timestamp, dur: Math.max(0, end - s.timestamp) }, [frame]);
  }

  private drop() {
    const c = this.cursor;
    if (!c) return;
    this.cursor = null;
    c.cur?.close();
    c.next?.close();
    c.it.return(undefined).catch(() => undefined);
  }

  /** forget what is queued and the cursor (a seek elsewhere) */
  cancel() {
    this.gen++;
    this.chain = this.chain.then(() => this.drop());
  }
}

const reply = (m: DecodeRes, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

const sources = new Map<string, Source>();

self.onmessage = (e: MessageEvent<DecodeReq>) => {
  const m = e.data;
  if (m.type === 'frame') {
    let s = sources.get(m.src);
    if (!s) sources.set(m.src, (s = new Source(m.src)));
    s.request(m.id, m.t);
  } else if (m.type === 'cancel') {
    for (const [src, s] of sources) if (!m.src || m.src === src) s.cancel();
  } else if (m.type === 'close') {
    sources.get(m.src)?.cancel();
    sources.delete(m.src);
  }
};
