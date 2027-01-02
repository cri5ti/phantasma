// The card of one effect, whatever it works on: a clip's picture (EffectsPanel) or a sound (daw/Fx). The head has on / off,
// the name (double-click or the triangle folds), its place in the order, reset and remove; a press on it selects the
// effect for ⌘C / ⌘V / Delete (propClipboard).
import * as L from 'lucide-react';
import React, { useContext } from 'react';
import { insp, pickNext, useFiltering, useInsp, type Pick } from './insp';
import { Unfiltered, useLocked } from './Props';

export const EffectShell: React.FC<{
  id: string;
  /** what its rows' ids start with ("fx.color", "sfx.eq#2") */
  rowId: string;
  name: string;
  hint?: string;
  on: boolean;
  /** whose effect it is (a clip's or a track's id), which of its lists it is in, and that list's ids in order */
  owner: string;
  kind: Exclude<Pick['kind'], 'prop'>;
  order: string[];
  setOn: (v: boolean) => void;
  move: (dir: -1 | 1) => void;
  reset?: () => void;
  remove: () => void;
  /** after the name */
  extra?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ id, rowId, name, hint, on, owner, kind, order, setOn, move, reset, remove, extra, children }) => {
  const stored = useInsp((s) => s.open[`fx:${id}`] ?? true);
  const free = useContext(Unfiltered);
  const filtering = useFiltering();
  const open = (filtering && !free) || stored;
  const picked = useInsp((s) => s.pick?.kind === kind && s.pick.layer === owner && s.pick.ids.includes(id));
  const locked = useLocked(`${rowId}.`);
  const fold = () => insp.setOpen(`fx:${id}`, !stored);
  const press = (ev: React.MouseEvent<HTMLElement>) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, input, .mtwist')) return;
    ev.preventDefault(); // no text selection
    window.getSelection()?.removeAllRanges();
    (document.activeElement as HTMLElement | null)?.blur();
    insp.set({ armed: true, current: null, pick: pickNext(insp.state.pick, owner, kind, id, order, { toggle: ev.metaKey || ev.ctrlKey, range: ev.shiftKey }) });
  };
  return (
    <div data-fx={id} className={`mask fx ${open ? 'open' : ''} ${on ? '' : 'off'} ${picked ? 'sel' : ''}`}>
      <div className="mask-h" onMouseDown={press} onContextMenu={(ev) => { if (ev.ctrlKey) ev.preventDefault(); }}
        title={`${hint ? `${hint}\n` : ''}click: select (⌘ / Ctrl: more, Shift: a range) · ⌘C copies, ⌘V pastes onto the selected ${kind === 'sfx' ? 'clips or track' : 'clips'}`}>
        <input type="checkbox" checked={on} disabled={locked} onChange={(ev) => setOn(ev.target.checked)} title="on / off" />
        <span className="mname" onDoubleClick={fold}>
          <span className="mtwist" onClick={fold} onDoubleClick={(ev) => ev.stopPropagation()} title={open ? 'fold' : 'unfold'}>{open ? <L.ChevronDown /> : <L.ChevronRight />}</span> {name}
        </span>
        {extra}
        <button title="apply earlier (move up)" disabled={locked || order[0] === id} onClick={() => move(-1)}><L.ArrowUp /></button>
        <button title="apply later (move down)" disabled={locked || order[order.length - 1] === id} onClick={() => move(1)}><L.ArrowDown /></button>
        {reset ? <button title="reset to the defaults (removes its keyframes)" disabled={locked} onClick={reset}><L.RotateCcw /></button> : null}
        <button title="remove" disabled={locked} onClick={remove}><L.X /></button>
      </div>
      {open ? <div className={`mask-b ${locked ? 'ro' : ''}`}>{children}</div> : null}
    </div>
  );
};
