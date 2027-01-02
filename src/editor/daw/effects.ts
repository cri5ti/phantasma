// DAW effects as Web Audio node graphs. Each one is input → … → output with a set() that applies new params
// without rebuilding (rebuilds happen only when the chain's shape changes: add / remove / bypass / EQ band on-off).
// Works on any BaseAudioContext, so an OfflineAudioContext bounce builds the very same graph.
import { delaySeconds } from '../../core/daw';
import { fxAt, fxKeySpan, type FxNow } from '../../core/soundFx';
import type { DawEffect } from '../../core/types';

type Band = FxNow['bands'][number];

/** a stretch of time as an effect's keyframes see it: from context second `when` to `until` their clock runs from second `at`, `rate` seconds a second */
export interface AutoSpan { when: number; until: number; at: number; rate: number }

/** an effect's nodes, as its builder makes them */
interface FxNodes {
  input: AudioNode;
  output: AudioNode;
  set(fx: FxNow, bpm: number): void;
  /** compressor: current gain reduction (dB, ≤ 0) */
  reduction?: () => number;
  /** effects with a pattern in time (a bad call's dropouts): at context time `when` the clock shows second `at` */
  start?(when: number, at: number): void;
  /** stop what start() runs */
  dispose?(): void;
}

export interface FxInst extends Omit<FxNodes, 'set'> {
  /**
   * Take on the effect's parameters. Keyframed ones follow their curves over `spans`, scheduled on the context's clock
   * ahead of time (so live playback and an offline render are the same). Without keys, or with a span of no length (the
   * playhead standing still), they are set at once. `more`: these spans come after the ones already scheduled.
   */
  update(fx: DawEffect, bpm: number, spans?: AutoSpan[], more?: boolean): void;
}

export const dbToGain = (db: number) => (db <= -96 ? 0 : Math.pow(10, db / 20));

/** while set: ramp() notes what it would set here, and sets nothing (how keyframes are turned into curves) */
let reading: Map<AudioParam, number> | null = null;

/** smooth param change (no zipper noise on slider drags) */
function ramp(p: AudioParam, v: number, ctx: BaseAudioContext) {
  if (!Number.isFinite(v)) return;
  if (reading) { reading.set(p, v); return; }
  if (ctx instanceof OfflineAudioContext) p.value = v;
  else p.setTargetAtTime(v, ctx.currentTime, 0.015);
}

/** what makes a chain need rebuilding (rather than a set()) */
export const fxShape = (fx: DawEffect[]) => fx.filter((f) => f.on).map((f) => f.type === 'eq' ? `${f.id}:eq:${(f.bands ?? []).map((b) => +!!b?.on).join('')}` : `${f.id}:${f.type}`).join('|');

/** points a second on a keyframed parameter's curve */
const AUTO_RATE = 100;

export function createFx(ctx: BaseAudioContext, fx: DawEffect, bpm: number, spans?: AutoSpan[]): FxInst {
  // an effect this version doesn't know passes the sound through
  if (!Object.hasOwn(BUILDERS, fx.type)) { const g = ctx.createGain(); return { input: g, output: g, update: () => undefined }; }
  const inst = BUILDERS[fx.type](ctx);
  /** the parameters that carry scheduled values */
  const held = new Set<AudioParam>();
  const drop = () => { for (const p of held) p.cancelScheduledValues(0); held.clear(); };
  /** what the nodes' parameters are at second t of the keyframes' clock */
  const read = (f: DawEffect, b: number, t: number) => {
    const got = (reading = new Map<AudioParam, number>());
    try { inst.set(fxAt(f, t), b); } finally { reading = null; }
    return got;
  };
  const follow = (f: DawEffect, b: number, [k0, k1]: [number, number], list: AutoSpan[]) => {
    const live = !(ctx instanceof OfflineAudioContext);
    for (const s of list) {
      // a live context can't be told about the past
      const a = Math.max(s.when, live ? ctx.currentTime + 0.003 : 0), end = s.until;
      if (!(end - a > 0.002)) continue;
      const clock = (t: number) => s.at + (t - s.when) * s.rate;
      read(f, b, clock(a)).forEach((v, p) => { held.add(p); p.setValueAtTime(v, a); });
      // before the first key and after the last nothing moves
      const from = Math.min(end, Math.max(a, s.when + (k0 - s.at) / s.rate)), to = Math.max(from, Math.min(end, s.when + (k1 - s.at) / s.rate));
      if (to - from < 0.004) {
        // (one key, or two on top of each other: what follows it)
        if (to > a && to < end) read(f, b, clock(to) + 1e-6).forEach((v, p) => p.setValueAtTime(v, to));
        continue;
      }
      const n = Math.max(2, Math.min(120000, Math.ceil((to - from) * AUTO_RATE) + 1));
      const curves = new Map<AudioParam, Float32Array<ArrayBuffer>>();
      for (let i = 0; i < n; i++) {
        read(f, b, clock(from + ((to - from) * i) / (n - 1))).forEach((v, p) => {
          let c = curves.get(p);
          if (!c) curves.set(p, (c = new Float32Array(n)));
          c[i] = v;
        });
      }
      // (a hair short, so that the next stretch never starts inside it)
      curves.forEach((c, p) => { if (c.some((v) => v !== c[0])) p.setValueCurveAtTime(c, from, to - from - 5e-4); });
    }
  };
  const update: FxInst['update'] = (f, b, list, more) => {
    const keys = fxKeySpan(f);
    if (!more) drop();
    if (keys && list?.some((s) => s.until > s.when)) follow(f, b, keys, list);
    else if (!more) inst.set(fxAt(f, list?.[0]?.at ?? 0), b);
  };
  update(fx, bpm, spans);
  const { input, output, reduction, start, dispose } = inst;
  return { input, output, update, ...(reduction ? { reduction } : {}), ...(start ? { start } : {}), ...(dispose ? { dispose } : {}) };
}

/** dry + wet (equal sum) around a wet path */
function wetDry(ctx: BaseAudioContext) {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  input.connect(dry).connect(output);
  wet.connect(output);
  return { input, output, dry, wet, mix: (m: number) => { ramp(dry.gain, 1 - m, ctx); ramp(wet.gain, m, ctx); } };
}

function tanhCurve(k: number) {
  const n = 2048, c = new Float32Array(n);
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
  return c;
}

const irCache = new Map<string, AudioBuffer>();
/** seeded PRNG: the same reverb tail every time (live playback and the chunked bounce must sound identical) */
const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** what the room's impulse response is made from */
const irKey = (p: Record<string, number>) => ['size', 'room', 'early', 'diffusion', 'damp', 'width'].map((k) => p[k].toFixed(2)).join(':');

/**
 * A room as stereo noise: a few early reflections off walls `room` m apart, then a tail that builds up over the time
 * sound takes to cross the room, is -60 dB at `size` seconds and gets darker as it fades (`damp`). Low `diffusion`
 * leaves the tail grainy (separate echoes); `width` is how different left and right are.
 */
function impulse(ctx: BaseAudioContext, p: Record<string, number>) {
  const key = `${ctx.sampleRate}:${irKey(p)}`;
  let b = irCache.get(key);
  if (b && ctx instanceof AudioContext) return b;
  const sr = ctx.sampleRate, size = p.size;
  const cross = p.room / 343; // seconds for sound to cross the room
  const len = Math.max(1, Math.round(Math.max(size, cross * 4) * sr));
  b = ctx.createBuffer(2, len, sr);
  const seed = Math.round(size * 1000) + Math.round(p.room * 10) * 7919;
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    const rnd = mulberry(seed * 2 + c);
    let lp = 0, energy = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const dark = p.damp * (0.4 + 0.58 * Math.min(1, t / size));
      // sparse at first when diffusion is low, filling in with time
      const density = Math.min(1, 0.004 + p.diffusion ** 2 + t / size);
      const hit = rnd() < density, v = rnd() * 2 - 1;
      lp += (1 - dark) * ((hit ? v / Math.sqrt(density) : 0) - lp);
      d[i] = lp * Math.exp((-6.9 * t) / size) * Math.min(1, t / (cross * 2));
      energy += d[i] * d[i];
    }
    // early reflections, together about as loud as the tail at 100 %
    const n = 12, amp = p.early * Math.sqrt((energy || 1) / n) * 1.5;
    for (let k = 0; k < n; k++) {
      const far = 0.35 + (k + rnd()) * 0.22; // in room crossings
      const i = Math.min(len - 1, Math.round(far * cross * sr));
      d[i] += (rnd() < 0.5 ? -1 : 1) * amp * (0.6 / (0.25 + far)) * (1 - 0.5 * p.damp * (k / n));
    }
  }
  const l = b.getChannelData(0), r = b.getChannelData(1);
  for (let i = 0; i < len; i++) {
    const m = (l[i] + r[i]) / 2, s = ((l[i] - r[i]) / 2) * p.width;
    l[i] = m + s; r[i] = m - s;
  }
  if (ctx instanceof AudioContext) { irCache.set(key, b); if (irCache.size > 12) irCache.delete(irCache.keys().next().value!); }
  return b;
}

// ---- a call's bad line -----------------------------------------------------------------------------------

/** how long the line's troubles go before they repeat */
const LINE_LOOP = 23;
/** the control signals' rate: slow curves, so a fraction of the audio rate is plenty */
const LINE_RATE = 8000;

/** the telephone codec: soft clipping, then steps on a μ-law scale (as the phone network quantizes), fewer with `crush` */
function codecCurve(crush: number) {
  const n = 8193, c = new Float32Array(n), mu = 255, steps = Math.round(Math.pow(2, 9 - 7 * crush));
  for (let i = 0; i < n; i++) {
    const x = Math.tanh(((i / (n - 1)) * 2 - 1) * 1.5) / Math.tanh(1.5);
    const y = Math.round((Math.log1p(mu * Math.abs(x)) / Math.log1p(mu)) * steps) / steps;
    c[i] = Math.sign(x) * (Math.expm1(y * Math.log1p(mu)) / mu);
  }
  return c;
}

/** the dropouts as a gain to add to 1: 0 = the line is fine, -1 = gone */
function lossBuffer(ctx: BaseAudioContext, amount: number) {
  const b = ctx.createBuffer(1, LINE_LOOP * LINE_RATE, LINE_RATE), d = b.getChannelData(0);
  const rnd = mulberry(4111);
  const edge = Math.round(0.004 * LINE_RATE);
  for (let t = 0.3; t < LINE_LOOP - 0.5; ) {
    const rank = rnd(), dur = (0.03 + rnd() ** 2 * 0.3) * (0.5 + amount), depth = rnd() < 0.75 ? 1 : 0.7;
    if (rank < amount) {
      const a = Math.round(t * LINE_RATE), n = Math.round(dur * LINE_RATE);
      for (let i = 0; i < n && a + i < d.length; i++) d[a + i] = -depth * Math.min(1, i / edge, (n - i) / edge);
    }
    t += dur + 0.08 + rnd() * 0.45;
  }
  return b;
}

/** the warble: short bursts where the delay (and with it the pitch) wobbles; ±1 = the full swing */
function warbleBuffer(ctx: BaseAudioContext) {
  const b = ctx.createBuffer(1, LINE_LOOP * LINE_RATE, LINE_RATE), d = b.getChannelData(0);
  const rnd = mulberry(977);
  for (let t = 0.2; t < LINE_LOOP - 1; ) {
    const dur = 0.15 + rnd() * 0.6, hz = 3 + rnd() * 14;
    const a = Math.round(t * LINE_RATE), n = Math.round(dur * LINE_RATE);
    for (let i = 0; i < n; i++) d[a + i] = Math.sin((Math.PI * i) / n) * Math.sin((2 * Math.PI * hz * i) / LINE_RATE) * Math.min(1, 6 / hz);
    t += dur + 0.1 + rnd() * 0.9;
  }
  return b;
}

/** hiss with the odd crackle */
function lineNoise(ctx: BaseAudioContext) {
  const b = ctx.createBuffer(1, Math.round(LINE_LOOP * ctx.sampleRate), ctx.sampleRate), d = b.getChannelData(0);
  const rnd = mulberry(31337);
  let click = 0;
  for (let i = 0; i < d.length; i++) {
    if (rnd() < 5 / ctx.sampleRate) click = 4 + rnd() * 10;
    d[i] = (rnd() * 2 - 1) * (0.12 + click * 0.1);
    click *= 0.994;
  }
  return b;
}

const BUILDERS: Record<DawEffect['type'], (ctx: BaseAudioContext) => FxNodes> = {
  eq(ctx) {
    const input = ctx.createGain(), output = ctx.createGain();
    let nodes: BiquadFilterNode[] = [];
    let shape: string | null = null; // not '': that is an EQ with no band on, which still has to be wired through
    return {
      input, output,
      set(fx) {
        const on = fx.bands.filter((b) => b.on);
        const s = on.map((b) => b.type).join(',');
        if (s !== shape) {
          input.disconnect();
          nodes.forEach((n) => n.disconnect());
          nodes = on.map(() => ctx.createBiquadFilter());
          let prev: AudioNode = input;
          for (const n of nodes) { prev.connect(n); prev = n; }
          prev.connect(output);
          shape = s;
        }
        on.forEach((b, i) => applyBand(nodes[i], b, ctx));
        ramp(output.gain, dbToGain(fx.params.out ?? 0), ctx);
      },
    };
  },
  comp(ctx) {
    const c = ctx.createDynamicsCompressor(), makeup = ctx.createGain();
    c.connect(makeup);
    return {
      input: c, output: makeup,
      set(fx) {
        const p = fx.params;
        ramp(c.threshold, p.threshold, ctx); ramp(c.ratio, p.ratio, ctx); ramp(c.knee, p.knee, ctx);
        ramp(c.attack, p.attack, ctx); ramp(c.release, p.release, ctx);
        ramp(makeup.gain, dbToGain(p.makeup), ctx);
      },
      reduction: () => c.reduction,
    };
  },
  filter(ctx) {
    const w = wetDry(ctx), f = ctx.createBiquadFilter();
    w.input.connect(f).connect(w.wet);
    return {
      input: w.input, output: w.output,
      set(fx) {
        const p = fx.params;
        f.type = (['lowpass', 'highpass', 'bandpass'] as const)[Math.round(p.mode) || 0] ?? 'lowpass';
        ramp(f.frequency, p.freq, ctx); ramp(f.Q, qFor(f.type, p.q), ctx);
        w.mix(p.mix);
      },
    };
  },
  drive(ctx) {
    const w = wetDry(ctx), pre = ctx.createGain(), sh = ctx.createWaveShaper(), tone = ctx.createBiquadFilter(), out = ctx.createGain();
    sh.oversample = '4x';
    sh.curve = tanhCurve(1.6);
    tone.type = 'lowpass';
    w.input.connect(pre).connect(sh).connect(tone).connect(w.wet);
    w.output.connect(out);
    return {
      input: w.input, output: out,
      set(fx) {
        const p = fx.params;
        ramp(pre.gain, dbToGain(p.drive), ctx);
        ramp(tone.frequency, p.tone, ctx);
        w.mix(p.mix);
        ramp(out.gain, dbToGain(p.out), ctx);
      },
    };
  },
  delay(ctx) {
    const w = wetDry(ctx), d = ctx.createDelay(4), fb = ctx.createGain(), tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    w.input.connect(d).connect(tone);
    tone.connect(fb).connect(d);
    tone.connect(w.wet);
    return {
      input: w.input, output: w.output,
      set(fx, bpm) {
        const p = fx.params;
        ramp(d.delayTime, Math.min(4, Math.max(0.005, delaySeconds(p, bpm))), ctx);
        ramp(fb.gain, Math.min(0.95, p.feedback), ctx);
        ramp(tone.frequency, p.tone, ctx);
        w.mix(p.mix);
      },
    };
  },
  reverb(ctx) {
    const w = wetDry(ctx), pre = ctx.createDelay(1), conv = ctx.createConvolver(), lc = ctx.createBiquadFilter(), tone = ctx.createBiquadFilter();
    lc.type = 'highpass';
    tone.type = 'lowpass';
    w.input.connect(pre).connect(conv).connect(lc).connect(tone).connect(w.wet);
    let shape = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    return {
      input: w.input, output: w.output,
      set(fx) {
        const p = fx.params;
        ramp(pre.delayTime, p.predelay, ctx);
        ramp(lc.frequency, p.lowcut, ctx);
        ramp(tone.frequency, p.tone, ctx);
        w.mix(p.mix);
        const key = irKey(p);
        if (key !== shape) {
          // a knob drag regenerates the room at most every 120 ms
          const go = () => { shape = key; conv.buffer = impulse(ctx, p); };
          if (timer) clearTimeout(timer);
          if (!shape || ctx instanceof OfflineAudioContext) go();
          else timer = setTimeout(go, 120);
        }
      },
    };
  },
  // band-limited → levelled and overdriven → codec → warble → (+ line noise) → dropouts → band-limited again
  phone(ctx) {
    const w = wetDry(ctx), out = ctx.createGain();
    const biquad = (type: BiquadFilterType) => { const f = ctx.createBiquadFilter(); f.type = type; return f; };
    const hp = biquad('highpass'), hp2 = biquad('highpass'), lp = biquad('lowpass'), lp2 = biquad('lowpass');
    const agc = ctx.createDynamicsCompressor(), pre = ctx.createGain(), codec = ctx.createWaveShaper();
    const warble = ctx.createDelay(0.1), line = ctx.createGain(), loss = ctx.createGain(), trim = ctx.createGain();
    agc.threshold.value = -30; agc.ratio.value = 4; agc.attack.value = 0.005; agc.release.value = 0.15;
    warble.delayTime.value = 0.012;
    w.input.connect(hp).connect(hp2).connect(agc).connect(pre).connect(codec).connect(warble).connect(line).connect(loss).connect(lp).connect(lp2).connect(trim).connect(w.wet);
    w.output.connect(out);
    // the noise is there while someone is heard, like a call's voice gate (so it stops with the clip)
    const rect = ctx.createWaveShaper(), env = biquad('lowpass'), open = ctx.createWaveShaper(), gate = ctx.createGain(), level = ctx.createGain();
    rect.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.abs(i / 512 - 1));
    open.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.max(0, Math.min(1, (i / 512 - 1) * 150)));
    env.frequency.value = 3;
    env.Q.value = -3;
    gate.gain.value = 0;
    w.input.connect(rect).connect(env).connect(open).connect(gate.gain);
    gate.connect(level).connect(line);
    // the control signals, looping
    const swing = ctx.createGain();
    swing.connect(warble.delayTime);
    let sources: AudioBufferSourceNode[] = [];
    let origin = { when: 0, at: 0 };
    let amount = -1, crush = -1;
    let wobble: AudioBuffer | null = null, noise: AudioBuffer | null = null;
    const stop = () => {
      for (const s of sources) { try { s.stop(); } catch { /* not started */ } s.disconnect(); }
      sources = [];
    };
    const run = () => {
      stop();
      const now = Math.max(origin.when, ctx.currentTime);
      const at = origin.at + (now - origin.when);
      const feed: [AudioBuffer, AudioNode | AudioParam][] = [
        [lossBuffer(ctx, amount), loss.gain], [(wobble ??= warbleBuffer(ctx)), swing], [(noise ??= lineNoise(ctx)), gate],
      ];
      sources = feed.map(([buf, to]) => {
        const s = ctx.createBufferSource();
        s.buffer = buf;
        s.loop = true;
        s.connect(to as AudioNode);
        s.start(now, ((at % buf.duration) + buf.duration) % buf.duration);
        return s;
      });
    };
    return {
      input: w.input, output: out,
      set(fx) {
        const p = fx.params;
        ramp(hp.frequency, p.low, ctx); ramp(hp2.frequency, p.low, ctx);
        ramp(lp.frequency, p.high, ctx); ramp(lp2.frequency, p.high, ctx);
        ramp(pre.gain, dbToGain(p.drive), ctx);
        // the levelling and overdrive make it loud: back to about the level that came in
        ramp(trim.gain, dbToGain(-9 - p.drive * 0.2), ctx);
        if (p.crush !== crush) { crush = p.crush; codec.curve = codecCurve(crush); }
        ramp(swing.gain, p.jitter * 0.009, ctx);
        ramp(level.gain, p.noise ** 2 * 1.5, ctx);
        w.mix(p.mix);
        ramp(out.gain, dbToGain(p.out), ctx);
        const d = Math.round(p.dropouts * 50) / 50;
        if (d !== amount) { amount = d; run(); }
      },
      start(when, at) { origin = { when, at }; run(); },
      dispose: stop,
    };
  },
};

/** Web Audio reads a low-/high-pass Q in dB (0.707 linear = Butterworth = -3 dB); bells take it linear; shelves ignore it */
const qFor = (type: BiquadFilterType, q: number) => (type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(Math.max(q, 0.01)) : q);

function applyBand(n: BiquadFilterNode, b: Band, ctx: BaseAudioContext) {
  n.type = b.type;
  ramp(n.frequency, b.freq, ctx);
  ramp(n.Q, qFor(b.type, b.q), ctx);
  ramp(n.gain, b.gain, ctx);
}

/** the EQ's magnitude response (dB) at `freqs`, from throwaway biquads (exact, the same maths the graph runs) */
export function eqResponse(ctx: BaseAudioContext, bands: Band[], freqs: Float32Array): Float32Array {
  const out = new Float32Array(freqs.length);
  const mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
  for (const b of bands) {
    if (!b.on) continue;
    const n = ctx.createBiquadFilter();
    n.type = b.type;
    n.frequency.value = b.freq;
    n.Q.value = qFor(b.type, b.q);
    n.gain.value = b.gain;
    n.getFrequencyResponse(freqs as Float32Array<ArrayBuffer>, mag as Float32Array<ArrayBuffer>, ph as Float32Array<ArrayBuffer>);
    for (let i = 0; i < freqs.length; i++) out[i] += 20 * Math.log10(Math.max(mag[i], 1e-6));
  }
  return out;
}
