<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_white.svg">
    <img src="docs/logo_black.svg" alt="phantasma" width="420">
  </picture>
</p>

*Phantasma* is a music video editor that runs locally in your browser. It helps with the whole process of making a video
for a song: writing the lyrics, arranging the audio, planning shots, collecting footage, editing and rendering.

![The phantasma editor, with media on the left, the preview in the middle, properties on the right and the timeline below](docs/screenshots/editor.webp)

## Main features

- **Plan:** boards for ideas and reference pictures, and a rough layout of shots against the song
- **Lyrics:** writing lyrics and song structure, and timing the words to the vocal
- **DAW:** arranging and mixing the song from its stems
- **Media:** your footage and compositions, plus stock footage search
- **Edit:** the video timeline, with layers, effects, animation and transitions
- **Render:** exporting the finished video
- **Project manager:** all your projects in one place

Each of the first six is a tab along the top of the editor. A project is an ordinary folder containing the song, the
footage and a JSON file describing the edit.

## Lyrics

![The lyrics sheet next to a timeline measured in bars, with the AI chat on the right](docs/screenshots/lyrics.webp)

Lay out verses and choruses in bars at a planned tempo and write the lines alongside. You can do this before the song has
been recorded. The sheet shows syllable counts and rhyme letters, and flags lines that are too dense to sing at that
tempo.

The AI chat can suggest rewrites and alternatives. Its suggestions are applied only when you accept them.

![Rhythm, rhyme and repetition analysis for each verse](docs/screenshots/lyrics-analysis.webp)

Once there is a recording, phantasma can transcribe it and time your lyrics to the vocal word by word. The text stays as
you wrote it; the transcription is used for timing.

## DAW

![Ten stems arranged on tracks, with the equaliser open on the drums](docs/screenshots/daw.webp)

Put one audio file per instrument in the project's `stems/` folder (Suno's stem export works without changes). Each file
becomes a track, divided into blocks at the silences, and the tempo is detected from the drums.

You can move, trim and split blocks, loop sections, set levels and pan, and add EQ, compression, filtering, saturation,
delay and reverb. With **mix → video** switched on, the video uses this mix as its soundtrack.

## Plan

![Idea cards with pictures, tags and links, above a timeline showing where they fall in the song](docs/screenshots/plan.webp)

Cards hold text and pictures. Add `#tags` to filter them and `[[card names]]` to link them, then place them on the
timeline under the waveform to see how the shots are spread across the song. **Prompt pack** copies the placed cards, with
their timings and reference pictures, for use in an image or video generator.

An AI side panel is available for brainstorming, along with optional local image generation.

## Media

![The media library, listing compositions and footage](docs/screenshots/media.webp)

The library shows everything in the project's media folders. You can drag files in from the desktop, paste images from
the clipboard, split a contact sheet into separate pictures, and search and download clips from Pexels and Pixabay.

## Edit

The edit area is a layered timeline, shown in the screenshot at the top of this page.

- Multiple tracks and clips, and compositions that can be nested
- Blend modes, masks, fades, crossfades and colour grading
- Keyframes on most settings, with a graph editor for the curves
- Audio-driven animation: settings can follow loudness, frequency bands, onsets, beats and bars
- Visualizers, shaders, particle effects and animated lyrics
- 3D rotation, camera parallax, cut-out character rigs and mesh deformation
- Custom GLSL shaders, reloaded when the file is saved

### Morphing

![The morph editor, with matching points on two portraits and the blended result below](docs/screenshots/morph-editor.webp)

A morph turns one picture into another. You place matching points on both (an eye, a corner of a frame) and the pixels
move between those positions as the pictures blend. Areas can be cut out as holes, edges can be kept straight, and
opacity can be keyframed.

![A vase of flowers divided into layers for the flowers, the pot and the books](docs/screenshots/morph-layers.webp)

Complex pictures can be divided into layers that morph separately. Paint roughly over an object and a local model refines
the edge. Where an object is hidden in one picture, the missing part can be filled in from the other.

### Time remapping

![A time remap curve for a video clip in the graph editor](docs/screenshots/time-remap.webp)

A clip's playback can be keyframed to slow down, speed up, hold or reverse. For smooth slow motion, optical flow
generates the in-between frames.

### Green screen

![A keyed green screen picture composited over a room, with the key settings on the right](docs/screenshots/green-screen.webp)

Pick the screen colour and adjust tolerance, softness, spill removal and edges. The matte view shows which parts of the
picture are kept.

## Render

Render at preview, draft or final quality, either the whole song or a selected range. Long renders are split across
several processes. The output matches what you see in the editor.

## Other features

- **History:** every edit is listed by name (press **H**). You can save snapshots, branch from them and compare them.
- **Preview cache:** optionally renders ahead while playback is paused, so demanding scenes play smoothly.
- **Privacy:** editing and rendering happen locally. Data is sent out only for AI features, transcription and stock
  search. Web fonts and optional models are downloaded when needed.

## Installation

Requirements:

- [Node.js](https://nodejs.org/) 22 or newer
- [ffmpeg](https://ffmpeg.org/) on your PATH
- Python 3, available as `python`, with `librosa` installed (`pip install librosa`)

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env
```

## Running

The easiest way to run phantasma is through the project manager:

```sh
npm run manage
```

Then open http://localhost:5170.

## Project manager

![The project manager, listing a project with its contents, tags and an Open button](docs/screenshots/manager.webp)

The manager lists the project folders sitting next to the phantasma folder. To use a different location, pass it in:

```sh
npm run manage -- ../my-videos
```

From this page you can:

- create a new project folder
- open a project in the editor, and stop it again
- see which projects have lyrics, a song, timed words, a storyboard, timeline clips or a rendered video
- search, and filter by what a project has or lacks
- tag projects, for example *draft*, *in progress* or *published*

Every project opens under the same address, `http://localhost:5170/p/<folder>/`, so links keep working after the manager
is restarted.

## Your first project

Press **New project** in the manager, then add your files to the folder it creates:

```
my-video/
  song.wav        the track (optional if you're starting with the lyrics)
  stems/          optional, one file per instrument
  footage/        pictures and clips
```

Press **Open**. The first launch analyses the audio and creates smaller preview copies of the footage, which can take a
while. In the editor, press **?** in any area to see its keyboard shortcuts.

You can also open a single project without the manager, at http://localhost:5190:

```sh
npm run edit -- ../my-video
```

On Windows, use PowerShell rather than Git Bash.

## Optional setup

Editing and rendering work without any of the following.

### API keys

Add these to `.env`, either in the phantasma folder or in a project folder.

| Key | Used for |
|---|---|
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | AI help with lyrics and planning |
| `OPENAI_API_KEY` | Lyric transcription |
| `PEXELS_API_KEY`, `PIXABAY_API_KEY` | Stock footage search |

### Local AI tools

Each tool has its own Python environment. The setup steps are at the top of the linked file.

| Feature | Setup |
|---|---|
| Optical flow and smooth slow motion | [analyze/morph.py](analyze/morph.py) |
| Improved matching for morphs between different photos | [analyze/pairflow.py](analyze/pairflow.py) |
| Matte refinement, filling hidden areas, depth | [analyze/segworker.py](analyze/segworker.py) |
| Face tracking | [analyze/faces.py](analyze/faces.py) |
| Image generation | [analyze/imgworker.py](analyze/imgworker.py) |

Vocal isolation and more precise lyric timing need two additional packages:

```sh
pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
```

## Commands

```sh
npm run manage                                  # project manager, at http://localhost:5170
npm run edit    -- ../my-video                  # open one project directly
npm run render  -- ../my-video                  # final render
npm run render  -- ../my-video --draft          # faster, lower quality
npm run render  -- ../my-video --from 60 --to 75
npm run still   -- ../my-video --at 62.5        # single frame
npm run analyze -- ../my-video                  # analyse the audio again
npm run media   -- ../my-video                  # rescan footage
```

## Documentation

- [Reference](docs/reference.md): tools, controls and file formats in detail
- [Design notes](design/): how the code is organised

phantasma is built with React, Vite and [Remotion](https://www.remotion.dev/).

## Licence and credits

The code is released under the [MIT licence](LICENSE). Remotion has [its own licence](https://www.remotion.dev/license).
Some optional models (depth estimation, face parsing, image generation) are limited to non-commercial or research use,
so check their terms before commercial work. Stock footage remains under its provider's licence, and credits are recorded
in the project's `stock/credits.json`.
