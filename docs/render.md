# Render

[Documentation](README.md)

**Render** in the top bar opens the Render stage. **Back**, **Esc** or **Tab** returns to the previous stage.

The export draws every frame with the same renderer as the preview, so the file looks like what the editor shows. It runs
in the editor's tab: frames are encoded on the GPU as they are drawn and written into `out/` as the file grows.

![Render stage: quality presets, range, encoding, the Resolve export and the list of rendered files](screenshots/render.webp)

## Settings

- **Timeline**: the main timeline, or any composition on its own (sub-compositions are listed under the timelines that
  place them). A composition renders at its own length, with the song from its **Audition at** point, and its name is added
  to the file name.
- **Quality**
  - **Preview**: half-size output, quarter-resolution generators, proxies. For checking timing and look.
  - **Draft**: full-size output, half-resolution generators, proxies.
  - **Final**: full quality: original footage, full-resolution generators and masks.
- **Range**: the whole timeline, the **A → B** range set in [Edit](edit.md#a--b-range), a custom time range, or from the
  playhead. A → B and the playhead belong to the timeline open in Edit, so they apply only when that is the one picked.
- **Codec**: H.264 (plays everywhere) or HEVC (smaller files at the same quality). The song is added as AAC.
- **Bitrate**: video bitrate in Mbit/s. Blank uses the preset's value for the output size. Higher values give better quality
  and larger files.

## Running

- **Render** starts the render.
- **Still at playhead** saves one frame as a picture.
- The progress card shows frames done, estimated time left, elapsed time and speed. The top bar shows a small progress bar
  while another stage is open. **Cancel** stops the render and removes the unfinished file.
- The preview stops playing while a render runs. Keep the tab open until the render finishes: closing or reloading it
  stops the render.
- A soft two-note chime plays when a render finishes after 5 seconds or more. Generations, analyses and other background
  jobs chime the same way. To turn it off, run `localStorage['mv.chime'] = '0'` in the browser console.

![Render in progress: 28 of 180 frames at 26 frames per second](screenshots/render-running.webp)

## Output

- Finished videos are listed under **Outputs** and stored in `<project>/out/`. The file name contains the project name, the
  quality and the time, for example `Paper_Lanterns-preview-2026-12-06-02-54.mp4`.
- Clicking an output opens it in a new tab. The button beside it copies its full path.
- A failed render shows its cause on the progress card: a footage file that can't be read or decoded, a shader or skeleton
  with errors. A final render never comes out silently without a part of the picture.

## Editing app

**Export timeline for DaVinci Resolve** writes the timeline picked above as FCPXML to `timelines/<name>.fcpxml`, for
Resolve (File ▸ Import ▸ Timeline) or Final Cut. What it keeps and drops is listed under
[FCPXML export](compositions.md#fcpxml-export).

## Errors

A shader that does not compile, a rig that fails to load or footage that can't be decoded stops a render with an error. A
render never completes with the failing layer missing.

The render uses the same renderer as the editor's preview, so the output matches the preview apart from the quality
settings (the preview's resolution, proxies).

> [!TIP]
> A range with **Preview** quality gives a quick check of a section before a **Final** render of the whole song.
