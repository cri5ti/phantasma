// The sections of the Script stage: the chapter shown in the text and the storyboard (one at a time), cut from the outline's rows.
// What is shown is a **unit**: the whole script (no section), a chapter, or a scene.
// A chapter section is a chapter with everything under it (its scenes and its sub-chapters), up to the next chapter of its level or above;
// what stands before the first chapter is one more section, "Opening". A script with no chapters has no sections (all of it shows).
// A scene belongs to the nearest chapter before it. Pure: Outline's rows in, rows out.
import type { EditorState } from '@codemirror/state';
import { spans } from './nodes';
import type { Row } from './Outline';

export type Unit = 'chapter' | 'scene';
/** what is shown: the whole script, the chapter in view, or the scene in view */
export type Scope = 'script' | Unit;

/** the outline's rows of the text in an editor state: one per chapter, scene and the text before the first heading */
export function rowsOfState(state: EditorState): Row[] {
  return spans(state).map((s) => {
    const l = s.line;
    const kind = l.kind === 'chapter' ? 'chapter' : l.kind === 'heading' ? 'scene' : 'preface';
    const first = state.sliceDoc(s.from, s.to).split('\n').find((x) => x.trim()) ?? '';
    return {
      id: s.id, kind, level: l.level ?? 0, len: s.to - s.from, heading: kind === 'preface' ? '' : l.title ?? '',
      title: kind === 'chapter' ? l.title || '(untitled chapter)' : kind === 'scene' ? l.title ?? '' : first.slice(0, 40) || '(start of the text)',
      place: kind === 'scene' ? l.places?.[0]?.name ?? l.place ?? '' : undefined,
    };
  });
}

export const SCOPES: { id: Scope; label: string; tip: string }[] = [
  { id: 'script', label: 'Full script', tip: 'the whole script on one page, and every scene in the storyboard' },
  { id: 'chapter', label: 'Current chapter', tip: 'only the chapter you are in, in the text and in the storyboard (bars at its edges go to the others)' },
  { id: 'scene', label: 'Current scene', tip: 'only the scene you are in, in the text and in the storyboard (bars at its edges go to the others)' },
];

export interface Section {
  unit: Unit;
  /** the id of its first row: the chapter's node (or the first node of the opening) — what is remembered */
  first: string;
  title: string;
  /** the rows of the section, in order */
  ids: string[];
  /** the first row after it (null: it runs to the end of the script) */
  until: string | null;
  /** index range in the rows: [a, b) */
  a: number;
  b: number;
  scenes: number;
}

export const hasChapters = (rows: Row[]) => rows.some((r) => r.kind === 'chapter');

const make = (rows: Row[], unit: Unit, a: number, b: number, title: string): Section => {
  const part = rows.slice(a, b);
  return { unit, first: rows[a].id, title, ids: part.map((r) => r.id), until: rows[b]?.id ?? null, a, b, scenes: part.filter((r) => r.kind === 'scene').length };
};

/** a scene on its own; the chapter headings right before it come with it (a chapter with no scene after it stands alone) */
function sceneSection(rows: Row[], i: number): Section {
  let s = i;
  if (rows[i].kind === 'chapter') {
    let j = i;
    while (j < rows.length && rows[j].kind === 'chapter') j++;
    if (j < rows.length && rows[j].kind === 'scene') s = j;
  }
  let a = s;
  while (a > 0 && rows[a - 1].kind === 'chapter' && rows[s].kind === 'scene') a--;
  return make(rows, 'scene', a, s + 1, rows[s].title || rows[s].heading || '(scene)');
}

/** the section holding a row (null: the row is not there, or — by chapter — the script has no chapters) */
export function sectionOf(rows: Row[], id: string, unit: Unit = 'chapter'): Section | null {
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) return null;
  if (unit === 'scene') return sceneSection(rows, i);
  if (!hasChapters(rows)) return null;
  let a = i;
  while (a >= 0 && rows[a].kind !== 'chapter') a--;
  let b: number;
  let title: string;
  if (a < 0) {
    a = 0;
    b = rows.findIndex((r) => r.kind === 'chapter');
    title = 'Opening';
  } else {
    const level = rows[a].level;
    b = a + 1;
    while (b < rows.length && !(rows[b].kind === 'chapter' && rows[b].level <= level)) b++;
    title = rows[a].title;
  }
  return make(rows, 'chapter', a, b, title);
}

/** the section before and the one after (null at the ends) */
export function around(rows: Row[], s: Section): { prev: Section | null; next: Section | null } {
  return { prev: s.a > 0 ? sectionOf(rows, rows[s.a - 1].id, s.unit) : null, next: s.until ? sectionOf(rows, s.until, s.unit) : null };
}
