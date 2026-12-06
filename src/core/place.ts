// Where new cards go: a free spot around the card(s) they are made from. In a frame they stay inside what it shows
// when there is room; else they go on past its bounds the way it already scrolls, or along its longer side. Pure
// geometry in board units.
import { GRID } from './plan';

export interface Box { x: number; y: number; w: number; h: number }
type Pt = { x: number; y: number };

export interface Room {
  /** how many cards, each of `size` */
  n: number;
  size: { w: number; h: number };
  /** what is in the way: everything beside the new cards (in a frame: what is directly in it) */
  taken: Box[];
  /** the cards they are made from */
  from?: Box;
  /** the frame that takes them: `x`, `y` is its corner, where scrolling starts; `shows` the part now in view */
  frame?: Box & { shows: Box };
  /** the part of the board on screen */
  view?: Box;
}

/** the least room left between a new card and what is there */
const CLEAR = GRID * 0.75;
/** and between it and the bounds of its frame */
const PAD = GRID / 2;
/** what a spot off the screen (or under the Generate bar) loses: less than a step further from the cards */
const OFF = 60;
/** cards made together stand in a block at most this many wide */
const COLS = 4;

const hits = (a: Box, b: Box) => a.x < b.x + b.w + CLEAR && a.x + a.w + CLEAR > b.x && a.y < b.y + b.h + CLEAR && a.y + a.h + CLEAR > b.y;
const within = (c: Box, b: Box, pad = 0) => c.x >= b.x + pad && c.y >= b.y + pad && c.x + c.w <= b.x + b.w - pad && c.y + c.h <= b.y + b.h - pad;

/** how poor a spot is, seen from the cards it is made from: the distance, and then right of them (level with their
 *  top) before below, left and above */
function from(c: Box, a: Box): number {
  const dx = Math.max(a.x - (c.x + c.w), c.x - (a.x + a.w), 0), dy = Math.max(a.y - (c.y + c.h), c.y - (a.y + a.h), 0);
  const right = c.x >= a.x, below = c.y >= a.y;
  const side = dx && dy ? (right ? 20 : 90) + (below ? 20 : 90) : dx ? (right ? 0 : 80) : dy ? (below ? 40 : 140) : 100;
  const askew = dx && !dy ? Math.abs(c.y - a.y) : dy && !dx ? Math.abs(c.x - a.x) : 0;
  return Math.hypot(dx, dy) + askew * 0.35 + side;
}

/** grid lines from `a` to `b` (none between them: `a` itself) */
function lines(a: number, b: number): number[] {
  const out: number[] = [];
  for (let v = Math.ceil(a / GRID) * GRID; v <= b; v += GRID) out.push(v);
  return out.length || b < a ? out : [a];
}

function best(w: number, h: number, xs: number[], ys: number[], taken: Box[], score: (c: Box) => number): { at: Box; score: number } | undefined {
  let out: { at: Box; score: number } | undefined;
  for (const x of xs) {
    for (const y of ys) {
      const c = { x, y, w, h };
      const s = score(c);
      if ((out && s >= out.score) || taken.some((q) => hits(c, q))) continue;
      out = { at: c, score: s };
    }
  }
  return out;
}

/** inside what the frame shows, without scrolling */
function inside(w: number, h: number, room: Room, taken: Box[], a: Box | undefined) {
  const v = room.frame!.shows;
  const off = (c: Box) => (room.view && !within(c, room.view) ? OFF : 0);
  return best(w, h, lines(v.x + PAD, v.x + v.w - PAD - w), lines(v.y + PAD, v.y + v.h - PAD - h), taken,
    (c) => (a ? from(c, a) : c.y - v.y + (c.x - v.x) * 0.35) + off(c));
}

/** past the frame's bounds: further along the way it scrolls (both ways or neither: its longer side), staying within
 *  what it shows the other way */
function beyond(w: number, h: number, room: Room, taken: Box[], a: Box | undefined): Box {
  const f = room.frame!, v = f.shows;
  const sx = taken.some((q) => q.x < f.x - 0.5 || q.x + q.w > f.x + f.w + 0.5);
  const sy = taken.some((q) => q.y < f.y - 0.5 || q.y + q.h > f.y + f.h + 0.5);
  const across = sx !== sy ? sx : f.w >= f.h;
  const along = (lo: number, size: number, ends: number[]) => lines(lo + PAD, Math.max(v.x + v.w, v.y + v.h, ...ends) + size + GRID * 2);
  const crossways = (lo: number, len: number, size: number) => lines(lo + PAD, Math.max(lo + PAD, lo + len - PAD - size));
  const xs = across ? along(f.x, w, taken.map((q) => q.x + q.w)) : crossways(v.x, v.w, w);
  const ys = across ? crossways(v.y, v.h, h) : along(f.y, h, taken.map((q) => q.y + q.h));
  // the least scrolling from what shows now, then the nearest
  const out = (c: Box) => (across ? Math.max(0, c.x + c.w - v.x - v.w, v.x - c.x) : Math.max(0, c.y + c.h - v.y - v.h, v.y - c.y));
  const got = best(w, h, xs, ys, taken, (c) => out(c) + (a ? from(c, a) * 0.5 : (across ? c.y - v.y : c.x - v.x) * 0.1));
  return got?.at ?? { x: xs[xs.length - 1], y: ys[ys.length - 1], w, h }; // (the far end is always free)
}

/** anywhere on the open board, near the cards it is made from; without any, mid-view at the top */
function open(w: number, h: number, room: Room, taken: Box[]): Box {
  const v = room.view, a = room.from;
  const mid = v ? { x: v.x + v.w / 2, y: v.y } : { x: w / 2, y: 0 };
  const score = (c: Box) => (a ? from(c, a) : Math.hypot(c.x + w / 2 - mid.x, c.y - mid.y) + (c.y < mid.y ? 200 : 0)) + (v && !within(c, v) ? OFF : 0);
  const c = a ?? { x: mid.x - w / 2, y: mid.y, w, h: 0 };
  for (const r of [1200, 4000]) {
    const got = best(w, h, lines(c.x - w - r, c.x + c.w + r), lines(c.y - h - r, c.y + c.h + r), taken, score);
    if (got) return got.at;
  }
  return { x: Math.round(c.x / GRID) * GRID, y: Math.ceil((Math.max(...taken.map((q) => q.y + q.h)) + CLEAR) / GRID) * GRID, w, h };
}

/** a spot for each of the new cards */
export function placeCards(room: Room): Pt[] {
  const { n, size: { w, h } } = room;
  const px = Math.ceil((w + CLEAR) / GRID) * GRID, py = Math.ceil((h + CLEAR) / GRID) * GRID;
  const most = Math.min(n, COLS);
  const spread = (b: Box, cols: number) => Array.from({ length: n }, (_, i) => ({ x: b.x + (i % cols) * px, y: b.y + Math.floor(i / cols) * py }));
  const block = (cols: number) => ({ w: (cols - 1) * px + w, h: (Math.ceil(n / cols) - 1) * py + h });
  /** the shape of block that finds the best spot; wider ones are liked better */
  const shaped = (find: (bw: number, bh: number) => { at: Box; score: number } | undefined) => {
    let out: { at: Box; score: number; cols: number } | undefined;
    for (let cols = most; cols > 0; cols--) {
      const b = block(cols), got = find(b.w, b.h);
      const score = got ? got.score + (most - cols) * 60 : 0;
      if (got && (!out || score < out.score)) out = { at: got.at, score, cols };
    }
    return out;
  };

  if (!room.frame) {
    const got = shaped((bw, bh) => {
      const at = open(bw, bh, room, room.taken);
      return { at, score: (room.from ? from(at, room.from) : 0) + (room.view && !within(at, room.view) ? OFF : 0) };
    })!;
    return spread(got.at, got.cols);
  }
  const whole = shaped((bw, bh) => inside(bw, bh, room, room.taken, room.from));
  if (whole) return spread(whole.at, whole.cols);
  // not all together: one by one, each beside the one before, inside while there is room
  const taken = [...room.taken];
  let a = room.from;
  return Array.from({ length: n }, () => {
    const at = inside(w, h, room, taken, a)?.at ?? beyond(w, h, room, taken, a);
    taken.push(at);
    a = at;
    return { x: at.x, y: at.y };
  });
}
