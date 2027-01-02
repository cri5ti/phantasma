// The Screen pin effect, the editor's side: picking the footage the screen is in, placing its corners, asking for the track.
import { baseAt } from '../core/params';
import { edgesAt, parseCorners, stringifyCorners, withKey, type CornerKey } from '../core/screenTrack';
import { containerOf } from '../core/timeline';
import type { Effect, Layer, Prim } from '../core/types';
import type { XY } from '../core/xform';
import { SCREEN_PARAMS } from '../comp/effects/screen';
import { reloadScreen, screenFile } from '../gen/screenData';
import { editEffect } from './effectActions';
import { throughTemplate } from './templateActions';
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

/** the frames the user placed the corners on */
export const placedCorners = (fx: Pick<Effect, 'params'>): CornerKey[] => parseCorners(fx.params.corners, fx.params.ref);

const write = (layerId: string, fxId: string, keys: CornerKey[], merge?: string) => editEffect(layerId, fxId, (e) => {
  if (keys.length) e.params.corners = stringifyCorners(keys); else delete e.params.corners;
  delete e.params.ref; // (each placed frame has its own time)
}, merge);

/** the corners placed on the frame the source clip shows at source second `t` (picture px). Other placed frames stay as they are */
export function writeCorners(layerId: string, fx: Effect, corners: XY[], t: number, fps: number, merge?: string) {
  write(layerId, fx.id, withKey(placedCorners(fx), { t, c: corners }, 0.5 / (fps || 30)), merge);
}
export const removeCorners = (layerId: string, fx: Effect, t: number) => write(layerId, fx.id, placedCorners(fx).filter((k) => k.t !== t));

/** the corners of every placed frame onto the screen's edges, as the track measured them */
export function snapCorners(layerId: string, fx: Effect) {
  const f = screenFile(String(fx.params.data ?? '')), keys = placedCorners(fx), smooth = Number(P(fx, 'smooth')) || 0;
  if (!f?.edge) return;
  write(layerId, fx.id, (keys.length ? keys.map((k) => k.t) : [f.ref]).map((t) => ({ t, c: edgesAt(f, t, smooth)! })));
}

/** a starting quad for a picture: its middle, in the picture's own shape */
export const defaultCorners = (w: number, h: number): XY[] => [[w * 0.2, h * 0.2], [w * 0.8, h * 0.2], [w * 0.8, h * 0.8], [w * 0.2, h * 0.8]];

/** follow the screen through the footage (a job: the effect keeps working on the old track until the new one is done) */
export async function trackScreen(layer: Layer, fx: Effect): Promise<string | null> {
  const src = screenSource(layer, fx);
  if (!src) return 'Choose the footage the screen is in.';
  // (without corners of its own, a track that is there is followed again as it was placed)
  const file = screenFile(String(fx.params.data ?? ''));
  let keys = placedCorners(fx).map((k) => [k.t, ...k.c.flat()]);
  if (!keys.length && file) keys = [[file.ref, ...file.quad]];
  if (!keys.length) return 'Place the four corners on the screen first.';
  const range = keys.map((k) => usedRange(src.layer, src.item, k[0]));
  const from = Math.min(...range.map((r) => r[0])), to = Math.max(...range.map((r) => r[1]));
  const body = { media: src.item.id, keys, from, to, margin: Number(P(fx, 'margin')), below: Number(P(fx, 'below')) };
  try {
    const res = await fetch('api/screentrack', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return (await res.json()).error || 'Could not start the track.';
    const { key } = await res.json();
    throughTemplate(() => editEffect(layer.id, fx.id, (e) => { if (e.params.source === src.layer.id) e.params.dataNext = key; }));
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
  throughTemplate(() => store.edit((p) => {
    for (const c of [p, ...(p.comps ?? [])]) for (const l of c.layers) for (const e of l.effects ?? []) if (matches(e)) { e.params.data = key; delete e.params.dataNext; }
  }));
}

export function screenProgress(j: JobView) {
  if (j.state === 'done' && typeof j.meta.key === 'string') adoptScreen(j.meta.key);
}

/** the clip's screen effect that is open on the player */
export const openScreen = (layerId: string) => containerOf(store.state.project, store.state.comp).layers.find((l) => l.id === layerId)?.effects?.find((e) => e.type === 'screen');
