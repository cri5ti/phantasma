// Clip templates: a named set of clip settings that several clips share. A clip that uses one (`layer.tpl`) keeps ordinary
// values of its own, written from the template by `syncTemplates` after every edit (editor/store.ts RULES), so playing,
// rendering and exporting know nothing of templates. What a template sets can't be changed on the clip: the rule puts it
// back, unless the template is open for editing: then the change goes into the template, and from there to all its clips.
//
// A template has the clip's look and sound: transform and look parameters, blend, fades, masks, effects, level, sound
// effects, with their keyframes and modulation. Not in it: where the clip is and which part of its source plays (start,
// end, in-point, speed, loop, time remap), what it plays (footage, a generator's own settings), its name, tag and switches.
import { COMMON_PARAMS, MEDIA_PARAMS, TRAIL_PARAMS } from '../comp/common';
import { onFrame } from './frames';
import { isAnimated } from './params';
import { mapSoundFx } from './soundFx';
import type { ClipTemplate, Comp, DawEffect, Effect, Layer, LayerKind, Mask, ParamMap, Project } from './types';
import { compOutput } from './output';

const keys = (...lists: { key: string }[][]) => new Set(lists.flat().map((d) => d.key));
/** the parameters a template can set on each kind of clip */
const PARAMS: Record<LayerKind, Set<string>> = {
  video: keys(COMMON_PARAMS, MEDIA_PARAMS), image: keys(COMMON_PARAMS, MEDIA_PARAMS), comp: keys(COMMON_PARAMS), gen: keys(COMMON_PARAMS, TRAIL_PARAMS), audio: new Set(),
};
const LEVEL = 'level';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isTemplate = (v: unknown): v is ClipTemplate => isObj(v) && typeof v.id === 'string' && Object.hasOwn(PARAMS, String(v.kind)) && isObj(v.params);

/** the project's templates; junk in a project file is skipped */
export const templatesOf = (p: Pick<Project, 'templates'>): ClipTemplate[] => (Array.isArray(p.templates) ? p.templates.filter(isTemplate) : []);

/** the template a clip uses, if the project has it */
export const templateOf = (p: Pick<Project, 'templates'>, l: Pick<Layer, 'tpl'> | undefined): ClipTemplate | undefined =>
  (isObj(l?.tpl) && isNum(l.tpl.at) ? templatesOf(p).find((t) => t.id === l.tpl!.id) : undefined);

/** templates are for clips that are seen, or for clips that are only heard */
const seen = (kind: LayerKind) => kind !== 'audio';
export const fitsTemplate = (t: ClipTemplate, l: Pick<Layer, 'kind'>) => seen(t.kind) === seen(l.kind);

/** the clip has sound of its own to set (a video clip whose sound was split off has not) */
const hasSound = (l: Layer) => isObj(l.sound) && !l.sound.split;

/** what the template decides on this clip */
export const setsPicture = (t: ClipTemplate, l: Layer) => seen(t.kind) && seen(l.kind);
export const setsSound = (t: ClipTemplate, l: Layer) => isObj(t.sound) && hasSound(l);
export const setsParam = (t: ClipTemplate, l: Layer, key: string) =>
  (key === LEVEL ? setsSound(t, l) : PARAMS[t.kind].has(key) && !!PARAMS[l.kind]?.has(key));

// ---- moving keyframes between the clip's clock and the template's --------------------------------------------------

type Move = (t: number) => number;

function moveMap(m: ParamMap, to: Move): ParamMap {
  let out = m;
  for (const [k, v] of Object.entries(m ?? {})) {
    if (!isAnimated(v) || !Array.isArray(v.$k)) continue;
    if (out === m) out = { ...m };
    out[k] = { ...v, $k: v.$k.map((q) => ({ ...q, t: to(q.t) })) };
  }
  return out;
}
const moveList = <T extends { params: ParamMap }>(list: T[], to: Move): T[] => list.map((x) => {
  const params = x?.params ? moveMap(x.params, to) : undefined;
  return !params || params === x.params ? x : { ...x, params };
});
function moveSound(list: DawEffect[], to: Move): DawEffect[] {
  const out = list.map((f) => (isObj(f) ? { ...f, ...(Array.isArray(f.bands) ? { bands: [...f.bands] } : {}) } : f));
  mapSoundFx(out, (m) => moveMap(m, to));
  return out;
}

// ---- the parts a template sets, side by side: as a clip has them, as the template wants them -----------------------

/** "fadeIn", "masks", "p.opacity" … → value; undefined = not set */
type Parts = Record<string, unknown>;

const listed = <T>(v: T[] | undefined): T[] | undefined => (Array.isArray(v) && v.length ? v : undefined);

function partKeys(t: ClipTemplate, l: Layer): string[] {
  const out = [...PARAMS[t.kind]].filter((k) => setsParam(t, l, k));
  if (setsSound(t, l)) out.push(LEVEL);
  return out;
}

/** the clip's own values of what the template sets */
function partsOf(t: ClipTemplate, l: Layer): Parts {
  const out: Parts = { fadeIn: l.fadeIn || 0, fadeOut: l.fadeOut || 0 };
  if (setsPicture(t, l)) Object.assign(out, { blend: l.blend, clipBelow: l.clipBelow || undefined, masks: listed(l.masks), effects: listed(l.effects) });
  if (setsSound(t, l)) Object.assign(out, { gain: l.sound!.gain || undefined, fx: listed(l.sound!.fx) });
  for (const k of partKeys(t, l)) out[`p.${k}`] = l.params[k];
  return out;
}

/** the values the template gives the clip: its keys from the clip's `tpl.at` on, its fades no longer than the clip */
function wanted(t: ClipTemplate, l: Layer, fps: number): Parts {
  const at = l.tpl!.at, to: Move = (x) => onFrame(x + at, fps), len = l.end - l.start;
  const fadeIn = l.tpl!.cutIn ? 0 : Math.min(t.fadeIn || 0, len);
  const out: Parts = { fadeIn, fadeOut: l.tpl!.cutOut ? 0 : Math.min(t.fadeOut || 0, Math.max(0, len - fadeIn)) };
  if (setsPicture(t, l)) {
    Object.assign(out, {
      blend: t.blend ?? 'normal', clipBelow: t.clipBelow || undefined,
      masks: listed(t.masks) && moveList(t.masks!, to), effects: listed(t.effects) && moveList(t.effects!, to),
    });
  }
  if (setsSound(t, l)) Object.assign(out, { gain: t.sound!.gain || undefined, fx: listed(t.sound!.fx) && moveSound(t.sound!.fx!, to) });
  const params = moveMap(t.params, to);
  for (const k of partKeys(t, l)) out[`p.${k}`] = params[k];
  return out;
}

/** equal as JSON would have it: the order of keys doesn't count, an undefined one is a missing one */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return Object.keys(x).every((k) => same(x[k], y[k])) && Object.keys(y).every((k) => k in x || y[k] === undefined);
}
/** fades are cut to the clip's length elsewhere too, to the millisecond */
const samePart = (k: string, a: unknown, b: unknown) => (k === 'fadeIn' || k === 'fadeOut' ? Math.abs((a as number) - (b as number)) < 2e-3 : same(a, b));

function put(l: Layer, parts: Parts): Layer {
  const out: Layer = { ...l, params: { ...l.params } };
  for (const [k, v] of Object.entries(parts)) {
    if (k.startsWith('p.')) { if (v === undefined) delete out.params[k.slice(2)]; else out.params[k.slice(2)] = v as ParamMap[string]; }
    else if (k === 'masks') out.masks = (v as Mask[] | undefined) ?? [];
    else if (k === 'effects') { if (v) out.effects = v as Effect[]; else delete out.effects; }
    else if (k === 'clipBelow') { if (v) out.clipBelow = true; else delete out.clipBelow; }
    else if (k === 'gain' || k === 'fx') { const { [k]: _, ...rest } = out.sound!; out.sound = v === undefined ? rest as Layer['sound'] : { ...rest, [k]: v } as Layer['sound']; }
    else (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** the template with these of the clip's values, keyframes counted from the clip's `at` */
function take(t: ClipTemplate, parts: Parts, at: number, fps: number): ClipTemplate {
  const to: Move = (x) => onFrame(x - at, fps);
  const out: ClipTemplate = { ...t, params: { ...t.params } };
  for (const [k, v] of Object.entries(parts)) {
    if (k.startsWith('p.')) { const key = k.slice(2); if (v === undefined) delete out.params[key]; else out.params[key] = moveMap({ [key]: v } as ParamMap, to)[key]; }
    else if (k === 'masks') { if (v) out.masks = moveList(v as Mask[], to); else delete out.masks; }
    else if (k === 'effects') { if (v) out.effects = moveList(v as Effect[], to); else delete out.effects; }
    else if (k === 'gain') { const { gain: _, ...rest } = out.sound ?? {}; out.sound = v === undefined ? rest : { ...rest, gain: v as number }; }
    else if (k === 'fx') { const { fx: _, ...rest } = out.sound ?? {}; out.sound = v === undefined ? rest : { ...rest, fx: moveSound(v as DawEffect[], to) }; }
    else if (v === undefined) delete (out as unknown as Record<string, unknown>)[k];
    else (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** a template of a clip as it is now */
export function templateFrom(l: Layer, id: string, name: string, fps: number): ClipTemplate {
  const t: ClipTemplate = { id, name, kind: l.kind, params: {}, fadeIn: 0, fadeOut: 0, ...(hasSound(l) ? { sound: {} } : {}) };
  return JSON.parse(JSON.stringify(take(t, partsOf(t, l), l.start, fps))) as ClipTemplate;
}

// ---- the rule ------------------------------------------------------------------------------------------------------

/** the template that takes the changes made on its clips: its id, or `true` for whichever one a changed clip uses */
export type OpenTemplate = string | true | null;

/**
 * The project with every clip as its template has it. `was`: the project before the edit; only what the edit touched is
 * looked at. A change to what a template sets goes into the template when it is `open`, else it is undone, and the clip is
 * listed in `blocked`. `first`: the clip whose change counts when several of one template's clips were changed at once.
 */
export function syncTemplates(p: Project, was: Project | undefined, open: OpenTemplate = null, first?: string): { project: Project; blocked: Layer[] } {
  const blocked: Layer[] = [];
  let list = templatesOf(p);
  if (!list.length || p === was) return { project: p, blocked };
  const old = new Map(was ? templatesOf(was).map((t) => [t.id, t]) : []);
  /** a container's frame rate (a composition can have its own) */
  const rateOf = (q: Project, c: Project | Comp) => { const r = c === q ? q.fps : compOutput(q, c as Comp).fps; return r > 0 ? r : 30; };
  const pairs = [p as Project | Comp, ...(p.comps ?? [])].map((c, i) => ({ c, o: i ? was?.comps?.find((x) => x.id === (c as Comp).id) : was }));
  const before = (o: Project | Comp | undefined) => new Map(o?.layers.map((l) => [l.id, l]));
  /** a clip that used this same template before the edit */
  const kept = (o: Layer | undefined, l: Layer): o is Layer => !!o?.tpl && o.tpl.id === l.tpl!.id;

  /** clips whose fade at a cut edge was set again: the edge has its fade back */
  const uncut = new Map<string, Layer['tpl']>();
  if (open !== null) {
    const changed = pairs.filter(({ c, o }) => c.layers !== o?.layers).flatMap(({ c, o }) => {
      const m = before(o);
      return c.layers.filter((l) => l !== m.get(l.id) && templateOf(p, l) && kept(m.get(l.id), l)).map((l) => ({ l, fps: rateOf(p, c) }));
    }).sort((a, b) => Number(b.l.id === first) - Number(a.l.id === first));
    const taken = new Set<string>();
    for (const { l, fps } of changed) {
      const t = list.find((x) => x.id === l.tpl!.id)!;
      if ((open !== true && t.id !== open) || taken.has(t.id) || old.get(t.id) !== t) continue; // (changed as a template: that stands)
      const has = partsOf(t, l), want = wanted(t, l, fps);
      const diff = Object.fromEntries(Object.entries(has).filter(([k, v]) => !samePart(k, v, want[k])));
      if (!Object.keys(diff).length) continue;
      taken.add(t.id);
      const { cutIn, cutOut, ...tpl } = l.tpl!;
      if ((cutIn && 'fadeIn' in diff) || (cutOut && 'fadeOut' in diff)) uncut.set(l.id, { ...tpl, ...(cutIn && !('fadeIn' in diff) ? { cutIn } : {}), ...(cutOut && !('fadeOut' in diff) ? { cutOut } : {}) });
      const next = take(t, diff, l.tpl!.at, fps);
      list = list.map((x) => (x === t ? next : x));
    }
    if (taken.size) p = { ...p, templates: list };
  }

  const byId = new Map(list.map((t) => [t.id, t]));
  const fresh = list.some((t) => old.get(t.id) !== t);
  const layersOf = (c: Project | Comp, o: Project | Comp | undefined): Layer[] => {
    const fps = rateOf(p, c), regrid = !was || !o || rateOf(was, o) !== fps;
    if (!fresh && !regrid && c.layers === o?.layers) return c.layers;
    const m = before(o);
    let any = false;
    const out = c.layers.map((l) => {
      if (uncut.has(l.id)) { l = { ...l, tpl: uncut.get(l.id) }; any = true; }
      const t = isObj(l.tpl) && isNum(l.tpl.at) ? byId.get(l.tpl.id) : undefined;
      if (!t) return l;
      const prev = m.get(l.id), still = old.get(t.id) === t;
      if (l === prev && still && !regrid) return l;
      const has = partsOf(t, l), want = wanted(t, l, fps);
      const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => !samePart(k, v, has[k])));
      if (!Object.keys(diff).length) return l;
      // it was as its template has it, and an edit changed that (not: its sound came on, or it became another kind of clip)
      if (still && kept(prev, l) && prev.kind === l.kind && hasSound(prev) === hasSound(l)) blocked.push(l);
      any = true;
      const next = put(l, diff);
      return prev && same(next, prev) ? prev : next;
    });
    return any ? out : c.layers;
  };
  const layers = layersOf(p, was);
  if (layers !== p.layers) p = { ...p, layers };
  if (p.comps?.length) {
    const comps = p.comps.map((c) => { const ls = layersOf(c, was?.comps?.find((x) => x.id === c.id)); return ls === c.layers ? c : { ...c, layers: ls }; });
    if (comps.some((c, i) => c !== p.comps![i])) p = { ...p, comps };
  }
  return { project: blocked.length && was ? settle(p, was) : p, blocked };
}

/** what was put back whole is the same object again, so that an edit that came to nothing is no step of the history */
function settle(p: Project, was: Project): Project {
  const list = <T>(a: T[], b: T[] | undefined): T[] => (b && a.length === b.length && a.every((x, i) => x === b[i]) ? b : a);
  const whole = <T extends object>(a: T, b: T | undefined): T => {
    if (!b) return a;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>;
    return [...keys].every((k) => a[k] === b[k]) ? b : a;
  };
  const inner = <T extends Project | Comp>(c: T, o: T | undefined): T => { const layers = list(c.layers, o?.layers); return whole(layers === c.layers ? c : { ...c, layers }, o); };
  if (p.comps) { const comps = list(p.comps.map((c) => inner(c, was.comps?.find((x) => x.id === c.id))), was.comps); p = { ...p, comps }; }
  return inner(p, was);
}

/** every clip that uses the template, in all compositions */
export const clipsUsing = (p: Project, id: string): Layer[] => [p as Project | Comp, ...(p.comps ?? [])].flatMap((c) => c.layers.filter((l) => l.tpl?.id === id));

/** a clip was cut in two: each half keeps its side's fade only */
export function cutTemplate(left: { tpl?: Layer['tpl'] }, right: { tpl?: Layer['tpl'] }) {
  if (left.tpl) left.tpl = { ...left.tpl, cutOut: true };
  if (right.tpl) right.tpl = { ...right.tpl, cutIn: true };
}
