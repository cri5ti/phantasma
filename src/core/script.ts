// The script document, pure (no React, DOM or CodeMirror): nodes (chapters and scenes) and the text they make, the
// index that gives them and everything the text names a stable id (registry of characters and places, links from words
// to Plan cards), renames, and the pieces the files on disk need. Spec: design/script.md
import { classify, detect, hueOf, NOTE_RE, parseHeading, startsNode } from './fountain';

export interface ScriptNode { id: string; text: string }

/** a short random id, prefixed by what it names: `sc_k3f9a2x1` */
export const nodeId = (prefix = 'sc') => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

/** the text cut into nodes: a new one at every chapter or scene heading (the first starts at 0, heading or not). Every
 *  node keeps its own line break, so `assemble(splitNodes(t)) === t` */
export function splitNodes(text: string): string[] {
  const lines = classify(text);
  const out: string[] = [];
  let cur: string[] = [];
  const raw = text.split('\n');
  for (let i = 0; i < raw.length; i++) {
    if (i > 0 && startsNode(lines[i])) { out.push(cur.join('\n') + '\n'); cur = []; }
    cur.push(raw[i]);
  }
  out.push(cur.join('\n'));
  return out;
}

/** nodes as one text, and where each starts */
export function assemble(nodes: ScriptNode[]): { text: string; starts: { id: string; from: number }[] } {
  let at = 0;
  const starts = nodes.map((n) => { const s = { id: n.id, from: at }; at += n.text.length; return s; });
  return { text: nodes.map((n) => n.text).join(''), starts };
}

// ---- renaming what the text names --------------------------------------------------------------------------------
// A character or a place is named by its words in the text; the registry (phase 1) will give it an id, and a rename will
// change the registry and call this to rewrite the words. Until then the name is the identity.

export interface TextEdit { from: number; to: number; insert: string }
export type EntityKind = 'character' | 'place';

const LETTER = '\\p{L}\\p{N}_';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
/** `to` written the way `like` is: ALL CAPS, Title Case or lower case */
function caseLike(like: string, to: string) {
  if (like === like.toUpperCase()) return to.toUpperCase();
  if (like === like.toLowerCase()) return to.toLowerCase();
  return titleCase(to);
}

/** the edits that rename a character (its cues, and its name in action, speech, lyrics and synopses) or a place (its
 *  scene headings) in `text`. A new name that is already used merges the two. Ranges are in the text as it is now. */
export function renameEdits(text: string, kind: EntityKind, from: string, to: string): TextEdit[] {
  const OLD = from.trim().toUpperCase(), NEW = to.trim();
  if (!OLD || !NEW || OLD === NEW.toUpperCase()) return [];
  const lines = classify(text);
  const out: TextEdit[] = [];
  const re = new RegExp(`(?<![${LETTER}])${esc(OLD)}(?![${LETTER}])`, 'giu');
  let off = 0;
  for (const l of lines) {
    if (kind === 'character') {
      if (l.kind === 'character' && l.speaker === OLD && l.nameAt) out.push({ from: off + l.nameAt[0], to: off + l.nameAt[1], insert: NEW.toUpperCase() });
      else if (l.kind === 'action' || l.kind === 'dialogue' || l.kind === 'lyric' || l.kind === 'synopsis') {
        const notes = [...l.text.matchAll(NOTE_RE)].map((m) => [m.index!, m.index! + m[0].length]);
        for (const m of l.text.matchAll(re)) {
          const a = m.index!, z = a + m[0].length;
          if (notes.some(([x, y]) => a >= x && z <= y)) continue;
          out.push({ from: off + a, to: off + z, insert: caseLike(m[0], NEW) });
        }
      }
    } else if (l.kind === 'heading') for (const p of l.places ?? []) if (p.name.toUpperCase() === OLD) out.push({ from: off + p.at[0], to: off + p.at[1], insert: NEW.toUpperCase() });
    off += l.text.length + 1;
  }
  return out;
}

/** the character or place a position in the text is on: a cue's name, a heading's location, or the name of a character in
 *  the middle of action or speech */
export function entityAt(text: string, pos: number): { kind: EntityKind; name: string } | null {
  const lines = classify(text);
  let off = 0;
  for (const l of lines) {
    const end = off + l.text.length;
    if (pos >= off && pos <= end) {
      const col = pos - off;
      if (l.kind === 'character' && l.speaker && l.nameAt && col >= l.nameAt[0] && col <= l.nameAt[1]) return { kind: 'character', name: l.speaker };
      if (l.kind === 'heading') { const p = l.places?.find((x) => col >= x.at[0] && col <= x.at[1]); if (p) return { kind: 'place', name: p.name.toUpperCase() }; }
      if (l.kind === 'action' || l.kind === 'dialogue' || l.kind === 'lyric' || l.kind === 'synopsis') {
        for (const c of detect(text).characters) {
          for (const m of l.text.matchAll(new RegExp(`(?<![${LETTER}])${esc(c.name)}(?![${LETTER}])`, 'giu'))) if (col >= m.index! && col <= m.index! + m[0].length) return { kind: 'character', name: c.name };
        }
      }
      return null;
    }
    off = end + 1;
  }
  return null;
}

// ---- the index: order, registry, links ---------------------------------------------------------------------------
// script/script.json. Only identity and structure are stored; titles, cast per scene, word counts… are parsed from the
// nodes' text (core/fountain.ts), so an edited or merged file can never leave the index stale.

export interface Entity {
  /** chr_… / loc_…: what links, cards and colours refer to, whatever the name becomes */
  id: string;
  kind: EntityKind;
  /** as it is written in cues and headings (upper case) */
  name: string;
  /** other names that are the same entity (a merged one, YOUNG MARA…) */
  aliases: string[];
  /** unset: a colour derived from the id */
  color?: string;
  /** the Plan card that describes it (phase 3) */
  card?: { board: string; id: string };
  /** its page (the outline opens it): a label to show beside the name, its markdown (a file of its own, see `file`), and a Plan board of its own */
  label?: string;
  /** the file stem of its page: script/characters/<file>.md or script/locations/<file>/<file>.md (set when it is saved: `assignFiles`) */
  file?: string;
  /** only what an older script.json held: the page's text now lives in its file, this is moved there when it is loaded (`matchFiles`) */
  md?: string;
  board?: string;
}

/** a free page of the script's "Notes" (same shape of content as a character's or a place's page, without a name in the text) */
export interface Page {
  /** pg_… */
  id: string;
  title: string;
  /** the file stem of its text: script/other/<file>.md */
  file?: string;
  /** only what an older script.json held (moved to its file when loaded) */
  md?: string;
  /** the Plan board of this page, made the first time it is wanted */
  board?: string;
}

export type LinkTarget = { t: 'card'; board: string; id: string };

/** words of one node tied to something else. `from` / `to` are offsets in the node's own text */
export interface ScriptLink {
  id: string;
  node: string;
  from: number;
  to: number;
  /** the words, and 24 characters either side: how a link finds its words again when the text was changed from outside */
  exact: string;
  prefix: string;
  suffix: string;
  target: LinkTarget;
  /** the words are gone: the link is kept (nothing the person tied is thrown away), shown dashed */
  orphan?: boolean;
}

export interface ScriptIndex {
  v: 1;
  /** the nodes' ids in order (one file each: fountain/<stem>.fountain, the stem is in `files`) */
  order: string[];
  /** node id → the stem of its file: its place in the order and its title (`03-int-system-boot`; `assignNodeFiles`). A node file
   *  the index does not list is a node whose id is its stem (a file added by hand, or written before files were named) */
  files?: Record<string, string>;
  /** ids that were absorbed by another node → the one that holds their text now */
  merged: Record<string, string>;
  registry: Entity[];
  links: ScriptLink[];
  /** the Plan board of notes (cards tied to words) */
  notes?: string;
  /** the Notes of the outline: free pages in markdown */
  pages?: Page[];
  /** the version the working copy was loaded from / last saved as (hash: of its text then, to tell if it changed since) */
  version?: { id: string; name: string; hash: string };
}

/** what a script is on disk, and what a version holds. `docs`: the markdown of the pages, by entity / page id */
export interface ScriptData { index: ScriptIndex; nodes: ScriptNode[]; docs?: Record<string, string> }

export const STARTER = `# CHAPTER ONE
= What happens here, in a line

INT. LOCATION - DAY

Describe what we see.

`;

export const blankIndex = (order: string[] = []): ScriptIndex => ({ v: 1, order, merged: {}, registry: [], links: [] });

/** a script from a text: cut into nodes with new ids */
export function dataFromText(text: string): ScriptData {
  const nodes = splitNodes(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')).map((t) => ({ id: nodeId(), text: t }));
  return { index: assignNodeFiles(blankIndex(nodes.map((n) => n.id)), nodes), nodes };
}

// ---- the node files' names ---------------------------------------------------------------------------------------

/** the words a node is called: its chapter title or scene heading (else its first line) */
export function titleOfNode(text: string): string {
  const first = text.split('\n').find((l) => l.trim());
  if (!first) return '';
  const ch = /^#{1,6}\s*(.*)$/.exec(first);
  if (ch) return ch[1].trim();
  return parseHeading(first)?.title ?? first.trim();
}
/** a title as a file name: `INT. Thabo's Home office - AM` → `int-thabos-home-office-am` */
const fileSlug = (s: string) => slugOf(s.replace(/['’`]/g, '')).slice(0, 40).replace(/-+$/, '');

/** how deep a chapter heading is (`#` is 1), 0 for a node that is not one */
const chapterLevel = (text: string) => { const first = text.split('\n').find((l) => l.trim()); return first ? /^(#{1,6})(?:\s|$)/.exec(first)?.[1].length ?? 0 : 0; };

/** every node's file stem. A chapter (`# …`) is a folder, numbered by its place among the script's top-level parts, holding its own
 *  text as `00-<title>` and its scenes as `01-…`, `02-…` (numbered again from 1 inside it); what comes before the first chapter, and
 *  anything under a deeper chapter heading, is a file in the folder it belongs to. The number has two digits (three from 100 files in
 *  one folder), then the slug of the title. A move or a new title is a new stem, the file is renamed to it. Returns the same index
 *  when nothing changed. */
export function assignNodeFiles(index: ScriptIndex, nodes: ScriptNode[]): ScriptIndex {
  type Part = { head?: ScriptNode; nodes: ScriptNode[] }; // head: the chapter node (a folder); else one loose node
  const parts: Part[] = [];
  for (const n of nodes) {
    if (chapterLevel(n.text) === 1) parts.push({ head: n, nodes: [] });
    else if (parts.length && parts[parts.length - 1].head) parts[parts.length - 1].nodes.push(n);
    else parts.push({ nodes: [n] });
  }
  const slug = (n: ScriptNode) => fileSlug(titleOfNode(n.text)) || 'untitled';
  const num = (i: number, count: number) => String(i).padStart(Math.max(2, String(count).length), '0');
  const files: Record<string, string> = {};
  parts.forEach((p, i) => {
    const at = num(i + 1, parts.length);
    if (!p.head) { files[p.nodes[0].id] = `${at}-${slug(p.nodes[0])}`; return; }
    const dir = `${at}-${slug(p.head)}`;
    files[p.head.id] = `${dir}/00-${slug(p.head)}`;
    p.nodes.forEach((n, k) => { files[n.id] = `${dir}/${num(k + 1, p.nodes.length)}-${slug(n)}`; });
  });
  const old = index.files ?? {};
  const k = Object.keys(files);
  return k.length === Object.keys(old).length && k.every((id) => old[id] === files[id]) ? index : { ...index, files };
}

/** a small stable hash of a text (version "has it changed" checks, not security) */
export function hashText(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** a node file's stem, `03-int-system-boot` or `01-chapter-1/02-int-system-boot` (the server checks the same) */
export const NODE_STEM = /^[\p{L}\p{N}_-]{1,80}(\/[\p{L}\p{N}_-]{1,80})?$/u;
const okStem = (x: unknown) => (typeof x === 'string' && STEM.test(x) ? x : undefined);

/** what a value read from a file may be: anything wrong is dropped, never thrown on */
export function cleanIndex(raw: unknown, ids: string[]): ScriptIndex {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ScriptIndex>;
  const have = new Set(ids);
  const order = Array.isArray(r.order) ? r.order.filter((x): x is string => typeof x === 'string' && have.has(x)) : [];
  for (const id of ids) if (!order.includes(id)) order.push(id); // a node file the index does not know: kept, at the end
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  const registry: Entity[] = (Array.isArray(r.registry) ? r.registry : []).flatMap((e: any) =>
    e && typeof e.id === 'string' && (e.kind === 'character' || e.kind === 'place') && typeof e.name === 'string'
      ? [{ id: e.id, kind: e.kind, name: e.name.toUpperCase(), aliases: Array.isArray(e.aliases) ? e.aliases.filter((a: unknown) => typeof a === 'string') : [], color: typeof e.color === 'string' ? e.color : undefined, card: e.card && typeof e.card.board === 'string' && typeof e.card.id === 'string' ? { board: e.card.board, id: e.card.id } : undefined, label: typeof e.label === 'string' && e.label ? e.label : undefined, file: okStem(e.file), md: typeof e.md === 'string' && e.md ? e.md : undefined, board: typeof e.board === 'string' && e.board ? e.board : undefined } as Entity]
      : []);
  const pages: Page[] = (Array.isArray(r.pages) ? r.pages : []).flatMap((p: any) =>
    p && typeof p.id === 'string' ? [{ id: p.id, title: str(p.title), file: okStem(p.file), md: str(p.md) || undefined, board: typeof p.board === 'string' && p.board ? p.board : undefined } as Page] : []);
  const links: ScriptLink[] = (Array.isArray(r.links) ? r.links : []).flatMap((l: any) =>
    l && typeof l.id === 'string' && typeof l.node === 'string' && l.target?.t === 'card' && typeof l.target.board === 'string' && typeof l.target.id === 'string'
      ? [{ id: l.id, node: l.node, from: +l.from || 0, to: +l.to || 0, exact: str(l.exact), prefix: str(l.prefix), suffix: str(l.suffix), target: { t: 'card', board: l.target.board, id: l.target.id }, orphan: l.orphan || undefined } as ScriptLink]
      : []);
  const files: Record<string, string> = {};
  if (r.files && typeof r.files === 'object') for (const [k, v] of Object.entries(r.files)) if (have.has(k) && typeof v === 'string' && NODE_STEM.test(v) && !Object.values(files).includes(v)) files[k] = v;
  const merged: Record<string, string> = {};
  if (r.merged && typeof r.merged === 'object') for (const [k, v] of Object.entries(r.merged)) if (typeof v === 'string') merged[k] = v;
  const v = r.version && typeof r.version.id === 'string' ? { id: r.version.id, name: str(r.version.name), hash: str(r.version.hash) } : undefined;
  return { v: 1, order, files: Object.keys(files).length ? files : undefined, merged, registry, links, notes: typeof r.notes === 'string' ? r.notes : undefined, pages: pages.length ? pages : undefined, version: v };
}

// ---- the registry ------------------------------------------------------------------------------------------------

const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
/** the entity a name stands for: by its name or one of its aliases */
export const entityNamed = (reg: Entity[], kind: EntityKind, name: string) => reg.find((e) => e.kind === kind && (same(e.name, name) || e.aliases.some((a) => same(a, name))));
export const entityColor = (e: Entity) => e.color ?? (e.kind === 'character' ? `hsl(${hueOf(e.id)} 62% 68%)` : `hsl(${hueOf(e.id)} 48% 56%)`);

/** the registry with every name found in the text that it does not have yet (new entities, new ids) */
export function register(reg: Entity[], found: { characters: { name: string }[]; locations: { name: string }[] }): { registry: Entity[]; added: Entity[] } {
  const added: Entity[] = [];
  for (const [kind, list] of [['character', found.characters], ['place', found.locations]] as const) {
    for (const f of list) {
      if (entityNamed([...reg, ...added], kind, f.name)) continue;
      added.push({ id: nodeId(kind === 'character' ? 'chr' : 'loc'), kind, name: f.name.toUpperCase(), aliases: [] });
    }
  }
  return { registry: added.length ? [...reg, ...added] : reg, added };
}

/** how much each entity is written in the text (lines of speech for a character, headings for a place); by id */
export function usage(reg: Entity[], text: string): Map<string, number> {
  const d = detect(text);
  const out = new Map<string, number>();
  for (const [kind, list] of [['character', d.characters], ['place', d.locations]] as const) {
    for (const f of list) { const e = entityNamed(reg, kind, f.name); if (e) out.set(e.id, (out.get(e.id) ?? 0) + f.lines); }
  }
  return out;
}

/** rename an entity: the registry changes, and so do the words in the text. A new name that another entity of the kind
 *  already has merges the two (this one's id goes to `merged`, its names become aliases of the other). The ranges are in `text`. */
export function renameEntity(reg: Entity[], text: string, id: string, to: string): { registry: Entity[]; edits: TextEdit[]; mergedInto?: Entity } | null {
  const e = reg.find((x) => x.id === id);
  const name = to.trim();
  if (!e || !name || same(e.name, name)) return null;
  const target = entityNamed(reg.filter((x) => x.id !== id), e.kind, name);
  const newName = (target?.name ?? name).toUpperCase();
  // the name and every alias are written as the new name; longer names first, and no two edits over the same words
  const edits: TextEdit[] = [];
  for (const old of [e.name, ...e.aliases].sort((a, b) => b.length - a.length)) {
    for (const ed of renameEdits(text, e.kind, old, newName)) if (!edits.some((x) => ed.from < x.to && ed.to > x.from)) edits.push(ed);
  }
  edits.sort((a, b) => a.from - b.from);
  if (target) {
    const aliases = [...new Set([...target.aliases, e.name, ...e.aliases].filter((a) => !same(a, target.name)))];
    return { registry: reg.filter((x) => x.id !== id).map((x) => (x.id === target.id ? { ...x, aliases } : x)), edits, mergedInto: target };
  }
  return { registry: reg.map((x) => (x.id === id ? { ...x, name: newName, aliases: [] } : x)), edits };
}

// ---- links: words ↔ offsets ----------------------------------------------------------------------------------------

const CONTEXT = 24;
/** the quote (and its context) that finds these words again */
export const quoteOf = (text: string, from: number, to: number) => ({ exact: text.slice(from, to), prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) });

/** where a link's words are in the text of its node now: where they were if they still are, else the best match for the quote
 *  (its context decides between several), else nowhere (the link is an orphan) */
export function findQuote(text: string, l: Pick<ScriptLink, 'from' | 'to' | 'exact' | 'prefix' | 'suffix'>): [number, number] | null {
  if (!l.exact) return null;
  if (text.slice(l.from, l.to) === l.exact) return [l.from, l.to];
  let best: [number, number] | null = null, bestScore = -1;
  for (let i = text.indexOf(l.exact); i >= 0; i = text.indexOf(l.exact, i + 1)) {
    let sc = 0;
    for (let k = 1; k <= l.prefix.length && text[i - k] === l.prefix[l.prefix.length - k]; k++) sc++;
    for (let k = 0; k < l.suffix.length && text[i + l.exact.length + k] === l.suffix[k]; k++) sc++;
    sc -= Math.min(5, Math.abs(i - l.from) / 500); // nearer to where it was wins a tie
    if (sc > bestScore) { bestScore = sc; best = [i, i + l.exact.length]; }
  }
  return best;
}

export interface Placed { id: string; from: number; to: number; orphan?: boolean }

/** every link placed in the whole text: its node's start + its offsets (a merged node's links follow the node that took its text) */
export function placeLinks(links: ScriptLink[], nodes: ScriptNode[], merged: Record<string, string>): Placed[] {
  const starts = new Map<string, { at: number; text: string }>();
  let at = 0;
  for (const n of nodes) { starts.set(n.id, { at, text: n.text }); at += n.text.length; }
  return links.map((l) => {
    let nid = l.node, hops = 0;
    while (!starts.has(nid) && merged[nid] && hops++ < 20) nid = merged[nid];
    const n = starts.get(nid);
    if (!n) return { id: l.id, from: 0, to: 0, orphan: true };
    const hit = l.orphan ? findQuote(n.text, { ...l, from: 0, to: 0 }) : findQuote(n.text, l);
    return hit ? { id: l.id, from: n.at + hit[0], to: n.at + hit[1] } : { id: l.id, from: n.at, to: n.at, orphan: true };
  });
}

/** links as stored: each tied to the node holding its words, with offsets in that node */
export function storeLinks(links: ScriptLink[], placed: Placed[], text: string, nodes: { id: string; from: number; to: number }[]): ScriptLink[] {
  const by = new Map(placed.map((p) => [p.id, p]));
  return links.map((l) => {
    const p = by.get(l.id);
    if (!p || p.orphan || p.to <= p.from) return { ...l, orphan: true }; // keep what it quoted
    const n = nodes.find((x, i) => p.from >= x.from && (p.from < x.to || i === nodes.length - 1));
    if (!n) return { ...l, orphan: true };
    const to = Math.min(p.to, n.to);
    return { ...l, node: n.id, from: p.from - n.from, to: to - n.from, ...quoteOf(text, p.from, to), orphan: undefined };
  });
}

// ---- the pages' files ------------------------------------------------------------------------------------------------
// A character's, a place's and a note's text is markdown in a file of its own, named after it:
//   script/characters/<name>.md   script/locations/<name>/<name>.md (a folder per place, for its assets)   script/other/<title>.md
// The index keeps which file is whose (`file`, a stem: no folder, no extension), so a rename moves the file and a file added
// by hand under other/ becomes a note.

export type DocDir = 'characters' | 'locations' | 'other';
export const DOC_DIRS: DocDir[] = ['characters', 'locations', 'other'];
/** what a file stem may be (the server checks the same) */
export const STEM = /^[\p{L}\p{N}][\p{L}\p{N} _.'()-]{0,79}$/u;
export interface DocFile { dir: DocDir; stem: string; text: string }

export const dirOf = (x: Entity | Page): DocDir => ('kind' in x ? (x.kind === 'place' ? 'locations' : 'characters') : 'other');
/** a name as a file stem: `Thabo's Home Office` → `thabo-s-home-office` */
export const slugOf = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const nameFor = (x: Entity | Page) => ('kind' in x ? x.name : x.title);

/** every entity and page with a file stem of its own (`written`: the ones with text): one that is still named after its name keeps its stem, the others get
 *  the slug of their name (`mara`, `mara-2` when taken). Returns the same index when nothing changed. */
export function assignFiles(index: ScriptIndex, written: (id: string) => boolean = () => true): ScriptIndex {
  // a character with nothing written gets no stem (and so no file) until it has; a place always has one: its folder (script/locations/<stem>/)
  const items: (Entity | Page)[] = [...index.registry.filter((e) => e.file || e.kind === 'place' || written(e.id)), ...(index.pages ?? [])];
  const used = new Map<DocDir, Set<string>>(DOC_DIRS.map((d) => [d, new Set<string>()]));
  const next = new Map<Entity | Page, string>();
  const base = (x: Entity | Page) => slugOf(nameFor(x)) || 'untitled';
  const stemOf = (f: string, b: string) => { const g = slugOf(f); return g === b || (g.startsWith(`${b}-`) && /^\d+$/.test(g.slice(b.length + 1))); }; // a stem typed by hand (`Mara Voss`) is kept while it names the same
  for (const x of items) { // the ones that keep their stem
    if (x.file && stemOf(x.file, base(x)) && !used.get(dirOf(x))!.has(x.file.toLowerCase())) { used.get(dirOf(x))!.add(x.file.toLowerCase()); next.set(x, x.file); }
  }
  for (const x of items) {
    if (next.has(x)) continue;
    const b = base(x), u = used.get(dirOf(x))!;
    let f = b;
    for (let n = 2; u.has(f.toLowerCase()); n++) f = `${b}-${n}`;
    u.add(f.toLowerCase());
    next.set(x, f);
  }
  if (items.every((x) => x.file === next.get(x))) return index;
  return {
    ...index,
    registry: index.registry.map((e) => (!next.has(e) || e.file === next.get(e) ? e : { ...e, file: next.get(e) })),
    pages: index.pages?.map((p) => (p.file === next.get(p) ? p : { ...p, file: next.get(p) })),
  };
}

/** put the files that were read in front of the index: every entity and page gets its text (by its `file`; an entity with none
 *  takes the file named after it), what an older index held as `md` is moved out of it, and a file under other/ that no page
 *  claims becomes a note. Returns the index without `md`, the texts by id, and whether the index or the files must be saved. */
export function matchFiles(index: ScriptIndex, files: DocFile[]): { index: ScriptIndex; texts: Record<string, string>; dirty: boolean } {
  const byKey = new Map(files.map((f) => [`${f.dir}/${f.stem}`, f]));
  const claimed = new Set<string>();
  const texts: Record<string, string> = {};
  let dirty = false;
  const take = (x: Entity | Page): { file?: string; text: string } => {
    const dir = dirOf(x);
    let f = x.file ? byKey.get(`${dir}/${x.file}`) : undefined;
    if (!f && !x.file && dir !== 'other') f = byKey.get(`${dir}/${slugOf(nameFor(x))}`);
    if (f && !claimed.has(`${dir}/${f.stem}`)) { claimed.add(`${dir}/${f.stem}`); return { file: f.stem, text: f.text }; }
    if (x.md) dirty = true; // an older script.json: its text goes to a file
    return { file: x.file, text: x.md ?? '' };
  };
  const registry = index.registry.map((e) => {
    const t = take(e);
    if (t.text) texts[e.id] = t.text;
    if (e.md || t.file !== e.file) dirty = true;
    const { md: _md, ...rest } = e;
    return { ...rest, file: t.file } as Entity;
  });
  const pages: Page[] = (index.pages ?? []).map((p) => {
    const t = take(p);
    texts[p.id] = t.text;
    if (p.md || t.file !== p.file) dirty = true;
    const { md: _md, ...rest } = p;
    return { ...rest, file: t.file } as Page;
  });
  for (const f of files) { // a file added by hand
    if (f.dir !== 'other' || claimed.has(`other/${f.stem}`)) continue;
    const id = nodeId('pg');
    pages.push({ id, title: f.stem.replace(/[-_]+/g, ' '), file: f.stem }); // named after its file, so the file keeps its name
    texts[id] = f.text;
    dirty = true;
  }
  return { index: { ...index, registry, pages: pages.length ? pages : undefined }, texts, dirty };
}

/** `id` moved before `before` (null: after the last one that `same` says belongs with it), the rest as it was */
export function moveBefore<T extends { id: string }>(list: T[], id: string, before: string | null, same: (x: T) => boolean = () => true): T[] {
  const x = list.find((y) => y.id === id);
  if (!x || id === before) return list;
  const rest = list.filter((y) => y.id !== id);
  let at = before === null ? -1 : rest.findIndex((y) => y.id === before);
  if (before !== null && at < 0) return list;
  if (before === null) { for (let i = rest.length - 1; i >= 0; i--) if (same(rest[i])) { at = i + 1; break; } if (at < 0) at = rest.length; }
  return [...rest.slice(0, at), x, ...rest.slice(at)];
}
