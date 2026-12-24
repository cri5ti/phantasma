# Wave

[Documentation](README.md)

The Wave stage edits one piece of audio, down to the single sample: a block from the [DAW](daw.md), a video clip's own
sound, or the project's song. It covers cuts, copy and paste, silence, crop, reverse, gain, normalize, fades, and a volume curve drawn over the
waveform. Nothing is written to a file until the edit is baked. Until then the edit is a list of pieces of the source
audio plus a curve, saved in `mv.project.json` and undoable.

## Opening audio

- **A DAW block**: double-click it in the DAW, or right-click it and choose **Edit in the Wave editor**. The block
  inspector's **Waveform** button does the same. The block's stretch of its stem is opened.
- **An audio clip**: double-click it on the timeline (or right-click → **Edit in Wave**). The file opens with the stretch
  the clip plays selected.
- **A video clip's sound**: turn on **Play its sound** in the clip's inspector, then **Edit in Wave** (or right-click the
  clip → **Edit its sound in Wave**). The whole extracted sound opens, with the stretch the clip plays selected. The clip
  plays the edit from its first change, in the preview and the render.
- **The song**: on the Edit stage, right-click the timeline and choose **Edit the song in the Wave editor**, or
  double-click the **Audio** row label. With A and B set, **Edit A–B in the Wave editor** opens the whole song with that
  stretch selected and in view. When the video plays the DAW mix, edit the mix's blocks in the DAW instead.
- The **Wave** tab with nothing open lists the edits waiting to be baked.

Opening something changes nothing. The first edit saves the edit in the project. For a block, that same step points the
block at the edit, and the DAW plays it from then on (its block shows **✎** before the track name). **Back** (**Esc**)
returns to the stage you came from; the edit stays open there to come back to.

## The screen

- Header: back, transport (to start, play / pause, play the selection, loop the selection), the position in time and in
  samples, a level meter, the tools (**Select**, **Volume curve**, **snap to zero crossings**), zoom, waveform height and
  history.
- The overview strip shows the whole edit; drag the box to move the view.
- Under the ruler, the pieces strip shows each piece of source audio in its own colour. A reversed piece is drawn fainter,
  and a piece with gain shows its dB. Thin lines through the waveform mark where pieces meet.
- One lane per channel (L, R). The waveform is drawn as you will hear it, with gains and the curve applied. With the
  curve tool, the waveform without the curve is shown faintly behind it.
- Zoom goes from the whole edit to single samples: past one sample per pixel the samples are joined by a line, and
  further in each one is a dot.

## Selecting

- Drag across the waveform to select. Drag an edge of the selection to adjust it, **Shift**-click to extend it, and
  double-click to select the piece under the pointer.
- Click the waveform or the ruler to move the cursor (where paste goes and where play starts). Dragging on the ruler
  scrubs.
- Edges land on whole samples. With **snap to zero crossings** (**Z**) on, they move to the nearest place where the wave
  crosses zero, so cuts don't click. Hold **Alt** while dragging to place them freely.
- The inspector shows the selection's start, end and length as numbers you can type, its length in samples and its
  peak level.

## Editing

**Ripple** and **Overwrite** (header, **R** toggles) decide what cut, delete, paste and duplicate do to the rest:

- **Ripple**: what follows moves. A cut or delete takes the time out (the edit gets shorter), a paste is inserted at
  the cursor or takes the selection's place, a duplicate pushes what follows on.
- **Overwrite**: nothing moves. A cut or delete leaves silence, a paste or duplicate writes over what is there (past
  the end, the edit grows). Good for keeping a clip's or block's sound in sync with the picture or the beat.

All of these are in the inspector and in the right-click menu:

| | |
| --- | --- |
| Cut, Copy, Paste | Ripple: paste inserts at the cursor, or replaces the selection. Overwrite: it writes over what is there from the cursor (or the selection's start). The clipboard is shared by every edit, so audio copied from the song can be pasted into a block. |
| Delete | Ripple: takes the selection out, what follows moves up. Overwrite: leaves silence. |
| Duplicate | Puts a copy right after the selection (ripple: what follows moves on; overwrite: over what follows). |
| Silence | Keeps the length and removes the sound. |
| Crop | Keeps only the selection. |
| Reverse | Plays the selection backwards. |
| Gain − / + | Changes the selection's level by the step set next to it (3 dB by default). |
| Normalize | Brings the loudest sample of the selection (or of everything) to the target (−1 dBFS by default). |
| Fade in / out | Writes a fade over the selection onto the volume curve. The slider sets the shape, from even in dB to even in amplitude. |

Where two pieces that don't follow on in their source meet, a 3 ms dip on both sides keeps the cut from clicking.

## Volume curve

Press **E** (or **Draw the curve**). Click to add a point; a click near the line puts the point on it, so the level
doesn't change. Drag a point to move it: **Shift** changes only its level, **Alt** moves it finely. **Alt**-drag the
stretch between two points to bend it. Double-click a point to remove it. Right-click a point to type its level,
straighten the stretch after it, remove it or clear the whole curve. Before the first point and after the last, the
level stays where they are. −60 dB means silence.

**Clear in selection** (or **Clear curve**) removes the points in the selection (or all of them).

## Baking

**Bake** renders the edit into a WAV and uses it:

- **A clip's sound** (audio clip or video clip) is saved in `_phantasma/daw/baked/`, and the clip plays the file.
- **A block's edit** is saved in `_phantasma/daw/baked/`, and the blocks that played the edit play the file. The block
  keeps a note of which stretches of which stems the file came from, so lyrics that follow a vocal stem stay on it.
- **The song's edit** is saved next to the song, analysed (loudness, bands, beats, sections) and becomes the project's
  song. The tempo map, markers, cues and timed lyrics move with the audio: anything that was cut is removed, and
  everything after a cut moves up by the length that was cut. A tempo section with a cut inside is split at the cut, so
  its beats stay on the music. The clips on the video timeline do not move.

**Discard** drops the edit: its blocks play their original audio again. Bake and Discard are undoable, and the baked
file stays on disk.

## While an edit is not baked

- The DAW plays the edit live: its blocks, the mix bounced for the video and **Join** all use it. A block edit that gets
  shorter or longer changes the length of the block that played all of it.
- Lyrics that follow a vocal stem follow the edit too: words in a cut stretch are gone from the arrangement, and words
  after it move with the audio. Reversed pieces carry no words.
- The song's edit is only heard in the Wave stage until it is baked. The video keeps playing the original song.

## AI agents

Outside agents connected over MCP (see [Interface](interface.md)) can drive this stage with the `wave_` tools:
`wave_get_edit`, `wave_open`, `wave_edit`, `wave_set_curve` and `wave_bake`. Each call is one undo step.

## Shortcuts

See [Keyboard shortcuts](shortcuts.md#wave).
