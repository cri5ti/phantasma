<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_white.svg">
    <img src="docs/logo_black.svg" alt="phantasma" width="420">
  </picture>
</p>

Phantasma is a music video editor that runs locally in the browser. It covers writing lyrics, arranging the audio,
planning shots, collecting footage, editing and rendering.

![The phantasma editor: media on the left, the preview in the middle, properties on the right and the timeline below](docs/screenshots/editor.webp)

A project is a folder that holds the song, the footage and a JSON file with the edit. Each stage is a tab at the top of the
editor. Editing and rendering run on the local machine, and the render matches the editor's preview. Data leaves the machine
only for the AI features, transcription and stock search that are enabled by the user.

## Examples

Music videos made with phantasma, from the [Alt Delight](https://www.youtube.com/@altdelight) channel:

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://www.youtube.com/watch?v=xDq_yqjfIJ4"><img src="https://img.youtube.com/vi/xDq_yqjfIJ4/maxresdefault.jpg" alt="A Little Less Grown-Up"></a><br>
      <a href="https://www.youtube.com/watch?v=xDq_yqjfIJ4">A Little Less Grown-Up</a>
    </td>
    <td width="50%" align="center">
      <a href="https://www.youtube.com/watch?v=Q5BEcgbGk4g"><img src="https://img.youtube.com/vi/Q5BEcgbGk4g/maxresdefault.jpg" alt="End of the World"></a><br>
      <a href="https://www.youtube.com/watch?v=Q5BEcgbGk4g">End of the World</a>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="https://www.youtube.com/watch?v=ze5qYAlu7pE"><img src="https://img.youtube.com/vi/ze5qYAlu7pE/maxresdefault.jpg" alt="Midnight Train"></a><br>
      <a href="https://www.youtube.com/watch?v=ze5qYAlu7pE">Midnight Train</a>
    </td>
    <td width="50%" align="center">
      <a href="https://www.youtube.com/watch?v=NmhOP3eQrXo"><img src="https://img.youtube.com/vi/NmhOP3eQrXo/maxresdefault.jpg" alt="A Thousand Versions of Me"></a><br>
      <a href="https://www.youtube.com/watch?v=NmhOP3eQrXo">A Thousand Versions of Me</a>
    </td>
  </tr>
</table>

More videos: subscribe to [Alt Delight on YouTube](https://www.youtube.com/@altdelight).

## Stages

- [Plan](#plan)
- [Lyrics](#lyrics)
- [DAW](#daw)
- [Media](#media)
- [Edit](#edit)
- [Render](#render)
- [Project manager and history](#project-manager-and-history)
- [Quick start](#quick-start)
- [Documentation](#documentation)

## Plan

![The Plan stage: frames of cards with pictures and tags above a timeline of the song](docs/screenshots/plan.webp)

- A canvas of cards with text, pictures, `#tags` and `@name` references, arranged in frames, groups and pages.
- A blocking timeline under the song's waveform.
- Text, picture and video generation through several services, or the built-in mock without accounts.
- Reusable prompt-writing instructions as skills.

Details: [Plan](docs/plan.md), [Generation](docs/generate.md), [Skills](docs/skills.md).

## Lyrics

![The Lyrics stage: blocks and lines next to a timeline in bars with layers and an energy curve](docs/screenshots/lyrics.webp)

- Verses and choruses laid out in bars at a planned tempo, before the song exists.
- Syllable counts and rhyme analysis, arrangement layers, and an energy curve.
- Word timing against the recorded vocal.
- AI rewrites that are accepted or rejected per line, and export for song generators.

Details: [Lyrics](docs/lyrics.md).

## DAW

![The DAW: six stem tracks with blocks and an equaliser open on the drums](docs/screenshots/daw.webp)

- Each stem becomes a track cut into blocks at its silences. The tempo is detected from the drums.
- Move, trim, split and loop blocks. EQ, compression, delay and reverb per track.
- The mix can be used as the video's soundtrack.

Details: [DAW](docs/daw.md).

## Media

![The Media stage: footage, pictures and compositions](docs/screenshots/media.webp)

- Library of pictures, videos and compositions from the project's media folders.
- Splitting a picture into tiles.
- Stock footage search with recorded attribution.

Details: [Media](docs/media.md), [Compositions](docs/compositions.md).

## Edit

![The Edit stage with the clip inspector open](docs/screenshots/edit-clip-inspector.webp)

- Tracks and clips, nested compositions, blend modes, masks, fades and cross fades.
- Stackable effects: colour grading, green screen, edge blur and a library of shader effects.
- Transitions: cross fades, morphs and shader transitions.
- Keyframes on nearly every setting, with dopesheet and graph editors, and time remapping.
- Audio-driven animation: settings can follow loudness, frequency bands, onsets, beats and bars.
- Visualizers, particles, GLSL shader generators and word-timed lyrics.
- 3D card rotation, camera parallax, cut-out character rigs and mesh deformation.
- GLSL files in the project, reloaded on save.

![Five frames of a moon turning into a lantern](docs/screenshots/frames-morph.webp)

- [Edit](docs/edit.md): player, timeline, inspector, tempo map
- [Animation](docs/animation.md)
- [Transitions](docs/transitions.md)
- [Effects](docs/effects.md) and [green screen](docs/green-screen.md)
- [Generators](docs/generators.md)
- [Morphing](docs/morphing.md): point meshes, layers, mattes, optical flow
- [Time remapping](docs/time-remap.md): speed, holds, reverse, optical flow
- [Camera, 3D and character layers](docs/camera-and-3d.md)
- [Shaders](docs/shaders.md)

## Render

![The Render stage: quality presets, range, threads and the output list](docs/screenshots/render.webp)

- Preview, Draft and Final quality.
- Whole song, the A to B range, a custom range or from the playhead.
- Parallel rendering in slices, and single-frame stills.

Details: [Render](docs/render.md).

## Project manager and history

![The project manager](docs/screenshots/manager.webp)

- The project manager lists, creates and opens projects ([Project manager](docs/project-manager.md)).
- History records every edit and keeps named snapshots with fork and diff ([History](docs/history.md)).

## Quick start

Requirements: [Node.js](https://nodejs.org/) 22 or later, [ffmpeg](https://ffmpeg.org/) on the PATH, and Python 3 (as
`python`) with `librosa` (`pip install librosa`).

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env
npm run manage
```

Open <http://localhost:5170>, select **New project**, add a song or stems, and select **Open**. **?** opens the keyboard
shortcuts of the current stage. On Windows, use PowerShell instead of Git Bash.

The editor works without accounts. API keys (Anthropic or OpenAI for the AI features, OpenAI for transcription, APIMart for
image and video generation, Pexels and Pixabay for stock footage) and the local AI tools for optical flow and morphing are
optional ([Getting started](docs/getting-started.md)).

## Documentation

- [Documentation index](docs/README.md)
- [Getting started](docs/getting-started.md)
- [Keyboard shortcuts](docs/shortcuts.md)
- [Files and formats](docs/files.md)
- [Design notes](design/)

## Licence and credits

phantasma is built with React, Vite and [Remotion](https://www.remotion.dev/), which has
[its own licence](https://www.remotion.dev/license). The code is released under the [MIT licence](LICENSE).

Some optional models (depth estimation, face parsing, image generation) are limited to non-commercial or research use.
Their terms apply to commercial work. Stock footage remains under its provider's licence, and attribution is recorded in
the project's `stock/credits.json`.
