// "Kandinsky ImageSR 2.0 (Local)": makes a picture 2× or 4× its size (or cleans it up at 1×) on this machine, through
// server/kandinskyApi.ts. It takes one reference picture and no words. The first request fetches the weights (≈ 8.1 GB)
// and the python packages, like SDXL-Turbo.
import type { GenSpec, GenWhat, ModelInfo } from '../../src/core/gen';
import type { KandinskyApi } from '../kandinskyApi';
import { gb } from '../localModel';
import { measure } from '../mediaInfo';
import { setting } from '../settings';
import { checkParams, placeRefs, refFile, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult } from './types';

const model = (k: KandinskyApi): ModelInfo => ({
  id: 'kandinsky-imagesr-2.0', label: 'Kandinsky ImageSR 2.0', what: 'image', owner: 'Kandinsky Lab',
  tags: ['Upscale'], docs: 'https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0',
  note: `Upscales the reference picture; the prompt’s words are not used.${k.installed() ? '' : ` First use downloads the weights (${gb(k.size)}) and sets up the python packages: follow it in the Log. Licence: MIT.`}`,
  params: [
    { key: 'upscale_factor', label: 'scale ×', type: 'enum', options: [1, 2, 4], init: 2, main: true, hint: '1 = same size, cleaned up and sharpened' },
    { key: 'creativity', label: 'creativity', type: 'int', min: 0, max: 8, init: 4, main: true, hint: '0 stays closest to the picture (text, faces), 8 invents the most detail' },
  ],
  slots: [{ role: 'reference', media: 'image', field: 'image', max: 1 }],
});

/** how many tiles of 1024 result pixels, a quarter overlapping, a side takes (as the pipeline lays them out) */
const tilesAlong = (px: number, scale: number) => {
  const side = 1024 / scale;
  return px <= side ? 1 : Math.ceil((px - side) / (side * 0.75)) + 1;
};

export function kandinskyGateway(project: string, k: KandinskyApi): Gateway {
  const models = async (what: GenWhat): Promise<ModelList> => ({ models: what === 'image' ? [model(k)] : [], fetchedAt: Date.now() });
  const refOf = (spec: GenSpec) => spec.refs.find((r) => r.role === 'reference');

  function build(spec: GenSpec, m: ModelInfo): Built {
    const p = typedParams(m, spec.params);
    const placed = placeRefs(project, spec.refs, m.slots, () => 'read from disk: the picture to upscale');
    const errors = [...checkParams(m, spec.params), ...placed.errors];
    const ref = refOf(spec);
    if (!ref) errors.push('choose the picture to upscale: select a card with a picture, or paste one into the prompt');
    const body = { ...(ref ? { image: ref.src } : {}), upscale_factor: p.upscale_factor ?? 2, creativity: p.creativity ?? 4 };
    return { endpoint: 'local: analyze/kandinskyworker.py (kandinskylab/Kandinsky-ImageSR-2.0, bf16)', body, message: '', refs: placed.refs, warnings: placed.warnings, errors };
  }

  /** the picture's size and the result's; `over`: larger than Settings → Machine → Performance → Largest picture side */
  async function sizes(spec: GenSpec) {
    const ref = refOf(spec), file = ref && refFile(project, ref.src);
    const i = file ? await measure(file) : undefined;
    if (!i?.width || !i.height) return undefined;
    const s = Number(spec.params.upscale_factor ?? 2), w = i.width * s, h = i.height * s;
    const max = setting('perf.maxSide');
    const tiles = tilesAlong(i.width, s) * tilesAlong(i.height, s);
    return { text: `${i.width}×${i.height} → ${w}×${h}`, tiles: `${tiles} tile${tiles === 1 ? '' : 's'}`, over: Math.max(w, h) > max ? `over the largest picture side, ${max} px (Settings → Machine → Performance)` : undefined };
  }

  async function run(spec: GenSpec, m: ModelInfo, _text: unknown, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, m);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const b = built.body as { image: string; upscale_factor: number; creativity: number };
    const z = await sizes(spec);
    if (z?.over) throw new Error(`${z.text} is ${z.over}: choose a smaller scale`);
    const png = await k.upscale({ image: refFile(project, b.image)!, scale: b.upscale_factor, creativity: b.creativity }, ctx.signal, ctx.progress);
    return { outputs: [{ kind: 'image', path: ctx.save(png, 'png') }], cost: { note: 'free' } };
  }

  return {
    info: () => ({ id: 'kandinsky', label: 'Kandinsky ImageSR 2.0 (Local)', available: true, why: `upscales a picture · free · ${k.installed() ? `on this machine${k.loaded() ? ' · model warm' : ''}` : `first use downloads ${gb(k.size)}`}`, whats: ['image'], paid: false }),
    models, build, run,
    quote: async (spec) => {
      const z = await sizes(spec);
      return { note: `free (this machine)${z ? ` · ${z.text}${z.over ? `, ${z.over}` : ` · ${z.tiles}`}` : ''}` };
    },
  };
}
