# Edit

[Documentation](README.md)

The Edit stage is the video timeline. Related pages: [Animation](animation.md), [Transitions](transitions.md),
[Effects](effects.md), [Green screen](green-screen.md), [Generators](generators.md), [Morphing](morphing.md),
[Time remapping](time-remap.md), [Compositions](compositions.md), [Camera, 3D and character layers](camera-and-3d.md).

![Edit stage inside a composition: the Media panel, the player, the colour wheels of the selected clip in the inspector, and the timeline](screenshots/editor.webp)

## Layout

- **Media panel** (top left): compositions and footage ([Media](media.md)). Items are dragged onto a track, or onto the edge
  between tracks for a new track. **Alt+drop** onto a clip replaces its source. **F2** hides the panel.
- **Player** (centre): live preview. **Space** plays. Below the player: frame counter, beat lamps, tempo label,
  **transform** ([Camera, 3D and character layers](camera-and-3d.md#transform-handles)), **mask**, **compare**
  ([two frames](#compare-two-frames)), **scopes** ([the waveform](#scopes)), the **master volume** (speaker:
  mute; slider: double-click for full; the pulse button shows or hides the stereo peak meter — a listening setting of this
  browser, never part of a render), loop, **A / B** range, **auto-key**. On a narrow player the beat lamps and then the
  meter hide.
- **Inspector** (right): the selected clip, transition, tempo section or the project. A search box filters the rows. The ◇
  button next to it shows only rows with keyframes.
- **Timeline** (bottom): tracks of clips, with analysis lanes above them.
- **Properties** toggle (**F4**) hides the inspector.


## Compare two frames

**X**, or the compare button under the player, puts a blue marker on the timeline at the playhead and splits the player: the
marker's frame on the left, the playhead's on the right. Move the playhead and the left one stays.

![Two shots side by side in the player: the marker's frame at 2:23.90 and the playhead's at 2:21.90, with the red playhead and the blue marker on the timeline](screenshots/edit-compare.webp)

- Drag the blue flag in the ruler to compare with another frame, or right-click the timeline → **Compare with this frame**.
- **Shift+X** (or a double-click on the flag) swaps the playhead and the marker, to work on the other shot.
- Both sides are live: a change to either clip shows at once. Zooming and panning move both.
- The marker belongs to the composition it was set in. It is not saved, and never part of a render. **X** closes the comparison.

### Match areas

When the same thing has another colour in the next shot (a jacket, a wall, skin), mark it in both pictures and the clip at the playhead
is corrected to look like the one at the marker. Press the circles button between the two pictures, then:

![Two pairs of circles, on the jacket and on skin in both shots, and the strip below with the two pairs, Amount, Brightness and Save](screenshots/edit-match-areas.webp)

- **Press** on the thing in one picture, then on the same thing in the other. That is a pair, and the clip on the right changes at once.
  The colour is the average inside the circle: drag out from the centre for a bigger one.
- **Add more pairs** for a better match. One area says little about the rest of the picture; two or three different ones, such as
  the jacket, skin and a wall, hold it together.
- **Drag** a circle to move it, or its edge to change its size. The correction follows as you drag, in one undo step.
- The strip at the bottom shows each pair: the reference, and the clip as it is now. Click one to go to the two frames it was picked
  in. × removes it.
- **Amount** is how much of the correction applies. It can have keyframes, like any setting.
- **Brightness** off matches the colours only, for shots that are meant to be lighter or darker.
- ↻ reads the colours again, when either clip was graded since. The bin removes all areas and the correction.
- **Save** when you are happy with it: the correction stays, the areas are cleared and the strip closes. From then on it is an ordinary
  Color correction, and the next match on this clip makes a new one after it. Undo brings the areas back.
- **Esc** drops a half picked pair, then closes the areas without clearing them.

It corrects the selected clip when that is at the playhead, otherwise the topmost footage there. The result is a
[Color correction](effects.md#colour-effects) of its own, after the clip's other effects, so a grade you already made stays. Its card says
**Matched by … areas** until you save: click that to come back to the circles. They are faint on other frames of the clip, where the thing may have
moved; drag one there to pick it in that frame.

A correction is for the whole picture, so it can't change a red jacket and leave another thing of the same red alone. For that, use
[Replace colour](effects.md#replace-colour). Two frames of one clip can't be matched, and in a timeline that holds your cut as one
composition clip, open the composition first.

## Scopes

**W**, or the scopes button, opens the RGB waveform under the player. Drag its top edge for the height.

![The RGB waveforms of two compared shots, each under its picture](screenshots/edit-scopes.webp)

- **Overlay**: how bright red, green and blue are (0 to 1023, dark at the bottom), from left to right as in the picture. Where the
  three agree it is white; a colour cast shows as separate coloured traces. It follows the picture while it plays.
- **Parade**: the same, with the channels beside each other.
- **Over time**: how the levels change along the part of the timeline in view. Zoom or scroll the timeline and the graph goes with
  it; once the view has been still for a moment, the missing columns fill in, roughly first. Zoomed in far enough, every frame has
  its own column. A jump at a cut, a light that drifts or a grade that comes in shows as a step or a slope. After an edit, what is
  not up to date yet is dimmed. Click or drag in it to move the playhead.

![The levels over time above the timeline: every cut shows as a step, and the shot at the playhead stands out in red](screenshots/edit-scopes-time.webp)

While two frames are compared, Overlay and Parade show both, the marker's on the left.

With a clip selected, the small colour wheel at the top right goes to its [Color correction](effects.md#colour-effects) in the
Properties panel, and adds one when the clip has none.

## Tracks and clips

The timeline is a stack of tracks. A track holds any number of clips: footage (video or picture), generators
([Generators](generators.md)) or compositions ([Compositions](compositions.md)).

- Tracks composite from bottom to top.
- On one track, a clip that starts later draws over an earlier one. An overlap is a transition: the later clip fades in over
  the earlier one, and the overlap is hatched ([Transitions](transitions.md)).
- Track heads: hide (●), solo (**S**), lock, expand keyframe rows (▸). Double-click renames. Dragging reorders. Clicking a
  head targets the track for new clips. **Compact** packs clips onto the fewest tracks without changing the picture.
- **Audio tracks** (green head, speaker icon, named A1, A2…) hold sound clips and always sit below the picture tracks:
  clips and tracks of the two kinds don't mix. Make one with the speaker button in the toolbar or right-click → **New audio
  track**. See [Audio tracks](#audio-tracks).

### Creating clips

- Dragging footage from the Media panel. Double-clicking a thumbnail places it at the playhead.
- **+ Generator** adds a generator clip.
- Dropping files from the desktop onto a track, onto a track edge (new track) or onto a track head, or pasting with **⌘V**.
  Files are copied to a media folder, scanned and placed end to end. Alt+drop onto a clip replaces its source. **Sound
  files** (wav, mp3, m4a…) dropped anywhere on the timeline become audio clips: on the audio track you point at, else on a
  free one (a new one if none is free), at the pointer's time. They are copied into the Media folder that is open, else `media/audio/`.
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

The buttons **T**, **A**, **D**, **L**, **P**, **H** show or hide, in order: the tempo map, the audio waveform, the DAW
stems, the lyrics lane, the plan lane and hidden tracks.

The **plan lane** shows the sections the song was blocked out into on the [Plan](plan.md) timeline, with their names.
Click it to move the playhead; double-click a section to open it on the Plan stage.

#### Lyrics lane

The lyrics lane shows lines. ▸ expands a line into words.

- Dragging a word moves it. Dragging its edges trims it. Double-clicking retypes it (several words split the slot).
- **Alt+←** and **Alt+→** nudge the selected word by 10 ms (**Shift**: 50 ms). **Delete** removes it.
- Dragging a line moves all its words.
- Lyric edits are precise by default. **Shift** snaps to beats and cues.

### Markers and cues

- **M** adds a marker and **C** adds a cue at the playhead. Right-clicking the timeline adds a cue at that position (or on the
  nearest beat, or at the playhead), or a range cue. Right-clicking a cue renames or moves it, or removes it.
- A cue is a diamond in the ruler, with a dashed line down through the tracks. A **range** cue is a slim bar with
  angle-bracket tips on its start and end. Its label sits under the bar, starting at the range's start: it shows in full,
  even past the end of the range, unless another cue starts first. In that case it stops there and ends with "…".
- Cues that overlap get a heavier dark outline, so each one's ends stay visible. The arrow at the left of the ruler expands
  the cues onto rows above the time labels, each on the first row where neither it nor its label overlaps another;
  click it again to collapse them onto one line.
- **Click a cue** for the cue editor: its name, **Point** or **Range**, start and end times, colour, and go to / play /
  loop (a range) / delete.
- Drag a diamond to move it; on a range, drag a tip to move that end, or the middle to move the whole range. **Shift** snaps. Cues,
  and both ends of a range, are snapping targets.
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

- **Output**: size (1920×1080, 3840×2160, 1080×1920, 2160×3840, 1080×1080, 1280×720), FPS (24, 25, 30, 50, 60), duration,
  background colour and **Scaling**. Compositions have the same size and FPS unless they
  [set their own](compositions.md#a-size-and-frame-rate-of-its-own).
  <a id="scaling"></a>**Scaling** is how footage and pictures are enlarged when the canvas is bigger than they are (720p on a 4K
  canvas): *Bilinear* is the GPU's plain filter and the softest, *Bicubic* (the default) is cleaner and sharper, *Lanczos* is
  the sharpest and the slowest. Ringing along edges is held back in both. Shrinking is not affected. A composition has its own
  **Scaling** in its inspector (default: the project's). For more bite on enlarged footage, add the
  [Sharpen](effects.md#sharpen) effect to the clip.
- **Tags**: up to nine, each with a number, colour and label.
- **Camera**: pan, focus depth, zoom, roll ([Camera, 3D and character layers](camera-and-3d.md#camera)).
- **Markers**.

For a selected clip the sections are:

![Clip inspector](screenshots/edit-clip-inspector.webp)

- **Timing**: start, end, fade in, fade out, **clip to below** (clips the clip to the picture under it),
  enabled, track.
- **Sound** (video clips): **Play its sound** mixes the video's own audio with the song, in the preview and the render.
  The first time, the audio is extracted to a WAV in `media/clips/`; a video without sound says so. It plays from
  the clip's in-point at its speed (the pitch follows), loops with the picture and follows the clip's fades; **Level** sets
  it in dB. Clips that are off, on hidden tracks or time-remapped are silent. **Edit in Wave** opens the sound in the
  [Wave](wave.md) editor, with the stretch the clip plays selected. Right-click a clip for **Sound on / off** (all
  selected clips) and **Edit its sound in Wave**. A clip with its sound on shows a green speaker before its name.
  **Split audio to its own track** turns the video's sound into an [audio clip](#audio-tracks) (the video goes silent;
  **Put it back** undoes that).
- **Level automation (dB)** (video clips with their sound on, and audio clips): a keyframeable level added to the clip's
  **Level**. Key it at the playhead with the diamond like any other field, and shape the stretches in the graph: swells,
  ducking under a line, fades of your own shape. It is heard in the preview and the render. One key is a steady offset;
  the keys show in the dopesheet under **Sound**. An audio track's fader is not automated.
- **Transition in / out**: the cut at each end ([Transitions](transitions.md)).
- **Effects**: effect stack ([Effects](effects.md)).
- **Layer**: opacity, offset, scale, rotation, centre and the blend mode.
- **Media**: fit, focus, flip, speed, in-point and optical flow for video.
- **Time remap**: the time remap checkbox and its Time curve, loop and hold ([Time remapping](time-remap.md)).
- **Masks**: path masks drawn on the player, and layer masks made from a generator ([Masks](#masks)).
- Generator groups (Shape, Motion, 3D, Tint and others).

Numeric fields accept typing, dragging (dragging up or down gives 5× finer steps; hold **Shift** for 10× slower, **Alt+Shift** for 100× slower, **Cmd** for 10× faster) and **← →** (**Shift**: ×10).
Most fields can be keyframed and modulated ([Animation](animation.md)).

## Clip templates

A template is a clip's settings under a name, shared by as many clips as you like: change the template and all of them change.

The small button beside the clip's name, at the top of the inspector, has the menu:

![The template menu of a clip that uses the template "Photo booth grade", with its settings locked behind it](screenshots/edit-templates.webp)

- **Create template…** makes one from the clip, which uses it from then on.
- **Use template** lists the project's templates and how many clips use each. With several clips selected, all of them take it.
  What the clip had set itself is replaced (undo brings it back).
- **Edit template**, **Rename…**, **Detach** (the clip keeps the settings it has, as its own) and **Delete a template…** (so do
  its clips).

On a clip that uses a template, everything the template sets is read-only: in the inspector, in the dopesheet and graph, and on
the player. The bar under the name says which template it is. **Edit template** makes the panel live again; what you change on this
clip then changes on every clip that uses the template, in all compositions, until you press **Done** or select something else.

| The template sets | The clip keeps its own |
| --- | --- |
| Opacity, position, scale, rotation, look, blend, clip to below | Start, end, track, name, tag, on / off |
| Fades | In-point, speed, loop, hold, time remap, optical flow |
| Fit, focus and flip, trails and feedback | The footage or sound, and a generator's own settings |
| Effects and masks | Transitions |
| Sound level, level automation, sound effects | |

- **Keyframes** and modulation are part of the template. Keys count from the start of the clip, so each clip plays the same
  animation from where it starts. Trimming a clip leaves its keys where they are, as on any clip.
- Splitting a clip leaves no fade at the cut.
- Templates made from picture clips (video, images, compositions, generators) are for picture clips, and those made from audio
  clips for audio clips. The sound settings are in a picture template only when the clip it was made from plays its sound.

## Masks

A clip can have any number of masks, listed top to bottom. Each mask is combined with the ones above it by **include**,
**exclude** or **intersect**, and has **invert**, **feather** and **opacity** of its own. A mask that starts with exclude
or intersect starts from the whole picture. Masks follow the project camera.

**+ layer mask** uses any generator (shape, text, gradient, even a visualizer) as the mask, read as alpha or luminance. It
stays in the frame whatever the clip does.

**path** draws the mask by hand, as one or more shapes. **Positioning** says what the points are measured in:

- **Clip** (the default): the mask moves, scales and turns with the clip's transform, keyframes included.
- **Canvas**: the mask stays where it is in the frame whatever the clip does.

Switching between them moves the points so the mask looks the same at the playhead.

Each shape is a row in the list with its own:

- **include / exclude / intersect** against the shapes above it in the same mask,
- **feather**: how many px the edge is softened across,
- **expand**: px the edge grows, or shrinks when negative,
- **opacity**.

The **mask** button in the bar under the player shows and hides the mask controls (the pen button on the mask does the
same). With them showing, the points of the selected path mask can be edited on the player; the transform, mesh and key
tools take over the player, and the button gives it back:

- **shape** (or a click on the player of a mask without shapes): click for a corner point, click and drag for a smooth
  point (the drag pulls its curve handles out). Click the first point, press **Enter** or double-click to close; **Esc**
  stops (a shape with fewer than three points is dropped).
- **rectangle**: a rectangle over the middle of the frame, to pull into shape.
- Drag a point or a handle to move it. A handle turns the one on the other side with it; **Alt**+drag moves it alone.
  Drag inside a shape to move the whole shape. Click an edge to add a point there (a curve keeps its shape).
- Double-click a point: corner ↔ smooth.
- **Alt**+click or right-click a point deletes it; **Delete** deletes the selected shape.
- What is under the pointer lights up (a point grows, a shape brightens, an edge shows a **+** where a point would go, a
  point turns red with **Alt** held) and the cursor says what a click does. Only the points, handles, edges and shapes
  take the pointer: dragging the empty player still pans a zoomed view.
- The colour of a shape on the player shows what it does: green includes, red excludes, blue intersects. Round points are
  smooth, square points are corners.

A short how-to appears the first time the mask controls are shown; close it with × and it stays away (it is remembered
by the browser, under `mv.tip.mask` in local storage).

![A path mask with curve points drawn round a face, and its shape settings in the inspector](screenshots/edit-path-mask.webp)

### Copying a path

Select a shape (on the player or in the list) and press **Ctrl+C**, or select just the mask to copy all its shapes with the
mask's own settings. **Ctrl+V** then depends on what is selected:

- **A shape**: the copy takes its place, with its feather, expand, opacity, include / exclude / intersect and keys.
- **A path mask**, no shape: the copy replaces everything in that mask.
- **A clip with no path mask selected**: the copy is added as a new mask, on every selected clip.

Keys keep their time from the start of the clip. A shape pasted into a mask with the other **Positioning** is moved so it
looks the same at the playhead. The copy is JSON on the system clipboard, so it also pastes into another project.

### Animating a path

Each shape has a **Path** row with the usual keyframe buttons (previous key, ◇ add / remove at the playhead, next key, easing
to the next key). A shape without keys is still. Once it has one, the shape's points are its keys:

- Move points, handles or the whole shape on the player at another time and a key is set there; between keys the shape
  morphs (points and curve handles move component by component, with the easing of the key before).
- With **auto-key** on, editing a still shape sets its first key at the playhead.
- Adding or deleting a point does it in every key, so all keys keep the same points. A new point lands at the same place
  along its edge in each key.
- Removing the last key leaves the shape as it was at the playhead. Keys show in the track's ▸ rows (**Mask n → Shape n
  path**) and move with the clip like any other keys.
- Before the first key and after the last the shape holds that key's pose.
- With **Clip** positioning the morph rides on the clip's own move, scale and turn, so a shape can follow a tracked subject
  without counter-animating it.

## Analyzers

The **⚠** button in the timeline toolbar checks the project for things that are probably not what you meant. A badge
shows how many it found (orange when some are likely mistakes). Its list has a drop-down section per check that found
something (the others stay out of the way); click a finding to jump to it: the composition opens, the clip is selected
and the playhead moves to the moment. Checks run a moment after you stop editing and only read the project.

- Findings are marked where they are: a red squiggle (blue for information) along the bottom of the offending clip over
  the range, tinted, with a **⚠** icon; findings about no clip in particular (a blank stretch) are marked on the ruler.
  Hover a mark for a card saying what is wrong, with a **Dismiss** button; click it to select the clip and move the
  playhead there. Dismissed findings lose their marks. Only the open composition's findings are marked.
- The **✕** on a finding (on hover) dismisses it. Dismissals are saved in the project, can be undone, and a finding
  that changes (another span, another clip) shows up again. The small **↺ n** button in the header shows the dismissed
  ones again.
- The eye on a section turns that check off (remembered on this machine); switched-off checks are listed at the bottom
  of the list to turn back on.

![The analyzers list with one finding: a clip faded out the whole time, marked on the timeline](screenshots/edit-analyzers.webp)

The checks:

- **Loop restarts at the end**: a clip with Loop on that ends a few frames into a repeat, so the footage jumps back to its
  first frame for an instant. Flagged when the extra part is under 2 s (loops of 5 s or longer) or under 5% of the loop
  (shorter ones). The finding says where the clip would end on the loop.
- **Blank screen**: stretches of the timeline where nothing shows but the project background: gaps between clips, even
  one frame wide, clips faded or keyed to zero opacity, footage that ran out (Loop and Hold last frame both off). Hidden
  tracks and switched-off clips don't count.
- **Clip leaves the frame uncovered**: footage (and Solid / Image generators) that fills the frame most of the time but
  lets the background show at an edge on some frames. Every frame is checked, not only the keyframes, so an easing that
  overshoots (Back, bezier handles), a rotation, a drifting offset, a 3D turn or the project camera is caught between keys.
  The finding names the values at the worst frame. Not reported where a clip underneath fills the frame instead, for clips
  set to Contain, or for clips with masks, a key or edge blur effect. A slip of up to a tenth of the frame is a warning;
  a bigger move (a pop-in from small) is listed as information, since it is probably an effect.
- **Invisible clips**: clips that never show: Opacity or Scale at 0 the whole time, past the end of the video (or comp),
  footage already out when the clip starts, or covered the whole time by an opaque clip above that fills the frame.
- **Cross fade problems**: a transition shorter than set (its clips are too short to give it the time), a transition of
  an unknown type or with no clip before it, two overlapping clips whose fades leave a dip to the background, and
  (information) an overlap with no fade or transition, where the later clip just covers the end of the earlier one.
- **Frame rate mismatch**: footage whose frame rate doesn't divide evenly into the project's (24 fps on 30 fps, taking
  Speed and Optical flow into account; 25 → 50, 60 → 30 and 29.97 → 30 are fine), so frames repeat unevenly and motion
  stutters. Listed per footage, not per clip.
- **Lyrics on screen too briefly**: lyric lines (or words, in one-word mode) that a Lyrics clip shows for less time than
  they take to read (about 17 characters a second plus a moment to notice), worked out the way the Lyrics generator shows
  them: from *Show early* before the first word until *Hold after* the last, cut by the next line and by the clip's
  own ends. The finding says which of these cut it short. The first 30 are listed.

## Frame cache

Every frame the preview draws is kept: scrubbing over it again or playing through it shows the stored picture instead of
drawing it again. Cached frames appear as a green bar on the ruler (and on the storyboard's time column). They are stored in memory and in `_phantasma/fcache/`,
so they survive a reload.

- A frame stays cached until something it shows changes: an edit drops only the frames it affects from the bar.
- The cache belongs to the preview's settings: a different **resolution** or **proxies** setting draws (and caches) again.
- While a clip's key is being looked at, or a clip is isolated, nothing is cached.
- View → **Fill** (off by default) draws the next 5 seconds to 5 minutes from the playhead into the cache while the editor
  is idle, so heavy timelines (shaders, trails, many layers) then play at full speed. With an A/B range set, nothing outside
  the range is filled. Seconds run from the playhead (from A if it lies outside) and wrap from B to A. Selecting **A/B range**
  instead of seconds fills the whole range (10 s when no range is set).
- View → **Memory** and **Disk** set how much each keeps (the disk folder 4 GB by default; the oldest frames go first). The line
  under each shows how much is in use; its trash button clears that cache alone.

## Playback

The preview plays along with the song: frames are drawn a few ahead, and a frame that isn't ready in time is skipped
rather than holding up the sound. While paused, a seek always shows a whole frame: every clip at the same moment. A
footage file that can't be decoded shows a note in the preview's corner.

## A / B range

**I** and **O** set A and B at the playhead (**Shift** clears). **L** loops the range. [Render](render.md) can render the
range.

## Audio tracks

Sound is edited on the timeline like pictures: as clips on audio tracks, next to the picture they belong to.

- **Audio clips** are moved, trimmed, split (**S**), duplicated, copied, grouped and deleted like any clip. Their body draws the
  waveform, with the fades, the level in dB and loop marks. Trimming the end stops at the end of the file unless **Loop**
  is on. Overlapping clips on a track are mixed (not a transition). Double-click one to open it in the
  [Wave](wave.md) editor; **Bake** there swaps the clip's file for the edited WAV (the clip keeps its place). A clip of a [stem audio](daw.md#stem-audios) opens its stems in the DAW
  instead.
- **Generating a picture**: right-click a video track → **Generate a picture here…** opens the Generate popup; the picture is added to the footage and placed on that track at the time you clicked.
- **Adding sounds**: drop files on the timeline, right-click a track → **Add sounds…** (from the computer, the sounds
  of the media folders in any sub-folder, or the DAW stems), the Import panel's **A sound**, or **Split audio to its own track** on a video clip:
  the video's audio is extracted once to a WAV in `media/clips/` (shared by every clip of that file), and the audio
  clip points into it with its in-point and speed, so it can be trimmed longer again. The video clip then shows a split icon;
  moving the video does not move its audio (no linking yet).
- **Clip inspector**: level, speed, in-point, loop, fades, and the track it is on.
- **Track = mixer strip**: select an audio track for its **level** (dB), **pan** and **track effects**, the same effects
  as in the [DAW](daw.md) (EQ, compressor, reverb…). The head's speaker mutes it and **S** solos it; soloing an audio track
  silences all other sound, including video clips' own sound.
- **Clip effects**: an audio clip (or a video clip playing its sound) has its own **Sound effects** in the inspector, with the
  [same effects](daw.md#mixing), applied before its track's. A reverb's or delay's tail rings on after the clip ends.
  Use it for one line that sounds different: a voice on a bad call, a shout in a stairwell.
- **Sound effects work like video effects**: sliders, [keyframes](animation.md#keyframes) and [copy and paste](effects.md#copy-and-paste).
  A clip's keys show on the clip, in its keyframe rows and in the graph, and move with it. A track's keys are on the timeline's clock and
  show in the inspector only. A few settings [take one value](daw.md#mixing) and have no diamond.
- The **Audio** row at the top (the song, or the DAW mix) is unchanged: it still drives the audio-reactive animation and the
  analysers. Audio clips play in the preview and are mixed into the render.
- Audio clips are not in the FCPXML export.

## Files on the timeline

Pictures, videos and sounds dragged from the desktop or pasted with **⌘V** are copied into a media folder, scanned and placed in
one step. Several files are placed end to end. Pictures share the time that one would fill. Zips and a song for the project
go through the Import panel, which asks what they are.

A **3D range** copied in the [3D stage](3d.md) pastes with **⌘V** as a 3D scene clip at the playhead, as long as the range (its
frames play at the scene's own rate). It is the same clip the storyboard makes, drawn by the same engine in the preview and the
render, so there is nothing to export.

## Outside agents (MCP)

An MCP agent connected as described in [Outside agents](plan.md#outside-agents-mcp) can edit the timeline with the same
undoable steps as by hand ("Agent · …" in the history). All the tools act on the **composition open in the editor**
(the main timeline unless `edit_composition` opened another); times are seconds or `m:ss.s` on its clock, and ids are the
ones in brackets that `edit_get_timeline` prints.

- **Read:** `edit_get_timeline` (tracks top first, every clip with its time, speed, fades, effects and what is keyed),
  `edit_get_clip` (all parameters of a clip, effects and masks with their current values, keys and modulation),
  `edit_list_media` (footage and compositions you can place), `edit_list_edit_options` (generators, effects, transitions, with
  every parameter, range and default).
- **Place and move:** `edit_add_clips` puts footage, a composition or a generator on the timeline (start / end / duration,
  track or a new one, in-point, speed, parameters; with no start a clip follows the last one on its track),
  `edit_move_clips` (to a time, by an amount, to another track, optionally rippling later clips), `edit_trim_clip`,
  `edit_split_clip` (at one or several times), `edit_duplicate_clips`, `edit_delete_clips` (optionally rippling).
- **Properties:** `edit_set_clips` (name, on / off, solo, lock, blend, fades, tag, colour), `edit_set_params` (any parameter of a
  clip or of one of its effects: a plain value, or keyframes with easing, or modulation by a beat / band /
  audio source, or `clear`; `at` keys the value at a time, `relative` adds to the current value), `edit_add_effect`,
  `edit_set_effect` (on / off, order in the stack, remove), `edit_pin_screen` (pin a clip onto a screen that other footage shows while its camera moves: it adds the Screen pin effect, sets the corners and starts the track), `edit_set_transition` (the cut into a clip: type, length, parameters).
- **Templates:** `edit_templates` (list, create from a clip, use, detach, rename, delete). What a [template](#clip-templates) sets
  is left as it is and the answer says so, unless the call has `template: true`, which changes the template and all its clips.
- **Sound:** `edit_list_sounds` (audio files of the project), `edit_add_audio` (a file as an audio clip: start, track or a new
  one, in-point, speed, loop, level), `edit_split_audio` (a video clip's sound onto its own audio track). On audio
  clips `edit_set_clips` takes `soundGain`, `speed`, `in` and `loop`, and `soundEffects` (also for a video clip's sound; a setting is a number or keyframes).
- **Structure:** `edit_tracks` (add, rename, hide, solo, lock, colour, move, delete; `kind: "audio"`, `volume`, `pan` and
  `effects` on audio tracks), `edit_composition` (create, open, duplicate,
  rename, length), `edit_set_project` (background, camera, output), `edit_go_to` (playhead and selection).

Out-of-range values are clamped and the answer says so; locked clips and tracks are left alone and named. Footage
must be in the media list first (`edit_list_media`).

## Shortcuts

See [Keyboard shortcuts](shortcuts.md#edit).
