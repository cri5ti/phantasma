// Kandinsky ImageSR 2.0 on this machine (kandinskylab/Kandinsky-ImageSR-2.0, 4B, bf16): the engine of the "Kandinsky
// ImageSR 2.0 (Local)" gateway (gateways/kandinsky.ts). The first-use setup, the download and the warm worker are
// localModel.ts.
import { localModel, type LocalModel } from './localModel';

/** the runtime (not on PyPI), at the commit this was tested with; as an archive, so git is not needed */
const RUNTIME = 'kandinsky-image-sr @ https://github.com/kandinskylab/kandinsky-image-sr/archive/f8119222e190be41486adda7c5153751c198ff39.zip';

const KANDINSKY: LocalModel = {
  id: 'kandinsky-imagesr-2.0', label: 'Kandinsky ImageSR 2.0', repo: 'kandinskylab/Kandinsky-ImageSR-2.0', revision: '8282a763d733ca85c05ec239f0b8056b8248c0bd',
  files: [
    ['model_index.json', 477], ['transformer/config.json', 737], ['vae/config.json', 824],
    ['vae/diffusion_pytorch_model.safetensors', 167666902], ['transformer/diffusion_pytorch_model.safetensors', 7929931224],
  ],
  folder: 'kandinsky-imagesr-2.0', venv: 'kandinsky', packages: [RUNTIME], worker: 'kandinskyworker.py',
};

export interface UpscaleRequest { image: string; scale: number; creativity: number }

export function kandinskyApi(root: string) {
  const m = localModel(root, KANDINSKY);
  return {
    ...m,
    /** `image`: absolute path; the result is PNG bytes */
    upscale: (req: UpscaleRequest, signal: AbortSignal, progress: (stage: string, fraction?: number, detail?: string) => void) =>
      m.generate({ ...req }, signal, progress, (t) => {
        if (t.tiles) progress('upscaling', t.tile / t.tiles, `tile ${Math.min(t.tile + 1, t.tiles)} of ${t.tiles}`);
        else if (t.phase === 'save') progress('saving');
      }),
  };
}

export type KandinskyApi = ReturnType<typeof kandinskyApi>;
