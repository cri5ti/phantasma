// Ctrl / ⌘ / pinch wheel zoom, the same feel everywhere: each view keeps its own rate per wheel unit (a timeline's
// pixels differ from a board's), and the person's speed and direction scale it (Settings → General → Interface).
import { getSetting } from './settingsStore';

/** the zoom factor for a wheel step of `d` (deltaY, already clamped by the view) at the view's own `rate` */
export function wheelZoom(d: number, rate: number): number {
  const k = getSetting('ui.wheelZoomSpeed') * (getSetting('ui.wheelZoomInvert') ? -1 : 1);
  return Math.exp(-d * rate * k);
}
