// Judging the shots of a picture made of several (a storyboard grid), and cards cut out of another card's picture.
// - `BoardItem.shots`: what the person made of single shots of a card's picture: approved, rejected, a note. Each is kept with the
//   part of the picture it is (fractions), so it is found again however the grid is counted.
// - `BoardItem.derived`: the picture (and the part of it) a card was cut from. Such a card takes the verdict of its shot, else that
//   of the card it was cut from, until the person judges it itself: `verdictFrom` says a verdict came that way (`passOn`).
// Pure (no React / DOM). Spec: design/plan.md
import type { BoardItem, Derived, FracBox, Plan, ShotMark } from './types';
import { cardFiles } from './plan';

/** which shot: its picture, the part of it, and its place in the grid */
export type ShotAt = Pick<ShotMark, 'src' | 'box' | 'n' | 'rows' | 'cols'>;

const area = (b: FracBox) => Math.max(0, b[2]) * Math.max(0, b[3]);
const shared = (a: FracBox, b: FracBox) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
/** is it the same part of the picture, give or take a trimmed border */
export const sameBox = (a: FracBox, b: FracBox) => { const s = shared(a, b); return s > 0 && s / (area(a) + area(b) - s) > 0.5; };
/** is `part` (nearly) all inside `of` */
const within = (part: FracBox, of: FracBox) => area(part) > 0 && shared(part, of) / area(part) > 0.7;

const round = (n: number) => +n.toFixed(4);
/** a box in pixels as fractions of its picture */
export const fracBox = (b: { x: number; y: number; w: number; h: number }, w: number, h: number): FracBox => [round(b.x / w), round(b.y / h), round(b.w / w), round(b.h / h)];

/** the marks on a card's shots (unknown data in a project file is not one) */
export const shotsOn = (b: Pick<BoardItem, 'shots'>): ShotMark[] => (Array.isArray(b.shots) ? b.shots.filter((s) => s && Array.isArray(s.box) && typeof s.src === 'string') : []);
/** the mark on this part of this picture */
export const shotMark = (b: Pick<BoardItem, 'shots'>, src: string, box: FracBox): ShotMark | undefined => shotsOn(b).find((s) => s.src === src && sameBox(s.box, box));

/** the marks with that of one shot changed; a mark with nothing left goes, and so do those of another grid of the same picture (it was counted wrong) */
export function withShot(b: Pick<BoardItem, 'shots'>, at: ShotAt, patch: { verdict?: ShotMark['verdict'] | null; note?: string }): ShotMark[] | undefined {
  const had = shotMark(b, at.src, at.box);
  const next: ShotMark = { src: at.src, box: at.box, n: at.n, rows: at.rows, cols: at.cols };
  const verdict = patch.verdict === undefined ? had?.verdict : patch.verdict ?? undefined;
  const note = (patch.note === undefined ? had?.note : patch.note)?.trim();
  if (verdict) next.verdict = verdict;
  if (note) next.note = note;
  const others = shotsOn(b).filter((s) => s !== had && (s.src !== at.src || (s.rows === at.rows && s.cols === at.cols)));
  const out = [...others, ...(verdict || note ? [next] : [])].sort((x, y) => (x.src === y.src ? x.n - y.n : 0));
  return out.length ? out : undefined;
}

/** the marks in words: `shots of the 3×3 grid, counted row by row: 1, 4 APPROVED; 2 REJECTED "the hands"` */
export function shotsText(b: Pick<BoardItem, 'shots'>): string {
  const by = new Map<string, ShotMark[]>();
  for (const s of shotsOn(b)) by.set(s.src, [...(by.get(s.src) ?? []), s]);
  return [...by.values()].map((list) => {
    const plain = (v: ShotMark['verdict']) => list.filter((s) => s.verdict === v && !s.note).map((s) => s.n);
    const bits = [
      ...(['approved', 'rejected'] as const).flatMap((v) => (plain(v).length ? [`${plain(v).join(', ')} ${v.toUpperCase()}`] : [])),
      ...list.filter((s) => s.note).map((s) => `${s.n}${s.verdict ? ` ${s.verdict.toUpperCase()}` : ''} "${s.note!.replace(/\s+/g, ' ')}"`),
    ];
    return `shots of the ${list[0].rows}×${list[0].cols} grid${by.size > 1 ? ` ${list[0].src}` : ''}, counted row by row: ${bits.join('; ')}`;
  }).join(' · ');
}

type Verdict = NonNullable<BoardItem['verdict']>;
/** what a card cut from `from` takes over: the verdict on the shot it is, else the one on the whole card */
export function handedDown(from: BoardItem, d: Pick<Derived, 'src' | 'box'>): Verdict | undefined {
  const shot = shotsOn(from).find((s) => s.src === d.src && s.verdict && within(d.box, s.box));
  return shot?.verdict ?? (from.verdict === 'approved' || from.verdict === 'rejected' ? from.verdict : undefined);
}

/** After the verdict on a card or its shots changed: the cards cut from its pictures take it over, and those cut from them. One the person
 *  judged itself keeps its own. Works on a draft of the plan. */
export function passOn(plan: Plan | undefined, ids: Iterable<string>) {
  if (!plan) return;
  const all = [plan.main?.board, ...(plan.boards ?? []).map((b) => b?.board)].flatMap((b) => (Array.isArray(b) ? b : []));
  const cut = all.filter((c) => c.derived);
  if (!cut.length) return;
  const byId = new Map(all.map((c) => [c.id, c]));
  const queue = [...ids], seen = new Set<string>();
  while (queue.length) {
    const from = byId.get(queue.pop()!);
    if (!from || seen.has(from.id)) continue;
    seen.add(from.id);
    const files = new Set(cardFiles(from));
    for (const c of cut) {
      const d = c.derived!;
      // the card it was cut from; when that id is gone (it moved to another board), the one that shows the picture
      if (d.card === from.id ? !files.has(d.src) && !shotsOn(from).some((s) => s.src === d.src) : byId.has(d.card) || !files.has(d.src)) continue;
      if (c.verdict && !c.verdictFrom) continue;
      const v = handedDown(from, d);
      if (v === c.verdict) continue;
      if (v) { c.verdict = v; c.verdictFrom = 'source'; } else { delete c.verdict; delete c.verdictFrom; }
      queue.push(c.id);
    }
  }
}
