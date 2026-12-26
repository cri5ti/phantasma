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
- **Settings** (gear): sections on the left. **Project · Storage** shows what the project folder takes on disk: one bar split by
  type (footage, audio, 3D scenes, renders, prerenders, the preview cache, source control, …), each type with its folders (a
  tag marks caches phantasma makes again when needed) and the largest files. Sizes are the space on disk, as Finder shows it;
  a file with several hard links counts once, and a locked git-annex file counts as the footage it is. **AI agents · Planner
  (MCP)** connects outside AI agents to the Plan stage; see [Outside agents](plan.md#outside-agents-mcp).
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
| Audio: wav, mp3, flac, m4a, aac, ogg | Asks **Is this the main song?** *Main song*: saved in the project folder and analysed (loudness, bands, beats, sections); the project takes its length and tempo map from it and the video plays it. A song that was there stays on disk. *A stem*: saved in `stems/` and added as a track in the [DAW](daw.md). |
| zip | Unpacked on the server: audio into `stems/` (DAW tracks), pictures and videos into the first media folder. Asks whether the mix of the stems is the main song: if so, *mix → video* is turned on and the mix is bounced and analysed at once. |

Pictures and videos dropped on the Edit timeline still become clips at the drop position. Audio and zips dropped there go
to the Import panel.

## Save state

Changes are saved automatically. The label beside the project name shows `saved`, `dirty`, `saving` or `error`.

## View menu

![View menu above the project inspector](screenshots/view-menu.webp)

- **proxies**: use reduced-size copies of the footage in the preview.
- **resolution**: the preview's resolution (¼, ½, full): the whole picture is drawn at that size. Exports always draw at
  their own quality.
- **fill cache**: draw upcoming frames into the frame cache while idle, with the number of seconds to fill; **clear frame
  cache** (see [Edit](edit.md#frame-cache)).
- **Zoom · Player** and **Zoom · Timeline**: Out, In, Fit. The player zooms out to 20% in the Edit stage, which leaves room around the frame to draw masks outside it. Pinch and ⌘ / Ctrl + wheel stick firmly to Fit, and a zoomed-out picture sticks to the middle and to the edges of the viewport; the zoom field in the View menu does not snap.

## Location in the URL

The current stage and view state are kept in the URL fragment, so a reload returns to the same place.
