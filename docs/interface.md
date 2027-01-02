# Interface

[Documentation](README.md)

## Top bar

- **Import** (**+**, before the stages): see [Import](#import).
- **Stages**: Plan, Media, Edit and Render are always there. The small **▾** after them chooses which of Plan (on by default), Lyrics, Script, Storyboard, DAW, Wave and 3D also show in the bar (the stage you are in always shows). The choice is kept per project, in the project file; a project that has not made one yet starts from the last choice made in this browser. **Tab** switches between Plan and Edit.
- **View** (eye icon): proxies, preview resolution, frame cache, zoom for the player and the timeline.
- **History** (clock): the action list shown by **H**; ⌘Z and ⇧⌘Z (Ctrl on Windows and Linux) undo and redo from the keyboard. See
  [History](history.md).
- **Log**: background work (generations, analysis, optical flow, media scans) with a badge for finished jobs, and the
  **AI log** link at its foot: every request sent to a model, with prompt and response.

Saving is automatic, so nothing in the bar shows it unless a save fails (**not saved**).
- **Keyboard shortcuts** for the open page: the keyboard button or **?**. See [Keyboard shortcuts](shortcuts.md).
- **Settings** (gear): pages on the left; each is described in [Settings](settings.md). **Project · Storage** shows what the project folder takes on disk: one bar split by
  type (footage, audio, 3D scenes, renders, prerenders, the preview cache, source control, …), each type with its folders (a
  tag marks caches phantasma makes again when needed) and the largest files. Open **Preview cache** for **Clear the preview
  cache**: it drops every rendered preview frame, in memory and on disk, the same as **clear** in the view panel. Sizes are the space on disk, as Finder shows it;
  a file with several hard links counts once, and a locked git-annex file counts as the footage it is. **Project · Version
  control** puts the project folder under git: **Set up version control** (git init, ignores `_phantasma/`, `_backup/`, `.env`,
  `.DS_Store` and Blender backups, turns on git-annex with rules that send video, audio, Blender files and anything over 5 MB to
  the annex; all of these but `_phantasma/` can be changed in **Version control** settings),
  **Commit all** (every change, each marked *annex* or *git*; `_phantasma/` and `.env` are never committed, and a file staged as
  plain git that the rules send to the annex is moved there first), the space the project and `.git` take, what git-annex does
  (annexed files, the second copy unlocked files keep, files only this computer has), **Reclaim space** (unreachable git objects,
  unused annex content, old versions of annexed files: each asks for a second click) and the recent commits with what each added
  to git and to the annex. **MCP** connects outside AI agents to the editor (the Plan, the Edit timeline, the Wave stage and
  the Script); see [Outside agents](plan.md#outside-agents-mcp). **Status** shows which version of phantasma runs and what it can use on
  this computer; see [Status](project-manager.md#status). The project manager has the same page as its **Status** tab.
- **Properties panel** toggle (**F4**) in Plan, Edit, the DAW, Wave and 3D.
- **Full screen** (far right): puts the whole app in full screen. Click it again or press **Esc** to leave.

Long-running actions report progress in a strip at the bottom of the window.

## Import

The **+** button at the start of the top bar opens the Import panel. It lists what can be imported, takes files (**choose
files…**) and keeps a list of what was taken in, with upload progress, analysis progress and the result. Files dropped
anywhere in the editor (where nothing else takes them) go to the same list, and a hint shows while a file is being
dragged over the window. The type is detected from the file.

| File | What happens |
| --- | --- |
| Pictures: png, jpg, webp, gif (bmp, tiff, avif, svg are converted to PNG) | Copied into a media folder and scanned, no question asked. |
| Videos: mp4, mov, webm, mkv, m4v | Same, with a proxy and thumbnails built. |
| Audio: wav, mp3, flac, m4a, aac, ogg | Asks **Is this the main song?** *Main song*: saved in the project folder and analysed (loudness, bands, beats, sections); the project takes its length and tempo map from it and the video plays it. A song that was there stays on disk. *A stem*: saved in `stems/` and added as a track in the [DAW](daw.md). *A sound*: an audio clip on the timeline at the playhead. *Just import*: only listed in the [Media](media.md). Both are saved in the Media folder that is open, else in `media/audio/`. Several files at once can all be imported as **individual sounds** (the same as *Just import* for each), become **all stems**, or become **one audio clip** (a [stem audio](daw.md#stem-audios)). |
| zip | Unpacked on the server: audio into `stems/` (DAW tracks), pictures and videos into the first media folder. Asks whether the mix of the stems is the main song: if so, *mix → video* is turned on and the mix is bounced and analysed at once. **One audio clip** keeps the stems together as one sound on the timeline instead (a [stem audio](daw.md#stem-audios)). |

Pictures and videos dropped on the Edit timeline still become clips at the drop position. Sound files
become audio clips there; zips go to the Import panel, where **One audio clip** puts the stems at the drop position.

## Save state

Changes are saved automatically. The label beside the project name shows `saved`, `dirty`, `saving` or `error`.

## View menu

![View menu above the project inspector](screenshots/view-menu.webp)

The same menu is in the storyboard preview's bar (Script and Storyboard stages).

- **Resolution**: the preview's resolution (Full, 1/2, 1/4, 1/8): the whole picture is drawn at that size. Exports always
  draw at their own quality.
- **Footage**: Original files or their reduced-size **Proxies** in the preview.
- **Playback**: **Drop frames** (the sound never waits) or **Cache ahead** (every frame shows; playback pauses while the next
  seconds, set under **Ahead**, are drawn).
- **Frame cache**: **Fill** draws upcoming frames into the cache while idle (Off, the A/B range, or seconds from the
  playhead). **Memory** and **Disk** set how much each keeps, with about how long that lasts; the line under each shows
  how much is in use, and its trash button clears that cache alone (see [Edit](edit.md#frame-cache)).
- **Zoom · Player** and **Zoom · Timeline**: Out, In, Fit. The player zooms out to 20% in the Edit stage, which leaves room around the frame to draw masks outside it. Pinch and ⌘ / Ctrl + wheel stick firmly to Fit, and a zoomed-out picture sticks to the middle and to the edges of the viewport; the zoom field in the View menu does not snap.

## Location in the URL

The current stage and view state are kept in the URL fragment, so a reload returns to the same place.
