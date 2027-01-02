# Render

[Documentation](README.md)

**Render** in the top bar opens the Render stage. **Back**, **Esc** or **Tab** returns to the previous stage.

The export draws every frame with the same renderer as the preview, so the file looks like what the editor shows. It runs
in the editor's tab: frames are encoded on the GPU as they are drawn and written into `out/` as the file grows.

![Render stage: quality presets, range, encoding, the Resolve export and the list of rendered files](screenshots/render.webp)

## Settings

- **Timeline**: the main timeline, or any composition on its own (sub-compositions are listed under the timelines that
  place them). A composition renders at its own [size and frame rate](compositions.md#a-size-and-frame-rate-of-its-own) and length, with the song from its **Audition at** point, and its name is added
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

## Audio only

**Output ▸ Audio only** renders just the sound, for a music service such as Spotify. The picture settings (quality, codec,
bitrate) give way to an **Audio format**:

- **WAV 16-bit · 44.1 kHz**: what Spotify and the other services ask for (CD quality). Rounded with a little dither.
- **WAV 24-bit · 44.1 kHz**: more headroom for the service to convert from.
- **WAV 24-bit · 48 kHz**: the video's own rate, as a master.

It is the same sound the video carries: the song (or the DAW mix), the clips' own sound and the audio tracks, mixed offline
straight at the file's sample rate (no extra resampling) and written as an uncompressed stereo WAV into `out/`, named like
`Paper_Lanterns-audio-16bit-44.1k-2026-12-25-21-36.wav`. Timeline and Range work as for a video, so you can render one
composition or just a section. Upload the WAV itself to the service, not an MP3 made from it.

**Keep peaks under −1 dBFS** (on by default) lowers the whole mix when it is louder than that, so the service's own conversion
doesn't clip; it never raises the level. The progress card ends with the file's peak level, and says so if the mix went over 0 dBFS.

## Running

- **Render** starts the render.
- **Still at playhead** saves one frame as a picture.
- The progress card shows frames done, estimated time left, elapsed time and speed. The top bar shows a small progress bar
  while another stage is open. **Cancel** stops the render and removes the unfinished file.
- The preview stops playing while a render runs. Keep the tab open until the render finishes: closing or reloading it
  stops the render.
- A soft two-note chime plays when a render finishes after 5 seconds or more. Generations, analyses and other background
  jobs chime the same way. Its volume and on / off are in [Settings → General → Interface](settings.md#general).

![Render in progress: 28 of 180 frames at 26 frames per second](screenshots/render-running.webp)

## Output

- Finished videos are listed under **Outputs** and stored in `<project>/out/`. The file name contains the project name, the
  quality and the time, for example `Paper_Lanterns-preview-2026-12-06-02-54.mp4`.
- Clicking an output opens it in a new tab. The button beside it copies its full path.
- A failed render shows its cause on the progress card: a footage file that can't be read or decoded, a shader or skeleton
  with errors. A final render never comes out silently without a part of the picture.

## Prerender a composition

On a composition clip, the **Composition** group has a **Prerender** tickbox next to Precompose, and under it a **Prerender**
button with the last file and the time it was done. The button opens Render in prerender mode on that composition: the whole
composition, quality **Final** by default, written to `media/precomps/<composition name>.mp4` instead of `out/`. When it
finishes the file is scanned into the footage. "Render normally instead" on the banner goes back to an ordinary render.

With the tickbox on, the clip plays that video instead of drawing the composition's clips, which is much faster. Its in point,
loop and time remap work as before, and the sound still comes from the composition. Off, or with no prerender file yet, the clip
draws the live composition again, so you can edit the composition and switch the tickbox back off. Prerendering again replaces
the file; if a clip still shows the old picture, reload the editor tab. An MP4
has no transparency: a composition without a background renders on black.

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
