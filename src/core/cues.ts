// Cues: named sync points on the song's clock (project.cues), shared by the edit timeline and the plan timeline. A cue
// with an `end` after its `t` is a range (a span of the song); otherwise a single point.
import type { Cue } from './types';

/** the default cue colour, and the swatches the cue editor offers */
export const CUE_COLOR = '#4dd4ff';
export const CUE_COLORS = [CUE_COLOR, '#ffd84d', '#ff9f43', '#ff5c7a', '#e66bff', '#8f7bff', '#5ce08a', '#c8d0e0'];
/** the shortest range (s) */
export const CUE_MIN = 0.05;

export const cueColor = (c: Pick<Cue, 'color'>) => c.color || CUE_COLOR;
export const isRange = (c: Pick<Cue, 't' | 'end'>): c is Cue & { end: number } => typeof c.end === 'number' && Number.isFinite(c.end) && c.end > c.t + CUE_MIN / 2;
/** where a cue ends (a point: where it is) */
export const cueEnd = (c: Pick<Cue, 't' | 'end'>) => (isRange(c) ? c.end! : c.t);
/** the times a cue offers to snap to */
export const cueTimes = (c: Pick<Cue, 't' | 'end'>) => (isRange(c) ? [c.t, c.end!] : [c.t]);

/** "0:48.000" */
export const fmtCue = (v: number) => { const m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(3).padStart(6, '0')}`; };

/** the order a timeline draws cues in: ranges, then points, each by time (so a later one sits on top) */
export const cueDrawOrder = <C extends Pick<Cue, 't' | 'end'>>(cues: C[]) => [...cues].sort((a, b) => Number(!isRange(a)) - Number(!isRange(b)) || a.t - b.t);

/** the height (px) of one row of cues when a timeline's cue bar is expanded: a range's bar with its label under it */
export const CUE_ROW_H = 21;
/** how far (px) a range bar's angle-bracket tips reach past its times */
export const CUE_TIP = 3;

/** How far (px) each range's label, under its bar, may run right from the range's start: up to where the next cue in
 *  its lane starts (its row when expanded, any cue when collapsed), or Infinity when none follows. */
export function cueLabelRoom(cues: Cue[], z: number, row?: Map<string, number>): Map<string, number> {
  const room = new Map<string, number>();
  for (const c of cues) {
    if (!isRange(c)) continue;
    let next = Infinity;
    for (const o of cues) {
      if (o === c || o.t <= c.t || (row && row.get(o.id) !== row.get(c.id))) continue;
      next = Math.min(next, o.t * z - (isRange(o) ? CUE_TIP : 6));
    }
    room.set(c.id, next - 3 - c.t * z);
  }
  return room;
}

/** what a cue takes up on a timeline, in pixels: its shape (a..b) and, beside it, its label (to lb) */
export interface CueSpan { id: string; a: number; b: number; lb: number }

/** Rows for an expanded cue bar: each cue (shape and label) goes on the first row where it overlaps nothing — earliest
 *  cues first, so the rows read left to right. Also the cues whose shapes overlap another's (collapsed, they get a
 *  heavier outline so each one's ends stay visible). */
export function packCues(spans: CueSpan[], gap = 3): { row: Map<string, number>; rows: number; overlapping: Set<string> } {
  const sorted = [...spans].sort((p, q) => p.a - q.a || q.b - p.b);
  const ends: number[] = [];
  const row = new Map<string, number>();
  for (const s of sorted) {
    let r = ends.findIndex((e) => e + gap <= s.a);
    if (r < 0) { r = ends.length; ends.push(0); }
    ends[r] = Math.max(s.b, s.lb);
    row.set(s.id, r);
  }
  const overlapping = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].a < sorted[i].b; j++) { overlapping.add(sorted[i].id); overlapping.add(sorted[j].id); }
  }
  return { row, rows: Math.max(1, ends.length), overlapping };
}
