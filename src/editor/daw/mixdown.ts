// The DAW mix as the video's song. When the session feeds the video (`daw.toVideo`) and it changed since the last
// bounce, the whole mix is rendered offline (the same graph the DAW plays: blocks → fx → fader → pan → master),
// saved to _phantasma/daw/mix.wav and analysed in JS next to it (bands / scalars / wave + beats from the DAW grid).
// The Edit stage, the preview cache, audio-reactive layers and the final render then use it. Runs ~1 s after you
// leave the DAW stage (or after an undo elsewhere touches the session); never while you're editing in the DAW.
import { frameCount } from '../../core/frames';
import { useSyncExternalStore } from 'react';
import { loadAnalysis } from '../../core/audio';
import { audible, DAW_DIR, DAW_GRID_LABEL, dawSections, feedsVideo, isDawTempo, mixHash } from '../../core/daw';
import { STEMS_FILE } from '../../core/stems';
import { SR as AN_SR } from '../../core/mixAnalysis';
import type { DawBlock, DawSession } from '../../core/types';
import { getSetting } from '../settingsStore';
import { store } from '../store';
import { analyzeInBackground } from './background';
import { fxMost } from '../../core/soundFx';
import { createFx, dbToGain } from './effects';
import { engine, playBlock } from './engine';
import { dawTempo, songLength, usesSongTempo } from './state';

export interface MixState {
  phase: 'idle' | 'loading' | 'mixing' | 'saving' | 'analysing' | 'error';
  /** session hash of the mix on disk (null = none yet) */
  hash: string | null;
  /** loaded mix info from the server at boot */
  known: boolean;
  error?: string;
  /** last bounce: render / analysis times, peak level */
  stats?: { mixMs: number; anMs: number; peakDb: number; seconds: number };
}
let st: MixState = { phase: 'idle', hash: null, known: false };
const subs = new Set<() => void>();
const set = (p: Partial<MixState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };
export const mixState = () => st;
export const subscribeMix = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
export const useMix = () => useSyncExternalStore(subscribeMix, () => st);

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

/** the hash of the session as it sounds now */
export function currentHash(): string | null {
  const p = store.state.project;
  return p.daw ? mixHash(p.daw, dawSections(p.daw, p.tempo, p.duration), p.waves) : null;
}

/** is the mix on disk the current one */
export const mixFresh = () => !!st.hash && st.hash === currentHash();

/** the version the player / MV should use: the mix on disk (even while a newer one renders), null = none yet */
export const mixVersion = (s: MixState = st) => s.hash;

// ---- offline render -------------------------------------------------------------------------------------

/**
 * How much earlier than a chunk its render must start so the fx state at the seam is right: reverb tails, delay
 * feedback decaying below -60 dB, compressor envelopes.
 */
function preroll(s: DawSession, bpm: number): number {
  let p = 0.5;
  for (const t of s.tracks) for (const f of t.fx) {
    if (!f.on) continue;
    if (f.type === 'reverb') p = Math.max(p, fxMost(f, 'size') + fxMost(f, 'predelay') + 0.2);
    if (f.type === 'delay') {
      const sync = fxMost(f, 'sync'), d = sync ? (60 / bpm) * sync : fxMost(f, 'time');
      const fb = Math.min(0.95, Math.max(0.01, fxMost(f, 'feedback')));
      p = Math.max(p, d * (1 + Math.log(0.001) / Math.log(fb)));
    }
  }
  return Math.min(p, 30);
}

/** render samples [A, B) of the mix (with pre-roll from F, a little post-roll so no block edge fades inside) */
async function renderRange(s: DawSession, sr: number, bpm: number, A: number, B: number, F: number): Promise<Float32Array[]> {
  const post = Math.round(0.05 * sr);
  const ctx = new OfflineAudioContext(2, B - F + post, sr);
  const master = ctx.createGain();
  master.gain.value = dbToGain(s.master);
  master.connect(ctx.destination);
  const from = F / sr, to = (B + post) / sr;
  for (const t of s.tracks) {
    if (!audible(s, t)) continue;
    const blocks = t.blocks.filter((b) => b.start < to && b.start + b.dur > from);
    if (!blocks.length) continue;
    const input = ctx.createGain(), fader = ctx.createGain(), pan = ctx.createStereoPanner();
    fader.gain.value = dbToGain(t.volume);
    pan.pan.value = t.pan;
    let prev: AudioNode = input;
    for (const f of t.fx) {
      if (!f.on) continue;
      const fx = createFx(ctx, f, bpm, [{ when: 0, until: Infinity, at: from, rate: 1 }]);
      fx.start?.(0, from);
      prev.connect(fx.input);
      prev = fx.output;
    }
    prev.connect(fader).connect(pan).connect(master);
    for (const b of blocks) {
      const buf = engine.buffers.get(b.src);
      if (buf) playBlock(ctx, buf, b, input, from, to, (x) => x - from);
    }
  }
  const out = await ctx.startRendering();
  return [0, 1].map((c) => out.getChannelData(c).slice(A - F, B - F));
}

/**
 * The whole mix, rendered as time chunks on parallel offline contexts (each starts early by the fx pre-roll and is
 * cut sample-exactly, so the stitched result equals one long render).
 */
export async function render(s: DawSession, len: number, bpm: number, chunks?: number): Promise<{ ch: Float32Array[]; sr: number }> {
  const sr = engine.ctx.sampleRate;
  const total = Math.ceil(len * sr);
  const pre = Math.round(preroll(s, bpm) * sr);
  // as many as Settings → Machine → Performance says (0: from the processor, up to 8); never more than one a 15 s
  const most = getSetting('perf.bounceWorkers') || Math.min(8, (navigator.hardwareConcurrency || 4) - 2);
  const n = chunks ?? Math.max(1, Math.min(most, Math.round(len / 15)));
  const edges = Array.from({ length: n + 1 }, (_, i) => Math.round((total * i) / n));
  // each chunk's render starts on a 128-sample render quantum: the compressor's envelope runs on a fixed sample
  // grid and block starts round to whole samples, so aligned chunks compute exactly what one long render does
  const parts = await Promise.all(edges.slice(0, -1).map((A, i) => renderRange(s, sr, bpm, A, edges[i + 1], Math.max(0, Math.floor((A - pre) / 128) * 128))));
  const ch = [0, 1].map((c) => {
    const o = new Float32Array(total);
    parts.forEach((p, i) => o.set(p[c], edges[i]));
    return o;
  });
  return { ch, sr };
}

/**
 * A WAV of the bake depth (Settings → Playback & render → Audio → Baking): 16-bit or 24-bit PCM (clipped at full scale),
 * or 32-bit float (keeps what goes over 0 dBFS). `peak`: the loudest sample, before any clipping.
 */
export function wav(ch: Float32Array[], sr: number, bits: 16 | 24 | 32 = getSetting('audio.bakeBits')): { blob: Blob; peak: number } {
  const nc = ch.length, n = ch[0].length, bytes = bits / 8, size = n * nc * bytes;
  const float = bits === 32;
  // float: an 18-byte fmt (format 3) and a fact chunk, as the format asks for anything that isn't PCM
  const head = float ? 58 : 44;
  const data = new DataView(new ArrayBuffer(head + size));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, head - 8 + size, true); str(8, 'WAVE');
  str(12, 'fmt '); data.setUint32(16, float ? 18 : 16, true); data.setUint16(20, float ? 3 : 1, true); data.setUint16(22, nc, true);
  data.setUint32(24, sr, true); data.setUint32(28, sr * nc * bytes, true); data.setUint16(32, nc * bytes, true); data.setUint16(34, bits, true);
  if (float) { data.setUint16(36, 0, true); str(38, 'fact'); data.setUint32(42, 4, true); data.setUint32(46, n, true); }
  str(head - 8, 'data'); data.setUint32(head - 4, size, true);
  let peak = 0, o = head;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      const v = ch[c][i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (bits === 16) data.setInt16(o, Math.max(-1, Math.min(1, v)) * 32767, true);
      else if (float) data.setFloat32(o, v, true);
      else {
        const q = Math.round(Math.max(-1, Math.min(1, v)) * 8388607);
        data.setUint8(o, q & 255); data.setUint8(o + 1, (q >> 8) & 255); data.setUint8(o + 2, (q >> 16) & 255);
      }
      o += bytes;
    }
  }
  return { blob: new Blob([data.buffer], { type: 'audio/wav' }), peak };
}

/** Bake just the block's source trim, gain and fades, without its track or master mix. */
export async function renderBlock(block: DawBlock): Promise<Blob> {
  const buf = await engine.load(block.src);
  if (!buf) throw new Error(`could not load ${block.src}`);
  const ctx = new OfflineAudioContext(buf.numberOfChannels, Math.max(1, Math.round(block.dur * buf.sampleRate)), buf.sampleRate);
  playBlock(ctx, buf, { ...block, start: 0, mute: false }, ctx.destination, 0, block.dur, (t) => t);
  const out = await ctx.startRendering();
  const channels = Array.from({ length: out.numberOfChannels }, (_, i) => out.getChannelData(i));
  return wav(channels, out.sampleRate).blob;
}

/**
 * Bake a group of blocks from one track into a single stereo WAV that spans from the first start to the last end:
 * each block with its trim, gain and fades, the pauses between them as real silence. Saved in the project
 * (media/audio/baked/, in the first media folder, or the folder of the stem audio it is for); returns its path and length.
 */
export async function bakeBlocks(blocks: DawBlock[], name: string, stemsDir?: string): Promise<{ src: string; start: number; dur: number }> {
  const bs = [...blocks].sort((a, b) => a.start - b.start);
  const start = bs[0].start, end = Math.max(...bs.map((b) => b.start + b.dur)), dur = end - start;
  const bufs = await Promise.all(bs.map((b) => engine.load(b.src)));
  const sr = bufs.find(Boolean)?.sampleRate ?? engine.ctx.sampleRate; // (the engine's: the project's rate)
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(dur * sr)), sr);
  bs.forEach((b, i) => { const buf = bufs[i]; if (buf) playBlock(ctx, buf, { ...b, start: b.start - start }, ctx.destination, 0, dur, (t) => t); });
  const out = await ctx.startRendering();
  const { blob } = wav([out.getChannelData(0), out.getChannelData(1)], out.sampleRate);
  const r = await fetch(`api/daw/bake?${new URLSearchParams({ name, ...(stemsDir ? { near: `${stemsDir}/${STEMS_FILE}` } : {}) })}`, { method: 'PUT', body: blob });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return { src: j.path as string, start, dur };
}

/** mono at the analysis rate (the browser resamples) */
async function monoForAnalysis(ch: Float32Array[], sr: number): Promise<Float32Array> {
  const buf = new AudioBuffer({ numberOfChannels: ch.length, length: ch[0].length, sampleRate: sr });
  ch.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const ctx = new OfflineAudioContext(1, Math.ceil(buf.duration * AN_SR), AN_SR);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination); // stereo → mono downmix: (L + R) / 2
  src.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}

async function put(name: string, body: BodyInit) {
  const r = await fetch(`api/daw/out?name=${name}`, { method: 'PUT', body });
  if (!r.ok) throw new Error(`saving ${name}: ${r.status} ${await r.text()}`);
}

// ---- bounce ---------------------------------------------------------------------------------------------

let running = false, again = false;

/** bounce + analyse the mix if the session changed (force: always) */
export async function ensureMix(force = false) {
  const p0 = store.state.project;
  if (!feedsVideo(p0)) return;
  const hash = currentHash();
  if (!hash || (!force && hash === st.hash)) return;
  if (running) { again = true; return; }
  running = true;
  again = false;
  try {
    const s = p0.daw!;
    set({ phase: 'loading', error: undefined });
    await Promise.all([...new Set(s.tracks.flatMap((t) => [t.src, ...t.blocks.map((b) => b.src)]).filter(Boolean))].map((x) => engine.load(x)));
    const len = songLength(s);
    set({ phase: 'mixing' });
    const t0 = performance.now();
    const { ch, sr } = await render(s, len, dawTempo(null).at(0).bpm || s.bpm || 120);
    const seconds = ch[0].length / sr;
    const mixMs = performance.now() - t0;
    set({ phase: 'saving' });
    const { blob, peak } = wav(ch, sr);
    await put('mix.wav', blob);
    set({ phase: 'analysing' });
    const t1 = performance.now();
    const tempo = dawTempo(null);
    const grid = tempo.beatsBetween(0, len);
    const an = await analyzeInBackground(await monoForAnalysis(ch, sr), {
      beats: grid.map((b) => b.t), downbeats: grid.filter((b) => b.bar).map((b) => b.t), tempo: tempo.at(0).bpm,
      sections: tempo.sections.filter((x) => x.end > 0 && x.start < len).map((x) => ({ start: x.start, end: x.end, bpm: x.bpm, beatOffset: x.beatOffset })),
    });
    await put('bands.u8', new Blob([an.bands as Uint8Array<ArrayBuffer>]));
    await put('scalars.u8', new Blob([an.scalars as Uint8Array<ArrayBuffer>]));
    await put('wave.i8', new Blob([an.wave as Int8Array<ArrayBuffer>]));
    await put('analysis.json', JSON.stringify(an.meta));
    await put('mix.json', JSON.stringify({ hash, duration: seconds, at: Date.now() }));
    const anMs = performance.now() - t1;
    // the editor's own copy of the features (timeline, modulation previews)
    const audio = await loadAnalysis((f) => `${enc(`${DAW_DIR}/${f}`)}?v=${hash}`).catch(() => null);
    if (feedsVideo(store.state.project) && audio) store.set({ audio });
    set({ phase: 'idle', hash, stats: { mixMs, anMs, peakDb: 20 * Math.log10(Math.max(peak, 1e-9)), seconds } });
    hookUp(seconds);
  } catch (e: any) {
    console.error('daw mix', e);
    set({ phase: 'error', error: String(e?.message ?? e) });
    store.set({ busy: `⚠ DAW mix failed (the video keeps the previous one): ${e?.message ?? e}` });
  } finally {
    running = false;
    if (again) void ensureMix();
  }
}

/**
 * A project with no song file takes its length from the mix, and the DAW's own grid becomes its tempo map (kept in
 * step, marked with DAW_GRID_LABEL; a hand-made tempo map is never replaced).
 */
function hookUp(seconds: number) {
  const p = store.state.project, s = p.daw!;
  const dur = Math.floor(seconds * 100) / 100;
  const own = !usesSongTempo(null);
  const sec = { start: 0, end: p.audio ? p.duration : dur, bpm: s.bpm, beatOffset: s.offset, beatsPerBar: s.beatsPerBar, label: DAW_GRID_LABEL };
  const t = p.tempo[0];
  const tempoStale = own && (!p.tempo.length || isDawTempo(p.tempo)) && !(t && t.bpm === sec.bpm && t.beatOffset === sec.beatOffset && t.beatsPerBar === sec.beatsPerBar && t.end === sec.end);
  const durStale = !p.audio && Math.abs(p.duration - frameCount(dur, p.fps) / p.fps) > 0.001;
  if (!tempoStale && !durStale) return;
  store.edit((d) => {
    if (durStale) d.duration = dur;
    if (tempoStale) d.tempo = [{ ...sec, end: d.duration }];
  }, 'daw-mix-hookup');
}

// ---- watch ----------------------------------------------------------------------------------------------

/** at boot: what's on disk; then re-mix ~1 s after the session changes while you're not on the DAW stage */
export function startMixWatch() {
  void fetch('api/daw/mix').then((r) => r.json()).catch(() => ({})).then((m: { hash?: string }) => {
    set({ hash: m.hash ?? null, known: true });
    // the store's analysis came from the song folder at boot: switch to the mix's
    if (feedsVideo(store.state.project) && m.hash) {
      void loadAnalysis((f) => `${enc(`${DAW_DIR}/${f}`)}?v=${m.hash}`).then((audio) => store.set({ audio })).catch(() => {});
    }
    schedule();
  });
  let lastDaw: unknown = null, lastWaves: unknown = null, lastMode: unknown = null, lastFeeds = false, timer: ReturnType<typeof setTimeout> | null = null;
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const s = store.state;
      if (!st.known || s.mode === 'daw' || s.mode === 'wave' || !feedsVideo(s.project)) return;
      void ensureMix();
    }, 900);
  }
  store.subscribe(() => {
    const s = store.state;
    const feeds = feedsVideo(s.project);
    // the Wave stage's edits are heard through the blocks that play them
    if (s.project.daw === lastDaw && s.project.waves === lastWaves && s.mode === lastMode && feeds === lastFeeds) return;
    // switched back to the song file: its analysis again
    if (lastFeeds && !feeds) void loadAnalysis((f) => enc(`_phantasma/${f}`)).then((audio) => store.set({ audio })).catch(() => store.set({ audio: null }));
    if (!lastFeeds && feeds && st.hash) void loadAnalysis((f) => `${enc(`${DAW_DIR}/${f}`)}?v=${st.hash}`).then((audio) => store.set({ audio })).catch(() => {});
    lastDaw = s.project.daw; lastWaves = s.project.waves; lastMode = s.mode; lastFeeds = feeds;
    schedule();
  });
}
