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
import { preloadScenes, watchScenes } from '../gen/scene';
import { isRigId, preloadRigs, watchRigs } from '../gen/rig';
import { loadAnalysis, type AudioData } from '../core/audio';
import { tracked } from '../core/loading';
import { analysisDir, feedsVideo, songFile } from '../core/daw';
import { evalParams } from '../core/params';
import { Tempo } from '../core/tempo';
import { isRemapped, sourceRate, sourceTime } from '../core/remap';
import { allLayers, auditionOf, belowAt, flowCovers, normalizeProject, renderedClips, shiftLyrics } from '../core/timeline';
import { clipSpan, shape, transOut, transParams, transWindows, winProgress, type TransWindow } from '../core/transitions';
import type { Layer, MediaItem, Project, Track } from '../core/types';
import { SYSTEM_FONTS } from '../gen/shapes';
import {
  CAM_IDENTITY, CAMERA_PARAMS, cameraCss, fitRect, cameraState, COMMON_PARAMS, COMP_PARAMS, css3d, cssFilter, GRADE_PARAMS, gradeSpec, tintMatrix, TRAIL_PARAMS, VIDEO_PARAMS, MEDIA_PARAMS,
  type GradeSpec,
  type CamState,
} from './common';
import { KEY_PARAMS, keySpec, type KeyView } from './chromaKey';
import { buildMask, drawGen, evalCtx, scratch, type Env } from './draw';
import { ExactVideo } from './ExactVideo';
import { feedbackFrame } from './feedback';
import { isRemote, useKeyer } from './useKeyer';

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
  /** editor: show just this clip, as its raw footage (picking the key colour) or its key matte */
  keyView?: KeyView | null;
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
 * Images + scene files used by generator layers / masks: preloaded before the first frame renders (Remotion), hot-reloaded
 * in the editor. Returns a version that changes whenever something finished loading, so the canvases redraw.
 */
function useGenAssets(project: Project, asset: (p: string) => string, media: Map<string, MediaItem>) {
  configureAssets(asset, media);
  const ver = useSyncExternalStore(onAssets, assetsVersion);
  const uses = useMemo(
    () => allLayers(project).flatMap((l) => [{ gen: l.gen, params: l.params as Record<string, unknown> }, ...l.masks.map((m) => ({ gen: m.gen, params: m.params as Record<string, unknown> }))])
      .filter((u) => u.gen === 'image' || u.gen === 'mesh' || u.gen === 'faces' || u.gen === 'bgfade' || u.gen?.startsWith('scene:') || isRigId(u.gen)),
    [project.layers, project.comps],
  );
  // Morph transitions between two pictures: their mesh, pictures, flow and layer pixels (loaded before the first frame)
  const morphs = useMemo(() => [project, ...(project.comps ?? [])].flatMap((c) => [...transWindows(c.layers).values()]
    .filter((w) => w.tr.type === 'morph').flatMap((w) => { const s = picturesOf(w.from, w.to, media); return s ? [{ rig: rigIdOf(transParams(w.tr), s[0], s[1]), a: s[0], b: s[1] }] : []; })),
  [project.layers, project.comps, media]);
  const key = JSON.stringify(morphs) + JSON.stringify(uses.map((u) => [u.gen, u.gen === 'image' || u.gen === 'mesh' ? u.params.src : u.gen === 'faces' ? [u.params.folder, u.params.count] : u.gen === 'bgfade' ? u.params.images : Object.entries(u.params).filter(([k]) => k.startsWith('tex_'))]));
  const rendering = getRemotionEnvironment().isRendering;
  useLayoutEffect(() => {
    if (!uses.length && !morphs.length) return;
    const h = delayRender(`Loading scenes / images`);
    Promise.all([preloadScenes(uses), preloadRigs(uses), preloadMorphs(morphs).then(() => []), preloadImages([...uses.filter((u) => u.gen === 'image' || u.gen === 'mesh').map((u) => String(u.params.src ?? '')).filter((r) => !r.startsWith('layer:')), ...uses.filter((u) => u.gen === 'faces').flatMap((u) => faceRefs(u.params)), ...uses.filter((u) => u.gen === 'bgfade').flatMap((u) => bgRefs(u.params))])])
      .then(([sceneProblems, rigProblems]) => {
        const problems = [...sceneProblems, ...rigProblems];
        // the editor shows scene errors on the layer; a final render must not silently drop a layer
        if (problems.length && rendering) cancelRender(new Error(`scene / skeleton error:\n${problems.join('\n')}`));
        else continueRender(h);
      })
      .catch((e) => cancelRender(e));
  }, [key]);
  useEffect(() => {
    if (!rendering) {
      watchScenes();
      watchRigs();
    }
  }, []);
  return ver;
}

export const MV: React.FC<MVProps> = ({ project: raw, media, assetBase, useProxies, renderScale = 1, maskScale = 0.5, comp: compId, skip, mixVersion, keyView }) => {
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
  useGenAssets(project, asset, mediaMap); // re-renders (→ redraws) when scenes / images land
  const tempo = useMemo(() => new Tempo(project.tempo, audio?.meta.beats ?? [], project.duration), [project.tempo, audio, project.duration]);
  const sub = compId ? project.comps?.find((c) => c.id === compId) : undefined;
  // a comp edited on its own plays the song from its audition point: local 0 = song time `off`
  const off = sub ? auditionOf(project, sub.id) : 0;
  const t = frame / fps;
  const env: Env = {
    t, fps, W, H, media: mediaMap, project, depth: 0,
    audio: audio?.shifted(off) ?? null, tempo: tempo.shifted(off), lyrics: shiftLyrics(project.lyrics, off),
    layers: (sub ?? project).layers,
  };
  let cam: CamState = CAM_IDENTITY;
  if (project.camera && !sub) {
    const cv = evalParams(project.camera, CAMERA_PARAMS, { t, audio, tempo, layerStart: 0, layerEnd: project.duration });
    cam = cameraState(cv);
  }
  const k: StackOpts = { asset, useProxies: !!useProxies, renderScale, maskScale, fontVer, keyView };
  const audioEl = song ? <Audio src={asset(song) + (dawMix && mixVersion ? `?v=${mixVersion}` : '')} trimBefore={off > 0 ? Math.round(off * fps) : undefined} /> : null;
  if (skip?.(frame)) return <AbsoluteFill style={{ background: '#000' }}>{audioEl}</AbsoluteFill>;

  return (
    <AbsoluteFill style={{ background: sub ? sub.background ?? '#000' : project.background }}>
      {audioEl}
      <AbsoluteFill style={{ isolation: 'isolate', overflow: 'hidden' }}>
        <Stack c={sub ?? project} env={env} cam={cam} k={k} />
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

/**
 * One composition's clips, composited bottom → top (tracks, then start time on a track). A clip is on screen over its
 * span widened by its transitions (core/transitions.ts): a cross fade ramps the incoming clip's opacity over the
 * outgoing one; a morph draws both as one in-between picture (in the incoming clip's slot).
 */
const Stack: React.FC<{ c: { tracks: Track[]; layers: Layer[] }; env: Env; cam: CamState; k: StackOpts }> = ({ c, env, cam, k }) => {
  const all = renderedClips(c);
  // looking at one clip's key: it alone
  const focus = k.keyView ? all.filter((l) => l.id === k.keyView!.id) : [];
  const stack = focus.length ? focus : all;
  const wins = transWindows(c.layers);
  const shown = new Set(stack.map((l) => l.id));
  const fps = env.fps;
  const t = env.t;
  return (
    <>
      {stack.map((l, i) => {
        const span = clipSpan(c.layers, l);
        let tmul = 1;
        let morph: MorphInfo | null = null;
        const tin = wins.get(l.id);
        if (tin && t >= tin.w0 && t < tin.w1) {
          const x = winProgress(tin, t), tp = transParams(tin.tr);
          const pair = tin.tr.type === 'morph' && shown.has(tin.from.id) ? clipMorph(tin, tp, env) : null;
          // the incoming clip draws the in-between of both; its own picture waits underneath, invisible
          if (pair) { morph = { from: tin.from, pair, x, tp }; tmul = 0; }
          else tmul *= shape(tp.curve ?? tp.easing, x);
        }
        const tout = transOut(c.layers, l);
        if (tout && t >= tout.w0 && t < tout.w1) {
          const x = winProgress(tout, t), tp = transParams(tout.tr);
          if (tout.tr.type === 'morph' && shown.has(tout.to.id) && clipMorph(tout, tp, env)) tmul = 0; // drawn by the incoming clip
          else if (tp.fadeOut === true) tmul *= 1 - shape(tp.curve ?? tp.easing, x);
        }
        // generators and compositions draw from env.t; footage plays in a Sequence placed on the enclosing timeline
        const on = t >= span.start && t < span.end;
        // the Sequence starts on a rounded frame: keep footage invisible on a frame that falls just outside its span
        if (!on) tmul = 0;
        const props: LayerProps = { ...k, layer: l, below: belowAt(stack, i, t), env, cam, tmul };
        if (l.kind === 'gen') return on && tmul > 0 ? <GenLayer key={l.id} {...props} /> : null;
        if (l.kind === 'comp') return on && tmul > 0 ? <CompLayer key={l.id} {...props} /> : null;
        // a time-remapped clip (its own, or a comp around it) asks for the source second of this very moment: no Sequence
        if (env.warp !== undefined || isRemapped(l)) {
          return (
            <React.Fragment key={l.id}>
              {on ? <MediaLayer {...props} exact /> : null}
              {morph ? <MorphLayer {...props} tmul={1} m={morph} /> : null}
            </React.Fragment>
          );
        }
        const from = (env.f0 ?? 0) + Math.round(span.start * fps);
        const dur = Math.max(1, Math.round((span.end - span.start) * fps));
        return (
          <React.Fragment key={l.id}>
            <Sequence from={from} durationInFrames={dur} layout="none" name={l.name}>
              <MediaLayer {...props} preRoll={l.start - span.start} />
            </Sequence>
            {morph ? <MorphLayer {...props} tmul={1} m={morph} /> : null}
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
 * Per-layer SVG colour filter, referenced from the CSS filter chain as url(#id): the tint matrix, then the colour grade
 * (per-channel curves → hue / saturation → vibrance). See gradeSpec in comp/common.ts.
 */
const ColorDef: React.FC<{ id: string; tint: string | null; grade: GradeSpec | null; region?: React.SVGProps<SVGFilterElement> }> = ({ id, tint, grade, region }) => {
  const nodes: React.ReactNode[] = [];
  let last = 'SourceGraphic';
  if (tint) { nodes.push(<feColorMatrix key="t" in={last} type="matrix" values={tint} result="t" />); last = 't'; }
  if (grade?.tables) {
    const [r, g, b] = grade.tables;
    nodes.push(
      <feComponentTransfer key="c" in={last} result="c">
        <feFuncR type="table" tableValues={r} />
        <feFuncG type="table" tableValues={g} />
        <feFuncB type="table" tableValues={b} />
      </feComponentTransfer>,
    );
    last = 'c';
  }
  if (grade?.matrix) { nodes.push(<feColorMatrix key="m" in={last} type="matrix" values={grade.matrix} result="m" />); last = 'm'; }
  const v = grade?.vibrance ?? 0;
  if (v) {
    // vibrance = blend toward a (de)saturated copy, weighted by how muted each pixel is:
    //   chroma = (|R−G| + |G−B| + |B−R|) / 2 = max − min ; weight w = |v| · (1 − chroma)
    // The weight maps carry alpha ½ so the premultiplied arithmetic keeps the layer's alpha; ×2 restores the colour.
    const a = Math.abs(v);
    const wRow = `${-a / 2} ${-a / 2} ${-a / 2} 0 ${a}`;
    const iRow = `${a / 2} ${a / 2} ${a / 2} 0 ${1 - a}`;
    nodes.push(
      <feColorMatrix key="v0" in={last} type="saturate" values={v > 0 ? '2.2' : '0'} result="vt" />,
      <feColorMatrix key="v1" in={last} type="matrix" values="0.5 -0.5 0 0 0.5  0 0.5 -0.5 0 0.5  -0.5 0 0.5 0 0.5  0 0 0 0 1" result="vd" />,
      <feComponentTransfer key="v2" in="vd" result="va">
        <feFuncR type="table" tableValues="1 0 1" />
        <feFuncG type="table" tableValues="1 0 1" />
        <feFuncB type="table" tableValues="1 0 1" />
      </feComponentTransfer>,
      <feColorMatrix key="v3" in="va" type="matrix" values={`${wRow}  ${wRow}  ${wRow}  0 0 0 0 0.5`} result="vw" />,
      <feColorMatrix key="v4" in="va" type="matrix" values={`${iRow}  ${iRow}  ${iRow}  0 0 0 0 0.5`} result="vi" />,
      <feComposite key="v5" in="vt" in2="vw" operator="arithmetic" k1={1} result="v6" />,
      <feComposite key="v7" in={last} in2="vi" operator="arithmetic" k1={1} result="v8" />,
      <feComposite key="v9" in="v6" in2="v8" operator="arithmetic" k2={1} k3={1} result="v10" />,
      <feColorMatrix key="v11" in="v10" type="matrix" values="2 0 0 0 0  0 2 0 0 0  0 0 2 0 0  0 0 0 1 0" />,
    );
  }
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden>
      <filter id={id} colorInterpolationFilters="sRGB" {...region}>{nodes}</filter>
    </svg>
  );
};

/** the layer's colour filter (tint + grade), or none when both are neutral */
function useTint(c: Record<string, any>, layer: Layer, ec: ReturnType<typeof evalCtx>, region?: React.SVGProps<SVGFilterElement>): { tid: string | null; def: React.ReactNode } {
  const id = 'col' + useId().replace(/[^\w-]/g, '');
  const tint = tintMatrix(c);
  const grade = gradeSpec(evalParams(layer.params, GRADE_PARAMS, ec));
  return tint || grade ? { tid: id, def: <ColorDef id={id} tint={tint} grade={grade} region={region} /> } : { tid: null, def: null };
}

const GenLayer: React.FC<LayerProps> = ({ layer, below, env, cam, renderScale, maskScale, tmul = 1 }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ec0 = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec0);
  const tint = useTint(c, layer, ec0);
  const d3 = css3d(c, env.W, env.H, false);
  const cw = Math.round(env.W * renderScale);
  const ch = Math.round(env.H * renderScale);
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
      drawGen(ctx, layer.gen, layer.params, env, layer, true);
    }
    const mask = buildMask(layer, below, env, maskScale);
    if (mask) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, cw, ch);
      ctx.globalCompositeOperation = 'source-over';
    }
  });
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, transform: cameraCss(cam, c.depth), ...d3.wrap }}>
      {tint.def}
      <canvas ref={ref} width={cw} height={ch} style={{ ...fill, transform: d3.transform, filter: cssFilter(c, tint.tid) }} />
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

const MediaLayer: React.FC<LayerProps> = ({ layer, below, env, cam, asset, useProxies, maskScale, keyView, tmul = 1, preRoll = 0, exact }) => {
  const item = layer.media ? env.media.get(layer.media) : undefined;
  const ec = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  const m = evalParams(layer.params, layer.kind === 'video' ? VIDEO_PARAMS : MEDIA_PARAMS, ec);
  const maskUrl = useMaskUrl(buildMask(layer, below, env, maskScale));
  // where the fitted footage sits, in stage px: with `cover` it reaches past the stage, and the element takes that whole
  // rect, so scaling / moving the clip brings the rest of the picture into view
  const r = fitRect(m.fit, item?.width ?? 0, item?.height ?? 0, env.W, env.H, m.focusX, m.focusY);
  const tint = useTint(c, layer, ec, filterRegion(r, env.W, env.H));
  const spec = keySpec(evalParams(layer.params, KEY_PARAMS, ec));
  const look = keyView?.id === layer.id ? keyView.view : null;
  const keyed = !!item && (!!spec || !!look);
  // the file the clip plays: with optical flow its interpolated copy, which has the same timing, only more frames, and
  // starts at source second `from` — swap the file and shift the in-point; outside its range the original frames play
  const flow = item && layer.kind === 'video' && m.flow && item.flow && flowCovers(item.flow, layer, item) ? item.flow : null;
  const src = !item ? '' : asset(flow ? (useProxies && flow.proxy ? flow.proxy : flow.src) : useProxies && item.proxy ? item.proxy : item.src);
  const keyer = useKeyer(layer.id, {
    active: keyed, spec, view: look === 'pick' ? 'source' : look === 'matte' ? 'matte' : 'result',
    fullW: item?.width ?? 0, image: layer.kind === 'image' ? src : null,
  });
  if (!item) return null;
  const d3 = css3d(c, env.W, env.H, true);
  const base = flow ? flow.from ?? 0 : 0;
  const srcDur = flow ? (flow.to ?? item.duration) - base : item.duration;
  const mediaStyle: React.CSSProperties = {
    position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, maxWidth: 'none', maxHeight: 'none',
    // (these two only act while the media's size is unknown and the rect is the stage)
    objectFit: m.fit,
    objectPosition: `${m.focusX * 100}% ${m.focusY * 100}%`,
    // mirrored about the stage centre
    transform: m.flipX ? 'scaleX(-1)' : undefined,
    transformOrigin: `${env.W / 2 - r.x}px 50%`,
  };
  // keyed: the footage element only feeds frames (invisible), the canvas over it shows the result
  const playStyle: React.CSSProperties = keyed ? { ...mediaStyle, opacity: 0 } : mediaStyle;
  const feed = keyed ? { onVideoFrame: keyer.onFrame, crossOrigin: isRemote(src) ? ('anonymous' as const) : undefined } : {};
  let content: React.ReactNode;
  if (layer.kind === 'image') {
    content = keyed ? null : <Img src={src} style={mediaStyle} />;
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
  return (
    <div style={outer}>
      {tint.def}
      <div style={{ ...fill, transform: d3.transform, filter: look ? undefined : cssFilter(c, tint.tid) }}>
        {content}
        {keyed ? <canvas ref={keyer.canvas} style={mediaStyle} /> : null}
      </div>
    </div>
  );
};


interface MorphInfo { from: Layer; pair: MorphPair; x: number; tp: Record<string, unknown> }

/**
 * A Morph transition between two pictures, drawn in the incoming clip's slot with its look (opacity, blend,
 * colour, masks, 3D turn). Each picture is placed exactly like its image clip shows it (fit, focus, flip, offset /
 * rotation / scale) and the warp glides from the outgoing clip's placement to the incoming one's, so the hand-off at
 * both ends of the window is seamless.
 */
const MorphLayer: React.FC<LayerProps & { m: MorphInfo }> = ({ layer, below, env, cam, renderScale, maskScale, m }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ec = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  const tint = useTint(c, layer, ec);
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
      const cc = evalParams(l.params, COMMON_PARAMS, e);
      const mm = evalParams(l.params, MEDIA_PARAMS, e);
      const r = fitRect(mm.fit, w, h, W, H, mm.focusX, mm.focusY);
      let M = new DOMMatrix().scale(renderScale).translate(W / 2 + cc.x, H / 2 + cc.y).rotate(cc.rotation).scale(cc.scale).translate(-W / 2, -H / 2);
      if (mm.flipX) M = M.translate(W / 2, 0).scale(-1, 1).translate(-W / 2, 0);
      return M.translate(r.x, r.y).scale(r.w / w, r.h / h);
    };
    drawMorph(ctx, m.pair, m.x, m.tp, place(m.from, m.pair.pics[0]), place(layer, m.pair.pics[1]));
    const mask = buildMask(layer, below, env, maskScale);
    if (mask) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0, cw, ch);
      ctx.globalCompositeOperation = 'source-over';
    }
  });
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t), transform: cameraCss(cam, c.depth), ...d3.wrap }}>
      {tint.def}
      <canvas ref={ref} width={cw} height={ch} style={{ ...fill, transform: d3.transform, filter: cssFilter(c, tint.tid) }} />
    </div>
  );
};

/**
 * A composition placed as a clip: its clips render on the comp's local clock (t - start + in-point, looping when on),
 * inside this clip's transform / opacity / blend / masks. Audio and beats inside follow the song at this spot.
 */
const CompLayer: React.FC<LayerProps> = (props) => {
  const { layer, below, env, cam, maskScale, tmul = 1 } = props;
  const k: StackOpts = { asset: props.asset, useProxies: props.useProxies, renderScale: props.renderScale, maskScale: props.maskScale, fontVer: props.fontVer, keyView: props.keyView };
  const sub = env.project?.comps?.find((c) => c.id === layer.comp);
  const ec = evalCtx(env, layer);
  const c = evalParams(layer.params, COMMON_PARAMS, ec);
  const m = evalParams(layer.params, COMP_PARAMS, ec);
  const maskUrl = useMaskUrl(buildMask(layer, below, env, maskScale));
  const tint = useTint(c, layer, ec);
  const depth = env.depth ?? 0;
  if (!sub || depth >= MAX_DEPTH) return null;
  const fps = env.fps;
  const off = Math.max(0, Number(m.offset) || 0);
  const period = sub.duration - off;
  const loop = !!m.loop && period > 1 / fps;
  const into = env.t - layer.start;
  const remap = isRemapped(layer);
  // before its start (a transition into it): the comp from before its in-point, as far as it goes.
  // Time remap: the comp second the curve says, its last frame held at the end
  const local = remap ? Math.min(sourceTime(layer, env.t, sub.duration), Math.max(0, sub.duration - 1 / fps))
    : into < 0 ? Math.max(0, off + into) : off + (loop ? into % period : into);
  // the parent clock runs `dt` ahead of the comp's: song-time views shift by it, and its footage is placed at f0
  const dt = env.t - local;
  const inner: Env = {
    ...env, t: local, layers: sub.layers, depth: depth + 1, f0: (env.f0 ?? 0) + Math.round(dt * fps),
    warp: remap ? sourceRate(layer, env.t) * (env.warp ?? 1) : env.warp,
    audio: env.audio?.shifted(dt) ?? null, tempo: env.tempo.shifted(dt), lyrics: shiftLyrics(env.lyrics, dt),
  };
  const d3 = css3d(c, env.W, env.H, true);
  const maskStyle: React.CSSProperties = maskUrl
    ? { maskImage: `url(${maskUrl})`, maskSize: '100% 100%', maskRepeat: 'no-repeat', WebkitMaskImage: `url(${maskUrl})`, WebkitMaskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat' }
    : {};
  return (
    <div style={{ ...fill, mixBlendMode: layer.blend, opacity: c.opacity * fadeFactor(layer, env.t) * tmul, transform: cameraCss(cam, c.depth), ...maskStyle, ...d3.wrap }}>
      {tint.def}
      <div style={{ ...fill, transform: d3.transform, filter: cssFilter(c, tint.tid), overflow: 'hidden', isolation: 'isolate', background: sub.background }}>
        <Stack c={sub} env={inner} cam={CAM_IDENTITY} k={k} />
      </div>
    </div>
  );
};
