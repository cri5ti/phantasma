# Getting started

[Documentation](README.md)

## Requirements

- [Node.js](https://nodejs.org/) 22 or newer
- [ffmpeg](https://ffmpeg.org/) on the PATH
- Python 3, available as `python`, with `librosa` (`pip install librosa`)
- Optional: [Blender](https://www.blender.org/) 4.1 or newer, for the [3D](3d.md) stage (it reads `.blend` files)

No account or API key is required for editing and rendering. API keys and local AI tools are optional.

## Installation

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env
```

## Running

```sh
npm start
```

This starts phantasma at <http://localhost:5170>: the [project manager](project-manager.md) lists the project folders
next to the phantasma folder, and each project's editor is at `http://localhost:5170/p/<folder>/`. One process serves
every project; switch between them from the project name in the editor's top bar.

> [!NOTE]
> Previews and exports are drawn by the browser (WebGL and WebCodecs): use a recent Chrome, Edge or another Chromium-based
> browser. `npm run render` uses Google Chrome (or the browser `MV_CHROME` points to).

> [!NOTE]
> WebCodecs only exists on secure pages: `localhost` is one, but `http://<ip>:5170` from another machine is not (the editor
> says "not a secure context" when it tries to decode footage). So the same server also answers over https on the next port,
> `https://<ip>:5171`: open that on the other machine, and accept the self-signed certificate once. The http address stays as
> it is, and MCP clients keep using it. `--https-port` changes the port, `--no-https` turns it off.

## Project folders

A project is a folder. The editor creates and updates the files it needs.

```
my-video/
  song.wav              the track, from the project folder itself (optional when starting from lyrics)
  stems/                optional, one audio file per instrument
  media/                pictures, clips and sounds, in any sub-folders
    generated/          accepted generation results
    audio/              imported sounds (they can be in any sub-folder)
    clips/  audio/baked/  a video's own sound, baked audio
  media.json            the media list (the ids clips use)
  derived/              optical flow (slow to make again)
  ideas/                pictures used on Plan boards
  shaders/  rigs/  skills/   project shaders, character rigs and skills (optional)
  phantasma.json        lyrics, plan, DAW session, tempo map, timeline
  _backup/              automatic backups and deleted boards and script pages
  _phantasma/           analysis, proxies, thumbnails, caches (generated)
  out/                  renders
```

- The main song is an audio file in the project's root folder, never one in a sub-folder. With several there, the first
  is taken until **Settings → Main audio** picks another (it is analysed again and sets the length and tempo).
- Footage is read from `media/` and from any other folders added in [Media](media.md). The added folders are saved in
  the project.
- `_phantasma/` is regenerated when missing and can be left out when sharing or versioning a project. `_backup/` is not
  needed to open the project either; keep it or leave it out. Everything else is the project.
- The first time a project opens, the audio is analysed (loudness, frequency bands, beats, sections) and proxy copies of
  the footage are built. Large amounts of 4K footage can make this take several minutes.

[Files and formats](files.md) lists the folder contents in full.

## API keys

Keys are set in `.env`, either in the phantasma folder (every project) or in a project folder (that project only: its
values replace the phantasma folder's for it, and other projects never see them). Shell environment variables take
precedence over both files. Changes to a `.env` file are used at once, without a restart. Keys are read locally and sent
only to the provider they belong to. `.env` should not be committed. Everything else (models, programs, limits,
defaults) is in [Settings](settings.md).

- `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`: AI features in [Lyrics](lyrics.md) and [Plan](plan.md) (chat, analysis,
  skills). One of the two is enough. If the selected provider has no key, the other is used.
- `OPENAI_API_KEY`: lyric transcription with `whisper-1` (another model: **Settings → AI → Models**), and
  OpenAI models in [Generation](generate.md).
- `APIMART_API_KEY`: APIMart text, image and video models in [Generation](generate.md).

## Local AI tools

Each tool uses its own Python environment. The setup commands are at the top of the linked file.

- Optical flow and smooth slow motion: [analyze/morph.py](../analyze/morph.py)
- Matching for morphs between different photos: [analyze/pairflow.py](../analyze/pairflow.py)
- Matte refinement, filling hidden areas, depth: [analyze/segworker.py](../analyze/segworker.py)
- Face tracking for morphs: [analyze/faces.py](../analyze/faces.py)
- Screen tracking for the Screen pin effect: [analyze/track_screen.py](../analyze/track_screen.py) (`.venv-track`; the first track downloads CoTracker3, about 100 MB)
- Local image generation: [analyze/imgworker.py](../analyze/imgworker.py)
- SDXL-Turbo (Local) image generation: [analyze/sdxlworker.py](../analyze/sdxlworker.py). Set up and downloaded (≈ 6.9 GB) by the first picture, no commands needed
- Kandinsky ImageSR 2.0 (Local) upscaling: [analyze/kandinskyworker.py](../analyze/kandinskyworker.py). Set up and downloaded (≈ 8.1 GB) by the first upscaled picture, no commands needed

Vocal isolation (Demucs) and forced-alignment word timing require two additional packages:

```sh
pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
```

> [!WARNING]
> Some of the optional models are licensed for non-commercial or research use only. The licence of each model applies to
> its output.

## Command line

All paths are project folders.

```sh
npm start                                        # phantasma, http://localhost:5170 (-- ../videos selects another root, --port 5180 another port)
npm run render  -- ../my-video                   # final render: original footage, full resolution
npm run render  -- ../my-video --preset draft    # proxies and half-resolution generators (--preset preview: half size)
npm run render  -- ../my-video --from 60 --to 75 # range in seconds (--codec hevc, --mbps 30, --out name.mp4)
npm run still   -- ../my-video --at 62.5         # single frame
npm run media   -- ../my-video                   # rescan the media folders (--force rebuilds proxies)
npm run analyze -- ../my-video                   # repeat the audio analysis
```
