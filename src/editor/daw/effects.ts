// DAW effects as Web Audio node graphs. Each one is input → … → output with a set() that applies new params
// without rebuilding (rebuilds happen only when the chain's shape changes: add / remove / bypass / EQ band on-off).
// Works on any BaseAudioContext, so an OfflineAudioContext bounce builds the very same graph.
import { delaySeconds } from '../../core/daw';
import type { DawEffect, EqBand } from '../../core/types';

export interface FxInst {
  input: AudioNode;
  output: AudioNode;
  set(fx: DawEffect, bpm: number): void;
  /** compressor: current gain reduction (dB, ≤ 0) */
  reduction?: () => number;
}

export const dbToGain = (db: number) => (db <= -96 ? 0 : Math.pow(10, db / 20));

/** smooth param change (no zipper noise on knob drags) */
function ramp(p: AudioParam, v: number, ctx: BaseAudioContext) {
  if (!Number.isFinite(v)) return;
  if (ctx instanceof OfflineAudioContext) p.value = v;
  else p.setTargetAtTime(v, ctx.currentTime, 0.015);
}

/** what makes a chain need rebuilding (rather than a set()) */
export const fxShape = (fx: DawEffect[]) => fx.filter((f) => f.on).map((f) => f.type === 'eq' ? `${f.id}:eq:${(f.bands ?? []).map((b) => +b.on).join('')}` : `${f.id}:${f.type}`).join('|');

export function createFx(ctx: BaseAudioContext, fx: DawEffect, bpm: number): FxInst {
  const inst = BUILDERS[fx.type](ctx);
  inst.set(fx, bpm);
  return inst;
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
/** decaying stereo noise: -60 dB at `size` seconds, a little darker as it fades */
function impulse(ctx: BaseAudioContext, size: number) {
  const key = `${ctx.sampleRate}:${size.toFixed(2)}`;
  let b = irCache.get(key);
  if (b && ctx instanceof AudioContext) return b;
  const len = Math.max(1, Math.round(size * ctx.sampleRate));
  b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    const rnd = mulberry(Math.round(size * 1000) * 2 + c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      const env = Math.exp((-6.9 * t) / size);
      const a = 0.2 + 0.8 * (1 - t / size); // one-pole low-pass that closes over time
      lp += a * ((rnd() * 2 - 1) - lp);
      d[i] = lp * env;
    }
  }
  if (ctx instanceof AudioContext) { irCache.set(key, b); if (irCache.size > 12) irCache.delete(irCache.keys().next().value!); }
  return b;
}

const BUILDERS: Record<DawEffect['type'], (ctx: BaseAudioContext) => FxInst> = {
  eq(ctx) {
    const input = ctx.createGain(), output = ctx.createGain();
    let nodes: BiquadFilterNode[] = [];
    let shape = '';
    return {
      input, output,
      set(fx) {
        const on = (fx.bands ?? []).filter((b) => b.on);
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
    const w = wetDry(ctx), pre = ctx.createDelay(1), conv = ctx.createConvolver(), tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    w.input.connect(pre).connect(conv).connect(tone).connect(w.wet);
    let size = -1;
    let timer: ReturnType<typeof setTimeout> | null = null;
    return {
      input: w.input, output: w.output,
      set(fx) {
        const p = fx.params;
        ramp(pre.delayTime, p.predelay, ctx);
        ramp(tone.frequency, p.tone, ctx);
        w.mix(p.mix);
        if (Math.abs(p.size - size) > 0.05) {
          // a size knob drag regenerates the tail at most every 120 ms
          const go = () => { size = p.size; conv.buffer = impulse(ctx, p.size); };
          if (size < 0 || ctx instanceof OfflineAudioContext) go();
          else { if (timer) clearTimeout(timer); timer = setTimeout(go, 120); }
        }
      },
    };
  },
};

/** Web Audio reads a low-/high-pass Q in dB (0.707 linear = Butterworth = -3 dB); bells take it linear; shelves ignore it */
const qFor = (type: BiquadFilterType, q: number) => (type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(Math.max(q, 0.01)) : q);

function applyBand(n: BiquadFilterNode, b: EqBand, ctx: BaseAudioContext) {
  n.type = b.type;
  ramp(n.frequency, b.freq, ctx);
  ramp(n.Q, qFor(b.type, b.q), ctx);
  ramp(n.gain, b.gain, ctx);
}

/** the EQ's magnitude response (dB) at `freqs`, from throwaway biquads (exact, the same maths the graph runs) */
export function eqResponse(ctx: BaseAudioContext, bands: EqBand[], freqs: Float32Array): Float32Array {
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
