# Script

[Documentation](README.md)

The Script stage is for writing the story of the video: a treatment, a screenplay, a list of scenes. It is plain
[Fountain](https://fountain.io) text (the screenplay markup most writing tools can read and write), shown as one long page.

## Writing

- One text for the whole script. Scroll, search (⌘F) and undo work across scenes.
- Type `/` at the start of a line for a menu: scene heading, character, chapter, beat, note, transition, title, lyrics line. `/character` goes on to the list of characters: those of the chapter you are in first, then of earlier and later chapters, the most recent speaker above the caret on top. Keep typing to narrow it (`/character jo`) or to add a new name.
- A line starting with `#` is a chapter (a song section, an act), `INT.` / `EXT.` starts a scene, a line in capitals
  followed by text is a character speaking, `= ` is a one-line beat, `[[text]]` is a note, `~` is a sung line.
- The text and the markdown pages use the colours of VS Code's default **Dark+** theme (soft grey on #1e1e1e: headings and keywords blue,
  comments and notes green, strings orange, links #3794ff), easier on the eyes than the app's near-black and white.
- **Modern**, **Screenplay** and **Prose** change the fonts and layout. Headings, cues, speech and action each have their own
  look; every character and place has a colour, and a character's name is coloured wherever it appears in the text.
- ⌥⇧↑ / ⌥⇧↓ move the scene under the caret up or down.
- **Zoom**: the slider in the eye menu of the script bar (double-click it, or click the percentage, for 100%), the trackpad pinch, or ⌘ / Ctrl + wheel over the text. It scales the type and the width of the page, keeps the text under the pointer in place, and is remembered. The View menu has the same slider.

## The bar

One group of toggles sets what is on screen: **Outline**, **Time**, **Storyboard**, **Notes** (the board of cards tied to words) and
**Preview**. Then two tiny drop-down buttons: the **eye** (the look of the text — Modern, Screenplay, Prose — and the zoom) and the
**cog** (Import and Export). **Versions** sits between them. The script is always being saved, so there is no "saved" label (a failed
save shows **not saved**). **Help** is the question mark at the far left.

**Help** opens a small dialog with the syntax, the shortcuts and four example scenes (a screenplay scene, a music video, a treatment, dialogue conventions). An example can be copied or inserted after the line the caret is on.

## Outline, cast, locations and notes

- The **Outline** is a tree: **Story** (chapters holding their scenes — fold a chapter with its arrow; a folded chapter shows how
  many scenes it hides), **Cast**, **Locations** and **Notes**, each of which folds too. Click a chapter or scene to go there;
  double-click to rename it where it stands. Folds are remembered.
- **How much is shown.** The drop-down in the bar (next to Storyboard) picks what the text and the storyboard draw: the **full
  script**, the **current chapter** (the default) or the **current scene**. Click a chapter or a scene in the outline and that is
  what shows (a scene opens in its chapter's view, at the scene). A slim bar at the top and bottom of the page (`← Chapter 1`,
  `Chapter 3 →`, or the neighbour scenes) goes to the neighbours, and what is in view is marked in the outline. It is still one
  script: undo, search and the numbers span all of it, ⌘A selects what is shown, and when something puts the caret elsewhere (an
  undo, a link) the chapter or scene it is in opens. What stands before the first chapter is an **Opening** of its own; a script
  with no chapters shows all of it by chapter. With **Time** on the outline shows how long each chapter and scene lasts.
- **The outline's scope.** The drop-down on top of the outline (default **Script**) lists every chapter. Pick one and the outline
  shows only that chapter: its scenes under Story, and under Cast and Locations only the characters speaking in it and the
  places it happens in, with their counts in that chapter. The text jumps to the chapter, and the outline follows the caret when it
  moves to another one. It is separate from the bar's drop-down, which sets what the text and the storyboard draw.
- **The index.** Click **Story** in the outline (its arrow still folds it) for a page of timings, no text: every chapter with
  where it starts, how long it lasts, its share of the whole and a bar along the running time. Unfold a chapter (its arrow, or
  **Unfold all**) for its scenes, with the same figures. Click a chapter or a scene to open it in the script. The times are the
  storyboard's once there is one, else the estimate (shown as ≈).
- **Cast** and **Locations** list the characters and places. A name is added when you leave the line it is on. A number is how
  much it is used; a dimmed one is no longer in the text (its ✕ removes it).
- **Click a character, a location or a note and its page opens** over the text (**← Script** goes back). A page has a **label**
  (how you call it, shown in the outline beside the name), a page of **markdown** for whatever structure you need (a character's
  wants, fears and voice; a place's light and sounds) and a **Board**: a Plan board of its own for cards, pictures and
  references. The board exists only while something is on it: opening a page and leaving it empty leaves no board behind. In
  the Plan stage it is named after the item and marked with a small script icon; click the icon to come back to the item.
- The page is a real **markdown editor**: it is styled as you write — headings sized, **bold**, *italic*, `code`, quotes, bullets,
  numbered lists, checklists (click a box to tick it), rules, links (⌘-click opens one) — and the marks (`#`, `**`, …)
  show only on the line you are in. The bar above it (and ⌘B, ⌘I, ⌘E, ⌘K, ⌘⌥1–3 for headings, ⌘⇧7 / 8 / 9 for lists and quotes)
  adds them. What is saved is plain markdown, in a file of its own (see *Files*).
- **Tables** are drawn as tables (`| a | b |` lines with a `---` row under the header; `:---:` / `---:` aligns a column). Click a
  cell to edit it: the lines show while the caret is in the table, **Tab** / **Shift-Tab** step through the cells (Tab in the last
  one adds a row). The table button in the bar inserts one; cells copied from a spreadsheet and pasted become a table.
- **Pictures.** **Paste** a picture (⌘V, a screenshot too), **drop** a file on the text, or use the picture button: it is saved in
  the project (`script/img/`) and appears in the text as `![](img/name.png)`, shown as the picture. Click it to see (and edit) the
  line. Pasting a web address over selected words makes them a link.
- **Notes** holds free pages (ideas, research, themes) of the same kind: **+** adds one, its title is at the top of the page.
- **Drag to reorder.** Drag a chapter or scene in the outline to move it: a line shows where it will land, a chapter takes its
  scenes along, and the text moves with it (one undo step; ids, links and the storyboard follow). Cast, locations and notes can be
  dragged into the order you want too.
- Rename a character or place from its page (**Written as**), or put the caret on it in the text and press **F2**. It
  changes everywhere it is written, in one undo step. Naming it like another one merges the two.
- Double-click `INT.` / `EXT.` or the time of day in a heading to change it.
- **Intercuts**: a heading that cuts between places, `INTERCUT - SARAH'S APARTMENT / MARK'S CAR` or `INT. DANIEL'S HOME OFFICE / OPERATIONS FLOOR - INTERCUT`, gives each place of the list its own location (its own colour, count, page and F2 rename). `INTERCUT` is not read as a time of day. Outside an intercut, a slash with spaces around it (`A / B`) also separates places; `AC/DC CLUB` stays one.

## Estimated time

**Time** (the bar's toggle) shows a column beside the text with **how long** every chapter, scene, line of dialogue and
timed paragraph lasts. (Where something starts follows from what comes before it, so it is not shown; the tooltip has it.) The
Outline shows the same for chapters and scenes, and the button shows the total (`≈ 3:42`).

- Until there is a storyboard the durations are an **estimate**: a line of dialogue is its words at the **speech** pace (2.6 words
  a second, about 155 a minute), plus a little for commas, full stops, dashes and `(parentheticals)`, and never under a
  second. Lines are a short pause apart (longer when the voice changes). Scenes follow one another; a scene with nothing in it
  takes three seconds; a chapter heading takes none. The pace button (next to Time) has a slider for it; it is remembered.
- Dialogue durations are blue, scenes and chapters green, everything else light grey. They read `6 s` (`6.5 s`) under a minute and
  `1:05` from a minute on; a paragraph with no time shows `-`.
- **Click a duration to type another**: `12`, `6 s`, `1:05`, `1:05.5`, `1m 5s`, `+3`, `-2` (from what it is now), Enter. The first
  click makes the storyboard (see below), and from then on the column shows *its* times, the ones you set. A **line of dialogue**
  gets longer or shorter (with ripple on, the lines after it move). A **scene's** end moves and what follows with it; a scene is
  never shorter than what is in it (a message says so: shorten its lines and paragraphs first, or Shift-drag its end in the
  storyboard to scale them all). A **chapter** lasts as long as the scenes under it, so its last scene's end moves.
- A **descriptive paragraph** (action: what happens, not what is said) has **no time**: its clock is a dimmed `-`, and it
  takes no room in the scene. Click it and type how long it lasts and it becomes a block in the storyboard's **Action** column,
  after the blocks before it in its scene (otherwise it would last as long as it takes to read, 4 words a second). Drag the block
  to move it, its edges to change how long it lasts. **Actions are sequential**: they never overlap; a longer one pushes the next,
  a moved one pushes the ones it lands on, and the scene grows to hold them. They do not push the dialogue.
  To take a paragraph's time off again, type `0`, `-` or nothing: its block leaves the storyboard and the paragraph is untimed
  (`-`) as before; the text is untouched. A label is always timed and a line of dialogue always has a length.
- A **label** (a centered line, `> he stands up <`) is timed from the start: see *Labels* below.

## Storyboard

**Storyboard** (the bar's toggle) lays the script out in time and keeps it that way. The first time, it makes a *storyboard*: a
**timeline for every scene** (a composition of the project whose clips are that scene's lines, paragraphs, labels and pictures,
placed by the estimate above) and one more, **Storyboard**, that plays the scenes one after another. In Edit's timeline switcher
the scenes are listed under Storyboard, each with a small **clapperboard**: click it to open the storyboard on that scene. After that
the script only *seeds* the time: the times are yours. (A storyboard made before scenes had timelines of their own is cut into them
when the project is opened.)

Unless the full script is chosen, the storyboard shows only what the text shows (a chapter's scenes, or one scene): its time axis starts at the
chapter's first second (a strip above the columns says which chapter and how long), and select-all takes only what is drawn.

The timeline beside the text runs **down** (later is lower): a narrow column of clocks first (each scene's start), then
**Scenes** (a narrow column, the scene's name written downwards), **Action** (the paragraphs you gave a time),
**Dialogue** (a clip for every *line* of dialogue as it is written, in the speaker's colour), **Words** (the words of each of
those lines, timed — always there, so lines and words can be adjusted without switching anything) and then a column for every
**picture track** (below; the texts, or labels, lie on one of them: **Text**). Editing the
text of an action block or a label never changes its length. Dashed edges mark times that are still the script's estimate; any change you
make sets them. Every text column writes its text **vertically** when you make it narrower than 40 px (drag the edge of its head).
The columns **fit the panel**: their widths are proportions, scaled to the room there is and kept in step as the panel is resized (dragging a column's edge changes its share). A small **columns** button in the head of the time column lists the columns to show or hide, and the toggle in the Dialogue head hides or brings back **Words**: Dialogue takes its width while it is hidden, and Words comes back at the width it had.
Hovering a picture track shows a small **+** at the right, on a blank spot and at the end of a clip (to append after it): click it to insert there: **Generate**, **Text**, **Composition…** or **3D Scene…**. (The Action column has no **+**: a text goes on a track.)
Its tools sit in the script bar, on the right (icons only, hover for what each does): ripple, follow, open in Edit. Hide the storyboard with its toggle. When you select a clip, a thin row under the preview shows its start, length and end to type.

- **Select several clips**: **drag a rectangle** over the empty part of a column (or **Shift-drag** from a clip, which also keeps what is
  already selected); every clip it touches is selected. It works inside one column (Dialogue and Words, Action, a picture track): a
  rectangle never selects across columns. **Shift-click** selects the range from the clip you clicked last to this one: every clip of that column that starts between them (in another column, or when the last one is no longer selected, it selects just this one); **⌘ / Ctrl-click** adds or removes one clip.
- **A selection of two or more clips in a column** gets a frame with a handle at its top and bottom. **Drag a handle to scale the
  whole group proportionally** (about the other end): every start and every length grows or shrinks by the same factor, the
  silences between included. Drag any selected clip to **move the whole group**. Clips stay in their scenes (Alt: past the end,
  and the scene grows to hold them); with ripple on, the lines after a group that grew are pushed on. Locked clips stay.
- **Click** a clip to select its line in the text (double-click to go there). **Drag** to move it (it stays inside its scene);
  drag its top or bottom edge to trim. Clips snap to the edges of the others and to the playhead (a dashed yellow line shows what they caught). **⌘ / Ctrl** turns snapping off.
- **What holds what.** Everything stays inside what holds it, and moves and stretches with it: an action paragraph and a picture
  inside their **scene**, a label inside the **paragraph** it starts in, a word inside its **line**. Move a paragraph and its labels go
  along; make it longer or shorter and they keep their place in it, in proportion; the same for a scene and its paragraphs, labels and
  pictures. Hold **Alt** to take something out: a paragraph or a picture can then go past the end of its scene (the scene grows to
  hold it; a picture dragged into the next scene belongs to that one), a label can leave its paragraph, and a word pushes the words
  after it (the line grows). On a **spoken line** Alt turns the ripple edit the other way round instead (ripple on: it is off for that
  drag; ripple off: it is on). Alt can be pressed or let go in the middle of the drag.
- **Drag a scene's end** (in the clock column) to make the scene longer or shorter: what follows moves along, and its paragraphs,
  labels and pictures keep their place in it, in proportion. It cannot be cut into its spoken lines, except with **Shift**, which
  scales them too. Click a clock or a clip, then click its time in the bar to **type** one: `12`, `1:05`, `1:05.5`, `+3`, `-2`.
- **Reset.** Right-click a scene (its block in the Scenes column or the clock column), a paragraph, a label or a line (or a
  selection of them): **Reset ▸ Duration** gives back the script's own lengths (the estimate), **Time in** puts them one after another
  again in the script's order from the start of what holds them, **All** does both. A scene resets everything in it (its pictures
  stretch with it), a paragraph its labels, a line its words. One undo step.
- **Words.** Every line also has a time per word. They follow the line: a longer or shorter clip, or an edit of the text, adjusts
  them (words you keep keep their own length and the pauses between them; new words get the line's pace). To time them by hand,
  use the **Words** column (double-click a line to zoom the timeline in on it): each word is a block along the
  time axis, the quiet between two blocks is a pause. Drag a word to move it, drag its top or bottom edge to trim it, ↑ / ↓
  nudge the chosen word, right-click for *Pause before this word* (or to shorten one) and *Spread the words again*. A word stops
  at its neighbours and at the ends of its line; with **Alt** the words after it go along and the line grows to hold them. To move the
  whole line, drag it in the Dialogue column.
- **Ripple** (on by default): a clip made longer or shorter moves the clips after it in its scene (and the scenes after, if it
  no longer fits); a clip moved later onto the next one pushes it along; deleting one closes its gap. Off, nothing else moves.
- **Cursors**: a pointing hand on clips, a vertical resize arrow on every edge you can drag (clip and word edges, a scene's end),
  a column resize arrow on the heads, and an open hand on the playhead's handle, where you scrub.
- **Edit the text** and the clips follow the words: words kept, removed and inserted change a line's length by the same share
  (a rewritten line is estimated again), a new line gets a clip, a deleted one loses it; a speaker, colour or side change moves
  nothing. **Follow** scrolls the timeline with the text.
- **Picture tracks.** Pictures (images, videos, 3D scenes, compositions) sit on **tracks**, the same tracks as in Edit, seen
  vertically: a column per track, the one on the **left drawn on top**. Drag a track's head sideways to change the drawing order,
  double-click it to rename it, right-click it for **New track on the left / right**, *Rename*, *Select its clips*, *Hide it* and
  **Delete track** (it asks first when clips are on it). Drag a picture sideways onto another track to move it there, or onto the
  edge between two tracks (a line shows where) to put it on a **new track** there. Make a track narrower than 48 px and its clips show
  as icons on the colour Edit gives them. **Hover** a picture for a card with a bigger picture, what it is, its times and its scene.
- **Pictures.** **Paste** one (⌘V) while the storyboard is open, **drop** a file on a track, or **drag a card** from the notes board
  onto it, and it appears as a bar with its thumbnail: a pasted one at the **playhead** on the top free track, a dropped one where you
  drop it (otherwise at the line your caret is in), lasting as long as the line it lands on (3 s on a scene) but not past the end of
  its scene (hold **Alt** while pasting or dropping to keep its whole length: the scene grows). A picture belongs to the **scene** it
  starts in: it moves with the scene, and stretches with it when the scene is made longer or shorter. Drag a picture to move it
  (inside its scene; **Alt**: past it), its edges to trim it, click its time in the bar to type one; pictures that overlap on one
  track sit side by side. Trimming never makes pictures of a track overlap: an edge dragged into the next picture shortens that one
  (down to 0.2 s, where the edge stops), and two pictures that touch stay joined: drag the edge they share and both follow. A locked
  picture is never changed (it stops the edge). Dropped cards keep a link to their card (*Card* in the bar shows it in Plan); dropping a card
  copies its picture into the footage (the same as *add to the footage* in Plan, whatever its verdict).
- **3D pictures.** A range of a Blender scene is a picture too. Mark it in the [3D stage](3d.md), press its **Copy** button, and
  **paste** (⌘V) in the storyboard: a picture as long as the range (its frames at the scene's own frame rate), placed like any
  pasted picture, drawn through the camera you picked. Drag its top or bottom edge to **crop** it: the edge trims the range's first
  or last frames (whole frames), and it never goes past the range you copied, so it cannot run into frames of another shot.
  Right-click → **Reset to the original range** shows the whole range again. It is moved like any picture and keeps its length
  when its scene stretches. **Double-click** it (or right-click → *Change its range in 3D*) to open the 3D stage on its scene with
  the range marked: change the range or the camera there and the picture follows (this one can be longer or shorter than the first
  copy, and its scene grows if it has to). It renders like any clip.
- **Insert.** Click an empty spot on a picture track, or its **+**: the **Insert** menu offers **Generate** (below), **3D Scene…** and
  **Composition…**. The last two open a dialog: a 3D scene lists the project's `.blend` files (pick one, then the whole scene or one of
  its shots, by the markers); a composition lists the project's other compositions. Both go in at the time and on the track you
  clicked, **as long as they are**: a 3D scene its range (cropped at the end of its scene), a composition its duration (it follows if
  the composition is lengthened or shortened, and its scene grows to hold it). A composition has no resize handles; double-click it
  to open it in Edit. A script scene nobody has
  timed (its time is still the script's estimate) and with no line, paragraph or label in it takes its length from the 3D scene or
  composition that starts inside it, and follows if that changes; typing a time for the scene makes it yours.
- **Generate.** Click an empty spot on a picture track and choose **Generate**: the Generate popup opens (the same bar as in Plan: gateway, model, prompt, size, price). When the picture is made it is put on that track at the time you clicked, and its card is on the script's notes board.
- **Right-click** a clip: *Reset* (above), split here (also `S` over the clip; the script gets a second line, words shared by weight), go to the
  line, lock (`L`), delete (`⌫`; the words leave the script too). ⌘Z / ⇧⌘Z undo the
  timeline's steps. Ctrl + wheel (or a pinch) and `+` / `−` zoom the time axis; the column heads resize and hide columns.

- **Ripple sweep (Shift).** Hold **Shift**, press on an empty spot of the timeline (any column; on a clip Shift is the selection, and Alt the ripple toggle above) and drag: from that time on, everything moves
  down as you drag down, which opens a pause there, and up as you drag up, which takes a pause out (as far as there is empty
  space; nothing crosses what stays behind in its column). The scene holding that time gets longer or shorter by the same, the
  scenes after it move, pictures and labels go along. One undo step.
- **Texts (labels).** A text is a line shown in **italics across the top of the picture** for as long as it lasts: a title such as
  `SIX DAYS LATER`, or a cue such as `he stands up`. In the script it is a centered line, `> SIX DAYS LATER <` (Fountain's centered
  text; `/action` in the slash menu), so it is in the text, editable and found like any line. In the storyboard it lies on a
  **picture track**, like a clip in Edit: the **Text** track (made on top of the picture tracks when the first text needs it), or
  any other track you put it on, so the tracks' order decides what it is drawn over. Make one with the **+** of a track →
  **Text** (two seconds from there) or **⌘-drag** on a track from a time to a time, type the words, Enter (Esc: none). It goes
  into the script after the line it follows, in the scene that holds that time; a centered line typed in the text goes on the
  track the other texts are on. **Double-click** a text (or right-click → **Change its words**) to change them, drag it or its
  edges to move and trim it (moving one never pushes a line), drag it **sideways** onto another track (or between two for a new
  one), right-click or ⌫ to delete it (its line leaves the script, and so do the texts of a track you delete). A track too
  narrow for words shows each text as its icon. A text that starts inside a paragraph stays inside it: it moves with the
  paragraph and stretches with it (Alt-drag the text to take it out); texts never overlap each other (they are drawn in the same
  place), nor paragraphs each other. (Storyboards made before texts had tracks put them on the Text track when the project opens.)
- **Preview** (the bar's toggle, also on its own when the storyboard is hidden) shows the storyboard above the timeline: the pictures, the texts along the top, and every line as subtitles, word by word (the words said are
  lit), silent whatever the project's song. Click a clip or an empty place in a track to put the red **playhead** there (drag its
  handle in the clock column to scrub; or just hold **Shift** while the pointer is over the timeline and the playhead follows it), A plain click on an empty place of the timeline also puts the playhead there (the pointer turns into a cross) — but only when nothing is selected: the first click deselects. **Space** plays and pauses (from anywhere but a text box), **↑ / ↓** go to the previous / next item (a line, a paragraph, a label) and select it, **Home** goes to the start, double-click the picture for full
  screen (the time shows over the corner of the picture, smaller as it gets smaller, and not at all under 200 px wide); drag the bar under the picture to make it taller or shorter (double-click it for the default size). The play, skip and time controls are in the script bar, with the **eye** of the top bar (resolution Full / 1/2 / 1/4 / 1/8, proxies, playback, the frame cache), so the preview's quality is set right there. The timeline follows the playhead while it plays. While it shows, the storyboard is the open timeline of Edit; what was
  open comes back when you hide it or leave the stage. To make a video of it, render the storyboard from **Render** like any
  timeline.

### The Storyboard stage

The same storyboard also has a stage of its own, **Storyboard** (switch it on with the **▾** after the stages in the top bar): the
timeline on the left and the **preview filling the rest** on the right, with no text on the page. Everything above works the same
(drag, trim, ripple, labels, pictures, 3D pictures, Space to play, click the time bar to scrub) and writes the script just as it
does beside the text, so the two stages are always in step. With no text to read, **Follow** is not there. The first thing in the bar is a **drop-down of the script's outline**:
pick **Full script**, a chapter (it and everything in it) or a scene, and the timeline shows only that, with the playhead at its first second; the
**‹ ›** arrows go to the chapter or scene before / after. The drop-down takes the keys: type to search the scene headings (and places),
**↑ ↓** move, **← →** fold / unfold a chapter (Shift: all of them), **Enter** picks, **Esc** clears the search, then closes. (The strip with the chapter's name and length belongs to Script's storyboard.) If the project has no storyboard yet it offers
to make one from the script. **Back to the storyboard** in the 3D stage returns to whichever of the two you opened the picture from.

In **Edit** every scene of the storyboard is a timeline of its own, and **Storyboard** plays them all (open them from the switcher;
the storyboard's *Open in Edit* opens the scene you are looking at, or the selected one, else Storyboard). The preview shows each line
as subtitles, word by word (the words said are lit, so you can check the timing by playing it), the clips can be nudged there too,
and it is silent whatever the project's song.

## Files

The script is saved a moment after every change, as files in the project folder:

- `script/fountain/`: one plain text file per chapter or scene, named after its place and title. A chapter is a folder
  (`01-chapter-1/`) holding the chapter's own text (`00-chapter-1.fountain`) and its scenes (`01-int-system-boot.fountain`,
  `02-…`), numbered from 1 again in each chapter. Moving a scene or retitling it renames its file at the next save; the scene keeps
  its identity (links, notes) because the id is kept in `script.json`, so rename scenes in the editor, not in the Finder.
- `script/fountain/<chapter>/storyboard.json`: the clips of that chapter's scenes, each scene's timeline in its own part: every
  line, action block, label and picture (start, end, and the text or picture it follows). `phantasma.json` keeps the timelines
  themselves (name, tracks, length) and the storyboard's settings (pace, ripple). A scene not in a chapter folder yet stays in
  `phantasma.json` until it is. Renaming a chapter moves the file at the next save.
- `script/characters/<name>.md`, `script/locations/<name>.md`, `script/other/<title>.md`: the markdown page of each character, place
  and note, named after it (a rename moves the file; a character or place with nothing written has no file yet). A `.md` you add
  to `script/other/` becomes a note.
- `script/characters/john/`, `script/locations/…/`, `script/other/…/`: the pictures pasted or dropped into a page, in a folder beside its `.md` (the markdown names
  them by file name alone: `![](john-1.png)`), so renaming the page moves its folder and nothing breaks. `script/img/` only holds pictures no page names.
- `script/script.json`: the order, the characters and places (with their labels and boards), the Notes (titles, boards), the links to notes.

You can edit the `.fountain` and `.md` files in another editor: when the window gets the focus again and the files differ, a bar offers
**Load the files** or **Keep mine**. Deleted scenes are kept in `_backup/scripts/deleted/`.

## Versions, import and export

- **Versions** saves the script under a name, loads an older one, renames or deletes. Loading first keeps the current one
  as an automatic version if it changed.
- **Import** (cog menu) replaces the script with a `.fountain` or text file (the old one is kept as a version); the characters and places
  keep their colours. **Export** (cog menu) downloads the script as `script.fountain`.

## Notes

**Notes** opens a Plan board beside the text (named "Notes", with the script icon; it is also a board in the Plan stage, and it goes again when no note is on it).

- Select words (or put the caret in a word) and press **⌥↵**: a card with the quoted words is added to the board, and the words
  are tied to it. A dashed line joins them.
- Choose a card on the board and press **⌥L** (or **Tie**) to tie it to the selected words.
- Click tied words to show their card. **Follow** moves the board to the cards of the words you are reading.
- Tied words follow the text as you write. If you delete them, the link is kept; **Links** in the outline lists them and lets
  you jump, show the card, remove the link, or re-attach it to other words.

## Outside agents

An agent connected over MCP (see [Outside agents](plan.md#outside-agents-mcp)) can work on the script with the `script_` tools,
whichever stage is showing:

- **Read**: the outline with times, cast, locations and notes (`script_get_overview`), the text (`script_read`), a search over
  the text and the pages (`script_search`).
- **Change**: replace words (`script_edit`), rewrite a scene or the whole script (`script_write`), add, move and delete scenes
  and chapters (`script_insert`, `script_move`, `script_delete`), rename a character or a place everywhere (`script_rename`).
- **Pages and versions**: read and write the pages of characters, places and notes (`script_get_page`, `script_set_page`),
  list, save and load versions (`script_versions`).

Before an agent changes the text, the script is saved as an automatic version (at most one every ten minutes, and always before
the whole script is replaced). With the Script stage open, **⌘Z** there undoes one agent change at a time; with another stage
showing, use **Versions**. Page changes have no undo.
