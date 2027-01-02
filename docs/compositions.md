# Compositions

[Documentation](README.md) · [Edit](edit.md)

A composition is a timeline besides the main one. Placed on a track (any number of times) it is a sub-composition; placed
nowhere, it is a timeline of its own, such as an alternate cut or a teaser, that can be [rendered](render.md) on its own.
All of them are listed in the [Media](media.md) panel.

![The Media panel with a finished cut and five shorts as compositions, and the inspector of the open one](screenshots/edit-composition.webp)

## Creating and editing

- The **timeline switcher** at the left of the timeline toolbar shows the open timeline. Its menu lists every timeline: **Main**,
  the compositions placed nowhere, and under each one the compositions it places (a composition placed in two timelines
  appears under both). Click one to open it; the pencil renames it. **New timeline** creates an empty one as long as the
  song (or the A → B range) and opens it.
- The menu works from the keyboard: type to search (the matches show inside their parents), **↑ ↓** move, **→** unfolds a
  timeline's compositions (or steps into them), **←** folds them (or steps out to the parent), **Shift ← / →** fold / unfold
  them all, **Enter** opens the one marked, **Esc** clears the search and then closes the menu. What is folded is remembered.
- The copy icon on a row of the menu (or **Duplicate** in the Media panel) **duplicates a timeline**, **Main** included, into a
  new composition called "… copy" and opens it, so you can try an alternate cut. Every clip, track, group and mask is copied
  (compositions the clips place stay shared, not copied); a storyboard's copy is an ordinary timeline. Agents:
  `edit_composition` with `action: "duplicate"`.
- **Nest** (**N**, or right-click → **Nest**) turns the selected clips into a composition. **+ New** in the Media panel creates an
  empty one.
- Double-clicking a composition clip opens it. The breadcrumb or **Esc** returns. A timeline of its own has no parent, so
  **Esc** stays; the switcher goes back to **Main**.
- **Un-nest** puts the contents back into the parent timeline, trimmed to the clip, and removes the composition clip. It is
  disabled while time remap is on.

## Behaviour

- Time inside a composition is local, from 0 to its duration. The **auto** tickbox after **Duration** (Inspector, nothing selected
  while the composition is open) keeps the duration at the end of the last clip; typing a duration turns it off.
- A composition clip has an in-point, an optional **Loop**, and can use [time remap](time-remap.md).
- A composition clip plays the sound of the clips inside it, however deeply they are nested. With time remap on, the
  sound follows the curve (the pitch too) and is silent where the picture holds or plays backwards.
- Audio-reactive settings follow the song at the position where each copy plays. A composition edited on its own plays the
  song from its **Audition at** point.
- The project camera applies to the main timeline only.
- A **storyboard** (made by the Script stage's Storyboard button, [Script](script.md#storyboard)) is a composition that follows
  the script: a clip per scene, action paragraph and line of dialogue. It is silent (no song, tempo grid or lyrics) and its
  clips are kept in step with the script's words; time them in the Script stage or here. Its **Pictures** tracks hold the
  images and videos pasted or dropped there; they follow the script clip they were put on.
- Compositions have no picture of their own for shader transitions, so cuts that touch one cross fade. They accept colour
  effects only ([Effects](effects.md#limits)).

## A size and frame rate of its own

A composition has the project's size and FPS until you choose others: open it, select nothing, and set **Size** or **FPS** under
**Output** in the inspector. **Project's** goes back. This is how a vertical short lives beside a 16:9 film in one project: the
player, the frame grid and the [render](render.md) of that timeline all follow its own output.

Placed in a timeline of another shape, a composition is fitted by three settings of its clip:

- **Fit**: *cover* (the default) fills the frame and cuts what sticks out, *contain* shows all of it, *fill* stretches it.
- **Focus X** and **Focus Y**: which part shows where it is cut (0 = left or top, 1 = right or bottom). Keyframe **Focus X** to keep the
  subject in a narrow frame.

For a short: make a composition of 1080×1920, place the finished cut in it, split it at the cuts and set **Focus X** for each
part. Changes to the finished cut show in the short too. Set **Audition at** to the second of the song the short starts at, so that it
plays and renders with that part of the song.

![A 1080 × 1920 short made from parts of the 16:9 cut: the selected part fills the frame, and its Focus X is keyframed](screenshots/edit-short.webp)

A clip that is placed is drawn at the frame rate of the timeline that plays it. **Un-nest** needs both to have the same size. What
is nested inside such a composition gets its size and rate; one placed in it that has none of its own has the project's.

## FCPXML import

A timeline exported from DaVinci Resolve or Final Cut as FCPXML, placed anywhere in the project folder, is listed under
**FCPXML files** in Media. Double-clicking it, or right-click → **Import as composition**, creates a new composition for each
import.

Imported:

- video tracks, clip timing and in-points;
- retimes (speed, or time remap when the speed varies);
- position, zoom, rotation and opacity with their keyframes;
- flips, cross fades (every transition becomes one) and compound clips.

Behaviour:

- A zoom with X ≠ Y sets the clip's **Width ×**.
- Footage outside the media folders is added to them file by file. Files outside the project are copied to
  `media/imported/`.
- Audio is not imported. When the project's song is on the timeline, **Audition at** lines the composition up with it.

Skipped: titles, generators, effects, crop, blend modes and multicam clips. The message after the import lists them.

## FCPXML export

The other way: the timeline picked in the **Render** stage (**Editing app** → *Export timeline for DaVinci Resolve*), or a
composition from its right-click menu in Media (**Export for DaVinci Resolve**), is written as FCPXML to
`timelines/<name>.fcpxml` in the project folder. In Resolve: File ▸ Import ▸ Timeline. It is listed under **FCPXML files**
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
held-frame clips that run past their footage.

