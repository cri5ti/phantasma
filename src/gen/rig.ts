// Skeleton layers: a 2D cut-out character — sprite parts hung on a bone hierarchy — posed with keyframeable params.
// The rig lives in the project folder (e.g. rigs/hero.rig.json); layer gen id = "rig:<project-relative path>".
// The editor polls the file and rebuilds on save, like project shaders.
//
// Rig file (all coordinates in "rig space" = pixels of the art the rig was built against, origin top-left, y down):
//   {
//     "name": "Hero",
//     "image": "rigs/hero.png",            // sprite atlas: media id or project path (a part can override with "image")
//     "size": [1672, 941],                 // rig space; its height maps to `Size` × stage height
//     "origin": [940, 905],                // the rig point placed at (Pos X, Pos Y) on stage — usually between the feet
//     "bones": [                            // parents before children is not required
//       { "id": "root", "at": [940, 905] },
//       { "id": "hips", "parent": "root", "at": [945, 450], "label": "Hips" }
//     ],
//     "parts": [                            // draw order = array order (first = furthest back)
//       { "id": "torso", "bone": "hips", "src": [x, y, w, h], "at": [cx, cy], "rot": 0, "scale": 0.8 }
//     ],
//     "assembleOrder": ["bootL", "legL", …]  // optional: order parts fly in when Assemble < 1 (default: draw order)
//   }
//   bone.at   = the joint (pivot) in rig space, rest pose
//   part.src  = crop in the atlas; part.at = where the crop's centre sits in rig space at rest; rot (° clockwise) and
//               scale (number, or [sx, sy] in the part's own axes — stretch a limb along its length to close a gap)
//               are the part's rest placement; part.from = optional [dx, dy] direction it flies in from.
//
// Params: Skeleton (position / size / flip / bone overlay), Assemble (parts fly in), and per bone
// b_<bone>_rot / _x / _y / _sx / _sy — rotation around the joint, offset (rig px), scale. Children follow their parent.
import type { ParamDef, Values } from '../core/params';
import { bump, imageFor, preloadImages, resolveRef, assetUrl } from './assets';
import { GROOVE_PARAMS, grooveMatrix } from './groove';
import { hashString, mulberry32, type FrameCtx, type GenDef } from './types';

export const RIG_PREFIX = 'rig:';
export const isRigId = (id: string | undefined): id is string => !!id && id.startsWith(RIG_PREFIX);
export const rigFile = (id: string) => id.slice(RIG_PREFIX.length);

type V2 = [number, number];

export interface RigBone {
  id: string;
  parent?: string;
  at: V2;
  label?: string;
}

export interface RigPart {
  id: string;
  bone: string;
  src: [number, number, number, number];
  at: V2;
  rot?: number;
  scale?: number | V2;
  image?: string;
  from?: V2;
}

export interface RigData {
  name?: string;
  image: string;
  size: V2;
  origin: V2;
  bones: RigBone[];
  parts: RigPart[];
  assembleOrder?: string[];
}

export interface Rig {
  file: string;
  src: string;
  data: RigData;
  /** bones sorted parents-first */
  order: RigBone[];
  params: ParamDef[];
  def: GenDef;
}

interface Slot {
  rig?: Rig;
  /** last file content applied (good or broken) */
  seen?: string;
  error?: string;
  loading?: Promise<void>;
}
const slots = new Map<string, Slot>();

export const boneKey = (bone: string, prop: 'rot' | 'x' | 'y' | 'sx' | 'sy') => `b_${bone}_${prop}`;

export const RIG_PARAMS: ParamDef[] = [
  { key: 'px', label: 'Pos X', type: 'number', default: 0.5, min: -0.5, max: 1.5, step: 0.001, group: 'Skeleton', hint: 'where the rig origin sits, as a fraction of the stage width' },
  { key: 'py', label: 'Pos Y', type: 'number', default: 0.95, min: -0.5, max: 1.5, step: 0.001, group: 'Skeleton', hint: 'fraction of the stage height (origin is usually between the feet)' },
  { key: 'size', label: 'Size', type: 'number', default: 1, min: 0.05, max: 4, step: 0.001, group: 'Skeleton', hint: '1 = rig space height fills the stage height' },
  { key: 'flipX', label: 'Mirror', type: 'bool', default: false, group: 'Skeleton' },
  { key: 'showBones', label: 'Show bones', type: 'bool', default: false, group: 'Skeleton', hint: 'draw joints + bone names over the character (turn off before rendering)' },
  ...GROOVE_PARAMS,
  { key: 'assemble', label: 'Assemble', type: 'number', default: 1, min: 0, max: 1, step: 0.001, group: 'Assemble', hint: '0 = parts scattered + invisible, 1 = assembled. Keyframe 0 → 1 to build the character' },
  { key: 'scatter', label: 'Scatter (px)', type: 'number', default: 700, min: 0, max: 3000, step: 1, group: 'Assemble', hint: 'how far parts fly in from (stage px)' },
  { key: 'scatterRot', label: 'Scatter spin°', type: 'number', default: 90, min: 0, max: 720, step: 1, group: 'Assemble' },
  { key: 'stagger', type: 'number', default: 0.6, min: 0, max: 0.95, step: 0.01, group: 'Assemble', hint: '0 = all parts at once, higher = one after another' },
];

function boneParams(b: RigBone): ParamDef[] {
  const group = `Bone · ${b.label ?? b.id}`;
  return [
    { key: boneKey(b.id, 'rot'), label: 'Rotate°', type: 'number', default: 0, min: -180, max: 180, step: 0.1, group },
    { key: boneKey(b.id, 'x'), label: 'Move X', type: 'number', default: 0, min: -1500, max: 1500, step: 0.5, group, hint: 'rig px' },
    { key: boneKey(b.id, 'y'), label: 'Move Y', type: 'number', default: 0, min: -1500, max: 1500, step: 0.5, group },
    { key: boneKey(b.id, 'sx'), label: 'Scale X', type: 'number', default: 1, min: -3, max: 3, step: 0.005, group },
    { key: boneKey(b.id, 'sy'), label: 'Scale Y', type: 'number', default: 1, min: -3, max: 3, step: 0.005, group },
  ];
}

function errorText(ctx: CanvasRenderingContext2D, f: FrameCtx, title: string, msg: string) {
  ctx.save();
  ctx.fillStyle = 'rgba(40,0,0,0.85)';
  ctx.fillRect(0, 0, f.W, f.H);
  ctx.fillStyle = '#ff7070';
  ctx.font = `${Math.round(f.H / 40)}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = 'top';
  [title, ...msg.split('\n')].slice(0, 30).forEach((l, i) => ctx.fillText(l.slice(0, 140), f.W * 0.03, f.H * 0.04 + i * (f.H / 32)));
  ctx.restore();
}

const isV2 = (v: unknown): v is V2 => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number');

function validate(d: any): { data: RigData; order: RigBone[] } {
  const errs: string[] = [];
  if (!d || typeof d !== 'object') throw new Error('rig file must be a JSON object');
  if (typeof d.image !== 'string') errs.push('"image": atlas media id or project path required');
  if (!isV2(d.size)) errs.push('"size": [w, h] required');
  if (!isV2(d.origin)) errs.push('"origin": [x, y] required');
  if (!Array.isArray(d.bones) || !d.bones.length) errs.push('"bones": at least one bone required');
  if (!Array.isArray(d.parts)) errs.push('"parts": array required');
  if (errs.length) throw new Error(errs.join('\n'));
  const bones = d.bones as RigBone[];
  const ids = new Set<string>();
  for (const b of bones) {
    if (typeof b.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(b.id)) errs.push(`bone id "${b.id}": letters, digits and - only`);
    else if (ids.has(b.id)) errs.push(`bone "${b.id}" defined twice`);
    ids.add(b.id);
    if (!isV2(b.at)) errs.push(`bone "${b.id}": "at": [x, y] required`);
  }
  for (const b of bones) if (b.parent && !ids.has(b.parent)) errs.push(`bone "${b.id}": unknown parent "${b.parent}"`);
  for (const p of d.parts as RigPart[]) {
    if (!ids.has(p.bone)) errs.push(`part "${p.id}": unknown bone "${p.bone}"`);
    if (!Array.isArray(p.src) || p.src.length !== 4) errs.push(`part "${p.id}": "src": [x, y, w, h] required`);
    if (!isV2(p.at)) errs.push(`part "${p.id}": "at": [x, y] required`);
    if (p.scale !== undefined && typeof p.scale !== 'number' && !isV2(p.scale)) errs.push(`part "${p.id}": "scale": number or [sx, sy]`);
  }
  if (errs.length) throw new Error(errs.join('\n'));
  // parents first; a cycle leaves bones unplaced
  const order: RigBone[] = [];
  const placed = new Set<string>();
  for (let guard = 0; order.length < bones.length && guard <= bones.length; guard++) {
    for (const b of bones) if (!placed.has(b.id) && (!b.parent || placed.has(b.parent))) { order.push(b); placed.add(b.id); }
  }
  if (order.length < bones.length) throw new Error(`bone hierarchy has a cycle: ${bones.filter((b) => !placed.has(b.id)).map((b) => b.id).join(', ')}`);
  return { data: d as RigData, order };
}

/** World (rig-space) matrix of every bone for the given params. */
export function poseBones(rig: Rig, p: Values): Map<string, DOMMatrix> {
  const world = new Map<string, DOMMatrix>();
  for (const b of rig.order) {
    const [ax, ay] = b.at;
    const local = new DOMMatrix()
      .translate(ax + (p[boneKey(b.id, 'x')] ?? 0), ay + (p[boneKey(b.id, 'y')] ?? 0))
      .rotate(p[boneKey(b.id, 'rot')] ?? 0)
      .scale(p[boneKey(b.id, 'sx')] ?? 1, p[boneKey(b.id, 'sy')] ?? 1)
      .translate(-ax, -ay);
    const parent = b.parent ? world.get(b.parent) : undefined;
    world.set(b.id, parent ? parent.multiply(local) : local);
  }
  return world;
}

function build(file: string, src: string): Rig {
  let json: unknown;
  try {
    json = JSON.parse(src);
  } catch (e: any) {
    throw new Error(`JSON: ${e?.message ?? e}`);
  }
  const { data, order } = validate(json);
  const params = [...RIG_PARAMS, ...order.flatMap(boneParams)];
  const rig = { file, src, data, order, params } as Rig;

  // assembly: per-part flight direction (outward from the rig centre, jittered) + start time
  const cx = data.parts.reduce((s, q) => s + q.at[0], 0) / Math.max(1, data.parts.length);
  const cy = data.parts.reduce((s, q) => s + q.at[1], 0) / Math.max(1, data.parts.length);
  const seq = data.assembleOrder?.length ? data.assembleOrder : data.parts.map((q) => q.id);
  const fly = new Map(data.parts.map((q) => {
    const rnd = mulberry32(hashString(file + q.id));
    let [dx, dy] = q.from ?? [q.at[0] - cx, q.at[1] - cy - 1];
    const jitter = (rnd() - 0.5) * 0.9;
    const c = Math.cos(jitter), s = Math.sin(jitter);
    [dx, dy] = [dx * c - dy * s, dx * s + dy * c];
    const len = Math.hypot(dx, dy) || 1;
    const idx = seq.indexOf(q.id);
    return [q.id, { dx: dx / len, dy: dy / len, spin: (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd()), idx: idx < 0 ? seq.length : idx }];
  }));
  const nSeq = Math.max(1, Math.max(...[...fly.values()].map((v) => v.idx)) + 1);

  rig.def = {
    id: RIG_PREFIX + file,
    name: data.name ?? file.split('/').pop()!.replace(/\.rig\.json$|\.json$/i, ''),
    category: 'skeleton',
    params,
    draw(ctx: CanvasRenderingContext2D, p: Values, f: FrameCtx) {
      const imgs = new Map<string, HTMLImageElement>();
      for (const ref of new Set([data.image, ...data.parts.map((q) => q.image).filter((x): x is string => !!x)])) {
        const img = imageFor(ref);
        if (!img) {
          if (!resolveRef(ref)) errorText(ctx, f, `skeleton ${file}:`, `no image "${ref}"`);
          return; // loading — redraws when it lands
        }
        imgs.set(ref, img);
      }
      const k = (p.size * f.H) / data.size[1];
      ctx.translate(p.px * f.W, p.py * f.H);
      ctx.scale(p.flipX ? -k : k, k);
      if (p.groove > 0) {
        const g = grooveMatrix(p, f, k);
        ctx.transform(g.a, g.b, g.c, g.d, g.e, g.f);
      }
      ctx.translate(-data.origin[0], -data.origin[1]);
      const base = ctx.getTransform();
      const world = poseBones(rig, p);
      const asm = Math.max(0, Math.min(1, p.assemble));
      const spread = Math.max(0, Math.min(0.95, p.stagger));
      const alpha0 = ctx.globalAlpha;
      for (const q of data.parts) {
        const img = imgs.get(q.image ?? data.image)!;
        const [sx, sy, sw, sh] = q.src;
        let ox = 0, oy = 0, orot = 0, a = 1;
        if (asm < 1) {
          const fl = fly.get(q.id)!;
          const start = nSeq > 1 ? (fl.idx / (nSeq - 1)) * spread : 0;
          const u = Math.max(0, Math.min(1, (asm - start) / Math.max(1e-6, 1 - spread)));
          if (u <= 0) continue;
          const left = (1 - u) ** 3; // ease-out flight
          ox = (fl.dx * p.scatter * left) / k;
          oy = (fl.dy * p.scatter * left) / k;
          orot = p.scatterRot * fl.spin * left;
          a = Math.min(1, u * 3);
        }
        ctx.setTransform(base.multiply(world.get(q.bone)!));
        ctx.globalAlpha = alpha0 * a;
        ctx.translate(q.at[0] + ox, q.at[1] + oy);
        const r = (q.rot ?? 0) + orot;
        if (r) ctx.rotate((r * Math.PI) / 180);
        const s = q.scale ?? 1;
        if (typeof s === 'number') { if (s !== 1) ctx.scale(s, s); }
        else ctx.scale(s[0], s[1]);
        ctx.drawImage(img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
      }
      ctx.globalAlpha = alpha0;
      if (p.showBones) {
        ctx.setTransform(base);
        const pt = (b: RigBone) => world.get(b.id)!.transformPoint(new DOMPoint(b.at[0], b.at[1]));
        const lw = 2.5 / k;
        ctx.lineWidth = lw;
        ctx.font = `${Math.round(13 / k)}px ui-monospace, Menlo, monospace`;
        for (const b of rig.order) {
          const at = pt(b);
          const par = b.parent ? rig.order.find((x) => x.id === b.parent) : undefined;
          if (par) {
            const pp = pt(par);
            ctx.strokeStyle = 'rgba(80,220,255,0.9)';
            ctx.beginPath();
            ctx.moveTo(pp.x, pp.y);
            ctx.lineTo(at.x, at.y);
            ctx.stroke();
          }
          ctx.fillStyle = b.parent ? 'rgba(255,210,60,0.95)' : 'rgba(255,80,120,0.95)';
          ctx.beginPath();
          ctx.arc(at.x, at.y, 6 / k, 0, Math.PI * 2);
          ctx.fill();
          ctx.save();
          ctx.translate(at.x + 8 / k, at.y - 8 / k);
          if (p.flipX) ctx.scale(-1, 1);
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = 'rgba(0,0,0,0.8)';
          ctx.lineWidth = 3 / k;
          ctx.strokeText(b.id, 0, 0);
          ctx.fillText(b.id, 0, 0);
          ctx.restore();
        }
      }
    },
  };
  return rig;
}

async function fetchText(file: string): Promise<string> {
  const r = await fetch(assetUrl(file), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
  return r.text();
}

function slot(file: string): Slot {
  let s = slots.get(file);
  if (!s) slots.set(file, (s = {}));
  return s;
}

function apply(s: Slot, file: string, src: string) {
  s.seen = src;
  try {
    s.rig = build(file, src);
    s.error = undefined;
  } catch (e: any) {
    s.error = String(e?.message ?? e);
  }
  placeholders.delete(RIG_PREFIX + file);
  bump();
}

/** Load (or reload) a rig file; errors are kept on the slot. */
export function loadRig(file: string, force = false): Promise<void> {
  const s = slot(file);
  if (s.loading && !force) return s.loading;
  s.loading = fetchText(file)
    .then((src) => {
      if (s.seen === src && !force) return;
      apply(s, file, src);
    })
    .catch((e) => {
      s.error = String(e?.message ?? e);
      bump();
    });
  return s.loading;
}

const placeholders = new Map<string, GenDef>();

/** GenDef for a rig id: the built rig, or a stand-in (loading / error) that triggers the load. */
export function rigGen(id: string): GenDef {
  const file = rigFile(id);
  const s = slot(file);
  if (s.rig && !s.error) return s.rig.def;
  if (!s.loading) loadRig(file);
  let ph = placeholders.get(id);
  if (!ph) {
    ph = {
      id, name: file.split('/').pop()!, category: 'skeleton', params: s.rig?.params ?? RIG_PARAMS,
      draw: (ctx, _p, f) => {
        const err = slots.get(file)?.error;
        if (err) errorText(ctx, f, `skeleton ${file}:`, err);
      },
    };
    placeholders.set(id, ph);
  }
  return ph;
}

export const rigError = (id: string) => slots.get(rigFile(id))?.error;
export const rigInfo = (id: string) => slots.get(rigFile(id))?.rig;

/** Load the rigs + atlases a set of (gen, params) pairs need. Returns the problems found. */
export async function preloadRigs(uses: { gen?: string }[]): Promise<string[]> {
  const files = [...new Set(uses.filter((u) => isRigId(u.gen)).map((u) => rigFile(u.gen!)))];
  await Promise.all(files.map((f) => loadRig(f)));
  const problems: string[] = [];
  const refs = new Set<string>();
  for (const f of files) {
    const s = slots.get(f)!;
    if (s.error || !s.rig) {
      problems.push(`${f}: ${s.error ?? 'not loaded'}`);
      continue;
    }
    refs.add(s.rig.data.image);
    s.rig.data.parts.forEach((q) => q.image && refs.add(q.image));
  }
  await preloadImages(refs);
  return problems;
}

let watching = false;
/** Editor only: poll loaded rig files and rebuild when they change on disk. */
export function watchRigs(ms = 800) {
  if (watching) return;
  watching = true;
  setInterval(() => {
    for (const [file, s] of slots) {
      if (!s.rig && !s.error) continue;
      fetchText(file)
        .then((src) => {
          if (src !== s.seen) apply(s, file, src);
        })
        .catch(() => undefined);
    }
  }, ms);
}
