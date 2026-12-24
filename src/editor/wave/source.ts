// A Wave-stage edit as a DAW source: a block whose src is `wave:<id>` plays the edit, rendered here (pieces, gains,
// curve) into an AudioBuffer the engine treats like a decoded stem: waveform peaks, playback, the mix bounce, Join.
// When an edit changes, the engine forgets its old render and makes a new one (playing tracks pick it up).
import { cleanEdit, editSources, isWaveSrc, renderEdit, waveIdOf, waveSrc, type Pcm } from '../../core/wave';
import type { WaveEdit } from '../../core/types';
import { engine } from '../daw/engine';
import { store } from '../store';

export const pcmOf = (b: AudioBuffer | null | undefined): Pcm | null =>
  b ? { ch: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), sr: b.sampleRate } : null;

export const findEdit = (id: string): WaveEdit | null => {
  const e = store.state.project.waves?.find((w) => w && w.id === id);
  return e ? cleanEdit(e) : null;
};

/** the edit's whole sound as an AudioBuffer at the engine's rate (its files decoded first) */
export async function renderToBuffer(e: WaveEdit): Promise<AudioBuffer> {
  const srcs = editSources(e).filter((s) => !isWaveSrc(s));
  await Promise.all(srcs.map((s) => engine.load(s)));
  const sr = engine.ctx.sampleRate;
  const ch = renderEdit(e, (s) => pcmOf(engine.buffers.get(s)), sr);
  const buf = new AudioBuffer({ numberOfChannels: ch.length, length: ch[0].length, sampleRate: sr });
  ch.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buf;
}

export async function renderSource(src: string): Promise<AudioBuffer> {
  watch();
  const e = findEdit(waveIdOf(src));
  if (!e) throw new Error(`the wave edit ${waveIdOf(src)} is not in the project (baked or discarded?)`);
  return renderToBuffer(e);
}

// ---- keep the renders current -----------------------------------------------------------------------------------

let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  let last = store.state.project.waves;
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  store.subscribe(() => {
    const now = store.state.project.waves;
    if (now === last) return;
    const before = new Map((last ?? []).map((w) => [w.id, w]));
    const after = new Map((now ?? []).map((w) => [w.id, w]));
    for (const [id, w] of after) if (before.get(id) !== w) dirty.add(id);
    for (const id of before.keys()) if (!after.has(id)) dirty.add(id);
    last = now;
    if (timer) clearTimeout(timer);
    // a curve drag sends an edit per mouse move: render when it settles
    timer = setTimeout(() => {
      for (const id of dirty) {
        const src = waveSrc(id);
        if (engine.known(src) || engine.status.get(src) === 'error') engine.forget(src, after.has(id));
      }
      dirty.clear();
    }, 180);
  });
}
