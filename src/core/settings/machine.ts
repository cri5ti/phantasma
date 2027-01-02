// Machine: the programs, Python environments, models and limits of this computer.
import { page } from './types';

const tl = page('machine-tools', 'app', 'Programs');

/** a program phantasma runs: '' = found by itself (the usual install places, then the PATH) */
export const TOOLS = ['blender', 'chrome', 'ffmpeg', 'ffprobe', 'python', 'uv', 'git'] as const;
export type Tool = (typeof TOOLS)[number];

export const machineTools = {
  'tool.blender': tl.path('Blender', '', { env: 'BLENDER', hidden: true }),
  'tool.chrome': tl.path('Chrome', '', { env: 'MV_CHROME', hidden: true }),
  'tool.ffmpeg': tl.path('ffmpeg', '', { hidden: true }),
  'tool.ffprobe': tl.path('ffprobe', '', { hidden: true }),
  'tool.python': tl.path('Python (analysis, chroma, lyrics alignment)', '', { hidden: true }),
  'tool.uv': tl.path('uv', '', { hidden: true }),
  'tool.git': tl.path('git', '', { hidden: true }),
};

const py = page('machine-python', 'app', 'Models');
const sizes = py.in('Model sizes');

/** the Python environments phantasma's own features run in: '' = <phantasma>/.venv-<name> */
export const VENVS = ['flow', 'track', 'seg', 'face', 'ufm', 'mflux', 'sdxl', 'kandinsky'] as const;
export type Venv = (typeof VENVS)[number];

export const machinePython = {
  'venv.flow': py.path('Optical flow, motion tracking', '', { hidden: true }),
  'venv.track': py.path('Screen pinning (CoTracker)', '', { hidden: true }),
  'venv.seg': py.path('Segmentation (SAM, matting, inpaint)', '', { hidden: true }),
  'venv.face': py.path('Faces and depth maps', '', { hidden: true }),
  'venv.ufm': py.path('Morph flow (UFM)', '', { hidden: true }),
  'venv.mflux': py.path('Local pictures (DreamLite)', '', { hidden: true }),
  'venv.sdxl': py.path('Local pictures (SDXL-Turbo)', '', { hidden: true }),
  'venv.kandinsky': py.path('Upscaling pictures (Kandinsky ImageSR)', '', { hidden: true }),

  'models.dir': py.path('Model folder', '', { placeholder: 'the usual caches (~/.cache/…)', help: 'Where downloaded models go: Hugging Face, Torch hub and phantasma’s own. Set it to put them on another drive. Models already downloaded stay where they are.' }),
  'models.device': py.select('Compute on', 'auto', [{ value: 'auto', label: 'Automatic (Apple GPU, else NVIDIA, else CPU)' }, { value: 'mps', label: 'Apple GPU (MPS)' }, { value: 'cuda', label: 'NVIDIA GPU (CUDA)' }, { value: 'cpu', label: 'CPU' }], { help: 'CPU is slow but avoids GPU memory errors and MPS bugs.' }),
  'models.precision': py.select('Precision', 'auto', [{ value: 'auto', label: 'Automatic (half on a GPU)' }, { value: 'fp32', label: 'Full (fp32)' }]),
  'models.hfEndpoint': py.text('Download from', '', { env: 'HF_ENDPOINT', placeholder: 'https://huggingface.co', help: 'A Hugging Face mirror.' }),

  'models.sam': sizes.select('Segmentation (SAM 2.1)', 'large', [{ value: 'large', label: 'Large (0.9 GB, best)' }, { value: 'base-plus', label: 'Base+ (0.3 GB)' }, { value: 'small', label: 'Small (0.2 GB)' }, { value: 'tiny', label: 'Tiny (0.16 GB, fastest)' }], { help: 'Refines painted masks in Morph layers. Another size is downloaded the first time it is used.' }),
  'models.matte': sizes.select('Matting (ViTMatte)', 'base', [{ value: 'base', label: 'Base (0.4 GB)' }, { value: 'small', label: 'Small (0.1 GB, faster)' }], { help: 'Soft edges of Morph layers.' }),
  'models.depth': sizes.select('Depth (Depth Anything V2)', 'base', [{ value: 'small', label: 'Small (0.1 GB, Apache-2.0)' }, { value: 'base', label: 'Base (0.4 GB, CC BY-NC)' }, { value: 'large', label: 'Large (1.3 GB, CC BY-NC)' }], { help: 'Which Morph layer is in front.' }),
  'models.mfluxQuantize': sizes.select('DreamLite memory', 'none', [{ value: 'none', label: 'Full' }, { value: '8', label: '8-bit (about half)' }, { value: '4', label: '4-bit (smallest)' }], { help: 'Read when the DreamLite model loads: after it was unloaded, or a restart.' }),
};

const pf = page('machine-performance', 'app', 'Work at once');
const mem = pf.in('Memory');
const lim = pf.in('Limits');

export const machinePerformance = {
  'perf.gpuJobs': pf.num('GPU jobs (flow, tracking, morph)', 1, { min: 1, max: 8, step: 1, help: 'Jobs that run AI models on the GPU, at once. More only with plenty of GPU memory.' }),
  'perf.decodeWorkers': pf.num('Video decoders', 0, { min: 0, max: 16, step: 1, help: '0: chosen from the processor (up to 4). The preview takes a change when the editor is reloaded; renders at once.' }),
  'perf.bounceWorkers': pf.num('DAW bounce workers', 0, { min: 0, max: 16, step: 1, help: '0: chosen from the processor (up to 8). A short mix uses fewer: one per 15 s.' }),
  'perf.stemDecode': pf.num('Stems decoded at once', 3, { min: 1, max: 16, step: 1 }),
  'perf.htmlPages': pf.num('HTML animation pages', 3, { min: 1, max: 16, step: 1, env: 'MV_HTML_PAGES', help: 'One Chrome each.' }),

  'perf.idleUnloadMin': mem.num('Unload idle AI models after', 10, { min: 1, max: 600, step: 1, unit: 'min', help: 'The local picture models (DreamLite, SDXL-Turbo, Kandinsky ImageSR) and the Morph layers worker hold several GB.' }),
  'perf.chromeIdleMin': mem.num('Close the idle capture browser after', 5, { min: 1, max: 600, step: 1, unit: 'min' }),
  'perf.undoSteps': mem.num('Undo steps', 300, { min: 20, max: 5000, step: 10, help: 'Each holds the whole project: fewer for heavy projects.' }),
  'perf.autosaveMs': mem.num('Save after an edit', 700, { min: 100, max: 10000, step: 100, unit: 'ms' }),

  'perf.maxSide': lim.num('Largest picture side', 8192, { min: 1024, max: 16384, step: 256, unit: 'px', help: 'Of a picture an effect makes (Edge blur, Sharpen) and of an HTML animation’s frame. Lower it on a GPU that runs out of memory.' }),
  'blender.maxInstances': lim.num('Blender scene: instances', 5000, { min: 100, max: 1000000, step: 100 }),
  'blender.maxObjectVerts': lim.num('Blender scene: vertices × frames of one deforming mesh', 1500000, { min: 10000, max: 100000000, step: 100000 }),
  'blender.maxVerts': lim.num('Blender scene: vertices × frames of all deforming meshes', 12000000, { min: 100000, max: 500000000, step: 1000000, help: 'Over these, instances are left out and meshes are shown as at the first frame. A changed limit reads the scene again.' }),
};
