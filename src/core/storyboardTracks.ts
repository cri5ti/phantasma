// The storyboard's tracks and scenes, with nothing else imported (the store's edit rules use them: core/storyboardScenes.ts).
// The script's tracks (Scenes, Action, Dialogue) are drawn on top; every other track of a storyboard holds pictures and texts (labels,
// the script's centered lines), in the person's order (bottom → top). A scene of the combined storyboard comp is its `block` clip on the
// Scenes track.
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

/** the track labels go on when they have none of their own yet (made when the first one needs it, on top of the picture tracks) */
export const TEXT_TRACK: Track = { id: 'sb_text', name: 'Text' };

/** a label: a centered line of the script (`> SIX DAYS LATER <`), shown as text over the picture. It lies on a picture track (the Text
 *  track unless moved), and is still the script's: its words are the line's, its time is the storyboard's */
export const isLabel = (l: Layer): boolean => !!l.script && l.script.line >= 0 && l.gen === 'block' && l.params?.kind === 'label';

/** the track a label goes on when it has none: the picture track most labels are on, else the Text track (which may not exist yet) */
export function labelTrackOf(c: Pick<Comp, 'tracks' | 'layers'>): string {
  const have = new Set(c.tracks.map((t) => t.id));
  const n = new Map<string, number>();
  for (const l of c.layers) if (isLabel(l) && isPicTrackId(l.track) && have.has(l.track!)) n.set(l.track!, (n.get(l.track!) ?? 0) + 1);
  let best: string = TEXT_TRACK.id, bn = 0;
  for (const [k, v] of n) if (v > bn) { best = k; bn = v; }
  return best;
}

/** the tracks with the Text track among them (on top of the picture tracks, when it was missing) */
export const withTextTrack = (tracks: Track[]): Track[] => (tracks.some((t) => t.id === TEXT_TRACK.id) ? tracks : sortTracks([...tracks, { ...TEXT_TRACK }]));

/** labels still on a track of the script (the Action track, before labels had tracks of their own) onto the label track. The same comp
 *  when there are none */
export function labelsOnTracks<C extends Pick<Comp, 'tracks' | 'layers'>>(c: C): C {
  const stray = c.layers.filter((l) => isLabel(l) && !isPicTrackId(l.track));
  if (!stray.length) return c;
  const to = labelTrackOf(c);
  const set = new Set(stray.map((l) => l.id));
  const tracks = to === TEXT_TRACK.id ? withTextTrack(c.tracks) : c.tracks;
  return { ...c, tracks, layers: c.layers.map((l) => (set.has(l.id) ? { ...l, track: to } : l)) };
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
