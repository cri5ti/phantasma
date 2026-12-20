// Motion-track analysis files (analyze/track.py) under _phantasma/analysis/track/, loaded on demand and announced through the
// asset bus like the other analysis. A render preloads the ones its project uses (preloadTracks) before the first frame.
import { loadStarted } from '../core/loading';
import { isTrackFile, type TrackFile } from '../core/track';
import { assetUrl, bump, bumpLoaded } from './assets';

type Entry = { st: 'ok'; f: TrackFile } | { st: 'missing' } | { st: 'loading' };
const files = new Map<string, Entry>();

async function fetchTrack(key: string): Promise<Entry> {
  try {
    const r = await fetch(assetUrl(`_phantasma/analysis/track/${key}.json`), { cache: 'no-store' });
    if (!r.ok) return { st: 'missing' };
    const j = await r.json();
    return isTrackFile(j) ? { st: 'ok', f: j } : { st: 'missing' };
  } catch { return { st: 'missing' }; }
}

function load(key: string) {
  files.set(key, { st: 'loading' });
  const end = loadStarted('motion track');
  void fetchTrack(key).then((e) => files.set(key, e)).finally(() => { end(); bumpLoaded(); });
}

/** a track's analysis, once loaded (null = none computed yet, or still loading) */
export function trackFile(key: string): TrackFile | null {
  if (!key) return null;
  const e = files.get(key);
  if (!e) { load(key); return null; }
  return e.st === 'ok' ? e.f : null;
}
export const trackLoading = (key: string) => files.get(key)?.st === 'loading';

/** read the file again (after the analysis ran) */
export function reloadTrack(key: string) {
  files.delete(key);
  load(key);
  bump();
}

/** a render: everything its project tracks, loaded before the first frame */
export async function preloadTracks(keys: string[]) {
  await Promise.all([...new Set(keys)].filter((k) => k && !files.has(k)).map(async (k) => { files.set(k, await fetchTrack(k)); }));
}
