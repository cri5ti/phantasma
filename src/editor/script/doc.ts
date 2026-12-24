// The script as the editor holds it: loaded from script/ (server/scriptApi.ts), kept while the stage is closed, saved a
// moment after every change — only the nodes that changed, and the index when its structure, registry or links did.
// The text itself is edited in CodeMirror (Editor state); the stage tells this module what it holds (`note`), and is told
// when the script was replaced from outside it (`replaced`: a version loaded, a file imported, the files changed on disk).
// Spec: design/script.md
import { useSyncExternalStore } from 'react';
import { assemble, assignFiles, blankIndex, cleanIndex, dataFromText, dirOf, matchFiles, placeLinks, STARTER, storeLinks, type DocFile, type Placed, type ScriptData, type ScriptIndex } from '../../core/script';
import type { NodeMark } from './nodes';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
export interface DocUI {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  save: SaveState;
  /** files on disk differ from what was loaded or last saved (an outside edit): the stage offers reload / keep mine */
  disk: boolean;
  /** counts up whenever the stage must rebuild its editor from `current()` */
  replaced: number;
  /** the index, for the lists and the notes board (the text is in the editor) */
  index: ScriptIndex;
}

/** what the editor shows */
export interface Current { text: string; marks: NodeMark[]; placed: Placed[]; merged: Record<string, string>; index: ScriptIndex }

let ui: DocUI = { status: 'idle', save: 'saved', disk: false, replaced: 0, index: blankIndex() };
const subs = new Set<() => void>();
const set = (p: Partial<DocUI>) => { ui = { ...ui, ...p }; subs.forEach((f) => f()); };
export const useDoc = <T,>(sel: (s: DocUI) => T): T => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => sel(ui));
export const docUI = () => ui;
/** call `fn` whenever anything about the script changed (text reported by the stage, index, save state); returns the stop */
export const onChange = (fn: () => void) => { subs.add(fn); return () => void subs.delete(fn); };

let cur: { text: string; marks: NodeMark[]; placed: Placed[]; merged: Record<string, string> } = { text: '', marks: [], placed: [], merged: {} };
let index: ScriptIndex = blankIndex();
/** what the files hold, as far as this page knows: text and revision per node */
let saved = { nodes: new Map<string, { text: string; rev: string }>(), indexRev: '', indexJson: '', md: new Map<string, SavedDoc>() };
/** the markdown of the pages (characters, places, notes), by entity / page id: files of their own (script/characters|locations|pages/<stem>.md) */
let mdText = new Map<string, string>();
interface SavedDoc { dir: string; stem: string; text: string; rev: string }
let timer: ReturnType<typeof setTimeout> | undefined;
let saving = false;
let again = false;
let loading: Promise<void> | null = null;

const jsonOf = (i: ScriptIndex) => JSON.stringify(i, null, 1);

async function api(path: string, init?: RequestInit & { rev?: string }) {
  const headers: Record<string, string> = {};
  if (init?.rev) headers['x-rev'] = init.rev;
  const r = await fetch(`api/script${path}`, { ...init, headers });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error ?? r.statusText), { status: r.status });
  return body;
}

function adopt(data: ScriptData, files?: { rev: string }[]) {
  index = data.index;
  const a = assemble(data.nodes);
  cur = { text: a.text, marks: a.starts, placed: placeLinks(index.links, data.nodes, index.merged), merged: index.merged };
  saved.nodes = new Map(data.nodes.map((n, i) => [n.id, { text: n.text, rev: files?.[i]?.rev ?? '' }]));
}

async function load() {
  set({ status: 'loading' });
  try {
    const r = await api('');
    let migrate = false;
    if (!r.exists) {
      const d = dataFromText(STARTER);
      adopt(d);
      mdText = new Map();
      saved = { nodes: new Map(), indexRev: '', indexJson: '', md: new Map() };
      await putAll(d);
    } else {
      const nodes: { id: string; text: string }[] = r.nodes;
      const idx0 = cleanIndex(r.index, nodes.map((n) => n.id));
      const files: (DocFile & { rev: string })[] = Array.isArray(r.docs) ? r.docs : [];
      const m = matchFiles(idx0, files);
      const idx = m.index;
      migrate = m.dirty;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const ordered = idx.order.map((id) => byId.get(id)!);
      adopt({ index: idx, nodes: ordered.map((n) => ({ id: n.id, text: n.text })) }, ordered.map((n) => ({ rev: (r.nodes as any[]).find((x) => x.id === n.id).rev })));
      saved.indexRev = r.indexRev;
      saved.indexJson = jsonOf(idx0); // what the file holds: the index without its `md`s differs, so the next save writes it
      mdText = new Map(Object.entries(m.texts));
      saved.md = new Map();
      for (const x of [...idx.registry, ...(idx.pages ?? [])]) {
        const f = files.find((y) => y.dir === dirOf(x) && y.stem === x.file);
        if (f) saved.md.set(x.id, { dir: f.dir, stem: f.stem, text: f.text, rev: f.rev });
      }
    }
    set({ status: 'ready', error: undefined, index, save: 'saved', disk: false, replaced: ui.replaced + 1 });
    if (migrate) dirty(); // the texts that were in script.json move to files; a file adopted as a note is listed
  } catch (e: any) {
    set({ status: 'error', error: String(e?.message ?? e) });
  }
}

/** load the script (once; later calls return the same promise) */
export function ensure(): Promise<void> { return (loading ??= load()); }
/** read it again from disk (after an outside change) */
export async function reload() { clearTimeout(timer); loading = load(); await loading; }

export const current = (): Current => ({ text: cur.text, marks: cur.marks, placed: cur.placed, merged: cur.merged, index });

/** write everything at once: a version loaded, a file imported */
async function putAll(d: ScriptData) {
  const docs = docFilesOf(d);
  const r = await api('', { method: 'PUT', body: JSON.stringify({ index: d.index, nodes: d.nodes, docs }) });
  saved = {
    nodes: new Map(d.nodes.map((n) => [n.id, { text: n.text, rev: r.nodes[n.id] ?? '' }])), indexRev: r.indexRev, indexJson: JSON.stringify(d.index, null, 1),
    md: new Map(docs.flatMap((f) => (f.id ? [[f.id, { dir: f.dir, stem: f.stem, text: f.text, rev: r.docs?.[`${f.dir}/${f.stem}`] ?? '' }] as const] : []))),
  };
}
/** the files of the pages in `d` (its index must have had `assignFiles` run): none for a character or place with nothing written */
function docFilesOf(d: ScriptData): (DocFile & { id: string })[] {
  return [...d.index.registry, ...(d.index.pages ?? [])].flatMap((x) => {
    const text = d.docs?.[x.id] ?? '';
    return x.file && (text || 'title' in x) ? [{ id: x.id, dir: dirOf(x), stem: x.file, text }] : [];
  });
}

/** the whole script as data (index + node texts): what a version holds */
export function toData(): ScriptData {
  const spans = cur.marks.map((m, i) => ({ id: m.id, from: m.from, to: i + 1 < cur.marks.length ? cur.marks[i + 1].from : cur.text.length }));
  const nodes = spans.map((s) => ({ id: s.id, text: cur.text.slice(s.from, s.to) }));
  const idx = assignFiles({ ...index, order: nodes.map((n) => n.id), merged: cur.merged, links: storeLinks(index.links, cur.placed, cur.text, spans) }, (id) => !!mdText.get(id));
  const docs: Record<string, string> = {};
  for (const x of [...idx.registry, ...(idx.pages ?? [])]) { const t = mdText.get(x.id); if (t) docs[x.id] = t; }
  return { index: idx, nodes, docs };
}

/** the markdown of a character, place or note */
export const mdOf = (id: string) => mdText.get(id) ?? '';
/** the page's text changed (saved to its file a moment later) */
export function setMd(id: string, text: string) {
  if ((mdText.get(id) ?? '') === text) return;
  mdText.set(id, text);
  dirty();
}

/** replace the script (import, a version): written at once, the editor rebuilt from it. `keep`: what carries over from the old index */
export async function replace(d: ScriptData, keep: { registry?: boolean } = {}) {
  clearTimeout(timer);
  const idx0: ScriptIndex = { ...d.index, notes: index.notes, registry: keep.registry ? index.registry : d.index.registry, pages: keep.registry ? index.pages : d.index.pages };
  // the pages' texts: the ones kept, or the version's (an older version still holds them inside its index)
  const m = matchFiles(idx0, []);
  const texts = keep.registry ? new Map(mdText) : new Map(Object.entries({ ...m.texts, ...(d.docs ?? {}) }));
  const idx = assignFiles(keep.registry ? idx0 : m.index, (id) => !!texts.get(id));
  const data: ScriptData = { index: idx, nodes: d.nodes, docs: Object.fromEntries(texts) };
  try { await putAll(data); } catch (e: any) { set({ save: 'error', error: String(e?.message ?? e) }); throw e; }
  const files = saved.nodes, mdSaved = saved.md; // what putAll learned about the files: adopt() would reset it
  adopt(data);
  saved.nodes = files;
  saved.md = mdSaved;
  mdText = texts;
  set({ index, save: 'saved', disk: false, replaced: ui.replaced + 1 });
}

/** the stage's report of what the editor holds now */
export function note(text: string, marks: NodeMark[], placed: Placed[], merged: Record<string, string>) {
  cur = { text, marks, placed, merged };
  dirty();
}
/** change the index (registry, notes board, version, links list) */
export function edit(fn: (i: ScriptIndex) => ScriptIndex) {
  index = fn(index);
  set({ index });
  dirty();
}
/** the links as they stand now: the editor owns where they are, this module their meaning */
export function setLinks(links: ScriptIndex['links'], placed: Placed[]) {
  index = { ...index, links };
  cur = { ...cur, placed };
  set({ index });
  dirty();
}

function dirty() {
  set({ save: ui.save === 'conflict' ? 'conflict' : 'dirty' });
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), 700);
}

/** the pages' files: written when their text changed, moved when their name did, trashed when the character, place or note is gone */
async function saveDocs(d: ScriptData) {
  const want = new Map<string, { dir: string; stem: string; text: string }>();
  for (const f of docFilesOf(d)) want.set(f.id, f);
  for (const [id, f] of want) {
    const sv = saved.md.get(id);
    if (sv && sv.stem === f.stem && sv.dir === f.dir && sv.text === f.text) continue;
    const enc = (x: string) => encodeURIComponent(x);
    const moved = sv && (sv.stem !== f.stem || sv.dir !== f.dir);
    const r = await fetch(`api/script/md/${f.dir}/${enc(f.stem)}`, { method: 'PUT', body: f.text, headers: { ...(sv?.rev ? { 'x-rev': sv.rev } : {}), ...(moved && sv.dir === f.dir ? { 'x-from': enc(sv.stem) } : {}) } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.error ?? r.statusText), { status: r.status });
    if (moved && sv.dir !== f.dir) await fetch(`api/script/md/${sv.dir}/${enc(sv.stem)}`, { method: 'DELETE' }); // a kind changed (does not happen today)
    saved.md.set(id, { dir: f.dir, stem: f.stem, text: f.text, rev: body.rev });
  }
  for (const [id, sv] of [...saved.md]) {
    if (want.has(id)) continue;
    // nothing written any more, or the page is gone: its file goes to .trash (an entity whose text was cleared keeps no empty file)
    await fetch(`api/script/md/${sv.dir}/${encodeURIComponent(sv.stem)}`, { method: 'DELETE' });
    saved.md.delete(id);
  }
}

/** save what changed. Stops at a conflict (a file changed on disk since this page read it) */
export async function flush(): Promise<void> {
  clearTimeout(timer);
  if (ui.status !== 'ready' || ui.save === 'saved' || ui.save === 'conflict') return;
  if (saving) { again = true; return; }
  saving = true;
  set({ save: 'saving' });
  try {
    do {
      again = false;
      const d = toData();
      for (const n of d.nodes) {
        const sv = saved.nodes.get(n.id);
        if (sv && sv.text === n.text) continue;
        const r = await api(`/n/${n.id}`, { method: 'PUT', body: n.text, rev: sv?.rev });
        saved.nodes.set(n.id, { text: n.text, rev: r.rev });
      }
      for (const id of [...saved.nodes.keys()]) {
        if (d.nodes.some((n) => n.id === id)) continue;
        await api(`/n/${id}`, { method: 'DELETE' });
        saved.nodes.delete(id);
      }
      await saveDocs(d);
      const json = jsonOf(d.index);
      if (json !== saved.indexJson) {
        const r = await api('/index', { method: 'PUT', body: json, rev: saved.indexRev });
        saved.indexRev = r.rev;
        saved.indexJson = json;
      }
      index = d.index;
    } while (again);
    set({ save: 'saved', error: undefined });
  } catch (e: any) {
    if (e?.status === 409) set({ save: 'conflict', disk: true });
    else { console.error(e); set({ save: 'error', error: String(e?.message ?? e) }); }
  } finally { saving = false; }
}

/** is anything different on disk from what this page last read or wrote? (called when the window gets focus) */
export async function check() {
  if (ui.status !== 'ready' || saving) return;
  try {
    const r = await api('/revs');
    let differs = r.indexRev !== saved.indexRev && !(saved.indexRev === '' && r.indexRev === '');
    for (const [id, rev] of Object.entries(r.nodes as Record<string, string>)) { const s = saved.nodes.get(id); if (!s || (s.rev && s.rev !== rev)) differs = true; }
    for (const id of saved.nodes.keys()) if (!(id in r.nodes)) differs = true;
    const docs = (r.docs ?? {}) as Record<string, string>;
    const mine = new Set<string>();
    for (const [id, f] of saved.md) { const k = `${f.dir}/${f.stem}`; mine.add(k); if (docs[k] !== f.rev && !(f.rev === '' && k in docs)) differs = true; void id; }
    for (const k of Object.keys(docs)) if (k.startsWith('pages/') && !mine.has(k)) differs = true; // a note added as a file
    if (differs !== ui.disk) set({ disk: differs });
  } catch { /* the server is gone: nothing to compare */ }
}

/** the files differ and the person keeps the page's text: take the files' revisions as the base, so the next save overwrites them */
export async function keepMine() {
  const r = await api('/revs');
  for (const [id, rev] of Object.entries(r.nodes as Record<string, string>)) { const s = saved.nodes.get(id); if (s) s.rev = rev; else saved.nodes.set(id, { text: '\u0000', rev }); }
  for (const f of saved.md.values()) { const v = (r.docs ?? {})[`${f.dir}/${f.stem}`]; if (v) f.rev = v; }
  saved.indexRev = r.indexRev;
  saved.indexJson = '';
  set({ disk: false, save: 'dirty' });
  await flush();
}
