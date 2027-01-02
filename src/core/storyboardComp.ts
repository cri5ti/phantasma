// The storyboard as a composition (spec: design/script.md "Storyboard"). One comp per project, `kind: 'storyboard'`:
//
//   Scenes    one `block` clip per scene (`params.kind: 'scene'`), as long as the scene
//   Action    a `block` clip per action paragraph that was given a time (`params.kind: 'action'`; one that was not has no clip)
//   Dialogue  one `dialogue` clip per spoken line
//   (a picture track) a `block` clip per label, a centered line `> he stands up <` (`params.kind: 'label'`, drawn in italics along the
//             top of the picture): on the track it was put on, else the one the other labels are on, else the Text track
//
// Every clip remembers the script line it follows (`Layer.script = { node, line }`; the scene itself is line −1) and the
// text it was last in step with (`params.text`), so a text edit can be answered with a *word delta*: words kept, removed,
// inserted → the clip's duration changes by the same ratio (core/storyboard.ts `retime`). The script only seeds time once;
// from then on the clips' times belong to the person, and a text edit adapts them (or leaves them, an action paragraph's
// duration never follows its text).
//
// All pure: a comp in, a comp out (nothing is mutated). The editor wraps the result in one `store.edit`.
import {
  DEFAULT_PACE, DEFAULT_TIMING, extract, insertItem, isOverlay, removeItem, resizeItem, retime, seed, settleActions, wordDelta, wordsOf,
  type Item, type Layout, type Pace, type Ripple, type Scene, type SceneLayout, type Timing,
} from './storyboard';
import { adaptWords, formatWords, parseWords, scaleWords, seedWords, tokensOf } from './storyboardWords';
import { followScenes } from './storyboardPics';
import { isPicTrackId, labelTrackOf, SB_TRACK, sortTracks, TEXT_TRACK } from './storyboardTracks';
import type { ScriptNode } from './script';
import type { Comp, Layer, Project, Track } from './types';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`;

export { SB_TRACK };
const TRACKS: Track[] = [
  { id: SB_TRACK.scene, name: 'Scenes' },
  { id: SB_TRACK.action, name: 'Action' },
  { id: SB_TRACK.dialogue, name: 'Dialogue' },
  { id: SB_TRACK.pictures, name: 'Pictures' },
];

export const isStoryboard = (c: { kind?: string } | null | undefined): boolean => c?.kind === 'storyboard';
/** the project's storyboard master: its settings, and the scene comps in order (core/storyboardScenes.ts; there is one at most) */
export const storyboardOf = (p: Pick<Project, 'comps'>): Comp | undefined => p.comps?.find((c) => c.kind === 'storyboard' && typeof c.storyboard?.scene !== 'string');

export interface SyncOpts {
  pace?: Pace;
  /** the pauses and least lengths (the project's: Settings → Project → Lyrics → Script timing); default DEFAULT_TIMING */
  timing?: Timing;
  /** the speaker's colour (the script's registry) */
  colorOf?: (speaker: string) => string;
  /** the ripple edit mode (default: the comp's, else on) */
  ripple?: boolean;
  /** the script as it was at the last sync: with it the paragraphs nobody timed are known too, so a timed paragraph that is
   *  rewritten or deleted is not mistaken for one of them (its time would jump to the first untimed paragraph near it) */
  prev?: ScriptNode[];
  /** the scenes (their script nodes) that were made longer or shorter by hand: their pictures are scaled with them (any other scene's
   *  pictures keep their place from its start) */
  scale?: Set<string>;
}

const hue = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % 360; };
/** the colour a speaker has when the registry has none */
export const speakerColor = (speaker: string) => `hsl(${hue(speaker.toUpperCase())} 62% 68%)`;

const paceOf = (c: Comp, o: SyncOpts): Pace => withTiming(o.pace ?? c.storyboard?.pace ?? DEFAULT_PACE, o);
/** a pace with the timing to use (the options', else the pace's own, else the defaults) */
export const withTiming = (p: Pace, o: SyncOpts): Pace => ({ speech: p.speech, reading: p.reading, timing: o.timing ?? p.timing ?? DEFAULT_TIMING });
const rippleOf = (c: Comp, o: SyncOpts): Ripple => ({ on: o.ripple ?? c.storyboard?.ripple !== false });

// ---- reading the comp back as a layout --------------------------------------------------------------------------------

const clean = (s: unknown) => (typeof s === 'string' ? s : '');
const num = (x: unknown, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

function itemOf(l: Layer): Item | null {
  if (!l.script || l.script.line < 0) return null;
  const p = l.params;
  const kind = l.gen === 'dialogue' ? (p.lyric === true ? 'lyric' : 'dialogue') : l.gen === 'block' && p.kind === 'action' ? 'action' : l.gen === 'block' && p.kind === 'label' ? 'label' : null;
  if (!kind) return null;
  // before action paragraphs were left untimed, the storyboard made one for every paragraph: those are the script's estimate, not a time anyone gave
  if (kind === 'action' && p.estimated === true) return null;
  return {
    kind, node: l.script.node, index: l.script.line, line: 0, endLine: 0,
    speaker: clean(p.speaker) || undefined, ext: clean(p.ext) || undefined, text: clean(p.text), parens: 0, cont: p.cont === true,
  };
}

/** the comp's clips as a layout: scenes in time order, each with its items (matched to scenes by the script node they follow) */
export function readLayout(comp: Comp): Layout {
  const scenes: SceneLayout[] = [];
  const byNode = new Map<string, SceneLayout>();
  const mk = (node: string, title: string, start: number, dur: number, layer?: string, estimated?: boolean): SceneLayout => {
    const scene: Scene = { node, kind: 'scene', title, line: 0, items: [] };
    const s: SceneLayout = { scene, start, dur, items: [], layer, estimated };
    scenes.push(s);
    byNode.set(node, s);
    return s;
  };
  for (const l of [...comp.layers].sort((a, b) => a.start - b.start)) {
    if (l.script?.line === -1 && l.gen === 'block' && !byNode.has(l.script.node)) mk(l.script.node, clean(l.params.title), l.start, r3(l.end - l.start), l.id, l.params.estimated === true);
  }
  for (const l of comp.layers) {
    const item = itemOf(l);
    if (!item) continue;
    let s = byNode.get(item.node);
    if (!s) s = mk(item.node, '', l.start, 0); // its scene clip was taken away: the scene spans what is in it
    s.items.push({ item, start: l.start, dur: r3(l.end - l.start), layer: l.id, estimated: l.params.estimated === true });
  }
  for (const s of scenes) {
    s.items.sort((a, b) => a.start - b.start || a.item.index - b.item.index);
    const end = s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start);
    if (end > s.start + s.dur) s.dur = r3(end - s.start);
  }
  scenes.sort((a, b) => a.start - b.start);
  return { scenes, total: r3(scenes.reduce((m, s) => Math.max(m, s.start + s.dur), 0)) };
}

// ---- matching the items of a node before and after an edit ---------------------------------------------------------

type Op = { op: 'keep'; i: number; k: number; rewrite?: boolean } | { op: 'del'; i: number } | { op: 'ins'; k: number };

/** items less alike than this are not the same item */
const ALIKE = 0.34;

/** how alike two items are (0…1; 0 when they cannot reach ALIKE): the same kind, and the share of words they have in common */
function alike(a: Item, b: Item): number {
  if (a.kind !== b.kind) return 0;
  if (a.text === b.text) return 1;
  const na = wordsOf(a.text).length, nb = wordsOf(b.text).length, n = Math.max(na, nb);
  // the words in common are at most the shorter one's: too few to match (ALIKE), so the word by word comparison is not needed
  if (!n || Math.min(na, nb) / n < ALIKE) return 0;
  return wordDelta(a.text, b.text).kept / n;
}

/** an order-preserving matching of the old items to the new ones: best total likeness, then lines that were rewritten
 *  (nothing in common) are paired by place when the same number of the same kind sit between two matches */
export function matchItems(before: Item[], after: Item[]): Op[] {
  const n = before.length, m = after.length;
  // the items at the start that did not change are matched as they are (never worse than any other matching): comparing every
  // item with every other is slow, and most scenes did not change at all
  let same = 0;
  while (same < n && same < m && before[same].kind === after[same].kind && before[same].text === after[same].text) same++;
  const sim = before.map((a, i) => (i < same ? [] : after.map((b, k) => (k < same ? 0 : alike(a, b)))));
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= same; i--) for (let k = m - 1; k >= same; k--) {
    const s = sim[i][k] >= ALIKE ? sim[i][k] + best[i + 1][k + 1] : -1;
    best[i][k] = Math.max(best[i + 1][k], best[i][k + 1], s);
  }
  const ops: Op[] = Array.from({ length: same }, (_, j): Op => ({ op: 'keep', i: j, k: j }));
  let i = same, k = same;
  while (i < n || k < m) {
    if (i < n && k < m && sim[i][k] >= ALIKE && best[i][k] === sim[i][k] + best[i + 1][k + 1]) { ops.push({ op: 'keep', i, k }); i++; k++; }
    else if (i < n && (k >= m || best[i][k] === best[i + 1][k])) { ops.push({ op: 'del', i }); i++; }
    else { ops.push({ op: 'ins', k }); k++; }
  }
  // rewrites: between two matches, deleted and inserted items of the same kind in the same order are one item rewritten
  const out: Op[] = [];
  for (let a = 0; a < ops.length;) {
    if (ops[a].op === 'keep') { out.push(ops[a++]); continue; }
    let b = a;
    while (b < ops.length && ops[b].op !== 'keep') b++;
    const dels = ops.slice(a, b).filter((o): o is Extract<Op, { op: 'del' }> => o.op === 'del');
    const inss = ops.slice(a, b).filter((o): o is Extract<Op, { op: 'ins' }> => o.op === 'ins');
    const used = new Set<number>();
    const pairs: Op[] = [];
    let from = 0;
    for (const d of dels) {
      const j = inss.findIndex((x, ji) => ji >= from && !used.has(ji) && after[x.k].kind === before[d.i].kind);
      if (j < 0) continue;
      used.add(j); from = j + 1;
      pairs.push({ op: 'keep', i: d.i, k: inss[j].k, rewrite: true });
    }
    const pd = new Set(pairs.map((p) => (p as { i: number }).i)), pk = new Set(pairs.map((p) => (p as { k: number }).k));
    const seg: Op[] = [...pairs, ...dels.filter((d) => !pd.has(d.i)), ...inss.filter((x) => !pk.has(x.k))];
    out.push(...order(seg));
    a = b;
  }
  return out;
}

/** a segment's operations as a sequence the layout can follow: pairs and deletions by old position, insertions after them */
function order(seg: Op[]): Op[] {
  const keeps = seg.filter((o): o is Extract<Op, { op: 'keep' }> => o.op === 'keep').sort((a, b) => a.i - b.i);
  const dels = seg.filter((o): o is Extract<Op, { op: 'del' }> => o.op === 'del');
  const inss = seg.filter((o): o is Extract<Op, { op: 'ins' }> => o.op === 'ins').sort((a, b) => a.k - b.k);
  // deletions first (they only close gaps), then the rewrites in place, then the new ones in script order
  return [...dels.sort((a, b) => a.i - b.i), ...keeps, ...inss];
}

// ---- the sync ---------------------------------------------------------------------------------------------------------

function pack(l: Layout) {
  let t = 0;
  for (const s of l.scenes) {
    const d = r3(t - s.start);
    if (d) { s.start = r3(s.start + d); for (const p of s.items) p.start = r3(p.start + d); }
    t = r3(t + s.dur);
  }
  l.total = r3(t);
}

/** the layout the comp holds, answered to the script as it is now (word delta per line, ripple per `ripple`) */
export function syncLayout(old: Layout, nodes: ScriptNode[], pace: Pace, ripple: Ripple, prev?: ScriptNode[]): Layout {
  const scenes = extract(nodes);
  const was = prev ? new Map(extract(prev).map((s) => [s.node, s])) : null;
  let L: Layout = { total: old.total, scenes: old.scenes.map((s) => ({ ...s, items: s.items.map((p) => ({ ...p })) })) };
  // every scene the script still has: its items follow the lines
  for (const sc of scenes) {
    const si = L.scenes.findIndex((s) => s.scene.node === sc.node);
    if (si < 0) continue;
    const cur = L.scenes[si];
    cur.scene = { ...sc, items: [] };
    // in script order (an action paragraph or a label may sit anywhere in time)
    const timed = cur.items.map((p) => p.item).sort((a, b) => a.index - b.index);
    // every paragraph as it was, when the clips agree with the old text (else only the timed ones are known)
    let before = timed;
    const oldItems = was?.get(sc.node)?.items;
    if (oldItems) {
      const mapped = oldItems.map((pi) => timed.find((t) => t.index === pi.index && t.kind === pi.kind && t.text === pi.text));
      if (timed.every((t) => mapped.includes(t))) before = oldItems.map((pi, k) => mapped[k] ?? pi);
    }
    // a scene that ends where its last item does stays that way (a shorter line shortens it); one with dead space at its end keeps it
    const endOf = (s: SceneLayout) => s.items.reduce((m, p) => Math.max(m, p.start + p.dur), s.start);
    const tight = ripple.on && cur.items.length > 0 && Math.abs(endOf(cur) - (cur.start + cur.dur)) < 2e-3;
    const ops = matchItems(before, sc.items);
    // layout positions: `pos` maps an old item index to where it sits now (deletions shift what follows)
    const at = (i: number) => L.scenes[si].items.findIndex((p) => p.item === before[i]);
    for (const o of ops) {
      if (o.op === 'del') {
        const ii = at(o.i);
        if (ii >= 0) L = removeItem(L, si, ii, ripple);
      } else if (o.op === 'keep') {
        const ii = at(o.i);
        if (ii < 0) continue; // a paragraph nobody timed
        const nu = sc.items[o.k];
        const p = L.scenes[si].items[ii];
        const was = before[o.i];
        const same = was.text === nu.text;
        // dialogue follows its words; an action paragraph or a label never changes duration
        if (!same && !isOverlay(nu.kind)) {
          const r = retime({ text: was.text, dur: p.dur }, nu.text, pace, nu.parens);
          if (!r.gone && Math.abs(r.dur - p.dur) > 1e-6) L = resizeItem(L, si, ii, r3(Math.max(0.2, r.dur)), ripple);
          if (r.rewritten) L.scenes[si].items[ii].estimated = true;
        }
        L.scenes[si].items[ii].item = nu;
      } else {
        const nu = sc.items[o.k];
        if (nu.kind === 'action') continue; // a paragraph has no time until someone gives it one
        // after the item that now precedes it in the script
        let after = -1;
        for (let k = o.k - 1; k >= 0; k--) {
          if (isOverlay(sc.items[k].kind) && !isOverlay(nu.kind)) continue; // a line follows the line before it, not a cue laid over it
          const j = L.scenes[si].items.findIndex((p) => p.item === sc.items[k]);
          if (j >= 0) { after = j; break; }
        }
        L = insertItem(L, si, after, nu, pace, ripple, nu.kind === 'label' ? (pace.timing ?? DEFAULT_TIMING).minAction : undefined);
      }
    }
    if (tight && L.scenes[si].items.length) L.scenes[si].dur = r3(endOf(L.scenes[si]) - L.scenes[si].start);
  }
  // scenes the script lost go; new ones come in at their place in the script, seeded; the rest keeps the script's order
  const have = new Set(scenes.map((s) => s.node));
  L = { ...L, scenes: L.scenes.filter((s) => have.has(s.scene.node)) };
  const rank = new Map(scenes.map((s, i) => [s.node, i]));
  const fresh = scenes.filter((s) => !L.scenes.some((x) => x.scene.node === s.node));
  for (const sc of fresh) {
    const one = seed([sc], pace).scenes[0];
    L.scenes.push(one);
  }
  L.scenes.sort((a, b) => rank.get(a.scene.node)! - rank.get(b.scene.node)!);
  // a chapter heading has no row in the storyboard (and no time of its own: it holds what is written under it, if anything)
  for (const s of L.scenes) if (s.scene.kind === 'chapter' && !s.items.length) { s.dur = 0; s.layer = undefined; }
  pack(L);
  return settleActions(L);
}

// ---- writing a layout into the comp ------------------------------------------------------------------------------------

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** which side of the frame each speaker of a scene stands on: by order of first appearance, alternating; narration is centred */
export function sidesOf(items: Item[]): Map<string, 'left' | 'right'> {
  const out = new Map<string, 'left' | 'right'>();
  for (const it of items) {
    if (isOverlay(it.kind) || !it.speaker || out.has(it.speaker)) continue;
    out.set(it.speaker, out.size % 2 === 0 ? 'left' : 'right');
  }
  return out;
}
const NARRATION = /^(V\.?O\.?|O\.?S\.?|O\.?C\.?)$/i;
const isNarration = (it: Item) => it.kind === 'lyric' || !it.speaker || (!!it.ext && NARRATION.test(it.ext.replace(/\s/g, '')));

/** the words' times of a dialogue clip: as given, or what the clip had carried over to its new text and length, or a first timing */
function wordsFor(p: { start: number; dur: number; words?: string }, it: Item, old: Layer | undefined): string {
  const n = tokensOf(it.text).length;
  const fresh = () => formatWords(seedWords(it.text, p.dur));
  if (!n) return '';
  const given = parseWords(p.words);
  if (given) return given.length === n ? formatWords(given) : fresh();
  const was = old ? parseWords(old.params.words) : null;
  if (!old || !was) return fresh();
  const oldText = clean(old.params.text), oldDur = old.end - old.start;
  if (was.length !== tokensOf(oldText).length || oldDur <= 0) return fresh();
  if (oldText === it.text) return Math.abs(p.dur - oldDur) > 1e-6 ? formatWords(scaleWords(was, p.dur / oldDur)) : formatWords(was);
  const out = adaptWords(oldText, was, it.text, p.dur);
  return out.length === n ? formatWords(out) : fresh();
}

/** put a layout into a comp's clips: existing ones (by id) take their new times and words, new ones are made, clips the layout dropped go.
 *  Returns a new comp. Clips the storyboard did not make are left alone. */
export function writeLayout(comp: Comp, L: Layout, o: SyncOpts = {}): Comp {
  // without a registry to ask, a speaker keeps the colour the clip has
  const colorOf = (sp: string, old?: Layer) => (o.colorOf ? o.colorOf(sp) : old && old.params.speaker === sp && typeof old.params.color === 'string' ? old.params.color : speakerColor(sp));
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  const trackIds = new Set(comp.tracks.map((t) => t.id));
  /** where a label with no track of its own goes (asked once) */
  let labelTo: string | undefined;
  const keep = new Set<string>();
  const layers: Layer[] = [];
  const base = (id: string | undefined, gen: 'block' | 'dialogue', track: string, name: string, start: number, dur: number): Layer => {
    const old = id ? byId.get(id) : undefined;
    const l: Layer = old ? { ...old, params: { ...old.params } } : {
      id: uid('sb'), name, kind: 'gen', gen, enabled: true, start, end: start + dur, fadeIn: 0, fadeOut: 0, blend: 'normal', params: {}, masks: [], track,
    };
    l.name = name; l.start = r3(start); l.end = r3(start + dur); l.track = track;
    keep.add(l.id);
    layers.push(l);
    return l;
  };
  for (const s of L.scenes) {
    const sides = sidesOf(s.scene.items.length ? s.scene.items : s.items.map((p) => p.item));
    // a chapter heading has no clip of its own, unless something is written under it before its first scene (it times that like a scene)
    const hasContent = s.items.length > 0 || (s.scene.kind !== 'chapter' && s.dur > 0);
    if (hasContent) {
      const l = base(s.layer, 'block', SB_TRACK.scene, s.scene.title || 'Scene', s.start, s.dur);
      l.script = { node: s.scene.node, line: -1 };
      l.params.kind = 'scene';
      l.params.title = s.scene.title;
      l.params.estimated = s.estimated === true;
      s.layer = l.id;
    }
    // lanes: lines that overlap stack, the lowest free lane for each
    const lanes: number[] = [];
    for (const p of [...s.items].sort((a, b) => a.start - b.start)) {
      const it = p.item;
      const id = p.layer;
      if (it.kind === 'action' || it.kind === 'label') {
        // a label stays on the picture track it is on (a text over the picture, drawn in the tracks' order)
        const old = id ? byId.get(id) : undefined;
        const track = it.kind === 'action' ? SB_TRACK.action : old && isPicTrackId(old.track) && trackIds.has(old.track!) ? old.track! : (labelTo ??= labelTrackOf(comp));
        const l = base(id, 'block', track, clip(it.text, 48), p.start, p.dur);
        l.script = { node: it.node, line: it.index };
        l.params.kind = it.kind;
        if (it.kind === 'label') { l.fadeIn = Math.min(0.2, p.dur / 4); l.fadeOut = Math.min(0.2, p.dur / 4); }
        l.params.title = clip(it.text, 48);
        l.params.text = it.text;
        l.params.estimated = p.estimated === true;
        p.layer = l.id;
        continue;
      }
      const l = base(id, 'dialogue', SB_TRACK.dialogue, clip(it.speaker ? `${it.speaker}: ${it.text}` : it.text, 48), p.start, p.dur);
      l.script = { node: it.node, line: it.index };
      let lane = lanes.findIndex((e) => e <= p.start + 1e-6);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = p.start + p.dur;
      l.params.words = wordsFor(p, it, id ? byId.get(id) : undefined);
      l.params.text = it.text;
      l.params.cont = it.cont === true;
      l.params.speaker = it.speaker ?? '';
      l.params.ext = it.ext ?? '';
      l.params.lyric = it.kind === 'lyric';
      l.params.color = it.speaker ? colorOf(it.speaker, id ? byId.get(id) : undefined) : '#ffffff';
      l.params.side = isNarration(it) ? 'center' : sides.get(it.speaker!) ?? 'left';
      l.params.lane = lane;
      l.params.estimated = p.estimated === true;
      l.fadeIn = Math.min(0.12, p.dur / 4);
      l.fadeOut = Math.min(0.15, p.dur / 4);
      p.layer = l.id;
    }
  }
  // clips the storyboard made that are no longer in the layout go; others (the person's own) stay where they are
  const kept = comp.layers.filter((l) => !keep.has(l.id) && !(l.script && (l.gen === 'dialogue' || l.gen === 'block')));
  const have = new Set(comp.tracks.map((t) => t.id));
  const tracks = [...comp.tracks];
  // the script's tracks are always there; the first picture track only when there is none (the others are the person's)
  for (const t of TRACKS) if (!have.has(t.id) && (t.id !== SB_TRACK.pictures || !tracks.some((x) => isPicTrackId(x.id)))) tracks.push({ ...t });
  // the Text track once a label needs it (on top of the picture tracks)
  if (labelTo === TEXT_TRACK.id && !tracks.some((t) => t.id === TEXT_TRACK.id)) tracks.push({ ...TEXT_TRACK });
  // pictures keep their place in their scene (scaled with it when it was made longer or shorter by hand)
  const scale = o.scale?.size ? new Set(comp.layers.filter((l) => l.script?.line === -1 && o.scale!.has(l.script.node)).map((l) => l.id)) : undefined;
  const moved = followScenes(comp.layers, layers, kept, scale);
  // the picture tracks below, in the person's order; the script's (scenes, action, dialogue) on top
  const out: Comp = { ...comp, tracks: sortTracks(tracks), layers: [...layers, ...moved] };
  out.duration = Math.max(1, r3(Math.max(L.total, ...moved.map((l) => l.end))));
  return out;
}

// ---- entry points ---------------------------------------------------------------------------------------------------

/** a new storyboard comp seeded from the script: the estimate lays the scenes and lines out once */
export function newStoryboard(nodes: ScriptNode[], o: SyncOpts = {}, name = 'Storyboard'): Comp {
  const pace = withTiming(o.pace ?? DEFAULT_PACE, o);
  const empty: Comp = {
    id: uid('c'), name, duration: 1, tracks: TRACKS.map((t) => ({ ...t })), layers: [], kind: 'storyboard',
    background: '#0d0d12', storyboard: { pace: { speech: pace.speech, reading: pace.reading }, ripple: true }, // the timing stays the project's
  };
  return writeLayout(empty, settleActions(seed(extract(nodes), pace)), o);
}

/** the comp after the script changed: words kept / removed / inserted decide what happens to each line's time.
 *  Returns the same object when nothing changes. */
export function syncStoryboard(comp: Comp, nodes: ScriptNode[], o: SyncOpts = {}): Comp {
  const L = syncLayout(readLayout(comp), nodes, paceOf(comp, o), rippleOf(comp, o), o.prev);
  const next = writeLayout(comp, L, o);
  return JSON.stringify(next) === JSON.stringify(comp) ? comp : next;
}


/** the comp's times laid over the script as it is now: every scene and chapter of the text in order, each with the clips that
 *  follow its lines (a paragraph with no clip has no time: it is left out of `items` but stays in `scene.items`).
 *  What the Time column shows once the storyboard exists. */
export function layoutFromComp(comp: Comp, nodes: ScriptNode[]): Layout {
  const byLink = new Map<string, Layer>();
  for (const l of comp.layers) if (l.script) byLink.set(`${l.script.node}#${l.script.line}`, l);
  let t = 0;
  const scenes: SceneLayout[] = extract(nodes).map((scene) => {
    const sl = byLink.get(`${scene.node}#-1`);
    const start = sl ? sl.start : t;
    const dur = sl ? r3(sl.end - sl.start) : 0;
    if (sl) t = sl.end;
    const items: SceneLayout['items'] = [];
    for (const item of scene.items) {
      const l = byLink.get(`${item.node}#${item.index}`);
      if (l && (l.gen === 'dialogue' || l.gen === 'block') && !(item.kind === 'action' && l.params.estimated === true)) items.push({ item, start: l.start, dur: r3(l.end - l.start), layer: l.id, estimated: l.params.estimated === true });
    }
    return { scene, start, dur, layer: sl?.id, estimated: sl?.params.estimated === true, items };
  });
  return { scenes, total: r3(Math.max(0, ...scenes.map((s) => s.start + s.dur))) };
}

// ---- the script's lines and the clips that follow them (follow-scroll, "select the line") ---------------------------------

export interface Row {
  kind: 'scene' | 'dialogue' | 'action';
  /** a label (a centered line) is an 'action' row; this tells them apart */
  label?: boolean;
  layer: string;
  node: string;
  index: number;
  /** the lines it covers in the whole text (0-based) */
  line: number;
  endLine: number;
  start: number;
  end: number;
}

/** the script's scenes, lines and paragraphs, each with the clip that follows it (those without one are left out), in the order of the text */
export function rowsOf(comp: Comp, nodes: ScriptNode[]): Row[] {
  const byLink = new Map<string, Layer>();
  for (const l of comp.layers) if (l.script) byLink.set(`${l.script.node}#${l.script.line}`, l);
  const out: Row[] = [];
  for (const s of extract(nodes)) {
    const sl = byLink.get(`${s.node}#-1`);
    if (sl) out.push({ kind: 'scene', layer: sl.id, node: s.node, index: -1, line: s.line, endLine: s.items.length ? s.items[0].line - 1 : s.line, start: sl.start, end: sl.end });
    for (const it of s.items) {
      const l = byLink.get(`${it.node}#${it.index}`);
      if (l) out.push({ kind: isOverlay(it.kind) ? 'action' : 'dialogue', label: it.kind === 'label' || undefined, layer: l.id, node: it.node, index: it.index, line: it.line, endLine: it.endLine, start: l.start, end: l.end });
    }
  }
  return out;
}

/** the row a text line belongs to: the one that covers it, else the last one before it (a blank line, a heading's blank) */
export function rowAtLine(rows: Row[], line: number): Row | undefined {
  let best: Row | undefined;
  for (const r of rows) {
    if (r.line > line) break;
    best = r;
  }
  return best;
}

/** the storyboard time a text line is at: inside a row by how far down its lines it is, else the end of the row before */
export function timeAtLine(rows: Row[], line: number): number {
  const r = rowAtLine(rows, line);
  if (!r) return 0;
  if (r.kind === 'scene') return r.start;
  if (line > r.endLine) return r.end;
  const k = r.endLine > r.line ? (line - r.line) / (r.endLine - r.line + 1) : 0;
  return r.start + (r.end - r.start) * Math.max(0, Math.min(1, k));
}
