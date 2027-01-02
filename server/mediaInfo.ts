// How big a result file is: bytes, and (with ffprobe) pixels and length.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { OutputInfo } from '../src/core/gen';
import { tool } from './settings';

/** by file, size and time: the history asks about the same ones again and again */
const known = new Map<string, Promise<OutputInfo>>();

export async function measure(file: string): Promise<OutputInfo | undefined> {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return undefined; } // deleted since
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  let p = known.get(key);
  if (!p) known.set(key, (p = probe(file, st.size)));
  return p;
}

function probe(file: string, bytes: number): Promise<OutputInfo> {
  return new Promise((ok) => {
    execFile(tool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], { timeout: 15_000 }, (err, out) => {
      if (err) return ok({ bytes });
      try {
        const j = JSON.parse(String(out));
        const v = j.streams?.[0];
        const secs = Number(j.format?.duration);
        // a still has no length (ffprobe may report one frame's worth)
        const still = /\.(png|jpe?g|webp|avif)$/i.test(file);
        ok({ bytes, ...(v?.width && v.height ? { width: v.width, height: v.height } : {}), ...(!still && secs > 0 ? { seconds: +secs.toFixed(2) } : {}) });
      } catch { ok({ bytes }); }
    });
  });
}
