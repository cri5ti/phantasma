// Project schema. Everything is serialisable JSON; times are in seconds.

export type Easing = 'linear' | 'bezier' | 'hold' | 'holdNext' | 'easeIn' | 'easeOut' | 'easeInOut' | 'expoIn' | 'expoOut' | 'backIn' | 'backOut';

export interface Keyframe {
  t: number; // absolute song time (s)
  v: Prim;
  e?: Easing; // easing from this key to the next
  /** bezier handles of a number key (curve.ts), in (seconds, value) from the key; absent = automatic (smooth) */
  hi?: [number, number];
  ho?: [number, number];
  /** the two handles move on their own (else dragging one keeps the other in line) */
  br?: boolean;
}

export type ModSource =
  | 'rms' | 'bass' | 'mid' | 'high' | 'onset' | 'centroid'
  | 'beat' | 'bar' | 'lfo' | 'sectionProgress' | 'layerProgress';

/** Audio/time modulation added on top of the (keyframed) base value: v = base + amount * shape(source). */
export interface Modulation {
  src: ModSource;
  amount: number;
  /** peak-hold release in seconds for audio sources; decay time for beat/bar pulses; period (beats) for lfo */
  release?: number;
  /** exponent applied to the 0..1 source (gamma) */
  curve?: number;
  /** lower threshold: source below it is treated as 0, rest rescaled */
  gate?: number;
}

export type Prim = number | string | boolean;

export interface Animated {
  $k?: Keyframe[];
  $mod?: Modulation[];
  /** base value when there are no keyframes */
  v?: Prim;
}

export type ParamValue = Prim | Animated;
export type ParamMap = Record<string, ParamValue>;

export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference'
  | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity' | 'plus-lighter';

export const BLEND_MODES: BlendMode[] = [
  'normal', 'screen', 'plus-lighter', 'multiply', 'overlay', 'soft-light', 'hard-light',
  'color-dodge', 'color-burn', 'darken', 'lighten', 'difference', 'exclusion',
  'hue', 'saturation', 'color', 'luminosity',
];

/** how a shape (or a whole mask) combines with what is already built above it */
export type MaskOp = 'add' | 'subtract' | 'intersect';

/** a point of a path: where it is, and (curves) its handles as offsets from it — `i` leads in from the previous point, `o` out to the next */
export interface MaskPoint {
  x: number;
  y: number;
  i?: [number, number];
  o?: [number, number];
}

/** one closed path of a path mask (corner points, or curves through handles), in the mask's space (see Mask.space) */
export interface MaskShape {
  id: string;
  enabled: boolean;
  /** at least 3 once drawn */
  pts: MaskPoint[];
  /** include / exclude / intersect with the shapes above it in the same mask */
  op: MaskOp;
  /** edge softness in px (blur spread over the edge) */
  feather: number;
  /** px the edge grows (+) or shrinks (−) */
  expand: number;
  /** 0–1: how much of the picture this shape lets through */
  opacity: number;
}

/**
 * A clip's mask. `kind` 'layer' (the default, and what a mask without `kind` is) draws a generator (shape, text,
 * gradient, a visualizer…) as alpha or luminance; 'path' is drawn by hand as paths (`shapes`) on the player.
 */
export interface Mask {
  id: string;
  enabled: boolean;
  kind?: 'layer' | 'path';
  /** layer mask: generator id drawn to build the mask */
  gen: string;
  params: ParamMap;
  /** path mask: the shapes, bottom → top */
  shapes?: MaskShape[];
  /**
   * path mask: what the points are measured in. 'clip' (the default): the clip's own space, so the mask moves, scales
   * and turns with the clip's transform. 'canvas': the frame, fixed whatever the clip does. (Both follow the camera.)
   */
  space?: 'clip' | 'canvas';
  /** how this mask combines with the ones above it */
  op: MaskOp;
  mode: 'alpha' | 'luminance';
  invert: boolean;
  feather: number; // px blur
  /** 0–1, of the whole mask (default 1) */
  opacity?: number;
}

/** an effect on a clip: applied to its picture in list order (comp/effects) */
export interface Effect {
  id: string;
  /** 'color' | 'recolor' | 'key' | 'edgeblur' | 'motionblur' | 'sharpen' | 'compression' | 'bands' | 'track' | 'shader:<project-relative path>' */
  type: string;
  enabled: boolean;
  params: ParamMap;
}

/** `audio`: a stretch of a sound file on an audio track (core/clipSound.ts); it has no picture and never renders */
export type LayerKind = 'video' | 'image' | 'gen' | 'comp' | 'audio';

/** A timeline row. Clips (layers) sit on a track by `layer.track`; tracks stack bottom → top. */
export interface Track {
  id: string;
  name: string;
  /** eye off: nothing on the track renders */
  hidden?: boolean;
  solo?: boolean;
  /** clips can't be moved / trimmed */
  locked?: boolean;
  color?: string;
  /** an audio track holds audio clips (`Layer.kind` 'audio') and is a mixer strip: `hidden` mutes it, `solo` solos it.
   *  Video tracks leave this out. */
  kind?: 'audio';
  /** audio track: fader (dB), pan (-1 left … 1 right) and effects (the DAW's, in list order) */
  volume?: number;
  pan?: number;
  fx?: DawEffect[];
}

/**
 * A composition used as media: its own tracks + clips on a local timeline (0..duration), placed in another
 * composition as a `kind: 'comp'` layer. Same size / fps as the project. Audio and beat sources inside follow the song
 * at the place the comp plays (see core/timeline.ts).
 */
/**
 * How footage (and any picture) is enlarged when it covers more output pixels than it has: bilinear = the GPU's plain
 * filter (softest) · bicubic = Catmull-Rom · lanczos = Lanczos-3 (sharpest). Unset: bicubic.
 */
export type Resample = 'bilinear' | 'bicubic' | 'lanczos';
export const RESAMPLE_MODES: [Resample, string][] = [['bilinear', 'Bilinear (soft)'], ['bicubic', 'Bicubic'], ['lanczos', 'Lanczos (sharpest)']];
export const RESAMPLE_HINT = 'how footage and pictures are enlarged when the canvas is bigger than they are (720p on a 4K canvas): bilinear is the GPU\'s plain filter and the softest; bicubic (Catmull-Rom) is cleaner and sharper; Lanczos-3 is the sharpest and the slowest. Ringing along edges is held back in both. Pictures shown smaller than they are are not affected. Add a Sharpen effect to a clip for more bite.';

export interface Comp {
  id: string;
  name: string;
  duration: number;
  /** true: the duration follows the end of the last clip (core/timeline.ts syncAutoDuration) */
  autoDuration?: boolean;
  /** bottom → top */
  tracks: Track[];
  layers: Layer[];
  groups?: Group[];
  /** fill behind the comp's clips; none = transparent */
  background?: string;
  /** its own picture size and frame rate; unset: the project's (core/output.ts) */
  width?: number;
  height?: number;
  fps?: number;
  /** how its clips are enlarged; unset: the project's */
  resample?: Resample;
  /** song time the comp's 0 lines up with while it's edited on its own (audio, beat grid); default: its first use */
  audition?: number;
  color?: string;
  /** a storyboard: the script's timing, kept in step with the script (core/storyboardComp.ts). Silent: no song, tempo grid or lyrics.
   *  One comp per scene of the script (`storyboard.scene`) and one master that places them in order and holds the settings
   *  (core/storyboardScenes.ts). */
  kind?: 'storyboard';
  storyboard?: {
    /** master: seconds per word and per reading, see core/storyboard.ts Pace */ pace?: { speech: number; reading: number };
    /** master: false = the ripple edit mode is off (on by default) */ ripple?: boolean;
    /** a scene's comp: the script node (the scene) it times */ scene?: string;
    /** a scene's comp: its length is still the script's estimate */ estimated?: boolean;
    /** a scene's comp: its length cannot be changed from the storyboard */ locked?: boolean;
  };
}

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  /** track id in the layer's composition */
  track?: string;
  enabled: boolean;
  solo?: boolean;
  locked?: boolean;
  start: number;
  end: number;
  /** fade in/out (s) applied to opacity */
  fadeIn: number;
  fadeOut: number;
  blend: BlendMode;
  /** Photoshop-style clipping: only visible where the layer directly below has alpha */
  clipBelow?: boolean;
  /** media id from media.json (video/image) */
  media?: string;
  /** composition id (kind === 'comp') */
  comp?: string;
  /** generator id (kind === 'gen') */
  gen?: string;
  /** common transform/filter params + media/generator specific params */
  params: ParamMap;
  masks: Mask[];
  /** effects on the clip's picture, first applied first */
  effects?: Effect[];
  color?: string; // timeline tint
  /** number of the tag the clip wears (Project.tags): it shows in that colour */
  tag?: number;
  /** transition INTO this clip from the clip right before it on its track (see core/transitions.ts) */
  trans?: Transition;
  /** a storyboard's clip: the script line it follows (`line`: its place among its node's dialogue lines and action paragraphs; -1 = the scene itself) */
  script?: { node: string; line: number };
  /** a storyboard picture: the id of the script clip (a line, an action block or a scene) it follows: it keeps its in and out *relative to* that clip (the same share of its length), so it moves and stretches with it. Free when absent or when that clip is gone */
  anchor?: string;
  /** a storyboard picture: the Plan card it was made from (to show it, or swap in what is generated for it) */
  card?: { board: string; id: string };
  /** a video clip's own sound, mixed with the song (core/clipSound.ts) */
  sound?: ClipSound;
  /** the template the clip uses (core/templates.ts). `at`: the second of the composition its keyframes count from; it moves with the clip, not with a
   *  trim, like the clip's keys. `cutIn` / `cutOut`: a cut made this edge, so the template's fade isn't on it */
  tpl?: { id: string; at: number; cutIn?: boolean; cutOut?: boolean };
}

/** Settings that several clips share (core/templates.ts). Keyframe times count from the clip's `tpl.at`. */
export interface ClipTemplate {
  id: string;
  name: string;
  /** the kind of clip it was made from: what it can set */
  kind: LayerKind;
  params: ParamMap;
  fadeIn: number;
  fadeOut: number;
  blend?: BlendMode;
  clipBelow?: boolean;
  masks?: Mask[];
  effects?: Effect[];
  /** absent: it was made from a clip without sound, and leaves a clip's sound alone */
  sound?: { gain?: number; fx?: DawEffect[] };
}

/** A clip's sound: the video's audio extracted to a WAV (`src`), or a Wave edit of it (`wave:<id>`), or a baked
 *  file. Played from the clip's in-point at its speed, with its fades. An audio clip (kind 'audio') is all sound:
 *  `on` is true and `len` is the length of the file. */
export interface ClipSound {
  on: boolean;
  src: string;
  /** dB */
  gain?: number;
  /** audio clips: seconds the sound file lasts (what the clip can show of it; a Wave edit's length) */
  len?: number;
  /** a video clip whose sound was split off to an audio clip: the audio clip's id (the video stays silent) */
  split?: string;
  /** effects on this clip's sound (the DAW's, in list order), before its track's strip */
  fx?: DawEffect[];
}

/** a built-in, or a transition shader ("shader:<file>", gen/userShaders.ts) */
export type TransitionType = 'crossfade' | 'morph' | 'smoothcut' | `shader:${string}`;

/**
 * A transition at the cut between two clips on one track (stored on the incoming clip). It runs from `a` seconds
 * before the cut (the outgoing clip plays on past its end) to `b` seconds after it (the incoming clip starts showing
 * that much before its start), so clips keep butting against each other on the timeline.
 */
export interface Transition {
  type: TransitionType;
  /** seconds before the cut (taken from the outgoing clip) */
  a: number;
  /** seconds after the cut (taken from the incoming clip) */
  b: number;
  /** type-specific settings (TRANSITIONS[type].params) */
  params?: Record<string, Prim>;
}

export interface TempoSection {
  start: number;
  end: number;
  bpm: number;
  /** time of a downbeat inside (or before) the section; grid is anchored here */
  beatOffset: number;
  beatsPerBar: number;
  label: string;
  color?: string;
}

export interface Marker {
  t: number;
  label: string;
}

/** a numbered colour label for timeline clips (core/tags.ts); `n` is its key, 1…9 */
export interface Tag {
  n: number;
  color: string;
  label: string;
}

/** the project folder's format, kept in the project file's `version`: 2 = phantasma.json, media/, media.json, derived/,
 *  _backup/ (server/layout.ts). The server opens a folder with an older one through scripts/migrate-layout.mjs first */
export const PROJECT_VERSION = 3;

export interface Project {
  /** the folder's format (PROJECT_VERSION): set by the server, kept as it is on disk when the editor saves */
  version: number;
  name: string;
  audio: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  /** how clips are enlarged in the main composition (and in compositions that set none) */
  resample?: Resample;
  tempo: TempoSection[];
  markers: Marker[];
  /** timeline rows of the main composition, bottom → top (compositing order) */
  tracks: Track[];
  /** clips of the main composition; each sits on a track (`layer.track`) */
  layers: Layer[];
  /** compositions usable as media (nested timelines) */
  comps?: Comp[];
  /** clip templates: settings shared by the clips that use them, in any composition */
  templates?: ClipTemplate[];
  /**
   * folders (or files) under the project folder that footage is picked from; unset = media/ (older projects: the
   * folders their media already came from).
   */
  mediaFolders?: string[];
  /** the Plan stage: boards of cards, the default one (`plan.main`) and the plan timeline */
  plan?: Plan;
  /** the tags clips can wear (unset: the default five) */
  tags?: Tag[];
  /** word-timed lyrics for timeline syncing */
  lyrics?: Lyrics;
  /** lyric sheet (writing stage): structure in bars, lyrics, arrangement layers, tags */
  sheet?: LyricSheet;
  /** the sheet version tagged as the main lyrics (unset: the working sheet). Only the main one drives the timed lyrics */
  mainSheet?: { id: string; name: string };
  /** precise sync points (right-click the timeline) */
  cues?: Cue[];
  /** project camera: pan / zoom / roll + slow drift + beat bounce; layers follow by their Parallax depth */
  camera?: ParamMap;
  /** timeline organisation: layer groups on group rows (focus = timeline filter, compositing unchanged) */
  groups?: Group[];
  /** DAW stage: stem tracks cut into blocks, mixer, effects (see src/core/daw.ts) */
  daw?: DawSession;
  /** stem audios by id: DAW sessions that are one sound of the media library each (src/core/stems.ts). Kept in their folders, not in phantasma.json */
  stems?: Record<string, StemDoc>;
  /** Wave stage: audio being edited, not baked yet (see src/core/wave.ts) */
  waves?: WaveEdit[];
  /** POC stage: scenes solved from reference pictures (src/core/resolve/types.ts) */
  poc?: import('./resolve/types').PocDoc;
  /** history: the snapshot each scope's working state was loaded from / last saved as (lyrics keep theirs in sheet.version) */
  bases?: Record<string, { id: string; name: string }>;
  /** the optional stages shown in the top bar (unset: the default set). A view choice, not an edit: kept in the project, never in the history */
  stages?: string[];
  /** analyzer warnings the user dismissed (core/analyzers: the key of each finding) */
  dismissed?: string[];
  /** this project's settings (src/core/settings: the keys whose scope is 'project'); unset keys are the defaults. Not in the history */
  settings?: Record<string, unknown>;
}

// ---- DAW stage -----------------------------------------------------------------------------------------
// Times in seconds on the song clock. Volumes in dB. Sources are project-relative audio paths (stems/…).

export interface DawSession {
  /** own grid (used when the project has no tempo map, or songTempo is off) */
  bpm: number;
  beatsPerBar: number;
  /** time of a downbeat (bar 1) */
  offset: number;
  /** follow project.tempo when it has sections */
  songTempo?: boolean;
  /** master fader (dB) */
  master: number;
  tracks: DawTrack[];
  /** the video stages (Edit, render, audio-reactive layers) use this mix instead of the song file */
  toVideo?: boolean;
  /** word-timed lyrics carried by a vocal stem (stem time); project.lyrics is their projection (core/dawLyrics.ts) */
  lyrics?: DawLyrics;
}

/** a stem audio: a folder in a media folder holding stems, their DAW session (stems.json) and its mix (core/stems.ts) */
export interface StemDoc {
  id: string;
  name: string;
  /** its folder (project-relative) */
  dir: string;
  /** sources are project-relative here; the ones in the folder are "./<file>" in stems.json */
  session: DawSession;
  /** just made: the blocks are not cut from the stems yet */
  fresh?: boolean;
  /** the mix.wav on disk: the session it was bounced from (stemHash) and its length */
  mix?: { hash: string; duration: number };
}

export interface DawLyrics {
  /** the stem the words are timed on (project-relative) */
  src: string;
  lines: LyricLine[];
  source?: Lyrics['source'];
}

export interface DawTrack {
  id: string;
  name: string;
  color: string;
  /** the stem this track was made from (new blocks / re-detect read it) */
  src: string;
  volume: number;
  /** -1 (left) … 1 (right) */
  pan: number;
  mute?: boolean;
  solo?: boolean;
  fx: DawEffect[];
  blocks: DawBlock[];
}

export interface DawBlock {
  id: string;
  src: string;
  /** timeline position (s) */
  start: number;
  /** where in the source it starts (s) */
  offset: number;
  dur: number;
  /** dB */
  gain?: number;
  fadeIn?: number;
  fadeOut?: number;
  mute?: boolean;
  /** a file baked from a Wave edit: where its audio came from (`at` s into this block's file = `offset` s into `src`),
   *  so lyrics on a stem keep following it */
  origin?: { src: string; at: number; offset: number; dur: number }[];
}

export type DawFxType = 'eq' | 'comp' | 'filter' | 'drive' | 'delay' | 'reverb' | 'phone';
export type EqBandType = 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';
export interface EqBand { type: EqBandType; freq: ParamValue; gain: ParamValue; q: ParamValue; on: boolean }

export interface DawEffect {
  id: string;
  type: DawFxType;
  on: boolean;
  /** numbers, keyframeable but for the ones that make the effect be built again (core/soundFx.ts) */
  params: ParamMap;
  /** eq only */
  bands?: EqBand[];
}

// ---- Wave stage ----------------------------------------------------------------------------------------
// A non-destructive edit of a piece of audio: pieces of source files played back to back, and a volume curve over
// the result. Nothing is written until it is baked into a WAV. A DAW block plays an edit through its src
// `wave:<id>`; the song's edit replaces the song when baked. Times are seconds on the edit's own clock (0…length).

export interface WaveEdit {
  id: string;
  name: string;
  /** what it was opened from: a DAW block, the project's song, or a video clip's sound */
  of: 'block' | 'song' | 'clip';
  /** the audio it started as (a source file and the stretch of it) */
  from: { src: string; offset: number; dur: number };
  pieces: WavePiece[];
  /** volume curve over the edit's time (dB), sorted by t; empty = 0 dB throughout */
  curve: WavePoint[];
}

export interface WavePiece {
  /** project-relative audio file; '' = silence */
  src: string;
  /** where in the source it starts (s) */
  offset: number;
  dur: number;
  /** dB */
  gain?: number;
  /** played backwards */
  reverse?: boolean;
}

export interface WavePoint {
  t: number;
  db: number;
  /** shape of the stretch to the next point, -1 … 1 (0 = straight in dB; > 0 rises late, < 0 rises early) */
  bend?: number;
}

export interface Group {
  id: string;
  name: string;
  color?: string;
  /** group row (0 = top); several groups can share a row back to back */
  row: number;
  layerIds: string[];
  /** members hidden from the layer list */
  collapsed?: boolean;
}

export interface Cue {
  id: string;
  t: number;
  label: string;
  color?: string;
  /** a range cue: where it ends (after `t`); unset = a single point (core/cues.ts) */
  end?: number;
}

export interface LyricWord {
  w: string;
  /** start / end (s) */
  t: number;
  e: number;
  /** where the timing came from: transcript, interpolated, local forced alignment, or hand-edited */
  src?: 'asr' | 'interp' | 'aligned' | 'manual';
  /** confidence 0..1 */
  p?: number;
}

export interface LyricLine {
  id: string;
  section?: string;
  words: LyricWord[];
  /** the lyric-sheet line this timed line came from (alignment of the sheet to the song) */
  sheet?: { block: string; line: string };
}

// ---- lyric sheet (writing stage) ------------------------------------------------------------------
// Positions are in beats from the song start; seconds come from the sheet tempo (bpm + overrides).

export type BlockKind = 'intro' | 'verse' | 'prechorus' | 'chorus' | 'bridge' | 'outro' | 'break' | 'hook' | 'drop' | 'custom';

export interface SheetLine {
  id: string;
  /** raw text incl. inline directions: "[whisper] hold me close (ooh)" */
  text: string;
  /** planned length in beats; undefined = share the block's remaining beats evenly */
  beats?: number;
}

export interface SheetBlock {
  id: string;
  kind: BlockKind;
  name: string;
  /** start / length in beats */
  at: number;
  len: number;
  lines: SheetLine[];
  /** idea-board cards attached to this block (ids): the AI reads them when working on it */
  refs?: string[];
  /** linked repeats: blocks with the same link id share their lines (kept in sync) */
  link?: string;
  color?: string;
  /** target shape per line (from a reference lyric or a template): syllables, rhyme letters, stress */
  shape?: BlockShape;
}

export interface BlockShape {
  syl: number[];
  /** rhyme letters per line, e.g. "AABB" */
  rhyme?: string;
  stress?: string[];
  /** where it came from, e.g. "reference: Verse 1" */
  from?: string;
}

/** optional per-section-kind targets the findings check against */
export interface SectionTarget {
  /** syllables per beat, per line */
  maxDensity?: number;
  /** share of repeated lines, 0..1 */
  minRepetition?: number;
  /** line endings should be open, sustainable vowels */
  openEnds?: boolean;
}

/** findings settings: rules switched on/off and thresholds (missing = the rule's default) */
export interface LintOpts {
  rules?: Record<string, { on?: boolean; th?: number }>;
  /** proposals that break a line's syllable count are rejected (the AI must retry) */
  strict?: boolean;
}

export interface TempoSpan { id: string; at: number; len: number; bpm: number }

export interface SheetSpan { id: string; at: number; len: number; labels: string[] }

export interface SheetTrack {
  id: string;
  name: string;
  /** channel: one label, spans = on/off · mixed: each span carries a label set · energy: a 0..1 curve */
  kind: 'channel' | 'mixed' | 'energy';
  label?: string;
  spans: SheetSpan[];
  points?: { at: number; v: number }[];
}

export interface SheetLabel { id: string; name: string; color: string; group?: 'voice' | 'instrument' | 'dynamics' | 'mood' | 'fx' }

export interface WordTag {
  id: string;
  line: string;
  /** char offsets into the line text */
  from: number;
  to: number;
  kind: 'replace' | 'keep' | 'note';
  /** custom annotation label (kind note) */
  label?: string;
  note?: string;
}

export interface LyricSheet {
  /** global style prompt: genre, voice, mood, production — the generator's style field and AI context */
  style: string;
  bpm: number;
  beatsPerBar: number;
  /** seconds at beat 0 (≤ 0 when the song's first downbeat comes after a pickup) */
  offset?: number;
  /** BPM layer: overrides of the base bpm over beat ranges */
  tempo: TempoSpan[];
  blocks: SheetBlock[];
  tracks: SheetTrack[];
  labels: SheetLabel[];
  tags: WordTag[];
  /** target song length (s) */
  target?: number;
  /** tempo taken from the song analysis (aligned to a produced song) */
  songTempo?: boolean;
  /** library version this working copy was loaded from / last saved as */
  version?: { id: string; name: string };
  /** findings settings */
  lint?: LintOpts;
  /** targets per section kind */
  targets?: Partial<Record<BlockKind, SectionTarget>>;
  /** export settings */
  /** the limits: the sheet's own when set, else the project's (Settings → Project → Lyrics → Lyric sheet) */
  exportOpts?: { layers: 'header' | 'line' | 'off'; gaps: boolean; energy: boolean; styleLimit?: number; lyricsLimit?: number };
}

export interface Lyrics {
  lines: LyricLine[];
  source?: { kind: string; at: string; model?: string; matched?: number; total?: number };
}

// ---- Plan boards ----------------------------------------------------------------

export type BoardKind = 'idea' | 'note' | 'lyric' | 'media' | 'section' | 'style' | 'theme' | 'reference' | 'question' | 'image' | 'character' | 'location' | 'shot' | 'group' | 'ref' | 'frame';

/** A card on the idea board (free canvas). */
export interface BoardItem {
  id: string;
  kind: BoardKind;
  x: number;
  y: number;
  /** short name other cards and chats refer to it by (falls back to the start of the text) */
  title?: string;
  text?: string;
  tags: string[];
  /** explicit links to other cards (ids); `[[title]]` in the text links too */
  links?: string[];
  /** bad references the person dismissed the warning of (core/boardCheck.ts: BadRef.key); any other still warns */
  refsOk?: string[];
  /** always given to the lyrics AI as context */
  pinned?: boolean;
  /** library versions of the lyrics this card is about */
  versions?: string[];
  /** local media id (kind === 'media') */
  media?: string;
  color?: string;
  /** free key → value fields (mood, shot, lens, status…): written by hand in the inspector or by an AI */
  meta?: Record<string, string>;
  /** card width on the canvas (default 210) */
  w?: number;
  /** text cards: a height set by hand, text that doesn't fit is ellipsized; absent = as tall as the content */
  h?: number;
  /** text cards: font size in px (default 11.5) */
  textSize?: number;
  /** image kind: project-relative path inside ideas/ (pasted/dropped images are copied there) */
  image?: string;
  /** video clips on this card: the frame (fraction 0–1 of the clip) shown when not hovered, by clip path */
  frames?: Record<string, number>;
  /** shot kind: camera / lens / movement, appended to the composed prompt */
  camera?: string;
  /** shot kind: the prompt for the video model (built from the text + linked cards; editable) */
  prompt?: string;
  /** a section of the plan timeline (plan.timeline): where it starts on the song's clock; `dur` follows from the next section's start */
  slot?: { start: number; dur: number; lane: number };
  /** ref kind: the card this stands for (on this or another board); edits made through it go to that card */
  ref?: { board: string; id: string };
  /** ref kind: a numbered dot, or the whole source card (outlined, still editable) */
  refView?: 'index' | 'card';
  /** group kind: how the member cards are laid out — vertical, horizontal, or wrapping inside the group's width (`w`).
   *  frame kind: its auto layout (unset: across the one it sits in — a column on a row, wrapping rows in a column); `free`: none,
   *  what is in it keeps its own x / y */
  layout?: 'v' | 'h' | 'wrap' | 'free';
  /** frame kind: has its own row in the Plan stage's outline (unset: not shown; the pages in it show under its board) */
  outline?: boolean;
  /** absolutely positioned: out of the auto layout of the board or frame it is in, placed by its own x / y */
  abs?: boolean;
  /** a generation an agent proposed (plan_prepare_generation): nothing is sent until the person accepts it here */
  proposal?: CardProposal;
  /** group kind: the member cards, in order (their own x/y are ignored while they are in a group).
   *  frame kind: what is inside the frame (cards, groups, frames); they keep their own x/y, in board units */
  members?: string[];
  /** a nested page: the id of the plan board this card opens. The card is that page's header there; the page's cards are the card's contents */
  page?: string;
  /** provenance for AI-suggested items; `job` = the generation (Plan → Generate) that made it */
  source?: { model: string; at: string; prompt?: string; job?: string; /** the agent's request it answered (gen/outcome.ts) */ ticket?: string; /** the cards it was generated from (those its prompt is on) */ from?: { board: string; cards: string[] } };
  /** what the person thinks of a card (generated or not), a frame or a group (core/gen.ts: verdictOf); unset: not judged. Not a tag: only the person sets it */
  verdict?: 'approved' | 'rejected';
  /** the verdict was not given to this card: it was taken over from the picture it was cut from (core/shots.ts: passOn) */
  verdictFrom?: 'source';
  /** single shots of its pictures (storyboard grids) the person judged or wrote a note on (core/shots.ts) */
  shots?: ShotMark[];
  /** cut out of a picture on another card: it takes that card's verdict until it gets one of its own (core/shots.ts) */
  derived?: Derived;
  /** how far the work on it is: a mark on a card, group or frame (core/plan.ts: statusOf); unset: none. What is done fades */
  status?: 'todo' | 'done';
  /** generated pictures / clips accepted into the footage: the card's file and the media id it became */
  takes?: { src: string; media: string }[];
  /** a card waiting for a generation (server/generateApi.ts): filled in when the job ends; `error` = it ended badly */
  gen?: CardGen;
  /** a card a skill made, or is about to make: what ran, so it can be run again (design/skills.md) */
  skill?: CardSkill;
  /** a skill waiting for the person: its questions, answered on the card */
  ask?: CardAsk;
}

/** a part of a picture, as fractions of it: x, y, width, height */
export type FracBox = [number, number, number, number];
/** what the person made of one shot of a picture made of several */
export interface ShotMark {
  /** the picture on the card */
  src: string;
  box: FracBox;
  /** which one it is, counted row by row from 1, in a grid of rows × cols */
  n: number;
  rows: number;
  cols: number;
  verdict?: 'approved' | 'rejected';
  note?: string;
}
export interface Derived {
  /** the picture it was cut from, and the card that showed it */
  src: string;
  board: string;
  card: string;
  box: FracBox;
  /** the generation that made that picture (none: the person's own) */
  job?: string;
}

export interface SkillQuestion { id: string; question: string; options: string[]; /** more than one option may be picked */ multi?: boolean }
/** an empty `a`: “you decide” */
export interface SkillAnswer { id: string; q: string; a: string }
export interface CardSkill {
  name: string;
  /** the card the skill was invoked on (same board); its words are read again at every run */
  recipe?: string;
  /** the request as it was: used when there is no recipe card (or it is gone) */
  args: string;
  /** the cards `@card` stood for */
  sel: string[];
  answers: SkillAnswer[];
  /** how many times the model has asked questions of its own */
  round: number;
  /** “you decide”: no more questions */
  decided?: boolean;
  /** a result being revised: what it said, and what should change */
  refine?: { previous: string; note: string };
  /** pictures / clips that go on the result card: the words refer to them as `@Image1`… */
  carry?: string[];
  /** the kind of generation the result is a prompt for */
  for?: 'text' | 'image' | 'video' | 'audio';
}
export interface CardAsk { questions: SkillQuestion[]; /** the generation that asked */ job?: string }

export interface CardGen {
  job: string;
  what: 'text' | 'image' | 'video' | 'audio';
  /** gateway · model, for the waiting card */
  label: string;
  at: string;
  /** width / height of what is coming, so the card keeps its shape */
  aspect?: number;
  error?: string;
  /** the agent's request this answers (gen/outcome.ts), so an agent can still wait for it after a reload */
  ticket?: string;
}

/** a request an agent prepared, waiting on its card for the person to send it (or discard it) */
export interface CardProposal {
  /** the request exactly as it will be sent */
  spec: import('./gen').GenSpec;
  /** requests to make (each its own card once sent, each paid for) */
  count: number;
  /** the gateway's name, as the waiting cards say it */
  gateway: string;
  paid: boolean;
  /** the price as shown when it was prepared */
  cost?: string;
  /** width / height of what it makes, for the card's shape */
  aspect?: number;
  /** the agent's request id (gen/outcome.ts) */
  ticket?: string;
  at: string;
}

/** an extra idea board of the Plan stage (the default "Ideas" board is `plan.main`). `board` mirrors `plan.main` so one editor serves both. */
export interface PlanBoard {
  id: string;
  name: string;
  board: BoardItem[];
  /** a page nested under a card (some card's `page` points here); removed with that card. Its place in the tree comes from that card. */
  nested?: boolean;
  /** its cards' `@names` can be used from anywhere in the project (unset: only from this page and the pages under it) */
  global?: boolean;
  /** its cards' `@names` can be used on this board only: not from its pages, nor anywhere else (never with `global`) */
  local?: boolean;
  /** how what is on it directly is laid out (unset: a row, `h`); `free`: by their own x / y */
  layout?: BoardLayout;
  /** where its pictures and clips go when they become footage: a folder in the media folders (`media/scene 2`, or just `scene 2`); unset: that of the board a page is on, else `generated` */
  mediaDir?: string;
  /** a board the Script stage made for one of its items (a character, a place, a note page, or the script's notes): the Plan marks it and the mark leads back there */
  from?: ScriptFrom;
}

/** the item of the Script stage a board belongs to: an entity (character or place) or a note page by id, or the notes board */
export type ScriptFrom = { t: 'entity' | 'page'; id: string } | { t: 'notes' };

/** the auto layout of a board or frame: a row, a column, rows wrapping in its width — or none (`free`) */
export type BoardLayout = 'h' | 'v' | 'wrap' | 'free';

export interface Plan {
  boards: PlanBoard[];
  /** the default board ("Ideas"): the cards of the Plan's first board. `{ board }` like a PlanBoard, so one editor serves both */
  main?: { board: BoardItem[] };
  /** display name of the default board */
  mainName?: string;
  /** `PlanBoard.global`, for the default board */
  mainGlobal?: boolean;
  /** `PlanBoard.local`, for the default board */
  mainLocal?: boolean;
  /** `PlanBoard.layout`, for the default board */
  mainLayout?: BoardLayout;
  /** `PlanBoard.mediaDir`, for the default board */
  mainMediaDir?: string;
  /** set once the boards were put in auto layout (core/plan.ts: flowBoards) */
  flow?: number;
  /** set once the #approved / #rejected tags of older projects became `BoardItem.verdict` (core/gen.ts: verdictsFromTags) */
  verdicts?: number;
  /** board order incl. 'main'; missing ids are appended */
  order?: string[];
  /** the plan timeline: the song blocked out into sections, each a card (core/plan.ts: sectionsOf). Boards show them through references. */
  timeline?: { board: BoardItem[] };
}

export interface MadeBy {
  job: string;
  /** gateway · model */
  model: string;
  at: string;
  prompt?: string;
  /** the generated card */
  board: string;
  card: string;
  /** the cards its prompt was on */
  from?: { board: string; cards: string[] };
}

export interface MediaItem {
  id: string;
  /** 'audio': a sound file in a media folder (no picture: width / height / fps are 0; its thumbnail is the waveform) */
  kind: 'video' | 'image' | 'audio';
  src: string;
  proxy?: string;
  thumb?: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  /** a stem audio (core/stems.ts): its folder; `src` is the mix in it */
  stems?: string;
  /** still used by the project but no longer inside a media folder (kept so clips keep their source) */
  outside?: boolean;
  /** file size and modification time (ms) when last probed: the media scan skips files that still match */
  size?: number;
  mtime?: number;
  /** a generated picture / clip / recording: the generation that made it, the card it came out on and the cards it was made from */
  made?: MadeBy;
  /**
   * optical-flow interpolated copy (analyze/flow.py) of source seconds [from, to): `factor`× the frames, same timing;
   * clips with `flow` on play it while what they show lies inside that range
   */
  flow?: { factor: number; src: string; proxy?: string; from?: number; to?: number; /** the settings it was made with (analyze/flow.py --help) */ params?: Record<string, string | number> };
}
