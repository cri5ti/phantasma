# Render

[Documentation](README.md)

**Render** in the top bar opens the Render stage. **Back**, **Esc** or **Tab** returns to the previous stage.

![Render stage after a six-second preview render: quality, range, threads, a finished progress card and the output list](screenshots/render.webp)

## Settings

- **Quality**
  - **Preview**: quarter-resolution generators, 960×540 output, proxies. For checking timing and look.
  - **Draft**: half-resolution generators, full-size output, proxies.
  - **Final**: full quality, original footage.
- **CRF override**: the encoder's quality value. Blank uses the preset's default. Lower values give better quality and larger
  files.
- **Range**: the whole song, the **A → B** range set in [Edit](edit.md#a--b-range), a custom time range, or from the playhead.
- **Threads**: each thread renders one slice of the range in its own browser; the slices are then joined. More threads
  render faster and use more memory and CPU. Short ranges use fewer threads.
- **CPU priority**: *Below normal* keeps the machine responsive. It is set when the render starts and cannot change while
  the render runs.

## Running

- **Render** starts the render.
- **Still at playhead** saves one frame as a picture.
- The progress card shows frames done, estimated time left, elapsed time and speed. The top bar shows a small progress bar
  while another stage is open. **Cancel** stops the render.

![Render in progress: 28 of 180 frames at 26 frames per second](screenshots/render-running.webp)

## Output

- Finished videos are listed under **Outputs** and stored in `<project>/out/`. The file name contains the project name, the
  quality and the time, for example `Paper_Lanterns-preview-2026-12-06-02-54.mp4`.
- Clicking an output opens it in a new tab. The button beside it copies its full path.
- **Log** shows the renderer's output, including the cause of a failure.

## Errors

A shader that does not compile or a rig that fails to load stops a final render with an error. A render never completes with
the failing layer missing.

The render uses the same code as the editor's player, so the output matches the preview apart from the quality settings.

> [!TIP]
> A range with **Preview** quality gives a quick check of a section before a **Final** render of the whole song.
