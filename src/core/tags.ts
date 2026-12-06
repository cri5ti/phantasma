// Clip tags: numbered colour labels (keys 1…9). A tag goes on one timeline clip (`layer.tag`), which then shows in the
// tag's colour. `project.tags` unset = the default list. Pure.
import type { Draft } from 'immer';
import type { Layer, Project, Tag } from './types';

export const TAG_MAX = 9;
/** default colour of tag 1…9: dark enough for the white clip labels */
export const TAG_PALETTE = ['#d9534f', '#d9822b', '#3f9e5a', '#3d7fd6', '#8d5bd1', '#b09512', '#cc5393', '#1f958d', '#7b8391'];
const DEFAULT_COUNT = 5;

const newTag = (n: number): Tag => ({ n, color: TAG_PALETTE[n - 1], label: '' });
const DEFAULTS: Tag[] = Array.from({ length: DEFAULT_COUNT }, (_, i) => newTag(i + 1));
const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= TAG_MAX;

const cache = new WeakMap<object, Tag[]>();
/** the project's tags by number; whatever the file holds, every entry returned is usable */
export function tagsOf(p: Project): Tag[] {
  const raw: unknown = p.tags;
  if (!Array.isArray(raw)) return DEFAULTS;
  let out = cache.get(raw);
  if (!out) {
    const by = new Map<number, Tag>();
    for (const t of raw) {
      if (!t || !isNumber(t.n) || by.has(t.n)) continue;
      by.set(t.n, { n: t.n, color: typeof t.color === 'string' && t.color ? t.color : TAG_PALETTE[t.n - 1], label: typeof t.label === 'string' ? t.label : '' });
    }
    out = [...by.values()].sort((a, b) => a.n - b.n);
    cache.set(raw, out);
  }
  return out;
}

export const tagOf = (p: Project, l: Layer): Tag | undefined => (l.tag === undefined ? undefined : tagsOf(p).find((t) => t.n === l.tag));

/** the clips of every composition, the main one included */
export const taggable = (p: Project): Layer[] => [...p.layers, ...(p.comps ?? []).flatMap((c) => c.layers)];

/** the list as stored in the project, made editable (the defaults get written out on the first change) */
function ownTags(d: Draft<Project>): Draft<Tag>[] {
  d.tags = tagsOf(d as Project).map((t) => ({ ...t }));
  return d.tags;
}

export function setTag(d: Draft<Project>, n: number, patch: Partial<Omit<Tag, 'n'>>) {
  const t = ownTags(d).find((x) => x.n === n);
  if (t) Object.assign(t, patch);
}

/** add tag `n` (default: the lowest free number) with its palette colour; nothing if it exists or all nine are there */
export function addTag(d: Draft<Project>, n?: number) {
  const have = new Set(tagsOf(d as Project).map((t) => t.n));
  n ??= TAG_PALETTE.map((_, i) => i + 1).find((i) => !have.has(i));
  if (!isNumber(n) || have.has(n)) return;
  const list = ownTags(d);
  list.push(newTag(n));
  list.sort((a, b) => a.n - b.n);
}

/** drop a tag, and take it off every clip that wore it */
export function removeTag(d: Draft<Project>, n: number) {
  d.tags = ownTags(d).filter((t) => t.n !== n);
  for (const l of taggable(d as Project) as Draft<Layer>[]) if (l.tag === n) delete l.tag;
}

/** put tag `n` on these clips (of any composition); `null` takes any tag off. A number the list doesn't have yet is added. */
export function assignTag(d: Draft<Project>, ids: string[], n: number | null) {
  if (n !== null) addTag(d, n);
  const set = new Set(ids);
  for (const l of taggable(d as Project) as Draft<Layer>[]) {
    if (!set.has(l.id)) continue;
    if (n === null) delete l.tag;
    else l.tag = n;
  }
}
