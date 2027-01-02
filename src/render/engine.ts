// The renderer: a project (or one of its compositions) at a frame, onto a canvas. The editor's preview, its frame cache
// and the export all draw with this, so what the editor shows is what the export writes.
//
//   const e = new Engine();               // its own WebGL2 compositor and decode workers
//   e.setScene({ project, media, … });   // whenever the project / settings change
//   await e.render(frame);                // e.canvas has the frame (stage × scale)
//
// A frame is drawn only once everything it shows is loaded — the song's analysis, fonts, shaders, pictures, and the
// decoded footage frames of every clip at that moment — and then in one go, so it is always one whole moment.
import { faceRefs } from '../gen/faces';
import { preloadMorphs, rigIdOf } from '../gen/morph';
import { bgRefs } from '../gen/bgfade';
import { configureAssets, preloadImages } from '../gen/assets';
import { isShaderId, preloadShaders, watchShaders } from '../gen/userShaders';
import { isRigId, preloadRigs, watchRigs } from '../gen/rig';
import { preloadScenes } from '../gen/scene3d';
import { htmlBitmap, htmlFrameError, isHtmlId, preloadHtml, setHtmlFrames, watchHtml } from '../gen/htmlGen';
import { isScriptId, preloadScripts, scriptParamKey, watchScripts } from '../gen/scriptGen';
import { preloadScreens } from '../gen/screenData';
import { preloadTracks } from '../gen/trackData';
import { SYSTEM_FONTS } from '../gen/shapes';
import { loadAnalysis, type AudioData } from '../core/audio';
import { tracked } from '../core/loading';
import { analysisDir, feedsVideo, songFile } from '../core/daw';
import { effectsOf } from '../core/effects';
import { evalParams, parseColor } from '../core/params';
import { Tempo } from '../core/tempo';
import { allLayers, auditionOf, normalizeProject, shiftLyrics } from '../core/timeline';
import { withPrerenders } from '../core/precomp';
import { SETTINGS } from '../core/settings';
import { isShaderTrans, transParams, transWindows } from '../core/transitions';
import type { Comp, Layer, MediaItem, Project } from '../core/types';
import { CAM_IDENTITY, CAMERA_PARAMS, cameraState, type CamState } from '../comp/common';
import type { KeyView } from '../comp/chromaKey';
import type { Env } from '../comp/draw';
import { screenEffects } from '../comp/effects/screen';
import { trackEffects } from '../comp/effects/track';
import { Compositor, type AnyCanvas } from './gl';
import { absolute, collectNeeds, drawStack, needKey, type Need } from './frame';
import { FrameService } from './video/frames';
import { image, imageError } from './images';
import { collecting } from './problems';
import { outputOf } from '../core/output';

export interface Scene {
  project: Project;
  media: MediaItem[];
  /** draw this composition on its own instead of the main one (the editor while a comp is open) */
  comp?: string | null;
  /** a project path as a url (relative to the page: /p/<name>/) */
  asset?: (p: string) => string;
  /** low-res proxies for footage */
  useProxies?: boolean;
  /** output size: stage × scale */
  scale?: number;
  /** generator, transition and morph canvases: stage × genScale (default: scale) */
  genScale?: number;
  /** mask canvases: stage × maskScale */
  maskScale?: number;
  /**
   * when the DAW mix is the song: its version (cache-buster for the analysis), or null while there is no mix yet
   * (silent). Unset = the files as they are.
   */
  mixVersion?: string | null;
  /** editor: one clip as what goes into one of its key effects (picking the colour), or that key's matte */
  keyView?: KeyView | null;
  /** editor: this clip of the composition alone (isolation) */
  solo?: string | null;
  /** export: anything missing or failing stops the render instead of drawing without it */
  strict?: boolean;
  /** editor: reload shader / skeleton files when they change on disk */
  watch?: boolean;
}

export class RenderError extends Error {}

const defaultAsset = (p: string) => (/^https?:\/\//.test(p) ? p : p.split('/').map(encodeURIComponent).join('/'));

interface Derived {
  scene: Scene;
  project: Project;
  media: Map<string, MediaItem>;
  sub?: Comp;
  /** a comp drawn on its own plays the song from its audition point */
  off: number;
  asset: (p: string) => string;
  /** scene-level loading (analysis, fonts, shaders, pictures, …), with what went wrong */
  ready: Promise<string[]>;
  audio: AudioData | null;
  tempo: Tempo;
  bg: [number, number, number, number];
}

const loadedFonts = new Map<string, Promise<void>>();
/** a Google font (with its weights) into the page, resolved once usable */
export function loadFont(family: string): Promise<void> {
  let p = loadedFonts.get(family);
  if (p) return p;
  p = new Promise<void>((resolve) => {
    const fam = encodeURIComponent(family).replace(/%20/g, '+');
    const add = (href: string, onerror?: () => void) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      l.onload = () => Promise.all(['300', '400', '700', '900'].map((w) => document.fonts.load(`${w} 40px "${family}"`).catch(() => null))).then(() => resolve());
      l.onerror = onerror ?? (() => resolve());
      document.head.appendChild(l);
    };
    add(`https://fonts.googleapis.com/css2?family=${fam}:wght@300;400;700;900&display=block`, () =>
      add(`https://fonts.googleapis.com/css2?family=${fam}&display=block`),
    );
  });
  loadedFonts.set(family, p);
  tracked('fonts', p);
  return p;
}

/** the fonts text clips use */
function fontsOf(p: Project): string[] {
  const s = new Set<string>();
  const scan = (gen: string | undefined, params: Layer['params']) => {
    if ((gen === 'text' || gen === 'lyrics' || gen === 'dialogue') && typeof params.font === 'string' && !SYSTEM_FONTS.has(params.font)) s.add(params.font);
  };
  for (const l of allLayers(p)) {
    scan(l.gen, l.params);
    l.masks.forEach((m) => scan(m.gen, m.params));
  }
  return [...s].sort();
}

/** the pictures of two image clips (morph) */
function picturesOf(a: Layer, b: Layer, media: Map<string, MediaItem>): [string, string] | null {
  if (a.kind !== 'image' || b.kind !== 'image' || !a.media || !b.media) return null;
  const ma = media.get(a.media), mb = media.get(b.media);
  return ma && mb ? [ma.src, mb.src] : null;
}

/** shaders, skeletons, morphs, pictures and motion tracks the generators / effects / transitions use */
async function loadGenAssets(project: Project, media: Map<string, MediaItem>): Promise<string[]> {
  const uses = allLayers(project).flatMap((l) => [{ gen: l.gen, params: l.params as Record<string, unknown> }, ...l.masks.map((m) => ({ gen: m.gen, params: m.params as Record<string, unknown> })),
    ...effectsOf(l).filter((e) => e.enabled).map((e) => ({ gen: e.type as string | undefined, params: e.params as Record<string, unknown> })),
    ...(isShaderTrans(l.trans?.type) ? [{ gen: l.trans!.type as string | undefined, params: (l.trans!.params ?? {}) as Record<string, unknown> }] : [])])
    .filter((u) => u.gen === 'image' || u.gen === 'mesh' || u.gen === 'faces' || u.gen === 'bgfade' || u.gen === 'scene3d' || isHtmlId(u.gen) || isShaderId(u.gen) || isRigId(u.gen) || isScriptId(u.gen));
  const morphs = [project, ...(project.comps ?? [])].flatMap((c) => [...transWindows(c.layers).values()]
    .filter((w) => w.tr.type === 'morph').flatMap((w) => { const s = picturesOf(w.from, w.to, media); return s ? [{ rig: rigIdOf(transParams(w.tr), s[0], s[1]), a: s[0], b: s[1] }] : []; }));
  const tracks = allLayers(project).flatMap((l) => trackEffects(l).map((e) => String(e.params.data ?? ''))).filter(Boolean);
  const screens = allLayers(project).flatMap((l) => screenEffects(l).map((e) => String(e.params.data ?? ''))).filter(Boolean);
  if (!uses.length && !morphs.length && !tracks.length && !screens.length) return [];
  const [shaderProblems, rigProblems, scripts, sceneProblems, htmlProblems] = await Promise.all([
    preloadShaders(uses), preloadRigs(uses), preloadScripts(uses), preloadScenes(uses), preloadHtml(uses), preloadMorphs(morphs).then(() => []),
    preloadImages([...uses.filter((u) => u.gen === 'image' || u.gen === 'mesh').map((u) => String(u.params.src ?? '')).filter((r) => !r.startsWith('layer:')), ...uses.filter((u) => u.gen === 'faces').flatMap((u) => faceRefs(u.params)), ...uses.filter((u) => u.gen === 'bgfade').flatMap((u) => bgRefs(u.params))]),
    preloadTracks(tracks), preloadScreens(screens),
  ]);
  await Promise.all(scripts.fonts.map(loadFont)); // (the fonts a script's own params and header ask for, known once it is loaded)
  return [...shaderProblems, ...rigProblems, ...scripts.problems, ...sceneProblems, ...htmlProblems];
}

/** a key for what the scene-level loading depends on (a change starts it again) */
function assetsKey(p: Project, mixVersion: string | null | undefined): string {
  const uses = allLayers(p).map((l) => [l.gen, l.trans?.type, l.masks.map((m) => m.gen), effectsOf(l).map((e) => e.type), l.gen === 'image' || l.gen === 'mesh' || l.gen === 'faces' || l.gen === 'bgfade' ? l.params : l.gen === 'scene3d' ? l.params.file : 0,
    Object.entries(l.params).filter(([k]) => k.startsWith('tex_')), isScriptId(l.gen) ? scriptParamKey(l.params) : 0, trackEffects(l).map((e) => e.params.data), screenEffects(l).map((e) => e.params.data)]);
  return JSON.stringify([uses, fontsOf(p), analysisDir(p), songFile(p), mixVersion, (p.comps ?? []).map((c) => c.id)]);
}

export class Engine {
  readonly gl: Compositor;
  readonly frames: FrameService;
  private d: Derived | null = null;
  private loadKey = '';
  private busy: Promise<unknown> = Promise.resolve();
  /** how long a preview frame waits for footage before it is drawn without the missing pieces (ms; the editor sets it from
   *  Settings → Playback & render → Preview & cache) */
  patience = SETTINGS['preview.patience'].def * 1000;
  /** what the last frame drawn was missing (footage that didn't decode in time or at all) */
  missing: string[] = [];

  constructor(o: { canvas?: AnyCanvas; frames?: FrameService } = {}) {
    this.gl = new Compositor(o.canvas);
    this.frames = o.frames ?? new FrameService();
  }

  get canvas(): AnyCanvas { return this.gl.canvas; }

  get scene(): Scene | null { return this.d?.scene ?? null; }

  /** the stage size and frame rate of what is drawn */
  get size() {
    const d = this.d;
    if (!d) return null;
    const o = outputOf(d.project, d.sub?.id), k = d.scene.scale ?? 1;
    return { W: o.width, H: o.height, fps: o.fps, w: Math.round(o.width * k), h: Math.round(o.height * k) };
  }

  setScene(s: Scene) {
    const prev = this.d;
    // (composition clips set to Prerender draw their prerendered video: it follows the media list, which a scan updates)
    const project = prev && prev.scene.project === s.project && prev.scene.media === s.media ? prev.project : withPrerenders(normalizeProject(s.project), s.media);
    const media = prev && prev.scene.media === s.media ? prev.media : new Map(s.media.map((m) => [m.id, m]));
    const asset = s.asset ?? defaultAsset;
    configureAssets(asset, media);
    if (s.watch) { watchShaders(); watchRigs(); watchScripts(); watchHtml(); }
    const sub = s.comp ? project.comps?.find((c) => c.id === s.comp) : undefined;
    const off = sub ? auditionOf(project, sub.id) : 0;
    const key = assetsKey(project, s.mixVersion);
    let ready = prev?.ready ?? Promise.resolve([]);
    const d: Derived = {
      scene: s, project, media, sub, off, asset, ready,
      audio: prev?.audio ?? null, tempo: prev?.tempo ?? new Tempo(project.tempo, [], project.duration),
      bg: parseColor(sub ? sub.background ?? '#000' : project.background || '#000').map((v, i) => (i < 3 ? v / 255 : v)) as [number, number, number, number],
    };
    if (key !== this.loadKey || !prev) {
      this.loadKey = key;
      d.ready = this.load(d);
    } else {
      d.tempo = new Tempo(project.tempo, d.audio?.meta.beats ?? [], project.duration);
    }
    this.d = d;
  }

  /** the scene-level loading: analysis, fonts, shaders, pictures… resolves with the problems found */
  private async load(d: Derived): Promise<string[]> {
    const p = d.project;
    const problems: string[] = [];
    const dawMix = feedsVideo(p);
    const song = dawMix && d.scene.mixVersion === null ? '' : songFile(p);
    const analysis = (async () => {
      if (dawMix && d.scene.mixVersion === null) return null;
      const q = dawMix && d.scene.mixVersion ? `?v=${d.scene.mixVersion}` : '';
      const dir = analysisDir(p);
      try {
        return await loadAnalysis((f) => d.asset(`${dir}/${f}`) + q);
      } catch (e) {
        // a project without a song (lyrics stage) has no analysis yet: drawn silent
        if (song) problems.push(`audio analysis: ${(e as Error)?.message ?? e}`);
        return null;
      }
    })();
    const [audio, genProblems] = await Promise.all([analysis, loadGenAssets(p, d.media), Promise.all(fontsOf(p).map(loadFont))]);
    problems.push(...genProblems);
    d.audio = audio;
    d.tempo = new Tempo(p.tempo, audio?.meta.beats ?? [], p.duration);
    // (a newer scene that kept this loading sees the results too)
    if (this.d && this.d !== d && this.d.ready === d.ready) { this.d.audio = audio; this.d.tempo = new Tempo(this.d.project.tempo, audio?.meta.beats ?? [], this.d.project.duration); }
    return problems;
  }

  /** the song's analysis (null without one) and tempo map of the scene, once loaded */
  async analysis(): Promise<{ audio: AudioData | null; tempo: Tempo } | null> {
    const d = this.d;
    if (!d) return null;
    await d.ready;
    return { audio: d.audio, tempo: d.tempo };
  }

  /** the composition drawn (the main one, or the comp open on its own) */
  get container(): { duration: number; layers: Layer[] } | null {
    const d = this.d;
    return d ? d.sub ?? d.project : null;
  }

  private env(d: Derived, frame: number): { env: Env; cam: CamState } {
    const p = d.project;
    const out = outputOf(p, d.sub?.id);
    const t = frame / out.fps;
    // a storyboard is script time: no song, tempo grid or lyrics are handed to it
    const quiet = d.sub?.kind === 'storyboard';
    const env: Env = {
      t, fps: out.fps, W: out.width, H: out.height, media: d.media, project: p, depth: 0,
      audio: quiet ? null : d.audio?.shifted(d.off) ?? null, tempo: quiet ? new Tempo(p.tempo, [], p.duration) : d.tempo.shifted(d.off), lyrics: quiet ? undefined : shiftLyrics(p.lyrics, d.off),
      layers: (d.sub ?? p).layers,
    };
    let cam: CamState = CAM_IDENTITY;
    if (p.camera && !d.sub) {
      const camAt = (tt: number) => cameraState(evalParams(p.camera!, CAMERA_PARAMS, { t: tt, audio: d.audio, tempo: d.tempo, layerStart: 0, layerEnd: p.duration }));
      cam = camAt(t);
      env.camAt = camAt;
    }
    return { env, cam };
  }

  /** what frame f draws from: footage frames and pictures */
  needs(frame: number): Need[] {
    const d = this.d;
    if (!d) return [];
    const { env } = this.env(d, frame);
    const out = new Map<string, Need>();
    collectNeeds(d.sub ?? d.project, env, { useProxies: !!d.scene.useProxies, asset: d.asset, keyView: d.scene.keyView, genScale: d.scene.genScale ?? d.scene.scale ?? 1 }, out, d.scene.solo);
    return [...out.values()];
  }

  /** start decoding what frame f will need (playback runs ahead with this) */
  prefetch(frame: number) {
    for (const n of this.needs(frame)) {
      if (n.kind === 'video') this.frames.frame(n.url, n.t).then((f) => f?.close());
      else if (n.kind === 'html') void htmlBitmap(n.url);
      else image(n.url);
    }
  }

  /**
   * Draw frame f onto the canvas. Resolves once it is there. Renders run one at a time, in the order asked; a frame
   * whose scene changed while it waited draws the newer scene.
   */
  render(frame: number): Promise<void>;
  /**
   * …and `take` the picture off the canvas right after it is drawn (before any other render can draw over it).
   * `complete` is false when something the frame shows wasn't loaded in time (a preview draws without it rather than
   * wait): such a frame isn't worth keeping.
   */
  render<T>(frame: number, take: (canvas: AnyCanvas, complete: boolean) => T): Promise<T>;
  render<T>(frame: number, take?: (canvas: AnyCanvas, complete: boolean) => T): Promise<T | void> {
    const run = this.busy.then(async () => { const complete = await this.draw(frame); return take?.(this.gl.canvas, complete); });
    this.busy = run.catch(() => undefined);
    return run;
  }

  /** draw frame f; resolves with whether everything it shows was there */
  private async draw(frame: number): Promise<boolean> {
    const d = this.d;
    if (!d) throw new RenderError('no scene');
    const strict = !!d.scene.strict;
    const problems = await d.ready;
    if (strict && problems.length) throw new RenderError(problems.join('\n'));
    // everything the frame shows, loaded
    const needs = this.needs(frame);
    const frames = new Map<string, VideoFrame>();
    const images = new Map<string, ImageBitmap>();
    const html = new Map<string, ImageBitmap>();
    let drawn = false;
    const loads = Promise.all(needs.map(async (n) => {
      if (n.kind === 'video') {
        let f = await this.frames.frame(n.url, n.t);
        if (!f && !this.frames.errors.has(n.url)) f = await this.frames.frame(n.url, n.t); // (evicted while cloning)
        // (arrived after the frame was drawn without it)
        if (f && drawn) { f.close(); return; }
        if (f) frames.set(needKey(n.url, n.t), f);
      } else if (n.kind === 'html') {
        const b = await htmlBitmap(n.url);
        if (b && n.key) html.set(n.key, b);
      } else {
        const b = await image(n.url);
        if (b) images.set(n.url, b);
      }
    }));
    if (strict) await loads;
    else await Promise.race([loads, new Promise((r) => setTimeout(r, this.patience))]);
    // what hasn't arrived by now is missing from this frame (it can't be read, or a preview didn't wait for it)
    const missing = needs.filter((n) => (n.kind === 'video' ? !frames.has(needKey(n.url, n.t)) : n.kind === 'html' ? !html.has(n.key ?? '') : !images.has(n.url)))
      .map((n) => (n.kind === 'video' ? this.frames.errors.get(n.url) ?? `no frame at ${n.t.toFixed(3)}s in ${n.url}` : n.kind === 'html' ? htmlFrameError(n.url) ?? `couldn't take the page's picture (${n.url.split('?')[1]?.slice(0, 80)})` : imageError(n.url) ?? `couldn't load ${n.url}`));
    try {
      if (strict && missing.length) throw new RenderError(`frame ${frame}: ${missing.join('\n')}`);
      // (the scene the frame was loaded for, even if a newer one came meanwhile: the next frame draws that)
      const cur = d;
      const { env, cam } = this.env(cur, frame);
      const s = cur.scene;
      const scale = s.scale ?? 1;
      const faults: string[] = [];
      setHtmlFrames(html);
      const buf = collecting(faults, () => drawStack(cur.sub ?? cur.project, env, cam, {
        gl: this.gl, scale, genScale: s.genScale ?? scale, maskScale: s.maskScale ?? 0.5, useProxies: !!s.useProxies,
        resample: cur.sub?.resample ?? cur.project.resample,
        keyView: s.keyView, asset: cur.asset, frames, images,
      }, s.solo));
      this.gl.present(buf, cur.bg);
      this.gl.release(buf);
      if (faults.length) {
        if (strict) throw new RenderError(`frame ${frame}: ${faults.join('\n')}`);
        for (const p of faults) console.error(`[phantasma] ${p}`);
      }
      this.missing = missing;
      return missing.length === 0;
    } finally {
      drawn = true;
      for (const f of frames.values()) f.close();
    }
  }

  dispose() {
    this.frames.dispose();
    this.gl.dispose();
    this.d = null;
  }
}

export { absolute };
