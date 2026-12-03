// Stem waveforms and the DAW mix analysis computed in a worker, so loading stems and bouncing the mix never stall the UI.
import type { GridInfo, MixAnalysis } from '../../core/mixAnalysis';
import type { AudioJob } from './audio.worker';
import type { Peaks } from './peaks';

function run<R>(job: AudioJob, transfer: ArrayBufferLike[]): Promise<R> {
  return new Promise<R>((res, rej) => {
    const w = new Worker(new URL('./audio.worker.ts', import.meta.url), { type: 'module' });
    const end = () => w.terminate();
    w.onmessage = (e: MessageEvent<{ ok?: R; error?: string }>) => { end(); if (e.data.error) rej(new Error(e.data.error)); else res(e.data.ok!); };
    w.onerror = (e) => { end(); rej(new Error(`audio worker: ${e.message || 'could not start'}`)); };
    w.postMessage(job, transfer as Transferable[]);
  });
}

export function peaksOf(buf: AudioBuffer): Promise<Peaks> {
  // copies: the AudioBuffer keeps its own samples for playback
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
  return run<Peaks>({ kind: 'peaks', ch, sr: buf.sampleRate, duration: buf.duration }, ch.map((c) => c.buffer));
}

/** `mono` (at the analysis rate) is handed over: don't use it afterwards */
export const analyzeInBackground = (mono: Float32Array, grid: GridInfo): Promise<MixAnalysis> => run<MixAnalysis>({ kind: 'mix', mono, grid }, [mono.buffer]);
