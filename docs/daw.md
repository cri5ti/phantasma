# DAW

[Documentation](README.md)

The DAW stage arranges and mixes the song from stems. One audio file per instrument goes in `stems/` (the stem export of
song generators can be used as is). On the first visit:

- every stem becomes a track, named from the file and coloured by instrument;
- each track is cut into blocks wherever the stem is silent;
- the grid tempo and bar 1 are detected from the drums, or taken from the song's tempo map.

Stems and zips of stems can also be dropped anywhere in the editor or added with the **+** button ([Import](interface.md#import)).

The session is saved in `phantasma.json` and is undoable. Audio is processed locally with Web Audio.

![DAW with twelve stem tracks, the drum track selected and its volume, pan, effects and block detection in the inspector](screenshots/daw.webp)

## Stem audios

A stem audio is a set of stems that is one sound everywhere except in the DAW: one item in the [Media](media.md) and one clip on
the timeline. Use it for music under a scene, a second song or a layered sound effect. It is separate from the song's own session.

Ways to make one:

- drop a folder of sound files. It goes into a sub-folder of the Media folder that is open (else `media/audio/`), and onto
  the timeline too if that is where you dropped it;
- import a zip of stems, or several audio files, and choose **One audio clip**. A zip dropped on the timeline lands where it
  was dropped, anything else at the playhead;
- right-click a folder of sound files in the Media's folder tree → **Make it one stem audio**.

**Double-click its clip** on the timeline, or its item in the Media, to open its tracks here (also in the clip's right-click menu and inspector, and in the
item's right-click menu in the Media). **← Timeline** goes back, and the list beside it switches between the song and the stem
audios. The **DAW** tab always opens the song.

Its mix is made again about a second after you leave the DAW, and every clip that uses it plays the new one. Renders wait for it.
Edits undo with **⌘Z** like the rest. A stem audio has its own tempo and grid, and neither lyrics nor *mix → video*. **+ Track** adds
files to it, copied into its folder when they come from the computer.

On disk it is a folder, by default `media/audio/<name>/`, with the stems, `stems.json` (the session; this file is what makes the
folder a stem audio) and `mix.wav` (what the clips play). Move or rename it in the Media: its clips follow. Double-clicking its
clip opens the DAW; **Edit in Wave** in the right-click menu edits the mix of that clip alone.

## Header

- Transport: return to start, play/pause, loop, position in bars and time.
- Tempo box, **½×**, **2×**, meter, detect from drums, bar 1 at playhead, nudge ‹ › (10 ms).
- **Grid**: auto (follows zoom) or fixed 1/1 … 1/32. Snap toggle (**G**).
- Tools: select (**V**), split (**C**), sweep (**B**).
- Zoom, fit (**Shift+Z**), track height, waveform scale (**×1.0**).
- **mix → video**, **+ Track** (an audio file from `stems/` or the project folder, or an **Empty track**), history.

## Arranging

- Clicking a lane moves the playhead. Dragging across lanes selects a range (snapped to the grid). Click and Shift-click
  select blocks.
- Dragging a block moves it, also onto another track; hold Shift while dragging to keep its timing and only change track. Right-click a block (or a selection of blocks on one track) and choose Join to merge them back into a single block, the opposite of a split. The pauses between them stay. If the blocks still sit where they were in the source, the result is one longer block of the same file. If they were moved apart or differ in gain or mute, Join bakes them into a new WAV in `media/audio/baked/`, with the pauses as silence, fades and gain included, and the block then points at that file. A drop overwrites what it covers. Dragging the edges trims. Dragging
  the top corners sets fades. Double-clicking opens the block in the [Wave](wave.md) editor (cuts, copy and paste, levels on a
  curve, down to the sample); a block playing an edit shows **✎** before its name. **S** splits the selection at the playhead (so
  do the split tool and right-click → Split here).
- **Delete** removes selected blocks or cuts the selected range from every track. **⌘C**, **⌘X**, **⌘V**, **⌘D** copy, cut,
  paste at the playhead and duplicate.
- **Sweep**: dragging right from a point inserts time on every track (blocks across the point split, later blocks move).
  Dragging left removes the time before the point. **Shift** limits the operation to the grabbed track.
- **Loop** (**L**): follows the selection. A loop can also be drawn on the top strip of the ruler. **I** and **O** set its
  ends at the playhead.
- **Alt** while dragging disables snapping.
- View: ⌘/Ctrl + wheel zooms at the pointer, Shift + wheel scrolls, Alt + wheel sets track height. The strip at the bottom
  shows the whole song and its box is draggable. **Alt+Shift + drag** scales all waveforms.

## Mixing

- Per track: mute (**M**), solo (**S**; Alt-click solos only that track), volume, pan, colour, level meter.
- Master fader at the bottom left.
- Drag a track head by its grip (the dotted handle left of the name) to reorder the tracks; a line shows where it will land.
- An empty track has no audio of its own. Move or paste blocks onto it from other tracks, or add one below a track from its right-click menu.
- Right-click a track head: rename, recolour, add an empty track below, move up / down, delete, re-detect blocks. The inspector has **threshold** (dB) and
  **min gap** (s) for block detection, with **Re-detect** and **All tracks**.
- Effects per track, applied in list order. They are the same cards as the [video effects](effects.md): sliders, on / off, fold, reorder,
  reset, and **⌘C** / **⌘V** / **Delete** on the selected ones. Most settings take keyframes (see below).
  - parametric **EQ**: six bands (HP, Low, Bell, Bell, High, LP), draggable points, wheel sets Q, the track's live spectrum
    is drawn behind the curve;
  - **Compressor** with gain-reduction meter;
  - **Filter**, **Saturation**;
  - tempo-synchronised **Delay**;
  - **Reverb**: a room you shape — room size (m), decay, pre-delay, early reflections, diffusion (low = separate echoes),
    damping (how fast the highs die), stereo width, low and high cut, mix. Presets from a car interior to a cathedral;
  - **Voice call**: the sound of a phone or video call — band limits, overdrive, codec grit, dropouts, warble and line
    noise (heard only while there is sound). Presets from a good video call to a line that is breaking up.

  The same effects work on the timeline's [audio tracks and clips](edit.md#audio-tracks), and can be copied from here to there and back.
- **Keyframes**: the diamond next to a setting keys it at the playhead, as on a video clip. Keys are on the session's clock, and are heard the
  same in the preview and in the mixdown. Settings without a diamond have one value for the whole track, because the effect has to be rebuilt to
  change them: the reverb's room, decay, early reflections, diffusion, damping and width, the voice call's codec and dropouts, the filter's mode, the
  delay's sync, and the type of an EQ band.

## Mix to video

- A video that is not a music video has no main song: untick **This video has a main song** in Settings → Main audio
  (the song and *mix → video* are turned off, and the DAW grid's tempo map goes with them).
- **mix → video** makes the Edit stage, audio-reactive layers, the frame cache and the render use the DAW mix instead of
  the song file. It is on by default when a project has no song file.
- About a second after leaving the stage, the editor renders the mix offline to `_phantasma/daw/mix.wav` and analyses it.
  A project without a song file takes its duration and tempo map from the mix.
- `npm run render` stops if the mix was never rendered. Opening the project in the editor after the last DAW change
  updates it.
- The song file and its analysis are not modified. Turning the option off returns to them.

## Lyrics from a stem

The inspector of a track has a **Lyrics** section. **Follow this track** makes the track's blocks move the timed words on
the video timeline. **Transcribe + align** runs [word timing](lyrics.md#word-timing) on that stem.

## Shortcuts

See [Keyboard shortcuts](shortcuts.md#daw).
