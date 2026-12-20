// Match shot (the clip menu and Inspector → Effects): grade clips to look like another clip. The pictures come from a few
// frames of each clip's own file; the maths is core/matchShot.ts; the result lands in the clips' Channels and Color effects.
import { effectsOf } from '../core/effects';
import { fitMatch, gradePixels, matchParams, picturePixels, type Rgb } from '../core/matchShot';
import { sourceTime } from '../core/remap';
import { effectSteps } from '../comp/effects';
import type { Layer, MediaItem } from '../core/types';
import { setGrade } from './effectActions';
import { store, tempoNow } from './store';
import { toast } from './toast';
import { findClip } from './tracks';
import { imagePicture, videoPictures } from './videoFrame';

/** frames looked at per clip, spread over what it shows */
const FRAMES = 5;
/** at the cut: how much of each clip next to it is looked at (s), and how far apart two clips may be and still count as touching */
const CUT_SPAN = 0.5, CUT_GAP = 0.5;

const mediaOf = (l: Layer): MediaItem | undefined => (l.media ? store.state.media.find((m) => m.id === l.media && (m.kind === 'video' || m.kind === 'image')) : undefined);

/** why a clip can't be matched (or is not a match source), '' when it can */
export function matchProblem(l: Layer): string {
  const m = mediaOf(l);
  if (l.kind !== 'video' && l.kind !== 'image') return 'only footage and pictures can be matched';
  if (!m) return 'its media is missing';
  if (m.remote) return 'its media is not downloaded yet';
  return '';
}

/** a clip's colours: the pixels of a few frames it shows, through its own colour effects when `graded` (what the viewer sees) */
async function clipPixels(l: Layer, graded: boolean, span: [number, number] = [l.start, l.end]): Promise<Rgb> {
  const m = mediaOf(l)!;
  const fps = store.state.project.fps || 30;
  const times = m.kind === 'image' ? [l.start] : Array.from({ length: FRAMES }, (_, i) => span[0] + ((i + 0.5) / FRAMES) * (span[1] - span[0]));
  const pics = m.kind === 'image' ? [await imagePicture(m.src)] : await videoPictures(m.src, times.map((t) => sourceTime(l, t, m.duration)), m.fps || fps);
  const tempo = tempoNow();
  const parts = pics.map((pic, i) => {
    const px = picturePixels(pic);
    if (!graded) return px;
    const specs = effectSteps(l, { t: times[i], audio: store.state.audio, tempo, layerStart: l.start, layerEnd: l.end }, effectsOf(l)).flatMap((s) => (s.grade ? [s.grade] : []));
    return gradePixels(px, specs);
  });
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

let busy = false;

/**
 * The stretches of two clips where they meet: the end of the earlier one and the start of the later one (or the other way
 * round, whichever pair is closer). null when they are further apart than `CUT_GAP`.
 */
function cutSpans(l: Layer, ref: Layer): { l: [number, number]; ref: [number, number]; gap: number } | null {
  const refFirst = Math.abs(l.start - ref.end) <= Math.abs(ref.start - l.end);
  const gap = refFirst ? l.start - ref.end : ref.start - l.end;
  if (Math.abs(gap) > CUT_GAP) return null;
  const head = (c: Layer): [number, number] => [c.start, Math.min(c.end, c.start + CUT_SPAN)];
  const tail = (c: Layer): [number, number] => [Math.max(c.start, c.end - CUT_SPAN), c.end];
  return refFirst ? { l: head(l), ref: tail(ref), gap } : { l: tail(l), ref: head(ref), gap };
}

/**
 * Grade these clips (ids in the open composition) to look like the reference clip, as it is shown (with its own colour
 * effects). `cut`: judge them by the frames where each clip meets the reference instead of the whole clips, so the picture
 * carries on across the cut.
 */
export async function matchShot(ids: string[], refId: string, cut = false) {
  if (busy) return;
  const ref = findClip(refId);
  const targets = ids.map((id) => findClip(id)).filter((l): l is Layer => !!l && l.id !== refId);
  if (!ref || !targets.length) return;
  const bad = matchProblem(ref);
  if (bad) return toast(`⚠ can't match to “${ref.name}”: ${bad}`);
  busy = true;
  try {
    toast(`Matching to “${ref.name}”…`);
    const whole = cut ? null : await clipPixels(ref, true);
    const done: string[] = [], skipped: string[] = [];
    for (const l of targets) {
      let why = matchProblem(l), m = null;
      if (!why) {
        const spans = cut ? cutSpans(l, ref) : null;
        if (cut && !spans) why = `not touching “${ref.name}”`;
        else m = fitMatch(await clipPixels(l, false, spans?.l), whole ?? await clipPixels(ref, true, spans!.ref));
      }
      if (!m) { skipped.push(`“${l.name}”${why ? ` (${why})` : ''}`); continue; }
      setGrade([l.id], matchParams(m));
      done.push(`“${l.name}” (tones off by ${m.before}% → ${m.after}%)`);
    }
    toast(`${done.length ? `Matched ${done.join(', ')} to “${ref.name}”${cut ? ' at the cut' : ''}` : 'Nothing matched'}${skipped.length ? ` · skipped ${skipped.join(', ')}` : ''}`);
  } catch (e: any) {
    toast(`⚠ match failed: ${e?.message ?? e}`);
  } finally {
    busy = false;
  }
}
