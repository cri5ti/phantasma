// Which frames, piles of earlier takes and long texts are folded on each board (what that hides: core/boardFold.ts). It is how the person
// looks at a board, not the board: nothing of it is in the project or its history. What they folded by hand stays folded in this browser;
// what they opened stays open until the page is loaded again. Finished shots fold when their board opens, and not while it is being looked at.
import { useSyncExternalStore } from 'react';
import { finishedOn } from '../../core/boardFold';
import type { BoardItem } from '../../core/types';

interface Folds {
  /** folded by hand */
  shut: ReadonlySet<string>;
  /** opened by hand: frames, piles (`pile:<container>`), long texts */
  open: ReadonlySet<string>;
  /** what was finished when the board was opened */
  auto: ReadonlySet<string>;
  /** the whole board is kept open */
  all: boolean;
}
const NONE: ReadonlySet<string> = new Set();
const boards = new Map<string, Folds>();
const subs = new Set<() => void>();
const key = (board: string) => `mv.plan.folds.${board}`;
const of = (board: string): Folds => {
  const had = boards.get(board);
  if (had) return had;
  let kept: { shut?: unknown; all?: unknown } = {};
  try { kept = JSON.parse(localStorage.getItem(key(board)) ?? '{}') ?? {}; } catch { /* as new */ }
  const f: Folds = { shut: new Set(Array.isArray(kept.shut) ? kept.shut.filter((x) => typeof x === 'string') : []), open: NONE, auto: NONE, all: kept.all === true };
  boards.set(board, f);
  return f;
};
const put = (board: string, p: Partial<Folds>, quiet = false) => {
  const f = { ...of(board), ...p };
  boards.set(board, f);
  if (p.shut || p.all !== undefined) try { if (f.shut.size || f.all) localStorage.setItem(key(board), JSON.stringify({ shut: [...f.shut], all: f.all })); else localStorage.removeItem(key(board)); } catch { /* this session only */ }
  if (!quiet) subs.forEach((s) => s());
};
const less = (s: ReadonlySet<string>, ids: string[]) => new Set([...s].filter((x) => !ids.includes(x)));
const more = (s: ReadonlySet<string>, ids: string[]) => new Set([...s, ...ids]);

export const folds = {
  of,
  /** the board is opened: its finished shots fold (`on`: the setting) */
  enter(board: string, cards: BoardItem[], media: { id: string }[], on: boolean) {
    const ids = new Set(cards.map((c) => c.id)), f = of(board);
    put(board, { auto: on ? finishedOn(cards, media) : NONE, ...([...f.shut].some((x) => !ids.has(x)) && ids.size ? { shut: new Set([...f.shut].filter((x) => ids.has(x))) } : {}) }, true);
  },
  fold: (board: string, ids: string[]) => put(board, { shut: more(of(board).shut, ids), open: less(of(board).open, ids), all: false }),
  open: (board: string, ids: string[]) => { const f = of(board); if (ids.some((x) => !f.open.has(x) || f.shut.has(x))) put(board, { shut: less(f.shut, ids), open: more(f.open, ids) }); },
  /** closed again: as it would be by itself (a pile, a long text) */
  close: (board: string, ids: string[]) => put(board, { open: less(of(board).open, ids) }),
  foldFinished: (board: string, cards: BoardItem[], media: { id: string }[]) => put(board, { all: false, open: NONE, auto: finishedOn(cards, media) }),
  openAll: (board: string) => put(board, { all: true }),
  /** the frames that are folded now: by hand, or finished when the board was opened and still so */
  shutNow(f: Folds, cards: BoardItem[], media: { id: string }[]): Set<string> {
    if (f.all) return new Set();
    const auto = [...f.auto].some((x) => !f.open.has(x)) ? finishedOn(cards, media) : NONE;
    return new Set(cards.filter((c) => c.kind === 'frame' && !f.open.has(c.id) && (f.shut.has(c.id) || (f.auto.has(c.id) && auto.has(c.id)))).map((c) => c.id));
  },
};
export const useFolds = (board: string): Folds => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => of(board));
