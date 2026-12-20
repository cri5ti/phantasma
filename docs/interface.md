# Interface

[Documentation](README.md)

## Top bar

- **Import** (**+**, before the stages): see [Import](#import).
- **Stages**: Plan, Lyrics, DAW, Media, Edit, Render. **Tab** switches between Plan and Edit.
- **View** (eye icon): proxies, preview resolution, frame cache, zoom for the player and the timeline.
- **Undo, redo, history**: ⌘Z and ⇧⌘Z (Ctrl on Windows and Linux) step through the action list shown by **H**. See
  [History](history.md).
- **AI log**: every request sent to a model, with prompt and response.
- **Jobs**: background work (generations, analysis, optical flow, media scans). A badge counts finished jobs.
- **Keyboard shortcuts** for the open page: the keyboard button or **?**. See [Keyboard shortcuts](shortcuts.md).
- **Properties panel** toggle (**F4**) in Plan, Edit and the DAW.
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
- **Zoom · Player** and **Zoom · Timeline**: Out, In, Fit.

## Location in the URL

The current stage and view state are kept in the URL fragment, so a reload returns to the same place.
