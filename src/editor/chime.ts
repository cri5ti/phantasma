// A tiny two-note chime when something that took a while finishes (a render, a generation, an analysis…), so you can
// look away while it runs. On / off, volume and how long counts as a while: Settings → General → Interface.
import { getSetting } from './settingsStore';

let ctx: AudioContext | null = null;
let last = 0;

// browsers keep a page's audio suspended until the person has touched it: make the context on the first touch
const wake = () => { ctx ??= new AudioContext(); void ctx.resume(); };
window.addEventListener('pointerdown', wake, { once: true, capture: true });
window.addEventListener('keydown', wake, { once: true, capture: true });

/** play the chime if `tookMs` was long enough (several at once sound as one) */
export function chime(tookMs: number) {
  const vol = getSetting('ui.chimeVolume') / 100;
  if (!getSetting('ui.chime') || vol <= 0 || tookMs < getSetting('ui.chimeAfter') * 1000) return;
  const now = Date.now();
  if (now - last < 1500) return;
  last = now;
  try {
    ctx ??= new AudioContext();
    const ac = ctx;
    void ac.resume();
    const t0 = ac.currentTime + 0.02;
    // A5 then E6, each a soft sine that dies away
    [[880, 0], [1318.5, 0.11]].forEach(([hz, at]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(0.09 * vol, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
      o.connect(g).connect(ac.destination);
      o.start(t0 + at);
      o.stop(t0 + at + 0.5);
    });
  } catch { /* no audio: no chime */ }
}
