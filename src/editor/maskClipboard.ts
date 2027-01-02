// Copy / paste of path masks as JSON on the OS clipboard: the selected shape, or the whole mask when none of its shapes
// is. Pasted over a selected shape or path mask it takes its place; with no path mask selected it becomes a new mask on
// the selected clips. Keyframe times are written relative to the clip's start, like everything the panel copies.
import type { Draft } from 'immer';
import { cleanPts, decodePts, pathKey, pathKeys, shapePts, transformPts } from '../core/maskPath';
import { isPathMask, newMaskShape, newPathMask } from '../core/project';
import { containerOf, isAudioClip } from '../core/timeline';
import type { Layer, Mask, MaskOp, MaskPoint, MaskShape, ParamValue } from '../core/types';
import { selectedLayerIds } from './groups';
import { clipMatrix, mapPaths, round1 } from './maskEdit';
import { clean, isNum, isObj, shifted, write } from './propClipboard';
import { store, tempoNow } from './store';
import { toast } from './toast';
import { cur, findClip } from './tracks';

type CopiedShape = Omit<MaskShape, 'id'> & { keys?: ParamValue };
type Settings = Pick<Mask, 'enabled' | 'op' | 'invert' | 'feather' | 'opacity'>;
/** `mask`: the mask's own settings, when all of it was copied */
export interface MaskClip { space: 'clip' | 'canvas'; shapes: CopiedShape[]; mask?: Settings }

const shapesOf = (m: Mask) => (Array.isArray(m.shapes) ? m.shapes : []);
const nShapes = (n: number) => `${n} ${n === 1 ? 'shape' : 'shapes'}`;

// ---- copy ------------------------------------------------------------------------------------------------

/** Ctrl+C with a path mask selected: its selected shape, else all of it. False = there is no path to copy. */
export function copyMask(): boolean {
  const { sel, mode } = store.state;
  const l = mode === 'edit' && sel.maskId ? findClip(sel.layerId) : undefined;
  const m = l?.masks.find((x) => x.id === sel.maskId);
  if (!l || !m || !isPathMask(m)) return false;
  const one = shapesOf(m).find((s) => s.id === sel.shapeId);
  const shapes = (one ? [one] : shapesOf(m)).flatMap((s): CopiedShape[] => {
    const pts = shapePts(s, m.params, store.time);
    if (pts.length < 3) return []; // still being drawn
    const { id: _, ...own } = s;
    return [{ ...own, pts, ...(pathKeys(s, m.params) ? { keys: shifted(m.params[pathKey(s.id)], -l.start) } : {}) }];
  });
  if (!shapes.length) return false;
  const mask: Settings | undefined = one ? undefined : { enabled: m.enabled, op: m.op, invert: m.invert, feather: m.feather, opacity: m.opacity ?? 1 };
  write({ mvgen: 'mask', space: m.space ?? 'clip', ...(mask ? { mask } : {}), shapes }, one ? 'Copied the mask shape' : `Copied the mask · ${nShapes(shapes.length)}`);
  return true;
}

// ---- reading what arrives --------------------------------------------------------------------------------

const asOp = (v: unknown): MaskOp => (v === 'subtract' || v === 'intersect' ? v : 'add');
const px = (v: unknown) => (isNum(v) ? Math.max(0, v) : 0);
const unit = (v: unknown) => (isNum(v) ? Math.max(0, Math.min(1, v)) : 1);

function asShape(v: unknown): CopiedShape | null {
  if (!isObj(v)) return null;
  const pts = cleanPts(v.pts);
  if (pts.length < 3) return null;
  const keys = clean(v.keys);
  // every key of a path has the same points
  const ok = isObj(keys) && Array.isArray(keys.$k) && keys.$k.length > 0 && keys.$k.every((k) => decodePts(k.v)?.length === pts.length);
  return { enabled: v.enabled !== false, pts, op: asOp(v.op), feather: px(v.feather), expand: isNum(v.expand) ? v.expand : 0, opacity: unit(v.opacity), ...(ok ? { keys } : {}) };
}

/** the path mask in a clipboard text, if that is what it holds */
export function readMaskClip(text: string): MaskClip | null {
  if (!text.trimStart().startsWith('{')) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!isObj(j) || j.mvgen !== 'mask') return null;
  const m = j.mask;
  return {
    space: j.space === 'canvas' ? 'canvas' : 'clip',
    shapes: (Array.isArray(j.shapes) ? j.shapes : []).map(asShape).filter((s): s is CopiedShape => !!s),
    ...(isObj(m) ? { mask: { enabled: m.enabled !== false, op: asOp(m.op), invert: m.invert === true, feather: px(m.feather), opacity: unit(m.opacity) } } : {}),
  };
}

// ---- paste ------------------------------------------------------------------------------------------------

/** the copied shapes as new ones of mask `m` (their keys go into its params, from the clip's start) */
function makeShapes(clip: MaskClip, m: Mask, start: number, move?: (pts: MaskPoint[]) => MaskPoint[]): MaskShape[] {
  return clip.shapes.map(({ keys, ...own }) => {
    const s: MaskShape = { ...own, id: newMaskShape().id, pts: cleanPts(own.pts) };
    if (keys !== undefined) m.params[pathKey(s.id)] = shifted(keys, start);
    if (move) mapPaths(m, s, move);
    return s;
  });
}

/** Paste over the selected shape, else over the selected path mask, else as a new mask on the selected clips. */
export function pasteMask(clip: MaskClip) {
  if (!clip.shapes.length) return toast('⚠ No usable mask on the clipboard');
  const { project, comp, sel } = store.state;
  const ids = new Set(selectedLayerIds());
  const targets = cur(project).layers.filter((l) => ids.has(l.id) && !isAudioClip(l));
  if (!targets.length) return toast('⚠ Select a clip to paste the mask onto');
  const over = targets.find((l) => l.id === sel.layerId);
  const mask = over?.masks.find((m) => m.id === sel.maskId && isPathMask(m));

  if (over && mask) {
    const old = shapesOf(mask).find((s) => s.id === sel.shapeId);
    // one shape of a mask measured in the other space: moved, so it lands where it looks the same at the playhead
    let move: ((pts: MaskPoint[]) => MaskPoint[]) | undefined;
    if (old && (mask.space ?? 'clip') !== clip.space) {
      const L = clipMatrix(over, store.time, tempoNow()), M = clip.space === 'clip' ? L : L.inverse();
      if ([M.a, M.b, M.c, M.d, M.e, M.f].every(Number.isFinite)) move = (pts) => transformPts(pts, M).map((p) => ({ ...p, x: round1(p.x), y: round1(p.y) }));
    }
    let first = '';
    store.edit((d) => {
      const m = containerOf(d, comp).layers.find((l) => l.id === over.id)?.masks.find((x) => x.id === mask.id) as Mask | undefined;
      if (!m) return;
      m.params ??= {};
      for (const s of old ? [old] : shapesOf(m)) delete m.params[pathKey(s.id)];
      const made = makeShapes(clip, m, over.start, move);
      first = made[0].id;
      if (old) m.shapes = shapesOf(m).flatMap((s) => (s.id === old.id ? made : [s]));
      else { m.shapes = made; m.space = clip.space; Object.assign(m, clip.mask); }
    }, { label: old ? 'Replace mask shape' : 'Replace mask' });
    store.set({ sel: { layerId: over.id, maskId: mask.id, shapeId: old ? first : undefined }, maskDraw: null });
    return toast(old ? 'Replaced the mask shape' : 'Replaced the mask');
  }

  const made = new Map<string, string>(); // clip → its new mask
  store.edit((d) => {
    for (const l of containerOf(d, comp).layers as Draft<Layer>[]) {
      if (!targets.some((x) => x.id === l.id)) continue;
      const m: Mask = { ...newPathMask(), ...clip.mask, space: clip.space };
      m.shapes = makeShapes(clip, m, l.start);
      l.masks.push(m as Draft<Mask>);
      made.set(l.id, m.id);
    }
  }, { label: 'Paste mask' });
  // (several clips stay selected as they are)
  if (targets.length === 1) store.set({ sel: { layerId: targets[0].id, maskId: made.get(targets[0].id) }, maskDraw: null });
  toast(`Pasted the mask onto ${targets.length === 1 ? targets[0].name : `${targets.length} clips`}`);
}
