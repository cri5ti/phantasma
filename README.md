# phantasma — music video generator

Audio-reactive visualizers + stock footage, composited with blend modes and masks, edited in a timeline UI, and
rendered with [Remotion](https://www.remotion.dev/). An optional AI storyboard stage (Claude or OpenAI) turns a song,
its lyrics and a brief into a shot list, finds matching stock footage, and builds the timeline for you.

## Features

- **Timeline editor** in the browser: layers, keyframes, audio-driven modulation, blend modes, masks, clipping.
- **Audio analysis** (librosa): bands, onsets, beats, sections, tempo candidates, with an editable tempo map.
- **Generators**: visualizers, GLSL shaders, shapes, particles, word-timed lyrics, trails/feedback.
- **AI storyboard** (optional): idea board, shot planning, Pexels / Pixabay stock search and download.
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
`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` power the storyboard AI, `OPENAI_API_KEY` also powers lyric transcription,
and `PEXELS_API_KEY` / `PIXABAY_API_KEY` enable stock search. All are optional: the editor and renderer work without them.
Keys are only read locally and sent to the respective provider; never commit your `.env`.

## Per-video workflow

A *project* is just a folder with a song and footage (any sub-folders):

```
my-video/
  song.wav
  stock/*.mp4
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
npm run media  -- "..\my-video"                 # re-scan after adding footage (--force rebuilds proxies)
npm run analyze -- "..\my-video"                # re-run audio analysis
```

## Storyboard stage

Toggle **Storyboard / Edit** in the top bar (or **Tab**). Everything is saved in `mv.project.json` under `storyboard`
(undoable, per song folder). Put API keys in `phantasma/.env` or the song folder's `.env` (see `.env.example`).

1. **Brief & AI** — director prompt, look & style, lyrics (plain or LRC `[mm:ss.xx]`). Pick Claude or OpenAI.
   - **✦ Suggest ideas** → AI idea cards on the board (tagged, with model/time provenance).
   - **▦ Plan storyboard** → a shot list over the whole song, built from the tempo sections (energy, bar length),
     lyrics, pinned board ideas, local footage and the generator list; cuts snap to bar lines.
     **↻ Re-plan In→Out** (I/O keys) or **↻ AI** on a shot redoes just that window.
   - **⬚ Fetch thumbnails** searches each shot's query (Pexels / Pixabay; Mixkit has no public API — stub) and picks
     a distinct first hit. **⬇ Download picks** saves them to `stock/<provider>-<id>.mp4`, logs attribution in
     `stock/credits.json`, then rescans media + builds proxies. **Build timeline →** replaces the storyboard-built
     layers (`layer.shot`) with fresh ones — crossfades overlap, dips fade through black, short clips are slowed to fit,
     generator shots become generator layers. Your other layers are left alone.
2. **Storyboard lane** in the timeline: picked thumbs as a filmstrip. Drag edges (shared boundaries move together),
   double-click or **S** to split, **Delete** to merge into the neighbour, drop a board card / stock thumb on a shot.
3. **Preview**: the player shows the picked thumbs with the planned transitions + caption/lyric over the render
   (transport: `thumbs`, `motion` = stream the preview clips).
4. **Shot** tab: edit description/query/lyric/tags/transition, browse + search candidates, pin to board.
5. **Idea board**: free canvas (drag to pan, wheel to zoom), notes, lyric-line cards, stock and local footage cards,
   tag chips to filter, 🔍 on an idea searches stock around it, ⠿ handle drags a card onto a timeline shot.

## Lyrics timing & cues

- **Word-timed lyrics** (Brief & AI tab → Word timing): paste or *Load .txt/.lrc*, then **🎤 Transcribe + align** —
  OpenAI `whisper-1` (per-word timestamps; `MV_TRANSCRIBE_MODEL` to override) transcribes the song, then your text is
  aligned to it word by word: your words and line breaks win, the transcript supplies timing, missed words are
  interpolated (shown hatched). **⇄ Re-align** reuses the saved transcript (`_phantasma/lyrics/transcript.json`) after you
  fix the text — no API call. **→ LRC** writes the timed lines back into the brief for the storyboard AI.
- **Precise timing (local, optional):** *Isolate vocals* (Demucs) and *⌖ Refine timing* (torchaudio MMS_FA forced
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
- **Layers** (bottom → top): `video`, `image`, or `gen` (any generator). Each has start/end, fades, blend mode,
  transform/filter params, masks, and optional **clip to below** (Photoshop clipping mask).
- **Params** are constants or animated: `{ "$k": [{t, v, e}], "$mod": [{src, amount, release, curve, gate}] }`.
  Keyframes use absolute song time. Modulation sources: `rms bass mid high onset centroid beat bar lfo sectionProgress layerProgress`.
- **Dopesheet**: ▸ on a layer head expands one track per keyframed param (masks included). Click a key = select +
  seek, Shift/Ctrl+click = add, drag on a track = box-select, drag a key = move the selection (snaps; Alt = free),
  click a track name = all its keys, Del = delete, right-click = easing. Key shape shows the easing (square = hold).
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
src/editor           React editor (Vite) — player, timeline, inspector, storyboard panel/board/overlay
server               editor API add-ons: LLM (Claude / OpenAI), stock providers + download queue
scripts              edit / render / media / analyze CLIs
```

## Credits & licensing of footage

Downloaded stock clips keep their provider's license (Pexels / Pixabay); attribution is logged in `stock/credits.json`
in your project. Check the provider terms before publishing a video.

## License

[MIT](LICENSE)
