# Compositions

[Documentation](README.md) · [Edit](edit.md)

A composition is a timeline used as media. It is listed in the [Media](media.md) panel and can be placed on a track any number
of times.

![Media panel with Comp 1 and its inspector](screenshots/edit-composition.webp)

## Creating and editing

- **Nest** (**N**, or the toolbar button) turns the selected clips into a composition. **+ New** in the Media panel creates an
  empty one.
- Double-clicking a composition clip opens it. The breadcrumb or **Esc** returns.
- **Un-nest** puts the contents back into the parent timeline, trimmed to the clip, and removes the composition clip. It is
  disabled while time remap is on.

## Behaviour

- Time inside a composition is local, from 0 to its duration.
- A composition clip has an in-point, an optional **Loop**, and can use [time remap](time-remap.md).
- Audio-reactive settings follow the song at the position where each copy plays. A composition edited on its own plays the
  song from its **Audition at** point.
- The project camera applies to the main timeline only.
- Compositions have no picture of their own for shader transitions, so cuts that touch one cross fade. They accept colour
  effects only ([Effects](effects.md#limits)).

## FCPXML import

A timeline exported from DaVinci Resolve or Final Cut as FCPXML, placed anywhere in the project folder, is listed under
**Timelines** in Media. Double-clicking it, or right-click → **Import as composition**, creates a new composition for each
import.

Imported:

- video tracks, clip timing and in-points;
- retimes (speed, or time remap when the speed varies);
- position, zoom, rotation and opacity with their keyframes;
- flips, cross fades (every transition becomes one) and compound clips.

Behaviour:

- A zoom with X ≠ Y sets the clip's **Width ×**.
- Footage outside the media folders is added to them file by file. Files outside the project are copied to
  `footage/imported/`.
- Audio is not imported. When the project's song is on the timeline, **Audition at** lines the composition up with it.

Skipped: titles, generators, effects, crop, blend modes and multicam clips. The message after the import lists them.

## FCPXML export

The other way: the main timeline (**Render** stage → **Editing app** → *Export timeline for DaVinci Resolve*) or one
composition (right-click it in Media → **Export for DaVinci Resolve**) is written as FCPXML to
`timelines/<name>.fcpxml` in the project folder. In Resolve: File ▸ Import ▸ Timeline. It is listed under **Timelines**
too, so it can be imported back.

Exported (the same set as the import):

- video and picture clips with their timing and in-points, on one lane per track (clips that overlap on a track get a lane each);
- retimes: speed, or time remap as a time map (optical flow is flagged);
- position, zoom, rotation and opacity with their keyframes (easings that FCPXML has no name for are sampled), flips,
  *Width ×*, the transform centre (as the anchor), fit / fill;
- cross fades (a row with them becomes a storyline), fade in / out (as opacity keys), disabled clips and hidden tracks;
- compositions as compound clips;
- the song, as an audio clip on lane −1 (a composition's starts at its **Audition at** point).

Footage is referenced by its path in the project folder (`file://`), nothing is copied.

Not exported, listed in the message afterwards: generators, masks, effects, colour / blur / 3D looks, blend modes,
clip-to-below, audio-reactive modulation, the project camera, other transitions (made cross fades), looping or
held-frame clips that run past their footage, stock clips that aren't downloaded.

