// The Screen pin effect, the editor's side: picking the footage the screen is in, placing its corners, asking for the track.
import { baseAt } from '../core/params';
import { parseCorners, stringifyCorners } from '../core/screenTrack';
import { containerOf } from '../core/timeline';
import type { Effect, Layer, Prim } from '../core/types';
import type { XY } from '../core/xform';
import { SCREEN_PARAMS } from '../comp/effects/screen';
import { reloadScreen, screenFile } from '../gen/screenData';
import { editEffect } from './effectActions';
import type { JobView } from './jobs';
import { kickJobs } from './jobs';
import { store } from './store';
import { sourcesFor, usedRange } from './trackActions';

const DEF = Object.fromEntries(SCREEN_PARAMS.map((d) => [d.key, d]));
const P = (fx: Effect, key: string): Prim => baseAt(fx.params[key], 0, DEF[key].default);

export { sourcesFor };
export const screenSource = (follower: Layer, fx: Effect) => sourcesFor(follower).find((s) => s.layer.id === P(fx, 'source'));

export function setScreenSource(layerId: string, fxId: string, source: string) {
  editEffect(layerId, fxId, (e) => { e.params.source = source; delete e.params.data; delete e.params.dataNext; delete e.params.corners; delete e.params.ref; });
}

/** the corners as the user placed them: picture px on the frame the source clip shows at source second `ref` */
export function writeCorners(layerId: string, fxId: string, corners: XY[], ref: number | null, merge?: string) {
  editEffect(layerId, fxId, (e) => {
    e.params.corners = stringifyCorners(corners);
    if (ref !== null) e.params.ref = Math.round(ref * 1000) / 1000;
  }, merge);
}

/** a starting quad for a picture: its middle, in the picture's own shape */
export const defaultCorners = (w: number, h: number): XY[] => [[w * 0.2, h * 0.2], [w * 0.8, h * 0.2], [w * 0.8, h * 0.8], [w * 0.2, h * 0.8]];

/** follow the screen through the footage (a job: the effect keeps working on the old track until the new one is done) */
export async function trackScreen(layer: Layer, fx: Effect): Promise<string | null> {
  const src = screenSource(layer, fx);
  if (!src) return 'Choose the footage the screen is in.';
  // (without corners of its own, a track that is there is followed again as it was placed)
  const file = screenFile(String(fx.params.data ?? ''));
  const placed = parseCorners(fx.params.corners);
  const corners = placed ?? (file ? ([0, 1, 2, 3].map((i) => [file.quad[i * 2], file.quad[i * 2 + 1]]) as XY[]) : null);
  if (!corners) return 'Place the four corners on the screen first.';
  const ref = placed ? Number(fx.params.ref) || 0 : file!.ref;
  const [from, to] = usedRange(src.layer, src.item, ref);
  const body = { media: src.item.id, ref, corners: corners.flat(), from, to, margin: Number(P(fx, 'margin')), below: Number(P(fx, 'below')) };
  try {
    const res = await fetch('api/screentrack', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return (await res.json()).error || 'Could not start the track.';
    const { key } = await res.json();
    editEffect(layer.id, fx.id, (e) => { if (e.params.source === src.layer.id) e.params.dataNext = key; });
    reloadScreen(key);
    kickJobs();
    return null;
  } catch { return 'The track could not start.'; }
}

/** a finished track becomes the one the effect uses (the pointer belongs to the job, everything else to the effect) */
export function adoptScreen(key: string) {
  const matches = (e: Effect) => e.type === 'screen' && e.params.dataNext === key;
  const { project } = store.state;
  if (![project, ...(project.comps ?? [])].some((c) => c.layers.some((l) => l.effects?.some(matches)))) return;
  if (!screenFile(key)) return;
  store.edit((p) => {
    for (const c of [p, ...(p.comps ?? [])]) for (const l of c.layers) for (const e of l.effects ?? []) if (matches(e)) { e.params.data = key; delete e.params.dataNext; }
  });
}

export function screenProgress(j: JobView) {
  if (j.state === 'done' && typeof j.meta.key === 'string') adoptScreen(j.meta.key);
}

/** the clip's screen effect that is open on the player */
export const openScreen = (layerId: string) => containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === layerId)?.effects?.find((e) => e.type === 'screen');
