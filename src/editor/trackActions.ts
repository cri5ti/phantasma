import { outlineKeys } from '../core/pointContour';
import type { XY } from '../core/xform';
// The Motion track effect, the editor's side: picking the source clip, asking for the analysis, and writing the shape and
// the corrections the player's overlay (TrackOverlay) makes.
import { setKey, baseAt, isAnimated } from '../core/params';
import { sourceTime } from '../core/remap';
import { contourFields, contourTimes, manualPose, poseAt, type TrackFile } from '../core/track';
import { containerOf } from '../core/timeline';
import type { Effect, Layer, MediaItem, Prim } from '../core/types';
import { pictureToStage, showsAt, sourceView, stageToPicture, TRACK_PARAMS } from '../comp/effects/track';
import { editEffect } from './effectActions';
import { kickJobs } from './jobs';
import { getSetting } from './settingsStore';
import { throughTemplate } from './templateActions';
import { reloadTrack, trackFile } from '../gen/trackData';
import { compShift, store, tempoNow, outNow } from './store';

const DEF = Object.fromEntries(TRACK_PARAMS.map((d) => [d.key, d]));
const P = (fx: Effect, key: string): Prim => {
  const raw = fx.params[key];
  return baseAt(raw, 0, DEF[key].default);
};
export const shapeDrawn = (fx: Effect) => fx.params.bw !== undefined && fx.params.bh !== undefined;

/** the clips a track can read: other footage clips of the open composition */
export function sourcesFor(follower: Layer): { layer: Layer; item: MediaItem }[] {
  const { project, comp, media } = store.state;
  return containerOf(project, comp).layers.flatMap((l) => {
    const item = l.kind === 'video' && l.media ? media.find((m) => m.id === l.media) : undefined;
    return item && l.id !== follower.id ? [{ layer: l, item }] : [];
  });
}
export const sourceOf = (follower: Layer, fx: Effect) => sourcesFor(follower).find((s) => s.layer.id === P(fx, 'source'));

/** the source seconds the clip shows (padded a little), as one range */
export function usedRange(src: Layer, item: MediaItem, ref: number): [number, number] {
  let lo = ref, hi = ref;
  for (let i = 0; i <= 48; i++) {
    const s = sourceTime(src, src.start + ((src.end - src.start) * i) / 48, item.duration);
    lo = Math.min(lo, s); hi = Math.max(hi, s);
  }
  return [Math.max(0, lo - 0.5), Math.min(item.duration || Infinity, hi + 0.5)];
}

/** Exact editor key times take precedence over rounded source timestamps stored by earlier fits. */
export function savedTimes(fx: Effect, source: Layer, file?: TrackFile | null): number[] {
  const times = new Set(contourTimes(fx.params));
  for (const field of ['fixX', 'fixY', 'fixScale', 'fixRot']) {
    const raw = fx.params[field];
    if (isAnimated(raw)) for (const key of raw.$k ?? []) times.add(key.t);
  }
  for (const second of [Number(fx.params.ref) || 0, ...(file?.anchors ?? []).map(a => a.t)]) {
    const t = showsAt(source, second);
    if (![...times].some(other => Math.abs(other-t) < 0.001)) times.add(t);
  }
  return [...times].sort((a,b) => a-b);
}

function importLegacyKeys(layer: Layer, fx: Effect): Effect {
  const old = trackFile(String(fx.params.data ?? ''));
  const src = sourceOf(layer, fx);
  if (!old || !src || fx.params.contourImported) return fx;
  const params = { ...fx.params };
  const authored = contourTimes(params);
  const offsets = ['fixX', 'fixY', 'fixScale', 'fixRot'];
  const times = savedTimes(fx, src.layer, old);
  const { project, audio } = store.state;
  for (const t of times) {
    if (authored.some((other) => Math.abs(other - t) < 0.0001)) continue;
    const view = sourceView(src.layer, src.item, { t, tempo: tempoNow(), audio: audio?.shifted(compShift()) ?? null,
      layerStart: src.layer.start, layerEnd: src.layer.end }, outNow().width, outNow().height);
    if (!view) continue;
    const pose = poseAt(old, sourceTime(src.layer, t, src.item.duration), Number(params.smooth) || 0);
    const [x, y] = pictureToStage(view, pose.cx, pose.cy);
    const [dx, dy, scale, rot] = offsets.map((k) => Number(baseAt(params[k], t, DEF[k].default)));
    const centre = stageToPicture(view, [x + dx, y + dy]);
    if (!centre) continue;
    const values = [...centre, pose.s * scale, pose.r + rot * (view.flip ? -1 : 1)];
    contourFields.forEach((field, i) => { params[field] = setKey(params[field], t, values[i], 'linear'); });
  }
  params.contourImported = true;
  return { ...fx, params };
}

export function setSource(layerId: string, fxId: string, source: string) {
  editEffect(layerId, fxId, (e) => { e.params.source = source; delete e.params.data; delete e.params.dataNext; });
}


export function writeOutline(layerId: string, fxId: string, time: number, points: XY[], merge?: string) {
  editEffect(layerId, fxId, (fx) => {
    fx.params.outline = setKey(fx.params.outline, time, JSON.stringify(points), 'hold');
  }, merge);
}

/** Preserve existing manual times when opening an older track in the point editor. */
export function openLegacyOutline(layer: Layer, fx: Effect) {
  if (outlineKeys(fx.params).length || !shapeDrawn(fx)) return;
  const src = sourceOf(layer, fx);
  if (!src) return;
  const migrated = importLegacyKeys(layer, fx);
  const p = migrated.params;
  const file = trackFile(String(p.data ?? ''));
  if (p.data && !file) return;
  const times = savedTimes(migrated, src.layer, file);
  let outline = p.outline;
  for (const t of times) {
    const ts = sourceTime(src.layer, t, src.item.duration);
    const base = { cx: (Number(p.bx)+Number(p.bw)/2)*src.item.width, cy: (Number(p.by)+Number(p.bh)/2)*src.item.height, s: 1, r: 0 };
    const pose = contourTimes(p).some(k => Math.abs(k-t)<0.0001) ? manualPose(p,t) : file ? poseAt(file,ts) : base;
    const theta = pose.r*Math.PI/180;
    const points = Array.from({length: 12}, (_,i) => {
      const angle = i*Math.PI/6;
      const divisor = p.shape === 'circle' ? 1 : Math.max(Math.abs(Math.cos(angle)),Math.abs(Math.sin(angle)));
      const x = Math.cos(angle)*Number(p.bw)*src.item.width*pose.s/(2*divisor);
      const y = Math.sin(angle)*Number(p.bh)*src.item.height*pose.s/(2*divisor);
      return [pose.cx+x*Math.cos(theta)-y*Math.sin(theta),pose.cy+x*Math.sin(theta)+y*Math.cos(theta)];
    });
    outline = setKey(outline,t,JSON.stringify(points),'hold');
  }
  editEffect(layer.id,fx.id,e => { e.params.outline = outline; e.params.contourImported = true; });
}

export async function refit(layer: Layer, fx: Effect): Promise<string | null> {
  const src = sourceOf(layer,fx);
  if (!src) return 'Choose the footage layer.';
  const keys = outlineKeys(fx.params).map(k => ({ t: sourceTime(src.layer,k.t,src.item.duration), points:k.points }));
  if (!keys.length) return 'Close the outline first.';
  const [from,to] = usedRange(src.layer,src.item,keys[0].t);
  const body = { version: 1, media: src.item.id, keys, from, to, passes: Number(fx.params.passes) || getSetting('track.passes') }; // unset: Settings → Stages → Tracking
  try {
    const res = await fetch('api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return (await res.json()).error || 'Could not fit the outline.';
    const { key } = await res.json();
    throughTemplate(() => editEffect(layer.id,fx.id,e => { if (e.params.source === src.layer.id) e.params.dataNext = key; }));
    reloadTrack(key);
    kickJobs();
    return null;
  } catch { return 'The point fit could not start.'; }
}
