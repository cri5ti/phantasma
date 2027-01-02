// A timeline (the main one, or a composition) as FCPXML for DaVinci Resolve / Final Cut: the inverse of fcpxmlComp.ts, so
// what the importer brings in comes back out the same. Pure: the editor builds the XML, the server writes the file.
//
// Layout (like Resolve's own export): the sequence holds one gap as long as the timeline; every row of clips is a lane
// anchored to it, bottom row first, so lanes keep the tracks' stacking order. A row with cross fades is a storyline
// (<spine lane>) instead, the only place a transition can go. Compositions become compound clips (<media> + <ref-clip>).
// The song is a lane -1 audio clip.
//
// Not exported (counted in `notes`): generators, masks, effects, colour / blur looks, 3D turns, blend modes, clip-below,
// audio-reactive modulation, transitions other than cross fades (made cross fades), the project camera.
import { auditionOf, stackOrder } from './timeline';
import { baseAt, isAnimated, sortedKeys } from './params';
import { remapAt } from './remap';
import { pivotOffset } from './xform';
import type { Comp, Easing, Layer, MediaItem, ParamValue, Project } from './types';
import { outputOf } from './output';

export interface FcpExport {
  xml: string;
  /** the timeline's name (for the file name) */
  name: string;
  /** clips written (compound clips counted once, with what is inside them) */
  clips: number;
  /** what didn't come across as it was */
  notes: string[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const fmt = (x: number, digits = 5) => String(+x.toFixed(digits));
const baseName = (s: string) => s.split(/[\\/]/).pop() ?? s;
const EPS = 1e-6;
/** the cross dissolve of Final Cut's effects: Resolve maps it to its own */
const DISSOLVE_UID = 'FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265';

/** frame duration as a fraction of a second: 1/24, 1001/30000, … */
export function frameDuration(fps: number): { n: number; d: number } {
  const ntsc = [24, 30, 60, 120].find((r) => Math.abs(fps - (r * 1000) / 1001) < 0.01);
  if (ntsc) return { n: 1001, d: ntsc * 1000 };
  const r = Math.round(fps);
  if (Math.abs(fps - r) < 1e-3 && r > 0) return { n: 1, d: r };
  return { n: 1000, d: Math.max(1, Math.round(fps * 1000)) };
}

const easeOf = (e: Easing | undefined): 'linear' | 'easeIn' | 'easeOut' | 'ease' => {
  switch (e) {
    case 'easeIn': case 'expoIn': case 'backIn': return 'easeIn';
    case 'easeOut': case 'expoOut': case 'backOut': return 'easeOut';
    case 'easeInOut': case 'bezier': return 'ease';
    default: return 'linear';
  }
};
/** easings the keyframe attribute can't say: written as samples of the real curve */
const SAMPLED = new Set<Easing | undefined>(['bezier', 'expoIn', 'expoOut', 'backIn', 'backOut']);

interface Key { t: number; v: number[]; e: 'linear' | 'easeIn' | 'easeOut' | 'ease' }
type Series = { fixed: number[] } | { keys: Key[] };

/** `o`: the FCPXML version to write and the song's sample rate (the caller's settings: Playback & render → Render, Project → Audio) */
export function exportFcpxml(p: Project, compId: string | null, media: MediaItem[], root: string, o: { version: string; audioRate: number }): FcpExport {
  const top: Project | Comp = compId ? p.comps?.find((c) => c.id === compId) ?? p : p;
  const isMainTl = top === p;
  const size = outputOf(p, compId);
  const fps = size.fps > 0 ? size.fps : 30;
  const fd = frameDuration(fps);
  const W = size.width, H = size.height;
  const unit = H / 100; // FCPXML position: % of the frame height, y up
  const byId = new Map(media.map((m) => [m.id, m]));
  const notes = new Map<string, number>();
  const note = (what: string) => notes.set(what, (notes.get(what) ?? 0) + 1);
  let clips = 0;
  /** an asset and where its file is: FCPXML 1.9 on says it in a <media-rep>, 1.8 in the asset's src */
  const asset = (attrs: string, file: string) => (o.version === '1.8'
    ? `<asset ${attrs} src="${esc(fileUrl(file))}"/>`
    : `<asset ${attrs}><media-rep kind="original-media" src="${esc(fileUrl(file))}"/></asset>`);

  // ---- time ----
  const frames = (t: number) => Math.round(t * fps);
  /** a point on the sequence's frame grid */
  const T = (f: number) => (f === 0 ? '0s' : `${f * fd.n}/${fd.d}s`);
  /** a source / clip-local time, to the millisecond */
  const sec = (s: number) => { const ms = Math.round(s * 1000); return ms === 0 ? '0s' : `${ms}/1000s`; };

  // ---- resources ----
  const resources: string[] = [];
  const formats = new Map<string, string>();
  const format = (w: number, h: number, rate: number | null): string => {
    const key = rate ? `${w}x${h}@${rate}` : `${w}x${h}`;
    let id = formats.get(key);
    if (!id) {
      id = `r${resources.length + 1}`;
      formats.set(key, id);
      if (rate) {
        const f = frameDuration(rate);
        resources.push(`<format id="${id}" name="FFVideoFormat${h}p${Math.round(rate)}" frameDuration="${f.n}/${f.d}s" width="${w}" height="${h}" colorSpace="1-1-1 (Rec. 709)"/>`);
      } else resources.push(`<format id="${id}" name="FFVideoFormatRateUndefined" width="${w}" height="${h}" colorSpace="1-1-1 (Rec. 709)"/>`);
    }
    return id;
  };
  const seqFormat = format(W, H, fps);
  const fileUrl = (rel: string) => {
    const abs = rel.startsWith('/') ? rel : `${root.replace(/\/+$/, '')}/${rel}`;
    return `file://${abs.split('/').map(encodeURIComponent).join('/')}`;
  };
  const assets = new Map<string, { id: string; item: MediaItem; fmt: string }>();
  const assetOf = (item: MediaItem) => {
    let a = assets.get(item.id);
    if (!a) {
      const still = item.kind === 'image';
      const fmtId = format(item.width || W, item.height || H, still ? null : item.fps || fps);
      a = { id: `r${resources.length + 1}`, item, fmt: fmtId };
      assets.set(item.id, a);
      const dur = still ? '0s' : sec(item.duration);
      resources.push(asset(`id="${a.id}" name="${esc(baseName(item.src))}" start="0s" duration="${dur}" hasVideo="1" format="${fmtId}"`, item.src));
    }
    return a;
  };
  let effectId = '';
  const dissolve = () => {
    if (!effectId) { effectId = `r${resources.length + 1}`; resources.push(`<effect id="${effectId}" name="Cross Dissolve" uid="${DISSOLVE_UID}"/>`); }
    return effectId;
  };

  // ---- values: constants or keys on the timeline's clock ----
  /** times of a param's keys inside [a, b], with samples where the easing can't be named */
  const keyTimes = (raw: ParamValue | undefined, a: number, b: number): number[] => {
    if (!isAnimated(raw) || !raw.$k?.length) return [];
    const k = sortedKeys(raw);
    const out: number[] = [];
    for (let i = 0; i < k.length; i++) {
      out.push(k[i].t);
      const next = k[i + 1];
      if (!next) continue;
      if (SAMPLED.has(k[i].e)) {
        const n = Math.min(40, Math.max(5, Math.round(((next.t - k[i].t) * fps) / 2)));
        for (let j = 1; j < n; j++) out.push(k[i].t + ((next.t - k[i].t) * j) / n);
      }
      if (k[i].e === 'hold') out.push(next.t - 1 / fps);
      if (k[i].e === 'holdNext') out.push(k[i].t + 1 / fps);
    }
    return out.filter((t) => t > a + EPS && t < b - EPS);
  };
  const easeAt = (raws: (ParamValue | undefined)[], t: number): Key['e'] => {
    for (const raw of raws) {
      if (!isAnimated(raw) || !raw.$k) continue;
      const k = sortedKeys(raw).find((x) => Math.abs(x.t - t) < 1e-4);
      if (k && !SAMPLED.has(k.e)) return easeOf(k.e);
    }
    return 'linear';
  };
  /**
   * What a FCPXML param is, computed from our params at any time: a constant when nothing in it moves, else a key at the
   * clip's ends and wherever an input has one (`extra` = more times that matter, in the clip).
   */
  const series = (l: Layer, inputs: { key: string; d: number }[], f: (v: number[], t: number) => number[], extra: number[] = []): Series => {
    const raws = inputs.map((i) => l.params[i.key]);
    const at = (t: number) => f(inputs.map((i, n) => num(baseAt(raws[n], t, i.d), i.d)), t);
    const f0 = frames(l.start), f1 = frames(l.end);
    const times = [...new Set([...raws.flatMap((r) => keyTimes(r, l.start, l.end)), ...extra].map((t) => frames(t)))]
      .filter((n) => n > f0 && n < f1).sort((a, b) => a - b).map((n) => n / fps);
    // animated at all (even by keys outside the clip, or a fade): keys at both ends, then wherever an input has one
    const moving = raws.some((r) => isAnimated(r) && !!r.$k?.length) || extra.length > 0;
    if (!moving) return { fixed: at(l.start) };
    const keys: Key[] = [l.start, ...times, l.end].map((t) => ({ t, v: at(t), e: easeAt(raws, t) }));
    // a ramp of only one value is a constant
    return keys.every((k) => k.v.every((x, i) => Math.abs(x - keys[0].v[i]) < 1e-6)) ? { fixed: keys[0].v } : { keys };
  };
  const first = (s: Series) => ('fixed' in s ? s.fixed : s.keys[0].v);
  const val = (v: number[], digits?: number) => v.map((x) => fmt(x, digits)).join(' ');

  // ---- clips ----
  const compIds = new Map<string, string>(); // comp id → compound resource id
  const compMedia: string[] = [];

  /** keyframes of a param, on the clip's local clock (`local(t)` seconds) */
  const paramXml = (name: string, s: Series, local: (t: number) => number, digits?: number) => {
    if (!('keys' in s)) return '';
    const kf = s.keys.map((k) => `<keyframe time="${sec(local(k.t))}" value="${val(k.v, digits)}"${k.e === 'linear' ? '' : ` interp="${k.e}"`}/>`).join('');
    return `<param name="${name}"><keyframeAnimation>${kf}</keyframeAnimation></param>`;
  };

  /** a clip's look: conform, transform, opacity */
  const lookXml = (l: Layer, media: boolean, local: (t: number) => number): string => {
    const pv = (k: string, d: number) => num(baseAt(l.params[k], l.start, d), d);
    const [dx, dy] = pivotOffset({ pivotX: pv('pivotX', 0.5), pivotY: pv('pivotY', 0.5) }, W, H);
    const anchor = Math.abs(dx) + Math.abs(dy) < 1e-6 ? '' : ` anchor="${val([dx / unit, -dy / unit], 4)}"`;
    const flip = media && l.params.flipX === true ? -1 : 1;
    const pos = series(l, [{ key: 'x', d: 0 }, { key: 'y', d: 0 }], ([x, y]) => [x / unit, -y / unit]);
    const scale = series(l, [{ key: 'scale', d: 1 }, { key: 'stretch', d: 1 }], ([s, w]) => [flip * s * (media ? w : 1), s]);
    const rot = series(l, [{ key: 'rotation', d: 0 }], ([r]) => [-r]);
    // fades are part of the opacity (a clip's own, FCPXML has none): ramps up to the key
    const fin = Math.min(l.fadeIn, l.end - l.start), fout = Math.min(l.fadeOut, l.end - l.start);
    const op = series(l, [{ key: 'opacity', d: 1 }], ([o], t) => {
      let f = 1;
      if (fin > 0) f *= Math.min(1, Math.max(0, (t - l.start) / fin));
      if (fout > 0) f *= Math.min(1, Math.max(0, (l.end - t) / fout));
      return [Math.min(1, Math.max(0, o * f))];
    }, fin > 0 || fout > 0 ? [l.start + fin, l.end - fout] : []);
    const fit = media ? l.params.fit : undefined;
    if (fit === 'fill') note('picture stretched to the frame (Fit: Fill; made fit)');
    const conform = media ? `<adjust-conform type="${fit === 'cover' || fit === undefined ? 'fill' : 'fit'}"/>` : '';
    const still = (s: Series, d: string) => 'fixed' in s && val(s.fixed, 5) === d;
    const tf = still(pos, '0 0') && still(scale, '1 1') && still(rot, '0') && !anchor ? ''
      : `<adjust-transform position="${val(first(pos), 4)}" scale="${val(first(scale))}" rotation="${val(first(rot), 3)}"${anchor}>${paramXml('position', pos, local, 4)}${paramXml('scale', scale, local)}${paramXml('rotation', rot, local, 3)}</adjust-transform>`;
    const blend = still(op, '1') ? '' : `<adjust-blend amount="${val(first(op), 4)}">${paramXml('amount', op, local, 4)}</adjust-blend>`;
    return conform + tf + blend;
  };

  /** what we can't write, counted */
  const unsupported = (l: Layer) => {
    if (l.masks?.length) note('mask');
    if (l.effects?.length) note('effect');
    if (l.blend && l.blend !== 'normal') note('blend mode');
    if (l.clipBelow) note('clip-to-below');
    const look = ['blur', 'brightness', 'contrast', 'saturate', 'hue', 'invert', 'tintAmt', 'rotX', 'rotY', 'z'];
    if (look.some((k) => { const raw = l.params[k]; return isAnimated(raw) || (raw !== undefined && raw !== (k === 'brightness' || k === 'contrast' || k === 'saturate' ? 1 : 0)); })) note('colour / blur / 3D look');
    if (Object.values(l.params).some((v) => isAnimated(v) && v.$mod?.length)) note('audio-reactive modulation (written without it)');
  };

  /** the clip element for one layer; `at` = its offset in the storyline it sits in (frames) */
  const clipXml = (l: Layer, S: number, E: number, offset: number, hidden: boolean, anchored: boolean): string | null => {
    const dur = E - S;
    const en = l.enabled && !hidden ? '' : ' enabled="0"';
    const name = ` name="${esc(l.name || l.id)}"`;
    const timing = `${anchored ? 'lane="@" ' : ''}offset="${T(offset)}"`;
    const lenAttr = ` duration="${T(dur)}"`;
    const seconds = (f: number) => f / fps;

    // the source second shown at timeline time t: in-point + speed, or the time remap
    let item: MediaItem | undefined;
    if (l.kind === 'comp') {
      if (!l.comp) return null;
    } else {
      item = l.media ? byId.get(l.media) : undefined;
      if (!item) { note('clip whose footage is missing'); return null; }
    }
    const still = item?.kind === 'image';
    const offsetS = Math.max(0, num(l.params.offset, 0));
    const remap = l.kind !== 'image' && l.params.remap === true;
    const speed = l.kind === 'video' ? Math.max(0, num(l.params.speed, 1)) : 1;
    const t0 = seconds(S), t1 = seconds(E);
    // source points at (timeline time, source seconds)
    let pts: { t: number; v: number }[] = [];
    if (!still) {
      if (remap) {
        const keys = isAnimated(l.params.time) && l.params.time.$k ? sortedKeys(l.params.time) : [];
        const times = new Set<number>([t0, t1]);
        keys.forEach((k, i) => {
          if (k.t > t0 + EPS && k.t < t1 - EPS) times.add(k.t);
          const next = keys[i + 1];
          if (!next) return;
          if (k.e !== 'linear' && k.e !== undefined) {
            for (let j = 1; j < 8; j++) { const t = k.t + ((next.t - k.t) * j) / 8; if (t > t0 + EPS && t < t1 - EPS) times.add(t); }
            if (k.e === 'hold' && next.t - 1 / fps > t0) times.add(next.t - 1 / fps);
          }
        });
        pts = [...times].sort((a, b) => a - b).map((t) => ({ t, v: Math.max(0, remapAt(l, t)) }));
      } else pts = [{ t: t0, v: offsetS }, { t: t1, v: offsetS + speed * (t1 - t0) }];
    }
    const straight = !remap && Math.abs(speed - 1) < 1e-3;
    // the clip's start (its local clock at its first frame): the in-point, on the footage's frames when we know them
    const grid = item && !still && item.fps > 0 ? item.fps : 0;
    const startS = still ? 0 : grid ? Math.round(pts[0].v * grid) / grid : pts[0].v;
    const local = (t: number) => startS + (t - t0);
    if (item && !still) {
      const end = Math.max(...pts.map((q) => q.v));
      if (end > item.duration + 1 / fps + 0.05) note('clip that runs past the end of its footage (loop / hold are not exported)');
    }
    const timeMap = straight || still ? ''
      : `<timeMap${l.kind === 'video' && l.params.flow === true ? ' frameSampling="optical-flow"' : ''}>${pts.map((q) => `<timept time="${sec(local(q.t))}" value="${sec(q.v)}" interp="linear"/>`).join('')}</timeMap>`;
    const look = lookXml(l, l.kind !== 'comp', local);
    const start = ` start="${sec(startS)}"`;
    clips++;
    if (l.kind === 'comp') {
      const id = compOf(l.comp!);
      if (!id) return null;
      return `<ref-clip ref="${id}"${name} ${timing}${start}${lenAttr}${en}>${timeMap}${look}</ref-clip>`;
    }
    const a = assetOf(item!);
    if (still) return `<video ref="${a.id}"${name} ${timing} start="0s"${lenAttr}${en}>${look}</video>`;
    return `<asset-clip ref="${a.id}"${name} ${timing}${start}${lenAttr} format="${a.fmt}" tcFormat="NDF"${en}>${timeMap}${look}</asset-clip>`;
  };

  /** the lanes of a timeline: [{ spine xml, offset }] bottom → top */
  const lanesOf = (box: Project | Comp): string[] => {
    // (a project file from before tracks existed has none)
    const c = { tracks: box.tracks ?? [], layers: box.layers ?? [] };
    const tracks = new Map(c.tracks.map((t, i) => [t.id, { t, i }]));
    const order = stackOrder(c);
    const out: string[] = [];
    // one storyline per row: the clips of a track that don't overlap, in time order
    const rowsOfTrack = (c.tracks.length ? c.tracks : [null]).map(() => [] as { l: Layer; S: number; E: number }[][]);
    for (const l of order) {
      const k = Math.min(tracks.get(l.track ?? '')?.i ?? 0, rowsOfTrack.length - 1);
      if (l.kind === 'gen') { if (l.gen !== 'block') note('generator'); continue; }
      if (l.kind !== 'video' && l.kind !== 'image' && l.kind !== 'comp') continue;
      const S = frames(l.start), E = frames(l.end);
      if (E <= S) continue;
      unsupported(l);
      const rows = rowsOfTrack[k];
      let row = rows.find((r) => r[r.length - 1].E <= S);
      if (!row) { rows.push((row = [])); if (rows.length > 1) note('overlapping clips on a track (each got its own lane)'); }
      row.push({ l, S, E });
    }
    for (const rows of rowsOfTrack) {
      for (const row of rows) {
        const base = row[0].S;
        const items: string[] = [];
        // cross fades need a storyline of their own; everything else hangs off the gap
        const story = row.some((x, i) => x.l.trans && row[i - 1]?.E === x.S && frames(x.l.trans.a) + frames(x.l.trans.b) > 0);
        let cursor = base;
        row.forEach(({ l, S, E }, i) => {
          const hidden = !!c.tracks.find((t) => t.id === l.track)?.hidden;
          const before = row[i - 1];
          const joined = before && before.E === S;
          if (l.trans && joined && !story) { /* no frames to fade over */ } else if (l.trans && joined) {
            if (l.trans.type !== 'crossfade') note(`“${l.trans.type.replace(/^shader:/, '')}” transition (made a cross fade)`);
            const a = Math.max(0, frames(l.trans.a)), b = Math.max(0, frames(l.trans.b));
            if (a + b > 0) {
              const id = dissolve();
              items.push(`<transition name="Cross Dissolve" offset="${T(S - a - base)}" duration="${T(a + b)}"><filter-video ref="${id}" name="Cross Dissolve"/></transition>`);
            }
          } else if (l.trans && !joined) note('transition without a clip right before it (dropped)');
          if (story && S > cursor) items.push(`<gap name="Gap" offset="${T(cursor - base)}" start="0s" duration="${T(S - cursor)}"/>`);
          const x = story ? clipXml(l, S, E, S - base, hidden, false) : clipXml(l, S, E, S, hidden, true);
          if (x) items.push(x);
          cursor = E;
        });
        out.push(story ? `<spine lane="@" offset="${T(base)}">${items.join('')}</spine>` : items.join(''));
      }
    }
    return out;
  };

  const gapOf = (c: Project | Comp, duration: number, extra: string[] = []) => {
    const lanes = lanesOf(c).map((x, i) => x.replaceAll('lane="@"', `lane="${i + 1}"`));
    return `<gap name="Gap" offset="0s" start="0s" duration="${T(Math.max(1, frames(duration)))}">${lanes.join('')}${extra.join('')}</gap>`;
  };

  /** a composition as a compound clip resource (once) */
  function compOf(id: string): string | null {
    if (compIds.has(id)) return compIds.get(id)!;
    const comp = p.comps?.find((c) => c.id === id);
    if (!comp) { note('composition that no longer exists'); return null; }
    const rid = `rc${compIds.size + 1}`;
    compIds.set(id, rid);
    const body = gapOf(comp, comp.duration);
    compMedia.push(`<media id="${rid}" name="${esc(comp.name)}"><sequence format="${seqFormat}" duration="${T(Math.max(1, frames(comp.duration)))}" tcStart="0s" tcFormat="NDF"><spine>${body}</spine></sequence></media>`);
    return rid;
  }

  // ---- the sequence ----
  const duration = isMainTl ? p.duration : (top as Comp).duration;
  const audio: string[] = [];
  if (p.audio && p.duration > 0) {
    const at = isMainTl ? 0 : Math.max(0, auditionOf(p, (top as Comp).id));
    const len = Math.min(duration, p.duration - at);
    if (len > 0.05) {
      const id = `r${resources.length + 1}`;
      resources.push(asset(`id="${id}" name="${esc(baseName(p.audio))}" start="0s" duration="${sec(p.duration)}" hasAudio="1" audioSources="1" audioChannels="2" audioRate="${o.audioRate}"`, p.audio));
      audio.push(`<asset-clip lane="-1" ref="${id}" name="${esc(baseName(p.audio))}" offset="0s" start="${sec(at)}" duration="${T(frames(len))}" audioRole="music"/>`);
    }
  }
  const cam = p.camera;
  if (isMainTl && cam && Object.entries(cam).some(([k, v]) => isAnimated(v) || (k === 'camZoom' ? v !== 1 : k === 'focus' ? false : typeof v === 'number' && v !== 0 && /^cam/.test(k)))) note('project camera');
  const gap = gapOf(top, duration, audio);
  const tlName = isMainTl ? p.name : (top as Comp).name;
  const seq = `<sequence format="${seqFormat}" duration="${T(Math.max(1, frames(duration)))}" tcStart="0s" tcFormat="NDF"><spine>${gap}</spine></sequence>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="${esc(o.version)}">\n<resources>\n${[...resources, ...compMedia].join('\n')}\n</resources>\n<library>\n<event name="${esc(p.name)}">\n<project name="${esc(tlName)}">\n${seq}\n</project>\n</event>\n</library>\n</fcpxml>\n`;
  const list = [...notes].map(([what, n]) => `${what}${n > 1 ? ` ×${n}` : ''}`);
  return { xml, name: tlName, clips, notes: list };
}
