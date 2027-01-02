// Rendered frames kept for reuse: as long as nothing a frame shows changed, it isn't drawn again. Frames are found by
// a content key (frameHash.ts: the frame number plus a hash of everything that frame draws from), so an edit only
// drops the frames it touches.
//   memory  ImageBitmaps (GPU side), within a byte budget, least recently used dropped first
//   disk    JPEG files in the project's _phantasma/fcache/ (encoded and uploaded by cache.worker.ts), so a cache survives
//           a reload; read back on demand. Frames wait in memory for their turn to be written; while they wait they are
//           the last to be dropped.
import { SETTINGS } from '../core/settings';

export class FrameCache {
  private mem = new Map<string, { bmp: ImageBitmap; bytes: number; used: number }>();
  private memBytes = 0;
  private tick = 0;
  /** names on disk (key → stored) */
  private disk = new Set<string>();
  /** the disk folder's size, as the server last said (-1: not known) */
  private diskBytes = -1;
  private loading = new Map<string, Promise<ImageBitmap | null>>();
  private worker: Worker | null = null;
  /** frames waiting to be written (in order), and how many the worker has now */
  private queue: string[] = [];
  private queued = new Set<string>();
  private inflight = 0;
  private held = false;
  /** hold the disk writes (while the preview plays: copying a frame for the writer costs the main thread a refresh) */
  set holdWrites(v: boolean) { this.held = v; if (!v) this.write(); }
  private listeners = new Set<() => void>();
  private ver = 0;
  private bumpTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private o: { api: string; files: string; budget?: number; diskBudget?: number; persist?: boolean; quality?: number }) {}

  // (the editor sets these from Settings → Playback & render → Preview & cache; until then, the settings' defaults)
  /** bytes of frames kept in memory at most */
  get budget() { return this.o.budget ?? SETTINGS['cache.memGB'].def * 1024 ** 3; }
  set budget(b: number) { this.o.budget = b; this.evict(); }
  /** bytes of frames kept on disk at most (the server drops the oldest files past it) */
  get diskBudget() { return this.o.diskBudget ?? SETTINGS['cache.diskGB'].def * 1024 ** 3; }
  set diskBudget(b: number) { this.o.diskBudget = b; }
  /** JPEG quality of the frames written to disk (0…1) */
  get quality() { return this.o.quality ?? SETTINGS['cache.jpegQuality'].def / 100; }
  set quality(q: number) { this.o.quality = q; }

  /** changes whenever frames come or go (the timeline's green bar redraws) */
  get version() { return this.ver; }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  private bump() {
    this.ver++;
    if (this.bumpTimer) return;
    // (a burst of frames redraws the bar once)
    this.bumpTimer = setTimeout(() => { this.bumpTimer = null; this.listeners.forEach((l) => l()); }, 120);
  }

  /** what is on disk already */
  async init() {
    try {
      const r = await fetch(`${this.o.api}/list`);
      if (!r.ok) return;
      const j = await r.json();
      const names: string[] = j.files ?? [];
      if (typeof j.bytes === 'number') this.diskBytes = j.bytes;
      this.disk = new Set(names.map((n) => n.replace(/\.jpg$/, '')));
      this.bump();
    } catch { /* no server: memory only */ }
  }

  has(key: string) { return this.mem.has(key) || this.disk.has(key); }
  inMemory(key: string) { return this.mem.has(key); }

  /** the frame if it is in memory (owned by the cache: don't close it) */
  get(key: string): ImageBitmap | null {
    const e = this.mem.get(key);
    if (!e) return null;
    e.used = ++this.tick;
    return e.bmp;
  }

  /** the frame from memory or disk (decoded), null when it isn't cached */
  fetch(key: string): Promise<ImageBitmap | null> {
    const hit = this.get(key);
    if (hit) return Promise.resolve(hit);
    if (!this.disk.has(key)) return Promise.resolve(null);
    let p = this.loading.get(key);
    if (!p) {
      p = fetch(`${this.o.files}/${key}.jpg`)
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => (b ? createImageBitmap(b) : null))
        .then((bmp) => {
          if (!bmp) { this.disk.delete(key); this.bump(); return null; }
          this.keep(key, bmp);
          return bmp;
        })
        .catch(() => null)
        .finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }

  /** the frame as a picture of the caller's own (close it), from disk without taking memory; null when it isn't there */
  async peek(key: string): Promise<ImageBitmap | null> {
    if (!this.disk.has(key)) return null;
    try {
      const r = await fetch(`${this.o.files}/${key}.jpg`);
      return r.ok ? await createImageBitmap(await r.blob()) : null;
    } catch { return null; }
  }

  /** keep a frame (the cache owns it from now on); `persist`: also write it to disk */
  put(key: string, bmp: ImageBitmap, persist: boolean) {
    this.keep(key, bmp);
    if (persist && this.o.persist !== false && !this.disk.has(key)) this.store(key);
  }

  private keep(key: string, bmp: ImageBitmap) {
    const old = this.mem.get(key);
    if (old && old.bmp !== bmp) { this.memBytes -= old.bytes; old.bmp.close(); }
    const bytes = bmp.width * bmp.height * 4;
    this.mem.set(key, { bmp, bytes, used: ++this.tick });
    if (!old) this.memBytes += bytes;
    this.evict();
    this.bump();
  }

  private evict() {
    if (this.memBytes <= this.budget) return;
    // least recently used first; frames still waiting to be written last (they'd be gone for good)
    const list = [...this.mem.entries()].sort((a, b) => (this.queued.has(a[0]) ? 1 : 0) - (this.queued.has(b[0]) ? 1 : 0) || a[1].used - b[1].used);
    for (const [k, e] of list) {
      if (this.memBytes <= this.budget * 0.9) break;
      this.mem.delete(k);
      this.memBytes -= e.bytes;
      e.bmp.close();
    }
  }

  private store(key: string) {
    if (this.queued.has(key)) return;
    this.queued.add(key);
    this.queue.push(key);
    this.write();
  }

  /** hand the next waiting frames to the worker (two at a time: one encoding, one uploading) */
  private write() {
    while (!this.held && this.inflight < 2 && this.queue.length) {
      const key = this.queue.shift()!;
      const e = this.mem.get(key);
      // (dropped from memory before its turn: it isn't cached any more)
      if (!e) { this.queued.delete(key); this.bump(); continue; }
      if (!this.worker) {
        this.worker = new Worker(new URL('./video/cache.worker.ts', import.meta.url), { type: 'module', name: 'frame-cache' });
        this.worker.onmessage = (m: MessageEvent<{ key: string; ok: boolean; bytes?: number }>) => {
          this.inflight--;
          this.queued.delete(m.data.key);
          if (m.data.ok) this.disk.add(m.data.key);
          if (typeof m.data.bytes === 'number') this.diskBytes = m.data.bytes;
          this.bump();
          this.write();
        };
      }
      this.inflight++;
      const url = new URL(`${this.o.api}/put?name=${encodeURIComponent(key)}.jpg&budget=${Math.round(this.diskBudget)}`, location.href).href;
      // (a copy goes to the worker: the original stays here)
      createImageBitmap(e.bmp).then((copy) => this.worker!.postMessage({ key, bmp: copy, url, quality: this.quality }, [copy]))
        .catch(() => { this.inflight--; this.queued.delete(key); this.write(); });
    }
  }

  /** drop the frames in memory (the ones still waiting to be written go too: they aren't written) */
  clearMemory() {
    for (const e of this.mem.values()) e.bmp.close();
    this.mem.clear();
    this.memBytes = 0;
    this.bump();
  }

  /** drop the frames on disk (and the ones still waiting to be written); memory keeps its own */
  async clearDisk() {
    this.disk.clear();
    this.diskBytes = 0;
    this.queue = [];
    this.queued.clear();
    this.bump();
    await fetch(`${this.o.api}/clear`, { method: 'POST' }).catch(() => undefined);
  }

  /** drop everything (memory and disk) */
  async clear() {
    for (const e of this.mem.values()) e.bmp.close();
    this.mem.clear();
    this.memBytes = 0;
    this.disk.clear();
    this.diskBytes = 0;
    this.queue = [];
    this.queued.clear();
    this.bump();
    await fetch(`${this.o.api}/clear`, { method: 'POST' }).catch(() => undefined);
  }

  /** memory in use / frames kept / the disk folder's size (-1: not known) / frames on disk / frames waiting to be written */
  stats() { return { memBytes: this.memBytes, memFrames: this.mem.size, diskBytes: this.diskBytes, diskFrames: this.disk.size, writing: this.queued.size }; }

  dispose() {
    for (const e of this.mem.values()) e.bmp.close();
    this.mem.clear();
    this.memBytes = 0;
    this.worker?.terminate();
    this.worker = null;
  }
}
