// Waveform drawing from the engine's peak mipmaps (raw samples when zoomed in past the finest level), and the
// shared animation tick (playhead, meters, spectrum) that runs while the DAW stage is open.
import { engine } from './engine';

/**
 * Fill the min/max outline of `src` between source times [sa, sb], drawn over x ∈ [xa, xb] (px, device-scaled
 * context), centred on `mid` with ±`half` = full scale.
 */
export function drawWave(g: CanvasRenderingContext2D, src: string, sa: number, xa: number, xb: number, pps: number, mid: number, half: number, gain: number) {
  const pk = engine.peaks.get(src);
  if (!pk) return false;
  const buf = engine.buffers.get(src);
  const spp = pk.sr / pps;
  let lvl = -1;
  for (let i = 0; i < pk.levels.length; i++) if (pk.levels[i].spp <= spp) lvl = i;
  const L = lvl >= 0 ? pk.levels[lvl] : null;
  const chans = !L && buf ? Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)) : null;
  const x0 = Math.floor(xa), x1 = Math.ceil(xb);
  const n = x1 - x0;
  if (n <= 0) return true;
  const hi = new Float32Array(n), lo = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const t = sa + (x0 + k - xa) / pps;
    const s0 = Math.max(0, Math.floor(t * pk.sr)), s1 = Math.max(s0 + 1, Math.floor((t + 1 / pps) * pk.sr));
    let a = 0, b = 0;
    if (L) {
      const i0 = Math.floor(s0 / L.spp), i1 = Math.max(i0 + 1, Math.ceil(s1 / L.spp));
      const d = L.data, m = d.length / 2;
      a = 1; b = -1;
      for (let i = i0; i < i1 && i < m; i++) { if (d[i * 2] < a) a = d[i * 2]; if (d[i * 2 + 1] > b) b = d[i * 2 + 1]; }
      if (a > b) a = b = 0;
    } else if (chans) {
      a = 1; b = -1;
      const len = chans[0].length;
      for (let i = s0; i < s1 && i < len; i++) {
        let v = 0;
        for (const c of chans) v += c[i];
        v /= chans.length;
        if (v < a) a = v;
        if (v > b) b = v;
      }
      if (a > b) a = b = 0;
    }
    hi[k] = Math.min(1, b * gain);
    lo[k] = Math.max(-1, a * gain);
  }
  g.beginPath();
  g.moveTo(x0, mid - hi[0] * half);
  for (let k = 1; k < n; k++) g.lineTo(x0 + k, mid - hi[k] * half);
  for (let k = n - 1; k >= 0; k--) g.lineTo(x0 + k + 1, mid - Math.min(lo[k] * half, -0.5));
  g.closePath();
  g.fill();
  return true;
}

// ---- animation tick --------------------------------------------------------------------------------------

const fns = new Set<(pos: number) => void>();
let raf = 0;
let running = false;
export function onTick(f: (pos: number) => void) { fns.add(f); return () => void fns.delete(f); }
export function startTick() {
  if (running) return;
  running = true;
  const loop = () => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const pos = engine.position();
    fns.forEach((f) => f(pos));
  };
  loop();
}
export function stopTick() { running = false; cancelAnimationFrame(raf); }
