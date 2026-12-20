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
  /** 'color' | 'tones' | 'channels' | 'key' | 'edgeblur' | 'motionblur' | 'sharpen' | 'track' | 'shader:<project-relative path>' */
  type: string;
  enabled: boolean;
  params: ParamMap;
}

export type LayerKind = 'video' | 'image' | 'gen' | 'comp';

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
  /** bottom → top */
  tracks: Track[];
  layers: Layer[];
  groups?: Group[];
  /** fill behind the comp's clips; none = transparent */
  background?: string;
  /** how its clips are enlarged; unset: the project's */
  resample?: Resample;
  /** song time the comp's 0 lines up with while it's edited on its own (audio, beat grid); default: its first use */
  audition?: number;
  color?: string;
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
  /** storyboard shot this layer was built from (rebuilt by "Build timeline") */
  shot?: string;
  /** transition INTO this clip from the clip right before it on its track (see core/transitions.ts) */
  trans?: Transition;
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

export interface Project {
  version: 1;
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
  /**
   * folders (or files) under the project folder that footage is picked from; unset = footage/ (older projects: the
   * folders their media already came from). The storyboard's stock download folder is always included.
   */
  mediaFolders?: string[];
  /** pre-production: brief, shot plan along the song, idea board */
  storyboard?: Storyboard;
  /** the Plan stage: extra idea boards (+ the default one living in the storyboard) */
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
  /** history: the snapshot each scope's working state was loaded from / last saved as (lyrics keep theirs in sheet.version) */
  bases?: Record<string, { id: string; name: string }>;
  /** analyzer warnings the user dismissed (core/analyzers: the key of each finding) */
  dismissed?: string[];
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
}

export type DawFxType = 'eq' | 'comp' | 'filter' | 'drive' | 'delay' | 'reverb';
export type EqBandType = 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';
export interface EqBand { type: EqBandType; freq: number; gain: number; q: number; on: boolean }

export interface DawEffect {
  id: string;
  type: DawFxType;
  on: boolean;
  params: Record<string, number>;
  /** eq only */
  bands?: EqBand[];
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
  exportOpts?: { layers: 'header' | 'line' | 'off'; gaps: boolean; energy: boolean; styleLimit: number; lyricsLimit: number };
}

export interface Lyrics {
  lines: LyricLine[];
  source?: { kind: string; at: string; model?: string; matched?: number; total?: number };
}

// ---- storyboard ------------------------------------------------------------------

export type StockProvider = 'pexels' | 'pixabay' | 'mixkit';

/** A stock search hit (remote) — thumbnails are hot-linked until downloaded. */
export interface StockRef {
  /** 'local' = footage already in the project folder (media is set) */
  provider: StockProvider | 'local';
  id: string;
  kind: 'video' | 'image';
  thumb: string;
  /** small mp4 for hover/motion preview (videos) */
  preview?: string;
  /** ~720p mp4 from the CDN: big preview + streamed timeline stand-in until downloaded */
  previewHd?: string;
  /** provider page (attribution) */
  page: string;
  author?: string;
  authorUrl?: string;
  width: number;
  height: number;
  duration?: number;
  tags?: string[];
  /** media id once downloaded into the project folder */
  media?: string;
}

export type ShotTransition = 'cut' | 'crossfade' | 'dip';

export interface Shot {
  id: string;
  start: number;
  end: number;
  /** tempo section label it was planned for */
  section?: string;
  /** what we see */
  description: string;
  /** stock search query */
  query: string;
  mood?: string;
  /** lyric line(s) sung over this shot */
  lyric?: string;
  tags: string[];
  /** 'footage' = stock clip, 'gen' = one of our generators carries the shot */
  source: 'footage' | 'gen';
  gen?: string;
  candidates: StockRef[];
  /** index into candidates */
  pick?: number;
  /** transition INTO this shot */
  transition: ShotTransition;
  fade: number;
  notes?: string;
}

export type BoardKind = 'idea' | 'note' | 'lyric' | 'stock' | 'media' | 'section' | 'style' | 'theme' | 'reference' | 'question' | 'image' | 'character' | 'location' | 'shot' | 'group' | 'ref' | 'frame';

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
  /** always given to the lyrics AI as context */
  pinned?: boolean;
  /** library versions of the lyrics this card is about */
  versions?: string[];
  stock?: StockRef;
  /** local media id (kind === 'media') */
  media?: string;
  color?: string;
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
  /** group kind: how the member cards are laid out — vertical, horizontal, or wrapping inside the group's width (`w`) */
  layout?: 'v' | 'h' | 'wrap';
  /** group kind: the member cards, in order (their own x/y are ignored while they are in a group).
   *  frame kind: what is inside the frame (cards, groups, frames); they keep their own x/y, in board units */
  members?: string[];
  /** a nested page: the id of the plan board this card opens. The card is that page's header there; the page's cards are the card's contents */
  page?: string;
  /** provenance for AI-suggested items; `job` = the generation (Plan → Generate) that made it */
  source?: { model: string; at: string; prompt?: string; job?: string };
  /** generated pictures / clips accepted into the footage: the card's file and the media id it became */
  takes?: { src: string; media: string }[];
  /** a card waiting for a generation (server/generateApi.ts): filled in when the job ends; `error` = it ended badly */
  gen?: CardGen;
  /** a card a skill made, or is about to make: what ran, so it can be run again (design/skills.md) */
  skill?: CardSkill;
  /** a skill waiting for the person: its questions, answered on the card */
  ask?: CardAsk;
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
  for?: 'text' | 'image' | 'video';
}
export interface CardAsk { questions: SkillQuestion[]; /** the generation that asked */ job?: string }

export interface CardGen {
  job: string;
  what: 'text' | 'image' | 'video';
  /** gateway · model, for the waiting card */
  label: string;
  at: string;
  /** width / height of what is coming, so the card keeps its shape */
  aspect?: number;
  error?: string;
}

/** an extra idea board of the Plan stage (the default "Ideas" board is `storyboard.board`). `board` mirrors Storyboard so one editor serves both. */
export interface PlanBoard {
  id: string;
  name: string;
  board: BoardItem[];
  /** a page nested under a card (some card's `page` points here); removed with that card. Its place in the tree comes from that card. */
  nested?: boolean;
  /** its cards' `@names` can be used from anywhere in the project (unset: only from this page and the pages under it) */
  global?: boolean;
}

export interface Plan {
  boards: PlanBoard[];
  /** display name of the default board (storyboard.board) */
  mainName?: string;
  /** `PlanBoard.global`, for the default board */
  mainGlobal?: boolean;
  /** board order incl. 'main'; missing ids are appended */
  order?: string[];
  /** the plan timeline: the song blocked out into sections, each a card (core/plan.ts: sectionsOf). Boards show them through references. */
  timeline?: { board: BoardItem[] };
}

export interface StoryBrief {
  prompt: string;
  /** plain or LRC-timestamped ([mm:ss.xx]) */
  lyrics: string;
  style: string;
}

export interface Storyboard {
  brief: StoryBrief;
  shots: Shot[];
  board: BoardItem[];
  /** AI runs, newest last (for provenance) */
  log: { at: string; model: string; kind: string; prompt: string }[];
}

export interface MediaItem {
  id: string;
  kind: 'video' | 'image';
  src: string;
  proxy?: string;
  thumb?: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  /** streamed from a stock CDN (not downloaded yet) — preview only, never used by the final render */
  remote?: boolean;
  /** still used by the project but no longer inside a media folder (kept so clips keep their source) */
  outside?: boolean;
  /**
   * optical-flow interpolated copy (analyze/flow.py) of source seconds [from, to): `factor`× the frames, same timing;
   * clips with `flow` on play it while what they show lies inside that range
   */
  flow?: { factor: number; src: string; proxy?: string; from?: number; to?: number; /** the settings it was made with (analyze/flow.py --help) */ params?: Record<string, string | number> };
}
