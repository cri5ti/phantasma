// A tree to pick from, with a search box, for dropdowns (the Storyboard's scene picker, the timeline switcher…).
// The focus stays in the search box: typing filters the tree (every word must match; the matches stand out, the
// branches leading to them open, the rows only on the way to a match are dimmed), ↑ ↓ PgUp PgDn Home End move,
// → opens a branch (or steps into an open one), ← closes it (or steps out to its parent), Shift → / Shift ← open /
// close them all, Enter picks, Esc clears the search and then closes. What is folded is remembered under `storeKey`.
import * as L from 'lucide-react';
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isTyping, lsGet, lsSet } from './feViews';

export interface TreeItem {
  /** unique among its siblings (the same item may stand under several parents) */
  id: string;
  label: string;
  /** more text the search looks in (not shown) */
  keywords?: string;
  icon?: React.ReactNode;
  title?: string;
  /** dim text at the right (a duration) */
  hint?: React.ReactNode;
  /** small buttons at the right: their clicks stopPropagation, or the row is picked too */
  actions?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  children?: TreeItem[];
  /** shown in place of the row (an inline rename box): not picked by a click, its keys are its own */
  replace?: React.ReactNode;
}

/** a row's key: the ids from the root down, so an item under two parents is two rows */
const SEP = '\u0001';
const keyOf = (parent: string | null, id: string) => (parent === null ? id : parent + SEP + id);
const parentOf = (key: string) => { const i = key.lastIndexOf(SEP); return i < 0 ? null : key.slice(0, i); };

interface Node {
  item: TreeItem;
  key: string;
  depth: number;
  kids: Node[];
  /** the search: it matches */
  hit: boolean;
  /** the search: shown only for a match under it */
  dim: boolean;
  /** the search: open unless flipped (a match is under it) */
  auto: boolean;
}

const words = (q: string) => q.trim().toLowerCase().split(/\s+/).filter(Boolean);
const hits = (it: TreeItem, ws: string[]) => { const s = `${it.label} ${it.keywords ?? ''}`.toLowerCase(); return ws.every((w) => s.includes(w)); };

/** the tree as shown for search words `ws`: a branch with matches under it keeps only those; a match with none
 *  under it keeps all its children (folded); the rest goes */
function build(items: TreeItem[], ws: string[], parent: string | null = null, depth = 0, all = !ws.length): Node[] {
  const out: Node[] = [];
  for (const item of items) {
    const key = keyOf(parent, item.id);
    const hit = !all && hits(item, ws);
    if (all) { out.push({ item, key, depth, kids: build(item.children ?? [], ws, key, depth + 1, true), hit: false, dim: false, auto: false }); continue; }
    const kids = build(item.children ?? [], ws, key, depth + 1, false);
    if (kids.length) out.push({ item, key, depth, kids, hit, dim: !hit, auto: true });
    else if (hit) out.push({ item, key, depth, kids: build(item.children ?? [], ws, key, depth + 1, true), hit, dim: false, auto: false });
  }
  return out;
}
const walk = (ns: Node[], f: (n: Node) => void) => { for (const n of ns) { f(n); walk(n.kids, f); } };
/** the key of the first row of item `id` */
function keyOfId(items: TreeItem[], id: string, parent: string | null = null): string | null {
  for (const it of items) {
    const k = keyOf(parent, it.id);
    if (it.id === id) return k;
    const sub = keyOfId(it.children ?? [], id, k);
    if (sub) return sub;
  }
  return null;
}
const ancestors = (key: string) => { const out: string[] = []; for (let p = parentOf(key); p !== null; p = parentOf(p)) out.push(p); return out; };

/** the label with the search words marked */
function marked(label: string, ws: string[]): React.ReactNode {
  if (!ws.length) return label;
  const low = label.toLowerCase();
  const on = new Array<boolean>(label.length).fill(false);
  for (const w of ws) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) on.fill(true, i, i + w.length);
  const parts: React.ReactNode[] = [];
  for (let i = 0; i < label.length;) {
    let j = i;
    while (j < label.length && on[j] === on[i]) j++;
    parts.push(on[i] ? <mark key={i}>{label.slice(i, j)}</mark> : label.slice(i, j));
    i = j;
  }
  return parts;
}

const PAGE = 10;

export const TreePick: React.FC<{
  items: TreeItem[];
  /** the id of the current choice: marked, and where the keys start (its branch is opened) */
  value?: string | null;
  onPick: (item: TreeItem) => void;
  /** Esc with nothing in the search box (leave it out where the host closes on Esc itself) */
  onClose?: () => void;
  /** remember the folded branches (in localStorage, under this name) */
  storeKey?: string;
  placeholder?: string;
  /** a check mark in front of the current choice */
  check?: boolean;
  /** what the list is, for screen readers */
  label?: string;
  className?: string;
}> = ({ items, value, onPick, onClose, storeKey, placeholder = 'Search…', check, label, className }) => {
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const ws = useMemo(() => words(query), [query]);
  const lsKey = storeKey ? `mv.treepick.${storeKey}` : null;
  const startKey = useMemo(() => (value != null ? keyOfId(items, value) : null), []); // eslint-disable-line react-hooks/exhaustive-deps
  // folded branches (no search), with the current choice's branch opened
  const [folded, setFolded] = useState<Set<string>>(() => {
    let s: string[] = [];
    try { s = lsKey ? JSON.parse(lsGet(lsKey) ?? '[]') : []; } catch { /* a bad value: nothing folded */ }
    const set = new Set(Array.isArray(s) ? s.filter((x) => typeof x === 'string') : []);
    if (startKey) for (const a of ancestors(startKey)) set.delete(a);
    return set;
  });
  const fold = (next: Set<string>) => { setFolded(next); if (lsKey) lsSet(lsKey, JSON.stringify([...next])); };
  // while searching: the branches folded / opened against what the search would do (forgotten when it changes)
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  const tree = useMemo(() => build(items, ws), [items, ws]);
  const isOpen = (n: Node) => n.kids.length > 0 && (ws.length ? n.auto !== flipped.has(n.key) : !folded.has(n.key));
  const rows = useMemo(() => {
    const out: Node[] = [];
    const add = (ns: Node[]) => { for (const n of ns) { out.push(n); if (isOpen(n)) add(n.kids); } };
    add(tree);
    return out;
  }, [tree, folded, flipped]); // eslint-disable-line react-hooks/exhaustive-deps

  const [active, setActive] = useState<string | null>(startKey);
  // the active row, or (folded away) its nearest ancestor that shows, or the first row
  const at = useMemo(() => {
    for (let k: string | null = active; k !== null; k = parentOf(k)) { const i = rows.findIndex((r) => r.key === k); if (i >= 0) return i; }
    return rows.length ? 0 : -1;
  }, [rows, active]);
  const cur = at >= 0 ? rows[at] : null;

  const setOpen = (n: Node, open: boolean) => {
    if (ws.length) { const s = new Set(flipped); if (open !== n.auto) s.add(n.key); else s.delete(n.key); setFlipped(s); return; }
    const s = new Set(folded);
    if (open) s.delete(n.key); else s.add(n.key);
    fold(s);
  };
  const setAll = (open: boolean) => {
    const branches: Node[] = [];
    walk(tree, (n) => { if (n.kids.length) branches.push(n); });
    if (ws.length) setFlipped(new Set(branches.filter((n) => open !== n.auto).map((n) => n.key)));
    else fold(open ? new Set() : new Set(branches.map((n) => n.key)));
  };
  const search = (q: string) => {
    setQuery(q);
    setFlipped(new Set());
    // the first match is where Enter goes; the search emptied, back to the current choice
    const w = words(q);
    if (!w.length) { setActive(startKey ?? active); return; }
    let first: string | null = null;
    walk(build(items, w), (n) => { if (first === null && n.hit && !n.item.disabled) first = n.key; });
    setActive(first);
  };

  // the active row in view (the current choice in the middle at first, and again when the list is cut shorter: a
  // dropdown fitting the room under its button)
  const reveal = (how: 'center' | 'nearest' | 'hidden') => {
    const box = list.current, el = at >= 0 ? document.getElementById(`${uid}-${at}`) : null;
    if (!box || !el) return;
    const above = el.offsetTop < box.scrollTop, below = el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight;
    if (how === 'center' || (how === 'hidden' && (above || below))) box.scrollTop = el.offsetTop - (box.clientHeight - el.offsetHeight) / 2;
    else if (above) box.scrollTop = el.offsetTop;
    else if (below) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
  };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const placed = useRef(false);
  useLayoutEffect(() => { reveal(placed.current ? 'nearest' : 'center'); placed.current = true; }, [at, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    let h = box.clientHeight;
    const watch = new ResizeObserver(() => { if (box.clientHeight !== h) { h = box.clientHeight; revealRef.current('hidden'); } });
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  // the focus lost to the page (a rename box closed): back to the search box, so typing still searches
  useEffect(() => { const a = document.activeElement; if (!a || a === document.body) input.current?.focus({ preventScroll: true }); });

  // Esc: the search box empties first, then the picker closes. Captured on the window, and registered before the host's
  // own dismiss (a child's effects run first), so it can keep the host from closing while there is a search to clear.
  const esc = useRef({ query, onClose });
  esc.current = { query, onClose };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const t = e.target as HTMLElement | null;
      if (t && t !== input.current && isTyping(t)) return; // a rename box handles its own Esc
      const { query: q, onClose: close } = esc.current;
      if (q) { e.preventDefault(); e.stopImmediatePropagation(); setQuery(''); setFlipped(new Set()); return; }
      if (close) { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const go = (i: number) => { if (rows.length) setActive(rows[Math.max(0, Math.min(rows.length - 1, i))].key); };
  const take = (n: Node | null) => { if (n && !n.item.disabled) onPick(n.item); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t !== input.current && isTyping(t)) return; // a rename box keeps its keys
    e.stopPropagation(); // the picker's keys are its own (no shortcuts of the stage under it)
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'PageDown' || k === 'PageUp' || k === 'Home' || k === 'End') {
      e.preventDefault();
      go(k === 'ArrowDown' ? at + 1 : k === 'ArrowUp' ? at - 1 : k === 'PageDown' ? at + PAGE : k === 'PageUp' ? at - PAGE : k === 'Home' ? 0 : rows.length - 1);
    } else if (k === 'ArrowRight' || k === 'ArrowLeft') {
      e.preventDefault();
      if (e.shiftKey) { setAll(k === 'ArrowRight'); return; }
      if (!cur) return;
      const open = isOpen(cur);
      if (k === 'ArrowRight') { if (cur.kids.length) { if (!open) setOpen(cur, true); else go(at + 1); } }
      else if (open) setOpen(cur, false);
      else { const p = parentOf(cur.key); if (p !== null) setActive(p); }
    } else if (k === 'Enter') {
      e.preventDefault();
      take(cur);
    } else if (t !== input.current && k.length === 1 && !e.altKey) {
      input.current?.focus(); // typing anywhere in the picker searches
    }
  };

  const ind = (n: Node) => ({ paddingLeft: 4 + n.depth * 14 });
  return (
    <div className={`tpick ${className ?? ''}`} onKeyDown={onKeyDown}
      // (presses keep the focus in the search box: a row button would take it, and the stage's shortcuts with it)
      onMouseDown={(e) => { if (!isTyping(e.target)) e.preventDefault(); }}>
      <input ref={input} className="tpick-search" autoFocus value={query} placeholder={placeholder} spellCheck={false} autoComplete="off"
        role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${uid}-${at}` : undefined}
        title="type to search · ↑ ↓ move · → open · ← close (Shift: all) · Enter pick · Esc clear / close"
        onChange={(e) => search(e.target.value)} />
      <div className="tpick-list" ref={list} id={`${uid}-list`} role="tree" aria-label={label}>
        {rows.map((n, i) => {
          if (n.item.replace) return <div key={n.key} id={`${uid}-${i}`} className="tpick-row tpick-replace" style={ind(n)} role="treeitem" aria-level={n.depth + 1}>{n.item.replace}</div>;
          const open = isOpen(n);
          const on = value != null && n.item.id === value;
          return (
            <div key={n.key} id={`${uid}-${i}`} role="treeitem" aria-level={n.depth + 1} aria-expanded={n.kids.length ? open : undefined} aria-selected={on} aria-disabled={n.item.disabled || undefined}
              className={`tpick-row ${i === at ? 'act' : ''} ${on ? 'on' : ''} ${n.dim ? 'dim' : ''} ${n.item.disabled ? 'off' : ''} ${n.item.className ?? ''}`}
              style={ind(n)} title={n.item.title}
              onMouseMove={() => { if (i !== at) setActive(n.key); }}
              onClick={() => take(n)}>
              {n.kids.length ? (
                <span className={`tpick-tw ${open ? 'open' : ''}`} title={open ? 'fold (←)' : 'open (→)'}
                  onClick={(e) => { e.stopPropagation(); setActive(n.key); setOpen(n, !open); }}><L.ChevronRight /></span>
              ) : <span className="tpick-tw" />}
              {check ? <L.Check className="tpick-chk" /> : null}
              {n.item.icon ? <span className="tpick-ico">{n.item.icon}</span> : null}
              <span className="tpick-label">{marked(n.item.label, n.hit ? ws : [])}</span>
              {n.item.hint != null ? <i className="tpick-hint">{n.item.hint}</i> : null}
              {n.item.actions ? <span className="tpick-acts">{n.item.actions}</span> : null}
            </div>
          );
        })}
        {!rows.length ? <div className="tpick-empty">{ws.length ? 'Nothing matches.' : 'Nothing here.'}</div> : null}
      </div>
    </div>
  );
};
