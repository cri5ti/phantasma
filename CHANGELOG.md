# Changelog

Notable changes to phantasma, newest first. Feature pages: [docs/](docs/README.md).

## Unreleased

### Added

- **ChatGPT (Extension)**: a new picture gateway that uses your own ChatGPT tab. A Chrome extension (`chrome/`) offers one request at a
  time, pastes its prompt and pictures when you confirm, and brings the result back once you have sent it.
  ([docs/generate.md](docs/generate.md#chatgpt-extension))
- **Named results**: a generation can say what its file is called, in the Generate bar or from an agent; a name that is taken gets
  a few random characters. ([docs/generate.md](docs/generate.md#results))
- **Back to the prompt**: an icon on generated cards, and on generated items in Media, goes to the card they were generated from.
- **Pick where footage goes**: To footage asks for a folder and a name, and a board can have a media folder of its own
  (scene 2 → `media/scene 2/`). ([docs/generate.md](docs/generate.md#results))
- **Last modified** column in Media's details view, sortable. ([docs/media.md](docs/media.md))
- **Approve or reject any card**: Ctrl/⌘+A and Ctrl/⌘+J on the Plan board mark the selected cards, generated or not, and unmark them
  when pressed again; Ctrl+A still selects all when nothing is selected. The side panel filters by approved, rejected and not judged. ([docs/generate.md](docs/generate.md#results))
- **To do and done**: Ctrl/⌘+T on the Plan board, or right-click → Status, marks the selected cards, frames and groups as to do, then
  done, then neither. What is done fades. ([docs/plan.md](docs/plan.md#status))
- **Bad reference warnings**: boards with cards whose references point nowhere (or at several cards) show a warning in the boards
  list and on the toolbar, which lists the cards and can dismiss each or all. Agents see it when they read a board, and in full
  with `plan_validate_board`. ([docs/plan.md](docs/plan.md#cards))
- **Rejected references** are shown as errors: in red on the cards that name them, in the boards' bad reference warnings, and in the
  Generate bar, its preview and agents' proposals. ([docs/generate.md](docs/generate.md#prompt-syntax))
- **Local only boards**: a board can keep its `@names` to itself, so that nothing on another board refers to a card on it by
  accident (a board of rejects, say). ([docs/plan.md](docs/plan.md#boards-and-pages))
- **POC stage** (experimental): mark planes, cuboids and lengths on one or more reference pictures of a place, and the cameras that
  took them and the size of everything are worked out. Pull a line onto a curved edge and everything bends as the picture's lens
  does. In a third view, from above or any side, move what a picture cannot tell the distance of along its line of sight. Drag things to move them,
  or hold ⌘ / Ctrl to move the view with no button pressed; the pointer shows what a click, a drag or a held key will do. Two fingers pan and a pinch zooms. Corners out of view can be marked
  as lying along an edge, or as unknown. Right-click corners, sides, faces and cameras to split, join or free corners, delete a camera, extrude and colour shapes, or say that they are coplanar, coincident, perpendicular or parallel.
  Put points on the sides of things to tie pictures together where they share few corners, choose whether clicks select objects, faces, sides or points, and look around the other picture while you mark a corner again. It shows where AI-made angles do not agree, lets you adjust any camera by hand, block the scene with boxes and extruded
  polygons, and set up new camera angles. ([docs/poc.md](docs/poc.md))
- **Tests for the POC stage's solver**: `npm test` solves some 1,600 made-up scenes whose true cameras and sizes are known, from one cuboid to furnished
  rooms in several pictures, and says how close each kind comes. The faults it found are fixed: rooms and furniture no longer come out upside down, flat or
  on the wrong side, and a picture that does not belong no longer bends the rest. ([design/architecture.md](design/architecture.md#tests))
- **No main song**: a project that is not a music video can say so in Settings → Main audio; nothing then asks for a song
  or plays the DAW mix as one. ([docs/daw.md](docs/daw.md))
- **Script tools for outside agents**: agents connected over MCP can read, search and change the script, its character,
  location and note pages, and its versions. ([docs/script.md](docs/script.md#outside-agents))
- **Handheld camera speed** can be keyframed: the shake speeds up and slows down without jumping.
- **Drop a folder of stems**: a folder holding several sound files becomes one stem audio in the Media folder that is open;
  double-click it there or on the timeline to edit the stems in the DAW.
- **Graph view**: the timeline can show one graph of the keyframed properties in place of the tracks, fitted to the values in
  view. ([docs/animation.md](docs/animation.md#graph-view))
- **All keyframes at once**: a timeline toolbar menu shows the keyframes of every clip, of one property across clips, or the
  keyframe rows of every track. Keys of several clips can be selected and dragged together. Dragged keys snap to the other keyframes on screen and no longer move the playhead. ([docs/animation.md](docs/animation.md#dopesheet))
- **Stem audios**: a zip of stems, or several audio files, can become one audio clip on the timeline. It is one item in the Media
  (a folder that moves, renames and deletes as one), and double-clicking its clip opens the stems in the DAW. Its mix is made
  again after each edit. ([docs/daw.md](docs/daw.md#stem-audios))
- **Effects on audio clips**: audio clips, and video clips playing their sound, have their own effect rack. A new **Voice
  call** effect sounds like a phone or video call, up to a line that is breaking up, and **Reverb** has room controls and
  presets. ([docs/edit.md](docs/edit.md#audio-tracks))
- **Copy and paste path masks**: Ctrl+C copies the selected shape or the whole mask, Ctrl+V replaces the selected one or adds a
  new mask to the selected clips. ([docs/edit.md](docs/edit.md#copying-a-path))
- **Compression artifacts** effect: a clip looks like a low-quality JPEG or low-bitrate video, with a Quality slider. ([docs/effects.md](docs/effects.md#compression-artifacts))

### Changed

- **Approve and Reject** no longer tag the card: the buttons give way to an icon in its corner, and existing `#approved` /
  `#rejected` tags are converted when a project is opened.

### Fixed

- A sound or picture dropped on the top-level **Storyboard** timeline was deleted at once. It now stays.
- A composition clip with time remap on was silent: the sound of the clips inside it now plays along the curve.
- A reference card now counts as its card for `@names`: the cards around it can use the name, even when the original is on
  another page.
- Moving or renaming a sound file in the Media no longer breaks the audio clips, DAW blocks and Wave edits that play it.

## 0.2.0 · 2026-12-24 · Script and Wave stages, script generators, outside agents over MCP, audio tracks

phantasma began as a music video tool. With this release it moves toward film tools too: a screenplay and storyboard stage, a
sample-accurate dialogue and sound editor, audio tracks, and overlays drawn from data. The music-video stages stay.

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

## 0.1.1 · 2026-12-20 · Docs: Terrible Liar screenshots and example, feature coverage of 0.1.0

- README: Terrible Liar added as the first example video; the Plan, Edit, Render and project-manager bullets cover what 0.1.0 added.
- Screenshots of the six stages retaken from the Terrible Liar project, plus new ones for smooth cut, path masks, analyzers, the
  Plan sections board and the Plan AI chat.
- A soft two-note chime when a render or other background job takes five seconds or more.
- Media panel: a details mode with footage-use bars.

## 0.1.0 · 2026-12-19 · Render engine rewrite, multi-project server, Plan timeline, AI agent, motion tracking, smooth cut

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

## 0.0.4 · 2026-12-06 · README: example videos

- An Examples section in the README with four music videos as linked cards.

## 0.0.3 · 2026-12-06 · Plan generation and skills, effects and shader library, FCPXML import, and a user guide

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

## 0.0.2 · 2026-12-03 · Dev

- Lyrics: export timed lines as SRT subtitles.
- 3D card transforms, a project camera and layer tint.
- Mesh deform layers with an on-player editor, and a face and manual mesh editor; faces and skeleton generators.
- Morphs, DAW work, history, a graph editor and easings, time remap, layer mates.

## 0.0.1 · 2026-11-08 · Lyrics stage: sheet editor, lyric measurements, AI chat, library

- A **Lyrics** stage for writing a song before it exists and lining it up with the produced song afterwards.
- Sheet editor: blocks on a vertical beat timeline, in-place editing, directions, word tags, arrangement layers, an energy curve,
  templates, linked repeats and a click track.
- Measurements: syllables, stress, rhyme quality, hooks, breath, density and sustain, plus AI meaning analysis on request.
- AI chat on Claude or OpenAI, with writes checked against the target shape.
- Library of saved versions with profile compare; song link (seed from the transcript, align, plan against sung, set energy
  from the sound).
- `design/architecture.md` and `design/lyrics.md`.

---

Versions before 0.2.0 were not tagged at the time: their numbers were assigned afterwards, in order, from the merge dates.
Entries before 0.0.1 are not listed. The current version is in `package.json`.
