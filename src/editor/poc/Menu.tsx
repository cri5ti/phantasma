// The right-click menu of what is selected on the POC stage: what can be done with it (actions.tsx), and its colour.
import * as L from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { PocScene, Shot } from '../../core/resolve/types';
import { useDismiss } from '../useDismiss';
import { actionsFor, Picks, Swatches } from './actions';
import { nameOfItems, pc, useChosen, usePc } from './state';

const close = () => pc.set({ menu: null, hot: null, hotIn: null });
const Open: React.FC<{ sc: PocScene; shot: Shot | null; m: NonNullable<ReturnType<typeof pc.get>['menu']> }> = ({ sc, shot, m }) => {
  const ref = useRef<HTMLDivElement>(null), { items } = useChosen(sc);
  const [top, setTop] = useState(m.y);
  useDismiss(ref, close);
  useLayoutEffect(() => { setTop(Math.max(8, Math.min(m.y, window.innerHeight - (ref.current?.offsetHeight ?? 0) - 8))); }, [m, items]);
  if (!items.length) return null;
  const all = actionsFor(sc, shot, items, m.at, m.n, m.m), last = all.filter((a) => a.danger), rest = all.filter((a) => !a.danger);
  const row = (a: (typeof all)[number]) => <React.Fragment key={a.id}><button role="menuitem" className={`${a.danger ? 'danger' : ''} ${a.on ? 'on' : ''}`} aria-disabled={!!a.off} title={a.off ?? a.help} onClick={() => { if (a.off) return; close(); a.run(); }}>{a.icon} <span>{a.name}{a.off ? <em>{a.off}</em> : null}</span>{a.on ? <L.Check /> : a.key ? <i>{a.key}</i> : null}</button>{a.picks ? <Picks a={a} done={close} /> : null}</React.Fragment>;
  return (
    <div className="popover ctxmenu pc-ctx" role="menu" ref={ref} style={{ left: Math.max(8, Math.min(m.x, window.innerWidth - 288)), top, maxHeight: window.innerHeight - 16 }} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat">{nameOfItems(sc, items)}</div>
      {rest.map(row)}
      <Swatches sc={sc} items={items} done={close} />
      {last.length && rest.length ? <div className="sep" /> : null}
      {last.map(row)}
    </div>
  );
};
export const PocMenu: React.FC<{ sc: PocScene; shot: Shot | null }> = ({ sc, shot }) => { const m = usePc((s) => s.menu); return m ? <Open key={`${m.x} ${m.y}`} sc={sc} shot={shot} m={m} /> : null; };
