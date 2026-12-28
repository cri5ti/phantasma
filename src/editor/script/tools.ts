// The Script stage for an AI: read the script, change it, its pages and its versions. Names, descriptions and schemas are
// in core/scriptTools.ts (the MCP endpoint lists them too); what they do is here, in the page, whichever stage is showing.
// With the Script stage open a change goes through its editor (⌘Z there takes back one tool call); else straight to
// doc.ts, with the same scene ids and links (apply.ts). Before it changes anything, the script is kept as a version.
import { isolateHistory } from '@codemirror/commands';
import { type ChangeSpec, type EditorState, type TransactionSpec } from '@codemirror/state';
import { detect, parseHeading } from '../../core/fountain';
import { entityNamed, register, renameEntity, titleOfNode, type Entity, type Page } from '../../core/script';
import { SCRIPT_TOOL_SPECS } from '../../core/scriptTools';
import { chapterSpans, clock, type Layout } from '../../core/storyboard';
import { layoutFromComp } from '../../core/storyboardComp';
import { list, str, type AgentResult, type AgentTool } from '../agentTools';
import { headless, narrow } from './apply';
import * as doc from './doc';
import { linkField } from './links';
import { live } from './live';
import { moveBlock, nodeField, spans, type NodeSpan } from './nodes';
import { addPage, patchPage, pageData, type PageRef } from './pages';
import * as sb from './sbSync';
import { rowsOfState, sectionOf } from './sections';
import { estimateOf } from './time';
import * as vs from './versions';

/** how much text one answer holds */
const PART = 60_000;
/** an automatic version is made before a change when the last one this page made is older than this */
const BACKUP_EVERY = 10 * 60_000;
let backedUp = 0;

async function ready() {
  await doc.ensure();
  if (doc.docUI().status === 'error') await doc.reload();
  const u = doc.docUI();
  if (u.status !== 'ready') throw new Error(`the script could not be opened: ${u.error ?? u.status}`);
}

/** the editor on screen, when it shows the script as it is now */
const onScreen = () => (live && live.replaced === doc.docUI().replaced ? live : null);

/** the script's text with its nodes and links, as it is now */
function now(): EditorState {
  const l = onScreen();
  if (l) return l.view.state;
  const c = doc.current();
  return headless(c.text, c.marks, c.placed, c.merged);
}

const textOf = (st: EditorState, s: { from: number; to: number }) => st.sliceDoc(s.from, s.to);

/** before a change: nothing on disk must be newer than what is here, and the script as it was is kept */
async function beforeWrite() {
  await ready();
  onScreen()?.push();
  await doc.flush();
  await doc.check();
  if (doc.docUI().save === 'conflict' || doc.docUI().disk) throw new Error('the script files changed on disk: ask the person to open the Script stage and choose "Load the files" or "Keep mine" first');
  if (Date.now() - backedUp > BACKUP_EVERY && vs.changed()) {
    if (!(await vs.save('before agent changes', 'auto'))) throw new Error('could not keep a version of the script first: nothing was changed');
    backedUp = Date.now();
  }
}

/** register the names the text has now, save, and let the storyboard follow */
async function afterWrite(): Promise<string> {
  const text = doc.current().text;
  if (register(doc.docUI().index.registry, detect(text)).added.length) doc.edit((i) => ({ ...i, registry: register(i.registry, detect(text)).registry }));
  await doc.flush();
  // with the stage open its own sync does this
  if (!onScreen() && sb.storyboard()) { sb.migrateNow(); sb.syncNow(false); }
  const u = doc.docUI();
  return u.save === 'saved' ? '' : `\nWARNING: not saved (${u.save}${u.error ? `: ${u.error}` : ''}).`;
}

/** apply one change to the script (one undo step in the stage's editor) */
function dispatch(spec: TransactionSpec) {
  const l = onScreen();
  if (l) {
    l.view.dispatch({ ...spec, userEvent: 'input.agent', annotations: isolateHistory.of('full') });
    l.push();
    return;
  }
  const st = now().update(spec).state, f = st.field(nodeField);
  doc.note(st.doc.toString(), f.nodes, st.field(linkField), f.merged);
}

/** what a change did to the scene list */
function nodeDiff(before: NodeSpan[], after: NodeSpan[]): string {
  const had = new Set(before.map((s) => s.id)), has = new Set(after.map((s) => s.id));
  const name = (s: NodeSpan) => `[${s.id}] ${s.line.title || '(text)'}`;
  const added = after.filter((s) => !had.has(s.id)), gone = before.filter((s) => !has.has(s.id));
  return `${added.length ? `\nNew: ${added.map(name).join(', ')}` : ''}${gone.length ? `\nGone: ${gone.map(name).join(', ')}` : ''}`;
}

/** do a change and report it */
async function change(make: (st: EditorState) => TransactionSpec | null, said: string, summary: string): Promise<AgentResult> {
  await beforeWrite();
  const st = now();
  const before = spans(st);
  const spec = make(st);
  if (!spec) return { content: 'Nothing to change: the script already is like that.', summary: 'script unchanged' };
  dispatch(spec);
  const diff = nodeDiff(before, spans(now()));
  const warn = await afterWrite();
  return { content: `${said}${diff}${warn}`, summary };
}

function nodeOf(all: NodeSpan[], id: unknown): NodeSpan {
  const merged = now().field(nodeField).merged;
  const want = str(id).trim().replace(/^\[|\]$/g, '');
  const s = all.find((x) => x.id === want) ?? all.find((x) => x.id === merged[want]);
  if (!s) throw new Error(`there is no chapter or scene “${want}” (script_get_overview lists the ids)`);
  return s;
}

/** the node and, for a chapter, everything under it */
function withScenes(st: EditorState, id: string): string[] {
  const rows = rowsOfState(st);
  return rows.find((r) => r.id === id)?.kind === 'chapter' ? sectionOf(rows, id, 'chapter')?.ids ?? [id] : [id];
}

// ---- reading -----------------------------------------------------------------------------------------------------

function layout(): { layout: Layout; estimated: boolean } | null {
  const c = sb.storyboard(), nodes = doc.toData().nodes;
  const l = c ? layoutFromComp(c, nodes) : estimateOf(nodes, sb.scriptPace());
  return l ? { layout: l, estimated: !c } : null;
}

const pageLine = (id: string) => { const n = (doc.mdOf(id).match(/\S+/g) ?? []).length; return n ? `page ${n} words` : 'empty page'; };

async function overview(): Promise<AgentResult> {
  await ready();
  onScreen()?.push();
  const st = now(), all = spans(st), rows = rowsOfState(st), index = doc.docUI().index;
  const t = layout();
  const time = new Map<string, { start: number; dur: number }>();
  if (t) {
    for (const s of t.layout.scenes) time.set(s.scene.node, { start: s.start, dur: s.dur });
    for (const c of chapterSpans(t.layout)) time.set(c.node, { start: c.start, dur: c.end - c.start });
  }
  const out: string[] = [`Chapters and scenes (${t ? (t.estimated ? 'start + length estimated from the text' : 'start + length from the storyboard') : 'no times'}):`];
  all.forEach((s, i) => {
    const r = rows[i], text = textOf(st, s);
    const synopsis = text.split('\n').filter((l) => l.startsWith('=') && !l.startsWith('==')).map((l) => l.slice(1).trim()).join(' ');
    const at = time.get(s.id);
    const what = r.kind === 'chapter' ? `${'#'.repeat(r.level || 1)} ${r.title}` : `  ${r.kind === 'scene' ? r.title : `(before the first heading) ${r.title}`}`;
    out.push(`[${s.id}] ${what} · ${(text.match(/\S+/g) ?? []).length} words${at ? ` · ${clock(at.start)} + ${at.dur.toFixed(1)} s` : ''}${synopsis ? ` — ${synopsis}` : ''}`);
  });
  const reg = register(index.registry, detect(st.doc.toString())).registry;
  const entity = (e: Entity) => `- [${e.id}] ${e.name}${e.label ? ` (${e.label})` : ''}${e.aliases.length ? ` also ${e.aliases.join(', ')}` : ''} · ${pageLine(e.id)}`;
  for (const [kind, label] of [['character', 'Characters'], ['place', 'Locations']] as const) {
    const of = reg.filter((e) => e.kind === kind);
    if (of.length) out.push('', `${label}:`, ...of.map(entity));
  }
  if (index.pages?.length) out.push('', 'Note pages:', ...index.pages.map((p) => `- [${p.id}] ${p.title} · ${pageLine(p.id)}`));
  if (index.links.length) out.push('', 'Words tied to Plan cards:', ...index.links.map((l) => `- “${l.exact}” in [${l.node}] → card ${l.target.id} of board ${l.target.board}${l.orphan ? ' (the words are gone)' : ''}`));
  const v = index.version;
  out.push('', `${v ? `Version: “${v.name}”${vs.changed() ? ' (changed since)' : ''}` : 'Not saved as a version yet'} · ${doc.docUI().save === 'saved' ? 'saved' : `save state: ${doc.docUI().save}`}${doc.docUI().disk ? ' · the files on disk differ' : ''}`);
  return { content: out.join('\n'), summary: 'read the script outline' };
}

async function read(x: Record<string, unknown>): Promise<AgentResult> {
  await ready();
  onScreen()?.push();
  const st = now(), all = spans(st);
  const asked = list<string>(x.nodes);
  const ids = new Set(asked.flatMap((id) => withScenes(st, nodeOf(all, id).id)));
  const chosen = asked.length ? all.filter((s) => ids.has(s.id)) : all;
  const offset = Math.max(0, Math.floor(Number(x.offset) || 0));
  const out: string[] = [];
  let size = 0, i = offset;
  for (; i < chosen.length; i++) {
    const part = `=== [${chosen[i].id}]\n${textOf(st, chosen[i])}`;
    if (out.length && size + part.length > PART) break;
    out.push(part);
    size += part.length;
  }
  if (i < chosen.length) out.push(`(${chosen.length - i} more: call again with offset ${i})`);
  return { content: out.join('\n') || '(nothing at that offset)', summary: `read ${i - offset} of the script's ${all.length} parts` };
}

async function search(x: Record<string, unknown>): Promise<AgentResult> {
  await ready();
  onScreen()?.push();
  const q = str(x.query);
  if (!q) throw new Error('query is empty');
  let re: RegExp;
  try { re = new RegExp(x.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu'); } catch (e: any) { throw new Error(`bad regular expression: ${e.message}`); }
  const st = now(), index = doc.docUI().index;
  const hits: string[] = [];
  const look = (where: string, text: string) => text.split('\n').forEach((l) => { if (re.test(l)) hits.push(`${where}: ${l.trim().slice(0, 200)}`); });
  for (const s of spans(st)) look(`[${s.id}] ${titleOfNode(textOf(st, s)).slice(0, 50)}`, textOf(st, s));
  for (const e of index.registry) look(`[${e.id}] page of ${e.name}`, doc.mdOf(e.id));
  for (const p of index.pages ?? []) look(`[${p.id}] note ${p.title}`, doc.mdOf(p.id));
  const shown = hits.slice(0, 80);
  return { content: hits.length ? `${shown.join('\n')}${hits.length > shown.length ? `\n(${hits.length - shown.length} more lines)` : ''}` : 'No match.', summary: `searched the script for “${q.slice(0, 40)}”` };
}

// ---- changing the text -------------------------------------------------------------------------------------------

interface Edit { old_text?: unknown; new_text?: unknown; node?: unknown; all?: unknown }

function editText(x: Record<string, unknown>) {
  const edits = list<Edit>(x.edits);
  if (!edits.length) throw new Error('no edits');
  return change((st) => {
    // the edits apply one after another on a scratch copy; what comes out is one change set
    const c = doc.current();
    let work = headless(st.doc.toString(), st.field(nodeField).nodes, st.field(linkField), c.merged);
    let all = work.changes([]);
    edits.forEach((e, n) => {
      const old = str(e.old_text), next = str(e.new_text);
      if (!old) throw new Error(`edit ${n + 1}: old_text is empty (use script_insert to add)`);
      const s = e.node ? nodeOf(spans(work), e.node) : null;
      const from = s?.from ?? 0, hay = work.sliceDoc(from, s?.to ?? work.doc.length);
      const at: number[] = [];
      for (let i = hay.indexOf(old); i >= 0; i = hay.indexOf(old, i + old.length)) at.push(from + i);
      if (!at.length) throw new Error(`edit ${n + 1}: “${old.slice(0, 80)}” is not in the ${s ? 'node' : 'script'}; nothing was changed`);
      if (at.length > 1 && !e.all) throw new Error(`edit ${n + 1}: “${old.slice(0, 80)}” occurs ${at.length} times: give more of the text around it, a node, or all: true; nothing was changed`);
      const specs: ChangeSpec[] = at.map((p) => narrow(old, next, p));
      const tr = work.update({ changes: specs });
      all = all.compose(tr.changes);
      work = tr.state;
    });
    return all.empty ? null : { changes: all };
  }, `Done: ${edits.length} ${edits.length === 1 ? 'edit' : 'edits'}.`, 'edited the script');
}

/** a node's text ends the way the one it replaces did (its blank line before the next heading) */
const endLike = (text: string, old: string) => text.replace(/\n+$/, '') + (/\n*$/.exec(old)![0] || '');
const clean = (v: unknown) => str(v).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

async function write(x: Record<string, unknown>) {
  const text = clean(x.text);
  if (!text.trim()) throw new Error('text is empty (script_delete removes scenes)');
  if (x.node) {
    return change((st) => {
      const s = nodeOf(spans(st), x.node);
      const old = textOf(st, s), next = endLike(text, old);
      return old === next ? null : { changes: narrow(old, next, s.from) };
    }, 'Written.', 'rewrote a part of the script');
  }
  if (x.replace_all !== true) throw new Error('give a node to rewrite, or replace_all: true to replace the whole script');
  backedUp = 0; // the whole text goes: keep what is there, however recent the last version
  return change((st) => {
    const old = st.doc.toString();
    return old === text ? null : { changes: narrow(old, text, 0) };
  }, 'The whole script was replaced (the old one is in the versions).', 'replaced the script');
}

async function insert(x: Record<string, unknown>) {
  const text = clean(x.text).replace(/^\n+|\n+$/g, '');
  if (!text) throw new Error('text is empty');
  if (x.before && x.after) throw new Error('give before or after, not both');
  const first = text.split('\n')[0];
  const headed = /^#{1,6}(\s|$)/.test(first) || !!parseHeading(first);
  return change((st) => {
    const all = spans(st);
    let pos = st.doc.length;
    if (x.before) pos = nodeOf(all, x.before).from;
    else if (x.after) pos = nodeOf(all, x.after).to;
    const head = st.sliceDoc(Math.max(0, pos - 2), pos);
    const lead = pos === 0 || head === '\n\n' ? '' : head.endsWith('\n') ? '\n' : '\n\n';
    const tail = pos === st.doc.length ? '\n' : '\n\n';
    return { changes: { from: pos, insert: `${lead}${text}${tail}` } };
  }, headed ? 'Inserted.' : 'Inserted. It starts with no heading, so it is part of the node before it.', 'added to the script');
}

function move(x: Record<string, unknown>) {
  return change((st) => {
    const all = spans(st);
    const ids = new Set(list<string>(x.nodes).flatMap((id) => withScenes(st, nodeOf(all, id).id)));
    if (!ids.size) throw new Error('no nodes');
    const run = all.filter((s) => ids.has(s.id)).map((s) => s.id);
    const before = x.before ? nodeOf(all, x.before).id : null;
    const at = all.findIndex((s) => s.id === run[0]);
    if (run.some((id, i) => all[at + i]?.id !== id)) throw new Error('the nodes are not next to each other: move them one run at a time');
    if (before && ids.has(before)) throw new Error('before is one of the nodes being moved');
    return moveBlock(st, run, before);
  }, 'Moved.', 'reordered the script');
}

function remove(x: Record<string, unknown>) {
  return change((st) => {
    const all = spans(st);
    const ids = new Set(list<string>(x.nodes).flatMap((id) => { const s = nodeOf(all, id); return x.with_scenes ? withScenes(st, s.id) : [s.id]; }));
    if (!ids.size) throw new Error('no nodes');
    return { changes: all.filter((s) => ids.has(s.id)).map((s) => ({ from: s.from, to: s.to })) };
  }, 'Deleted.', 'deleted from the script');
}

async function rename(x: Record<string, unknown>) {
  await beforeWrite();
  const name = str(x.name).trim(), to = str(x.to).trim();
  if (!name || !to) throw new Error('give name and to');
  const text = now().doc.toString();
  const reg = register(doc.docUI().index.registry, detect(text)).registry;
  const kinds = x.kind === 'character' || x.kind === 'place' ? [x.kind] as const : (['character', 'place'] as const);
  const found = reg.filter((e) => e.id === name).concat(kinds.flatMap((k) => entityNamed(reg, k, name) ?? []));
  if (!found.length) throw new Error(`no character or location is called “${name}” (script_get_overview lists them)`);
  if (found.length > 1 && found[0].id !== name) throw new Error(`“${name}” is both a character and a location: give kind`);
  const e = found[0];
  const r = renameEntity(reg, text, e.id, to);
  if (!r) return { content: 'It is already called that.', summary: 'script unchanged' };
  if (r.edits.length) dispatch({ changes: r.edits });
  doc.edit((i) => ({ ...i, registry: r.registry }));
  const warn = await afterWrite();
  return {
    content: `${e.name} → ${(r.mergedInto?.name ?? to).toUpperCase()}: ${r.edits.length} mentions${r.mergedInto ? ` (merged into [${r.mergedInto.id}])` : ''}.${warn}`,
    summary: `renamed ${e.name} in the script`,
  };
}

// ---- pages -------------------------------------------------------------------------------------------------------

/** a page by its id, name, label or title */
function findPage(v: unknown): PageRef {
  const want = str(v).trim().replace(/^\[|\]$/g, '');
  const index = doc.docUI().index, low = want.toLowerCase();
  const byId = index.registry.find((e) => e.id === want);
  if (byId) return { t: 'entity', id: byId.id };
  const hits: (Entity | Page)[] = [
    ...index.registry.filter((e) => [e.name, e.label ?? '', ...e.aliases].some((n) => n.toLowerCase() === low)),
    ...(index.pages ?? []).filter((p) => p.id === want || p.title.toLowerCase() === low),
  ];
  if (!hits.length) throw new Error(`there is no page “${want}” (script_get_overview lists them)`);
  if (hits.length > 1) throw new Error(`“${want}” names several pages: ${hits.map((h) => h.id).join(', ')}; give the id`);
  return { t: 'kind' in hits[0] ? 'entity' : 'page', id: hits[0].id };
}

/** names the text has and the registry does not yet: they get their pages */
function registerNames() {
  const text = now().doc.toString();
  if (register(doc.docUI().index.registry, detect(text)).added.length) doc.edit((i) => ({ ...i, registry: register(i.registry, detect(text)).registry }));
}

async function getPage(x: Record<string, unknown>): Promise<AgentResult> {
  await ready();
  registerNames();
  const ref = findPage(x.page), d = pageData(ref)!;
  return { content: `[${ref.id}] ${d.kind}: ${d.entity?.name ?? d.title}${d.entity && d.label ? ` · label “${d.label}”` : ''}\n\n${d.md || '(nothing written)'}`, summary: `read the page of ${d.title}` };
}

async function setPage(x: Record<string, unknown>): Promise<AgentResult> {
  await ready();
  await doc.check();
  if (doc.docUI().save === 'conflict' || doc.docUI().disk) throw new Error('the script files changed on disk: ask the person to open the Script stage and choose "Load the files" or "Keep mine" first');
  if (x.md !== undefined && x.append !== undefined) throw new Error('give md or append, not both');
  registerNames();
  const made = str(x.new_title).trim();
  if (!made && !x.page) throw new Error('give page, or new_title for a new note');
  const ref: PageRef = made ? { t: 'page', id: addPage(made) } : findPage(x.page);
  const d = pageData(ref)!;
  const under = d.md.replace(/\n+$/, '');
  const md = x.md !== undefined ? clean(x.md) : x.append !== undefined ? `${under ? `${under}\n\n` : ''}${clean(x.append)}` : undefined;
  const label = x.label !== undefined ? str(x.label) : undefined;
  if (md !== undefined || label !== undefined) patchPage(ref, { md, ...(ref.t === 'page' ? { title: label } : { label }) });
  if (md !== undefined) doc.reopenPages();
  await doc.flush();
  const u = doc.docUI();
  return { content: `${made ? 'Made' : 'Wrote'} [${ref.id}] ${pageData(ref)!.title}.${u.save === 'saved' ? '' : ` WARNING: not saved (${u.save}).`}`, summary: `wrote the page of ${pageData(ref)!.title}` };
}

// ---- versions ----------------------------------------------------------------------------------------------------

async function versions(x: Record<string, unknown>): Promise<AgentResult> {
  await ready();
  onScreen()?.push();
  if (x.action === 'list') {
    const all = await vs.list();
    return { content: all.length ? all.map((v) => `[${v.id}] “${v.name}” · ${v.at} · ${v.source}${v.summary ? ` · ${v.summary}` : ''}`).join('\n') : 'No versions yet.', summary: 'listed the script versions' };
  }
  if (x.action === 'save') {
    const v = await vs.save(str(x.name).trim() || 'agent', 'manual');
    if (!v) throw new Error('the version could not be saved');
    return { content: `Saved [${v.id}] “${v.name}”.`, summary: `saved the script as “${v.name}”` };
  }
  if (x.action === 'load') {
    if (!(await vs.load(str(x.id)))) throw new Error(`no version “${str(x.id)}” could be loaded (action: list)`);
    if (!onScreen() && sb.storyboard()) { sb.migrateNow(); sb.syncNow(false); }
    return { content: `Loaded “${doc.docUI().index.version?.name}” (what was there is kept as a version). Ids of chapters and scenes are the version's.`, summary: 'loaded a script version' };
  }
  throw new Error('action: list, save or load');
}

const RUN: Record<string, AgentTool['run']> = {
  script_get_overview: overview,
  script_read: read,
  script_search: search,
  script_edit: editText,
  script_write: write,
  script_insert: insert,
  script_move: move,
  script_delete: remove,
  script_rename: rename,
  script_get_page: getPage,
  script_set_page: setPage,
  script_versions: versions,
};

export const SCRIPT_TOOLS_ALL = SCRIPT_TOOL_SPECS.map((t) => ({ ...t, run: RUN[t.name] }));
