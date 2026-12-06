// Still pictures with a clip's green screen key applied, for morphs: the key stays a setting on the clip, and the morph
// asks for "this picture with that key" — baked once per picture and settings, in memory, the same in the editor and the
// render. The picture keeps its identity (its path), so a morph's points, mattes and flow stay where they are.
import { drawKeyed, KEY_PARAMS, keySpec, type KeySpec } from '../comp/chromaKey';
import { effectsOf } from '../core/effects';
import { evalParams, type EvalCtx } from '../core/params';
import type { Layer } from '../core/types';
import { assetKey } from './analysis';
import { imageFor } from './assets';

export interface PicKey {
  spec: KeySpec;
  /** hash of every setting */
  id: string;
  /** hash of the settings that shape the matte (despill doesn't): what an analysis made with the matte depends on */
  matteId: string;
}

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

export function picKey(spec: KeySpec | null): PicKey | undefined {
  if (!spec) return undefined;
  const { spill, ...matte } = spec;
  return { spec, id: hash(JSON.stringify(spec)), matteId: hash(JSON.stringify(matte)) };
}

/** a picture clip's key (its first active green screen effect) as it is at ctx.t (undefined = not keyed) */
export function clipKey(l: Layer, ctx: Omit<EvalCtx, 'layerStart' | 'layerEnd'>) {
  const e = effectsOf(l).find((x) => x.type === 'key' && x.enabled);
  return e && picKey(keySpec(evalParams(e.params, KEY_PARAMS, { ...ctx, layerStart: l.start, layerEnd: l.end })));
}

/**
 * The keys of a morph's two pictures. A morph can't follow keyframed or modulated settings frame by frame (its layers
 * are baked from the pictures), so the outgoing clip's are taken as the transition starts and the incoming clip's as it
 * ends: both hand-offs match the clips.
 */
export const morphKeys = (from: Layer, to: Layer, w0: number, w1: number, ctx: Omit<EvalCtx, 'layerStart' | 'layerEnd' | 't'>): MorphKeys =>
  [clipKey(from, { ...ctx, t: w0 }), clipKey(to, { ...ctx, t: w1 })];
export type MorphKeys = [PicKey | undefined, PicKey | undefined];

export interface KeyedPicture {
  /** the picture with the screen's colour cast taken off; its own alpha, the key not applied */
  colour: HTMLCanvasElement;
  /** the key's matte (× the picture's own alpha), 0..255 */
  matte: Uint8Array;
  /** unique per bake (caches key on it) */
  ver: number;
}

const KEEP = 12;
const cache = new Map<string, KeyedPicture & { img: HTMLImageElement }>();
let bakes = 1;

/** picture `src` (project path) with key `k`; null while the picture loads */
export function keyedPicture(src: string, k: PicKey): KeyedPicture | null {
  const img = imageFor(src);
  if (!img?.naturalWidth) return null;
  const id = `${src}\n${k.id}`;
  let e = cache.get(id);
  cache.delete(id); // (re-inserted: the oldest entry is the least recently used)
  if (!e || e.img !== img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const out = document.createElement('canvas');
    const bake = (view: 'matte' | 'despill') => {
      drawKeyed(out, img, w, h, w, k.spec, view);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(out, 0, 0, w, h);
      return { c, g };
    };
    const d = bake('matte').g.getImageData(0, 0, w, h).data;
    const matte = new Uint8Array(w * h);
    for (let i = 0; i < matte.length; i++) matte[i] = d[i * 4];
    e = { img, colour: bake('despill').c, matte, ver: ++bakes };
  }
  cache.set(id, e);
  while (cache.size > KEEP) cache.delete(cache.keys().next().value!);
  return e;
}

/** a key matte uploaded for the analysis scripts (server: /api/morph/analyze `keys`) */
export interface KeyFile { src: string; file: string; id: string }

/** write the key mattes of these pictures where the analysis scripts can read them (_phantasma/morph-tmp) */
export async function uploadKeyMattes(list: { src: string; key: PicKey }[]): Promise<KeyFile[]> {
  const out: KeyFile[] = [];
  for (const { src, key } of list) {
    const name = `key.${assetKey(src)}.${key.matteId}.png`;
    const r = await fetch(`/api/morph/tmp?file=${encodeURIComponent(name)}`, { method: 'PUT', body: await keyMattePng(src, key) });
    if (!r.ok) throw new Error(await r.text());
    out.push({ src, file: (await r.json()).path, id: key.matteId });
  }
  return out;
}

/** the key matte as a PNG, in the painted masks' format (red = keep) */
async function keyMattePng(src: string, k: PicKey): Promise<Blob> {
  const p = keyedPicture(src, k);
  if (!p) throw new Error(`${src} is still loading`);
  const { width: w, height: h } = p.colour;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const d = new ImageData(w, h);
  for (let i = 0; i < p.matte.length; i++) { d.data[i * 4] = p.matte[i]; d.data[i * 4 + 3] = 255; }
  c.getContext('2d')!.putImageData(d, 0, 0);
  return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
}
