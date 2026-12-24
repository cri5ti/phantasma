# Changelog

Notable changes to phantasma, newest first. Each entry is a pull request on
[cri5ti/phantasma](https://github.com/cri5ti/phantasma/pulls?q=is%3Apr+is%3Amerged); the feature pages are in
[docs/](docs/README.md). Entries before #1 are not listed.

## #7 · 2026-12-24 · Script and Wave stages, script generators, outside agents over MCP, audio tracks

[Pull request](https://github.com/cri5ti/phantasma/pull/7)

### Added

- **Script stage**: write the story as [Fountain](https://fountain.io) text on one long page (scene headings, characters, beats,
  notes, chapters, sung lines) with a slash menu, an outline, a notes pane, page view, versions and three looks. A
  **storyboard** composition follows the script: a clip per scene, action and line of dialogue, with pictures pasted or
  dropped onto it. ([docs/script.md](docs/script.md))
- **Wave stage**: a sample-accurate editor for one piece of audio (a DAW block, a clip's own sound or the song): cuts, copy and
  paste, silence, crop, reverse, gain, normalize, fades and a volume curve, non-destructive until baked.
  ([docs/wave.md](docs/wave.md))
- **Script generators**: a generator written as a JavaScript file, in the library (`generators/`) or a project's
  `generators/` folder. A header declares the controls (`@param`, `@data`, `@image`, `@font`), `draw(g)` gets a 2D context (or
  WebGL2 with `@context webgl`), the clip's parameters with keyframes and audio modulation, and JSON data that reloads when it
  changes. Works as any timeline clip, so it can be precomposed and given effects. Errors are drawn on the clip and fail a
  final render. ([docs/script-generators.md](docs/script-generators.md))
- **Outside agents over MCP**: Claude Code, Codex, Cursor and others can drive the Plan, the Edit timeline and the Wave stage with
  the same tools as the editor's chat, running in the open editor tab so every change is an undo step. Agents can only
  *propose* generations; the person sends them. A Settings dialog shows what is connected.
- **Audio on the timeline**: audio tracks with a fader, pan and effects each, sound clips dropped from disk, a video clip's own
  sound mixed with the song (preview and render), a master volume and an optional peak meter.
- **Plan**: auto layout for boards and frames, markdown on cards, picture descriptions and free details fields, batch
  generation proposals reviewed in one dialog, generation history with costs, and **Generate here** on the Edit timeline.
- **Local SDXL-Turbo** image generation, installed and downloaded by the first picture.
- **Key detection** from the song's chroma, per section, available to agents.
- **Effects and shaders**: Frame cadence (hold frames at a lower rate with a virtual shutter), VHS rewind, Cloud text.
- **Optical flow** with Apple's VideoToolbox frame processor on macOS 15.4+.
- **Compositions**: a timeline switcher, new and duplicated timelines, alternate cuts rendered on their own.
- **HTTPS second door** (`--https-port`, `--no-https`) so WebCodecs works from another machine on the network.

### Changed

- The Plan, Lyrics, Script, DAW and Wave stages can be shown or hidden from the bar; the stage list is chosen once.
- Opening a project saved with the old storyboard converts it once: its board, brief and lyrics become Plan cards and the lyric
  sheet, and nothing written is thrown away.
- The README and package description now present phantasma as a video editor for music videos and film, not music videos only.
- Docs and README cover the new stages, agents, audio tracks and generators.

### Removed

- Stock footage search (Pexels and Pixabay) and the old storyboard. Clips already downloaded stay in the library as ordinary
  footage.

## #6 · 2026-12-20 · Docs: Terrible Liar screenshots and example, PR #5 feature coverage

[Pull request](https://github.com/cri5ti/phantasma/pull/6)

- README: Terrible Liar added as the first example video; the Plan, Edit, Render and project-manager bullets cover what #5 added.
- Screenshots of the six stages retaken from the Terrible Liar project, plus new ones for smooth cut, path masks, analyzers, the
  Plan sections board and the Plan AI chat.
- A soft two-note chime when a render or other background job takes five seconds or more.
- Media panel: a details mode with footage-use bars.

## #5 · 2026-12-19 · Render engine rewrite, multi-project server, Plan timeline, AI agent, motion tracking, smooth cut

[Pull request](https://github.com/cri5ti/phantasma/pull/5)

### Added

- **Render engine**: WebGL compositing and WebCodecs encode and decode (Mediabunny, in workers) for both preview and export,
  with a content-hashed frame cache. Exports run in a headless render page driven by `scripts/render.mjs`.
- **One server for all projects**: `npm start` serves every project at `/p/<folder>/`, with a project manager as the front
  page; create, rename, delete and switch projects from the editor.
- **Plan timeline** rebuilt around song sections (split, move boundaries, point and range cues); sections go on a board as blocks
  with candidate pictures and clips, and one can be made the "main" that lands on the Edit timeline.
- **In-editor AI agent** for the Plan; its tool calls run in the editor through the store, with undo and autosave.
- **Motion track** effect, **path masks** (bezier shapes with include, exclude and intersect, feather, expand, keyframes),
  **Motion blur**, **Sharpen**, and a Precompose option for composition clips.
- **Smooth cut** transition (optical-flow warp under a dissolve), **Match shot** grading, **FCPXML export**.
- **Analyzers** panel: loop tail, blank screen, uncovered edges, invisible clips, cross fades, frame rate mismatch and lyric
  reading time.
- Footage-use tracking, an importer panel, lyric sync, DAW clipboard and mixdown changes; split picture grids and audio cards
  in Plan.

### Removed

- Remotion and its dependencies, and the `npm run manage` and `npm run edit` scripts (use `npm start`).

## #4 · 2026-12-06 · README: example videos

[Pull request](https://github.com/cri5ti/phantasma/pull/4)

- An Examples section in the README with four music videos as linked cards.

## #3 · 2026-12-06 · Plan generation and skills, effects and shader library, FCPXML import, and a user guide

[Pull request](https://github.com/cri5ti/phantasma/pull/3)

### Added

- **Plan generation**: text, pictures and video from cards through OpenAI, Anthropic, APIMart, the local image model or a free
  built-in mock; `@name` prompts, reference reindexing, model parameters, list prices, a request preview, Accept and Reject, a
  Jobs panel and a history.
- **Skills**: your own prompt-writing instructions called as `/name`, per project or global, with three starters
  (`character_ref`, `location_sheet`, `video_gen`).
- **Effects framework**: Color, Tones, Channels, Looks, Green screen, Edge blur, and a shader library (glow, vignette, glitch,
  VHS, handheld camera and more).
- **Shader transitions** and **shader generators**; project shaders hot reload, and errors fail a final render.
- FCPXML timeline import as compositions, project tags, tap tempo, transform handles on the player, media probing.
- A user guide: a short README and one page per feature in `docs/`.

## #2 · 2026-12-03 · Dev

[Pull request](https://github.com/cri5ti/phantasma/pull/2)

- Lyrics: export timed lines as SRT subtitles.
- 3D card transforms, a project camera and layer tint.
- Mesh deform layers with an on-player editor, and a face and manual mesh editor; faces and skeleton generators.
- Morphs, DAW work, history, a graph editor and easings, time remap, layer mates.

## #1 · 2026-11-08 · Lyrics stage: sheet editor, lyric measurements, AI chat, library

[Pull request](https://github.com/cri5ti/phantasma/pull/1)

- A **Lyrics** stage for writing a song before it exists and lining it up with the produced song afterwards.
- Sheet editor: blocks on a vertical beat timeline, in-place editing, directions, word tags, arrangement layers, an energy curve,
  templates, linked repeats and a click track.
- Measurements: syllables, stress, rhyme quality, hooks, breath, density and sustain, plus AI meaning analysis on request.
- AI chat on Claude or OpenAI, with writes checked against the target shape.
- Library of saved versions with profile compare; song link (seed from the transcript, align, plan against sung, set energy
  from the sound).
- `design/architecture.md` and `design/lyrics.md`.
