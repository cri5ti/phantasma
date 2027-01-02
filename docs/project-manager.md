# Project manager

[Documentation](README.md)

`npm start` starts phantasma: one server for every project folder in the folder that contains the phantasma folder.
Another root is passed as an argument: `npm start -- ../my-videos`. The default port is 5170 (`--port` changes it).
The project manager is its front page, <http://localhost:5170>.

![Project manager with six projects, feature icons, tags and Open buttons](screenshots/manager.webp)

## Project list

- One row per project. A column of icons marks which features the project has: script, storyboard, lyrics, song, word-timed
  lyrics, stem mix (DAW), Plan board, 3D scenes (`.blend` files), HTML animations, timeline clips, rendered video, version control
  (the folder has its own git repository). Missing features are dimmed.
- The sidebar filters by feature and by tag, each with a live count. A feature's box has three states, one click each: empty
  (any project), **+** (only projects with it), **−** (only projects without it).
- Folders with no project file, song or lyrics in them are not listed, except those made with **New project**.
- **Space** is what the project's folder takes on disk, as in **Settings → Storage**. It is measured in the background and kept
  for a day (a project that changes is measured again, at most every 10 minutes); **?** means not measured yet. The button in
  the column's header measures every project again.
- Search matches project names.

## Tags

Tags are free text, for example `draft`, `in progress`, `produced`, `published`. They are stored in
`.phantasma-manager.json` in the root folder, not in the projects.

## Opening, creating and renaming projects

- **Open** (or the project's name) opens its editor at `http://localhost:5170/p/<folder>/`. There is nothing to start
  or stop: every project is served by the same process. The URL includes a `#…` part that stores the stage and view.
- The first time a project is opened, its song is analysed and its media scanned; the page shows the progress and then
  turns into the editor. A song added later (lyrics-first projects) is analysed the next time the project is opened.
- **New project** creates a folder under the root and opens it.
- The pencil renames a project: the folder and the project's title. Not while a render, job or generation runs in it.
- The trash can deletes a project: the whole folder, permanently (nothing goes to the system trash). The project's name has
  to be typed to confirm. Not while a render, job or generation runs in it.
- Inside the editor, the project's name in the top bar is a switcher: the other projects (newest first, type to filter),
  **New**, **Rename**, the project's **Settings** and **All projects** (this page). Switching saves the open project
  first.

## Status

The **Status** tab (`http://localhost:5170/#status`, and **Settings → Status** in the editor) shows which version of
phantasma runs and what it can use on this computer.

- **Version**: the number from `package.json`, its release date and title from `CHANGELOG.md`, and the git commit of the
  phantasma folder (branch, commits since the release, files changed and not committed).
- **AI services**: Anthropic, OpenAI and APIMart (key set or not, the file it comes from, the models used), the
  picture models that run on this computer (DreamLite Mobile, SDXL-Turbo, Kandinsky ImageSR 2.0), and the editors open for outside agents (MCP).
  **Check online** asks each service whether its key is accepted and its model exists, and asks APIMart for the balance.
  Nothing is sent to a service until you press it.
- **Keys and settings**: every environment variable phantasma reads, and where its value comes from: the shell
  phantasma was started from, else this project's `.env`, else `phantasma/.env`. Another project's `.env` is never used
  here. The row warns when a `.env` value is hidden by a shell variable. Changed files are used at once. Keys
  themselves are never shown: only their length and a fingerprint, so you can tell two keys apart. Settings left at their
  default are folded away under **Show more**.
- **AI models on this computer**: each model the local features download (SDXL-Turbo, Kandinsky ImageSR, DreamLite, Depth Anything, SAM 2.1,
  ViTMatte, LaMa, face parsing and landmarks, UFM, RAFT, CoTracker3, the MMS aligner, Demucs), with where it is, its
  size, when it was downloaded, its licence and what uses it, or how to get it.
- **Python**: the editor's own `python` (it analyses songs: numpy, scipy and librosa are needed; torchaudio and demucs
  are optional) and each `.venv-*` environment: its Python version, main packages, size and last change. A venv whose
  Python is gone, one made in a folder that has since moved, and one nothing uses are marked.
- **Programs**: FFmpeg, FFprobe, Git, git-annex, uv, Blender, Chrome and the Xcode command line tools, each with its
  version and path, or how to install it.
- **Node packages**, **Space outside the projects** (venvs, model caches, node_modules, global skills), and **Other
  models in the caches**: models in the Hugging Face and Torch caches that phantasma never loads, with their sizes.
- **System**: the server computer (OS, processor, memory, free disk, uptime, folders, background jobs) and the browser
  (version, GPU, WebGL 2, which codecs WebCodecs can encode).

Each row opens for details, the fix as a command to copy, and its path. The chips filter by state (missing, needs a
look, ready, not set up, not used, settings), and **Find** searches every row. Sizes are measured in the background and
kept for 15 minutes; **Refresh** measures again and asks programs for their versions again.
