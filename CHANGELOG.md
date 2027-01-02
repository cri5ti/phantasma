# Changelog

Notable changes to phantasma, newest first. Feature pages: [docs/](docs/README.md).

## 0.3.0 · 2027-01-02 · Colour correction and shot matching, clip templates, vertical shorts, boards that fold, POC stage

Grading gets its own tools: colour wheels, two shots side by side, scopes, and matching by the same thing in both. Plan boards stay
readable when they grow, and show what an AI changed.

### Added

- **Boards that fold**: a finished shot shows its approved clip and how much more there is, rejected takes go behind the one that
  replaced them, and used prompts and long texts show in short. A click or F opens them. Each can be turned off in Settings →
  Stages → Plan. ([docs/plan.md](docs/plan.md#folding))
- **What is new**: cards that an AI added or changed are marked until you click them, with the words taken out and put in, and the
  reason. N goes to the next one, and boards and folded shots show how many they have. ([docs/plan.md](docs/plan.md#what-is-new))
- **Outline of a board**: O lists its scenes and shots with what each holds and how far it is. Agents read the same list
  (`plan_get_outline`) and can put a whole board in order in one undoable step (`plan_arrange`). ([docs/plan.md](docs/plan.md#outline))
- **Color correction**: one effect in place of Color, Tones and Channels, with colour wheels above its settings: lift, gamma, gain and
  offset, or log shadow, midtone and highlight with adjustable ranges. Wheels are finer near the centre and slower with Shift, and each has a master,
  R G B boxes and a keyframe button. Existing projects are converted when they open, and look the same.
  ([docs/effects.md](docs/effects.md#colour-effects))
- **Compare two frames**: X puts a second marker on the timeline and shows its frame beside the playhead's.
  ([docs/edit.md](docs/edit.md#compare-two-frames))
- **Match areas**: while two frames are compared, mark the same things in both (a jacket, skin, a wall) with circles, and the clip at the
  playhead gets a Color correction that brings them together, with a slider for how much. **Save** keeps the correction and clears the
  circles. Color correction has the same **Amount** setting for any grade. ([docs/edit.md](docs/edit.md#match-areas))
- **Scopes**: W opens an RGB waveform under the player: overlaid, as a parade, or over time for the part of the
  timeline in view. A small colour wheel there opens the selected clip's Color correction, or adds one. ([docs/edit.md](docs/edit.md#scopes))
- **An icon for the browser tab**: the waves of the logo (`src/editor/favicon.svg`, and `favicon.ico` made from it).
- **A size and frame rate for each composition**: the project's are the default, and a composition can set its own, such as 1080×1920 for
  a short. A composition clip has **Fit**, **Focus X** and **Focus Y**, so a 16:9 cut can fill a vertical frame and follow its subject.
  Also for agents (`edit_composition`, which can also set the second of the song a composition plays from). ([docs/compositions.md](docs/compositions.md#a-size-and-frame-rate-of-its-own))
- **Replace colour**: an effect that changes one colour into another and keeps the light and shade, for green glow left on a face or
  in glasses, or for the colour of an object. ([docs/effects.md](docs/effects.md#replace-colour))
- **Import sounds one by one**: when several sound files are dropped, **individual sounds** puts each in the Media as it is, beside
  the choices to make them stems or one audio clip. A single file has **Just import** for the same.
  ([docs/interface.md](docs/interface.md#import))
- **Clip templates**: the small button beside a clip's name in the inspector makes a template of the clip's settings (transform,
  fades, blend, masks, effects, sound level and sound effects, with their keyframes) or uses one. A clip that uses a template is
  read-only there; **Edit template** changes it on all its clips at once. For picture and audio clips, and for agents
  (`edit_templates`). ([docs/edit.md](docs/edit.md#clip-templates))
- **ChatGPT (Extension)**: a new picture gateway that uses your own ChatGPT tab. A Chrome extension (`chrome/`) offers one request at a
  time, pastes its prompt and pictures when you confirm, and brings the result back once you have sent it. With **Auto** on it works
  through the queue by itself, with 5 seconds to cancel each message before it is sent and a random pause of 15 to 30 seconds between them.
  ([docs/generate.md](docs/generate.md#chatgpt-extension))
- **Chime for agents' requests**: a sound of its own plays when an agent proposes a generation that waits for you to send it. It can be
  turned off in Settings → General → Interface. ([docs/plan.md](docs/plan.md#outside-agents-mcp))
- **Named results**: a generation can say what its file is called, in the Generate bar or from an agent; a name that is taken gets
  a few random characters. ([docs/generate.md](docs/generate.md#results))
- **Back to the prompt**: an icon on generated cards, and on generated items in Media, goes to the card they were generated from.
- **Pick where footage goes**: To footage asks for a folder and a name, and a board can have a media folder of its own
  (scene 2 → `media/scene 2/`). ([docs/generate.md](docs/generate.md#results))
- **From a card to its footage**: click **in footage** on a generated card to go to the item in Media; right-click → **Move to Media
  folder…** puts it in another folder or renames it. ([docs/generate.md](docs/generate.md#results))
- **Last modified** column in Media's details view, sortable. ([docs/media.md](docs/media.md))
- **Column widths** in Media's details view can be dragged, and are remembered. ([docs/media.md](docs/media.md))
- **Space in the Media stage** plays and pauses the selected video or sound. ([docs/media.md](docs/media.md))
- **Approve or reject any card**: Ctrl/⌘+A and Ctrl/⌘+J on the Plan board mark the selected cards, generated or not, and unmark them
  when pressed again; Ctrl+A still selects all when nothing is selected. The side panel filters by approved, rejected and not judged. ([docs/generate.md](docs/generate.md#results))
- **To do and done**: Ctrl/⌘+T on the Plan board, or right-click → Status, marks the selected cards, frames and groups as to do, then
  done, then neither. What is done fades. A marked frame whose top is out of view keeps its label in sight.
  ([docs/plan.md](docs/plan.md#status))
- **Approve or reject whole frames**: the Status menu also has Approved and Rejected, for frames and groups too. A rejected frame fades with
  everything in it. Ctrl/⌘+A and Ctrl/⌘+J on a selected frame now mark the frame, not the results in it.
  ([docs/plan.md](docs/plan.md#status))
- **Shot by shot**: in a picture open full screen, the grid button (or G) shows the shots of a storyboard grid one at a time, with the arrow
  keys to go through them. Nothing is cropped or saved. If no grid is found it asks for one, and Shift+G always does.
  ([docs/plan.md](docs/plan.md#cards))
- **Find the grid** also finds grids whose pictures are only a hairline apart.
- **Step through pictures**: with a picture or clip open full screen on a board, ← and → go to the others in the same frame or
  group, and round again at the end. ([docs/plan.md](docs/plan.md#cards))
- **Easier frame selection**: a click on a frame's empty space selects it. A drag there box-selects the cards, also in a selected
  frame, which is now moved by its label. ([docs/plan.md](docs/plan.md#frames-groups-and-pages))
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
- **Judge a grid shot by shot**: the shot by shot view has Approve, Reject and a note for each shot, and the card shows the count. Cards
  cut from a picture take over its verdict, or that of their shot, until judged themselves. ([docs/plan.md](docs/plan.md#cards))
- **What changed on the cards**: changes are logged, and agents can ask for the latest, or those since a time, or only your reviews
  (`plan_get_changes`). ([docs/plan.md](docs/plan.md#outside-agents-mcp))
- **3D stage**: open a Blender scene and look through its cameras, with a timeline to scrub, shaded, wireframe and outline views, and a free
  camera. Copy a range and paste it on the Edit timeline as a clip, or on the storyboard as a picture. Needs Blender.
  ([docs/3d.md](docs/3d.md))
- **HTML animations**: a web page as a clip, captured frame by frame, with a small runtime for timing and a player to preview it.
  ([docs/html.md](docs/html.md))
- **Settings**: one screen for everything that can be set, for a project or for this machine, with what the project takes on disk.
  ([docs/settings.md](docs/settings.md))
- **Storyboard stage**: the script's storyboard has a stage of its own, with a composition for each scene and views of the whole script, a
  chapter or a scene. 3D scenes and compositions can go on its picture tracks. ([docs/script.md](docs/script.md#the-storyboard-stage))
- **New effects**: Cinematic bands, Screen pin (puts a clip on a screen in camera footage), Screen glare, Material (PBR) and Lens blur.
  ([docs/effects.md](docs/effects.md))
- **Audio-only render** to WAV. ([docs/render.md](docs/render.md#audio-only))
- **Prerender**: a composition can be rendered to a file that plays in its place. ([docs/render.md](docs/render.md#prerender-a-composition))
- **Level automation** in dB on a clip's sound, and **auto**, which makes a composition as long as its clips. ([docs/edit.md](docs/edit.md#inspector))

### Changed

- **Projects have a new folder layout**: `phantasma.json`, one `media/` folder, and a folder for each Plan board with its pictures, which
  follows when the board is renamed. A project is converted when it is opened. ([docs/files.md](docs/files.md#project-folder))
- **Plan boards take less room**: cards in a row keep their own height, frames in a column lay out their shots in rows that wrap, and
  *Fit all in view* shows the whole of a large board. **Tidy → Frames as wide as what they hold** helps boards made before.
  ([docs/plan.md](docs/plan.md#auto-layout))
- **Sounds are in the media folder**: imported sounds go into the Media folder that is open, else `media/audio/`, and can be in any
  sub-folder. A project that has them in an `audio/` folder of its own is updated when it is opened: the files move to
  `media/audio/`, and its clips follow. Close editor tabs left open on it from before the update first.
  ([docs/files.md](docs/files.md#project-folder))
- **Sound effects work like video effects**, on clips, audio tracks and the DAW's tracks: the same cards with sliders instead of knobs,
  reset, copy, paste and delete, and keyframes on every setting that can change while it plays. A clip's keys also show in its keyframe rows
  and the graph. Agents can key them too. ([docs/edit.md](docs/edit.md#audio-tracks), [docs/daw.md](docs/daw.md#mixing))
- **Approve and Reject** no longer tag the card: the buttons give way to an icon in its corner, and existing `#approved` /
  `#rejected` tags are converted when a project is opened.

### Removed

- The `poc/ace` and `poc/seedvr2` experiments.

### Fixed

- **Letters broken by a save**: now and then a letter such as ·, é or 잠 came out as �� in a saved project, a script page or an agent's
  text. What the page sends arrives in pieces, and a letter that fell on the edge of one was lost.
- **Projects with more than four HTML animations**: "loading HTML animations" kept coming back, and a render could stop with "Target page,
  context or browser has been closed". The editor's look for changed files opened and closed pages all the time, also pages a render was
  using. The look no longer opens pages or shows as loading, and a page closes only when its frames are taken.
- **No black frame at the end of a render**: some lengths (33.2 s at 30 fps) were rounded up to one frame more than the timeline has.
- **Video footage on a Plan board** showed only a still picture. It is a clip now: move across it to scrub, click it when selected to
  watch it full screen. ([docs/plan.md](docs/plan.md#toolbar))
- **Footage cards as references**: a request that named or selected a footage card went without its video, picture or sound, and had its
  file id among the words. The file is now a reference like any other, for the Generate bar, skills, the AI chat and agents; footage that is no
  longer in the media is reported. ([docs/generate.md](docs/generate.md))
- **Screen pin** tracks green screens (and any screen of one flat colour) by their edges: accurate to a fraction of a pixel, and it
  holds when somebody passes in front or an edge leaves the picture. ([docs/effects.md](docs/effects.md#screen-pin))
- **Screen pin** keeps the corners you placed on a frame exactly there: tracking again, or a corner dragged on another frame, no longer
  moves them. Placed frames are listed, and **Snap to edges** makes a rough placing exact.
- **Screen pin** no longer slides against footage whose frame rate differs from the project's.
- Restoring an older state of the timeline from the history failed when a part of the project did not exist yet at that time.
- A clip duplicated by an agent kept the keyframes of its sound effects at their old times.
- **Menus in the DAW, Wave and Lyrics stages** closed on the press of the mouse without doing anything.
- An **EQ** with all its bands off silenced the sound.
- **Changing a composition's length** (typed, or by **auto**): the playhead and playback reach the new end at once, without reloading.
- A sound or picture dropped on the top-level **Storyboard** timeline was deleted at once. It now stays.
- A composition clip with time remap on was silent: the sound of the clips inside it now plays along the curve.
- A reference card now counts as its card for `@names`: the cards around it can use the name, even when the original is on
  another page.
- Moving or renaming a sound file in the Media no longer breaks the audio clips, DAW blocks and Wave edits that play it.
- A card whose picture is in a folder with a space or brackets in its name showed the link as text instead of the picture.
- A picture cut from a generated one now counts as generated, so agents ask before they use it.
- An agent that gives a reference a use by a path that is not in the request now gets an error; it was ignored.
- The label of a narrow section block on a Plan board ran over the label of the frame beside it.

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
