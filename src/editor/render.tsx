// The render page (/p/<name>/render): the project drawn by the same engine as the editor, without the editor. A headless
// browser drives it through `window.__mv` (scripts/render.mjs: final renders and stills from the command line).
import { loadLibrary } from '../gen/userShaders';
import { normalizeProject } from '../core/timeline';
import { blocksAsFrames } from '../core/plan';
import type { MediaItem, Project } from '../core/types';
import { Engine, type Scene } from '../render/engine';
import { exportVideo, type ExportOpts, type ExportProgress } from '../render/export';
import { loadSettings, setProjectSettingsSource } from './settingsStore';

const status = document.getElementById('status')!;
const say = (s: string) => { status.textContent = s; };

interface Loaded { project: Project; media: MediaItem[] }
let loaded: Promise<Loaded> | null = null;

function load(): Promise<Loaded> {
  loaded ??= (async () => {
    await loadSettings(); // app settings (render defaults, limits…)
    const media: MediaItem[] = (await (await fetch('api/media')).json()).media;
    await loadLibrary().catch((e) => console.error(e));
    const r = await fetch('api/project');
    if (!r.ok) throw new Error('this folder has no project yet: open it in the editor first');
    const project = blocksAsFrames(normalizeProject(await r.json()));
    setProjectSettingsSource(() => project.settings); // the project's own settings (sample rate…)
    return { project, media };
  })();
  return loaded;
}

let engine: Engine | null = null;

async function open(o: Partial<Scene> = {}) {
  const { project, media } = await load();
  engine ??= new Engine();
  engine.setScene({ project, media, strict: true, scale: 1, ...o });
  return { width: project.width, height: project.height, fps: project.fps, duration: project.duration, name: project.name };
}

async function blobBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

const api = {
  open,
  /** (debugging) the engine */
  engine: () => engine,
  /** frame f as a PNG (base64) */
  async still(frame: number, type = 'image/png'): Promise<string> {
    if (!engine) await open();
    await engine!.render(frame);
    const c = engine!.canvas as OffscreenCanvas;
    return blobBase64(await c.convertToBlob({ type }));
  },
  /** draw frames a..b one after the other: ms per frame */
  async bench(a: number, b: number): Promise<{ frames: number; ms: number; perFrame: number }> {
    if (!engine) await open();
    const t0 = performance.now();
    for (let f = a; f <= b; f++) await engine!.render(f);
    const ms = performance.now() - t0;
    return { frames: b - a + 1, ms, perFrame: ms / (b - a + 1) };
  },
  /** a whole export (as the editor's Render stage does it), progress on the page and in `progress` */
  progress: null as ExportProgress | null,
  async export(o: Partial<ExportOpts> = {}): Promise<ExportProgress> {
    const { project, media } = await load();
    const p = await exportVideo({ project, media, ...o }, (pr) => {
      api.progress = pr;
      say(`${pr.phase} ${pr.done}/${pr.total}${pr.fps ? ` · ${pr.fps.toFixed(1)} fps` : ''}${pr.out ? `\n${pr.out}` : ''}`);
    });
    return p;
  },
};

(window as unknown as { __mv: typeof api }).__mv = api;
load().then(({ project }) => say(`ready: ${project.name} · ${project.width}×${project.height} @ ${project.fps}`)).catch((e) => say(String(e?.message ?? e)));
