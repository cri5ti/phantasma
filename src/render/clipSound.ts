// Video clips' sound in Web Audio: the sound files decoded (a Wave edit rendered from its pieces), and the stretches
// core/clipSound.ts finds scheduled on a context: live under the preview's song, or offline into the export's mix.
import { fxSpans, type SoundSeg } from '../core/clipSound';
import type { DawEffect, Project } from '../core/types';
import { mixVer } from '../core/stems';
import { editSources, renderEdit, cleanEdit, type Pcm } from '../core/wave';
import { createFx, dbToGain, type AutoSpan, type FxInst } from '../editor/daw/effects';
import { getSetting } from '../editor/settingsStore';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
let ctx0: OfflineAudioContext | null = null;

const files = new Map<string, Promise<AudioBuffer | null>>();
const sounds = new Map<string, Promise<AudioBuffer | null>>();

/** sounds are decoded at the project's rate (Settings → Project → Audio); a new rate decodes them again */
function decoder(): OfflineAudioContext {
  const sr = getSetting('audio.sampleRate');
  if (ctx0?.sampleRate !== sr) {
    ctx0 = new OfflineAudioContext(2, 1, sr);
    files.clear();
    sounds.clear();
  }
  return ctx0;
}

/** a project file decoded (once); `ver`: the version of a file that is made again under its name (a stem audio's mix), only the newest is kept */
export function decodeFile(src: string, ver = ''): Promise<AudioBuffer | null> {
  const dec = decoder();
  const key = ver ? `${src}@${ver}` : src;
  let p = files.get(key);
  if (!p) {
    if (ver) for (const k of [...files.keys()]) if (k.startsWith(`${src}@`)) files.delete(k);
    p = fetch(enc(src) + (ver ? `?v=${ver}` : '')).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => dec.decodeAudioData(b))
      .catch((e) => { console.error('[phantasma] clip sound could not be loaded', src, e); files.delete(key); return null; });
    files.set(key, p);
  }
  return p;
}

const pcm = (b: AudioBuffer | null): Pcm | null => (b ? { ch: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), sr: b.sampleRate } : null);

/** what a segment plays, decoded: a file, or a Wave edit rendered (cached by `key`, which carries the edit's version) */
export function loadSound(p: Project, src: string, key = src): Promise<AudioBuffer | null> {
  if (!src.startsWith('wave:')) return decodeFile(src, mixVer(p, src));
  const sr = decoder().sampleRate;
  let r = sounds.get(key);
  if (!r) {
    const raw = p.waves?.find((w) => w && `wave:${w.id}` === src);
    if (!raw) return Promise.resolve(null);
    const e = cleanEdit(raw);
    r = Promise.all(editSources(e).map(async (s) => [s, await decodeFile(s, mixVer(p, s))] as const)).then((got) => {
      const m = new Map(got);
      const ch = renderEdit(e, (s) => pcm(m.get(s) ?? null), sr);
      const buf = new AudioBuffer({ numberOfChannels: ch.length, length: ch[0].length, sampleRate: sr });
      ch.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      return buf;
    }).catch((e) => { console.error('[phantasma] clip sound edit could not be rendered', src, e); return null; });
    sounds.set(key, r);
    // keep a few versions (a drag in the Wave stage makes many)
    if (sounds.size > 24) sounds.delete(sounds.keys().next().value!);
  }
  return r;
}

const dbGain = (db: number) => Math.pow(10, db / 20);

/** what a schedule started: stop it (the sources and the strips' nodes are let go) */
export interface Scheduled { stop(): void }

/**
 * Schedule the segments that sound after clock second `at` on `ctx` into `dest`; `when(t)` maps clock seconds to the
 * context's time. Segments of an audio track play through that track's strip (fx → fader → pan → `dest`), built once
 * per track here; `bpm` is for tempo-synced effects.
 */
export function scheduleSegs(ctx: BaseAudioContext, dest: AudioNode, segs: SoundSeg[], bufs: Map<string, AudioBuffer | null>, at: number, when: (t: number) => number, bpm = 120): Scheduled {
  const srcs: AudioBufferSourceNode[] = [];
  const made: AudioNode[] = [];
  const fxs: FxInst[] = [];
  /** the keyframes' clock over the stretches that play through one chain, on the context's time */
  const spansOf = (mine: SoundSeg[]): AutoSpan[] => fxSpans(mine).map((x) => ({ when: when(x.t0), until: when(x.t1), at: x.local, rate: x.flow }));
  /** `list` as a chain that ends in `out`, for these stretches: the node to play into */
  const chain = (list: DawEffect[], out: AudioNode, mine: SoundSeg[]): AudioNode => {
    const head = ctx.createGain();
    let prev: AudioNode = head;
    made.push(head);
    for (const f of list) {
      if (!f.on) continue;
      const fx = createFx(ctx, f, bpm, spansOf(mine));
      // patterns in time (a bad line's dropouts) follow the clock asked for, so preview and export match
      fx.start?.(Math.max(when(at), 0), at);
      prev.connect(fx.input);
      prev = fx.output;
      fxs.push(fx);
      made.push(fx.input, fx.output);
    }
    prev.connect(out);
    return head;
  };
  const strips = new Map<string, AudioNode>();
  const trackInput = (s: SoundSeg): AudioNode => {
    const st = s.strip;
    if (!st) return dest;
    let input = strips.get(st.id);
    if (!input) {
      const fader = ctx.createGain(), pan = ctx.createStereoPanner();
      fader.gain.value = dbToGain(st.volume);
      pan.pan.value = st.pan;
      fader.connect(pan).connect(dest);
      made.push(fader, pan);
      strips.set(st.id, (input = chain(st.fx, fader, segs.filter((x) => x.strip?.id === st.id))));
    }
    return input;
  };
  // a clip with effects of its own: one chain for all its stretches (a loop's repeats ring into each other)
  const clips = new Map<string, AudioNode>();
  const into = (s: SoundSeg): AudioNode => {
    if (!s.fx) return trackInput(s);
    const k = `${s.clip}|${s.strip?.id ?? ''}`;
    let input = clips.get(k);
    if (!input) clips.set(k, (input = chain(s.fx, trackInput(s), segs.filter((x) => x.clip === s.clip && x.strip?.id === s.strip?.id))));
    return input;
  };
  const D = 0.004;
  for (const s of segs) {
    if (s.t1 <= at + 1e-4) continue;
    const buf = bufs.get(s.key);
    if (!buf) continue;
    const a = Math.max(s.t0, at);
    const off = s.at + (a - s.t0) * s.rate;
    if (off >= buf.duration) continue;
    const n = ctx.createBufferSource();
    n.buffer = buf;
    n.playbackRate.value = s.rate;
    const g = ctx.createGain();
    const G = dbGain(s.gain);
    // gain envelope: the clip's fades, a few ms of de-click wherever it starts or stops
    const fadesIn = s.fadeIn > 0 && s.t0 - s.inAt < 1e-6;
    const declickIn = a > s.t0 + 1e-6 || (!fadesIn && !s.joinIn);
    const env = (t: number) => G * Math.max(0, Math.min(1,
      s.fadeIn > 0 ? (t - s.inAt) / s.fadeIn : 1, s.fadeOut > 0 ? (s.outAt - t) / s.fadeOut : 1,
      declickIn ? (t - a) / D : 1, s.joinOut ? 1 : (s.t1 - t) / D));
    const pts = [a, declickIn ? a + D : a, s.inAt + s.fadeIn, s.outAt - s.fadeOut, s.joinOut ? s.t1 : s.t1 - D, s.t1].filter((t) => t >= a && t <= s.t1).sort((x, y) => x - y);
    g.gain.setValueAtTime(env(pts[0]), when(pts[0]));
    for (const t of pts.slice(1)) g.gain.linearRampToValueAtTime(env(t), when(t));
    // level automation: a curve over the segment, on a gain of its own after the fades
    let tail: AudioNode = g;
    if (s.auto && s.auto.db.length > 1) {
      const lv = ctx.createGain();
      const k = Math.max(0, Math.floor((a - s.t0) * s.auto.rate));
      let when0 = when(s.t0 + k / s.auto.rate);
      let from = k;
      // a live context can't be told about the past: skip the part of the curve that has gone by
      if (when0 < ctx.currentTime) { from += Math.ceil((ctx.currentTime - when0) * s.auto.rate); when0 = when(s.t0 + from / s.auto.rate); }
      const vals = s.auto.db.slice(from).map(dbGain);
      if (vals.length > 1) {
        lv.gain.setValueAtTime(vals[0], Math.max(0, when0 - 0.001));
        lv.gain.setValueCurveAtTime(Float32Array.from(vals), Math.max(0, when0), (vals.length - 1) / s.auto.rate);
      } else lv.gain.value = vals[0] ?? 1;
      g.connect(lv);
      tail = lv;
      made.push(lv);
    }
    n.connect(g);
    tail.connect(into(s));
    n.start(Math.max(when(a), ctx.currentTime), off, Math.min((s.t1 - a) * s.rate, buf.duration - off));
    srcs.push(n);
    made.push(g);
  }
  return {
    stop() {
      for (const v of srcs) { try { v.stop(); } catch { /* not started */ } v.disconnect(); }
      for (const f of fxs) f.dispose?.();
      for (const n of made) n.disconnect();
    },
  };
}
