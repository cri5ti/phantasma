# phantasma — music video generator

Audio-reactive visualizers + stock footage, composited with blend modes and masks, edited in a timeline UI, and
rendered with [Remotion](https://www.remotion.dev/). Optional AI help (Claude or OpenAI) for lyrics and planning, and
a built-in stock footage browser.

## Features

- **Timeline editor** in the browser: video tracks holding any number of clips, nested compositions, a Media panel,
  keyframes, audio-driven modulation, blend modes, masks, clipping.
- **Audio analysis** (librosa): bands, onsets, beats, sections, tempo candidates, with an editable tempo map.
- **Generators**: visualizers, GLSL shaders, shapes, particles, word-timed lyrics, trails/feedback.
- **Planning** boards with optional AI cards, and Pexels / Pixabay stock search and download.
- **Word-timed lyrics** via Whisper transcription + alignment (optional local Demucs/MMS_FA refinement).
- **Deterministic rendering**: everything is a pure function of time, so scrubbing and parallel renders match exactly.

## Requirements

- Node.js 22+
- Python 3 with `librosa` (`pip install librosa`)
- `ffmpeg` on your PATH
- Optional API keys (see below) for the storyboard, lyric transcription and stock footage

## Install

```
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env      # then add whichever keys you want
```

API keys go in `phantasma/.env` or in a song folder's own `.env`; shell variables take precedence.
`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` power every AI feature (storyboard, lyrics chat/analysis/board); either one is enough — if the chosen provider has no key the other is used, `OPENAI_API_KEY` also powers lyric transcription,
and `PEXELS_API_KEY` / `PIXABAY_API_KEY` enable stock search. All are optional: the editor and renderer work without them.
Keys are only read locally and sent to the respective provider; never commit your `.env`.

## Per-video workflow

A *project* is just a folder with a song and footage. Footage is picked from `footage/` (any sub-folders); add more
folders in the Media panel (📁), they're saved in the project as `mediaFolders`. Stock downloads land in
`footage/stock/` (or `stock/` in projects that already have one) and are always included. Projects from before
media folders keep the folders their footage already came from.

```
my-video/
  song.wav
  footage/**/*.mp4|png  ← media (+ footage/stock/ downloads)
  mv.project.json      ← the script (created/edited by the editor)
  _phantasma/              ← analysis, proxies, thumbs, backups (generated)
  out/                 ← renders
```

From the `phantasma/` folder (on Windows use **PowerShell**; Remotion's compositor can fail to spawn from Git Bash):

```powershell
npm run edit   -- "..\my-video"                 # analyses audio + builds proxies on first run, opens http://localhost:5190
npm run render -- "..\my-video"                 # final render (originals, full-res)
npm run render -- "..\my-video" --draft         # fast: proxies + half-res generators
npm run render -- "..\my-video" --from 60 --to 75
npm run still  -- "..\my-video" --at 62.5
npm run media  -- "..\my-video"                 # re-scan the media folders (--force rebuilds proxies)
npm run analyze -- "..\my-video"                # re-run audio analysis
```

## Project manager

```
npm run manage                      # lists every song folder next to this repo, at http://localhost:5170
npm run manage -- "D:\videos"       # or point it at another root (--port to change the port)
```

Projects are listed one per row with an icon column per feature (lyrics, song, word-timed lyrics, storyboard, timeline
clips, rendered video; dimmed = not yet), so lyrics-only projects stand out. The sidebar has quick views (lyrics only,
song but no video yet, rendered, …), has/lacks filters per feature (click once to require, twice to exclude) and tag
filters, all with live counts. Tag projects freely (`draft`, `in progress`, `produced`, `published`, …). Every project is served by the manager itself at `http://localhost:5170/p/<folder>/`, so there is one port and
a project's URL (including its `#…` view state) keeps working: if you restart the manager, reloading the page starts
that project's editor again on demand. **Open** opens that URL in a new tab; **Stop** shuts the editor down. Tags
are saved in `.phantasma-manager.json` in the root folder, not in the projects. Icons are [Lucide](https://lucide.dev).

## Top bar

Stages, in the middle: **Plan · Lyrics · DAW · Media · Edit · Render** (**Tab** switches Plan ↔ Edit). On the right:
the **View** menu (eye: proxies, preview cache, resolution, zoom in / out / fit for what's on screen), undo / redo /
history, the **AI log**, background **jobs**, the keyboard shortcuts of the open page (or **?**), and the properties
panel toggle. Long actions report in a strip at the bottom of the window.

## Plan and Media ▸ Stock

- **Plan** — boards of cards (ideas, characters, locations, shots, images, stock and footage) and a blocking timeline.
  **Generate** has the AI write cards; its **Director brief** (what the video is about, look & style) goes with every run.
- **Media ▸ Stock** (**Shift+F** from Edit) — search Pexels / Pixabay (Mixkit has no public API — stub), hover to play,
  select and **Download**: clips are saved to `stock/<provider>-<id>.mp4`, attribution is logged in
  `stock/credits.json`, then media is rescanned and proxies are built. Right-click a clip to send it to the Plan board.
  Put API keys in `phantasma/.env` or the song folder's `.env` (see `.env.example`).

## DAW stage

Top bar → **DAW**. The song as stems: put one audio file per instrument in a `stems/` folder in the project (Suno
Studio's stem export works as is). On the first visit every stem becomes a track (named from the file, coloured by
instrument), cut into **blocks** wherever the stem is silent, and the grid's tempo + bar 1 are detected from the drums
(or follow the song's tempo map when it has one). Everything is saved in `mv.project.json` under `daw` (undoable).

- **Arrange:** click a lane to move the playhead, drag across lanes to select a range (snaps to the grid), click /
  Shift-click blocks to select. Drag a block to move it (also onto another track; a drop overwrites what it covers),
  drag its edges to trim, its top corners for fades, double-click (or the ✂ tool, **C**) to split. **S** splits the
  selection at the playhead or a range at its edges; **Delete** removes blocks or cuts the range out; ⌘C/X/V/D copy,
  cut, paste at the playhead, duplicate. Hold **Alt** while dragging to ignore the grid.
- **Sweep tool** (**B**, like ripple in the video timeline): drag right from a point to insert time on every track
  (blocks across the point split, everything after moves right), drag left to remove the time before the point and
  pull everything after it back. Snaps to the grid; Shift = only the grabbed track.
- **Loop:** **L** (or ⟳) loops playback. The loop follows the selection (selected blocks' span, or the range); drag
  the ruler's top strip to draw one (drag it / its ends to adjust, double-click toggles), **I** / **O** set its ends at
  the playhead. Play with the playhead outside the loop starts at the loop.
- **Grid:** auto (follows the zoom) or a fixed 1/1 … 1/32, **G** toggles snapping. Own-grid tools: bpm, ½× / 2×,
  ✨ detect from the drums, ⌖ bar 1 at the playhead, ‹ › nudge 10 ms.
- **View:** ⌘/Ctrl + wheel (or pinch) zooms at the cursor, Shift + wheel scrolls sideways, Alt + wheel sets the track
  height, Alt+Shift + drag scales the waveforms of every track (the ×n button resets), **Shift+Z** fits the song; the strip at the bottom shows the whole song (drag its box).
- **Mixer:** per track M / S (Alt-click S = solo only it), volume, pan, colour, live meters; master fader. Right-click
  a track head to rename, recolour, re-detect its blocks (threshold / min gap in the inspector), reorder or delete.
- **Effects** (inspector, per track, in order, each with bypass): parametric **EQ** (6 bands; drag the points, wheel
  = Q, the track's live spectrum behind the curve), Compressor (gain-reduction meter), Filter, Saturation, tempo-synced
  Delay, Reverb.
- **Mix → video** (DAW header; on by default when the project has no song file): the Edit stage, audio-reactive
  layers, the preview cache and the render use the DAW mix instead of the song file. About a second after you leave
  the DAW stage (or an undo elsewhere changes the session) the editor bounces the mix (parallel offline render,
  sample-identical to playback) to `_phantasma/daw/mix.wav` and analyses it in the browser (features + beats from the
  DAW grid) — a few seconds; no Python needed. A failed mix is reported at the bottom of the window. A project without a song takes its length and tempo map from the mix; the song file and its analysis are
  never touched, so turning it off goes back to them. `npm run render` refuses to start if the mix was never bounced.
- Everything runs locally (Web Audio); nothing leaves your machine.

## History

**H** (or the ⟲ button in the top bar; in the DAW header too) opens the history of the stage you're on — Lyrics, the
DAW session, Plan, or the timeline:

- **Actions** — every edit of this session, named automatically ("Volume · Drums", "Move ‘Spectrum’", "Edit ‘Verse 1’")
  and folded into time blocks ("14 edits · DAW"). Click one to go back (or forward) to it; it's the undo history, so
  ⌘Z / ⇧⌘Z walk the same list. "only DAW" hides the other stages' actions.
- **Snapshots** — save the state as a named snapshot when it's in a good place, keep going, save again: they form a
  graph (saving after loading an older one forks a branch). Load, fork, compare two, star the stable ones, add notes.
  Loading keeps unsaved work as an automatic snapshot first. Saved in the project: `history/daw/`, `history/timeline/`,
  and `lyrics/versions/` for the lyrics (the same files the lyrics library always used).

## Lyrics timing & cues

- **Word-timed lyrics** (Lyrics tab → **Song** menu): **Transcribe + align** — OpenAI `whisper-1` (per-word timestamps;
  `MV_TRANSCRIBE_MODEL` to override) transcribes the song (the vocal stem when there is one), then your text is aligned
  to it word by word: your words and line breaks win, the transcript supplies timing, missed words are interpolated.
  **Re-align** reuses the saved transcript (`_phantasma/lyrics/transcript.json`) after you fix the text — no API call.
  The same menu loads a `.txt` / `.lrc` into the sheet, downloads the timed lyrics as `.srt` / `.lrc`, and sets the
  language.
- **Precise timing (local, optional):** *Isolate vocals* (Demucs) and *Refine word timing* (torchaudio MMS_FA forced
  alignment per line, `analyze/align.py`) — needs
  `pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple`.
- **Lyrics lane** on the timeline: lines; ▸ expands to words. Drag a word to move it, its edges to trim, dbl-click to
  retype (several words split the slot), Alt+←/→ nudges 10 ms (Shift 50 ms), Delete removes. Drag a line to move all of
  it. Lyrics edits are precise by default — hold Shift to snap to beats/cues.
- **Cues:** right-click anywhere on the timeline → add a cue at that exact time (or on the nearest beat / at the
  playhead); right-click near a cue to rename, move to playhead or remove. **C** adds one at the playhead, drag cue
  flags in the ruler (Shift snaps), `[` / `]` jump between cues, sections and markers. Cues are snap targets.
- Every transcription / separation / alignment run is in the **AI log** with its events.

## Concepts

- **Tempo map** (`project.tempo`): sections with bpm + downbeat anchor. Seeded from analysis, fix it in the editor
  (click the coloured strip; tap tempo with **T**; ×2 / ÷2 / ×⅔ buttons; detected alternates). Beat/bar modulation,
  snapping and the beat lamp all follow it.
- **Tracks & clips**: the timeline is a stack of tracks (V1 at the bottom); each track holds any number of clips
  (`layer`s: `video`, `image`, `gen` = any generator, or `comp`). Tracks composite bottom → top; on one track a clip
  that starts later draws over an earlier one, so an overlap is a transition (the incoming clip's fade-in crossfades;
  the overlap is hatched). Each clip has start/end, fades, blend mode, transform/filter params, masks, and optional
  **clip to below** (clipped to the clip showing directly underneath). Track heads: ● hide, S solo, L lock, ▸ keys,
  dbl-click to rename, drag to reorder, click to target the track for new clips. **⇊ Compact** packs clips onto the
  fewest tracks without changing the picture (older projects are packed like this when opened).
- **Edit modes** (timeline toolbar): **Normal** (V) — clips move, trim and delete on their own. **Ripple** (B) —
  moving, trimming or deleting a clip shifts everything after it on every track (by start time, so crossfaded shots
  stay together; a ripple delete lets the next shot take the deleted one's place and crossfade). Rippled clips never
  run back into clips that stay. Right-click → *Ripple delete* works in either mode.
- **Fades** show as a gradient with an opacity ramp (diagonal) and a white line where the fade-in reaches full opacity /
  the fade-out begins; those points are snap targets. Drag the small square on a clip's top edge to set a fade (the
  full-height grips at the ends trim).
- **Preview cache** (top bar → View → *cache*, off by default): while paused, the next 5–60 s from the playhead render in the
  background with the real renderer (draft quality, `_phantasma/pcache/`), then play at full speed — the green bar on
  the ruler. Edits drop the frames they affect from the bar and they re-render on the next pause; the folder is capped
  to ~3× the chosen seconds. Useful for heavy timelines (shaders, trails, many layers). Nothing is sent anywhere.
- **Files straight onto the timeline:** drag pictures / videos from the desktop (or another window) onto a track,
  onto a track edge (= new track) or onto a track head, or paste them with ⌘V / Ctrl+V (at the playhead). They are
  copied into a media folder, scanned and placed in one go; several go end to end (pictures share the time one would
  fill). Alt+drop on a clip replaces its source.
- **Media panel** (left of the player): compositions and footage. Drag onto a track, or onto the edge between two
  tracks (or the strip under them) for a new track; Alt+drop on a clip swaps its source; double-click = at the
  playhead. Selecting footage shows its path in the project folder. Hover a clip for a big preview: move across the
  thumbnail to scrub, hold still to play from there. Modes: ◧ collapsed (a rail that opens as an
  overlay), ▥ docked, ▭ full width. The Inspector shows each clip's linked source at the top (relink there).
  Right-click a picture → **Split into tiles…** cuts a sheet / grid into cols × rows new pictures next to it
  (`<folder>/<name>/<name>-01.png …`; optional edge trim, green-screen keying, covering a corner tag).
- **Morph transitions** (between two picture clips; Inspector → the cut → *Edit morph…*): place points where the same
  feature sits in both pictures; the pixels warp along that mesh and cross-dissolve (no points = a plain dissolve).
  While the button is down on a point, the preview splits into 8× views of it in A and B. **F** puts the preview full screen.
  Layers (add blank or **duplicate**, ⌘J), outlines and **holes** (cut an eye or mouth out of a layer), **keyframes** for layer opacity and each hole's opacity and
  **feather** (the rows under the preview), seams (plain, or **straight** / **vertical** / **horizontal**: kept straight by the warp, the latter
  two also aligned in both pictures), per-triangle texture (A only / B only) and painting per layer. Every pair
  of pictures has its own mesh and layers, in `morph/<id>.json` with its layer files in `morph/<id>/`; morphs given the
  same *Shared mesh* name share one.
  **Layered morphing** (design/morph.md): paint a layer's mask — **Keep** (K) over the object, **Drop** (D) over what
  isn't it — and, from a rough one, **refine** it into a soft matte (AI cut = SAM 2.1 + ViTMatte, or GrabCut / edge only;
  needs `.venv-seg`, see `analyze/segworker.py`). A refine rewrites the mask itself, so you keep painting on its result.
  A matted layer is cut by its matte, not its outline: **A→B** carries
  the matte into the other picture through the current warp, **mesh from matte** builds its points, **layer flow** gives
  it its own optical flow. Flows come from **UFM** (dense matching made for two different photos; needs `.venv-ufm`, setup at
  the top of `analyze/pairflow.py`) or RAFT, picked in the flow bar; RAFT flows are **guided by your placed
  points** — **flow ↻** = the points or the engine changed since, compute again. **motion** (flow bar) shows the
  flow or the morph's actual warp over A / B as a colour field (hue = direction) or arrows. **Hidden** (H) paint marks where a layer goes on but a picture can't see it (or **find** it
  from the layers in front); **fill** takes those pixels from the other picture, **inpaint** (LaMa) the rest — the
  blend then trusts the picture that saw them. Layers can have a **parent** (children follow its warp) and a **depth**
  per picture (the order changes through the morph; **by depth** estimates it). With **faces** on, **face layers**
  builds head › eyes › lids, lips, brows, hair from face parsing in one go. **Compute flow** (needs `.venv-flow`) adds RAFT optical flow between the two pictures, so
  the pixels inside each triangle follow it. Switch on **faces** for the face tools (needs `.venv-face`, see
  `analyze/faces.py`): face tracking per picture, cached in `_phantasma/analysis/` (a picture used by several morphs is
  tracked once), suggested points on the features, snapping back to them, texture by visibility for turning heads.
- **Optical flow** (video clips, Inspector → Media): tick **Optical flow** under Speed and press **≈ Compute flow**.
  RAFT flow between every pair of frames bakes an interpolated copy — ×2 / ×4 / ×8 the frames, same timing — in
  `_phantasma/flow/`, so slowed-down clips play smooth instead of stepping. Only the source seconds the timeline uses
  are computed (the span of every flow-enabled clip of that footage, ± 0.5 s); trim outside it and the clip plays its
  original frames until you recompute (≈? on the clip; the render warns). Offset, speed and loop stay as they are; the
  factor is picked from the speed. Roughly 0.8 s per source frame at ×4 on Apple silicon. Needs the `.venv-flow` env
  (setup in `analyze/morph.py`).
- **Time remap** (video and composition clips, a tickbox in Inspector → Media / Composition): adds a keyframed **Time**
  param — the source second shown at each moment — keyed to play what the clip played. Add keys and change values: steeper
  = faster, equal = hold, lower = backwards; easings shape the ramps. In-point and speed are hidden while it's on; past
  the source's end a looping clip starts over, any other holds. The clip gets a speed bar (`25% · hold · (75%)`, brackets
  = backwards, colour follows the easing; a taller row, Alt+scroll, shows the labels). Optical flow follows the curve:
  the range computed is what the curve reaches, the factor comes from its slowest motion. In the editor, reverse and
  speeds under 1/16× play by seeking, so they can look less smooth than the render.
- **Compositions**: timelines used as media. ▣ **Nest** (N) turns the selected clips into one; ＋ New in the Media
  panel starts an empty one. Double-click a comp clip to edit it (breadcrumb / Esc to go back). Inside, time is local
  (0 → duration); audio-reactive params and beats follow the song where each copy plays, and a comp edited on its own
  plays the song from its *Audition at* point. A comp clip has an in-point and optional loop; the project camera
  applies to the main timeline only.
- **Params** are constants or animated: `{ "$k": [{t, v, e, hi?, ho?, br?}], "$mod": [{src, amount, release, curve, gate}] }`.
  Keyframes use absolute song time. Modulation sources: `rms bass mid high onset centroid beat bar lfo sectionProgress layerProgress`.
- **Dopesheet**: ▸ on a track head expands one row per keyframed param of its clips (masks included). Click a key = select +
  seek, Shift/Ctrl+click = add, drag on a track = box-select, drag a key = move the selection (snaps; Alt = free),
  click a track name = all its keys, Del = delete, right-click = easing. Key shape shows the easing (square = hold,
  circle = bezier).
- **Bezier** easing: a smooth curve through the keys instead of coming to rest at each. Automatic handles run through a
  key without a kink, go level at peaks and troughs (no overshoot) and carry on at the speed of a neighbouring stretch
  with another easing. Right-click keys → *Curve through the keys*: smooth (auto), aligned, free or flat handles.
  Colours and mesh deforms follow the automatic curve per component.
- **Graph**: the curve button on a keyframe row (or beside a number param's name in the Inspector) draws it in a graph
  under the track; Alt+scroll over it = its height. Drag keys in time and value (Shift = one axis, Alt = duplicate),
  drag a selected key's handles (Alt = that side only, Shift = level), double-click = add a key, box-select, right-click
  = easings and handles. Each curve fills the height, or share one value axis (ruler button). Keys only: audio / beat
  modulation isn't drawn.
- **Masks** reuse generators (shape, text, gradient, even visualizers) as alpha or luminance, combined add/subtract/intersect, with feather + invert.

## Generators: trails, lyrics, particles

- **Trails** (any generator, *Trails* group): `echo` re-draws the generator N times per frame; `feedback` keeps a
  low-res history buffer and each frame transforms it (FB zoom / rotate / drift / blur / hue), fades it (FB keep) and
  lays the new frame on top — one draw per frame. Out-of-order frames (scrubbing, Remotion's parallel tabs) catch up
  from the stored state or warm up over the last *FB warm-up* frames, so renders stay consistent. Measured on a 90-frame
  nebula shader render: ~3 s faster than 12 echoes (both serial and parallel); for very cheap generators the two are close.
- **Lyrics** (Text): renders the word-timed lyrics — `line`, `word`, `build` (line builds word by word), `focus`
  (karaoke: sung word highlighted). Per-part in/out effects (fade, blur, rise, drop, zoom, pop, slide, typewriter),
  continuous motion (float, wave, shake, beat pulse, sway), stroke / glow / shadow / subtitle box, *Only section* filter.
  Presets: Karaoke, Subtitles, Word punch, Build-up, Dreamy, Typewriter.
- **Particles**: deterministic (closed-form per particle, scrub-exact). Emitters (area, edges, point, ring), rate +
  bursts on beats/bars, gravity / wind / drag / turbulence / sway / spin, 10 shapes, colour over life, twinkle, blend.
  Presets: Rain, Snow, Dust, Stars, Smoke, Leaves, Embers, Bokeh, Confetti, Fireflies, Beat burst — in *＋ Generator*
  and the Inspector's *Preset* menu (keeps the layer's transform/look).

## Scene layers (per-project GLSL)

For compositions the layer stack can't express (depth-aware effects, perspective mapping, multi-map relighting), write
a fragment shader in the project folder: `scenes/<name>.frag`. Add it from **＋ Generator → Scenes** (or create a new
one there from the template). The editor polls the file and recompiles on save; GLSL errors are drawn on the layer
and shown in the Inspector (and fail a final render instead of rendering a blank layer).

Header lines become Inspector controls and injected uniforms (don't declare them):

```glsl
// @name  Night window
// @tex   plate  dif1                wrap=clamp|repeat|mirror   → sampler2D t_plate, vec2 t_plate_size (media picker)
// @param speed  int    6  -24 24    group=Streaks hint="…"     → float u_speed   (keyframes + audio modulation work)
// @param tint   color  #ffd9b0                                 → vec4 u_tint
// @param on     bool   true                                    → float u_on (0/1)
```

Available: everything shaders get (`uTime uBeat uPulse uBar uBass uMid uHigh uRms uOnset uSpec[] spec() hash() noise()
fbm()`), plus `uLayerT uFps uBpm uBeatPhase uBarPhase`, `luma()`, `screenB()` and `coverUV(uv, texSize)`.
`vUv` and texture uvs both have their origin bottom-left. For seamless loops, drive all motion from
`fract(uTime / loopSec)` with whole cycles per loop (see `9 - midnight train/scenes/night-window.frag`).

## 3D cards & tint (every layer)

Each layer can be turned in perspective as a flat card, with no bending (*3D* group): **Tilt X° / Turn Y°** around a
**pivot** (0 = left/top edge, 1 = right/bottom), **Depth Z** toward or away from the camera, and **Perspective** (camera
distance). A page hinged on its left edge is `Pivot X = 0`, `Turn Y` 90 → 0; a pop-up hinged at the bottom is
`Pivot Y = 1`, `Tilt X` −90 → 0. Keep the far edge receding (left hinge: positive Turn Y, right hinge: negative),
otherwise it swings behind the camera. Layers never intersect in depth: each is flattened in stack order, like cut paper.
**Tint** (*Tint* group) is a colour matrix applied before the look filters: `multiply` (coloured light), `colorize`,
`fill` (flat colour: depth haze, silhouettes, "lights off") and `add` (glow / white flash). All of these are keyframeable.

## Skeleton layers (cut-out characters)

A rig is a sprite atlas plus a JSON file in the project, `rigs/<name>.rig.json` (format documented at the top of
`src/gen/rig.ts`): bones with a joint position and parent, and parts (an atlas crop placed in rig space and hung on a
bone, in draw order). Add it from **＋ Generator → Skeletons**. The Inspector gets one *Bone* group per bone
(rotate around the joint, move, scale X/Y; children follow) plus *Show bones* to see the joints. **Assemble** 0 → 1 flies
the parts in one after another (*Scatter*, *Scatter spin*, *Stagger*, optional `assembleOrder`). Like scene files, the rig
file reloads on save, and errors are shown in the Inspector and fail a final render.

**Groove** (skeleton layers) bounces a character on the tempo map, feet planted: each bounce stretches the body up
along a diagonal (*Angle°* from vertical, *Bounce* size) and lands with a *Land squash* on the beat, alternating left /
right. *Phase (beats)* shifts it until it sits on the music, *Every (beats)* sets the rate, *Snap* the arc shape, *Hop*
lifts the whole body. Keyframe *Groove* (the master amount) to start / stop it.

## Mesh deform layers (Spine-style)

**＋ Generator → Deform → Mesh deform** draws an image (or another layer) through a triangle mesh you can bend and
keyframe. In the Inspector's *Mesh deform* panel pick the **Source**, then work on the player:

- **✎ Mesh**: click to add a point, drag to move, Alt+click / right-click to delete. Put points along what should bend
  (a cape) and a row of pins along what must stay (the body edge); triangles rebuild automatically. **▦ Auto mesh**
  lays a grid over the opaque part of the image. Changing the mesh keeps existing animation (offsets are re-interpolated).
- **⤧ Animate**: drag points to key the deform at the playhead; *Radius* drags neighbours along with a soft falloff
  (0 = single points). Keys show in the dopesheet as *Mesh deform* (move, ease, delete). **◇ Rest key** keys the rest pose.
- *Placement* (fit / image scale / offset), *Body* (squash around the anchor = feet) and *Groove* (beat bounce) work like
  on skeleton layers.
- **⧉ Precompose → deform on top** adds a second mesh layer fed by this one (source `layer:<id>`, stage space) for a
  deform over a deform. The original is switched off — it still renders into the precomp — and hands over its opacity,
  look, 3D, tint, parallax and fades.

The deform is a keyframeable number vector (`vec:dx,dy,…`) that interpolates per component with the key's easing.
Rendering is WebGL (no seams between triangles).

## Colour grading (every layer)

Inspector → **Color** (+ *Color · Tones*, *Color · Channels*), all keyframeable / audio-modulatable:

- **Color**: exposure (stops), temperature, tint (green ↔ magenta), contrast (S-curve around a pivot), saturation,
  vibrance (boosts muted colours, spares vivid ones and skin), hue rotation. *Look…* starts from a preset (teal &
  orange, warm film, cool night, bleach bypass, faded matte, neon pop, mono, sepia); *Bypass* compares before/after;
  *Copy to N selected* puts the same grade on the other selected clips.
- **Tones**: blacks / shadows / midtones / highlights / whites, a colour + amount pushed into shadows, midtones and
  highlights (split-toning), and a balance that moves the shadow/highlight split.
- **Channels**: gain, lift and gamma for red, green and blue.

The grade is one SVG filter per layer (per-channel curves → hue/saturation → vibrance), applied before the *Look*
filters, identical in the editor, the preview cache and the final render. A neutral grade adds nothing.

## Green screen key (video and image clips)

Inspector → **Green screen**: tick *Key out*, press **Pick** and click the screen on the player (it shows the clip's raw
footage meanwhile; Esc cancels). **Matte** shows the key as black / white while you tune it.

- **Tolerance / Softness**: how far from the screen colour still counts as screen, and over what range it fades into the
  subject. The distance is in chroma, so shadows on the screen still key; a grey, black or white screen colour keys by
  brightness.
- **Despill**: takes the screen's colour cast off the subject.
- **Edge expand** (+ grow / − choke) and **Feather**, in pixels of the original footage (proxies look the same).
- **Min area**: removes kept blobs smaller than about N×N px (noise, tracking marks). **Fill holes** closes small holes
  inside the subject.

Everything but the colour is keyframeable / audio-modulatable. The key runs on the GPU before the colour grade, the same
in the editor, the preview cache and the final render.

**In morphs** each picture takes its clip's key, so it stays editable in the clip's inspector. The key is part of every
layer's matte: paint multiplies into it, *drop* paint alone works as a garbage matte (for the morph only: the clip
outside the transition still shows what you dropped), and *mesh from matte* builds a mesh around the subject without
painting anything. Optical flow skips the keyed-out screen (it shows as out of date after
the key changes: compute it again). Keyframed / modulated key settings are taken once, the outgoing clip's as the
transition starts and the incoming one's as it ends. A layer can ignore the key (matte bar → *green screen*), e.g. one
with a pasted background of its own.

## Camera & parallax

With no layer selected, the Inspector shows the project **Camera**. Keyframe *Pan X* for a slow truck: every layer
slides by its **Parallax depth** (3D group) relative to the camera's *Focus depth* — layers at the focus (the
character) stay put, layers behind slide with the camera, layers in front slide against it. Scale full-frame layers a
little over 1 so the slide never shows their edges. Camera keys don't show in the dopesheet.

The **Image** generator (*Fills*) draws any media image with cover / contain / stretch / tile and scroll (with a
loop-exact speed rounding). Being a generator, it also works as a **mask source** (e.g. a painted luminance matte).

## Adding a visualizer

Write a `GenDef` (`src/gen/types.ts`): `params` (schema → inspector UI) and `draw(ctx, p, f)` drawing in stage units
(`f.W × f.H`) using `f.audio` (`bands`, `bars`, `scalar`, `wave`, `integral`) and `f.beat`. Register it in
`src/gen/registry.ts`. For GLSL, use `shaderGen()` in `src/gen/shaders.ts` — number/color params become `u_<key>` uniforms.
Keep `draw` a pure function of time so scrubbing and parallel rendering stay exact.

## Layout

```
analyze/analyze.py   audio features (60 Hz bands/scalars/waveform), beats, sections, tempo candidates
src/core             schema, keyframes/modulation, audio data, tempo grid, project factories
src/gen              generators: visualizers, shaders, shapes/text/fills
src/comp             Remotion composition: layers, blending, masks, clipping
src/remotion         Remotion entry
src/editor           React editor (Vite) — player, timeline, inspector, plan boards, lyrics, DAW
server               editor API add-ons: LLM (Claude / OpenAI), stock providers + download queue
scripts              edit / render / media / analyze CLIs
```

## Credits & licensing of footage

Downloaded stock clips keep their provider's license (Pexels / Pixabay); attribution is logged in `stock/credits.json`
in your project. Check the provider terms before publishing a video.

## License

[MIT](LICENSE)
