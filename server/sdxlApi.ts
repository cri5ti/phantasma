// SDXL-Turbo on this machine (stabilityai/sdxl-turbo, fp16, diffusers): the engine of the "SDXL-Turbo (Local)" gateway
// (gateways/sdxl.ts). The first-use setup, the download and the warm worker are localModel.ts.
import { localModel, type LocalModel } from './localModel';

/** the diffusers folder with the fp16 weights only (the repo also holds the fp32 and onnx ones, 40 GB in all) */
const FILES: LocalModel['files'] = [
  ['model_index.json', 685], ['scheduler/scheduler_config.json', 459],
  ['tokenizer/merges.txt', 524619], ['tokenizer/special_tokens_map.json', 586], ['tokenizer/tokenizer_config.json', 704], ['tokenizer/vocab.json', 1059962],
  ['tokenizer_2/merges.txt', 524619], ['tokenizer_2/special_tokens_map.json', 460], ['tokenizer_2/tokenizer_config.json', 855], ['tokenizer_2/vocab.json', 1059962],
  ['text_encoder/config.json', 565], ['text_encoder/model.fp16.safetensors', 246144152],
  ['text_encoder_2/config.json', 575], ['text_encoder_2/model.fp16.safetensors', 1389382176],
  ['vae/config.json', 607], ['vae/diffusion_pytorch_model.fp16.safetensors', 167335342],
  ['unet/config.json', 1776], ['unet/diffusion_pytorch_model.fp16.safetensors', 5135149760],
];

const SDXL: LocalModel = {
  id: 'sdxl-turbo', label: 'SDXL-Turbo', repo: 'stabilityai/sdxl-turbo', revision: 'main', files: FILES, folder: 'sdxl-turbo-fp16',
  venv: 'sdxl', packages: ['torch', 'diffusers', 'transformers', 'accelerate', 'safetensors', 'pillow', 'sentencepiece', 'protobuf'],
  worker: 'sdxlworker.py',
};

export interface SdxlRequest { prompt: string; width: number; height: number; steps: number; seed: number }

export function sdxlApi(root: string) {
  const m = localModel(root, SDXL);
  return {
    ...m,
    generate: (req: SdxlRequest, signal: AbortSignal, progress: (stage: string, fraction?: number, detail?: string) => void) =>
      m.generate({ ...req }, signal, progress, (t) => {
        if (t.phase === 'encode') progress('encoding');
        else if (t.step) progress(`step ${t.step}/${t.steps}`, t.step / t.steps);
        else if (t.phase === 'decode') progress('decoding');
      }),
  };
}

export type SdxlApi = ReturnType<typeof sdxlApi>;
