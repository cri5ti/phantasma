// The outline of the Script stage: a collapsible tree — the story (chapters holding their scenes), Cast, Locations and
// Notes (free pages). Cast, locations and notes open a dedicated page (PageView.tsx); chapters and scenes jump in the text.
// Every row can be dragged to reorder: a chapter takes its scenes along (the text moves, ids and links with it), cast, locations and
// notes change their order in the list.
import * as L from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { clock, chapterSpans, type Layout } from '../../core/storyboard';
import { entityColor, type Entity, type EntityKind, type Page } from '../../core/script';
import { InlineEdit } from './InlineEdit';
import { gist, type PageRef } from './pages';

export interface Row { id: string; title: string; heading: string; kind: 'chapter' | 'scene' | 'preface'; level: number; len: number; place?: string }

interface TNode { row: Row; idx: number; kids: TNode[] }

/** chapters hold what follows them until a chapter of the same or a higher level; scenes before any chapter stand at the top */
export function buildTree(rows: Row[]): TNode[] {
  const root: TNode[] = [];
  const stack: TNode[] = [];
  rows.forEach((row, idx) => {
    const n: TNode = { row, idx, kids: [] };
    if (row.kind === 'chapter') while (stack.length && stack[stack.length - 1].row.level >= row.level) stack.pop();
    (stack.length ? stack[stack.length - 1].kids : root).push(n);
    if (row.kind === 'chapter') stack.push(n);
  });
  return root;
}

const has = (n: TNode, id: string): boolean => n.row.id === id || n.kids.some((k) => has(k, id));
const count = (n: TNode): number => n.kids.reduce((a, k) => a + (k.row.kind === 'scene' ? 1 : 0) + count(k), 0);

const flat = (n: TNode): TNode[] => [n, ...n.kids.flatMap(flat)];

type Drag = { kind: 'node'; ids: string[] } | { kind: 'ent'; id: string; ek: EntityKind } | { kind: 'page'; id: string };
type Over = { key: string; at: 'before' | 'after' };

const KEY = 'mv.script.outline.shut';
const readShut = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };

export interface OutlineProps {
  rows: Row[]; active: string; total: number;
  timeOn: boolean; times: Layout | null;
  registry: Entity[]; use: Map<string, number>; pages: Page[];
  open: PageRef | null; openPage: (r: PageRef) => void; addPage: () => void;
  colorOfPlace: (name: string) => string;
  editing: string | null; setEditing: (id: string | null) => void; done: () => void;
  renameNode: (id: string, text: string) => void;
  go: (from: number) => void; startOf: (id: string) => number;
  removeEntity: (id: string) => void;
  /** a run of nodes (in text order) dropped before the node `before` (null: at the end) */
  reorderNodes: (ids: string[], before: string | null) => void;
  reorderEntity: (id: string, before: string | null) => void;
  reorderPage: (id: string, before: string | null) => void;
  linksCount: number; onLinks: () => void;
  /** the index of the story (IndexView.tsx) is open; clicking "Story" opens it */
  indexOn: boolean; openIndex: () => void;
  /** the rows of the chapter shown in the text (one chapter at a time): they are marked here */
  shown: string[];
  /** the sidebar's own scope: the script, or one chapter (its id); `ids` are the rows of the chapter, `use` the entities written in it */
  scope: { value: string; options: { id: string; title: string; level: number }[]; set: (id: string) => void; ids: string[] | null; use: Map<string, number> | null };
}

export const Outline: React.FC<OutlineProps> = (p) => {
  const [shut, setShutState] = useState<string[]>(readShut);
  const setShut = (n: string[]) => { setShutState(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* ignore */ } };
  const toggle = (id: string) => setShut(shut.includes(id) ? shut.filter((x) => x !== id) : [...shut, id]);
  const tree = useMemo(() => buildTree(p.rows), [p.rows]);
  // ---- drag to reorder -----------------------------------------------------------------------------------------------
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<string[]>([]);
  const [over, setOver] = useState<Over | null>(null);
  const begin = (d: Drag, ids: string[], e: React.DragEvent, label: string) => {
    drag.current = d;
    setDragging(ids);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', label);
    e.stopPropagation();
  };
  const end = () => { drag.current = null; setDragging([]); setOver(null); };
  const halfOf = (e: React.DragEvent): 'before' | 'after' => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? 'before' : 'after'; };
  const dropClass = (key: string) => (over?.key === key ? ` dnd-${over.at}` : '') + (dragging.includes(key) ? ' dragging' : '');
  /** over a row: tell where the drop would go (undefined: nowhere) and take the drop */
  const target = (key: string, before: (at: 'before' | 'after') => string | null | undefined, ok: (d: Drag) => boolean, drop: (d: Drag, before: string | null) => void) => ({
    onDragOver: (e: React.DragEvent) => {
      const d = drag.current;
      if (!d || !ok(d)) return;
      const at = halfOf(e);
      if (before(at) === undefined) { setOver((o) => (o?.key === key ? null : o)); return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver((o) => (o && o.key === key && o.at === at ? o : { key, at }));
    },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver((o) => (o?.key === key ? null : o)); },
    onDrop: (e: React.DragEvent) => {
      const d = drag.current;
      if (!d || !ok(d)) return;
      const b = before(halfOf(e));
      e.preventDefault();
      end();
      if (b !== undefined) drop(d, b);
    },
  });
  /** where a drop on a chapter or scene row lands, as "before this node" (null: the end); undefined when it would change nothing or is not allowed */
  const nodeBefore = (n: TNode, isOpen: boolean, at: 'before' | 'after'): string | null | undefined => {
    const d = drag.current;
    if (!d || d.kind !== 'node') return undefined;
    const ids = new Set(d.ids);
    let b: string | null;
    if (at === 'before') b = n.row.id;
    else if (n.kids.length && isOpen) b = n.kids[0].row.id;
    else b = p.rows[n.idx + flat(n).length]?.id ?? null;
    if (ids.has(n.row.id) || (b !== null && ids.has(b))) return undefined;
    if (b === p.rows[0]?.id && p.rows[0].kind === 'preface') return undefined; // the text before the first heading stays first
    // the block already stands there?
    const at0 = p.rows.findIndex((r) => r.id === d.ids[0]);
    const to = b === null ? p.rows.length : p.rows.findIndex((r) => r.id === b);
    if (at0 >= 0 && to >= at0 && to <= at0 + d.ids.length) return undefined;
    return b;
  };
  /** the same for the rows of a list (cast, locations, notes): before the next one of the list */
  const listBefore = (list: { id: string }[], id: string, self: string, at: 'before' | 'after'): string | null | undefined => {
    const i = list.findIndex((x) => x.id === id), d = list.findIndex((x) => x.id === self);
    if (i < 0 || d < 0 || i === d) return undefined;
    const b = at === 'before' ? list[i].id : list[i + 1]?.id ?? null;
    return b === (list[d + 1]?.id ?? null) ? undefined : b;
  };
  // a chapter in the scope: the story shows only its rows, the cast and the locations only what is written in it
  const sc = p.scope;
  const inScope = sc.ids ? new Set(sc.ids) : null;
  const scoped = (n: TNode): TNode[] => (!inScope ? [n] : inScope.has(n.row.id) ? [n] : n.kids.flatMap(scoped));
  const shownTree = inScope ? tree.flatMap(scoped) : tree;
  const used = (e: Entity) => (sc.use ? sc.use.get(e.id) ?? 0 : p.use.get(e.id) ?? 0);
  const cast = p.registry.filter((e) => e.kind === 'character' && (!sc.use || used(e) > 0));
  const places = p.registry.filter((e) => e.kind === 'place' && (!sc.use || used(e) > 0));

  /** a group's head: click folds it; with `open` the arrow folds and the name opens the group's page */
  const sec = (id: string, title: string, n: number, extra?: React.ReactNode, tip?: string, open?: { on: boolean; go: () => void }) => (
    <div className={`sc-sec sc-sec-t ${open?.on ? 'on' : ''}`} onClick={() => (open ? open.go() : toggle(`sec:${id}`))} title={tip}>
      <button className="sc-sec-tw" onClick={(e) => { e.stopPropagation(); toggle(`sec:${id}`); }} title={shut.includes(`sec:${id}`) ? 'unfold' : 'fold'} tabIndex={-1}>{shut.includes(`sec:${id}`) ? <L.ChevronRight /> : <L.ChevronDown />}</button>
      <span>{title}</span><small>{n || ''}</small>
      <span className="sc-grow" />
      {extra}
    </div>
  );

  const rowView = (n: TNode, depth: number): React.ReactNode => {
    const r = n.row;
    const isOpen = !shut.includes(r.id);
    // the estimated start (and for a chapter its length), when the time column is on and the nodes agree
    const lay = p.timeOn && p.times && p.times.scenes.length === p.rows.length ? p.times.scenes[n.idx] : undefined;
    const span = lay && r.kind === 'chapter' ? chapterSpans(p.times!).find((c) => c.node === lay.scene.node) : undefined;
    const inside = !isOpen && has(n, p.active) && r.id !== p.active;
    return (
      <React.Fragment key={r.id}>
        <div className={`sc-o-row k-${r.kind} ${r.id === p.active ? 'on' : ''} ${inside ? 'inside' : ''} ${p.shown.includes(r.id) ? 'shown' : ''}${dropClass(r.id)}`}
          draggable={r.kind !== 'preface' && p.editing !== `n:${r.id}`}
          onDragStart={(e) => begin({ kind: 'node', ids: flat(n).map((x) => x.row.id) }, flat(n).map((x) => x.row.id), e, r.title)} onDragEnd={end}
          {...target(r.id, (at) => nodeBefore(n, isOpen, at), (d) => d.kind === 'node', (d, b) => d.kind === 'node' && p.reorderNodes(d.ids, b))}
          onDoubleClick={() => r.kind !== 'preface' && p.setEditing(`n:${r.id}`)} title={r.kind === 'preface' ? undefined : 'double-click to rename'}
          style={{ ['--sc' as string]: r.place !== undefined ? p.colorOfPlace(r.place) : 'var(--fg-dim)', paddingLeft: 6 + depth * 12 }} onClick={() => p.go(p.startOf(r.id))}>
          {n.kids.length
            ? <button className="sc-o-tw" onClick={(e) => { e.stopPropagation(); toggle(r.id); }} onDoubleClick={(e) => e.stopPropagation()} title={isOpen ? 'fold' : 'unfold'}>{isOpen ? <L.ChevronDown /> : <L.ChevronRight />}</button>
            : <span className="sc-o-tw" />}
          <i className="sc-o-tick" style={{ height: Math.max(8, Math.min(40, 8 + (r.len / p.total) * 160)) }} />
          {p.editing === `n:${r.id}` ? <InlineEdit value={r.heading} onCommit={(t) => { p.renameNode(r.id, t); p.done(); }} onCancel={p.done} /> : <span className="sc-o-t">{r.title}</span>}
          {!isOpen && n.kids.length ? <small className="sc-o-n" title="scenes inside">{count(n)}</small> : null}
          {lay && (span ? span.end - span.start : lay.dur) ? <small className="sc-o-time" title={span ? `starts at ${clock(span.start)}, lasts about ${clock(span.end - span.start)}` : `starts at ${clock(lay.start)}, lasts about ${clock(lay.dur)}`}>{clock(span ? span.end - span.start : lay.dur)}</small> : null}
        </div>
        {isOpen ? n.kids.map((k) => rowView(k, depth + 1)) : null}
      </React.Fragment>
    );
  };

  const entityRow = (list: Entity[]) => (e: Entity) => {
    const n = used(e);
    const on = p.open?.t === 'entity' && p.open.id === e.id;
    return (
      <div key={e.id} className={`sc-o-ent ${n ? '' : 'unused'} ${on ? 'on' : ''}${dropClass(e.id)}`} draggable
        onDragStart={(ev) => begin({ kind: 'ent', id: e.id, ek: e.kind }, [e.id], ev, e.name)} onDragEnd={end}
        {...target(e.id, (at) => { const d = drag.current; return d?.kind === 'ent' ? listBefore(list, e.id, d.id, at) : undefined; }, (d) => d.kind === 'ent' && d.ek === e.kind, (d, b) => d.kind === 'ent' && p.reorderEntity(d.id, b))}
        onClick={() => p.openPage({ t: 'entity', id: e.id })}
        title={`${e.name}${e.label ? ` — ${e.label}` : ''}${e.aliases.length ? ` · also written: ${e.aliases.join(', ')}` : ''}${n ? '' : ' · not in the text now'}${e.md ? ` · ${gist(e.md)}` : ''} (click to open its page)`}>
        <i style={{ background: entityColor(e) }} />
        <span className="sc-o-en">{e.label || e.name}</span>
        {e.label ? <small className="sc-o-sub">{e.name}</small> : null}
        {e.md || e.board ? <L.FileText className="sc-o-has" /> : null}
        <small>{n || ''}</small>
        {!n ? <button className="sc-o-x" title="remove it from the list (nothing in the text names it)" onClick={(ev) => { ev.stopPropagation(); p.removeEntity(e.id); }}><L.X /></button> : null}
      </div>
    );
  };

  return (
    <>
      <div className="sc-o-scope">
        <L.Crosshair />
        <select value={sc.value} onChange={(e) => sc.set(e.target.value)} title="what the outline lists: the whole script, or one chapter with its scenes, the characters speaking in it and the places it happens in">
          <option value="">Script</option>
          {sc.options.map((o) => <option key={o.id} value={o.id}>{`${'\u00a0\u00a0'.repeat(o.level)}${o.title}`}</option>)}
        </select>
      </div>
      {sec('story', 'Story', (inScope ? p.rows.filter((r) => inScope.has(r.id)) : p.rows).filter((r) => r.kind === 'scene').length, null, 'chapters and their scenes — click for the index: every chapter and scene with its start and length', { on: p.indexOn, go: p.openIndex })}
      {shut.includes('sec:story') ? null : shownTree.map((n) => rowView(n, 0))}
      {sec('cast', 'Cast', cast.length, null, 'characters, registered as you leave the line — click one to open its page')}
      {shut.includes('sec:cast') ? null : cast.map(entityRow(cast))}
      {sec('places', 'Locations', places.length, null, 'places, from the scene headings — click one to open its page')}
      {shut.includes('sec:places') ? null : places.map(entityRow(places))}
      {sec('notes', 'Notes', p.pages.length, <button className="sc-sec-b" onClick={(e) => { e.stopPropagation(); p.addPage(); }} title="a new note: a free page in markdown, with a board"><L.Plus /></button>, 'free pages: ideas, research, themes — each in markdown, with a board')}
      {shut.includes('sec:notes') ? null : p.pages.length ? p.pages.map((g) => (
        <div key={g.id} className={`sc-o-ent sc-o-pg ${p.open?.t === 'page' && p.open.id === g.id ? 'on' : ''}${dropClass(g.id)}`} draggable
          onDragStart={(ev) => begin({ kind: 'page', id: g.id }, [g.id], ev, g.title)} onDragEnd={end}
          {...target(g.id, (at) => { const d = drag.current; return d?.kind === 'page' ? listBefore(p.pages, g.id, d.id, at) : undefined; }, (d) => d.kind === 'page', (d, b) => d.kind === 'page' && p.reorderPage(d.id, b))}
          onClick={() => p.openPage({ t: 'page', id: g.id })} title={g.md ? gist(g.md) : 'an empty note'}>
          <L.StickyNote className="sc-o-ico" />
          <span className="sc-o-en">{g.title || 'Untitled'}</span>
          {g.md || g.board ? <L.FileText className="sc-o-has" /> : null}
        </div>
      )) : <div className="sc-o-none">none yet — + adds one</div>}
      <div className="sc-sec">Links <button className="sc-sec-b" onClick={p.onLinks} title="the words tied to cards">{p.linksCount} <L.ChevronRight /></button></div>
    </>
  );
};
