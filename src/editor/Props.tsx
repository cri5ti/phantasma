// The building blocks of the properties panel: collapsible groups, selectable property rows, the search header, the
// editable item name, the panel's own keys and the scroll position that survives a change of selection.
//   click a row        it becomes the current property
//   ↑ ↓                previous / next property        ← →  change its value (Shift ×10)
//   ⌘ / Ctrl + ← →     previous / next keyframe of it  Enter  into its field · Esc  let it go
//   ⌘ / Ctrl-click     its name: add / remove it       Shift-click  the range up to it (copy: propClipboard.ts)
// The arrows belong to the current property while the last press was inside the panel; after a press elsewhere they
// drive the timeline again (⌘ ← → keeps working on the current property).
import * as L from 'lucide-react';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { isTyping } from './feViews';
import { insp, isFiltering, matches, pickNext, useFiltering, useInsp } from './insp';
import { clampFrom, NumBox, NumControl } from './Slider';
import { store, outNow } from './store';

// ---- groups ---------------------------------------------------------------------------------------------

const SectionCtx = createContext('');

/** a collapsible group; open or closed is remembered by `id` for every selection. While filtering all groups are open. */
export const Section: React.FC<{ title: string; id?: string; icon?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; right?: React.ReactNode }> = ({ title, id = title, icon, children, defaultOpen = true, right }) => {
  const stored = useInsp((s) => s.open[id]);
  const filtering = useFiltering();
  const open = filtering || (stored ?? defaultOpen);
  return (
    <div className={`isec ${open ? 'open' : ''}`}>
      <div className="isec-h" data-anchor={`s:${id}`} onClick={() => { if (!filtering) insp.setOpen(id, !open); }}>
        <span>{open ? <L.ChevronDown /> : <L.ChevronRight />} {icon} {title}</span>
        <span onClick={(e) => e.stopPropagation()}>{right}</span>
      </div>
      {open ? <SectionCtx.Provider value={title}><div className="isec-b">{children}</div></SectionCtx.Provider> : null}
    </div>
  );
};

// ---- property rows --------------------------------------------------------------------------------------

export interface RowApi {
  /** ← → on the current property: one step in `dir` (mult: 10 with Shift) */
  nudge?: (dir: 1 | -1, mult: number) => void;
  /** keyframe times (s) */
  keys?: number[];
}
const rows = new Map<string, React.MutableRefObject<RowApi>>();

/** the clip whose properties the rows inside are: they can be Ctrl / ⌘ / Shift selected and copied */
export const PickScope = createContext('');
/** a clip's own settings, params, mask and effect rows (not its track: that is where it is, not how it looks) */
const copyable = (id: string) => /^(p|l|m\d+|fx|sfx|tfx|dfx)\./.test(id) && id !== 'l.track';
/** rows a Shift range can take together: a clip's, or those of the audio track it is on */
const family = (id: string) => /^(tfx|dfx)\./.exec(id)?.[1] ?? 'clip';

/** rows outside the properties panel (the DAW's side): its search doesn't hide them */
export const Unfiltered = createContext(false);

/** which rows (by id) are read-only here: what a clip's template sets (templateActions.ts). undefined: none */
export const LockCtx = createContext<((id: string) => boolean) | undefined>(undefined);
export const useLocked = (id: string) => !!useContext(LockCtx)?.(id);

/** is the property row there for this selection (not filtered out or folded away)? */
export const hasRow = (id: string) => rows.has(id);

/** a press on a row: it becomes the current one; with a modifier, on its name, it joins the selection */
function pressRow(e: React.MouseEvent<HTMLElement>, id: string, layer: string) {
  const toggle = e.metaKey || e.ctrlKey, range = e.shiftKey;
  if (e.button !== 0) return;
  const onName = !(e.target as HTMLElement).closest('.control, .kf, .mods, button, input, select, textarea');
  if (!(toggle || range) || !onName || !layer || !copyable(id)) return insp.set({ current: id, armed: true, pick: null });
  e.preventDefault(); // no text selection
  window.getSelection()?.removeAllRanges();
  (document.activeElement as HTMLElement | null)?.blur(); // Ctrl+C / V must not stay in a field
  const list = shownRows(e.currentTarget.closest('.insp, .dw-side')).map((el) => el.dataset.prop!).filter((x) => copyable(x) && family(x) === family(id));
  const { current, pick: was } = insp.state;
  const pick = pickNext(was, layer, 'prop', id, list, { toggle, range }, current);
  insp.set({ armed: true, pick, current: pick?.ids.includes(id) ? id : pick?.ids[pick.ids.length - 1] ?? null });
}

/** does the row pass the search and the keyframed-only filter? */
export function useShown(label: string, keys: number[] | undefined, search = ''): boolean {
  const section = useContext(SectionCtx);
  const free = useContext(Unfiltered);
  return useInsp((s) => free || (!s.keyed || !!keys?.length) && (!s.query.trim() || matches(s.query, label, search, section)));
}

export interface PropProps extends RowApi {
  /** the same for the same property of every selection: "p.opacity", "l.start" … */
  id: string;
  label: string;
  hint?: string;
  /** more words the search finds the row by */
  search?: string;
  className?: string;
  /** the right column (keyframe buttons) */
  side?: React.ReactNode;
  /** a small button after the name */
  tag?: React.ReactNode;
  /** the control takes the right column too */
  wide?: boolean;
  /** below the row, full width */
  extra?: React.ReactNode;
  children?: React.ReactNode;
}

export const Prop: React.FC<PropProps> = (p) => (useShown(p.label, p.keys, p.search) ? <Row {...p} /> : null);

const Row: React.FC<PropProps> = ({ id, label, hint, className = '', side, wide, extra, children, nudge, keys, tag }) => {
  const cur = useInsp((s) => s.current === id);
  const armed = useInsp((s) => s.current === id && s.armed);
  const layer = useContext(PickScope);
  const locked = useLocked(id);
  const picked = useInsp((s) => s.pick?.kind === 'prop' && s.pick.layer === layer && s.pick.ids.includes(id));
  const api = useRef<RowApi>({});
  api.current = { nudge: locked ? undefined : nudge, keys };
  useEffect(() => {
    rows.set(id, api);
    return () => { if (rows.get(id) === api) rows.delete(id); };
  }, [id]);
  return (
    <div className={`field iprop ${wide ? 'wide' : ''} ${cur ? 'cur' : ''} ${armed ? 'armed' : ''} ${picked ? 'picked' : ''} ${locked ? 'ro' : ''} ${className}`} data-prop={id} data-anchor={`p:${id}`}
      onMouseDownCapture={(e) => pressRow(e, id, layer)}
      onContextMenu={(e) => { if (e.ctrlKey) e.preventDefault(); /* macOS: Ctrl-click */ }}>
      {/* htmlFor="": a label otherwise passes a click on the name to the first button inside it (the graph one) */}
      {tag ? <label className="tagged" htmlFor="" title={hint}><span>{label}</span>{tag}</label> : <label title={hint}>{label}</label>}
      <div className="control" inert={locked}>{children}</div>
      {wide ? null : <div className="kf">{side}</div>}
      {extra ? locked ? <div inert>{extra}</div> : extra : null}
    </div>
  );
};

/** the key before / after the playhead. Compared in frames: the player lands on whole frames, keys need not. */
export function keyBeside(keys: number[], t: number, dir: 1 | -1): number | undefined {
  const fps = outNow().fps, now = Math.round(t * fps);
  return dir > 0 ? keys.find((k) => Math.round(k * fps) > now) : [...keys].reverse().find((k) => Math.round(k * fps) < now);
}

/** a step of the arrow keys */
export const stepped = (v: number, d: number, min?: number, max?: number) => clampFrom(+(v + d).toFixed(6), v, min, max);

/** the option before / after the current one */
export function neighbour<T>(list: T[], cur: T, dir: 1 | -1): T | undefined {
  const i = list.indexOf(cur);
  const j = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + dir));
  return j === i ? undefined : list[j];
}

type Base = Pick<PropProps, 'id' | 'label' | 'hint' | 'search' | 'extra' | 'className'>;

export const NumProp: React.FC<Base & {
  value: number; step: number; min?: number; max?: number; onChange: (v: number) => void; text?: string; disabled?: boolean;
  /** with a slider (needs min and max) */
  slider?: boolean;
  /** drag speed, value per px (default: one step) */
  perPx?: number;
  /** more controls, left of the number */
  more?: React.ReactNode;
}> = ({ value, step, min, max, onChange, text, disabled, slider, perPx, more, ...row }) => (
  <Prop {...row} nudge={disabled ? undefined : (dir, mult) => onChange(stepped(value, dir * step * mult, min, max))}>
    {slider && min !== undefined && max !== undefined
      ? <NumControl value={value} text={text} step={step} min={min} max={max} onChange={onChange} disabled={disabled} />
      : <div className="ip-numctl bare">{more}<NumBox value={value} text={text} step={step} min={min} max={max} perPx={perPx} onChange={onChange} disabled={disabled} /></div>}
  </Prop>
);

export const SelectProp: React.FC<Base & { value: string; options: [string, string][]; onChange: (v: string) => void; disabled?: boolean }> = ({ value, options, onChange, disabled, ...row }) => (
  <Prop {...row} wide nudge={disabled ? undefined : (dir) => { const v = neighbour(options.map((o) => o[0]), value, dir); if (v !== undefined) onChange(v); }}>
    <select value={value} disabled={disabled} onChange={(e) => { e.target.blur(); onChange(e.target.value); }}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  </Prop>
);

export const BoolProp: React.FC<Base & { value: boolean; onChange: (v: boolean) => void }> = ({ value, onChange, ...row }) => (
  <Prop {...row} wide nudge={(dir) => { if (value !== dir > 0) onChange(dir > 0); }}>
    <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
  </Prop>
);

/** a row that is shown, not edited, or whose control has no steps */
export const PlainProp: React.FC<Base & { children: React.ReactNode }> = ({ children, ...row }) => <Prop {...row} wide>{children}</Prop>;

// ---- header, item name ----------------------------------------------------------------------------------

const shownRows = (root: ParentNode | null) => [...(root?.querySelectorAll<HTMLElement>('.iprop') ?? [])].filter((el) => el.getClientRects().length > 0);
function goTo(el: HTMLElement) {
  insp.set({ current: el.dataset.prop!, armed: true, pick: null });
  el.scrollIntoView({ block: 'nearest' });
}

export const InspHead: React.FC = () => {
  const query = useInsp((s) => s.query);
  const keyed = useInsp((s) => s.keyed);
  return (
    <div className="insp-head">
      <div className="insp-search">
        <L.Search />
        <input value={query} placeholder="Search properties…" spellCheck={false}
          onChange={(e) => insp.set({ query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); if (query) insp.set({ query: '' }); else e.currentTarget.blur(); }
            else if (e.key === 'Enter' || e.key === 'ArrowDown') {
              const first = shownRows(e.currentTarget.closest('.insp'))[0];
              if (first) { e.preventDefault(); e.currentTarget.blur(); goTo(first); }
            }
          }} />
        {query ? <button onClick={() => insp.set({ query: '' })} title="clear (Esc)"><L.X /></button> : null}
      </div>
      <button className={`insp-keyed ${keyed ? 'on' : ''}`} onClick={() => insp.set({ keyed: !keyed })} aria-pressed={keyed}
        title={keyed ? 'showing keyframed properties only — click for all' : 'show keyframed properties only'}><L.Diamond /></button>
    </div>
  );
};

/** a name shown as text; click to edit it in place (applies as typed, Enter / click away ends, Esc restores) */
export const EditName: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const [editing, setEditing] = useState(false);
  const before = useRef(value);
  if (!editing) {
    return (
      <button className="ip-name" title="click to rename" onClick={() => { before.current = value; setEditing(true); }}>
        <span>{value || '—'}</span><L.Pencil />
      </button>
    );
  }
  return (
    <input className="ip-name-in" autoFocus value={value} spellCheck={false}
      onFocus={(e) => e.target.select()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => { if (!value.trim()) onChange(before.current); setEditing(false); }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.stopPropagation();
        if (e.key === 'Escape') onChange(before.current);
        e.currentTarget.blur();
      }} />
  );
};

// ---- the panel's keys -----------------------------------------------------------------------------------

export function useInspKeys(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const press = (e: MouseEvent) => insp.set({ armed: !!root.current?.contains(e.target as Node) });
    const key = (e: KeyboardEvent) => {
      if ((window as any).__mvModalKeys || store.state.mode !== 'edit' || isTyping(e.target) || document.querySelector('.hist-host, .mpick-pop, .ease-menu, .pick-pop')) return;
      if ((e.target as HTMLElement | null)?.closest?.('.cw-disc')) return; // a colour wheel in focus has the arrows
      const { current, armed, pick } = insp.state;
      if (e.key === 'Escape' && armed && pick) { e.preventDefault(); e.stopPropagation(); insp.set({ current: null, pick: null }); return; }
      if (!current) return;
      const row = rows.get(current)?.current; // absent: this selection doesn't have the property (or it's folded away)
      const side = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const take = () => { e.preventDefault(); e.stopPropagation(); };
      if (side && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        if (!row) return;
        take(); // also keeps ⌘← from being the browser's "back"
        const k = keyBeside(row.keys ?? [], store.time, side);
        if (k !== undefined) store.seek(k);
        return;
      }
      if (!armed || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey) {
        const list = shownRows(root.current);
        if (!list.length) return;
        take();
        const i = list.findIndex((el) => el.dataset.prop === current);
        goTo(list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]);
        return;
      }
      if (!row) return;
      if (side) { take(); row.nudge?.(side, e.shiftKey ? 10 : 1); return; }
      if (e.key === 'Escape') { take(); insp.set({ current: null }); return; }
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        const el = shownRows(root.current).find((x) => x.dataset.prop === current)?.querySelector<HTMLElement>('.control :is(input, textarea, select, button)');
        if (!el) return;
        take();
        el.focus();
        if (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'color') el.select();
        else if (el.matches('.mpick-btn, .ease-field')) el.click();
      }
    };
    window.addEventListener('mousedown', press, true);
    window.addEventListener('keydown', key, true); // ahead of the editor's shortcuts (← → step frames there)
    return () => { window.removeEventListener('mousedown', press, true); window.removeEventListener('keydown', key, true); };
  }, []);
}

// ---- scroll position ------------------------------------------------------------------------------------

/** where a kind of panel was scrolled to: the position, and the rows / group titles then in view with their offsets */
interface Spot { top: number; anchors: [string, number][] }
const spots = new Map<string, Spot>();

interface ScrollProps {
  /** panels of one kind (every clip's, say) share a position */
  kind: string;
  /** what is selected */
  sig: string;
  filtering: boolean;
  children: React.ReactNode;
}

/**
 * The panel's scroll container. A change of selection keeps the view where it was: the current property (or the first
 * row / group in view) stays at the same height, whatever is above it in the new panel.
 */
class Scroller extends React.Component<ScrollProps & { box: React.RefObject<HTMLDivElement | null> }> {
  /** the position we set ourselves: still there = the user hasn't scrolled, so the remembered spot stands */
  private applied = -1;

  private save(kind: string) {
    const el = this.props.box.current;
    if (!el || Math.abs(el.scrollTop - this.applied) < 1) return;
    const top = el.getBoundingClientRect().top, cur = insp.state.current;
    const inView = [...el.querySelectorAll<HTMLElement>('[data-anchor]')]
      .map((n) => { const r = n.getBoundingClientRect(); return { a: n.dataset.anchor!, y: r.top - top, end: r.bottom - top }; })
      .filter((n) => n.end > 0 && n.y < el.clientHeight);
    inView.sort((x, y) => Number(y.a === `p:${cur}`) - Number(x.a === `p:${cur}`));
    spots.set(kind, { top: el.scrollTop, anchors: inView.slice(0, 12).map((n) => [n.a, n.y]) });
  }

  private restore() {
    const el = this.props.box.current;
    if (!el) return;
    const spot = spots.get(this.props.kind);
    el.scrollTop = spot?.top ?? 0;
    if (spot && spot.top > 0) {
      const top = el.getBoundingClientRect().top;
      for (const [a, y] of spot.anchors) {
        const n = el.querySelector(`[data-anchor="${CSS.escape(a)}"]`);
        if (n) { el.scrollTop += n.getBoundingClientRect().top - top - y; break; }
      }
    }
    this.applied = el.scrollTop;
  }

  // read before React swaps the panel's content
  getSnapshotBeforeUpdate(prev: ScrollProps) {
    if ((prev.sig !== this.props.sig || prev.filtering !== this.props.filtering) && !prev.filtering) this.save(prev.kind);
    return null;
  }

  componentDidUpdate(prev: ScrollProps) {
    if (prev.sig === this.props.sig && prev.filtering === this.props.filtering) return;
    if (!this.props.filtering) this.restore();
    else if (!prev.filtering) this.props.box.current!.scrollTop = 0;
  }

  componentDidMount() { if (!this.props.filtering) this.restore(); }
  componentWillUnmount() { if (!this.props.filtering) this.save(this.props.kind); }

  render() {
    return <div className="insp-scroll" ref={this.props.box}>{this.props.children}</div>;
  }
}

/** shown while the filter leaves no row (watched in script: a :has() rule doesn't reliably restyle as rows leave) */
const NoMatch: React.FC<{ box: React.RefObject<HTMLDivElement | null> }> = ({ box }) => {
  const [none, setNone] = useState(false);
  useEffect(() => {
    const el = box.current!;
    const check = () => setNone(!el.querySelector('.iprop'));
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    check();
    return () => mo.disconnect();
  }, []);
  return none ? <div className="hint pad">No matching properties.</div> : null;
};

/** the panel: search header + the scrolling content */
export const InspShell: React.FC<{ kind: string; sig: string; children: React.ReactNode }> = ({ kind, sig, children }) => {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const filtering = useInsp(isFiltering);
  useInspKeys(root);
  return (
    <div className={`insp ${filtering ? 'filtering' : ''}`} ref={root}>
      <InspHead />
      <Scroller box={box} kind={kind} sig={sig} filtering={filtering}>
        {children}
        {filtering ? <NoMatch box={box} /> : null}
      </Scroller>
    </div>
  );
};
