// The song while the preview plays: decoded once (Web Audio), played from any moment, and the clock the picture follows
// (the audio's own clock, so picture and sound can't drift apart). Without a song the clock is the system's.
export class SongPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private buffer: AudioBuffer | null = null;
  private url = '';
  private node: AudioBufferSourceNode | null = null;
  /** song second at `startedAt` (context time), while playing */
  private from = 0;
  private startedAt = 0;
  private wallStart = 0;
  private running = false;
  private vol = 1;

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.vol;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** the song to play (an absolute or page-relative url; '' = none). Loads in the background. */
  setSong(url: string) {
    if (url === this.url) return;
    this.url = url;
    this.buffer = null;
    if (!url) return;
    let p = this.buffers.get(url);
    if (!p) {
      p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((b) => this.context().decodeAudioData(b))
        .catch((e) => { console.error('[phantasma] the song could not be loaded', e); return null; });
      this.buffers.set(url, p);
    }
    p.then((b) => {
      if (this.url !== url) return;
      this.buffer = b;
      // arrived while playing: join in where the clock is
      if (this.running && b) this.startNode(this.time());
    });
  }

  /** resolves once the song (if any) is decoded */
  async loaded(): Promise<void> { if (this.url) await this.buffers.get(this.url); }

  set volume(v: number) { this.vol = v; if (this.gain) this.gain.gain.value = v; }

  private startNode(at: number) {
    const ctx = this.context();
    this.node?.stop();
    this.node?.disconnect();
    this.node = null;
    if (!this.buffer || at >= this.buffer.duration) return;
    const n = ctx.createBufferSource();
    n.buffer = this.buffer;
    n.connect(this.gain!);
    n.start(0, Math.max(0, at));
    this.node = n;
    this.from = at;
    this.startedAt = ctx.currentTime;
  }

  /** play from song second `at` */
  play(at: number) {
    const ctx = this.context();
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    this.running = true;
    this.wallStart = performance.now();
    this.from = at;
    this.startedAt = ctx.currentTime;
    this.startNode(at);
  }

  stop() {
    this.running = false;
    this.node?.stop();
    this.node?.disconnect();
    this.node = null;
  }

  /** song seconds now (what is being heard: the output latency taken off) */
  time(): number {
    if (!this.running) return this.from;
    const ctx = this.ctx;
    if (this.node && ctx && ctx.state === 'running') {
      const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
      return this.from + Math.max(0, ctx.currentTime - this.startedAt - lat);
    }
    return this.from + (performance.now() - this.wallStart) / 1000;
  }

  dispose() {
    this.stop();
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
