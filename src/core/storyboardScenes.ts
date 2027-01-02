// The storyboard as one timeline per scene (spec: design/script.md "One timeline per scene").
//
// What is stored: a comp per scene of the script (`kind: 'storyboard'`, `storyboard.scene` = the scene's node id), its own times
// from 0 (the scene's start) to its duration (the scene's length), holding the scene's action blocks, labels, dialogue lines and
// pictures; and one *master* comp (`kind: 'storyboard'`, no `scene`) that places the scene comps one after another (a `comp` clip
// each) and keeps the storyboard's settings (pace, ripple). Edit lists the master with the scenes under it.
//
// What the storyboard works on: the scenes *combined* into one comp, laid end to end, each scene drawn as a `block` clip on the
// Scenes track (its id is the scene comp's id), exactly the comp the storyboard operations (core/storyboardOps.ts) were written
// for. `combine` builds it, `split` cuts an edited one back into the scene comps and the master. A clip that is not the script's
// (a picture) belongs to the scene its start is in: that is all that ties it to a scene, so a picture moved into another scene
// goes to that scene's comp. All pure.
import { isAnimated } from './params';
import { shiftSoundFx, soundFxOf } from './soundFx';
import { isSceneClip, labelsOnTracks, SB_TRACK, sceneAt, sceneClipsOf, sortTracks } from './storyboardTracks';
export { isSceneClip, sceneAt, sceneClipsOf };
import type { Comp, Layer, ParamMap, Project, Track } from './types';

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
/** the master's clip of a scene comp */
const newCompLayer = (c: Comp, start: number): Layer => ({
  id: uid('l'), name: c.name, kind: 'comp', comp: c.id, enabled: true, start, end: r6(start + c.duration), fadeIn: 0, fadeOut: 0, blend: 'normal', params: {}, masks: [],
});
const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;

/** the master's own track (one comp clip per scene) */
export const SEQ_TRACK = 'sb_seq';
/** the track a new storyboard starts with for its pictures */
export const FIRST_PIC_TRACK: Track = { id: 'sb_pic', name: 'Pictures' };

/** a clip of the master that stands for a scene (the sync places these). Every other clip of the master, and its other tracks, is
 *  the person's own (a sound under the whole storyboard, a picture over it) and is left as it is */
const isSeqClip = (l: Layer, scenes: Set<string>): boolean =>
  l.kind === 'comp' && (l.track === SEQ_TRACK ? l.locked === true || scenes.has(l.comp!) : !l.track && scenes.has(l.comp!));

export const isSceneComp = (c: Pick<Comp, 'kind' | 'storyboard'> | null | undefined): boolean => c?.kind === 'storyboard' && typeof c.storyboard?.scene === 'string';
export const isMasterComp = (c: Pick<Comp, 'kind' | 'storyboard'> | null | undefined): boolean => c?.kind === 'storyboard' && typeof c.storyboard?.scene !== 'string';

/** the storyboard's settings comp (one per project at most) */
export const masterOf = (comps: Comp[] | undefined): Comp | undefined => comps?.find(isMasterComp);
/** the scene comp that shows a script node */
export const sceneCompOf = (comps: Comp[] | undefined, node: string): Comp | undefined => comps?.find((c) => isSceneComp(c) && c.storyboard!.scene === node);

const shiftMap = (m: ParamMap, dt: number): ParamMap => {
  let out: ParamMap | null = null;
  for (const [k, v] of Object.entries(m)) {
    if (!isAnimated(v) || !v.$k?.length) continue;
    out ??= { ...m };
    out[k] = { ...v, $k: v.$k.map((kf) => ({ ...kf, t: r6(kf.t + dt) })) };
  }
  return out ?? m;
};
/** a clip moved by `dt` seconds with its keyframes (they are in the comp's time) */
export function shiftLayer(l: Layer, dt: number): Layer {
  if (!dt) return l;
  const out: Layer = { ...l, start: r6(l.start + dt), end: r6(l.end + dt), params: shiftMap(l.params, dt) };
  if (l.masks?.length) out.masks = l.masks.map((m) => { const p = shiftMap(m.params, dt); return p === m.params ? m : { ...m, params: p }; });
  if (l.effects?.length) out.effects = l.effects.map((e) => { const p = shiftMap(e.params, dt); return p === e.params ? e : { ...e, params: p }; });
  if (l.sound?.fx?.length) { out.sound = JSON.parse(JSON.stringify(l.sound)) as Layer['sound']; shiftSoundFx(soundFxOf(out), dt); }
  if (l.tpl) out.tpl = { ...l.tpl, at: r6(l.tpl.at + dt) };
  return out;
}

const SCRIPT_TRACKS: Track[] = [
  { id: SB_TRACK.scene, name: 'Scenes' },
  { id: SB_TRACK.action, name: 'Action' },
  { id: SB_TRACK.dialogue, name: 'Dialogue' },
];
const isScriptTrackId = (id: string) => id === SB_TRACK.scene || id === SB_TRACK.action || id === SB_TRACK.dialogue;

/** every track of several lists, once, each where its own list has it (after the track before it there) */
export function mergeTracks(lists: Track[][]): Track[] {
  const out: Track[] = [];
  const have = new Set<string>();
  for (const list of lists) {
    let after = -1;
    for (const t of list) {
      const i = out.findIndex((x) => x.id === t.id);
      if (i >= 0) { after = i; continue; }
      out.splice(after + 1, 0, t);
      have.add(t.id);
      after = after + 1;
    }
  }
  return out;
}

/** the scene comps in the master's order (then any it does not place, as listed) */
function ordered(master: Comp | undefined, scenes: Comp[]): Comp[] {
  const byId = new Map(scenes.map((c) => [c.id, c]));
  const out: Comp[] = [];
  const seen = new Set<string>();
  for (const l of [...(master?.layers ?? [])].sort((a, b) => a.start - b.start)) {
    if (l.kind !== 'comp' || !l.comp || !byId.has(l.comp) || seen.has(l.comp) || (l.track && l.track !== SEQ_TRACK)) continue;
    seen.add(l.comp);
    out.push(byId.get(l.comp)!);
  }
  for (const c of scenes) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  return out;
}

/** a scene comp drawn as the scene clip of the combined comp */
function sceneClip(c: Comp, start: number, dur: number): Layer {
  const l: Layer = {
    id: c.id, name: c.name, kind: 'gen', gen: 'block', enabled: true, start, end: r6(start + dur), fadeIn: 0, fadeOut: 0, blend: 'normal',
    params: { kind: 'scene', title: c.name, estimated: c.storyboard?.estimated === true }, masks: [], track: SB_TRACK.scene,
    script: { node: c.storyboard!.scene!, line: -1 },
  };
  if (c.storyboard?.locked) l.locked = true;
  return l;
}

/** a storyboard written before scenes had comps of their own: the master holds the script's clips itself */
export const isOldStoryboard = (master: Comp | undefined): boolean => !!master && master.layers.some((l) => !!l.script) && !master.layers.some((l) => l.track === SEQ_TRACK);

let memo: { comps: Comp[] | undefined; out: Comp | undefined } | null = null;

/**
 * The storyboard as one comp: the scene comps end to end (in the master's order), each with a scene clip; the tracks of all of them
 * (the script's on top). Its id is the master's. Undefined when the project has no storyboard. The last answer is kept for the same
 * list of comps (the editor asks on every change).
 */
export function combine(comps: Comp[] | undefined): Comp | undefined {
  if (memo && memo.comps === comps) return memo.out;
  const out = combineNow(comps);
  memo = { comps, out };
  return out;
}

function combineNow(comps: Comp[] | undefined): Comp | undefined {
  const master = masterOf(comps);
  const scenes = (comps ?? []).filter(isSceneComp);
  if (!master && !scenes.length) return undefined;
  // the old single comp is already the combined one (the first commit cuts it into scenes)
  if (isOldStoryboard(master)) return master;
  const list = ordered(master, scenes);
  let tracks = mergeTracks([...list.map((c) => c.tracks.filter((t) => t.id !== SB_TRACK.scene)), SCRIPT_TRACKS]);
  if (!tracks.some((t) => !isScriptTrackId(t.id))) tracks = [FIRST_PIC_TRACK, ...tracks];
  tracks = sortTracks(tracks);
  const layers: Layer[] = [];
  let t = 0;
  for (const c of list) {
    const d = Math.max(0, c.duration);
    layers.push(sceneClip(c, t, d));
    for (const l of c.layers) layers.push(shiftLayer(l, t));
    t = r6(t + d);
  }
  const base: Comp = master ?? { id: uid('c'), name: 'Storyboard', kind: 'storyboard', duration: 1, tracks: [], layers: [], background: list[0]?.background ?? '#0d0d12', storyboard: { ripple: true } };
  const end = layers.reduce((m, l) => Math.max(m, l.end), t);
  return { ...base, tracks, layers, duration: Math.max(1, r6(end)) };
}


/** which scene each clip belongs to: the script's by their node, every other clip by where it starts */
export function homes(c: Comp): Map<string, Layer> {
  const scenes = sceneClipsOf(c);
  const byNode = new Map(scenes.map((s) => [s.script!.node, s]));
  const out = new Map<string, Layer>();
  for (const l of c.layers) {
    if (isSceneClip(l)) continue;
    const s = (l.script && l.script.line >= 0 ? byNode.get(l.script.node) : undefined) ?? sceneAt(scenes, l.start);
    if (s) out.set(l.id, s);
  }
  return out;
}

/** times are kept to 6 decimals here (r6): a stored one with more (a frame's 449/30) is the same time, not a change — else every
 *  write would rewrite comps that did not change, and the writes that follow a change would answer each other for ever */
const r6json = (_k: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);
const same = (a: unknown, b: unknown) => JSON.stringify(a, r6json) === JSON.stringify(b, r6json);
const tidy = <T extends object>(o: T): T => { for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]; return o; };

/**
 * A combined comp cut back into the project's comps: a scene comp per scene clip (its clips from the scene's start, its length the
 * scene's), the master placing them in order, every other comp as it was. Scene comps the combined one no longer has go. Comps that
 * did not change are the same objects. The storyboard's comps take the place of the first storyboard comp in the list.
 */
export function split(combined: Comp, comps: Comp[]): Comp[] {
  const prev = new Map(comps.map((c) => [c.id, c]));
  const scenes = sceneClipsOf(combined);
  const home = homes(combined);
  const tracks = sortTracks(combined.tracks).filter((t) => t.id !== SB_TRACK.scene);
  const sceneComps: Comp[] = scenes.map((s) => {
    const was = prev.get(s.id);
    const layers: Layer[] = [];
    for (const l of combined.layers) {
      if (home.get(l.id) !== s) continue;
      const x = shiftLayer(l, -s.start);
      // a picture follows the scene it is in, nothing else (the old link to a line is dropped)
      if (x.anchor !== undefined && !x.script) { const { anchor: _a, ...rest } = x; layers.push(rest as Layer); } else layers.push(x);
    }
    const sb = tidy({ ...(was?.storyboard ?? {}), scene: s.script!.node, estimated: s.params.estimated === true ? true : undefined, locked: s.locked ? true : undefined, pace: undefined, ripple: undefined });
    const next: Comp = tidy({
      ...(was ?? {}),
      id: s.id, name: String(s.params.title || s.name || 'Scene'), kind: 'storyboard' as const,
      background: was?.background ?? combined.background,
      storyboard: sb, duration: r6(Math.max(0, s.end - s.start)), tracks, layers,
    });
    return was && same(was, next) ? was : next;
  });
  const old = comps.find((c) => c.id === combined.id) ?? masterOf(comps);
  const kept = old && !isOldStoryboard(old) ? old : undefined;
  const sceneIds = new Set([...sceneComps.map((c) => c.id), ...comps.filter(isSceneComp).map((c) => c.id)]);
  const byScene = new Map((kept?.layers ?? []).filter((l) => isSeqClip(l, sceneIds)).map((l) => [l.comp!, l]));
  const own = (kept?.layers ?? []).filter((l) => !isSeqClip(l, sceneIds));
  const seqTrack: Track = { id: SEQ_TRACK, name: 'Scenes' };
  const masterTracks = !kept?.tracks.length ? [seqTrack] : kept.tracks.some((x) => x.id === SEQ_TRACK) ? kept.tracks : [seqTrack, ...kept.tracks];
  let t = 0;
  const seq: Layer[] = sceneComps.map((sc) => {
    const was = byScene.get(sc.id);
    const l: Layer = was ? { ...was } : newCompLayer(sc, 0);
    l.name = sc.name; l.start = r6(t); l.end = r6(t + sc.duration); l.track = SEQ_TRACK; l.locked = true;
    t = r6(t + sc.duration);
    return was && same(was, l) ? was : l;
  });
  const settings = tidy({ ...(combined.storyboard ?? {}), scene: undefined, estimated: undefined, locked: undefined });
  const master: Comp = tidy({
    ...(old && !isOldStoryboard(old) ? old : {}),
    id: combined.id, name: combined.name || 'Storyboard', kind: 'storyboard' as const, background: combined.background,
    storyboard: settings, tracks: masterTracks, layers: [...seq, ...own], duration: Math.max(1, t),
  });
  const masterOut = old && same(old, master) ? old : master;
  const out: Comp[] = [];
  let placed = false;
  for (const c of comps) {
    if (c.kind !== 'storyboard') { out.push(c); continue; }
    if (!placed) { out.push(masterOut, ...sceneComps); placed = true; }
  }
  if (!placed) out.push(masterOut, ...sceneComps);
  return out;
}

/** a storyboard in an older shape brought up to date, once when the project is opened (editor/main.tsx; written with the next save):
 *  one comp (before scenes had comps of their own) cut into scenes, and labels still on the Action track (before they lay on a picture
 *  track) put on the Text track. Anything that fails leaves the project as it was. */
export function sceneStoryboards<P extends Pick<Project, 'comps'>>(p: P): P {
  const m = masterOf(p.comps);
  if (!m) return p;
  try {
    let comps = p.comps ?? [];
    if (isOldStoryboard(m)) comps = split(m, comps);
    const c = combine(comps);
    const moved = c ? labelsOnTracks(c) : c;
    if (c && moved && moved !== c) comps = applyCombined(comps, moved);
    return comps === p.comps ? p : { ...p, comps };
  } catch (e) { console.error('storyboard: could not bring it up to date', e); return p; }
}

/** the comps after the storyboard became `combined`: the same array when nothing changed */
export function applyCombined(comps: Comp[], combined: Comp): Comp[] {
  const next = split(combined, comps);
  return next.length === comps.length && next.every((c, i) => c === comps[i]) ? comps : next;
}

/** where a scene of the combined comp starts and ends (null: no such scene) */
export function sceneSpan(c: Comp, sceneId: string): { start: number; end: number } | null {
  const s = c.layers.find((l) => l.id === sceneId && isSceneClip(l));
  return s ? { start: s.start, end: s.end } : null;
}

/** the master's clips as they should be: one per scene comp in its order, each as long as the comp is now (null: they already are) */
function packedSeq(master: Comp, scenes: Comp[]): Layer[] | null {
  const list = ordered(master, scenes);
  const sceneIds = new Set(scenes.map((c) => c.id));
  const now = master.layers.filter((l) => isSeqClip(l, sceneIds));
  const byScene = new Map(now.map((l) => [l.comp!, l]));
  let t = 0, same = now.length === list.length;
  const seq = list.map((sc, i) => {
    const was = byScene.get(sc.id);
    const start = r6(t), end = r6(t + Math.max(0, sc.duration));
    t = end;
    if (was && was.start === start && was.end === end && was.name === sc.name && now[i] === was) return was;
    same = false;
    return { ...(was ?? newCompLayer(sc, 0)), name: sc.name, start, end, track: SEQ_TRACK, locked: true };
  });
  return same ? null : [...seq, ...master.layers.filter((l) => !isSeqClip(l, sceneIds))];
}

/** an edit rule (editor/store.ts RULES): after any edit the master places the scene comps one after another, each as long as its comp
 *  is (a scene made longer in Edit moves the ones after it), in the same undo step */
export function syncMaster(before: Project, after: Project): Project {
  if (after.comps === before.comps || !after.comps?.length) return after;
  const master = masterOf(after.comps);
  if (!master || isOldStoryboard(master)) return after;
  const seq = packedSeq(master, after.comps.filter(isSceneComp));
  if (!seq) return after;
  const sceneIds = new Set(after.comps.filter(isSceneComp).map((c) => c.id));
  const duration = Math.max(1, seq.reduce((m, l) => (isSeqClip(l, sceneIds) || l.track === SEQ_TRACK ? Math.max(m, l.end) : m), 0));
  return { ...after, comps: after.comps.map((c) => (c === master ? { ...master, layers: seq, duration } : c)) };
}
