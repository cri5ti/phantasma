// A tiny two-note chime when something that took a while finishes (a render, a generation, an analysis…), so you can
// look away while it runs. Anything under LONG_MS stays silent. Turn it off with `localStorage['mv.chime'] = '0'`.
const LONG_MS = 5000;
let ctx: AudioContext | null = null;
let last = 0;

const on = () => { try { return localStorage.getItem('mv.chime') !== '0'; } catch { return true; } };

// browsers keep a page's audio suspended until the person has touched it: make the context on the first touch
const wake = () => { ctx ??= new AudioContext(); void ctx.resume(); };
window.addEventListener('pointerdown', wake, { once: true, capture: true });
window.addEventListener('keydown', wake, { once: true, capture: true });

/** play the chime if `tookMs` was long enough (several at once sound as one) */
export function chime(tookMs: number) {
  if (tookMs < LONG_MS || !on()) return;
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
      g.gain.exponentialRampToValueAtTime(0.09, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
      o.connect(g).connect(ac.destination);
      o.start(t0 + at);
      o.stop(t0 + at + 0.5);
    });
  } catch { /* no audio: no chime */ }
}
