// A transition shader reads both clips' pictures. The clips draw themselves as always (hidden) and each offers a way to
// paint what it shows onto a stage canvas; the transition (MV.tsx) paints both and runs its shader on them.
export interface Tap {
  /** draw the clip's picture as it appears on the stage onto a cleared canvas of k px per stage px; false = not yet */
  paint: ((ctx: CanvasRenderingContext2D, k: number) => boolean) | null;
  subs: Set<() => void>;
}

export const newTap = (): Tap => ({ paint: null, subs: new Set() });
/** the picture changed (a video frame arrived): whoever reads it draws again */
export const tapChanged = (t: Tap | undefined) => t?.subs.forEach((f) => f());
