// The heavy audio number crunching, off the main thread: one job per worker (background.ts).
import { analyzeMix, type GridInfo } from '../../core/mixAnalysis';
import { computePeaks } from './peaks';

export type AudioJob =
  | { kind: 'peaks'; ch: Float32Array[]; sr: number; duration: number }
  | { kind: 'mix'; mono: Float32Array; grid: GridInfo };

const reply = (msg: unknown, transfer: ArrayBufferLike[] = []) => (self as unknown as Worker).postMessage(msg, transfer as Transferable[]);

self.onmessage = async (e: MessageEvent<AudioJob>) => {
  const j = e.data;
  try {
    if (j.kind === 'peaks') {
      const r = computePeaks(j.ch, j.sr, j.duration);
      reply({ ok: r }, [...r.levels.map((l) => l.data.buffer), r.env.rms.buffer]);
    } else {
      const r = await analyzeMix(j.mono, j.grid);
      reply({ ok: r }, [r.bands.buffer, r.scalars.buffer, r.wave.buffer]);
    }
  } catch (err: any) {
    reply({ error: String(err?.message ?? err) });
  }
};
