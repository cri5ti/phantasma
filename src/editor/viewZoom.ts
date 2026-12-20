// What the top bar's View menu can zoom: each zoomable viewport (the player, a board) registers itself while it is on
// screen. Timelines zoom with their own controls and aren't listed.
import { useEffect, useRef, useSyncExternalStore } from 'react';

export interface ZoomTarget {
  label: string;
  /** the zoom now (1 = fit for the player) */
  value: number;
  min: number;
  max: number;
  /** zoom to z about the middle of the viewport */
  set: (z: number) => void;
  fit: () => void;
  /** the zoom that shows the picture at one picture pixel per screen pixel (the player) */
  actual?: () => number;
}

let targets: ZoomTarget[] = [];
const subs = new Set<() => void>();
const emit = (next: ZoomTarget[]) => { targets = next; subs.forEach((f) => f()); };

/** register `t` while `active`; its functions may close over the latest render's values */
export function useZoomTarget(active: boolean, t: ZoomTarget) {
  const latest = useRef(t);
  latest.current = t;
  const entry = useRef<ZoomTarget | null>(null);
  useEffect(() => {
    if (!active) return;
    const l = latest;
    const e: ZoomTarget = {
      get label() { return l.current.label; },
      get value() { return l.current.value; },
      get min() { return l.current.min; },
      get max() { return l.current.max; },
      set: (z) => l.current.set(z),
      fit: () => l.current.fit(),
      actual: l.current.actual ? () => l.current.actual!() : undefined,
    };
    entry.current = e;
    emit([...targets, e]);
    return () => { entry.current = null; emit(targets.filter((x) => x !== e)); };
  }, [active]);
  // the zoom changed: the View menu's slider follows
  useEffect(() => { if (entry.current) emit([...targets]); }, [t.value, t.min, t.max]);
}

export const useZoomTargets = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => targets);
