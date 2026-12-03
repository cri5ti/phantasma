// What the top bar's View menu can zoom: each zoomable surface registers itself while it is on screen.
import { useEffect, useRef, useSyncExternalStore } from 'react';

export interface ZoomTarget { label: string; zoomIn: () => void; zoomOut: () => void; fit: () => void }

let targets: ZoomTarget[] = [];
const subs = new Set<() => void>();
const emit = (next: ZoomTarget[]) => { targets = next; subs.forEach((f) => f()); };

/** register `t` while `active`; its functions may close over the latest render's values */
export function useZoomTarget(active: boolean, t: ZoomTarget) {
  const latest = useRef(t);
  latest.current = t;
  useEffect(() => {
    if (!active) return;
    const entry: ZoomTarget = { label: latest.current.label, zoomIn: () => latest.current.zoomIn(), zoomOut: () => latest.current.zoomOut(), fit: () => latest.current.fit() };
    emit([...targets, entry]);
    return () => emit(targets.filter((x) => x !== entry));
  }, [active]);
}

export const useZoomTargets = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => targets);
