// The shapes a model makes: the usual ones as buttons, the rest (some models list 15) in a grid that drops down, so
// the form stays small whatever the model.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ratioOf, type ParamSpec } from '../../../core/gen';

type Option = string | number;

/** a little rectangle of a proportion */
export const Ratio: React.FC<{ r: number; box?: number }> = ({ r, box = 18 }) => (
  <i className="gb-ratio" style={{ width: r >= 1 ? box : Math.max(4, box * r), height: r >= 1 ? Math.max(4, box / r) : box }} />
);

/** the shapes asked for most, in the order they are shown */
const USUAL = [16 / 9, 9 / 16, 1, 4 / 3];

/** the choices that are not a shape (auto) and the four usual shapes; what is left goes in the grid */
export function splitShapes(options: Option[]): { front: Option[]; rest: Option[] } {
  const ratios = options.filter((o) => ratioOf(o));
  const usual: Option[] = [];
  for (const u of USUAL) {
    // (pixel sizes are only nearly of a ratio: 1792x1024)
    const o = ratios.find((x) => !usual.includes(x) && Math.abs(Math.log(ratioOf(x)! / u)) < 0.04);
    if (o !== undefined) usual.push(o);
  }
  for (const o of ratios) if (usual.length < USUAL.length && !usual.includes(o)) usual.push(o);
  const rest = ratios.filter((o) => !usual.includes(o));
  const front = [...options.filter((o) => !ratioOf(o)), ...usual];
  // a drop-down for a single shape saves nothing
  return rest.length > 1 ? { front, rest } : { front: [...front, ...rest], rest: [] };
}

interface Props {
  p: ParamSpec;
  /** on: chosen; def: what the API does when nothing is */
  state: (o: Option) => string;
  pick: (o: Option) => void;
  /** a box to type a value the list does not have */
  typed?: React.ReactNode;
}

const Shape: React.FC<{ o: Option } & Pick<Props, 'state' | 'pick'>> = ({ o, state, pick }) => {
  const r = ratioOf(o);
  return <button className={state(o)} onClick={() => pick(o)} title={String(o)}><span className="box">{r ? <Ratio r={r} /> : <L.Wand />}</span><small>{String(o)}</small></button>;
};

export const ShapePicker: React.FC<Props> = ({ p, state, pick, typed }) => {
  const { front, rest } = splitShapes(p.options ?? []);
  const [open, setOpen] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const cur = rest.find((o) => state(o) === 'on') ?? rest.find((o) => state(o) === 'def');
  return (
    <span className="gb-seg shapes">
      {front.map((o) => <Shape key={String(o)} {...{ o, state, pick }} />)}
      {rest.length ? (
        <button ref={btn} className={`gb-shapes-more ${cur === undefined ? '' : state(cur)}`} aria-haspopup="true" aria-expanded={!!open} title={cur === undefined ? `${rest.length} more shapes` : `${cur} — more shapes`}
          onClick={() => setOpen(open ? null : btn.current!.getBoundingClientRect())}>
          <span className="box">{cur === undefined ? <L.LayoutGrid /> : <Ratio r={ratioOf(cur)!} />}<L.ChevronDown /></span><small>{cur === undefined ? `${rest.length} more` : String(cur)}</small>
        </button>
      ) : null}
      {typed}
      {open ? <Grid at={open} anchor={btn} options={rest} state={state} pick={(o) => { pick(o); setOpen(null); btn.current?.focus(); }} close={() => { setOpen(null); btn.current?.focus(); }} dismiss={() => setOpen(null)} /> : null}
    </span>
  );
};

const COLS = 4, CELL = 58, ROW = 46;

const Grid: React.FC<{ at: DOMRect; anchor: React.RefObject<HTMLButtonElement | null>; options: Option[]; close: () => void; dismiss: () => void } & Pick<Props, 'state' | 'pick'>> = ({ at, anchor, options, state, pick, close, dismiss }) => {
  const box = useRef<HTMLDivElement>(null);
  const out = useRef(dismiss);
  out.current = dismiss;
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>('button.on') ?? box.current?.querySelector('button'))?.focus();
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) out.current(); };
    const gone = () => out.current();
    // (it is placed once, so it goes when what it hangs from moves)
    const scroll = (e: Event) => { if (!box.current?.contains(e.target as Node)) out.current(); };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', gone);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', gone); };
  }, []);
  const cols = Math.min(COLS, options.length);
  const width = cols * CELL + (cols - 1) * 4 + 14;
  const rows = Math.ceil(options.length / cols);
  const height = rows * ROW + (rows - 1) * 4 + 14;
  const below = window.innerHeight - at.bottom - 12, above = at.top - 12;
  const up = height > below && above > below;
  const own = (e: React.SyntheticEvent) => e.stopPropagation();
  const move = (d: number) => {
    const all = [...(box.current?.querySelectorAll('button') ?? [])];
    all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement as HTMLButtonElement) + d))]?.focus();
  };
  const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols };
  return createPortal(
    <div ref={box} className="gm-pop gb-shape-grid" style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - width - 8)), width, maxHeight: Math.max(120, up ? above : below), gridTemplateColumns: `repeat(${cols}, 1fr)`, gridAutoRows: ROW, ...(up ? { bottom: window.innerHeight - at.top + 4 } : { top: at.bottom + 4 }) }}
      onMouseDown={own} onWheel={own} onContextMenu={own} onDoubleClick={own}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key in STEP) { e.preventDefault(); move(STEP[e.key]); }
        else if (e.key === 'Escape') { e.preventDefault(); close(); }
      }}>
      {options.map((o) => <Shape key={String(o)} {...{ o, state, pick }} />)}
    </div>,
    document.body,
  );
};
