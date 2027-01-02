// Tiny chimes, so you can look away: two rising notes when something that took a while finishes (a render, a generation,
// an analysis…), and three knock-like ones when an agent proposes generations that wait for you. On / off, volume and
// how long counts as a while: Settings → General → Interface.
import { getSetting } from './settingsStore';

let ctx: AudioContext | null = null;

// browsers keep a page's audio suspended until the person has touched it: make the context on the first touch
const wake = () => { ctx ??= new AudioContext(); void ctx.resume(); };
window.addEventListener('pointerdown', wake, { once: true, capture: true });
window.addEventListener('keydown', wake, { once: true, capture: true });

/** a sound of soft sines that die away, each [Hz, seconds from the start]; several at once sound as one */
function sound(notes: [hz: number, at: number][]) {
  let last = 0;
  return () => {
    const vol = getSetting('ui.chimeVolume') / 100;
    const now = Date.now();
    if (vol <= 0 || now - last < 1500) return;
    last = now;
    try {
      ctx ??= new AudioContext();
      const ac = ctx;
      void ac.resume();
      const t0 = ac.currentTime + 0.02;
      for (const [hz, at] of notes) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine';
        o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(0.09 * vol, t0 + at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
        o.connect(g).connect(ac.destination);
        o.start(t0 + at);
        o.stop(t0 + at + 0.5);
      }
    } catch { /* no audio: no chime */ }
  };
}

/** A5 then E6 */
const finished = sound([[880, 0], [1318.5, 0.11]]);
/** E5 twice, then B5 */
const asking = sound([[659.3, 0], [659.3, 0.14], [987.8, 0.28]]);

/** something finished: play the chime if `tookMs` was long enough */
export function chime(tookMs: number) {
  if (getSetting('ui.chime') && tookMs >= getSetting('ui.chimeAfter') * 1000) finished();
}

/** an agent proposed generations: they wait for the person to send or discard them */
export function chimeRequest() {
  if (getSetting('ui.chimeRequest')) asking();
}
