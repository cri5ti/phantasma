// "SDXL-Turbo (Local)": stabilityai/sdxl-turbo (fp16) on this machine, through server/sdxlApi.ts. Free, text to picture in
// 1–4 steps. The first request fetches the weights (≈ 6.9 GB) and the python packages: its row in the Log follows that, and
// there is a "download" job with a bar of its own.
import type { GenSpec, GenWhat, ModelInfo } from '../../src/core/gen';
import { gb } from '../localModel';
import type { SdxlApi } from '../sdxlApi';
import { checkParams, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult } from './types';

const SIZES = ['512x512', '768x448', '448x768', '768x768', '1024x576', '576x1024', '1024x1024'];

const model = (sdxl: SdxlApi): ModelInfo => ({
  id: 'sdxl-turbo', label: 'SDXL-Turbo', what: 'image', owner: 'Stability AI',
  tags: ['Text to Image'],
  note: sdxl.installed() ? undefined
    : `First use downloads the SDXL-Turbo fp16 weights (${gb(sdxl.size)}) and sets up its python packages: follow it in the Log. Licence: Stability AI community (non-commercial research unless you have a membership).`,
  params: [
    { key: 'size', label: 'size', type: 'size', options: SIZES, init: '768x448', main: true, hint: 'trained at 512²: bigger sizes are slower and lose composition. 768×448 is about 16:9' },
    { key: 'steps', label: 'steps', type: 'int', min: 1, max: 4, init: 4, main: true, hint: 'distilled for 1–4 steps: 1 is a sketch, 4 the best' },
    { key: 'seed', label: 'seed', type: 'int', min: 0, main: true, hint: 'left out = random' },
  ],
  slots: [],
});

export function sdxlGateway(sdxl: SdxlApi): Gateway {
  const models = async (what: GenWhat): Promise<ModelList> => ({ models: what === 'image' ? [model(sdxl)] : [], fetchedAt: Date.now() });

  function build(spec: GenSpec, m: ModelInfo): Built {
    const p = typedParams(m, spec.params);
    const errors = checkParams(m, spec.params);
    const warnings: string[] = [];
    if (!spec.prompt) errors.push('nothing to generate: the prompt is empty');
    if (spec.refs.some((r) => r.role !== 'off')) warnings.push('SDXL-Turbo takes words only: the pictures in the request are not sent');
    // CLIP reads about 77 tokens (≈ 300 characters) of the prompt
    if (spec.prompt.length > 320) warnings.push('a long prompt: SDXL-Turbo only follows the first ~75 words');
    const dims = /^(\d+)x(\d+)$/.exec(String(p.size ?? '768x448'));
    const body = { prompt: spec.prompt, width: dims ? Number(dims[1]) : 768, height: dims ? Number(dims[2]) : 448, steps: p.steps ?? 4, ...(p.seed !== undefined ? { seed: p.seed } : {}) };
    return { endpoint: 'local: analyze/sdxlworker.py (stabilityai/sdxl-turbo, fp16)', body, message: spec.prompt, refs: [], warnings, errors };
  }

  async function run(spec: GenSpec, m: ModelInfo, _text: unknown, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, m);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const b = built.body as { prompt: string; width: number; height: number; steps: number; seed?: number };
    const seed = b.seed ?? Math.floor(Math.random() * 2 ** 31);
    const png = await sdxl.generate({ prompt: b.prompt, width: b.width, height: b.height, steps: Number(b.steps), seed }, ctx.signal, (stage, fraction, detail) => ctx.progress(stage, fraction, detail));
    return { outputs: [{ kind: 'image', path: ctx.save(png, 'png') }], cost: { note: 'free' } };
  }

  return {
    info: () => ({ id: 'sdxl', label: 'SDXL-Turbo (Local)', available: true, why: sdxl.installed() ? `free · on this machine${sdxl.loaded() ? ' · model warm' : ''}` : `free · first use downloads ${gb(sdxl.size)}`, whats: ['image'], paid: false }),
    models, build, run,
    quote: async () => ({ note: 'free (this machine)' }),
  };
}
