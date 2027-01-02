// The picture model on this machine (DreamLite Mobile, server/imageApi.ts) as a gateway: same queue, same files.
import fs from 'node:fs';
import path from 'node:path';
import type { GenSpec, GenWhat, ModelInfo } from '../../src/core/gen';
import { IMAGE_SIZES, type ImageApi } from '../imageApi';
import { checkParams, placeRefs, sleep, typedParams, type Built, type Gateway, type ModelList, type RunCtx, type RunResult } from './types';

const MODEL: ModelInfo = {
  id: 'dreamlite-mobile', label: 'DreamLite Mobile', what: 'image',
  params: [
    { key: 'size', label: 'size', type: 'size', options: [...IMAGE_SIZES.map((s) => `${s.w}x${s.h}`), 'match'], init: '1024x576', main: true, hint: 'match = keep the size of the picture being edited' },
    { key: 'steps', label: 'steps', type: 'int', min: 1, max: 12, init: 4, main: true, hint: 'distilled for 4; 2 is a draft' },
    { key: 'seed', label: 'seed', type: 'int', min: 0, main: true, hint: 'left out = random' },
  ],
  slots: [{ role: 'reference', media: 'image', field: 'ref', max: 1 }],
};

export function localGateway(project: string, image: ImageApi): Gateway {
  const models = async (what: GenWhat): Promise<ModelList> => ({ models: what === 'image' ? [MODEL] : [], fetchedAt: Date.now() });

  function build(spec: GenSpec, model: ModelInfo): Built {
    const p = typedParams(model, spec.params);
    const errors = checkParams(model, spec.params);
    const placed = placeRefs(project, spec.refs, model.slots, () => 'read from disk: the picture to edit');
    const ref = placed.refs.find((r) => r.field);
    const warnings = [...placed.warnings];
    const m = /^(\d+)x(\d+)$/.exec(String(p.size ?? ''));
    if (p.size === 'match' && !ref) errors.push('size “match” needs a reference picture');
    if (ref) warnings.push('with a reference, the prompt is an instruction to edit that picture');
    if (!spec.prompt) errors.push('nothing to generate: the prompt is empty');
    if (spec.prompt.length > 1200) warnings.push('a long prompt: the local model only follows the start of it');
    const body = { prompt: spec.prompt, ...(m ? { width: Number(m[1]), height: Number(m[2]) } : {}), steps: p.steps, ...(p.seed !== undefined ? { seed: p.seed } : {}), ...(ref ? { ref: ref.src } : {}) };
    return { endpoint: 'local: analyze/imgworker.py', body, message: spec.prompt, refs: placed.refs, warnings, errors: [...errors, ...placed.errors] };
  }

  async function run(spec: GenSpec, model: ModelInfo, _text: unknown, ctx: RunCtx): Promise<RunResult> {
    const built = build(spec, model);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    const { out, cached } = image.start(built.body, true);
    const stop = () => image.cancel(out);
    ctx.signal.addEventListener('abort', stop, { once: true });
    try {
      while (!cached) {
        await sleep(300, ctx.signal);
        const s = image.statusOf(out);
        if (s.state === 'done') break;
        if (s.state === 'error') throw new Error(s.error ?? 'generation failed');
        ctx.progress(s.stage === 'queued' ? (s.ahead ? `queued · ${s.ahead} ahead` : 'queued') : s.stage ?? 'generating', s.total ? (s.done ?? 0) / s.total : undefined);
      }
    } finally { ctx.signal.removeEventListener('abort', stop); }
    // a name was asked for: the picture goes under it (one made before stays where it is as well: a card may show it)
    const file = path.join(project, out);
    const named = spec.name ? ctx.save(fs.readFileSync(file), 'png') : out;
    if (named !== out && !cached) fs.rmSync(file, { force: true });
    return { outputs: [{ kind: 'image', path: named }], cost: { note: 'free' } };
  }

  return {
    info: () => ({ id: 'local', label: 'This machine', available: image.ready(), why: image.ready() ? undefined : image.why, whats: ['image'], paid: false }),
    models, build, run,
    quote: async () => ({ note: 'free (this machine)' }),
  };
}
