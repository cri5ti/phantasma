<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_white.svg">
    <img src="docs/logo_black.svg" alt="phantasma" width="420">
  </picture>
</p>

*Phantasma* is a music video editor that runs locally in your browser. It covers the whole process of making a video for
a song: writing the lyrics, arranging the audio, planning shots, collecting footage, editing and rendering.

![The phantasma editor: media on the left, the preview in the middle, properties on the right and the timeline below](docs/screenshots/editor.webp)

## One project, six stages

A project is an ordinary folder holding the song, the footage and a JSON file with the edit. Each stage is a tab along the
top of the editor.

| Stage | For |
|---|---|
| **Plan** | boards of ideas and reference pictures, a blocking timeline against the song, and AI-assisted prompts for images and video |
| **Lyrics** | lyrics and song structure laid out in bars, measured for rhythm and rhyme, then timed to the vocal word by word |
| **DAW** | arranging and mixing the song from its stems |
| **Media** | your footage and compositions, plus stock footage search |
| **Edit** | the layered video timeline: clips, effects, animation, transitions, generators |
| **Render** | exporting the finished video, whole or in part |

A **project manager** lists all your projects, and **history** (press **H**) keeps every edit and named snapshots.

## Highlights

<table>
<tr>
<td width="50%"><img src="docs/screenshots/lyrics.webp" alt="The lyrics stage: blocks and lines next to a timeline in bars with layers and an energy curve"></td>
<td width="50%"><img src="docs/screenshots/daw.webp" alt="The DAW: six stem tracks with blocks, and an equaliser open on the drums"></td>
</tr>
<tr>
<td valign="top"><b>Write before the song exists.</b> Lay out verses and choruses in bars at a planned tempo, see syllable counts and rhyme letters, paint arrangement layers and an energy curve, and ask an AI for rewrites you accept or reject.</td>
<td valign="top"><b>Mix from stems.</b> Each stem becomes a track cut into blocks at its silences, with the tempo found from the drums. Move, trim and split, loop, then add EQ, compression, delay and reverb. The video can use this mix as its soundtrack.</td>
</tr>
<tr>
<td><img src="docs/screenshots/plan.webp" alt="The Plan stage: frames of cards with pictures and tags above a timeline of the song"></td>
<td><img src="docs/screenshots/morph-editor.webp" alt="The morph editor: matching points on a moon and a lantern, and the blended result below"></td>
</tr>
<tr>
<td valign="top"><b>Plan on a canvas.</b> Cards with text, pictures, <code>#tags</code> and <code>@names</code>, placed on a timeline under the waveform. Generate text, pictures and video through several services, or try it all free on the built-in mock. Write your own <b>skills</b> for the prompts you keep repeating.</td>
<td valign="top"><b>Morph one picture into another.</b> Place matching points and the pixels warp as the pictures blend. Split a picture into layers with painted mattes, and let a local model refine the edges.</td>
</tr>
</table>

In the Edit stage:

- Tracks and clips, nested compositions, blend modes, masks, fades and cross fades
- Stackable effects: colour grading, green screen, edge blur, and a library of shader effects
- Transitions: cross fades, morphs and shader transitions (burn, flash, wipe, iris and more)
- Keyframes on nearly every setting, with a graph editor, and **time remapping** for slow motion, holds and reverses
- Audio-driven animation: any setting can follow loudness, frequency bands, onsets, beats and bars
- Visualizers, particles, GLSL shader generators and animated, word-timed lyrics
- 3D card rotation, camera parallax, cut-out character rigs and mesh deformation
- Your own GLSL files, reloaded when you save

Editing and rendering happen on your machine, and the render matches what you see in the editor. Data leaves it only for
the AI features, transcription and stock search that you switch on yourself.

## Quick start

You need [Node.js](https://nodejs.org/) 22+, [ffmpeg](https://ffmpeg.org/) on your PATH, and Python 3 (as `python`) with
`librosa` (`pip install librosa`).

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env
npm run manage
```

Open <http://localhost:5170>, press **New project**, add a song (or stems), and press **Open**. Press **?** in any stage for
its keyboard shortcuts. On Windows, use PowerShell rather than Git Bash.

Everything works without accounts. API keys (Anthropic or OpenAI for the AI features, OpenAI for transcription, APIMart for
image and video generation, Pexels and Pixabay for stock footage) and the local AI tools for optical flow and morphing are
optional; see [Optional setup](docs.md#optional-setup).

## Documentation

- **[User guide](docs.md)**: every stage and control, with screenshots, examples, shortcuts and file formats
- [Design notes](design/): how the code is organised

phantasma is built with React, Vite and [Remotion](https://www.remotion.dev/).

## Licence and credits

The code is released under the [MIT licence](LICENSE). Remotion has [its own licence](https://www.remotion.dev/license).
Some optional models (depth estimation, face parsing, image generation) are limited to non-commercial or research use, so
check their terms before commercial work. Stock footage remains under its provider's licence, and credits are recorded in
the project's `stock/credits.json`.
