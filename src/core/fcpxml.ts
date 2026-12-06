// FCPXML (DaVinci Resolve / Final Cut Pro timeline export) → a flat description of its video clips. Pure: the server
// reads files with it, the editor turns the result into compositions (fcpxmlComp.ts).
//
// FCPXML time: every story element has `offset` (where it sits on its parent's local clock), `start` (where its own
// local clock begins) and `duration`. Items with a `lane` are anchored to their parent; lane 0 / none is the storyline
// (a spine's clips) or a clip's own content. Everything here comes out in seconds from the start of the timeline.
// Values stay in FCPXML units: positions in % of the timeline height with Y up, rotation counter-clockwise.

export type FcpEase = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export interface FcpKey { t: number; v: number; e: FcpEase }
/** a constant, or keys on the timeline's clock */
export type FcpValue = number | FcpKey[];

export interface FcpAsset {
  id: string;
  name: string;
  /** media-rep source as written: a file:// URL, or a path relative to the .fcpxml */
  src: string;
  hasVideo: boolean;
  hasAudio: boolean;
  /** timecode the file starts at (s) */
  start: number;
  duration: number;
  width: number;
  height: number;
}

export interface FcpClip {
  name: string;
  lane: number;
  start: number;
  end: number;
  enabled: boolean;
  /** exactly one of: a file, or a compound clip (an entry of FcpDoc.compounds) */
  asset?: string;
  compound?: string;
  /** source seconds (from the file's / compound's beginning) shown at timeline times; straight lines between them */
  time: { t: number; v: number }[];
  /** the timeline asked for optical-flow retiming */
  flow: boolean;
  x: FcpValue;
  y: FcpValue;
  scaleX: FcpValue;
  scaleY: FcpValue;
  rotation: FcpValue;
  anchorX: number;
  anchorY: number;
  opacity: FcpValue;
  conform: 'fit' | 'fill' | 'none';
  /** crossfade from the clip before on the same lane: seconds before / after the cut */
  trans?: { a: number; b: number; name: string };
  fadeIn: number;
  fadeOut: number;
}

export interface FcpAudio { asset: string; name: string; start: number; end: number; /** source second at `start` */ at: number }

export interface FcpTimeline {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  clips: FcpClip[];
  audio: FcpAudio[];
}

export interface FcpDoc {
  timelines: FcpTimeline[];
  compounds: Record<string, FcpTimeline>;
  assets: Record<string, FcpAsset>;
  /** things in the file that have no equivalent here: what → how many */
  skipped: Record<string, number>;
}

// ---- XML ------------------------------------------------------------------------------------------------------

export interface XmlNode { tag: string; attrs: Record<string, string>; kids: XmlNode[] }

const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e] ?? m;
});

/** elements and attributes only (FCPXML keeps nothing we need in text) */
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { tag: '', attrs: {}, kids: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m[1]) {
      if (stack.length < 2 || stack[stack.length - 1].tag !== m[1]) throw new Error(`broken XML: unexpected </${m[1]}>`);
      stack.pop();
    } else if (m[2]) {
      const attrs: Record<string, string> = {};
      for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescape(a[2] ?? a[3] ?? '');
      const n: XmlNode = { tag: m[2], attrs, kids: [] };
      stack[stack.length - 1].kids.push(n);
      if (!m[4]) stack.push(n);
    }
  }
  if (stack.length > 1) throw new Error(`broken XML: <${stack[stack.length - 1].tag}> is not closed`);
  return root;
}

const kid = (n: XmlNode, tag: string) => n.kids.find((k) => k.tag === tag);
const find = (n: XmlNode, tag: string, out: XmlNode[] = []) => {
  for (const k of n.kids) { if (k.tag === tag) out.push(k); else find(k, tag, out); }
  return out;
};

/** "3600/1s", "91/24s", "0s" → seconds */
export function fcpTime(s: string | undefined, d = 0): number {
  const m = s?.trim().match(/^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?$/);
  if (!m) return d;
  const v = Number(m[1]) / Number(m[2] ?? 1);
  return Number.isFinite(v) ? v : d;
}
const number = (s: string | undefined, d: number) => { const v = Number(s?.replace(/dB$/, '')); return s !== undefined && Number.isFinite(v) ? v : d; };
const pair = (s: string | undefined, d: [number, number]): [number, number] => {
  const p = s?.trim().split(/\s+/) ?? [];
  return [number(p[0], d[0]), number(p[1] ?? p[0], d[1])];
};

// ---- story elements -------------------------------------------------------------------------------------------

const CLIPS = new Set(['asset-clip', 'clip', 'video', 'audio', 'ref-clip', 'sync-clip', 'mc-clip', 'title', 'gap', 'spine', 'audition', 'live-drawing']);
const EPS = 1e-6;

/** a parent's local clock: timeline second of its local second `start` */
interface Frame { at: number; start: number }
const place = (f: Frame, offset: number) => f.at + (offset - f.start);

/** a clip's mapping from the timeline to the clock its content is on */
type Curve = { t: number; v: number }[];

function curveAt(c: Curve, t: number): number {
  let i = 0;
  while (i < c.length - 2 && c[i + 1].t <= t) i++;
  const a = c[i], b = c[i + 1];
  return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
}

/** the element's clock over [t0, t1]: straight from `start`, or through its timeMap */
function clockOfEl(el: XmlNode, t0: number, t1: number, start: number): Curve {
  const pts = (kid(el, 'timeMap')?.kids ?? []).filter((k) => k.tag === 'timept')
    .map((k) => ({ t: t0 + fcpTime(k.attrs.time) - start, v: fcpTime(k.attrs.value) }))
    .sort((a, b) => a.t - b.t);
  if (pts.length < 2) return [{ t: t0, v: start }, { t: t1, v: start + (t1 - t0) }];
  const inside = pts.filter((p) => p.t > t0 + 1e-4 && p.t < t1 - 1e-4);
  const out = [{ t: t0, v: curveAt(pts, t0) }, ...inside, { t: t1, v: curveAt(pts, t1) }];
  // keys that don't bend the line say nothing
  return out.filter((p, i) => i === 0 || i === out.length - 1
    || Math.abs(p.v - curveAt([out[i - 1], out[i + 1]], p.t)) > 1e-3);
}

function easeOf(k: XmlNode): FcpEase {
  const i = k.attrs.interp;
  return i === 'ease' ? 'easeInOut' : i === 'easeIn' || i === 'easeOut' ? i : 'linear';
}

/**
 * The adjustments of a clip: a static attribute on adjust-*, or keys in its <param>. Key times are on the clip's local
 * clock. `n` = which number of a "x y" value.
 */
function adjusted(adj: XmlNode | undefined, name: string, n: 0 | 1, d: number, t0: number, start: number): FcpValue {
  if (!adj) return d;
  const param = adj.kids.find((k) => k.tag === 'param' && k.attrs.name === name);
  const keys = param ? find(param, 'keyframe') : [];
  if (keys.length) {
    return keys.map((k) => ({ t: t0 + fcpTime(k.attrs.time) - start, v: pair(k.attrs.value, [d, d])[n], e: easeOf(k) }))
      .sort((a, b) => a.t - b.t);
  }
  return pair(param?.attrs.value ?? adj.attrs[name], [d, d])[n];
}

type Look = Pick<FcpClip, 'x' | 'y' | 'scaleX' | 'scaleY' | 'rotation' | 'anchorX' | 'anchorY' | 'opacity' | 'conform'>;

function lookOf(el: XmlNode, t0: number, start: number, skip: (what: string) => void): Look {
  const tf = kid(el, 'adjust-transform'), blend = kid(el, 'adjust-blend'), conform = kid(el, 'adjust-conform')?.attrs.type;
  const anchor = pair(tf?.attrs.anchor, [0, 0]);
  if (blend?.attrs.mode && blend.attrs.mode !== '0') skip('blend mode');
  if (kid(el, 'adjust-crop')) skip('crop');
  if (kid(el, 'adjust-corners')) skip('corner pin');
  if (el.kids.some((k) => k.tag.startsWith('filter-video'))) skip('video effect');
  return {
    x: adjusted(tf, 'position', 0, 0, t0, start),
    y: adjusted(tf, 'position', 1, 0, t0, start),
    scaleX: adjusted(tf, 'scale', 0, 1, t0, start),
    scaleY: adjusted(tf, 'scale', 1, 1, t0, start),
    rotation: adjusted(tf, 'rotation', 0, 0, t0, start),
    anchorX: anchor[0],
    anchorY: anchor[1],
    opacity: adjusted(blend, 'amount', 0, 1, t0, start),
    conform: conform === 'fill' || conform === 'none' ? conform : 'fit',
  };
}

export function parseFcpxml(xml: string): FcpDoc {
  const doc = parseXml(xml);
  const top = kid(doc, 'fcpxml');
  if (!top) throw new Error('not an FCPXML file');
  const resources = kid(top, 'resources')?.kids ?? [];
  const formats = new Map(resources.filter((r) => r.tag === 'format').map((r) => [r.attrs.id, r.attrs]));
  const assets: Record<string, FcpAsset> = {};
  for (const r of resources.filter((x) => x.tag === 'asset')) {
    const reps = r.kids.filter((k) => k.tag === 'media-rep');
    const rep = reps.find((k) => k.attrs.kind === 'original-media') ?? reps[0];
    const f = formats.get(r.attrs.format);
    assets[r.attrs.id] = {
      id: r.attrs.id, name: r.attrs.name ?? r.attrs.id, src: rep?.attrs.src ?? r.attrs.src ?? '',
      hasVideo: r.attrs.hasVideo === '1', hasAudio: r.attrs.hasAudio === '1',
      start: fcpTime(r.attrs.start), duration: fcpTime(r.attrs.duration),
      width: number(f?.width, 0), height: number(f?.height, 0),
    };
  }
  const medias = new Map(resources.filter((r) => r.tag === 'media').map((r) => [r.attrs.id, r]));
  const compounds: Record<string, FcpTimeline> = {};
  const skipped: Record<string, number> = {};
  const skip = (what: string) => { skipped[what] = (skipped[what] ?? 0) + 1; };

  const timeline = (seq: XmlNode, name: string): FcpTimeline => {
    const f = formats.get(seq.attrs.format);
    const step = fcpTime(f?.frameDuration);
    const out: FcpTimeline = {
      name, width: number(f?.width, 1920), height: number(f?.height, 1080), fps: step > 0 ? 1 / step : 30,
      duration: fcpTime(seq.attrs.duration), clips: [], audio: [],
    };
    const spine = kid(seq, 'spine');
    if (spine) walkSpine(out, spine, { at: 0, start: fcpTime(seq.attrs.tcStart) }, 0);
    const end = out.clips.reduce((m, c) => Math.max(m, c.end), 0);
    out.duration = Math.max(out.duration, end);
    return out;
  };

  const compound = (ref: string): string | null => {
    if (ref in compounds) return compounds[ref] ? ref : null;
    const media = medias.get(ref), seq = media && kid(media, 'sequence');
    if (!seq) return null;
    compounds[ref] = undefined as unknown as FcpTimeline; // being read: a loop finds it and stops
    compounds[ref] = timeline(seq, media!.attrs.name ?? 'Compound');
    return ref;
  };

  /** the storyline of a spine: its items in order, with the transitions between them */
  function walkSpine(tl: FcpTimeline, spine: XmlNode, f: Frame, lane: number) {
    let prev: FcpClip[] = [];
    let pending: { t0: number; t1: number; name: string } | null = null;
    for (const el of spine.kids) {
      if (el.tag === 'transition') {
        const t0 = place(f, fcpTime(el.attrs.offset));
        pending = { t0, t1: t0 + fcpTime(el.attrs.duration), name: el.attrs.name ?? 'Transition' };
        continue;
      }
      if (!CLIPS.has(el.tag)) continue;
      const own = walkItem(tl, el, f, lane);
      if (pending) {
        const a = prev[0], b = own[0], tr: { t0: number; t1: number; name: string } = pending;
        if (a && b) {
          const cut = b.start;
          b.trans = { a: Math.max(0, cut - tr.t0), b: Math.max(0, tr.t1 - cut), name: tr.name };
        } else if (b) b.fadeIn = Math.max(0, tr.t1 - b.start) || tr.t1 - tr.t0;
        else if (a) a.fadeOut = Math.max(0, a.end - tr.t0) || tr.t1 - tr.t0;
        if (!/dissolve|cross ?fade/i.test(tr.name)) skip(`“${tr.name}” transition (made a cross fade)`);
        pending = null;
      }
      prev = own;
    }
    if (pending && prev[0]) prev[0].fadeOut = Math.max(0, prev[0].end - pending.t0);
  }

  /** one story element and everything anchored to it; returns the video clips that are the element itself */
  function walkItem(tl: FcpTimeline, el: XmlNode, parent: Frame, lane: number): FcpClip[] {
    if (el.tag === 'audition') return el.kids[0] ? walkItem(tl, el.kids[0], parent, lane) : [];
    const t0 = place(parent, fcpTime(el.attrs.offset, parent.start));
    if (el.tag === 'spine') { walkSpine(tl, el, { at: t0, start: 0 }, lane); return []; }
    const duration = fcpTime(el.attrs.duration);
    const t1 = t0 + duration;
    const start = fcpTime(el.attrs.start);
    const own: FcpClip[] = [];
    const enabled = el.attrs.enabled !== '0';
    const asset = el.attrs.ref ? assets[el.attrs.ref] : undefined;
    const base = () => ({ name: el.attrs.name ?? '', lane, start: t0, end: t1, enabled, flow: kid(el, 'timeMap')?.attrs.frameSampling === 'optical-flow', fadeIn: 0, fadeOut: 0, ...lookOf(el, t0, start, skip) });
    const addAudio = (a: FcpAsset, at: number) => { if (duration > EPS) tl.audio.push({ asset: a.id, name: a.name, start: t0, end: t1, at: Math.max(0, at - a.start) }); };
    const addClip = (c: FcpClip) => { if (c.end - c.start > EPS) { tl.clips.push(c); own.push(c); } };

    switch (el.tag) {
      case 'asset-clip':
      case 'video':
      case 'audio': {
        if (!asset) { if (el.tag !== 'audio') skip('generator'); break; }
        const clock = clockOfEl(el, t0, t1, start);
        if (el.tag === 'audio' || !asset.hasVideo) addAudio(asset, clock[0].v);
        else addClip({ ...base(), asset: asset.id, time: clock.map((p) => ({ t: p.t, v: Math.max(0, p.v - asset.start) })) });
        break;
      }
      case 'ref-clip': {
        const id = el.attrs.ref ? compound(el.attrs.ref) : null;
        if (!id) { skip('compound clip without its timeline'); break; }
        const seq = kid(medias.get(id)!, 'sequence')!;
        const tc = fcpTime(seq.attrs.tcStart);
        if (el.attrs.srcEnable !== 'audio') addClip({ ...base(), compound: id, time: clockOfEl(el, t0, t1, start).map((p) => ({ t: p.t, v: Math.max(0, p.v - tc) })) });
        break;
      }
      case 'clip':
      case 'sync-clip': {
        // a container: what it shows is its content (the items without a lane), on the container's clock
        const clock = clockOfEl(el, t0, t1, start);
        const wrap = base();
        const content = (n: XmlNode) => {
          for (const c of n.kids) {
            if (!CLIPS.has(c.tag) || Number(c.attrs.lane ?? 0) !== 0) continue;
            if (c.tag === 'gap' || c.tag === 'spine' || c.tag === 'audition') { content(c); continue; }
            const a = c.attrs.ref ? assets[c.attrs.ref] : undefined;
            const offset = fcpTime(c.attrs.offset), cStart = fcpTime(c.attrs.start);
            if (a) {
              const shift = cStart - offset - a.start;
              if (c.tag === 'audio' || !a.hasVideo) addAudio(a, clock[0].v + shift);
              else if (!own.length) {
                // the content may be shorter than the container (not retimed): it ends where it runs out
                const dur = fcpTime(c.attrs.duration);
                const straight = clock.length === 2 && Math.abs((clock[1].v - clock[0].v) - duration) < 1e-4;
                const from = straight ? Math.max(t0, t0 + offset - start) : t0;
                const to = straight && dur > 0 ? Math.min(t1, t0 + offset + dur - start) : t1;
                const time = [{ t: from, v: curveAt(clock, from) }, ...clock.filter((p) => p.t > from && p.t < to), { t: to, v: curveAt(clock, to) }];
                addClip({ ...wrap, start: from, end: to, asset: a.id, time: time.map((p) => ({ t: p.t, v: Math.max(0, p.v + shift) })) });
              }
            } else if (c.tag === 'clip' || c.tag === 'sync-clip' || c.tag === 'asset-clip') content(c);
            else if (c.tag === 'title') skip('title');
          }
        };
        content(el);
        break;
      }
      case 'title': skip('title'); break;
      case 'mc-clip': skip('multicam clip'); break;
      case 'live-drawing': skip('drawing'); break;
    }

    // anchored items (in a container, also those hanging off its content)
    const anchored = (n: XmlNode, f: Frame, from: number) => {
      for (const c of n.kids) {
        if (!CLIPS.has(c.tag)) continue;
        const l = Number(c.attrs.lane ?? 0);
        if (l !== 0) walkItem(tl, c, f, from + l);
        else if (el.tag === 'clip' || el.tag === 'sync-clip') anchored(c, { at: place(f, fcpTime(c.attrs.offset, f.start)), start: fcpTime(c.attrs.start) }, from);
      }
    };
    anchored(el, { at: t0, start }, lane);
    return own;
  }

  const timelines: FcpTimeline[] = [];
  for (const project of find(top, 'project')) {
    const seq = kid(project, 'sequence');
    if (seq) timelines.push(timeline(seq, (project.attrs.name ?? 'Timeline').replace(/\s*\(Resolve\)$/, '')));
  }
  // a compound clip exported on its own has no project around it
  if (!timelines.length) for (const id of medias.keys()) { const c = compound(id); if (c) timelines.push(compounds[c]); }
  if (!timelines.length) throw new Error('no timeline in this file');
  for (const [id, c] of Object.entries(compounds)) if (!c) delete compounds[id];
  return { timelines, compounds, assets, skipped };
}

/** the files a document shows as picture (what an import needs to find) */
export function videoAssets(doc: FcpDoc): FcpAsset[] {
  const used = new Set([...doc.timelines, ...Object.values(doc.compounds)].flatMap((t) => t.clips.map((c) => c.asset)));
  return Object.values(doc.assets).filter((a) => used.has(a.id));
}
