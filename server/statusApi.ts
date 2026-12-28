// GET /api/status (the project manager's Status tab) and /p/<name>/api/status (Settings → Status): which version of
// phantasma this is, and what it can use on this machine — the AI services and their keys, local AI models, Python
// environments, programs, Node packages, settings, caches, and models in the shared caches that phantasma doesn't use.
// Shown by src/editor/StatusPage.tsx; the shapes are in src/core/editorStatus.ts.
//   GET  …/api/status              the status (?refresh=1: measure sizes and ask programs for their versions again)
//   GET  …/api/status/online       ask the AI services: is each key accepted, is the model there, the APIMart balance
//                                  (?cached=1: the last answers, without asking). Only when the person presses the button.
// Keys never leave the server: a key is described (set, where from, its length, a fingerprint), its characters are not
// sent. Sizes are measured in the background: a first look answers `measuring: true` with the sizes it has, and the page
// asks again. Program versions are kept until the program changes.
import { extensionConnected } from './chatgptExt';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EditorStatus, OnlineCheck, StatusItem, StatusOnline, StatusRow, StatusSection, StatusState } from '../src/core/editorStatus';
import { bytesLabel } from '../src/core/storage';
import { defaultModel, getAnthropic, getOpenAI, openaiModels } from './ai';
import { findBlender } from './blenderApi';
import { env as envVar, envSource, readEnvFile } from './env';
import { modelCache, phantasmaHome, setting, venvDir } from './settings';
import { TOOLS, type SettingKey, type Venv as VenvName } from '../src/core/settings';
import { createApimart } from './gateways/apimart';
import { findChrome } from './htmlCapture';
import { jobs } from './jobs';

type Send = (res: any, code: number, body: unknown) => void;

export interface StatusOpts {
  /** the phantasma folder */
  root: string;
  /** the projects folder */
  base: string;
  /** the project whose Settings ask (its .env counts) */
  project?: { name: string; dir: string };
  /** editors open for outside agents (server/mcp.ts) */
  agents?: () => { pages: { project: string; target: boolean }[] };
  /** how many projects the projects folder holds */
  projectCount?: () => number;
}

// ---- what is kept between looks (shared by every instance of this module: vite loads it again on a config reload) ----

interface Shared {
  sizes: Map<string, { bytes: number; files: number; at: number }>;
  queue: Set<string>;
  running: boolean;
  /** what a program printed, by program + its date + arguments (null: it failed) */
  out: Map<string, string | null>;
  py?: { key: string; at: number; info: PyInfo | null };
  git?: { at: number; commit: EditorStatus['editor']['commit'] };
  online?: StatusOnline;
}
const G = globalThis as { __mvStatus?: Shared };
const ST: Shared = (G.__mvStatus ??= { sizes: new Map(), queue: new Set(), running: false, out: new Map() });
const SIZE_TTL = 15 * 60_000;

const HOME = os.homedir();
// the caches, where the Python scripts get them (server/settings.ts childEnv): a model folder in Settings → Machine →
// Python & models moves them, the shell's HF_HOME / TORCH_HOME still win
const modelDir = () => { const d = String(setting('models.dir') ?? '').trim(); return d ? path.resolve(d.replace(/^~(?=$|[\\/])/, HOME)) : ''; };
const hfHub = () => process.env.HF_HUB_CACHE || path.join(process.env.HF_HOME || (modelDir() ? path.join(modelDir(), 'huggingface') : path.join(HOME, '.cache', 'huggingface')), 'hub');
const torchHub = () => path.join(process.env.TORCH_HOME || (modelDir() ? path.join(modelDir(), 'torch') : path.join(process.env.XDG_CACHE_HOME || path.join(HOME, '.cache'), 'torch')), 'hub');
const checkpoints = () => path.join(torchHub(), 'checkpoints');
/** phantasma's own model folder (face landmarker, LaMa, UFM, the VideoToolbox helper) */
const mvCache = () => modelCache();
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';

const tilde = (p: string) => (p === HOME || p.startsWith(HOME + path.sep) ? '~' + p.slice(HOME.length) : p);
const statOf = (p: string) => { try { return fs.statSync(p); } catch { return null; } };
const lstatOf = (p: string) => { try { return fs.lstatSync(p); } catch { return null; } };
const isDir = (p: string) => !!statOf(p)?.isDirectory();
const list = (dir: string) => { try { return fs.readdirSync(dir); } catch { return [] as string[]; } };
const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** sizes added up: null while one of them is still being measured */
const sum = (ns: (number | null | undefined)[]) => (ns.some((n) => n === null) ? null : ns.reduce<number>((a, n) => a + (n ?? 0), 0));
const newest = (ts: (number | undefined)[]) => { const t = ts.filter((x): x is number => !!x); return t.length ? Math.max(...t) : undefined; };

// ---- sizes ---------------------------------------------------------------------------------------------------------

/** a file's or folder's size as last measured; a stale or missing one is queued (null: not measured yet).
 *  `follow`: count the files that links inside point to (the Hugging Face cache links a model's blobs to a shared store) */
function sizeOf(p: string, follow = false): number | null {
  const key = follow ? `L:${p}` : p;
  const e = ST.sizes.get(key);
  if (!e || Date.now() - e.at > SIZE_TTL) ST.queue.add(key);
  return e ? e.bytes : null;
}

/** the space a file or folder takes on disk (allocated blocks, as du and Finder count; a hard-linked file once).
 *  A link at the top is followed; links inside only with `follow`, and then only to files. Async, in batches, so the
 *  server stays responsive. */
async function measure(p: string, follow = false): Promise<{ bytes: number; files: number }> {
  const seen = new Set<string>();
  let bytes = 0, files = 0;
  const add = (st: fs.Stats) => {
    if (st.nlink > 1) { const k = `${st.dev}:${st.ino}`; if (seen.has(k)) return; seen.add(k); }
    bytes += !WIN && typeof st.blocks === 'number' ? st.blocks * 512 : st.size;
    files++;
  };
  const top = await fs.promises.stat(p).catch(() => null);
  if (!top) return { bytes: 0, files: 0 };
  if (!top.isDirectory()) { add(top); return { bytes, files }; }
  const walk = async (dir: string): Promise<void> => {
    let ents: fs.Dirent[];
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    const dirs: string[] = [];
    for (let i = 0; i < ents.length; i += 64) {
      await Promise.all(ents.slice(i, i + 64).map(async (d) => {
        const f = path.join(dir, d.name);
        if (d.isDirectory()) { dirs.push(f); return; }
        const st = follow && d.isSymbolicLink() ? await fs.promises.stat(f).then((x) => (x.isFile() ? x : null), () => null) : await fs.promises.lstat(f).catch(() => null);
        if (st) add(st);
      }));
    }
    for (const d of dirs) await walk(d);
  };
  await walk(p);
  return { bytes, files };
}

async function drain() {
  if (ST.running) return;
  ST.running = true;
  try {
    while (ST.queue.size) {
      const key = ST.queue.values().next().value as string;
      ST.queue.delete(key);
      ST.sizes.set(key, { ...(await measure(key.startsWith('L:') ? key.slice(2) : key, key.startsWith('L:'))), at: Date.now() });
    }
  } finally { ST.running = false; }
}

// ---- programs --------------------------------------------------------------------------------------------------------

/** a command on the server's PATH (what spawn would run) */
export function which(cmd: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of WIN ? ['.exe', '.cmd', '.bat', ''] : ['']) {
      const f = path.join(dir, cmd + ext);
      const st = statOf(f);
      if (st?.isFile() && (WIN || st.mode & 0o111)) return f;
    }
  }
  return null;
}

/** what a program prints for these arguments (both streams), kept until the program file changes (`fresh`: ask again);
 *  null when it fails */
async function output(exe: string, args: string[], timeout = 10_000, fresh = false): Promise<string | null> {
  const key = `${exe}\0${statOf(exe)?.mtimeMs ?? ''}\0${args.join('\0')}`;
  if (!fresh && ST.out.has(key)) return ST.out.get(key)!;
  const out = await new Promise<string | null>((ok) => {
    try {
      execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 4 << 20, env: process.env }, (err, stdout, stderr) => ok(err ? null : `${stdout}\n${stderr}`));
    } catch { ok(null); }
  });
  ST.out.set(key, out);
  return out;
}

// ---- environment variables: which file each came from --------------------------------------------------------------

interface EnvFile { label: string; file: string; vars: Map<string, string>; mtime: number; /** phantasma's or this project's own */ mine: boolean }

function envFiles(o: StatusOpts): EnvFile[] {
  const out: EnvFile[] = [];
  const add = (label: string, file: string, mine: boolean) => {
    const vars = readEnvFile(file);
    if (vars) out.push({ label, file, vars, mtime: statOf(file)?.mtimeMs ?? 0, mine });
  };
  add('phantasma/.env', path.join(o.root, '.env'), true);
  if (o.project) add(`${o.project.name}/.env`, path.join(o.project.dir, '.env'), true);
  return out; // another project's .env is that project's only (server/env.ts): never read here
}

const SHELL = 'the environment phantasma was started in';

interface EnvInfo { name: string; value?: string; set: boolean; source?: string; notes: string[]; warn: boolean }

/** a variable as the project of the page sees it (server/env.ts: the shell, else the project's .env, else phantasma/.env —
 *  the files are read again when they change, so no restart is needed) */
function envInfo(name: string, files: EnvFile[], _started: number): EnvInfo {
  const dir = files.find((f) => f.label !== 'phantasma/.env')?.file;
  const value = envVar(name, dir ? path.dirname(dir) : undefined);
  const src = envSource(name, dir ? path.dirname(dir) : undefined);
  const from = src === 'app' ? files.find((f) => f.label === 'phantasma/.env') : src === 'project' ? files.find((f) => f.label !== 'phantasma/.env') : undefined;
  const notes: string[] = [];
  let warn = false;
  for (const f of files.filter((x) => x.vars.has(name) && x !== from)) {
    if (f.vars.get(name) === value) continue;
    if (src === 'shell') { notes.push(`${f.label} sets another value, which is not used: ${SHELL} comes first`); warn = true; }
    else if (src === 'project') notes.push(`${f.label} sets another value: this project uses its own`);
  }
  const source = value === undefined ? undefined : from ? from.label : name === 'MV_ROOT' ? 'npm start' : SHELL;
  return { name, value, set: !!value, source, notes, warn };
}

const fingerprint = (v: string) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 8);
/** a secret, described: never its characters */
const secret = (v: string) => `${v.length} characters · fingerprint ${fingerprint(v)}`;

// ---- Python ----------------------------------------------------------------------------------------------------------

interface PyInfo { version: string; exe: string; mods: Record<string, string | null> }

/** the modules the editor's own `python` runs with: [module, distribution, what needs it, needed for every project] */
const PY_MODS: [string, string, string, boolean][] = [
  ['numpy', 'numpy', 'song analysis', true],
  ['scipy', 'scipy', 'song analysis', true],
  ['librosa', 'librosa', 'song analysis and key detection', true],
  ['torch', 'torch', 'word timing of lyrics', false],
  ['torchaudio', 'torchaudio', 'word timing of lyrics (MMS aligner)', false],
  ['demucs', 'demucs', 'the vocal stem for transcription', false],
];
const PY_SCRIPT = `import sys, json, importlib.util as u, importlib.metadata as md
def ver(n):
    try: return md.version(n)
    except Exception: return "?"
mods = {}
for m, d in ${JSON.stringify(PY_MODS.map(([m, d]) => [m, d]))}:
    try: mods[m] = ver(d) if u.find_spec(m) else None
    except Exception: mods[m] = None
print(json.dumps({"version": sys.version.split()[0], "exe": sys.executable, "mods": mods}))`;

async function systemPython(exe: string): Promise<PyInfo | null> {
  const key = `${exe}\0${statOf(exe)?.mtimeMs ?? ''}`;
  if (ST.py?.key === key && Date.now() - ST.py.at < 2 * 60_000) return ST.py.info;
  const info = await new Promise<PyInfo | null>((ok) => {
    execFile(exe, ['-c', PY_SCRIPT], { timeout: 15_000, windowsHide: true }, (err, stdout) => {
      try { ok(err ? null : JSON.parse(String(stdout).trim().split('\n').pop() ?? '')); } catch { ok(null); }
    });
  });
  ST.py = { key, at: Date.now(), info };
  return info;
}

/** the Python environments phantasma's features run in (in the phantasma folder) */
const VENVS: { name: string; use: string; pkgs: string[]; need: string[]; fix: string }[] = [
  { name: '.venv-flow', use: 'Optical flow (smooth slow motion, Smooth cut), the RAFT engine of Morph, motion tracking', pkgs: ['torch', 'torchvision', 'scipy', 'pillow', 'opencv-python-headless', 'opencv-python', 'numpy'], need: ['torch', 'torchvision'], fix: 'python3.12 -m venv .venv-flow && .venv-flow/bin/pip install torch torchvision scipy pillow opencv-python-headless' },
  { name: '.venv-face', use: 'Morph: suggested face points and their tracking (MediaPipe)', pkgs: ['mediapipe', 'numpy', 'opencv-python-headless'], need: ['mediapipe'], fix: 'python3.12 -m venv .venv-face && .venv-face/bin/pip install mediapipe numpy opencv-python-headless' },
  { name: '.venv-seg', use: 'Morph layers: masks, mattes, inpainting, depth and face parsing', pkgs: ['torch', 'torchvision', 'transformers', 'safetensors', 'opencv-python-headless', 'pillow', 'scipy', 'numpy'], need: ['torch', 'transformers'], fix: 'python3.12 -m venv .venv-seg && .venv-seg/bin/pip install torch torchvision transformers opencv-python-headless pillow numpy scipy safetensors' },
  { name: '.venv-ufm', use: 'Morph: flow between two different photos (the UFM engine)', pkgs: ['torch', 'torchvision', 'uniflowmatch', 'uniception', 'opencv-python-headless', 'scipy'], need: ['torch'], fix: 'git clone --recursive https://github.com/UniFlowMatch/UFM.git ~/.cache/mvgen/src/UFM && python3.12 -m venv .venv-ufm && .venv-ufm/bin/pip install torch torchvision opencv-python-headless numpy scipy && .venv-ufm/bin/pip install -e ~/.cache/mvgen/src/UFM/UniCeption -e ~/.cache/mvgen/src/UFM && git clone --depth 1 https://github.com/facebookresearch/dinov2.git ~/.cache/mvgen/src/dinov2' },
  { name: '.venv-track', use: 'Screen pin: follows a screen through camera footage (CoTracker3)', pkgs: ['torch', 'torchvision', 'cotracker', 'opencv-python-headless', 'scipy', 'numpy'], need: ['torch'], fix: 'python3.11 -m venv .venv-track && .venv-track/bin/pip install torch torchvision numpy opencv-python-headless scipy "git+https://github.com/facebookresearch/co-tracker.git"' },
  { name: '.venv-mflux', use: 'DreamLite Mobile pictures on this computer (MFLUX, Apple Silicon)', pkgs: ['mflux', 'mlx', 'torch', 'transformers'], need: ['mflux'], fix: 'uv venv .venv-mflux --python 3.12 && uv pip install --python .venv-mflux/bin/python "git+https://github.com/mflux-community/mflux"' },
  { name: '.venv-sdxl', use: 'SDXL-Turbo pictures on this computer', pkgs: ['torch', 'diffusers', 'transformers', 'accelerate', 'safetensors'], need: ['torch', 'diffusers'], fix: 'made by the first SDXL-Turbo picture (Plan → Generate), with uv' },
  { name: '.venv-kandinsky', use: 'Upscaling pictures on this computer (Kandinsky ImageSR 2.0)', pkgs: ['torch', 'diffusers', 'kandinsky-image-sr'], need: ['torch', 'kandinsky-image-sr'], fix: 'made by the first upscaled picture (Plan → Generate → Kandinsky ImageSR 2.0), with uv' },
];

const normPkg = (n: string) => n.toLowerCase().replace(/[-_.]+/g, '-');

/** an environment's folder: Settings → Machine → Python & models, else <phantasma>/.venv-<name> */
const venvPath = (root: string, name: string) => venvDir(root, name.replace(/^\.venv-/, '') as VenvName);
/** a path for a shell command: ~ for the home folder, unless it must be quoted (~ is not expanded inside quotes) */
const shellPath = (p: string) => (/[\s"'$`\\]/.test(p) ? `"${p.replace(/(["$`\\])/g, '\\$1')}"` : tilde(p));
/** a setup command with phantasma's model folder in it (the commands are written with ~/.cache/mvgen) */
const inCache = (cmd: string) => cmd.split('~/.cache/mvgen').join(shellPath(mvCache()));
/** an environment's setup command (run in the phantasma folder), naming the folder it is in when Settings moved it */
function venvFix(root: string, def: { name: string; fix: string }): string {
  const dir = venvPath(root, def.name);
  const fix = inCache(def.fix);
  return dir === path.join(root, def.name) ? fix : fix.split(def.name).join(shellPath(dir));
}

/** Settings → Machine → Python & models: each environment, where it is, whether its python is there, how to make it */
export function venvReport(root: string) {
  return VENVS.map((d) => {
    const v = venvOf(root, d.name, venvPath(root, d.name));
    return { key: d.name.replace(/^\.venv-/, ''), name: d.name, use: d.use, dir: tilde(v.dir), python: !!v.python, present: v.present, broken: !!v.broken, version: v.version ?? null, fix: venvFix(root, d) };
  });
}

interface Venv {
  name: string; dir: string; present: boolean;
  /** its python runs (the program it links to is there) */
  python?: string; broken?: boolean;
  version?: string; home?: string; madeAt?: string;
  pkgs: Map<string, string>; at?: number;
}

function venvOf(root: string, name: string, dir = path.join(root, name)): Venv {
  if (!isDir(dir)) return { name, dir, present: false, pkgs: new Map() };
  const cfg = new Map<string, string>();
  try {
    for (const line of fs.readFileSync(path.join(dir, 'pyvenv.cfg'), 'utf8').split(/\r?\n/)) {
      const m = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m) cfg.set(m[1], m[2]);
    }
  } catch { /* no pyvenv.cfg */ }
  const bins = [path.join(dir, 'bin', 'python'), path.join(dir, 'Scripts', 'python.exe')];
  const python = bins.find((f) => !!statOf(f)); // statSync follows the link: gone when the Python it was made from is
  const broken = !python && bins.some((f) => !!lstatOf(f));
  const sp = WIN ? path.join(dir, 'Lib', 'site-packages') : list(path.join(dir, 'lib')).filter((d) => /^python\d/.test(d)).map((d) => path.join(dir, 'lib', d, 'site-packages')).find(isDir);
  const pkgs = new Map<string, string>();
  for (const f of sp ? list(sp) : []) {
    const m = /^(.+?)-(\d[^-]*)\.dist-info$/.exec(f);
    if (m) pkgs.set(normPkg(m[1]), m[2]);
  }
  // made somewhere else (the folder was renamed or moved): python works, its pip and other scripts point at the old place
  const made = /-m venv\s+(?:--\S+\s+)*("?)(.+?)\1\s*$/.exec(cfg.get('command') ?? '')?.[2];
  const madeAt = made && path.resolve(made) !== path.resolve(dir) && fs.realpathSync.native(dir) !== path.resolve(made) ? made : undefined;
  return {
    name, dir, present: true, python, broken, version: cfg.get('version') ?? cfg.get('version_info'), home: cfg.get('home'), madeAt, pkgs,
    at: sp ? statOf(sp)?.mtimeMs : statOf(dir)?.mtimeMs,
  };
}

// ---- local AI models -------------------------------------------------------------------------------------------------

type Loc = { hf: string } | { ckpt: string | RegExp } | { torchRepo: string } | { mvgen: string } | { root: string; done?: string };

interface ModelDef { id: string; label: string; use: string; at: Loc[]; venv?: string; licence?: string; approx: string; fix: string }

// the sizes chosen in Settings → Machine → Python & models (as analyze/segworker.py and maps.py pick them)
const SAM: Record<string, string> = { large: '0.9 GB', 'base-plus': '0.32 GB', small: '0.18 GB', tiny: '0.16 GB' };
const MATTE: Record<string, string> = { base: '0.4 GB', small: '0.1 GB' };
const DEPTH: Record<string, [string, string, string]> = { small: ['Small', '0.1 GB', 'Apache-2.0'], base: ['Base', '0.4 GB', 'CC BY-NC 4.0'], large: ['Large', '1.3 GB', 'CC BY-NC 4.0'] };

/** the models phantasma would use now */
const models = (root: string): ModelDef[] => {
  const want = (k: SettingKey) => String(setting(k));
  const sam = SAM[want('models.sam')] ? want('models.sam') : 'large';
  const matte = want('models.matte') === 'small' ? 'small' : 'base';
  const [depth, depthGb, depthLic] = DEPTH[want('models.depth')] ?? DEPTH.base;
  return MODELS.map((d) =>
    d.id === 'sam2' ? { ...d, label: `SAM 2.1 hiera-${sam}`, at: [{ hf: `facebook/sam2.1-hiera-${sam}` }], approx: SAM[sam] }
      : d.id === 'vitmatte' ? { ...d, label: `ViTMatte ${matte}`, at: [{ hf: `hustvl/vitmatte-${matte}-composition-1k` }], approx: MATTE[matte] }
        : d.id === 'depth-anything' ? { ...d, label: `Depth Anything V2 ${depth}`, at: [{ hf: `depth-anything/Depth-Anything-V2-${depth}-hf` }], approx: depthGb, licence: depthLic }
          : d.id === 'ufm' ? { ...d, fix: venvFix(root, { name: '.venv-ufm', fix: d.fix }) }
            : d.id === 'lama' || d.id === 'face-landmarker' ? { ...d, fix: inCache(d.fix) }
              : d);
};

const MODELS: ModelDef[] = [
  { id: 'sdxl-turbo', label: 'SDXL-Turbo (fp16)', use: 'SDXL-Turbo pictures (Plan → Generate → SDXL-Turbo (Local))', at: [{ root: '.models/sdxl-turbo-fp16', done: '.complete' }], venv: '.venv-sdxl', licence: 'Stability AI non-commercial', approx: '6.9 GB', fix: 'downloaded by the first SDXL-Turbo picture' },
  { id: 'kandinsky-imagesr', label: 'Kandinsky ImageSR 2.0 (4B)', use: 'Upscaling pictures (Plan → Generate → Kandinsky ImageSR 2.0 (Local))', at: [{ root: '.models/kandinsky-imagesr-2.0', done: '.complete' }], venv: '.venv-kandinsky', licence: 'MIT', approx: '8.1 GB', fix: 'downloaded by the first upscaled picture' },
  { id: 'dreamlite', label: 'DreamLite Mobile', use: 'DreamLite pictures and picture edits (Plan → Generate → This machine)', at: [{ hf: 'carlofkl/DreamLite-mobile' }], venv: '.venv-mflux', licence: 'CC BY-NC 4.0', approx: '4.7 GB', fix: 'downloaded by the first DreamLite picture' },
  { id: 'depth-anything', label: 'Depth Anything V2 Base', use: 'Morph layers: which layer is in front (depth)', at: [{ hf: 'depth-anything/Depth-Anything-V2-Base-hf' }], venv: '.venv-seg', licence: 'CC BY-NC 4.0', approx: '0.4 GB', fix: 'downloaded the first time it is used' },
  { id: 'face-parsing', label: 'Face parsing (SegFormer)', use: 'Morph layers: face, hair and skin regions', at: [{ hf: 'jonathandinu/face-parsing' }], venv: '.venv-seg', approx: '0.34 GB', fix: 'downloaded the first time it is used' },
  { id: 'sam2', label: 'SAM 2.1 hiera-large', use: 'Morph layers: refines painted masks', at: [{ hf: 'facebook/sam2.1-hiera-large' }], venv: '.venv-seg', licence: 'Apache-2.0', approx: '0.9 GB', fix: 'downloaded the first time it is used' },
  { id: 'vitmatte', label: 'ViTMatte base', use: 'Morph layers: soft edges (mattes)', at: [{ hf: 'hustvl/vitmatte-base-composition-1k' }], venv: '.venv-seg', licence: 'Apache-2.0', approx: '0.4 GB', fix: 'downloaded the first time it is used' },
  { id: 'lama', label: 'LaMa (big-lama)', use: 'Morph layers: fills in what is behind a cut-out layer', at: [{ mvgen: 'big-lama.pt' }], venv: '.venv-seg', licence: 'Apache-2.0', approx: '0.2 GB', fix: 'curl -L --create-dirs -o ~/.cache/mvgen/big-lama.pt https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt' },
  { id: 'face-landmarker', label: 'MediaPipe face landmarker', use: 'Morph: suggested face points and their tracking', at: [{ mvgen: 'face_landmarker.task' }], venv: '.venv-face', licence: 'Apache-2.0', approx: '4 MB', fix: 'curl -L --create-dirs -o ~/.cache/mvgen/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' },
  { id: 'ufm', label: 'UFM Base (UniFlowMatch)', use: 'Morph: flow between two different photos (the UFM engine)', at: [{ mvgen: 'ufm-base-dinov2l' }, { hf: 'infinity1096/UFM-Base-DINOv2L-init' }, { hf: 'infinity1096/UFM-Refine' }, { mvgen: 'src' }], venv: '.venv-ufm', approx: '1.3 GB', fix: 'git clone --recursive https://github.com/UniFlowMatch/UFM.git ~/.cache/mvgen/src/UFM && python3.12 -m venv .venv-ufm && .venv-ufm/bin/pip install torch torchvision opencv-python-headless numpy scipy && .venv-ufm/bin/pip install -e ~/.cache/mvgen/src/UFM/UniCeption -e ~/.cache/mvgen/src/UFM && git clone --depth 1 https://github.com/facebookresearch/dinov2.git ~/.cache/mvgen/src/dinov2' },
  { id: 'raft', label: 'RAFT optical flow', use: 'Smooth slow motion, Smooth cut and the RAFT engine of Morph', at: [{ ckpt: /^raft_(large|small)_.*\.pth$/ }], venv: '.venv-flow', licence: 'BSD-3-Clause', approx: '21 MB a set of weights', fix: 'downloaded the first time it is used' },
  { id: 'cotracker', label: 'CoTracker3', use: 'Screen pin: follows a screen through camera footage', at: [{ ckpt: 'scaled_online.pth' }, { ckpt: 'scaled_offline.pth' }, { torchRepo: 'facebookresearch_co-tracker_main' }], venv: '.venv-track', licence: 'CC BY-NC 4.0', approx: '0.1 GB', fix: 'downloaded the first time a screen is tracked' },
  { id: 'mms-fa', label: 'MMS forced aligner (torchaudio)', use: 'Lyrics: the time of each sung word (Align)', at: [{ ckpt: 'model.pt' }], licence: 'CC BY-NC 4.0', approx: '1.2 GB', fix: 'downloaded the first time words are aligned (needs torchaudio in the editor’s python)' },
  { id: 'htdemucs', label: 'HT Demucs', use: 'Lyrics: separates the vocals before transcription', at: [{ ckpt: '955717e8-8726e21a.th' }], licence: 'MIT', approx: '80 MB', fix: 'downloaded the first time the vocals are isolated (needs demucs in the editor’s python)' },
];

interface Part { path: string; bytes: number | null; at?: number; incomplete?: boolean }

const hfDir = (repo: string) => path.join(hfHub(), `models--${repo.replace(/\//g, '--')}`);

/** where a model is on disk: every part found */
function partsOf(root: string, d: ModelDef): Part[] {
  const out: Part[] = [];
  for (const loc of d.at) {
    if ('hf' in loc) {
      const dir = hfDir(loc.hf);
      const snaps = list(path.join(dir, 'snapshots')).filter((s) => list(path.join(dir, 'snapshots', s)).length);
      if (!snaps.length) continue;
      const blobs = path.join(dir, 'blobs');
      out.push({
        path: dir, bytes: sizeOf(isDir(blobs) ? blobs : dir, true), incomplete: list(blobs).some((b) => b.endsWith('.incomplete')),
        at: newest([statOf(path.join(dir, 'refs', 'main'))?.mtimeMs, ...snaps.map((s) => statOf(path.join(dir, 'snapshots', s))?.mtimeMs)]),
      });
    } else if ('ckpt' in loc) {
      const names = typeof loc.ckpt === 'string' ? [loc.ckpt] : list(checkpoints()).filter((n) => (loc.ckpt as RegExp).test(n));
      for (const n of names) { const f = path.join(checkpoints(), n); const st = statOf(f); if (st?.isFile()) out.push({ path: f, bytes: sizeOf(f), at: st.mtimeMs }); }
    } else if ('torchRepo' in loc) {
      const f = path.join(torchHub(), loc.torchRepo);
      if (isDir(f)) out.push({ path: f, bytes: sizeOf(f), at: statOf(f)?.mtimeMs });
    } else if ('mvgen' in loc) {
      const f = path.join(mvCache(), loc.mvgen);
      const st = statOf(f);
      if (st) out.push({ path: f, bytes: sizeOf(f), at: st.mtimeMs });
    } else {
      const f = path.join(root, loc.root);
      if (!isDir(f) || !list(f).length) continue;
      out.push({ path: f, bytes: sizeOf(f), at: statOf(f)?.mtimeMs, incomplete: !!loc.done && !statOf(path.join(f, loc.done)) });
    }
  }
  return out;
}

// ---- the sections ----------------------------------------------------------------------------------------------------

const where = (p: string) =>
  p.startsWith(hfHub() + path.sep) ? 'Hugging Face cache' : p.startsWith(torchHub() + path.sep) ? 'Torch hub cache' : p.startsWith(mvCache() + path.sep) ? 'phantasma’s cache' : 'phantasma folder';

function modelSection(root: string, venvs: Map<string, Venv>, found: Map<string, Part[]>): StatusSection {
  const items: StatusItem[] = models(root).map((d) => {
    const parts = found.get(d.id) ?? [];
    const present = parts.length > 0;
    const incomplete = parts.some((p) => p.incomplete);
    const v = d.venv ? venvs.get(d.venv) : undefined;
    const bytes = present ? sum(parts.map((p) => p.bytes)) : undefined;
    const rows: StatusRow[] = [
      ...parts.map((p, i) => ({ k: i ? '' : 'Where', v: tilde(p.path), mono: true })),
      ...d.at.filter((l): l is { hf: string } => 'hf' in l).map((l) => ({ k: 'Model', v: `huggingface.co/${l.hf}`, mono: true })),
      ...(d.licence ? [{ k: 'Licence', v: d.licence }] : []),
      { k: 'Runs in', v: d.venv ? `${d.venv}${v?.present ? '' : ' (not set up)'}` : 'the editor’s python' },
      { k: 'Download', v: `≈ ${d.approx}` },
    ];
    return {
      id: `model-${d.id}`, label: d.label,
      state: present ? (incomplete ? 'warn' : 'ok') : 'optional',
      detail: present ? `${[...new Set(parts.map((p) => where(p.path)))].join(' + ')}${parts.length > 1 ? ` · ${plural(parts.length, parts.every((p) => statOf(p.path)?.isFile()) ? 'file' : 'part')}` : ''}` : `not downloaded · ≈ ${d.approx}`,
      use: d.use, bytes, at: newest(parts.map((p) => p.at)), path: parts[0] ? tilde(parts[0].path) : undefined,
      tags: d.licence ? [d.licence] : undefined,
      note: incomplete ? 'The download did not finish: it goes on the next time the model is used.'
        : present && d.venv && !v?.present ? `Downloaded, but ${d.venv}, which runs it, is not set up.` : undefined,
      fix: present ? undefined : d.fix,
      rows,
    } satisfies StatusItem;
  });
  return { id: 'models', label: 'AI models on this computer', hint: 'Weights that phantasma’s local features download once and keep. Most go to shared caches in your home folder, where other tools may use them too.', items };
}

/** Settings → Machine → Python & models: the models phantasma uses, downloaded or not, with their sizes (measuring:
 *  some sizes are still being measured: ask again), and where phantasma's own model folder is */
export function modelReport(root: string) {
  const rows = models(root).map((d) => {
    const parts = partsOf(root, d);
    return {
      id: d.id, label: d.label, use: d.use, licence: d.licence ?? null, approx: d.approx, venv: d.venv ?? null,
      present: parts.length > 0, incomplete: parts.some((p) => p.incomplete),
      bytes: parts.length ? sum(parts.map((p) => p.bytes)) : null, where: parts[0] ? tilde(parts[0].path) : null,
      fix: d.fix,
    };
  });
  const measuring = ST.running || ST.queue.size > 0;
  if (ST.queue.size) void drain();
  return { models: rows, measuring, cache: tilde(mvCache()), hf: tilde(hfHub()), torch: tilde(torchHub()) };
}

/** models in the shared caches that nothing in phantasma uses (downloaded by other tools, or by an older phantasma) */
function otherModels(claimed: Set<string>): StatusSection {
  const items: StatusItem[] = [];
  const add = (p: string, label: string, place: string, bytes: number | null) => items.push({
    id: `other-${p}`, label, state: 'unused', detail: place, path: tilde(p), bytes, at: statOf(p)?.mtimeMs,
    note: 'phantasma does not use it: delete it to free the space (another tool may still use it)',
  });
  // the cache's model, dataset and space folders (anything else there, as blobs/ or xet/, is a store their files link into)
  for (const n of list(hfHub())) {
    const p = path.join(hfHub(), n), m = /^(models|datasets|spaces)--(.+)$/.exec(n);
    if (!m || claimed.has(p) || !isDir(p)) continue;
    const blobs = path.join(p, 'blobs');
    add(p, m[2].replace('--', '/'), `Hugging Face cache${m[1] === 'models' ? '' : ` · ${m[1].slice(0, -1)}`}`, sizeOf(isDir(blobs) ? blobs : p, true));
  }
  for (const n of list(checkpoints())) { const p = path.join(checkpoints(), n); if (!n.startsWith('.') && !claimed.has(p)) add(p, n, 'Torch hub cache · checkpoints', sizeOf(p)); }
  for (const n of list(torchHub())) { const p = path.join(torchHub(), n); if (n !== 'checkpoints' && !n.startsWith('.') && !claimed.has(p) && isDir(p)) add(p, n, 'Torch hub cache · code', sizeOf(p)); }
  for (const n of list(mvCache())) { const p = path.join(mvCache(), n); if (!n.startsWith('.') && !n.startsWith('vtinterp-') && !claimed.has(p)) add(p, n, 'phantasma’s cache', sizeOf(p)); }
  return { id: 'other-models', label: 'Other models in the caches', hint: 'In the same caches, but phantasma never loads them. They only take space.', items };
}

function pythonSection(root: string, py: { exe: string | null; info: PyInfo | null }, venvs: Map<string, Venv>): StatusSection {
  const items: StatusItem[] = [];
  const { exe, info } = py;
  const lack = info ? PY_MODS.filter(([m]) => !info.mods[m]) : [];
  const core = lack.filter((x) => x[3]);
  items.push({
    id: 'py-system', label: 'python (the editor’s)',
    state: !exe ? 'missing' : !info ? 'warn' : core.length ? 'missing' : 'ok',
    detail: info ? `Python ${info.version} · ${tilde(info.exe)}` : exe ? `${tilde(exe)} does not run` : 'not on the PATH',
    use: 'Song analysis (beats, sections, energy), key detection, word timing of lyrics, the vocal stem',
    note: !exe ? 'No `python` on the PATH phantasma was started with: songs can’t be analysed.'
      : !info ? 'It did not answer: is it a working Python 3?'
        : core.length ? `${core.map((x) => x[0]).join(', ')} not installed: songs can’t be analysed.`
          : lack.length ? `Not installed: ${lack.map(([m, , what]) => `${m} (${what})`).join(', ')}.` : undefined,
    fix: !exe ? 'Install Python 3 with numpy, scipy and librosa, and start phantasma from a shell where `python` is it'
      : core.length ? `${info?.exe ?? exe} -m pip install numpy scipy librosa`
        : lack.some(([m]) => m === 'torchaudio' || m === 'demucs') ? `${info?.exe ?? exe} -m pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple` : undefined,
    path: info ? tilde(info.exe) : exe ? tilde(exe) : undefined,
    rows: info ? PY_MODS.map(([m, , what]) => ({ k: m, v: info.mods[m] ? `${info.mods[m]}` : `not installed — ${what}` })) : undefined,
  });
  for (const def of VENVS) {
    const v = venvs.get(def.name)!;
    if (!v.present) {
      items.push({ id: `venv-${def.name}`, label: def.name, state: 'optional', detail: 'not set up', use: def.use, fix: venvFix(root, def) });
      continue;
    }
    const lacking = def.need.filter((p) => !v.pkgs.has(normPkg(p)));
    const shown = def.pkgs.filter((p) => v.pkgs.has(normPkg(p)));
    items.push({
      id: `venv-${def.name}`, label: def.name,
      state: v.broken || !v.python ? 'warn' : lacking.length ? 'warn' : 'ok',
      detail: `Python ${v.version ?? '?'}${shown.length ? ` · ${shown.slice(0, 2).map((p) => `${p} ${v.pkgs.get(normPkg(p))}`).join(' · ')}` : ''}`,
      use: def.use, path: tilde(v.dir), bytes: sizeOf(v.dir), at: v.at,
      note: v.broken ? `Its Python is gone (${v.home ?? 'the one it was made from'}): make the environment again.`
        : !v.python ? 'It has no python program.'
          : lacking.length ? `${lacking.join(', ')} not installed in it.`
            : v.madeAt ? `Made at ${tilde(v.madeAt)}: python works, but its pip and other scripts still point there (use ${def.name}/bin/python -m pip).` : undefined,
      fix: v.broken || !v.python || lacking.length ? venvFix(root, def) : undefined,
      rows: [
        { k: 'Python', v: `${v.version ?? '?'}${v.home ? ` · from ${tilde(v.home)}` : ''}` },
        { k: 'Packages', v: plural(v.pkgs.size, 'package') },
        ...shown.map((p) => ({ k: p, v: v.pkgs.get(normPkg(p))! })),
        ...(v.madeAt ? [{ k: 'Made at', v: tilde(v.madeAt), mono: true }] : []),
      ],
    });
  }
  // environments beside them that nothing in phantasma runs
  for (const n of list(root).filter((n) => n.startsWith('.venv') && !VENVS.some((d) => d.name === n)).sort()) {
    const v = venvOf(root, n);
    if (!v.present) continue;
    const big = ['torch', 'tensorflow', 'jax', 'diffusers', 'transformers'].filter((p) => v.pkgs.has(p));
    items.push({
      id: `venv-${n}`, label: n, state: 'unused',
      detail: `Python ${v.version ?? '?'}${big.length ? ` · ${big.map((p) => `${p} ${v.pkgs.get(p)}`).join(' · ')}` : ''}`,
      path: tilde(v.dir), bytes: sizeOf(v.dir), at: v.at,
      note: 'Nothing in phantasma runs it: delete the folder to free its space.',
      rows: [{ k: 'Packages', v: plural(v.pkgs.size, 'package') }],
    });
  }
  return { id: 'python', label: 'Python', hint: 'The editor’s own `python` analyses songs; each local feature runs in an environment of its own in the phantasma folder.', items };
}

interface ProgDef { id: string; label: string; use: string; find: () => string | null; args?: string[]; parse?: RegExp; required?: boolean; fix: string; only?: NodeJS.Platform }

const installHint = (mac: string, win: string, linux: string) => (MAC ? mac : WIN ? win : linux);

/**
 * The program phantasma runs for a tool: what Settings → Machine → Tools says (a path; a bare name is looked up on the
 * PATH), else `find()` (the usual places, the PATH). `set`: the setting ('' = not set); exe null: not found.
 */
export function findProgram(id: string, find: () => string | null): { exe: string | null; set: string } {
  const set = (TOOLS as readonly string[]).includes(id) ? String(setting(`tool.${id}` as SettingKey) ?? '').trim() : '';
  if (!set) return { exe: find(), set };
  const p = set.replace(/^~(?=$|[\\/])/, HOME);
  return { exe: /[\\/]/.test(p) ? (statOf(p)?.isFile() ? path.resolve(p) : null) : which(p), set };
}

/** the python phantasma runs for song analysis, chroma and lyrics alignment */
const PYTHON_DEF: ProgDef = { id: 'python', label: 'Python', use: 'Song analysis (beats, sections, energy), key detection (chroma), word timing of lyrics, the vocal stem', find: () => which('python'), args: ['--version'], parse: /Python (\S+)/, required: true, fix: 'Install Python 3 with numpy, scipy and librosa, and start phantasma from a shell where `python` is it, or set its path here' };

function programDefs(): ProgDef[] {
  const uv = () => [path.join(HOME, '.local', 'bin', WIN ? 'uv.exe' : 'uv'), '/opt/homebrew/bin/uv', '/usr/local/bin/uv'].find((f) => !!statOf(f)) ?? which('uv');
  return [
    { id: 'ffmpeg', label: 'FFmpeg', use: 'Media scan, proxies and thumbnails, audio conversion, the sound of video clips', find: () => which('ffmpeg'), args: ['-version'], parse: /ffmpeg version (\S+)/, required: true, fix: installHint('brew install ffmpeg', 'winget install ffmpeg', 'sudo apt install ffmpeg') },
    { id: 'ffprobe', label: 'FFprobe', use: 'Reads the size, length and streams of media files', find: () => which('ffprobe'), args: ['-version'], parse: /ffprobe version (\S+)/, required: true, fix: installHint('brew install ffmpeg', 'winget install ffmpeg', 'sudo apt install ffmpeg') },
    { id: 'git', label: 'Git', use: 'Version control of projects (Settings → Version control)', find: () => which('git'), args: ['--version'], parse: /git version (\S+)/, fix: installHint('xcode-select --install', 'winget install Git.Git', 'sudo apt install git') },
    { id: 'git-annex', label: 'git-annex', use: 'Keeps big media out of a project’s git history', find: () => which('git-annex'), args: ['version', '--raw'], parse: /^\s*(\S+)/, fix: installHint('brew install git-annex', 'see git-annex.branchable.com/install/Windows', 'sudo apt install git-annex') },
    { id: 'uv', label: 'uv', use: 'Sets up the Python packages of SDXL-Turbo and Kandinsky ImageSR on first use', find: uv, args: ['--version'], parse: /uv (\S+)/, fix: installHint('curl -LsSf https://astral.sh/uv/install.sh | sh', 'winget install astral-sh.uv', 'curl -LsSf https://astral.sh/uv/install.sh | sh') },
    { id: 'blender', label: 'Blender', use: '3D stage: reads .blend files', find: findBlender, args: ['--version'], parse: /Blender (\d[^\r\n]*)/, fix: 'install Blender (blender.org), or set its program’s path in Settings → Machine → Tools' },
    { id: 'chrome', label: 'Google Chrome', use: 'HTML animations (captures their frames) and npm run render', find: findChrome, args: ['--version'], parse: /(\d+\.\d+[\d.]*)/, fix: 'install Google Chrome, or set a Chromium-based browser in Settings → Machine → Tools' },
    { id: 'clang', label: 'Xcode command line tools', use: 'Builds the VideoToolbox frame-interpolation helper (optical flow on macOS 15.4+)', only: 'darwin', fix: 'xcode-select --install', args: ['--version'], parse: /clang version (\S+)/,
      // never through xcrun: on a Mac without the tools it opens an install dialog
      find: () => { const d = statOf('/Library/Developer/CommandLineTools/usr/bin/clang') ? '/Library/Developer/CommandLineTools/usr/bin/clang' : null; return d ?? ['/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang'].find((f) => !!statOf(f)) ?? null; } },
  ];
}

async function programSection(): Promise<StatusSection> {
  const items: StatusItem[] = [{
    id: 'prog-node', label: 'Node.js', state: 'ok', detail: `${process.version} · ${tilde(process.execPath)}`, version: process.version,
    use: 'Runs phantasma', path: tilde(process.execPath), at: statOf(process.execPath)?.mtimeMs,
  }];
  const defs = programDefs().filter((d) => !d.only || d.only === process.platform);
  const found = await Promise.all(defs.map((d) => checkProgram(d)));
  for (const { d, exe, set, out, version } of found) {
    const rows: StatusRow[] = [];
    if (d.id === 'clang') {
      const helper = list(mvCache()).filter((n) => n.startsWith('vtinterp-')).map((n) => path.join(mvCache(), n)).sort((a, b) => (statOf(b)?.mtimeMs ?? 0) - (statOf(a)?.mtimeMs ?? 0))[0];
      rows.push({ k: 'Helper', v: helper ? `${tilde(helper)} · built ${new Date(statOf(helper)!.mtimeMs).toLocaleDateString()}` : 'not built yet (the first flow job on macOS 15.4+ builds it)', mono: !!helper });
    }
    if (set) rows.push({ k: 'Set in Settings', v: set, mono: true });
    items.push({
      id: `prog-${d.id}`, label: d.label,
      state: exe ? (out === null && d.args ? 'warn' : 'ok') : d.required ? 'missing' : 'optional',
      detail: exe ? `${version ?? 'version unknown'} · ${tilde(exe)}` : 'not found',
      version, use: d.use, path: exe ? tilde(exe) : undefined, at: exe ? statOf(exe)?.mtimeMs : undefined,
      note: set && !exe ? `Settings → Machine → Tools says ${set}, which is not there.`
        : exe && out === null && d.args ? 'Found, but it did not answer when asked for its version.' : !exe && d.required ? 'phantasma needs it.' : undefined,
      fix: exe ? undefined : d.fix,
      rows: rows.length ? rows : undefined,
    });
  }
  return { id: 'programs', label: 'Programs', hint: 'Set in Settings → Machine → Tools, else found on the PATH phantasma was started with, or where they are usually installed.', items };
}

/** a program found and asked for its version (`fresh`: asked again, not the answer kept) */
async function checkProgram(d: ProgDef, fresh = false) {
  const { exe, set } = findProgram(d.id, d.find);
  const out = exe && d.args ? await output(exe, d.args, 10_000, fresh) : null;
  return { d, exe, set, out, version: out ? d.parse?.exec(out)?.[1]?.trim() : undefined };
}

/** Settings → Machine → Tools: each program phantasma runs, what it would run now, its version (`only`: just that one,
 *  asked again) */
export async function toolReport(only?: string) {
  const defs = [...programDefs(), PYTHON_DEF].filter((d) => (TOOLS as readonly string[]).includes(d.id) && (!only || d.id === only));
  const res = await Promise.all(defs.map((d) => checkProgram(d, !!only)));
  return TOOLS.filter((id) => res.some((r) => r.d.id === id)).map((id) => {
    const { d, exe, set, out, version } = res.find((r) => r.d.id === id)!;
    return {
      id, label: d.label, use: d.use, set, exe: exe ? tilde(exe) : null, version: version ?? null,
      state: (exe ? (out === null && d.args ? 'warn' : 'ok') : d.required ? 'missing' : 'optional') as StatusState,
      note: set && !exe ? 'not there' : exe && out === null && d.args ? 'did not answer when asked for its version' : undefined,
      fix: exe ? undefined : d.fix,
    };
  });
}

function packageSection(root: string): StatusSection {
  const pkg = readJson(path.join(root, 'package.json')) ?? {};
  const items: StatusItem[] = [];
  for (const [deps, dev] of [[pkg.dependencies ?? {}, false], [pkg.devDependencies ?? {}, true]] as const) {
    for (const [name, want] of Object.entries(deps as Record<string, string>)) {
      const f = path.join(root, 'node_modules', name, 'package.json');
      const have = readJson(f)?.version as string | undefined;
      items.push({
        id: `npm-${name}`, label: name, state: have ? 'ok' : 'missing',
        detail: have ? `${have}${want.replace(/^[\^~]/, '') === have ? '' : ` · asks for ${want}`}` : `not installed · asks for ${want}`,
        version: have, at: have ? statOf(f)?.mtimeMs : undefined, tags: dev ? ['dev'] : undefined, quiet: !!have,
        fix: have ? undefined : 'npm install (in the phantasma folder)',
      });
    }
  }
  return { id: 'packages', label: 'Node packages', hint: 'What package.json asks for, as installed in node_modules.', items };
}

/** the environment variables phantasma reads: secrets first */
const KEYS: { name: string; use: string; hideUnset?: boolean }[] = [
  { name: 'ANTHROPIC_API_KEY', use: 'Claude: the Plan AI, the chats, text generations' },
  { name: 'ANTHROPIC_AUTH_TOKEN', use: 'Claude, with a token instead of an API key', hideUnset: true },
  { name: 'OPENAI_API_KEY', use: 'OpenAI: text and pictures, lyric transcription' },
  { name: 'APIMART_API_KEY', use: 'APIMart: text, picture and video models behind one key' },
  { name: 'ELEVENLABS_API_KEY', use: 'ElevenLabs: spoken lines and dialogue (Generate → Audio)' },
];
const SETTINGS: { name: string; use: string; def?: string; hideUnset?: boolean }[] = [
  { name: 'MV_CLAUDE_MODEL', use: 'The Claude model of the Plan AI, the chats and Claude text generations', def: 'claude-opus-5-5' },
  { name: 'OPENAI_MODELS', use: 'The OpenAI models in the model pickers (comma separated; the first is the default)', def: 'gpt-5' },
  { name: 'MV_OPENAI_MODEL', use: 'The older name of OPENAI_MODELS', hideUnset: true },
  { name: 'MV_TRANSCRIBE_MODEL', use: 'The OpenAI model that transcribes a song’s lyrics', def: 'whisper-1' },
  { name: 'ANTHROPIC_BASE_URL', use: 'Another address for the Anthropic API (a proxy)', def: 'https://api.anthropic.com', hideUnset: true },
  { name: 'OPENAI_BASE_URL', use: 'Another address for the OpenAI API (a proxy)', def: 'https://api.openai.com/v1', hideUnset: true },
  { name: 'APIMART_BASE_URL', use: 'Another address for APIMart', def: 'https://api.apimart.ai' },
  { name: 'BLENDER', use: '3D stage: the Blender program that reads .blend files', def: 'found where Blender is usually installed' },
  { name: 'MV_CHROME', use: 'The browser that runs HTML animations and npm run render', def: 'Google Chrome where it is usually installed' },
  { name: 'MV_HTML_PAGES', use: 'How many browser pages capture HTML animations at once', def: '3' },
  { name: 'PHANTASMA_HOME', use: 'Where your global skills live (its skills/ folder)', def: '~/.phantasma' },
  { name: 'HF_ENDPOINT', use: 'Where local model weights download from', def: 'https://huggingface.co' },
  { name: 'HF_HOME', use: 'The Hugging Face cache folder', def: '~/.cache/huggingface', hideUnset: true },
  { name: 'TORCH_HOME', use: 'The Torch hub cache folder', def: '~/.cache/torch', hideUnset: true },
  { name: 'MV_ROOT', use: 'The projects folder', def: 'the folder that holds the phantasma folder' },
  { name: 'MV_PORT', use: 'The port of the server', def: '5170' },
  { name: 'MV_HTTPS', use: '0 turns off the second, https door', def: 'on' },
  { name: 'MV_HTTPS_PORT', use: 'The port of the https door', def: 'the port + 1' },
];

function keySection(o: StatusOpts, files: EnvFile[], started: number): StatusSection {
  const items: StatusItem[] = [];
  for (const k of KEYS) {
    const i = envInfo(k.name, files, started);
    if (k.hideUnset && i.value === undefined && !i.notes.length) continue;
    items.push({
      id: `env-${k.name}`, label: k.name,
      state: i.warn ? 'warn' : i.set ? 'ok' : 'optional',
      detail: i.set ? `set · from ${i.source}` : i.value === '' ? `empty · in ${i.source}` : 'not set',
      use: k.use, note: i.notes.join(' · ') || undefined, tags: ['secret'],
      rows: [{ k: 'Value', v: i.set ? secret(i.value!) : '—' }, { k: 'From', v: i.source ?? '—' }],
    });
  }
  for (const s of SETTINGS) {
    const i = envInfo(s.name, files, started);
    if (s.hideUnset && i.value === undefined && !i.notes.length) continue;
    items.push({
      id: `env-${s.name}`, label: s.name, state: i.warn ? 'warn' : 'info',
      detail: i.set ? `${i.value} · from ${i.source}` : `default: ${s.def ?? '—'}`,
      use: s.use, note: i.notes.join(' · ') || undefined, quiet: !i.set && !i.notes.length,
    });
  }
  // the .env files: phantasma's, this project's, and other projects' that set something
  if (!files.some((f) => f.label === 'phantasma/.env')) {
    items.push({ id: 'envfile-phantasma', label: 'phantasma/.env', state: 'optional', detail: 'no such file', use: 'Keys and settings for every project', fix: 'cp .env.example .env (in the phantasma folder), fill in the keys, restart phantasma' });
  }
  for (const f of files) {
    items.push({
      id: `envfile-${f.label}`, label: f.label, state: 'info',
      detail: `${plural(f.vars.size, 'variable')} · saved ${new Date(f.mtime).toLocaleDateString()}`,
      use: f.label === 'phantasma/.env' ? 'Keys and settings for every project' : 'This project’s keys and settings: they replace phantasma/.env’s, for this project only',
      path: tilde(f.file), at: f.mtime,
      rows: [{ k: 'Sets', v: [...f.vars.keys()].join(', ') || '—', mono: true }],
    });
  }
  return { id: 'keys', label: 'Keys and settings', hint: 'Environment variables: the shell phantasma was started in, else this project’s .env, else phantasma/.env. A project’s .env is its own: other projects never see it. Changes are used at once. Keys are never shown: only where each comes from, its length and a fingerprint to tell keys apart.', items };
}

function aiSection(o: StatusOpts, files: EnvFile[], started: number, venvs: Map<string, Venv>, found: Map<string, Part[]>, uvFound: boolean): StatusSection {
  const env = (n: string) => envInfo(n, files, started);
  const items: StatusItem[] = [];
  const ak = env('ANTHROPIC_API_KEY'), at = env('ANTHROPIC_AUTH_TOKEN'), ok = env('OPENAI_API_KEY'), mk = env('APIMART_API_KEY');
  const a = ak.set ? ak : at.set ? at : null;
  const none = !a && !ok.set;
  const keyRow = (i: EnvInfo | null, name: string): StatusRow => ({ k: 'Key', v: i ? `${i.name} · ${secret(i.value!)} · from ${i.source}` : `${name}: not set` });
  items.push({
    id: 'ai-anthropic', label: 'Anthropic (Claude)', state: a ? 'ok' : 'optional', // the Plan AI and the chats are optional: no key is no fault
    detail: a ? `${defaultModel('claude')} · key from ${a.source}` : 'no key',
    use: 'The Plan AI on cards, the Plan, Lyrics and Script chats, and text generations', tags: ['cloud', 'paid'], online: !!a,
    note: a ? undefined : none ? 'No AI service for the Plan AI and the chats: set an Anthropic or an OpenAI key.' : 'No key: the Plan AI and the chats use OpenAI instead.',
    fix: a ? undefined : 'ANTHROPIC_API_KEY=… in phantasma/.env (console.anthropic.com → API keys) (or the project’s .env)',
    rows: [keyRow(a, 'ANTHROPIC_API_KEY'), { k: 'Model', v: defaultModel('claude') }, ...(envVar('ANTHROPIC_BASE_URL') ? [{ k: 'Address', v: envVar('ANTHROPIC_BASE_URL')!, mono: true }] : [])],
  });
  const models = openaiModels(), tr = setting('ai.transcribeModel') || 'whisper-1';
  items.push({
    id: 'ai-openai', label: 'OpenAI', state: ok.set ? 'ok' : 'optional',
    detail: ok.set ? `${models[0]}${models.length > 1 ? ` + ${models.length - 1} more` : ''} · transcription ${tr} · key from ${ok.source}` : 'no key',
    use: 'Text and pictures (Plan → Generate), the chats when Claude has no key, and transcribing a song’s lyrics', tags: ['cloud', 'paid'], online: ok.set,
    note: ok.set ? undefined : `No key: lyric transcription and OpenAI pictures are off${none ? ', and so are the Plan AI and the chats' : ''}.`,
    fix: ok.set ? undefined : 'OPENAI_API_KEY=… in phantasma/.env (platform.openai.com/api-keys) (or the project’s .env)',
    rows: [keyRow(ok.set ? ok : null, 'OPENAI_API_KEY'), { k: 'Models', v: models.join(', ') }, { k: 'Transcription', v: tr }, ...(envVar('OPENAI_BASE_URL') ? [{ k: 'Address', v: envVar('OPENAI_BASE_URL')!, mono: true }] : [])],
  });
  items.push({
    id: 'ai-apimart', label: 'APIMart', state: mk.set ? 'ok' : 'optional',
    detail: mk.set ? `text, pictures and video · key from ${mk.source}` : 'no key',
    use: 'Text, picture and video models of many makers behind one key (Plan → Generate)', tags: ['cloud', 'paid'], online: mk.set,
    fix: mk.set ? undefined : 'APIMART_API_KEY=… in phantasma/.env (apimart.ai/keys) (or the project’s .env)',
    rows: [keyRow(mk.set ? mk : null, 'APIMART_API_KEY'), { k: 'Address', v: envVar('APIMART_BASE_URL') || 'https://api.apimart.ai', mono: true }],
  });
  // the picture models on this computer
  const silicon = MAC && process.arch === 'arm64';
  const mf = venvs.get('.venv-mflux')!, dl = found.get('dreamlite') ?? [];
  const mfOk = !!mf.python && mf.pkgs.has('mflux');
  items.push({
    id: 'ai-dreamlite', label: 'DreamLite Mobile (this machine)',
    state: !silicon ? 'optional' : mfOk ? 'ok' : mf.present ? 'warn' : 'optional',
    detail: !silicon ? 'needs a Mac with Apple Silicon' : mfOk ? (dl.length ? 'set up · weights downloaded' : 'set up · the first picture downloads the weights (≈ 4.7 GB)') : mf.present ? '.venv-mflux has no mflux' : 'not set up',
    use: 'Pictures and picture edits on this computer, free (Plan → Generate → This machine)', tags: ['local', 'free', 'CC BY-NC 4.0'],
    note: silicon && !mf.present ? 'Needs .venv-mflux (see Python below).' : undefined,
    fix: silicon && !mfOk ? venvFix(o.root, VENVS.find((v) => v.name === '.venv-mflux')!) : undefined,
  });
  const sx = venvs.get('.venv-sdxl')!, sw = found.get('sdxl-turbo') ?? [];
  const sxReady = !!sx.python && sw.length > 0 && !sw.some((p) => p.incomplete);
  items.push({
    id: 'ai-sdxl', label: 'SDXL-Turbo (this machine)', state: sxReady ? 'ok' : 'optional',
    detail: sxReady ? 'packages and weights installed' : `the first picture ${sx.python ? '' : 'sets up its packages and '}downloads the weights (≈ 6.9 GB)`,
    use: 'Pictures on this computer, free (Plan → Generate → SDXL-Turbo (Local))', tags: ['local', 'free'],
    note: !sx.python && !uvFound ? 'Setting up its packages needs uv (see Programs).' : undefined,
  });
  const kv = venvs.get('.venv-kandinsky')!, kw = found.get('kandinsky-imagesr') ?? [];
  const kReady = !!kv.python && kw.length > 0 && !kw.some((p) => p.incomplete);
  items.push({
    id: 'ai-kandinsky', label: 'Kandinsky ImageSR 2.0 (this machine)', state: kReady ? 'ok' : 'optional',
    detail: kReady ? 'packages and weights installed' : `the first picture ${kv.python ? '' : 'sets up its packages and '}downloads the weights (≈ 8.1 GB)`,
    use: 'Upscales pictures on this computer, free (Plan → Generate → Kandinsky ImageSR 2.0 (Local))', tags: ['local', 'free', 'MIT'],
    note: !kv.python && !uvFound ? 'Setting up its packages needs uv (see Programs).' : undefined,
  });
  const ext = extensionConnected();
  items.push({
    id: 'ai-chatgpt', label: 'ChatGPT (Chrome extension)', state: ext ? 'ok' : 'optional',
    detail: ext ? 'extension connected' : 'extension not connected: load the chrome folder in chrome://extensions',
    use: 'Pictures in your own ChatGPT tab (Plan → Generate → ChatGPT (Extension))', tags: ['your ChatGPT plan'],
  });
  if (o.agents) {
    const pages = o.agents().pages;
    items.push({
      id: 'ai-mcp', label: 'Outside agents (MCP)', state: 'info',
      detail: pages.length ? `${plural(pages.length, 'editor')} open for agents${pages.find((p) => p.target) ? ` · /mcp acts on “${pages.find((p) => p.target)!.project}”` : ''}` : 'no editor open: agents work only while a project is open',
      use: 'Claude Code, Codex, Cursor and other MCP agents work in the editor with you (Settings → MCP)',
      rows: [{ k: 'Address', v: '/mcp (the editor used last) · /p/<project>/mcp (that project)', mono: true }],
    });
  }
  return { id: 'ai', label: 'AI services', hint: 'Where text, pictures, video and transcription come from. “Check online” asks each service whether its key is accepted.', items };
}

function diskSection(o: StatusOpts, found: Map<string, Part[]>): StatusSection {
  const items: StatusItem[] = [];
  const add = (id: string, label: string, p: string, use: string, note?: string, bytes?: number | null) => {
    const there = !!statOf(p);
    items.push({ id: `disk-${id}`, label, state: there ? 'info' : 'optional', detail: there ? tilde(p) : `${tilde(p)} · not there`, path: tilde(p), bytes: there ? bytes ?? sizeOf(p) : undefined, use, note });
  };
  // every environment in the phantasma folder, also those nothing uses
  const present = list(o.root).filter((n) => n.startsWith('.venv') && isDir(path.join(o.root, n)));
  items.push({ id: 'disk-venvs', label: 'Python environments', state: present.length ? 'info' : 'optional', detail: `${plural(present.length, 'environment')} in the phantasma folder`, bytes: sum(present.map((n) => sizeOf(path.join(o.root, n)))), use: 'The .venv-* folders (see Python)' });
  add('models', 'phantasma’s model folder', path.join(o.root, '.models'), 'Weights phantasma downloads itself (SDXL-Turbo, Kandinsky ImageSR)');
  const hfMine = sum([...found.values()].flat().filter((p) => p.path.startsWith(hfHub() + path.sep)).map((p) => p.bytes));
  add('hf', 'Hugging Face cache', hfHub(), 'Shared by every tool that downloads from Hugging Face', hfMine ? `phantasma’s models take ${bytesLabel(hfMine)} of it.` : undefined);
  add('torch', 'Torch hub cache', torchHub(), 'Shared by every tool that uses torch.hub (RAFT, CoTracker3, the MMS aligner, Demucs)');
  add('mvgen', 'phantasma’s cache', mvCache(), 'Models fetched by hand, the UFM code, the VideoToolbox helper');
  add('node', 'Node packages', path.join(o.root, 'node_modules'), 'node_modules in the phantasma folder');
  add('skills', 'Global skills', path.join(phantasmaHome(), 'skills'), 'Your skills for every project');
  return { id: 'disk', label: 'Space outside the projects', hint: 'What phantasma keeps on this computer besides the project folders.', items };
}

// ---- the editor itself, and the machine ------------------------------------------------------------------------------

async function gitInfo(root: string, version: string): Promise<EditorStatus['editor']['commit']> {
  if (ST.git && Date.now() - ST.git.at < 30_000) return ST.git.commit;
  const git = findProgram('git', () => which('git')).exe;
  const run = (args: string[]) => new Promise<string | null>((ok) => {
    if (!git) return ok(null);
    execFile(git, ['-C', root, ...args], { timeout: 10_000, windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => ok(err ? null : String(out)));
  });
  let commit: EditorStatus['editor']['commit'];
  const head = await run(['log', '-1', '--format=%h%x00%ct%x00%s']);
  if (head) {
    const [hash, ct, subject] = head.trim().split('\0');
    const [branch, status, release] = await Promise.all([
      run(['rev-parse', '--abbrev-ref', 'HEAD']),
      run(['status', '--porcelain=v1']),
      run(['log', '-1', '--format=%H', '-S', `"version": "${version}"`, '--', 'package.json']),
    ]);
    const since = release?.trim() ? Number((await run(['rev-list', '--count', `${release.trim()}..HEAD`]))?.trim() ?? 0) : 0;
    commit = { hash, date: Number(ct) * 1000, subject, branch: branch?.trim() ?? '', changed: status ? status.split('\n').filter(Boolean).length : 0, since };
  }
  ST.git = { at: Date.now(), commit };
  return commit;
}

async function systemRows(o: StatusOpts, started: number): Promise<StatusRow[]> {
  const cpus = os.cpus();
  const osName = MAC ? `macOS ${(await output('/usr/bin/sw_vers', ['-productVersion']))?.trim() ?? os.release()}` : WIN ? `${os.version()} (${os.release()})` : `${os.type()} ${os.release()}`;
  const disk = (p: string) => { try { const s = fs.statfsSync(p); return `${bytesLabel(s.bavail * s.bsize)} free of ${bytesLabel(s.blocks * s.bsize)}`; } catch { return '—'; } };
  const sameDisk = statOf(o.root)?.dev === statOf(o.base)?.dev;
  const skills = path.join(phantasmaHome(), 'skills');
  const running = jobs.all().filter((j) => j.state === 'running' || j.state === 'queued');
  const up = Math.round((Date.now() - started) / 60_000);
  return [
    { k: 'System', v: `${osName} · ${process.arch}` },
    { k: 'Processor', v: `${cpus[0]?.model?.trim() ?? '?'} · ${plural(cpus.length, 'core')}` },
    { k: 'Memory', v: `${Math.round(os.totalmem() / 2 ** 30)} GB` },
    { k: sameDisk ? 'Disk' : 'Disk (phantasma)', v: disk(o.root) },
    ...(sameDisk ? [] : [{ k: 'Disk (projects)', v: disk(o.base) }]),
    { k: 'Server', v: `started ${new Date(started).toLocaleString()} · up ${up < 60 ? `${up} min` : up < 1440 ? `${Math.floor(up / 60)} h ${up % 60} min` : `${Math.floor(up / 1440)} d ${Math.floor((up % 1440) / 60)} h`} · Node ${process.version}` },
    { k: 'phantasma folder', v: o.root, mono: true },
    { k: 'Projects folder', v: `${o.base}${o.projectCount ? ` · ${plural(o.projectCount(), 'project')}` : ''}`, mono: true },
    { k: 'Global skills', v: `${tilde(skills)} · ${plural(list(skills).filter((n) => isDir(path.join(skills, n))).length, 'skill')}`, mono: true },
    { k: 'Background jobs', v: running.length ? `${running.filter((j) => j.state === 'running').length} running · ${running.filter((j) => j.state === 'queued').length} waiting` : 'none' },
  ];
}

export async function editorStatus(o: StatusOpts): Promise<EditorStatus> {
  const t0 = Date.now();
  const started = Math.round(Date.now() - process.uptime() * 1000);
  const pkg = readJson(path.join(o.root, 'package.json')) ?? {};
  const version = String(pkg.version ?? '?');
  let released: string | undefined, title: string | undefined;
  try {
    const m = new RegExp(`^## ${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · (\\d{4}-\\d{2}-\\d{2})(?: · (.+))?$`, 'm').exec(fs.readFileSync(path.join(o.root, 'CHANGELOG.md'), 'utf8'));
    released = m?.[1]; title = m?.[2]?.trim();
  } catch { /* no changelog */ }

  const files = envFiles(o);
  const venvs = new Map([...VENVS.map((d) => d.name)].map((n) => [n, venvOf(o.root, n, venvPath(o.root, n))]));
  const found = new Map(models(o.root).map((d) => [d.id, partsOf(o.root, d)]));
  const claimed = new Set<string>([...found.values()].flat().map((p) => p.path));
  // the model folders of the caches that phantasma would use, also when not downloaded yet (so they never count as "other")
  for (const d of models(o.root)) for (const l of d.at) if ('hf' in l) claimed.add(hfDir(l.hf));
  claimed.add(path.join(mvCache(), 'src'));

  const pyExe = findProgram('python', PYTHON_DEF.find).exe;
  const [commit, py, programs, system] = await Promise.all([
    gitInfo(o.root, version),
    pyExe ? systemPython(pyExe) : Promise.resolve(null),
    programSection(),
    systemRows(o, started),
  ]);
  const uvFound = programs.items.some((i) => i.id === 'prog-uv' && i.state === 'ok');

  const sections: StatusSection[] = [
    aiSection(o, files, started, venvs, found, uvFound),
    keySection(o, files, started),
    modelSection(o.root, venvs, found),
    pythonSection(o.root, { exe: pyExe, info: py }, venvs),
    programs,
    packageSection(o.root),
    diskSection(o, found),
    otherModels(claimed),
  ];
  const measuring = ST.running || ST.queue.size > 0;
  if (ST.queue.size) void drain();
  return {
    at: Date.now(), ms: Date.now() - t0, measuring,
    editor: {
      name: String(pkg.name ?? 'phantasma'), version, released, title, commit,
      node: process.version, started, root: o.root, projects: o.base, project: o.project?.name,
    },
    system,
    sections,
  };
}

// ---- online checks: only when asked ----------------------------------------------------------------------------------

const why = (e: any): string => {
  const s = e?.status;
  if (s === 401 || s === 403) return `key rejected (${s})`;
  if (s === 429) return 'the key works, but the service is limiting requests (429)';
  const msg = String(e?.error?.error?.message ?? e?.message ?? e).replace(/\s+/g, ' ');
  return (s ? `${s}: ` : '') + (msg.length > 200 ? msg.slice(0, 200) + '…' : msg);
};

export async function onlineChecks(root: string): Promise<StatusOnline> {
  const checks: Record<string, OnlineCheck> = {};
  const opts = { timeout: 15_000, maxRetries: 0 };
  const tasks: Promise<void>[] = [];
  if (envVar('ANTHROPIC_API_KEY') || envVar('ANTHROPIC_AUTH_TOKEN')) tasks.push((async () => {
    const model = defaultModel('claude');
    try {
      await getAnthropic().models.retrieve(model, {}, opts);
      checks['ai-anthropic'] = { ok: true, text: `key accepted · ${model} is there` };
    } catch (e: any) {
      checks['ai-anthropic'] = { ok: false, text: e?.status === 404 ? `key accepted, but there is no model “${model}” (Settings → AI → Models)` : why(e) };
    }
  })());
  if (envVar('OPENAI_API_KEY')) tasks.push((async () => {
    const ids = [...new Set([openaiModels()[0], setting('ai.transcribeModel') || 'whisper-1'])];
    const errs = await Promise.all(ids.map((id) => getOpenAI().models.retrieve(id, opts).then(() => null, (e: any) => e)));
    const hard = errs.find((e) => e && e.status !== 404);
    const gone = ids.filter((_, i) => errs[i]?.status === 404);
    checks['ai-openai'] = hard ? { ok: false, text: why(hard) }
      : gone.length ? { ok: false, text: `key accepted, but no model ${gone.map((m) => `“${m}”`).join(', ')}` }
        : { ok: true, text: `key accepted · ${ids.join(', ')} there` };
  })());
  if (envVar('APIMART_API_KEY')) tasks.push((async () => {
    const g = createApimart({
      id: 'apimart', label: 'APIMart', project: root, base: envVar('APIMART_BASE_URL') || 'https://api.apimart.ai',
      key: () => envVar('APIMART_API_KEY'), fetch: (...a) => fetch(...a), paid: true, why: '', pollMs: () => 2000,
    });
    try { checks['ai-apimart'] = { ok: true, text: `key accepted · ${(await g.balance!()) ?? 'balance unknown'}` }; }
    catch (e: any) { checks['ai-apimart'] = { ok: false, text: why(e) }; }
  })());
  await Promise.all(tasks);
  ST.online = { at: Date.now(), checks };
  return ST.online;
}

// ---- HTTP ------------------------------------------------------------------------------------------------------------

/** answers …/api/status and …/api/status/online; false for any other path */
export async function statusHttp(req: any, res: any, u: URL, o: StatusOpts, send: Send): Promise<boolean> {
  const m = /\/api\/status(\/online)?$/.exec(u.pathname);
  if (!m) return false;
  if (req.method !== 'GET') { send(res, 405, { error: 'GET only' }); return true; }
  if (m[1]) {
    send(res, 200, u.searchParams.has('cached') ? (ST.online ?? { at: 0, checks: {} }) : await onlineChecks(o.root));
    return true;
  }
  if (u.searchParams.has('refresh')) {
    for (const e of ST.sizes.values()) e.at = 0; // measured again, the old sizes shown meanwhile
    ST.out.clear();
    ST.py = undefined;
    ST.git = undefined;
  }
  send(res, 200, await editorStatus(o));
  return true;
}
