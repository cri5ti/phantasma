// What an `@name` stands for. A card titled `@something` is named; several cards may carry the same name, and the one
// meant is the nearest in the hierarchy from where the words are: the frame the card is in, then the frames around it,
// then the rest of its page; then the same on the page above (from the card that owns this page), and so on up; last,
// the boards and pages elsewhere that are marked global. Names anywhere else are not seen; those of a board marked local are
// seen on that board only, not from its pages, nor through a reference card put on another board. Two cards of a name at the
// same step are ambiguous: neither is picked. A reference card stands for its card where the reference is: the name is
// seen from there as if the card were put there.
// Pure (no React / DOM). Spec: design/plan.md
import { boardCards, boardsOf, frameName, framesAround, handleOf, holderMap, isBox, pageOwners, refTarget } from './plan';
import type { BoardItem, Project } from './types';

export interface Handle {
  name: string;
  board: string;
  card: BoardItem;
  /** the frames around it, innermost first */
  frames: string[];
  /** a reference to the card: where that sits, which is where the name is seen (`board`, `card` are still the card's) */
  via?: { board: string; frames: string[] };
}

/** where a handle counts as being */
const sits = (h: Handle) => h.via ?? h;

/** where words are read from: a board and, on it, the card they are on (or a frame, for words that are on no card) */
export interface Place { board: string; card?: string; frame?: string }

export interface Found {
  name: string;
  /** the card the name stands for there (none: ambiguous) */
  hit?: Handle;
  /** ambiguous: the cards that share the name at the nearest step that has it */
  clash?: Handle[];
  /** how far up the search went (0 = nearest) */
  level: number;
  /** found on the page the words are on */
  here: boolean;
}

export interface Names {
  /** every named card of the project, duplicates and all, boards in order */
  all: Handle[];
  /** each name once, as the first card of it writes it, whether or not it can be seen from a given place */
  names: string[];
  find: (name: string, at: Place) => Found | undefined;
  /** every name that can be seen from `at`, as it reads there: those of the current page first, nearest first */
  from: (at: Place) => Found[];
  /** the names of `from`: what an `@` in words written at `at` can be taken for */
  visible: (at: Place) => string[];
  /** where a card's words are read when pulled into a request from another scope */
  context: (at: Place, caller?: Place) => Place;
  /** why `@name` stands for nothing where it was looked for */
  missing: (name: string) => string;
  pageName: (board: string) => string;
  /** why an ambiguous name could not be picked */
  why: (f: Found) => string;
}

type P = Pick<Project, 'plan'>;

export function namesOf(p: P): Names {
  const boards = boardsOf(p);
  const owners = pageOwners(p);
  const all: Handle[] = [];
  for (const b of boards) {
    const holders = holderMap(b.board);
    for (const card of b.board) {
      if (isBox(card)) continue;
      const t = card.kind === 'ref' ? refTarget(p, card.ref) : undefined;
      if (card.kind === 'ref' && !t) continue;
      const real = t?.card ?? card;
      const name = isBox(real) ? undefined : handleOf(real.title);
      if (!name) continue;
      const frames = framesAround(card.id, b.board, holders);
      all.push(t
        ? { name, board: t.board, card: real, frames: framesAround(real.id, boardCards(p, t.board)), via: { board: b.id, frames } }
        : { name, board: b.id, card, frames });
    }
  }
  const byName = new Map<string, Handle[]>();
  for (const h of all) { const k = h.name.toLowerCase(); byName.set(k, [...(byName.get(k) ?? []), h]); }
  const pageName = (id: string) => boards.find((b) => b.id === id)?.name ?? id;
  const global = new Set(boards.filter((b) => b.global).map((b) => b.id));
  const local = new Set(boards.filter((b) => b.local).map((b) => b.id));
  /** a name of a local board is used on that board only: the one its card is on, and the one a reference to it is on */
  const allowed = (h: Handle, at: Place) => [h.board, sits(h).board].every((b) => b === at.board || !local.has(b));

  const keyOf = (at: Place) => `${at.board}\n${at.card ?? ''}\n${at.frame ?? ''}`;
  const scopesCache = new Map<string, Place[]>();
  const scopes = (at: Place): Place[] => {
    const key = keyOf(at);
    const cached = scopesCache.get(key);
    if (cached) return cached;
    const out: Place[] = [];
    let board = at.board;
    const cards = boardCards(p, board);
    let frames = at.card ? framesAround(at.card, cards) : at.frame ? [at.frame, ...framesAround(at.frame, cards)] : [];
    const seen = new Set<string>();
    while (!seen.has(board)) {
      seen.add(board);
      for (const frame of frames) out.push({ board, frame });
      out.push({ board });
      const o = owners.get(board);
      if (!o) break;
      frames = framesAround(o.card.id, boardCards(p, o.board));
      board = o.board;
    }
    scopesCache.set(key, out);
    return out;
  };

  const context = (at: Place, caller?: Place): Place => {
    const own = scopes(at)[0];
    if (!caller) return own;
    const around = scopes(caller);
    // Shared instructions in a surrounding frame or page use the more specific scope that brought them in.
    return around.some((s) => s.board === own.board && s.frame === own.frame) ? around[0] : own;
  };

  /** each scope tries its direct cards first, then the cards in its nested frames */
  const cache = new Map<string, ((h: Handle) => boolean)[]>();
  const steps = (at: Place) => {
    const key = keyOf(at);
    let out = cache.get(key);
    if (out) return out;
    out = [];
    for (const { board, frame } of scopes(at)) {
      out.push((h) => sits(h).board === board && sits(h).frames[0] === frame,
        (h) => sits(h).board === board && (!frame || sits(h).frames.includes(frame)));
    }
    out.push((h) => global.has(sits(h).board));
    cache.set(key, out);
    return out;
  };

  const find = (name: string, at: Place): Found | undefined => {
    const list = byName.get(name.toLowerCase())?.filter((h) => allowed(h, at));
    if (!list?.length) return undefined;
    const tests = steps(at);
    for (let level = 0; level < tests.length; level++) {
      // a card and references to it are one card, not two of a name
      const one = new Map<string, Handle>();
      for (const h of list.filter(tests[level])) {
        const k = `${h.board}/${h.card.id}`;
        const had = one.get(k);
        if (!had || (had.via && !h.via)) one.set(k, h);
      }
      const m = [...one.values()];
      if (!m.length) continue;
      return { name: m[0].name, level, here: sits(m[0]).board === at.board, ...(m.length === 1 ? { hit: m[0] } : { clash: m }) };
    }
    return undefined;
  };

  const seenFrom = new Map<string, Found[]>();
  const from = (at: Place) => {
    const key = keyOf(at);
    let out = seenFrom.get(key);
    if (!out) seenFrom.set(key, (out = [...byName.keys()].flatMap((k) => find(k, at) ?? []).sort((a, b) => Number(b.here) - Number(a.here) || a.level - b.level || a.name.localeCompare(b.name))));
    return out;
  };

  return {
    all,
    names: [...byName.values()].map((l) => l[0].name),
    find,
    from,
    visible: (at) => from(at).map((f) => f.name),
    context,
    missing: (name) => {
      const list = byName.get(name.toLowerCase());
      if (!list) return `no card is named @${name}`;
      const on = (ids: string[]) => [...new Set(ids)].map((b) => `“${pageName(b)}”`).join(', ');
      const kept = list.flatMap((h) => [h.board, sits(h).board].find((b) => local.has(b)) ?? []);
      const rest = list.filter((h) => !local.has(h.board) && !local.has(sits(h).board)).map((h) => sits(h).board);
      return `@${name} is not seen from here: it is ${[rest.length ? `on ${on(rest)}, where “Global references” is off` : '', kept.length ? `on ${on(kept)}, which is “Local only”` : ''].filter(Boolean).join('; and ')}`;
    },
    pageName,
    why: (f) => {
      const list = f.clash ?? [];
      const pages = [...new Set(list.map((h) => sits(h).board))];
      const frame = list[0] && sits(list[0]).frames[0];
      const where = pages.length > 1 ? `on ${pages.map((b) => `“${pageName(b)}”`).join(', ')}`
        : frame && list.every((h) => sits(h).frames[0] === frame) ? `in “${frameName(boardCards(p, pages[0]).find((c) => c.id === frame) ?? {})}”` : `on “${pageName(pages[0])}”`;
      return `@${f.name} is ambiguous: ${list.length} cards ${where} have that name`;
    },
  };
}
