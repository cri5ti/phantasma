// Decoded video frames for the renderer: asks the decode workers (decode.worker.ts) for the frame shown at a source
// second, and keeps the last few frames of each file, so a held picture, slow motion or the same file used twice
// doesn't decode again. Frames handed out are clones: the caller closes them.
import type { DecodeReq, DecodeRes } from './decode.worker';
import { getSetting } from '../../editor/settingsStore';

interface Kept { frame: VideoFrame; ts: number; dur: number; used: number }

/** frames kept per file */
const KEEP = 8;

export interface FrameServiceOpts {
  /** decode workers (each file always goes to the same one) */
  workers?: number;
}

export class FrameService {
  private workers: Worker[] = [];
  private next = 1;
  private waiting = new Map<number, { src: string; resolve: (r: DecodeRes) => void }>();
  private kept = new Map<string, Kept[]>();
  /** in flight, by file + timestamp: a second ask for the same frame waits for the first */
  private inflight = new Map<string, Promise<Kept | null>>();
  private tick = 0;
  /** problems by file (a codec the browser can't decode, a missing file) */
  readonly errors = new Map<string, string>();

  constructor(o: FrameServiceOpts = {}) {
    // as many as Settings → Machine → Performance says (0: a third of the processor's threads, up to 4)
    const n = Math.max(1, o.workers ?? (getSetting('perf.decodeWorkers') || Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 3)))));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module', name: `decode-${i}` });
      w.onmessage = (e: MessageEvent<DecodeRes>) => {
        const m = e.data;
        const p = this.waiting.get(m.id);
        if (!p) { m.frame?.close(); return; }
        this.waiting.delete(m.id);
        p.resolve(m);
      };
      this.workers.push(w);
    }
  }

  private workerOf(src: string): Worker {
    let h = 0;
    for (let i = 0; i < src.length; i++) h = (h * 31 + src.charCodeAt(i)) | 0;
    return this.workers[Math.abs(h) % this.workers.length];
  }

  private post(src: string, m: DecodeReq) { this.workerOf(src).postMessage(m); }

  /** a kept frame showing second t of the file */
  private find(src: string, t: number): Kept | null {
    const list = this.kept.get(src);
    if (!list) return null;
    for (const k of list) {
      // (a frame without a duration covers up to the next one we have: only an exact hit counts)
      if (t >= k.ts - 1e-6 && (k.dur > 0 ? t < k.ts + k.dur - 1e-6 : Math.abs(t - k.ts) < 1e-6)) { k.used = ++this.tick; return k; }
    }
    return null;
  }

  private keep(src: string, k: Kept) {
    const list = this.kept.get(src) ?? [];
    if (list.some((x) => Math.abs(x.ts - k.ts) < 1e-6)) { k.frame.close(); return list.find((x) => Math.abs(x.ts - k.ts) < 1e-6)!; }
    list.push(k);
    if (list.length > KEEP) {
      list.sort((a, b) => a.used - b.used);
      for (const x of list.splice(0, list.length - KEEP)) x.frame.close();
    }
    this.kept.set(src, list);
    return k;
  }

  /**
   * The frame the file shows at source second t (an absolute url), or null when there is none (an error is in
   * `errors`). The caller owns the frame it gets and closes it.
   */
  async frame(src: string, t: number): Promise<VideoFrame | null> {
    const hit = this.find(src, t);
    if (hit) return hit.frame.clone();
    const key = `${src}@${t.toFixed(5)}`;
    let p = this.inflight.get(key);
    if (!p) {
      p = new Promise<DecodeRes>((resolve) => {
        const id = this.next++;
        this.waiting.set(id, { src, resolve });
        this.post(src, { type: 'frame', id, src, t });
      }).then((r) => {
        if (r.error && r.error !== 'cancelled') this.errors.set(src, r.error);
        if (!r.frame) return null;
        this.errors.delete(src);
        return this.keep(src, { frame: r.frame, ts: r.ts, dur: r.dur, used: ++this.tick });
      });
      this.inflight.set(key, p);
      p.finally(() => this.inflight.delete(key));
    }
    const k = await p;
    if (!k) return null;
    try { return k.frame.clone(); } catch { return null; } // (closed meanwhile by eviction: rare, the caller retries)
  }

  /** stop decoding what was asked for and not yet delivered (a seek elsewhere) */
  cancel(src?: string) {
    for (const w of this.workers) w.postMessage({ type: 'cancel', src } satisfies DecodeReq);
  }

  /** forget a file (it changed on disk, or isn't used any more) */
  forget(src: string) {
    for (const k of this.kept.get(src) ?? []) k.frame.close();
    this.kept.delete(src);
    this.post(src, { type: 'close', src });
  }

  /** files with frames kept */
  files() { return [...this.kept.keys()]; }

  dispose() {
    for (const list of this.kept.values()) for (const k of list) k.frame.close();
    this.kept.clear();
    for (const w of this.workers) w.terminate();
    this.workers = [];
    for (const p of this.waiting.values()) p.resolve({ type: 'frame', id: 0, frame: null, ts: 0, dur: 0, error: 'disposed' });
    this.waiting.clear();
  }
}
