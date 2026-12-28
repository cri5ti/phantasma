// The song while the preview plays: decoded once (Web Audio), played from any moment, and the clock the picture follows
// (the audio's own clock, so picture and sound can't drift apart). Without a song the clock is the system's.
// Video clips' own sound plays along, scheduled on the same clock (render/clipSound.ts).
import type { SoundSeg } from '../core/clipSound';
import { segsKey } from '../core/clipSound';
import { scheduleSegs, type Scheduled } from './clipSound';

/** send a context's sound to an output device ('' = the system's), where the browser can (AudioContext.setSinkId) */
export function applySink(ctx: AudioContext, id: string) {
  const c = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  c.setSinkId?.(id).catch((e) => console.warn('[phantasma] audio output device not available', id, e));
}

export class SongPlayer {
  private segs: SoundSeg[] = [];
  private segKey = '';
  private load: ((s: SoundSeg) => Promise<AudioBuffer | null>) | null = null;
  private segBufs = new Map<string, AudioBuffer | null>();
  private voices: Scheduled | null = null;
  private bpm = 120;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  /** left / right level taps after the master gain (what is heard), for the level meter */
  private taps: AnalyserNode[] = [];
  private tapBuf: Float32Array<ArrayBuffer> | null = null;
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
  /** the picture never goes back before the second play started at */
  private floor = 0;
  /** sound against picture, seconds: positive = the sound is heard later (Settings → Playback & render → Audio) */
  avOffset = 0;
  /** the output: latency hint and device ('' = the system's); see setOutput */
  private out: { latency: AudioContextLatencyCategory; sinkId: string } = { latency: 'interactive', sinkId: '' };
  /** the latency changed: a new context when it next starts */
  private stale = false;

  /** how the sound goes out: the latency (a new context at the next play) and the device (at once, where the browser can) */
  setOutput(latency: AudioContextLatencyCategory, sinkId: string) {
    if (latency !== this.out.latency && this.ctx) this.stale = true;
    const moved = sinkId !== this.out.sinkId;
    this.out = { latency, sinkId };
    if (moved && this.ctx) applySink(this.ctx, sinkId);
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.stale = false;
      this.ctx = new AudioContext({ latencyHint: this.out.latency });
      if (this.out.sinkId) applySink(this.ctx, this.out.sinkId);
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.vol;
      this.gain.connect(this.ctx.destination);
      const split = this.ctx.createChannelSplitter(2);
      this.gain.connect(split);
      this.taps = [0, 1].map((ch) => { const a = this.ctx!.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0; split.connect(a, ch); return a; });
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
      if (this.running && b) this.startNode();
    });
  }

  /** resolves once the song (if any) is decoded */
  async loaded(): Promise<void> { if (this.url) await this.buffers.get(this.url); }

  /** master volume (linear gain; the preview only — renders and exports are not touched) */
  set volume(v: number) { this.vol = v; if (this.gain) this.gain.gain.value = v; }
  get volume() { return this.vol; }

  /** peak level (0…1, after the master volume) of the left and right channel over the last ~20 ms; [0, 0] before anything played */
  levels(): [number, number] {
    if (!this.taps.length) return [0, 0];
    const buf = (this.tapBuf ??= new Float32Array(this.taps[0].fftSize));
    return this.taps.map((a) => {
      a.getFloatTimeDomainData(buf);
      let m = 0;
      for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > m) m = v; }
      return m;
    }) as [number, number];
  }

  /**
   * Clips' sound to play along (song seconds); `load` decodes what a segment plays. Cheap when nothing changed; a change
   * while playing is heard from where the clock is.
   */
  setSounds(segs: SoundSeg[], load: (s: SoundSeg) => Promise<AudioBuffer | null>, bpm = 120) {
    const key = `${segsKey(segs)}@${bpm}`;
    this.load = load;
    this.bpm = bpm;
    if (key === this.segKey) return;
    this.segKey = key;
    this.segs = segs;
    const want = new Set(segs.map((s) => s.key));
    for (const k of [...this.segBufs.keys()]) if (!want.has(k)) this.segBufs.delete(k);
    for (const s of segs) {
      if (this.segBufs.has(s.key)) continue;
      this.segBufs.set(s.key, null);
      void load(s).then((b) => {
        if (!this.segBufs.has(s.key)) return;
        this.segBufs.set(s.key, b);
        if (b && this.running) this.startSounds();
      });
    }
    if (this.running) this.startSounds();
  }

  private stopSounds() {
    this.voices?.stop();
    this.voices = null;
  }

  /**
   * The sound follows the schedule play() set: song second `from` at context time `startedAt` (later than now while a
   * positive sound offset holds it back). Started late (decoded while playing), it joins in where the schedule is.
   */
  private schedule() {
    const now = this.ctx!.currentTime;
    return now < this.startedAt ? { when: this.startedAt, at: this.from } : { when: now, at: this.from + (now - this.startedAt) };
  }

  private startSounds() {
    this.stopSounds();
    if (!this.segs.length) return;
    this.context();
    const { when, at } = this.schedule();
    this.voices = scheduleSegs(this.ctx!, this.gain!, this.segs, this.segBufs, at, (t) => when + (t - at), this.bpm);
  }

  private startNode() {
    this.context();
    this.node?.stop();
    this.node?.disconnect();
    this.node = null;
    const { when, at } = this.schedule();
    if (!this.buffer || at >= this.buffer.duration) return;
    const n = this.ctx!.createBufferSource();
    n.buffer = this.buffer;
    n.connect(this.gain!);
    n.start(when, Math.max(0, at));
    this.node = n;
  }

  /** play from song second `at` */
  play(at: number) {
    if (this.stale && this.ctx && !this.running) {
      // a new latency: a new context (decoded songs and sounds carry over)
      this.stopSounds();
      this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.taps = [];
      this.tapBuf = null;
    }
    const ctx = this.context();
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    this.running = true;
    this.wallStart = performance.now();
    this.from = at;
    this.floor = at;
    // a sound offset longer than the output's latency holds the sound back, so the picture can start at once
    this.startedAt = ctx.currentTime + Math.max(0, this.avOffset - this.latency(ctx));
    this.startNode();
    this.startSounds();
  }

  private latency(ctx: AudioContext) { return (ctx.outputLatency || 0) + (ctx.baseLatency || 0); }

  stop() {
    this.running = false;
    this.stopSounds();
    this.node?.stop();
    this.node?.disconnect();
    this.node = null;
  }

  /** song seconds now: what is being heard (the output latency taken off), moved by the sound offset — the picture's clock */
  time(): number {
    if (!this.running) return this.from;
    const ctx = this.ctx;
    if (this.node && ctx && ctx.state === 'running') {
      return Math.max(this.floor, this.from + ctx.currentTime - this.startedAt - this.latency(ctx) + this.avOffset);
    }
    return this.from + (performance.now() - this.wallStart) / 1000;
  }

  dispose() {
    this.stop();
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
