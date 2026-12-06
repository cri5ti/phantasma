# Edit

[Documentation](README.md)

The Edit stage is the video timeline. Related pages: [Animation](animation.md), [Transitions](transitions.md),
[Effects](effects.md), [Green screen](green-screen.md), [Generators](generators.md), [Morphing](morphing.md),
[Time remapping](time-remap.md), [Compositions](compositions.md), [Camera, 3D and character layers](camera-and-3d.md).

![Edit stage with the Media panel, player, inspector and timeline](screenshots/editor.webp)

## Layout

- **Media panel** (top left): compositions and footage ([Media](media.md)). Items are dragged onto a track, or onto the edge
  between tracks for a new track. **Alt+drop** onto a clip replaces its source. **F2** hides the panel.
- **Player** (centre): live preview. **Space** plays. Below the player: frame counter, beat lamps, tempo label,
  **transform** ([Camera, 3D and character layers](camera-and-3d.md#transform-handles)), loop, **A / B** range, **auto-key**.
- **Inspector** (right): the selected clip, transition, tempo section or the project. A search box filters the rows. The ◇
  button next to it shows only rows with keyframes.
- **Timeline** (bottom): tracks of clips, with analysis lanes above them.
- **Properties** toggle (**F4**) hides the inspector.

## Tracks and clips

The timeline is a stack of tracks. A track holds any number of clips: footage (video or picture), generators
([Generators](generators.md)) or compositions ([Compositions](compositions.md)).

- Tracks composite from bottom to top.
- On one track, a clip that starts later draws over an earlier one. An overlap is a transition: the later clip fades in over
  the earlier one, and the overlap is hatched ([Transitions](transitions.md)).
- Track heads: hide (●), solo (**S**), lock, expand keyframe rows (▸). Double-click renames. Dragging reorders. Clicking a
  head targets the track for new clips. **Compact** packs clips onto the fewest tracks without changing the picture.

### Creating clips

- Dragging footage from the Media panel. Double-clicking a thumbnail places it at the playhead.
- **+ Generator** adds a generator clip.
- Dropping files from the desktop onto a track, onto a track edge (new track) or onto a track head, or pasting with **⌘V**.
  Files are copied to a media folder, scanned and placed end to end. Alt+drop onto a clip replaces its source.
- **S** splits the selected clip at the playhead. **Ctrl+D** or **Alt+drag** duplicates. **Delete** removes.

### Moving and trimming

- Dragging a clip moves it. Dragging its ends trims. The small square on the top edge sets a fade.
- Snapping targets: beats, cues, other clips, the end or start of the footage. **Alt** disables snapping.
- Edit modes (timeline toolbar): **Normal** (**V**) moves, trims and deletes clips independently. **Ripple** (**B**) shifts
  everything after the edited clip on every track. Right-click → **Ripple delete** works in either mode.
- Clips cover their start up to, not including, their end, so a clip that ends on frame 10 hands over to one that starts on
  frame 10. Clip edges, fades, transitions, keyframes and the playhead sit on the frame grid (FPS is set in the project
  inspector). Tempo, cues and lyrics keep exact times.

### Organising

- **Ctrl+G** groups clips for focusing the timeline. **Ctrl+Shift+G** ungroups.
- **1…9** tags the selected clips with the tag of that number (again: removes it). **0** clears the tag. Splitting or copying a
  clip keeps its tag.
- Double-click a clip to isolate it on the player. **Esc** or **exit isolation** returns to the full composition. Isolation
  affects the preview only.
- **N** nests the selection into a composition ([Compositions](compositions.md)).

### Lanes above the tracks

The buttons **T**, **A**, **D**, **L**, **H** show or hide, in order: the tempo map, the audio waveform, the DAW stems, the
lyrics lane and hidden tracks.

#### Lyrics lane

The lyrics lane shows lines. ▸ expands a line into words.

- Dragging a word moves it. Dragging its edges trims it. Double-clicking retypes it (several words split the slot).
- **Alt+←** and **Alt+→** nudge the selected word by 10 ms (**Shift**: 50 ms). **Delete** removes it.
- Dragging a line moves all its words.
- Lyric edits are precise by default. **Shift** snaps to beats and cues.

### Markers and cues

- **M** adds a marker and **C** adds a cue at the playhead. Right-clicking the timeline adds a cue at that position (or on the
  nearest beat, or at the playhead). Right-clicking a cue renames or moves it, or removes it.
- Cue flags in the ruler are draggable (**Shift** snaps). Cues are snapping targets.
- **[** and **]** jump between sections, markers and cues.

## Tempo map

The tempo map is a list of sections, each with a BPM and a downbeat. It is seeded from the audio analysis, the DAW grid or the
lyric sheet. Snapping, beat lamps, beat and bar modulation and lyric bars follow it.

Clicking a coloured section in the tempo lane opens its inspector:

![Tempo section inspector](screenshots/edit-tempo.webp)

- **Start**, **End**.
- **BPM**, with **×2**, **÷2**, **×⅔** and **×1.5** for double-time and half-time errors.
- **Downbeat at**: **= playhead**, −1 beat, +1 beat, −10 ms, +10 ms.
- **Beats / bar**, **Color**.
- **Tap tempo**: **T** on every beat during playback, with the first tap on a downbeat. **Clear taps**.
- **Structure**: **Go to start**, **Split at playhead**, **Merge with next**, **Delete (merge into neighbour)**.

## Inspector

Without a selection the inspector shows the project:

![Project inspector](screenshots/edit-project.webp)

- **Output**: size (1920×1080, 3840×2160, 1080×1920, 1080×1080, 1280×720), FPS (24, 25, 30, 50, 60), duration, background
  colour.
- **Tags**: up to nine, each with a number, colour and label.
- **Camera**: pan, focus depth, zoom, roll ([Camera, 3D and character layers](camera-and-3d.md#camera)).
- **Markers**.

For a selected clip the sections are:

![Clip inspector](screenshots/edit-clip-inspector.webp)

- **Timing & blend**: start, end, fade in, fade out, blend mode, **clip to below** (clips the clip to the picture under it),
  enabled, track.
- **Transition in / out**: the cut at each end ([Transitions](transitions.md)).
- **Effects**: effect stack ([Effects](effects.md)).
- **Media**: speed, in-point, loop, hold, optical flow, time remap for video ([Time remapping](time-remap.md)).
- **Masks**: shapes, text, gradients or visualizers used as alpha or luminance, combined by add, subtract or intersect,
  with feather and invert.
- Generator groups (Shape, Motion, 3D, Tint and others).

Numeric fields accept typing, dragging (holding ↑ or ↓ while dragging gives 5× finer steps) and **← →** (**Shift**: ×10).
Most fields can be keyframed and modulated ([Animation](animation.md)).

## Preview cache

View → **cache** (off by default) renders the next 5 to 60 seconds from the playhead in the background while playback is
paused. The frames come from the real renderer at draft quality and are stored in `_phantasma/pcache/`. Cached ranges
play at full speed and appear as a green bar on the ruler.

- With an A/B range set, nothing outside the range is cached. Seconds run from the playhead (from A if it lies outside) and
  wrap from B to A. Selecting **A/B** instead of seconds caches the whole range (10 s when no range is set).
- Edits remove the affected frames from the bar. They are re-rendered at the next pause.
- The folder is limited to about three times the selected duration, at most 5000 frames.
- The cache is useful for timelines with shaders, trails or many layers.

## A / B range

**I** and **O** set A and B at the playhead (**Shift** clears). **L** loops the range. [Render](render.md) can render the
range.

## Files on the timeline

Pictures and videos dragged from the desktop or pasted with **⌘V** are copied into a media folder, scanned and placed in
one step. Several files are placed end to end. Pictures share the time that one would fill.

## Shortcuts

See [Keyboard shortcuts](shortcuts.md#edit).
