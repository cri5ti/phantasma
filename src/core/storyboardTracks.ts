// The storyboard's tracks and scenes, with nothing else imported (the store's edit rules use them: core/storyboardScenes.ts).
// The script's tracks (Scenes, Action, Dialogue) are drawn on top; every other track of a storyboard holds pictures, in the person's
// order (bottom → top). A scene of the combined storyboard comp is its `block` clip on the Scenes track.
import type { Comp, Layer, Track } from './types';

export const SB_TRACK = { scene: 'sb_scene', action: 'sb_action', dialogue: 'sb_dialogue', pictures: 'sb_pic' } as const;
/** the script's tracks (bottom → top as drawn: scenes, action, dialogue); every other track of a storyboard holds pictures */
export const SCRIPT_TRACK_IDS = [SB_TRACK.scene, SB_TRACK.action, SB_TRACK.dialogue] as const;
export const isScriptTrackId = (id: string | undefined): boolean => !!id && (SCRIPT_TRACK_IDS as readonly string[]).includes(id);
export const isPicTrackId = (id: string | undefined): boolean => !!id && !isScriptTrackId(id);

/** the storyboard's tracks, bottom → top: the picture tracks in their own order, then the script's (scenes, action, dialogue) on top */
export const trackRank = (id: string): number => { const i = (SCRIPT_TRACK_IDS as readonly string[]).indexOf(id); return i < 0 ? 0 : 100 + i; };
export function sortTracks(tracks: Track[]): Track[] {
  const out = tracks.map((t, i) => ({ t, i })).sort((a, b) => trackRank(a.t.id) - trackRank(b.t.id) || a.i - b.i).map((x) => x.t);
  return out.every((t, i) => t === tracks[i]) ? tracks : out;
}

export const isSceneClip = (l: Layer): boolean => l.script?.line === -1 && l.gen === 'block';
export const sceneClipsOf = (c: Pick<Comp, 'layers'>): Layer[] => c.layers.filter(isSceneClip).sort((a, b) => a.start - b.start);
/** the scene clip whose span holds time `t` (before the first: the first; past the last: the last) */
export function sceneAt(scenes: Layer[], t: number): Layer | undefined {
  let best: Layer | undefined;
  for (const s of scenes) {
    if (t >= s.start - 1e-6) best = s;
    else break;
  }
  return best ?? scenes[0];
}
