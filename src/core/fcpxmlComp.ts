// An imported FCPXML timeline (fcpxml.ts) as compositions: one per timeline / compound clip, lanes as tracks, clips with
// their timing, retiming, transform + opacity keys and cross fades. Video clips in a composition are silent, and the
// timeline's audio isn't brought in: where it holds the project's song, that sets the comp's audition point instead.
import { videoAssets, type FcpClip, type FcpDoc, type FcpEase, type FcpTimeline, type FcpValue } from './fcpxml';
import { newCompLayer, newMediaLayer, uid } from './project';
import { newComp } from './timeline';
import type { Animated, Comp, Layer, MediaItem, ParamValue, Project } from './types';

export interface FcpImport {
  /** compound clips first, the timeline(s) last */
  comps: Comp[];
  /** the composition of the (first) timeline */
  main: Comp;
  clips: number;
  /** what didn't come across as it was */
  notes: string[];
}

const r4 = (x: number) => +x.toFixed(4);
const baseName = (s: string) => s.split(/[\\/]/).pop() ?? s;
const stem = (s: string) => baseName(s).replace(/\.[^.]+$/, '');

function valueAt(v: FcpValue, t: number): number {
  if (typeof v === 'number') return v;
  if (t <= v[0].t) return v[0].v;
  const i = v.findIndex((k) => k.t > t);
  if (i < 0) return v[v.length - 1].v;
  const a = v[i - 1], b = v[i];
  return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
}

/** a param computed from timeline values: a constant, or keys wherever any of its inputs has one */
function derive(inputs: FcpValue[], f: (v: number[]) => number, digits = 3): ParamValue {
  const times = new Map<number, FcpEase>();
  for (const i of inputs) if (typeof i !== 'number') for (const k of i) if (!times.has(r4(k.t))) times.set(r4(k.t), k.e);
  const at = (t: number) => +f(inputs.map((i) => valueAt(i, t))).toFixed(digits);
  if (!times.size) return at(0);
  const keys = [...times].sort((a, b) => a[0] - b[0]).map(([t, e]) => ({ t, v: at(t), e }));
  return keys.every((k) => k.v === keys[0].v) ? keys[0].v : ({ $k: keys } as Animated);
}

const first = (v: FcpValue) => (typeof v === 'number' ? v : v[0].v);

/** the clip's FCPXML transform in our terms (picture centred on the stage, then scaled / turned / moved) */
function setLook(l: Layer, c: FcpClip, tl: FcpTimeline, size: { w: number; h: number } | null, p: Project) {
  // the timeline's frame as it sits in the project's
  const k = Math.min(p.width / tl.width, p.height / tl.height);
  const unit = (tl.height / 100) * k;
  // how much bigger than our own "fit" the picture is on the timeline
  let base = k;
  if (size && l.kind !== 'comp') {
    const contain = (W: number, H: number) => Math.min(W / size.w, H / size.h);
    const cover = (W: number, H: number) => Math.max(W / size.w, H / size.h);
    l.params.fit = c.conform === 'fill' ? 'cover' : 'contain';
    base = c.conform === 'fill' ? (cover(tl.width, tl.height) * k) / cover(p.width, p.height)
      : c.conform === 'none' ? k / contain(p.width, p.height)
        : (contain(tl.width, tl.height) * k) / contain(p.width, p.height);
  }
  // mirroring is a negative scale there
  const mx = first(c.scaleX) < 0, my = first(c.scaleY) < 0;
  const turn = my ? 180 : 0;
  const rad = Math.PI / 180;
  // the anchor is the point scaling and turning hold still
  const shift = (axis: 0 | 1) => ([pos, sx, sy, rot]: number[]) => {
    const ax = c.anchorX, ay = c.anchorY, cos = Math.cos(rot * rad), sin = Math.sin(rot * rad);
    const moved = axis === 0 ? ax - (cos * ax * sx - sin * ay * sy) : ay - (sin * ax * sx + cos * ay * sy);
    return (axis === 0 ? 1 : -1) * (pos + moved) * unit;
  };
  l.params.x = derive([c.x, c.scaleX, c.scaleY, c.rotation], shift(0), 2);
  l.params.y = derive([c.y, c.scaleX, c.scaleY, c.rotation], shift(1), 2);
  l.params.scale = derive([c.scaleY], ([sy]) => Math.abs(sy) * base, 5);
  l.params.rotation = derive([c.rotation], ([r]) => -r + turn, 3);
  l.params.opacity = derive([c.opacity], ([o]) => Math.min(1, Math.max(0, o)), 4);
  const stretch = derive([c.scaleX, c.scaleY], ([sx, sy]) => (Math.abs(sy) > 1e-6 ? Math.abs(sx / sy) : 1), 5);
  if (l.kind !== 'comp') {
    if (stretch !== 1) l.params.stretch = stretch;
    if (mx !== my) l.params.flipX = true;
  }
}

/** in-point + speed for a straight retime, time remap keys for anything else */
function setTiming(l: Layer, c: FcpClip, notes: Set<string>) {
  const pts = c.time;
  const speeds = pts.slice(1).map((b, i) => (b.v - pts[i].v) / Math.max(1e-9, b.t - pts[i].t));
  const speed = speeds[0] ?? 1;
  const straight = speeds.every((s) => Math.abs(s - speed) < 2e-3);
  const unit = Math.abs(speed - 1) < 2e-3;
  l.params.offset = r4(pts[0].v);
  l.params.loop = false;
  if (straight && speed >= 0 && (l.kind === 'video' ? speed <= 4 : unit)) {
    if (l.kind === 'video') l.params.speed = unit ? 1 : +speed.toFixed(5);
  } else {
    l.params.remap = true;
    l.params.time = { $k: pts.map((p) => ({ t: r4(p.t), v: r4(p.v), e: 'linear' as const })) };
  }
  if (l.kind === 'video' && c.flow && !(straight && (unit || speed === 0))) {
    l.params.flow = true;
    notes.add('retimed clips have Optical flow switched on: compute it in the clip’s properties');
  }
}

/**
 * Build the compositions. `media` = the footage item behind each FCPXML asset id (missing = file not found: its clips
 * are left out).
 */
export function fcpToComps(doc: FcpDoc, media: Map<string, MediaItem>, p: Project): FcpImport {
  const notes = new Set<string>();
  const made: Comp[] = [];
  const byCompound = new Map<string, Comp | null>();
  const names = new Set((p.comps ?? []).map((c) => c.name));
  const unique = (n: string) => { let out = n; for (let i = 2; names.has(out); i++) out = `${n} ${i}`; names.add(out); return out; };
  const missing = videoAssets(doc).filter((a) => !media.has(a.id));
  if (missing.length) notes.add(`files not found: ${[...new Set(missing.map((a) => a.name))].join(', ')}`);
  let clips = 0;

  const build = (tl: FcpTimeline): Comp => {
    const comp = newComp(p, unique(tl.name), r4(Math.max(0.1, tl.duration)));
    comp.tracks = [];
    const layers: { c: FcpClip; l: Layer }[] = [];
    for (const c of tl.clips) {
      const start = r4(c.start), end = r4(c.end);
      let l: Layer, size: { w: number; h: number } | null = null;
      if (c.compound) {
        let sub = byCompound.get(c.compound);
        if (sub === undefined) { byCompound.set(c.compound, (sub = build(doc.compounds[c.compound]))); }
        if (!sub) continue;
        l = newCompLayer(sub, start, end);
        if (c.name) l.name = c.name;
      } else {
        const item = media.get(c.asset!);
        if (!item) continue;
        l = newMediaLayer(item, start, end);
        size = item.width && item.height ? { w: item.width, h: item.height } : null;
        const asset = doc.assets[c.asset!];
        if (c.name && stem(c.name) !== stem(asset.name)) l.name = c.name;
      }
      l.enabled = c.enabled;
      if (l.kind !== 'image') setTiming(l, c, notes);
      setLook(l, c, tl, size, p);
      l.fadeIn = r4(c.fadeIn);
      l.fadeOut = r4(c.fadeOut);
      if (c.trans) l.trans = { type: 'crossfade', a: r4(c.trans.a), b: r4(c.trans.b) };
      layers.push({ c, l });
    }
    // lanes → tracks, bottom → top (clips of one lane that overlap get a track each: here that would be a cross fade)
    for (const lane of [...new Set(layers.map((x) => x.c.lane))].sort((a, b) => a - b)) {
      const rows: Layer[][] = [];
      for (const { l } of layers.filter((x) => x.c.lane === lane).sort((a, b) => a.l.start - b.l.start)) {
        let row = rows.find((r) => r[r.length - 1].end <= l.start + 1e-3);
        if (!row) rows.push((row = []));
        const before = row[row.length - 1];
        if (before && Math.abs(before.end - l.start) < 1e-3) before.end = l.start;
        row.push(l);
      }
      for (const row of rows) {
        const id = uid('t');
        comp.tracks.push({ id, name: `V${comp.tracks.length + 1}` });
        row.forEach((l) => { l.track = id; comp.layers.push(l); });
      }
    }
    if (!comp.tracks.length) comp.tracks = [{ id: uid('t'), name: 'V1' }];
    clips += comp.layers.length;
    // the song on the timeline says which part of it the comp lines up with
    const song = tl.audio.find((a) => stem(a.name).toLowerCase() === stem(p.audio || '').toLowerCase());
    if (song && p.audio) {
      const at = song.at - song.start;
      comp.audition = r4(Math.max(0, at));
      if (at < -0.01) notes.add(`the song starts ${(-at).toFixed(2)}s into the timeline; the composition plays it from its own start`);
    }
    const others = [...new Set(tl.audio.filter((a) => a !== song && stem(a.name).toLowerCase() !== stem(p.audio || '').toLowerCase()).map((a) => a.name))];
    if (others.length) notes.add(`audio not imported: ${others.join(', ')}`);
    made.push(comp);
    return comp;
  };

  const mains = doc.timelines.map(build);
  for (const [what, n] of Object.entries(doc.skipped)) notes.add(`not imported: ${what}${n > 1 ? ` ×${n}` : ''}`);
  return { comps: made, main: mains[0], clips, notes: [...notes] };
}
