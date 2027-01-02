// The Edit stage for an AI: tools that read and change the timeline — place footage, move, trim, split, set clip
// properties and parameters (with keyframes), effects, transitions, tracks, compositions. Names, descriptions and
// schemas are in core/editTools.ts (the MCP endpoint lists them too); what they do is here, in the page, so every
// change is a store edit of its own ("Agent · …" in the history) and Ctrl+Z takes back one tool call at a time.
// They follow the editor's own rules (frames, trim limits, ripple, transitions on overlaps), reusing its helpers.
// All of them act on the composition open in the editor (`cur()`); `edit_composition` switches it.
import type { Draft } from 'immer';
import { allGenerators, getGen } from '../gen/registry';
import { effectDef, EFFECTS } from '../comp/effects';
import { shownTime } from '../comp/effects/screen';
import { transDef } from '../comp/transDefs';
import { BLEND_MODES, type Animated, type BlendMode, type Effect, type Keyframe, type Layer, type Modulation, type ParamMap, type Prim, type Track } from '../core/types';
import { CAMERA_PARAMS } from '../comp/common';
import { EDIT_TOOL_SPECS } from '../core/editTools';
import { onFrame } from '../core/frames';
import { baseAt, EASINGS, isAnimated, paramLabel, setKey, setMods, simplify, type ParamDef } from '../core/params';
import { cloneLayer, newCompLayer, newGenLayer, newMediaLayer } from '../core/project';
import { SCENE3D_GEN } from '../core/scene3dPic';
import { isRemapped, setRemap, sourceTime } from '../core/remap';
import { tagsOf } from '../core/tags';
import { clipsUsing, cutTemplate, fitsTemplate, templateOf, templatesOf } from '../core/templates';
import { applyTemplate, createTemplate, deleteTemplate, detachTemplate, renameTemplate } from './templateActions';
import { allLayers, auditionOf, canNest, containerOf, fitsTrack, hasInPoint, insertIndex, isAudioClip, isAudioTrack, newTrack, playRate, rippleClamp, rippleSet, trackFree, trimLimits, type Container } from '../core/timeline';
import { knownTrans, prevClip, TRANSITIONS } from '../core/transitions';
import { libraryShaders } from '../gen/userShaders';
import { stringifyCorners } from '../core/screenTrack';
import type { XY } from '../core/xform';
import { trackScreen } from './screenActions';
import { list, seconds, str, type AgentResult, type AgentTool } from './agentTools';
import { layerDefs } from './dopesheet';
import { addedEffect, newEffect, removeEffects, worksOn } from './effectActions';
import { store, outNow, viewNow } from './store';
import { addTrack, compact, createComp, cur, duplicateComp, deleteClips, deleteTrack, editComp, editTrack, moveTrack, renameComp, showComp, shiftClipKeys, shiftClips, srcSpan } from './tracks';
import { addTransition, editTransition, removeTransition, setTransType, transRoom } from './transitionActions';
import { FX_DEFS, newEffect as newDawEffect, playableFx, presetParams } from '../core/daw';
import { newAudioLayer, uid } from '../core/project';
import { BAND_DEFS, bandMap, bandsOf, inRange, soundFxDefs } from '../core/soundFx';
import type { DawEffect, DawFxType, Project } from '../core/types';
import { listFiles } from './daw/state';
import { mixOf, stemDocs } from '../core/stems';
import { setSound, setSoundGain, soundLength, soundName, splitAudio } from './clipSoundActions';
import { outputOf } from '../core/output';

const P = () => store.state.project;
const fps = () => outNow().fps || 30;
const fr = (t: number) => onFrame(t, fps());
const r2 = (x: number) => +x.toFixed(2);
const r3 = (x: number) => +x.toFixed(3);
const t2 = (x: number) => x.toFixed(2);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const compName = () => (store.state.comp ? P().comps?.find((c) => c.id === store.state.comp)?.name ?? store.state.comp : 'main');
const where = () => `"${compName()}"`;
const num = (v: unknown, what: string) => { const n = Number(v); if (typeof v === 'boolean' || v === null || v === '' || !Number.isFinite(n)) throw new Error(`${what}: “${String(v)}” is not a number`); return n; };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** one undo step of the open composition: `fn` gets its draft and the project's */
function edit(label: string, fn: (c: Draft<Container>, p: Draft<ReturnType<typeof P>>) => void) {
  store.edit((p) => fn(containerOf(p, store.state.comp) as Draft<Container>, p), { label });
}

// ---- finding things -----------------------------------------------------------------------------------------------

function clipOf(id: unknown): Layer {
  const l = cur().layers.find((x) => x.id === str(id).trim());
  if (!l) throw new Error(`no clip [${str(id)}] in ${where()} (edit_get_timeline lists the clips)`);
  return l;
}
const clipsOf = (ids: unknown): Layer[] => {
  const a = [...new Set(list<unknown>(ids).map((x) => str(x).trim()).filter(Boolean))];
  if (!a.length) throw new Error('no clip ids given');
  return a.map(clipOf);
};
function trackOf(ref: unknown): Track {
  const r = str(ref).trim();
  const ts = cur().tracks;
  const t = r === 'top' ? ts[ts.length - 1] : r === 'bottom' ? ts[0] : ts.find((x) => x.id === r) ?? ts.find((x) => x.name.toLowerCase() === r.toLowerCase());
  if (!t) throw new Error(`no track "${r}" in ${where()} (tracks: ${[...ts].reverse().map((x) => `[${x.id}] "${x.name}"`).join(', ')})`);
  return t;
}
const trackName = (c: Container, id?: string) => c.tracks.find((t) => t.id === id)?.name ?? '?';
const isLocked = (c: Container, l: Layer) => !!l.locked || !!c.tracks.find((t) => t.id === l.track)?.locked;

/** split clips into those that can be edited and those that are locked, with the sentence about the latter */
function editable(ls: Layer[]): { ok: Layer[]; note: string } {
  const c = cur();
  const ok = ls.filter((l) => !isLocked(c, l));
  const locked = ls.filter((l) => isLocked(c, l));
  return { ok, note: locked.length ? `Left alone (locked): ${locked.map((l) => `[${l.id}]`).join(', ')}.` : '' };
}

// ---- describing --------------------------------------------------------------------------------------------------

function sourceText(l: Layer): string {
  if (l.kind === 'comp') return `comp "${P().comps?.find((c) => c.id === l.comp)?.name ?? l.comp}"`;
  if (l.kind === 'gen') return `generator ${l.gen}`;
  if (l.kind === 'audio') return `sound ${l.sound?.src.startsWith('wave:') ? `(Wave edit ${l.sound.src.slice(5)})` : l.sound?.src ?? '?'}`;
  return `${l.kind === 'video' ? 'footage' : 'picture'} ${l.media}`;
}

const keyedParams = (l: Layer) => Object.entries(l.params).filter(([, v]) => isAnimated(v) && (v.$k?.length || v.$mod?.length)).map(([k]) => k);

function clipLine(l: Layer, c: Container): string {
  const bits: string[] = [];
  const off = typeof l.params.offset === 'number' ? l.params.offset : 0;
  const sp = (l.kind === 'video' || l.kind === 'audio') && typeof l.params.speed === 'number' ? l.params.speed : 1;
  if (off) bits.push(`in ${t2(off)}`);
  if (sp !== 1) bits.push(`×${sp}`);
  if (l.kind === 'audio') { if (l.sound?.gain) bits.push(`${l.sound.gain > 0 ? '+' : ''}${t2(l.sound.gain)} dB`); if (l.params.loop === true) bits.push('loop'); }
  if (l.sound?.fx?.length) bits.push(`sound fx ${l.sound.fx.map((f) => `${f.type}${f.on ? '' : '(off)'}`).join(',')}`);
  else if (l.kind === 'video' && l.sound?.split) bits.push(`sound split to [${l.sound.split}]`);
  else if (l.kind === 'video' && l.sound?.on) bits.push('plays its sound');
  if (isRemapped(l)) bits.push('time remap');
  if (l.fadeIn || l.fadeOut) bits.push(`fade ${l.fadeIn || 0}/${l.fadeOut || 0}`);
  if (l.blend !== 'normal') bits.push(l.blend);
  if (l.tag) bits.push(`tag ${l.tag}`);
  const tpl = templateOf(P(), l);
  if (tpl) bits.push(`template "${tpl.name}"`);
  if (!l.enabled) bits.push('OFF');
  if (l.solo) bits.push('solo');
  if (l.locked) bits.push('locked');
  if (l.clipBelow) bits.push('clip-below');
  if (l.trans) bits.push(`← ${l.trans.type} ${l.trans.a}/${l.trans.b}`);
  if (l.effects?.length) bits.push(`fx: ${l.effects.map((e) => `${e.type}${e.enabled ? '' : '(off)'}`).join(',')}`);
  if (l.masks.length) bits.push(`${l.masks.length} mask${l.masks.length === 1 ? '' : 's'}`);
  const keyed = keyedParams(l);
  if (keyed.length) bits.push(`keyed: ${keyed.join(',')}`);
  void c;
  return `[${l.id}] "${clip(l.name, 40)}" ${sourceText(l)} ${t2(l.start)}–${t2(l.end)} (${t2(l.end - l.start)} s)${bits.length ? ` · ${bits.join(' · ')}` : ''}`;
}

export function timelineTool(x: Record<string, unknown>): AgentResult {
  const p = P(), c = cur();
  const only = str(x.track).trim() ? trackOf(x.track) : undefined;
  const from = x.from !== undefined ? seconds(x.from, 'from') : -Infinity, to = x.to !== undefined ? seconds(x.to, 'to') : Infinity;
  const s = store.state;
  const sel = [...new Set([s.sel.layerId, ...(s.sel.layerIds ?? [])].filter((v): v is string => !!v))];
  const lines = [
    `Composition ${where()}${store.state.comp ? ` [${store.state.comp}]` : ''}: ${c.duration ? `${t2(c.duration)} s` : ''} · output ${outText(p, store.state.comp)} · edit mode ${s.editMode}`,
    `Playhead ${t2(store.time)} s · selected: ${sel.length ? sel.map((id) => `[${id}]`).join(' ') : 'nothing'}${s.comp ? ' · (main timeline: edit_composition open main)' : ''}`,
    `Tags: ${tagsOf(p).map((t) => `${t.n}${t.label ? ` ${t.label}` : ''}`).join(', ')} · footage: ${s.media.length} (edit_list_media) · compositions: ${(p.comps ?? []).map((k) => `[${k.id}] "${k.name}" ${t2(k.duration)} s`).join(', ') || 'none'}`,
    'Tracks, top first (upper tracks draw over lower ones; on one track a later clip draws over an earlier one, an overlap is a transition). AUDIO tracks come last: they hold sound (audio clips), are heard besides the song, and have a level / pan / effects each:',
  ];
  const tracks = [...c.tracks].reverse().filter((t) => !only || t.id === only.id);
  for (const t of tracks) {
    const audio = t.kind === 'audio';
    const flags = [audio ? 'AUDIO' : '', t.hidden ? (audio ? 'muted' : 'hidden') : '', t.solo ? 'solo' : '', t.locked ? 'locked' : '', audio && t.volume ? `${t.volume > 0 ? '+' : ''}${t2(t.volume)} dB` : '', audio && t.pan ? `pan ${t2(t.pan)}` : '', audio && t.fx?.length ? `fx ${t.fx.map((f) => `${f.type}${f.on ? '' : '(off)'}`).join(',')}` : ''].filter(Boolean).join(' ');
    const clips = c.layers.filter((l) => l.track === t.id && l.end > from && l.start < to).sort((a, b) => a.start - b.start);
    lines.push(`▸ [${t.id}] "${t.name}"${flags ? ` (${flags})` : ''} · ${clips.length} clip${clips.length === 1 ? '' : 's'}`);
    for (const l of clips) lines.push(`    ${clipLine(l, c)}`);
  }
  if (!c.layers.length) lines.push('(no clips yet: edit_add_clips)');
  if (c.groups?.length) lines.push(`Groups: ${c.groups.map((g) => `"${g.name}" (${g.layerIds.length})`).join(', ')}`);
  return { content: lines.join('\n'), summary: 'read the timeline' };
}

// ---- parameters ---------------------------------------------------------------------------------------------------

const rangeText = (d: ParamDef) => (d.type === 'number' ? (d.min !== undefined || d.max !== undefined ? `${d.min ?? ''}…${d.max ?? ''}` : '') : d.type === 'select' && d.options ? d.options.join(' | ') : d.type === 'bool' ? 'true | false' : d.type);
const valText = (v: Prim | undefined) => (typeof v === 'number' ? String(r3(v)) : typeof v === 'string' ? JSON.stringify(v) : String(v));

/** a parameter's value, or its keys and modulation, in a line */
function paramValue(raw: unknown, def?: ParamDef): string {
  if (!isAnimated(raw as never)) return valText((raw ?? def?.default) as Prim);
  const a = raw as Animated;
  const parts: string[] = [];
  if (a.$k?.length) {
    const ks = [...a.$k].sort((x, y) => x.t - y.t);
    parts.push(`keys ${ks.slice(0, 8).map((k) => `${t2(k.t)}→${valText(k.v)}${k.e && k.e !== 'easeInOut' ? ` (${k.e})` : ''}`).join('  ')}${ks.length > 8 ? ` … +${ks.length - 8}` : ''}`);
  } else parts.push(valText(a.v as Prim));
  if (a.$mod?.length) parts.push(`mod ${a.$mod.map((m) => `${m.src}×${r3(m.amount)}`).join('+')}`);
  return parts.join(' · ');
}

function paramLines(map: ParamMap, defs: ParamDef[], all: boolean, indent: string): string[] {
  const out: string[] = [];
  const rest: string[] = [];
  for (const d of defs) {
    const raw = map[d.key];
    const changed = raw !== undefined && (isAnimated(raw as never) || raw !== d.default);
    if (all || changed) out.push(`${indent}${d.key}${d.label ? ` "${paramLabel(d)}"` : ''} = ${paramValue(raw, d)}   (${[rangeText(d), `default ${valText(d.default)}`, d.static ? 'not animatable' : '', all && d.hint ? d.hint : ''].filter(Boolean).join(' · ')})`);
    else rest.push(d.key);
  }
  if (!all && rest.length) out.push(`${indent}at their defaults: ${rest.join(', ')}`);
  return out;
}

export function clipTool(x: Record<string, unknown>): AgentResult {
  const all = x.all === true;
  const out: string[] = [];
  for (const l of clipsOf(x.ids)) {
    const c = cur(), p = P();
    const m = l.media ? store.state.media.find((q) => q.id === l.media) : undefined;
    const lim = trimLimits(l, viewNow(), store.state.media);
    out.push(
      `[${l.id}] "${l.name}" — ${sourceText(l)}`,
      `  timing: ${t2(l.start)}–${t2(l.end)} s (${t2(l.end - l.start)} s) on track [${l.track}] "${trackName(c, l.track)}" · fade in ${l.fadeIn} / out ${l.fadeOut} · blend ${l.blend} · ${l.enabled ? 'on' : 'OFF'}${l.solo ? ' · solo' : ''}${l.locked ? ' · locked' : ''}${l.clipBelow ? ' · clip to below' : ''}${l.tag ? ` · tag ${l.tag}` : ''}${l.color ? ` · tint ${l.color}` : ''}`,
      ...(m ? [`  footage: ${m.kind} ${m.width}×${m.height}${m.kind === 'video' ? ` · ${r2(m.duration)} s @ ${m.fps} fps` : ''}`] : []),
      ...(Number.isFinite(lim.maxEnd) ? [`  can be pulled out to ${t2(Math.max(lim.minStart, 0))}…${t2(lim.maxEnd)} s (the source ends there: loop and hold are off)`] : []),
      l.kind === 'gen' ? `  generator: ${getGen(l.gen)?.name ?? l.gen} (${getGen(l.gen)?.category ?? 'unknown'})` : '',
      ...(templateOf(p, l) ? [`  uses the template [${l.tpl!.id}] "${templateOf(p, l)!.name}": its look and sound settings are the template's (edit_templates)`] : []),
      '  parameters:',
      ...paramLines(l.params, layerDefs(l), all, '    '),
    );
    const sfx = playableFx(l.sound?.fx);
    if (sfx.length) out.push('  sound effects (applied first to last):', ...sfx.flatMap((e) => [`    ${e.type} (${e.on ? 'on' : 'off'})`, ...paramLines(e.params, soundFxDefs(e.type), all, '      '), ...bandsOf(e).flatMap((b, i) => (b.on ? [`      band ${i + 1} (${b.type}): ${BAND_DEFS.map((d) => `${d.key} ${paramValue(bandMap(b)[d.key], d)}`).join(' · ')}`] : []))]));
    const fx = l.effects ?? [];
    if (fx.length) {
      out.push('  effects (applied first to last):');
      fx.forEach((e) => {
        const d = effectDef(e.type);
        out.push(`    [${e.id}] ${e.type} (${e.enabled ? 'on' : 'off'})`, ...paramLines(e.params, d?.params ?? [], all, '      '));
      });
    }
    if (l.masks.length) out.push(`  masks: ${l.masks.map((q) => `${q.kind === 'path' ? 'path' : q.gen} ${q.op}${q.invert ? ' inverted' : ''}${q.enabled ? '' : ' (off)'}`).join('; ')}`);
    if (l.trans) out.push(`  transition in: ${l.trans.type} — ${l.trans.a} s before the cut / ${l.trans.b} s after${l.trans.params && Object.keys(l.trans.params).length ? ` · ${Object.entries(l.trans.params).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`);
  }
  return { content: out.filter(Boolean).join('\n'), summary: `read ${clipsOf(x.ids).length} clip(s)` };
}

export function mediaTool(x: Record<string, unknown>): AgentResult {
  const q = str(x.search).trim().toLowerCase();
  const limit = Math.max(1, Math.min(300, Math.floor(Number(x.limit)) || 60));
  const used = new Map<string, number>();
  for (const l of allLayers(P())) if (l.media) used.set(l.media, (used.get(l.media) ?? 0) + 1);
  const items = store.state.media
    .filter((m) => (!q || m.id.toLowerCase().includes(q)) && (!x.kind || m.kind === x.kind) && (x.unused !== true || !used.get(m.id)));
  const lines = items.slice(0, limit).map((m) => `${m.id} · ${m.kind}${m.kind === 'video' ? ` ${r2(m.duration)} s` : ''} · ${m.width}×${m.height}${m.kind === 'video' ? ` @ ${m.fps} fps` : ''} · used ${used.get(m.id) ?? 0}×${m.flow ? ' · has optical flow' : ''}`);
  const comps = (P().comps ?? []).map((k) => `[${k.id}] "${k.name}" · ${t2(k.duration)} s · ${k.layers.length} clips`);
  return {
    content: [`${items.length} footage item(s)${items.length > limit ? ` (showing ${limit}; limit raises it)` : ''}:`, ...(lines.length ? lines : ['(none)']), `Compositions (edit_add_clips comp):`, ...(comps.length ? comps : ['(none)'])].join('\n'),
    summary: `listed ${Math.min(items.length, limit)} footage item(s)`,
  };
}

const defLine = (d: ParamDef) => `  - ${d.key}${d.label ? ` "${paramLabel(d)}"` : ''} (${d.type}${d.static ? ', not animatable' : ''}): ${[rangeText(d), `default ${valText(d.default)}`, d.hint ?? ''].filter(Boolean).join(' · ')}`;

export function optionsTool(x: Record<string, unknown>): AgentResult {
  const what = str(x.what);
  const id = str(x.id).trim();
  if (what === 'generators') {
    const gens = allGenerators();
    if (id) {
      const g = getGen(id);
      if (!g) throw new Error(`no generator "${id}" (list without id)`);
      return { content: `${g.id} — ${g.name} [${g.category}]${g.blend ? ` · default blend ${g.blend}` : ''}\nparameters:\n${g.params.map(defLine).join('\n')}${g.presets ? `\npresets: ${Object.keys(g.presets).join(', ')}` : ''}\n(every clip also has the common parameters: edit_get_clip lists them)`, summary: `read generator ${id}` };
    }
    const by = new Map<string, string[]>();
    for (const g of gens) (by.get(g.category) ?? by.set(g.category, []).get(g.category)!).push(`${g.id}${g.name !== g.id ? ` (${g.name})` : ''}`);
    return { content: [...by.entries()].map(([k, v]) => `${k}: ${v.join(', ')}`).join('\n') + '\nlist_edit_options what=generators id=<id> shows the parameters.', summary: 'listed generators' };
  }
  if (what === 'effects') {
    if (id) {
      const d = effectDef(effectType(id));
      if (!d) throw new Error(`no effect "${id}" (list without id)`);
      return { content: `${d.type} — ${d.name} [${d.kind}]${d.hint ? `: ${d.hint}` : ''}\nparameters:\n${d.params.map(defLine).join('\n')}`, summary: `read effect ${id}` };
    }
    const shaders = libraryShaders().filter((s) => s.effect).map((s) => `shader:${s.file} (${s.name})`);
    return { content: [...EFFECTS.map((e) => `${e.type} — ${e.name}: ${e.hint ?? ''}`), ...(shaders.length ? [`shader effects: ${shaders.join(', ')}`] : [])].join('\n'), summary: 'listed effects' };
  }
  if (what === 'transitions') {
    if (id) {
      const d = transDef(id);
      if (!d) throw new Error(`no transition "${id}" (list without id)`);
      return { content: `${d.type} — ${d.name}: ${d.hint}${d.sides !== undefined ? `\ndefault length: ${d.sides} s each side` : ''}\nparameters:\n${d.params.map(defLine).join('\n')}`, summary: `read transition ${id}` };
    }
    const shaders = libraryShaders().filter((s) => s.transition).map((s) => `shader:${s.file} (${s.name})`);
    return { content: [...Object.values(TRANSITIONS).map((d) => `${d.type} — ${d.name}: ${d.hint}`), ...(shaders.length ? [`shader transitions: ${shaders.join(', ')}`] : [])].join('\n'), summary: 'listed transitions' };
  }
  throw new Error('what is "generators", "effects" or "transitions"');
}

// ---- values -------------------------------------------------------------------------------------------------------

/** a value for a parameter, checked against its definition (clamped numbers say so in `notes`) */
function coerce(def: ParamDef, v: unknown, notes: string[], who: string): Prim {
  if (def.type === 'number') {
    let n = num(v, `${who}.${def.key}`);
    const lo = def.min ?? -Infinity, hi = def.max ?? Infinity;
    if (n < lo || n > hi) { const c = Math.min(hi, Math.max(lo, n)); notes.push(`${who}.${def.key}: ${n} is outside ${rangeText(def)}, set to ${c}`); n = c; }
    return n;
  }
  if (def.type === 'bool') {
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === 'false') return v === 'true';
    throw new Error(`${who}.${def.key} is true or false`);
  }
  const s = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
  if (!s && v !== '') throw new Error(`${who}.${def.key} is a ${def.type === 'color' ? 'colour (#rrggbb or rgba(…))' : 'text'} value`);
  if (def.type === 'select' && def.options?.length) {
    const hit = def.options.find((o) => o === s) ?? def.options.find((o) => o.toLowerCase() === s.toLowerCase());
    if (hit === undefined) throw new Error(`${who}.${def.key} is one of ${def.options.join(' | ')}, not ${JSON.stringify(v)}`);
    return hit;
  }
  return s;
}

const MODS = ['rms', 'bass', 'mid', 'high', 'onset', 'centroid', 'beat', 'bar', 'lfo', 'sectionProgress', 'layerProgress'];

/** keyframes as a tool call gives them */
function readKeys(keys: Record<string, unknown>[], def: ParamDef, notes: string[], who: string, clock: (t: unknown) => number): Animated {
  const ks = keys.map((k): Keyframe => {
    const e = k.ease === undefined ? undefined : str(k.ease);
    if (e !== undefined && !EASINGS.includes(e as never)) throw new Error(`${who}.${def.key}: ease is one of ${EASINGS.join(' | ')}`);
    return { t: clock(k.t), v: coerce(def, k.v, notes, who), e: (e as Keyframe['e']) ?? (def.inheritEase ? 'linear' : 'easeInOut') };
  }).sort((p, q) => p.t - q.t);
  if (!ks.length) throw new Error(`${who}.${def.key}: keys is empty (clear: true drops the animation)`);
  return { $k: ks };
}

/** the stored value for what a tool call says about one parameter */
function nextValue(l: Layer, def: ParamDef, raw: unknown, spec: unknown, o: { at?: number; relative: boolean }, notes: string[], who: string): ParamMap[string] {
  const cur0 = raw as ParamMap[string] | undefined;
  const clock = (t: unknown) => fr(seconds(t, `${who}.${def.key} key time`) + (o.relative ? l.start : 0));
  const prim = typeof spec !== 'object' || spec === null;
  if (prim) {
    const v = coerce(def, spec, notes, who);
    if (o.at !== undefined) {
      if (def.static) throw new Error(`${who}.${def.key} cannot be animated (it has one value for the whole clip)`);
      return setKey(cur0, fr(o.at + (o.relative ? l.start : 0)), v, def.inheritEase ? 'linear' : undefined);
    }
    if (isAnimated(cur0 as never) && (cur0 as Animated).$k?.length) notes.push(`${who}.${def.key}: its keyframes were replaced by the value (give at to key it instead)`);
    // keep the modulation, if any
    const mods = isAnimated(cur0 as never) ? (cur0 as Animated).$mod : undefined;
    return mods?.length ? ({ v, $mod: mods } as Animated) : v;
  }
  const s = obj(spec);
  if (def.static) throw new Error(`${who}.${def.key} cannot be animated (it has one value for the whole clip)`);
  if (s.clear === true) {
    const first = isAnimated(cur0 as never) ? (cur0 as Animated).$k?.[0]?.t : undefined;
    return baseAt(cur0, o.at !== undefined ? fr(o.at + (o.relative ? l.start : 0)) : first ?? l.start, def.default) as Prim;
  }
  const a: Animated = isAnimated(cur0 as never) ? { ...(cur0 as Animated) } : { v: (cur0 as Prim | undefined) ?? def.default };
  if (s.keys !== undefined) a.$k = readKeys(list<Record<string, unknown>>(s.keys), def, notes, who, clock).$k;
  if (s.mod !== undefined) {
    if (def.noMod) throw new Error(`${who}.${def.key} cannot be modulated`);
    a.$mod = list<Record<string, unknown>>(s.mod).map((m): Modulation => {
      const src = str(m.src);
      if (!MODS.includes(src)) throw new Error(`${who}.${def.key}: mod src is one of ${MODS.join(' | ')}`);
      return { src: src as Modulation['src'], amount: num(m.amount, `${who}.${def.key} mod amount`), ...(m.release !== undefined ? { release: num(m.release, 'release') } : {}), ...(m.curve !== undefined ? { curve: num(m.curve, 'curve') } : {}), ...(m.gate !== undefined ? { gate: num(m.gate, 'gate') } : {}) };
    });
  }
  return simplify(a);
}

/** an effect type as given: exact, or the short name of a shader effect ("vhs" = shader:@/effects/vhs.frag) */
const effectType = (r: string) => (effectDef(r) ? r : effectDef(`shader:@/effects/${r}.frag`) ? `shader:@/effects/${r}.frag` : r);

/** the effect of a clip that `ref` (an id, or a type the clip has once) names */
function effectOf(l: Layer, ref: unknown): Effect {
  const r = str(ref).trim();
  const fx = l.effects ?? [];
  const ty = effectType(r);
  const hit = fx.find((e) => e.id === r) ?? (fx.filter((e) => e.type === ty).length === 1 ? fx.find((e) => e.type === ty) : undefined);
  if (!hit) throw new Error(`clip [${l.id}] has no effect "${r}"${fx.length ? ` (it has: ${fx.map((e) => `[${e.id}] ${e.type}`).join(', ')})` : ' (it has none)'}`);
  return hit;
}

export function setParamsTool(x: Record<string, unknown>): AgentResult {
  const ls = clipsOf(x.ids);
  const given = obj(x.params);
  if (!Object.keys(given).length) throw new Error('params is empty');
  const o = { at: x.at !== undefined ? seconds(x.at, 'at') : undefined, relative: x.relative === true };
  const notes: string[] = [];
  const { ok, note } = editable(ls);
  if (!ok.length) throw new Error(note || 'nothing to edit');
  // check everything first: nothing is changed unless every value is good
  const plan = ok.map((l) => {
    const fx = x.effect ? effectOf(l, x.effect) : undefined;
    const defs = fx ? effectDef(fx.type)?.params ?? [] : layerDefs(l);
    const who = fx ? `[${l.id}] ${fx.type}` : `[${l.id}]`;
    const items = Object.entries(given).map(([key, spec]) => {
      const def = defs.find((d) => d.key === key);
      if (!def) throw new Error(`${who} has no parameter "${key}" (it has: ${defs.map((d) => d.key).join(', ')})`);
      const raw = (fx ? fx.params : l.params)[key];
      return { key, def, value: key === 'remap' && !fx ? spec : nextValue(l, def, raw, spec, o, notes, who) };
    });
    return { id: l.id, fx: fx?.id, items };
  });
  edit(`Set ${Object.keys(given).join(', ')}${ok.length > 1 ? ` on ${ok.length} clips` : ''}`, (c) => {
    for (const pl of plan) {
      const l = c.layers.find((y) => y.id === pl.id);
      if (!l) continue;
      const fx = pl.fx ? l.effects?.find((e) => e.id === pl.fx) : undefined;
      for (const it of pl.items) {
        if (it.key === 'remap' && !fx && (l.kind === 'video' || l.kind === 'comp')) {
          const want = it.value === true || it.value === 'true';
          if (want !== isRemapped(l as Layer)) {
            const m = l.media ? store.state.media.find((q) => q.id === l.media) : undefined;
            setRemap(l as Layer, want, l.kind === 'comp' ? P().comps?.find((k) => k.id === l.comp)?.duration ?? null : m?.duration ?? null);
          }
        } else ((fx ? fx.params : l.params) as ParamMap)[it.key] = it.value as never;
      }
    }
  });
  const keys = Object.keys(given).join(', ');
  return { content: `Set ${keys} on ${ok.map((l) => `[${l.id}]`).join(', ')}${x.effect ? ` (effect ${str(x.effect)})` : ''}.${notes.length ? `\n${notes.join('\n')}` : ''}${note ? `\n${note}` : ''}`, summary: `set ${keys} on ${ok.length} clip(s)` };
}

// ---- clip properties ----------------------------------------------------------------------------------------------

/** checked clip properties, ready to apply to a layer */
function readProps(x: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (x.name !== undefined) out.name = str(x.name);
  for (const k of ['enabled', 'solo', 'locked', 'clipBelow'] as const) if (x[k] !== undefined) { if (typeof x[k] !== 'boolean') throw new Error(`${k} is true or false`); out[k] = x[k]; }
  if (x.blend !== undefined) {
    const b = str(x.blend).trim().toLowerCase();
    if (!BLEND_MODES.includes(b as BlendMode)) throw new Error(`blend is one of ${BLEND_MODES.join(' | ')}`);
    out.blend = b;
  }
  for (const k of ['fadeIn', 'fadeOut'] as const) if (x[k] !== undefined) { const n = num(x[k], k); if (n < 0) throw new Error(`${k} cannot be negative`); out[k] = n; }
  if (x.tag !== undefined) {
    const n = x.tag === null ? 0 : num(x.tag, 'tag');
    if (!Number.isInteger(n) || n < 0 || n > 9) throw new Error('tag is 1–9 (0 or null clears it)');
    out.tag = n;
  }
  if (x.color !== undefined) out.color = str(x.color);
  return out;
}

function applyProps(l: Draft<Layer>, props: Record<string, unknown>) {
  for (const [k, v] of Object.entries(props)) {
    if (k === 'tag') { if (v) l.tag = v as number; else delete l.tag; }
    else if (k === 'color') { if (v) l.color = v as string; else delete l.color; }
    else if (k === 'solo' || k === 'locked' || k === 'clipBelow') { if (v) (l as any)[k] = true; else delete (l as any)[k]; }
    else (l as any)[k] = v;
  }
  const len = l.end - l.start;
  l.fadeIn = Math.min(l.fadeIn || 0, len);
  l.fadeOut = Math.min(l.fadeOut || 0, Math.max(0, len - l.fadeIn));
}

/** an effect list as the tools take it (edit_set_clips soundEffects, edit_tracks effects) */
function readSoundFx(v: unknown, what: string): DawEffect[] {
  return list<Record<string, unknown>>(v).map((e, i) => {
    const type = str(e.type), who = `${what}[${i}]`;
    if (!Object.hasOwn(FX_DEFS, type)) throw new Error(`${who}: type is ${Object.keys(FX_DEFS).join(' | ')}`);
    const fx = newDawEffect(uid('fx'), type as DawFxType);
    if (e.on === false) fx.on = false;
    if (e.preset !== undefined) {
      const presets = FX_DEFS[fx.type].presets ?? [];
      const pr = presets.find((q) => q.name.toLowerCase() === str(e.preset).trim().toLowerCase());
      if (!pr) throw new Error(`${who} ${type}: ${presets.length ? `preset is ${presets.map((q) => q.name).join(' | ')}` : 'has no presets'}`);
      fx.params = presetParams(fx.type, pr.params);
    }
    for (const [k, val] of Object.entries(obj(e.params))) {
      const d = soundFxDefs(fx.type).find((p) => p.key === k);
      if (!d) throw new Error(`${who} ${type}: no parameter "${k}" (${FX_DEFS[fx.type].params.map((p) => p.key).join(', ')})`);
      if (typeof val !== 'object' || val === null) { fx.params[k] = inRange(num(val, `${who}.${k}`), d); continue; }
      if (d.static) throw new Error(`${who} ${type}: "${k}" can't be keyframed (it has one value)`);
      fx.params[k] = inRange(readKeys(list<Record<string, unknown>>(obj(val).keys), d, [], `${who}.${k}`, (t) => fr(seconds(t, `${who}.${k} key time`))), d);
    }
    return fx;
  });
}

export async function setClipsTool(x: Record<string, unknown>): Promise<AgentResult> {
  const ls = clipsOf(x.ids);
  const props = readProps(x);
  // the clips' own sound (video clips; turning it on extracts the video's audio the first time)
  const snd: string[] = [];
  // checked before anything changes
  const soundFx = x.soundEffects === undefined ? undefined : readSoundFx(x.soundEffects, 'soundEffects');
  if (x.sound !== undefined || x.soundGain !== undefined || x.speed !== undefined || x.in !== undefined || x.loop !== undefined || soundFx) {
    const auds = ls.filter((l) => l.kind === 'audio');
    // audio clips: their level, speed, in-point and loop (the rest — fades, on / off — are the common properties)
    if (auds.length) {
      if (x.soundGain !== undefined) { const db = Math.max(-36, Math.min(12, num(x.soundGain, 'soundGain'))); for (const l of auds) setSoundGain(l.id, db, `agent-sound-${Date.now()}`); snd.push(`level ${db} dB on ${auds.length} audio clip(s)`); }
      if (x.speed !== undefined || x.in !== undefined || x.loop !== undefined) {
        const sp = x.speed !== undefined ? Math.max(0.1, Math.min(4, num(x.speed, 'speed'))) : undefined;
        const off = x.in !== undefined ? Math.max(0, num(x.in, 'in')) : undefined;
        const ids = new Set(auds.map((l) => l.id));
        edit('Set an audio clip\'s speed / in-point', (c) => {
          for (const l of c.layers) {
            if (!ids.has(l.id)) continue;
            if (sp !== undefined) { if (sp === 1) delete l.params.speed; else l.params.speed = r3(sp); }
            if (off !== undefined) { if (off) l.params.offset = r3(off); else delete l.params.offset; }
            if (x.loop !== undefined) { if (x.loop === true) l.params.loop = true; else delete l.params.loop; }
          }
        });
        snd.push(`${[sp !== undefined ? `speed ${sp}` : '', off !== undefined ? `in-point ${t2(off)}` : '', x.loop !== undefined ? `loop ${x.loop === true}` : ''].filter(Boolean).join(', ')} on ${auds.length} audio clip(s)`);
      }
    }
    const vids = ls.filter((l) => l.kind === 'video');
    if (!vids.length && !auds.length) throw new Error('sound: only video clips (their own sound) and audio clips have sound');
    if (x.sound !== undefined && vids.length) { const n = await setSound(vids.map((l) => l.id), x.sound === true); snd.push(`sound ${x.sound === true ? 'on' : 'off'} on ${n ?? 0} clip(s)${x.sound === true && (n ?? 0) < vids.length ? ' (the others have no sound to extract)' : ''}`); }
    if (x.soundGain !== undefined && vids.length) {
      const db = Math.max(-36, Math.min(12, num(x.soundGain, 'soundGain')));
      const withSnd = vids.filter((l) => store.state.project && cur().layers.find((c) => c.id === l.id)?.sound);
      for (const l of withSnd) setSoundGain(l.id, db, `agent-sound-${Date.now()}`);
      snd.push(`sound level ${db} dB on ${withSnd.length} clip(s)`);
    }
    if (soundFx) {
      // read again: turning the sound on a moment ago is what gives a video clip something to put them on
      const ids = new Set(cur().layers.filter((l) => ls.some((q) => q.id === l.id) && l.sound).map((l) => l.id));
      if (!ids.size) throw new Error('soundEffects: these clips have no sound (video clips: sound true first)');
      edit('Set a clip\'s sound effects', (c) => {
        for (const l of c.layers) {
          if (!ids.has(l.id) || !l.sound) continue;
          if (soundFx.length) l.sound.fx = soundFx.map((f) => ({ ...f, id: uid('fx'), params: { ...f.params } })); else delete l.sound.fx;
        }
      });
      snd.push(`sound effects ${soundFx.map((f) => f.type).join(', ') || 'removed'} on ${ids.size} clip(s)`);
    }
    if (!Object.keys(props).length) return { content: `${snd.join('; ')}.`, summary: snd.join('; ') };
  }
  if (!Object.keys(props).length) throw new Error('nothing to set (name, enabled, solo, locked, blend, fadeIn, fadeOut, clipBelow, tag, color, sound, soundGain, soundEffects)');
  // a clip can always be unlocked; the other properties are left alone on a locked clip
  const unlocking = Object.keys(props).length === 1 && props.locked === false;
  const { ok, note } = unlocking ? { ok: ls, note: '' } : editable(ls);
  if (!ok.length) throw new Error(note);
  const ids = new Set(ok.map((l) => l.id));
  edit(`Set ${Object.keys(props).join(', ')}${ok.length > 1 ? ` on ${ok.length} clips` : ''}`, (c) => { for (const l of c.layers) if (ids.has(l.id)) applyProps(l as Draft<Layer>, props); });
  return { content: `Set ${Object.entries(props).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')} on ${ok.map((l) => `[${l.id}]`).join(', ')}.${snd.length ? ` ${snd.join('; ')}.` : ''}${note ? `\n${note}` : ''}`, summary: `set ${Object.keys(props).join(', ')} on ${ok.length} clip(s)` };
}

// ---- placing clips ------------------------------------------------------------------------------------------------

function compRef(v: unknown) {
  const r = str(v).trim();
  const k = P().comps?.find((c) => c.id === r) ?? P().comps?.find((c) => c.name.toLowerCase() === r.toLowerCase());
  if (!k) throw new Error(`no composition "${r}" (edit_list_media shows them)`);
  if (!canNest(P(), store.state.comp, k.id)) throw new Error(`composition "${k.name}" cannot go into ${where()} (it would contain itself)`);
  return k;
}

export function addClipsTool(x: Record<string, unknown>): AgentResult {
  const items = list<Record<string, unknown>>(x.items);
  if (!items.length) throw new Error('items is empty');
  const p = P(), media = store.state.media, f = fps();
  const base = cur();
  const tracks: Track[] = base.tracks.map((t) => ({ ...t }));
  const made: Layer[] = [];
  const addedTracks: Track[] = [];
  const work = (): { layers: Layer[] } => ({ layers: [...base.layers, ...made] });
  const notes: string[] = [];
  let cursor = fr(store.time);
  let shared: Track | undefined;
  const topTrack = () => tracks[tracks.length - 1];
  const lastEnd = (id: string) => work().layers.filter((l) => l.track === id).reduce((m, l) => Math.max(m, l.end), -1);

  items.forEach((it, i) => {
    const who = `item ${i + 1}`;
    const kinds = ['media', 'comp', 'generator'].filter((k) => it[k] !== undefined && it[k] !== '');
    if (kinds.length !== 1) throw new Error(`${who}: give exactly one of media, comp, generator`);
    const props = readProps(it);
    const inPoint = it.in !== undefined ? Math.max(0, num(it.in, `${who} in`)) : 0;
    const speed = it.speed !== undefined ? Math.max(0, num(it.speed, `${who} speed`)) : 1;
    // the track: named, a new one, or decided below by the span
    const named = it.track !== undefined && str(it.track).trim() ? trackOf(it.track) : undefined;
    if (named && isAudioTrack(named)) throw new Error(`${who}: "${named.name}" is an audio track: put sounds on it with edit_add_audio`);
    const tr = named ? tracks.find((t) => t.id === named.id) : undefined;
    if (tr?.locked) throw new Error(`${who}: track "${tr.name}" is locked`);
    let a = it.start !== undefined ? seconds(it.start, `${who} start`) : tr && lastEnd(tr.id) >= 0 ? lastEnd(tr.id) : cursor;
    if (a < 0) notes.push(`${who}: start ${t2(a)} is before the timeline's start: set to 0`);
    a = fr(Math.max(0, a));
    let layer: Layer;
    // natural length first (the clip as made), then the asked one
    const asked = it.end !== undefined ? fr(seconds(it.end, `${who} end`)) : it.duration !== undefined ? fr(a + num(it.duration, `${who} duration`)) : undefined;
    if (kinds[0] === 'media') {
      const m = media.find((q) => q.id === str(it.media));
      if (!m) throw new Error(`${who}: no footage "${str(it.media)}" (edit_list_media)`);
      let b = asked;
      if (b === undefined) {
        const [, nat] = srcSpan({ kind: 'media', id: m.id }, a);
        b = m.kind === 'video' && m.duration > 0 ? fr(a + Math.max(1 / f, (Math.max(0.05, m.duration - inPoint)) / (speed > 0 ? speed : 1))) : nat;
      }
      layer = newMediaLayer(m, a, b);
    } else if (kinds[0] === 'comp') {
      const k = compRef(it.comp);
      layer = newCompLayer(k, a, asked ?? fr(a + Math.max(1 / f, k.duration - inPoint)));
    } else {
      const g = getGen(str(it.generator));
      if (!g) throw new Error(`${who}: no generator "${str(it.generator)}" (edit_list_edit_options what=generators)`);
      if (asked === undefined) throw new Error(`${who}: a generator needs end or duration`);
      layer = newGenLayer(g.id, a, asked, it.name !== undefined ? str(it.name) : g.name);
      // a 3D scene clip made here plays at the project's rate unless its fps is given (pasted ranges carry the scene's own)
      if (g.id === SCENE3D_GEN) layer.params.fps = f;
    }
    if (layer.end < layer.start + 1 / f - 1e-6) throw new Error(`${who}: the clip would be shorter than a frame (start ${t2(a)}, end ${t2(layer.end)})`);
    if (inPoint && (layer.kind === 'video' || layer.kind === 'comp')) layer.params.offset = r3(inPoint);
    if (it.speed !== undefined && layer.kind === 'video') layer.params.speed = speed;
    // parameters given with the clip
    const defs = layerDefs(layer);
    for (const [k, v] of Object.entries(obj(it.params))) {
      const d = defs.find((q) => q.key === k);
      if (!d) throw new Error(`${who}: ${layer.kind} clips have no parameter "${k}" (they have: ${defs.map((q) => q.key).join(', ')})`);
      if (typeof v === 'object' && v !== null) throw new Error(`${who}: params in edit_add_clips are plain values; animate with edit_set_params after`);
      if (k === 'remap') { layer.params.remap = false; notes.push(`${who}: set remap with edit_set_params after adding`); continue; }
      layer.params[k] = coerce(d, v, notes, who);
    }
    applyProps(layer as Draft<Layer>, props);
    // where it goes
    let t: Track | undefined = tr;
    if (!t) {
      if (it.newTrack === true) { shared ??= addNew(); t = shared; }
      else {
        const top = topTrack();
        if (top && !top.locked && !top.hidden && trackFree(work(), top.id, layer.start, layer.end)) t = top;
        else { shared = undefined; t = addNew(); }
      }
    } else {
      const hit = work().layers.find((l) => l.track === t!.id && l.start < layer.end - 1e-4 && layer.start < l.end - 1e-4);
      if (hit) notes.push(`${who}: overlaps [${hit.id}] on "${t.name}": the later clip fades in over the earlier one (a crossfade)`);
    }
    layer.track = t.id;
    made.push(layer);
    cursor = layer.end;
  });

  function addNew(): Track {
    const t = newTrack({ tracks });
    tracks.push(t);
    addedTracks.push(t);
    return t;
  }

  edit(`Add ${made.length} clip${made.length === 1 ? '' : 's'}`, (c) => {
    for (const t of addedTracks) c.tracks.push({ ...t });
    for (const l of made) c.layers.push(l as Draft<Layer>);
  });
  store.set({ sel: { layerId: made[0].id, layerIds: made.length > 1 ? made.map((l) => l.id) : undefined } });
  void p;
  return {
    content: [`Added ${made.length} clip(s) to ${where()}:`, ...made.map((l) => `  [${l.id}] "${clip(l.name, 40)}" ${sourceText(l)} ${t2(l.start)}–${t2(l.end)} on [${l.track}] "${trackName({ ...cur(), tracks } as Container, l.track)}"`), ...(addedTracks.length ? [`New track(s): ${addedTracks.map((t) => `[${t.id}] "${t.name}"`).join(', ')}`] : []), ...notes].join('\n'),
    summary: `added ${made.length} clip(s)`,
  };
}

// ---- moving and trimming ------------------------------------------------------------------------------------------

export function moveClipsTool(x: Record<string, unknown>): AgentResult {
  const ls = clipsOf(x.ids);
  const { ok, note } = editable(ls);
  if (!ok.length) throw new Error(note);
  if (x.to !== undefined && x.by !== undefined) throw new Error('give to or by, not both');
  if (x.to === undefined && x.by === undefined && x.track === undefined && x.newTrack !== true) throw new Error('nothing to do: give to, by, track or newTrack');
  const c = cur();
  const ids = new Set(ok.map((l) => l.id));
  const first = Math.min(...ok.map((l) => l.start));
  let dt = x.to !== undefined ? seconds(x.to, 'to') - first : x.by !== undefined ? num(x.by, 'by') : 0;
  const ripple = x.ripple === true;
  const after = ripple ? rippleSet(c, first, ids, true) : new Set<string>();
  const all = new Set([...ids, ...after]);
  const was = dt;
  dt = Math.max(-first, dt);
  if (ripple) dt = rippleClamp(c, all, dt);
  dt = fr(dt);
  const dest = x.track !== undefined && str(x.track).trim() ? trackOf(x.track) : undefined;
  if (dest?.locked) throw new Error(`track "${dest.name}" is locked`);
  if (dest) { const bad = ok.find((l) => !fitsTrack(l, dest)); if (bad) throw new Error(`[${bad.id}] is ${bad.kind === 'audio' ? 'an audio clip: it goes on an audio track' : 'a picture clip: it goes on a video track'}, not on "${dest.name}"`); }
  if (x.newTrack === true && new Set(ok.map((l) => isAudioClip(l))).size > 1) throw new Error('audio clips and picture clips cannot share a new track: move them separately');
  edit(`Move ${ok.length} clip${ok.length === 1 ? '' : 's'}`, (d) => {
    let target = dest?.id;
    if (x.newTrack === true) { const kind = isAudioClip(ok[0]) ? 'audio' : undefined; const t = newTrack(d as Container, undefined, kind); d.tracks.splice(insertIndex(d as Container, kind, kind ? 0 : d.tracks.length), 0, t); target = t.id; }
    shiftClips(d, all, dt);
    if (target) for (const l of d.layers) if (ids.has(l.id)) l.track = target;
  });
  const moved = cur();
  const over = ok.flatMap((l) => { const n = moved.layers.find((y) => y.id === l.id)!; const hit = moved.layers.find((y) => y.id !== l.id && !all.has(y.id) && y.track === n.track && y.start < n.end - 1e-4 && n.start < y.end - 1e-4); return hit ? [`[${l.id}] overlaps [${hit.id}]: a transition (crossfade)`] : []; });
  return {
    content: [`Moved ${ok.map((l) => `[${l.id}]`).join(', ')}${dt ? ` by ${t2(dt)} s` : ''}${dest ? ` to track "${dest.name}"` : x.newTrack === true ? ' to a new track' : ''}${after.size ? ` (ripple: ${after.size} later clip(s) followed)` : ''}.`, ...(Math.abs(dt - fr(was)) > 1e-3 ? [`(asked ${t2(was)} s; stopped at ${t2(dt)} s by the start of the timeline or a clip that stays)`] : []), ...over, note].filter(Boolean).join('\n'),
    summary: `moved ${ok.length} clip(s)`,
  };
}

export function trimClipTool(x: Record<string, unknown>): AgentResult {
  const l = clipOf(x.id);
  const c = cur();
  if (isLocked(c, l)) throw new Error(`clip [${l.id}] is locked`);
  if (x.start === undefined && x.end === undefined && x.duration === undefined) throw new Error('give start, end or duration');
  const f = fps(), frame = 1 / f;
  const { minStart, maxEnd } = trimLimits(l, viewNow(), store.state.media);
  const notes: string[] = [];
  let ns = x.start !== undefined ? fr(seconds(x.start, 'start')) : l.start;
  const lo = Math.max(0, minStart);
  if (ns < lo) { notes.push(`start ${t2(ns)} is before ${t2(lo)}: set to ${t2(lo)}`); ns = lo; }
  let ne = x.end !== undefined ? fr(seconds(x.end, 'end')) : x.duration !== undefined ? fr(ns + num(x.duration, 'duration')) : l.end;
  if (ne > maxEnd + 1e-6) { notes.push(`end ${t2(ne)} is past the end of the source (${t2(maxEnd)}; loop and hold are off): set to ${t2(maxEnd)}`); ne = maxEnd; }
  if (ne < ns + frame - 1e-6) { notes.push('a clip keeps at least one frame'); if (x.start !== undefined && x.end === undefined && x.duration === undefined) ns = fr(ne - frame); else ne = fr(ns + frame); }
  const sp = playRate(l);
  const remapped = isRemapped(l);
  const hasIn = hasInPoint(l) && !remapped;
  const ripple = x.ripple === true;
  const orig = { start: l.start, end: l.end, off: typeof l.params.offset === 'number' ? l.params.offset : 0 };
  const self = new Set([l.id]);
  const after = ripple ? rippleSet(c, orig.start, self, false) : new Set<string>();
  let shift = 0;
  let cut = ns - orig.start;
  if (ripple) {
    cut = fr(-rippleClamp(c, after, -cut, self));
    // the clip keeps its place: what is cut at the head leaves the length, what follows closes up
    shift = fr(rippleClamp(c, after, (ne - ns) - (orig.end - orig.start), self));
    ns = orig.start;
    ne = fr(orig.start + (orig.end - orig.start) + shift);
  }
  edit('Trim a clip', (d) => {
    const y = d.layers.find((q) => q.id === l.id);
    if (!y) return;
    y.start = r3(ns); y.end = r3(ne);
    if (hasIn && cut) y.params.offset = r3(Math.max(0, orig.off + cut * sp));
    if (ripple && shift) shiftClips(d, after, shift);
    const len = y.end - y.start;
    y.fadeIn = Math.min(y.fadeIn || 0, len);
    y.fadeOut = Math.min(y.fadeOut || 0, Math.max(0, len - y.fadeIn));
  });
  const n = clipOf(l.id);
  return { content: [`[${l.id}] now ${t2(n.start)}–${t2(n.end)} (${t2(n.end - n.start)} s)${hasIn && typeof n.params.offset === 'number' ? ` · in-point ${t2(n.params.offset)}` : ''}${ripple && after.size ? ` · ${after.size} later clip(s) followed` : ''}.`, ...notes].join('\n'), summary: 'trimmed a clip' };
}

export function splitClipTool(x: Record<string, unknown>): AgentResult {
  const l = clipOf(x.id);
  const c = cur();
  if (isLocked(c, l)) throw new Error(`clip [${l.id}] is locked`);
  const times = list<unknown>(x.at).map((t, i) => fr(seconds(t, `at[${i}]`))).sort((p, q) => p - q);
  if (!times.length) throw new Error('at is empty');
  const half = 0.5 / fps();
  for (const t of times) if (!(t > l.start + half && t < l.end - half)) throw new Error(`${t2(t)} s is not inside the clip (${t2(l.start)}–${t2(l.end)})`);
  const ids: string[] = [l.id];
  edit(`Split a clip${times.length > 1 ? ` in ${times.length + 1}` : ''}`, (d) => {
    let piece = d.layers.find((y) => y.id === l.id) as Draft<Layer>;
    for (const t of times) {
      const right = cloneLayer(JSON.parse(JSON.stringify(piece)) as Layer);
      right.name = l.name;
      right.start = t;
      right.end = piece.end;
      delete right.trans; // the new cut starts as a plain cut
      if (hasInPoint(l) && !isRemapped(l)) {
        const off = typeof piece.params.offset === 'number' ? piece.params.offset : 0;
        const sp = playRate(l);
        right.params = { ...right.params, offset: r3(off + (t - piece.start) * sp) };
      }
      piece.end = t;
      piece.fadeOut = 0;
      right.fadeIn = 0;
      cutTemplate(piece, right);
      d.layers.push(right as Draft<Layer>);
      d.groups?.forEach((g) => { if (g.layerIds.includes(l.id)) g.layerIds.push(right.id); });
      ids.push(right.id);
      piece = d.layers.find((y) => y.id === right.id) as Draft<Layer>;
    }
  });
  return { content: `Split [${l.id}] at ${times.map(t2).join(', ')} into ${ids.map((id) => { const q = clipOf(id); return `[${id}] ${t2(q.start)}–${t2(q.end)}`; }).join(', ')}.`, summary: `split a clip into ${ids.length}` };
}

export function duplicateClipsTool(x: Record<string, unknown>): AgentResult {
  const ls = clipsOf(x.ids).sort((a, b) => a.start - b.start);
  const c = cur();
  if (x.to !== undefined && x.by !== undefined) throw new Error('give to or by, not both');
  const a0 = Math.min(...ls.map((l) => l.start)), b0 = Math.max(...ls.map((l) => l.end));
  const dt = fr(x.to !== undefined ? seconds(x.to, 'to') - a0 : x.by !== undefined ? num(x.by, 'by') : b0 - a0);
  if (a0 + dt < 0) throw new Error('the copies would start before 0');
  const dest = x.track !== undefined && str(x.track).trim() ? trackOf(x.track) : undefined;
  if (dest?.locked) throw new Error(`track "${dest.name}" is locked`);
  const copies = ls.map((l) => { const k = cloneLayer(l); k.start = r3(l.start + dt); k.end = r3(l.end + dt); delete k.trans; return { from: l, copy: k }; });
  const fresh = new Map<string, Track>();
  edit(`Duplicate ${ls.length} clip${ls.length === 1 ? '' : 's'}`, (d) => {
    for (const { from, copy } of copies) {
      if (dest) copy.track = dest.id;
      else if (trackFree(d as Container, from.track ?? '', copy.start, copy.end)) copy.track = from.track;
      else {
        let t = fresh.get(from.track ?? '');
        if (!t) { t = { ...newTrack(d as Container, undefined, d.tracks.find((q) => q.id === from.track)?.kind), name: `${trackName(c, from.track)} copy` }; fresh.set(from.track ?? '', t); const i = d.tracks.findIndex((q) => q.id === from.track); d.tracks.splice(i + 1, 0, t); }
        copy.track = t.id;
      }
      d.layers.push(copy as Draft<Layer>);
      // (the clone keeps the original's keys at the original's times: they move with the copy)
      const k = d.layers.find((q) => q.id === copy.id);
      if (k) shiftClipKeys(k as Layer, dt);
    }
  });
  return { content: `Copied ${ls.length} clip(s)${dt ? ` ${dt > 0 ? '+' : ''}${t2(dt)} s` : ''}: ${copies.map((k) => `[${k.from.id}] → [${k.copy.id}] on "${trackName(cur(), k.copy.track)}"`).join(', ')}.`, summary: `duplicated ${ls.length} clip(s)` };
}

export function deleteClipsTool(x: Record<string, unknown>): AgentResult {
  const ls = clipsOf(x.ids);
  const { ok, note } = editable(ls);
  if (!ok.length) throw new Error(note);
  const ripple = x.ripple === true;
  deleteClips(ok.map((l) => l.id), ripple);
  return { content: `Deleted ${ok.map((l) => `[${l.id}] "${clip(l.name, 30)}"`).join(', ')}${ripple ? ' (ripple: what followed closed up)' : ''}. Ctrl+Z in the editor brings them back.${note ? `\n${note}` : ''}`, summary: `deleted ${ok.length} clip(s)` };
}

// ---- effects and transitions --------------------------------------------------------------------------------------

export function addEffectTool(x: Record<string, unknown>): AgentResult {
  const ls = clipsOf(x.ids);
  const type = effectType(str(x.type).trim());
  const def = effectDef(type);
  if (!def) throw new Error(`no effect "${str(x.type)}" (edit_list_edit_options what=effects)`);
  const notes: string[] = [];
  const params: Record<string, Prim> = {};
  for (const [k, v] of Object.entries(obj(x.params))) {
    const d = def.params.find((q) => q.key === k);
    if (!d) throw new Error(`effect ${type} has no parameter "${k}" (it has: ${def.params.map((q) => q.key).join(', ')})`);
    params[k] = coerce(d, v, notes, type);
  }
  const { ok, note } = editable(ls);
  const usable = ok.filter((l) => worksOn(l, def));
  const skipped = ok.filter((l) => !usable.includes(l));
  if (!usable.length) throw new Error(`${type} does not work on ${skipped.map((l) => `[${l.id}]`).join(', ') || 'these clips'} (a composition takes only colour effects until it is precomposed)${note ? `\n${note}` : ''}`);
  const made = new Map<string, string>();
  const pos = x.position === undefined ? undefined : Math.max(0, Math.floor(num(x.position, 'position')));
  edit(`Add ${def.name} effect${usable.length > 1 ? ` to ${usable.length} clips` : ''}`, (c) => {
    for (const l of c.layers) {
      if (!usable.some((u) => u.id === l.id)) continue;
      const e = addedEffect(type, params) as Draft<Effect>;
      made.set(l.id, e.id);
      if (!Array.isArray(l.effects)) l.effects = [];
      if (pos === undefined || pos >= l.effects.length) l.effects.push(e); else l.effects.splice(pos, 0, e);
    }
  });
  return { content: `Added ${def.name} (${type}) to ${usable.map((l) => `[${l.id}] → effect [${made.get(l.id)}]`).join(', ')}.${skipped.length ? `\nNot added (it does not work on them): ${skipped.map((l) => `[${l.id}]`).join(', ')}.` : ''}${notes.length ? `\n${notes.join('\n')}` : ''}${note ? `\n${note}` : ''}\nSet its parameters with edit_set_params (ids, effect: "${[...made.values()][0]}", params).`, summary: `added ${def.name} to ${usable.length} clip(s)` };
}

export async function pinScreenTool(x: Record<string, unknown>): Promise<AgentResult> {
  const l = clipOf(x.id), src = clipOf(x.footage);
  if (isLocked(cur(), l)) throw new Error(`clip [${l.id}] is locked`);
  if (l.id === src.id) throw new Error('the clip cannot be pinned onto itself');
  const item = src.kind === 'video' && src.media ? store.state.media.find((m) => m.id === src.media) : undefined;
  if (!item?.width || !item.height) throw new Error(`[${src.id}] is not a footage clip with a picture (edit_list_media)`);
  const def = effectDef('screen')!;
  let corners: XY[] | null = null;
  if (x.corners !== undefined) {
    const a = list<unknown>(x.corners).map((v) => num(v, 'corners'));
    if (a.length !== 8) throw new Error('corners: eight numbers (x, y of TL, TR, BR, BL)');
    corners = [0, 1, 2, 3].map((i) => [a[i * 2], a[i * 2 + 1]] as XY);
  }
  const at = x.at === undefined ? store.time : seconds(x.at, 'at');
  const ref = shownTime(src, item, at);
  const e = (l.effects ?? []).find((q) => q.type === 'screen');
  let id = e?.id ?? '';
  edit(`Pin ${l.name} onto a screen`, (c) => {
    const y = c.layers.find((q) => q.id === l.id);
    if (!y) return;
    if (!Array.isArray(y.effects)) y.effects = [];
    let fx = y.effects.find((q) => q.type === 'screen');
    if (!fx) { fx = newEffect('screen') as Draft<Effect>; y.effects.push(fx); }
    id = fx.id;
    fx.enabled = true;
    if (fx.params.source !== src.id) { fx.params.source = src.id; delete fx.params.data; delete fx.params.dataNext; if (!corners) delete fx.params.corners; }
    if (corners) { fx.params.corners = stringifyCorners([{ t: ref, c: corners }]); delete fx.params.ref; }
    for (const k of ['margin', 'below', 'grow'] as const) if (x[k] !== undefined) fx.params[k] = num(x[k], k);
  });
  const l2 = clipOf(l.id), fx = effectOf(l2, id);
  const out = [`Screen pin [${id}] on [${l.id}], pointed at [${src.id}].`];
  if (x.track === false) return { content: `${out[0]}\nNot tracked yet: edit_pin_screen again with track: true (and corners, if none are placed).`, summary: 'set up a screen pin' };
  const bad = await trackScreen(l2, fx);
  if (bad) throw new Error(`${out[0]} ${bad}`);
  out.push(`Following the screen (${def.name}): a background job, a few seconds of work per second of footage. The pin starts working when it is done; edit_get_clip shows the effect's state, and the Jobs panel its progress.`);
  return { content: out.join('\n'), summary: 'pinning a clip onto a screen' };
}

export function setEffectTool(x: Record<string, unknown>): AgentResult {
  const l = clipOf(x.id);
  const c = cur();
  if (isLocked(c, l)) throw new Error(`clip [${l.id}] is locked`);
  const e = effectOf(l, x.effect);
  if (x.remove === true) {
    removeEffects(l.id, [e.id]);
    return { content: `Removed effect [${e.id}] ${e.type} from [${l.id}].`, summary: `removed ${e.type}` };
  }
  if (x.enabled === undefined && x.position === undefined) throw new Error('give enabled, position or remove');
  const pos = x.position === undefined ? undefined : Math.floor(num(x.position, 'position'));
  edit('Edit an effect', (d) => {
    const y = d.layers.find((q) => q.id === l.id);
    const list0 = y?.effects;
    if (!y || !list0) return;
    const i = list0.findIndex((q) => q.id === e.id);
    if (i < 0) return;
    if (typeof x.enabled === 'boolean') list0[i].enabled = x.enabled;
    if (pos !== undefined) { const [m] = list0.splice(i, 1); list0.splice(Math.max(0, Math.min(list0.length, pos)), 0, m); }
  });
  const n = clipOf(l.id).effects ?? [];
  return { content: `Effects of [${l.id}], applied first to last: ${n.map((q) => `[${q.id}] ${q.type}${q.enabled ? '' : ' (off)'}`).join(', ')}.`, summary: `edited effect ${e.type}` };
}

export function setTransitionTool(x: Record<string, unknown>): AgentResult {
  const l = clipOf(x.id);
  const c = cur();
  if (isLocked(c, l)) throw new Error(`clip [${l.id}] is locked`);
  const type = str(x.type).trim();
  if (type === 'none') {
    if (!l.trans) return { content: `[${l.id}] has no transition.`, summary: 'no transition to remove' };
    removeTransition(l.id);
    return { content: `Removed the transition into [${l.id}].`, summary: 'removed a transition' };
  }
  if (!prevClip(c.layers, l)) throw new Error(`[${l.id}] has no clip before it on its track that touches or overlaps it: a transition is the cut between two neighbours (move them together first)`);
  if (type && !knownTrans(type)) throw new Error(`no transition "${type}" (crossfade, morph, smoothcut or shader:<file>; edit_list_edit_options what=transitions)`);
  const notes: string[] = [];
  if (!l.trans) addTransition(l.id, (type || undefined) as never);
  else if (type && l.trans.type !== type) setTransType(l.id, type as never);
  const now = clipOf(l.id);
  const t = now.trans!;
  const defs = transDef(t.type)?.params ?? [];
  const given: Record<string, Prim> = {};
  for (const [k, v] of Object.entries(obj(x.params))) {
    const d = defs.find((q) => q.key === k);
    if (!d) throw new Error(`transition ${t.type} has no setting "${k}" (it has: ${defs.map((q) => q.key).join(', ') || 'none'})`);
    given[k] = coerce(d, v, notes, t.type);
  }
  const room = transRoom(c.layers, now);
  const a = x.duration !== undefined ? num(x.duration, 'duration') / 2 : x.a !== undefined ? num(x.a, 'a') : undefined;
  const b = x.duration !== undefined ? num(x.duration, 'duration') / 2 : x.b !== undefined ? num(x.b, 'b') : undefined;
  if (a !== undefined && a > room.a + 1e-6) notes.push(`a: only ${r3(room.a)} s of room before the cut`);
  if (b !== undefined && b > room.b + 1e-6) notes.push(`b: only ${r3(room.b)} s of room after the cut`);
  editTransition(l.id, (tr) => {
    if (a !== undefined) tr.a = Math.max(0, Math.min(a, room.a));
    if (b !== undefined) tr.b = Math.max(0, Math.min(b, room.b));
    if (Object.keys(given).length) tr.params = { ...(tr.params ?? {}), ...given };
  });
  const n = clipOf(l.id).trans!;
  return { content: `Transition into [${l.id}]: ${n.type}, ${n.a} s before the cut / ${n.b} s after${Object.keys(n.params ?? {}).length ? ` · ${Object.entries(n.params ?? {}).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}.${notes.length ? `\n${notes.join('\n')}` : ''}`, summary: `set a ${n.type} transition` };
}

// ---- tracks, compositions, project --------------------------------------------------------------------------------

export function tracksTool(x: Record<string, unknown>): AgentResult {
  const action = str(x.action);
  const c = cur();
  if (action === 'add') {
    const idx = x.index === undefined ? c.tracks.length : Math.floor(num(x.index, 'index'));
    const kind = x.kind === 'audio' ? 'audio' : undefined;
    if (x.kind !== undefined && x.kind !== 'audio' && x.kind !== 'video') throw new Error('kind is "video" or "audio"');
    const id = addTrack(idx, x.name !== undefined ? str(x.name) : undefined, kind);
    return { content: `Added ${kind ? 'audio ' : ''}track [${id}] "${trackName(cur(), id)}" at index ${cur().tracks.findIndex((t) => t.id === id)} (0 = bottom; audio tracks are always below the video ones).`, summary: `added ${kind ? 'an audio ' : 'a '}track` };
  }
  if (action === 'compact') {
    const before = c.tracks.length;
    compact();
    return { content: `Packed the clips onto ${cur().tracks.length} track(s) (was ${before}).`, summary: 'compacted the tracks' };
  }
  const t = trackOf(x.track);
  if (action === 'delete') {
    const n = c.layers.filter((l) => l.track === t.id).length;
    if (t.locked) throw new Error(`track "${t.name}" is locked`);
    deleteTrack(t.id);
    return { content: `Deleted track "${t.name}" with its ${n} clip(s). Ctrl+Z in the editor brings them back.`, summary: `deleted track ${t.name}` };
  }
  if (action === 'move') {
    if (x.index === undefined) throw new Error('move needs index (0 = bottom)');
    moveTrack(t.id, Math.floor(num(x.index, 'index')));
    return { content: `Moved track "${t.name}" to index ${Math.floor(num(x.index, 'index'))} (0 = bottom).`, summary: `moved track ${t.name}` };
  }
  if (action === 'rename' || action === 'set') {
    if (action === 'rename' && x.name === undefined) throw new Error('rename needs name');
    const props: Record<string, unknown> = {};
    if (x.name !== undefined) props.name = str(x.name);
    for (const k of ['hidden', 'solo', 'locked'] as const) if (x[k] !== undefined) { if (typeof x[k] !== 'boolean') throw new Error(`${k} is true or false`); props[k] = x[k]; }
    if (x.color !== undefined) props.color = str(x.color);
    // an audio track's strip
    const strip: Record<string, unknown> = {};
    if (x.volume !== undefined) strip.volume = Math.max(-60, Math.min(12, num(x.volume, 'volume')));
    if (x.pan !== undefined) strip.pan = Math.max(-1, Math.min(1, num(x.pan, 'pan')));
    if (x.effects !== undefined) strip.fx = readSoundFx(x.effects, 'effects');
    if (Object.keys(strip).length && !isAudioTrack(t)) throw new Error(`"${t.name}" is a video track: volume, pan and effects are for audio tracks`);
    if (!Object.keys(props).length && !Object.keys(strip).length) throw new Error('nothing to set (name, hidden, solo, locked, color; audio tracks: volume, pan, effects)');
    editTrack(t.id, (q) => {
      for (const [k, v] of Object.entries(props)) { if (k === 'name') q.name = v as string; else if (v) (q as any)[k] = v; else delete (q as any)[k]; }
      if (strip.volume !== undefined) q.volume = (strip.volume as number) || undefined;
      if (strip.pan !== undefined) q.pan = (strip.pan as number) || undefined;
      if (strip.fx !== undefined) q.fx = strip.fx as DawEffect[];
    });
    return { content: `Track [${t.id}]: ${[...Object.entries(props), ...Object.entries(strip).map(([k, v]) => [k, k === 'fx' ? (v as DawEffect[]).map((f) => f.type) : v] as const)].map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')}.`, summary: `set track ${t.name}` };
  }
  throw new Error('action is add | rename | delete | move | set | compact');
}

const outText = (p: Project, comp: string | null) => {
  const o = outputOf(p, comp), c = comp ? p.comps?.find((k) => k.id === comp) : undefined;
  return `${o.width}×${o.height} @ ${o.fps} fps${c ? (c.width || c.height || c.fps ? ' (its own)' : ' (the project\'s)') : ''}`;
};

/** width, height and fps of a composition, as the tool got them: a number, or "project" to go back to the project's */
function ownOutput(x: Record<string, unknown>) {
  const out: Partial<Record<'width' | 'height' | 'fps', number | null>> = {};
  for (const [k, lo, hi] of [['width', 16, 16384], ['height', 16, 16384], ['fps', 1, 240]] as const) {
    if (x[k] === undefined) continue;
    if (x[k] === null || str(x[k]).trim() === 'project') { out[k] = null; continue; }
    const n = num(x[k], k);
    if (n < lo || n > hi || (k !== 'fps' && !Number.isInteger(n))) throw new Error(`${k} is a ${k === 'fps' ? 'number' : 'whole number'} ${lo}–${hi}, or "project"`);
    out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}
const applyOutput = (c: { width?: number; height?: number; fps?: number }, o: ReturnType<typeof ownOutput>) => {
  for (const [k, v] of Object.entries(o ?? {}) as ['width' | 'height' | 'fps', number | null][]) { if (v === null) delete c[k]; else c[k] = v; }
};

export function compositionTool(x: Record<string, unknown>): AgentResult {
  const action = str(x.action);
  const own = ownOutput(x);
  // the song second its 0 plays when it is open or rendered on its own (null: worked out again)
  const aud = x.audition === undefined ? undefined : str(x.audition) === 'auto' ? null : r3(Math.max(0, seconds(x.audition, 'audition')));
  const setAud = (id: string) => { if (aud !== undefined) editComp(id, (q) => { if (aud === null) delete q.audition; else q.audition = aud; }); };
  const heard = (id: string) => { const at = auditionOf(P(), id); return at ? `, plays the song from ${t2(at)} s` : ''; };
  const find = (v: unknown) => { const r = str(v).trim(); return P().comps?.find((k) => k.id === r) ?? P().comps?.find((k) => k.name.toLowerCase() === r.toLowerCase()); };
  if (action === 'create') {
    const d = x.duration === undefined ? 8 : num(x.duration, 'duration');
    if (d < 0.1) throw new Error('duration is at least 0.1 s');
    const id = createComp(x.name !== undefined ? str(x.name) : undefined, d);
    if (own) editComp(id, (q) => applyOutput(q, own));
    setAud(id);
    const made = P().comps?.find((k) => k.id === id)?.name ?? '';
    const renamed = x.name !== undefined && made !== str(x.name) ? ` (the name "${str(x.name)}" was taken)` : '';
    return { content: `Created composition [${id}] "${made}"${renamed}, ${t2(d)} s, ${outText(P(), id)}${heard(id)}. Open it (edit_composition, action open) to edit it; edit_add_clips comp places it.`, summary: 'created a composition' };
  }
  if (action === 'duplicate') {
    // the one named, else the open one ("main" = the main timeline); the copy is a new composition, nothing is opened
    const r = str(x.comp ?? '').trim();
    const src = r === 'main' || (!r && !store.state.comp) ? null : r ? find(r) : P().comps?.find((k) => k.id === store.state.comp);
    if (src === undefined) throw new Error(`no composition "${r}" (edit_list_media shows them; "main" is the main timeline)`);
    const id = duplicateComp(src ? src.id : null);
    const made = id ? P().comps?.find((k) => k.id === id) : undefined;
    if (!made) throw new Error('nothing to duplicate');
    if (x.name !== undefined && str(x.name).trim()) renameComp(made.id, str(x.name).trim());
    if (own) editComp(made.id, (q) => applyOutput(q, own));
    setAud(made.id);
    const nm = P().comps?.find((k) => k.id === made.id)?.name ?? made.name;
    return { content: `Duplicated ${src ? `"${src.name}"` : 'the main timeline'} as composition [${made.id}] "${nm}", ${t2(made.duration)} s, with its own copy of every clip, track and group (compositions it places stay shared). Open it (action open) to edit it.`, summary: `duplicated ${src?.name ?? 'main'}` };
  }
  if (action === 'open') {
    const r = str(x.comp).trim();
    if (!r) throw new Error('open needs comp (id, name or "main")');
    if (r === 'main') showComp(null);
    else {
      const k = find(r);
      if (!k) throw new Error(`no composition "${r}" (edit_list_media shows them; "main" is the main timeline)`);
      showComp(k.id);
    }
    return { content: `Now editing ${where()}. The tools act on it.`, summary: `opened ${compName()}` };
  }
  if (action === 'set') {
    const k = x.comp !== undefined ? find(x.comp) : store.state.comp ? P().comps?.find((q) => q.id === store.state.comp) : undefined;
    if (!k) throw new Error(x.comp !== undefined ? `no composition "${str(x.comp)}"` : 'the main timeline has no such properties (edit_set_project); name a composition');
    if (x.name === undefined && x.duration === undefined && x.background === undefined && !own && aud === undefined) throw new Error('give name, duration, background, width, height, fps or audition');
    if (x.name !== undefined) renameComp(k.id, str(x.name));
    if (x.duration !== undefined || x.background !== undefined) {
      const d = x.duration === undefined ? undefined : num(x.duration, 'duration');
      if (d !== undefined && d < 0.1) throw new Error('duration is at least 0.1 s');
      editComp(k.id, (q) => { if (d !== undefined) q.duration = r3(d); if (x.background !== undefined) { if (str(x.background)) q.background = str(x.background); else delete q.background; } });
    }
    if (own) editComp(k.id, (q) => applyOutput(q, own));
    setAud(k.id);
    return { content: `Composition [${k.id}] is now "${P().comps?.find((q) => q.id === k.id)?.name}", ${t2(P().comps?.find((q) => q.id === k.id)?.duration ?? 0)} s, ${outText(P(), k.id)}${heard(k.id)}.`, summary: 'set a composition' };
  }
  throw new Error('action is open | create | duplicate | set');
}

export function projectTool(x: Record<string, unknown>): AgentResult {
  const set: string[] = [];
  const intIn = (k: string, lo: number, hi: number) => { const n = num(x[k], k); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${k} is a whole number ${lo}–${hi}`); return n; };
  const patch: Record<string, unknown> = {};
  if (x.width !== undefined) patch.width = intIn('width', 16, 16384);
  if (x.height !== undefined) patch.height = intIn('height', 16, 16384);
  if (x.fps !== undefined) { const n = num(x.fps, 'fps'); if (n < 1 || n > 240) throw new Error('fps is 1–240'); patch.fps = n; }
  if (x.duration !== undefined) { const n = num(x.duration, 'duration'); if (n <= 0) throw new Error('duration must be above 0'); patch.duration = r3(n); }
  if (x.background !== undefined) patch.background = str(x.background);
  if (x.resample !== undefined) { if (!['bilinear', 'bicubic', 'lanczos'].includes(str(x.resample))) throw new Error('resample is bilinear | bicubic | lanczos'); patch.resample = str(x.resample); }
  const cam: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(x.camera))) {
    const d = CAMERA_PARAMS.find((q) => q.key === k);
    if (!d) throw new Error(`the camera has no "${k}" (it has: ${CAMERA_PARAMS.map((q) => q.key).join(', ')})`);
    const notes: string[] = [];
    cam[k] = coerce(d, v, notes, 'camera') as number;
  }
  if (!Object.keys(patch).length && !Object.keys(cam).length) throw new Error('nothing to set');
  store.edit((p) => {
    Object.assign(p, patch);
    if (Object.keys(cam).length) { p.camera ??= {}; for (const [k, v] of Object.entries(cam)) (p.camera as ParamMap)[k] = v; }
  }, { label: 'Set the project output' });
  for (const k of Object.keys(patch)) set.push(`${k}=${String(patch[k])}`);
  for (const [k, v] of Object.entries(cam)) set.push(`camera.${k}=${v}`);
  return { content: `Project: ${set.join(', ')}.`, summary: 'set the project output' };
}

export function goToTool(x: Record<string, unknown>): AgentResult {
  const out: string[] = [];
  if (x.select !== undefined) {
    const ids = list<unknown>(x.select).map((v) => str(v).trim()).filter(Boolean);
    for (const id of ids) clipOf(id);
    store.set({ sel: ids.length ? { layerId: ids[0], layerIds: ids.length > 1 ? ids : undefined } : {} });
    out.push(ids.length ? `selected ${ids.map((i) => `[${i}]`).join(' ')}` : 'cleared the selection');
  }
  if (x.time !== undefined) { store.seek(seconds(x.time, 'time')); out.push(`playhead at ${t2(store.time)} s`); }
  if (!out.length) throw new Error('give time and / or select');
  return { content: `${out.join(', ')}.`, summary: out.join(', ') };
}

// ---- sound ---------------------------------------------------------------------------------------------------------

export async function listSoundsTool(x: Record<string, unknown>): Promise<AgentResult> {
  const f = await listFiles(true);
  const q = str(x.search).trim().toLowerCase();
  const hit = (s: string) => !q || s.toLowerCase().includes(q);
  const part = (head: string, files: string[]) => (files.filter(hit).length ? [`${head}:`, ...files.filter(hit).map((s) => `  ${s}`)] : []);
  const lines = [
    ...part('Stem audios (DAW sessions that play as one sound; the person edits their stems in the DAW stage)', stemDocs(store.state.project).map(mixOf)),
    ...part('Sounds in the media folders', f.sounds ?? []), ...part('Project folder', f.audio), ...part('Stems', f.stems),
    ...part('Sound split off videos', (store.state.project.layers.concat(...(store.state.project.comps ?? []).map((k) => k.layers))).flatMap((l) => (l.kind === 'video' && l.sound?.src && !l.sound.src.startsWith('wave:') ? [l.sound.src] : [])).filter((s, i, a) => a.indexOf(s) === i)),
  ];
  return { content: lines.length ? `${lines.join('\n')}\nPut one on the timeline with edit_add_audio (file = the path). A video's own sound: edit_split_audio.` : 'No sound files in the project yet (the Import panel takes them; an audio clip can also come from a video: edit_split_audio).', summary: 'listed the sounds' };
}

export async function addAudioTool(x: Record<string, unknown>): Promise<AgentResult> {
  const items = list<Record<string, unknown>>(x.items);
  if (!items.length) throw new Error('items is empty');
  const f = fps();
  const lens = await Promise.all(items.map((it, i) => { const file = str(it.file).trim(); if (!file) throw new Error(`item ${i + 1}: file is the sound's path (edit_list_sounds)`); return soundLength(file); }));
  const bad = items.findIndex((_, i) => !(lens[i] > 0));
  if (bad >= 0) throw new Error(`item ${bad + 1}: ${str(items[bad].file)} could not be read as sound (edit_list_sounds shows the files)`);
  const c0 = cur();
  const made: Layer[] = [];
  const notes: string[] = [];
  let cursor = fr(store.time);
  edit(`Add ${items.length} sound${items.length === 1 ? '' : 's'}`, (c) => {
    let shared: Track | undefined;
    items.forEach((it, i) => {
      const who = `item ${i + 1}`;
      const file = str(it.file).trim();
      const len = lens[i];
      const inPoint = it.in !== undefined ? Math.max(0, num(it.in, `${who} in`)) : 0;
      const speed = it.speed !== undefined ? Math.max(0.1, Math.min(4, num(it.speed, `${who} speed`))) : 1;
      const named = it.track !== undefined && str(it.track).trim() ? trackOf(it.track) : undefined;
      if (named && !isAudioTrack(named)) throw new Error(`${who}: "${named.name}" is a video track: sounds go on audio tracks (edit_tracks add, kind audio)`);
      if (named?.locked) throw new Error(`${who}: track "${named.name}" is locked`);
      const a = it.start !== undefined ? fr(seconds(it.start, `${who} start`)) : named ? Math.max(0, ...c.layers.filter((l) => l.track === named.id).map((l) => l.end), 0) : cursor;
      const natural = Math.max(0.05, (len - inPoint) / speed);
      const b = it.end !== undefined ? fr(seconds(it.end, `${who} end`)) : it.duration !== undefined ? fr(a + num(it.duration, `${who} duration`)) : fr(a + natural);
      if (!(b > a)) throw new Error(`${who}: it would end before it starts`);
      const l = newAudioLayer(str(it.name).trim() || soundName(file), file, len, a, b, it.gain !== undefined ? Math.max(-36, Math.min(12, num(it.gain, `${who} gain`))) : undefined);
      if (inPoint) l.params.offset = r3(inPoint);
      if (speed !== 1) l.params.speed = r3(speed);
      if (it.loop === true) l.params.loop = true;
      else if (b - a > natural + 0.02) notes.push(`${who}: the clip is longer than the sound (${t2(natural)} s): it is silent after that (loop: true repeats it)`);
      if (it.fadeIn !== undefined) l.fadeIn = Math.max(0, num(it.fadeIn, `${who} fadeIn`));
      if (it.fadeOut !== undefined) l.fadeOut = Math.max(0, num(it.fadeOut, `${who} fadeOut`));
      // the track: named, a new one, or a free audio track (else a new one)
      let t = named;
      if (!t && it.newTrack === true) {
        if (!shared) { shared = newTrack(c as Container, undefined, 'audio'); c.tracks.splice(insertIndex(c as Container, 'audio', c.tracks.filter(isAudioTrack).length), 0, shared); }
        t = shared;
      }
      if (!t) t = [...c.tracks].filter(isAudioTrack).reverse().find((q) => !q.locked && !q.hidden && trackFree({ layers: [...c.layers, ...made] }, q.id, a, b));
      if (!t) { t = newTrack(c as Container, undefined, 'audio'); c.tracks.splice(insertIndex(c as Container, 'audio', c.tracks.filter(isAudioTrack).length), 0, t); }
      else if (named) { const hit = [...c.layers, ...made].find((q) => q.track === named.id && q.start < b - 1e-4 && a < q.end - 1e-4); if (hit) notes.push(`${who}: overlaps [${hit.id}] on "${named.name}": both are heard (mixed)`); }
      l.track = t.id;
      made.push(l);
      c.layers.push(l as Draft<Layer>);
      cursor = b;
    });
  });
  void c0; void f;
  store.set({ sel: { layerId: made[0].id, layerIds: made.length > 1 ? made.map((l) => l.id) : undefined } });
  return {
    content: [`Added ${made.length} audio clip(s) to ${where()}:`, ...made.map((l) => `  [${l.id}] "${clip(l.name, 40)}" ${sourceText(l)} ${t2(l.start)}–${t2(l.end)} on [${l.track}] "${trackName(cur(), l.track)}"`), ...notes].join('\n'),
    summary: `added ${made.length} audio clip(s)`,
  };
}

export async function splitAudioTool(x: Record<string, unknown>): Promise<AgentResult> {
  const ls = clipsOf(x.ids);
  const vids = ls.filter((l) => l.kind === 'video' && l.media);
  if (!vids.length) throw new Error('only footage clips have sound to split off (their ids: edit_get_timeline)');
  const made = await splitAudio(vids.map((l) => l.id));
  if (!made.length) throw new Error('nothing was split: the video has no sound, or the clips are time-remapped / frozen');
  const now = cur();
  return {
    content: [`Split the sound off ${made.length} clip(s): the video clips are silent now, their sound is on audio track(s):`, ...made.map((id) => { const l = now.layers.find((q) => q.id === id); return `  [${id}] "${l ? clip(l.name, 40) : ''}" ${l ? `${t2(l.start)}–${t2(l.end)} on [${l.track}] "${trackName(now, l.track)}"` : ''}`; })].join('\n'),
    summary: `split the sound off ${made.length} clip(s)`,
  };
}

// ---- templates ----------------------------------------------------------------------------------------------------

function templateRef(v: unknown) {
  const r = str(v).trim(), all = templatesOf(P());
  const t = all.find((x) => x.id === r) ?? all.find((x) => x.name.toLowerCase() === r.toLowerCase());
  if (!t) throw new Error(`no template "${r}" (${all.length ? all.map((x) => `[${x.id}] "${x.name}"`).join(', ') : 'the project has none: action create'})`);
  return t;
}

export function templatesTool(x: Record<string, unknown>): AgentResult {
  const action = str(x.action);
  if (action === 'list') {
    const all = templatesOf(P());
    const line = (t: (typeof all)[number]) => `[${t.id}] "${t.name}" · for ${t.kind === 'audio' ? 'audio' : 'picture'} clips · fade ${t.fadeIn}/${t.fadeOut}${Object.keys(t.params).length ? ` · ${Object.keys(t.params).join(', ')}` : ''}${t.effects?.length ? ` · fx: ${t.effects.map((e) => e.type).join(', ')}` : ''}${t.masks?.length ? ` · ${t.masks.length} mask(s)` : ''}${t.sound?.fx?.length ? ` · sound fx: ${t.sound.fx.map((f) => f.type).join(', ')}` : ''} · used by ${clipsUsing(P(), t.id).map((l) => `[${l.id}]`).join(' ') || 'no clip'}`;
    return { content: all.length ? all.map(line).join('\n') : 'No templates yet (action create, from a clip).', summary: `listed ${all.length} template(s)` };
  }
  if (action === 'create') {
    const l = clipOf(x.id), name = str(x.name).trim() || l.name;
    const id = createTemplate(l.id, name);
    return { content: `Template [${id}] "${name}" made from [${l.id}], which uses it now.`, summary: `made the template “${name}”` };
  }
  if (action === 'rename' || action === 'delete') {
    const t = templateRef(x.template);
    if (action === 'delete') { const n = clipsUsing(P(), t.id).length; deleteTemplate(t.id); return { content: `Deleted template "${t.name}"; ${n} clip(s) keep its settings as their own.`, summary: `deleted the template “${t.name}”` }; }
    if (!str(x.name).trim()) throw new Error('name is empty');
    renameTemplate(t.id, str(x.name));
    return { content: `Template [${t.id}] is now "${str(x.name).trim()}".`, summary: 'renamed a template' };
  }
  if (action !== 'use' && action !== 'detach') throw new Error('action is list, create, use, detach, rename or delete');
  const t = action === 'use' ? templateRef(x.template) : undefined;
  const { ok, note } = editable(clipsOf(x.ids));
  const fit = ok.filter((l) => (t ? fitsTemplate(t, l) : !!l.tpl)), rest = ok.filter((l) => !fit.includes(l));
  if (!fit.length) throw new Error([t ? `"${t.name}" is for ${t.kind === 'audio' ? 'audio' : 'picture'} clips` : 'none of these clips uses a template', note].filter(Boolean).join('. '));
  if (t) applyTemplate(fit.map((l) => l.id), t.id); else detachTemplate(fit.map((l) => l.id));
  const ids = fit.map((l) => `[${l.id}]`).join(', ');
  return { content: `${t ? `${ids} now use${fit.length === 1 ? 's' : ''} "${t.name}"` : `Detached ${ids}: they keep their settings`}.${rest.length ? `\nLeft alone (${t ? 'the other kind of clip' : 'no template'}): ${rest.map((l) => `[${l.id}]`).join(', ')}.` : ''}${note ? `\n${note}` : ''}`, summary: t ? `used “${t.name}” on ${fit.length} clip(s)` : `detached ${fit.length} clip(s)` };
}

/** runs a tool, and says so when it wanted to change what a clip's template sets */
const withTemplates = (run: (x: Record<string, unknown>) => AgentResult | Promise<AgentResult>): AgentTool['run'] => async (x) => {
  store.blocked = [];
  store.throughTemplates = x.template === true;
  let r: AgentResult;
  try { r = await run(x); } finally { store.throughTemplates = false; }
  const left = [...new Map(store.blocked.map((l) => [l.id, l])).values()];
  store.blocked = [];
  if (!left.length) return r;
  const who = left.map((l) => `[${l.id}] (template "${templateOf(P(), l)?.name}")`).join(', ');
  return { ...r, content: `NOT CHANGED on ${who}: that is set by the template the clip uses. Call again with template: true to change the template, and so every clip that uses it, or detach the clip first (edit_templates).\n${r.content}`, summary: `${r.summary} (not on ${left.length} clip(s) with a template)` };
};

// ---- the list -----------------------------------------------------------------------------------------------------

const RUN: Record<string, (x: Record<string, unknown>) => AgentResult | Promise<AgentResult>> = {
  edit_get_timeline: timelineTool,
  edit_get_clip: clipTool,
  edit_list_media: mediaTool,
  edit_list_edit_options: optionsTool,
  edit_add_clips: addClipsTool,
  edit_list_sounds: listSoundsTool,
  edit_add_audio: addAudioTool,
  edit_split_audio: splitAudioTool,
  edit_move_clips: moveClipsTool,
  edit_trim_clip: trimClipTool,
  edit_split_clip: splitClipTool,
  edit_duplicate_clips: duplicateClipsTool,
  edit_delete_clips: deleteClipsTool,
  edit_set_clips: setClipsTool,
  edit_set_params: setParamsTool,
  edit_templates: templatesTool,
  edit_add_effect: addEffectTool,
  edit_set_effect: setEffectTool,
  edit_pin_screen: pinScreenTool,
  edit_set_transition: setTransitionTool,
  edit_tracks: tracksTool,
  edit_composition: compositionTool,
  edit_set_project: projectTool,
  edit_go_to: goToTool,
};

/** every Edit tool: what outside agents get (over MCP) */
export const EDIT_TOOLS_ALL: (AgentTool & { readOnly?: boolean })[] = EDIT_TOOL_SPECS.map((s) => {
  const run = RUN[s.name];
  if (!run) throw new Error(`edit tool ${s.name} has no implementation`);
  return { ...s, run: withTemplates(run) };
});

