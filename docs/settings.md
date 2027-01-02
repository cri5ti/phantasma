# Settings

The gear in the top bar opens **Settings**: pages in a tree on the left, the open page on the right. Every value applies as
soon as it is changed; a changed value has a reset button beside it, and a value marked **.env** comes from a `.env` file
(see [below](#where-settings-are-kept)). A few values are marked **restart**: they are read when phantasma starts.

## Where settings are kept

There are two kinds of settings:

- **Project** pages (Main audio, Lyrics & script, Generation, Storage, Version control) belong to the project. They are kept
  in its `phantasma.json` under `settings` and go with the project when it is copied or versioned. Changing one is not an
  undo step.
- Every other page applies to every project on this computer. These are kept in `~/.phantasma/settings.json` (the folder
  can be moved with the `PHANTASMA_HOME` environment variable).

Only values that differ from the default are written, so a new default reaches every project that never changed it. A value
that cannot be read (a typo in a hand-edited file) counts as the default.

Preferences this browser kept before (the eye menu's cache choices, the render screen's last preset, the Generate bar's
choices, the flow options, the chime…) are taken over the first time the editor opens and then removed from the browser.

### .env files

Keys and a few addresses stay in `.env` files: `phantasma/.env` for every project, and a project's own `.env` for that
project only. A project's `.env` applies only to that project: opening it does not change what other projects see. Both are
read again when they change, so a key added there works without a restart. Where a setting has a `.env` name (the transcription
model, the OpenAI model list, the projects folder, the port…), the `.env` value is used while the setting is not set, and
the setting wins once it is.

Analysis scripts and Python tools started by phantasma get the settings they need with each job, so a change applies to
the next job.

## General

- **Interface**: the chime when a long task finishes (volume, and only after tasks longer than a few seconds), the one when
  an agent requests a generation, how long messages stay, how times are shown (`m:ss.ss`, timecode, frames, or bars and beats), zoom speed and direction for the mouse and
  trackpad, the media panel's hover preview, and whether snap, auto-key and loop are remembered between sessions.
- **Keyboard**: not implemented yet. The shortcuts are listed in [Keyboard shortcuts](shortcuts.md).
- **New projects**: the picture size, frame rate and background of a new project, its length when there is no song, how many
  video tracks it starts with, whether it starts with a background shader and a spectrum, and the sizes and frame rates
  offered in the project inspector.

## Project

- **Main audio**: how the song is analysed: the tempo range (tempos are doubled or halved into it; lower it for a slow song
  that reads as twice its tempo), beats per bar, how readily sections are found and how many at most. **Re-analyse the song**
  runs the analysis again with these values; clips stay where they are. **Sample rate** is the rate of clip sound, exports,
  DAW bounces and Wave bakes.
- **Lyrics & script**: the lyrics' language for transcription (empty: detected), the script's reading pace for dialogue and
  for action, and the pauses and shortest lengths its time column uses (the Script's pace button changes the same values).
  The lyric sheet's export limits are the starting point; a sheet's own limits in the Export panel win.
- **Generation**: the shape a picture or video model starts from when its size was never picked (in a 16:9 project, "Same as
  the project" leaves each model's own start), a **house style** added to what every chat, the Plan agent and the card tools
  are told, where "Generate a picture here" puts its pictures, and whether a new HTML animation takes the project's size and
  frame rate (off: 1920×1080 at 30 fps).
- **Storage**: what the project takes on disk (see [Interface](interface.md)), its media folders, and how much is kept: project,
  board and script backups, automatic snapshots of each history, deleted boards and scripts, the AI log and the job and
  generation history. 0 keeps everything. Limits apply as new files are written; **Clean now** applies them at once and says
  how much was freed. Named and starred snapshots are never removed.
- **Version control**: the commit author (empty: your git identity), the checkpoint message (`{date}` and `{time}` are filled
  in), an automatic checkpoint every so many minutes while the editor is open and something changed, and which files go to
  the git-annex (by size and type), which stay in plain git, and which are never versioned. The file rules are written when
  version control is set up.

## AI

- **Accounts & keys**: not implemented yet. API keys stay in `.env` files; the page says which file to use, and
  [Status](project-manager.md#status) shows which keys are found.
- **Models**: the model chats and agents use by default, Claude's default model (picked from the models the account offers),
  and a model per screen: the card tools and skills, the Lyrics chat, the Lyrics analysis and the Plan chat (each "Same as the
  default" until picked; the picker in each panel changes the same value). Also the OpenAI model list, the thinking effort,
  the longest answer, the transcription model and the vocal separation model used before transcription.
- **Generation**: the gateway for text, pictures and videos (automatic: the free mock until one is picked; the Generate bar's
  picker sets the same value), **Reset the Generate bar**, spending (ask before sending more than an amount, requests at most
  per click, requests running at once per gateway), the local picture model's size and steps, the prices used to estimate
  OpenAI picture costs, and how often progress is checked and when a task is given up.
- **Agents & MCP**: limits for the in-app agent (tool rounds, time per tool) and for outside agents (time per tool, how long
  generation calls wait, the batch size), how much of a board the chats are sent, and the lyrics chat's quick prompts. Below
  them, connecting outside agents: see [Outside agents](plan.md#outside-agents-mcp).

## Playback & render

- **Preview & cache**: the preview resolution and proxies of a project opened for the first time (each project then keeps its
  own, in the eye menu), how long to wait for slow footage, what happens when playback can't keep up (drop frames or buffer
  ahead), the frame cache's memory and disk budgets, rendering ahead in the background, the disk frames' quality, and how
  proxies are made when footage is scanned. The eye menu changes the same values.
- **Render**: the render screen's starting preset, codec and bitrate; the encoder's keyframe distance, bitrate mode,
  hardware or software encoding, a web-ready file and the AAC bitrate; the bitrate of each preset at each size (a grid with
  a reset); the file name (`{project}`, `{comp}`, `{preset}`, `{date}`, `{time}`); PNG or JPEG stills; and the FCPXML version
  for older DaVinci Resolve and Final Cut versions.
- **Audio**: output latency, a sound offset for speakers that lag (positive: the sound plays later; preview only), the
  output device (where the browser allows choosing one), the bit depth of DAW mixes and block and Wave bakes (16, 24 or
  32-bit float), and the meters' floor and clip level.

## Machine

- **Tools**: the programs phantasma runs (Blender, Chrome, FFmpeg, ffprobe, git, Python, uv), each with what it is used for,
  what was found and its version. A path typed here is used instead of the one found; a bare name is looked up on the `PATH`.
  **Test** checks one again.
- **Python & models**: the Python environments for flow, morph layers, local pictures and the rest, each set up or not, with
  the folder it is looked for in (which can be changed) and its setup command. Then the model folder (to keep downloaded
  models on another drive), the device and precision models run with, a Hugging Face mirror, the sizes of the segmentation,
  matting and depth models, and DreamLite's memory use. Below, the models on this computer with their sizes, and the
  commands for the ones downloaded by hand.
- **Performance**: how many GPU jobs run at once, video decoders, DAW bounce workers, stems decoded at once and HTML
  animation pages; when idle AI models and the capture browser are unloaded; undo steps and how soon an edit is saved; the
  largest picture side an effect or HTML animation makes; and the limits for reading Blender scenes.

## Stages

- **Plan**: whether finished shots, earlier takes and long texts [fold](plan.md#folding).
- **Edit**: snap distances and what snaps; how long new pictures, generators and compositions last; the first transition
  and its length; how far the arrow keys move the playhead and a lyric word.
- **Wave & DAW**: the tempo and beats per bar of a DAW session made without a song, and fades for new blocks. Two buttons
  reset the silence detection and the Wave tool's values.
- **3D**: a free camera's lens and fly speed, shadow and ambient occlusion quality, and the size and quality of 3D clips'
  storyboard pictures. The 3D stage's look and free-camera options for a project are kept with the project.
- **Tracking & flow**: the clip inspector's optical flow defaults (the same controls and presets), how finely a pinned
  screen is tracked, Track effect passes, the Morph flow engine and its size, iterations and grid, face detection
  confidence, and the colour a new Green screen starts on.
- **Analyzers**: the thresholds of the timeline's warnings: reading speed, crossfade dip, long loops and loop tails.

## Server

The port, the https door and its port, whether other devices on the network can reach the editor (there is no login), and
the projects folder. These take effect when phantasma is started again.

## Status

What phantasma runs and what it can use on this computer: see [Status](project-manager.md#status).
