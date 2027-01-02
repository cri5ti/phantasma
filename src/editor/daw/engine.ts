// DAW audio engine: decoded stems (+ waveform peak mipmaps and an RMS envelope for silence / tempo detection),
// one mixer strip per track — blocks → fx chain → fader → pan → mute → meter → master — and block playback
// scheduled on the AudioContext clock. It plays whatever session it was last given: call sync() after every change
// (mixer and fx params update live; a track whose blocks changed is re-scheduled from the playhead).
import { audible } from '../../core/daw';
import { isWaveSrc } from '../../core/wave';
import { tracked } from '../../core/loading';
import type { DawBlock, DawEffect, DawSession, DawTrack } from '../../core/types';
import { peaksOf } from './background';
import { fxKeySpan } from '../../core/soundFx';
import { createFx, dbToGain, fxShape, type AutoSpan, type FxInst } from './effects';
import type { Peaks } from './peaks';
import { getSetting, onSettings } from '../settingsStore';
import { applySink } from '../../render/song';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

interface Voice { src: AudioBufferSourceNode; g: GainNode }

/**
 * Play the part of block `b` inside timeline [ws, we) into `dest`; T maps timeline → ctx time. The gain envelope is
 * the block's gain + fades, plus 3 ms de-clicks wherever playback starts or stops (cuts, loop wrap). Shared by live
 * playback and the offline bounce, so both sound the same.
 */
export function playBlock(ctx: BaseAudioContext, buf: AudioBuffer, b: DawBlock, dest: AudioNode, ws: number, we: number, T: (x: number) => number): Voice | null {
  const D = 0.003;
  const end = b.start + b.dur;
  const sa = Math.max(ws, b.start), sb = Math.min(we, end);
  if (b.mute || sb - sa < 0.002) return null;
  const off = b.offset + (sa - b.start);
  if (off >= buf.duration) return null;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  const G = dbToGain(b.gain ?? 0);
  const fi = Math.max(D, b.fadeIn ?? 0), fo = Math.max(D, b.fadeOut ?? 0);
  const env = (x: number) => G * Math.max(0, Math.min(1, (x - b.start) / fi, (end - x) / fo, (x - sa) / D, (sb - x) / D));
  const pts = [sa, sa + D, b.start + fi, end - fo, sb - D, sb].filter((p) => p >= sa && p <= sb).sort((x, y) => x - y);
  g.gain.setValueAtTime(env(pts[0]), T(pts[0]));
  for (const p of pts.slice(1)) g.gain.linearRampToValueAtTime(env(p), T(p));
  src.connect(g).connect(dest);
  src.start(T(sa), off, Math.min(sb - sa, buf.duration - off));
  return { src, g };
}

interface Strip {
  input: GainNode;
  fader: GainNode;
  pan: StereoPannerNode;
  mute: GainNode;
  an: AnalyserNode;
  fx: FxInst[];
  fxIds: string[];
  /** the parameters each of `fx` was last given, and the tempo */
  fxNow: DawEffect[];
  fxBpm: number;
  shape: string;
  blocks: DawBlock[] | null;
  voices: Voice[];
}

export type LoadState = 'loading' | 'ready' | 'error';

class Engine {
  private _ctx: AudioContext | null = null;
  /** the output device the context sends to ('' = the system's): Settings → Playback & render → Audio */
  private sink = '';
  private sinkHooked = false;
  private followSink() {
    const id = getSetting('audio.device');
    if (this._ctx && id !== this.sink) { this.sink = id; applySink(this._ctx, id); }
    if (!this.sinkHooked) { this.sinkHooked = true; onSettings(() => this.followSink()); }
  }
  readonly buffers = new Map<string, AudioBuffer>();
  readonly peaks = new Map<string, Peaks>();
  readonly status = new Map<string, LoadState>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private queue: (() => void)[] = [];
  private active = 0;
  private strips = new Map<string, Strip>();
  private master: GainNode | null = null;
  private masterAn: AnalyserNode | null = null;
  private session: DawSession | null = null;
  private bpm = 120;
  /** transport: playing from `from` (song s) since ctx time `t0` */
  playing = false;
  private from = 0;
  private t0 = 0;
  private paused = 0;
  /** loop region (null = off); `lp` is the one in effect for the current run (play started before its end) */
  loop: { a: number; b: number } | null = null;
  private lp: { a: number; b: number } | null = null;
  /** loop passes scheduled so far (pass 0 = from → loop end) */
  private passes = 1;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private subs = new Set<() => void>();
  /** bumps on every load / transport change — UI subscribes */
  version = 0;

  get ctx(): AudioContext {
    if (!this._ctx) {
      // at the project's rate, so decoded stems, bounces and Wave bakes are at it (Settings → Project → Audio), with the
      // latency of Settings → Playback & render → Audio; both read once (a change: reload the editor)
      const latencyHint = getSetting('audio.latency');
      try { this._ctx = new AudioContext({ latencyHint, sampleRate: getSetting('audio.sampleRate') }); } catch { this._ctx = new AudioContext({ latencyHint }); }
      this.sink = '';
      this.followSink();
      this.master = this._ctx.createGain();
      this.masterAn = this._ctx.createAnalyser();
      this.masterAn.fftSize = 2048;
      this.master.connect(this.masterAn).connect(this._ctx.destination);
    }
    return this._ctx;
  }

  subscribe = (f: () => void) => { this.subs.add(f); return () => void this.subs.delete(f); };
  private emit() { this.version++; this.subs.forEach((f) => f()); }

  // ---- loading ------------------------------------------------------------------------------------------

  /** bumps when a source is forgotten: a load that was under way for it then keeps its result to itself */
  private gen = new Map<string, number>();

  /** decode a stem (a few at a time: Settings → Machine → Performance); resolves null on error. `wave:<id>` is a Wave-stage edit, rendered (wave/source.ts) */
  load(src: string): Promise<AudioBuffer | null> {
    const have = this.buffers.get(src);
    if (have) return Promise.resolve(have);
    let p = this.pending.get(src);
    if (p) return p;
    this.status.set(src, 'loading');
    this.emit();
    const g = this.gen.get(src) ?? 0;
    const virtual = isWaveSrc(src);
    p = (virtual ? Promise.resolve() : new Promise<void>((go) => { this.queue.push(go); this.pump(); }))
      .then(async () => {
        try {
          const buf = virtual
            ? await (await import('../wave/source')).renderSource(src)
            : await (async () => {
              const r = await fetch(enc(src));
              if (!r.ok) throw new Error(`${r.status} ${src}`);
              return this.ctx.decodeAudioData(await r.arrayBuffer());
            })();
          const pk = await peaksOf(buf);
          if ((this.gen.get(src) ?? 0) !== g) return buf;
          this.peaks.set(src, pk);
          this.buffers.set(src, buf);
          this.status.set(src, 'ready');
          return buf;
        } catch (e) {
          console.error('daw load', src, e);
          if ((this.gen.get(src) ?? 0) === g) this.status.set(src, 'error');
          return null;
        } finally {
          if (!virtual) { this.active--; this.pump(); }
        }
      })
      .then((buf) => {
        if ((this.gen.get(src) ?? 0) !== g) return buf;
        this.pending.delete(src);
        // a stem that arrives mid-playback joins in
        if (buf && this.playing && this.session) {
          for (const t of this.session.tracks) if (t.blocks.some((b) => b.src === src)) this.schedule(t);
        }
        this.emit();
        return buf;
      });
    this.pending.set(src, p);
    return tracked('stems', p);
  }

  /** drop a source (its audio changed: a Wave edit); `reload` loads it again right away (playing tracks pick it up) */
  forget(src: string, reload = false) {
    this.gen.set(src, (this.gen.get(src) ?? 0) + 1);
    this.pending.delete(src);
    const had = this.buffers.delete(src);
    this.peaks.delete(src);
    this.status.delete(src);
    if (reload) void this.load(src);
    else if (had) this.emit();
  }

  /** is this source decoded, or on its way */
  known(src: string) { return this.buffers.has(src) || this.pending.has(src); }

  private pump() {
    while (this.active < getSetting('perf.stemDecode') && this.queue.length) { this.active++; this.queue.shift()!(); }
  }

  duration(src: string) { return this.buffers.get(src)?.duration ?? this.peaks.get(src)?.duration; }

  // ---- mixer ----------------------------------------------------------------------------------------------

  private strip(t: DawTrack): Strip {
    let s = this.strips.get(t.id);
    if (s) return s;
    const ctx = this.ctx;
    s = {
      input: ctx.createGain(), fader: ctx.createGain(), pan: ctx.createStereoPanner(), mute: ctx.createGain(), an: ctx.createAnalyser(),
      fx: [], fxIds: [], fxNow: [], fxBpm: 0, shape: '', blocks: null, voices: [],
    };
    s.an.fftSize = 2048;
    s.an.smoothingTimeConstant = 0.7;
    s.input.connect(s.fader);
    s.fader.connect(s.pan).connect(s.mute);
    s.mute.connect(s.an);
    s.mute.connect(this.master!);
    this.strips.set(t.id, s);
    return s;
  }

  private rewire(s: Strip, t: DawTrack) {
    s.input.disconnect();
    s.fx.forEach((f) => { f.dispose?.(); f.output.disconnect(); });
    const on = t.fx.filter((f) => f.on);
    const spans = this.spans();
    s.fx = on.map((f) => createFx(this.ctx, f, this.bpm, spans));
    s.fxNow = on;
    s.fxBpm = this.bpm;
    s.fxIds = on.map((f) => f.id);
    if (this.playing) s.fx.forEach((f) => f.start?.(this.t0, this.from));
    let prev: AudioNode = s.input;
    for (const f of s.fx) { prev.connect(f.input); prev = f.output; }
    prev.connect(s.fader);
    s.shape = fxShape(t.fx);
  }

  /** bring the audio graph in line with the session (cheap: call after every edit) */
  sync(session: DawSession, bpm: number) {
    this.session = session;
    this.bpm = bpm;
    const ctx = this.ctx;
    const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, ctx.currentTime, 0.012);
    const ids = new Set(session.tracks.map((t) => t.id));
    for (const [id, s] of this.strips) {
      if (ids.has(id)) continue;
      this.stopVoices(s);
      s.fx.forEach((f) => f.dispose?.());
      s.mute.disconnect();
      this.strips.delete(id);
    }
    for (const t of session.tracks) {
      const s = this.strip(t);
      set(s.fader.gain, dbToGain(t.volume));
      set(s.pan.pan, t.pan);
      set(s.mute.gain, audible(session, t) ? 1 : 0);
      if (fxShape(t.fx) !== s.shape) this.rewire(s, t);
      else this.setFx(s, t);
      if (s.blocks !== t.blocks) {
        s.blocks = t.blocks;
        if (this.playing) this.schedule(t);
      }
    }
    set(this.master!.gain, dbToGain(session.master));
  }

  /** the clock the effects' keyframes run on: every loop pass scheduled so far, or the playhead's place while stopped */
  private spans(): AutoSpan[] {
    if (!this.playing) return [{ when: 0, until: 0, at: this.paused, rate: 1 }];
    return Array.from({ length: this.passes }, (_, k) => this.span(k));
  }

  private span(k: number): AutoSpan {
    const w = this.window(k);
    return { when: w.cs, until: w.cs + (w.we - w.ws), at: w.ws, rate: 1 };
  }

  /** give the track's effects their parameters: the ones that changed, or (`all`: the transport moved) every keyframed one */
  private setFx(s: Strip, t: DawTrack, all = false) {
    const spans = this.spans(), tempo = s.fxBpm !== this.bpm;
    s.fxBpm = this.bpm;
    s.fx.forEach((f, i) => {
      const d = t.fx.find((x) => x.id === s.fxIds[i]);
      if (!d || (d === s.fxNow[i] && !tempo && !(all && fxKeySpan(d)))) return;
      s.fxNow[i] = d;
      f.update(d, this.bpm, spans);
    });
  }

  /** the live fx instance (compressor meter) */
  fxInst(trackId: string, fxId: string) {
    const s = this.strips.get(trackId);
    const i = s?.fxIds.indexOf(fxId) ?? -1;
    return i >= 0 ? s!.fx[i] : null;
  }

  // ---- transport ------------------------------------------------------------------------------------------
  // A run plays from `from` at ctx time `t0`. With a loop in effect it is pass 0 = [from, b) and then passes
  // 1, 2, … = [a, b) back to back on the audio clock, scheduled ~0.6 s ahead — no gap at the wrap.

  position(): number {
    if (!this.playing) return this.paused;
    const el = Math.max(0, this.ctx.currentTime - this.t0);
    const l = this.lp;
    if (!l) return this.from + el;
    const first = l.b - this.from;
    return el < first ? this.from + el : l.a + ((el - first) % (l.b - l.a));
  }

  play(from: number) {
    if (!this.session) return;
    const ctx = this.ctx;
    void ctx.resume();
    this.strips.forEach((s) => this.stopVoices(s));
    this.playing = true;
    this.from = Math.max(0, from);
    this.t0 = ctx.currentTime + 0.06;
    const l = this.loop;
    this.lp = l && l.b - l.a > 0.05 && this.from < l.b ? l : null;
    this.passes = 1;
    this.strips.forEach((s) => s.fx.forEach((f) => f.start?.(this.t0, this.from)));
    for (const t of this.session.tracks) {
      const s = this.strips.get(t.id);
      if (s) this.setFx(s, t, true);
      this.schedule(t);
    }
    this.pumpLoop();
    this.emit();
  }

  stop() {
    if (!this.playing) return;
    this.paused = this.position();
    this.playing = false;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.strips.forEach((s) => this.stopVoices(s));
    this.emit();
  }

  /** move the playhead (keeps playing if it was) */
  seek(t: number) {
    t = Math.max(0, t);
    if (this.playing) this.play(t);
    else { this.paused = t; this.emit(); }
  }

  /** set / clear the loop region (a running playback picks it up where it is) */
  setLoop(l: { a: number; b: number } | null) {
    const same = l === this.loop || (l && this.loop && l.a === this.loop.a && l.b === this.loop.b);
    if (same) return;
    this.loop = l;
    if (this.playing) this.play(this.position());
  }

  private window(k: number) {
    const l = this.lp;
    if (!l) return { ws: this.from, we: Infinity, cs: this.t0 };
    if (k === 0) return { ws: this.from, we: l.b, cs: this.t0 };
    return { ws: l.a, we: l.b, cs: this.t0 + (l.b - this.from) + (k - 1) * (l.b - l.a) };
  }

  private pumpLoop() {
    if (this.loopTimer) clearTimeout(this.loopTimer);
    if (!this.playing || !this.lp || !this.session) return;
    const ahead = this.ctx.currentTime + 0.6;
    while (this.window(this.passes).cs < ahead) {
      const w = this.window(this.passes), span = this.span(this.passes++);
      for (const t of this.session.tracks) {
        const s = this.strips.get(t.id);
        if (!s) continue;
        s.fx.forEach((f, i) => { const d = s.fxNow[i]; if (d && fxKeySpan(d)) f.update(d, this.bpm, [span], true); });
        this.scheduleWindow(t, s, w);
      }
    }
    this.loopTimer = setTimeout(() => this.pumpLoop(), 200);
  }

  private stopVoices(s: Strip) {
    for (const v of s.voices) {
      v.src.onended = null;
      try { v.src.stop(); } catch { /* not started */ }
      v.src.disconnect();
      v.g.disconnect();
    }
    s.voices = [];
  }

  /** (re)start a track's blocks from the playhead (every loop pass scheduled so far) */
  private schedule(t: DawTrack) {
    const s = this.strips.get(t.id);
    if (!s || !this.playing) return;
    this.stopVoices(s);
    for (let k = 0; k < this.passes; k++) this.scheduleWindow(t, s, this.window(k));
  }

  /** the track's blocks inside timeline [ws, we), starting at ctx time cs (parts already in the past are skipped) */
  private scheduleWindow(t: DawTrack, s: Strip, w: { ws: number; we: number; cs: number }) {
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.025;
    let { ws, cs } = w;
    if (cs < now) { ws += now - cs; cs = now; }
    if (ws >= w.we) return;
    const T = (x: number) => cs + (x - ws);
    for (const b of t.blocks) {
      const buf = this.buffers.get(b.src);
      const v = buf && playBlock(ctx, buf, b, s.input, ws, w.we, T);
      if (!v) continue;
      v.src.onended = () => { s.voices = s.voices.filter((x) => x !== v); v.g.disconnect(); };
      s.voices.push(v);
    }
  }

  // ---- meters ---------------------------------------------------------------------------------------------

  private tmp = new Float32Array(2048);
  /** post-fader peak (dBFS) of a track, or the master with no id */
  level(trackId?: string): number {
    const an = trackId ? this.strips.get(trackId)?.an : this.masterAn;
    if (!an || !this.playing) return -96;
    an.getFloatTimeDomainData(this.tmp);
    let m = 0;
    for (let i = 0; i < this.tmp.length; i++) { const v = Math.abs(this.tmp[i]); if (v > m) m = v; }
    return m > 0 ? 20 * Math.log10(m) : -96;
  }

  /** post-fader spectrum (dB per FFT bin) of a track */
  spectrum(trackId: string, out: Float32Array): boolean {
    const an = this.strips.get(trackId)?.an;
    if (!an || !this.playing) return false;
    an.getFloatFrequencyData(out as Float32Array<ArrayBuffer>);
    return true;
  }
}

export const engine = new Engine();
