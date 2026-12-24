import { cloneLayer } from '../core/project';
import { fitsTrack, isAudioClip } from '../core/timeline';
import type { Layer, Track } from '../core/types';
import { selectedLayerIds } from './groups';
import { store } from './store';
import { cur, editCur, shiftClipKeys } from './tracks';

/** which clipboard Ctrl+V should read: the last thing copied (keyframes live in dopesheet.ts) */
export const clipboardKind = { last: 'keys' as 'keys' | 'clips' };

let clips: Layer[] = [];

export const hasClips = () => clips.length > 0;

/** Copy the selected clips (deep copies, keys and masks included). Returns how many. */
export function copyClips(): number {
  const c = cur(store.state.project);
  const ids = new Set(selectedLayerIds());
  clips = c.layers.filter((l) => ids.has(l.id)).map((l) => JSON.parse(JSON.stringify(l)) as Layer);
  if (clips.length) clipboardKind.last = 'clips';
  return clips.length;
}

/**
 * Paste the copied clips with the earliest one starting at `t`, keeping their spacing. Each goes back on its own
 * track; where that track is already occupied there, the copies move to a new track just above it.
 */
export function pasteClips(t: number): boolean {
  if (!clips.length) return false;
  const t0 = Math.min(...clips.map((l) => l.start));
  const made: Layer[] = [];
  editCur((d) => {
    const extra = new Map<string, string>(); // source track → new track for the copies that didn't fit
    for (const src of [...clips].sort((a, b) => a.start - b.start)) {
      const copy = cloneLayer(src);
      const dt = +(t - t0).toFixed(4);
      copy.start = +(src.start + dt).toFixed(4);
      copy.end = +(src.end + dt).toFixed(4);
      shiftClipKeys(copy, dt);
      const key = src.track ?? '';
      const busy = (tr?: string) => d.layers.some((x) => x.track === tr && x.start < copy.end - 1e-6 && x.end > copy.start + 1e-6);
      const home = d.tracks.find((x) => x.id === src.track && !x.locked) ?? d.tracks.find((x) => !x.locked && fitsTrack(src, x));
      let track = home?.id;
      if (!track || busy(track)) {
        track = extra.get(key);
        if (!track || busy(track)) {
          const i = d.tracks.findIndex((x) => x.id === (home?.id ?? src.track));
          const created: Track = { id: `t${Math.random().toString(36).slice(2, 8)}`, name: `${d.tracks[i]?.name ?? 'V'} copy`, ...(isAudioClip(src) ? { kind: 'audio' as const } : {}) };
          d.tracks.splice(i + 1, 0, created);
          track = created.id;
          extra.set(key, track);
        }
      }
      copy.track = track;
      d.layers.push(copy as any);
      made.push(copy);
    }
  });
  const ids = made.map((l) => l.id);
  store.set({ sel: { layerId: ids[0], layerIds: ids.length > 1 ? ids : undefined } });
  return true;
}
