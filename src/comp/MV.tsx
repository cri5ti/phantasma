import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AbsoluteFill, Audio, cancelRender, continueRender, delayRender, Freeze, getRemotionEnvironment, Img, Loop, OffthreadVideo, Sequence,
  staticFile, useCurrentFrame, useVideoConfig,
} from 'remotion';
import { faceRefs } from '../gen/faces';
import { drawMorph, morphPair, preloadMorphs, rigIdOf, type MorphPair } from '../gen/morph';
import { morphKeys } from '../gen/keyedPicture';
import { bgRefs } from '../gen/bgfade';
import { assetsVersion, configureAssets, onAssets, preloadImages } from '../gen/assets';
import { smoothCut, smoothCutAvailable, type SmoothQuality } from '../gen/smoothCut';
import { applyTransition, isShaderId, preloadShaders, provideLibrary, shaderError, shaderInfo, watchShaders } from '../gen/userShaders';
import { isRigId, preloadRigs, watchRigs } from '../gen/rig';
import { loadAnalysis, type AudioData } from '../core/audio';
import { tracked } from '../core/loading';
import { analysisDir, feedsVideo, songFile } from '../core/daw';
import { effectsOf, isPrecomposed } from '../core/effects';
import { evalParams } from '../core/params';
import { newTap, tapChanged, type Tap } from './tap';
import { Tempo } from '../core/tempo';
import { during, nearFrame } from '../core/frames';
import { isRemapped, sourceRate, sourceTime } from '../core/remap';
import { allLayers, auditionOf, belowAt, flowCovers, normalizeProject, renderedClips, shiftLyrics, stackOrder } from '../core/timeline';
import { clipSpan, isShaderTrans, readsPictures, shape, transOut, transParams, transWindows, winProgress, type TransWindow } from '../core/transitions';
import type { BlendMode, Comp, Layer, MediaItem, Project, Track } from '../core/types';
import { SYSTEM_FONTS } from '../gen/shapes';
import {
  CAM_IDENTITY, CAMERA_PARAMS, cameraCss, cameraMatrix, mediaRect, cameraState, COMMON_PARAMS, layerMatrix, COMP_PARAMS, css3d, cssFilter, frameNeed, tintMatrix, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS,
  type GradeSpec,
  type CamState,
} from './common';
import type { KeyView } from './chromaKey';
import { buildMask, commonAt, drawGen, evalCtx, frameCtx, scratch, type Env } from './draw';
import { trackEffects } from './effects/track';
import { preloadTracks } from '../gen/trackData';
import { effectPad, flatEffects, layerEffects, NO_SIDES, runEffects, stepsKey, type Step } from './effects';
import { applyMotionBlur, genPlacement, mediaPlacement, MOTION_PARAMS, motionEffect, planBlur, type BlurPlan } from './effects/motion';
import { ExactVideo } from './ExactVideo';
import { feedbackFrame } from './feedback';
import { isRemote, setSourceFrame, useEffectsCanvas } from './useEffects';

export type MVProps = {
  project: Project;
  media: MediaItem[];
  /** editor: '/' (served by vite). render: null → staticFile() */
  assetBase?: string | null;
  /** use low-res proxies for video (editor) */
  useProxies?: boolean;
  /** canvas resolution multiplier for generator layers (preview speed) */
  renderScale?: number;
  /**
   * editor, when the DAW mix is the song: its version (cache-buster for the audio + analysis), or null while there
   * is no mix yet (silent). Unset (render) = use the files as they are.
   */
  mixVersion?: string | null;
  /** mask resolution multiplier */
  maskScale?: number;
  /** render this composition on its own instead of the main one (the editor while a comp is open) */
  comp?: string | null;
  /** editor preview cache: frames it shows from its cache render only the audio here */
  skip?: (frame: number) => boolean;
  /** editor: show just this clip, as what goes into one of its key effects (picking the colour) or that key's matte */
  keyView?: KeyView | null;
  /** editor: this clip of the composition alone (isolation), shown even when switched off */
  solo?: string | null;
  /** render: the sources of the library shaders (mvgen/shaders, by path); the editor fetches them */
  shaderLib?: Record<string, string>;
};

/** nesting deeper than this renders nothing (guards against comp loops) */
const MAX_DEPTH = 6;

export const WORK_DIR = '_phantasma';

export function makeAsset(base: string | null | undefined) {
  return (p: string) => (/^https?:\/\//.test(p) ? p : base != null ? base + p.split('/').map(encodeURIComponent).join('/') : staticFile(p));
}

/** the song's analysis (from `dir`, reloaded when it or `version` changes; `version` null = none yet) */
function useAnalysis(asset: (p: string) => string, hasAudio: boolean, dir: string, version: string | null | undefined) {
  const [audio, setAudio] = useState<AudioData | null>(null);
  const [handle] = useState(() => delayRender('Loading audio analysis'));
  const released = useRef(false);
  const release = () => { if (!released.current) { released.current = true; continueRender(handle); } };
  useEffect(() => {
    if (version === null) { setAudio(null); release(); return; }
    let live = true;
    const q = version ? `?v=${version}` : '';
    loadAnalysis((f) => asset(`${dir}/${f}`) + q)
      .then((a) => {
        if (live) setAudio(a);
        release();
      })
      // a project without a song (lyrics stage) has no analysis yet: render silent instead of failing
      .catch((e) => (hasAudio && !released.current ? cancelRender(e) : release()));
    return () => { live = false; };
  }, [dir, version]);
  return audio;
}

const loadedFonts = new Map<string, Promise<void>>();
function loadFont(family: string): Promise<void> {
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

function useFonts(project: Project) {
  const families = useMemo(() => {
    const s = new Set<string>();
    const scan = (gen: string | undefined, params: Layer['params']) => {
      if ((gen === 'text' || gen === 'lyrics') && typeof params.font === 'string' && !SYSTEM_FONTS.has(params.font)) s.add(params.font);
    };
    for (const l of allLayers(project)) {
      scan(l.gen, l.params);
      l.masks.forEach((m) => scan(m.gen, m.params));
    }
    return [...s].sort();
  }, [project.layers, project.comps]);
  const [ver, setVer] = useState(0);
  const key = families.join('|');
  useLayoutEffect(() => {
    if (!families.length) return;
    const h = delayRender(`Loading fonts ${key}`);
    Promise.all(families.map(loadFont)).then(() => {
      setVer((v) => v + 1);
      continueRender(h);
    });
  }, [key]);
  return ver;
}

/**
 * Images + shader files used by generator layers / masks / effects: preloaded before the first frame renders (Remotion), hot-reloaded
 * in the editor. Returns a version that changes whenever something finished loading, so the canvases redraw.
 */
function useGenAssets(project: Project, asset: (p: string) => string, media: Map<string, MediaItem>) {
  configureAssets(asset, media);
  const ver = useSyncExternalStore(onAssets, assetsVersion);
  const uses = useMemo(
    () => allLayers(project).flatMap((l) => [{ gen: l.gen, params: l.params as Record<string, unknown> }, ...l.masks.map((m) => ({ gen: m.gen, params: m.params as Record<string, unknown> })),
      ...effectsOf(l).filter((e) => e.enabled).map((e) => ({ gen: e.type as string | undefined, params: e.params as Record<string, unknown> })),
      ...(isShaderTrans(l.trans?.type) ? [{ gen: l.trans!.type as string | undefined, params: (l.trans!.params ?? {}) as Record<string, unknown> }] : [])])
      .filter((u) => u.gen === 'image' || u.gen === 'mesh' || u.gen === 'faces' || u.gen === 'bgfade' || isShaderId(u.gen) || isRigId(u.gen)),
    [project.layers, project.comps],
  );
  // Morph transitions between two pictures: their mesh, pictures, flow and layer pixels (loaded before the first frame)
  const morphs = useMemo(() => [project, ...(project.comps ?? [])].flatMap((c) => [...transWindows(c.layers).values()]
    .filter((w) => w.tr.type === 'morph').flatMap((w) => { const s = picturesOf(w.from, w.to, media); return s ? [{ rig: rigIdOf(transParams(w.tr), s[0], s[1]), a: s[0], b: s[1] }] : []; })),
  [project.layers, project.comps, media]);
  // motion tracks: the analysis files the clips' Motion track effects read
  const tracks = useMemo(() => allLayers(project).flatMap((l) => trackEffects(l).map((e) => String(e.params.data ?? ''))).filter(Boolean), [project.layers, project.comps]);
  const key = JSON.stringify(tracks) + JSON.stringify(morphs) + JSON.stringify(uses.map((u) => [u.gen, u.gen === 'image' || u.gen === 'mesh' ? u.params.src : u.gen === 'faces' ? [u.params.folder, u.params.count] : u.gen === 'bgfade' ? u.params.images : Object.entries(u.params).filter(([k]) => k.startsWith('tex_'))]));
  const rendering = getRemotionEnvironment().isRendering;
  useLayoutEffect(() => {
    if (!uses.length && !morphs.length && !tracks.length) return;
    const h = delayRender(`Loading shaders / images`);
    Promise.all([preloadShaders(uses), preloadRigs(uses), preloadMorphs(morphs).then(() => []), preloadImages([...uses.filter((u) => u.gen === 'image' || u.gen === 'mesh').map((u) => String(u.params.src ?? '')).filter((r) => !r.startsWith('layer:')), ...uses.filter((u) => u.gen === 'faces').flatMap((u) => faceRefs(u.params)), ...uses.filter((u) => u.gen === 'bgfade').flatMap((u) => bgRefs(u.params))]), preloadTracks(tracks)])
      .then(([shaderProblems, rigProblems]) => {
        const problems = [...shaderProblems, ...rigProblems];
        // the editor shows these errors on the layer / effect; a final render must not silently drop one
        if (problems.length && rendering) cancelRender(new Error(`shader / skeleton error:\n${problems.join('\n')}`));
        else continueRender(h);
      })
      .catch((e) => cancelRender(e));
  }, [key]);
  useEffect(() => {
    if (!rendering) {
      watchShaders();
      watchRigs();
    }
  }, []);
  return ver;
}

export const MV: React.FC<MVProps> = ({ project: raw, media, assetBase, useProxies, renderScale = 1, maskScale = 0.5, comp: compId, skip, mixVersion, keyView, solo, shaderLib }) => {
  provideLibrary(shaderLib);
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  // old files (one row per layer, no tracks) are packed onto tracks on the fly
  const project = useMemo(() => normalizeProject(raw), [raw]);
  const asset = useMemo(() => makeAsset(assetBase), [assetBase]);
  // the song: the project's audio file, or the DAW mix when the DAW feeds the video
  const dawMix = feedsVideo(project);
  const song = dawMix && mixVersion === null ? '' : songFile(project);
  const audio = useAnalysis(asset, !!song, analysisDir(project), dawMix ? mixVersion : undefined);
  const fontVer = useFonts(project);
  const mediaMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const assets = useGenAssets(project, asset, mediaMap); // re-renders (→ redraws) when shaders / images land
  const tempo = useMemo(() => new Tempo(project.tempo, audio?.meta.beats ?? [], project.duration), [project.tempo, audio, project.duration]);
  const sub = compId ? project.comps?.find((c) => c.id === compId) : undefined;
  // a comp edited on its own plays the song from its audition point: local 0 = song time `off`
  const off = sub ? auditionOf(project, sub.id) : 0;
  const t = frame / fps;
  const env: Env = {
    t, fps, W, H, media: mediaMap, project, depth: 0, assets,
    audio: audio?.shifted(off) ?? null, tempo: tempo.shifted(off), lyrics: shiftLyrics(project.lyrics, off),
    layers: (sub ?? project).layers,
  };
  let cam: CamState = CAM_IDENTITY;
  if (project.camera && !sub) {
    const camAt = (tt: number) => cameraState(evalParams(project.camera!, CAMERA_PARAMS, { t: tt, audio, tempo, layerStart: 0, layerEnd: project.duration }));
    cam = camAt(t);
    env.camAt = camAt;
  }
  const k: StackOpts = { asset, useProxies: !!useProxies, renderScale, maskScale, fontVer, keyView };
  const audioEl = song ? <Audio src={asset(song) + (dawMix && mixVersion ? `?v=${mixVersion}` : '')} trimBefore={off > 0 ? Math.round(off * fps) : undefined} /> : null;
  if (skip?.(frame)) return <AbsoluteFill data-mv-frame={frame} style={{ background: '#000' }}>{audioEl}</AbsoluteFill>;

  return (
    // (data-mv-frame: the frame this DOM shows — the preview's double buffer waits for it, see editor/frameFlip.ts)
    <AbsoluteFill data-mv-frame={frame} style={{ background: sub ? sub.background ?? '#000' : project.background }}>
      {audioEl}
      <AbsoluteFill style={{ isolation: 'isolate', overflow: 'hidden' }}>
        <Stack c={sub ?? project} env={env} cam={cam} k={k} solo={solo} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

interface StackOpts {
  asset: (p: string) => string;
  useProxies: boolean;
  renderScale: number;
  maskScale: number;
  fontVer: number;
  keyView?: KeyView | null;
}

/** the pictures of two image clips (a morph needs two pictures; anything else cross fades) */
function picturesOf(a: Layer, b: Layer, media: Map<string, MediaItem>): [string, string] | null {
  if (a.kind !== 'image' || b.kind !== 'image' || !a.media || !b.media) return null;
  const ma = media.get(a.media), mb = media.get(b.media);
  return ma && mb ? [ma.src, mb.src] : null;
}
/** the morph between the clips of a transition, once its mesh and pictures are loaded (until then they cross fade) */
function clipMorph(w: TransWindow, tp: Record<string, unknown>, env: Env): MorphPair | null {
  const s = picturesOf(w.from, w.to, env.media);
  return s ? morphPair(rigIdOf(tp, s[0], s[1]), s[0], s[1], morphKeys(w.from, w.to, w.w0, w.w1, env)) : null;
}

/** one picture on its way into a precomposed composition's frame */
interface Slot { tap: Tap; alpha: number; blend: BlendMode }
/** what a precomposed composition's clips offer for painting: their taps, and the pictures to paint bottom → top as the last render drew them */
interface Sink { taps: Map<string, Tap>; slots: Slot[] }

/**
 * One composition's clips, composited bottom → top (tracks, then start time on a track). A clip is on screen over its
 * span widened by its transitions (core/transitions.ts): a cross fade ramps the incoming clip's opacity over the
 * outgoing one; a morph draws both as one in-between picture (in the incoming clip's slot).
 */
const Stack: React.FC<{ c: { tracks: Track[]; layers: Layer[] }; env: Env; cam: CamState; k: StackOpts; solo?: string | null; sink?: Sink }> = ({ c, env, cam, k, solo, sink }) => {
  const all = renderedClips(c);
  // looking at one clip's key: it alone
  const focus = k.keyView ? all.filter((l) => l.id === k.keyView!.id) : [];
  // an isolated clip: it alone too, but still clipped to what is under it in the full picture
  const lone = !focus.length && solo ? c.layers.filter((l) => l.id === solo) : [];
  const stack = focus.length ? focus : lone.length ? lone : all;
  const under = lone.length ? stackOrder(c).filter((l) => l.id === solo || all.includes(l)) : stack;
  const wins = transWindows(c.layers);
  const shown = new Set(stack.map((l) => l.id));
  const fps = env.fps;
  const t = env.t;
  const own = useRef(new Map<string, Tap>());
  const taps = sink?.taps ?? own.current;
  const tapOf = (id: string) => { let x = taps.get(id); if (!x) taps.set(id, (x = newTap())); return x; };
  if (sink) sink.slots = [];
  // a transition shader that can run: its file compiles and both clips have pictures of their own (a composition is
  // composited by the page, so it cross fades instead)
  // (a smooth cut is one too, made by the GPU flow of gen/smoothCut.ts instead of a file)
  const shaded = (w: TransWindow | undefined) => !!w && readsPictures(w.tr.type) && shown.has(w.from.id) && shown.has(w.to.id)
    && [w.from, w.to].every((l) => l.kind === 'gen' || (l.kind !== 'comp' && !!l.media && env.media.has(l.media)))
    && (w.tr.type === 'smoothcut' ? smoothCutAvailable() : !!shaderInfo(w.tr.type)?.transition && !shaderError(w.tr.type));
  // the clips tap their pictures a little ahead, so the first frame of the transition has them
  const feeds = (w: TransWindow | undefined) => !!w && t >= w.w0 - 0.5 && t < w.w1 && shaded(w);
  return (
    <>
      {stack.map((l, i) => {
        const span = clipSpan(c.layers, l);
        let tmul = 1;
        let morph: MorphInfo | null = null;
        const tin = wins.get(l.id);
        let shader: ShaderInfo | null = null;
        if (tin && during(t, tin.w0, tin.w1)) {
          const x = winProgress(tin, t), tp = transParams(tin.tr);
          const pair = tin.tr.type === 'morph' && shown.has(tin.from.id) ? clipMorph(tin, tp, env) : null;
          // the incoming clip draws the in-between of both; its own picture waits underneath, invisible
          if (pair) { morph = { from: tin.from, pair, x, tp }; tmul = 0; }
          else if (shaded(tin)) { shader = { w: tin, progress: shape(tp.easing, x), tp }; tmul = 0; }
          else tmul *= shape(tp.curve ?? tp.easing, x);
        }
        const tout = transOut(c.layers, l);
        if (tout && during(t, tout.w0, tout.w1)) {
          const x = winProgress(tout, t), tp = transParams(tout.tr);
          if (tout.tr.type === 'morph' && shown.has(tout.to.id) && clipMorph(tout, tp, env)) tmul = 0; // drawn by the incoming clip
          else if (shaded(tout)) tmul = 0; // likewise
          else if (tp.fadeOut === true) tmul *= 1 - shape(tp.curve ?? tp.easing, x);
        }
        // (a precomposed composition paints every clip, whatever it does)
        const tap = sink || feeds(tin) || feeds(tout) ? tapOf(l.id) : undefined;
        // generators and compositions draw from env.t; footage plays in a Sequence placed on the enclosing timeline
        const on = during(t, span.start, span.end);
        // the Sequence starts on a rounded frame: keep footage invisible on a frame that falls just outside its span
        if (!on) tmul = 0;
        // footage with such a transition at an end hands out its frames all along: changing that mid-clip would make the
        // video element reload its frame, and a tap switching on has the last one to hand
        const watched = !!sink || readsPictures(tin?.tr.type) || readsPictures(tout?.tr.type);
        const props: LayerProps = { ...k, layer: l, below: belowAt(under, under.indexOf(l), t), env, cam, tmul, tap, watched };
        if (sink) {
          // what the page would composite here: the clip, then the morph or the shader transition made in its slot
          if (on && tmul > 0) sink.slots.push({ tap: tap!, alpha: tmul, blend: l.blend });
          if (morph) sink.slots.push({ tap: tapOf(`${l.id}~morph`), alpha: 1, blend: l.blend });
          if (shader) sink.slots.push({ tap: tapOf(`${l.id}~shader`), alpha: 1, blend: l.blend });
        }
        // after both clips of the cut (they come first in the stack): the transition made of their pictures
        const over = shader ? <ShaderTransition {...props} tmul={1} tap={undefined} s={shader} from={tapOf(shader.w.from.id)} into={tapOf(l.id)} out={sink ? tapOf(`${l.id}~shader`) : undefined} /> : null;
        if (l.kind === 'gen') return <React.Fragment key={l.id}>{on && (tmul > 0 || tap) ? <GenLayer {...props} /> : null}{over}</React.Fragment>;
        if (l.kind === 'comp') return on && tmul > 0 ? <CompLayer key={l.id} {...props} /> : null;
        // a time-remapped clip (its own, or a comp around it) asks for the source second of this very moment: no Sequence
        if (env.warp !== undefined || isRemapped(l)) {
          return (
            <React.Fragment key={l.id}>
              {on ? <MediaLayer {...props} exact /> : null}
              {morph ? <MorphLayer {...props} tmul={1} tap={sink ? tapOf(`${l.id}~morph`) : undefined} m={morph} /> : null}
              {over}
            </React.Fragment>
          );
        }
        const from = (env.f0 ?? 0) + Math.round(span.start * fps);
        // (and reaches every frame the span does: rounded down it would drop the footage a frame early)
        const dur = Math.max(1, Math.ceil(span.end * fps - 1e-6) - Math.round(span.start * fps));
        return (
          <React.Fragment key={l.id}>
            <Sequence from={from} durationInFrames={dur} layout="none" name={l.name}>
              <MediaLayer {...props} preRoll={l.start - span.start} />
            </Sequence>
            {morph ? <MorphLayer {...props} tmul={1} tap={sink ? tapOf(`${l.id}~morph`) : undefined} m={morph} /> : null}
            {over}
          </React.Fragment>
        );
      })}
    </>
  );
};

interface LayerProps extends StackOpts {
  layer: Layer;
  below?: Layer;
  env: Env;
  cam: CamState;
  /** transition opacity factor */
  tmul?: number;
  /** media: seconds the clip shows before its start (transition into it) */
  preRoll?: number;
  /** media: video shows the source second computed for env.t (time remap), outside any Sequence */
  exact?: boolean;
  /** a transition shader is reading this clip's picture */
  tap?: Tap;
  /** media: a transition shader will, or did */
  watched?: boolean;
}

function fadeFactor(l: Layer, t: number) {
  let f = 1;
  if (l.fadeIn > 0) f *= Math.min(1, Math.max(0, (t - l.start) / l.fadeIn));
  if (l.fadeOut > 0) f *= Math.min(1, Math.max(0, (l.end - t) / l.fadeOut));
  return f;
}

const fill: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };

/** an SVG filter region (default: the element + 10%) wide enough for content reaching to rect `r` */
function filterRegion(r: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  const x0 = Math.min(0, r.x / W) - 0.1, y0 = Math.min(0, r.y / H) - 0.1;
  const x1 = Math.max(1, (r.x + r.w) / W) + 0.1, y1 = Math.max(1, (r.y + r.h) / H) + 0.1;
  return { x: `${x0 * 100}%`, y: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` };
}

/**
 * Per-layer SVG colour filter, referenced from the CSS filter chain as url(#id): the colour effects (each one per-channel
 * curves → hue / saturation → vibrance, see gradeSpec in comp/common.ts), then the layer's tint matrix.
 */
const ColorDef: React.FC<{ id: string; tint: string | null; grades: GradeSpec[]; region?: React.SVGProps<SVGFilterElement> }> = ({ id, tint, grades, region }) => {
  const nodes: React.ReactNode[] = [];
  let last = 'SourceGraphic';
  grades.forEach((grade, i) => {
    const n = (s: string) => `${s}_${i}`;
    if (grade.tables) {
      const [r, g, b] = grade.tables;
      nodes.push(
        <feComponentTransfer key={n('c')} in={last} result={n('c')}>
          <feFuncR type="table" tableValues={r} />
          <feFuncG type="table" tableValues={g} />
          <feFuncB type="table" tableValues={b} />
        </feComponentTransfer>,
      );
      last = n('c');
    }
    if (grade.matrix) { nodes.push(<feColorMatrix key={n('m')} in={last} type="matrix" values={grade.matrix} result={n('m')} />); last = n('m'); }
    const v = grade.vibrance;
    if (v) {
      // vibrance = blend toward a (de)saturated copy, weighted by how muted each pixel is:
      //   chroma = (|R−G| + |G−B| + |B−R|) / 2 = max − min ; weight w = |v| · (1 − chroma)
      // The weight maps carry alpha ½ so the premultiplied arithmetic keeps the layer's alpha; ×2 restores the colour.
      const a = Math.abs(v);
      const wRow = `${-a / 2} ${-a / 2} ${-a / 2} 0 ${a}`;
      const iRow = `${a / 2} ${a / 2} ${a / 2} 0 ${1 - a}`;
      nodes.push(
        <feColorMatrix key={n('v0')} in={last} type="saturate" values={v > 0 ? '2.2' : '0'} result={n('vt')} />,
        <feColorMatrix key={n('v1')} in={last} type="matrix" values="0.5 -0.5 0 0 0.5  0 0.5 -0.5 0 0.5  -0.5 0 0.5 0 0.5  0 0 0 0 1" result={n('vd')} />,
        <feComponentTransfer key={n('v2')} in={n('vd')} result={n('va')}>
          <feFuncR type="table" tableValues="1 0 1" />
          <feFuncG type="table" tableValues="1 0 1" />
          <feFuncB type="table" tableValues="1 0 1" />
        </feComponentTransfer>,
        <feColorMatrix key={n('v3')} in={n('va')} type="matrix" values={`${wRow}  ${wRow}  ${wRow}  0 0 0 0 0.5`} result={n('vw')} />,
        <feColorMatrix key={n('v4')} in={n('va')} type="matrix" values={`${iRow}  ${iRow}  ${iRow}  0 0 0 0 0.5`} result={n('vi')} />,
        <feComposite key={n('v5')} in={n('vt')} in2={n('vw')} operator="arithmetic" k1={1} result={n('v6')} />,
        <feComposite key={n('v7')} in={last} in2={n('vi')} operator="arithmetic" k1={1} result={n('v8')} />,
        <feComposite key={n('v9')} in={n('v6')} in2={n('v8')} operator="arithmetic" k2={1} k3={1} result={n('v10')} />,
        <feColorMatrix key={n('v11')} in={n('v10')} type="matrix" values="2 0 0 0 0  0 2 0 0 0  0 0 2 0 0  0 0 0 1 0" result={n('v12')} />,
      );
      last = n('v12');
    }
  });
  if (tint) nodes.push(<feColorMatrix key="t" in={last} type="matrix" values={tint} />);
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden>
      <filter id={id} colorInterpolationFilters="sRGB" {...region}>{nodes}</filter>
    </svg>
  );
};

/** the layer's colour filter (colour effects + tint), or none when there is nothing to do */
function useColorFilter(c: Record<string, any>, grades: GradeSpec[], region?: React.SVGProps<SVGFilterElement>): { tid: string | null; def: React.ReactNode } {
  const id = 'col' + useId().replace(/[^\w-]/g, '');
  const tint = tintMatrix(c);
  return tint || grades.length ? { tid: id, def: <ColorDef id={id} tint={tint} grades={grades} region={region} /> } : { tid: null, def: null };
}

/** run pixel effects over a stage-sized canvas, in place (generated pictures: nothing around them to grow into) */
function effectsOnCanvas(canvas: HTMLCanvasElement, layer: Layer, env: Env, steps: Step[], matte = false) {
  if (!steps.length) return;
  const w = canvas.width, h = canvas.height, k = w / env.W;
  const out = runEffects(layer.id, { img: canvas, w, h, sx: k, sy: h / env.H, unit: k, pad: NO_SIDES, need: NO_SIDES, res: k }, steps, frameCtx(env, layer), matte);
  if (out.img === canvas) return;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(out.img, 0, 0, w, h);
}

const GenLayer: React.FC<LayerProps> = ({ layer, below, env, cam, renderScale, maskScale, keyView, tmul = 1, tap }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ec0 = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec0);
  const fx = tap ? flatEffects(layer, ec0, c) : layerEffects(layer, ec0, keyView);
  const look = fx.view;
  const color = useColorFilter(tap ? { ...c, tintAmt: 0 } : c, fx.filters);
  const d3 = css3d(c, env.W, env.H, false);
  const cw = Math.round(env.W * renderScale);
  const ch = Math.round(env.H * renderScale);
  // faded right out: nothing to draw (a full-screen shader costs the same whether it shows or not)
  const unseen = !look && !tap && c.opacity * fadeFactor(layer, env.t) * tmul <= 0;
  // a motion blur that has movement to show (not with trails: they draw the generator at other moments, in place): the
  // generator is drawn unplaced, then placed and averaged over the shutter, camera included
  const mfx = !look && !tap && !unseen ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec0) : null;
  const tr0 = mv ? evalParams(layer.params, TRAIL_PARAMS, ec0) : null;
  const blur = mv && tr0!.trailMode !== 'feedback' && Math.round(tr0!.trails) <= 0
    ? planBlur({ t: env.t, fps: env.fps, v: mv, at: genPlacement(layer, env, cam, !!mv.camera), W: env.W, H: env.H, k: renderScale }) : null;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, cw, ch);
    if (unseen) return;
    const tr = evalParams(layer.params, TRAIL_PARAMS, evalCtx(env, layer));
    if (tr.trailMode === 'feedback') {
      // previous frame transformed + faded, current frame on top — one generator draw per frame
      const fb = feedbackFrame(layer, env, Math.round(env.t * env.fps), cw, ch, {
        decay: tr.fbDecay, zoom: tr.fbZoom, rotate: tr.fbRotate, driftX: tr.fbDriftX, driftY: tr.fbDriftY,
        blur: tr.fbBlur, hue: tr.fbHue, blend: tr.fbBlend, res: Number(tr.fbRes) || 0.5, warm: tr.fbWarm,
      });
      const cur = scratch(`${layer.id}:cur`, cw, ch);
      cur.setTransform(renderScale, 0, 0, renderScale, 0, 0);
      drawGen(cur, layer.gen, layer.params, env, layer, true);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (fb.hist) ctx.drawImage(fb.hist, 0, 0, cw, ch);
      ctx.globalCompositeOperation = tr.fbBlend;
      ctx.drawImage(cur.canvas, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      fb.commit(cur.canvas);
    }
    const echoes = tr.trailMode === 'feedback' ? 0 : Math.round(tr.trails);
    if (echoes > 0) {
      // echoes are rendered at half resolution — they get blurred anyway
      const ts = renderScale * 0.5;
      const tw = Math.max(2, Math.round(env.W * ts)), th = Math.max(2, Math.round(env.H * ts));
      for (let k = echoes; k >= 1; k--) {
        const tk = env.t - k * tr.trailStep;
        if (tk < layer.start) continue;
        const tmp = scratch(`${layer.id}:trail`, tw, th);
        tmp.setTransform(ts, 0, 0, ts, 0, 0);
        drawGen(tmp, layer.gen, layer.params, { ...env, t: tk }, layer, true);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = Math.pow(tr.trailDecay, k);
        ctx.globalCompositeOperation = tr.trailBlend;
        if (tr.trailBlur > 0) ctx.filter = `blur(${tr.trailBlur * k * renderScale}px)`;
        const z = Math.pow(tr.trailZoom, k);
        ctx.translate(cw / 2, ch / 2);
        ctx.scale(z, z);
        ctx.translate(-cw / 2, -ch / 2);
        ctx.drawImage(tmp.canvas, 0, 0, cw, ch);
        ctx.restore();
      }
    }
    if (tr.trailMode !== 'feedback') {
      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
      drawGen(ctx, layer.gen, layer.params, env, layer, !blur);
    }
    effectsOnCanvas(canvas, layer, env, fx.pixel, look === 'matte');
    if (look) { setSourceFrame(layer.id, canvas, cw, ch); return; }
    if (blur) {
      const placed = applyMotionBlur(canvas, cw, ch, blur);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(placed, 0, 0, cw, ch);
    }
    const mask = buildMask(layer, below, env, maskScale);
    if (mask) {
      // (the mask is made before the camera; a blurred picture has the camera in it already)
      ctx.setTransform(blur ? new DOMMatrix().scale(renderScale).multiply(cameraMatrix(cam, c.depth, env.W, env.H)) : new DOMMatrix());
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, blur ? env.W : cw, blur ? env.H : ch);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  });
  // looking at a key: the picture without its opacity, blend, colour or masks
  const outer: React.CSSProperties = look
    ? { ...fill, transform: cameraCss(cam, c.depth), ...d3.wrap }
    : blur ? { ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul }
    : { ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, transform: cameraCss(cam, c.depth), ...d3.wrap };
  if (tap) {
    // the canvas holds the picture (transform, effects and masks drawn in)
    tap.paint = (g, k) => {
      if (!ref.current) return false;
      paintClip(g, ref.current, { x: 0, y: 0, w: env.W, h: env.H }, cameraMatrix(cam, c.depth, env.W, env.H), c, c.blur, c.opacity * fadeFactor(layer, env.t), k);
      return true;
    };
  }
  return (
    <div style={outer}>
      {color.def}
      <canvas ref={ref} width={cw} height={ch} style={blur ? { ...fill, filter: cssFilter({ ...c, blur: c.blur * Math.abs(c.scale) }, color.tid) } : { ...fill, transform: d3.transform, filter: look ? undefined : cssFilter(c, color.tid) }} />
    </div>
  );
};

/** CSS mask from a canvas; holds the frame until the mask image is decoded so renders never miss it. */
function useMaskUrl(canvas: HTMLCanvasElement | null): string | null {
  const url = canvas ? canvas.toDataURL('image/png') : null;
  useLayoutEffect(() => {
    if (!url) return;
    const h = delayRender('mask');
    const img = new Image();
    img.src = url;
    img.decode().catch(() => null).finally(() => continueRender(h));
  }, [url]);
  return url;
}

/**
 * A motion-blurred clip's canvas holds its picture already on the stage, camera included. The clip's mask is made in the
 * space before the camera: the layer holding the mask carries the camera, the canvas's holder carries it back (`undo`).
 */
function blurSpace(cam: CamState, depth: number, env: Env, undo: boolean): React.CSSProperties {
  if (!cameraCss(cam, depth)) return {};
  const m = cameraMatrix(cam, depth, env.W, env.H);
  return { transform: (undo ? m.inverse() : m).toString(), transformOrigin: '0 0' };
}

const MediaLayer: React.FC<LayerProps> = ({ layer, below, env, cam, renderScale, asset, useProxies, maskScale, keyView, tmul = 1, preRoll = 0, exact, tap, watched }) => {
  const item = layer.media ? env.media.get(layer.media) : undefined;
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const m = evalParams(layer.params, layer.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS, ec);
  const maskUrl = useMaskUrl(buildMask(layer, below, env, maskScale));
  // where the fitted footage sits, in stage px: with `cover` it reaches past the stage, and the element takes that whole
  // rect, so scaling / moving the clip brings the rest of the picture into view
  const r = mediaRect(m, item?.width ?? 0, item?.height ?? 0, env.W, env.H);
  const fx = tap ? flatEffects(layer, ec, c) : layerEffects(layer, ec, keyView);
  const look = fx.view;
  // effects that work on pixels (or a transition shader reading them): the footage goes through a canvas, which an edge
  // blur may grow past the footage
  const hasPixels = !!item && (fx.pixel.length > 0 || !!look || !!tap);
  const grows = fx.pixel.some((s) => s.def.kind === 'edge');
  const need = grows ? frameNeed(c, cam, r, m.flipX, env.W, env.H) : NO_SIDES;
  const pad = effectPad(fx.pixel, need);
  const out = { x: r.x - pad.l, y: r.y - pad.t, w: r.w + pad.l + pad.r, h: r.h + pad.t + pad.b };
  // a motion blur that has movement to show: the picture is placed and averaged over the shutter on a stage-sized canvas
  const mfx = item && !look && !tap ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec) : null;
  const blur = mv ? planBlur({ t: env.t, fps: env.fps, v: mv, at: mediaPlacement(layer, env, cam, !!mv.camera, out, !!m.flipX), W: env.W, H: env.H, k: Math.max(0.25, renderScale) }) : null;
  const processed = hasPixels || !!blur;
  // (the filter region also covers the mirrored picture)
  const span = m.flipX ? { ...out, x: Math.min(out.x, env.W - out.x - out.w), w: Math.max(out.x + out.w, env.W - out.x) - Math.min(out.x, env.W - out.x - out.w) } : out;
  const color = useColorFilter(tap ? { ...c, tintAmt: 0 } : c, fx.filters, filterRegion(span, env.W, env.H));
  // the file the clip plays: with optical flow its interpolated copy, which has the same timing, only more frames, and
  // starts at source second `from` — swap the file and shift the in-point; outside its range the original frames play
  const flow = item && layer.kind === 'video' && m.flow && item.flow && flowCovers(item.flow, layer, item) ? item.flow : null;
  const src = !item ? '' : asset(flow ? (useProxies && flow.proxy ? flow.proxy : flow.src) : useProxies && item.proxy ? item.proxy : item.src);
  // a picture an edge blur grows is kept at stage resolution (as the clip shows it), not the footage's own
  const res = Math.max(0.25, Math.abs(c.scale * (1 + (cam.zoom - 1) * c.depth)));
  const effects = useEffectsCanvas(layer.id, {
    active: processed, steps: fx.pixel, matte: look === 'matte', f: frameCtx(env, layer), rw: r.w, rh: r.h,
    itemW: item?.width ?? 0, need, res, image: layer.kind === 'image' ? src : null, blur,
    sig: processed ? [stepsKey(fx.pixel, env.t), look, !!tap, r.w, r.h, pad.l, pad.t, pad.r, pad.b, res, env.assets, item?.width, blur?.key].join('|') : '',
    drawn: () => tapChanged(tap),
  });
  // footage played out with Loop and Hold last frame both off: nothing shows. (A transition rolling past the end of a
  // clip that stops with its footage still gets the last frame.)
  const ranOut = (() => {
    if (!item || layer.kind !== 'video' || m.loop || m.hold || !(item.duration > 0) || isRemapped(layer)) return false;
    const speed = Math.max(0, m.speed), at = (t: number) => m.offset + (t - layer.start) * speed;
    return speed > 0 && at(env.t) >= item.duration - 1e-4 && (env.t < layer.end - 1e-6 || at(layer.end) > item.duration + speed / env.fps);
  })();
  if (tap) {
    tap.paint = (g, k) => {
      const cv = effects.canvas.current;
      if (ranOut) return true; // nothing left to paint
      if (!cv?.dataset.drawn) return false;
      let M = cameraMatrix(cam, c.depth, env.W, env.H).multiply(layerMatrix(c, env.W, env.H));
      if (m.flipX) M = M.translate(env.W / 2, 0).scale(-1, 1).translate(-env.W / 2, 0);
      // (the clip's blur is applied to the footage before its scale)
      paintClip(g, cv, out, M, c, c.blur * Math.abs(c.scale), c.opacity * fadeFactor(layer, env.t), k);
      const mask = buildMask(layer, below, env, maskScale);
      if (mask) {
        g.save();
        g.setTransform(new DOMMatrix().scale(k).multiply(cameraMatrix(cam, c.depth, env.W, env.H)));
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(mask, 0, 0, env.W, env.H);
        g.restore();
      }
      return true;
    };
  }
  if (!item) return null;
  const d3 = css3d(c, env.W, env.H, true);
  const base = flow ? flow.from ?? 0 : 0;
  const srcDur = flow ? (flow.to ?? item.duration) - base : item.duration;
  const mediaStyle: React.CSSProperties = {
    position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, maxWidth: 'none', maxHeight: 'none',
    // (these two only act while the media's size is unknown and the rect is the stage)
    objectFit: m.stretch === 1 ? m.fit : 'fill',
    objectPosition: `${m.focusX * 100}% ${m.focusY * 100}%`,
    // mirrored about the stage centre
    transform: m.flipX ? 'scaleX(-1)' : undefined,
    transformOrigin: `${env.W / 2 - r.x}px 50%`,
  };
  // processed: the footage element only feeds frames (invisible), the canvas over it shows the result
  const playStyle: React.CSSProperties = processed ? { ...mediaStyle, opacity: 0 } : mediaStyle;
  const canvasStyle: React.CSSProperties = blur ? fill : { ...mediaStyle, left: out.x, top: out.y, width: out.w, height: out.h, transformOrigin: `${env.W / 2 - out.x}px 50%` };
  const feed = processed || watched ? { onVideoFrame: effects.onFrame, crossOrigin: isRemote(src) ? ('anonymous' as const) : undefined } : {};
  let content: React.ReactNode;
  if (layer.kind === 'image') {
    content = processed ? null : <Img src={src} style={mediaStyle} />;
  } else if (exact) {
    // the source second shown now, in the file that plays (a flow copy starts at `base`, with `factor`× the frames),
    // held on the last frame at its end
    const frameLen = 1 / ((item.fps || env.fps) * (flow ? flow.factor : 1));
    const at = Math.max(0, Math.min(sourceTime(layer, env.t, item.duration) - base, srcDur - frameLen));
    content = <ExactVideo src={src} time={at} rate={sourceRate(layer, env.t) * (env.warp ?? 1)} style={playStyle} {...feed} />;
  } else {
    const speed = Math.max(0, m.speed);
    // a transition into the clip shows the source from before the in-point (as far as there is source)
    const inPt = Math.max(base, m.offset - preRoll * speed);
    const trim = Math.max(0, Math.round((inPt - base) * env.fps));
    // speed 0 = freeze frame: the picture at the in-point, held for the whole clip
    const video = speed === 0
      ? <Freeze frame={0}><OffthreadVideo src={src} muted trimBefore={trim || undefined} style={playStyle} pauseWhenBuffering {...feed} /></Freeze>
      : <OffthreadVideo src={src} muted trimBefore={trim || undefined} playbackRate={speed} style={playStyle} pauseWhenBuffering {...feed} />;
    const loopFrames = Math.floor(((srcDur - (inPt - base)) / speed) * env.fps) - 1;
    content = speed > 0 && m.loop && loopFrames > 1 ? <Loop durationInFrames={loopFrames} layout="none">{video}</Loop> : video;
  }
  const maskStyle: React.CSSProperties = maskUrl
    ? { maskImage: `url(${maskUrl})`, maskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskImage: `url(${maskUrl})`, WebkitMaskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat' }
    : {};
  // looking at the key: the clip as it is, without its opacity, blend, colour or masks
  const outer: React.CSSProperties = look
    ? { ...fill, transform: cameraCss(cam, c.depth), ...d3.wrap }
    : { ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, transform: cameraCss(cam, c.depth), ...maskStyle, ...d3.wrap };
  if (blur) return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, ...blurSpace(cam, c.depth, env, false), ...maskStyle, visibility: ranOut ? 'hidden' : undefined }}>
      {color.def}
      {/* the footage only feeds frames now: the canvas has the picture, placed */}
      <div style={fill}>{content}</div>
      <div style={{ ...fill, ...blurSpace(cam, c.depth, env, true), filter: cssFilter({ ...c, blur: c.blur * Math.abs(c.scale) }, color.tid) }}>
        <canvas ref={effects.canvas} style={canvasStyle} />
      </div>
    </div>
  );
  return (
    // (hidden rather than gone: the video element stays loaded)
    <div style={ranOut ? { ...outer, visibility: 'hidden' } : outer}>
      {look ? null : color.def}
      <div style={{ ...fill, transform: d3.transform, filter: look ? undefined : cssFilter(c, color.tid) }}>
        {content}
        {processed ? <canvas ref={effects.canvas} style={canvasStyle} /> : null}
      </div>
    </div>
  );
};


/** one clip's picture onto a transition's stage canvas, as the page would show it: placed, in its look and opacity (3D turns aren't) */
function paintClip(g: CanvasRenderingContext2D, img: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }, M: DOMMatrix, c: Record<string, any>, blur: number, alpha: number, k: number) {
  g.save();
  g.setTransform(new DOMMatrix().scale(k).multiply(M));
  g.globalAlpha = Math.max(0, Math.min(1, alpha));
  g.filter = cssFilter({ ...c, blur: blur * k });
  g.drawImage(img, r.x, r.y, r.w, r.h);
  g.restore();
}

interface ShaderInfo { w: TransWindow; progress: number; tp: Record<string, unknown> }

/**
 * A shader transition, drawn in the incoming clip's slot with its blend mode: both clips paint their pictures (each with
 * its own placement, effects, opacity and masks) and the shader makes the in-between. Redrawn when either picture changes.
 */
const ShaderTransition: React.FC<LayerProps & { s: ShaderInfo; from: Tap; into: Tap; out?: Tap }> = ({ layer, env, renderScale, s, from, into, out }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const cw = Math.round(env.W * renderScale);
  const ch = Math.round(env.H * renderScale);
  const draw = () => {
    const smooth = s.w.tr.type === 'smoothcut';
    const canvas = ref.current, shader = smooth ? null : shaderInfo(s.w.tr.type);
    if (!canvas || (!shader && !smooth)) return;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    try {
      const a = scratch(`${layer.id}:trFrom`, cw, ch), b = scratch(`${layer.id}:trTo`, cw, ch);
      const hasA = !!from.paint?.(a, renderScale), hasB = !!into.paint?.(b, renderScale);
      if (!hasA || !hasB) {
        // footage still loading: the picture there is, rather than a hole
        const g = canvas.getContext('2d')!;
        g.clearRect(0, 0, cw, ch);
        if (hasA || hasB) g.drawImage((hasA ? a : b).canvas, 0, 0);
        return;
      }
      if (smooth) {
        const tp = s.tp;
        smoothCut(a.canvas, b.canvas, s.progress, cw, ch, { strength: Number(tp.strength ?? 1), smoothness: Number(tp.smoothness ?? 0.5), quality: tp.quality as SmoothQuality }, canvas.getContext('2d')!);
        return;
      }
      const values = evalParams(s.w.tr.params ?? {}, shader!.params, evalCtx(env, layer));
      applyTransition(shader!, values, frameCtx(env, layer), a.canvas, b.canvas, s.progress, cw, ch, canvas.getContext('2d')!);
    } catch (e) {
      if (getRemotionEnvironment().isRendering) cancelRender(e as Error);
      else console.error('[phantasma] transition failed', e);
    }
  };
  const live = useRef(draw);
  live.current = draw;
  useLayoutEffect(() => {
    const again = () => live.current();
    from.subs.add(again);
    into.subs.add(again);
    return () => { from.subs.delete(again); into.subs.delete(again); };
  }, [from, into]);
  useLayoutEffect(() => { draw(); });
  // (in a precomposed composition: the picture the shader made, as it stands on the stage)
  if (out) out.paint = (g, k) => { if (!ref.current) return false; g.drawImage(ref.current, 0, 0, env.W * k, env.H * k); return true; };
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend }}>
      <canvas ref={ref} width={cw} height={ch} style={fill} />
    </div>
  );
};

interface MorphInfo { from: Layer; pair: MorphPair; x: number; tp: Record<string, unknown> }

/**
 * A Morph transition between two pictures, drawn in the incoming clip's slot with its look (opacity, blend,
 * effects — each picture already has its own clip's green screen key —, masks, 3D turn). Each picture is placed exactly like its image clip shows it (fit, focus, flip, offset /
 * rotation / scale) and the warp glides from the outgoing clip's placement to the incoming one's, so the hand-off at
 * both ends of the window is seamless.
 */
const MorphLayer: React.FC<LayerProps & { m: MorphInfo }> = ({ layer, below, env, cam, renderScale, maskScale, m, tap }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const fx = layerEffects({ ...layer, effects: effectsOf(layer).filter((e) => e.type !== 'key') }, ec);
  const color = useColorFilter(c, fx.filters);
  const d3 = css3d(c, env.W, env.H, false);
  const cw = Math.round(env.W * renderScale);
  const ch = Math.round(env.H * renderScale);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, cw, ch);
    const W = env.W, H = env.H;
    // source px → canvas px, as the image clip's CSS places the picture: 2D transform about the centre, flip, object-fit
    const place = (l: Layer, { w, h }: { w: number; h: number }) => {
      const e = evalCtx(env, l);
      const cc = commonAt(env, l, e);
      const mm = evalParams(l.params, MEDIA_PARAMS, e);
      const r = mediaRect(mm, w, h, W, H);
      let M = new DOMMatrix().scale(renderScale).multiply(layerMatrix(cc, W, H));
      if (mm.flipX) M = M.translate(W / 2, 0).scale(-1, 1).translate(-W / 2, 0);
      return M.translate(r.x, r.y).scale(r.w / w, r.h / h);
    };
    drawMorph(ctx, m.pair, m.x, m.tp, place(m.from, m.pair.pics[0]), place(layer, m.pair.pics[1]));
    effectsOnCanvas(canvas, layer, env, fx.pixel);
    const mask = buildMask(layer, below, env, maskScale);
    if (mask) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, cw, ch);
      ctx.globalCompositeOperation = 'source-over';
    }
  });
  // (in a precomposed composition: the canvas holds the picture, placed, effects and masks drawn in)
  if (tap) tap.paint = (g, k) => {
    if (!ref.current) return false;
    paintClip(g, ref.current, { x: 0, y: 0, w: env.W, h: env.H }, cameraMatrix(cam, c.depth, env.W, env.H), c, c.blur, c.opacity * fadeFactor(layer, env.t), k);
    return true;
  };
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t), transform: cameraCss(cam, c.depth), ...d3.wrap }}>
      {color.def}
      <canvas ref={ref} width={cw} height={ch} style={{ ...fill, transform: d3.transform, filter: cssFilter(c, color.tid) }} />
    </div>
  );
};

/**
 * The composition a clip plays, and the clock its clips run on (the comp's local time: t - start + in-point, looping when
 * on). Audio and beats inside follow the song at this spot. Null: no such composition, or nested too deep.
 */
function compFrame(layer: Layer, env: Env, ec: ReturnType<typeof evalCtx>): { sub: Comp; inner: Env } | null {
  const sub = env.project?.comps?.find((c) => c.id === layer.comp);
  const depth = env.depth ?? 0;
  if (!sub || depth >= MAX_DEPTH) return null;
  const m = evalParams(layer.params, COMP_PARAMS, ec);
  const fps = env.fps;
  const off = Math.max(0, Number(m.offset) || 0);
  const period = sub.duration - off;
  const loop = !!m.loop && period > 1 / fps;
  const into = env.t - layer.start;
  const remap = isRemapped(layer);
  // before its start (a transition into it): the comp from before its in-point, as far as it goes.
  // Time remap: the comp second the curve says, its last frame held at the end
  const local = remap ? Math.min(sourceTime(layer, env.t, sub.duration), Math.max(0, sub.duration - 1 / fps))
    : nearFrame(into < 0 ? Math.max(0, off + into) : off + (loop ? nearFrame(into, fps) % period : into), fps);
  // the parent clock runs `dt` ahead of the comp's: song-time views shift by it, and its footage is placed at f0
  const dt = env.t - local;
  const inner: Env = {
    ...env, t: local, layers: sub.layers, depth: depth + 1, camAt: undefined, f0: (env.f0 ?? 0) + Math.round(dt * fps),
    warp: remap ? sourceRate(layer, env.t) * (env.warp ?? 1) : env.warp,
    audio: env.audio?.shifted(dt) ?? null, tempo: env.tempo.shifted(dt), lyrics: shiftLyrics(env.lyrics, dt),
  };
  return { sub, inner };
}

const innerOpts = (p: StackOpts, keyView: StackOpts['keyView']): StackOpts => ({ asset: p.asset, useProxies: p.useProxies, renderScale: p.renderScale, maskScale: p.maskScale, fontVer: p.fontVer, keyView });

/**
 * A composition placed as a clip: its clips render on the comp's local clock, inside this clip's transform / opacity /
 * blend / masks. A precomposed one (or one whose picture a precomposed composition or a transition shader reads) is drawn
 * to a picture first, which the effects then run on; any other is composited by the page.
 */
const CompLayer: React.FC<LayerProps> = (props) => (isPrecomposed(props.layer) || props.tap ? <PrecompLayer {...props} /> : <CompDom {...props} />);

/** a composition composited by the page: colour effects work on it, effects that need its pixels don't */
const CompDom: React.FC<LayerProps> = (props) => {
  const { layer, below, env, cam, maskScale, tmul = 1 } = props;
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const maskUrl = useMaskUrl(buildMask(layer, below, env, maskScale));
  const color = useColorFilter(c, layerEffects(layer, ec, null, false).filters);
  const frame = compFrame(layer, env, ec);
  if (!frame) return null;
  const d3 = css3d(c, env.W, env.H, true);
  const maskStyle: React.CSSProperties = maskUrl
    ? { maskImage: `url(${maskUrl})`, maskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskImage: `url(${maskUrl})`, WebkitMaskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat' }
    : {};
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, transform: cameraCss(cam, c.depth), ...maskStyle, ...d3.wrap }}>
      {color.def}
      <div style={{ ...fill, transform: d3.transform, filter: cssFilter(c, color.tid), overflow: 'hidden', isolation: 'isolate', background: frame.sub.background }}>
        <Stack c={frame.sub} env={frame.inner} cam={CAM_IDENTITY} k={innerOpts(props, props.keyView)} />
      </div>
    </div>
  );
};

/** a layer's blend mode as a canvas composite operation */
const blendOp = (b: BlendMode): GlobalCompositeOperation => (b === 'normal' ? 'source-over' : b === 'plus-lighter' ? 'lighter' : b);

/**
 * A precomposed composition: its clips are drawn (invisibly, as always) and each paints its picture, as it appears on the
 * stage, onto one canvas — bottom → top, with the blend mode and opacity the page would give it. That picture then goes
 * through the clip's effects, motion blur and masks like a generator's, and is placed by the clip's transform.
 */
const PrecompLayer: React.FC<LayerProps> = (props) => {
  const { layer, below, env, cam, renderScale, maskScale, keyView, tmul = 1, tap } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const sink = useRef<Sink>({ taps: new Map(), slots: [] }).current;
  const ec = evalCtx(env, layer);
  const c = commonAt(env, layer, ec);
  const frame = compFrame(layer, env, ec);
  const fx = tap ? flatEffects(layer, ec, c) : layerEffects(layer, ec, keyView);
  const look = fx.view;
  const color = useColorFilter(tap ? { ...c, tintAmt: 0 } : c, fx.filters);
  const maskUrl = useMaskUrl(look || tap ? null : buildMask(layer, below, env, maskScale));
  const d3 = css3d(c, env.W, env.H, true);
  const cw = Math.round(env.W * renderScale);
  const ch = Math.round(env.H * renderScale);
  const stage = { x: 0, y: 0, w: env.W, h: env.H };
  const unseen = !look && !tap && c.opacity * fadeFactor(layer, env.t) * tmul <= 0;
  // a motion blur that has movement to show: the picture is placed and averaged over the shutter on a stage-sized canvas
  const mfx = !look && !tap && !unseen ? motionEffect(layer) : undefined;
  const mv = mfx ? evalParams(mfx.params, MOTION_PARAMS, ec) : null;
  const blur = mv ? planBlur({ t: env.t, fps: env.fps, v: mv, at: mediaPlacement(layer, env, cam, !!mv.camera, stage, false), W: env.W, H: env.H, k: renderScale }) : null;
  const draw = (late: boolean) => {
    const canvas = ref.current;
    if (!canvas) return;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, cw, ch);
    if (unseen || !frame) return;
    if (frame.sub.background) { ctx.fillStyle = frame.sub.background; ctx.fillRect(0, 0, cw, ch); }
    for (const s of sink.slots) {
      const g = scratch(`${layer.id}:slot`, cw, ch);
      g.clearRect(0, 0, cw, ch);
      // (footage still loading has no picture yet: it joins when its frame arrives)
      if (!s.tap.paint?.(g, renderScale)) continue;
      ctx.globalAlpha = Math.max(0, Math.min(1, s.alpha));
      ctx.globalCompositeOperation = blendOp(s.blend);
      ctx.drawImage(g.canvas, 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    effectsOnCanvas(canvas, layer, env, fx.pixel, look === 'matte');
    if (look) { setSourceFrame(layer.id, canvas, cw, ch); return; }
    if (blur) {
      const placed = applyMotionBlur(canvas, cw, ch, blur);
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(placed, 0, 0, cw, ch);
    }
    if (late) tapChanged(tap);
  };
  const live = useRef(draw);
  live.current = draw;
  useLayoutEffect(() => { draw(false); });
  // a clip inside got a new frame (footage decoded): draw again
  useLayoutEffect(() => {
    const again = () => live.current(true);
    const taps = [...sink.taps.values()];
    taps.forEach((t) => t.subs.add(again));
    return () => taps.forEach((t) => t.subs.delete(again));
  });
  if (tap) {
    // the canvas holds the picture, unplaced: place it as the page would, then the masks
    tap.paint = (g, k) => {
      if (!ref.current) return false;
      const cam0 = cameraMatrix(cam, c.depth, env.W, env.H);
      paintClip(g, ref.current, stage, cam0.multiply(layerMatrix(c, env.W, env.H)), c, c.blur * Math.abs(c.scale), c.opacity * fadeFactor(layer, env.t), k);
      const mask = buildMask(layer, below, env, maskScale);
      if (mask) {
        g.save();
        g.setTransform(new DOMMatrix().scale(k).multiply(cam0));
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(mask, 0, 0, env.W, env.H);
        g.restore();
      }
      return true;
    };
  }
  if (!frame) return null;
  const maskStyle: React.CSSProperties = maskUrl
    ? { maskImage: `url(${maskUrl})`, maskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskImage: `url(${maskUrl})`, WebkitMaskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat' }
    : {};
  const look3d: React.CSSProperties = look ? { ...fill, transform: cameraCss(cam, c.depth), ...d3.wrap } : { ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul };
  return (
    <>
      {/* the clips draw themselves for their pictures, unseen */}
      <div style={{ ...fill, opacity: 0, pointerEvents: 'none' }}>
        <Stack c={frame.sub} env={frame.inner} cam={CAM_IDENTITY} k={innerOpts(props, null)} sink={sink} />
      </div>
      {blur ? (
        // the canvas has the picture placed, camera included: the layer's mask sits in the stage's space
        <div style={{ ...look3d, ...blurSpace(cam, c.depth, env, false), ...maskStyle }}>
          {color.def}
          <div style={{ ...fill, ...blurSpace(cam, c.depth, env, true), filter: cssFilter({ ...c, blur: c.blur * Math.abs(c.scale) }, color.tid) }}>
            <canvas ref={ref} width={cw} height={ch} style={fill} />
          </div>
        </div>
      ) : (
        <div style={look ? look3d : { ...look3d, transform: cameraCss(cam, c.depth), ...maskStyle, ...d3.wrap }}>
          {color.def}
          <div style={{ ...fill, transform: d3.transform, filter: look ? undefined : cssFilter(c, color.tid) }}>
            <canvas ref={ref} width={cw} height={ch} style={fill} />
          </div>
        </div>
      )}
    </>
  );
};
