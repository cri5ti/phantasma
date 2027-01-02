<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_white.svg">
    <img src="docs/logo_black.svg" alt="phantasma" width="420">
  </picture>
</p>

Phantasma is a video editor that runs locally in the browser, for music videos and film. It covers writing (lyrics or a
screenplay), storyboarding, planning shots, arranging and editing audio down to the sample, collecting footage, editing,
overlays drawn from data, and rendering.

![The phantasma editor: media on the left, the preview in the middle, a clip's colour wheels on the right and the timeline below](docs/screenshots/editor.webp)

A project is a folder that holds the song, the footage and a JSON file with the edit. Each stage is a tab at the top of the
editor. Editing and rendering run on the local machine, and the render matches the editor's preview. Data leaves the machine
only for the AI features, transcription and generation that are enabled by the user.

## Examples

Music videos made with phantasma, from the [Alt Delight](https://www.youtube.com/@altdelight) channel:

<p align="center">
  <a href="https://www.youtube.com/watch?v=cJEneNS0T2Y"><img src="docs/examples/cJEneNS0T2Y.webp" width="400" alt="Terrible Liar on YouTube"></a>
  <a href="https://www.youtube.com/watch?v=xDq_yqjfIJ4"><img src="docs/examples/xDq_yqjfIJ4.webp" width="400" alt="A Little Less Grown-Up on YouTube"></a>
  <a href="https://www.youtube.com/watch?v=Q5BEcgbGk4g"><img src="docs/examples/Q5BEcgbGk4g.webp" width="400" alt="End of the World on YouTube"></a>
  <a href="https://www.youtube.com/watch?v=ze5qYAlu7pE"><img src="docs/examples/ze5qYAlu7pE.webp" width="400" alt="Midnight Train on YouTube"></a>
  <a href="https://www.youtube.com/watch?v=NmhOP3eQrXo"><img src="docs/examples/NmhOP3eQrXo.webp" width="400" alt="A Thousand Versions of Me on YouTube"></a>
</p>

More videos: subscribe to [Alt Delight on YouTube](https://www.youtube.com/@altdelight).

## Stages

- [Plan](#plan)
- [Lyrics](#lyrics)
- [Script](#script)
- [DAW](#daw)
- [Wave](#wave)
- [Media](#media)
- [Edit](#edit)
- [Render](#render)
- [Project manager and history](#project-manager-and-history)
- [Quick start](#quick-start)
- [Documentation](#documentation)

## Plan

![The Plan stage: a scene's finished shots on a board above a timeline of the song cut into sections](docs/screenshots/plan.webp)

- A canvas of cards with text, pictures, `#tags` and `@name` references, arranged in frames, groups and pages.
- A timeline of song sections under the waveform, with cues. Sections go onto a board as blocks, each holding candidate
  pictures and clips, and one of them can be made the "main" that goes onto the Edit timeline.
- Boards that stay readable: finished shots fold to their approved clip, an outline lists scenes and shots, and what an AI added or
  changed is marked, with the words it changed, until you have looked at it.
- Judging a storyboard grid shot by shot, splitting it into cards, and audio cards from DAW blocks.
- An AI chat that can act on the plan: block out the song, add cues, build boards and cards. Each action is an undo step.
- Any MCP agent (Claude Code, Codex, Cursor, …) can drive the plan with the same tools: read the lyrics, the tempo and
  the key of each section, search and edit cards, add and describe pictures. The same goes for the Edit timeline: place and move
  footage, set properties, parameters and keyframes, add effects and transitions.
- Text, picture and video generation through several services, your own ChatGPT tab (with a Chrome extension), or the built-in mock
  without accounts.
- Reusable prompt-writing instructions as skills.

Details: [Plan](docs/plan.md), [Generation](docs/generate.md), [Skills](docs/skills.md).

## Lyrics

![The Lyrics stage: the sheet next to a timeline in bars with layer columns, and the AI chat](docs/screenshots/lyrics.webp)

- Verses and choruses laid out in bars at a planned tempo, before the song exists.
- Syllable counts and rhyme analysis, arrangement layers, and an energy curve.
- Word timing against the recorded vocal.
- AI rewrites that are accepted or rejected per line, and export for song generators.

Details: [Lyrics](docs/lyrics.md).

## Script

- A story, treatment or screenplay as plain [Fountain](https://fountain.io) text on one long page: scenes, characters, beats,
  notes, chapters and sung lines, with a slash menu, an outline and versions.
- A storyboard that follows the script: a composition with a clip per scene, action and line of dialogue, and the pictures
  and videos pasted onto it.

Details: [Script](docs/script.md).

## DAW

![The DAW: twelve tracks of blocks, with the drum track selected](docs/screenshots/daw.webp)

- Each stem becomes a track cut into blocks at its silences. The tempo is detected from the drums.
- Move, trim, split and loop blocks. EQ, compression, delay and reverb per track.
- The mix can be used as the video's soundtrack.

Details: [DAW](docs/daw.md).

## Wave

- One piece of audio edited down to the sample: a DAW block, a clip's own sound, a line of dialogue or the song.
- Cut, copy and paste, silence, crop, reverse, gain, normalize, fades and a volume curve, kept as an edit until it is baked.

Details: [Wave](docs/wave.md).

## Media

![The Media stage in details mode: the compositions and a table of clips with folder, size, duration, frame rate and a footage-use bar showing which part of each is on the timeline](docs/screenshots/media.webp)

- Library of pictures, videos and compositions from the project's media folders, with where each clip is used.
- Splitting a picture into tiles.

Details: [Media](docs/media.md), [Compositions](docs/compositions.md).

## Edit

![The Edit stage with the clip inspector open](docs/screenshots/edit-clip-inspector.webp)

- Tracks and clips, nested compositions, blend modes, masks, fades and cross fades.
- A size and frame rate for each composition, so vertical shorts live beside the 16:9 film they are cut from.
- Colour correction with lift, gamma, gain and offset wheels, log wheels and keyframes. Two frames side by side, an RGB waveform, and
  matching two shots by marking the same things in both.
- Stackable effects: match shot, replace colour, green screen, edge blur, sharpen, motion blur and a library of shader effects.
- Clip templates: one set of settings and effects shared by many clips.
- Transitions: cross fades, morphs, shader transitions and a smooth cut that hides a jump cut with GPU optical flow.
- Path masks drawn with curve points and keyframed, and motion tracking of an outline that a layer can follow.
- Analyzers that flag blank screens, clips that leave an edge uncovered, loops that restart, frame rate mismatches and
  lyrics that are on screen too briefly.
- Keyframes on nearly every setting, with dopesheet and graph editors, and time remapping.
- Audio-driven animation: settings can follow loudness, frequency bands, onsets, beats and bars.
- Visualizers, particles, GLSL shader generators and word-timed lyrics.
- Script generators: overlays written as JavaScript that read the project's data (annotations, titles, charts), with
  parameters in the inspector.
- Audio tracks with a fader, pan and effects, sound files dropped on the timeline, and a video's own sound mixed in.
- 3D card rotation, camera parallax, cut-out character rigs and mesh deformation.
- GLSL files in the project, reloaded on save.

![Two shots compared in the player, with circles on the jacket and on skin in both, and the strip that matches their colours](docs/screenshots/edit-match-areas.webp)

![The transition panel of a smooth cut](docs/screenshots/edit-smooth-cut.webp)

![Five frames of a moon turning into a lantern](docs/screenshots/frames-morph.webp)

- [Edit](docs/edit.md): player, timeline, inspector, tempo map
- [Animation](docs/animation.md)
- [Transitions](docs/transitions.md)
- [Effects](docs/effects.md) and [green screen](docs/green-screen.md)
- [Generators](docs/generators.md) and [script generators](docs/script-generators.md)
- [Morphing](docs/morphing.md): point meshes, layers, mattes, optical flow
- [Time remapping](docs/time-remap.md): speed, holds, reverse, optical flow
- [Camera, 3D and character layers](docs/camera-and-3d.md)
- [Shaders](docs/shaders.md)

## Render

![The Render stage: quality presets, range, encoding, export for DaVinci Resolve and the output list](docs/screenshots/render.webp)

- Preview, Draft and Final quality, H.264 or HEVC, from the browser's WebGL renderer and the GPU's video encoder: the
  render uses the editor's own engine, so it matches the preview. It also runs from the command line.
- Whole song, the A to B range, a custom range or from the playhead, and single-frame stills.
- Export of the timeline, or of a composition, as FCPXML for DaVinci Resolve or Final Cut.

Details: [Render](docs/render.md).

## Project manager and history

![The project manager](docs/screenshots/manager.webp)

- One server serves every project folder, each at its own address. The project manager lists, creates, renames, deletes
  and opens projects ([Project manager](docs/project-manager.md)).
- History records every edit and keeps named snapshots with fork and diff ([History](docs/history.md)).

## Quick start

Requirements: [Node.js](https://nodejs.org/) 22 or later, [ffmpeg](https://ffmpeg.org/) on the PATH, and Python 3 (as
`python`) with `librosa` (`pip install librosa`).

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env
npm start
```

Open <http://localhost:5170>, select **New project**, and add a song or stems to the new folder. **?** opens the keyboard
shortcuts of the current stage. On Windows, use PowerShell instead of Git Bash.

The editor works without accounts. API keys (Anthropic or OpenAI for the AI features, OpenAI for transcription, APIMart for
image and video generation) and the local AI tools for optical flow and morphing are
optional ([Getting started](docs/getting-started.md)).

## Documentation

- [Documentation index](docs/README.md)
- [Changelog](CHANGELOG.md)
- [Getting started](docs/getting-started.md)
- [Keyboard shortcuts](docs/shortcuts.md)
- [Files and formats](docs/files.md)
- [Design notes](design/)

## Licence and credits

phantasma is built with React, Vite and [Mediabunny](https://mediabunny.dev/) (MP4 reading and writing for the WebCodecs
renderer). The code is released under the [MIT licence](LICENSE).

Some optional models (depth estimation, face parsing, image generation) are limited to non-commercial or research use.
Their terms apply to commercial work.
