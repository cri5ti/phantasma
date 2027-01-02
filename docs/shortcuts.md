# Keyboard shortcuts

[Documentation](README.md)

**?** opens the list for the current page. `⌘` is `Ctrl` on Windows and Linux.

- [Everywhere](#everywhere)
- [Plan](#plan)
- [Lyrics](#lyrics)
- [Script](#script)
- [DAW](#daw)
- [Media](#media)
- [Edit](#edit)
- [Morph editor](#morph-editor)

## Everywhere

- **⌘Z** / **⇧⌘Z**: undo / redo
- **H**: history
- **F4**: properties panel (Plan, Edit, DAW)
- **?**: shortcut list

## Plan

- **Canvas**
  - Drag on empty space: box-select
  - Wheel, middle-drag, Space + drag: pan
  - Ctrl/⌘ + wheel: zoom
  - **+** / **−**: larger / smaller card content (nothing selected: zoom)
- **Selection**
  - Click, Shift-click: select, toggle
  - Ctrl+A with nothing selected: select all
  - Esc: clear the selection
  - Arrows: go to the next card
- **Cards**
  - Drag a selected card: move the selection (**Alt**: free of the grid)
  - Shift + arrows: move cards
  - Alt + arrows: resize cards
  - Drag any edge: resize
  - Enter, F2: edit the card
  - Ctrl/⌘ + A / J: approve / reject the selected cards (again: take the mark off, once all of them have it)
  - Ctrl/⌘ + T: [status](plan.md#status) of the selected cards and frames: to do, done, none (**⌘T** opens a tab in a browser window: use **Ctrl+T**)
  - Delete: delete
  - Ctrl+C / X / V: copy, cut, paste (a picture card copies as its image; an image pastes as a card)
  - Ctrl+D, Ctrl+Shift+D: duplicate, duplicate as a reference
  - Ctrl+G, Ctrl+Shift+G: group, ungroup
  - Ctrl/⌘ + F: frame the selection (nothing selected: a new frame under the pointer)
  - F: [fold](plan.md#folding) or open the selected frames (nothing selected: fold everything finished, or open all of the board)
  - O: the board as an [outline](plan.md#outline)
  - N: the next card the AI [added or changed](plan.md#what-is-new)
- **Text**
  - `#tag`: tag the card
  - `@name`: refer to the card titled `@name`
- **Boards**
  - Drag cards onto a board: move them there (**Alt**: copy)
  - Hold dragged cards over a page card or a board: it opens while dragging (**Esc** puts them back)
- **Picture viewer** (click a picture)
  - Pinch, Ctrl/⌘ + wheel: zoom at the pointer, up to 500% (100% = the size it has in a browser tab); it catches at 100%, 200%…
  - Pointer at the top of the screen: the zoom slider, with **Fit** and **1:1** (it also shows while zooming)
  - Drag, two-finger scroll: pan · double-click: 2.5×, again: fit
  - ← / →: the previous / next picture in the same frame or group
  - G: the shots of a grid [one at a time](plan.md#cards) (**Shift**: say how many rows and columns) · then ← / →: the shots · ↑ / ↓: the other pictures at the same shot · Ctrl/⌘ + A / J: approve / reject the shot · N: a note on it
  - Click outside, Esc: close
- **Timeline**
  - Double-click a section / S: split it (S: at the pointer, else at the playhead)
  - Drag a boundary: move it (Alt: free) · double-click a boundary: remove it
  - Enter / double-click the label: name the section
  - Delete: merge the selected sections into the one before
  - Drag sections onto the board: add them as references
  - Space: play / pause · L: loop the selected section (again: stop) · Home: to the start
- **Tab**: to Edit

## Script

- **Writing**
  - /: at the start of a line, insert a scene heading, character, chapter, beat, note, transition, title or lyrics line
  - ⌘Z / ⇧⌘Z: undo / redo the text
  - ⌥⇧↑ ↓: move the scene or chapter under the caret
  - F2: rename the character or place under the caret everywhere
  - Double-click INT / EXT or the time of day: change it. Double-click a name in the outline, Cast or Places: rename it
  - ⌘F: find
  - Pinch, or ⌘ / Ctrl + wheel: zoom the text (the slider in the top bar too)
- **Notes**
  - ⌥↵: a new note card for the selected words (or the word at the caret), tied to them
  - ⌥L: tie the card chosen on the notes board to the selected words
  - Click tied words: show their card on the board

## Lyrics

- **Playback**
  - Space: play / pause (the song, or the click track before there is one)
- **Lines**
  - ↑ ↓: move the focus line
  - Enter: edit the focused line
  - Esc: finish editing, clear the selection
  - Alt+↑ ↓: move the focused line (across blocks too)
- **Blocks**
  - B: split the block at the focused line
  - G / Shift+G: add / remove a bar of pause after the block
  - [ ]: previous / next block
  - Ctrl+C / V: copy / paste block
  - Ctrl+Shift+V: paste linked (shares lines with the original)
  - Ctrl+D / Ctrl+Shift+D: duplicate / duplicate linked
  - Delete: delete the selected block, span or tempo change
  - Drag a block: move (later blocks follow; **Alt**: only this one)
  - Drag a track: paint the brush label (**Alt**: erase, **Ctrl**: paint over spans)
- **View**
  - + − 0: zoom in, out, fit
  - R: raw text view
  - E: export
  - F: analysis
  - S: sound view (rhyme families)
  - H: history graph (versions, forks)
- **AI**
  - /: ask the AI
  - Alt+[ ]: cycle the AI's alternatives
- Ctrl+S: save a version

## DAW

- **Transport**
  - Space: play / pause
  - Enter: to the start (or the range start)
  - ← / →: playhead one beat (**Shift**: a bar)
  - L: loop on / off
  - I / O: loop start / end at the playhead
- **View**
  - + / −, ⌘ wheel: zoom
  - Shift+Z: fit the song
  - Alt + wheel: track height
  - Alt+Shift + drag: waveform scale (all tracks)
  - G: snap on / off (**Alt** while dragging: free)
- **Tracks**
  - M / Shift+M: mute / solo the focused track
  - ⌘S: save
- **Tools**: V select, C split, B sweep
- **Blocks**
  - Click lane: playhead
  - Drag lane: select a range across tracks
  - Click, Shift-click: select
  - Drag a block: move (also to another track; a drop overwrites). Hold Shift while dragging to keep the timing and only change track
  - Right-click a block: Join the selected blocks of a track into one (keeps the pauses; bakes a new file when they were moved apart), Split here, Delete
  - Drag block edges: trim
  - Drag top corners: fade in / out
  - Double-click: open the block in the Wave editor
  - S: split the selection or range at the playhead or range edges
  - Delete: delete blocks, or cut the range out
  - ⌘C / ⌘X / ⌘V: copy, cut, paste at the playhead (focused track)
  - ⌘D: duplicate after itself
  - ⌘A: select all
- **Sweep tool**: drag → / ←: insert time / remove the time before the point on every track (**Shift**: one track)


## Storyboard

- Space: play / pause the preview (from anywhere but a text box) · ↑ / ↓: the playhead to the previous / next item, which gets selected · Home: to the start · click or drag the time bar: put the playhead there · hold **Shift** over the timeline: the playhead follows the pointer · click an empty place (nothing selected): put the playhead there · ⌘ / Ctrl + wheel, + / −: zoom the time axis
- Click, drag over an empty place: select clips · Shift-click: the range from the last clicked clip (same column) · ⌘-click: add / remove one · ⌘A: every line · drag a clip or its edges: move / trim (**Alt**: on a spoken line, flip ripple for that drag; a paragraph, label, picture or word may leave what holds it) · drag a picture sideways: onto another track, or between two for a new one · right-click a scene, paragraph, text or line: **Reset** ▸ Duration / Time in / All · + on a track: Generate, Text, Composition, 3D Scene · ⌘-drag on a track: a new text from a time to a time
- S: split the clip under the pointer · L: lock / unlock · **Alt** + ↑ / ↓: nudge (**Shift**: a second) · Delete: delete · ⌘Z / ⇧⌘Z: undo / redo · ⌘V: paste a picture or a copied 3D range

## 3D

- Space: play / pause · ← / →: one frame back / forward (**Shift**: 10) · ↑ / ↓: previous / next shot · Home / End: first / last frame
- L: loop · C: next camera · S: shadows and sky light · Z / X: shaded / scene light · B / W / R: outline / wireframe / random colours
- **Free camera**: V: on / off · **Shift** + V: fly to the camera that is looking · hold ⌘ / Ctrl: orbit about the pivot, no button (double-click sets it) · **Shift** + drag, two fingers or middle button: pan · hold **Alt**, or drag: turn in place · pinch or ⌘ / Ctrl + wheel: dolly toward the pointer · **Alt** + wheel, [ / ]: lens · right button + W A S D Q E: fly · **Alt** + arrows / Page Up / Page Down: nudge a centimetre (**Shift**: ten) · **Shift** with ⌘ / Ctrl or **Alt**: fine · H: level the horizon · ⌘ ⇧ C: copy Python for a Blender camera
- I / O: the range starts / ends at the playhead (**Shift**: clear it) · ⌘ / Ctrl + C: copy the range for the storyboard
- Timeline: click or drag to scrub; the strip under the ruler: drag to mark a range (edges stick to the shots), double-click or click a shot: the shot as the range · ⌘ / Ctrl + wheel: zoom · wheel: scroll · + / −: zoom · F: fit

## POC

- V: select · **Shift** + 1 / 2 / 3 / 4 / 5: what can be selected: anything / objects / faces / sides / points · P: plane · B: cuboid (the four corners of any face, then pull a corner or an edge out) · M: measure · C: adjust the picture's camera by hand · O: box · L: polygon
- Drag: move what is under the pointer when that can be moved (the pointer is a hand), else a rectangle · **hold ⌘ / Ctrl**: move the view as the pointer moves, no button pressed; in the 3D view: orbit
- Two fingers: move the view · pinch or ⌘ / Ctrl + wheel: zoom · right-drag or Space + drag: move the view
- While drawing: X: skip a corner that cannot be seen · ⌘ / Ctrl + Z or Backspace: one corner back · **Shift** + ⌘ / Ctrl + Z: put it again · Enter: close a polygon · Esc: stop drawing, or solving
- Drag a corner: move it, the scene solves as it goes (**Alt** when letting go on another corner: join them) · Delete: delete the selection (of a corner: its mark on this picture)
- Right-click (on a Mac also Ctrl + click) a corner, side, face or object: what can be done with it · **Shift** + click: add it to the selection, or take it out (a face with a corner, a side or another face: make them coplanar; a side with a corner or point: make them coincident) · drag over nothing: all corners, or all of the kind that can be selected, inside a rectangle (**Shift**, on a picture or in a side view: from anywhere, added to the selection)
- While extruding: move to pull · click or Enter: done · Esc: give up
- The small view while marking on another picture: drag: look around · pinch or ⌘ / Ctrl + wheel: zoom · double-click: back to the corner
- Drag a line of the selected shape: pull it onto the edge it should lie on, where the lens bends that; every line of the picture bends with it
- G / R / S: move / turn / scale the selected object (**Shift** while dragging: in steps) · ⌘ / Ctrl + D: copy · **Shift** + ⌘ / Ctrl + D: add an instance
- In the 3D view, and with C for the picture's camera: hold ⌘ / Ctrl: orbit · **Shift** + drag or two fingers: pan · hold **Alt**: turn in place · pinch: nearer / farther · **Alt** + wheel: lens · **Shift** with ⌘ / Ctrl or **Alt**: finer · double-click: orbit about this point
- N: new camera from the 3D view · **Shift** + Enter: solve again from nothing
- 1 / 2 / 3 / 4: picture / both / 3D / three views (4 again: the next side) · [ / ]: previous / next picture · T: the picture on the surfaces on / off (off: everything in a colour of its own) · F: fit the views · H: history
- In a side view: drag a shape: move it, with what stands on it; it catches on its line of sight (**Alt**: it does not) · click one of its corners, then drag it: where it really is, the camera follows (**Alt**: off its line, its mark goes along)

## Wave

- **Transport**
  - Space / Shift+Space: play / pause · play the selection
  - L: loop the selection on / off
  - Home or Enter / End: to the start (of the selection) / the end
  - ← / →: cursor one pixel (one sample when zoomed in that far; **Shift**: 20 px); Alt+← / →: move the selection's end
- **View**
  - + / −, ⌘ / Ctrl + wheel: zoom (at the cursor / the pointer), down to single samples
  - Wheel: scroll · Alt + wheel: waveform height
  - Shift+Z: fit the whole edit · F: zoom to the selection
  - Esc: clear the selection, then back to the stage you came from
- **Tools**: V select, E volume curve, Z snap to zero crossings, R ripple / overwrite edit
- **Editing**
  - Drag: select · drag a selection edge: adjust it · Shift-click: extend · double-click: select the piece
  - ⌘X / ⌘C / ⌘V: cut, copy, paste (at the cursor, or over the selection)
  - ⌘D: duplicate after itself · Delete: delete (what follows moves up)
  - ⌘L: silence · ⌘T: crop to the selection · ⌘A: select all
  - Right-click: every edit (reverse, fades, normalize…)
- **Volume curve** (E)
  - Click: add a point · drag a point: move it (Shift: level only, Alt: fine) · Alt + drag a stretch: bend it
  - Double-click a point: remove it · right-click a point: level, straighten, remove, clear
## Media

- Arrows: move the selection (**Shift**: extend)
- Enter: add at the playhead
- F2: rename the file
- Delete: delete
- Ctrl+A: select all
- Double-click: place on the timeline (compositions: open)
- Ctrl+V: paste a picture or video as footage

## Edit

- **Transport**
  - Space: play / pause
  - ← / →: one frame (**Shift**: a beat)
  - Home / End: start / end
  - [ ]: previous / next section, marker or cue
  - I / O: set A / B at the playhead (**Shift**: clear)
  - L: loop on / off
  - F: player full screen
  - X: [compare](edit.md#compare-two-frames) with the frame at the playhead, again: close (**Shift**: swap the playhead and the marker)
  - W: [scopes](edit.md#scopes) under the player
  - R: transform handles on the player
  - T: tap the tempo
- **Markers**
  - M: add a marker
  - C: add a cue
- **Clips**
  - S: split the selected clip at the playhead
  - V / B: normal / ripple edit mode
  - N: nest the selection into a composition
  - Ctrl+G / Ctrl+Shift+G: group / ungroup
  - Ctrl+A: select all visible clips
  - Ctrl+C / V: copy / paste clips or keyframes (an image or video pastes as footage; a range copied in the 3D stage pastes as a 3D scene clip)
  - Ctrl+D: duplicate
  - Delete: delete clips, keyframes or the selected transition
  - 1 … 9 / 0: tag the selected clips (again: off) / clear their tag
  - Alt + drag: duplicate, no snapping
  - Double-click a clip: isolate it on the player (compositions: open)
  - Alt+← / →: nudge the selected lyric word 10 ms (**Shift**: 50 ms)
- **Properties**
  - Click a property row: make it the current property
  - ⌘/Ctrl-click, Shift-click property names: select several, a range
  - ↑ ↓: previous / next property
  - ← →: change its value (**Shift**: ×10)
  - ⌘/Ctrl + ← →: its previous / next keyframe
  - Enter / Esc: into its field / let it go
  - A: auto-key on / off
- **Path mask on the player**
  - Click: a corner point while drawing (click and drag: a curve); otherwise select a shape or add a point on an edge
  - Enter / double-click / the first point: close the polygon
  - Drag a point / inside a shape: move it / the whole shape
  - Double-click a point: corner ↔ smooth
  - Ctrl+C / V: copy the selected shape, or the whole mask when no shape is selected / paste over the selected shape or mask, or as a new mask on the clip
  - Alt+click or right-click a point: delete the point; Alt+drag a handle: move it alone
  - Shift (while dragging or placing a point): snap to the horizontal / vertical axis
  - Drag on the empty player: a box that selects the points in it (the middle button pans a zoomed view)
  - Cmd/Ctrl+click a point: add it to / take it from the selected points; on a shape: all of its points; Cmd/Ctrl+drag a box adds to the selection
  - Drag one of several selected points: move them all (Shift snaps to an axis)
  - Delete: delete the selected points, or the selected shape when none are picked
  - Esc: stop drawing, deselect, leave
- **View**
  - Ctrl + wheel: zoom (timeline, or the player)
  - Shift + wheel: scroll the timeline
  - Alt + wheel: track height
  - F2: show / hide the Media panel
- Esc: clear the selection, leave a group or composition, exit isolation
- Ctrl+S: save
- Tab: to Plan

## Morph editor

- V, P, O, C, E: Select, Point, Outline, Hole, Seam
- T, Z: Texture, Z-index
- B, S, X: Brush, Clone, Eraser
- K, D, H: Keep, Drop, Hidden paint
- M: cycle original, layers and solo views
- F: full-screen preview
- ⌘J: duplicate the layer
