// Screen-track analysis files (analyze/track_screen.py) under _phantasma/analysis/screen/, loaded on demand and announced
// through the asset bus like the other analysis. A render preloads the ones its project uses (preloadScreens) before the first frame.
import { loadStarted } from '../core/loading';
import { isScreenFile, type ScreenFile } from '../core/screenTrack';
import { assetUrl, bump, bumpLoaded } from './assets';

type Entry = { st: 'ok'; f: ScreenFile } | { st: 'missing' } | { st: 'loading' };
const files = new Map<string, Entry>();

async function fetchScreen(key: string): Promise<Entry> {
  try {
    const r = await fetch(assetUrl(`_phantasma/analysis/screen/${key}.json`), { cache: 'no-store' });
    if (!r.ok) return { st: 'missing' };
    const j = await r.json();
    return isScreenFile(j) ? { st: 'ok', f: j } : { st: 'missing' };
  } catch { return { st: 'missing' }; }
}

function load(key: string) {
  files.set(key, { st: 'loading' });
  const end = loadStarted('screen track');
  void fetchScreen(key).then((e) => files.set(key, e)).finally(() => { end(); bumpLoaded(); });
}

/** a screen track's analysis, once loaded (null = none computed yet, or still loading) */
export function screenFile(key: string): ScreenFile | null {
  if (!key) return null;
  const e = files.get(key);
  if (!e) { load(key); return null; }
  return e.st === 'ok' ? e.f : null;
}

/** read the file again (after the analysis ran) */
export function reloadScreen(key: string) {
  files.delete(key);
  load(key);
  bump();
}

/** a render: everything its project tracks, loaded before the first frame */
export async function preloadScreens(keys: string[]) {
  await Promise.all([...new Set(keys)].filter((k) => k && !files.has(k)).map(async (k) => { files.set(k, await fetchScreen(k)); }));
}
