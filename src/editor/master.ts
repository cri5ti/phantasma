// The preview's master volume and level meter: what the person hears while the Edit stage plays (the song and the
// clips' own sound). A listening preference, kept in this browser — not part of the project, and never in a render.
import { useSyncExternalStore } from 'react';
import type { Player } from '../render/player';

interface Master {
  /** slider position 0…1 (the gain is its square: more room at the quiet end) */
  vol: number;
  muted: boolean;
  /** show the level meter */
  meter: boolean;
}

const KEY = 'mv.master';
const load = (): Master => {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { vol: typeof j.vol === 'number' ? Math.min(1, Math.max(0, j.vol)) : 1, muted: !!j.muted, meter: j.meter !== false };
  } catch { return { vol: 1, muted: false, meter: true }; }
};

let state = load();
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };

/** linear gain for the player */
export const heardVolume = (m: Pick<Master, 'vol' | 'muted'> = state) => (m.muted ? 0 : m.vol * m.vol);
/** a gain as text: "-6.0 dB", "-∞" */
export const dbText = (g: number) => (g <= 0.0001 ? '-∞ dB' : `${(20 * Math.log10(g)).toFixed(1)} dB`);

export function setMaster(patch: Partial<Master>) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
  const p = (window as unknown as { __player?: Player }).__player;
  if (p) p.song.volume = heardVolume();
  subs.forEach((f) => f());
}

export const useMaster = () => useSyncExternalStore(subscribe, () => state);
